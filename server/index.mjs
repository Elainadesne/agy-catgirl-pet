import { createServer } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { TelemetryTracker } from './telemetry.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const ASSETS_DIR = join(ROOT_DIR, 'assets');
const RENDERER_DIR = join(ROOT_DIR, 'renderer');
const DESKTOP_MAIN = join(ROOT_DIR, 'desktop', 'main.cjs');

const HUB_PORT = Number(process.env.PET_PORT || 17342);
const SIDECAR_PORT = process.env.ANTIGRAVITY_SIDECAR_WEB_PORT
  ? Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT)
  : null;
const SIDECAR_TOKEN = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '';

const DATA_DIR = process.env.PLUGIN_DATA || join(homedir(), '.agy-catgirl-pet');
const CONFIG_PATH = join(DATA_DIR, 'config.json');

const DEFAULT_CONFIG = {
  scale: 1.0,
  anchorMode: 'attach-agy', // 'attach-agy' | 'desktop'
  offsetX: 0,
  offsetY: 0,
  desktopX: null,
  desktopY: null,
  tuckEdge: false,
  sidePose: 'auto', // 'auto' | 'ears' | 'head'
  speechEnabled: true,
  ambientEnabled: true,
  motionEnabled: true,
  hudEnabled: true, // Always-on mini telemetry pill
  budgetUnits: 5_000_000, // Customizable daily weighted quota target (default 5M for heavy AGY sessions)
  contextWindow: 0, // 0 = auto-detect from model name, or explicit token window (e.g. 200000 / 1000000)
  longTaskChime: true, // Soft chime when a >20s AGY task completes
  idleSleepSec: 90,
  autoLaunchDesktop: true,
};

function loadConfig() {
  try {
    if (existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
      return { ...DEFAULT_CONFIG, ...parsed };
    }
  } catch {}
  return { ...DEFAULT_CONFIG };
}

function saveConfig(next) {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8');
  } catch (err) {
    console.error('[agy-catgirl-pet] Failed to save config:', err.message);
  }
}

let config = loadConfig();
const sseClients = new Set();
const eventLog = [];
let desktopProc = null;
let desktopStatus = 'stopped'; // 'stopped' | 'running' | 'missing-electron' | 'error'
let desktopLastError = '';
let desktopRetryCount = 0;

function pushEventLog(entry) {
  eventLog.unshift({ ts: Date.now(), ...entry });
  if (eventLog.length > 36) eventLog.length = 36;
}

function broadcast(payload) {
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(line);
    } catch {
      sseClients.delete(res);
    }
  }
}

const telemetry = new TelemetryTracker({
  dataDir: DATA_DIR,
  getConfig: () => config,
  onTelemetry: (data) => {
    if (data.live && data.turn) {
      const t = data.turn;
      const summary = t.compacted
        ? '上下文已 /compact 压缩'
        : `⚡${t.tokPerSec || '--'}/s · 缓存${t.cacheHitRate}% · 吃额度${Math.round(t.billableUnits / 100) / 10}k`;
      pushEventLog({
        type: t.compacted ? 'Compact' : t.cacheMissed ? 'CacheMiss' : 'Telemetry',
        toolName: t.modelShort || '',
        text: summary,
      });
    }
    broadcast({ kind: 'telemetry', data });
  },
  onStall: (ev) => {
    pushEventLog({ type: 'Stall', text: `已等待 ${ev.elapsedSec}s` });
    broadcast({ kind: 'event', data: ev });
  },
});

function findElectronBinary() {
  const candidates = [
    join(ROOT_DIR, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
    join(ROOT_DIR, 'node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function startDesktopOverlay(isRetry = false) {
  if (desktopProc && !desktopProc.killed) return { ok: true, status: 'running' };
  const bin = findElectronBinary();
  if (!bin) {
    desktopStatus = 'missing-electron';
    desktopLastError = '未找到 Electron 依赖，请在项目目录执行 npm install';
    return { ok: false, status: desktopStatus, error: desktopLastError };
  }

  if (!isRetry) desktopRetryCount = 0;

  // Critical: strip ELECTRON_RUN_AS_NODE inherited from Antigravity host processes!
  const env = { ...process.env, PET_SERVER_URL: `http://127.0.0.1:${HUB_PORT}` };
  delete env.ELECTRON_RUN_AS_NODE;

  const launchedAt = Date.now();
  try {
    const useShell = bin.endsWith('.cmd');
    const proc = spawn(bin, [DESKTOP_MAIN], {
      cwd: ROOT_DIR,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: false,
      shell: useShell,
    });
    desktopProc = proc;
    desktopStatus = 'running';
    desktopLastError = '';

    let stderrBuf = '';
    proc.stderr?.on('data', (chunk) => {
      const msg = String(chunk).trim();
      if (msg) {
        stderrBuf = (stderrBuf + '\n' + msg).slice(-400);
        desktopLastError = msg.slice(0, 300);
      }
    });
    proc.on('exit', (code) => {
      if (desktopProc === proc) desktopProc = null;
      const rapidLockRace =
        Date.now() - launchedAt < 2500 &&
        /Lock file can not be created|Error code: 32|singleton/i.test(stderrBuf);
      if (rapidLockRace && desktopRetryCount < 1) {
        desktopRetryCount += 1;
        desktopStatus = 'restarting';
        desktopLastError = '等待旧窗口释放锁，正在自动重连…';
        setTimeout(() => {
          if (!desktopProc) startDesktopOverlay(true);
        }, 900);
        return;
      }
      desktopStatus = code && code !== 0 ? 'error' : 'stopped';
    });
    return { ok: true, status: 'running' };
  } catch (err) {
    desktopStatus = 'error';
    desktopLastError = err.message;
    return { ok: false, status: 'error', error: err.message };
  }
}

function stopDesktopOverlay() {
  const proc = desktopProc;
  desktopProc = null;
  desktopStatus = 'stopped';
  if (!proc || proc.killed) return Promise.resolve({ ok: true, status: 'stopped' });
  return new Promise((resolveStop) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      // 700ms gives Windows Chromium ProcessSingleton lock ample time to release cleanly
      setTimeout(() => resolveStop({ ok: true, status: 'stopped' }), 700);
    };
    proc.once('exit', finish);
    try {
      proc.kill();
    } catch {
      finish();
    }
    setTimeout(finish, 1800);
  });
}

function scanWebmCatalog() {
  const dir = join(ASSETS_DIR, 'webm');
  const map = {};
  if (!existsSync(dir)) return map;
  for (const f of readdirSync(dir)) {
    if (!f.toLowerCase().endsWith('.webm')) continue;
    const key = f.slice(0, -5).toLowerCase();
    map[key] = f;
  }
  return map;
}

function scanOptionalPetAssets() {
  const dir = join(ASSETS_DIR, 'pet');
  const set = {};
  if (!existsSync(dir)) return set;
  for (const f of readdirSync(dir)) {
    set[f] = true;
  }
  return set;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webm': 'video/webm',
};

function sendFile(res, absPath) {
  if (!existsSync(absPath)) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = extname(absPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  res.end(readFileSync(absPath));
}

function safeJoin(baseDir, relPath) {
  const clean = normalize(decodeURIComponent(relPath)).replace(/^(\.\.(\/|\\|$))+/, '');
  const full = resolve(baseDir, clean);
  if (!full.startsWith(resolve(baseDir))) return null;
  return full;
}

function readJsonBody(req) {
  return new Promise((resolveBody) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (c) => {
      if (raw.length < 256 * 1024) raw += c;
    });
    req.on('end', () => {
      try {
        resolveBody(raw ? JSON.parse(raw) : {});
      } catch {
        resolveBody({});
      }
    });
  });
}

function sendJson(res, obj, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(obj));
}

function loadSidecarPreload() {
  const candidates = [
    join(homedir(), '.gemini', 'config', 'node_modules', 'sidecar_sdk', 'preload.js'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return readFileSync(p, 'utf8');
  }
  return '// sidecar preload stub\n';
}

function createRequestHandler({ requireSidecarToken = false } = {}) {
  return async (req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${HUB_PORT}`);
    const pathname = url.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, x-sidecar-token',
      });
      res.end();
      return;
    }

    if (requireSidecarToken && SIDECAR_TOKEN && req.method !== 'GET' && pathname !== '/preload.js') {
      const provided = req.headers['x-sidecar-token'] || url.searchParams.get('token');
      if (provided !== SIDECAR_TOKEN) {
        sendJson(res, { error: 'unauthorized' }, 401);
        return;
      }
    }

    if (req.method === 'GET') {
      if (pathname === '/preload.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(loadSidecarPreload());
        return;
      }
      if (pathname === '/health') {
        sendJson(res, { ok: true, desktopStatus, hubPort: HUB_PORT, sidecarPort: SIDECAR_PORT });
        return;
      }
      if (pathname === '/overlay') {
        sendFile(res, join(RENDERER_DIR, 'overlay.html'));
        return;
      }
      if (pathname === '/' || pathname === '/panel') {
        sendFile(res, join(RENDERER_DIR, 'panel.html'));
        return;
      }
      if (pathname === '/api/config') {
        sendJson(res, config);
        return;
      }
      if (pathname === '/api/metrics') {
        sendJson(res, { ok: true, ...telemetry.getSnapshot() });
        return;
      }
      if (pathname === '/api/state') {
        sendJson(res, {
          ok: true,
          config,
          desktopStatus,
          desktopLastError,
          webmCatalog: scanWebmCatalog(),
          events: eventLog,
          metrics: telemetry.getSnapshot(),
        });
        return;
      }
      if (pathname === '/api/webm-list') {
        sendJson(res, scanWebmCatalog());
        return;
      }
      if (pathname === '/api/optional-assets') {
        sendJson(res, scanOptionalPetAssets());
        return;
      }
      if (pathname === '/api/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        });
        res.write(`data: ${JSON.stringify({ kind: 'config', data: config })}\n\n`);
        res.write(
          `data: ${JSON.stringify({ kind: 'telemetry', data: { live: false, turn: null, ...telemetry.getSnapshot() } })}\n\n`,
        );
        sseClients.add(res);
        const keepAlive = setInterval(() => {
          try {
            res.write(': ping\n\n');
          } catch {
            clearInterval(keepAlive);
            sseClients.delete(res);
          }
        }, 20000);
        req.on('close', () => {
          clearInterval(keepAlive);
          sseClients.delete(res);
        });
        return;
      }
      if (pathname.startsWith('/assets/')) {
        const target = safeJoin(ASSETS_DIR, pathname.slice('/assets/'.length));
        if (target) sendFile(res, target);
        else {
          res.writeHead(403);
          res.end('Forbidden');
        }
        return;
      }
      if (pathname.startsWith('/renderer/')) {
        const target = safeJoin(RENDERER_DIR, pathname.slice('/renderer/'.length));
        if (target) sendFile(res, target);
        else {
          res.writeHead(403);
          res.end('Forbidden');
        }
        return;
      }
    }

    if (req.method === 'POST') {
      if (pathname === '/api/config') {
        const patch = await readJsonBody(req);
        config = { ...config, ...patch };
        saveConfig(config);
        broadcast({ kind: 'config', data: config });
        if (typeof patch.budgetUnits === 'number' || typeof patch.contextWindow === 'number') {
          broadcast({ kind: 'telemetry', data: { live: false, turn: null, ...telemetry.getSnapshot() } });
        }
        sendJson(res, { ok: true, config });
        return;
      }

      if (pathname === '/api/metrics/reset') {
        const snap = telemetry.resetToday();
        pushEventLog({ type: 'Reset', text: '今日额度账单已清零' });
        sendJson(res, { ok: true, metrics: snap });
        return;
      }

      if (pathname === '/api/metrics/recalibrate') {
        const body = await readJsonBody(req);
        const extra = Array.isArray(body.transcriptPaths) ? body.transcriptPaths : [];
        const snap = telemetry.recalibrateToday(extra);
        pushEventLog({ type: 'Recalibrate', text: `已重算校准今日 ${snap.today.turns} 轮日志` });
        sendJson(res, { ok: true, metrics: snap });
        return;
      }

      if (pathname === '/api/metrics/feed') {
        const body = await readJsonBody(req);
        const kind = body.kind || 'snack';
        if (kind === 'stall') {
          const stallEv = { type: 'stall', elapsedSec: Number(body.elapsedSec) || 28 };
          pushEventLog({ type: 'Stall', text: `模拟卡顿 ${stallEv.elapsedSec}s` });
          broadcast({ kind: 'event', data: stallEv });
          sendJson(res, { ok: true });
          return;
        }
        const turn = telemetry.simulateDemo({ kind });
        sendJson(res, { ok: true, turn });
        return;
      }

      if (pathname === '/api/event') {
        const ev = await readJsonBody(req);
        const meta = telemetry.onHookEvent(ev);
        const normalized = {
          type: ev.type || ev.hookEventName || 'say',
          toolName: ev.toolName || ev.toolCall?.name || '',
          error: ev.error || '',
          terminationReason: ev.terminationReason || '',
          text: ev.text || '',
          face: ev.face || '',
          duration: ev.duration || 0,
          value: ev.value,
          forceSay: !!ev.forceSay,
          silent: !!ev.silent,
          longTaskSec: meta.longTaskSec || 0,
          elapsedSec: ev.elapsedSec || 0,
        };
        pushEventLog({
          type: normalized.type,
          toolName: normalized.toolName,
          error: normalized.error ? String(normalized.error).slice(0, 120) : '',
          terminationReason: normalized.terminationReason,
          text: normalized.text,
        });
        broadcast({ kind: 'event', data: normalized });
        sendJson(res, { ok: true });
        return;
      }

      if (pathname === '/api/say') {
        const body = await readJsonBody(req);
        const ev = {
          type: 'say',
          text: String(body.text || '').trim(),
          face: body.face || 'smug',
          duration: Number(body.duration) || 5.5,
        };
        if (ev.text) {
          pushEventLog({ type: 'say', text: ev.text });
          broadcast({ kind: 'event', data: ev });
        }
        sendJson(res, { ok: true });
        return;
      }

      if (pathname === '/api/desktop/toggle') {
        const body = await readJsonBody(req);
        const action = body.action || 'toggle';
        let result;
        if (action === 'start') result = startDesktopOverlay();
        else if (action === 'stop') result = await stopDesktopOverlay();
        else if (action === 'restart') {
          await stopDesktopOverlay();
          result = startDesktopOverlay();
        } else {
          result = desktopStatus === 'running' ? await stopDesktopOverlay() : startDesktopOverlay();
        }
        sendJson(res, { ...result, desktopStatus, desktopLastError });
        return;
      }
    }

    res.writeHead(404);
    res.end('Not found');
  };
}

const servers = [];

function startListen(port, opts) {
  return new Promise((resolveSrv) => {
    const srv = createServer(createRequestHandler(opts));
    srv.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        console.log(`[agy-catgirl-pet] port ${port} already in use; assuming hub is running.`);
        resolveSrv(null);
      } else {
        console.error(`[agy-catgirl-pet] server error on ${port}:`, err.message);
        resolveSrv(null);
      }
    });
    srv.listen(port, '127.0.0.1', () => {
      console.log(`[agy-catgirl-pet] listening on http://127.0.0.1:${port}`);
      servers.push(srv);
      resolveSrv(srv);
    });
  });
}

async function main() {
  await startListen(HUB_PORT, { requireSidecarToken: false });

  if (SIDECAR_PORT && SIDECAR_PORT !== HUB_PORT) {
    await startListen(SIDECAR_PORT, { requireSidecarToken: true });
  }

  const noDesktop = process.env.PET_NO_DESKTOP === '1' || process.argv.includes('--no-desktop');
  if (!noDesktop && config.autoLaunchDesktop !== false) {
    const res = startDesktopOverlay();
    console.log(`[agy-catgirl-pet] desktop overlay launch:`, res.status, res.error || '');
  }
}

function shutdown() {
  telemetry.dispose();
  stopDesktopOverlay();
  for (const s of servers) {
    try {
      s.close();
    } catch {}
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('exit', () => {
  telemetry.dispose();
  stopDesktopOverlay();
});

void main();
