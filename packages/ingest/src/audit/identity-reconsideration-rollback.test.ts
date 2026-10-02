import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { reconstructAuditRequest, verifyAuditBundle } from "@lotm/llm/audit-bundle";
import type { IngestionConfig } from "../config";
import type { Historian } from "../pipeline/historian";
import { reviewIdentityComparisons } from "../pipeline/identity-review-comparisons";
import type { ChapterAssignmentReviewItem } from "../pipeline/identity-review";
import { structuredAgentChat } from "../pipeline/ollama";
import { reconstructAcceptedPrefix, type FrozenIdentityFixture } from "./identity-reconsideration-prefix";

vi.mock("../pipeline/ollama", async (original) => ({
  ...(await original<typeof import("../pipeline/ollama")>()),
  structuredAgentChat: vi.fn(),
}));
const root = fileURLToPath(new URL("../../../../.data/identity-reconsideration-20260930/", import.meta.url));
const fixturePath = `${root}ch19-fixture-v3/fixture.json`;
const bundlePath = `${root}ch19-archived-trail`;
const archived = existsSync(fixturePath) && existsSync(`${bundlePath}/manifest.json`);
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

function withContract(system: string, schema: z.ZodType) {
  return [system, [
    "FINAL RESPONSE CONTRACT:",
    "When no more tools are needed, return only one JSON object that exactly matches this JSON Schema. Do not rename keys, omit required fields, add prose, or use Markdown fences.",
    JSON.stringify(z.toJSONSchema(schema)),
  ].join("\n")].join("\n\n");
}

describe.skipIf(!archived)("archived old-arm comparison wire", () => {
  it("reproduces the archived rollback requests and four-attempt controller failure offline", async () => {
    const verification = await verifyAuditBundle(bundlePath);
    expect(verification).toMatchObject({ integrity: "verified", coverage: "recorded", gaps: [] });
    const fixture = JSON.parse(await readFile(fixturePath, "utf8")) as FrozenIdentityFixture & {
      parentInput: FrozenIdentityFixture["parentInput"] & { draftDecisions: any[] };
    };
    const prefix = reconstructAcceptedPrefix(fixture);
    const oldWire = await Promise.all(fixture.turns.map(async (turn) =>
      (await reconstructAuditRequest(bundlePath, (turn as any).initialWire.id)).body));
    const oldBodies = oldWire.map((body) => JSON.parse(body));
    // The parent cache input stores the full chapter catalog but omits these
    // original links. Restore them only from each exact model-visible packet.
    for (const [index, item] of prefix.items.entries()) {
      const currentTargets = prefix.items.filter((candidate) => candidate !== item).map((candidate) => [
        candidate.handle, {
          kind: "current_referent", handle: candidate.handle, referentHandle: candidate.handle,
          name: candidate.assignment.entity.preferredName,
          nameKind: candidate.assignment.entity.nameKind ?? "provisional",
          objectKind: candidate.assignment.entity.kind,
        },
      ] as const);
      item.targets = new Map([...currentTargets, ...item.targets] as any) as ChapterAssignmentReviewItem["targets"];
      if (index > 32) continue; // Future original prior receipt handles were never recorded.
      const packet = JSON.parse(oldBodies[index].messages[1].content);
      const own = fixture.turns[index]!.input.candidateBindings;
      const originalHandle = (shown: string) => {
        const binding = own.find((candidate) => candidate.candidateHandle === shown);
        if (!binding?.priorCardSource || binding.priorCardSource.referentHandle !== item.handle)
          throw new Error(`IDENTITY_ROLLBACK_DISTINCTION_RECEIPT_UNAVAILABLE:${item.handle}`);
        return binding.priorCardSource.candidateHandle;
      };
      item.assignment.reviewedDistinctions = (packet.priorReviewedDistinctions?.pairs ?? []).map((pair: any) => ({
        leftCandidateHandle: originalHandle(pair.leftCandidate),
        rightCandidateHandle: originalHandle(pair.rightCandidate),
        chapter: pair.chapter, recordId: pair.recordId, status: pair.status,
      }));
    }
    const config = {
      LLM_CHAT_PROVIDER: "vercel-ai-gateway", AI_GATEWAY_MODEL: "openai/gpt-6-luna",
      AI_GATEWAY_REASONING_EFFORT: "none", AI_GATEWAY_API_KEY: "offline-capture-only",
      IDENTITY_REVIEW_COMPARISONS: "1", SEMANTIC_REVIEW_FAIL_CLOSED: "1",
      IDENTITY_REVIEW_RECONSIDERATION: "0", IDENTITY_REVIEW_DESIGNATION_SCOPE: "0",
      IDENTITY_REVIEW_REFERENT_SCOPE: "0",
      IDENTITY_REVIEW_EXACT_WORD_COMPARISONS: "1", IDENTITY_REVIEW_COMPACT_DIFFERENCES: "1",
      IDENTITY_REVIEW_TOOL_SCOPES: "1", IDENTITY_REVIEW_PERSISTENT_CONTEXT: "1",
      CONTENT_FINAL_PHASE_RESERVE: "1",
    } as unknown as IngestionConfig;
    const historian = {
      resolutionCandidateEntityId: (setId: string, handle: string) => `${setId}:${handle}`,
      reviewedIdentityContextForCandidate: () => null,
      call: async () => ({}),
    } as unknown as Historian;
    const captures: Array<{ turn: string; systemHash: string; userHash: string;
      toolsHash: string; oldSystemHash: string; oldUserHash: string; oldToolsHash: string;
      systemEqual: boolean; userEqual: boolean; toolsEqual: boolean }> = [];
    let capturedHttpBody: string | null = null;
    vi.stubGlobal("fetch", vi.fn(async (_url: URL | RequestInfo, init?: RequestInit) => {
      capturedHttpBody = String(init?.body ?? "");
      throw new Error("IDENTITY_OFFLINE_FETCH_INTERCEPTED");
    }));
    let turnIndex = 0;
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, tools, execute, options = {}) => {
      const index = turnIndex++;
      const current = fixture.turns[index];
      if (!current) throw new Error("IDENTITY_ROLLBACK_EXTRA_TURN");
      const old = oldBodies[index];
      const system = withContract(messages[0]!.content!, schema);
      const user = messages[1]!.content!;
      const actualTools = JSON.stringify(tools);
      const oldTools = JSON.stringify(old.tools);
      captures.push({
        turn: current.handle,
        systemHash: hash(system), userHash: hash(user), toolsHash: hash(actualTools),
        oldSystemHash: hash(old.messages[0].content), oldUserHash: hash(old.messages[1].content),
        oldToolsHash: hash(oldTools),
        systemEqual: system === old.messages[0].content,
        userEqual: user === old.messages[1].content,
        toolsEqual: actualTools === oldTools,
      });
      if (index === 32) {
        const actual = await vi.importActual<typeof import("../pipeline/ollama")>("../pipeline/ollama");
        try { return await actual.structuredAgentChat(_config, schema, messages, tools, execute, options); }
        catch (error) {
          if (!capturedHttpBody) throw error;
          throw new Error("IDENTITY_OFFLINE_R32_HTTP_CAPTURED");
        }
      }
      const output = current.output!;
      for (const event of (output as any).trace) {
        if (event.phase === "tool_result") await execute(event.toolName, event.arguments);
      }
      options.onTrace?.({ phase: "assistant", turn: 1, content: JSON.stringify(output.result),
        doneReason: "stop", toolCalls: [], toolsEnabled: true });
      const readiness = options.finalReadiness?.();
      if (readiness && !readiness.ready)
        throw new Error(`IDENTITY_ROLLBACK_PREFIX_READINESS:${current.handle}:${readiness.progressKey ?? "unknown"}`);
      return schema.parse(output.result);
    });
    let outcome: string;
    try {
      await reviewIdentityComparisons({ config, chapter: 19, items: prefix.items,
        blocks: prefix.blocks, draftDecisions: fixture.parentInput.draftDecisions,
        historian, priorObjectHandle: (target) => target.handle });
      outcome = "completed";
    } catch (error) {
      outcome = error instanceof Error ? error.message : String(error);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(captures).toHaveLength(33);
    expect(captures.every((entry) => entry.systemEqual && entry.userEqual && entry.toolsEqual)).toBe(true);
    expect(outcome).toBe("IDENTITY_OFFLINE_R32_HTTP_CAPTURED");
    expect(capturedHttpBody).toBe(oldWire[32]);
    if (process.env.IDENTITY_RECONSIDERATION_WIRE_METRICS === "1")
      process.stdout.write(`${JSON.stringify({ outcome, capturedTurns: captures.length,
        firstMismatch: captures.find((entry) => !entry.systemEqual || !entry.userEqual || !entry.toolsEqual),
        r32ExactHttpEqual: capturedHttpBody === oldWire[32],
        r32ExactHttpBytes: Buffer.byteLength(capturedHttpBody ?? ""),
        r32ExactHttpHash: hash(capturedHttpBody ?? ""), last: captures.at(-1) })}\n`);

    // Replay the archived r32 transport and complete tool-result sequence
    // through the current, flag-off controller. All fetches are intercepted;
    // prior DB tools return only their recorded result, while source/candidate
    // tools execute against frozen blocks to update controller inspection state.
    const manifest = JSON.parse(await readFile(`${bundlePath}/manifest.json`, "utf8"));
    const blob = async (ref: { hash: string }) => JSON.parse(await readFile(`${bundlePath}/blobs/${ref.hash}`, "utf8"));
    const records = await Promise.all(manifest.records.map(async (entry: any) => ({
      record: await blob(entry.content),
    })));
    const payloads = await Promise.all(records.map(async ({ record }) => ({
      record, payload: await blob(record.payload),
    })));
    const responseByRequest = new Map(payloads.filter(({ record }) => record.type === "response")
      .map(({ payload }) => [payload.requestId, payload]));
    const attempts = (fixture as any).r32AttemptIds as string[];
    const requestsByAttempt = attempts.map((attemptId) => payloads
      .filter(({ record }) => record.parentId === attemptId && record.type === "request")
      .sort((a, b) => a.record.sequence - b.record.sequence));
    const toolsByAttempt = attempts.map((attemptId) => payloads
      .filter(({ record, payload }) => record.parentId === attemptId &&
        record.type === "agent_event" && payload.phase === "tool_result")
      .sort((a, b) => a.record.sequence - b.record.sequence));
    const oldRequestCount = requestsByAttempt.reduce((sum, requests) => sum + requests.length, 0);
    let replayAttempt = -1;
    const requestIndexes = attempts.map(() => 0);
    const toolIndexes = attempts.map(() => 0);
    const mismatches: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: URL | RequestInfo, init?: RequestInit) => {
      const expected = requestsByAttempt[replayAttempt]?.[requestIndexes[replayAttempt]++];
      if (!expected) { mismatches.push("extra_request"); throw new Error("IDENTITY_OFFLINE_EXTRA_REQUEST"); }
      if (String(init?.body ?? "") !== expected.payload.body) {
        mismatches.push(`wire:${expected.record.id}`);
        throw new Error("IDENTITY_OFFLINE_WIRE_MISMATCH");
      }
      const response = responseByRequest.get(expected.record.id);
      if (!response?.raw) { mismatches.push(`response_missing:${expected.record.id}`); throw new Error("IDENTITY_OFFLINE_RESPONSE_MISSING"); }
      const raw = await readFile(`${bundlePath}/blobs/${response.raw.hash}`);
      return new Response(raw, { status: response.status,
        statusText: response.statusText, headers: { "content-type": "application/json" } });
    }));
    turnIndex = 0;
    const originalWrite = process.stdout.write.bind(process.stdout);
    const privateTraceLog = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string | Uint8Array, ...args: unknown[]) => {
      // Production correctly retains complete failed-agent traces; this test
      // must not echo copyrighted source from that trace into CI output.
      if (String(chunk).startsWith('{"stage":"chapter_identity_review_attempt_failed"')) return true;
      return (originalWrite as any)(chunk, ...args);
    }) as typeof process.stdout.write);
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, tools, execute, options = {}) => {
      if (turnIndex < 32) {
        const current = fixture.turns[turnIndex++]!;
        for (const event of (current.output as any).trace)
          if (event.phase === "tool_result") await execute(event.toolName, event.arguments);
        options.onTrace?.({ phase: "assistant", turn: 1, content: JSON.stringify(current.output!.result),
          doneReason: "stop", toolCalls: [], toolsEnabled: true });
        const readiness = options.finalReadiness?.();
        if (readiness && !readiness.ready) throw new Error("IDENTITY_OFFLINE_PREFIX_READINESS_CHANGED");
        return schema.parse(current.output!.result);
      }
      replayAttempt++;
      const actual = await vi.importActual<typeof import("../pipeline/ollama")>("../pipeline/ollama");
      const replayTool = async (name: string, args: unknown) => {
        const expected = toolsByAttempt[replayAttempt]?.[toolIndexes[replayAttempt]++];
        if (!expected || expected.payload.toolName !== name ||
          JSON.stringify(expected.payload.arguments) !== JSON.stringify(args)) {
          mismatches.push(`tool:${replayAttempt}:${name}`);
          throw new Error("IDENTITY_OFFLINE_TOOL_MISMATCH");
        }
        if (name === "inspect_prior_target") return expected.payload.result;
        const result = await execute(name, args);
        if (JSON.stringify(result) !== JSON.stringify(expected.payload.result))
          mismatches.push(`tool_result:${replayAttempt}:${name}`);
        return expected.payload.result;
      };
      return actual.structuredAgentChat(_config, schema, messages, tools, replayTool, options);
    });
    let replayOutcome = "completed";
    try {
      await reviewIdentityComparisons({ config, chapter: 19, items: prefix.items,
        blocks: prefix.blocks, draftDecisions: fixture.parentInput.draftDecisions,
        historian, priorObjectHandle: (target) => target.handle });
    } catch (error) {
      replayOutcome = error instanceof Error ? error.message : String(error);
    } finally {
      vi.unstubAllGlobals();
      privateTraceLog.mockRestore();
    }
    if (process.env.IDENTITY_RECONSIDERATION_WIRE_METRICS === "1")
      process.stdout.write(`${JSON.stringify({ replayOutcome, replayAttempts: replayAttempt + 1,
        requests: requestIndexes.reduce((sum, count) => sum + count, 0), archivedRequests: oldRequestCount,
        tools: toolIndexes.reduce((sum, count) => sum + count, 0),
        archivedTools: toolsByAttempt.reduce((sum, events) => sum + events.length, 0),
        mismatches })}\n`);
    expect(mismatches).toEqual([]);
    expect(replayAttempt + 1).toBe(4);
    expect(requestIndexes).toEqual(requestsByAttempt.map((requests) => requests.length));
    expect(toolIndexes).toEqual(toolsByAttempt.map((events) => events.length));
    expect(replayOutcome).toBe("OLLAMA_AGENT_REQUIRED_WORK_STALLED");
  });
});
