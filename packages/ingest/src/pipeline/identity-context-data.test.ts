import { randomUUID } from "node:crypto";
import { books, createDatabase, documents, entities, ingestionRuns, modelVersions,
  reviewedIdentityDistinctions, reviewedIdentityOccurrences, sourceBlocks } from "@lotm/db";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { getConfig } from "../config";
import { sha256 } from "../lib/hash";
import { loadReviewedIdentityContextForCandidates, preferredDistinctionJudgmentContext } from "./identity-context-data";
import { publishChapter } from "./ingest";
import type { ExtractionOutput } from "./contracts";
import type { Historian } from "./historian";

vi.mock("./ollama", async original => ({ ...await original<typeof import("./ollama")>(),
  embedTexts: vi.fn(async (_config, texts: string[]) => texts.map(() => [1, ...Array(1023).fill(0)])),
}));

const scratch = "lotm_identity_context_scratch_20260925_sol1";

describe("stored distinction judgment context", () => {
  const occurrence = {
    candidateBinding: { candidateHandle: "c0", referentHandles: ["r1"], priorTarget: null },
    currentMeaning: "Occurrence's later meaning.",
    shownCompleteCurrentSources: [],
    inspectedCompleteCurrentSources: [],
  };
  it("prefers a typed revised-row snapshot and preserves legacy fallback", () => {
    expect(preferredDistinctionJudgmentContext(occurrence)).toBe(occurrence);
    const source = { sourceBlockId: "b0", sourceBlockDatabaseId: "block-id", textHash: "hash" };
    const revised = preferredDistinctionJudgmentContext({
      ...occurrence,
      candidateBinding: { ...occurrence.candidateBinding, judgmentContext: {
        currentMeaning: "The retained row's original meaning.",
        shownCompleteCurrentSources: [source],
        inspectedCompleteCurrentSources: [source],
      } },
    });
    expect(revised).toMatchObject({
      currentMeaning: "The retained row's original meaning.",
      shownCompleteCurrentSources: [source],
      inspectedCompleteCurrentSources: [source],
    });
    expect(() => preferredDistinctionJudgmentContext({
      ...occurrence,
      candidateBinding: { ...occurrence.candidateBinding, judgmentContext: { currentMeaning: "" } },
    })).toThrow("IDENTITY_CONTEXT_JUDGMENT_CONTEXT_INVALID");
  });
});

// Opt-in only. Every fixture row rolls back in the unique, explicitly named
// scratch database; this test refuses the production `postgres` database.
describe.skipIf(process.env.IDENTITY_CONTEXT_DB_TEST !== "1")("reviewed identity context SQL", () => {
  it("publishes final and contextual bindings with audit off, then rolls back a post-insert failure", async () => {
    const url = new URL(getConfig().DATABASE_URL);
    if (url.hostname !== "127.0.0.1" || url.port !== "55322" || url.pathname !== "/postgres")
      throw new Error("IDENTITY_CONTEXT_TEST_ENDPOINT_INVALID");
    url.pathname = `/${scratch}`;
    const config = { ...getConfig(), DATABASE_URL: url.toString(), MODEL_AUDIT: "0" as const,
      IDENTITY_REVIEW_PERSISTENT_CONTEXT: "1" as const };
    const { db, connection } = createDatabase(config.DATABASE_URL, { maxConnections: 1 });
    const ids = { book: randomUUID(), document: randomUUID(), block0: randomUUID(), block1: randomUUID(),
      run: randomUUID(), failedRun: randomUUID(), model: randomUUID(), embedding: randomUUID() };
    const source = "A walked.\nThe walker smiled.";
    const block0 = "A walked.", block1 = "The walker smiled.";
    const blocks = [
      { databaseId: ids.block0, id: "b0", order: 0, kind: "paragraph" as const,
        text: block0, textHash: sha256(block0), startCodePoint: 0, endCodePoint: block0.length },
      { databaseId: ids.block1, id: "b1", order: 1, kind: "paragraph" as const,
        text: block1, textHash: sha256(block1), startCodePoint: block0.length + 1, endCodePoint: source.length },
    ];
    const output: ExtractionOutput = { entities: [{ candidateId: "e0", ref: "new:0", preferredName: "A",
      nameKind: "name", kind: "person", blockId: "b0", evidenceQuote: block0 }],
      aliases: [], observations: [], relationships: [], details: [] };
    const review = {
      reviewInputHash: sha256("accepted-review"),
      finalDecisions: [
        { referentHandle: "r0", decision: "new" as const, targetHandle: null, designationKind: "name" as const,
          designationText: "A", rationale: "The source introduces A." },
        { referentHandle: "r1", decision: "existing" as const, targetHandle: "r0", designationKind: null,
          designationText: null, rationale: "The contextual wording refers to A." },
      ],
      acceptedComparisons: [
        { referentHandle: "r0", currentMeaning: "A in the first sentence.",
          shownCompleteCurrentSourceBlockIds: [], inspectedCompleteCurrentSourceBlockIds: [],
          candidateBindings: [], comparisons: [] },
        { referentHandle: "r1", currentMeaning: "The same walker in the second sentence.",
          shownCompleteCurrentSourceBlockIds: [], inspectedCompleteCurrentSourceBlockIds: ["b0"],
          candidateBindings: [{ candidateHandle: "c0", referentHandles: ["r0"], priorTarget: null }],
          comparisons: [{ candidateHandle: "c0", candidateMeaning: "A in the first sentence.",
            rationale: "The contextual continuation identifies the walker as A.", relationship: "same_object" as const }],
        },
      ],
    };
    const mentions = [
      { referentHandle: "r0", candidateId: "e0", entityRef: "new:0", text: "A", blockId: "b0",
        evidenceQuote: block0, designation: { text: "A", kind: "name" as const } },
      { referentHandle: "r1", candidateId: "contextual-r1", entityRef: "new:0", text: "the walker", blockId: "b1",
        evidenceQuote: block1, designation: null },
    ];
    const rollback = new Error("EXPECTED_IDENTITY_CONTEXT_PUBLICATION_ROLLBACK");
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("NO_MODEL_CALLS_IN_PUBLICATION_TEST"));
    try {
      await db.transaction(async (tx) => {
        await tx.insert(books).values({ id: ids.book, slug: `identity-publish-${ids.book}`,
          title: "Private identity publication fixture", parsedThroughChapter: 1, publishedThroughChapter: 0 });
        await tx.insert(modelVersions).values([
          { id: ids.model, role: "extraction", provider: "fixture", modelTag: ids.book, configurationHash: ids.book },
          { id: ids.embedding, role: "embedding", provider: "fixture", modelTag: ids.book,
            configurationHash: ids.book, dimensions: 1024 },
        ]);
        await tx.insert(documents).values({ id: ids.document, bookId: ids.book, spineIndex: 1,
          sourcePath: "fixture-ch1", kind: "chapter", canonicalChapter: 1,
          contentHash: sha256(source), normalizedText: source, parseState: "parsed" });
        await tx.insert(sourceBlocks).values(blocks.map((b) => ({ id: b.databaseId, documentId: ids.document,
          blockId: b.id, order: b.order, kind: b.kind, exactText: b.text,
          textHash: b.textHash, startCodePoint: b.startCodePoint, endCodePoint: b.endCodePoint })));
        await tx.insert(ingestionRuns).values([
          { id: ids.run, bookId: ids.book, documentId: ids.document, chapter: 1, stage: "extract", state: "running", modelVersionId: ids.model },
          { id: ids.failedRun, bookId: ids.book, documentId: ids.document, chapter: 1, stage: "extract", state: "running", modelVersionId: ids.model },
        ]);
        const publish = (runId: string) => publishChapter({ db: tx as unknown as typeof db, config,
          bookId: ids.book, documentId: ids.document, chapter: 1, runId,
          modelVersionId: ids.model, embeddingModelVersionId: ids.embedding,
          documentContentHash: sha256(source), blocks, output, kindAssignments: [],
          mentionBindings: mentions, reviewedIdentityContext: review,
          claimGroundingAudits: [], historian: {} as Historian });
        await publish(ids.run);
        const rows = await tx.select().from(reviewedIdentityOccurrences)
          .where(eq(reviewedIdentityOccurrences.bookId, ids.book));
        expect(rows).toHaveLength(2);
        expect(rows[0]!.entityId).toBe(rows[1]!.entityId);
        expect(rows.find((r) => r.referentHandle === "r1")?.designation).toBeNull();
        expect(rows.find((r) => r.referentHandle === "r1")?.occurrenceText).toBe("the walker");
        expect(rows.every((r) => r.reviewInputHash === review.reviewInputHash)).toBe(true);
        expect(await tx.select({ id: reviewedIdentityDistinctions.id }).from(reviewedIdentityDistinctions)
          .where(eq(reviewedIdentityDistinctions.bookId, ids.book))).toEqual([]);
        expect((await tx.select({ published: books.publishedThroughChapter }).from(books)
          .where(eq(books.id, ids.book)))[0]?.published).toBe(1);
        await expect(publish(ids.failedRun)).rejects.toThrow("INGEST_PUBLICATION_BOUNDARY_RACE");
        expect(await tx.select({ id: reviewedIdentityOccurrences.id }).from(reviewedIdentityOccurrences)
          .where(eq(reviewedIdentityOccurrences.bookId, ids.book))).toHaveLength(2);
        expect((await tx.select({ published: books.publishedThroughChapter }).from(books)
          .where(eq(books.id, ids.book)))[0]?.published).toBe(1);
        expect((await tx.select({ state: ingestionRuns.state }).from(ingestionRuns)
          .where(eq(ingestionRuns.id, ids.failedRun)))[0]?.state).toBe("running");
        throw rollback;
      }).then(() => { throw new Error("IDENTITY_CONTEXT_PUBLICATION_ROLLBACK_MISSING"); }, (error: unknown) => {
        if (error !== rollback) {
          const cause = error instanceof Error && "cause" in error ? error.cause : error;
          throw new Error(`IDENTITY_CONTEXT_PUBLICATION_FAILED: ${cause instanceof Error ? cause.message : String(cause)}`);
        }
      });
      expect(await db.select({ id: books.id }).from(books).where(eq(books.id, ids.book))).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
    } finally { fetch.mockRestore(); await connection.end(); }
  });

  it("uses final component history with chapter/book gates and atomic rollback", async () => {
    const url = new URL(getConfig().DATABASE_URL);
    if (url.hostname !== "127.0.0.1" || url.port !== "55322" || url.pathname !== "/postgres")
      throw new Error("IDENTITY_CONTEXT_TEST_ENDPOINT_INVALID");
    url.pathname = `/${scratch}`;
    const { db, connection } = createDatabase(url.toString(), { maxConnections: 1 });
    const ids = { book: randomUUID(), doc1: randomUUID(), doc2: randomUUID(),
      blockA: randomUUID(), blockB: randomUUID(), blockLater: randomUUID(),
      run1: randomUUID(), run2: randomUUID(), model: randomUUID(),
      a: randomUUID(), b: randomUUID(), laterA: randomUUID(), legacy: randomUUID() };
    const firstText = "A walked. B waited.";
    const laterText = "A returned. A spoke.";
    const rollback = new Error("EXPECTED_IDENTITY_CONTEXT_FIXTURE_ROLLBACK");
    try {
      await db.transaction(async (tx) => {
        await tx.insert(books).values({ id: ids.book, slug: `identity-context-${ids.book}`,
          title: "Private identity context fixture", parsedThroughChapter: 2, publishedThroughChapter: 2 });
        await tx.insert(modelVersions).values({ id: ids.model, role: "extraction", provider: "fixture",
          modelTag: ids.book, configurationHash: ids.book });
        await tx.insert(documents).values([
          { id: ids.doc1, bookId: ids.book, spineIndex: 1, sourcePath: "fixture-ch1", kind: "chapter",
            canonicalChapter: 1, contentHash: sha256(firstText), normalizedText: firstText, parseState: "parsed" },
          { id: ids.doc2, bookId: ids.book, spineIndex: 2, sourcePath: "fixture-ch2", kind: "chapter",
            canonicalChapter: 2, contentHash: sha256(laterText), normalizedText: laterText, parseState: "parsed" },
        ]);
        await tx.insert(sourceBlocks).values([
          { id: ids.blockA, documentId: ids.doc1, blockId: "b0", order: 0, kind: "paragraph",
            exactText: "A walked.", startCodePoint: 0, endCodePoint: 9, textHash: sha256("A walked.") },
          { id: ids.blockB, documentId: ids.doc1, blockId: "b1", order: 1, kind: "paragraph",
            exactText: "B waited.", startCodePoint: 10, endCodePoint: 19, textHash: sha256("B waited.") },
          { id: ids.blockLater, documentId: ids.doc2, blockId: "b0", order: 0, kind: "paragraph",
            exactText: laterText, startCodePoint: 0, endCodePoint: laterText.length, textHash: sha256(laterText) },
        ]);
        await tx.insert(ingestionRuns).values([
          { id: ids.run1, bookId: ids.book, documentId: ids.doc1, chapter: 1, stage: "extract", state: "succeeded", modelVersionId: ids.model },
          { id: ids.run2, bookId: ids.book, documentId: ids.doc2, chapter: 2, stage: "extract", state: "succeeded", modelVersionId: ids.model },
        ]);
        await tx.insert(entities).values([
          { id: ids.a, bookId: ids.book, internalKindHint: "person", sourceDocumentId: ids.doc1, originChapter: 1 },
          { id: ids.b, bookId: ids.book, internalKindHint: "person", sourceDocumentId: ids.doc1, originChapter: 1 },
          { id: ids.laterA, bookId: ids.book, internalKindHint: "person", sourceDocumentId: ids.doc2, originChapter: 2 },
          { id: ids.legacy, bookId: ids.book, internalKindHint: "person", sourceDocumentId: ids.doc1, originChapter: 1 },
        ]);
        const base = { bookId: ids.book, modelVersionId: ids.model,
          reviewInputHash: sha256("fixture-review"), exactTextHash: sha256("A"),
          occurrenceText: "A", exactText: "A", startCodePoint: 0, endCodePoint: 1,
          designation: { text: "A", kind: "name" }, reviewedMeaning: "Reviewed A interpretation.",
          shownCompleteCurrentSources: [], inspectedCompleteCurrentSources: [] };
        const occA = { ...base, id: randomUUID(), entityId: ids.a, ingestionRunId: ids.run1,
          sourceDocumentId: ids.doc1, sourceBlockId: ids.blockA, visibleFromChapter: 1,
          sourceContentHash: sha256(firstText), sourceBlockTextHash: sha256("A walked."),
          referentHandle: "r0", candidateId: "a", entityRef: "new:a" };
        await tx.insert(reviewedIdentityOccurrences).values([
          occA,
          { ...base, id: randomUUID(), entityId: ids.b, ingestionRunId: ids.run1,
            sourceDocumentId: ids.doc1, sourceBlockId: ids.blockB, visibleFromChapter: 1,
            sourceContentHash: sha256(firstText), sourceBlockTextHash: sha256("B waited."),
            referentHandle: "r1", candidateId: "b", entityRef: "new:b", occurrenceText: "B",
            exactText: "B", exactTextHash: sha256("B"), startCodePoint: 10, endCodePoint: 11,
            reviewedMeaning: "Reviewed B interpretation." },
          { ...base, id: randomUUID(), entityId: ids.laterA, ingestionRunId: ids.run2,
            sourceDocumentId: ids.doc2, sourceBlockId: ids.blockLater, visibleFromChapter: 2,
            sourceContentHash: sha256(laterText), sourceBlockTextHash: sha256(laterText),
            referentHandle: "r0", candidateId: "later-a", entityRef: "new:later-a",
            reviewedMeaning: "Latest reviewed A interpretation." },
          { ...base, id: randomUUID(), entityId: ids.laterA, ingestionRunId: ids.run2,
            sourceDocumentId: ids.doc2, sourceBlockId: ids.blockLater, visibleFromChapter: 2,
            sourceContentHash: sha256(laterText), sourceBlockTextHash: sha256(laterText),
            referentHandle: "r1", candidateId: "later-a-again", entityRef: "new:later-a",
            startCodePoint: 12, endCodePoint: 13,
            reviewedMeaning: "Later in the same block, A spoke." },
        ]);
        const [laterOccurrence] = await tx.select({ id: reviewedIdentityOccurrences.id })
          .from(reviewedIdentityOccurrences).where(eq(reviewedIdentityOccurrences.candidateId, "later-a"));
        const [latestOccurrence] = await tx.select({ id: reviewedIdentityOccurrences.id })
          .from(reviewedIdentityOccurrences).where(eq(reviewedIdentityOccurrences.candidateId, "later-a-again"));
        const [leftEntityId, rightEntityId] = [ids.laterA, ids.b].sort();
        const [earlyLeft, earlyRight] = [ids.a, ids.b].sort();
        const retainedShown = { sourceBlockId: "b0", sourceBlockDatabaseId: ids.blockA,
          textHash: sha256("A walked.") };
        const retainedInspected = { sourceBlockId: "b1", sourceBlockDatabaseId: ids.blockB,
          textHash: sha256("B waited.") };
        await tx.insert(reviewedIdentityDistinctions).values({ bookId: ids.book, ingestionRunId: ids.run1,
          originOccurrenceId: occA.id, subjectEntityId: ids.a, candidateEntityId: ids.b,
          leftEntityId: earlyLeft!, rightEntityId: earlyRight!, visibleFromChapter: 1,
          referentHandle: "r0", candidateHandle: "c0", comparisonIndex: 0,
          candidateBinding: { candidateHandle: "c0", referentHandles: ["r1"], priorTarget: null,
            judgmentContext: { currentMeaning: "Retained row's earlier meaning.",
              shownCompleteCurrentSources: [retainedShown],
              inspectedCompleteCurrentSources: [retainedInspected] } },
          priorCandidateProvenance: null, candidateMeaning: "B in the first chapter.",
          rationale: "The original source distinguishes A and B." });
        await tx.insert(reviewedIdentityDistinctions).values({ bookId: ids.book, ingestionRunId: ids.run2,
          originOccurrenceId: laterOccurrence!.id, subjectEntityId: ids.laterA, candidateEntityId: ids.b,
          leftEntityId: leftEntityId!, rightEntityId: rightEntityId!, visibleFromChapter: 2,
          referentHandle: "r0", candidateHandle: "c0", comparisonIndex: 0,
          candidateBinding: { candidateHandle: "c0", referentHandles: [], priorTarget: { candidateSetId: "set", candidateHandle: "prior" } },
          priorCandidateProvenance: { candidateSetId: "set", candidateHandle: "prior", entityId: ids.b,
            bookId: ids.book, boundaryChapter: 1 }, candidateMeaning: "B remains distinct.",
          rationale: "The accepted source comparison distinguishes A from B." });
        const freshShown = { sourceBlockId: "b0", sourceBlockDatabaseId: ids.blockLater,
          textHash: sha256(laterText) };
        const [freshDistinction] = await tx.insert(reviewedIdentityDistinctions).values({ bookId: ids.book, ingestionRunId: ids.run2,
          originOccurrenceId: latestOccurrence!.id, subjectEntityId: ids.laterA, candidateEntityId: ids.b,
          leftEntityId: leftEntityId!, rightEntityId: rightEntityId!, visibleFromChapter: 2,
          referentHandle: "r1", candidateHandle: "c0", comparisonIndex: 0,
          candidateBinding: { candidateHandle: "c0", referentHandles: [], priorTarget: { candidateSetId: "set", candidateHandle: "prior" },
            judgmentContext: { currentMeaning: "Fresh revised row meaning.",
              shownCompleteCurrentSources: [freshShown],
              inspectedCompleteCurrentSources: [freshShown] } },
          priorCandidateProvenance: { candidateSetId: "set", candidateHandle: "prior", entityId: ids.b,
            bookId: ids.book, boundaryChapter: 1 }, candidateMeaning: "B remains distinct.",
          rationale: "Later same-block source comparison distinguishes A from B." })
          .returning({ id: reviewedIdentityDistinctions.id });

        const query = (entityIds: string[], boundaryChapter: number, members: Map<string, string[]>, bookId = ids.book) =>
          loadReviewedIdentityContextForCandidates(tx as unknown as typeof db,
            { bookId, boundaryChapter, entityIds, memberEntityIdsByCandidateId: members });
        const atOne = await query([ids.a, ids.b], 1, new Map([[ids.a, [ids.a]], [ids.b, [ids.b]]]));
        expect(atOne.byEntityId.get(ids.a)?.origin?.entityId).toBe(ids.a);
        expect(atOne.distinctions).toHaveLength(1);
        expect(atOne.distinctions[0]).toMatchObject({
          currentMeaning: "Retained row's earlier meaning.",
          shownCompleteCurrentSources: [retainedShown],
          inspectedCompleteCurrentSources: [retainedInspected],
        });
        const atTwo = await query([ids.a, ids.laterA, ids.b, ids.legacy], 2,
          new Map([[ids.a, [ids.a, ids.laterA]], [ids.laterA, [ids.a, ids.laterA]],
            [ids.b, [ids.b]], [ids.legacy, [ids.legacy]]]));
        expect(atTwo.byEntityId.get(ids.a)?.occurrenceCount).toBe(3);
        expect(atTwo.byEntityId.get(ids.a)?.origin?.entityId).toBe(ids.a);
        expect(atTwo.byEntityId.get(ids.a)?.latest?.entityId).toBe(ids.laterA);
        expect(atTwo.byEntityId.get(ids.laterA)).toBe(atTwo.byEntityId.get(ids.a));
        expect(atTwo.byEntityId.get(ids.legacy)?.availability).toBe("legacy_unavailable");
        expect(atTwo.distinctions).toHaveLength(2);
        expect(atTwo.distinctions.every((d) => d.originStartCodePoint === 12 &&
          d.rationale === "Later same-block source comparison distinguishes A from B.")).toBe(true);
        expect(atTwo.distinctions.every((d) => d.currentMeaning === "Fresh revised row meaning." &&
          d.shownCompleteCurrentSources.length === 1 &&
          d.inspectedCompleteCurrentSources.length === 1)).toBe(true);
        expect(atTwo.distinctions[0]).toMatchObject({
          shownCompleteCurrentSources: [freshShown],
          inspectedCompleteCurrentSources: [freshShown],
        });
        expect(atTwo.distinctions.map((d) => [d.leftCandidateId, d.rightCandidateId].sort().join(":")))
          .toEqual([`${ids.a}:${ids.b}`, `${ids.laterA}:${ids.b}`].map((s) => s.split(":").sort().join(":")));
        await tx.update(reviewedIdentityDistinctions).set({
          candidateBinding: { candidateHandle: "c0", referentHandles: [],
            priorTarget: { candidateSetId: "set", candidateHandle: "prior" } },
        }).where(eq(reviewedIdentityDistinctions.id, freshDistinction!.id));
        const legacyAtTwo = await query([ids.a, ids.laterA, ids.b, ids.legacy], 2,
          new Map([[ids.a, [ids.a, ids.laterA]], [ids.laterA, [ids.a, ids.laterA]],
            [ids.b, [ids.b]], [ids.legacy, [ids.legacy]]]));
        expect(legacyAtTwo.distinctions.every((d) =>
          d.currentMeaning === "Later in the same block, A spoke." &&
          d.shownCompleteCurrentSources.length === 0 &&
          d.inspectedCompleteCurrentSources.length === 0)).toBe(true);
        await expect(query([ids.a], 1, new Map([[ids.a, [ids.a, ids.laterA]]])))
          .rejects.toThrow("IDENTITY_CONTEXT_COMPONENT_ENTITY_INVALID");
        await expect(query([ids.a], 2, new Map([[ids.a, [ids.a]]]), randomUUID()))
          .rejects.toThrow("IDENTITY_CONTEXT_BOOK_BOUNDARY_UNPUBLISHED");
        await expect(tx.transaction(async (inner) => {
          await inner.insert(reviewedIdentityOccurrences).values({ ...occA, id: randomUUID() });
        })).rejects.toThrow();
        expect(await tx.select({ id: reviewedIdentityOccurrences.id })
          .from(reviewedIdentityOccurrences).where(eq(reviewedIdentityOccurrences.entityId, ids.a))).toHaveLength(1);
        throw rollback;
      }).then(
        () => { throw new Error("IDENTITY_CONTEXT_FIXTURE_ROLLBACK_MISSING"); },
        (error: unknown) => {
          if (error !== rollback) {
            const cause = error instanceof Error && "cause" in error ? error.cause : error;
            throw new Error(`IDENTITY_CONTEXT_FIXTURE_FAILED: ${cause instanceof Error ? cause.message : String(cause)}`);
          }
        },
      );
      expect(await db.select({ id: books.id }).from(books).where(eq(books.id, ids.book))).toEqual([]);
    } finally { await connection.end(); }
  });
});
