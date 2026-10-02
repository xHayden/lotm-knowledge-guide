import { afterEach, describe, expect, it, vi } from "vitest";
import { buildInput, type CasesFile } from "../audit/identity-reconsideration-local-controls";
import { reconsiderationDeltaResponseSchema } from "./identity-review-reconsideration-delta";
import { reconsiderIdentityComponents } from "./identity-review-reconsideration";
import { structuredAgentChat } from "./ollama";

vi.mock("./ollama", async (original) => ({
  ...(await original<typeof import("./ollama")>()),
  structuredAgentChat: vi.fn(),
}));

const spec: CasesFile["cases"][number] = {
  id: "delta-invocation", chapter: 19,
  blocks: [
    { id: "b0", text: "The Eastport Council continued setting river tolls." },
    { id: "b1", text: "The distinct Westport Council kept harbor lights; it was not the Eastport Council." },
  ],
  priorCorpus: [
    { key: "p0", entityRef: "11111111-1111-4111-8111-111111111111", name: "Eastport Council",
      excerpt: "Eastport Council sets river tolls.", factRef: "11111111-1111-4111-8111-111111111112",
      factText: "The Eastport Council sets river tolls." },
    { key: "p1", entityRef: "22222222-2222-4222-8222-222222222222", name: "Westport Council",
      excerpt: "Westport Council keeps harbor lights.", factRef: "22222222-2222-4222-8222-222222222223",
      factText: "The Westport Council keeps harbor lights." },
  ],
  referents: [
    { handle: "r0", name: "Eastport Council", nameKind: "name", blockId: "b0",
      evidenceQuote: "Eastport Council", priorKeys: ["p0", "p1"] },
    { handle: "r1", name: "Westport Council", nameKind: "name", blockId: "b1",
      evidenceQuote: "Westport Council", priorKeys: ["p0", "p1"] },
  ],
  oldComponent: { members: ["r0"], priorKey: "p0", anchorReferentHandle: "r0" },
  selectedPriorKeys: ["p1"],
  comparisonHistory: [
    { referentHandle: "r0", currentMeaning: "The council setting river tolls.",
      candidateBindings: [
        { candidateHandle: "c0", referentHandles: [], priorKey: "p0", anchorReferentHandle: "r0" },
      ], comparisons: [
        { candidateHandle: "c0", relationship: "same_object", candidateMeaning: "The earlier Eastport Council.",
          rationale: "The named council continues." },
      ] },
    { referentHandle: "r1", currentMeaning: "The Westport Council keeping harbor lights.",
      candidateBindings: [
        { candidateHandle: "c0", referentHandles: ["r0"], priorKey: "p0", anchorReferentHandle: "r0" },
        { candidateHandle: "c1", referentHandles: [], priorKey: "p1", anchorReferentHandle: "r1" },
      ], comparisons: [
        { candidateHandle: "c0", relationship: "same_object", candidateMeaning: "The Eastport Council and its occurrence.",
          rationale: "The first proposal joined the councils." },
        { candidateHandle: "c1", relationship: "same_object", candidateMeaning: "The earlier Westport Council.",
          rationale: "The name matches Westport." },
      ] },
  ],
};

const halted = new Error("CAPTURED_NO_MODEL_CALL");
const acceptedDelta = {
  retainedRowIds: ["r0:0", "r1:1"],
  replacedRows: [{ rowId: "r1:0", replacements: [{
    endpoint: { kind: "original" as const, rowId: "r1:0" },
    relationship: "different_objects" as const,
    candidateMeaning: "The Eastport Council and its occurrence.",
    rationale: "The source states Westport is distinct from Eastport.", evidenceBlockIds: ["b1"],
  }] }],
  bridgingJudgments: [], unanchoredChoices: [],
  meanings: [{ referentHandle: "r0", action: "keep" as const },
    { referentHandle: "r1", action: "keep" as const }],
};
type ModelCall = Parameters<typeof structuredAgentChat>;
const capture = async (contract?: "partition" | "delta") => {
  const built = buildInput(spec);
  built.input.config = { ...built.input.config, SUPABASE_SERVICE_ROLE_KEY: "test",
    AI_GATEWAY_API_KEY: "test" };
  let call: ModelCall | null = null;
  vi.mocked(structuredAgentChat).mockImplementation(async (...args) => {
    call = args;
    throw halted;
  });
  await expect(contract === undefined
    ? reconsiderIdentityComponents(built.input)
    : reconsiderIdentityComponents(built.input, "inline", "open", contract))
    .rejects.toThrow("CAPTURED_NO_MODEL_CALL");
  expect(call).not.toBeNull();
  return { call: call!, built };
};

afterEach(() => vi.mocked(structuredAgentChat).mockReset());

describe("audit-only reconsideration delta invocation", () => {
  it("keeps the legacy default builder identical to explicit partition selection", async () => {
    const old = await capture();
    const selected = await capture("partition");
    expect(old.call[1]).toBe(selected.call[1]);
    expect(old.call[2]).toEqual(selected.call[2]);
    expect(old.call[3]).toEqual(selected.call[3]);
    expect(old.call[5]).toEqual(expect.objectContaining({ operation: "identity_review_reconsideration",
      seed: 42, maxTurns: 16, maxCallsPerToolSignature: 2, contentFinal: true }));
    expect(JSON.parse(String(old.call[2][1]!.content))).not.toHaveProperty("originalCurrentMeaning");
  });

  it("shows exact original receipts, meanings, source, and judgments with unchanged tools", async () => {
    const old = await capture("partition");
    const delta = await capture("delta");
    expect(delta.call[1]).toBe(reconsiderationDeltaResponseSchema);
    expect(delta.call[3]).toEqual(old.call[3]);
    expect(delta.call[5]).toEqual(expect.objectContaining({ operation: "identity_review_reconsideration_delta",
      seed: 42, maxTurns: 16, maxCallsPerToolSignature: 2, contentFinal: true }));
    const packet = JSON.parse(String(delta.call[2][1]!.content));
    const oldPacket = JSON.parse(String(old.call[2][1]!.content));
    expect(packet.sourceBlocks).toEqual(oldPacket.sourceBlocks);
    expect(packet.selectablePriorKeys).toEqual(oldPacket.selectablePriorKeys);
    expect(packet.affectedReferents.map((item: any) => item.referentHandle))
      .toEqual(oldPacket.affectedReferents.map((item: any) => item.referentHandle));
    expect(packet.affectedReferents[0].originalCurrentMeaning).toBe(spec.comparisonHistory[0]!.currentMeaning);
    expect(packet.affectedReferents[0].originalPriorCandidates).toEqual(expect.arrayContaining([
      expect.objectContaining({ priorKey: "p0", candidateSetId: "set:delta-invocation:r0",
        candidateHandle: "candidate:p0" }),
    ]));
    expect(packet.revisableRows[1]).toEqual(expect.objectContaining({ rowId: "r1:0",
      decisionStatus: "triggering_provisional",
      originalCandidateBinding: expect.objectContaining({ referentHandles: ["r0"],
        priorTarget: { candidateSetId: "set:delta-invocation:r0", candidateHandle: "candidate:p0" } }),
      originalPriorReceipt: expect.objectContaining({ priorKey: "p0",
        originalAnchor: expect.objectContaining({ referentHandle: "r0", blockId: "b0" }) }),
      originalJudgment: expect.objectContaining({ relationship: "same_object" }),
      originalJudgmentSourceExposure: expect.objectContaining({ shownBlockIds: ["b0", "b1"] }),
    }));
    expect(JSON.stringify(packet)).not.toContain("acceptableOutcome");
    expect(JSON.stringify(packet)).not.toContain("expectedPartitionResponse");
  });

  it("returns detailed row coordinates with a stable stall key and leaves input unchanged", async () => {
    const built = buildInput(spec);
    built.input.config = { ...built.input.config, SUPABASE_SERVICE_ROLE_KEY: "test",
      AI_GATEWAY_API_KEY: "test" };
    const before = JSON.stringify({ groups: built.input.groups, comparisons: built.input.comparisons });
    const incomplete = { retainedRowIds: [], replacedRows: [], bridgingJudgments: [],
      unanchoredChoices: [], meanings: [
        { referentHandle: "r0", action: "keep" }, { referentHandle: "r1", action: "keep" },
      ] };
    let feedback: unknown;
    vi.mocked(structuredAgentChat).mockImplementation(async (...args) => {
      const options = args[5]!;
      options.onTrace?.({ phase: "assistant", content: JSON.stringify(incomplete), toolCalls: [] } as never);
      feedback = options.finalReadiness?.();
      throw halted;
    });
    await expect(reconsiderIdentityComponents(built.input, "inline", "open", "delta"))
      .rejects.toThrow("CAPTURED_NO_MODEL_CALL");
    expect(feedback).toEqual(expect.objectContaining({ ready: false,
      feedback: expect.stringContaining("r0:0"),
      progressKey: "IDENTITY_RECONSIDERATION_DELTA_ROW_COVERAGE_MISSING" }));
    expect(JSON.stringify({ groups: built.input.groups, comparisons: built.input.comparisons })).toBe(before);
  });

  it("compiles a complete final and resets invocation-local source and trace state", async () => {
    const built = buildInput(spec);
    built.input.config = { ...built.input.config, SUPABASE_SERVICE_ROLE_KEY: "test",
      AI_GATEWAY_API_KEY: "test" };
    built.input.comparisons[1]!.rowSubjectMeanings = {
      c0: "The older, incorrect row-local Eastport interpretation.",
      c1: "The original row-local Westport interpretation.",
    };
    built.input.comparisons[1]!.comparisons[1]!.shownCompleteCurrentSourceBlockIds = ["b0"];
    let callNumber = 0;
    vi.mocked(structuredAgentChat).mockImplementation(async (...args) => {
      const options = args[5]!;
      expect(options.finalReadiness?.()).toEqual({ ready: true });
      callNumber++;
      if (callNumber === 1)
        await args[4]("inspect_chapter_source", { blockIds: ["b1"] });
      options.onTrace?.({ phase: "assistant", content: JSON.stringify(acceptedDelta),
        toolCalls: [] } as never);
      expect(options.finalReadiness?.()).toEqual({ ready: true });
      return acceptedDelta;
    });
    const before = JSON.stringify({ groups: built.input.groups, comparisons: built.input.comparisons });
    const first = await reconsiderIdentityComponents(built.input, "inline", "open", "delta");
    const second = await reconsiderIdentityComponents(built.input, "inline", "open", "delta");
    expect(first.groups.map((group) => [group.prior?.key,
      group.members.map((member) => member.item.handle)])).toEqual([["p0", ["r0"]], ["p1", ["r1"]]]);
    expect(first.inspectedBlockIds).toEqual(["b1"]);
    const revised = first.comparisons.find((record) => record.referentHandle === "r1")!;
    const fresh = revised.comparisons.find((row) => row.relationship === "different_objects")!;
    expect(revised.rowSubjectMeanings?.[fresh.candidateHandle]).toBe(spec.comparisonHistory[1]!.currentMeaning);
    expect(revised.rowSubjectMeanings?.c1).toBe("The original row-local Westport interpretation.");
    expect(revised.comparisons.find((row) => row.candidateHandle === "c1")!
      .shownCompleteCurrentSourceBlockIds).toEqual(["b0"]);
    expect(second.inspectedBlockIds).toEqual([]);
    expect(first.trace).toHaveLength(1);
    expect(second.trace).toHaveLength(1);
    expect(first.trace).not.toBe(second.trace);
    expect(JSON.stringify({ groups: built.input.groups, comparisons: built.input.comparisons })).toBe(before);
  });

  it("lets a corrupt trusted source snapshot escape readiness for outer failure handling", async () => {
    const built = buildInput(spec);
    built.input.config = { ...built.input.config, SUPABASE_SERVICE_ROLE_KEY: "test",
      AI_GATEWAY_API_KEY: "test" };
    built.input.comparisons[0]!.shownCompleteCurrentSourceBlockIds.push("missing-block");
    vi.mocked(structuredAgentChat).mockImplementation(async (...args) => {
      const options = args[5]!;
      options.onTrace?.({ phase: "assistant", content: JSON.stringify(acceptedDelta),
        toolCalls: [] } as never);
      expect(() => options.finalReadiness?.()).toThrow("IDENTITY_RECONSIDERATION_DELTA_INPUT_ORIGINAL_EXPOSURE_BLOCK_UNKNOWN");
      throw halted;
    });
    await expect(reconsiderIdentityComponents(built.input, "inline", "open", "delta"))
      .rejects.toThrow("CAPTURED_NO_MODEL_CALL");
  });

  it("propagates model failures to the existing outer retry owner", async () => {
    const built = buildInput(spec);
    built.input.config = { ...built.input.config, SUPABASE_SERVICE_ROLE_KEY: "test",
      AI_GATEWAY_API_KEY: "test" };
    built.input.retryIndex = 2;
    vi.mocked(structuredAgentChat).mockRejectedValueOnce(new Error("GATEWAY_TIMEOUT"));
    await expect(reconsiderIdentityComponents(built.input, "inline", "open", "delta"))
      .rejects.toThrow("GATEWAY_TIMEOUT");
    expect(structuredAgentChat).toHaveBeenCalledTimes(1);
    expect(vi.mocked(structuredAgentChat).mock.calls[0]![5]).toEqual(expect.objectContaining({ seed: 44 }));
  });
});
