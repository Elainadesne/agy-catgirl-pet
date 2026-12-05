import { CatgirlPet } from './pet-engine/pet-controller.js';
import { formatTokens } from './pet-engine/dialogue.js';

const params = new URLSearchParams(location.search);
const sidecarToken = params.get('token') || window.__SIDECAR_TOKEN__ || '';

function apiHeaders() {
  const h = { 'Content-Type': 'application/json' };
  if (sidecarToken) h['x-sidecar-token'] = sidecarToken;
  return h;
}

async function postApi(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: apiHeaders(),
    body: JSON.stringify(body || {}),
  });
  return res.json().catch(() => ({}));
}

const pet = new CatgirlPet({
  root: document.getElementById('pet-stage'),
  glCanvas: document.getElementById('pet-gl'),
  fxCanvas: document.getElementById('pet-fx'),
  bubbleEl: document.getElementById('pet-bubble'),
  bubbleTextEl: document.getElementById('pet-bubble-text'),
  statusBadgeEl: document.getElementById('pet-badge'),
  hudEl: document.getElementById('pet-hud'),
  videoEl: document.getElementById('pet-video'),
  assetBase: '/assets/pet/',
  webmBase: '/assets/webm/',
  mode: 'embedded',
});

const pill = document.getElementById('desktop-pill');
const errEl = document.getElementById('desktop-err');
const scaleRange = document.getElementById('scale-range');
const scaleVal = document.getElementById('scale-val');
const chkHud = document.getElementById('chk-hud');
const chkChime = document.getElementById('chk-chime');
const chkSpeech = document.getElementById('chk-speech');
const chkAmbient = document.getElementById('chk-ambient');
const chkMotion = document.getElementById('chk-motion');
const modeAttach = document.getElementById('mode-attach');
const modeDesktop = document.getElementById('mode-desktop');
const poseStand = document.getElementById('pose-stand');
const poseEars = document.getElementById('pose-ears');
const poseHead = document.getElementById('pose-head');
const poseAuto = document.getElementById('pose-auto');
const logBox = document.getElementById('event-log');
const sayInput = document.getElementById('say-input');

// Telemetry dashboard elements
const mModel = document.getElementById('m-model');
const mSpd = document.getElementById('m-spd');
const mSpdSub = document.getElementById('m-spd-sub');
const mCache = document.getElementById('m-cache');
const mCacheSub = document.getElementById('m-cache-sub');
const mCtx = document.getElementById('m-ctx');
const mCtxSub = document.getElementById('m-ctx-sub');
const mQuota = document.getElementById('m-quota');
const mQuotaSub = document.getElementById('m-quota-sub');
const mBudgetFill = document.getElementById('m-budget-fill');
const mChart = document.getElementById('m-chart');
const mModels = document.getElementById('m-models');

let currentCfg = {};

function renderStatus(state) {
  if (!state) return;
  const st = state.desktopStatus || 'stopped';
  if (st === 'running') {
    pill.textContent = '悬浮窗运行中';
    pill.classList.remove('off');
  } else if (st === 'restarting') {
    pill.textContent = '悬浮窗重连中…';
    pill.classList.remove('off');
  } else if (st === 'missing-electron') {
    pill.textContent = '缺少 Electron';
    pill.classList.add('off');
  } else {
    pill.textContent = '悬浮窗未启动';
    pill.classList.add('off');
  }

  if (state.desktopLastError) {
    errEl.textContent = state.desktopLastError;
    errEl.style.display = 'block';
  } else {
    errEl.style.display = 'none';
  }

  if (state.config) syncConfigUi(state.config);
  if (state.webmCatalog) {
    pet.setWebmCatalog(state.webmCatalog);
    const bar = document.getElementById('webm-demo-bar');
    if (bar) {
      const hasAny = Object.keys(state.webmCatalog).length > 0;
      bar.style.display = hasAny ? 'flex' : 'none';
      for (const b of bar.querySelectorAll('[data-webm]')) {
        b.style.display = state.webmCatalog[b.dataset.webm] ? 'inline-flex' : 'none';
      }
    }
  }
  if (state.metrics) renderMetrics(state.metrics, false);
  if (Array.isArray(state.events)) renderLog(state.events);
}

function renderMetrics(m, live = false) {
  if (!m) return;
  const today = m.today || {};
  const turn = m.turn || m.latestTurn || null;

  if (mModel) {
    mModel.textContent = turn?.modelShort || m.activeModelShort || '等待会话数据';
  }

  const spd = turn?.tokPerSec || today.avgTokPerSec || 0;
  if (mSpd) mSpd.textContent = spd > 0 ? `${spd.toFixed(1)} tok/s` : '-- tok/s';
  if (mSpdSub) {
    mSpdSub.textContent =
      today.avgTokPerSec > 0 ? `今日加权均速 ${today.avgTokPerSec.toFixed(1)} tok/s` : '等待首轮回复测速';
  }

  const hasPrompt = turn && turn.inputTokens + turn.cacheReadTokens > 0;
  const hit = hasPrompt ? turn.cacheHitRate : today.avgCacheHitRate || 0;
  if (mCache) mCache.textContent = hasPrompt || today.turns > 0 ? `${hit.toFixed(1)}%` : '--%';
  if (mCacheSub) {
    const avgHitTxt = today.turns > 0 ? `今日加权 ${(today.avgCacheHitRate || 0).toFixed(1)}% · ` : '';
    mCacheSub.textContent = `${avgHitTxt}省 ${formatTokens(today.savedCacheTokens || 0)}`;
  }

  const ctxPct = turn?.contextPct || 0;
  if (mCtx) mCtx.textContent = turn ? `${ctxPct.toFixed(1)}%` : '--%';
  if (mCtxSub) {
    if (turn) {
      const tag = turn.compacted ? '刚压缩' : turn.contextWindowCustom ? '手动' : '自动';
      mCtxSub.textContent = `${formatTokens(turn.totalContext)} / ${formatTokens(turn.contextWindow || 1_000_000)} (${tag})`;
    } else {
      mCtxSub.textContent = '0 / 1.00M (自动)';
    }
  }

  const used = today.billableUnits || 0;
  const budget = today.budgetUnits || 5_000_000;
  const budgetPct = Number(today.budgetPct) || 0;
  if (mQuota) mQuota.textContent = `${formatTokens(used)} / ${formatTokens(budget)}`;
  if (mQuotaSub) mQuotaSub.textContent = `${today.turns || 0} 轮 · 占预算 ${budgetPct.toFixed(1)}%`;

  if (mBudgetFill) {
    mBudgetFill.style.width = `${Math.min(100, Math.max(0, budgetPct))}%`;
    mBudgetFill.dataset.level = budgetPct >= 85 ? 'danger' : budgetPct >= 60 ? 'warn' : 'ok';
  }

  for (const btn of document.querySelectorAll('[data-budget]')) {
    btn.classList.toggle('active', Number(btn.dataset.budget) === budget);
  }
  const cwOverride = Number(m.contextWindowOverride ?? currentCfg.contextWindow) || 0;
  for (const btn of document.querySelectorAll('[data-ctxwin]')) {
    btn.classList.toggle('active', Number(btn.dataset.ctxwin) === cwOverride);
  }

  // Mini 12-turn sparkline
  if (mChart) {
    const list = Array.isArray(m.recentTurns) ? m.recentTurns.slice(-12) : [];
    const pad = Math.max(0, 12 - list.length);
    const maxSpd = Math.max(60, ...list.map((x) => x.tokPerSec || 0));
    const cols = [];
    for (let i = 0; i < pad; i++) {
      cols.push(`<div class="bar-col"><div class="bar-seg empty" style="height:4px"></div></div>`);
    }
    for (const item of list) {
      const h = item.tokPerSec > 0 ? Math.max(18, Math.round((item.tokPerSec / maxSpd) * 100)) : 22;
      const tip = `${item.modelShort || ''} | ${item.tokPerSec || '--'} tok/s | 缓存 ${Math.round(item.cacheHitRate || 0)}% | 吃额度 ${formatTokens(item.billableUnits)}`;
      cols.push(
        `<div class="bar-col" title="${escapeHtml(tip)}"><div class="bar-seg${item.cacheMissed ? ' miss' : ''}" style="height:${h}%"></div></div>`,
      );
    }
    mChart.innerHTML = cols.join('');
  }

  // Per-model breakdown chips
  if (mModels) {
    const entries = Object.entries(today.byModel || {});
    mModels.innerHTML = entries
      .sort((a, b) => b[1].billableUnits - a[1].billableUnits)
      .slice(0, 4)
      .map(
        ([name, st]) =>
          `<span class="model-chip">${escapeHtml(name)} · ${st.turns}轮 · ${formatTokens(st.billableUnits)}</span>`,
      )
      .join('');
  }

  if (!live) {
    pet.handleTelemetry({ live: false, turn: null, ...m });
  }
}

function syncConfigUi(cfg) {
  currentCfg = cfg;
  pet.applyConfig(cfg);
  const s = Number(cfg.scale) || 1.0;
  scaleRange.value = String(s);
  scaleVal.textContent = `${Math.round(s * 100)}%`;
  if (chkHud) chkHud.checked = cfg.hudEnabled !== false;
  if (chkChime) chkChime.checked = cfg.longTaskChime !== false;
  chkSpeech.checked = cfg.speechEnabled !== false;
  chkAmbient.checked = cfg.ambientEnabled !== false;
  chkMotion.checked = cfg.motionEnabled !== false;
  modeAttach.classList.toggle('active', cfg.anchorMode !== 'desktop');
  modeDesktop.classList.toggle('active', cfg.anchorMode === 'desktop');
  const sp = cfg.sidePose || 'auto';
  poseStand?.classList.toggle('active', !cfg.tuckEdge);
  poseEars?.classList.toggle('active', !!cfg.tuckEdge && sp === 'ears');
  poseHead?.classList.toggle('active', !!cfg.tuckEdge && sp === 'head');
  poseAuto?.classList.toggle('active', !!cfg.tuckEdge && sp === 'auto');
  for (const btn of document.querySelectorAll('[data-budget]')) {
    btn.classList.toggle('active', Number(btn.dataset.budget) === (Number(cfg.budgetUnits) || 5_000_000));
  }
  for (const btn of document.querySelectorAll('[data-ctxwin]')) {
    btn.classList.toggle('active', Number(btn.dataset.ctxwin) === (Number(cfg.contextWindow) || 0));
  }
}

function renderLog(events) {
  if (!events.length) return;
  logBox.innerHTML = events
    .slice(0, 15)
    .map((ev) => {
      const d = new Date(ev.ts || Date.now());
      const t = d.toTimeString().slice(0, 8);
      const label = [ev.type, ev.toolName, ev.error ? `ERR:${ev.error}` : '', ev.text].filter(Boolean).join(' · ');
      return `<div class="log-item"><span>${escapeHtml(label)}</span><span class="t">${t}</span></div>`;
    })
    .join('');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

async function refreshState() {
  try {
    const res = await fetch('/api/state');
    if (res.ok) renderStatus(await res.json());
  } catch {}
}

// Bind UI actions
document.getElementById('btn-start').onclick = async () => {
  await postApi('/api/desktop/toggle', { action: 'start' });
  await refreshState();
};
document.getElementById('btn-restart').onclick = async () => {
  await postApi('/api/desktop/toggle', { action: 'restart' });
  await refreshState();
};
document.getElementById('btn-stop').onclick = async () => {
  await postApi('/api/desktop/toggle', { action: 'stop' });
  await refreshState();
};
modeAttach.onclick = () => postApi('/api/config', { anchorMode: 'attach-agy', offsetX: 0, offsetY: 0 });
modeDesktop.onclick = () => postApi('/api/config', { anchorMode: 'desktop' });
document.getElementById('btn-reset-pos').onclick = () =>
  postApi('/api/config', { offsetX: 0, offsetY: 0, desktopX: null, desktopY: null, tuckEdge: false });
poseStand.onclick = () => postApi('/api/config', { tuckEdge: false, offsetX: 0 });
poseEars.onclick = () => postApi('/api/config', { tuckEdge: true, sidePose: 'ears', offsetX: 0 });
poseHead.onclick = () => postApi('/api/config', { tuckEdge: true, sidePose: 'head', offsetX: 0 });
poseAuto.onclick = () => postApi('/api/config', { tuckEdge: true, sidePose: 'auto', offsetX: 0 });

scaleRange.oninput = () => {
  const val = Number(scaleRange.value);
  scaleVal.textContent = `${Math.round(val * 100)}%`;
  pet.applyConfig({ scale: val });
};
scaleRange.onchange = () => postApi('/api/config', { scale: Number(scaleRange.value) });
if (chkHud) chkHud.onchange = () => postApi('/api/config', { hudEnabled: chkHud.checked });
if (chkChime) chkChime.onchange = () => postApi('/api/config', { longTaskChime: chkChime.checked });
chkSpeech.onchange = () => postApi('/api/config', { speechEnabled: chkSpeech.checked });
chkAmbient.onchange = () => postApi('/api/config', { ambientEnabled: chkAmbient.checked });
chkMotion.onchange = () => postApi('/api/config', { motionEnabled: chkMotion.checked });

for (const btn of document.querySelectorAll('[data-budget]')) {
  btn.onclick = () => postApi('/api/config', { budgetUnits: Number(btn.dataset.budget) });
}
for (const btn of document.querySelectorAll('[data-ctxwin]')) {
  btn.onclick = () => postApi('/api/config', { contextWindow: Number(btn.dataset.ctxwin) });
}
document.getElementById('btn-reset-metrics').onclick = async () => {
  await postApi('/api/metrics/reset', {});
  await refreshState();
};

for (const btn of document.querySelectorAll('[data-feed]')) {
  btn.onclick = () => postApi('/api/metrics/feed', { kind: btn.dataset.feed });
}

for (const btn of document.querySelectorAll('[data-webm]')) {
  btn.onclick = async () => {
    const clip = btn.dataset.webm;
    if (currentCfg.tuckEdge) {
      await postApi('/api/config', { tuckEdge: false, offsetX: 0 });
    }
    const labels = {
      eat_feast: '抱住大鱼干开炫！！啊呜啊呜～',
      full_roll: '嗝……小肚子圆滚滚的吃撑啦～',
      turbo: '超频涡轮冲刺！！发卡冒电光啦！',
      done: '完工撒花！！快给本猫加鸡腿！',
    };
    await postApi('/api/event', { type: 'play_webm', value: clip, text: labels[clip] || '', face: 'happy' });
  };
}

for (const btn of document.querySelectorAll('[data-ev]')) {
  btn.onclick = () => {
    const kind = btn.dataset.ev;
    const map = {
      greet: { type: 'SessionStart' },
      thinking: { type: 'PreInvocation' },
      tool_cmd: { type: 'PostToolUse', toolName: 'run_command', forceSay: true },
      tool_edit: { type: 'PostToolUse', toolName: 'edit_file', forceSay: true },
      error: { type: 'PostToolUse', toolName: 'run_command', error: 'exit status 1' },
      done: { type: 'Stop', terminationReason: 'NO_TOOL_CALL' },
      sleep: { type: 'sleep' },
      wake: { type: 'wake' },
      idle: { type: 'idle' },
    };
    void postApi('/api/event', map[kind] || { type: kind });
  };
}

async function sendSay() {
  const text = sayInput.value.trim();
  if (!text) return;
  sayInput.value = '';
  await postApi('/api/say', { text, face: 'smug', duration: 5.5 });
}
document.getElementById('btn-say').onclick = sendSay;
sayInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void sendSay();
});

async function boot() {
  await pet.init();
  await refreshState();
  setTimeout(() => pet.handleAgyEvent({ type: 'greet' }), 350);

  const es = new EventSource('/api/stream');
  es.onmessage = (msg) => {
    try {
      const payload = JSON.parse(msg.data);
      if (payload.kind === 'config') syncConfigUi(payload.data);
      else if (payload.kind === 'telemetry') {
        pet.handleTelemetry(payload.data);
        renderMetrics(payload.data, true);
      } else if (payload.kind === 'event') {
        pet.handleAgyEvent(payload.data);
        void refreshState();
      }
    } catch {}
  };
  setInterval(refreshState, 4500);
}

boot().catch((err) => console.error('[agy-catgirl-pet] panel boot failed:', err));
