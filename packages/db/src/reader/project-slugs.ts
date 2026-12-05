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
 * - That count is taken as of the designation's own chapter. A count over the
 *   whole corpus let a later chapter decide which same-chapter homonym owns the
 *   bare URL, so the URL told an early reader which one matters later, and URLs
 *   moved as chapters were ingested.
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
  for (const row of await db.execute<{ entity_id: string; chapter: number; weight: number }>(sql`
    select d.entity_id, d.chapter,
           (select count(*) from knowledge.observations o
             where o.entity_id = d.entity_id and o.visible_from_chapter <= d.chapter)
         + (select count(*) from knowledge.entity_names n
             where n.entity_id = d.entity_id and n.visible_from_chapter <= d.chapter)
             as weight
      from (select distinct entity_id, visible_from_chapter as chapter
              from knowledge.entity_names
             where book_id = ${bookId}) d
  `)) {
    weights.set(slugWeightKey(row.entity_id, Number(row.chapter)), Number(row.weight) || 0);
  }
  designations.sort(designationSlugOrder(weights));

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

const slugWeightKey = (entityId: string, chapter: number) => `${entityId}@${chapter}`;

/**
 * Slug claim order: earlier designations first; among designations of one
 * chapter, the entity better attested AS OF THAT CHAPTER first; then id.
 * `weights` is keyed by slugWeightKey(entityId, designation chapter), so
 * nothing published after a designation's chapter can change its order.
 */
export function designationSlugOrder(weights: ReadonlyMap<string, number>) {
  const weightOf = (row: { entityId: string; chapter: number }) =>
    weights.get(slugWeightKey(row.entityId, row.chapter)) ?? 0;
  return (
    left: { id: string; entityId: string; chapter: number },
    right: { id: string; entityId: string; chapter: number },
  ) =>
    left.chapter - right.chapter ||
    weightOf(right) - weightOf(left) ||
    left.id.localeCompare(right.id);
}

export { slugWeightKey };
