/**
 * The read-only audit views against a live Postgres: `audit:db --claims` and
 * the reviewed-identity history of a run database created before a later
 * migration (simulated by dropping that migration's objects inside the
 * fixture transaction).
 *
 * Opt-in only: point AUDIT_VIEWS_TEST_DATABASE_URL at a local scratch database
 * with migrations applied. Every fixture row and schema change rolls back. The
 * shared guard (`@lotm/db/test-support/live-database`) refuses `postgres`, run,
 * legacy, restore and context-replay databases, and any database that already
 * holds knowledge or run bookkeeping.
 */
import { randomUUID } from "node:crypto";
import { books, claimAdjudications, createReaderScope, documents, entityNames, extractionWorkItems,
  ingestionRuns, modelVersions, relationshipObservations, sourceBlocks, type Database } from "@lotm/db";
import { openScratchDatabase } from "@lotm/db/test-support/live-database";
import { and, eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { getConfig } from "../config";
import { sha256 } from "../lib/hash";
import type { ExtractionOutput } from "../pipeline/contracts";
import type { Historian } from "../pipeline/historian";
import { publishChapter } from "../pipeline/ingest";
import { loadChapterClaims } from "./claims-view";
import { loadReviewedIdentityHistory } from "./database-inspector";
import { notPresentInSchema } from "./schema-probe";

vi.mock("../pipeline/ollama", async (original) => ({ ...await original<typeof import("../pipeline/ollama")>(),
  embedTexts: vi.fn(async (_config, texts: string[]) => texts.map(() => [1, ...Array(1023).fill(0)])),
}));

const databaseUrl = process.env.AUDIT_VIEWS_TEST_DATABASE_URL;
// Invented fixture.
const texts = ["Ilse trimmed the brass lamp.", "The tide rose past the steps.", "Ilse rowed out to Varrow."];
const source = texts.join("\n");
const rollback = new Error("EXPECTED_AUDIT_VIEW_FIXTURE_ROLLBACK");

async function inRolledBackFixture(body: (input: { tx: Database; bookId: string; runId: string }) => Promise<void>) {
  const { db, connection } = await openScratchDatabase(databaseUrl!);
  // Per-row source lists: the only form a database before migration 40 holds.
  const config = { ...getConfig(), DATABASE_URL: databaseUrl!, MODEL_AUDIT: "0" as const,
    IDENTITY_REVIEW_PERSISTENT_CONTEXT: "1" as const, IDENTITY_SOURCE_SETS: "0" as const };
  const ids = { book: randomUUID(), document: randomUUID(), run: randomUUID(), model: randomUUID(),
    embedding: randomUUID(), blocks: texts.map(() => randomUUID()) };
  let offset = 0;
  const blocks = texts.map((text, order) => {
    const block = { databaseId: ids.blocks[order]!, id: `b${order}`, order, kind: "paragraph" as const,
      text, textHash: sha256(text), startCodePoint: offset, endCodePoint: offset + text.length };
    offset += text.length + 1;
    return block;
  });
  const output: ExtractionOutput = {
    entities: [
      { candidateId: "e0", ref: "new:0", preferredName: "Ilse", nameKind: "name", kind: "person",
        blockId: "b0", evidenceQuote: "Ilse" },
      { candidateId: "e1", ref: "new:1", preferredName: "Varrow", nameKind: "name", kind: "place",
        blockId: "b2", evidenceQuote: "Varrow" },
    ],
    aliases: [],
    observations: [{ candidateId: "c0:observation:obs:lamp", entityRef: "new:0", readerText: "Ilse tends a lamp.",
      importance: "context", epistemicStatus: "observed", confidence: 0.9, blockId: "b0", evidenceQuote: texts[0]! }],
    relationships: [{ candidateId: "c0:relationship:rel:rows", subjectRef: "new:0", objectRef: "new:1",
      predicate: "travels_to", readerText: "Ilse travels to Varrow.", importance: "context",
      epistemicStatus: "observed", confidence: 0.9, blockId: "b2", evidenceQuote: texts[2]! }],
    details: [],
  };
  const all = ["b0", "b1", "b2"];
  const review = {
    reviewInputHash: sha256("audit-view-review"),
    finalDecisions: [
      { referentHandle: "r0", decision: "new" as const, targetHandle: null, designationKind: "name" as const,
        designationText: "Ilse", rationale: "The source introduces Ilse." },
      { referentHandle: "r1", decision: "new" as const, targetHandle: null, designationKind: "name" as const,
        designationText: "Varrow", rationale: "The source introduces Varrow." },
    ],
    acceptedComparisons: [
      { referentHandle: "r0", currentMeaning: "Ilse, who trims the lamp.",
        shownCompleteCurrentSourceBlockIds: all, inspectedCompleteCurrentSourceBlockIds: [],
        candidateBindings: [], comparisons: [] },
      { referentHandle: "r1", currentMeaning: "Varrow, a place Ilse rows to.",
        shownCompleteCurrentSourceBlockIds: all, inspectedCompleteCurrentSourceBlockIds: ["b2"],
        candidateBindings: [], comparisons: [] },
    ],
  };
  const mentions = [
    { referentHandle: "r0", candidateId: "e0", entityRef: "new:0", text: "Ilse", blockId: "b0",
      evidenceQuote: "Ilse", designation: { text: "Ilse", kind: "name" as const } },
    { referentHandle: "r1", candidateId: "e1", entityRef: "new:1", text: "Varrow", blockId: "b2",
      evidenceQuote: "Varrow", designation: { text: "Varrow", kind: "name" as const } },
  ];
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("NO_MODEL_CALLS_IN_AUDIT_VIEW_TEST"));
  try {
    await db.transaction(async (tx) => {
      await tx.insert(books).values({ id: ids.book, slug: `audit-views-${ids.book}`,
        title: "Private audit-view fixture", parsedThroughChapter: 1, publishedThroughChapter: 0 });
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
      await tx.insert(ingestionRuns).values({ id: ids.run, bookId: ids.book, documentId: ids.document,
        chapter: 1, stage: "extract", state: "running", modelVersionId: ids.model });
      await publishChapter({ db: tx as unknown as Database, config, bookId: ids.book,
        documentId: ids.document, chapter: 1, runId: ids.run, modelVersionId: ids.model,
        embeddingModelVersionId: ids.embedding, documentContentHash: sha256(source), blocks,
        output, kindAssignments: [], mentionBindings: mentions, reviewedIdentityContext: review,
        historian: {} as Historian });
      await body({ tx: tx as unknown as Database, bookId: ids.book, runId: ids.run });
      throw rollback;
    }).then(() => { throw new Error("AUDIT_VIEW_FIXTURE_ROLLBACK_MISSING"); }, (error: unknown) => {
      if (error !== rollback) throw error;
    });
    expect(await db.select({ id: books.id }).from(books).where(eq(books.id, ids.book))).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  } finally { fetch.mockRestore(); await connection.end(); }
}

const scopeFor = (bookId: string) => createReaderScope({ bookId, bookSlug: `audit-views-${bookId}`,
  requestedChapter: 1, publishedThroughChapter: 1 });

describe.skipIf(!databaseUrl)("audit views on a live database", () => {
  it("lists stored claims with their review decisions, adjudication and owners, without source text", async () => {
    await inRolledBackFixture(async ({ tx, bookId, runId }) => {
      const [edge] = await tx.select({ id: relationshipObservations.id }).from(relationshipObservations)
        .where(eq(relationshipObservations.bookId, bookId));
      // The publication adjudication shares this transaction's now(); a later
      // wall-clock time makes the retraction the latest, as the reader orders it.
      await tx.insert(claimAdjudications).values({ bookId, claimKind: "relationship", claimId: edge!.id,
        action: "retract", reasonCode: "fixture_retraction", ingestionRunId: runId,
        recordedAt: sql`clock_timestamp() + interval '1 second'` });
      const [document] = await tx.select({ id: documents.id }).from(documents).where(eq(documents.bookId, bookId));
      const reviewItem = (ingestionRunId: string) => ({ ingestionRunId, bookId, sourceDocumentId: document!.id,
        chapter: 1, windowIndex: 0, protocol: "semantic_validation" as const, targetBlockIds: ["b0", "b1", "b2"],
        inputHash: "fixture", state: "completed" as const, candidateCount: 3, acceptedCount: 2, auditPayload: {
          identityOwnedCandidateIds: ["e0", "e1"], rejectedCandidateIds: ["c0:observation:obs:tide"],
          reviews: [{ componentHandle: "component:ilse", componentKind: "entity",
            candidateIds: ["c0:observation:obs:lamp", "c0:observation:obs:tide"],
            decisions: [[0, "accept", "The lamp sentence supports it."], [1, "reject", "Not about Ilse."]],
            toolTrace: [{ toolName: "get_component_source", arguments: { candidateIndexes: [0, 1] }, result: {
              candidates: [
                { candidateIndex: 0, targetBlockId: "b0", evidenceQuote: texts[0], subject: { name: "Ilse", kind: "person" } },
                { candidateIndex: 1, targetBlockId: "b1", evidenceQuote: texts[1], subject: { name: "Ilse", kind: "person" } },
              ],
              sourceBlocks: [{ blockId: "b0", role: "target", kind: "paragraph", text: texts[0] }],
            } }], cacheHit: false }],
        } });
      await tx.insert(extractionWorkItems).values(reviewItem(runId));
      const view = await loadChapterClaims(tx, scopeFor(bookId));
      expect(view.coverage).toMatchObject({ reviewPayload: "recorded", reviewRunId: runId, identityOwnedCandidates: 2 });
      expect(view.counts).toMatchObject({ storedClaims: 2, reviewDecisions: 2, joinedOnEvidence: 1,
        byStatus: { published: 1, retracted: 1, rejected: 1 } });
      expect(view.rows).toMatchObject([
        { candidateId: "c0:observation:obs:lamp", kind: "observation", status: "published",
          owner: { name: "Ilse" }, link: "unique_exact_evidence_span_and_kind", sourceBlockIds: ["b0"],
          review: { decision: "accept", reason: "The lamp sentence supports it." } },
        { candidateId: "c0:observation:obs:tide", claimId: null, status: "rejected", sourceBlockIds: ["b1"],
          review: { decision: "reject", removedByReview: true, shown: { subject: { name: "Ilse" } } } },
        { claimId: edge!.id, kind: "relationship", predicate: "travels_to", status: "retracted",
          owner: { name: "Ilse" }, other: { name: "Varrow" }, sourceBlockIds: ["b2"],
          adjudication: { action: "retract", reasonCode: "fixture_retraction" } },
      ]);
      expect(view.rows[0]!.owner!.slug).toBeTruthy();
      for (const text of texts) expect(JSON.stringify(view)).not.toContain(text);
      const rejected = await loadChapterClaims(tx, scopeFor(bookId), { statuses: ["rejected"] });
      expect(rejected.rows.map((row) => row.candidateId)).toEqual(["c0:observation:obs:tide"]);

      // A later extract run reviews the same candidates and is blocked before it
      // stores a claim. Its decisions are its own rows; the stored claim keeps
      // its own run's decision.
      const [model] = await tx.select({ id: modelVersions.id }).from(modelVersions)
        .where(and(eq(modelVersions.modelTag, bookId), eq(modelVersions.role, "extraction")));
      const [blocked] = await tx.insert(ingestionRuns).values({ bookId, documentId: document!.id, chapter: 1,
        stage: "extract", state: "failed", modelVersionId: model!.id,
        createdAt: sql`clock_timestamp() + interval '1 second'` }).returning({ id: ingestionRuns.id });
      await tx.insert(extractionWorkItems).values(reviewItem(blocked!.id));
      const after = await loadChapterClaims(tx, scopeFor(bookId));
      expect(after.coverage).toMatchObject({ reviewRunId: blocked!.id, reviewRuns: [
        { runId: blocked!.id, state: "failed", latest: true, payload: "recorded", decisions: 2 },
        { runId, latest: false, payload: "recorded", decisions: 2 }] });
      expect(after.counts).toMatchObject({ storedClaims: 2, reviewDecisions: 4, joinedOnEvidence: 1 });
      const decisionRows = after.rows.filter((row) => row.review)
        .map((row) => `${row.extractionRunId === runId ? "stored" : "blocked"} ${row.candidateId} ${row.claimId ? "claim" : "-"}`);
      expect(decisionRows.sort()).toEqual(["blocked c0:observation:obs:lamp -", "blocked c0:observation:obs:tide -",
        "stored c0:observation:obs:lamp claim", "stored c0:observation:obs:tide -"]);
    });
  });

  it("reads reviewed identity history from a database without migration 40 or reviewed duplicates", async () => {
    await inRolledBackFixture(async ({ tx, bookId }) => {
      const [ilse] = await tx.select({ entityId: entityNames.entityId }).from(entityNames)
        .where(and(eq(entityNames.bookId, bookId), eq(entityNames.displayName, "Ilse")));
      const current = await loadReviewedIdentityHistory(tx, scopeFor(bookId), ilse!.entityId);
      expect(current).not.toHaveProperty("schema");
      await tx.execute(sql`alter table knowledge.reviewed_identity_occurrences
        drop column shown_sources_hash cascade, drop column inspected_sources_hash cascade`);
      await tx.execute(sql`drop table knowledge.reviewed_identity_source_sets cascade`);
      await tx.execute(sql`drop table knowledge.reviewed_identity_duplicates cascade`);
      const legacy = await loadReviewedIdentityHistory(tx, scopeFor(bookId), ilse!.entityId);
      expect(legacy).toMatchObject({ schema: {
        "knowledge.reviewed_identity_source_sets": `${notPresentInSchema}; per-row source lists read`,
        "knowledge.reviewed_identity_duplicates": notPresentInSchema,
      }, duplicates: [] });
      const { schema: _schema, ...rest } = legacy as typeof legacy & { schema: unknown };
      expect(JSON.stringify(rest)).toBe(JSON.stringify(current));
      await tx.execute(sql`drop table knowledge.reviewed_identity_occurrences cascade`);
      expect(await loadReviewedIdentityHistory(tx, scopeFor(bookId), ilse!.entityId)).toEqual({
        rawEntityId: ilse!.entityId, boundaryChapter: 1, status: notPresentInSchema,
        missing: ["knowledge.reviewed_identity_occurrences"],
      });
    });
  });
});
