import { describe, expect, it } from "vitest";
import type { JevCorpus, loadJevChapterTrace } from "./jev-corpus";
import { buildJevTracePackets } from "./jev-inspection";

const corpus = { names: [], evidence: [], blocks: [], records: [] } as unknown as JevCorpus;
type ChapterTrace = Awaited<ReturnType<typeof loadJevChapterTrace>>;
const decision = { referentHandle: "r0", decision: "new", targetHandle: null };
function trace(toolTrace: unknown[], mentionBindings?: unknown[]): ChapterTrace {
  return {
    chapter: 8, runs: [], tools: [], receipts: [],
    resolutions: [{ id: "proposal", ingestionRunId: "run", selectedEntityId: "entity",
      proposedName: "The captain", blockId: "b3", evidenceQuote: "the captain",
      candidateSet: [], decision: "existing" }],
    work: [{ id: "work", ingestionRunId: "run", protocol: "semantic_validation",
      auditPayload: { identityReview: { decisions: [decision], toolTrace, mentionBindings } } }],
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
function reconsideration(handles: string[], trigger = "r1") {
  return {
    toolName: "identity_reconsideration_decision",
    arguments: { trigger: "incompatible_priors", referentHandle: trigger, originalComparisonCount: 2 },
    result: {
      response: { rowActions: [{ rowId: "r0:0", action: "replace", replacements: [{ relationship: "different_objects" }] }] },
      trace: [
        { phase: "tool_call", arguments: { blockIds: ["b3"] } },
        { phase: "tool_result", result: { sourceBlocks: [{ id: "b3", text: "The captain smiled." }] } },
      ],
      revisionRoutedReferentHandles: handles,
      shownBlockIds: ["b3"], inspectedBlockIds: ["b3"],
    },
  };
}

describe("Jev identity trace projection", () => {
  it("keeps occurrence-only ownership separate from reusable names in the audit packet", () => {
    const binding = { referentHandle: "r0", candidateId: "mention:captain", entityRef: "prior:0", text: "The captain", blockId: "b3", evidenceQuote: "the captain", designation: null };
    const [packet] = buildJevTracePackets(corpus, trace([comparison("r0", false)], [binding, { ...binding, referentHandle: "r9" }]), ["entity"]);
    expect(packet!.context.mentionBindings).toEqual([binding]);
    const [legacy] = buildJevTracePackets(corpus, trace([comparison("r0", false)]), ["entity"]);
    expect(legacy!.context).not.toHaveProperty("mentionBindings");
  });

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

  it("includes a later reconsideration for an earlier affected referent with its full response and tool trace", () => {
    const revised = reconsideration(["r0", "r1"]);
    const unrelated = reconsideration(["r8"], "r0"); // Trigger alone never overrides the explicit affected list.
    const [packet] = buildJevTracePackets(corpus, trace([
      comparison("r0", false), comparison("r1", true), revised, unrelated,
    ]), ["entity"]);
    expect(packet!.context.reconsiderationEvents).toEqual([{ eventIndex: 2, ...revised }]);
    expect(packet!.context.reconsiderationEvents).toMatchObject([{ result: {
      response: revised.result.response, trace: revised.result.trace,
    } }]);
    expect(packet!.focus).toContain("comparison before identity reconsideration is provisional");
    expect(packet!.limitations.at(-1)).toContain("final identity-review decision");
    expect(packet!.limitations.at(-1)).toContain("audit:trail for exact request reconstruction");
    expect(packet!.records[1]!.data.decision).toEqual(decision);
  });

  it("scopes reconsideration by the exact source occurrence, not matching text", () => {
    const otherOccurrence = { referentHandle: "r9", text: "The captain", exactEvidence: { blockId: "b99", evidenceQuote: "the captain" } };
    const revised = reconsideration(["r9"], "r9");
    const events = [
      comparison("r0", false),
      { toolName: "inspect_chapter_referents", result: { referents: [otherOccurrence] } },
      revised,
    ];
    const [focused] = buildJevTracePackets(corpus, trace(events), ["entity"]);
    expect(focused!.context.reconsiderationEvents).toBeUndefined();
    const otherTrace = trace(events);
    otherTrace.resolutions[0]!.blockId = "b99";
    const [other] = buildJevTracePackets(corpus, otherTrace, ["entity"]);
    expect(other!.context.reconsiderationEvents).toEqual([{ eventIndex: 2, ...revised }]);
  });

  it("preserves the legacy packet shape when no reconsideration event exists", () => {
    const [packet] = buildJevTracePackets(corpus, trace([comparison("r0", false)]), ["entity"]);
    expect(packet!.context).not.toHaveProperty("reconsiderationEvents");
    expect(packet!.focus).not.toContain("provisional");
    expect(packet!.limitations).toHaveLength(1);
  });
});
