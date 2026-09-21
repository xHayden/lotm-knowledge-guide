import { describe, expect, it } from "vitest";
import type { JevCorpus, loadJevChapterTrace } from "./jev-corpus";
import { buildJevTracePackets } from "./jev-inspection";

const corpus = { names: [], evidence: [], blocks: [], records: [] } as unknown as JevCorpus;
type ChapterTrace = Awaited<ReturnType<typeof loadJevChapterTrace>>;
const decision = { referentHandle: "r0", decision: "new", targetHandle: null };
function trace(toolTrace: unknown[]): ChapterTrace {
  return {
    chapter: 8, runs: [], tools: [], receipts: [],
    resolutions: [{ id: "proposal", ingestionRunId: "run", selectedEntityId: "entity",
      proposedName: "The captain", blockId: "b3", evidenceQuote: "the captain",
      candidateSet: [], decision: "existing" }],
    work: [{ id: "work", ingestionRunId: "run", protocol: "semantic_validation",
      auditPayload: { identityReview: { decisions: [decision], toolTrace } } }],
  } as unknown as ChapterTrace;
}
function comparison(handle: string, compared: boolean) {
  return {
    toolName: "identity_comparison_decision",
    arguments: {
      currentReferent: { referentHandle: handle, text: handle === "r0" ? "The captain" : "Nera",
        blockId: handle === "r0" ? "b3" : "b4", evidenceQuote: handle === "r0" ? "the captain" : "Nera" },
      candidateBindings: [{ candidateHandle: "c0", referentHandles: ["r0"], priorTarget: null }],
    },
    result: { comparisons: compared ? [{ candidateHandle: "c0", relationship: "same_object" }] : [],
      trace: [{ phase: "tool_result", result: { sourceBlocks: [{ id: "b3", text: "The captain smiled." }] } }] },
  };
}

describe("Jev identity trace projection", () => {
  it("includes the focused decision and later comparisons that actually address its object", () => {
    const events = [comparison("r0", false), comparison("r1", true), comparison("r2", false)];
    const [packet] = buildJevTracePackets(corpus, trace(events), ["entity"]);
    expect(packet!.records.map((r) => r.type)).toEqual(["resolver_proposal", "identity_review"]);
    expect(packet!.records[1]!.data.decision).toEqual(decision);
    expect(packet!.context.inspectedReferents).toMatchObject([{ referentHandle: "r0" }]);
    expect(packet!.context.comparisonEvents).toEqual([
      { eventIndex: 0, ...events[0] }, { eventIndex: 1, ...events[1] },
    ]);
    expect(packet!.context.acceptanceEvents).toEqual([]);
  });

  it("retains the original working-partition trace without fabricating comparisons", () => {
    const member = { referentHandle: "r0", exactEvidence: { blockId: "b3", evidenceQuote: "the captain" } };
    const accepted = { toolName: "accept_identity_partition", arguments: {}, result: { accepted: true } };
    const [packet] = buildJevTracePackets(corpus, trace([
      { toolName: "inspect_chapter_referents", result: { referents: [member] } },
      { toolName: "review_identity_draft", result: { components: [{ members: [member] }] } },
      accepted,
    ]), ["entity"]);
    expect(packet!.records).toHaveLength(2);
    expect(packet!.records[1]!.data.componentStates).toMatchObject([{ eventIndex: 1 }]);
    expect(packet!.context.inspectedReferents).toEqual([member]);
    expect(packet!.context.acceptanceEvents).toEqual([accepted]);
    expect(packet!.context.comparisonEvents).toEqual([]);
  });

  it("does not associate decisions by display name or a different occurrence", () => {
    const event = comparison("r0", false);
    event.arguments.currentReferent.blockId = "b99";
    const [packet] = buildJevTracePackets(corpus, trace([event]), ["entity"]);
    expect(packet!.records).toHaveLength(1);
    expect(packet!.context.inspectedReferents).toEqual([]);
    expect(packet!.context.comparisonEvents).toEqual([]);
    expect(buildJevTracePackets(corpus, trace([event]), ["other-entity"])).toEqual([]);
  });
});
