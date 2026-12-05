import { CatgirlPet } from './pet-engine/pet-controller.js';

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
  videoEl: document.getElementById('pet-video'),
  assetBase: '/assets/pet/',
  webmBase: '/assets/webm/',
  mode: 'embedded',
});

const pill = document.getElementById('desktop-pill');
const errEl = document.getElementById('desktop-err');
const scaleRange = document.getElementById('scale-range');
const scaleVal = document.getElementById('scale-val');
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

let currentCfg = {};

function renderStatus(state) {
  if (!state) return;
  const st = state.desktopStatus || 'stopped';
  if (st === 'running') {
    pill.textContent = '悬浮窗运行中';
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
  if (Array.isArray(state.events)) renderLog(state.events);
}

function syncConfigUi(cfg) {
  currentCfg = cfg;
  pet.applyConfig(cfg);
  const s = Number(cfg.scale) || 1.0;
  scaleRange.value = String(s);
  scaleVal.textContent = `${Math.round(s * 100)}%`;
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
chkSpeech.onchange = () => postApi('/api/config', { speechEnabled: chkSpeech.checked });
chkAmbient.onchange = () => postApi('/api/config', { ambientEnabled: chkAmbient.checked });
chkMotion.onchange = () => postApi('/api/config', { motionEnabled: chkMotion.checked });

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
      else if (payload.kind === 'event') {
        pet.handleAgyEvent(payload.data);
        void refreshState();
      }
    } catch {}
  };
  setInterval(refreshState, 4000);
}

boot().catch((err) => console.error('[agy-catgirl-pet] panel boot failed:', err));
