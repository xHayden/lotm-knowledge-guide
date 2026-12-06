import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { auditScope, auditOperation, auditRecord, auditedFetch, auditConfiguration, privateAuditError, auditHash } from "@lotm/llm/audit";
import { exportAuditBundle, verifyAuditBundle, reconstructAuditRequest, listAuditSessions } from "@lotm/llm/audit-bundle";
import { structuredChat, structuredAgentChat, type OllamaRuntimeConfig } from "@lotm/llm";
import { cachedJsonArtifact } from "../lib/cache";
import { completedCoverageWorkItem } from "../pipeline/coverage";

const temporary: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks();
  for (const directory of temporary.splice(0)) await rm(directory, { recursive: true, force: true });
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "lotm-trail-test-"));
  temporary.push(root);
  const directory = join(root, "archive");
  const scope = { directory, enabled: true, sessionId: randomUUID(), context: { book: "fixture", chapter: 7, ingestionRunId: randomUUID() } };
  return { root, directory, scope, out: join(root, "bundle") };
}
async function events(directory: string) {
  const result = [];
  for (const session of await listAuditSessions(directory)) {
    for (const file of await readdir(join(directory, "sessions", session.id, "records"))) {
      const record = JSON.parse(await readFile(join(directory, "sessions", session.id, "records", file), "utf8"));
      const payload = JSON.parse(await readFile(join(directory, "blobs", record.payload.hash), "utf8"));
      result.push({ ...record, payload });
    }
  }
  return result;
}
const config: OllamaRuntimeConfig = {
  OLLAMA_BASE_URL: "http://fixture.invalid", OLLAMA_EXTRACTION_MODEL: "fixture",
  OLLAMA_VISION_MODEL: "vision", OLLAMA_EMBEDDING_MODEL: "embedding", OLLAMA_EMBEDDING_DIMENSIONS: 8,
  AI_GATEWAY_API_KEY: "fixture-secret-never-archive", AI_GATEWAY_MODEL: "fixture/model",
};
const answer = () => new Response(JSON.stringify({ message: { role: "assistant", content: '{"done":true}' }, done_reason: "stop" }));
const schema = z.object({ done: z.boolean() });
const ask = (settings = config) => structuredChat(settings, schema, [{ role: "user", content: "A private source passage." }], { maxRetries: 0, maxRepairs: 0, seed: 49 });

describe("durable decision trail", { timeout: 120_000 }, () => {
  it("persists the ordered request before transport, exports it and reconstructs without original state", async () => {
    const f = await fixture();
    const body = '{"z":"first","a":{"q":1,"b":2},"messages":["private source"]}';
    vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
      const requests = (await events(f.directory)).filter((event) => event.type === "request");
      expect(requests).toHaveLength(1);
      expect(requests[0].payload.body).toBe(init.body);
      return new Response('{"received":true}');
    }));
    await auditScope(f.scope, () => auditOperation("example", { candidateId: "c1" }, async () =>
      (await auditedFetch("https://fixture.invalid/chat?secret=not-captured", { method: "POST", body, headers: { authorization: "Bearer secret" } })).json()));
    const report = await exportAuditBundle({ directory: f.directory, out: f.out, chapter: 7 });
    expect(report.coverage).toBe("recorded");
    expect(report.integrity).toBe("verified");
    expect(report.requests).toHaveLength(1);
    await rename(f.directory, join(f.root, "original-unavailable"));
    const request = await reconstructAuditRequest(f.out, report.requests[0]!.id);
    expect(request.body).toBe(body);
    expect(request.endpoint).toBe("https://fixture.invalid/chat");
    expect((await verifyAuditBundle(f.out)).coverage).toBe("recorded");
    expect((await stat(f.out)).mode & 0o777).toBe(0o700);
    const manifest = JSON.parse(await readFile(join(f.out, "manifest.json"), "utf8"));
    expect((await stat(join(f.out, "blobs", manifest.blobs[0]))).mode & 0o777).toBe(0o600);
  });

  it.each(["ollama", "vercel-ai-gateway"] as const)("%s capture leaves model requests and decisions byte-identical", async (provider) => {
    const f = await fixture();
    const fetch = vi.fn(async () => provider === "ollama" ? answer() : new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: '{"done":true}' }, finish_reason: "stop" }] })));
    vi.stubGlobal("fetch", fetch);
    const settings = { ...config, LLM_CHAT_PROVIDER: provider };
    const previous = await auditScope({ enabled: false }, () => ask(settings));
    const recorded = await auditScope(f.scope, () => ask(settings));
    expect(recorded).toEqual(previous);
    const calls = fetch.mock.calls as unknown as Array<[unknown, RequestInit]>;
    expect(calls[1]![0]).toEqual(calls[0]![0]);
    expect({ ...calls[1]![1], signal: undefined }).toEqual({ ...calls[0]![1], signal: undefined });
    const report = await exportAuditBundle({ directory: f.directory, out: f.out });
    expect(report.coverage).toBe("recorded");
    const request = await reconstructAuditRequest(f.out, report.requests[0]!.id);
    expect(request.body).not.toContain(config.AI_GATEWAY_API_KEY);
    expect(request.body).toBe((fetch.mock.calls[1] as unknown as [unknown, RequestInit])[1].body);
  });

  it("retains invalid JSON and separates a paid response from parsing failure", async () => {
    const f = await fixture();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{broken response")));
    await expect(auditScope(f.scope, () => ask())).rejects.toThrow("RESPONSE_INVALID");
    const records = await events(f.directory);
    expect(records.some((r) => r.type === "operation_failed")).toBe(true);
    const raw = records.find((r) => r.type === "response")!.payload.raw;
    expect(await readFile(join(f.directory, "blobs", raw.hash), "utf8")).toBe("{broken response");
    expect((await exportAuditBundle({ directory: f.directory, out: f.out })).coverage).toBe("recorded");
  });

  it("records HTTP failures, network failures and all retry attempts", async () => {
    const f = await fixture();
    const fetch = vi.fn().mockRejectedValueOnce(new Error("fixture offline"))
      .mockResolvedValueOnce(new Response("provider failure", { status: 503 }))
      .mockImplementationOnce(answer);
    vi.stubGlobal("fetch", fetch);
    await auditScope(f.scope, () => structuredChat(config, schema, [{ role: "user", content: "private" }], { maxRetries: 3, maxRepairs: 0 }));
    const records = await events(f.directory);
    expect(records.filter((r) => r.type === "request")).toHaveLength(3);
    expect(records.filter((r) => r.type === "operation_failed")).toHaveLength(2);
    expect(records.filter((r) => r.type === "operation_succeeded")).toHaveLength(1);
    const report = await exportAuditBundle({ directory: f.directory, out: f.out });
    expect(report.coverage).toBe("recorded");
    const requests = await Promise.all(report.requests.map((r) => reconstructAuditRequest(f.out, r.id)));
    expect(requests.map((r) => JSON.parse(r.body).options.seed).sort()).toEqual([42, 43, 44]);
  });

  it("keeps incremental work and final tool results even when the chapter fails", async () => {
    const f = await fixture();
    let call = 0;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: { role: "assistant", tool_calls: [{ function: { name: "source", arguments: { id: `b${7 + call++}` } } }] } }))));
    await expect(auditScope(f.scope, () => auditOperation("chapter", {}, async () => {
      completedCoverageWorkItem({ windowIndex: 0, protocol: "semantic_validation", targetBlockIds: ["b7"], contextBlockIds: [], request: { ids: ["c1"] }, output: { decision: "accepted" }, cacheHit: false, candidateCount: 1, acceptedCount: 1 });
      await structuredAgentChat(config, schema, [{ role: "user", content: "Inspect source" }], [{ type: "function", function: { name: "source", parameters: { type: "object" } } }], async () => ({ text: "Exact source." }), { maxTurns: 4, finalReadiness: () => ({ ready: false, feedback: "Not complete" }) });
    }))).rejects.toThrow("TURN_BUDGET_EXHAUSTED");
    const records = await events(f.directory);
    expect(records.some((r) => r.type === "coverage_work_completed")).toBe(true);
    expect(records.some((r) => r.type === "agent_event" && r.payload.phase === "tool_result" && r.payload.result.text === "Exact source.")).toBe(true);
    expect(records.some((r) => r.type === "operation_failed")).toBe(true);
  });

  it("links warm cache results to the original generation across sessions", async () => {
    const f = await fixture();
    vi.stubGlobal("fetch", vi.fn(answer));
    const cache = pathToFileURL(`${join(f.root, "cache")}/`);
    const call = () => cachedJsonArtifact({ directory: cache, key: { z: "ordered first", a: 1 }, schema, generate: () => ask() });
    await auditScope(f.scope, call);
    const second = randomUUID();
    expect((await auditScope({ ...f.scope, sessionId: second }, call)).cacheHit).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    const report = await exportAuditBundle({ directory: f.directory, out: f.out, sessionId: second });
    expect(report.sessions).toBe(2);
    expect(report.requests).toHaveLength(1);
    expect(report.coverage).toBe("recorded");
    await rename(f.directory, join(f.root, "archive-offline"));
    await rename(join(f.root, "cache"), join(f.root, "cache-offline"));
    expect((await reconstructAuditRequest(f.out, report.requests[0]!.id)).body).toContain("private source passage");
  });

  it("does not invent origins for legacy caches or stale sidecars", async () => {
    const f = await fixture();
    const cache = pathToFileURL(`${join(f.root, "cache")}/`);
    const call = () => cachedJsonArtifact({ directory: cache, key: { version: 1 }, schema, generate: async () => ({ done: true }) });
    await auditScope({ enabled: false }, call);
    await auditScope(f.scope, call);
    const report = await exportAuditBundle({ directory: f.directory, out: f.out });
    expect(report.coverage).toBe("incomplete");
    expect(report.gaps.some((gap) => gap.startsWith("cache_origin_unavailable:"))).toBe(true);
    expect(report.requests).toHaveLength(0);
  });

  it("reports unfinished operations rather than assuming success", async () => {
    const f = await fixture();
    await auditScope(f.scope, async () => { auditRecord("operation_start", { operation: "interrupted" }); });
    const report = await exportAuditBundle({ directory: f.directory, out: f.out });
    expect(report.coverage).toBe("incomplete");
    expect(report.gaps.some((gap) => gap.startsWith("operation_unfinished:"))).toBe(true);
  });

  it("detects corruption and refuses to reconstruct altered request bytes", async () => {
    const f = await fixture();
    vi.stubGlobal("fetch", vi.fn(answer));
    await auditScope(f.scope, () => ask());
    const report = await exportAuditBundle({ directory: f.directory, out: f.out });
    const request = (await events(f.directory)).find((r) => r.type === "request")!;
    await writeFile(join(f.out, "blobs", request.payload ? (JSON.parse(await readFile(join(f.directory, "sessions", f.scope.sessionId, "records", `${request.id}.json`), "utf8"))).payload.hash : ""), "tampered");
    expect((await verifyAuditBundle(f.out)).integrity).toBe("invalid");
    await expect(reconstructAuditRequest(f.out, report.requests[0]!.id)).rejects.toThrow("CORRUPT");
  });

  it("keeps concurrent chapter attribution separate", async () => {
    const f = await fixture();
    vi.stubGlobal("fetch", vi.fn(answer));
    await Promise.all([7, 8].map((chapter) => auditScope({ ...f.scope, context: { chapter } }, () => ask())));
    const report = await exportAuditBundle({ directory: f.directory, out: f.out, chapter: 7 });
    expect(report.requests).toHaveLength(1);
    expect(report.requests[0]!.context.chapter).toBe(7);
  });

  it("includes completion records for command ancestors without exporting other chapters", async () => {
    const f = await fixture();
    vi.stubGlobal("fetch", vi.fn(answer));
    await auditScope({ ...f.scope, context: { book: "fixture" } }, () => auditOperation("command", {}, async () => {
      await auditScope({ context: { chapter: 7 } }, () => ask());
      await auditScope({ context: { chapter: 8 } }, () => ask());
    }));
    const report = await exportAuditBundle({ directory: f.directory, out: f.out, chapter: 7 });
    expect(report.coverage).toBe("recorded");
    expect(report.requests).toHaveLength(1);
  });

  it("retains interrupted stream prefixes without turning them into complete responses", async () => {
    const f = await fixture();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"partial":'));
        setTimeout(() => controller.error(new Error("stream disconnected")), 10);
      },
    }))));
    await expect(auditScope(f.scope, () => ask())).rejects.toThrow("RESPONSE_INVALID");
    const response = (await events(f.directory)).find((r) => r.type === "response")!;
    expect(response.payload.complete).toBe(false);
    expect(await readFile(join(f.directory, "blobs", response.payload.raw.hash), "utf8")).toBe('{"partial":');
    expect((await exportAuditBundle({ directory: f.directory, out: f.out })).gaps).toContain(`response_incomplete:${response.payload.requestId}`);
  });

  it("marks a changed cache file's stale origin as unavailable", async () => {
    const f = await fixture();
    const cachePath = join(f.root, "cache");
    const key = { version: 1 };
    const call = () => cachedJsonArtifact({ directory: pathToFileURL(`${cachePath}/`), key, schema, generate: async () => ({ done: true }) });
    await auditScope(f.scope, call);
    await writeFile(join(cachePath, `${auditHash(JSON.stringify(key))}.json`), '{"done":false}');
    expect((await auditScope(f.scope, call)).value.done).toBe(false);
    const hit = (await events(f.directory)).find((event) => event.type === "cache_hit")!;
    expect(hit.payload.origin).toBeNull();
  });

  it("preserves partial files left by a hard interruption in the standalone bundle", async () => {
    const f = await fixture();
    const id = auditScope(f.scope, () => auditRecord("request", { method: "POST", endpoint: "http://fixture.invalid/api/chat", body: "{}", bodyHash: auditHash("{}"), bodyCoverage: "exact_utf8" }))!;
    await writeFile(join(f.directory, "sessions", f.scope.sessionId, `${id}.response.partial`), "partial bytes");
    const report = await exportAuditBundle({ directory: f.directory, out: f.out });
    expect(report.gaps).toContain(`request_unfinished:${id}`);
    const manifest = JSON.parse(await readFile(join(f.out, "manifest.json"), "utf8"));
    const attachment = manifest.attachments.find((value: { name: string }) => value.name === `incomplete-response:${id}`);
    const payload = JSON.parse(await readFile(join(f.out, "blobs", attachment.content.hash), "utf8"));
    expect(Buffer.from(payload.base64, "base64").toString()).toBe("partial bytes");
  });

  it("does not fail or retry successful model work when archive storage is unavailable", async () => {
    const f = await fixture();
    await writeFile(f.directory, "not a directory");
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const fetch = vi.fn(answer); vi.stubGlobal("fetch", fetch);
    expect(await auditScope(f.scope, () => ask())).toEqual({ done: true });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining("MODEL_AUDIT_WRITE_FAILED"));
  });

  it("captures SSE bytes while preserving streamed output", async () => {
    const f = await fixture();
    const sse = 'data: {"choices":[{"delta":{"role":"assistant","content":"{\\"done\\":true}"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
    vi.stubGlobal("fetch", vi.fn(async () => new Response(sse, { headers: { "content-type": "text/event-stream" } })));
    expect(await auditScope(f.scope, () => ask({ ...config, LLM_CHAT_PROVIDER: "vercel-ai-gateway", AI_GATEWAY_STREAM: "1" }))).toEqual({ done: true });
    const response = (await events(f.directory)).find((r) => r.type === "response")!;
    expect(await readFile(join(f.directory, "blobs", response.payload.raw.hash), "utf8")).toBe(sse);
    expect(response.payload.complete).toBe(true);
  });

  it("omits credentials from configuration and preserves structured error causes", () => {
    const configuration = auditConfiguration({ ...config, DATABASE_URL: "postgres://secret", RESOLVER_CARD_V2: "1", SUPABASE_SERVICE_ROLE_KEY: "1", SECRET: "0",
      COMPONENT_REVIEW_THINK: "low", IDENTITY_BATCHED_REQUEST: "decided", SOME_API_TOKEN: "abc", WEBHOOK_URL: "hooks", MIXED_VALUE: "Low Value", LONG_VALUE: "a".repeat(30),
      IDENTITY_BATCHED_WINDOWS_MODEL: "invented-model:7b-a1b-q4" });
    expect(configuration.RESOLVER_CARD_V2).toBe("1");
    // A model tag is not a short enum label, so the windows model is listed explicitly (it can differ from the extraction model).
    expect(configuration.IDENTITY_BATCHED_WINDOWS_MODEL).toBe("invented-model:7b-a1b-q4");
    expect(configuration.COMPONENT_REVIEW_THINK).toBe("low");
    expect(configuration.IDENTITY_BATCHED_REQUEST).toBe("decided");
    for (const key of ["SOME_API_TOKEN", "WEBHOOK_URL", "MIXED_VALUE", "LONG_VALUE", "SECRET", "SUPABASE_SERVICE_ROLE_KEY"]) expect(configuration).not.toHaveProperty(key);
    expect(configuration).not.toHaveProperty("AI_GATEWAY_API_KEY");
    expect(configuration).not.toHaveProperty("DATABASE_URL");
    const error = new Error("WRAPPED", { cause: { rows: [{ candidateId: "c1", problem: "private detail" }], headers: { authorization: "secret" } } });
    expect(privateAuditError(error)).toMatchObject({ message: "WRAPPED", cause: { rows: [{ candidateId: "c1", problem: "private detail" }], headers: "[REDACTED]" } });
  });

  it("never overwrites an existing bundle and rejects traversal identifiers", async () => {
    const f = await fixture();
    await mkdir(f.out);
    await expect(exportAuditBundle({ directory: f.directory, out: f.out })).rejects.toThrow();
    await expect(reconstructAuditRequest(f.out, "../../credentials")).rejects.toThrow();
    expect(auditHash("original")).not.toBe(auditHash("changed"));
  });
});
