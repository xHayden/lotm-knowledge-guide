import { describe, expect, it } from "vitest";
import {
  isBatchedIdentityReview,
  summarizeBatchedIdentityAudit,
  type BatchedAuditInput,
} from "./entity-resolution-batched";

const card = (index: number, name: string) => ({
  candidateHandle: `candidate:${index}`,
  source: "prior_chapter",
  name,
  kind: "item",
});
const row = (id: string, name: string, cards: unknown[], tool: string) => ({
  referentCandidateId: id,
  proposedName: name,
  proposedKind: "item",
  blockId: "b1",
  candidateSet: cards,
  candidateToolInvocationId: tool,
});
const binding = (referentHandle: string, candidateId: string, text: string) => ({
  referentHandle,
  candidateId,
  text,
  blockId: "b1",
});
const decision = (r: string, m: string, cmp: Array<[string, string]>) => ({
  r,
  m,
  cmp: cmp.map(([h, rel]) => ({ h, hm: `meaning of ${h}`, rel })),
  ifNoPrior: "new",
  dk: null,
  dt: null,
});

// Invented chapter. Review handles are r0.. / p0..; window handles r1.. / p1..
function fixture(overrides: Partial<BatchedAuditInput> = {}): BatchedAuditInput {
  return {
    chapter: 4,
    detailMode: "all",
    pageHeadings: [
      { entityId: "page-clock", name: "Harbor Clock" },
      { entityId: "page-whistle", name: "Tin Whistle" },
      { entityId: "page-empty", name: "" },
    ],
    resolutionRows: [
      row("c-clock", "the clock", [card(0, "Harbor Clock"), card(1, "Tin Whistle")], "t0"),
      row("c-whistle", "a whistle", [card(0, "Tin Whistle"), {
        candidateHandle: "current:0", source: "current_chapter", name: "the clock", kind: "item",
      }], "t1"),
      row("c-mara", "Mara", [], "t2"),
      row("c-keeper", "the keeper", [], "t3"),
      row("c-shape", "a shape", [], "t4"),
    ],
    lookupResults: new Map<string, unknown>([
      ["t0", { candidates: [
        { entityRef: "e-clock", name: "Harbor Clock" },
        { entityRef: "e-whistle", name: "Tin Whistle" },
      ] }],
      ["t1", { candidates: [{ entityRef: "e-whistle", name: "Tin Whistle" }] }],
      ["t2", { candidates: [] }],
      ["t3", { candidates: [] }],
      ["t4", { candidates: [] }],
    ]),
    identityReview: {
      referentCount: 5,
      decisions: [
        { referentHandle: "r0", decision: "existing", targetHandle: "p0", designationKind: "provisional" },
        { referentHandle: "r1", decision: "new", targetHandle: null, designationKind: "provisional" },
        { referentHandle: "r2", decision: "new", targetHandle: null, designationKind: "name" },
        { referentHandle: "r3", decision: "existing", targetHandle: "r2", designationKind: "title" },
        { referentHandle: "r4", decision: "unresolved", targetHandle: null, designationKind: null },
      ],
      // The unresolved referent records no binding.
      mentionBindings: [
        binding("r0", "c-clock", "the clock"),
        binding("r1", "c-whistle", "a whistle"),
        binding("r2", "c-mara", "Mara"),
        binding("r3", "c-keeper", "the keeper"),
      ],
      toolTrace: [
        {
          toolName: "identity_batched_handles",
          arguments: { promptVersion: "test-prompt", model: "test-model", arm: {} },
          result: {
            referents: { r1: "r0", r2: "r1", r3: "r2", r4: "r3", r5: "r4" },
            priors: { p1: "p0", p2: "p1" },
          },
        },
        {
          toolName: "identity_batched_window",
          arguments: { window: "1 of 2", referents: ["r1", "r2", "r3"] },
          result: {
            invalid: [{ repairAttempt: 1 }],
            output: { priorDuplicates: [], decisions: [
              decision("r1", "the clock above the harbor office", [["p1", "same"]]),
              decision("r2", "a child's toy, unlike the Tin Whistle kept by the pilot", []),
              decision("r3", "the lighthouse keeper's daughter", [["r1", "different"]]),
            ] },
          },
        },
        {
          toolName: "identity_batched_window",
          arguments: { window: "2 of 2", referents: ["r4", "r5"] },
          result: {
            invalid: [],
            output: { priorDuplicates: [], decisions: [
              decision("r4", "the person tending the lamp", [["r3", "different"]]),
              decision("r5", "an outline in the fog", []),
            ] },
          },
        },
        {
          toolName: "identity_heading_collision",
          arguments: { collisions: [] },
          result: { added: [{ r: "r4", h: "r3" }], joined: ["k1"], conflicts: [], output: {} },
        },
      ],
    },
    ...overrides,
  };
}

describe("batched identity resolution audit", () => {
  it("recognizes only reviews that carry the batched handle map", () => {
    expect(isBatchedIdentityReview(fixture().identityReview)).toBe(true);
    const legacy = { decisions: [], toolTrace: [{ toolName: "read_source_blocks", arguments: {}, result: {} }] };
    expect(isBatchedIdentityReview(legacy)).toBe(false);
    expect(summarizeBatchedIdentityAudit({ ...fixture(), identityReview: legacy })).toBeNull();
    expect(summarizeBatchedIdentityAudit({ ...fixture(), identityReview: undefined })).toBeNull();
  });

  it("joins each referent to its window, meaning, decision, rows and uncompared candidates", () => {
    const view = summarizeBatchedIdentityAudit(fixture())!;
    expect(view.referents.map((referent) => [referent.handle, referent.reviewHandle, referent.window, referent.decision]))
      .toEqual([
        ["r1", "r0", "1 of 2", "same"],
        ["r2", "r1", "1 of 2", "new"],
        ["r3", "r2", "1 of 2", "new"],
        ["r4", "r3", "2 of 2", "same"],
        ["r5", "r4", "2 of 2", "unresolved"],
      ]);
    const clock = view.referents[0]!;
    expect(clock).toMatchObject({
      designationText: "the clock",
      referentCandidateId: "c-clock",
      meaning: "the clock above the harbor office",
      target: { handle: "p1", reviewHandle: "p0", heading: "Harbor Clock" },
      entity: { kind: "prior_entity", entityId: "e-clock", heading: "Harbor Clock", chapterMembers: ["r0"] },
    });
    expect(clock.comparisons).toEqual([{
      source: "window",
      targetKind: "prior_entity",
      handle: "p1",
      reviewHandle: "p0",
      entityId: "e-clock",
      heading: "Harbor Clock",
      verdict: "same",
      targetMeaning: "meaning of p1",
    }]);
    expect(clock.candidatesShownNotCompared).toEqual([{
      candidateHandle: "candidate:1",
      heading: "Tin Whistle",
      entityId: "e-whistle",
      reviewHandle: "p1",
      windowHandle: "p2",
    }]);
    // The unresolved referent has no stored binding and is bound by elimination.
    expect(view.referents[4]).toMatchObject({
      referentCandidateId: "c-shape",
      designationText: "a shape",
      entity: null,
      target: null,
    });
    expect(view.coverage).toMatchObject({
      priorHandlesBoundToEntities: true,
      referentsWithoutResolverRow: 0,
      pageHeadings: 2,
    });
  });

  it("flags by exact equality and counting only", () => {
    const view = summarizeBatchedIdentityAudit(fixture())!;
    const [clock, whistle, mara, keeper, shape] = view.referents;
    expect(clock!.flags).toEqual({
      newWithoutComparison: false,
      newMeaningNamesExistingHeading: false,
      differentVerdictYetJoined: false,
    });
    expect(whistle!.flags).toEqual({
      newWithoutComparison: true,
      newMeaningNamesExistingHeading: true,
      differentVerdictYetJoined: false,
    });
    expect(whistle!.flagDetails.existingHeadingsInMeaning).toEqual([
      { heading: "Tin Whistle", entityId: "page-whistle", shownAsCandidate: true },
    ]);
    // A new referent that compared something, with no heading in its meaning.
    expect(Object.values(mara!.flags)).toEqual([false, false, false]);
    // A different window row toward the referent the heading review then joined it to.
    expect(keeper!.flags.differentVerdictYetJoined).toBe(true);
    expect(keeper!.flagDetails.differentRowsJoined).toEqual([
      { handle: "r3", reviewHandle: "r2", heading: "Mara", source: "window" },
    ]);
    expect(keeper!.comparisons.map((comparison) => [comparison.source, comparison.verdict]))
      .toEqual([["window", "different"], ["heading_collision", "same"]]);
    // Unresolved with zero rows is not a "new" flag.
    expect(Object.values(shape!.flags)).toEqual([false, false, false]);
    expect(view.summary).toMatchObject({
      referents: 5,
      windows: 2,
      windowRepairs: 1,
      same: 2,
      new: 2,
      unresolved: 1,
      comparisonRows: 4,
      headingCollisionRows: 1,
      referentsWithoutWindowComparison: { total: 2, new: 1, same: 0, unresolved: 1 },
      flaggedReferents: 2,
      newWithoutComparison: 1,
      newMeaningNamesExistingHeading: 1,
      differentVerdictYetJoined: 1,
    });
    expect(view.summaryLines).toEqual([
      "chapter 4: 1 of 5 referents decided new with zero comparison rows (2 of 5 wrote zero window rows under any decision)",
      "chapter 4: 1 of 2 new referents have a meaning containing an existing page heading as an exact substring",
      "chapter 4: 1 of 5 referents carry a different row against an entity they were joined to",
    ]);
  });

  it("does not match a heading that differs in case", () => {
    const view = summarizeBatchedIdentityAudit(fixture({
      pageHeadings: [{ entityId: "page-whistle", name: "tin whistle" }],
    }))!;
    expect(view.summary.newMeaningNamesExistingHeading).toBe(0);
  });

  it("selects flagged referents for suspects and adds unresolved ones by default", () => {
    const suspects = summarizeBatchedIdentityAudit(fixture({ detailMode: "suspects" }))!;
    expect(suspects.referents.map((referent) => referent.reviewHandle)).toEqual(["r1", "r3"]);
    expect(suspects.summary.referents).toBe(5);
    const noteworthy = summarizeBatchedIdentityAudit(fixture({ detailMode: "noteworthy" }))!;
    expect(noteworthy.referents.map((referent) => referent.reviewHandle)).toEqual(["r1", "r3", "r4"]);
  });

  it("reports unavailable inputs instead of zero", () => {
    const withoutHeadings = summarizeBatchedIdentityAudit(fixture({ pageHeadings: null }))!;
    expect(withoutHeadings.summary.newMeaningNamesExistingHeading).toBeNull();
    expect(withoutHeadings.summaryLines[1]).toContain("unavailable");
    expect(withoutHeadings.coverage.pageHeadings).toBe("unavailable");

    // A lookup whose entry does not carry the card's name leaves prior handles unbound.
    const base = fixture();
    const lookupResults = new Map(base.lookupResults);
    lookupResults.set("t0", { candidates: [
      { entityRef: "e-other", name: "Brass Bell" },
      { entityRef: "e-whistle", name: "Tin Whistle" },
    ] });
    const unbound = summarizeBatchedIdentityAudit({ ...base, lookupResults })!;
    expect(unbound.coverage).toMatchObject({
      priorHandlesBoundToEntities: false,
      priorCardsWithoutLookupEntity: 1,
    });
    expect(unbound.referents[0]!.candidatesShownNotCompared).toBeNull();
    expect(unbound.referents[0]!.comparisons[0]).toMatchObject({ handle: "p1", entityId: null, heading: null });
    // The decisions and row flags do not depend on that binding.
    expect(unbound.summary.newWithoutComparison).toBe(1);
    expect(unbound.summary.differentVerdictYetJoined).toBe(1);
  });
});
