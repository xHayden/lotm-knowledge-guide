// Manual escape hatch: rebuild the public-URL projection by hand.
//
// The real implementation lives in @lotm/db (packages/db/src/reader/
// project-slugs.ts) and is ALSO called per-chapter by ingestion\'s
// reader-boundary stage — this script exists for corpora ingested before that
// wiring and for recovery. It does not take the compiler write lock; safe
// because the projection is idempotent and transactional, but expect the next
// chapter boundary to redo it.
//
//   pnpm project:slugs             # report current state, write nothing
//   pnpm project:slugs -- --apply  # rebuild the projection

import process from "node:process";
import { eq } from "drizzle-orm";
import { createDatabase } from "../packages/db/src/client.ts";
import { artifactSlugs, books } from "../packages/db/src/schema/index.ts";
import { projectArtifactSlugs } from "../packages/db/src/reader/project-slugs.ts";
import runtimeDefaults from "../config/runtime-defaults.json" with {
  type: "json",
};

const apply = process.argv.includes("--apply");
const bookSlug = process.env.BOOK_SLUG ?? runtimeDefaults.bookSlug;
const { db, connection } = createDatabase(
  process.env.DATABASE_URL ?? runtimeDefaults.databaseUrl,
);

try {
  const [book] = await db
    .select({ id: books.id })
    .from(books)
    .where(eq(books.slug, bookSlug))
    .limit(1);
  if (!book) throw new Error(`BOOK_NOT_FOUND:${bookSlug}`);

  if (!apply) {
    const [{ count }] = await db
      .select({ count: artifactSlugs.id })
      .from(artifactSlugs)
      .where(eq(artifactSlugs.bookId, book.id))
      .limit(1)
      .then((rows) => [{ count: rows.length }]);
    process.stdout.write(
      `Projection ${count > 0 ? "exists" : "EMPTY"}. Re-run with --apply to rebuild.\n`,
    );
  } else {
    const result = await projectArtifactSlugs(db, book.id);
    process.stdout.write(
      `Projected ${result.designations} designations into ${result.publicUrls} public URLs (${result.ladderedUrls} on a collision rung).\n`,
    );
  }
} finally {
  await connection.end();
}
