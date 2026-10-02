import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildInput, type CasesFile } from "./identity-reconsideration-local-controls";
import { makeCases } from "./identity-reconsideration-gateway-replay";
import { applyReconsideration, ReconsiderationRowProtocolError,
  buildReconsiderationScope, reconsiderationResponseSchema, reconsiderIdentityComponents,
  type ReconsiderationResponse } from "../pipeline/identity-review-reconsideration";
import { parseStructuredContent, structuredAgentChat } from "../pipeline/ollama";

vi.mock("../pipeline/ollama", async (original) => ({
  ...(await original<typeof import("../pipeline/ollama")>()),
  structuredAgentChat: vi.fn(),
}));

const runDirectory = fileURLToPath(new URL("../../../../.data/identity-reconsideration-20261001/chapter-evidence-gateway-replay/be73cedd-97c6-425e-ae8d-eaf9b1971447/runs/d349ed18-5d1c-43c8-895c-0520c3638bbb/", import.meta.url));
const archivedReal = `${runDirectory}ch19-r32-1-0.json`;
const archivedS2 = `${runDirectory}s2-1-0.json`;
const archivedAvailable = existsSync(archivedReal) && existsSync(archivedS2);
const read = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const finalProposals = (run: { trace: Array<{ phase: string; content?: string | null; toolCalls?: unknown[] }> }) =>
  run.trace.filter((event) => event.phase === "assistant" && event.content && !event.toolCalls?.length)
    .slice(0, 2)
    .map((event) => parseStructuredContent(reconsiderationResponseSchema, event.content!));
const inspectedSource = (run: { trace: Array<{ phase: string; toolName?: string;
  arguments?: { blockIds?: string[] } }> }) => run.trace.flatMap((event) =>
  event.phase === "tool_result" && event.toolName === "inspect_chapter_source"
    ? event.arguments?.blockIds ?? [] : []);

afterEach(() => {
  vi.mocked(structuredAgentChat).mockReset();
  vi.unstubAllGlobals();
});

describe.skipIf(!archivedAvailable)("frozen chapter-evidence row feedback, no model calls", () => {
  it("names both retained composite rows in the recorded real conflict while preserving its stall class", async () => {
    vi.stubGlobal("fetch", () => { throw new Error("ROW_FEEDBACK_NETWORK_FORBIDDEN"); });
    const real = (await makeCases("chapter_evidence")).cases[0]!;
    const run = await read(archivedReal);
    expect(run.sessionId).toBe("70700971-8396-4021-91bb-e1d26285f303");
    expect(run.httpRequests).toBe(16);
    const proposal = finalProposals(run)[1]!;
    const inspected = inspectedSource(run);
    expect(run.trace.filter((event: { phase: string }) => event.phase === "control")[1].progressKey)
      .toBe("OLLAMA_STRUCTURED_SCHEMA_INVALID:IDENTITY_RECONSIDERATION_CANDIDATE_BINDING_CONFLICT");
    expect(() => applyReconsideration(real.input, real.scope, proposal, inspected))
      .toThrow("OLLAMA_STRUCTURED_SCHEMA_INVALID:IDENTITY_RECONSIDERATION_CANDIDATE_BINDING_CONFLICT");
    let caught: unknown;
    try { applyReconsideration(real.input, real.scope, proposal, inspected, "row_coordinates"); }
    catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(ReconsiderationRowProtocolError);
    const detail = caught as ReconsiderationRowProtocolError;
    expect(detail.stallKey).toBe("OLLAMA_STRUCTURED_SCHEMA_INVALID:IDENTITY_RECONSIDERATION_CANDIDATE_BINDING_CONFLICT");
    expect(detail.coordinates.map((row) => row.rowId)).toEqual(["r30:2", "r31:2"]);
    for (const row of detail.coordinates) {
      expect(row.action).toBe("retain");
      expect(row.replacementIndex).toBeNull();
      expect(row.frozenBinding.referentHandles).toEqual(["r11", "r29"]);
      expect(row.frozenBinding.priorReceipt?.priorKey).toBe("p47");
      expect(row.proposedEndpointComponents.map((part) => part.plannedKey))
        .toEqual(["prior:p47", "object:church-keepers", "prior:p47"]);
      expect(row.frozenSubject.relationship).toBe("different_objects");
    }
  });

  it("coordinates the recorded s2 missing endpoint and incompatible different label", async () => {
    vi.stubGlobal("fetch", () => { throw new Error("ROW_FEEDBACK_NETWORK_FORBIDDEN"); });
    const s2 = (await makeCases("chapter_evidence")).cases.find((entry) => entry.id === "s2")!;
    const run = await read(archivedS2);
    expect(run.sessionId).toBe("8109f86b-e3f6-47a1-b63f-7998044f9d3f");
    expect(run.httpRequests).toBe(14);
    // Native turn 6 has trailing malformed bytes; the production parser recovered
    // the same schema-shaped proposal that the controller evaluated.
    expect(() => JSON.parse(run.trace.find((event: { phase: string; turn: number }) =>
      event.phase === "assistant" && event.turn === 6)!.content)).toThrow();
    const proposals = finalProposals(run);
    const expected = run.trace.filter((event: { phase: string }) => event.phase === "control")
      .map((event: { progressKey: string }) => event.progressKey);
    expect(expected[0]).toContain("OLD_ENDPOINT_NOT_REJUDGED:r1:0:r:r0");
    expect(expected[1]).toContain("DIFFERENT_OBJECTS_FINAL_CONFLICT");
    for (const [index, code] of [[0, "OLD_ENDPOINT_NOT_REJUDGED"],
      [1, "DIFFERENT_OBJECTS_FINAL_CONFLICT"]] as const) {
      let caught: unknown;
      try { applyReconsideration(s2.input, s2.scope, proposals[index]!, inspectedSource(run), "row_coordinates"); }
      catch (error) { caught = error; }
      expect(caught).toBeInstanceOf(ReconsiderationRowProtocolError);
      const detail = caught as ReconsiderationRowProtocolError;
      expect(detail.code).toBe(code);
      expect(detail.stallKey).toBe(expected[index]);
      expect(detail.coordinates[0]!.rowId).toBe("r1:0");
      expect(detail.coordinates[0]!.frozenSubject.relationship).toMatch(/same_object|different_objects|uncertain/);
      if (index === 0) expect(detail.coordinates[0]!.missingCoverage).toContain("r:r0");
      else expect(detail.coordinates[0]!.proposedReplacementEndpoints.map((endpoint) => endpoint.relationship))
        .toContain("different_objects");
    }
  });
});

const publicSpec: CasesFile["cases"][number] = {
  id: "row-feedback-public", chapter: 19,
  blocks: [{ id: "b0", text: "The Eastport Council continued setting river tolls." },
    { id: "b1", text: "The same Eastport Council spoke again." }],
  priorCorpus: [{ key: "p0", entityRef: "11111111-1111-4111-8111-111111111111",
    name: "Eastport Council", excerpt: "Earlier Eastport Council sets river tolls.",
    factRef: "11111111-1111-4111-8111-111111111112",
    factText: "The Eastport Council sets river tolls." }],
  referents: [{ handle: "r0", name: "Eastport Council", nameKind: "name", blockId: "b0",
    evidenceQuote: "Eastport Council", priorKeys: ["p0"] },
  { handle: "r1", name: "Eastport Council", nameKind: "name", blockId: "b1",
    evidenceQuote: "Eastport Council", priorKeys: ["p0"] }],
  oldComponent: { members: ["r0"], priorKey: "p0", anchorReferentHandle: "r0" },
  selectedPriorKeys: [],
  comparisonHistory: [
    { referentHandle: "r0", currentMeaning: "The council setting river tolls.",
      candidateBindings: [{ candidateHandle: "c0", referentHandles: [], priorKey: "p0",
        anchorReferentHandle: "r0" }],
      comparisons: [{ candidateHandle: "c0", relationship: "same_object",
        candidateMeaning: "The earlier Eastport Council.", rationale: "The source says continued." }] },
    { referentHandle: "r1", currentMeaning: "The council speaking again.",
      candidateBindings: [{ candidateHandle: "c0", referentHandles: ["r0"], priorKey: "p0",
        anchorReferentHandle: "r0" }],
      comparisons: [{ candidateHandle: "c0", relationship: "same_object",
        candidateMeaning: "The earlier Eastport Council and its occurrence.",
        rationale: "The source says same council." }] },
  ],
};
const retained = (): ReconsiderationResponse => reconsiderationResponseSchema.parse({
  objects: [{ objectId: "council", members: ["r0", "r1"], assignment: "prior",
    priorKey: "p0", anchorReferentHandle: "r0" }],
  meanings: [{ referentHandle: "r0", currentMeaning: "The council setting river tolls.",
    evidenceBlockId: "b0", evidenceQuote: "Eastport Council" },
  { referentHandle: "r1", currentMeaning: "The same council speaking again.",
    evidenceBlockId: "b1", evidenceQuote: "Eastport Council" }],
  rowActions: [{ rowId: "r0:0", action: "retain", replacements: [] },
    { rowId: "r1:0", action: "retain", replacements: [] }],
});

describe("public row-coordinate feedback boundaries", () => {
  it("keeps default request arguments and feedback bytes while the opt-in adds only coordinates", async () => {
    const built = buildInput(publicSpec);
    built.input.config = { ...built.input.config, SUPABASE_SERVICE_ROLE_KEY: "test", AI_GATEWAY_API_KEY: "test" };
    const answer = retained();
    answer.objects = [{ objectId: "council", members: ["r0"], assignment: "prior",
      priorKey: "p0", anchorReferentHandle: "r0" },
    { objectId: "separate", members: ["r1"], assignment: "unresolved",
      priorKey: null, anchorReferentHandle: null }];
    const calls: Array<Parameters<typeof structuredAgentChat>> = [];
    const feedback: unknown[] = [];
    const stopped = new Error("ROW_FEEDBACK_CAPTURE_STOP");
    vi.mocked(structuredAgentChat).mockImplementation(async (...args) => {
      calls.push(args);
      args[5]?.onTrace?.({ phase: "assistant", content: JSON.stringify(answer), toolCalls: [] } as never);
      feedback.push(args[5]?.finalReadiness?.());
      throw stopped;
    });
    const output = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      await expect(reconsiderIdentityComponents(built.input, "inline", "open", "partition_supported"))
        .rejects.toThrow(stopped.message);
      await expect(reconsiderIdentityComponents(built.input, "inline", "open", "partition_supported",
        "row_coordinates")).rejects.toThrow(stopped.message);
    } finally { output.mockRestore(); }
    expect(calls).toHaveLength(2);
    for (const index of [1, 2, 3]) expect(calls[0]![index]).toEqual(calls[1]![index]);
    expect(calls[0]![5]).toEqual(expect.objectContaining({ operation: "identity_review_reconsideration",
      seed: 42, maxTurns: 16, maxCallsPerToolSignature: 2, contentFinal: true }));
    expect(feedback[0]).toEqual({ ready: false,
      feedback: "The focused replacement is incomplete: OLLAMA_STRUCTURED_SCHEMA_INVALID:IDENTITY_RECONSIDERATION_SAME_OBJECT_FINAL_CONFLICT. Correct the response using the supplied IDs and source.",
      progressKey: "OLLAMA_STRUCTURED_SCHEMA_INVALID:IDENTITY_RECONSIDERATION_SAME_OBJECT_FINAL_CONFLICT" });
    expect(feedback[1]).toEqual(expect.objectContaining({ ready: false,
      progressKey: "OLLAMA_STRUCTURED_SCHEMA_INVALID:IDENTITY_RECONSIDERATION_SAME_OBJECT_FINAL_CONFLICT",
      feedback: expect.stringContaining('"rowId":"r1:0"') }));
  });

  it("does not mask malformed original endpoint IDs or trusted missing-record errors", async () => {
    const built = buildInput(publicSpec);
    const answer = retained();
    answer.rowActions[1] = { rowId: "r1:0", action: "replace", replacements: [{
      endpoint: { kind: "original", id: "wrong-row", anchorReferentHandle: null },
      relationship: "uncertain", candidateMeaning: "The original composite Council endpoint.",
      rationale: "Needs inspection.", evidenceBlockIds: ["b1"],
    }] };
    answer.objects = [{ objectId: "council", members: ["r0"], assignment: "prior",
      priorKey: "p0", anchorReferentHandle: "r0" },
    { objectId: "separate", members: ["r1"], assignment: "unresolved",
      priorKey: null, anchorReferentHandle: null }];
    expect(() => applyReconsideration(built.input, built.scope, answer, [], "row_coordinates"))
      .toThrow("IDENTITY_RECONSIDERATION_ORIGINAL_ENDPOINT_INVALID");
    built.input.comparisons = built.input.comparisons.filter((record) => record.referentHandle !== "r1");
    await expect(reconsiderIdentityComponents(built.input, "inline", "open", "partition_supported",
      "row_coordinates")).rejects.toThrow("IDENTITY_RECONSIDERATION_SUPPORT_INPUT_ORIGINAL_RECORD_MISSING:r1");
    expect(structuredAgentChat).not.toHaveBeenCalled();
  });

  it("accepts retained prior, revised unresolved, and empty-row new/unresolved plans", () => {
    const built = buildInput(publicSpec);
    expect(() => applyReconsideration(built.input, built.scope, retained(), [], "row_coordinates"))
      .not.toThrow();
    const splitSpec = structuredClone(publicSpec);
    splitSpec.blocks[1]!.text = "The Westport Council was distinct from the Eastport Council.";
    splitSpec.referents[1]!.name = "Westport Council";
    splitSpec.referents[1]!.evidenceQuote = "Westport Council";
    const splitInput = buildInput(splitSpec);
    const split = retained();
    split.objects = [{ objectId: "council", members: ["r0"], assignment: "prior",
      priorKey: "p0", anchorReferentHandle: "r0" },
    { objectId: "separate", members: ["r1"], assignment: "unresolved",
      priorKey: null, anchorReferentHandle: null }];
    split.rowActions[1] = { rowId: "r1:0", action: "replace", replacements: [{
      endpoint: { kind: "object", id: "council", anchorReferentHandle: null },
      relationship: "different_objects", candidateMeaning: "The other Council object.",
      rationale: "The source says Westport is distinct from Eastport.", evidenceBlockIds: ["b1"],
    }] };
    split.meanings[1] = { referentHandle: "r1", currentMeaning: "The distinct Westport Council.",
      evidenceBlockId: "b1", evidenceQuote: "Westport Council" };
    expect(() => applyReconsideration(splitInput.input, splitInput.scope, split, [], "row_coordinates"))
      .not.toThrow();
    const zero = buildInput(publicSpec);
    zero.input.comparisons = zero.input.comparisons.map((record) => ({
      ...record, comparisons: [], candidateBindings: [],
    }));
    const emptyScope = buildReconsiderationScope(zero.input);
    const emptyRows = { ...retained(), objects: [
      { objectId: "new", members: ["r0"], assignment: "new" as const, priorKey: null, anchorReferentHandle: null },
      { objectId: "unknown", members: ["r1"], assignment: "unresolved" as const,
        priorKey: null, anchorReferentHandle: null },
    ], rowActions: [] };
    expect(() => applyReconsideration(zero.input, emptyScope, emptyRows, [], "row_coordinates"))
      .not.toThrow();
  });
});
