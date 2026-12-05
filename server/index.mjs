import { createServer } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';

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

function pushEventLog(entry) {
  eventLog.unshift({ ts: Date.now(), ...entry });
  if (eventLog.length > 30) eventLog.length = 30;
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

function startDesktopOverlay() {
  if (desktopProc && !desktopProc.killed) return { ok: true, status: 'running' };
  const bin = findElectronBinary();
  if (!bin) {
    desktopStatus = 'missing-electron';
    desktopLastError = '未找到 Electron 依赖，请在项目目录执行 npm install';
    return { ok: false, status: desktopStatus, error: desktopLastError };
  }

  // Critical: strip ELECTRON_RUN_AS_NODE inherited from Antigravity host processes!
  const env = { ...process.env, PET_SERVER_URL: `http://127.0.0.1:${HUB_PORT}` };
  delete env.ELECTRON_RUN_AS_NODE;

  try {
    const useShell = bin.endsWith('.cmd');
    desktopProc = spawn(bin, [DESKTOP_MAIN], {
      cwd: ROOT_DIR,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: false,
      shell: useShell,
    });
    desktopStatus = 'running';
    desktopLastError = '';

    desktopProc.stderr?.on('data', (chunk) => {
      const msg = String(chunk).trim();
      if (msg) desktopLastError = msg.slice(0, 300);
    });
    desktopProc.on('exit', (code) => {
      desktopProc = null;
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
      setTimeout(() => resolveStop({ ok: true, status: 'stopped' }), 250);
    };
    proc.once('exit', finish);
    try {
      proc.kill();
    } catch {
      finish();
    }
    setTimeout(finish, 1200);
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

    // CORS preflight for local tools
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, x-sidecar-token',
      });
      res.end();
      return;
    }

    // Optional Sidecar UI token check on write endpoints when served on ANTIGRAVITY_SIDECAR_WEB_PORT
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
      if (pathname === '/api/state') {
        sendJson(res, {
          ok: true,
          config,
          desktopStatus,
          desktopLastError,
          webmCatalog: scanWebmCatalog(),
          events: eventLog,
        });
        return;
      }
      if (pathname === '/api/webm-list') {
        sendJson(res, scanWebmCatalog());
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
        sendJson(res, { ok: true, config });
        return;
      }

      if (pathname === '/api/event') {
        const ev = await readJsonBody(req);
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

  // When launched as an AGY Sidecar, also serve the Aux Pane Web UI on ANTIGRAVITY_SIDECAR_WEB_PORT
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
process.on('exit', () => stopDesktopOverlay());

void main();
