import { describe, expect, it } from "vitest";
import { reviewedIdentityDistinctions, reviewedIdentityDuplicates, type ReaderEntityPage } from "@lotm/db";
import type { ReviewedIdentityOccurrenceRow } from "../pipeline/identity-context-data";
import { sha256 } from "../lib/hash";
import { projectEntityPageAudit, projectReviewedIdentityHistory,
  reviewedIdentitySourceIntegrity } from "./database-inspector";

const page: ReaderEntityPage = {
  topic: { entityId: "item-1", slug: "lantern", name: "Lantern", firstKnownChapter: 1, kind: "item" },
  chapter: 2,
  overviewStatus: "evidence_fallback",
  summary: null,
  summaryChapter: null,
  summaryHistory: [],
  keyPoints: [],
  aliases: [],
  observations: [{
    id: "observation-1", chapter: 1, sequence: 0, text: "The lantern is brass.",
    quote: "a brass lantern", sourceParagraph: 3, importance: "context", status: "observed",
  }],
  structuredDetails: [{
    id: "detail-1", chapter: 2, sequence: 1, text: "The lantern has a glass window.",
    quote: "Its glass window", sourceParagraph: 4, importance: "notable", status: "observed",
    kind: "component", position: null, amount: null, unit: null,
  }],
  relationships: [],
  structuredConnections: [],
  contextualMentions: [],
  chapterUpdates: [{ snapshotId: "snapshot-1", chapter: 2, items: [{ text: "A glass window.", claimIds: ["detail-1"] }] }],
};

describe("read-only entity audit projection", () => {
  it("preserves the compact contract without details", () => {
    expect(projectEntityPageAudit(page)).toEqual({
      topic: page.topic, aliases: [], relationships: [], structuredConnections: [], contextualMentions: [],
    });
  });

  it("exposes source-backed facts and reader provenance only with details", () => {
    const before = structuredClone(page);
    const result = projectEntityPageAudit(page, true)!;
    expect(result).toMatchObject({
      chapter: 2, overviewStatus: "evidence_fallback", summary: null, summaryChapter: null,
      observations: page.observations, structuredDetails: page.structuredDetails,
      summaryHistory: [], chapterUpdates: page.chapterUpdates,
    });
    expect(page).toEqual(before);
    expect(result.observations).toBe(page.observations);
    expect(result.structuredDetails).toBe(page.structuredDetails);
  });

  it("distinguishes an unrequested entity from an unavailable page", () => {
    for (const details of [false, true]) {
      expect(projectEntityPageAudit(undefined, details)).toBeUndefined();
      expect(projectEntityPageAudit(null, details)).toBeNull();
    }
  });
});

type Occurrence = Omit<ReviewedIdentityOccurrenceRow, "sourceBlockText">;
type Distinction = typeof reviewedIdentityDistinctions.$inferSelect;
type Duplicate = typeof reviewedIdentityDuplicates.$inferSelect;
const occurrence = (overrides: Partial<Occurrence> = {}): Occurrence => ({
  id: "occ-1", bookId: "book-1", entityId: "raw-entity", ingestionRunId: "run-1",
  sourceDocumentId: "doc-1", sourceBlockId: "block-1", modelVersionId: "model-1",
  visibleFromChapter: 3, sourceContentHash: "document-hash",
  sourceBlockTextHash: sha256("A church stood here."), reviewInputHash: "review-hash",
  referentHandle: "r1", candidateId: "e1", entityRef: "prior:p1",
  occurrenceText: "A church", exactText: "A church", exactTextHash: sha256("A church"),
  startCodePoint: 0, endCodePoint: 8, designation: { text: "A church", kind: "name" },
  reviewedMeaning: "The original church occurrence.",
  shownCompleteCurrentSources: [{ sourceBlockId: "b1", sourceBlockDatabaseId: "block-1",
    textHash: sha256("A church stood here.") }], inspectedCompleteCurrentSources: [],
  createdAt: new Date("2026-01-01T00:00:00Z"), ...overrides,
});
const distinction = (overrides: Partial<Distinction> = {}): Distinction => ({
  id: "difference-1", bookId: "book-1", ingestionRunId: "run-1",
  originOccurrenceId: "occ-1", subjectEntityId: "raw-entity", candidateEntityId: "other-entity",
  leftEntityId: "other-entity", rightEntityId: "raw-entity", visibleFromChapter: 3,
  referentHandle: "r1", candidateHandle: "c0", comparisonIndex: 0,
  candidateBinding: { candidateHandle: "c0", referentHandles: ["r0"], priorTarget: null },
  priorCandidateProvenance: null, candidateMeaning: "The other church.",
  rationale: "The source separates them.", createdAt: new Date("2026-01-01T00:00:00Z"),
  ...overrides,
});
const priorReceipt = (candidateHandle: string, entityId: string) => ({
  candidateSetId: "set-1", candidateHandle, entityId, bookId: "book-1", boundaryChapter: 2 });
const duplicate = (overrides: Partial<Duplicate> = {}): Duplicate => ({
  id: "duplicate-1", bookId: "book-1", ingestionRunId: "run-1", originOccurrenceId: "occ-1",
  keptEntityId: "raw-entity", otherEntityId: "second-page", leftEntityId: "raw-entity",
  rightEntityId: "second-page", visibleFromChapter: 3, referentHandle: "r1",
  keptCandidateHandle: "p1", otherCandidateHandle: "p2",
  keptPriorProvenance: priorReceipt("p1", "raw-entity"),
  otherPriorProvenance: priorReceipt("p2", "second-page"),
  currentMeaning: "The church again.", keptCandidateMeaning: "The church.",
  otherCandidateMeaning: "A second page for the church.", rationale: "Both priors are the church.",
  createdAt: new Date("2026-01-01T00:00:00Z"), ...overrides,
});
const validIntegrity = { valid: true, gaps: [] as string[] };

describe("stored identity history audit projection", () => {
  it("uses exact raw IDs and distinguishes valid null prior provenance from missing prior receipts", () => {
    const original = occurrence();
    const currentOnly = distinction();
    const revised = distinction({ id: "difference-revised", candidateBinding: {
      candidateHandle: "revision:r1:r1:0:0", referentHandles: ["r0"], priorTarget: null,
      judgmentContext: { currentMeaning: "The exact revised row interpretation.",
        shownCompleteCurrentSources: original.shownCompleteCurrentSources,
        inspectedCompleteCurrentSources: [] },
    } });
    const priorBound = distinction({ id: "difference-2", candidateBinding: {
      candidateHandle: "c1", referentHandles: [],
      priorTarget: { candidateSetId: "set-1", candidateHandle: "p1" },
    } });
    const result = projectReviewedIdentityHistory({
      rawEntityId: "raw-entity", boundaryChapter: 3, occurrences: [original],
      originOccurrences: [], distinctions: [currentOnly, revised, priorBound],
      sourceIntegrityByOccurrenceId: new Map([[original.id, validIntegrity]]),
    });
    expect(result.rawEntityId).toBe("raw-entity");
    expect(result.occurrences[0]).toMatchObject({ id: "occ-1", candidateId: "e1",
      sourceContentHash: "document-hash", reviewedMeaning: original.reviewedMeaning,
      shownCompleteCurrentSources: original.shownCompleteCurrentSources });
    expect(result.distinctions.map((row) => row.priorCandidateProvenanceCoverage))
      .toEqual(["not_applicable", "not_applicable", "legacy_or_unrecorded"]);
    expect(result.distinctions[1]).toMatchObject({ id: "difference-revised",
      candidateBinding: revised.candidateBinding });
    expect(result.distinctions[2]).toMatchObject({ id: "difference-2", candidateBinding: priorBound.candidateBinding });
    expect(result.coverage).toMatchObject({ incomplete: true, sourceOrReceiptGaps: true,
      occurrenceToClaimLineage: "not_recorded", comparisons: "stored_different_objects_and_reviewed_duplicates_only" });
  });

  it("withholds source prose for a future or stale source and a mismatched distinction origin", () => {
    const original = occurrence();
    expect(reviewedIdentitySourceIntegrity({ occurrence: original, boundaryChapter: 3,
      document: { canonicalChapter: 3, contentHash: original.sourceContentHash },
      block: { documentId: original.sourceDocumentId, textHash: original.sourceBlockTextHash,
        exactText: "A church stood here." }, run: { chapter: 3, state: "succeeded" } }))
      .toEqual(validIntegrity);
    const future = reviewedIdentitySourceIntegrity({ occurrence: original, boundaryChapter: 3,
      document: { canonicalChapter: 4, contentHash: original.sourceContentHash },
      block: { documentId: original.sourceDocumentId, textHash: original.sourceBlockTextHash,
        exactText: "A church stood here." }, run: { chapter: 3, state: "succeeded" } });
    expect(future).toMatchObject({ valid: false, gaps: ["document_boundary_or_hash_mismatch"] });
    const wrongRun = distinction({ ingestionRunId: "wrong-run", candidateBinding: {
      candidateHandle: "c0", referentHandles: ["r0"], priorTarget: null,
      judgmentContext: { currentMeaning: "Untrusted later interpretation.",
        shownCompleteCurrentSources: [], inspectedCompleteCurrentSources: [] },
    } });
    const result = projectReviewedIdentityHistory({ rawEntityId: "raw-entity", boundaryChapter: 3,
      occurrences: [original], originOccurrences: [], distinctions: [wrongRun],
      sourceIntegrityByOccurrenceId: new Map([[original.id, future]]),
    });
    expect(result.occurrences[0]).toMatchObject({ id: "occ-1", exactText: null,
      occurrenceText: null, designation: null, reviewedMeaning: null, sourceIntegrity: future });
    expect(result.distinctions[0]).toMatchObject({ id: "difference-1", candidateMeaning: null,
      rationale: null, candidateBinding: { priorTarget: null }, sourceIntegrity: {
        valid: false, gaps: ["document_boundary_or_hash_mismatch", "distinction_origin_binding_mismatch"],
      } });
    expect(result.distinctions[0]!.candidateBinding.judgmentContext).toBeUndefined();
  });

  it("lists reviewed duplicate pairs and withholds prose when the origin binding does not agree", () => {
    const original = occurrence();
    const result = projectReviewedIdentityHistory({ rawEntityId: "raw-entity", boundaryChapter: 3,
      occurrences: [original], originOccurrences: [], distinctions: [],
      duplicates: [duplicate(), duplicate({ id: "duplicate-2", keptEntityId: "second-page" })],
      sourceIntegrityByOccurrenceId: new Map([[original.id, validIntegrity]]),
    });
    expect(result.duplicates[0]).toMatchObject({ id: "duplicate-1", sourceIntegrity: validIntegrity,
      rationale: "Both priors are the church.", otherPriorProvenance: { entityId: "second-page" } });
    expect(result.duplicates[1]).toMatchObject({ id: "duplicate-2", rationale: null, currentMeaning: null,
      sourceIntegrity: { valid: false, gaps: ["duplicate_origin_binding_mismatch"] } });
    expect(result.coverage).toMatchObject({ duplicateCountShown: 2, duplicatesTruncated: false,
      sourceOrReceiptGaps: true, comparisons: "stored_different_objects_and_reviewed_duplicates_only" });
  });

  it("never reports a capped or legacy-empty history as complete", () => {
    const rows = Array.from({ length: 101 }, (_, index) => occurrence({ id: `occ-${index}` }));
    const statuses = new Map(rows.map((row) => [row.id, validIntegrity] as const));
    const capped = projectReviewedIdentityHistory({ rawEntityId: "raw-entity", boundaryChapter: 3,
      occurrences: rows, originOccurrences: [], distinctions: [], sourceIntegrityByOccurrenceId: statuses });
    expect(capped.occurrences).toHaveLength(100);
    expect(capped.coverage).toMatchObject({ occurrencesTruncated: true, displayTruncated: true,
      incomplete: true, occurrenceCountShown: 100 });
    const empty = projectReviewedIdentityHistory({ rawEntityId: "raw-entity", boundaryChapter: 3,
      occurrences: [], originOccurrences: [occurrence({ entityId: "other-entity" })],
      distinctions: [], sourceIntegrityByOccurrenceId: statuses });
    expect(empty.occurrences).toEqual([]);
    expect(empty.coverage).toMatchObject({ emptyOccurrenceHistory: "legacy_or_unrecorded_unknown",
      incomplete: true, occurrenceToClaimLineage: "not_recorded" });
  });

  it("keeps an incoming distinction linked to its other subject without treating it as this entity's occurrence", () => {
    const otherOrigin = occurrence({ id: "other-origin", entityId: "other-entity" });
    const incoming = distinction({ id: "incoming", originOccurrenceId: otherOrigin.id,
      subjectEntityId: "other-entity", candidateEntityId: "raw-entity" });
    const result = projectReviewedIdentityHistory({ rawEntityId: "raw-entity", boundaryChapter: 3,
      occurrences: [], originOccurrences: [otherOrigin], distinctions: [incoming],
      sourceIntegrityByOccurrenceId: new Map([[otherOrigin.id, validIntegrity]]),
    });
    expect(result.occurrences).toEqual([]);
    expect(result.distinctions[0]).toMatchObject({ id: "incoming", originOccurrenceId: "other-origin",
      sourceIntegrity: validIntegrity, candidateMeaning: "The other church." });
    expect(result.coverage).toMatchObject({ emptyOccurrenceHistory: "legacy_or_unrecorded_unknown",
      incomplete: true });
  });
});
