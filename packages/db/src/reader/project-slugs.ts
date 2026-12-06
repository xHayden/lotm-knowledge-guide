import { asc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../client";
import { artifactSlugs, entityNames } from "../schema";
import { resolveReaderSlug } from "./routes";

/**
 * Rebuild the public-URL projection for one book: one clean slug per
 * (entity, normalized name), every designation row in the group sharing it.
 *
 * Idempotent and transactional: the projection is a bijection over current
 * designations, computed whole on every run. Only rows whose slug differs
 * from the projection are written (stale rows deleted, missing rows
 * inserted, in one transaction), so the table ends exactly as a wholesale
 * delete-and-reinsert would leave it, without rewriting every unchanged URL
 * at every chapter. Readers on READ COMMITTED never observe a partial state.
 * Called per-chapter from ingestion's reader-boundary stage and by the manual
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

  // Per-(entity, chapter) row counts, deliberately ungated: the chapter gate
  // is applied by chapterAttestationWeights in one pass over these groups.
  // The former correlated count per (entity, chapter) scanned every
  // observation once per entity (the observations index is published-only).
  const counts: AttestationCount[] = [];
  for (const row of await db.execute<{
    entity_id: string;
    chapter: number;
    count: number;
  }>(sql`
    select o.entity_id, o.visible_from_chapter as chapter, count(*) as count
      from knowledge.observations o
     where o.entity_id in (select entity_id from knowledge.entity_names where book_id = ${bookId})
     group by o.entity_id, o.visible_from_chapter
    union all
    select n.entity_id, n.visible_from_chapter as chapter, count(*) as count
      from knowledge.entity_names n
     where n.entity_id in (select entity_id from knowledge.entity_names where book_id = ${bookId})
     group by n.entity_id, n.visible_from_chapter
  `)) {
    counts.push({
      entityId: row.entity_id,
      chapter: Number(row.chapter),
      count: Number(row.count) || 0,
    });
  }
  const weights = chapterAttestationWeights(designations, counts);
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

  let rowsDeleted = 0;
  let rowsInserted = 0;
  await db.transaction(async (transaction) => {
    const existing = await transaction
      .select({
        id: artifactSlugs.id,
        entityNameId: artifactSlugs.entityNameId,
        slug: artifactSlugs.slug,
      })
      .from(artifactSlugs)
      .where(eq(artifactSlugs.bookId, bookId));
    const { staleIds, missing } = artifactSlugChanges(existing, projected);
    for (let start = 0; start < staleIds.length; start += 500) {
      await transaction
        .delete(artifactSlugs)
        .where(inArray(artifactSlugs.id, staleIds.slice(start, start + 500)));
    }
    for (let start = 0; start < missing.length; start += 500) {
      await transaction.insert(artifactSlugs).values(
        missing.slice(start, start + 500).map((row) => ({
          bookId,
          slug: row.slug,
          entityNameId: row.entityNameId,
        })),
      );
    }
    rowsDeleted = staleIds.length;
    rowsInserted = missing.length;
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
    rowsDeleted,
    rowsInserted,
  };
}

const slugWeightKey = (entityId: string, chapter: number) => `${entityId}@${chapter}`;

type AttestationCount = { entityId: string; chapter: number; count: number };

/**
 * The homonym weight of each (entity, designation chapter): the number of
 * counted rows of that entity visible at or before that chapter, keyed by
 * slugWeightKey. `counts` are per-(entity, chapter) group counts, several
 * groups per chapter allowed (observations and designations arrive
 * separately); a key with no counted row at or before its chapter weighs 0.
 * Nothing after a designation's own chapter contributes to its weight.
 */
export function chapterAttestationWeights(
  keys: Iterable<{ entityId: string; chapter: number }>,
  counts: Iterable<AttestationCount>,
) {
  const byEntity = new Map<string, Array<{ chapter: number; count: number }>>();
  for (const row of counts) {
    const rows = byEntity.get(row.entityId);
    if (rows) rows.push({ chapter: row.chapter, count: row.count });
    else byEntity.set(row.entityId, [{ chapter: row.chapter, count: row.count }]);
  }
  // Per entity: groups in ascending chapter order, each with the running
  // total through itself. The last group at or before a chapter therefore
  // carries every count at or before it, including same-chapter groups.
  const cumulative = new Map<string, { chapters: number[]; totals: number[] }>();
  for (const [entityId, rows] of byEntity) {
    rows.sort((left, right) => left.chapter - right.chapter);
    const chapters: number[] = [];
    const totals: number[] = [];
    let total = 0;
    for (const row of rows) {
      total += row.count;
      chapters.push(row.chapter);
      totals.push(total);
    }
    cumulative.set(entityId, { chapters, totals });
  }
  const weights = new Map<string, number>();
  for (const key of keys) {
    const weightKey = slugWeightKey(key.entityId, key.chapter);
    if (weights.has(weightKey)) continue;
    const entity = cumulative.get(key.entityId);
    let weight = 0;
    if (entity) {
      // The last group whose chapter is <= key.chapter.
      let low = 0;
      let high = entity.chapters.length - 1;
      let found = -1;
      while (low <= high) {
        const middle = (low + high) >> 1;
        if (entity.chapters[middle]! <= key.chapter) {
          found = middle;
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }
      if (found >= 0) weight = entity.totals[found]!;
    }
    weights.set(weightKey, weight);
  }
  return weights;
}

/**
 * The writes that turn the book's current slug rows into `projected`: a row
 * is stale when its designation is no longer projected, carries another
 * slug, or repeats a designation already kept; a projected designation with
 * no kept row is missing. Deleting the stale rows and then inserting the
 * missing ones leaves exactly one row per projected designation, carrying its
 * projected slug — the (designation, slug) state a wholesale
 * delete-and-reinsert produces — and writes nothing when nothing changed.
 */
export function artifactSlugChanges(
  existing: ReadonlyArray<{ id: string; entityNameId: string; slug: string }>,
  projected: ReadonlyArray<{ entityNameId: string; slug: string }>,
) {
  const projectedSlug = new Map<string, string>();
  for (const row of projected) projectedSlug.set(row.entityNameId, row.slug);
  const kept = new Set<string>();
  const staleIds: string[] = [];
  for (const row of existing) {
    if (
      projectedSlug.get(row.entityNameId) === row.slug &&
      !kept.has(row.entityNameId)
    ) {
      kept.add(row.entityNameId);
    } else {
      staleIds.push(row.id);
    }
  }
  const missing: Array<{ entityNameId: string; slug: string }> = [];
  for (const [entityNameId, slug] of projectedSlug) {
    if (!kept.has(entityNameId)) missing.push({ entityNameId, slug });
  }
  return { staleIds, missing };
}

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
