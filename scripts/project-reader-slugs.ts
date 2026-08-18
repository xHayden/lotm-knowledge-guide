// Projection: build the public URL of every artifact.
//
// A reader-facing slug is derived data, not a claim. It cannot live on
// `knowledge.entity_names` — those rows are published claims and
// `prevent_published_mutation` rejects every update to them, which is the
// guarantee that keeps the corpus honest. So the mapping lives in
// `reader.artifact_slugs` and is rebuilt from display names, which is also what
// makes it stable: the legacy slug embedded a `defaultRandom()` UUID fragment
// and was therefore reissued by every rebuild.
//
// Reads claims, writes only the projection. Idempotent: rerunning over an
// unchanged corpus produces an unchanged table.
//
//   node --import tsx scripts/project-reader-slugs.ts           # report only
//   node --import tsx scripts/project-reader-slugs.ts --apply   # write
//   node --import tsx scripts/project-reader-slugs.ts --json

import process from "node:process";
import { asc, eq, sql } from "drizzle-orm";
import { createDatabase } from "../packages/db/src/client.ts";
import {
  artifactSlugs,
  books,
  entityNames,
} from "../packages/db/src/schema/index.ts";
import { resolveReaderSlug } from "../packages/db/src/reader/routes.ts";
import runtimeDefaults from "../config/runtime-defaults.json" with {
  type: "json",
};

const apply = process.argv.includes("--apply");
const asJson = process.argv.includes("--json");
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

  const designations = await db
    .select({
      id: entityNames.id,
      entityId: entityNames.entityId,
      normalizedName: entityNames.normalizedName,
      internalSlug: entityNames.slug,
      displayName: entityNames.displayName,
      chapter: entityNames.visibleFromChapter,
    })
    .from(entityNames)
    .where(eq(entityNames.bookId, book.id))
    .orderBy(asc(entityNames.visibleFromChapter), asc(entityNames.id));

  // When two designations share a name across DIFFERENT entities, one takes the
  // bare URL and the other a rung. Ordering by UUID decided that arbitrarily —
  // in this corpus it handed `/klein` to a one-observation duplicate rather
  // than to Klein Moretti, who has 48. The better-attested entity wins.
  //
  // This is a count, not a judgement. No code here decides whether two
  // designations denote the same referent; it only asks which row the corpus
  // has more to say about. The earliest chapter still leads, so a name keeps
  // the URL it was first published under.
  const weights = new Map<string, number>();
  for (const row of await db.execute<{ entity_id: string; weight: number }>(sql`
    select e.id as entity_id,
           (select count(*) from knowledge.observations o where o.entity_id = e.id)
         + (select count(*) from knowledge.entity_names n where n.entity_id = e.id)
             as weight
      from knowledge.entities e
     where e.book_id = ${book.id}
  `)) {
    weights.set(row.entity_id, Number(row.weight) || 0);
  }
  designations.sort(
    (left, right) =>
      left.chapter - right.chapter ||
      (weights.get(right.entityId) ?? 0) - (weights.get(left.entityId) ?? 0) ||
      left.id.localeCompare(right.id),
  );

  // One URL per (entity, name), not per designation row.
  //
  // An artifact commonly carries the same name on several rows — a name
  // re-attested in a later chapter is a new row — and which row is canonical
  // depends on the reader's chapter. Minting a slug per row therefore handed
  // the canonical article a ladder rung (`/klein-5`) while `/klein` pointed at
  // an older row of the same person. Grouping first means every row in the
  // group shares one slug, so the clean URL is correct at every chapter, and
  // the ladder only ever separates genuinely different artifacts.
  const taken = new Set<string>();
  const slugByGroup = new Map<string, string>();
  const projected: Array<{
    entityNameId: string;
    slug: string;
    name: string;
    chapter: number;
    internalSlug: string;
  }> = [];
  for (const designation of designations) {
    const group = `${designation.entityId}\u0000${designation.normalizedName}`;
    let slug = slugByGroup.get(group);
    if (!slug) {
      slug = await resolveReaderSlug(
        designation.displayName,
        async (candidate) => taken.has(candidate),
      );
      taken.add(slug);
      slugByGroup.set(group, slug);
    }
    projected.push({
      entityNameId: designation.id,
      slug,
      name: designation.displayName,
      chapter: designation.chapter,
      internalSlug: designation.internalSlug,
    });
  }

  const existing = new Map(
    (
      await db
        .select({
          entityNameId: artifactSlugs.entityNameId,
          slug: artifactSlugs.slug,
        })
        .from(artifactSlugs)
        .where(eq(artifactSlugs.bookId, book.id))
    ).map((row) => [row.entityNameId, row.slug]),
  );
  const changed = projected.filter(
    (row) => existing.get(row.entityNameId) !== row.slug,
  );
  const laddered = [...new Set(projected.filter((row) => /-\d+$/u.test(row.slug)).map((row) => row.slug))];

  if (asJson) {
    process.stdout.write(
      `${JSON.stringify(
        { designations: projected.length, changed, laddered },
        null,
        2,
      )}\n`,
    );
  } else {
    process.stdout.write(
      `${projected.length} designations · ${slugByGroup.size} public URLs · ${changed.length} to write · ${laddered.length} on a collision rung\n`,
    );
    for (const slug of laddered) {
      process.stdout.write(`  rung: /${slug}\n`);
    }
  }

  if (apply) {
    // Replace wholesale inside one transaction: the projection is a bijection
    // over current designations, so a rebuild must not accumulate rows for
    // designations that no longer exist.
    await db.transaction(async (transaction) => {
      await transaction
        .delete(artifactSlugs)
        .where(eq(artifactSlugs.bookId, book.id));
      for (let start = 0; start < projected.length; start += 500) {
        await transaction.insert(artifactSlugs).values(
          projected.slice(start, start + 500).map((row) => ({
            bookId: book.id,
            slug: row.slug,
            entityNameId: row.entityNameId,
          })),
        );
      }
    });
    process.stdout.write(`Projected ${projected.length} public URLs.\n`);
  } else if (changed.length > 0) {
    process.stdout.write("\nNothing written. Re-run with --apply.\n");
  }
} finally {
  await connection.end();
}
