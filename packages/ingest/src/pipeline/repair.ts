import {
  books,
  createDatabase,
  createReaderScope,
  loadVisiblePreferredNameRows,
  projectArtifactSlugs,
} from "@lotm/db";
import { eq } from "drizzle-orm";
import { auditReaderArticles } from "../audit/articles";
import type { IngestionConfig } from "../config";
import { generateReaderContentBoundary } from "./reader-content";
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
  const editorial = await backfillPublishedSnapshots(config, {
    fromChapter: chapter,
    throughChapter: chapter,
    activateReaderBoundary: true,
  });
  await projectReaderSlugBoundary(config, chapter);
  // Recap + changed-article digests, generated as part of publication so
  // nothing waits for a page visit or a manual backfill. Fail-soft.
  await generateReaderContentBoundary(config, chapter);
  return editorial;
}

/**
 * Rebuild the public-URL projection after a chapter's reader boundary lands.
 *
 * The chapter just published new designation rows; without this the reader
 * serves the new articles at their internal hashed slugs until someone runs
 * `pnpm project:slugs` by hand (which is exactly what kept happening).
 * Idempotent, recomputed whole (writing only the rows that changed), and
 * outside every pipeline fingerprint, so it changes no model-facing behavior
 * and no build-cache key. A failure here is logged
 * and swallowed: the projection is derived data with a manual escape hatch,
 * and it must never fail a chapter whose corpus publication already committed.
 */
export async function projectReaderSlugBoundary(
  config: IngestionConfig,
  chapter: number,
) {
  const { db, connection } = createDatabase(config.DATABASE_URL);
  try {
    const [book] = await db
      .select({ id: books.id })
      .from(books)
      .where(eq(books.slug, config.BOOK_SLUG))
      .limit(1);
    if (!book) return;
    const result = await projectArtifactSlugs(db, book.id);
    process.stdout.write(
      `${JSON.stringify({
        stage: "reader_slug_projection",
        chapter,
        designations: result.designations,
        publicUrls: result.publicUrls,
        ladderedUrls: result.ladderedUrls,
        rowsDeleted: result.rowsDeleted,
        rowsInserted: result.rowsInserted,
      })}\n`,
    );
  } catch (error) {
    process.stdout.write(
      `${JSON.stringify({
        stage: "reader_slug_projection",
        chapter,
        state: "failed",
        error: error instanceof Error ? error.message : "UNKNOWN",
      })}\n`,
    );
  } finally {
    await connection.end();
  }
}
