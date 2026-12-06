import { CatgirlPet } from './pet-engine/pet-controller.js';

const desktop = window.petDesktop || null;
const serverUrl = desktop?.serverUrl || '';

const stageEl = document.getElementById('pet-stage');

const pet = new CatgirlPet({
  root: stageEl,
  glCanvas: document.getElementById('pet-gl'),
  fxCanvas: document.getElementById('pet-fx'),
  bubbleEl: document.getElementById('pet-bubble'),
  bubbleTextEl: document.getElementById('pet-bubble-text'),
  statusBadgeEl: document.getElementById('pet-badge'),
  hudEl: document.getElementById('pet-hud'),
  videoEl: document.getElementById('pet-video'),
  assetBase: `${serverUrl}/assets/pet/`,
  webmBase: `${serverUrl}/assets/webm/`,
  mode: desktop ? 'overlay' : 'embedded',
  onHitChange: (hit) => desktop?.setIgnore(!hit),
  onDragWindowStart: (dx, dy) => desktop?.dragStart(dx, dy),
  onDragWindow: (dx, dy) => desktop?.dragDelta(dx, dy),
  onDragWindowEnd: () => desktop?.dragEnd(),
  onRequestContextMenu: () => desktop?.openContextMenu(),
});

async function boot() {
  await pet.init();

  // Load initial config, telemetry snapshot & optional Phase-2 webm video catalog
  try {
    const [cfgRes, webmRes, metricsRes] = await Promise.all([
      fetch(`${serverUrl}/api/config`),
      fetch(`${serverUrl}/api/webm-list`),
      fetch(`${serverUrl}/api/metrics`),
    ]);
    if (cfgRes.ok) pet.applyConfig(await cfgRes.json());
    if (webmRes.ok) pet.setWebmCatalog(await webmRes.json());
    if (metricsRes.ok) {
      const m = await metricsRes.json();
      pet.handleTelemetry({ live: false, turn: null, ...m });
    }
  } catch {}

  // Greet smoothly on boot
  setTimeout(() => pet.handleAgyEvent({ type: 'greet' }), 450);

  // Connect live SSE event stream from local Pet Hub / AGY Sidecar
  function connectStream() {
    const es = new EventSource(`${serverUrl}/api/stream`);
    es.onmessage = (msg) => {
      try {
        const payload = JSON.parse(msg.data);
        if (payload.kind === 'config') {
          pet.applyConfig(payload.data);
        } else if (payload.kind === 'telemetry') {
          pet.handleTelemetry(payload.data);
        } else if (payload.kind === 'event') {
          pet.handleAgyEvent(payload.data);
        }
      } catch {}
    };
    es.onerror = () => {
      es.close();
      setTimeout(connectStream, 2000);
    };
  }
  connectStream();

  desktop?.onCursorPoint?.((pt) => {
    if (!pt || typeof pt.x !== 'number' || typeof pt.y !== 'number') return;
    pet.updateExternalCursor?.(pt.x, pt.y);
  });

  // Listen to Electron tray / context menu commands
  desktop?.onDesktopCommand((cmd) => {
    if (!cmd) return;
    if (cmd.type === 'poke') pet.handleAgyEvent({ type: 'say', face: 'smug', text: pet.speech.pick('poke'), duration: 4.5 });
    else if (cmd.type === 'toggle-sleep') {
      if (pet.st.asleep) pet.wakeUp(true);
      else pet.enterSleep(true);
    } else if (cmd.type === 'tuck') {
      pet.handleAgyEvent({ type: 'tuck', value: !!cmd.value });
    } else if (cmd.type === 'side-pose') {
      pet.applyConfig({ tuckEdge: !!cmd.tuckEdge, sidePose: cmd.sidePose || 'auto' });
    } else if (cmd.type === 'reset-hit') {
      pet.resetHitState?.();
    } else if (cmd.type === 'set-visible') {
      const vis = !!cmd.visible;
      stageEl.style.visibility = vis ? 'visible' : 'hidden';
      pet.setRenderPaused?.(!vis);
      pet.resetHitState?.();
    }
  });
  // Ask the main process to replay the current visibility now that the listener is live.
  desktop?.notifyReady?.();
}

boot().catch((err) => console.error('[agy-catgirl-pet] overlay boot failed:', err));
