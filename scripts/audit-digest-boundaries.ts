// Find stored entity digests that do not match the article as of their own
// milestone: the stored input hash differs from the hash of the page loaded at
// `as_of_chapter`. That covers digests written from a later reader scope (which
// can cite text a reader at the milestone cannot see) and ordinary staleness
// after adjudications. Read-only by default; makes no model calls.
//
//   pnpm --filter @lotm/db exec node --import tsx ../../scripts/audit-digest-boundaries.ts
//     [--list] [--delete-mismatched]
//
// --delete-mismatched removes those rows. Digests are regenerable derived
// artifacts (reader.entity_digests); readers fall back to an earlier fresh
// milestone or none, and the next view or boundary regenerates them from the
// milestone page. Take a database dump first.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import process from "node:process";

const repoRoot = resolve(fileURLToPath(import.meta.url), "..", "..");
for (const file of [resolve(repoRoot, ".env.local"), resolve(repoRoot, ".env")]) {
  try {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (match && process.env[match[1]!] === undefined) {
        process.env[match[1]!] = match[2]!.replace(/^["']|["']$/gu, "");
      }
    }
  } catch {
    // Optional files.
  }
}

const { entityDigests, getEntityPageForEntity, readerChapterSchema, resolveReaderScope } =
  await import("../packages/db/src/index.ts");
const { digestInput, digestInputHash } = await import("../packages/reader-gen/src/index.ts");
const { db } = await import("../src/lib/database.ts");
const { and, eq, inArray } = await import("drizzle-orm");

const deleteMismatched = process.argv.includes("--delete-mismatched");
const bookSlug = process.env.BOOK_SLUG ?? "lord-of-the-mysteries";
const scope = await resolveReaderScope(db, bookSlug, Number.MAX_SAFE_INTEGER);
if (!scope) throw new Error(`READER_SCOPE_UNAVAILABLE:${bookSlug}`);

const rows = await db
  .select({
    id: entityDigests.id,
    entityId: entityDigests.entityId,
    asOfChapter: entityDigests.asOfChapter,
    inputHash: entityDigests.inputHash,
    model: entityDigests.model,
  })
  .from(entityDigests)
  .where(eq(entityDigests.bookId, scope.bookId));

const mismatched: Array<{ id: string; entityId: string; asOfChapter: number; reason: string }> = [];
let matching = 0;
for (const row of rows) {
  const page = await getEntityPageForEntity(
    db,
    { ...scope, chapter: readerChapterSchema.parse(row.asOfChapter) },
    row.entityId,
  );
  if (!page) {
    mismatched.push({ ...row, reason: "no_article_at_milestone" });
    continue;
  }
  if (digestInputHash(digestInput(page, row.asOfChapter)) === row.inputHash) {
    matching += 1;
  } else {
    mismatched.push({ id: row.id, entityId: row.entityId, asOfChapter: row.asOfChapter, reason: "input_differs_at_milestone" });
  }
}

const byReason = mismatched.reduce<Record<string, number>>((counts, row) => {
  counts[row.reason] = (counts[row.reason] ?? 0) + 1;
  return counts;
}, {});
process.stdout.write(`${JSON.stringify({ digests: rows.length, matching, mismatched: mismatched.length, byReason })}\n`);
if (process.argv.includes("--list")) {
  for (const row of mismatched) {
    process.stdout.write(`${JSON.stringify({ entityId: row.entityId, asOfChapter: row.asOfChapter, reason: row.reason })}\n`);
  }
}

if (deleteMismatched && mismatched.length > 0) {
  const ids = mismatched.map((row) => row.id);
  for (let index = 0; index < ids.length; index += 500) {
    await db.delete(entityDigests).where(
      and(eq(entityDigests.bookId, scope.bookId), inArray(entityDigests.id, ids.slice(index, index + 500))),
    );
  }
  process.stdout.write(`${JSON.stringify({ deleted: ids.length })}\n`);
}
process.exit(0);
