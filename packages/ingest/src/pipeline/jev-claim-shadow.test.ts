import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { APICallError, InvalidResponseDataError } from "ai";
import { buildJevClaimShadowRequest, evaluateJevClaimShadow, jevShadowRequestBytes,
  planJevClaimShadow, runJevClaimShadow, type JevShadowClaim } from "./jev-claim-shadow";

const temporary: string[] = [];
const directory = async () => {
  const path = await mkdtemp(join(tmpdir(), "jev-shadow-test-"));
  temporary.push(path);
  return pathToFileURL(`${path}/`);
};
afterEach(async () => { await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true }))); });
const config = { BOOK_SLUG: "test", AI_GATEWAY_API_KEY: "secret-test-key", JEV_CLAIM_SHADOW: "1" as const,
  JEV_SHADOW_THROUGH_CHAPTER: 290 };
const claim: JevShadowClaim = { candidateId: "diagnostic-wrong-subject", componentHandle: "component:a",
  manifest: { candidateIndex: 42, candidateKind: "observation", subject: { name: "Oren", kind: "person" },
    readerText: "Mara paid eight coins.", targetBlockId: "b1" }, evidenceQuote: "Mara paid eight coins.",
  sourceBlocks: [{ blockId: "b1", kind: "paragraph", text: "Mara paid eight coins." }], priorContext: [] };
const response = (request: ReturnType<typeof buildJevClaimShadowRequest>) => ({
  answers: Object.fromEntries(Object.entries(request.questions).map(([key, q]) => [key, {
    type: "choice", choice: q.type === "choice" ? Object.keys(q.criteria)[0] : "invalid",
  }])), usage: { inputTokens: 100, outputTokens: 10, totalTokens: 110 }, providerMetadata: { typesafe: { confidence: { c0_ownership: 0.6 } } },
  response: { modelId: "typesafe-ai/jev", timestamp: new Date(), body: undefined }, warnings: [], rounding: undefined,
}) as Awaited<ReturnType<typeof evaluateJevClaimShadow>>;

describe("Jev claim shadow", () => {
  it("shares exact source, replaces diagnostic IDs with opaque indexes, and leaves verdicts out", () => {
    const request = buildJevClaimShadowRequest(62, [claim, { ...claim, candidateId: "control" }]);
    const state = JSON.parse(request.state);
    expect(state.sourceBlocks).toEqual(claim.sourceBlocks);
    expect(state.candidates.map((c: { candidateIndex: string }) => c.candidateIndex)).toEqual(["c0", "c1"]);
    expect(request.state).not.toContain(claim.candidateId);
    expect(request.state).not.toContain(claim.componentHandle);
    expect(Object.keys(request.questions)).toHaveLength(8);
  });

  it("does not truncate oversized evidence or merge conflicting source blocks", () => {
    const oversized = { ...claim, candidateId: "large", sourceBlocks: [{ ...claim.sourceBlocks[0]!, blockId: "b2", text: "x".repeat(60_000) }] };
    const plan = planJevClaimShadow(62, [claim, oversized, claim]);
    expect(plan.oversized).toEqual(["large"]);
    expect(plan.batches.flat()).toEqual([claim, claim]);
    expect(plan.batches.every((packet) => packet.length === 1)).toBe(true);
    expect(() => buildJevClaimShadowRequest(62, [claim, { ...oversized, sourceBlocks: [{ ...oversized.sourceBlocks[0]!, blockId: "b1" }] }])).toThrow("SOURCE_CONFLICT");
  });

  it("keeps each candidate's context scope even when batching shares storage", () => {
    const a = { ...claim, priorContext: [{ name: "Mara", facts: [] }] };
    const b = { ...claim, candidateId: "b", priorContext: [{ name: "Oren", facts: [] }],
      sourceBlocks: [{ blockId: "b2", kind: "paragraph", text: "Oren left." }] };
    const packet = JSON.parse(buildJevClaimShadowRequest(62, [a, b, a]).state);
    expect(packet.priorContext).toHaveLength(2);
    expect(packet.candidates.map((c: { suppliedPriorContextIndexes: number[] }) => c.suppliedPriorContextIndexes)).toEqual([[0], [1], [0]]);
    expect(packet.candidates.map((c: { suppliedBlockIds: string[] }) => c.suppliedBlockIds)).toEqual([["b1"], ["b2"], ["b1"]]);
  });

  it.each([
    { ...config, JEV_CLAIM_SHADOW: undefined },
    { ...config, AI_GATEWAY_API_KEY: undefined },
    { ...config, JEV_SHADOW_THROUGH_CHAPTER: undefined },
    { ...config, JEV_SHADOW_THROUGH_CHAPTER: 61 },
  ])("does no remote work without opt-in, key and prefix permission", async (cfg) => {
    const evaluate = vi.fn();
    const result = await runJevClaimShadow({ config: cfg, chapter: 62, claims: [claim] }, { evaluate });
    expect(result.status).toBe("skipped");
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("records typed suggestions privately, caches exact packets, and invalidates changed evidence", async () => {
    const root = await directory();
    const evaluate = vi.fn(async (request) => response(request));
    const run = (claims = [claim]) => runJevClaimShadow({ config, chapter: 62, claims }, { directory: root, evaluate });
    const first = await run();
    expect(first.status).toBe("recorded");
    if (first.status !== "recorded") throw new Error("Expected receipts");
    expect(first.receipts[0]).toMatchObject({ status: "evaluated", cacheHit: false,
      routes: [{ candidateId: claim.candidateId, proposedRoute: "no_change" }] });
    const summary = await readFile(`${first.directory}/summary.json`, "utf8");
    expect(summary).not.toContain(config.AI_GATEWAY_API_KEY);
    expect(summary).toContain('"confidence"');
    expect((await stat(`${first.directory}/summary.json`)).mode & 0o777).toBe(0o600);
    const second = await run();
    expect(second).toMatchObject({ status: "recorded", attemptedBytes: 0, receipts: [{ cacheHit: true }] });
    expect(evaluate).toHaveBeenCalledTimes(1);
    await run([{ ...claim, sourceBlocks: [{ ...claim.sourceBlocks[0]!, text: "Mara paid eight coins. Oren watched." }] }]);
    expect(evaluate).toHaveBeenCalledTimes(2);
    // Source/candidate input is not changed by shadow work.
    expect(claim.manifest.subject).toEqual({ name: "Oren", kind: "person" });
  });

  it("counts retry traffic and stops explicitly at the chapter cap", async () => {
    const root = await directory();
    const bytes = jevShadowRequestBytes(buildJevClaimShadowRequest(62, [claim]));
    const evaluate = vi.fn(async () => { throw new DOMException("timed out", "TimeoutError"); });
    const result = await runJevClaimShadow({ config: { ...config, JEV_SHADOW_CHAPTER_REQUEST_BYTES: bytes * 2 },
      chapter: 62, claims: [claim] }, { directory: root, evaluate });
    expect(evaluate).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ status: "recorded", attemptedBytes: bytes * 2, receipts: [{ status: "budget_exhausted" }] });
    if (result.status !== "recorded") throw new Error("Expected receipts");
    expect(await readdir(result.directory)).toContain("intent-0-1.json");
    expect(await readdir(result.directory)).not.toContain("intent-0-2.json");
  });

  it("retries malformed answers three times without ever inventing a semantic verdict or caching failure", async () => {
    const root = await directory();
    const evaluate = vi.fn(async (request) => ({ ...response(request), answers: {} }));
    const result = await runJevClaimShadow({ config, chapter: 62, claims: [claim] }, { directory: root, evaluate });
    expect(evaluate).toHaveBeenCalledTimes(4);
    expect(result).toMatchObject({ status: "recorded", receipts: [{ status: "failed" }] });
    if (result.status !== "recorded") throw new Error("Expected receipts");
    expect(await readdir(result.directory)).toContain("response-0-3.json");
    expect(await readdir(root)).not.toContain("cache");
  });

  it("does not retry authentication failures and scrubs errors", async () => {
    const root = await directory();
    const evaluate = vi.fn(async () => { throw new APICallError({ message: `rejected ${config.AI_GATEWAY_API_KEY}`,
      url: "https://example.invalid", requestBodyValues: {}, statusCode: 401, isRetryable: false }); });
    const result = await runJevClaimShadow({ config, chapter: 62, claims: [claim] }, { directory: root, evaluate });
    expect(evaluate).toHaveBeenCalledTimes(1);
    if (result.status !== "recorded") throw new Error("Expected receipts");
    expect(await readFile(`${result.directory}/error-0-0.json`, "utf8")).not.toContain(config.AI_GATEWAY_API_KEY);
    expect(result.receipts[0]).toMatchObject({ status: "failed" });
  });

  it("retries a Gateway-wrapped 503, not only APICallError", async () => {
    const root = await directory();
    const evaluate = vi.fn(async (request) => response(request));
    evaluate.mockRejectedValueOnce(Object.assign(new Error("Service temporarily unavailable"),
      { name: "GatewayInternalServerError", statusCode: 503, isRetryable: true }));
    const result = await runJevClaimShadow({ config, chapter: 62, claims: [claim] }, { directory: root, evaluate });
    expect(evaluate).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ status: "recorded", receipts: [{ status: "evaluated" }] });
  });

  it("retains SDK-rejected answers and retries the generated protocol failure", async () => {
    const root = await directory();
    const evaluate = vi.fn(async (request) => response(request));
    const invalid = { c0_support: { type: "choice", choice: "supported", probabilities: { supported: 0.1, unsupported: 0.9 } } };
    evaluate.mockRejectedValueOnce(new InvalidResponseDataError({ data: invalid, message: "Choice and highest probability disagree" }));
    const result = await runJevClaimShadow({ config, chapter: 62, claims: [claim] }, { directory: root, evaluate });
    expect(evaluate).toHaveBeenCalledTimes(2);
    if (result.status !== "recorded") throw new Error("Expected receipts");
    expect(JSON.parse(await readFile(`${result.directory}/error-0-0.json`, "utf8"))).toMatchObject({ data: invalid, usageUnknown: true });
    expect(result.receipts[0]).toMatchObject({ status: "evaluated" });
  });

  it("reports storage failure without calling the model or failing the owner", async () => {
    const evaluate = vi.fn();
    const result = await runJevClaimShadow({ config, chapter: 62, claims: [claim] },
      { directory: new URL("file:///dev/null/jev-shadow/"), evaluate });
    expect(result.status).toBe("observer_failed");
    expect(evaluate).not.toHaveBeenCalled();
  });
});
