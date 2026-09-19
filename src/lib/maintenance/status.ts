import { books, ingestionRuns, modelVersions } from "@lotm/db";
import { desc, eq } from "drizzle-orm";
import runtimeDefaults from "../../../config/runtime-defaults.json";
import { db } from "../database";

/** One content-free database projection for SSR and live refresh; never writes. */
export async function readMaintenanceStatus() {
  try {
    const [book] = await db.select({ id: books.id, parsed: books.parsedThroughChapter,
      published: books.publishedThroughChapter, readerReady: books.readerThroughChapter,
      expected: books.expectedChapters }).from(books)
      .where(eq(books.slug, import.meta.env.BOOK_SLUG ?? runtimeDefaults.bookSlug)).limit(1);
    const [runs, models] = await Promise.all([
      book ? db.select({ chapter: ingestionRuns.chapter, stage: ingestionRuns.stage,
        state: ingestionRuns.state, accepted: ingestionRuns.acceptedCount,
        diagnostic: ingestionRuns.diagnosticCode, startedAt: ingestionRuns.startedAt,
        finishedAt: ingestionRuns.finishedAt }).from(ingestionRuns)
        .where(eq(ingestionRuns.bookId, book.id)).orderBy(desc(ingestionRuns.createdAt)).limit(20) : [],
      db.select({ role: modelVersions.role, provider: modelVersions.provider,
        tag: modelVersions.modelTag, dimensions: modelVersions.dimensions })
        .from(modelVersions).orderBy(modelVersions.role, desc(modelVersions.createdAt)).limit(50),
    ]);
    return { available: true, book: book ?? null,
      runs: runs.map(run => ({ ...run, startedAt: run.startedAt?.getTime() ?? null,
        finishedAt: run.finishedAt?.getTime() ?? null })), models };
  } catch {
    return { available: false, book: null, runs: [], models: [] };
  }
}

export type MaintenanceStatus = Awaited<ReturnType<typeof readMaintenanceStatus>>;
