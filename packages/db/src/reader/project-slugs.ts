import { asc, eq, sql } from "drizzle-orm";
import type { Database } from "../client";
import { artifactSlugs, entityNames } from "../schema";
import { resolveReaderSlug } from "./routes";

/**
 * Rebuild the public-URL projection for one book: one clean slug per
 * (entity, normalized name), every designation row in the group sharing it.
 *
 * Idempotent and wholesale — the projection is a bijection over current
 * designations, so each run deletes and reinserts inside one transaction
 * (readers on READ COMMITTED never observe the empty middle state). Called
 * per-chapter from ingestion's reader-boundary stage and by the manual
 * `pnpm project:slugs` escape hatch; both go through this one implementation
 * so the URL rules cannot drift.
 *
 * Grouping and tie-breaks, both measured against real corpus failures:
 * - One URL per (entity, name), not per designation row: a name re-attested in
 *   a later chapter is a new row, and per-row URLs handed the canonical
 *   article a ladder rung (`/klein-5`) while `/klein` pointed at an older row
 *   of the same person.
 * - Across DIFFERENT entities sharing a name, the better-attested entity takes
 *   the bare URL (a count, not a judgement): UUID order once handed `/klein`
 *   to a one-observation duplicate instead of Klein Moretti with 48.
 */
export async function projectArtifactSlugs(db: Database, bookId: string) {
  const designations = await db
    .select({
      id: entityNames.id,
      entityId: entityNames.entityId,
      normalizedName: entityNames.normalizedName,
      displayName: entityNames.displayName,
      chapter: entityNames.visibleFromChapter,
    })
    .from(entityNames)
    .where(eq(entityNames.bookId, bookId))
    .orderBy(asc(entityNames.visibleFromChapter), asc(entityNames.id));

  const weights = new Map<string, number>();
  for (const row of await db.execute<{ entity_id: string; weight: number }>(sql`
    select e.id as entity_id,
           (select count(*) from knowledge.observations o where o.entity_id = e.id)
         + (select count(*) from knowledge.entity_names n where n.entity_id = e.id)
             as weight
      from knowledge.entities e
     where e.book_id = ${bookId}
  `)) {
    weights.set(row.entity_id, Number(row.weight) || 0);
  }
  designations.sort(
    (left, right) =>
      left.chapter - right.chapter ||
      (weights.get(right.entityId) ?? 0) - (weights.get(left.entityId) ?? 0) ||
      left.id.localeCompare(right.id),
  );

  const taken = new Set<string>();
  const slugByGroup = new Map<string, string>();
  const projected: Array<{ entityNameId: string; slug: string }> = [];
  for (const designation of designations) {
    const group = `${designation.entityId} ${designation.normalizedName}`;
    let slug = slugByGroup.get(group);
    if (!slug) {
      slug = await resolveReaderSlug(
        designation.displayName,
        async (candidate) => taken.has(candidate),
      );
      taken.add(slug);
      slugByGroup.set(group, slug);
    }
    projected.push({ entityNameId: designation.id, slug });
  }

  await db.transaction(async (transaction) => {
    await transaction
      .delete(artifactSlugs)
      .where(eq(artifactSlugs.bookId, bookId));
    for (let start = 0; start < projected.length; start += 500) {
      await transaction.insert(artifactSlugs).values(
        projected.slice(start, start + 500).map((row) => ({
          bookId,
          slug: row.slug,
          entityNameId: row.entityNameId,
        })),
      );
    }
  });

  return {
    designations: projected.length,
    publicUrls: slugByGroup.size,
    ladderedUrls: [
      ...new Set(
        projected
          .filter((row) => /-\d+$/u.test(row.slug))
          .map((row) => row.slug),
      ),
    ].length,
  };
}
