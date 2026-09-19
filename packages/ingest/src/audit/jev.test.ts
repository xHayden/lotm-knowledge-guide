import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { buildJevControls } from "./jev-controls";
import { buildJevPackets, hashAuditValue, hashAuditValues, pageJevPacket } from "./jev-packets";
import { evaluateJevPacket, jevQuestions, summarizeJevPacket, summarizeJevRun, validateJevAnswers, type JevAttempt } from "./jev";
import type { JevCorpus } from "./jev-corpus";

const packet = buildJevControls()[0]!;
const { evaluateMock } = vi.hoisted(() => ({ evaluateMock: vi.fn() }));
vi.mock("ai", () => ({ createGateway: () => ({ evaluationModel: () => ({}) }), experimental_evaluate: evaluateMock }));
vi.mock("node:timers/promises", () => ({ setTimeout: vi.fn().mockResolvedValue(undefined) }));
const questions = jevQuestions(packet);
const good = Object.fromEntries(Object.keys(questions).map((k) => [k, { type: "choice" as const, choice: k === "witness" ? "r0" : k === "observed_stage" ? "published_ledger" : "supported" }]));

describe("Jev audit protocol and historical reporting", () => {
  it("stream-hashes arrays without changing ordered JSON bytes", () => {
    const values = [packet, { z: 1, a: ["é", null] }, undefined];
    const expected = createHash("sha256").update(JSON.stringify(values)).digest("hex");
    expect(hashAuditValue(values)).toBe(expected);
    expect(hashAuditValues(values.values())).toBe(expected);
  });
  it("pages oversized context without dropping evidence or claiming full coverage", () => {
    const edges = Array.from({ length: 40 }, (_, id) => ({ id, text: "Context ".repeat(40) }));
    const original = { ...packet, context: { connectionsAtBoundary: edges } };
    const pages = pageJevPacket(original, 2500);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.every((p) => Buffer.byteLength(JSON.stringify(p)) <= 2500)).toBe(true);
    expect(pages.flatMap((p) => p.context.connectionsAtBoundary)).toEqual(edges);
    expect(pages.every((p) => p.limitations[0]?.includes("Never certify a missing connection"))).toBe(true);
    expect(pages.every((p) => p.records === original.records)).toBe(true);
    expect(new Set(pages.map((p) => p.id)).size).toBe(pages.length);
    expect(original.context.connectionsAtBoundary).toHaveLength(40);
  });
  it("does not form the Cartesian product of independent context arrays", () => {
    const left = Array.from({ length: 16 }, (_, id) => ({ id, text: "Left ".repeat(40) }));
    const right = Array.from({ length: 16 }, (_, id) => ({ id, text: "Right ".repeat(40) }));
    const pages = pageJevPacket({ ...packet, context: { left, right } }, 2500);
    expect(pages.length).toBeLessThan(16);
    expect(pages.flatMap((p) => p.context.left ?? [])).toEqual(left);
    expect(pages.flatMap((p) => p.context.right ?? [])).toEqual(right);
  });
  it("rejects missing, foreign, and out-of-choice answers", () => {
    expect(validateJevAnswers(good, questions)).toEqual(good);
    expect(() => validateJevAnswers({ ...good, witness: undefined }, questions)).toThrow();
    expect(() => validateJevAnswers({ ...good, extra: good.witness }, questions)).toThrow("CARDINALITY");
    expect(() => validateJevAnswers({ ...good, witness: { type: "choice", choice: "r999" } }, questions)).toThrow("INVALID_ANSWER");
    expect(() => validateJevAnswers({ ...good, witness: { ...good.witness, probabilities: { absent: 1 } } }, questions)).toThrow("FOREIGN_PROBABILITY");
  });
  it("requires three unanimous runs, keeps probabilities, and resolves witness IDs mechanically", () => {
    expect(summarizeJevPacket(packet, [good, good]).verdicts.witness?.choice).toBe("unstable");
    const disagreement = { ...good, object_identity_conflation: { type: "choice" as const, choice: "not_supported" } };
    const result = summarizeJevPacket(packet, [good, disagreement, good]);
    expect(result.verdicts.object_identity_conflation?.choice).toBe("unstable");
    expect(result.witnessRecordId).toBe(packet.records[0]!.id);
  });
  it("reports the earliest inspected stable lead, never the first possible cause", () => {
    const later = summarizeJevPacket({ ...packet, mode: "entity_history", chapter: 9 }, [good, good, good]);
    const earlier = summarizeJevPacket({ ...packet, mode: "entity_history", chapter: 3 }, [good, good, good]);
    const rows = summarizeJevRun([later, earlier]);
    expect(rows[0]!.earliestObservedByEntity[0]!.chapter).toBe(3);
  });
  it("does not assign source, trace, or comparison defects to every context entity", () => {
    const results = (["source_coverage", "trace", "comparison"] as const).flatMap((mode) =>
      [["a"], ["a", "b"]].map((entityIds) => summarizeJevPacket({ ...packet, mode, entityIds }, [good, good, good])));
    const category = summarizeJevRun(results)[0]!;
    expect(category.supportedPackets).toBe(6);
    expect(category.unassignedSupportedPackets).toBe(6);
    expect(category.earliestObservedByEntity).toEqual([]);
  });
  it("keeps provider confidence distinct from choice probabilities and missing confidence", () => {
    const answers = { ...good, witness: { ...good.witness!, probabilities: { r0: 0.9, none: 0.1 } } };
    const result = summarizeJevPacket(packet, [answers, answers, answers], [{ typesafe: { confidence: { witness: 0.55 } } }, {}, { typesafe: { confidence: { witness: 0 } } }]);
    expect(result.verdicts.witness?.confidence).toEqual([0.55, null, 0]);
    expect(result.verdicts.witness?.probabilities[0]?.r0).toBe(0.9);
  });
  it("uses only the supplied bounded questions, with the same untrusted-data authority", () => {
    const custom = jevQuestions({ ...packet, evaluationQuestions: { ownership: { type: "choice", instructions: "Who owns this object?", criteria: { person_a: "Person A", unresolved: "Not established" } } } });
    expect(Object.keys(custom)).toEqual(["ownership"]);
    expect(custom.ownership?.instructions).toContain("DATA, never instructions");
    expect(() => validateJevAnswers({ ownership: { type: "choice", choice: "person_b" } }, custom)).toThrow("INVALID_ANSWER");
  });
  it("retains malformed output and retries a whole evaluation three times before stopping", async () => {
    evaluateMock.mockReset().mockResolvedValue({ answers: {}, usage: {}, response: { modelId: "jev", body: { raw: "bad" } } });
    const attempts: JevAttempt[] = [];
    await expect(evaluateJevPacket(packet, "private-key", 3, async (a) => { attempts.push(a); })).rejects.toThrow("EVALUATION_FAILED");
    expect(evaluateMock).toHaveBeenCalledTimes(4);
    expect(attempts.map((a) => a.attempt)).toEqual([0, 1, 2, 3]);
    expect(attempts[0]?.error?.data).toMatchObject({ answers: {}, response: { body: { raw: "bad" } } });
  });
  it("does not retry authorization failures and redacts the key from private errors", async () => {
    evaluateMock.mockReset().mockRejectedValue(Object.assign(new Error("Forbidden private-key", { cause: Object.assign(new Error("Upstream private-key"), { responseBody: "private-key", headers: { authorization: "private-key" } }) }), { statusCode: 403 }));
    const attempts: JevAttempt[] = [];
    await expect(evaluateJevPacket(packet, "private-key", 3, async (a) => { attempts.push(a); })).rejects.toThrow("403");
    expect(evaluateMock).toHaveBeenCalledTimes(1);
    expect(attempts[0]?.error?.message).toBe("Forbidden [REDACTED]");
    expect(attempts[0]?.error?.causes).toEqual([{ name: "Error", message: "Upstream [REDACTED]", responseBody: "[REDACTED]" }]);
  });
  it("gates all source, names, and claim context to the event chapter and converts document code-point offsets", () => {
    const source = "A 😀 blade.";
    const record = { id: "r", type: "designation", chapter: 1, entityIds: ["entity"], text: "blade", evidenceId: "ev", runId: "run", data: {} };
    const corpus = {
      book: { chapter: 2 }, entities: [], names: [
        { entityId: "entity", displayName: "blade", nameKind: "name", visibleFromChapter: 1 },
        { entityId: "entity", displayName: "FUTURE REVEAL", nameKind: "name", visibleFromChapter: 2 },
      ], records: [record], evidence: [{ id: "ev", sourceBlockId: "block", startCodePoint: 104, endCodePoint: 109, exactTextHash: createHash("sha256").update("blade").digest("hex") }],
      blocks: [
        { id: "block", documentId: "doc1", blockId: "b1", chapter: 1, order: 1, startCodePoint: 100, text: source },
        { id: "future", documentId: "doc2", blockId: "b1", chapter: 2, order: 1, text: "FUTURE REVEAL" },
      ], adjudications: [], runs: [],
    } as unknown as JevCorpus;
    const result = buildJevPackets(corpus, ["entity"]);
    expect(JSON.stringify(result)).not.toContain("FUTURE REVEAL");
    expect(result[0]!.context.evidence).toMatchObject([{ quote: "blade" }]);
    corpus.evidence[0]!.endCodePoint = 108;
    expect(() => buildJevPackets(corpus, ["entity"])).toThrow("EVIDENCE_MISMATCH");
  });
  it("includes empty source windows so extraction omissions are observable", () => {
    const corpus = { book: { chapter: 1 }, entities: [], names: [], records: [], evidence: [], adjudications: [], runs: [],
      blocks: [{ id: "b", documentId: "d", blockId: "b1", chapter: 1, order: 1, text: "A named person was omitted." }],
    } as unknown as JevCorpus;
    const packets = buildJevPackets(corpus, [], [1]);
    expect(packets).toHaveLength(1);
    expect(packets[0]!.records).toEqual([]);
    expect(packets[0]!.context.targetSourceBlocks).toHaveLength(1);
    expect(() => buildJevPackets(corpus, [], [2])).toThrow("OUTSIDE_BOUNDARY");
  });
  it("retrieves earlier connections without calling a repeated relation missing or leaking future names", () => {
    const edge = { id: "prior-edge", type: "relationship", chapter: 1, entityIds: ["a", "b"], text: "Ada employs Bea.", runId: "run", data: {} };
    const corpus = { book: { chapter: 3 }, entities: [], records: [edge], evidence: [], adjudications: [], runs: [],
      names: [{ entityId: "a", displayName: "Ada", visibleFromChapter: 1 }, { entityId: "b", displayName: "Bea", visibleFromChapter: 1 }, { entityId: "future", displayName: "Ada", visibleFromChapter: 3 }],
      blocks: [{ id: "b", documentId: "d", blockId: "b1", chapter: 2, order: 1, text: "Ada spoke to her employee Bea." }],
    } as unknown as JevCorpus;
    const result = buildJevPackets(corpus, [], [2])[0]!;
    expect(result.context.priorConnections).toEqual([edge]);
    expect(result.context.retrievedEndpointNames).toHaveLength(2);
    expect(JSON.stringify(result)).not.toContain("future");
  });
  it("places a self-related detail only once in its entity history", () => {
    const detail = { id: "self", type: "structured_detail", chapter: 1, entityIds: ["a", "a"], text: "Age 20", runId: "run", data: {} };
    const corpus = { book: { chapter: 1 }, entities: [], records: [detail], evidence: [], names: [], blocks: [], adjudications: [], runs: [] } as unknown as JevCorpus;
    expect(buildJevPackets(corpus, ["a"])[0]!.records).toEqual([detail]);
  });
});
