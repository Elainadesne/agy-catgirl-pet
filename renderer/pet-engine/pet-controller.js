// AGY Catgirl Pet Controller: WebGL2 soft-mesh rig + 2D FX + spring physics + headpat/poke/drag + AGY event reactions + optional .webm hybrid slot
import { Gfx, loadBitmap, shadowCanvas } from './gl.js';
import { CAT_FILES, CatRig, OPTIONAL_FILES, OPTIONAL_PROPS, R, SIDE, TH, TW, clamp, lerp } from './rig.js';
import { PetEffects } from './effects.js';
import { SpeechBank, formatTokens, toolCategory } from './dialogue.js';

const spring = (k, d) => ({ x: 0, v: 0, k, d });
function stepSpring(s, target, dt) {
  const a = s.k * (target - s.x) - s.d * s.v;
  s.v += a * dt;
  s.x += s.v * dt;
}
const wind = (t, a, b) => Math.sin(t * a) * 0.6 + Math.sin(t * b + 1.3) * 0.4;

const FACES = ['base', 'smug', 'happy', 'focus', 'shock', 'eat', 'full'];
const TURN_PX = 6;
const RUB_WINDOW = 1.25;
const SHY_SECS = 3.2;

function playSoftChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [880, 1174.66];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.34);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.36);
    });
    setTimeout(() => ctx.close().catch(() => {}), 700);
  } catch {}
}

export class CatgirlPet {
  constructor(opts) {
    this.root = opts.root;
    this.glCanvas = opts.glCanvas;
    this.fxCanvas = opts.fxCanvas;
    this.bubbleEl = opts.bubbleEl;
    this.bubbleTextEl = opts.bubbleTextEl;
    this.statusBadgeEl = opts.statusBadgeEl || null;
    this.statusBadgeTextEl = opts.statusBadgeTextEl || this.statusBadgeEl?.querySelector('#pet-badge-text') || null;
    this.hudEl = opts.hudEl || null;
    this.videoEl = opts.videoEl || null;
    this.assetBase = opts.assetBase || '/assets/pet/';
    this.webmBase = opts.webmBase || '/assets/webm/';
    this.mode = opts.mode || 'embedded'; // 'overlay' | 'embedded'
    this.onHitChange = opts.onHitChange || null;
    this.onRequestContextMenu = opts.onRequestContextMenu || null;
    this.onDragWindowStart = opts.onDragWindowStart || null;
    this.onDragWindow = opts.onDragWindow || null;
    this.onDragWindowEnd = opts.onDragWindowEnd || null;

    this.rig = new CatRig();
    this.fx = new PetEffects();
    this.speech = new SpeechBank();

    this.gfx = null;
    this.fxCtx = this.fxCanvas.getContext('2d');
    this.textures = {};
    this.bitmaps = {};
    this.webmMap = {}; // actionName -> filename.webm (Phase 2 hybrid ready)
    this.activeVideo = null;

    this.config = {
      scale: 1.0,
      speechEnabled: true,
      ambientEnabled: true,
      motionEnabled: true,
      hudEnabled: true,
      longTaskChime: true,
      idleSleepSec: 90,
      tuckEdge: false,
      sidePose: 'auto', // 'auto' (闲置只露耳朵,悬停/工作露脑袋) | 'ears' (完全不管只露耳朵) | 'head' (常驻露脑袋)
    };

    this.S = {
      head: spring(58, 10.5),
      hx: spring(48, 11),
      gazeX: spring(38, 9),
      gazeY: spring(38, 9),
      earL: spring(130, 7.5),
      earR: spring(120, 7.5),
      ahoge: spring(95, 4.6),
      tail: spring(30, 3.0),
      hairL: spring(20, 3.2),
      hairR: spring(20, 3.2),
      armL: spring(42, 6.8),
      armR: spring(42, 6.8),
      skirt: spring(28, 3.8),
    };

    this.st = {
      t: 0,
      w: 300,
      h: 380,
      dpr: 1,
      piv: [...R.feet],
      P: [150, 360],
      groundY: 360,
      rot: 0,
      rotV: 0,
      sq: 1,
      sqV: 0,
      hopY: 0,
      hopVy: 0,
      hopX: 0,
      hopVx: 0,
      sideMode: false,
      sidePeek: 1,
      sideEdgeX: 288,
      sideCenterY: 160,
      pawNudge: 0,
      tuck: 0,
      tuckTarget: 0,
      peek: 0,
      expr: { base: 1, smug: 0, happy: 0, focus: 0, shock: 0, eat: 0, full: 0, blink: 0, talk: 0 },
      wantFace: 'base',
      faceHoldUntil: 0,
      eatUntil: 0,
      turboUntil: 0,
      budgetWarned: false,
      telemetry: null,
      blinkAt: 2.6,
      blinkT: -1,
      doubleBlink: false,
      earTwitchAt: 3.4,
      workState: 'idle', // idle | thinking | working | error | done
      toolKind: 'tool_generic',
      workUntil: 0,
      asleep: false,
      idleSec: 0,
      ambientAt: 42,
      sleepTalkAt: 35,
      // Pointer & interaction
      ptr: [-999, -999],
      ptrPrev: [-999, -999],
      ptrVx: 0,
      ptrOver: false,
      hoverGlow: 0,
      dragging: false,
      dragStartScreen: [0, 0],
      dragLastScreen: [0, 0],
      dragMoved: false,
      dragVelX: 0,
      // Headpat state
      pat: 0,
      patSec: 0,
      shyCooldown: 0,
      rub: { turns: [], x: -1, dir: 0, run: 0, last: -9 },
      // Speech bubble
      talkUntil: 0,
      bubbleUntil: 0,
      lastClickAt: 0,
    };

    this._raf = 0;
    this._lastTs = 0;
    this._disposed = false;
    this._lastReportedHit = null;
  }

  async init() {
    const gl = this.glCanvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('WebGL2 not available');
    this.gfx = new Gfx(gl);
    for (const m of this.rig.meshes()) this.gfx.add(m);

    // Load all catgirl WebP sprites in parallel (always premultiplied for WebGL2 ONE/ONE_MINUS_SRC_ALPHA)
    const bust = `?v=${Date.now()}`;
    const entries = Object.entries(CAT_FILES);
    const loaded = await Promise.all(
      entries.map(async ([key, file]) => {
        const url = `${this.assetBase}${file}${bust}`;
        const bmp = await loadBitmap(url, false);
        return [key, bmp];
      }),
    );

    for (const [key, bmp] of loaded) {
      this.bitmaps[key] = bmp;
      this.textures[key] = this.gfx.texture(bmp, bmp.width, bmp.height);
    }

    // Query existing files in assets/pet/ first so uninstalled optional extras never spam 404s
    let existingAssets = null;
    try {
      const apiBase = this.assetBase.replace(/\/assets\/pet\/?$/, '');
      const res = await fetch(`${apiBase}/api/optional-assets`);
      if (res.ok) existingAssets = await res.json();
    } catch {}

    // Load optional layers (cat_side_arms, cat_face_eat, cat_face_full) if present on disk
    for (const [key, file] of Object.entries(OPTIONAL_FILES)) {
      if (existingAssets && !existingAssets[file]) continue;
      try {
        const bmp = await loadBitmap(`${this.assetBase}${file}${bust}`, false);
        this.bitmaps[key] = bmp;
        this.textures[key] = this.gfx.texture(bmp, bmp.width, bmp.height);
      } catch {
        // Optional layer not installed yet — engine falls back smoothly
      }
    }

    // Load optional 2D FX props (e.g. prop_fish_token.webp) if present on disk
    for (const [key, file] of Object.entries(OPTIONAL_PROPS)) {
      if (existingAssets && !existingAssets[file]) continue;
      try {
        const bmp = await loadBitmap(`${this.assetBase}${file}${bust}`, true);
        this.fx.setPropImage(key, bmp);
      } catch {
        // Fallback vector cyber-fish renders cleanly
      }
    }

    // Build quarter-res alpha hitmap from cat_base
    const baseBmp = this.bitmaps.base;
    const hw = Math.ceil(baseBmp.width / 4);
    const hh = Math.ceil(baseBmp.height / 4);
    const hc = document.createElement('canvas');
    hc.width = hw;
    hc.height = hh;
    const hctx = hc.getContext('2d', { willReadFrequently: true });
    hctx.drawImage(baseBmp, 0, 0, hw, hh);
    const imgData = hctx.getImageData(0, 0, hw, hh);
    this.rig.buildHit(imgData.data, hw, hh);

    // Upload soft floor shadow texture
    const shC = shadowCanvas();
    this.textures.shadow = this.gfx.texture(shC, shC.width, shC.height);

    // Handle WebGL context restore cleanly
    this.glCanvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.gfx.forget();
    });
    this.glCanvas.addEventListener('webglcontextrestored', () => {
      this.gfx.build();
      for (const [key, bmp] of Object.entries(this.bitmaps)) {
        this.textures[key] = this.gfx.texture(bmp, bmp.width, bmp.height);
      }
      const sc = shadowCanvas();
      this.textures.shadow = this.gfx.texture(sc, sc.width, sc.height);
    });

    this._bindInput();
    this.resize();
    window.addEventListener('resize', () => this.resize());

    this._lastTs = performance.now();
    this._loop(this._lastTs);
  }

  applyConfig(partial) {
    Object.assign(this.config, partial || {});
    if (typeof partial?.tuckEdge === 'boolean') {
      this.setSideMode(partial.tuckEdge);
    }
    this._syncHudVisibility();
    this.resize();
  }

  _syncHudVisibility() {
    if (!this.hudEl) return;
    const show = this.config.hudEnabled !== false;
    this.hudEl.classList.toggle('hidden', !show);
    this.hudEl.classList.toggle('side-mode', !!this.st.sideMode);
  }

  setSideMode(enabled) {
    const next = !!enabled;
    this.st.sideMode = next;
    this.st.tuckTarget = next ? 1 : 0;
    this.bubbleEl?.classList.toggle('side-mode', next);
    this.hudEl?.classList.toggle('side-mode', next);
    if (next) {
      this._stopWebm();
      this.st.piv = [356, SIDE.edge];
      this.st.rot = -Math.PI / 2;
      this.st.rotV = 0;
      this.st.P = [this.st.w, this.st.h * 0.56];
    } else {
      this.st.piv = [...R.feet];
      this.st.rot = 0;
      this.st.rotV = 0;
      this.st.P = [this.st.w * (this.mode === 'embedded' ? 0.5 : 0.52), this.st.groundY];
    }
  }

  setWebmCatalog(map) {
    this.webmMap = map && typeof map === 'object' ? map : {};
  }

  resize() {
    const rect = this.root.getBoundingClientRect();
    const w = Math.max(160, Math.round(rect.width || window.innerWidth || 300));
    const h = Math.max(200, Math.round(rect.height || window.innerHeight || 380));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.st.w = w;
    this.st.h = h;
    this.st.dpr = dpr;

    for (const c of [this.glCanvas, this.fxCanvas]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
    }
    this.gfx.gl.viewport(0, 0, this.glCanvas.width, this.glCanvas.height);
    this.gfx.res = [w, h];
    this.gfx.off = [0, 0];
    this.fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Position feet (standing, reserving crisp bottom clearance for the always-on mini telemetry pill)
    const hudReserve = this.hudEl && this.config.hudEnabled !== false ? 36 : 14;
    this.st.groundY = this.mode === 'embedded' ? h - 38 : h - hudReserve;
    const s = this.spriteScale();
    // Reserve ~30 texture-px on right edge for the gripping fingertips to hook cleanly over the sidebar edge!
    this.st.sideEdgeX = w - Math.max(10, Math.round(30 * s));
    this.st.sideCenterY = h * 0.56;
    if (this.st.sideMode) {
      this.st.piv = [356, SIDE.edge];
      this.st.P[0] = this.st.sideEdgeX;
      this.st.P[1] = this.st.sideCenterY;
    } else {
      this.st.piv = [...R.feet];
      this.st.P[0] = w * (this.mode === 'embedded' ? 0.5 : 0.52);
      this.st.P[1] = this.st.groundY;
    }
    this._syncVideoRect();
  }

  _syncVideoRect() {
    if (!this.videoEl) return;
    const h = Math.round(this.figHeight() * 1.03);
    const anchorX = Math.round(this.st.w * (this.mode === 'embedded' ? 0.5 : 0.52));
    const bottomPx = Math.max(4, Math.round(this.st.h - this.st.groundY - h * 0.045));
    this.videoEl.style.height = `${h}px`;
    this.videoEl.style.left = `${anchorX}px`;
    this.videoEl.style.bottom = `${bottomPx}px`;
  }

  figHeight() {
    if (this.st.sideMode) {
      // Slightly larger head/shoulder scale when peeking out sideways from the sidebar!
      const baseH = Math.min(this.st.h * 1.18, this.st.w * 1.05);
      return clamp(baseH * this.config.scale, 180, Math.max(240, this.st.h * 1.45));
    }
    const maxByBox = Math.min(this.st.h * 0.7, this.st.w * 1.15);
    return clamp(maxByBox * this.config.scale, 120, Math.max(180, this.st.h - 70));
  }

  spriteScale() {
    return this.figHeight() / TH;
  }

  toScreen(tx, ty) {
    const st = this.st;
    const s = this.spriteScale();
    const c = Math.cos(st.rot);
    const n = Math.sin(st.rot);
    const sx = Math.sqrt(Math.max(0.4, 2 - st.sq));
    const lx = (tx - st.piv[0]) * s * sx;
    const ly = (ty - st.piv[1]) * s * st.sq;
    return [st.P[0] + lx * c - ly * n, st.P[1] + lx * n + ly * c];
  }

  toTex(X, Y) {
    const st = this.st;
    const s = this.spriteScale();
    const c = Math.cos(-st.rot);
    const n = Math.sin(-st.rot);
    const dx = X - st.P[0];
    const dy = Y - st.P[1];
    const lx = dx * c - dy * n;
    const ly = dx * n + dy * c;
    const sx = Math.sqrt(Math.max(0.4, 2 - st.sq));
    return [st.piv[0] + lx / (s * sx), st.piv[1] + ly / (s * st.sq)];
  }

  hitTest(x, y) {
    if (this.st.sideMode) {
      const s = this.spriteScale();
      const edgeX = this.st.sideEdgeX;
      const cy = this.st.sideCenterY;
      // Always hit-test the two permanently-gripping paws along the right edge!
      const onLeftPaw =
        x >= edgeX - 54 * s &&
        x <= this.st.w &&
        y >= cy + (356 - 274) * s &&
        y <= cy + (356 - 176) * s;
      const onRightPaw =
        x >= edgeX - 54 * s &&
        x <= this.st.w &&
        y >= cy + (356 - 550) * s &&
        y <= cy + (356 - 452) * s;
      if (onLeftPaw || onRightPaw) return true;
      if (x > edgeX) return false;
      const [tx, ty] = this.toTex(x, y);
      if (ty > SIDE.edge + 12) return false;
      if (this.rig.opaque(tx, ty)) return true;
      if (tx >= 295 && tx <= 445 && ty >= 52 && ty <= 184) return true;
      return false;
    }
    const [tx, ty] = this.toTex(x, y);
    if (this.rig.opaque(tx, ty)) return true;
    if (tx >= 295 && tx <= 445 && ty >= 52 && ty <= 184) return true;
    if (tx >= 435 && tx <= 605 && ty >= 875 && ty <= 1045) return true;
    return false;
  }

  onHead(x, y) {
    if (!this.hitTest(x, y)) return false;
    const [, ty] = this.toTex(x, y);
    return ty < R.neck[1] - 40;
  }

  // --- Public Event Drivers (called from AGY Hooks SSE or Aux Pane buttons) ---

  handleAgyEvent(ev) {
    if (!ev || !ev.type) return;
    const st = this.st;
    st.idleSec = 0;

    if (ev.type === 'say') {
      if (ev.face && FACES.includes(ev.face)) this.setFace(ev.face, ev.duration || 5);
      if (ev.text) this.say(ev.text, ev.duration || 5.5);
      return;
    }

    if (ev.type === 'sleep') {
      this.enterSleep(true);
      return;
    }
    if (ev.type === 'wake') {
      this.wakeUp(true);
      return;
    }
    if (ev.type === 'tuck') {
      this.setSideMode(!!ev.value);
      this.say(this.speech.pick(ev.value ? 'tuck_edge' : 'wake'), 4, ev.value ? 'smug' : 'happy');
      return;
    }

    if (st.asleep) this.wakeUp(false);

    switch (ev.type) {
      case 'SessionStart':
      case 'greet': {
        st.workState = 'idle';
        this.hop(14);
        this.setFace('smug', 5);
        this._pulseEars(0.18, -0.14);
        this.say(ev.text || this.speech.pick('greet'), 5.5);
        this.playOptionalWebm('greet');
        break;
      }
      case 'PreInvocation':
      case 'thinking': {
        st.workState = 'thinking';
        st.workUntil = st.t + 60;
        this.setFace('focus', 60);
        this._pulseEars(0.14, -0.12);
        this.S.ahoge.v += 2.2;
        this._setBadge('思考中');
        if (!ev.silent) this.say(ev.text || this.speech.pick('thinking'), 5.0);
        this.playOptionalWebm('thinking');
        break;
      }
      case 'PreToolUse': {
        st.workState = 'working';
        st.toolKind = toolCategory(ev.toolName || ev.toolKind || '');
        st.workUntil = st.t + 35;
        this.setFace('focus', 25);
        this.S.armL.v -= 0.7;
        this.S.armR.v += 0.7;
        this._setBadge(ev.toolName ? `执行 ${ev.toolName}` : '干活中');
        break;
      }
      case 'PostToolUse':
      case 'tool': {
        if (ev.error) {
          st.workState = 'error';
          st.workUntil = st.t + 9;
          this.hop(16);
          this.setFace('shock', 6.5);
          this._pulseEars(-0.22, 0.22);
          this.S.tail.v += 3.6;
          this.fx.spawnErrorPuff(...this.toScreen(...R.headTop));
          this._setBadge('报错炸毛');
          const detail = ev.toolName ? `（${ev.toolName}）` : '';
          this.say((ev.text || this.speech.pick('error')) + detail, 6.5);
          this.playOptionalWebm('error');
        } else {
          st.workState = 'working';
          st.toolKind = toolCategory(ev.toolName || ev.toolKind || '');
          st.workUntil = st.t + 25;
          this.setFace('focus', 20);
          this.S.armL.v -= 1.2;
          this.S.armR.v += 1.2;
          this.S.tail.v += 1.4;
          this._setBadge(ev.toolName ? `执行 ${ev.toolName}` : '干活中');
          // Avoid spamming bubble on rapid consecutive tool calls
          if (st.t > st.bubbleUntil - 1.2 || ev.forceSay) {
            this.say(ev.text || this.speech.pick(st.toolKind), 4.5);
          }
          this.playOptionalWebm('working');
        }
        break;
      }
      case 'PostInvocation': {
        if (st.workState === 'thinking' || st.workState === 'working') {
          st.workUntil = st.t + 12;
        }
        break;
      }
      case 'Stop':
      case 'done': {
        const reason = String(ev.terminationReason || 'NO_TOOL_CALL');
        const longSec = Number(ev.longTaskSec) || 0;
        if (reason === 'MAX_TOKEN_BUDGET_EXCEEDED') {
          st.workState = 'error';
          st.workUntil = st.t + 9;
          this.setFace('full', 7);
          this.fx.triggerFullSteam(5);
          this.fx.spawnErrorPuff(...this.toScreen(...R.headTop));
          this._setBadge('额度上限');
          this.say('吃不动啦！本轮触发 Token 上限停机了，快看看上下文吧！', 7, 'shock');
        } else if (reason === 'ERROR' || ev.error) {
          st.workState = 'error';
          st.workUntil = st.t + 8;
          this.setFace('shock', 6);
          this.fx.spawnErrorPuff(...this.toScreen(...R.headTop));
          this._setBadge('执行异常');
          this.say(ev.text || this.speech.pick('error'), 6);
        } else if (reason === 'USER_CANCELED') {
          st.workState = 'idle';
          this.setFace('smug', 5);
          this._setBadge('');
          this.say(ev.text || this.speech.pick('cancel'), 4.8);
        } else {
          st.workState = 'done';
          st.workUntil = st.t + 6;
          this.hop(18);
          this.setFace('happy', 5.2);
          this.fx.burstStars(...this.toScreen(...R.headTop), 11);
          this._pulseEars(0.2, -0.18);
          this._setBadge(longSec >= 20 ? `耗时 ${Math.round(longSec)}s 完工` : '完工');
          if (longSec >= 20) {
            if (this.mode === 'overlay' && this.config.longTaskChime !== false) playSoftChime();
            this.say(ev.text || this.speech.pick('long_task_done', { sec: Math.round(longSec) }), 6.8, 'happy');
          } else {
            this.say(ev.text || this.speech.pick('done'), 5.8);
          }
          this.playOptionalWebm('done');
        }
        break;
      }
      case 'stall': {
        const sec = Number(ev.elapsedSec) || 25;
        this.setFace('shock', 5);
        this._pulseEars(-0.16, 0.16);
        this.fx.spawnErrorPuff(...this.toScreen(...R.headTop));
        this._setBadge(`已等 ${sec}s`, 'shock');
        this.say(ev.text || this.speech.pick('stall', { sec }), 6.5, 'shock');
        break;
      }
      case 'play_webm': {
        if (ev.text) this.say(ev.text, 5.0, ev.face || 'happy');
        if (ev.value) this.playOptionalWebm(String(ev.value));
        break;
      }
      case 'idle': {
        this._stopWebm();
        st.workState = 'idle';
        this.setFace('base', 0);
        this._setBadge('');
        break;
      }
      default:
        break;
    }
  }

  // --- Real-Time Telemetry & Quota-Eating Reaction Driver ---

  handleTelemetry(payload) {
    if (!payload) return;
    const st = this.st;
    st.telemetry = payload;
    this._updateHud(payload);

    if (payload.reset) {
      st.budgetWarned = false;
      this.say('今日猫粮账单清零啦，重新记账！', 4.0, 'smug');
      return;
    }

    if (!payload.live || !payload.turn) return;
    const turn = payload.turn;
    const today = payload.today || {};
    st.idleSec = 0;
    if (st.asleep) this.wakeUp(false);

    // 1. /compact checkpoint breeze celebration
    if (turn.compacted) {
      this.hop(15);
      this.setFace('happy', 5.0);
      this._pulseEars(0.22, -0.2);
      this.fx.triggerCompactBreeze(...this.toScreen(...R.faceCenter));
      this._setBadge('上下文瘦身', 'happy');
      this.say(this.speech.pick('compact_done'), 5.6, 'happy');
      return;
    }

    // 2. Turbo speed boost (high effective tok/s)
    if (turn.turbo) {
      st.turboUntil = st.t + 2.8;
      this.fx.triggerTurbo(2.8);
      this.S.ahoge.v += 4.2;
      this.S.hairL.v -= 28;
      this.S.hairR.v -= 24;
      this.playOptionalWebm('turbo');
    }

    // 3. Cache shield or Cache Miss sparks
    if (turn.cacheMissed) {
      this.fx.triggerCacheMiss(...this.toScreen(...R.hairpin));
      this.S.tail.v += 3.5;
      this._pulseEars(-0.24, 0.24);
    } else if (turn.cacheHitRate >= 85 && turn.cacheReadTokens >= 15_000) {
      this.fx.triggerCacheShield(...this.toScreen(...R.hairpin));
    }

    // 4. Quota-Eating parabolic fish/token meal animation!
    const bill = turn.billableUnits || 0;
    const mealSize = turn.mealSize || 'snack';
    const isFeast = mealSize === 'feast';
    const count = isFeast ? 7 : mealSize === 'meal' ? 4 : 2;
    const fromX = st.sideMode ? 12 : 16;
    const fromY = st.sideMode ? st.sideCenterY - 12 : Math.max(80, st.h * 0.44);
    const label = turn.cacheMissed
      ? `暴吃 ${formatTokens(turn.inputTokens)}!`
      : isFeast
        ? `大餐 +${formatTokens(bill)}`
        : `+${formatTokens(bill)}`;

    st.eatUntil = st.t + 1.4 + count * 0.14;
    this.setFace('eat', 1.8 + count * 0.14);

    this.fx.spawnQuotaMeal({
      fromX,
      fromY,
      count,
      gold: isFeast,
      label,
      onBite: (isLast, gold) => {
        st.sqV = gold ? -4.2 : -2.9;
        this.S.ahoge.v += gold ? 2.8 : 1.5;
        this._pulseEars(0.14, -0.14);
        st.talkUntil = Math.max(st.talkUntil, st.t + 0.35);
        if (isLast && (isFeast || (today.budgetPct || 0) >= 85)) {
          this.setFace('full', 4.6);
          this.fx.triggerFullSteam(4.2);
          this.playOptionalWebm(isFeast ? 'eat_feast' : 'full_roll');
        }
      },
    });

    // 5. Pick the single highest-priority snarky telemetry roast (avoid spamming over fresh errors)
    const vars = {
      cost: formatTokens(bill),
      inp: formatTokens(turn.inputTokens),
      saved: formatTokens(Math.round((turn.cacheReadTokens || 0) * 0.9)),
      hit: Math.round(turn.cacheHitRate || 0),
      spd: turn.tokPerSec ? turn.tokPerSec.toFixed(1) : '--',
      pct: Math.round(turn.contextPct || 0),
      ctx: formatTokens(turn.totalContext),
      model: turn.modelShort || turn.model || '新模型',
    };

    const budgetPct = Number(today.budgetPct) || 0;
    if (turn.cacheMissed) {
      this.setFace('shock', 5.5);
      this._setBadge('缓存全掉!', 'shock');
      this.say(this.speech.pick('cache_miss', vars), 6.5, 'shock');
    } else if (turn.contextWarn >= 85) {
      this._setBadge(`上下文 ${vars.pct}%`, 'shock');
      this.say(this.speech.pick('context_warn_85', vars), 6.5, 'shock');
    } else if (budgetPct >= 85 && !st.budgetWarned && !turn.simulated) {
      st.budgetWarned = true;
      this.setFace('full', 5.5);
      this.fx.triggerFullSteam(4.8);
      this._setBadge(`预算 ${Math.round(budgetPct)}%`, 'shock');
      this.say(this.speech.pick('budget_high', { pct: Math.round(budgetPct) }), 6.5, 'shock');
    } else if (turn.turbo) {
      this._setBadge(`涡轮 ${vars.spd}/s`, 'focus');
      this.say(this.speech.pick('speed_turbo', vars), 5.4, 'focus');
    } else if (isFeast) {
      this._setBadge(`吃撑 +${vars.cost}`, 'happy');
      this.say(this.speech.pick('eat_feast', vars), 6.0, 'happy');
    } else if (turn.contextWarn >= 65) {
      this._setBadge(`上下文 ${vars.pct}%`, 'focus');
      this.say(this.speech.pick('context_warn_65', vars), 5.6, 'focus');
    } else if (turn.modelChanged) {
      const heavy = /neon|pro|opus|xhigh|ultra|max/i.test(turn.model || '');
      this.say(this.speech.pick(heavy ? 'model_switch_heavy' : 'model_switch_light', vars), 5.4, 'smug');
    } else if (turn.cacheHitRate >= 85 && turn.cacheReadTokens >= 15_000 && (turn.simulated || st.t > st.bubbleUntil - 0.8)) {
      this._setBadge(`缓存 ${vars.hit}%`, 'focus');
      this.say(this.speech.pick('cache_hit_high', vars), 5.0, 'happy');
    } else if (turn.simulated || st.t > st.bubbleUntil - 0.4) {
      const key = mealSize === 'meal' ? 'eat_meal' : 'eat_snack';
      this.say(this.speech.pick(key, vars), 4.6, 'happy');
    }
  }

  _updateHud(payload) {
    if (!this.hudEl) return;
    const today = payload.today || {};
    const turn = payload.turn || payload.latestTurn || null;
    const spdEl = this.hudEl.querySelector('#hud-spd');
    const cacheEl = this.hudEl.querySelector('#hud-cache');
    const ctxEl = this.hudEl.querySelector('#hud-ctx');
    const quotaEl = this.hudEl.querySelector('#hud-quota');
    const barEl = this.hudEl.querySelector('#hud-bar-fill');

    const spd = turn?.tokPerSec || today.avgTokPerSec || 0;
    const hit = turn && (turn.inputTokens + turn.cacheReadTokens > 0) ? turn.cacheHitRate : today.avgCacheHitRate || 0;
    const ctxPct = turn ? Math.min(100, Math.max(0, Number(turn.contextPct) || 0)) : 0;
    const used = today.billableUnits || 0;

    if (spdEl) spdEl.textContent = spd > 0 ? `⚡${spd.toFixed(0)}/s` : '⚡--/s';
    if (cacheEl) cacheEl.textContent = hit > 0 || turn?.cacheMissed ? `💾${Math.round(hit)}%` : '💾--%';
    if (ctxEl) ctxEl.textContent = turn ? `🧠${ctxPct >= 100 ? '100' : ctxPct.toFixed(1)}%` : '🧠--%';
    if (quotaEl) quotaEl.textContent = `🐟${formatTokens(used)}`;

    // Progress bar under the pet tracks active context window % so it aligns with AGY's context gauge
    if (barEl) {
      barEl.style.width = `${ctxPct}%`;
      barEl.dataset.level = ctxPct >= 85 ? 'danger' : ctxPct >= 60 ? 'warn' : 'ok';
    }

    const tipParts = [
      payload.activeModelShort ? `模型 ${payload.activeModelShort}` : '',
      spd > 0 ? `有效速度 ${spd.toFixed(1)} tok/s` : '',
      `缓存命中 ${Math.round(hit)}% (今日加权 ${(today.avgCacheHitRate || 0).toFixed(1)}%)`,
      turn?.totalContext
        ? `上下文 ${formatTokens(turn.totalContext)}/${formatTokens(turn.contextWindow || 512_000)} (${ctxPct.toFixed(1)}%)`
        : '',
      `今日已吃 ${formatTokens(used)} / ${formatTokens(today.budgetUnits || 5_000_000)} (${Math.round(today.budgetPct || 0)}%)`,
    ].filter(Boolean);
    this.hudEl.title = tipParts.join(' · ');

    if (payload.live && turn) {
      const flashCls = turn.cacheMissed
        ? 'flash-miss'
        : turn.turbo
          ? 'flash-turbo'
          : turn.mealSize === 'feast'
            ? 'flash-feast'
            : 'flash-eat';
      this.hudEl.classList.remove('flash-miss', 'flash-turbo', 'flash-feast', 'flash-eat');
      void this.hudEl.offsetWidth;
      this.hudEl.classList.add(flashCls);
    }
  }

  playOptionalWebm(actionName) {
    // Full-body transparent WebM clips play in standing mode; side-edge peek keeps its 90° rig + redrawn expressions!
    if (!this.videoEl || this.st.sideMode) return false;
    const file = this.webmMap[actionName];
    if (!file) return false;
    this._syncVideoRect();
    this.activeVideo = actionName;
    const nextUrl = `${this.webmBase}${encodeURIComponent(file)}`;
    if (this.videoEl.getAttribute('data-src') !== nextUrl) {
      this.videoEl.setAttribute('data-src', nextUrl);
      this.videoEl.src = nextUrl;
    }
    this.videoEl.currentTime = 0;
    this.videoEl.onended = () => this._stopWebm();
    this.videoEl.onerror = () => this._stopWebm();
    const showWhenReady = () => {
      if (this.activeVideo !== actionName || this.st.sideMode) return;
      this.videoEl.style.opacity = '1';
      this.glCanvas.style.opacity = '0';
    };
    if (this.videoEl.readyState >= 2) {
      showWhenReady();
    } else {
      this.videoEl.oncanplay = () => {
        this.videoEl.oncanplay = null;
        showWhenReady();
      };
    }
    this.videoEl.play().catch(() => this._stopWebm());
    return true;
  }

  _stopWebm() {
    if (!this.videoEl) return;
    this.activeVideo = null;
    this.videoEl.oncanplay = null;
    try {
      this.videoEl.pause();
    } catch {}
    this.videoEl.style.opacity = '0';
    this.glCanvas.style.opacity = '1';
  }

  setFace(face, durationSec = 4) {
    let resolved = FACES.includes(face) ? face : 'base';
    // Graceful fallback if optional redrawn expression texture isn't installed yet
    if (resolved === 'eat' && !this.textures.eat) resolved = 'happy';
    if (resolved === 'full' && !this.textures.full) resolved = 'happy';
    this.st.wantFace = resolved;
    this.st.faceHoldUntil = durationSec > 0 ? this.st.t + durationSec : 0;
  }

  say(text, durationSec = 5.0, moodOverride = null) {
    if (!text || !this.config.speechEnabled) return;
    const mood =
      moodOverride ||
      (this.st.asleep
        ? 'sleep'
        : this.st.workState === 'error' || this.st.wantFace === 'shock'
          ? 'shock'
          : this.st.workState === 'thinking' || this.st.workState === 'working' || this.st.wantFace === 'focus'
            ? 'focus'
            : this.st.workState === 'done' || this.st.wantFace === 'happy' || this.st.pat > 0.3
              ? 'happy'
              : 'smug');
    this.bubbleEl.dataset.mood = mood;
    this.bubbleTextEl.textContent = text;
    // Re-trigger shock shake smoothly on repeated error roasts
    if (mood === 'shock') {
      this.bubbleEl.classList.remove('visible');
      void this.bubbleEl.offsetWidth;
    }
    this.bubbleEl.classList.add('visible');
    this.st.bubbleUntil = this.st.t + durationSec;
    this.st.talkUntil = this.st.t + Math.min(2.4, Math.max(0.95, text.length * 0.085));
  }

  hideBubble() {
    this.bubbleEl.classList.remove('visible');
    this.st.bubbleUntil = 0;
  }

  _setBadge(label, mood = null) {
    if (!this.statusBadgeEl) return;
    if (!label) {
      this.statusBadgeEl.classList.remove('visible');
      return;
    }
    const resolvedMood =
      mood ||
      (this.st.asleep
        ? 'sleep'
        : this.st.workState === 'error'
          ? 'shock'
          : this.st.workState === 'done'
            ? 'happy'
            : this.st.workState === 'thinking' || this.st.workState === 'working'
              ? 'focus'
              : 'base');
    this.statusBadgeEl.dataset.mood = resolvedMood;
    if (this.statusBadgeTextEl) this.statusBadgeTextEl.textContent = label;
    else this.statusBadgeEl.textContent = label;
    this.statusBadgeEl.classList.add('visible');
  }

  hop(strength = 14) {
    this.st.hopVy = -strength * 14;
    this.st.sqV = -3.4;
    this.S.ahoge.v += 2.6;
    this.S.tail.v += 2.0;
    this.S.skirt.v += 16;
  }

  _pulseEars(lVel, rVel) {
    this.S.earL.v += lVel * 12;
    this.S.earR.v += rVel * 12;
  }

  enterSleep(announce = false) {
    if (this.st.asleep) return;
    this.st.asleep = true;
    this.st.workState = 'idle';
    this.st.wantFace = 'base';
    this.st.sleepTalkAt = this.st.t + 28 + Math.random() * 25;
    this._setBadge('打盹中');
    if (announce) this.say(this.speech.pick('sleep_enter'), 4.5);
  }

  wakeUp(announce = true) {
    if (!this.st.asleep) return;
    this.st.asleep = false;
    this.st.idleSec = 0;
    const [fx, fy] = this.toScreen(...R.faceCenter);
    this.fx.spawnPopRing(fx + 8, fy + 9);
    this.hop(13);
    this.setFace('shock', 1.2);
    this._pulseEars(0.24, -0.22);
    this._setBadge('');
    if (announce) this.say(this.speech.pick('wake'), 4.5);
  }

  // --- Input Handling (Click, Headpat Rub, Drag Window / Stage, Right-Click Menu) ---

  _bindInput() {
    const el = this.root;

    const reportHit = (hit) => {
      if (hit !== this._lastReportedHit || (hit && !this._hitSynced)) {
        this._lastReportedHit = hit;
        this._hitSynced = true;
        if (this.onHitChange) this.onHitChange(hit);
      }
    };

    this.resetHitState = () => {
      this._lastReportedHit = null;
      this._hitSynced = false;
      if (this.st.dragging) {
        this.st.dragging = false;
      }
    };

    this.setRenderPaused = (paused) => {
      const next = !!paused;
      if (this._paused === next) return;
      this._paused = next;
      if (this._paused) {
        if (this._raf) {
          cancelAnimationFrame(this._raf);
          this._raf = 0;
        }
        this.st.ptrOver = false;
        this.st.hoverGlow = 0;
        // Stop (not just pause) any WebM clip: a paused clip never fires 'ended', so after
        // resuming the frozen frame would stay on top of the hidden GL canvas.
        if (this.activeVideo || (this.videoEl && !this.videoEl.paused)) this._stopWebm();
        if (this.gfx && !this.gfx.gl.isContextLost()) {
          const gl = this.gfx.gl;
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
        }
        this.fxCtx?.clearRect(0, 0, this.st.w, this.st.h);
      } else if (!this._disposed && !this._raf) {
        const now = performance.now();
        this._lastTs = now;
        this._lastRenderTs = 0;
        this._raf = requestAnimationFrame((ts) => this._loop(ts));
      }
    };

    this.updateExternalCursor = (x, y) => {
      if (this._paused || this.st.dragging) return;
      this.st.ptr = [x, y];
      const hit = this.hitTest(x, y);
      this.st.ptrOver = hit;
      const topEl = document.elementFromPoint(x, y);
      const overUi = !!topEl?.closest?.('.pet-menu, .pet-bubble.interactive, .pet-hud');
      reportHit(hit || overUi);
    };

    const getLocal = (e) => {
      const rect = el.getBoundingClientRect();
      return [e.clientX - rect.left, e.clientY - rect.top];
    };

    el.addEventListener('pointerenter', () => {
      this._lastReportedHit = null;
      this._hitSynced = false;
    });

    el.addEventListener('pointermove', (e) => {
      if (this._paused) return;
      const [x, y] = getLocal(e);
      this.st.ptr = [x, y];
      const hit = this.hitTest(x, y);
      this.st.ptrOver = hit;

      // Keep interactive if hovering catgirl, dragging, or hovering visible menu / HUD
      const overUi = !!e.target?.closest?.('.pet-menu, .pet-bubble.interactive, .pet-hud');
      reportHit(hit || overUi || this.st.dragging);

      if (this.st.dragging) {
        const dx = e.screenX - this.st.dragLastScreen[0];
        const dy = e.screenY - this.st.dragLastScreen[1];
        this.st.dragLastScreen = [e.screenX, e.screenY];
        this.st.dragVelX = lerp(this.st.dragVelX, dx, 0.45);
        if (Math.hypot(e.screenX - this.st.dragStartScreen[0], e.screenY - this.st.dragStartScreen[1]) > 5) {
          if (!this.st.dragMoved) {
            this.st.dragMoved = true;
            if (this.mode === 'overlay' && this.onDragWindowStart) {
              this.onDragWindowStart(
                e.screenX - this.st.dragStartScreen[0],
                e.screenY - this.st.dragStartScreen[1],
              );
            }
          }
        }
        if (this.mode === 'overlay' && this.st.dragMoved && this.onDragWindow && !this.onDragWindowStart) {
          this.onDragWindow(dx, dy);
        } else if (this.mode === 'embedded') {
          this.st.P[0] = clamp(this.st.P[0] + dx, 48, this.st.w - 48);
        }
        // Dangling inertia while held
        this.st.rotV -= clamp(dx, -25, 25) * 0.025;
        this.S.hairL.v -= clamp(dx, -25, 25) * 0.9;
        this.S.hairR.v -= clamp(dx, -25, 25) * 0.9;
        this.S.tail.v -= clamp(dx, -25, 25) * 0.08;
        return;
      }

      // Check headpat rubbing motion (no button down)
      if (e.buttons === 0 && !this.st.asleep && this.st.shyCooldown <= 0) {
        this._handleRub(x, y);
      }
    });

    el.addEventListener('pointerleave', () => {
      this.st.ptr = [-999, -999];
      this.st.ptrOver = false;
      this.st.rub.x = -1;
      if (!this.st.dragging) reportHit(false);
    });

    el.addEventListener('pointerdown', (e) => {
      if (this._paused) return;
      if (e.button === 2) return; // contextmenu handles right-click
      const [x, y] = getLocal(e);
      if (!this.hitTest(x, y)) return;

      this.st.idleSec = 0;
      if (this.st.asleep) {
        this.wakeUp(true);
        return;
      }

      this.st.dragging = true;
      this.st.dragMoved = false;
      this.st.dragStartScreen = [e.screenX, e.screenY];
      this.st.dragLastScreen = [e.screenX, e.screenY];
      this.st.dragVelX = 0;
      reportHit(true);
      try {
        el.setPointerCapture(e.pointerId);
      } catch {}
    });

    const endDrag = (e) => {
      if (!this.st.dragging) return;
      this.st.dragging = false;
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {}

      if (!this.st.dragMoved) {
        // Click / Double-click poke!
        const now = performance.now();
        const isDbl = now - this.st.lastClickAt < 340;
        this.st.lastClickAt = now;
        this._onPoke(isDbl);
      } else {
        // Landed after drag!
        this.st.sqV = -3.8;
        this.S.skirt.v += 18;
        this.S.ahoge.v += 2.2;
        if (this.mode === 'overlay' && this.onDragWindowEnd) {
          this.onDragWindowEnd();
        }
        this.say(this.speech.pick('drag_drop'), 3.2);
      }
    };

    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('blur', () => {
      if (this.st.dragging) endDrag({ pointerId: -1 });
      this._lastReportedHit = null;
      this._hitSynced = false;
    });

    el.addEventListener('contextmenu', (e) => {
      const [x, y] = getLocal(e);
      if (!this.hitTest(x, y)) return;
      e.preventDefault();
      this.st.idleSec = 0;
      if (this.onRequestContextMenu) {
        this.onRequestContextMenu(e.clientX, e.clientY);
      }
    });
  }

  _handleRub(x, y) {
    const st = this.st;
    const U = st.rub;
    if (!this.onHead(x, y)) {
      U.x = -1;
      return;
    }
    const dx = U.x < 0 ? 0 : x - U.x;
    U.x = x;
    if (!dx) return;
    const dir = Math.sign(dx);
    if (dir !== U.dir) {
      if (U.run >= TURN_PX) U.turns.push(st.t);
      U.dir = dir;
      U.run = 0;
    }
    U.run += Math.abs(dx);
    U.last = st.t;
    // Hand pushes ahoge and ears softly
    if (this.config.motionEnabled && st.pat > 0.2) {
      const k = clamp(dx, -20, 20);
      this.S.ahoge.v += k * 0.045;
      this.S.earL.v += k * 0.008;
      this.S.earR.v += k * 0.008;
    }
  }

  _onPoke(isDouble) {
    const st = this.st;
    st.idleSec = 0;
    this.st.sqV = isDouble ? -5.2 : -3.8;
    this.S.ahoge.v += (Math.random() < 0.5 ? 1 : -1) * 3.8;
    this.S.tail.v += 3.2;
    this._pulseEars(0.22, -0.2);

    if (isDouble) {
      // Double-click playful hop + burst stars
      this.hop(19);
      this.setFace('happy', 3.5);
      this.fx.burstStars(...this.toScreen(...R.headTop), 8);
      this.say(this.speech.pick('pat_start'), 4.0);
    } else {
      const face = Math.random() < 0.72 ? 'smug' : 'happy';
      this.setFace(face, 4.2);
      this.say(this.speech.pick('poke'), 4.2);
    }
  }

  // --- Main Simulation & Render Loop ---

  _loop(now) {
    if (this._disposed || this._paused) {
      this._raf = 0;
      return;
    }

    // Adaptive FPS cap prevents high-refresh (144Hz+) monitors from saturating the GPU compositor
    // with transparent DWM readbacks while keeping active/meal/WebM animations smooth.
    const st = this.st;
    const videoPlaying = !!(this.videoEl && !this.videoEl.paused);
    const lowActivity =
      !st.dragging &&
      !st.ptrOver &&
      !videoPlaying &&
      st.workState === 'idle' &&
      st.t >= st.bubbleUntil &&
      st.t >= (st.eatUntil || 0) &&
      st.pat < 0.05 &&
      (st.asleep || st.idleSec > 12);
    const minFrameMs = lowActivity ? 66 : 24; // ~15fps sleeping/idle, ~40fps active

    if (!this._lastRenderTs || now - this._lastRenderTs >= minFrameMs) {
      const dt = Math.min(0.08, Math.max(0.001, (now - this._lastTs) / 1000));
      this._lastTs = now;
      this._lastRenderTs = now;
      this._update(dt);
      this._render();
    }

    this._raf = requestAnimationFrame((ts) => this._loop(ts));
  }

  _update(dt) {
    const st = this.st;
    const S = this.S;
    const motion = this.config.motionEnabled;
    st.t += dt;
    const t = st.t;

    // 1. Speech bubble & talk mouth timers
    if (st.bubbleUntil > 0 && t >= st.bubbleUntil) {
      this.hideBubble();
    }
    const talkTarget =
      t < st.talkUntil && !st.asleep && st.expr.shock < 0.35
        ? Math.sin(t * 15) > -0.25
          ? 0.96
          : 0.0
        : 0;
    st.expr.talk = lerp(st.expr.talk, talkTarget, Math.min(1, dt * 24));

    // 2. Work state expiry & idle sleep counter
    if (st.workState !== 'idle' && st.workUntil > 0 && t >= st.workUntil) {
      st.workState = 'idle';
      this._setBadge('');
    }
    if (st.faceHoldUntil > 0 && t >= st.faceHoldUntil && st.workState === 'idle') {
      st.wantFace = 'base';
      st.faceHoldUntil = 0;
    }

    if (st.workState === 'idle' && !st.dragging && !st.ptrOver) {
      st.idleSec += dt;
      if (!st.asleep && this.config.idleSleepSec > 0 && st.idleSec >= this.config.idleSleepSec) {
        this.enterSleep(true);
      }
    } else if (st.workState !== 'idle') {
      st.idleSec = 0;
    }

    // 3. Ambient snarky comment or sleep talk
    if (st.asleep && t >= st.sleepTalkAt) {
      st.sleepTalkAt = t + 38 + Math.random() * 35;
      if (this.config.ambientEnabled) this.say(this.speech.pick('sleep_talk'), 4.2);
    } else if (!st.asleep && st.workState === 'idle' && t >= st.ambientAt) {
      st.ambientAt = t + 75 + Math.random() * 80;
      if (this.config.ambientEnabled && st.bubbleUntil <= t) {
        this.setFace('smug', 4.5);
        this.say(this.speech.pick('ambient'), 5.2);
      }
    }

    // 4. Headpat evaluation (two back-and-forth turns inside RUB_WINDOW)
    st.shyCooldown = Math.max(0, st.shyCooldown - dt);
    const U = st.rub;
    U.turns = U.turns.filter((ts) => t - ts <= RUB_WINDOW);
    const rubbing = !st.asleep && !st.dragging && st.shyCooldown <= 0 && U.turns.length >= 2 && t - U.last <= 0.65;
    if (rubbing) {
      const wasLow = st.pat < 0.3;
      st.pat = Math.min(1, st.pat + dt * 3.2);
      st.patSec += dt;
      st.idleSec = 0;
      if (wasLow && st.pat >= 0.3 && t > st.bubbleUntil - 0.5) {
        this.say(this.speech.pick('pat_start'), 3.8);
      }
      if (st.patSec >= SHY_SECS) {
        // Shy hop away!
        st.pat = 0;
        st.patSec = 0;
        st.shyCooldown = 5.0;
        U.turns = [];
        this.hop(18);
        st.hopVx = (Math.random() < 0.5 ? -1 : 1) * 90;
        this.setFace('happy', 3.5);
        this.fx.burstStars(...this.toScreen(...R.headTop), 9);
        this.say(this.speech.pick('pat_shy'), 4.5);
      }
    } else {
      st.pat = Math.max(0, st.pat - dt * 2.5);
      if (st.pat <= 0.05) st.patSec = Math.max(0, st.patSec - dt * 2);
    }

    // 5. Blink timer (natural double-blinks & closed eyes while sleeping)
    if (st.asleep) {
      st.expr.blink = lerp(st.expr.blink, 1, Math.min(1, dt * 6));
    } else {
      if (st.blinkT >= 0) {
        st.blinkT += dt;
        const dur = 0.16;
        if (st.blinkT >= dur) {
          st.blinkT = -1;
          st.expr.blink = 0;
          if (st.doubleBlink) {
            st.doubleBlink = false;
            st.blinkAt = t + 0.13;
          } else {
            st.blinkAt = t + 2.4 + Math.random() * 3.4;
            st.doubleBlink = Math.random() < 0.22;
          }
        } else {
          st.expr.blink = Math.sin((st.blinkT / dur) * Math.PI);
        }
      } else if (t >= st.blinkAt) {
        st.blinkT = 0;
      } else {
        st.expr.blink = lerp(st.expr.blink, 0, Math.min(1, dt * 18));
      }
    }

    // 6. Smooth expression weights
    const effectiveFace = st.pat > 0.3 ? 'happy' : st.asleep ? 'base' : st.wantFace;
    for (const f of FACES) {
      if (f === 'base') continue;
      const target = effectiveFace === f ? 1 : 0;
      st.expr[f] = lerp(st.expr[f], target, Math.min(1, dt * 14));
    }

    // 7. Random cat-ear twitches
    if (!st.asleep && motion && t >= st.earTwitchAt) {
      st.earTwitchAt = t + 2.8 + Math.random() * 4.5;
      if (Math.random() < 0.55) S.earL.v += (Math.random() < 0.5 ? 1 : -1) * 2.4;
      else S.earR.v += (Math.random() < 0.5 ? 1 : -1) * 2.2;
    }

    // 8. Hop, squash-stretch, rotation & witch-paintbox 2-state side-edge peek motion:
    //    State 1 (ears): completely idle / ears-only — ONLY ears + ahoge peek out while paws stay pinned on edge!
    //    State 2 (head): full head + shoulders peek out between the two gripping paws!
    st.tuck = lerp(st.tuck, st.tuckTarget, Math.min(1, dt * 6));
    const posePref = this.config.sidePose || 'auto';
    let targetSidePeek = 1.0;
    if (st.sideMode) {
      if (posePref === 'ears') {
        targetSidePeek = 0.0;
      } else if (posePref === 'head') {
        targetSidePeek = 1.0;
      } else {
        // 'auto': idle (>6s without hover/work/bubble) or asleep -> ducks smoothly to ears-only!
        // hover near ears/paws, click, drag, AGY work, or speech bubble -> pulls head right out!
        const activeNeed =
          st.ptrOver ||
          st.dragging ||
          st.workState !== 'idle' ||
          t < st.bubbleUntil ||
          t < st.eatUntil ||
          this.fx.meals.length > 0 ||
          st.pat > 0.05 ||
          st.idleSec < 6.0;
        targetSidePeek = st.asleep ? 0.0 : activeNeed ? 1.0 : 0.0;
      }
    }
    const prevPeek = st.sidePeek;
    st.sidePeek = lerp(st.sidePeek, targetSidePeek, Math.min(1, dt * 6.2));
    // Tiny gripping-paw push impulse as she pulls her head out/in!
    st.pawNudge = lerp(st.pawNudge, clamp((st.sidePeek - prevPeek) * -45, -3.5, 3.5), Math.min(1, dt * 14));

    if (st.hopY < 0 || st.hopVy !== 0) {
      st.hopVy += 980 * dt;
      st.hopY += st.hopVy * dt;
      if (st.hopY >= 0) {
        st.hopY = 0;
        st.hopVy = 0;
        st.sqV = -4.2;
      }
    }
    st.hopX = lerp(st.hopX + st.hopVx * dt, 0, Math.min(1, dt * 5.5));
    st.hopVx *= Math.pow(0.08, dt);

    // Squash-and-stretch spring around 1.0
    const sqA = 140 * (1 - st.sq) - 13 * st.sqV;
    st.sqV += sqA * dt;
    st.sq = clamp(st.sq + st.sqV * dt, 0.82, 1.18);

    // Whole-body rotation spring (-90° sideways in Side-Edge Peek mode!)
    const rotTarget = st.sideMode
      ? -Math.PI / 2 + (st.dragging ? clamp(-st.dragVelX * 0.008, -0.14, 0.14) : 0)
      : st.dragging
        ? clamp(-st.dragVelX * 0.014, -0.28, 0.28)
        : 0;
    const rotA = (st.dragging ? 42 : 75) * (rotTarget - st.rot) - (st.dragging ? 6.5 : 10) * st.rotV;
    st.rotV += rotA * dt;
    st.rot = st.sideMode
      ? clamp(st.rot + st.rotV * dt, -Math.PI / 2 - 0.35, -Math.PI / 2 + 0.35)
      : clamp(st.rot + st.rotV * dt, -0.45, 0.45);

    // Anchor screen position P
    if (st.sideMode) {
      const s = this.spriteScale();
      st.sideEdgeX = st.w - Math.max(10, Math.round(30 * s));
      st.sideCenterY = st.h * 0.56;
      // sidePeek=0 -> SIDE.ears (276, ears + ahoge only); sidePeek=1 -> SIDE.edge (636, full head + choker!)
      const hideDist = (SIDE.edge - SIDE.ears) * s * (1 - st.sidePeek);
      const hopPull = st.hopY * 0.3;
      st.P[0] = lerp(st.P[0], st.sideEdgeX + hideDist + hopPull, Math.min(1, dt * 12));
      st.P[1] = lerp(st.P[1], st.sideCenterY, Math.min(1, dt * 14));
    } else {
      const anchorFrac = this.mode === 'embedded' ? 0.5 : 0.52;
      const baseX = st.w * anchorFrac + st.hopX;
      const baseY = st.groundY + st.hopY - (st.dragging ? 12 : 0);
      st.P[0] = lerp(st.P[0], baseX, Math.min(1, dt * 14));
      st.P[1] = lerp(st.P[1], baseY, Math.min(1, dt * 20));
    }

    // Hover glow
    st.hoverGlow = lerp(st.hoverGlow, st.ptrOver && !st.dragging ? 1 : 0, Math.min(1, dt * 9));

    // 9. Spring targets for head gaze, ears, ahoge, tail, wavy hair, arms, skirt
    let gazeTx = 0;
    let gazeTy = 0;
    let headTilt = 0;
    if (motion && !st.asleep && st.ptr[0] > -500) {
      const [fcx, fcy] = this.toScreen(...R.faceCenter);
      const dx = clamp((st.ptr[0] - fcx) / 140, -1, 1);
      const dy = clamp((st.ptr[1] - fcy) / 140, -1, 1);
      gazeTx = dx;
      gazeTy = dy;
      headTilt = dx * 0.085;
    }

    if (st.pat > 0.1) {
      headTilt += Math.sin(t * 6.5) * 0.07 * st.pat;
    } else if (st.asleep) {
      headTilt = 0.09 + Math.sin(t * 1.1) * 0.025;
    } else if (st.workState === 'thinking') {
      headTilt = -0.07 + Math.sin(t * 1.8) * 0.035;
    } else if (st.workState === 'error') {
      headTilt = Math.sin(t * 18) * 0.035;
    } else if (motion) {
      headTilt += wind(t, 0.55, 0.92) * 0.028;
    }

    const hxTarget = st.asleep ? 14 : st.pat > 0.2 ? 9 * st.pat : st.workState === 'working' ? 4 : 0;

    // Cat ear targets (flatten happily when patted, perk up when thinking, flatten annoyed on error)
    let earLT = 0;
    let earRT = 0;
    if (st.pat > 0.15) {
      earLT = -0.18 * st.pat;
      earRT = 0.18 * st.pat;
    } else if (st.asleep) {
      earLT = -0.14;
      earRT = 0.12;
    } else if (st.workState === 'thinking') {
      earLT = 0.08;
      earRT = -0.07;
    } else if (st.workState === 'error') {
      earLT = -0.22;
      earRT = 0.2;
    }

    // Ahoge bounces cheerfully or droops when sleeping/error
    const turboMul = t < st.turboUntil ? 2.6 : 1.0;
    const ahogeT = st.asleep
      ? 0.24
      : st.workState === 'error'
        ? 0.3
        : motion
          ? (wind(t, 1.35 * turboMul, 2.2 * turboMul) * 0.12 - headTilt * 1.1) * (t < st.turboUntil ? 1.8 : 1)
          : 0;

    // Fluffy cat tail swishes lazily in idle, faster when working/done/turbo, slow when sleepy
    const tailFreq =
      (st.asleep ? 0.5 : st.workState === 'done' ? 3.8 : st.workState === 'working' ? 2.4 : 1.15) *
      (t < st.turboUntil ? 1.7 : 1);
    const tailAmp = st.asleep ? 0.08 : st.workState === 'done' ? 0.28 : st.workState === 'error' ? 0.24 : 0.17;
    const tailT = motion ? Math.sin(t * tailFreq) * tailAmp + Math.sin(t * tailFreq * 0.47 + 1.1) * (tailAmp * 0.4) : 0;

    const hairWind = motion
      ? wind(t, 0.95 * turboMul, 1.65 * turboMul) * 9.0 * (t < st.turboUntil ? 2.1 : 1) + (t < st.turboUntil ? -14 : 0)
      : 0;
    const armBob = motion
      ? st.workState === 'working'
        ? Math.sin(t * 7.5) * 0.065
        : Math.sin(t * 1.65) * 0.025
      : 0;

    stepSpring(S.head, headTilt, dt);
    stepSpring(S.hx, hxTarget, dt);
    stepSpring(S.gazeX, gazeTx, dt);
    stepSpring(S.gazeY, gazeTy, dt);
    stepSpring(S.earL, earLT, dt);
    stepSpring(S.earR, earRT, dt);
    stepSpring(S.ahoge, ahogeT, dt);
    stepSpring(S.tail, tailT, dt);
    stepSpring(S.hairL, hairWind - st.rot * 28, dt);
    stepSpring(S.hairR, hairWind * 0.92 - st.rot * 28, dt);
    stepSpring(S.armL, armBob - st.rot * 0.25, dt);
    stepSpring(S.armR, -armBob - st.rot * 0.25, dt);
    stepSpring(S.skirt, hairWind * 0.6 - st.rot * 22, dt);

    // 10. Update 2D FX
    const anchors = {
      headTop: this.toScreen(...R.headTop),
      hairpin: this.toScreen(...R.hairpin),
      faceCenter: this.toScreen(...R.faceCenter),
      mouth: this.toScreen(...R.mouth),
    };
    this.fx.update(dt, st, anchors);
  }

  _render() {
    const gl = this.gfx.gl;
    if (gl.isContextLost()) return;
    const s = this.spriteScale();

    this.rig.pose(this.st, this.S, s);

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.rig.draw(this.gfx, this.textures, this.st, 1, this.st.hoverGlow);

    // 2D overlay effects
    const ctx = this.fxCtx;
    ctx.clearRect(0, 0, this.st.w, this.st.h);
    const anchors = {
      headTop: this.toScreen(...R.headTop),
      hairpin: this.toScreen(...R.hairpin),
      faceCenter: this.toScreen(...R.faceCenter),
      mouth: this.toScreen(...R.mouth),
    };
    this.fx.draw(ctx, this.st, anchors, s);
  }

  dispose() {
    this._disposed = true;
    cancelAnimationFrame(this._raf);
    this.gfx?.dispose();
  }
}
