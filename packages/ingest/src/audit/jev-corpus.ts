import {
  books, claimAdjudications, createDatabase, documents, entities, entityNames,
  entitySnapshots, entityDigests, evidenceSpans, observations, relationshipObservations,
  structuredObservations, sourceBlocks, ingestionRuns, extractionWorkItems,
  entityResolutionDecisions, historianToolInvocations, historianResolutionReceipts,
} from "@lotm/db";
import { and, asc, eq, inArray, lte } from "drizzle-orm";
import type { IngestionConfig } from "../config";

export interface AuditRecord {
  id: string;
  type: string;
  chapter: number;
  entityIds: string[];
  text: string;
  evidenceId?: string;
  runId: string | null;
  data: Record<string, unknown>;
}

/** One repeatable, database-enforced read-only snapshot. No pipeline writes. */
export async function loadJevCorpus(config: IngestionConfig, through?: number) {
  const { db, connection } = createDatabase(config.DATABASE_URL);
  try {
    return await db.transaction(async (tx) => {
      const [book] = await tx.select().from(books).where(eq(books.slug, config.BOOK_SLUG));
      if (!book) throw new Error("JEV_AUDIT_BOOK_UNAVAILABLE");
      const chapter = through ?? book.readerThroughChapter;
      if (!Number.isInteger(chapter) || chapter < 1 || chapter > book.readerThroughChapter) {
        throw new Error("JEV_AUDIT_INVALID_READER_BOUNDARY");
      }
      const [entityRows, names, facts, edges, details, snapshots, evidence, blocks, adjudications, runs, digests] = await Promise.all([
        tx.select().from(entities).where(and(eq(entities.bookId, book.id), lte(entities.originChapter, chapter))).orderBy(asc(entities.id)),
        tx.select().from(entityNames).where(and(eq(entityNames.bookId, book.id), lte(entityNames.visibleFromChapter, chapter), eq(entityNames.publicationState, "published"))),
        tx.select().from(observations).where(and(eq(observations.bookId, book.id), lte(observations.visibleFromChapter, chapter), eq(observations.publicationState, "published"))),
        tx.select().from(relationshipObservations).where(and(eq(relationshipObservations.bookId, book.id), lte(relationshipObservations.visibleFromChapter, chapter), eq(relationshipObservations.publicationState, "published"))),
        tx.select().from(structuredObservations).where(and(eq(structuredObservations.bookId, book.id), lte(structuredObservations.visibleFromChapter, chapter), eq(structuredObservations.publicationState, "published"))),
        tx.select().from(entitySnapshots).where(and(eq(entitySnapshots.bookId, book.id), lte(entitySnapshots.visibleFromChapter, chapter), eq(entitySnapshots.publicationState, "published"))),
        tx.select().from(evidenceSpans).where(and(eq(evidenceSpans.bookId, book.id), lte(evidenceSpans.originChapter, chapter))),
        tx.select({ id: sourceBlocks.id, blockId: sourceBlocks.blockId, documentId: documents.id, chapter: documents.canonicalChapter, order: sourceBlocks.order, startCodePoint: sourceBlocks.startCodePoint, text: sourceBlocks.exactText, hash: sourceBlocks.textHash })
          .from(sourceBlocks).innerJoin(documents, eq(documents.id, sourceBlocks.documentId))
          .where(and(eq(documents.bookId, book.id), lte(documents.canonicalChapter, chapter)))
          .orderBy(asc(documents.canonicalChapter), asc(sourceBlocks.order)),
        tx.select().from(claimAdjudications).where(eq(claimAdjudications.bookId, book.id)),
        tx.select().from(ingestionRuns).where(and(eq(ingestionRuns.bookId, book.id), lte(ingestionRuns.chapter, chapter))),
        tx.select().from(entityDigests).where(and(eq(entityDigests.bookId, book.id), lte(entityDigests.asOfChapter, chapter))),
      ]);
      const records: AuditRecord[] = [
        ...names.map((r) => ({ id: r.id, type: "designation", chapter: r.visibleFromChapter, entityIds: [r.entityId], text: r.displayName, evidenceId: r.evidenceSpanId, runId: r.extractionRunId, data: { nameKind: r.nameKind, slug: r.slug } })),
        ...facts.map((r) => ({ id: r.id, type: "observation", chapter: r.visibleFromChapter, entityIds: [r.entityId], text: r.readerText, evidenceId: r.evidenceSpanId, runId: r.extractionRunId, data: { epistemicStatus: r.epistemicStatus } })),
        ...edges.map((r) => ({ id: r.id, type: "relationship", chapter: r.visibleFromChapter, entityIds: [r.subjectEntityId, r.objectEntityId], text: r.readerText ?? "", evidenceId: r.evidenceSpanId, runId: r.extractionRunId, data: { predicate: r.predicate, epistemicStatus: r.epistemicStatus } })),
        ...details.map((r) => ({ id: r.id, type: "structured_detail", chapter: r.visibleFromChapter, entityIds: [r.subjectEntityId, ...(r.relatedEntityId ? [r.relatedEntityId] : [])], text: r.readerText, evidenceId: r.evidenceSpanId, runId: r.extractionRunId, data: { detailKind: r.detailKind, amount: r.amount, unit: r.unit, position: r.position, epistemicStatus: r.epistemicStatus } })),
        ...snapshots.map((r) => ({ id: r.id, type: "snapshot", chapter: r.visibleFromChapter, entityIds: [r.entityId], text: r.summary, runId: r.extractionRunId, data: { summaryClaimIds: r.summaryClaimIds, chapterUpdate: r.chapterUpdate } })),
        ...digests.map((r) => ({ id: r.id, type: "digest", chapter: r.asOfChapter, entityIds: [r.entityId], text: `${r.status}\n${r.portrait}`, runId: null, data: { status: r.status, portrait: r.portrait } })),
      ].sort((a, b) => a.chapter - b.chapter || a.type.localeCompare(b.type) || a.id.localeCompare(b.id));
      return { book: { id: book.id, slug: book.slug, chapter, readerThroughChapter: book.readerThroughChapter }, entities: entityRows, names, records, evidence, blocks, adjudications, runs };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  } finally {
    await connection.end();
  }
}

export type JevCorpus = Awaited<ReturnType<typeof loadJevCorpus>>;

/** Complete private payloads are exported separately; never flatten away tool results. */
export async function loadJevChapterTrace(config: IngestionConfig, bookId: string, chapter: number) {
  const { db, connection } = createDatabase(config.DATABASE_URL);
  try {
    return await db.transaction(async (tx) => {
      const runs = await tx.select().from(ingestionRuns).where(and(eq(ingestionRuns.bookId, bookId), eq(ingestionRuns.chapter, chapter)));
      const ids = runs.map((r) => r.id);
      if (!ids.length) return { chapter, runs, work: [], resolutions: [], tools: [], receipts: [] };
      const [work, resolutions, tools, receipts] = await Promise.all([
        tx.select().from(extractionWorkItems).where(inArray(extractionWorkItems.ingestionRunId, ids)),
        tx.select().from(entityResolutionDecisions).where(inArray(entityResolutionDecisions.ingestionRunId, ids)),
        tx.select().from(historianToolInvocations).where(inArray(historianToolInvocations.ingestionRunId, ids)),
        tx.select().from(historianResolutionReceipts).where(inArray(historianResolutionReceipts.ingestionRunId, ids)),
      ]);
      return { chapter, runs, work, resolutions, tools, receipts };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  } finally { await connection.end(); }
}
