// Real-time AGY Telemetry & Quota-Meal Tracker
// Incrementally reads official transcript.jsonl files reported by AGY lifecycle hooks
// to compute authentic cache hit rate, effective output tok/s, context usage, and daily token consumption.
import { existsSync, mkdirSync, openSync, readSync, closeSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const METRICS_SCHEMA_VERSION = 2;

function localDateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function deriveConvKey(filePath = '', fallbackConvId = '') {
  if (filePath) {
    const normalized = resolve(filePath).replace(/\\/g, '/');
    const brainMatch = normalized.match(/\/brain\/([^/]+)\/\.system_generated\//i);
    if (brainMatch && brainMatch[1]) return brainMatch[1];
    return normalized.toLowerCase();
  }
  return fallbackConvId || 'default';
}

export function inferContextWindow(model = '', customWindow = 0) {
  const override = Number(customWindow) || 0;
  if (override >= 32_000) return override;
  const m = String(model).toLowerCase();
  if (!m) return 512_000;
  if (/2m|2000k|gemini-1\.5-pro/.test(m)) return 2_000_000;
  if (/gemini-4/.test(m)) return 512_000;
  if (/gemini/.test(m)) return 1_000_000;
  if (/claude|sonnet|opus|haiku/.test(m)) return /1m|1000k/.test(m) ? 1_000_000 : 200_000;
  if (/gpt-4\.1/.test(m)) return 1_000_000;
  if (/gpt-5|codex/.test(m)) return 400_000;
  if (/gpt-4o|gpt-4-turbo|deepseek|qwen/.test(m)) return 128_000;
  if (/gpt-4|o1|o3|o4/.test(m)) return 200_000;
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
    timedOutputTokens: 0,
    timedElapsedSec: 0,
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
    this.seenKeys = new Set(); // `${date}:${canonicalConvKey}:${stepIndex}`
    this.knownTranscripts = new Set();
    this.recentTurns = [];
    this.latestTurn = null;
    this.lastModel = '';
    this.lastContextWarnLevel = 0; // 0 | 65 | 85
    this.lastTranscriptPath = '';

    // Per-file incremental read cursors: path -> { offset, partial, convKey, initialized, lastStepTsMs }
    this.fileCursors = new Map();
    // Active invocation timing for tok/s & stall watchdog
    this.activeInv = new Map();
    this.scanTimers = new Set();

    this._loadPersisted();
    this._watchdog = setInterval(() => this._checkStalls(), 3000);
  }

  _getCustomContextWindow() {
    const cfg = this.getConfig ? this.getConfig() : {};
    return Math.max(0, Number(cfg.contextWindow) || 0);
  }

  _applyContextWindow(turn) {
    if (!turn) return null;
    const customWindow = this._getCustomContextWindow();
    const cw = inferContextWindow(turn.model || this.lastModel, customWindow);
    const total = Math.max(0, Number(turn.totalContext) || 0);
    return {
      ...turn,
      contextWindow: cw,
      contextWindowCustom: customWindow >= 32_000,
      contextPct: round1(Math.min(100, (total / cw) * 100)),
    };
  }

  _ensureToday() {
    const key = localDateKey();
    if (this.today.date !== key) {
      this.today = emptyToday(key);
      this.seenKeys.clear();
      this.knownTranscripts.clear();
      this._savePersisted();
    }
  }

  _loadPersisted() {
    try {
      if (!existsSync(this.metricsPath)) return;
      const raw = JSON.parse(readFileSync(this.metricsPath, 'utf8'));
      const key = localDateKey();
      const sameSchema = raw?.schemaVersion === METRICS_SCHEMA_VERSION;

      if (typeof raw?.lastModel === 'string') this.lastModel = raw.lastModel;
      if (typeof raw?.lastTranscriptPath === 'string' && existsSync(raw.lastTranscriptPath)) {
        this.lastTranscriptPath = raw.lastTranscriptPath;
        this.knownTranscripts.add(raw.lastTranscriptPath);
      }
      if (Array.isArray(raw?.knownTranscripts)) {
        for (const p of raw.knownTranscripts.slice(-30)) {
          if (typeof p === 'string' && existsSync(p)) this.knownTranscripts.add(p);
        }
      }

      if (sameSchema && raw?.today?.date === key) {
        this.today = { ...emptyToday(key), ...raw.today, byModel: raw.today.byModel || {} };
        if (Array.isArray(raw?.seenKeys)) {
          const prefix = `${key}:`;
          for (const k of raw.seenKeys.slice(-4000)) {
            if (typeof k === 'string' && k.startsWith(prefix)) this.seenKeys.add(k);
          }
        }
        if (Array.isArray(raw?.recentTurns)) {
          this.recentTurns = raw.recentTurns.slice(-16);
          this.latestTurn = this.recentTurns[this.recentTurns.length - 1] || null;
        }
        for (const tp of [...this.knownTranscripts]) {
          this.scanTranscript(tp, { live: false, convKey: deriveConvKey(tp) });
        }
      } else {
        // One-time clean recalibration when upgrading from legacy v1 metrics (which could double-count on restart)
        this.today = emptyToday(key);
        this.seenKeys.clear();
        this.recentTurns = [];
        this.latestTurn = null;
        for (const tp of [...this.knownTranscripts]) {
          this.scanTranscript(tp, { live: false, convKey: deriveConvKey(tp) });
        }
        this._savePersisted();
      }
    } catch {}
  }

  _savePersisted() {
    try {
      mkdirSync(this.dataDir, { recursive: true });
      const key = this.today.date || localDateKey();
      const prefix = `${key}:`;
      const todaySeen = [...this.seenKeys].filter((k) => k.startsWith(prefix)).slice(-4000);
      const payload = {
        schemaVersion: METRICS_SCHEMA_VERSION,
        today: this.today,
        seenKeys: todaySeen,
        knownTranscripts: [...this.knownTranscripts].slice(-30),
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
      this.today.timedElapsedSec > 0 && this.today.timedOutputTokens > 0
        ? round1(this.today.timedOutputTokens / this.today.timedElapsedSec)
        : this.today.speedCount > 0
          ? round1(this.today.speedSum / this.today.speedCount)
          : 0;
    const totalPromptToday = this.today.inputTokens + this.today.cacheReadTokens;
    const avgCacheHitRate =
      totalPromptToday > 0
        ? round1((this.today.cacheReadTokens / totalPromptToday) * 100)
        : this.today.cacheHitCount > 0
          ? round1(this.today.cacheHitSum / this.today.cacheHitCount)
          : 0;

    return {
      today: {
        ...this.today,
        budgetUnits,
        budgetPct,
        avgTokPerSec,
        avgCacheHitRate,
      },
      latestTurn: this._applyContextWindow(this.latestTurn),
      recentTurns: this.recentTurns.slice(-12).map((t) => this._applyContextWindow(t)),
      activeModel: this.lastModel,
      activeModelShort: shortModelLabel(this.lastModel),
      contextWindowOverride: this._getCustomContextWindow(),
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

  recalibrateToday(extraPaths = []) {
    const targets = new Set([...this.knownTranscripts]);
    if (this.lastTranscriptPath && existsSync(this.lastTranscriptPath)) targets.add(this.lastTranscriptPath);
    for (const p of extraPaths) {
      if (typeof p === 'string' && existsSync(p)) targets.add(p);
    }
    this.today = emptyToday(localDateKey());
    this.seenKeys.clear();
    this.recentTurns = [];
    this.latestTurn = null;
    this.lastContextWarnLevel = 0;
    this.fileCursors.clear();
    this.knownTranscripts = new Set(targets);
    for (const tp of targets) {
      this.scanTranscript(tp, { live: false, convKey: deriveConvKey(tp) });
    }
    if (this.latestTurn?.model) this.lastModel = this.latestTurn.model;
    this._savePersisted();
    const snap = this.getSnapshot();
    this.onTelemetry?.({ live: false, turn: null, ...snap });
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
    const shapedTurn = this._applyContextWindow(turn);
    this.onTelemetry?.({
      live: true,
      simulated: true,
      turn: shapedTurn,
      ...snap,
      latestTurn: shapedTurn,
    });
    return shapedTurn;
  }

  _archiveSpan(inv, fallbackEndMs = 0) {
    if (!inv || inv.startMs <= 0) return;
    const endMs = inv.modelEndMs > inv.startMs ? inv.modelEndMs : fallbackEndMs > inv.startMs ? fallbackEndMs : 0;
    if (endMs > inv.startMs) {
      inv.completedSpans.push({
        startMs: inv.startMs,
        endMs,
        fromPreTool: Boolean(inv.endFromPreTool),
      });
      if (inv.completedSpans.length > 12) inv.completedSpans.shift();
    }
  }

  onHookEvent(ev) {
    const now = Number(ev.ts) || Date.now();
    const tp = ev.transcriptPath || this.lastTranscriptPath;
    const convKey = deriveConvKey(ev.transcriptPath || '', ev.conversationId || 'default');
    let inv = this.activeInv.get(convKey);
    if (!inv) {
      inv = {
        startMs: 0,
        modelEndMs: 0,
        endFromPreTool: false,
        turnStartMs: 0,
        lastEndMs: 0,
        stallNotified: false,
        model: '',
        completedSpans: [],
      };
      this.activeInv.set(convKey, inv);
    }
    if (ev.modelName && ev.modelName !== 'auto') inv.model = ev.modelName;

    let longTaskSec = 0;
    const type = ev.type || '';

    if (type === 'PreInvocation') {
      this._archiveSpan(inv, inv.lastEndMs || now);
      inv.startMs = now;
      inv.modelEndMs = 0;
      inv.endFromPreTool = false;
      inv.stallNotified = false;
      if (!inv.turnStartMs) inv.turnStartMs = now;
    } else if (type === 'PreToolUse') {
      // First PreToolUse fires right after the model finishes generating its response & tool call,
      // BEFORE tool execution starts — giving clean model-only duration without tool runtime!
      if (inv.startMs > 0 && inv.modelEndMs === 0) {
        inv.modelEndMs = now;
        inv.endFromPreTool = true;
      }
      inv.stallNotified = false;
    } else if (type === 'PostToolUse') {
      inv.lastEndMs = now;
      inv.stallNotified = false;
    } else if (type === 'PostInvocation') {
      inv.lastEndMs = now;
      if (inv.startMs > 0 && inv.modelEndMs === 0) {
        inv.modelEndMs = now;
      }
      inv.stallNotified = false;
    } else if (type === 'Stop') {
      inv.lastEndMs = now;
      if (inv.startMs > 0 && inv.modelEndMs === 0) {
        inv.modelEndMs = now;
      }
      this._archiveSpan(inv, now);
      if (inv.turnStartMs > 0) {
        longTaskSec = round1((now - inv.turnStartMs) / 1000);
      }
      inv.turnStartMs = 0;
      inv.startMs = 0;
      inv.modelEndMs = 0;
      inv.endFromPreTool = false;
      inv.stallNotified = false;
    }

    if (ev.transcriptPath && existsSync(ev.transcriptPath)) {
      this.lastTranscriptPath = ev.transcriptPath;
      this.knownTranscripts.add(ev.transcriptPath);
    }

    if (tp && existsSync(tp)) {
      // Immediately scan, and schedule delayed follow-up scans because transcript flushing can lag hooks by ~100-800ms
      const isInitOnly = type === 'SessionStart';
      this.scanTranscript(tp, { live: !isInitOnly, convKey, now });
      if (type === 'PreToolUse' || type === 'PostInvocation' || type === 'PostToolUse' || type === 'Stop') {
        const delays = type === 'PreToolUse' ? [250, 900] : [350, 1100];
        for (const delay of delays) {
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

    const canonicalConvKey = deriveConvKey(filePath, convKey);
    this.knownTranscripts.add(filePath);

    let cursor = this.fileCursors.get(filePath);
    const firstSight = !cursor;
    if (!cursor) {
      cursor = {
        offset: 0,
        partial: '',
        convKey: canonicalConvKey,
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
    const customWindow = this._getCustomContextWindow();
    let mutated = false;
    let latestLiveTurn = null;

    // Parse all complete JSON lines first so PLANNER_RESPONSE durations can reference
    // the FIRST trailing tool-call step (created_at marks step start, not completion).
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
        // In AGY transcripts, CHECKPOINT input_tokens + cache_read_tokens is the PRE-compaction
        // prompt sent to the summarizer, while output_tokens is the compacted summary size.
        const preCompactContext = (Number(obj.input_tokens) || 0) + (Number(obj.cache_read_tokens) || 0);
        const summaryTokens = Math.max(0, Number(obj.output_tokens) || 0);
        const contextWindow = inferContextWindow(this.lastModel, customWindow);
        const compactTurn = {
          ts: Number.isFinite(stepTsMs) ? stepTsMs : now,
          stepIndex: Number(obj.step_index) || 0,
          model: this.lastModel || '',
          modelShort: shortModelLabel(this.lastModel),
          inputTokens: 0,
          cacheReadTokens: 0,
          outputTokens: summaryTokens,
          totalContext: summaryTokens,
          preCompactContext,
          contextEstimated: true,
          contextWindow,
          contextWindowCustom: customWindow >= 32_000,
          contextPct: round1(Math.min(100, (summaryTokens / contextWindow) * 100)),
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
        if (shouldBroadcastLive) {
          this.latestTurn = compactTurn;
          latestLiveTurn = compactTurn;
          mutated = true;
        }
        continue;
      }

      if (obj.type !== 'PLANNER_RESPONSE') {
        if (Number.isFinite(stepTsMs)) cursor.lastStepTsMs = stepTsMs;
        continue;
      }

      const stepIdx = Number(obj.step_index);
      const dedupKey = `${stepDateKey}:${canonicalConvKey}:${Number.isFinite(stepIdx) ? stepIdx : stepTsMs}`;
      const alreadyCounted = this.seenKeys.has(dedupKey);

      const inputTokens = Math.max(0, Number(obj.input_tokens) || 0);
      const cacheReadTokens = Math.max(0, Number(obj.cache_read_tokens) || 0);
      const outputTokens = Math.max(0, Number(obj.output_tokens) || 0);
      const model = String(obj.model || this.lastModel || '');
      const promptTotal = inputTokens + cacheReadTokens;
      // Use promptTotal (input + cache_read) as active context occupancy so ephemeral thinking tokens
      // in output_tokens do not inflate context % above AGY's official context gauge.
      const totalContext = promptTotal;
      const contextWindow = inferContextWindow(model, customWindow);
      const contextPct = round1(Math.min(100, (totalContext / contextWindow) * 100));
      const cacheHitRate = promptTotal > 0 ? round1((cacheReadTokens / promptTotal) * 100) : 0;
      const billableUnits = calcBillableUnits(inputTokens, cacheReadTokens, outputTokens);
      const cacheMissed = cacheReadTokens === 0 && inputTokens >= 15_000;
      const mealSize = classifyMeal(billableUnits, outputTokens, cacheMissed);

      // Locate FIRST trailing GENERIC tool-call step (marks when model finished generating and dispatched tools)
      let firstGenericTs = 0;
      if (Number.isFinite(stepTsMs)) {
        for (let j = idx + 1; j < parsed.length; j++) {
          const nxt = parsed[j];
          if (nxt.type === 'PLANNER_RESPONSE' || nxt.type === 'USER_INPUT' || nxt.type === 'CHECKPOINT') break;
          if (nxt.type === 'GENERIC') {
            const nts = nxt.created_at ? Date.parse(nxt.created_at) : NaN;
            if (Number.isFinite(nts) && nts > stepTsMs) {
              firstGenericTs = nts;
              break;
            }
          }
        }
      }

      // Compute authentic effective output tok/s (model generation time only, excluding tool runtime):
      // 1. Live: match PreInvocation -> first PreToolUse (or PostInvocation/Stop when no tool call)
      // 2. Live fallback if PreToolUse wasn't active yet: clamp to firstGenericTs when tool runtime is present
      // 3. Historical backfill: firstGenericTs - stepTsMs
      let elapsedSec = 0;
      const inv = this.activeInv.get(canonicalConvKey);
      let matchedSpan = null;
      if (shouldBroadcastLive && inv) {
        if (inv.startMs > 0 && (!Number.isFinite(stepTsMs) || Math.abs(stepTsMs - inv.startMs) <= 4500)) {
          const endMs = inv.modelEndMs > inv.startMs ? inv.modelEndMs : inv.lastEndMs > inv.startMs ? inv.lastEndMs : now;
          matchedSpan = { startMs: inv.startMs, endMs, fromPreTool: inv.endFromPreTool };
        } else if (Number.isFinite(stepTsMs) && inv.completedSpans.length > 0) {
          for (let sIdx = inv.completedSpans.length - 1; sIdx >= 0; sIdx--) {
            const sp = inv.completedSpans[sIdx];
            if (Math.abs(stepTsMs - sp.startMs) <= 4500) {
              matchedSpan = sp;
              break;
            }
          }
        }
      }

      if (matchedSpan && matchedSpan.endMs > matchedSpan.startMs) {
        let effectiveEndMs = matchedSpan.endMs;
        if (!matchedSpan.fromPreTool && firstGenericTs > matchedSpan.startMs + 500 && firstGenericTs < effectiveEndMs - 800) {
          effectiveEndMs = firstGenericTs;
        }
        const diff = (effectiveEndMs - matchedSpan.startMs) / 1000;
        if (diff >= 0.5 && diff <= 300) elapsedSec = diff;
      } else if (firstGenericTs > stepTsMs) {
        const diff = (firstGenericTs - stepTsMs) / 1000;
        if (diff >= 1 && diff <= 300) elapsedSec = diff;
      }
      if (Number.isFinite(stepTsMs)) cursor.lastStepTsMs = stepTsMs;

      const rawTps = elapsedSec > 0 && outputTokens > 0 ? outputTokens / elapsedSec : 0;
      const tokPerSec = rawTps > 0 && rawTps <= 450 ? round1(rawTps) : 0;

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
        contextWindowCustom: customWindow >= 32_000,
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
        if (tokPerSec > 0 && elapsedSec > 0) {
          this.today.speedSum += tokPerSec;
          this.today.speedCount += 1;
          this.today.timedOutputTokens += outputTokens;
          this.today.timedElapsedSec = round1(this.today.timedElapsedSec + elapsedSec);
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
        if (!shouldBroadcastLive && this.recentTurns.length > 1) {
          this.recentTurns.sort((a, b) => (a.ts || 0) - (b.ts || 0));
        }
        if (this.recentTurns.length > 16) {
          this.recentTurns = this.recentTurns.slice(-16);
        }
        if (!this.latestTurn || turn.ts >= (this.latestTurn.ts || 0)) {
          this.latestTurn = turn;
        }
        mutated = true;
      } else if (!this.latestTurn || turn.ts > (this.latestTurn.ts || 0)) {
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
      this.onTelemetry?.({ live: true, turn: this._applyContextWindow(latestLiveTurn), ...snap });
    } else if (mutated) {
      const snap = this.getSnapshot();
      this.onTelemetry?.({ live: false, turn: null, ...snap });
    }
  }

  _checkStalls() {
    const now = Date.now();
    for (const [convKey, inv] of this.activeInv.entries()) {
      // Only warn when the model itself hasn't finished generating (modelEndMs === 0), not during long shell commands
      if (inv.startMs > 0 && inv.modelEndMs === 0 && !inv.stallNotified) {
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
