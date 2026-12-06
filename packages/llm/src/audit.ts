import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readTrailBlob } from "./trail-store.mjs";

/**
 * Private observation only. Records are never publication, cache, or retry
 * authority. The content-addressed blob store is shared with the model-call
 * memo (`memo.ts`), whose own index is the only authority for serving bytes.
 */
export const modelAuditRoot = fileURLToPath(new URL("../../../.data/model-audit/", import.meta.url));
export const auditFormat = "lotm-decision-trail-v1";
export type AuditContext = {
  book?: string; bookId?: string; documentId?: string; chapter?: number;
  ingestionRunId?: string; entityId?: string; command?: string;
};
type Scope = {
  enabled?: boolean; directory?: string; sessionId?: string;
  context?: AuditContext; parentId?: string;
};
const scopes = new AsyncLocalStorage<Scope>();
const processSession = randomUUID();
const initialized = new Set<string>();
const warned = new Set<string>();
let sequence = 0;

export function auditScope<T>(scope: Scope, run: () => T): T {
  const previous = scopes.getStore();
  return scopes.run({ ...previous, ...scope, context: { ...previous?.context, ...scope.context } }, run);
}

function settings() {
  const scope = scopes.getStore();
  return {
    ...scope,
    enabled: scope?.enabled ?? (process.env.MODEL_AUDIT !== "0" && !process.env.VITEST),
    directory: scope?.directory ?? modelAuditRoot,
    sessionId: scope?.sessionId ?? processSession,
  };
}

/** Only known credentials are removed from diagnostics. Request bodies are never rewritten. */
export function privateAuditError(error: unknown, seen = new WeakSet<object>()): unknown {
  try { return serializePrivateError(error, seen); }
  catch { return { diagnostic: "ERROR_SERIALIZATION_UNAVAILABLE" }; }
}

function serializePrivateError(error: unknown, seen: WeakSet<object>): unknown {
  if (typeof error === "string") {
    let result = error;
    for (const name of ["AI_GATEWAY_API_KEY", "SUPABASE_SERVICE_ROLE_KEY", "DATABASE_URL"]) {
      const secret = process.env[name];
      if (secret) result = result.replaceAll(secret, "[REDACTED]");
    }
    return result;
  }
  if (!error || typeof error !== "object") return typeof error === "bigint" ? String(error) : error;
  if (seen.has(error)) return "[CIRCULAR]";
  seen.add(error);
  if (Array.isArray(error)) return error.map((value) => privateAuditError(value, seen));
  const record = error as Record<string, unknown>;
  const keys = new Set([...Object.keys(error), ...(error instanceof Error ? ["name", "message", "stack", "cause"] : [])]);
  return Object.fromEntries([...keys].map((key) => [key,
    /authorization|cookie|api.?key|password|secret|headers|database.?url/i.test(key)
      ? "[REDACTED]" : privateAuditError(record[key], seen),
  ]));
}

export function auditHash(bytes: string | Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

let writerIdentity: { pid: number; host: string } | null = null;

/**
 * The writing process, recorded in session.json so a packer can decide
 * mechanically whether a session can still grow. The host is hashed, not named.
 * It is fixed at first use: macOS renames a host when its network changes, and
 * the writer must still recognize its own session afterwards.
 */
export function auditWriterIdentity() {
  if (writerIdentity?.pid !== process.pid) writerIdentity = { pid: process.pid, host: auditHash(hostname()).slice(0, 16) };
  return { ...writerIdentity };
}

/** Where the current scope's records go; used only by the in-process chapter seal. */
export function auditSessionLocation() {
  const scope = settings();
  return { enabled: scope.enabled, directory: scope.directory, sessionId: scope.sessionId };
}

function durableWrite(path: string, bytes: string | Uint8Array) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  const fd = openSync(temporary, "wx", 0o600);
  try { writeFileSync(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(temporary, path);
  const parent = openSync(dirname(path), "r");
  try { fsyncSync(parent); } finally { closeSync(parent); }
}

function observe<T>(directory: string, action: () => T): T | undefined {
  try { return action(); } catch {
    // Do not retry paid work or roll back committed data because observation failed.
    if (!warned.has(directory)) {
      warned.add(directory);
      process.stderr.write("MODEL_AUDIT_WRITE_FAILED: private decision trail is incomplete\n");
    }
    try { writeFileSync(join(directory, "capture-incomplete"), "MODEL_AUDIT_WRITE_FAILED\n", { mode: 0o600 }); } catch { /* The archive may itself be unavailable. */ }
    return undefined;
  }
}

function blob(directory: string, value: unknown) {
  return rawBlob(directory, JSON.stringify(value) ?? "null");
}

function rawBlob(directory: string, bytes: string | Uint8Array) {
  const hash = auditHash(bytes);
  const path = join(directory, "blobs", hash);
  if (!existsSync(path)) durableWrite(path, bytes);
  return { hash, bytes: Buffer.byteLength(bytes) };
}

/**
 * The one reader and writer of content-addressed bytes outside the trail's own
 * records. Trail packing replaces these two functions with its pack-aware
 * accessor; callers never open blob files themselves.
 */
export function writeAuditBlob(bytes: Uint8Array, directory = settings().directory) {
  mkdirSync(join(directory, "blobs"), { recursive: true, mode: 0o700 });
  return rawBlob(directory, bytes);
}

/**
 * The bytes of `blobs/<hash>`, loose or sealed into a trail pack, only when
 * their SHA-256 is `hash`; null otherwise. The model-call memo reads response
 * bytes through this, so a packed chapter's answers stay servable.
 */
export function readAuditBlob(hash: string, directory = settings().directory): Uint8Array | null {
  return readTrailBlob(hash, directory);
}

/** The chapter of the current asynchronous scope, whether or not capture is enabled. */
export function currentAuditChapter() {
  return scopes.getStore()?.context?.chapter;
}

export function currentAuditSessionId() {
  return settings().sessionId;
}

function initialize(scope: ReturnType<typeof settings>) {
  const session = join(scope.directory, "sessions", scope.sessionId);
  if (!initialized.has(session)) {
    mkdirSync(join(scope.directory, "blobs"), { recursive: true, mode: 0o700 });
    mkdirSync(join(session, "records"), { recursive: true, mode: 0o700 });
    let code: Record<string, unknown>;
    try {
      const cwd = fileURLToPath(new URL("../../../", import.meta.url));
      const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 16 * 1024 * 1024 });
      const paths = git("ls-files", "--cached", "--others", "--exclude-standard", "--", "packages", "scripts", "src", "config", "package.json", "pnpm-lock.yaml", "tsconfig.json").trim().split("\n").filter((path) =>
        path && /\.(ts|mjs|js|json|yaml|sql)$/.test(path) && !/(^|\/)(\.env|credentials|secrets)/i.test(path) && existsSync(join(cwd, path)));
      code = {
        revision: git("rev-parse", "HEAD").trim(),
        // Capture current implementation, including dirty and untracked source, once
        // per process. Never archive environment files or installed dependencies.
        files: paths.map((path) => ({ path, content: rawBlob(scope.directory, readFileSync(join(cwd, path))) })),
      };
    } catch { code = { status: "unavailable" }; }
    durableWrite(join(session, "session.json"), JSON.stringify({
      format: auditFormat, sessionId: scope.sessionId, startedAt: new Date().toISOString(),
      node: process.version, writer: auditWriterIdentity(), code,
      limits: ["Not a hermetic database/tool replay", "Model tags do not pin provider weights", "Missing terminal records mean unfinished or unavailable, not success"],
    }));
    initialized.add(session);
  }
  return session;
}

export function auditRecord(type: string, value: unknown) {
  const scope = settings();
  if (!scope.enabled) return;
  return observe(scope.directory, () => {
    const session = initialize(scope);
    const id = randomUUID();
    const record = { format: auditFormat, id, sequence: sequence++, parentId: scope.parentId ?? null,
      context: scope.context ?? {}, at: new Date().toISOString(), type,
      payload: blob(scope.directory, value) };
    durableWrite(join(session, "records", `${id}.json`), JSON.stringify(record));
    return id;
  });
}

/** Cache sidecars point back to the generating span; legacy caches explicitly lack that origin. */
export function auditCacheOrigin(path: string | URL, write = false) {
  const scope = settings();
  if (!scope.enabled) return null;
  return observe(scope.directory, () => {
    const target = `${path instanceof URL ? fileURLToPath(path) : path}.audit.json`;
    if (write && scope.parentId) {
      const origin = { sessionId: scope.sessionId, recordId: scope.parentId,
        artifactHash: auditHash(readFileSync(path)) };
      durableWrite(target, JSON.stringify(origin));
      return origin;
    }
    if (!existsSync(target)) return null;
    const origin = JSON.parse(readFileSync(target, "utf8")) as { sessionId: string; recordId: string; artifactHash: string };
    return origin.artifactHash === auditHash(readFileSync(path)) ? origin : null;
  }) ?? null;
}

/** Nested spans link retries, cache use, tool calls and transformations without changing their inputs. */
export async function auditOperation<T>(operation: string, input: unknown, run: () => Promise<T>): Promise<T> {
  const id = auditRecord("operation_start", { operation, input });
  return auditScope(id ? { parentId: id } : {}, async () => {
    try {
      const output = await run();
      auditRecord("operation_succeeded", { operation, output });
      return output;
    } catch (error) {
      auditRecord("operation_failed", { operation, error: privateAuditError(error) });
      throw error;
    }
  });
}

/**
 * Safe configuration provenance: explicit knobs, never arbitrary environment/config objects.
 * A knob is an upper-case key that names no credential, whose value is a 0/1 flag or a short
 * lower-case enum label ("low", "decided", "shadow"). Run g's COMPONENT_REVIEW_THINK=low and
 * IDENTITY_BATCHED_REQUEST=decided were missing from its trail when only 0/1 counted.
 */
export function auditConfiguration(config: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(config).filter(([key, value]) =>
    (typeof value === "string" && (["0", "1"].includes(value) || /^[a-z][a-z0-9_-]{0,23}$/.test(value))
      && /^[A-Z][A-Z_0-9]+$/.test(key) && !/KEY|SECRET|PASSWORD|TOKEN|URL|DSN/.test(key))
    || ["LLM_CHAT_PROVIDER", "OLLAMA_EXTRACTION_MODEL", "IDENTITY_BATCHED_WINDOWS_MODEL", "OLLAMA_VISION_MODEL", "OLLAMA_EMBEDDING_MODEL",
      "OLLAMA_EMBEDDING_DIMENSIONS", "AI_GATEWAY_MODEL", "AI_GATEWAY_REASONING_EFFORT",
      "BOOK_SLUG", "INGEST_TARGET_CHAPTER", "JEV_SHADOW_THROUGH_CHAPTER", "JEV_SHADOW_CHAPTER_REQUEST_BYTES"].includes(key),
  ));
}

/**
 * Capture the actual ordered wire body; headers and URL credentials are deliberately excluded.
 * `transport.dispatch` lets the model-call memo answer from stored bytes; the
 * request and the served response are recorded exactly like a network call.
 */
export async function auditedFetch(url: string | URL | Request, init?: RequestInit, metadata: Record<string, unknown> = {},
  transport: { dispatch?: (url: string | URL | Request, init?: RequestInit) => Promise<Response> } = {}): Promise<Response> {
  const dispatch = transport.dispatch ?? ((target: string | URL | Request, request?: RequestInit) => fetch(target, request));
  const scope = settings();
  if (!scope.enabled) return dispatch(url, init);
  // Current transports pass serialized JSON bodies. Do not consume/rewrite an unfamiliar body.
  const body = typeof init?.body === "string" ? init.body : undefined;
  const target = new URL(url instanceof Request ? url.url : url);
  const requestId = auditRecord("request", { ...metadata, method: init?.method ?? "GET",
    endpoint: `${target.origin}${target.pathname}`, body: body ?? null,
    bodyCoverage: body === undefined ? "unavailable" : "exact_utf8", bodyHash: body === undefined ? null : auditHash(body) });
  let response: Response;
  try { response = await dispatch(url, init); } catch (error) {
    auditRecord("request_failed", { requestId, error: privateAuditError(error) });
    throw error;
  }
  // A clone drains alongside the caller, retaining malformed JSON, SSE and HTTP errors.
  // Every consumed chunk is appended privately, including an interrupted stream prefix.
  if (requestId) {
    const session = observe(scope.directory, () => initialize(scope));
    if (session) {
      const partialPath = join(session, `${requestId}.response.partial`);
      const fd = observe(scope.directory, () => openSync(partialPath, "wx", 0o600));
      if (fd !== undefined) {
        const original = response;
        let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
        let interrupted = false;
        const capture = async () => {
          let complete = false;
          let writesComplete = true;
          try {
            reader = original.clone().body?.getReader();
            if (reader) {
              for (;;) {
                const chunk = await reader.read();
                if (chunk.done) break;
                const written = observe(scope.directory, () => { writeFileSync(fd, chunk.value); return true; });
                if (!written) writesComplete = false;
              }
            }
            complete = !interrupted;
          } catch (error) {
            auditRecord("response_failed", { requestId, error: privateAuditError(error) });
          } finally {
            observe(scope.directory, () => { fsyncSync(fd); closeSync(fd); });
            observe(scope.directory, () => {
              const bytes = readFileSync(partialPath);
              const recorded = auditRecord("response", { requestId, status: original.status, statusText: original.statusText,
                complete: complete && writesComplete, raw: rawBlob(scope.directory, bytes) });
              if (recorded) unlinkSync(partialPath);
            });
          }
        };
        const pending = capture();
        // The caller still receives the original Response. Its body consumers await the
        // archive too, so completed operations cannot outrun their response capture.
        const json = response.json.bind(response);
        response.json = async () => { try { return await json(); } finally { await pending; } };
        const text = response.text.bind(response);
        response.text = async () => { try { return await text(); } finally { await pending; } };
        if (!response.ok) await pending;
        // Streaming callers explicitly await this after consumption (including errors).
        responseCaptures.set(response, { pending, cancel: async () => {
          interrupted = true;
          await reader?.cancel().catch(() => undefined);
        } });
      }
    }
  }
  return response;
}

const responseCaptures = new WeakMap<Response, { pending: Promise<void>; cancel: () => Promise<void> }>();
const interruptHandlers = new WeakMap<Response, Array<() => Promise<void>>>();

/** Other readers of `response` (the model-call memo) stop when its caller abandons it. */
export function onResponseInterrupted(response: Response, cancel: () => Promise<void>) {
  const handlers = interruptHandlers.get(response);
  if (handlers) handlers.push(cancel);
  else interruptHandlers.set(response, [cancel]);
}

export async function finishResponseAudit(response: Response, interrupted = false) {
  const capture = responseCaptures.get(response);
  if (interrupted) {
    await capture?.cancel();
    for (const cancel of interruptHandlers.get(response) ?? []) await cancel().catch(() => undefined);
  }
  await capture?.pending;
}
