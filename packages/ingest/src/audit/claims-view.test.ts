import { describe, expect, it } from "vitest";
import { sha256 } from "../lib/hash";
import {
  parseClaimViewStatuses,
  projectChapterClaims,
  reviewDecisionsFromPayload,
  type StoredFactClaim,
} from "./claims-view";

// Invented fixture: a lighthouse keeper, her lamp and a harbor town.
const quotes = {
  lamp: "Ilse trimmed the brass lamp at dusk.",
  toll: "The harbor toll was two shells a crate.",
  oath: "Ilse swore the keeper's oath to Varrow.",
};
const run = "run-latest";

const claim = (overrides: Partial<StoredFactClaim>): StoredFactClaim => ({
  claimId: "claim-lamp", claimKind: "observation", extractionRunId: run,
  ownerEntityId: "entity-ilse", otherEntityId: null, predicate: null,
  readerText: "Ilse tends the lamp.", epistemicStatus: "observed", publicationState: "published",
  visibleFromChapter: 4, sourceBlockId: "b2", evidenceTextHash: sha256(quotes.lamp), adjudication: null,
  ...overrides,
});

const reviewPayload = {
  componentCount: 2,
  identityOwnedCandidateIds: ["c0:entity:primary:entity:ilse"],
  rejectedCandidateIds: ["c0:claim-recall-observation:obs:toll-cost", "c0:relationship:rel:oath-dependent"],
  reviews: [
    {
      componentHandle: "component:a", componentKind: "entity",
      candidateIds: ["c0:observation:obs:lamp", "c0:claim-recall-observation:obs:toll-cost"],
      decisions: [[0, "accept", "The lamp sentence supports it."], [1, "reject", "Owner does not fit the toll."]],
      toolTrace: [{
        toolName: "get_component_source", arguments: { candidateIndexes: [0, 1] },
        result: {
          candidates: [
            { candidateIndex: 0, targetBlockId: "b2", evidenceQuote: quotes.lamp,
              subject: { name: "Ilse", kind: "person", objectHandle: "object:0",
                reviewedIdentityContext: { exactSource: "PRIVATE EXCERPT ONE" } } },
            { candidateIndex: 1, targetBlockId: "b5", evidenceQuote: quotes.toll,
              subject: { name: "shell", kind: "item",
                currentChapterReviewedIdentity: { origin: { exactSource: "PRIVATE EXCERPT TWO" } } } },
          ],
          sourceBlocks: [{ blockId: "b2", role: "target", kind: "paragraph", text: "PRIVATE BLOCK TEXT" }],
        },
      }],
      cacheHit: false,
    },
    {
      componentHandle: "component:b", componentKind: "edge",
      candidateIds: ["c1:relationship:rel:oath", "c0:relationship:rel:oath-dependent"],
      decisions: [[0, "accept", "The oath is explicit."], [1, "accept", "Accepted but its endpoint was not."]],
      toolTrace: [{
        toolName: "get_component_source", arguments: { candidateIndexes: [0, 1] },
        result: { candidates: [
          { candidateIndex: 0, targetBlockId: "b7", evidenceQuote: quotes.oath,
            subject: { name: "Ilse", kind: "person" }, object: { name: "Varrow", kind: "place" } },
          { candidateIndex: 1, targetBlockId: "b7", evidenceQuote: quotes.oath,
            subject: { name: "Ilse", kind: "person" }, object: { status: "not_in_registry" } },
        ] },
      }],
      cacheHit: true,
    },
  ],
};

const presented = new Map([
  ["entity-ilse", { slug: "ilse", name: "Ilse" }],
  ["entity-varrow", { slug: "varrow", name: "Varrow" }],
]);
const blockOrder = new Map([["b2", 2], ["b5", 5], ["b7", 7]]);

describe("chapter claims audit view", () => {
  it("reads stored review decisions without the cards' private source excerpts", () => {
    const review = reviewDecisionsFromPayload(reviewPayload, run);
    expect(review.status).toBe("recorded");
    expect(review.identityOwnedCount).toBe(1);
    expect(review.decisions).toHaveLength(4);
    expect(review.decisions[1]).toMatchObject({ runId: run,
      candidateId: "c0:claim-recall-observation:obs:toll-cost", decision: "reject",
      rationale: "Owner does not fit the toll.", removedByReview: true, sourceBlockId: "b5",
      evidenceTextHash: sha256(quotes.toll), subject: { name: "shell", kind: "item", status: null },
    });
    expect(JSON.stringify(review)).not.toMatch(/PRIVATE|brass lamp|harbor toll/u);
    expect(reviewDecisionsFromPayload(null)).toMatchObject({ status: "not_recorded", decisions: [] });
    expect(reviewDecisionsFromPayload({ reviews: [{ componentHandle: 3 }] }))
      .toMatchObject({ status: "unparseable", decisions: [] });
  });

  it("joins an accepted decision to a stored claim only on a unique exact evidence span and kind of the same run", () => {
    const review = reviewDecisionsFromPayload(reviewPayload, run);
    const oath = claim({ claimId: "claim-oath", claimKind: "relationship", otherEntityId: "entity-varrow",
      predicate: "swore_oath_to", sourceBlockId: "b7", evidenceTextHash: sha256(quotes.oath),
      readerText: "Ilse swore an oath to Varrow." });
    const olderRun = claim({ claimId: "claim-old", extractionRunId: "run-older",
      adjudication: { action: "supersede", reasonCode: "rebuild", replacementClaimId: "claim-lamp",
        recordedAt: new Date("2026-01-02T00:00:00Z") } });
    const lampDetail = claim({ claimId: "claim-lamp-detail", claimKind: "structured_detail", predicate: "component",
      readerText: "The lamp is brass." });
    const result = projectChapterClaims({ claims: [oath, claim({}), lampDetail, olderRun], reviews: review.decisions,
      presented, blockOrder });
    expect(result.counts).toMatchObject({ storedClaims: 4, reviewDecisions: 4, joinedOnEvidence: 2, shown: 6 });
    expect(review.decisions.map((decision) => decision.cardKind)).toEqual([null, null, "relationship", "relationship"]);
    const lamp = result.rows.find((row) => row.claimId === "claim-lamp")!;
    expect(lamp).toMatchObject({ candidateId: "c0:observation:obs:lamp", status: "published",
      owner: { entityId: "entity-ilse", slug: "ilse", name: "Ilse" }, link: "unique_exact_evidence_span_and_kind",
      review: { decision: "accept", reason: "The lamp sentence supports it.", componentKind: "entity" } });
    expect(lamp.sameEvidence).toBeUndefined();
    // Same span, other kind: the detail has no accepted detail decision to join.
    expect(result.rows.find((row) => row.claimId === "claim-lamp-detail")).toMatchObject({ candidateId: null,
      review: null, kind: "structured_detail", predicate: "component",
      sameEvidence: { claimIds: ["claim-lamp", "claim-old"], candidateIds: ["c0:observation:obs:lamp"] } });
    // Two accepted decisions share the oath span, but the removed one never became a claim.
    expect(result.rows.find((row) => row.claimId === "claim-oath")).toMatchObject({
      candidateId: "c1:relationship:rel:oath", predicate: "swore_oath_to", other: { slug: "varrow" },
      review: { decision: "accept", reason: "The oath is explicit.", shown: { object: { name: "Varrow" } } } });
    expect(result.rows.find((row) => row.candidateId === "c0:relationship:rel:oath-dependent"))
      .toMatchObject({ status: "rejected", claimId: null, review: { decision: "accept", removedByReview: true },
        sameEvidence: { claimIds: ["claim-oath"], candidateIds: ["c1:relationship:rel:oath"] } });
    expect(result.rows.find((row) => row.candidateId === "c0:claim-recall-observation:obs:toll-cost"))
      .toMatchObject({ status: "rejected", owner: null, sourceBlockIds: ["b5"], sameEvidence: undefined });
    // A claim of another run never joins, even on the same span.
    expect(result.rows.find((row) => row.claimId === "claim-old"))
      .toMatchObject({ status: "superseded", link: null, review: null });
    expect(result.rows.map((row) => row.sourceBlockIds[0])).toEqual(["b2", "b2", "b2", "b5", "b7", "b7"]);
    // Two stored claims of one kind on one span: neither joins its decision.
    const twice = projectChapterClaims({ claims: [claim({}), claim({ claimId: "claim-lamp-2" })],
      reviews: review.decisions, presented, blockOrder });
    expect(twice.counts.joinedOnEvidence).toBe(0);
    expect(twice.rows.filter((row) => row.claimId).map((row) => row.link)).toEqual([null, null]);
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|brass lamp|harbor toll|keeper's oath/u);
  });

  it("lists a later blocked run's decisions once, under that run, beside the claims of the run that stored them", () => {
    // run-latest stored the claims; run-blocked reviewed the same candidates
    // afterwards but published nothing.
    const stored = reviewDecisionsFromPayload(reviewPayload, run).decisions;
    const blocked = reviewDecisionsFromPayload(reviewPayload, "run-blocked").decisions;
    const oath = claim({ claimId: "claim-oath", claimKind: "relationship", otherEntityId: "entity-varrow",
      predicate: "swore_oath_to", sourceBlockId: "b7", evidenceTextHash: sha256(quotes.oath) });
    const result = projectChapterClaims({ claims: [claim({}), oath], reviews: [...blocked, ...stored],
      presented, blockOrder });
    expect(result.counts).toMatchObject({ storedClaims: 2, reviewDecisions: 8, joinedOnEvidence: 2, shown: 8 });
    // Each stored claim meets its own run's decision.
    expect(result.rows.filter((row) => row.claimId).map((row) => [row.claimId, row.candidateId, row.extractionRunId]))
      .toEqual([["claim-lamp", "c0:observation:obs:lamp", run], ["claim-oath", "c1:relationship:rel:oath", run]]);
    // Every decision is exactly one row, named by its run.
    const decisionRows = result.rows.filter((row) => row.review)
      .map((row) => `${row.extractionRunId} ${row.candidateId}`).sort();
    expect(decisionRows).toEqual([...stored, ...blocked].map((d) => `${d.runId} ${d.candidateId}`).sort());
    expect(new Set(decisionRows).size).toBe(8);
    expect(result.rows.find((row) => row.extractionRunId === "run-blocked" && row.candidateId === "c0:observation:obs:lamp"))
      .toMatchObject({ claimId: null, status: "accepted", link: null, review: { decision: "accept" } });
  });

  it("filters by status and by page, matching card-only rows on exact designation text", () => {
    const review = reviewDecisionsFromPayload(reviewPayload, run);
    const retracted = claim({ claimId: "claim-retracted", adjudication: { action: "retract",
      reasonCode: "unsupported", replacementClaimId: null, recordedAt: new Date("2026-01-03T00:00:00Z") } });
    const input = { claims: [claim({}), retracted], reviews: review.decisions, presented, blockOrder };
    const rejected = projectChapterClaims({ ...input, statuses: ["rejected", "retracted"] });
    expect(rejected.rows.map((row) => [row.status, row.claimId ?? row.candidateId])).toEqual([
      ["retracted", "claim-retracted"],
      ["rejected", "c0:claim-recall-observation:obs:toll-cost"],
      ["rejected", "c0:relationship:rel:oath-dependent"],
    ]);
    // Two stored claims share the lamp span, so its decision stays a separate, accepted row.
    expect(rejected.counts.byStatus).toEqual({ published: 1, retracted: 1, rejected: 2, accepted: 2 });
    const shell = projectChapterClaims({ ...input, entity: { slugs: new Set(["shell"]), names: new Set(["shell"]) } });
    expect(shell.rows.map((row) => [row.candidateId, row.entityMatch])).toEqual([
      ["c0:claim-recall-observation:obs:toll-cost", "reviewed_card_designation_text"]]);
    const ilse = projectChapterClaims({ ...input, entity: { slugs: new Set(["ilse"]), names: new Set(["Ilse"]) } });
    expect(ilse.rows.map((row) => [row.claimId ?? row.candidateId, row.entityMatch])).toEqual([
      ["c0:observation:obs:lamp", "reviewed_card_designation_text"],
      ["claim-lamp", "page_slug"], ["claim-retracted", "page_slug"],
      ["c0:relationship:rel:oath-dependent", "reviewed_card_designation_text"],
      ["c1:relationship:rel:oath", "reviewed_card_designation_text"]]);
  });

  it("accepts only known statuses", () => {
    expect(parseClaimViewStatuses(undefined)).toBeUndefined();
    expect(parseClaimViewStatuses("rejected, published")).toEqual(["rejected", "published"]);
    expect(() => parseClaimViewStatuses("dropped")).toThrow("DATABASE_AUDIT_CLAIM_STATUS_INVALID");
    expect(() => parseClaimViewStatuses(",")).toThrow("DATABASE_AUDIT_CLAIM_STATUS_INVALID");
  });
});
