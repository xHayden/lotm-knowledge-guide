/**
 * Model-call memo keyed on exact request bytes (staged rollout, December 6).
 *
 * A key is sha256 over the endpoint, the runtime identity (Ollama version,
 * server executable, weights digest and output-affecting server settings; the
 * Gateway provider) and the exact UTF-8 request body. Every model-facing input
 * is in that body: prompts, schema, tool definitions, the whole history
 * including earlier tool results, and sampling options with the seed.
 * Responses are parsed again on every use, so controller code never reads a
 * stale normalized value.
 *
 * Scope. Answers are stored per namespace and chapter scope. Ingestion derives
 * its namespace from the database incarnation and book row (one run lineage),
 * so a resumed run in the same database is served while a different database,
 * a rebuild or a template clone is not. Slot counters belong to one memo
 * scope: its k-th identical request maps to slot k. A scope therefore never
 * receives an answer it recorded itself, so an uninterrupted run behaves
 * exactly as it would without the memo. Any later scope for the same chapter
 * re-walks the recorded sequence: normally a resumed process, but also a
 * second run of that chapter in the same process. Processes that never open
 * a memo scope (replay batteries, audits, the reader) are untouched.
 * Cross-lineage reuse is an explicit, read-only `inherit` list.
 *
 * Validity. Only a response that its controller accepted is stored as an
 * answer: HTTP 200, complete body, transport parse, and no rejection (repair,
 * length stop, empty reply, invalid tool arguments). A response is committed
 * when its outermost enclosing whole-operation attempt succeeds; a failed
 * attempt turns every pending response it contains into a failure record.
 * Failures are recorded and never served. When a memo scope itself fails for
 * any reason its owner does not retain (ingestion retains only model
 * transport failures), an invalidation barrier makes every earlier answer in
 * its own chapter and the scopes it used unusable, so a relaunch samples the
 * model again.
 *
 * Modes (`MODEL_CALL_MEMO`): `shadow` (default during the staged rollout)
 * computes keys, records would-hit/miss and builds the store, but every
 * request still reaches the model; `1` serves hits; `0` disables the memo.
 * This is observation plus resume reuse. It never decides, publishes, or
 * repairs anything, and it does not change requests or retry policy.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import {
  closeSync,
  existsSync,
  fstatSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readlinkSync,
  readSync,
  writeSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  auditRecord,
  auditedFetch,
  currentAuditChapter,
  currentAuditSessionId,
  modelAuditRoot,
  onResponseInterrupted,
  readAuditBlob,
  writeAuditBlob,
} from "./audit";

export const modelCallMemoFormat = "lotm-model-call-memo-v1";
export const modelCallMemoRoot = fileURLToPath(
  new URL("../../../.data/model-call-memo/", import.meta.url),
);

export type ModelCallMemoMode = "off" | "shadow" | "serve";

/** Unset means `shadow` until the GPU A/A kill test passes. */
export function parseModelCallMemoMode(value: string | undefined): ModelCallMemoMode {
  if (value === undefined || value === "" || value === "shadow") return "shadow";
  if (value === "1") return "serve";
  if (value === "0") return "off";
  throw new Error("MODEL_CALL_MEMO_MODE_INVALID");
}

// ---------------------------------------------------------------------------
// Key

export type ModelCallRuntime =
  | {
      provider: "ollama";
      version: string;
      /** The listening server's executable, when it could be observed. */
      server: string | null;
      model: string;
      digest: string;
      /** Null when the server's settings could not be established. */
      settings: Readonly<Record<string, string>> | null;
      salt: string;
    }
  | { provider: "vercel-ai-gateway"; salt: string };

/** Fixed field order; settings sorted by name. The settings source is provenance, not identity. */
export function canonicalModelCallRuntime(runtime: ModelCallRuntime): string {
  if (runtime.provider === "vercel-ai-gateway") {
    return JSON.stringify(["vercel-ai-gateway", runtime.salt]);
  }
  const settings = runtime.settings === null
    ? null
    : Object.entries(runtime.settings).sort(([left], [right]) =>
        left < right ? -1 : left > right ? 1 : 0,
      );
  return JSON.stringify([
    "ollama",
    runtime.version,
    runtime.server,
    runtime.model,
    runtime.digest,
    settings,
    runtime.salt,
  ]);
}

/**
 * sha256 over length-prefixed parts, so no two different (endpoint, runtime,
 * body) triples can frame to the same byte stream.
 */
export function modelCallMemoKey(input: {
  endpoint: string;
  runtime: string;
  body: string;
}): string {
  const hash = createHash("sha256");
  for (const part of [modelCallMemoFormat, input.endpoint, input.runtime, input.body]) {
    const bytes = Buffer.from(part, "utf8");
    hash.update(`${bytes.byteLength}:`);
    hash.update(bytes);
    hash.update(",");
  }
  return hash.digest("hex");
}

// ---------------------------------------------------------------------------
// Runtime identity

export type OllamaSettingsSource = "process_environment" | "declared" | "unknown";

export interface OllamaRuntimeReport {
  version: string;
  models: ReadonlyArray<{ name: string; digest: string }>;
  settings: Readonly<Record<string, string>> | null;
  settingsSource: OllamaSettingsSource;
  server: string | null;
  /** Declared settings that disagree with the observed server process. */
  declaredMismatch?: readonly string[];
  /** A listener that is not an Ollama server (a tunnel or proxy); its environment is ignored. */
  ignoredListener?: string;
}
export type OllamaRuntimeProbe = (baseUrl: string) => Promise<OllamaRuntimeReport>;

/** Server settings that change numerics or truncation. */
export const outputAffectingOllamaSettings = [
  "OLLAMA_CONTEXT_LENGTH",
  "OLLAMA_FLASH_ATTENTION",
  "OLLAMA_KV_CACHE_TYPE",
  "OLLAMA_NEW_ENGINE",
  "OLLAMA_NUM_PARALLEL",
] as const;

function pickSettings(environment: Readonly<Record<string, unknown>>) {
  return Object.fromEntries(
    outputAffectingOllamaSettings.flatMap((name) =>
      typeof environment[name] === "string" ? [[name, environment[name] as string]] : [],
    ),
  ) as Record<string, string>;
}

function parseDeclaredSettings(declared: string) {
  return pickSettings(Object.fromEntries(
    declared.split(",").map((pair) => {
      const index = pair.indexOf("=");
      return index < 0
        ? [pair.trim(), ""]
        : [pair.slice(0, index).trim(), pair.slice(index + 1).trim()];
    }),
  ));
}

/** The process listening on the Ollama port, as far as this machine shows it. */
export interface OllamaServerProcess {
  executable: string;
  /** Its complete environment; `ollama serve` reads its settings only from here. */
  environment: Readonly<Record<string, string>>;
}

/**
 * Settings belong to the server process that is actually listening. Its own
 * environment is authoritative (the Ollama app and the Homebrew launch agent
 * both pass settings that way), but only when that process is an `ollama`
 * executable: an SSH tunnel or a socat/Docker proxy listening on the port
 * says nothing about the server behind it. `OLLAMA_RUNTIME_SETTINGS=KEY=VALUE,...`
 * is a declaration for a server this machine cannot observe, such as a remote
 * one. Otherwise the settings are unknown, and the memo never serves under them.
 */
export function ollamaServerSettings(input: {
  declared?: string;
  process?: OllamaServerProcess | null;
}): Pick<OllamaRuntimeReport, "settings" | "settingsSource" | "server" | "declaredMismatch" | "ignoredListener"> {
  const declared = input.declared?.trim() ? parseDeclaredSettings(input.declared) : null;
  const ignoredListener = input.process && basename(input.process.executable) !== "ollama"
    ? input.process.executable
    : null;
  const listener = ignoredListener ? { ignoredListener } : {};
  if (input.process && !ignoredListener) {
    const settings = pickSettings(input.process.environment);
    const mismatch = declared
      ? outputAffectingOllamaSettings.filter((name) => declared[name] !== settings[name])
      : [];
    return {
      settings,
      settingsSource: "process_environment",
      server: input.process.executable,
      ...(mismatch.length ? { declaredMismatch: mismatch } : {}),
    };
  }
  if (declared) return { settings: declared, settingsSource: "declared", server: null, ...listener };
  return { settings: null, settingsSource: "unknown", server: null, ...listener };
}

/**
 * `ps -E` prints the command followed by its environment. Returns null when
 * the environment is not visible (no `NAME=value` word at all).
 */
export function parseProcessEnvironmentListing(listing: string): Record<string, string> | null {
  const environment: Record<string, string> = {};
  let visible = false;
  for (const word of listing.trim().split(/\s+/u)) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/u.exec(word);
    if (!match) continue;
    visible = true;
    environment[match[1]!] = match[2]!;
  }
  return visible ? environment : null;
}

const run = promisify(execFile);
const loopbackHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** The TCP port a base URL connects to: its own, else the scheme's default. */
export function ollamaListenerPort(baseUrl: string) {
  const url = new URL(baseUrl);
  return url.port || (url.protocol === "https:" ? "443" : "80");
}

/** Read-only process lookup: `lsof` for the listener, then `ps` or `/proc` for it. */
async function findOllamaServerProcess(baseUrl: string): Promise<OllamaServerProcess | null> {
  const url = new URL(baseUrl);
  if (!loopbackHosts.has(url.hostname)) return null;
  const options = { timeout: 2_000, encoding: "utf8" as const, maxBuffer: 1024 * 1024 };
  try {
    const { stdout } = await run("lsof", ["-nP", `-iTCP:${ollamaListenerPort(baseUrl)}`, "-sTCP:LISTEN", "-Fp"], options);
    const pids = [...new Set([...stdout.matchAll(/^p(\d+)$/gmu)].map((match) => match[1]!))];
    if (pids.length !== 1) return null;
    const pid = pids[0]!;
    if (process.platform === "darwin") {
      const executable = (await run("ps", ["-o", "comm=", "-p", pid], options)).stdout.trim();
      const environment = parseProcessEnvironmentListing(
        (await run("ps", ["-E", "-ww", "-o", "command=", "-p", pid], options)).stdout,
      );
      return executable && environment ? { executable, environment } : null;
    }
    if (process.platform === "linux") {
      const environment = Object.fromEntries(readFileSync(`/proc/${pid}/environ`, "utf8")
        .split("\0").flatMap((entry) => {
          const index = entry.indexOf("=");
          return index > 0 ? [[entry.slice(0, index), entry.slice(index + 1)]] : [];
        }));
      return { executable: readlinkSync(`/proc/${pid}/exe`), environment };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Metadata only: `/api/version` and `/api/tags` read the server version and
 * the local manifests, and the listener's executable and environment are read
 * from the process table. None of it loads a model or generates.
 */
export const probeOllamaRuntime: OllamaRuntimeProbe = async (baseUrl) => {
  const read = async (path: string) => {
    const response = await fetch(`${baseUrl}${path}`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) throw new Error("MODEL_CALL_MEMO_RUNTIME_UNAVAILABLE");
    return (await response.json()) as Record<string, unknown>;
  };
  const [version, tags, server] = await Promise.all([
    read("/api/version"),
    read("/api/tags"),
    findOllamaServerProcess(baseUrl),
  ]);
  const models = Array.isArray(tags.models)
    ? tags.models.flatMap((model: unknown) => {
        const record = model as Record<string, unknown> | null;
        const name = typeof record?.name === "string" ? record.name : record?.model;
        return typeof name === "string" && typeof record?.digest === "string"
          ? [{ name, digest: record.digest }]
          : [];
      })
    : [];
  return {
    version: typeof version.version === "string" ? version.version : "",
    models,
    ...ollamaServerSettings({ declared: process.env.OLLAMA_RUNTIME_SETTINGS, process: server }),
  };
};

/**
 * One runtime identity per memo scope (one chapter) and base URL, so each
 * chapter keys on a fresh reading. The scope's first requests wait for that
 * probe, at most `probeTimeoutMs`; later requests never wait. A failed probe is
 * retried in the background after `failedProbeRetryMs`. A transport failure
 * means the server may have restarted: it bumps `generation` and starts a
 * background re-probe, and requests go live without the memo until it lands.
 * A probe that started before the latest bump is discarded and run again, so
 * a reading taken before a restart never wins. At most one probe runs per
 * entry. A change with no transport failure in between is seen at the next
 * chapter.
 */
interface RuntimeEntry {
  report: OllamaRuntimeReport | null;
  /** Bumped by every sign that the server may have changed. */
  generation: number;
  /** The probe actually running (not the bounded wait for it). */
  running: Promise<void> | null;
  /** The bounded wait of the scope's first requests; later requests never wait. */
  firstWait: Promise<void> | null;
  /** When the last probe of the current generation landed; null before that. */
  checkedAt: number | null;
}
const defaultProbeTimeoutMs = 3_000;
const failedProbeRetryMs = 60_000;

// ---------------------------------------------------------------------------
// Store

export type ModelCallMemoLine =
  | {
      v: 1;
      type: "answer";
      key: string;
      slot: number;
      hash: string;
      bytes: number;
      contentType: string | null;
      session: string | null;
      at: string;
    }
  | {
      v: 1;
      type: "failure";
      key: string;
      slot: number;
      reason: string;
      session: string | null;
      at: string;
    }
  | {
      /** Every answer above this line in the scope is unusable. */
      v: 1;
      type: "invalidate";
      reason: string;
      session: string | null;
      at: string;
    };

/**
 * The memo's only storage seam. The index is the memo's own; response bytes
 * live in the decision trail's content-addressed store, so a recorded answer
 * normally costs one index line. `readAuditBlob` reads loose and packed trail
 * blobs alike, so a sealed chapter's answers stay servable.
 */
export interface ModelCallMemoStore {
  describe(namespace: string, description: Record<string, unknown>): void;
  /** Valid lines in file order; a torn line from a killed process is ignored. */
  readScope(namespace: string, scope: string): ModelCallMemoLine[];
  append(namespace: string, scope: string, line: ModelCallMemoLine): void;
  /** Exact bytes whose sha256 is `hash`; null when unavailable or corrupt. */
  readResponse(hash: string): Uint8Array | null;
  writeResponse(bytes: Uint8Array): { hash: string; bytes: number };
}

const namespacePattern = /^[a-z0-9][a-z0-9._-]{2,95}$/u;
const hexKey = /^[0-9a-f]{64}$/u;

function validNamespace(namespace: string) {
  if (!namespacePattern.test(namespace)) {
    throw new Error("MODEL_CALL_MEMO_NAMESPACE_INVALID");
  }
  return namespace;
}

function parseLine(text: string): ModelCallMemoLine | null {
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    if (value.v !== 1) return null;
    if (value.type === "invalidate") {
      return typeof value.reason === "string" ? value as ModelCallMemoLine : null;
    }
    if (typeof value.key !== "string" || !hexKey.test(value.key)) return null;
    if (typeof value.slot !== "number" || !Number.isInteger(value.slot) || value.slot < 0) return null;
    if (value.type === "answer" && typeof value.hash === "string" && hexKey.test(value.hash)) {
      return value as ModelCallMemoLine;
    }
    if (value.type === "failure" && typeof value.reason === "string") {
      return value as ModelCallMemoLine;
    }
    return null;
  } catch {
    return null;
  }
}

function fsyncDirectory(path: string) {
  const fd = openSync(path, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export function fileModelCallMemoStore(
  options: { root?: string; blobDirectory?: string } = {},
): ModelCallMemoStore {
  const root = options.root ?? modelCallMemoRoot;
  const blobDirectory = options.blobDirectory ?? modelAuditRoot;
  const scopePath = (namespace: string, scope: string) =>
    join(root, validNamespace(namespace), `${scope}.jsonl`);
  return {
    describe(namespace, description) {
      const directory = join(root, validNamespace(namespace));
      const path = join(directory, "namespace.json");
      if (existsSync(path)) return;
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const fd = openSync(path, "wx", 0o600);
      try {
        writeSync(fd, `${JSON.stringify({ format: modelCallMemoFormat, namespace, ...description })}\n`);
        fsyncSync(fd);
      } finally { closeSync(fd); }
      fsyncDirectory(directory);
    },
    readScope(namespace, scope) {
      const path = scopePath(namespace, scope);
      if (!existsSync(path)) return [];
      // A torn line is never valid JSON, so it fails to parse and is skipped.
      return readFileSync(path, "utf8").split("\n").flatMap((line) => {
        if (!line) return [];
        const parsed = parseLine(line);
        return parsed ? [parsed] : [];
      });
    },
    append(namespace, scope, line) {
      const path = scopePath(namespace, scope);
      const created = !existsSync(path);
      if (created) mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const fd = openSync(path, "a+", 0o600);
      try {
        // A killed writer can leave a torn last line; start on a fresh line so
        // this record is not fused to it.
        const size = fstatSync(fd).size;
        const last = Buffer.alloc(1);
        const torn = size > 0 && readSync(fd, last, 0, 1, size - 1) === 1 && last[0] !== 0x0a;
        writeSync(fd, `${torn ? "\n" : ""}${JSON.stringify(line)}\n`);
        fsyncSync(fd);
      } finally { closeSync(fd); }
      if (created) fsyncDirectory(dirname(path));
    },
    readResponse(hash) {
      return readAuditBlob(hash, blobDirectory);
    },
    writeResponse(bytes) {
      return writeAuditBlob(bytes, blobDirectory);
    },
  };
}

// ---------------------------------------------------------------------------
// Namespaces

/**
 * One ingestion lineage: the database server, the database incarnation (its
 * OID changes on drop/recreate and when a dump is restored into a new
 * database) and the book row (re-minted by a rebuild's import). A restore in
 * place (`pg_restore --clean` into the same database) keeps both, and so keeps
 * the namespace. Credentials are never part of it.
 */
export function modelCallLineageNamespace(input: {
  server: string;
  database: string;
  databaseOid: string;
  bookId: string;
}) {
  const digest = createHash("sha256")
    .update(JSON.stringify([
      modelCallMemoFormat,
      input.server,
      input.database,
      input.databaseOid,
      input.bookId,
    ]))
    .digest("hex");
  return `lineage-${digest.slice(0, 32)}`;
}

/** Host and port only; user, password and query never leave the URL. */
export function databaseServerLabel(databaseUrl: string) {
  const url = new URL(databaseUrl);
  return `${url.hostname}:${url.port || "5432"}`;
}

/** `MODEL_CALL_MEMO_INHERIT=ns1,ns2`: read-only parents, consulted in order. */
export function parseModelCallMemoInherit(value: string | undefined) {
  if (!value || value.trim() === "") return [];
  return value.split(",").map((namespace) => validNamespace(namespace.trim()));
}

// ---------------------------------------------------------------------------
// Process state

type AnswerLine = Extract<ModelCallMemoLine, { type: "answer" }>;
/** key -> slot -> answer lines in file order (normally one). */
type ScopeIndex = Map<string, Map<number, AnswerLine[]>>;

interface MemoState {
  namespace: string;
  inherit: readonly string[];
  mode: "shadow" | "serve";
  store: ModelCallMemoStore;
  probe: OllamaRuntimeProbe;
  probeTimeoutMs: number;
  salt: string;
  now: () => number;
  counters: Map<string, number>;
  indexes: Map<string, ScopeIndex>;
  /** Ollama base URL -> this scope's runtime reading. */
  runtimes: Map<string, RuntimeEntry>;
  /** Own-namespace scopes this process sent requests in. */
  touched: Set<string>;
  /** Set once the scope failed and was invalidated; nothing more is committed. */
  closed: boolean;
}

const memoScopes = new AsyncLocalStorage<MemoState | null>();
const oldCacheScopes = new AsyncLocalStorage<string>();
let warned = false;

function failSoft<T>(action: () => T): T | undefined {
  try { return action(); } catch {
    // The memo observes and serves; it must never fail or retry model work.
    if (!warned) {
      warned = true;
      process.stderr.write("MODEL_CALL_MEMO_WRITE_FAILED: memo records are incomplete\n");
    }
    return undefined;
  }
}

export interface ModelCallMemoScopeOptions {
  namespace: string;
  inherit?: readonly string[];
  mode?: ModelCallMemoMode;
  /** Explicit store. Tests must supply one; without it the memo stays off under Vitest. */
  store?: ModelCallMemoStore;
  probe?: OllamaRuntimeProbe;
  probeTimeoutMs?: number;
  /** Non-secret derivation inputs written once to the namespace description. */
  describe?: Record<string, unknown>;
  now?: () => number;
  /**
   * Whether answers stay usable after `run` fails with `error`. By default no
   * failure is retained: a relaunch samples the model again.
   */
  retainOnFailure?: (error: unknown) => boolean;
}

/** Run `run` with model calls memoized in `namespace`. `off` leaves the process untouched. */
export function modelCallMemoScope<T>(options: ModelCallMemoScopeOptions, run: () => T): T {
  const mode = options.mode ?? parseModelCallMemoMode(process.env.MODEL_CALL_MEMO);
  if (mode === "off" || (!options.store && process.env.VITEST)) {
    return memoScopes.run(null, run);
  }
  const namespace = validNamespace(options.namespace);
  const inherit = (options.inherit ?? []).map(validNamespace).filter((parent) => parent !== namespace);
  const store = options.store ?? fileModelCallMemoStore();
  failSoft(() => store.describe(namespace, options.describe ?? {}));
  const state: MemoState = {
    namespace,
    inherit,
    mode,
    store,
    probe: options.probe ?? probeOllamaRuntime,
    probeTimeoutMs: options.probeTimeoutMs ?? defaultProbeTimeoutMs,
    salt: process.env.MODEL_CALL_MEMO_RUNTIME_SALT ?? "",
    now: options.now ?? Date.now,
    counters: new Map(),
    indexes: new Map(),
    runtimes: new Map(),
    // The scope's own chapter, so a failure before any request still bars
    // answers an earlier process recorded for it.
    touched: new Set([scopeLabel(currentAuditChapter())]),
    closed: false,
  };
  auditRecord("model_call_memo_scope", { namespace, inherit, mode });
  const result = memoScopes.run(state, run);
  if (!(result instanceof Promise)) return result;
  const retain = options.retainOnFailure ?? (() => false);
  return result.catch((error: unknown) => {
    // Nothing here may replace the chapter's own error.
    let retained = false;
    try { retained = retain(error) === true; } catch { retained = false; }
    if (!retained) failSoft(() => invalidate(state, failureCode(error)));
    throw error;
  }) as T;
}

function invalidate(state: MemoState, reason: string) {
  state.closed = true;
  for (const scope of state.touched) {
    failSoft(() => state.store.append(state.namespace, scope, {
      v: 1,
      type: "invalidate",
      reason,
      session: currentAuditSessionId(),
      at: new Date().toISOString(),
    }));
    state.indexes.delete(`${state.namespace}\u0000${scope}`);
    auditRecord("model_call_memo", {
      mode: state.mode,
      namespace: state.namespace,
      scope,
      outcome: "scope_invalidated",
      reason,
    });
  }
}

/** Old stage-cache misses run inside this, so shadow records name the cache key. */
export function modelCallMemoOldCacheMiss<T>(cacheKey: string, run: () => T): T {
  return memoScopes.getStore() ? oldCacheScopes.run(cacheKey, run) : run();
}

/** An old stage-cache hit sends no request, so the memo can only note it. */
export function recordModelCallMemoOldCacheHit(cacheKey: string) {
  const state = memoScopes.getStore();
  if (!state) return;
  auditRecord("model_call_memo", {
    mode: state.mode,
    namespace: state.namespace,
    scope: scopeLabel(currentAuditChapter()),
    outcome: "old_cache_hit",
    oldCacheKey: cacheKey,
  });
}

function scopeLabel(chapter: number | undefined) {
  return typeof chapter === "number" && Number.isInteger(chapter) && chapter >= 0
    ? `chapter-${String(chapter).padStart(4, "0")}`
    : "unscoped";
}

function scopeIndex(state: MemoState, namespace: string, scope: string): ScopeIndex {
  const cacheKey = `${namespace}\u0000${scope}`;
  let index = state.indexes.get(cacheKey);
  if (!index) {
    index = new Map();
    for (const line of failSoft(() => state.store.readScope(namespace, scope)) ?? []) {
      if (line.type === "invalidate") index.clear();
      else if (line.type === "answer") indexAnswer(index, line);
    }
    state.indexes.set(cacheKey, index);
  }
  return index;
}

function indexAnswer(index: ScopeIndex, line: AnswerLine) {
  let slots = index.get(line.key);
  if (!slots) index.set(line.key, (slots = new Map()));
  const lines = slots.get(line.slot);
  if (lines) lines.push(line);
  else slots.set(line.slot, [line]);
}

// ---------------------------------------------------------------------------
// Requests

export type ModelCallMemoRequest =
  | { provider: "ollama"; baseUrl: string; model: string }
  | { provider: "vercel-ai-gateway" };

interface Plan {
  key: string;
  scope: string;
  slot: number;
  hit: { namespace: string; line: AnswerLine; bytes: Uint8Array } | null;
  /** False when the runtime's settings are unknown: such a hit is never served. */
  servable: boolean;
  oldCacheKey: string | null;
}

function runtimeEntry(state: MemoState, baseUrl: string) {
  let entry = state.runtimes.get(baseUrl);
  if (!entry) {
    entry = { report: null, generation: 0, running: null, firstWait: null, checkedAt: null };
    state.runtimes.set(baseUrl, entry);
  }
  return entry;
}

/**
 * Start a probe unless one is already running. A reading that started before
 * the latest change signal is discarded and taken again.
 */
function startProbe(state: MemoState, baseUrl: string, entry: RuntimeEntry): Promise<void> {
  if (entry.running) return entry.running;
  const generation = entry.generation;
  const origin = new URL(baseUrl).origin;
  const running = Promise.resolve()
    .then(() => state.probe(baseUrl))
    .then((report) => report, () => null)
    .then((report): Promise<void> | void => {
      entry.running = null;
      if (generation !== entry.generation) {
        auditRecord("model_call_memo_runtime", { origin, status: "superseded" });
        return startProbe(state, baseUrl, entry);
      }
      entry.report = report;
      entry.checkedAt = state.now();
      auditRecord("model_call_memo_runtime", report ? { origin, ...report } : { origin, status: "unavailable" });
    })
    .catch(() => undefined);
  entry.running = running;
  return running;
}

/** Wait for `probe` at most `probeTimeoutMs`; the probe itself keeps running. */
function boundedWait(state: MemoState, baseUrl: string, probe: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), state.probeTimeoutMs);
    timer.unref?.();
  });
  return Promise.race([probe.then(() => "landed" as const), timeout]).then((outcome) => {
    clearTimeout(timer);
    if (outcome === "timeout") {
      auditRecord("model_call_memo_runtime", { origin: new URL(baseUrl).origin, status: "timeout" });
    }
  });
}

async function ollamaRuntime(
  state: MemoState,
  request: Extract<ModelCallMemoRequest, { provider: "ollama" }>,
): Promise<ModelCallRuntime | null> {
  const entry = runtimeEntry(state, request.baseUrl);
  // Single flight: the scope's first wave shares one probe and one bounded wait.
  entry.firstWait ??= boundedWait(state, request.baseUrl, startProbe(state, request.baseUrl, entry));
  await entry.firstWait;
  if (
    !entry.report &&
    entry.checkedAt !== null &&
    state.now() - entry.checkedAt >= failedProbeRetryMs
  ) {
    void startProbe(state, request.baseUrl, entry);
  }
  const report = entry.report;
  if (!report) return null;
  const model = report.models.find((candidate) =>
    candidate.name === request.model || candidate.name === `${request.model}:latest`);
  if (!model || !report.version) return null;
  return {
    provider: "ollama",
    version: report.version,
    server: report.server,
    model: request.model,
    digest: model.digest,
    settings: report.settings,
    salt: state.salt,
  };
}

/** The server may have restarted: forget its identity and re-read it in the background. */
function runtimeMayHaveChanged(state: MemoState, baseUrl: string) {
  const entry = state.runtimes.get(baseUrl);
  if (!entry) return;
  entry.generation += 1;
  entry.report = null;
  entry.checkedAt = null;
  void startProbe(state, baseUrl, entry);
}

async function plan(
  state: MemoState,
  url: string,
  body: string,
  request: ModelCallMemoRequest,
): Promise<Plan | null> {
  const scope = scopeLabel(currentAuditChapter());
  state.touched.add(scope);
  const runtime = request.provider === "ollama"
    ? await ollamaRuntime(state, request)
    : { provider: "vercel-ai-gateway" as const, salt: state.salt };
  if (!runtime) return null;
  const target = new URL(url);
  const key = modelCallMemoKey({
    endpoint: `${target.origin}${target.pathname}`,
    runtime: canonicalModelCallRuntime(runtime),
    body,
  });
  // Everything below is synchronous: concurrent identical requests take
  // distinct slots in the order they reach this point.
  const counter = `${scope}\u0000${key}`;
  const slot = state.counters.get(counter) ?? 0;
  state.counters.set(counter, slot + 1);
  // Shadow and serve modes resolve hits identically, including the check that
  // the exact response bytes are still available, so shadow predicts serving.
  let hit: Plan["hit"] = null;
  search: for (const namespace of [state.namespace, ...state.inherit]) {
    for (const line of scopeIndex(state, namespace, scope).get(key)?.get(slot) ?? []) {
      const bytes = failSoft(() => state.store.readResponse(line.hash));
      if (!bytes) continue;
      hit = { namespace, line, bytes };
      break search;
    }
  }
  return {
    key,
    scope,
    slot,
    hit,
    servable: runtime.provider !== "ollama" || runtime.settings !== null,
    oldCacheKey: oldCacheScopes.getStore() ?? null,
  };
}

interface Candidate {
  state: MemoState;
  plan: Plan;
  served: boolean;
  rejected: string | null;
  capture: Promise<{ bytes: Uint8Array; contentType: string | null } | null> | null;
}

interface Frame {
  candidates: Candidate[];
}

const frames = new AsyncLocalStorage<Frame>();
const candidates = new WeakMap<object, Candidate>();

/** Read a clone alongside the caller; stop when the caller abandons the response. */
function capture(response: Response): Candidate["capture"] {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    reader = response.clone().body?.getReader();
  } catch {
    return Promise.resolve(null);
  }
  const contentType = response.headers.get("content-type");
  if (!reader) return Promise.resolve({ bytes: new Uint8Array(), contentType });
  let cancelled = false;
  const active = reader;
  onResponseInterrupted(response, async () => {
    cancelled = true;
    await active.cancel().catch(() => undefined);
  });
  return (async () => {
    const chunks: Uint8Array[] = [];
    for (;;) {
      const chunk = await active.read();
      if (chunk.done) break;
      chunks.push(chunk.value);
    }
    return cancelled ? null : { bytes: new Uint8Array(Buffer.concat(chunks)), contentType };
  })().catch(() => null);
}

/** Gateway SSE: the assembled content, tool calls and finish reason per choice. */
function assembleEventStream(text: string) {
  const choices = new Map<number, { content: string; tools: Map<number, [string, string]>; finish: unknown }>();
  let events = 0;
  for (const line of text.split("\n")) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    let chunk: Record<string, unknown>;
    try { chunk = JSON.parse(data) as Record<string, unknown>; } catch { return null; }
    events += 1;
    for (const choice of Array.isArray(chunk.choices) ? chunk.choices as Array<Record<string, unknown>> : []) {
      const index = typeof choice.index === "number" ? choice.index : 0;
      let entry = choices.get(index);
      if (!entry) choices.set(index, (entry = { content: "", tools: new Map(), finish: null }));
      const delta = (choice.delta ?? {}) as Record<string, unknown>;
      if (typeof delta.content === "string") entry.content += delta.content;
      for (const call of Array.isArray(delta.tool_calls) ? delta.tool_calls as Array<Record<string, unknown>> : []) {
        const position = typeof call.index === "number" ? call.index : 0;
        const fn = (call.function ?? {}) as Record<string, unknown>;
        const [name, args] = entry.tools.get(position) ?? ["", ""];
        entry.tools.set(position, [
          name + (typeof fn.name === "string" ? fn.name : ""),
          args + (typeof fn.arguments === "string" ? fn.arguments : ""),
        ]);
      }
      if (choice.finish_reason != null) entry.finish = choice.finish_reason;
    }
  }
  if (events === 0) return null;
  return [...choices.entries()].sort(([left], [right]) => left - right).map(([, entry]) => [
    entry.content === "" ? null : entry.content,
    [...entry.tools.entries()].sort(([left], [right]) => left - right).map(([, call]) => call),
    entry.finish,
  ]);
}

function messageAnswer(message: unknown, finish: unknown) {
  const record = (message ?? {}) as Record<string, unknown>;
  const calls = Array.isArray(record.tool_calls) ? record.tool_calls as Array<Record<string, unknown>> : [];
  return [
    typeof record.content === "string" && record.content !== "" ? record.content : null,
    calls.map((call) => {
      const fn = (call.function ?? {}) as Record<string, unknown>;
      return [
        typeof fn.name === "string" ? fn.name : "",
        typeof fn.arguments === "string" ? fn.arguments : JSON.stringify(fn.arguments ?? null),
      ];
    }),
    finish ?? null,
  ];
}

/**
 * Hash of the model-facing answer: content, tool calls (name and arguments)
 * and finish reason, or the embedding vectors. Per-call metadata (Ollama
 * `created_at` and durations, Gateway and tool-call IDs, usage, SSE chunking)
 * is excluded, so a streamed and a whole answer with the same content compare
 * equal. Used only to measure whether a would-hit live answer matched.
 */
export function modelAnswerFingerprint(bytes: Uint8Array | string): string {
  const text = typeof bytes === "string" ? bytes : Buffer.from(bytes).toString("utf8");
  let answer: unknown = ["bytes", text];
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    if (Array.isArray(value.embeddings)) answer = ["embeddings", value.embeddings];
    else if ("message" in value || "done_reason" in value) {
      answer = ["chat", [messageAnswer(value.message, value.done_reason)]];
    } else if (Array.isArray(value.choices)) {
      answer = ["chat", value.choices.map((choice: Record<string, unknown>) =>
        messageAnswer(choice?.message, choice?.finish_reason))];
    }
  } catch {
    const assembled = assembleEventStream(text);
    if (assembled) answer = ["chat", assembled];
  }
  return createHash("sha256").update(JSON.stringify(answer)).digest("hex");
}

function observe(candidate: Candidate, outcome: string, extra: Record<string, unknown> = {}) {
  const { state, plan: { key, scope, slot } } = candidate;
  auditRecord("model_call_memo", {
    mode: state.mode,
    namespace: state.namespace,
    scope,
    slot,
    key,
    outcome,
    ...extra,
  });
}

/** A failed transport means the Ollama server may have restarted. */
async function watchRuntime(
  state: MemoState,
  request: ModelCallMemoRequest,
  send: () => Promise<Response>,
): Promise<Response> {
  try {
    return await send();
  } catch (error) {
    if (request.provider === "ollama") runtimeMayHaveChanged(state, request.baseUrl);
    throw error;
  }
}

/**
 * The memo-aware transport boundary. Without an active memo scope, or for a
 * body this module cannot key, it is exactly `auditedFetch`.
 */
export async function memoizedModelFetch(
  url: string,
  init: RequestInit,
  request: ModelCallMemoRequest,
): Promise<Response> {
  const state = memoScopes.getStore();
  if (!state) return auditedFetch(url, init);
  const body = typeof init.body === "string" ? init.body : undefined;
  if (body === undefined) return watchRuntime(state, request, () => auditedFetch(url, init));
  let planned: Plan | null = null;
  let unavailable: string | null = null;
  try {
    planned = await plan(state, url, body, request);
    if (!planned) unavailable = "runtime_unavailable";
  } catch {
    unavailable = "memo_error";
  }
  const served = state.mode === "serve" && planned?.hit && planned.servable ? planned.hit : null;
  const metadata = {
    memo: planned
      ? {
          mode: state.mode,
          namespace: state.namespace,
          scope: planned.scope,
          slot: planned.slot,
          key: planned.key,
          lookup: planned.hit ? "hit" : "miss",
          served: served !== null,
          ...(planned.hit ? { source: planned.hit.namespace, sourceSession: planned.hit.line.session } : {}),
          ...(planned.hit && !planned.servable ? { refused: "settings_unknown" } : {}),
          oldCacheKey: planned.oldCacheKey,
        }
      : { mode: state.mode, namespace: state.namespace, lookup: unavailable, served: false },
  };
  const response = await watchRuntime(state, request, () => auditedFetch(url, init, metadata, served
    ? {
        dispatch: async () => new Response(served.bytes as Uint8Array<ArrayBuffer>, {
          status: 200,
          statusText: "OK",
          headers: { "content-type": served.line.contentType ?? "application/json" },
        }),
      }
    : undefined));
  if (!planned) return response;
  const candidate: Candidate = {
    state,
    plan: planned,
    served: served !== null,
    rejected: response.ok ? null : `http_${response.status}`,
    capture: served !== null || !response.ok ? null : capture(response),
  };
  candidates.set(response, candidate);
  const frame = frames.getStore();
  if (frame) frame.candidates.push(candidate);
  else observe(candidate, "unframed_not_stored");
  return response;
}

/** Carry the memo identity of a response to a value parsed from it. */
export function linkModelResponse(derived: object, source: unknown) {
  if (!source || typeof source !== "object") return;
  const candidate = candidates.get(source);
  if (candidate) candidates.set(derived, candidate);
}

/** The controller refused this reply (repair, length stop, empty, invalid tool call). */
export function rejectModelResponse(value: unknown, reason: string) {
  if (!value || typeof value !== "object") return;
  const candidate = candidates.get(value);
  if (candidate && candidate.rejected === null) candidate.rejected = reason;
}

export function modelResponseFromMemo(value: unknown) {
  return !!value && typeof value === "object" && candidates.get(value)?.served === true;
}

function failureLine(candidate: Candidate, reason: string): ModelCallMemoLine {
  return {
    v: 1,
    type: "failure",
    key: candidate.plan.key,
    slot: candidate.plan.slot,
    reason,
    session: currentAuditSessionId(),
    at: new Date().toISOString(),
  };
}

function recordFailure(candidate: Candidate, reason: string) {
  failSoft(() => candidate.state.store.append(
    candidate.state.namespace,
    candidate.plan.scope,
    failureLine(candidate, reason),
  ));
  observe(candidate, "failure_recorded", { reason });
}

async function settle(candidate: Candidate) {
  const { state, plan } = candidate;
  if (candidate.served) {
    if (candidate.rejected) observe(candidate, "served_then_rejected", { reason: candidate.rejected });
    return;
  }
  if (candidate.rejected) return recordFailure(candidate, `rejected:${candidate.rejected}`);
  const captured = await candidate.capture;
  if (!captured) return recordFailure(candidate, "response_incomplete");
  if (plan.hit) {
    // Shadow mode (or settings unknown): the slot already holds an answer from
    // another process. Record whether serving it would have changed the answer.
    return observe(candidate, "would_hit_compared", {
      source: plan.hit.namespace,
      identicalAnswer: modelAnswerFingerprint(captured.bytes) === modelAnswerFingerprint(plan.hit.bytes),
    });
  }
  if (state.closed) return observe(candidate, "not_stored_after_invalidation");
  const blob = failSoft(() => state.store.writeResponse(captured.bytes));
  if (!blob) return;
  const line: AnswerLine = {
    v: 1,
    type: "answer",
    key: plan.key,
    slot: plan.slot,
    hash: blob.hash,
    bytes: blob.bytes,
    contentType: captured.contentType,
    session: currentAuditSessionId(),
    at: new Date().toISOString(),
  };
  failSoft(() => state.store.append(state.namespace, plan.scope, line));
  // This process never reads its own slots back; the index stays a faithful
  // copy of the file for any later lookup in the same scope.
  indexAnswer(scopeIndex(state, state.namespace, plan.scope), line);
}

function failureCode(error: unknown) {
  try {
    const message: unknown = error instanceof Error ? error.message : "";
    return typeof message === "string" ? message.match(/^[A-Z][A-Z0-9_:]*/u)?.[0] ?? "UNKNOWN" : "UNKNOWN";
  } catch {
    return "UNKNOWN";
  }
}

/**
 * One whole-operation attempt. Responses accepted inside it are committed when
 * the outermost frame succeeds; any failing frame records its pending
 * responses as failures. Without a memo scope this is just `run()`.
 */
export async function modelCallMemoFrame<T>(run: () => Promise<T>): Promise<T> {
  if (!memoScopes.getStore()) return run();
  const parent = frames.getStore();
  const frame: Frame = { candidates: [] };
  let output: T;
  try {
    output = await frames.run(frame, run);
  } catch (error) {
    const reason = `attempt_failed:${failureCode(error)}`;
    for (const candidate of frame.candidates) {
      if (candidate.served) observe(candidate, "served_in_failed_attempt", { reason });
      else recordFailure(candidate, reason);
    }
    throw error;
  }
  if (parent) {
    parent.candidates.push(...frame.candidates);
  } else {
    for (const candidate of frame.candidates) {
      await settle(candidate).catch(() => undefined);
    }
  }
  return output;
}
