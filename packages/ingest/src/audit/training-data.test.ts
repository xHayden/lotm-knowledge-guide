import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { auditScope, auditOperation, auditedFetch } from "@lotm/llm/audit";
import { exportAuditBundle } from "@lotm/llm/audit-bundle";
import { auditTrainingData, inspectTrainingResponse, trainingStateHash } from "./training-data";

const temporary: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const directory of temporary.splice(0)) await rm(directory, { recursive: true, force: true });
});

describe("training-data mechanical triage", { timeout: 120_000 }, () => {
  it("does not turn HTTP 200 or a stopped generation into a valid answer", () => {
    expect(inspectTrainingResponse('{"message":{"role":"assistant","content":""}}', 200, true).reasons).toEqual(["empty_assistant_response"]);
    expect(inspectTrainingResponse('{"message":{"role":"assistant","content":"{"},"done_reason":"length"}', 200, true).reasons).toEqual(["output_budget_exhausted"]);
    expect(inspectTrainingResponse('{}', 503, true).representation).toBe("http_error");
  });
  it("records tool calls without claiming argument validity or semantic correctness", () => {
    const result = inspectTrainingResponse(JSON.stringify({ message: { role: "assistant", tool_calls: [{ bad: true }] } }), 200, true);
    expect(result.representation).toBe("tool_calls");
    expect(result).not.toHaveProperty("valid");
    expect(result).not.toHaveProperty("trainingEligibility");
  });
  it("keeps interrupted, malformed, and unsupported response formats distinct", () => {
    expect(inspectTrainingResponse(undefined, undefined, false).representation).toBe("incomplete");
    expect(inspectTrainingResponse('data: {}', 200, true).representation).toBe("non_json_transport");
    expect(inspectTrainingResponse('{"choices":[]}', 200, true).representation).toBe("unsupported_transport");
  });
  it("recognizes stored chat-completion responses without choosing among multiple alternatives", () => {
    const choice = { message: { role: "assistant", content: null, tool_calls: [{ function: { name: "inspect", arguments: "not valid JSON" } }] }, finish_reason: "length" };
    const raw = JSON.stringify({ choices: [choice], usage: { prompt_tokens: 12, completion_tokens: 34 } });
    expect(inspectTrainingResponse(raw, 200, true)).toMatchObject({ transport: "chat_completions", representation: "tool_calls",
      reasons: ["output_budget_exhausted"], inputTokens: 12, outputTokens: 34, toolCallCount: 1 });
    expect(inspectTrainingResponse(JSON.stringify({ choices: [choice, choice] }), 200, true).representation).toBe("unsupported_transport");
    expect(inspectTrainingResponse(JSON.stringify({ choices: [{ message: { role: "assistant", content: null } }] }), 200, true).representation).toBe("empty");
    const enriched = JSON.stringify({ choices: [{ ...choice, message: { ...choice.message, provider_metadata: { model: "hidden_from_target" }, reasoning_details: ["auxiliary"] } }] });
    expect(inspectTrainingResponse(enriched, 200, true).assistantHash).toBe(inspectTrainingResponse(raw, 200, true).assistantHash);
    expect(inspectTrainingResponse(enriched, 200, true).hasThinking).toBe(true);
  });
  it("hashes equal tool-call answers equally whatever random call id the server minted", () => {
    const ollama = (id: string, args: object) => JSON.stringify({ message: { role: "assistant", content: "",
      tool_calls: [{ id, function: { index: 0, name: "inspect_source", arguments: args } }] }, done_reason: "stop" });
    const first = inspectTrainingResponse(ollama("call_ab12cd34", { block: 3 }), 200, true).assistantHash;
    expect(inspectTrainingResponse(ollama("call_zz98yy76", { block: 3 }), 200, true).assistantHash).toBe(first);
    expect(inspectTrainingResponse(ollama("call_ab12cd34", { block: 4 }), 200, true).assistantHash).not.toBe(first);
    const gateway = (id: string, name: string) => JSON.stringify({ choices: [{ finish_reason: "tool_calls", message: { role: "assistant",
      content: null, tool_calls: [{ id, type: "function", function: { name, arguments: "{}" } }] } }] });
    const gatewayHash = inspectTrainingResponse(gateway("call_0123456789abcdefghijklmn", "inspect"), 200, true).assistantHash;
    expect(inspectTrainingResponse(gateway("call_nmlkjihgfedcba9876543210", "inspect"), 200, true).assistantHash).toBe(gatewayHash);
    expect(inspectTrainingResponse(gateway("call_0123456789abcdefghijklmn", "search"), 200, true).assistantHash).not.toBe(gatewayHash);
  });
  it("groups model/seed retries but retains exact prompt, tool, and key ordering", () => {
    const base = { model: "one", messages: [{ role: "user", content: "source" }], tools: [{ a: 1, b: 2 }], options: { seed: 42 } };
    const fingerprint = trainingStateHash(JSON.stringify(base));
    expect(trainingStateHash(JSON.stringify({ ...base, model: "two", options: { seed: 43 } }))).toBe(fingerprint);
    expect(trainingStateHash(JSON.stringify({ ...base, tools: [{ b: 2, a: 1 }] }))).not.toBe(fingerprint);
    expect(trainingStateHash(JSON.stringify({ ...base, messages: [{ role: "user", content: "other" }] }))).not.toBe(fingerprint);
    expect(trainingStateHash(JSON.stringify({ ...base, response_format: { type: "json_object" } }))).not.toBe(fingerprint);
    expect(trainingStateHash(JSON.stringify({ ...base, tool_choice: "none" }))).not.toBe(fingerprint);
    expect(trainingStateHash('{"input":"embedding"}')).toBeNull();
  });
  it("inventories a failed operation without promoting its parseable output to gold", async () => {
    const root = await mkdtemp(join(tmpdir(), "lotm-training-audit-")); temporary.push(root);
    const directory = join(root, "archive"), out = join(root, "bundle");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: { role: "assistant", content: '{"choice":"wrong"}' } }))));
    await expect(auditScope({ directory, enabled: true, sessionId: randomUUID(), context: { chapter: 3, book: "fixture" } },
      () => auditOperation("identity_review", {}, async () => {
        await (await auditedFetch("http://fixture.invalid/api/chat", { method: "POST", body: JSON.stringify({ model: "fixture", messages: [{ role: "user", content: "source" }] }) })).text();
        throw new Error("REJECTED_BY_CONTROLLER");
      }))).rejects.toThrow("REJECTED_BY_CONTROLLER");
    await exportAuditBundle({ directory, out });
    const report = await auditTrainingData(out);
    expect(report.summary.chatCandidates).toBe(1);
    expect(report.summary.approvedTrainingExamples).toBe(0);
    expect(report.candidates[0]).toMatchObject({ operation: "identity_review", operationOutcome: "operation_failed", representation: "text", semanticReview: "unreviewed", trainingEligibility: "not_approved", split: "unassigned" });
    expect(fetch).toHaveBeenCalledTimes(1); // Inventory makes no new model calls.
    const manifest = JSON.parse(await readFile(join(out, "manifest.json"), "utf8"));
    await writeFile(join(out, "blobs", manifest.records[0].content.hash), "tampered");
    await expect(auditTrainingData(out)).rejects.toThrow("CORRUPT");
  });
  it("does not count a model-call memo's served copy as a new sample", async () => {
    const root = await mkdtemp(join(tmpdir(), "lotm-training-audit-")); temporary.push(root);
    const directory = join(root, "archive"), out = join(root, "bundle");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: { role: "assistant", content: '{"choice":"same"}' } }))));
    const body = JSON.stringify({ model: "fixture", messages: [{ role: "user", content: "invented source" }] });
    await auditScope({ directory, enabled: true, sessionId: randomUUID(), context: { chapter: 3, book: "fixture" } },
      () => auditOperation("identity_review", {}, async () => {
        await (await auditedFetch("http://fixture.invalid/api/chat", { method: "POST", body }, { memo: { served: false } })).text();
        await (await auditedFetch("http://fixture.invalid/api/chat", { method: "POST", body }, { memo: { served: true } })).text();
      }));
    await exportAuditBundle({ directory, out });
    const report = await auditTrainingData(out);
    expect(report.summary).toMatchObject({ transportRequests: 2, memoServedRequests: 1, chatCandidates: 1 });
  });
});
