import {
  books,
  createDatabase,
  createReaderScope,
  loadVisiblePreferredNameRows,
} from "@lotm/db";
import { eq } from "drizzle-orm";
import { auditReaderArticles } from "../audit/articles";
import type { IngestionConfig } from "../config";
import { backfillPublishedSnapshots } from "./snapshots";

export async function repairPublishedReaderArticles(
  config: IngestionConfig,
  chapter: number,
) {
  const audit = await auditReaderArticles(config, chapter, false);
  if (audit.passingArticles === audit.canonicalArticles) {
    return {
      chapter,
      rebuiltArticles: 0,
      snapshotsPublished: 0,
      snapshotsFailed: 0,
      finalAudit: audit,
    };
  }
  const failingEntityIds = [
    ...new Set(audit.failures.map((failure) => failure.entityId)),
  ];
  const { db, connection } = createDatabase(config.DATABASE_URL);
  let failingTopics: Array<{ entityId: string; slug: string }> = [];
  try {
    const [book] = await db
      .select({
        id: books.id,
        publishedThroughChapter: books.publishedThroughChapter,
      })
      .from(books)
      .where(eq(books.slug, config.BOOK_SLUG))
      .limit(1);
    if (!book) throw new Error("ARTICLE_REPAIR_BOOK_NOT_FOUND");
    const scope = createReaderScope({
      bookId: book.id,
      bookSlug: config.BOOK_SLUG,
      requestedChapter: chapter,
      publishedThroughChapter: book.publishedThroughChapter,
    });
    failingTopics = await loadVisiblePreferredNameRows(db, scope, {
      entityIds: failingEntityIds,
    });
  } finally {
    await connection.end();
  }

  const result = await backfillPublishedSnapshots(config, {
    fromChapter: 1,
    throughChapter: chapter,
    refresh: true,
    entitySlugs: failingTopics.map((topic) => topic.slug),
    activateReaderBoundary: false,
  });
  return {
    chapter,
    rebuiltArticles: failingTopics.length,
    snapshotsPublished: result.snapshotsPublished,
    snapshotsFailed: result.snapshotsFailed,
    finalAudit: await auditReaderArticles(config, chapter, false),
  };
}

export async function buildReaderEditorialBoundary(
  config: IngestionConfig,
  chapter: number,
) {
  // Ordinary referent continuity is resolved before claim extraction. Reader
  // activation therefore compiles directly from reviewed object patches.
  // Explicit later confirmed-identity claims are already part of that ledger;
  // routine post-publication duplicate repair is not a boundary stage.
  return backfillPublishedSnapshots(config, {
    fromChapter: chapter,
    throughChapter: chapter,
    activateReaderBoundary: true,
  });
}
