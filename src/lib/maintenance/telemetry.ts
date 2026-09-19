/**
 * Read-only aggregation over the compiler's JSONL run log for the live
 * maintenance view. It mirrors the ledger's stance: this observes model and
 * agent work and never decides, publishes, or repairs anything.
 *
 * The log is the record. Lines written by the current worker carry no
 * timestamp, so callers stamp each line with its arrival time; future workers
 * write an `at` field that takes precedence when present.
 */

export interface ModelPrice {
  /** USD per million input tokens. */
  input: number;
  /** USD per million output tokens. */
  output: number;
  source?: string;
}

export type PricingMap = Record<string, ModelPrice>;

export interface UsageTotals {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  retries: number;
  estCostUsd: number;
  unpricedCalls: number;
}

export interface OperationTotals extends UsageTotals {
  operation: string;
  models: string[];
  lastAtMs: number | null;
}

export interface ChapterTotals extends UsageTotals {
  chapter: number;
}

export interface RetryRecord {
  atMs: number;
  stamped: boolean;
  operation: string;
  /** Retry-boundary label from the log line, e.g. `structured_chat`. */
  boundary: string;
  failureCode: string;
  retry: number;
  maxRetries: number;
}

export interface ControlRecord {
  atMs: number;
  stamped: boolean;
  action: string;
  reason: string;
  turn: number | null;
}

export interface FeedEntry {
  atMs: number;
  /** Missing on backlog lines that predate the stream connection. */
  stamped: boolean;
  kind: string;
  tone: "info" | "ok" | "warn" | "fail" | "dim";
  text: string;
}

export interface CurrentPhase {
  chapter: number | null;
  stage: string;
  pass: string | null;
  window: number | null;
  windows: number | null;
  item: number | null;
  items: number | null;
  state: string;
  startedAtMs: number;
  /** False when the phase began in the backlog, so its true start is unknown. */
  startStamped: boolean;
  updatedAtMs: number;
}

export interface InFlightCall {
  operation: string;
  model: string;
  endpoint: string;
  startedAtMs: number;
  outputChars: number | null;
  streamedAtMs: number | null;
}

export interface FailuresSnapshot {
  /** Failed model attempts seen (each cost time even though it produced no usage). */
  count: number;
  /** Wall time spent on those failed attempts — the cost the usage ledger omits. */
  totalMs: number;
  byClass: Array<{ failureClass: string; count: number; totalMs: number }>;
}

export interface PaceSnapshot {
  /** Highest chapter seen (usually mid-flight). */
  currentChapter: number | null;
  /** Recent wall-clock per finished chapter, or null until two are measured. */
  msPerChapter: number | null;
  /** How many finished chapters fed the average. */
  chaptersMeasured: number;
}

export interface TelemetrySnapshot {
  totals: UsageTotals;
  operations: OperationTotals[];
  chapters: ChapterTotals[];
  pace: PaceSnapshot;
  failures: FailuresSnapshot;
  retriesByCode: Array<{ failureCode: string; count: number }>;
  recentRetries: RetryRecord[];
  controls: ControlRecord[];
  controlCount: number;
  feed: FeedEntry[];
  feedVersion: number;
  currentPhase: CurrentPhase | null;
  inFlight: InFlightCall | null;
  lastEventAtMs: number | null;
  lastUsageAtMs: number | null;
  runSummary: Record<string, unknown> | null;
}

const feedLimit = 300;
const recentRetryLimit = 12;
const controlLimit = 12;

// The run log can also contain complete private failure/tool payloads. Only
// schema-shaped operational fields cross the public maintenance endpoint.
const publicFields = new Set([
  "stage", "at", "chapter", "operation", "model", "endpoint", "pass", "state",
  "window", "windows", "item", "items", "inputTokens", "outputTokens", "durationMs",
  "elapsedMs", "outputChars", "failureCode", "failureClass", "retry", "maxRetries",
  "action", "reason", "turn", "calls", "count", "accepted", "rejected", "deferred",
  "candidates", "entities", "claims", "relationships", "cacheHit", "target", "status",
]);

export function publicTelemetryLine(text: string): string | null {
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if (typeof value.stage !== "string" && !(typeof value.chapter === "number" && typeof value.state === "string")) return null;
    const fields = Object.entries(value).filter(([key, entry]) =>
      publicFields.has(key) &&
      (!(key === "reason" || key === "action") || value.stage === "structured_agent_control") &&
      (typeof entry === "number" || typeof entry === "boolean" ||
        (typeof entry === "string" && entry.length <= 160)),
    );
    return JSON.stringify(Object.fromEntries(fields));
  } catch {
    // Bare bounded diagnostic codes are useful; prose, stacks and credentials
    // remain exclusively in the private run log and decision trail.
    return /^[A-Z][A-Z0-9_]{5,100}$/.test(text.trim()) ? text.trim() : null;
  }
}

function emptyTotals(): UsageTotals {
  return {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    durationMs: 0,
    retries: 0,
    estCostUsd: 0,
    unpricedCalls: 0,
  };
}

function asCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : 0;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asChapter(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : null;
}

export function estimateCostUsd(
  pricing: PricingMap,
  model: string,
  inputTokens: number,
  outputTokens: number,
): number | null {
  const price = pricing[model];
  if (!price) return null;
  return (
    (inputTokens / 1_000_000) * price.input +
    (outputTokens / 1_000_000) * price.output
  );
}

export function formatUsd(value: number): string {
  if (value === 0) return "$0";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 1) return `$${value.toFixed(3)}`;
  if (value < 100) return `$${value.toFixed(2)}`;
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

export function formatTokens(value: number): string {
  if (value < 1_000) return String(value);
  if (value < 1_000_000) {
    return `${(value / 1_000).toFixed(value < 10_000 ? 1 : 0)}k`;
  }
  return `${(value / 1_000_000).toFixed(2)}M`;
}

export function formatDuration(ms: number): string {
  if (ms < 1_000) return `${Math.max(0, Math.round(ms))}ms`;
  const seconds = ms / 1_000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  if (minutes < 60) return `${minutes}m ${rest.toString().padStart(2, "0")}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${(minutes % 60).toString().padStart(2, "0")}m`;
}

/** Coarser than formatDuration: for multi-hour/day ETAs, not sub-minute work. */
export function formatEta(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const minutes = ms / 60_000;
  if (minutes < 90) return `${Math.round(minutes)} min`;
  const hours = ms / 3_600_000;
  if (hours < 48) return `${hours.toFixed(1)} h`;
  return `${(hours / 24).toFixed(1)} days`;
}

/**
 * A bare stderr diagnostic such as `INGEST_UNEXPECTED_FAILURE`, or a process
 * epilogue such as pnpm's `Command failed with signal "SIGTERM"`.
 */
function isFailureCodeLine(text: string): boolean {
  return (
    (/^[A-Z][A-Z0-9_:.-]{5,}$/.test(text) && text.includes("_")) ||
    /ERR_|command failed|error:/iu.test(text)
  );
}

export function createTelemetryAggregator(pricing: PricingMap) {
  const totals = emptyTotals();
  const operations = new Map<
    string,
    UsageTotals & { models: Set<string>; lastAtMs: number | null }
  >();
  const chapters = new Map<number, UsageTotals>();
  // Earliest stamped timestamp seen per chapter — its wall-clock start. The gap
  // between consecutive chapters' starts is a finished chapter's real duration.
  const chapterFirstAtMs = new Map<number, number>();
  const retriesByCode = new Map<string, number>();
  let failedAttempts = 0;
  let failedAttemptMs = 0;
  const failuresByClass = new Map<string, { count: number; totalMs: number }>();
  const recentRetries: RetryRecord[] = [];
  const controls: ControlRecord[] = [];
  let controlCount = 0;
  const feed: FeedEntry[] = [];
  let feedVersion = 0;
  let currentPhase: CurrentPhase | null = null;
  let inFlight: InFlightCall | null = null;
  let lastEventAtMs: number | null = null;
  let lastUsageAtMs: number | null = null;
  /** Attributes retry lines, which only carry the retry-boundary label. */
  let lastCallOperation: string | null = null;
  let runSummary: Record<string, unknown> | null = null;

  function operationBucket(operation: string) {
    let bucket = operations.get(operation);
    if (!bucket) {
      bucket = { ...emptyTotals(), models: new Set(), lastAtMs: null };
      operations.set(operation, bucket);
    }
    return bucket;
  }

  function chapterBucket(chapter: number) {
    let bucket = chapters.get(chapter);
    if (!bucket) {
      bucket = emptyTotals();
      chapters.set(chapter, bucket);
    }
    return bucket;
  }

  function pushFeed(entry: FeedEntry) {
    feed.unshift(entry);
    if (feed.length > feedLimit) feed.length = feedLimit;
    feedVersion += 1;
  }

  function applyUsage(line: Record<string, unknown>, atMs: number) {
    const operation = asString(line.operation) ?? "unattributed";
    const model = asString(line.model) ?? "unknown";
    const inputTokens = asCount(line.inputTokens);
    const outputTokens = asCount(line.outputTokens);
    const durationMs = asCount(line.durationMs);
    const chapter = asChapter(line.chapter);
    const cost = estimateCostUsd(pricing, model, inputTokens, outputTokens);

    if (chapter !== null) {
      const existing = chapterFirstAtMs.get(chapter);
      if (existing === undefined || atMs < existing) {
        chapterFirstAtMs.set(chapter, atMs);
      }
    }
    const buckets = [
      totals,
      operationBucket(operation),
      ...(chapter === null ? [] : [chapterBucket(chapter)]),
    ];
    for (const bucket of buckets) {
      bucket.calls += 1;
      bucket.inputTokens += inputTokens;
      bucket.outputTokens += outputTokens;
      bucket.durationMs += durationMs;
      if (cost === null) bucket.unpricedCalls += 1;
      else bucket.estCostUsd += cost;
    }
    const opBucket = operationBucket(operation);
    opBucket.models.add(model);
    opBucket.lastAtMs = atMs;
    lastUsageAtMs = atMs;
    lastCallOperation = operation;
    if (inFlight && inFlight.operation === operation) inFlight = null;

    pushFeed({
      atMs,
      stamped: true,
      kind: "model_usage",
      tone: "ok",
      text: `${operation} · ${formatTokens(inputTokens)} in / ${formatTokens(outputTokens)} out · ${formatDuration(durationMs)}${cost === null ? "" : ` · ${formatUsd(cost)}`}`,
    });
  }

  function applyRetry(
    line: Record<string, unknown>,
    atMs: number,
    stamped: boolean,
  ) {
    const failureCode = asString(line.failureCode) ?? "UNKNOWN";
    const operation = lastCallOperation ?? "unattributed";
    const record: RetryRecord = {
      atMs,
      stamped,
      operation,
      boundary: asString(line.operation) ?? "unknown",
      failureCode,
      retry: asCount(line.retry),
      maxRetries: asCount(line.maxRetries),
    };
    totals.retries += 1;
    operationBucket(operation).retries += 1;
    retriesByCode.set(
      failureCode,
      (retriesByCode.get(failureCode) ?? 0) + 1,
    );
    recentRetries.unshift(record);
    if (recentRetries.length > recentRetryLimit) {
      recentRetries.length = recentRetryLimit;
    }
    pushFeed({
      atMs,
      stamped: true,
      kind: "model_retry",
      tone: record.retry >= record.maxRetries ? "fail" : "warn",
      text: `retry ${record.retry}/${record.maxRetries} · ${failureCode} · ${operation}`,
    });
  }

  function applyAttempt(line: Record<string, unknown>, atMs: number) {
    const elapsedMs = asCount(line.elapsedMs);
    const failureClass = asString(line.failureClass) ?? "other";
    const failureCode = asString(line.failureCode) ?? "UNKNOWN";
    const operation = asString(line.operation) ?? "unattributed";
    failedAttempts += 1;
    failedAttemptMs += elapsedMs;
    const bucket = failuresByClass.get(failureClass) ?? { count: 0, totalMs: 0 };
    bucket.count += 1;
    bucket.totalMs += elapsedMs;
    failuresByClass.set(failureClass, bucket);
    pushFeed({
      atMs,
      stamped: true,
      kind: "model_attempt",
      tone: "warn",
      text: `failed attempt · ${failureClass} · ${failureCode} · ${operation} · ${formatDuration(elapsedMs)}`,
    });
  }

  function applyControl(
    line: Record<string, unknown>,
    atMs: number,
    stamped: boolean,
  ) {
    const record: ControlRecord = {
      atMs,
      stamped,
      action: asString(line.action) ?? "unknown",
      reason: asString(line.reason) ?? "unknown",
      turn: asChapter(line.turn),
    };
    controlCount += 1;
    controls.unshift(record);
    if (controls.length > controlLimit) controls.length = controlLimit;
    pushFeed({
      atMs,
      stamped: true,
      kind: "agent_control",
      tone: "warn",
      text: `agent control · ${record.action} (${record.reason})${record.turn === null ? "" : ` · turn ${record.turn}`}`,
    });
  }

  function applyCallStart(line: Record<string, unknown>, atMs: number) {
    const operation = asString(line.operation) ?? "unattributed";
    inFlight = {
      operation,
      model: asString(line.model) ?? "unknown",
      endpoint: asString(line.endpoint) ?? "chat",
      startedAtMs: atMs,
      outputChars: null,
      streamedAtMs: null,
    };
    lastCallOperation = operation;
  }

  function applyStream(line: Record<string, unknown>, atMs: number) {
    const operation = asString(line.operation) ?? "unattributed";
    if (!inFlight || inFlight.operation !== operation) {
      inFlight = {
        operation,
        model: asString(line.model) ?? "unknown",
        endpoint: "chat",
        startedAtMs: atMs - asCount(line.elapsedMs),
        outputChars: null,
        streamedAtMs: null,
      };
    }
    inFlight.outputChars = asCount(line.outputChars);
    inFlight.streamedAtMs = atMs;
  }

  function applyPhase(
    line: Record<string, unknown>,
    atMs: number,
    stamped: boolean,
  ) {
    const stage = asString(line.stage);
    if (!stage) return;
    const chapter = asChapter(line.chapter);
    const pass = asString(line.pass);
    const window = asChapter(line.window);
    const windows = asChapter(line.windows);
    const item = asChapter(line.item);
    const items = asChapter(line.items);
    const state = asString(line.state) ?? "running";
    const samePhase =
      currentPhase &&
      currentPhase.stage === stage &&
      currentPhase.pass === pass &&
      currentPhase.window === window &&
      currentPhase.item === item &&
      currentPhase.chapter === chapter;
    // Observational event names (prompt composition, resolver signals, etc.)
    // are not a chapter phase and must not erase the last reported phase.
    if (chapter !== null && (asString(line.state) !== null || asString(line.pass) !== null)) currentPhase = {
      chapter,
      stage,
      pass,
      window,
      windows,
      item,
      items,
      state,
      startedAtMs: samePhase ? currentPhase!.startedAtMs : atMs,
      startStamped: samePhase ? currentPhase!.startStamped : stamped,
      updatedAtMs: atMs,
    };
    const location = [
      chapter === null ? null : `ch ${chapter}`,
      stage,
      pass,
      window === null ? null : `window ${window}${windows === null ? "" : `/${windows}`}`,
      item === null ? null : `item ${item}${items === null ? "" : `/${items}`}`,
    ]
      .filter(Boolean)
      .join(" · ");
    const extras = Object.entries(line)
      .filter(
        ([key]) =>
          ![
            "stage",
            "chapter",
            "pass",
            "window",
            "windows",
            "item",
            "items",
            "state",
            "at",
          ].includes(key),
      )
      .map(([key, value]) => `${key} ${String(value)}`)
      .join(" · ");
    pushFeed({
      atMs,
      stamped: true,
      kind: stage,
      tone: state === "failed" ? "fail" : "info",
      text: `${location} · ${state}${extras ? ` · ${extras}` : ""}`,
    });
  }

  function applyParsed(
    line: Record<string, unknown>,
    atMs: number,
    stamped: boolean,
  ) {
    const stage = asString(line.stage);
    switch (stage) {
      case "model_usage":
        applyUsage(line, atMs);
        return;
      case "model_retry":
        applyRetry(line, atMs, stamped);
        return;
      case "model_attempt":
        applyAttempt(line, atMs);
        return;
      case "structured_agent_control":
        applyControl(line, atMs, stamped);
        return;
      case "model_call_start":
        applyCallStart(line, atMs);
        return;
      case "model_stream":
        applyStream(line, atMs);
        return;
      case "model_usage_run":
        runSummary = line;
        pushFeed({
          atMs,
          stamped: true,
          kind: "run_summary",
          tone: "ok",
          text: `run summary · ${asCount(line.calls)} calls · ${formatTokens(asCount(line.inputTokens))} in / ${formatTokens(asCount(line.outputTokens))} out`,
        });
        return;
      default:
        break;
    }
    if (stage) {
      applyPhase(line, atMs, stamped);
      return;
    }
    // Chapter boundary lines from the completion loop carry no stage.
    const chapter = asChapter(line.chapter);
    const state = asString(line.state);
    if (chapter !== null && state) {
      pushFeed({
        atMs,
        stamped: true,
        kind: "chapter",
        tone: state.includes("blocked") ? "warn" : "ok",
        text: `ch ${chapter} · ${state}`,
      });
      return;
    }
    pushFeed({
      atMs,
      stamped: true,
      kind: "event",
      tone: "dim",
      text: JSON.stringify(line),
    });
  }

  return {
    /**
     * Apply one raw log line. `arrivalAtMs` stamps lines that carry no `at`
     * field; pass `stamped: false` for backlog lines whose true time is
     * unknown.
     */
    applyLine(text: string, arrivalAtMs: number, stamped = true) {
      const trimmed = text.trim();
      if (!trimmed) return;
      let atMs = arrivalAtMs;
      if (trimmed.startsWith("{")) {
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          parsed = null;
        }
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const line = parsed as Record<string, unknown>;
          const at = asString(line.at);
          if (at) {
            const explicit = Date.parse(at);
            if (Number.isFinite(explicit)) {
              atMs = explicit;
              stamped = true;
            }
          }
          // Backlog arrival is not activity; the log's mtime covers that era.
          if (stamped) lastEventAtMs = atMs;
          const before = feed.length;
          const beforeVersion = feedVersion;
          applyParsed(line, atMs, stamped);
          if (!stamped && (feed.length > before || feedVersion > beforeVersion)) {
            const entry = feed[0];
            if (entry) entry.stamped = false;
          }
          return;
        }
      }
      if (stamped) lastEventAtMs = atMs;
      pushFeed({
        atMs,
        stamped,
        kind: "log",
        tone: isFailureCodeLine(trimmed) ? "fail" : "dim",
        text: trimmed,
      });
    },

    reset() {
      Object.assign(totals, emptyTotals());
      operations.clear();
      chapters.clear();
      chapterFirstAtMs.clear();
      retriesByCode.clear();
      failedAttempts = 0;
      failedAttemptMs = 0;
      failuresByClass.clear();
      recentRetries.length = 0;
      controls.length = 0;
      controlCount = 0;
      feed.length = 0;
      feedVersion += 1;
      currentPhase = null;
      inFlight = null;
      lastEventAtMs = null;
      lastUsageAtMs = null;
      lastCallOperation = null;
      runSummary = null;
    },

    snapshot(): TelemetrySnapshot {
      // Pace from consecutive chapter starts; only count adjacent chapters so a
      // resume gap or a skipped chapter never inflates the average. The current
      // (highest) chapter is mid-flight, so its own duration is not yet counted.
      const paceEntries = [...chapterFirstAtMs.entries()].sort(
        (left, right) => left[0] - right[0],
      );
      const finishedDurations: number[] = [];
      for (let index = 1; index < paceEntries.length; index += 1) {
        const [chapter, atMs] = paceEntries[index];
        const [prevChapter, prevAtMs] = paceEntries[index - 1];
        if (chapter === prevChapter + 1 && atMs > prevAtMs) {
          finishedDurations.push(atMs - prevAtMs);
        }
      }
      const recent = finishedDurations.slice(-5);
      const pace: PaceSnapshot = {
        currentChapter: paceEntries.length
          ? paceEntries[paceEntries.length - 1][0]
          : null,
        msPerChapter: recent.length
          ? recent.reduce((sum, value) => sum + value, 0) / recent.length
          : null,
        chaptersMeasured: finishedDurations.length,
      };
      const failures: FailuresSnapshot = {
        count: failedAttempts,
        totalMs: failedAttemptMs,
        byClass: [...failuresByClass.entries()]
          .map(([failureClass, bucket]) => ({ failureClass, ...bucket }))
          .sort((left, right) => right.totalMs - left.totalMs),
      };
      return {
        pace,
        failures,
        totals: { ...totals },
        operations: [...operations.entries()]
          .map(([operation, bucket]) => ({
            operation,
            calls: bucket.calls,
            inputTokens: bucket.inputTokens,
            outputTokens: bucket.outputTokens,
            durationMs: bucket.durationMs,
            retries: bucket.retries,
            estCostUsd: bucket.estCostUsd,
            unpricedCalls: bucket.unpricedCalls,
            models: [...bucket.models],
            lastAtMs: bucket.lastAtMs,
          }))
          .sort(
            (left, right) =>
              right.inputTokens + right.outputTokens -
                (left.inputTokens + left.outputTokens) ||
              left.operation.localeCompare(right.operation),
          ),
        chapters: [...chapters.entries()]
          .map(([chapter, bucket]) => ({ chapter, ...bucket }))
          .sort((left, right) => left.chapter - right.chapter),
        retriesByCode: [...retriesByCode.entries()]
          .map(([failureCode, count]) => ({ failureCode, count }))
          .sort((left, right) => right.count - left.count),
        recentRetries: [...recentRetries],
        controls: [...controls],
        controlCount,
        feed: [...feed],
        feedVersion,
        currentPhase: currentPhase ? { ...currentPhase } : null,
        inFlight: inFlight ? { ...inFlight } : null,
        lastEventAtMs,
        lastUsageAtMs,
        runSummary,
      };
    },
  };
}

export type TelemetryAggregator = ReturnType<typeof createTelemetryAggregator>;
