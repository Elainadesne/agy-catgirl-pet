// Real-time AGY Telemetry & Quota-Meal Tracker
// Incrementally reads official transcript.jsonl files reported by AGY lifecycle hooks
// to compute authentic cache hit rate, effective output tok/s, context usage, and daily token consumption.
import { existsSync, mkdirSync, openSync, readSync, closeSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function localDateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function inferContextWindow(model = '') {
  const m = String(model).toLowerCase();
  if (!m) return 1_000_000;
  if (/claude|sonnet|opus|haiku/.test(m)) return /1m/.test(m) ? 1_000_000 : 200_000;
  if (/gpt-4|gpt-5|o1|o3|o4/.test(m)) return 200_000;
  return 1_000_000;
}

function shortModelLabel(model = '') {
  const m = String(model || '').trim();
  if (!m) return '';
  return m
    .replace(/^models\//i, '')
    .replace(/^gemini-/i, 'G-')
    .replace(/-preview$/i, '')
    .slice(0, 26);
}

function calcBillableUnits(inputTokens, cacheReadTokens, outputTokens) {
  // Weighted quota equivalent: fresh input 1.0x, cached input 0.1x, output 3.0x
  return Math.max(0, Math.round(inputTokens * 1.0 + cacheReadTokens * 0.1 + outputTokens * 3.0));
}

function classifyMeal(billableUnits, outputTokens, cacheMissed) {
  if (cacheMissed || billableUnits >= 28_000 || outputTokens >= 2400) return 'feast';
  if (billableUnits >= 6_500 || outputTokens >= 650) return 'meal';
  return 'snack';
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function emptyToday(dateKey) {
  return {
    date: dateKey,
    turns: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    billableUnits: 0,
    savedCacheTokens: 0,
    speedSum: 0,
    speedCount: 0,
    cacheHitSum: 0,
    cacheHitCount: 0,
    byModel: {},
  };
}

export class TelemetryTracker {
  constructor({ dataDir, getConfig, onTelemetry, onStall }) {
    this.dataDir = dataDir;
    this.metricsPath = join(dataDir, 'metrics.json');
    this.getConfig = getConfig;
    this.onTelemetry = onTelemetry;
    this.onStall = onStall;

    this.today = emptyToday(localDateKey());
    this.seenKeys = new Set(); // `${date}:${convKey}:${stepIndex}`
    this.recentTurns = [];
    this.latestTurn = null;
    this.lastModel = '';
    this.lastContextWarnLevel = 0; // 0 | 65 | 85
    this.lastTranscriptPath = '';

    // Per-file incremental read cursors: path -> { offset, partial, convKey, initialized, lastStepTsMs }
    this.fileCursors = new Map();
    // Active invocation timing for tok/s & stall watchdog
    this.activeInv = new Map(); // convKey -> { startMs, turnStartMs, lastEndMs, stallNotified, model }
    this.scanTimers = new Set();

    this._loadPersisted();
    this._watchdog = setInterval(() => this._checkStalls(), 3000);
  }

  _ensureToday() {
    const key = localDateKey();
    if (this.today.date !== key) {
      this.today = emptyToday(key);
      this.seenKeys.clear();
      this._savePersisted();
    }
  }

  _loadPersisted() {
    try {
      if (!existsSync(this.metricsPath)) return;
      const raw = JSON.parse(readFileSync(this.metricsPath, 'utf8'));
      const key = localDateKey();
      if (raw?.today?.date === key) {
        this.today = { ...emptyToday(key), ...raw.today, byModel: raw.today.byModel || {} };
      }
      if (Array.isArray(raw?.seenKeys)) {
        for (const k of raw.seenKeys.slice(-800)) this.seenKeys.add(k);
      }
      if (Array.isArray(raw?.recentTurns)) {
        this.recentTurns = raw.recentTurns.slice(-16);
        this.latestTurn = this.recentTurns[this.recentTurns.length - 1] || null;
      }
      if (typeof raw?.lastModel === 'string') this.lastModel = raw.lastModel;
      if (typeof raw?.lastTranscriptPath === 'string' && existsSync(raw.lastTranscriptPath)) {
        this.lastTranscriptPath = raw.lastTranscriptPath;
        this.scanTranscript(raw.lastTranscriptPath, { live: false, convKey: 'restored' });
      }
    } catch {}
  }

  _savePersisted() {
    try {
      mkdirSync(this.dataDir, { recursive: true });
      const payload = {
        today: this.today,
        seenKeys: [...this.seenKeys].slice(-800),
        recentTurns: this.recentTurns.slice(-16),
        lastModel: this.lastModel,
        lastTranscriptPath: this.lastTranscriptPath,
      };
      writeFileSync(this.metricsPath, JSON.stringify(payload, null, 2), 'utf8');
    } catch {}
  }

  getSnapshot() {
    this._ensureToday();
    const cfg = this.getConfig ? this.getConfig() : {};
    const budgetUnits = Math.max(100_000, Number(cfg.budgetUnits) || 5_000_000);
    const budgetPct = round1(Math.min(999, (this.today.billableUnits / budgetUnits) * 100));
    const avgTokPerSec =
      this.today.speedCount > 0 ? round1(this.today.speedSum / this.today.speedCount) : 0;
    const avgCacheHitRate =
      this.today.cacheHitCount > 0 ? round1(this.today.cacheHitSum / this.today.cacheHitCount) : 0;

    return {
      today: {
        ...this.today,
        budgetUnits,
        budgetPct,
        avgTokPerSec,
        avgCacheHitRate,
      },
      latestTurn: this.latestTurn,
      recentTurns: this.recentTurns.slice(-12),
      activeModel: this.lastModel,
      activeModelShort: shortModelLabel(this.lastModel),
    };
  }

  resetToday() {
    this.today = emptyToday(localDateKey());
    this.recentTurns = [];
    this.latestTurn = null;
    this.lastContextWarnLevel = 0;
    this._savePersisted();
    const snap = this.getSnapshot();
    this.onTelemetry?.({ live: false, reset: true, turn: null, ...snap });
    return snap;
  }

  // Trigger a simulated meal / telemetry event from panel demo buttons without corrupting real daily totals
  simulateDemo(opts = {}) {
    this._ensureToday();
    const kind = opts.kind || 'snack';
    const baseModel = this.lastModel || 'gemini-4-neon-xhigh';
    let turn;
    if (kind === 'feast') {
      turn = {
        ts: Date.now(),
        stepIndex: -1,
        model: baseModel,
        modelShort: shortModelLabel(baseModel),
        inputTokens: 42_800,
        cacheReadTokens: 120_000,
        outputTokens: 2_680,
        totalContext: 165_480,
        contextWindow: inferContextWindow(baseModel),
        contextPct: 16.5,
        cacheHitRate: 73.7,
        tokPerSec: 68.4,
        elapsedSec: 39.2,
        billableUnits: calcBillableUnits(42_800, 120_000, 2_680),
        mealSize: 'feast',
        cacheMissed: false,
        turbo: true,
        modelChanged: false,
        compacted: false,
        contextWarn: 0,
        simulated: true,
      };
    } else if (kind === 'cache_miss') {
      turn = {
        ts: Date.now(),
        stepIndex: -1,
        model: baseModel,
        modelShort: shortModelLabel(baseModel),
        inputTokens: 85_064,
        cacheReadTokens: 0,
        outputTokens: 612,
        totalContext: 85_676,
        contextWindow: inferContextWindow(baseModel),
        contextPct: 8.6,
        cacheHitRate: 0,
        tokPerSec: 38.2,
        elapsedSec: 16.0,
        billableUnits: calcBillableUnits(85_064, 0, 612),
        mealSize: 'feast',
        cacheMissed: true,
        turbo: false,
        modelChanged: false,
        compacted: false,
        contextWarn: 0,
        simulated: true,
      };
    } else if (kind === 'turbo') {
      turn = {
        ts: Date.now(),
        stepIndex: -1,
        model: baseModel,
        modelShort: shortModelLabel(baseModel),
        inputTokens: 1_850,
        cacheReadTokens: 186_400,
        outputTokens: 1_120,
        totalContext: 189_370,
        contextWindow: inferContextWindow(baseModel),
        contextPct: 18.9,
        cacheHitRate: 99.0,
        tokPerSec: 92.6,
        elapsedSec: 12.1,
        billableUnits: calcBillableUnits(1_850, 186_400, 1_120),
        mealSize: 'meal',
        cacheMissed: false,
        turbo: true,
        modelChanged: false,
        compacted: false,
        contextWarn: 0,
        simulated: true,
      };
    } else if (kind === 'compact') {
      turn = {
        ts: Date.now(),
        stepIndex: -1,
        model: baseModel,
        modelShort: shortModelLabel(baseModel),
        inputTokens: 18_400,
        cacheReadTokens: 0,
        outputTokens: 420,
        totalContext: 18_820,
        contextWindow: inferContextWindow(baseModel),
        contextPct: 1.9,
        cacheHitRate: 0,
        tokPerSec: 54.0,
        elapsedSec: 7.8,
        billableUnits: 0,
        mealSize: 'snack',
        cacheMissed: false,
        turbo: false,
        modelChanged: false,
        compacted: true,
        contextWarn: 0,
        simulated: true,
      };
    } else {
      turn = {
        ts: Date.now(),
        stepIndex: -1,
        model: baseModel,
        modelShort: shortModelLabel(baseModel),
        inputTokens: 2_120,
        cacheReadTokens: 96_500,
        outputTokens: 540,
        totalContext: 99_160,
        contextWindow: inferContextWindow(baseModel),
        contextPct: 9.9,
        cacheHitRate: 97.8,
        tokPerSec: 58.4,
        elapsedSec: 9.2,
        billableUnits: calcBillableUnits(2_120, 96_500, 540),
        mealSize: 'snack',
        cacheMissed: false,
        turbo: false,
        modelChanged: false,
        compacted: false,
        contextWarn: 0,
        simulated: true,
      };
    }

    const snap = this.getSnapshot();
    this.onTelemetry?.({
      live: true,
      simulated: true,
      turn,
      ...snap,
      latestTurn: turn,
    });
    return turn;
  }

  onHookEvent(ev) {
    const now = Number(ev.ts) || Date.now();
    const convKey = ev.conversationId || 'default';
    let inv = this.activeInv.get(convKey);
    if (!inv) {
      inv = { startMs: 0, turnStartMs: 0, lastEndMs: 0, stallNotified: false, model: '' };
      this.activeInv.set(convKey, inv);
    }
    if (ev.modelName && ev.modelName !== 'auto') inv.model = ev.modelName;

    let longTaskSec = 0;
    const type = ev.type || '';

    if (type === 'PreInvocation') {
      inv.startMs = now;
      inv.stallNotified = false;
      if (!inv.turnStartMs) inv.turnStartMs = now;
    } else if (type === 'PostInvocation') {
      inv.lastEndMs = now;
      inv.stallNotified = false;
    } else if (type === 'PostToolUse') {
      inv.lastEndMs = now;
      inv.stallNotified = false;
    } else if (type === 'Stop') {
      inv.lastEndMs = now;
      if (inv.turnStartMs > 0) {
        longTaskSec = round1((now - inv.turnStartMs) / 1000);
      }
      inv.turnStartMs = 0;
      inv.startMs = 0;
      inv.stallNotified = false;
    }

    const tp = ev.transcriptPath || this.lastTranscriptPath;
    if (ev.transcriptPath && existsSync(ev.transcriptPath)) {
      this.lastTranscriptPath = ev.transcriptPath;
    }

    if (tp && existsSync(tp)) {
      // Immediately scan, and schedule delayed follow-up scans because transcript flushing can lag hooks by ~100-800ms
      const isInitOnly = type === 'SessionStart';
      this.scanTranscript(tp, { live: !isInitOnly, convKey, now });
      if (type === 'PostInvocation' || type === 'PostToolUse' || type === 'Stop') {
        for (const delay of [350, 1100]) {
          const timer = setTimeout(() => {
            this.scanTimers.delete(timer);
            this.scanTranscript(tp, { live: true, convKey, now: Date.now() });
          }, delay);
          this.scanTimers.add(timer);
        }
      }
    }

    return { longTaskSec };
  }

  scanTranscript(filePath, { live = true, convKey = 'default', now = Date.now() } = {}) {
    if (!filePath || !existsSync(filePath)) return;
    this._ensureToday();

    let st;
    try {
      st = statSync(filePath);
    } catch {
      return;
    }

    let cursor = this.fileCursors.get(filePath);
    const firstSight = !cursor;
    if (!cursor) {
      cursor = {
        offset: 0,
        partial: '',
        convKey,
        initialized: false,
        lastStepTsMs: 0,
      };
      this.fileCursors.set(filePath, cursor);
    } else if (st.size < cursor.offset) {
      // File truncated or replaced
      cursor.offset = 0;
      cursor.partial = '';
    }

    if (st.size <= cursor.offset) return;

    const bytesToRead = st.size - cursor.offset;
    // Safety cap per single read (8 MB)
    const chunkLen = Math.min(bytesToRead, 8 * 1024 * 1024);
    const buf = Buffer.allocUnsafe(chunkLen);
    let fd;
    try {
      fd = openSync(filePath, 'r');
      const actuallyRead = readSync(fd, buf, 0, chunkLen, cursor.offset);
      cursor.offset += actuallyRead;
    } catch {
      return;
    } finally {
      if (fd !== undefined) {
        try {
          closeSync(fd);
        } catch {}
      }
    }

    const text = cursor.partial + buf.toString('utf8');
    const lines = text.split('\n');
    cursor.partial = lines.pop() || '';

    const todayKey = localDateKey();
    const shouldBroadcastLive = live && !firstSight;
    let mutated = false;
    let latestLiveTurn = null;

    // Parse all complete JSON lines first so historical PLANNER_RESPONSE durations can use the
    // timestamp of their trailing tool/response step (created_at marks step start, not completion).
    const parsed = [];
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed[0] !== '{') continue;
      try {
        parsed.push(JSON.parse(trimmed));
      } catch {}
    }

    for (let idx = 0; idx < parsed.length; idx++) {
      const obj = parsed[idx];
      const stepTsMs = obj.created_at ? Date.parse(obj.created_at) : now;
      const stepDateKey = Number.isFinite(stepTsMs) ? localDateKey(new Date(stepTsMs)) : todayKey;

      if (obj.type === 'CHECKPOINT') {
        cursor.lastStepTsMs = Number.isFinite(stepTsMs) ? stepTsMs : now;
        this.lastContextWarnLevel = 0;
        if (shouldBroadcastLive) {
          const compactTurn = {
            ts: now,
            stepIndex: Number(obj.step_index) || 0,
            model: this.lastModel || '',
            modelShort: shortModelLabel(this.lastModel),
            inputTokens: Number(obj.input_tokens) || 0,
            cacheReadTokens: Number(obj.cache_read_tokens) || 0,
            outputTokens: Number(obj.output_tokens) || 0,
            totalContext: (Number(obj.input_tokens) || 0) + (Number(obj.cache_read_tokens) || 0),
            contextWindow: inferContextWindow(this.lastModel),
            contextPct: 0,
            cacheHitRate: 0,
            tokPerSec: 0,
            elapsedSec: 0,
            billableUnits: 0,
            mealSize: 'snack',
            cacheMissed: false,
            turbo: false,
            modelChanged: false,
            compacted: true,
            contextWarn: 0,
          };
          compactTurn.contextPct = round1((compactTurn.totalContext / compactTurn.contextWindow) * 100);
          latestLiveTurn = compactTurn;
        }
        continue;
      }

      if (obj.type !== 'PLANNER_RESPONSE') {
        if (Number.isFinite(stepTsMs)) cursor.lastStepTsMs = stepTsMs;
        continue;
      }

      const stepIdx = Number(obj.step_index);
      const dedupKey = `${stepDateKey}:${convKey}:${Number.isFinite(stepIdx) ? stepIdx : stepTsMs}`;
      const alreadyCounted = this.seenKeys.has(dedupKey);

      const inputTokens = Math.max(0, Number(obj.input_tokens) || 0);
      const cacheReadTokens = Math.max(0, Number(obj.cache_read_tokens) || 0);
      const outputTokens = Math.max(0, Number(obj.output_tokens) || 0);
      const model = String(obj.model || this.lastModel || '');
      const promptTotal = inputTokens + cacheReadTokens;
      const totalContext = promptTotal + outputTokens;
      const contextWindow = inferContextWindow(model);
      const contextPct = round1(Math.min(100, (totalContext / contextWindow) * 100));
      const cacheHitRate = promptTotal > 0 ? round1((cacheReadTokens / promptTotal) * 100) : 0;
      const billableUnits = calcBillableUnits(inputTokens, cacheReadTokens, outputTokens);
      const cacheMissed = cacheReadTokens === 0 && inputTokens >= 15_000;
      const mealSize = classifyMeal(billableUnits, outputTokens, cacheMissed);

      // Compute authentic effective output tok/s:
      // - Live: use PreInvocation -> PostInvocation/now millisecond span
      // - Historical backfill: use created_at of the last trailing tool-call step before next PLANNER_RESPONSE/USER_INPUT
      let elapsedSec = 0;
      const inv = this.activeInv.get(convKey);
      if (shouldBroadcastLive && inv && inv.startMs > 0) {
        const endMs = inv.lastEndMs >= inv.startMs ? inv.lastEndMs : now;
        const diff = (endMs - inv.startMs) / 1000;
        if (diff >= 0.8 && diff <= 300) elapsedSec = diff;
      } else if (Number.isFinite(stepTsMs)) {
        let endTs = 0;
        for (let j = idx + 1; j < parsed.length; j++) {
          const nxt = parsed[j];
          if (nxt.type === 'PLANNER_RESPONSE' || nxt.type === 'USER_INPUT' || nxt.type === 'CHECKPOINT') break;
          const nts = nxt.created_at ? Date.parse(nxt.created_at) : NaN;
          if (Number.isFinite(nts) && nts > stepTsMs) endTs = nts;
        }
        if (endTs > stepTsMs) {
          const diff = (endTs - stepTsMs) / 1000;
          if (diff >= 2 && diff <= 300) elapsedSec = diff;
        }
      }
      if (Number.isFinite(stepTsMs)) cursor.lastStepTsMs = stepTsMs;

      const rawTps = elapsedSec > 0 && outputTokens > 0 ? outputTokens / elapsedSec : 0;
      const tokPerSec = rawTps > 0 && rawTps <= 220 ? round1(rawTps) : 0;

      const prevModel = this.lastModel;
      const modelChanged = Boolean(shouldBroadcastLive && prevModel && model && prevModel !== model);
      if (model) this.lastModel = model;

      let contextWarn = 0;
      if (shouldBroadcastLive) {
        if (contextPct >= 85 && this.lastContextWarnLevel < 85) {
          contextWarn = 85;
          this.lastContextWarnLevel = 85;
        } else if (contextPct >= 65 && this.lastContextWarnLevel < 65) {
          contextWarn = 65;
          this.lastContextWarnLevel = 65;
        } else if (contextPct < 50) {
          this.lastContextWarnLevel = 0;
        }
      }

      const turn = {
        ts: Number.isFinite(stepTsMs) ? stepTsMs : now,
        stepIndex: Number.isFinite(stepIdx) ? stepIdx : 0,
        model,
        modelShort: shortModelLabel(model),
        inputTokens,
        cacheReadTokens,
        outputTokens,
        totalContext,
        contextWindow,
        contextPct,
        cacheHitRate,
        tokPerSec,
        elapsedSec: round1(elapsedSec),
        billableUnits,
        mealSize,
        cacheMissed,
        turbo: tokPerSec >= 55 && outputTokens >= 120,
        modelChanged,
        prevModel: modelChanged ? shortModelLabel(prevModel) : '',
        compacted: false,
        contextWarn,
      };

      if (!alreadyCounted && stepDateKey === todayKey) {
        this.seenKeys.add(dedupKey);
        this.today.turns += 1;
        this.today.inputTokens += inputTokens;
        this.today.cacheReadTokens += cacheReadTokens;
        this.today.outputTokens += outputTokens;
        this.today.billableUnits += billableUnits;
        this.today.savedCacheTokens += Math.round(cacheReadTokens * 0.9);
        if (tokPerSec > 0) {
          this.today.speedSum += tokPerSec;
          this.today.speedCount += 1;
        }
        if (promptTotal > 0) {
          this.today.cacheHitSum += cacheHitRate;
          this.today.cacheHitCount += 1;
        }
        const mKey = shortModelLabel(model) || 'unknown';
        if (!this.today.byModel[mKey]) {
          this.today.byModel[mKey] = { turns: 0, billableUnits: 0, outputTokens: 0 };
        }
        this.today.byModel[mKey].turns += 1;
        this.today.byModel[mKey].billableUnits += billableUnits;
        this.today.byModel[mKey].outputTokens += outputTokens;

        this.recentTurns.push(turn);
        if (this.recentTurns.length > 16) this.recentTurns.shift();
        this.latestTurn = turn;
        mutated = true;
      } else if (!this.latestTurn) {
        this.latestTurn = turn;
      }

      if (shouldBroadcastLive && !alreadyCounted) {
        latestLiveTurn = turn;
      }
    }

    cursor.initialized = true;
    if (mutated) this._savePersisted();

    if (latestLiveTurn) {
      const snap = this.getSnapshot();
      this.onTelemetry?.({ live: true, turn: latestLiveTurn, ...snap });
    } else if (mutated) {
      const snap = this.getSnapshot();
      this.onTelemetry?.({ live: false, turn: null, ...snap });
    }
  }

  _checkStalls() {
    const now = Date.now();
    for (const [convKey, inv] of this.activeInv.entries()) {
      if (inv.startMs > 0 && !inv.stallNotified) {
        const elapsed = (now - inv.startMs) / 1000;
        if (elapsed >= 24) {
          inv.stallNotified = true;
          this.onStall?.({
            type: 'stall',
            conversationId: convKey,
            elapsedSec: Math.round(elapsed),
          });
        }
      }
    }
  }

  dispose() {
    clearInterval(this._watchdog);
    for (const t of this.scanTimers) clearTimeout(t);
    this.scanTimers.clear();
  }
}
