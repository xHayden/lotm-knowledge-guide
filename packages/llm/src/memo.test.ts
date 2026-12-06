import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import fc from "fast-check";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { auditScope, finishResponseAudit } from "./audit";
import { packTrailSession } from "./trail-pack";
import {
  embedTexts,
  retryTransientModelOperation,
  setModelUsageObserver,
  structuredAgentChat,
  structuredChat,
  type ModelUsageEvent,
} from "./index";
import {
  canonicalModelCallRuntime,
  databaseServerLabel,
  fileModelCallMemoStore,
  memoizedModelFetch,
  modelCallLineageNamespace,
  modelCallMemoFrame,
  modelCallMemoKey,
  modelCallMemoOldCacheMiss,
  modelCallMemoRoot,
  modelAnswerFingerprint,
  modelCallMemoScope,
  ollamaListenerPort,
  ollamaServerSettings,
  parseModelCallMemoInherit,
  parseProcessEnvironmentListing,
  parseModelCallMemoMode,
  recordModelCallMemoOldCacheHit,
  type ModelCallMemoLine,
  type ModelCallMemoMode,
  type ModelCallMemoStore,
  type ModelCallRuntime,
  type OllamaRuntimeProbe,
  type OllamaRuntimeReport,
} from "./memo";

// Invented fixtures only: no book text, no claim wording.
const ollama = {
  OLLAMA_BASE_URL: "http://ollama.invalid",
  OLLAMA_EXTRACTION_MODEL: "test-model",
  OLLAMA_VISION_MODEL: "test-vision",
  OLLAMA_EMBEDDING_MODEL: "test-embedding",
  OLLAMA_EMBEDDING_DIMENSIONS: 3,
};
const gateway = {
  ...ollama,
  LLM_CHAT_PROVIDER: "vercel-ai-gateway" as const,
  AI_GATEWAY_API_KEY: "test-gateway-key",
  AI_GATEWAY_MODEL: "openai/test-luna",
  AI_GATEWAY_REASONING_EFFORT: "none" as const,
};
const answerSchema = z.object({ result: z.string() });
const ask = [{ role: "user" as const, content: "Name the color of the invented lantern." }];
const lookupTool = [{
  type: "function" as const,
  function: { name: "lookup", parameters: { type: "object", properties: { query: { type: "string" } } } },
}];

function report(over: Partial<OllamaRuntimeReport> = {}): OllamaRuntimeReport {
  return {
    version: "0.0.1-test",
    models: [
      { name: "test-model", digest: "a".repeat(64) },
      { name: "test-embedding:latest", digest: "b".repeat(64) },
    ],
    settings: { OLLAMA_FLASH_ATTENTION: "1", OLLAMA_KV_CACHE_TYPE: "q8_0" },
    settingsSource: "process_environment",
    server: "/test/bin/ollama",
    ...over,
  };
}
const probeOf = (over: Partial<OllamaRuntimeReport> = {}): OllamaRuntimeProbe => async () => report(over);

function chatReply(content: string, extra: Record<string, unknown> = {}) {
  return {
    model: "test-model",
    created_at: "2026-01-01T00:00:00Z",
    message: { role: "assistant", content },
    done_reason: "stop",
    prompt_eval_count: 11,
    eval_count: 3,
    total_duration: 1234,
    ...extra,
  };
}
const toolCallReply = (args: unknown) => ({
  model: "test-model",
  message: { role: "assistant", content: "", tool_calls: [{ function: { name: "lookup", arguments: args } }] },
  done_reason: "stop",
  prompt_eval_count: 7,
  eval_count: 2,
});
const gatewayReply = (content: string) => ({
  id: "gen-test",
  choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }],
  usage: { prompt_tokens: 21, completion_tokens: 4 },
});
const embedReply = { embeddings: [[0.1, 0.2, 0.3], [0.3, 0.2, 0.1]], prompt_eval_count: 4 };

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

function scriptedFetch(replies: unknown[]) {
  const calls: Array<{ url: string; body: string }> = [];
  const queue = [...replies];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: String(init?.body) });
    if (queue.length === 0) throw new Error("TEST_UNSCRIPTED_REQUEST");
    const next = queue.shift();
    if (next instanceof Error) throw next;
    return next instanceof Response || (next && typeof next === "object" && "ok" in next)
      ? next as Response
      : json(next);
  });
  vi.stubGlobal("fetch", fn);
  return { fn, calls };
}

let directory: string;
let store: ModelCallMemoStore;
const namespaceA = "lineage-test-a";
const scope7 = "chapter-0007";

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "memo-test-"));
  store = fileModelCallMemoStore({ root: join(directory, "memo"), blobDirectory: join(directory, "trail") });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  setModelUsageObserver(null);
  rmSync(directory, { recursive: true, force: true });
});

/** One process: a fresh memo scope (fresh slot counters and index) over a shared store. */
function inProcess<T>(
  run: () => Promise<T>,
  options: {
    namespace?: string;
    mode?: ModelCallMemoMode;
    inherit?: string[];
    chapter?: number;
    probe?: OllamaRuntimeProbe;
    store?: ModelCallMemoStore | null;
    audit?: { directory: string; sessionId: string };
    now?: () => number;
    probeTimeoutMs?: number;
    retainOnFailure?: (error: unknown) => boolean;
  } = {},
): Promise<T> {
  return modelCallMemoScope({
    namespace: options.namespace ?? namespaceA,
    mode: options.mode ?? "serve",
    inherit: options.inherit,
    store: options.store === null ? undefined : options.store ?? store,
    probe: options.probe ?? probeOf(),
    now: options.now,
    probeTimeoutMs: options.probeTimeoutMs,
    retainOnFailure: options.retainOnFailure,
  }, () => auditScope({
    ...(options.audit ? { enabled: true, ...options.audit } : {}),
    context: { chapter: options.chapter ?? 7 },
  }, run));
}

const slots = (lines: ModelCallMemoLine[]) => lines.flatMap((line) => line.type === "invalidate" ? [] : [line.slot]);
const answers = (namespace = namespaceA, scope = scope7) =>
  store.readScope(namespace, scope).filter((line) => line.type === "answer");
const failures = (namespace = namespaceA, scope = scope7) =>
  store.readScope(namespace, scope).filter((line) => line.type === "failure");

const askOnce = (options: Record<string, unknown> = {}) =>
  structuredChat(ollama, answerSchema, ask, { maxRetries: 0, maxRepairs: 0, think: false, ...options });

function trailRecords({ directory: root, sessionId }: { directory: string; sessionId: string }) {
  const records = join(root, "sessions", sessionId, "records");
  if (!existsSync(records)) return [];
  return readdirSync(records).map((name) => JSON.parse(readFileSync(join(records, name), "utf8"))).sort((left, right) => left.sequence - right.sequence).map((record) => ({
    type: record.type as string,
    payload: JSON.parse(readFileSync(join(root, "blobs", record.payload.hash), "utf8")),
  }));
}

describe("memo key", () => {
  const triple = fc.record({
    endpoint: fc.string({ unit: "binary", maxLength: 24 }),
    runtime: fc.string({ unit: "binary", maxLength: 24 }),
    body: fc.string({ unit: "binary", maxLength: 64 }),
  });

  it("is a pure function of the exact bytes", () => {
    fc.assert(fc.property(triple, (input) => {
      const key = modelCallMemoKey(input);
      expect(key).toMatch(/^[0-9a-f]{64}$/u);
      expect(modelCallMemoKey({ ...input })).toBe(key);
    }));
  });

  it("changes when any part changes by one code point", () => {
    fc.assert(fc.property(
      triple,
      fc.constantFrom("endpoint", "runtime", "body"),
      fc.nat(),
      fc.constantFrom("replace", "insert", "delete"),
      fc.string({ unit: "binary", minLength: 1, maxLength: 1 }),
      (input, part, at, operation, glyph) => {
        const points = Array.from(input[part as keyof typeof input]);
        const index = points.length === 0 ? 0 : at % points.length;
        if (operation === "insert" || points.length === 0) points.splice(index, 0, glyph);
        else if (operation === "delete") points.splice(index, 1);
        else points[index] = points[index] === glyph ? (glyph === "x" ? "y" : "x") : glyph;
        const mutated = { ...input, [part]: points.join("") };
        fc.pre(mutated[part as keyof typeof input] !== input[part as keyof typeof input]);
        expect(modelCallMemoKey(mutated)).not.toBe(modelCallMemoKey(input));
      },
    ));
  });

  it("frames parts so a boundary cannot move between them", () => {
    const pairs = [
      [{ endpoint: "ab", runtime: "c", body: "" }, { endpoint: "a", runtime: "bc", body: "" }],
      [{ endpoint: "", runtime: "", body: "x" }, { endpoint: "", runtime: "x", body: "" }],
      [{ endpoint: "a", runtime: "1:b,", body: "" }, { endpoint: "a,1:b", runtime: "", body: "" }],
      [{ endpoint: "e", runtime: "r", body: "2:bb," }, { endpoint: "e", runtime: "r,2:bb", body: "" }],
    ];
    for (const [left, right] of pairs) {
      expect(modelCallMemoKey(left!)).not.toBe(modelCallMemoKey(right!));
    }
  });

  it("canonical runtime covers version, server, weights, model, settings values and salt, not settings order", () => {
    const base: Extract<ModelCallRuntime, { provider: "ollama" }> = {
      provider: "ollama", version: "1", server: "/test/bin/ollama", model: "m", digest: "d1",
      settings: { OLLAMA_FLASH_ATTENTION: "1", OLLAMA_KV_CACHE_TYPE: "q8_0" }, salt: "",
    };
    const canonical = canonicalModelCallRuntime(base);
    expect(canonicalModelCallRuntime({
      ...base, settings: { OLLAMA_KV_CACHE_TYPE: "q8_0", OLLAMA_FLASH_ATTENTION: "1" },
    })).toBe(canonical);
    for (const changed of [
      { ...base, version: "2" },
      { ...base, digest: "d2" },
      { ...base, model: "m2" },
      { ...base, salt: "after-restart" },
      { ...base, settings: { ...base.settings, OLLAMA_KV_CACHE_TYPE: "f16" } },
      { ...base, settings: { OLLAMA_FLASH_ATTENTION: "1" } },
      { ...base, settings: {} },
      { ...base, settings: null },
      { ...base, server: "/other/bin/ollama" },
      { ...base, server: null },
    ] satisfies ModelCallRuntime[]) {
      expect(canonicalModelCallRuntime(changed)).not.toBe(canonical);
    }
    // Unknown settings never share a key with a server observed to set none.
    expect(canonicalModelCallRuntime({ ...base, settings: null }))
      .not.toBe(canonicalModelCallRuntime({ ...base, settings: {} }));
    expect(canonicalModelCallRuntime({ provider: "vercel-ai-gateway", salt: "" }))
      .not.toBe(canonicalModelCallRuntime({ provider: "vercel-ai-gateway", salt: "x" }));
  });

  it("takes settings from the listening server's own environment, then a declaration, else unknown", () => {
    const server = { executable: "/test/bin/ollama", environment: { OLLAMA_NUM_PARALLEL: "1", OLLAMA_MODELS: "/m", PATH: "/bin" } };
    expect(ollamaServerSettings({ process: server })).toEqual({
      settings: { OLLAMA_NUM_PARALLEL: "1" }, settingsSource: "process_environment", server: "/test/bin/ollama",
    });
    expect(ollamaServerSettings({ process: server, declared: "OLLAMA_NUM_PARALLEL=1" }))
      .not.toHaveProperty("declaredMismatch");
    expect(ollamaServerSettings({ process: server, declared: "OLLAMA_NUM_PARALLEL=4,OLLAMA_FLASH_ATTENTION=1" }))
      .toMatchObject({ settings: { OLLAMA_NUM_PARALLEL: "1" }, declaredMismatch: ["OLLAMA_FLASH_ATTENTION", "OLLAMA_NUM_PARALLEL"] });
    expect(ollamaServerSettings({ declared: "OLLAMA_FLASH_ATTENTION=1, OLLAMA_KV_CACHE_TYPE=q8_0,OLLAMA_HOST=0.0.0.0" }))
      .toEqual({ settings: { OLLAMA_FLASH_ATTENTION: "1", OLLAMA_KV_CACHE_TYPE: "q8_0" }, settingsSource: "declared", server: null });
    expect(ollamaServerSettings({ declared: " ", process: null }))
      .toEqual({ settings: null, settingsSource: "unknown", server: null });
  });

  it("ignores the environment of a listener that is not an Ollama server", () => {
    const tunnel = { executable: "/usr/bin/ssh", environment: { PATH: "/bin", HOME: "/h" } };
    expect(ollamaServerSettings({ process: tunnel, declared: "OLLAMA_CONTEXT_LENGTH=8192" })).toEqual({
      settings: { OLLAMA_CONTEXT_LENGTH: "8192" }, settingsSource: "declared", server: null, ignoredListener: "/usr/bin/ssh",
    });
    expect(ollamaServerSettings({ process: { ...tunnel, executable: "/usr/local/bin/socat" } })).toEqual({
      settings: null, settingsSource: "unknown", server: null, ignoredListener: "/usr/local/bin/socat",
    });
    expect(ollamaServerSettings({ process: { ...tunnel, executable: "/opt/ollama/bin/ollama" } }))
      .toMatchObject({ settings: {}, settingsSource: "process_environment", server: "/opt/ollama/bin/ollama" });
  });

  it("looks for the listener on the base URL's port, else the scheme's default", () => {
    expect(ollamaListenerPort("http://127.0.0.1:11434")).toBe("11434");
    expect(ollamaListenerPort("http://localhost")).toBe("80");
    expect(ollamaListenerPort("https://localhost/")).toBe("443");
  });

  it("reads a process environment listing only when the environment is visible", () => {
    expect(parseProcessEnvironmentListing("/test/bin/ollama serve OLLAMA_MODELS=/m OLLAMA_KV_CACHE_TYPE=q8_0 HOME=/h\n"))
      .toEqual({ OLLAMA_MODELS: "/m", OLLAMA_KV_CACHE_TYPE: "q8_0", HOME: "/h" });
    expect(parseProcessEnvironmentListing("/test/bin/ollama serve\n")).toBeNull();
  });
});

describe("namespaces and modes", () => {
  const lineage = { server: "127.0.0.1:54322", database: "postgres_copy", databaseOid: "16384", bookId: "book-1" };

  it("derives one namespace per database incarnation and book row", () => {
    const namespace = modelCallLineageNamespace(lineage);
    expect(namespace).toMatch(/^lineage-[0-9a-f]{32}$/u);
    expect(modelCallLineageNamespace({ ...lineage })).toBe(namespace);
    for (const changed of [
      { ...lineage, server: "127.0.0.1:5432" },
      { ...lineage, database: "postgres_other" },
      { ...lineage, databaseOid: "16385" },
      { ...lineage, bookId: "book-2" },
    ]) {
      expect(modelCallLineageNamespace(changed)).not.toBe(namespace);
    }
  });

  it("never puts credentials or query parameters in the server label", () => {
    expect(databaseServerLabel("postgresql://reader:hunter2@127.0.0.1:54322/db?sslmode=disable"))
      .toBe("127.0.0.1:54322");
    expect(databaseServerLabel("postgres://user:pw@db.invalid/db")).toBe("db.invalid:5432");
  });

  it("parses modes and inherited namespaces strictly", () => {
    expect(parseModelCallMemoMode(undefined)).toBe("shadow");
    expect(parseModelCallMemoMode("")).toBe("shadow");
    expect(parseModelCallMemoMode("shadow")).toBe("shadow");
    expect(parseModelCallMemoMode("1")).toBe("serve");
    expect(parseModelCallMemoMode("0")).toBe("off");
    expect(() => parseModelCallMemoMode("true")).toThrow("MODEL_CALL_MEMO_MODE_INVALID");
    expect(parseModelCallMemoInherit(undefined)).toEqual([]);
    expect(parseModelCallMemoInherit("lineage-one, lineage-two")).toEqual(["lineage-one", "lineage-two"]);
    expect(() => parseModelCallMemoInherit("../escape")).toThrow("MODEL_CALL_MEMO_NAMESPACE_INVALID");
  });
});

describe("memo store", () => {
  const line = (slot: number) => ({
    v: 1 as const, type: "answer" as const, key: "c".repeat(64), slot, hash: "d".repeat(64), bytes: 10,
    contentType: "application/json; charset=utf-8", session: "00000000-0000-4000-8000-000000000000",
    at: "2026-12-06T00:00:00.000Z",
  });

  it("round-trips lines and ignores a torn final line and malformed lines", () => {
    store.append(namespaceA, scope7, line(0));
    const path = join(directory, "memo", namespaceA, `${scope7}.jsonl`);
    appendFileSync(path, "{\"v\":1,\"type\":\"answer\"}\n");
    appendFileSync(path, "not json\n");
    store.append(namespaceA, scope7, line(1));
    appendFileSync(path, JSON.stringify(line(2)).slice(0, 40));
    expect(slots(store.readScope(namespaceA, scope7))).toEqual([0, 1]);
    // A resumed writer's first line is not fused to the torn one.
    store.append(namespaceA, scope7, line(3));
    expect(slots(store.readScope(namespaceA, scope7))).toEqual([0, 1, 3]);
    expect(store.readScope(namespaceA, "chapter-0008")).toEqual([]);
  });

  it("keeps an index line small", () => {
    // About 320 bytes per accepted call; responses live in the shared blob store.
    expect(JSON.stringify(line(0)).length + 1).toBeLessThan(400);
  });

  it("rejects namespaces that could leave the store", () => {
    expect(() => store.append("../escape", scope7, line(0))).toThrow("MODEL_CALL_MEMO_NAMESPACE_INVALID");
    expect(() => store.readScope("a/b", scope7)).toThrow("MODEL_CALL_MEMO_NAMESPACE_INVALID");
  });

  it("returns response bytes only when they still hash to their address", () => {
    const written = store.writeResponse(new TextEncoder().encode("{\"ok\":true}"));
    expect(Buffer.from(store.readResponse(written.hash)!).toString("utf8")).toBe("{\"ok\":true}");
    writeFileSync(join(directory, "trail", "blobs", written.hash), "{\"ok\":false}");
    expect(store.readResponse(written.hash)).toBeNull();
    expect(store.readResponse("e".repeat(64))).toBeNull();
    expect(store.readResponse("../../etc")).toBeNull();
  });
});

describe("resume within one lineage", () => {
  it("re-walks recorded answers slot by slot without calling the model", async () => {
    const first = scriptedFetch([chatReply('{"result":"amber"}'), chatReply('{"result":"teal"}')]);
    await expect(inProcess(async () => [await askOnce(), await askOnce()]))
      .resolves.toEqual([{ result: "amber" }, { result: "teal" }]);
    // A process never serves its own answers: two identical requests, two calls.
    expect(first.fn).toHaveBeenCalledTimes(2);
    expect(answers().map((entry) => entry.slot)).toEqual([0, 1]);

    const resumed = scriptedFetch([]);
    const usage: ModelUsageEvent[] = [];
    setModelUsageObserver((event) => usage.push(event));
    await expect(inProcess(async () => [await askOnce(), await askOnce()], {
      probe: probeOf({ settingsSource: "declared" }),
    })).resolves.toEqual([{ result: "amber" }, { result: "teal" }]);
    expect(resumed.fn).not.toHaveBeenCalled();
    expect(usage).toHaveLength(2);
    expect(usage.every((event) => event.memoHit === true && event.inputTokens === 0 && event.outputTokens === 0))
      .toBe(true);
    // Served answers are not appended again.
    expect(answers()).toHaveLength(2);
  });

  it("serves embeddings and a finished agent conversation", async () => {
    const runBoth = async () => [
      await embedTexts(ollama, ["a lantern", "a harbor"]),
      await structuredAgentChat(ollama, answerSchema, ask, lookupTool, async () => ({ status: "found" }), {}),
    ];
    scriptedFetch([embedReply, toolCallReply({ query: "lantern" }), chatReply('{"result":"amber"}')]);
    const recorded = await inProcess(runBoth);
    const resumed = scriptedFetch([]);
    const usage: ModelUsageEvent[] = [];
    setModelUsageObserver((event) => usage.push(event));
    await expect(inProcess(runBoth)).resolves.toEqual(recorded);
    expect(resumed.fn).not.toHaveBeenCalled();
    expect(usage.map((event) => [event.endpoint, event.memoHit, event.inputTokens, event.outputTokens]))
      .toEqual([["embed", true, 0, 0], ["chat", true, 0, 0], ["chat", true, 0, 0]]);
  });
});

describe("isolation", () => {
  async function recordOne() {
    scriptedFetch([chatReply('{"result":"amber"}')]);
    await inProcess(() => askOnce());
    expect(answers()).toHaveLength(1);
  }

  it.each([
    ["another namespace", { namespace: "lineage-test-b" }],
    ["another chapter", { chapter: 8 }],
    ["a changed weights digest", { probe: probeOf({ models: [{ name: "test-model", digest: "f".repeat(64) }] }) }],
    ["a changed server version", { probe: probeOf({ version: "0.0.2-test" }) }],
    ["a changed server setting", { probe: probeOf({ settings: { OLLAMA_FLASH_ATTENTION: "0" } }) }],
    ["memo off", { mode: "off" as const }],
    ["no explicit store under Vitest", { store: null }],
  ])("does not serve across %s", async (_label, options) => {
    await recordOne();
    const live = scriptedFetch([chatReply('{"result":"teal"}')]);
    await expect(inProcess(() => askOnce(), options)).resolves.toEqual({ result: "teal" });
    expect(live.fn).toHaveBeenCalledOnce();
  });

  it("does not serve after a runtime salt change", async () => {
    await recordOne();
    vi.stubEnv("MODEL_CALL_MEMO_RUNTIME_SALT", "server-restarted");
    const live = scriptedFetch([chatReply('{"result":"teal"}')]);
    await expect(inProcess(() => askOnce())).resolves.toEqual({ result: "teal" });
    expect(live.fn).toHaveBeenCalledOnce();
  });

  it("leaves processes without a memo scope untouched", async () => {
    await recordOne();
    const live = scriptedFetch([chatReply('{"result":"teal"}')]);
    await expect(auditScope({ context: { chapter: 7 } }, () => askOnce())).resolves.toEqual({ result: "teal" });
    expect(live.fn).toHaveBeenCalledOnce();
    expect(answers()).toHaveLength(1);
  });

  it("writes nothing when off or without a store under Vitest", async () => {
    scriptedFetch([chatReply('{"result":"amber"}'), chatReply('{"result":"amber"}')]);
    await inProcess(() => askOnce(), { mode: "off" });
    await inProcess(() => askOnce(), { store: null, namespace: "lineage-vitest-never-written" });
    expect(existsSync(join(directory, "memo"))).toBe(false);
    expect(existsSync(join(modelCallMemoRoot, "lineage-vitest-never-written"))).toBe(false);
  });

  it("stores nothing and calls live when the runtime identity is unavailable", async () => {
    const live = scriptedFetch([chatReply('{"result":"amber"}'), chatReply('{"result":"amber"}')]);
    await inProcess(() => askOnce(), { probe: async () => { throw new Error("offline"); } });
    await inProcess(() => askOnce(), { probe: probeOf({ models: [] }) });
    expect(live.fn).toHaveBeenCalledTimes(2);
    expect(store.readScope(namespaceA, scope7)).toEqual([]);
  });

  it("reads inherited namespaces only when named, and never writes to them", async () => {
    await recordOne();
    const parentFile = join(directory, "memo", namespaceA, `${scope7}.jsonl`);
    const before = readFileSync(parentFile);
    const child = "lineage-test-child";
    const served = scriptedFetch([chatReply('{"result":"other"}')]);
    await expect(inProcess(async () => [
      await askOnce(),
      await structuredChat(ollama, answerSchema, [{ role: "user", content: "A new invented question." }],
        { maxRetries: 0, maxRepairs: 0, think: false }),
    ], { namespace: child, inherit: [namespaceA] })).resolves.toEqual([{ result: "amber" }, { result: "other" }]);
    expect(served.fn).toHaveBeenCalledOnce();
    expect(readFileSync(parentFile)).toEqual(before);
    expect(answers(child)).toHaveLength(1);
  });
});

describe("key coverage at the transport", () => {
  const base = "http://ollama.invalid";
  const request = { provider: "ollama" as const, baseUrl: base, model: "test-model" };
  const send = (path: string, body: string) => modelCallMemoFrame(async () =>
    (await memoizedModelFetch(`${base}${path}`, { method: "POST", body }, request)).json());

  it("keys the endpoint path", async () => {
    const body = "{\"model\":\"test-model\",\"input\":\"same invented bytes\"}";
    scriptedFetch([json({ answer: 1 })]);
    await inProcess(() => send("/api/chat", body));
    expect(answers()).toHaveLength(1);
    const live = scriptedFetch([json({ answer: 2 })]);
    await expect(inProcess(() => send("/api/embed", body))).resolves.toEqual({ answer: 2 });
    expect(live.fn).toHaveBeenCalledOnce();
  });

  it("keys each request on its own model's weights digest", async () => {
    const embed = () => embedTexts(ollama, ["a lantern", "a harbor"]);
    const models = (chat: string, embedding: string) => probeOf({ models: [
      { name: "test-model", digest: chat.repeat(64) },
      { name: "test-embedding:latest", digest: embedding.repeat(64) },
    ] });
    scriptedFetch([embedReply]);
    await inProcess(embed);
    const otherChanged = scriptedFetch([]);
    await inProcess(embed, { probe: models("c", "b") });
    expect(otherChanged.fn).not.toHaveBeenCalled();
    const ownChanged = scriptedFetch([embedReply]);
    await inProcess(embed, { probe: models("a", "d") });
    expect(ownChanged.fn).toHaveBeenCalledOnce();
  });

  it("counts slots per chapter scope", async () => {
    scriptedFetch([chatReply('{"result":"amber"}'), chatReply('{"result":"teal"}')]);
    await inProcess(async () => {
      await askOnce();
      await auditScope({ context: { chapter: 8 } }, () => askOnce());
    });
    const resumed = scriptedFetch([]);
    await expect(inProcess(() => askOnce(), { chapter: 8 })).resolves.toEqual({ result: "teal" });
    expect(resumed.fn).not.toHaveBeenCalled();
  });

  it("never serves when the server's settings are unknown", async () => {
    const unknown = { settings: null, settingsSource: "unknown" as const, server: null };
    scriptedFetch([chatReply('{"result":"amber"}')]);
    await inProcess(() => askOnce(), { probe: probeOf(unknown) });
    expect(answers()).toHaveLength(1);
    const live = scriptedFetch([chatReply('{"result":"teal"}')]);
    await expect(inProcess(() => askOnce(), { probe: probeOf(unknown) })).resolves.toEqual({ result: "teal" });
    expect(live.fn).toHaveBeenCalledOnce();
  });
});

describe("runtime probe", () => {
  const question = (content: string) => structuredChat(ollama, answerSchema, [{ role: "user", content }],
    { maxRetries: 0, maxRepairs: 0, think: false });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("reads the runtime once per chapter scope, so a restart between chapters is seen", async () => {
    const probe = vi.fn(probeOf());
    scriptedFetch([chatReply('{"result":"amber"}'), chatReply('{"result":"plum"}')]);
    await inProcess(async () => {
      await askOnce();
      await question("A second invented question.");
    }, { probe });
    expect(probe).toHaveBeenCalledOnce();
    // The server restarted with another setting while no chapter was open.
    probe.mockImplementation(probeOf({ settings: { OLLAMA_NUM_PARALLEL: "4" } }));
    const live = scriptedFetch([chatReply('{"result":"teal"}')]);
    await expect(inProcess(() => askOnce(), { probe })).resolves.toEqual({ result: "teal" });
    expect(probe).toHaveBeenCalledTimes(2);
    expect(live.fn).toHaveBeenCalledOnce();
  });

  it("shares one probe among a chapter's concurrent first requests", async () => {
    let finish!: (value: OllamaRuntimeReport) => void;
    const probe = vi.fn<OllamaRuntimeProbe>(() => new Promise((resolve) => { finish = resolve; }));
    scriptedFetch(Array.from({ length: 3 }, () => chatReply('{"result":"amber"}')));
    await inProcess(async () => {
      const wave = Promise.all(["One", "Two", "Three"].map((word) => question(`${word} invented question.`)));
      await settle();
      finish(report());
      await wave;
    }, { probe });
    expect(probe).toHaveBeenCalledOnce();
    expect(answers()).toHaveLength(3);
  });

  it("bounds the first wait and never waits again in the same chapter", async () => {
    const probe = vi.fn<OllamaRuntimeProbe>(() => new Promise(() => undefined));
    scriptedFetch(Array.from({ length: 4 }, () => chatReply('{"result":"amber"}')));
    const started = Date.now();
    await inProcess(async () => {
      for (const word of ["One", "Two", "Three", "Four"]) await question(`${word} invented question.`);
    }, { probe, probeTimeoutMs: 400 });
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(350);
    expect(elapsed).toBeLessThan(1_200);
    expect(probe).toHaveBeenCalledOnce();
    expect(answers()).toEqual([]);
  });

  it("caches a failed probe and retries it later only in the background", async () => {
    let clock = 0;
    const probe = vi.fn<OllamaRuntimeProbe>(async () => { throw new Error("offline"); });
    scriptedFetch(Array.from({ length: 3 }, () => chatReply('{"result":"amber"}')));
    await inProcess(async () => {
      await question("One invented question.");
      await question("Two invented question.");
      expect(probe).toHaveBeenCalledOnce();
      clock = 61_000;
      probe.mockImplementation(() => new Promise(() => undefined));
      const started = Date.now();
      await question("Three invented question.");
      expect(Date.now() - started).toBeLessThan(1_000);
    }, { probe, now: () => clock });
    expect(probe).toHaveBeenCalledTimes(2);
    expect(store.readScope(namespaceA, scope7)).toEqual([]);
  });

  it("re-reads the runtime in the background after a transport failure", async () => {
    let finish!: (report: OllamaRuntimeReport) => void;
    const probe = vi.fn<OllamaRuntimeProbe>(async () => report())
      .mockImplementationOnce(async () => report())
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    scriptedFetch([
      chatReply('{"result":"amber"}'),
      new TypeError("fetch failed"),
      chatReply('{"result":"teal"}'),
      chatReply('{"result":"plum"}'),
    ]);
    await inProcess(async () => {
      await askOnce();
      await expect(question("A second invented question.")).rejects.toThrow(/NETWORK_FAILURE/u);
      expect(probe).toHaveBeenCalledTimes(2);
      // While the server's identity is being re-read, requests go live unkeyed.
      await question("A third invented question.");
      expect(answers()).toHaveLength(1);
      finish(report());
      await settle();
      await question("A fourth invented question.");
    }, { probe });
    expect(answers()).toHaveLength(2);
  });

  it("discards a reading that started before a later transport failure", async () => {
    scriptedFetch([chatReply('{"result":"amber"}')]);
    await inProcess(() => askOnce());
    let stale!: (value: OllamaRuntimeReport) => void;
    const restarted = report({ settings: { OLLAMA_NUM_PARALLEL: "4" } });
    const probe = vi.fn<OllamaRuntimeProbe>()
      .mockImplementationOnce(async () => report())
      .mockImplementationOnce(() => new Promise((resolve) => { stale = resolve; }))
      .mockImplementation(async () => restarted);
    const live = scriptedFetch([
      chatReply('{"result":"x"}'),
      new TypeError("fetch failed"),
      new TypeError("fetch failed"),
      chatReply('{"result":"teal"}'),
    ]);
    const answer = await inProcess(async () => {
      await question("Question B, invented.");
      await expect(question("Question C, invented.")).rejects.toThrow(/NETWORK_FAILURE/u);
      // The server restarts with another setting; the next failure follows it.
      await expect(question("Question D, invented.")).rejects.toThrow(/NETWORK_FAILURE/u);
      stale(report()); // the reading taken before the restart lands late
      await settle();
      return askOnce();
    }, { probe });
    expect(probe).toHaveBeenCalledTimes(3);
    expect(live.fn).toHaveBeenCalledTimes(4);
    expect(answer).toEqual({ result: "teal" });
  });

  it("never runs two probes at once, even after the bounded wait gave up", async () => {
    let running = 0;
    let peak = 0;
    const probe = vi.fn<OllamaRuntimeProbe>(() => {
      running += 1;
      peak = Math.max(peak, running);
      return new Promise((resolve) => setTimeout(() => { running -= 1; resolve(report()); }, 150));
    });
    scriptedFetch([new TypeError("fetch failed"), chatReply('{"result":"amber"}')]);
    await inProcess(async () => {
      await expect(question("Question B, invented.")).rejects.toThrow(/NETWORK_FAILURE/u);
      await question("Question C, invented.");
      await new Promise((resolve) => setTimeout(resolve, 400));
    }, { probe, probeTimeoutMs: 20 });
    expect(probe).toHaveBeenCalledTimes(2);
    expect(peak).toBe(1);
  });

  it("re-reads the runtime after a transport failure of a request it cannot key", async () => {
    const probe = vi.fn(probeOf());
    const request = { provider: "ollama" as const, baseUrl: "http://ollama.invalid", model: "test-model" };
    scriptedFetch([chatReply('{"result":"amber"}'), new TypeError("fetch failed")]);
    await inProcess(async () => {
      await askOnce();
      await expect(memoizedModelFetch("http://ollama.invalid/api/chat", { method: "POST" }, request))
        .rejects.toThrow();
      await settle();
    }, { probe });
    expect(probe).toHaveBeenCalledTimes(2);
  });
});

describe("chapter failure", () => {
  it("makes a failed scope's answers unusable, so a relaunch samples again", async () => {
    scriptedFetch([chatReply('{"result":"amber"}')]);
    await expect(inProcess(async () => {
      await askOnce();
      throw new Error("TEST_PUBLICATION_INVARIANT");
    })).rejects.toThrow("TEST_PUBLICATION_INVARIANT");
    expect(store.readScope(namespaceA, scope7).at(-1))
      .toMatchObject({ type: "invalidate", reason: "TEST_PUBLICATION_INVARIANT" });
    const live = scriptedFetch([chatReply('{"result":"teal"}')]);
    await expect(inProcess(() => askOnce())).resolves.toEqual({ result: "teal" });
    expect(live.fn).toHaveBeenCalledOnce();
    const resumed = scriptedFetch([]);
    await expect(inProcess(() => askOnce())).resolves.toEqual({ result: "teal" });
    expect(resumed.fn).not.toHaveBeenCalled();
  });

  it("bars a failed chapter's earlier answers even when it keyed no request", async () => {
    const offline: OllamaRuntimeProbe = async () => { throw new Error("offline"); };
    const barred = () => store.readScope(namespaceA, scope7).at(-1)?.type === "invalidate";
    const record = async () => {
      scriptedFetch([chatReply('{"result":"amber"}')]);
      await inProcess(() => askOnce());
      expect(barred()).toBe(false);
    };
    // Opened inside the chapter, as ingestion does, and failing before any request.
    await record();
    await expect(auditScope({ context: { chapter: 7 } }, () =>
      modelCallMemoScope({ namespace: namespaceA, mode: "serve", store, probe: offline }, async () => {
        throw new Error("TEST_PUBLICATION_INVARIANT");
      }))).rejects.toThrow("TEST_PUBLICATION_INVARIANT");
    expect(barred()).toBe(true);
    // A request that went live unkeyed because the runtime was unreadable.
    await record();
    scriptedFetch([chatReply('{"result":"teal"}')]);
    await expect(inProcess(async () => {
      await askOnce();
      throw new Error("TEST_PUBLICATION_INVARIANT");
    }, { probe: offline })).rejects.toThrow("TEST_PUBLICATION_INVARIANT");
    expect(barred()).toBe(true);
    const live = scriptedFetch([chatReply('{"result":"plum"}')]);
    await expect(inProcess(() => askOnce())).resolves.toEqual({ result: "plum" });
    expect(live.fn).toHaveBeenCalledOnce();
  });

  it("rethrows the chapter's own error when the retention check fails", async () => {
    scriptedFetch([chatReply('{"result":"amber"}')]);
    await expect(inProcess(async () => {
      await askOnce();
      throw new Error("TEST_PUBLICATION_INVARIANT");
    }, { retainOnFailure: () => { throw new Error("TEST_CHECK_BROKEN"); } }))
      .rejects.toThrow("TEST_PUBLICATION_INVARIANT");
    expect(store.readScope(namespaceA, scope7).at(-1)).toMatchObject({ type: "invalidate" });
  });

  it("keeps answers after a failure its owner retains", async () => {
    scriptedFetch([chatReply('{"result":"amber"}')]);
    await expect(inProcess(async () => {
      await askOnce();
      throw new Error("TEST_TRANSPORT_TIMEOUT");
    }, { retainOnFailure: () => true })).rejects.toThrow();
    const resumed = scriptedFetch([]);
    await expect(inProcess(() => askOnce())).resolves.toEqual({ result: "amber" });
    expect(resumed.fn).not.toHaveBeenCalled();
  });

  it("commits nothing that settles after the scope failed", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    scriptedFetch([chatReply('{"result":"amber"}')]);
    let sibling!: Promise<unknown>;
    await expect(inProcess(async () => {
      sibling = retryTransientModelOperation(async () => {
        const output = await askOnce();
        await gate;
        return output;
      }, { operation: "test", maxRetries: 0 });
      await new Promise((resolve) => setTimeout(resolve, 20));
      throw new Error("TEST_SIBLING_FAILED");
    })).rejects.toThrow();
    release();
    await sibling;
    expect(answers()).toEqual([]);
  });
});

describe("answer comparison and stream capture", () => {
  const fingerprint = modelAnswerFingerprint;
  const sse = (id: string, parts: string[]) => [
    ...parts.map((part) => `data: ${JSON.stringify({ id, choices: [{ index: 0, delta: { content: part }, finish_reason: null }] })}\n\n`),
    `data: ${JSON.stringify({ id, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 3 } })}\n\n`,
    "data: [DONE]\n\n",
  ].join("");

  it("ignores per-call metadata, stream chunking and tool-call IDs", () => {
    expect(fingerprint(sse("gen-1", ['{"result":', '"amber"}']))).toBe(fingerprint(sse("gen-2", ['{"res', 'ult":"amber"}'])));
    expect(fingerprint(sse("gen-1", ['{"result":"amber"}']))).not.toBe(fingerprint(sse("gen-1", ['{"result":"teal"}'])));
    expect(fingerprint(sse("gen-1", ['{"result":"amber"}']))).toBe(fingerprint(JSON.stringify(gatewayReply('{"result":"amber"}'))));
    const withCall = (id: string) => JSON.stringify({ id, choices: [{ message: { role: "assistant", content: null,
      tool_calls: [{ id, type: "function", function: { name: "lookup", arguments: '{"query":"lantern"}' } }] }, finish_reason: "tool_calls" }] });
    expect(fingerprint(withCall("call-1"))).toBe(fingerprint(withCall("call-2")));
    // Ollama mints `call_` plus 8 random characters per call; the December 6 memo study miscounted on it.
    const ollamaCall = (id: string, query: string) => JSON.stringify({ message: { role: "assistant", content: "",
      tool_calls: [{ id, function: { index: 0, name: "lookup", arguments: { query } } }] }, done_reason: "stop" });
    expect(fingerprint(ollamaCall("call_ab12cd34", "lantern"))).toBe(fingerprint(ollamaCall("call_zz98yy76", "lantern")));
    expect(fingerprint(ollamaCall("call_ab12cd34", "lantern"))).not.toBe(fingerprint(ollamaCall("call_ab12cd34", "harbor")));
    expect(fingerprint(JSON.stringify(chatReply("same", { created_at: "2026-02-02T00:00:00Z", total_duration: 9 }))))
      .toBe(fingerprint(JSON.stringify(chatReply("same"))));
    expect(fingerprint(JSON.stringify(chatReply("same")))).not.toBe(fingerprint(JSON.stringify(chatReply("other"))));
  });

  it("stops reading its copy when the caller abandons a stream", async () => {
    let sent = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent) return;
        sent = true;
        controller.enqueue(new TextEncoder().encode("data: {}\n\n"));
      },
    });
    scriptedFetch([new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } })]);
    const request = { provider: "ollama" as const, baseUrl: "http://ollama.invalid", model: "test-model" };
    await inProcess(() => modelCallMemoFrame(async () => {
      const response = await memoizedModelFetch("http://ollama.invalid/api/chat", { method: "POST", body: "{}" }, request);
      const reader = response.body!.getReader();
      await reader.read();
      // As the Gateway stream reader does: a tee branch's cancel settles only
      // once every branch is cancelled, which is what the hook provides.
      const cancelled = reader.cancel();
      await finishResponseAudit(response, true);
      await cancelled;
    }));
    expect(failures()).toEqual([expect.objectContaining({ reason: "response_incomplete" })]);
  });
});

describe("only accepted answers are stored", () => {
  const url = "http://ollama.invalid/api/chat";
  const request = { provider: "ollama" as const, baseUrl: "http://ollama.invalid", model: "test-model" };

  it("records a non-200 response as a failure", async () => {
    scriptedFetch([json({ error: "busy" }, 503)]);
    await inProcess(() => modelCallMemoFrame(async () =>
      (await memoizedModelFetch(url, { method: "POST", body: "{\"model\":\"test-model\"}" }, request)).status));
    expect(answers()).toEqual([]);
    expect(failures()).toEqual([expect.objectContaining({ reason: "rejected:http_503", slot: 0 })]);
  });

  it("stores nothing for a request outside any whole-operation frame", async () => {
    scriptedFetch([json({ ok: true })]);
    await inProcess(async () => (await memoizedModelFetch(url, { method: "POST", body: "{}" }, request)).json());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(store.readScope(namespaceA, scope7)).toEqual([]);
  });

  it("records an uncapturable response as incomplete", async () => {
    scriptedFetch([{ ok: true, status: 200, json: async () => embedReply }]);
    await inProcess(() => embedTexts(ollama, ["a lantern", "a harbor"]));
    expect(answers()).toEqual([]);
    expect(failures()).toEqual([expect.objectContaining({ reason: "response_incomplete" })]);
  });

  it("stores a repair turn under its own key and never the rejected reply", async () => {
    scriptedFetch([chatReply("not json"), chatReply('{"result":"amber"}')]);
    await inProcess(() => askOnce({ maxRepairs: 1 }));
    const [failure] = failures();
    const [answer] = answers();
    expect(failure?.reason).toMatch(/^rejected:OLLAMA_STRUCTURED_SCHEMA_INVALID/u);
    expect(answer?.key).not.toBe(failure?.key);

    // The resumed process re-asks the rejected request live and is served the repair.
    const resumed = scriptedFetch([chatReply("not json")]);
    await expect(inProcess(() => askOnce({ maxRepairs: 1 }))).resolves.toEqual({ result: "amber" });
    expect(resumed.fn).toHaveBeenCalledOnce();
  });

  it("records an output-budget stop as a failed attempt", async () => {
    scriptedFetch([chatReply('{"result":"amb', { done_reason: "length" })]);
    await expect(inProcess(() => askOnce())).rejects.toThrow("OLLAMA_STRUCTURED_OUTPUT_BUDGET_EXHAUSTED");
    expect(answers()).toEqual([]);
    expect(failures()).toEqual([
      expect.objectContaining({ reason: "attempt_failed:OLLAMA_STRUCTURED_OUTPUT_BUDGET_EXHAUSTED" }),
    ]);
  });

  it("records invalid agent tool arguments as a failure and keeps the finished turns", async () => {
    scriptedFetch([toolCallReply("{not json"), toolCallReply({ query: "lantern" }), chatReply('{"result":"amber"}')]);
    await expect(inProcess(() => structuredAgentChat(
      ollama, answerSchema, ask, lookupTool, async () => ({ status: "found" }), {},
    ))).resolves.toEqual({ result: "amber" });
    expect(failures().map((entry) => entry.reason)).toEqual(["rejected:OLLAMA_TOOL_ARGUMENTS_JSON_INVALID"]);
    expect(answers()).toHaveLength(2);
  });

  it("turns accepted replies inside a failed attempt into failures; the retry is the next slot", async () => {
    scriptedFetch([embedReply, embedReply]);
    await inProcess(() => retryTransientModelOperation(async (retryIndex) => {
      const vectors = await embedTexts(ollama, ["a lantern", "a harbor"]);
      if (retryIndex === 0) throw new Error("TEST_LATER_STAGE_FAILED");
      return vectors;
    }, { operation: "test", maxRetries: 1, isRetryable: () => true }));
    expect(failures()).toEqual([expect.objectContaining({ slot: 0, reason: "attempt_failed:TEST_LATER_STAGE_FAILED" })]);
    expect(answers()).toEqual([expect.objectContaining({ slot: 1 })]);
  });

  it("falls back to a live call when an answer's bytes are missing", async () => {
    scriptedFetch([chatReply('{"result":"amber"}')]);
    await inProcess(() => askOnce());
    rmSync(join(directory, "trail", "blobs", answers()[0]!.hash));
    const live = scriptedFetch([chatReply('{"result":"teal"}')]);
    await expect(inProcess(() => askOnce())).resolves.toEqual({ result: "teal" });
    expect(live.fn).toHaveBeenCalledOnce();
  });
});

describe("shadow mode changes nothing the pipeline sees", () => {
  type Scenario = { name: string; replies: () => unknown[]; run: () => Promise<unknown> };
  const scenarios: Scenario[] = [
    {
      name: "structured chat with a repair",
      replies: () => [chatReply("not json"), chatReply('{"result":"amber"}')],
      run: () => askOnce({ maxRepairs: 1 }),
    },
    {
      name: "a failing structured chat",
      replies: () => [chatReply("", { done_reason: "length" })],
      run: () => askOnce(),
    },
    {
      name: "Gateway structured chat",
      replies: () => [gatewayReply('{"result":"amber"}')],
      run: () => structuredChat(gateway, answerSchema, ask, { maxRetries: 0, maxRepairs: 0, think: false }),
    },
    {
      name: "an agent with a tool",
      replies: () => [toolCallReply({ query: "lantern" }), chatReply('{"result":"amber"}')],
      run: () => structuredAgentChat(ollama, answerSchema, ask, lookupTool, async () => ({ status: "found" }), {}),
    },
    {
      name: "embeddings",
      replies: () => [embedReply],
      run: () => embedTexts(ollama, ["a lantern", "a harbor"]),
    },
  ];

  async function execute(scenario: Scenario, wrap: (run: () => Promise<unknown>) => Promise<unknown>) {
    const { calls } = scriptedFetch(scenario.replies());
    const usage: ModelUsageEvent[] = [];
    setModelUsageObserver((event) => usage.push({ ...event, durationMs: 0 }));
    let outcome: unknown;
    try {
      outcome = { value: await wrap(scenario.run) };
    } catch (error) {
      outcome = { error: error instanceof Error ? error.message : String(error) };
    } finally {
      setModelUsageObserver(null);
    }
    return { calls, outcome, usage };
  }

  it.each(scenarios.map((scenario) => [scenario.name, scenario] as const))(
    "%s: identical requests, results and usage with and without shadow hits",
    async (_name, scenario) => {
      const baseline = await execute(scenario, (run) => auditScope({ context: { chapter: 7 } }, run));
      const recorded = await execute(scenario, (run) => inProcess(run, { mode: "shadow" }));
      let hits = 0;
      const counting: ModelCallMemoStore = {
        ...store,
        readResponse(hash) {
          const bytes = store.readResponse(hash);
          if (bytes) hits += 1;
          return bytes;
        },
      };
      const shadowed = await execute(scenario, (run) => inProcess(run, { mode: "shadow", store: counting }));
      expect(recorded).toEqual(baseline);
      expect(shadowed).toEqual(baseline);
      // Not vacuous: every accepted reply was a would-hit, and every one still went live.
      expect(hits).toBe(answers().length);
      expect(shadowed.calls).toHaveLength(baseline.calls.length);
      if (scenario.name !== "a failing structured chat") expect(hits).toBeGreaterThan(0);
    },
  );
});

// The trail snapshots implementation files once per session directory, so
// these share one directory and keep separate sessions.
describe("decision-trail records", { timeout: 60_000 }, () => {
  let auditDirectory: string;
  beforeAll(() => { auditDirectory = mkdtempSync(join(tmpdir(), "memo-trail-")); });
  afterAll(() => rmSync(auditDirectory, { recursive: true, force: true }));

  it("returns the live answer on a would-hit and records the comparison", async () => {
    const trail = { directory: auditDirectory, sessionId: randomUUID() };
    scriptedFetch([chatReply('{"result":"amber"}')]);
    await inProcess(() => modelCallMemoOldCacheMiss("old-key-1", () => askOnce()), { mode: "shadow", audit: trail });
    const live = scriptedFetch([chatReply('{"result":"teal"}')]);
    await expect(inProcess(async () => {
      recordModelCallMemoOldCacheHit("old-key-2");
      return modelCallMemoOldCacheMiss("old-key-1", () => askOnce());
    }, { mode: "shadow", audit: trail })).resolves.toEqual({ result: "teal" });
    expect(live.fn).toHaveBeenCalledOnce();
    expect(answers()).toHaveLength(1);

    const records = trailRecords(trail);
    const requests = records.filter((record) => record.type === "request").map((record) => record.payload.memo);
    expect(requests).toEqual([
      expect.objectContaining({ mode: "shadow", lookup: "miss", served: false, slot: 0, oldCacheKey: "old-key-1" }),
      expect.objectContaining({ mode: "shadow", lookup: "hit", served: false, source: namespaceA, oldCacheKey: "old-key-1" }),
    ]);
    const memo = records.filter((record) => record.type === "model_call_memo").map((record) => record.payload);
    expect(memo).toEqual(expect.arrayContaining([
      expect.objectContaining({ outcome: "old_cache_hit", oldCacheKey: "old-key-2" }),
      expect.objectContaining({ outcome: "would_hit_compared", identicalAnswer: false }),
    ]));
  });

  it("records served bytes in the trail exactly as stored", async () => {
    const trail = { directory: auditDirectory, sessionId: randomUUID() };
    scriptedFetch([chatReply('{"result":"amber"}')]);
    await inProcess(() => askOnce());
    scriptedFetch([]);
    await inProcess(() => askOnce(), { audit: trail });
    const records = trailRecords(trail);
    expect(records.find((record) => record.type === "request")?.payload.memo)
      .toEqual(expect.objectContaining({ mode: "serve", lookup: "hit", served: true }));
    const response = records.find((record) => record.type === "response")?.payload;
    expect(response).toEqual(expect.objectContaining({ status: 200, complete: true }));
    expect(response.raw.hash).toBe(answers()[0]!.hash);
  });

  it("serves an answer whose bytes survive only inside a sealed trail pack", async () => {
    const trail = { directory: join(auditDirectory, "packed"), sessionId: randomUUID() };
    const packedStore = fileModelCallMemoStore({ root: join(directory, "memo-packed"), blobDirectory: trail.directory });
    scriptedFetch([chatReply('{"result":"amber"}')]);
    await inProcess(() => askOnce(), { audit: trail, store: packedStore });
    const [answer] = packedStore.readScope(namespaceA, scope7).filter((line) => line.type === "answer");
    const loose = join(trail.directory, "blobs", answer!.type === "answer" ? answer!.hash : "");
    expect(existsSync(loose)).toBe(true);
    await auditScope({ enabled: true, ...trail }, () => packTrailSession({
      directory: trail.directory, sessionId: trail.sessionId, throughChapter: 7, authority: { kind: "writer_self" },
    }));
    expect(existsSync(loose)).toBe(false);
    const resumed = scriptedFetch([]);
    await expect(inProcess(() => askOnce(), { store: packedStore })).resolves.toEqual({ result: "amber" });
    expect(resumed.fn).not.toHaveBeenCalled();
  });
});
