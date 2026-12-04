import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sha256 } from "../lib/hash";
import type { ChapterAssignmentDecision, ReviewedMentionBinding } from "./identity-review";
import {
  buildReviewedIdentityContext,
  type AcceptedIdentityComparison,
  type ReviewedIdentityContextInput,
} from "./identity-context";

const bookId = randomUUID();
const documentId = randomUUID();
const runId = randomUUID();
const modelVersionId = randomUUID();
const continuingId = randomUUID();
const originalId = randomUUID();

const blockTexts = [
  "🕯 Zhou looked at the mirror.",
  "The original Klein studied for university.",
  "Klein remembered the examination.",
];
const blocks = blockTexts.map((text, index) => ({
  databaseId: randomUUID(),
  id: `b${index}`,
  order: index,
  kind: "paragraph" as const,
  text,
  textHash: sha256(text),
  startCodePoint: index * 100,
  endCodePoint: index * 100 + [...text].length,
}));

const finalDecisions: ChapterAssignmentDecision[] = [
  { referentHandle: "r0", decision: "existing", targetHandle: "p0", designationKind: null, designationText: null, rationale: "Accepted." },
  { referentHandle: "r1", decision: "new", targetHandle: null, designationKind: "name", designationText: "Klein", rationale: "Accepted." },
  { referentHandle: "r2", decision: "existing", targetHandle: "r1", designationKind: null, designationText: null, rationale: "Accepted." },
  { referentHandle: "r3", decision: "unresolved", targetHandle: null, designationKind: null, designationText: null, rationale: "Insufficient source." },
];
const mentionBindings: ReviewedMentionBinding[] = [
  { referentHandle: "r0", candidateId: "e0", entityRef: "prior:0", text: "Zhou", blockId: "b0", evidenceQuote: "Zhou looked", designation: null },
  { referentHandle: "r1", candidateId: "e1", entityRef: "new:0", text: "Klein", blockId: "b1", evidenceQuote: "The original Klein", designation: { text: "Klein", kind: "name" } },
  { referentHandle: "r2", candidateId: "e2", entityRef: "new:0", text: "Klein", blockId: "b2", evidenceQuote: "Klein remembered", designation: null },
];
const acceptedComparisons: AcceptedIdentityComparison[] = [
  { referentHandle: "r0", currentMeaning: "The continuing actor.", shownCompleteCurrentSourceBlockIds: ["b0"], inspectedCompleteCurrentSourceBlockIds: [], candidateBindings: [], comparisons: [] },
  {
    referentHandle: "r1", currentMeaning: "The original person with the university history.",
    shownCompleteCurrentSourceBlockIds: ["b0", "b1"], inspectedCompleteCurrentSourceBlockIds: ["b1"],
    candidateBindings: [{ candidateHandle: "c0", referentHandles: [], priorTarget: { candidateSetId: "set:1", candidateHandle: "candidate:0" } }],
    comparisons: [{ candidateHandle: "c0", candidateMeaning: "The continuing actor.", rationale: "The source distinguishes the actor from the person whose memories he sees.", relationship: "different_objects" }],
  },
  {
    referentHandle: "r2", currentMeaning: "The original person again.",
    shownCompleteCurrentSourceBlockIds: ["b2"], inspectedCompleteCurrentSourceBlockIds: [],
    candidateBindings: [{ candidateHandle: "c0", referentHandles: ["r1"], priorTarget: null }],
    comparisons: [{ candidateHandle: "c0", candidateMeaning: "The original person.", rationale: "The source continues the same person.", relationship: "same_object" }],
  },
  { referentHandle: "r3", currentMeaning: "An unidentified person.", shownCompleteCurrentSourceBlockIds: [], inspectedCompleteCurrentSourceBlockIds: [], candidateBindings: [], comparisons: [] },
];

function fixture(): ReviewedIdentityContextInput {
  return {
    bookId, chapter: 2, runId, documentId,
    documentContentHash: sha256(blockTexts.join("\n")),
    modelVersionId, reviewInputHash: sha256("review input"),
    sourceBlocks: blocks, finalDecisions, mentionBindings,
    finalEntityIdByRef: new Map([["prior:0", continuingId], ["new:0", originalId]]),
    acceptedComparisons,
    priorCandidateBindings: [{ candidateSetId: "set:1", candidateHandle: "candidate:0", entityId: continuingId, bookId, boundaryChapter: 1 }],
  };
}

describe("reviewed identity context mapping", () => {
  it("maps accepted contextual and named occurrences to final IDs and exact quote coordinates", () => {
    const output = buildReviewedIdentityContext(fixture());
    expect(output.occurrences).toHaveLength(3);
    expect(output.occurrences[0]).toMatchObject({
      entityId: continuingId,
      designation: null,
      occurrenceText: "Zhou",
      startCodePoint: 2,
      endCodePoint: 13,
      reviewedMeaning: "The continuing actor.",
      shownCompleteCurrentSources: [{ sourceBlockId: "b0" }],
      inspectedCompleteCurrentSources: [],
    });
    expect(output.occurrences[0]!.exactTextHash).toBe(sha256("Zhou looked"));
    expect(output.occurrences[1]).toMatchObject({
      entityId: originalId,
      sourceBlockDatabaseId: blocks[1]!.databaseId,
      shownCompleteCurrentSources: [{ sourceBlockId: "b0" }, { sourceBlockId: "b1" }],
      inspectedCompleteCurrentSources: [{ sourceBlockId: "b1" }],
    });
    expect(output.occurrences[2]!.entityId).toBe(originalId);
    expect(output.occurrences.some((row) => row.referentHandle === "r3")).toBe(false);
    expect(output.distinctions).toHaveLength(1);
    expect(output.distinctions[0]).toMatchObject({
      subjectEntityId: originalId,
      candidateEntityId: continuingId,
      sourceOccurrenceCandidateId: "e1",
      comparisonIndex: 0,
      candidateBinding: {
        candidateHandle: "c0",
        referentHandles: [],
        priorTarget: { candidateSetId: "set:1", candidateHandle: "candidate:0" },
      },
      priorCandidateProvenance: {
        candidateSetId: "set:1", candidateHandle: "candidate:0",
        entityId: continuingId, bookId, boundaryChapter: 1,
      },
      rationale: acceptedComparisons[1]!.comparisons[0]!.rationale,
    });
    expect([output.distinctions[0]!.leftEntityId, output.distinctions[0]!.rightEntityId])
      .toEqual([continuingId, originalId].sort());
    expect(output.distinctions[0]!.candidateBinding.judgmentContext).toBeUndefined();
  });

  it("keeps an alternate candidate handle bound to the same final prior ID", () => {
    const input = fixture();
    input.acceptedComparisons = [input.acceptedComparisons[0]!, {
      ...input.acceptedComparisons[1]!,
      candidateBindings: [{ candidateHandle: "c7", referentHandles: ["r0"], priorTarget: { candidateSetId: "set:1", candidateHandle: "candidate:0" } }],
      comparisons: [{ ...input.acceptedComparisons[1]!.comparisons[0]!, candidateHandle: "c7" }],
    }, ...input.acceptedComparisons.slice(2)];
    expect(buildReviewedIdentityContext(input).distinctions[0]!.candidateEntityId)
      .toBe(continuingId);
  });

  it("rejects absent, foreign, or wrong-boundary prior candidate provenance", () => {
    const absent = fixture();
    absent.priorCandidateBindings = [];
    expect(() => buildReviewedIdentityContext(absent)).toThrow("IDENTITY_CONTEXT_PRIOR_CANDIDATE_NOT_EXPOSED");
    const foreign = fixture();
    foreign.priorCandidateBindings = [{ ...foreign.priorCandidateBindings[0]!, bookId: randomUUID() }];
    expect(() => buildReviewedIdentityContext(foreign)).toThrow("IDENTITY_CONTEXT_PRIOR_BINDING_INVALID");
    const future = fixture();
    future.priorCandidateBindings = [{ ...future.priorCandidateBindings[0]!, boundaryChapter: 2 }];
    expect(() => buildReviewedIdentityContext(future)).toThrow("IDENTITY_CONTEXT_PRIOR_BINDING_INVALID");
  });

  it("fails closed on nonunique contextual evidence or a missing accepted binding", () => {
    const repeated = fixture();
    const text = "Zhou looked, then Zhou looked again.";
    repeated.sourceBlocks = [{ ...blocks[0]!, text, textHash: sha256(text), endCodePoint: [...text].length }, ...blocks.slice(1)];
    expect(() => buildReviewedIdentityContext(repeated)).toThrow("IDENTITY_CONTEXT_MENTION_SPAN_NOT_UNIQUE");
    const missing = fixture();
    missing.mentionBindings = missing.mentionBindings.slice(1);
    expect(() => buildReviewedIdentityContext(missing)).toThrow("IDENTITY_CONTEXT_MENTION_MISSING");
    const unmapped = fixture();
    unmapped.finalEntityIdByRef = new Map([["prior:0", continuingId]]);
    expect(() => buildReviewedIdentityContext(unmapped)).toThrow("IDENTITY_CONTEXT_FINAL_ID_MISSING");
    const changedSource = fixture();
    changedSource.sourceBlocks = [{ ...blocks[0]!, textHash: sha256("different source") }, ...blocks.slice(1)];
    expect(() => buildReviewedIdentityContext(changedSource)).toThrow("IDENTITY_CONTEXT_SOURCE_INVALID");
  });

  it("rejects final-review conflicts rather than dropping a contradictory distinction", () => {
    const sameId = fixture();
    sameId.finalEntityIdByRef = new Map([["prior:0", originalId], ["new:0", originalId]]);
    sameId.priorCandidateBindings = [{ ...sameId.priorCandidateBindings[0]!, entityId: originalId }];
    expect(() => buildReviewedIdentityContext(sameId)).toThrow("IDENTITY_CONTEXT_DIFFERENT_OBJECTS_FINAL_ID_CONFLICT");
    const foreignFullBlock = fixture();
    foreignFullBlock.acceptedComparisons = [foreignFullBlock.acceptedComparisons[0]!, {
      ...foreignFullBlock.acceptedComparisons[1]!, shownCompleteCurrentSourceBlockIds: ["other-chapter"],
    }, ...foreignFullBlock.acceptedComparisons.slice(2)];
    expect(() => buildReviewedIdentityContext(foreignFullBlock)).toThrow("IDENTITY_CONTEXT_SHOWN_SOURCE_MISSING");
  });

  it("retains quote evidence when only clipped context, not a complete block, was shown", () => {
    const input = fixture();
    input.acceptedComparisons = [input.acceptedComparisons[0]!, {
      ...input.acceptedComparisons[1]!,
      shownCompleteCurrentSourceBlockIds: [],
      inspectedCompleteCurrentSourceBlockIds: [],
    }, ...input.acceptedComparisons.slice(2)];
    const output = buildReviewedIdentityContext(input);
    expect(output.occurrences[1]).toMatchObject({
      exactText: "The original Klein",
      exactTextHash: sha256("The original Klein"),
      shownCompleteCurrentSources: [],
      inspectedCompleteCurrentSources: [],
    });
    expect(output.distinctions[0]).toMatchObject({
      shownCompleteCurrentSources: [], inspectedCompleteCurrentSources: [],
    });
  });

  it("keeps retained row provenance while publishing a revised meaning and a fresh row", () => {
    const input = fixture();
    input.acceptedComparisons = [input.acceptedComparisons[0]!, {
      ...input.acceptedComparisons[1]!,
      currentMeaning: "The original person understood in later source.",
      meaningShownCompleteCurrentSourceBlockIds: ["b2"],
      meaningInspectedCompleteCurrentSourceBlockIds: ["b2"],
      rowSubjectMeanings: { c0: "The original person with the university history." },
      candidateBindings: [...input.acceptedComparisons[1]!.candidateBindings,
        { candidateHandle: "revision:r1:0", referentHandles: ["r0"], priorTarget: null }],
      comparisons: [...input.acceptedComparisons[1]!.comparisons,
        { candidateHandle: "revision:r1:0", candidateMeaning: "The continuing actor.",
          rationale: "Later source explicitly separates the histories.", relationship: "different_objects",
          shownCompleteCurrentSourceBlockIds: ["b2"], inspectedCompleteCurrentSourceBlockIds: ["b2"] }],
    }, ...input.acceptedComparisons.slice(2)];
    const output = buildReviewedIdentityContext(input);
    expect(output.occurrences[1]).toMatchObject({
      reviewedMeaning: "The original person understood in later source.",
      shownCompleteCurrentSources: [{ sourceBlockId: "b2" }],
      inspectedCompleteCurrentSources: [{ sourceBlockId: "b2" }],
    });
    expect(output.distinctions).toHaveLength(2);
    expect(output.distinctions[0]).toMatchObject({
      currentMeaning: "The original person with the university history.",
      shownCompleteCurrentSources: [{ sourceBlockId: "b0" }, { sourceBlockId: "b1" }],
      inspectedCompleteCurrentSources: [{ sourceBlockId: "b1" }],
    });
    expect(output.distinctions[0]!.candidateBinding.judgmentContext).toMatchObject({
      currentMeaning: "The original person with the university history.",
      shownCompleteCurrentSources: [{ sourceBlockId: "b0" }, { sourceBlockId: "b1" }],
      inspectedCompleteCurrentSources: [{ sourceBlockId: "b1" }],
    });
    expect(output.distinctions[1]).toMatchObject({
      currentMeaning: "The original person understood in later source.",
      shownCompleteCurrentSources: [{ sourceBlockId: "b2" }],
      inspectedCompleteCurrentSources: [{ sourceBlockId: "b2" }],
    });
    expect(output.distinctions[1]!.candidateBinding.judgmentContext).toMatchObject({
      currentMeaning: "The original person understood in later source.",
      shownCompleteCurrentSources: [{ sourceBlockId: "b2" }],
      inspectedCompleteCurrentSources: [{ sourceBlockId: "b2" }],
    });
  });

  it("projects replacement handles' preserved subject meaning into durable row context", () => {
    const input = fixture();
    const original = input.acceptedComparisons[1]!;
    const replacementHandles = ["revision:r2:r1:0:0", "revision:r2:r1:0:1"];
    input.acceptedComparisons = [input.acceptedComparisons[0]!, {
      ...original,
      currentMeaning: "Aggregate subject meaning.",
      rowSubjectMeanings: {
        c0: "Unrelated retained row meaning.",
        [replacementHandles[0]!]: "Specific old row subject meaning.",
        [replacementHandles[1]!]: "Specific old row subject meaning.",
      },
      candidateBindings: [...original.candidateBindings,
        ...replacementHandles.map((candidateHandle) => ({ candidateHandle, referentHandles: ["r0"], priorTarget: null }))],
      comparisons: [...original.comparisons,
        ...replacementHandles.map((candidateHandle) => ({ candidateHandle,
          candidateMeaning: "The continuing actor.", rationale: "Fresh source-backed difference.",
          relationship: "different_objects" as const,
          shownCompleteCurrentSourceBlockIds: ["b1"], inspectedCompleteCurrentSourceBlockIds: [] }))],
    }, ...input.acceptedComparisons.slice(2)];
    const output = buildReviewedIdentityContext(input);
    expect(output.distinctions.map((row) => row.candidateHandle))
      .toEqual(["c0", ...replacementHandles]);
    expect(output.distinctions.map((row) => row.currentMeaning))
      .toEqual(["Unrelated retained row meaning.", "Specific old row subject meaning.", "Specific old row subject meaning."]);
    expect(output.distinctions.map((row) => row.candidateBinding.judgmentContext?.currentMeaning))
      .toEqual(["Unrelated retained row meaning.", "Specific old row subject meaning.", "Specific old row subject meaning."]);
  });

  it("persists retained row exposure when reconsideration keeps the same wording", () => {
    const input = fixture();
    input.acceptedComparisons = [input.acceptedComparisons[0]!, {
      ...input.acceptedComparisons[1]!,
      meaningShownCompleteCurrentSourceBlockIds: ["b0", "b1", "b2"],
      meaningInspectedCompleteCurrentSourceBlockIds: ["b1", "b2"],
    }, ...input.acceptedComparisons.slice(2)];
    const output = buildReviewedIdentityContext(input);
    expect(output.occurrences[1]!.shownCompleteCurrentSources.map((source) => source.sourceBlockId))
      .toEqual(["b0", "b1", "b2"]);
    expect(output.distinctions[0]!.candidateBinding.judgmentContext).toMatchObject({
      currentMeaning: input.acceptedComparisons[1]!.currentMeaning,
      shownCompleteCurrentSources: [{ sourceBlockId: "b0" }, { sourceBlockId: "b1" }],
      inspectedCompleteCurrentSources: [{ sourceBlockId: "b1" }],
    });
  });

  it("reports comparisons with known unresolved endpoints without inventing IDs", () => {
    const input = fixture();
    input.acceptedComparisons = [
      ...input.acceptedComparisons.slice(0, 2),
      {
        ...input.acceptedComparisons[2]!,
        candidateBindings: [
          ...input.acceptedComparisons[2]!.candidateBindings,
          { candidateHandle: "c1", referentHandles: ["r3"], priorTarget: null },
        ],
        comparisons: [
          ...input.acceptedComparisons[2]!.comparisons,
          { candidateHandle: "c1", candidateMeaning: "An unidentified person.", rationale: "They are distinct in the source.", relationship: "different_objects" },
        ],
      },
      {
        ...input.acceptedComparisons[3]!,
        candidateBindings: [{ candidateHandle: "c0", referentHandles: ["r1"], priorTarget: null }],
        comparisons: [{ candidateHandle: "c0", candidateMeaning: "The original person.", rationale: "This mention remains unresolved.", relationship: "uncertain" }],
      },
    ];
    const output = buildReviewedIdentityContext(input);
    expect(output.distinctions).toHaveLength(1);
    expect(output.withoutPublishedPair).toEqual([
      { referentHandle: "r2", candidateHandle: "c1", relationship: "different_objects", reason: "unresolved_candidate" },
      { referentHandle: "r3", candidateHandle: "c0", relationship: "uncertain", reason: "unresolved_subject" },
    ]);
    const foreignHandle = fixture();
    foreignHandle.acceptedComparisons = [foreignHandle.acceptedComparisons[0]!, {
      ...foreignHandle.acceptedComparisons[1]!,
      candidateBindings: [{ candidateHandle: "c0", referentHandles: ["unknown"], priorTarget: null }],
    }, ...foreignHandle.acceptedComparisons.slice(2)];
    expect(() => buildReviewedIdentityContext(foreignHandle))
      .toThrow("IDENTITY_CONTEXT_CANDIDATE_REFERENT_UNKNOWN");
  });
});

describe("reviewed duplicate-prior signals", () => {
  const duplicateId = randomUUID();
  // r0 is bound to prior candidate:0 (same) and shown a second prior,
  // candidate:1, which it marks uncertain: the shape the window prompt asks
  // for when it reports the two priors as one entity.
  function duplicateFixture(
    rows: { c1: "same_object" | "uncertain" | "different_objects"; c1Target?: string | null } = { c1: "uncertain" },
  ): ReviewedIdentityContextInput {
    const input = fixture();
    const c1Target = rows.c1Target === undefined ? "candidate:1" : rows.c1Target;
    input.priorCandidateBindings = [...input.priorCandidateBindings,
      { candidateSetId: "set:1", candidateHandle: "candidate:1", entityId: duplicateId, bookId, boundaryChapter: 1 },
      { candidateSetId: "set:1", candidateHandle: "candidate:2", entityId: continuingId, bookId, boundaryChapter: 1 }];
    input.acceptedComparisons = [{
      ...input.acceptedComparisons[0]!,
      candidateBindings: [
        { candidateHandle: "c0", referentHandles: [], priorTarget: { candidateSetId: "set:1", candidateHandle: "candidate:0" } },
        { candidateHandle: "c1", referentHandles: c1Target ? [] : ["r1"],
          priorTarget: c1Target ? { candidateSetId: "set:1", candidateHandle: c1Target } : null },
      ],
      comparisons: [
        { candidateHandle: "c0", candidateMeaning: "The continuing actor.", rationale: "Same actor.", relationship: "same_object" },
        { candidateHandle: "c1", candidateMeaning: "A second page for the actor.", rationale: "Possibly the same actor.", relationship: rows.c1 },
      ],
    }, ...input.acceptedComparisons.slice(1)];
    return input;
  }
  const signal = { referentHandle: "r0", priorHandles: ["c1", "c0"] as [string, string], rationale: "Both priors are the actor." };

  it("records a consistent signal as a kept/other pair with mechanical ID order", () => {
    const input = duplicateFixture();
    input.priorDuplicateSignals = [signal];
    const output = buildReviewedIdentityContext(input);
    expect(output.duplicatesSkipped).toEqual([]);
    expect(output.duplicates).toHaveLength(1);
    expect(output.duplicates[0]).toMatchObject({
      referentHandle: "r0",
      keptCandidateHandle: "c0",
      otherCandidateHandle: "c1",
      keptEntityId: continuingId,
      otherEntityId: duplicateId,
      keptPriorProvenance: { candidateHandle: "candidate:0", entityId: continuingId },
      otherPriorProvenance: { candidateHandle: "candidate:1", entityId: duplicateId },
      currentMeaning: "The continuing actor.",
      keptCandidateMeaning: "The continuing actor.",
      otherCandidateMeaning: "A second page for the actor.",
      rationale: "Both priors are the actor.",
    });
    expect([output.duplicates[0]!.leftEntityId, output.duplicates[0]!.rightEntityId])
      .toEqual([continuingId, duplicateId].sort());
    // A duplicate is not a distinction, and the existing distinction stays.
    expect(output.distinctions).toHaveLength(1);
  });

  it("records nothing without signals", () => {
    const output = buildReviewedIdentityContext(duplicateFixture());
    expect(output.duplicates).toEqual([]);
    expect(output.duplicatesSkipped).toEqual([]);
  });

  it("skips signals whose rows do not carry the stated judgment, with the mechanical reason", () => {
    const cases: [ReviewedIdentityContextInput, string][] = [];
    const unknownVia = duplicateFixture();
    unknownVia.priorDuplicateSignals = [{ ...signal, referentHandle: "r9" }];
    cases.push([unknownVia, "via_unresolved"]);
    const unresolvedVia = duplicateFixture();
    unresolvedVia.priorDuplicateSignals = [{ ...signal, referentHandle: "r3" }];
    cases.push([unresolvedVia, "via_unresolved"]);
    const missingRow = duplicateFixture();
    missingRow.priorDuplicateSignals = [{ ...signal, priorHandles: ["c0", "c9"] }];
    cases.push([missingRow, "row_missing"]);
    const bothUncertain = duplicateFixture();
    bothUncertain.acceptedComparisons = [{
      ...bothUncertain.acceptedComparisons[0]!,
      comparisons: bothUncertain.acceptedComparisons[0]!.comparisons.map((row) => ({ ...row, relationship: "uncertain" as const })),
    }, ...bothUncertain.acceptedComparisons.slice(1)];
    bothUncertain.priorDuplicateSignals = [signal];
    cases.push([bothUncertain, "rows_inconsistent"]);
    const distinct = duplicateFixture({ c1: "different_objects" });
    distinct.priorDuplicateSignals = [signal];
    cases.push([distinct, "rows_inconsistent"]);
    const currentChapter = duplicateFixture({ c1: "uncertain", c1Target: null });
    currentChapter.priorDuplicateSignals = [signal];
    cases.push([currentChapter, "prior_unbound"]);
    const alias = duplicateFixture({ c1: "uncertain", c1Target: "candidate:2" });
    alias.priorDuplicateSignals = [signal];
    cases.push([alias, "same_entity"]);
    for (const [input, reason] of cases) {
      const output = buildReviewedIdentityContext(input);
      expect(output.duplicates, reason).toEqual([]);
      expect(output.duplicatesSkipped, reason).toEqual([
        { referentHandle: input.priorDuplicateSignals![0]!.referentHandle,
          priorHandles: input.priorDuplicateSignals![0]!.priorHandles, reason },
      ]);
    }
  });

  it("records a repeated pair once", () => {
    const input = duplicateFixture();
    input.priorDuplicateSignals = [signal, { ...signal, priorHandles: ["c0", "c1"], rationale: "Again." }];
    const output = buildReviewedIdentityContext(input);
    expect(output.duplicates).toHaveLength(1);
    expect(output.duplicatesSkipped).toEqual([
      { referentHandle: "r0", priorHandles: ["c0", "c1"], reason: "pair_repeated" },
    ]);
  });
});
