import { and, eq, inArray, lte, or } from "drizzle-orm";
import type { Database } from "../client";
import type { EntityKind } from "../domain";
import { artifactSlugs, entities, entityNames } from "../schema";
import type { ReaderTopic } from "./contracts";
import { activeClaimSql } from "./eligibility";
import { visibleEntityKindSql } from "./entity-kinds";
import { presentReaderTopics, resolveReaderIdentityIndex } from "./identity";
import type { EligibleReaderDesignation } from "./policies";
import type { ReaderScope } from "./scope";

const PUBLISHED = "published" as const;

/**
 * The name row `resolveReaderPageSourceName` picks for `slug` among `rows`:
 * a row whose published URL is the slug before one whose internal slug is,
 * then the lowest name ID (uuid order is the order of its lowercase
 * hexadecimal text).
 */
export function pickReaderSourceName<
  Row extends { slug: string; artifactSlug: string | null; nameId: string },
>(rows: readonly Row[], slug: string): Row | undefined {
  let best: { row: Row; rank: number } | undefined;
  for (const row of rows) {
    const rank = row.artifactSlug === slug ? 0 : row.slug === slug ? 1 : -1;
    if (rank < 0) continue;
    if (
      !best ||
      rank < best.rank ||
      (rank === best.rank && row.nameId < best.row.nameId)
    ) {
      best = { row, rank };
    }
  }
  return best?.row;
}

/** A slug's article identity: what `getEntityPage` resolves before it reads any content. */
export interface ReaderPageIdentity {
  slug: string;
  /** The entity whose name row the slug selected. */
  sourceEntityId: string;
  /**
   * The identity component. Its order follows the seeds the index was built
   * from, so readers use it only as a set.
   */
  memberEntityIds: readonly string[];
  canonicalName: EligibleReaderDesignation;
}

/**
 * `getEntityPage`'s first step for every slug at once: the slug's name row,
 * its identity component and that component's canonical name. A slug maps to
 * null where `getEntityPage` returns null at this step (no visible name row,
 * or no canonical name). One name statement and one identity index for the
 * whole batch: an identity component does not depend on the other seeds.
 * `getEntityPage` calls this with its one slug.
 */
export async function resolveReaderPageIdentities(
  db: Database,
  scope: ReaderScope,
  slugs: readonly string[],
): Promise<Map<string, ReaderPageIdentity | null>> {
  const identities = new Map<string, ReaderPageIdentity | null>();
  const distinct = [...new Set(slugs)];
  if (distinct.length === 0) return identities;

  // resolveReaderPageSourceName, for every slug at once.
  const nameRows = await db
    .select({
      entityId: entityNames.entityId,
      slug: entityNames.slug,
      name: entityNames.displayName,
      firstKnownChapter: entityNames.visibleFromChapter,
      kind: visibleEntityKindSql(scope),
      nameId: entityNames.id,
      artifactSlug: artifactSlugs.slug,
    })
    .from(entityNames)
    .innerJoin(entities, eq(entities.id, entityNames.entityId))
    .leftJoin(artifactSlugs, eq(artifactSlugs.entityNameId, entityNames.id))
    .where(
      and(
        eq(entityNames.bookId, scope.bookId),
        or(
          inArray(artifactSlugs.slug, distinct),
          inArray(entityNames.slug, distinct),
        ),
        eq(entityNames.publicationState, PUBLISHED),
        lte(entityNames.visibleFromChapter, scope.chapter),
        activeClaimSql("entity_name", entityNames.id),
      ),
    );
  const resolved = new Map<string, (typeof nameRows)[number]>();
  for (const slug of distinct) {
    const row = pickReaderSourceName(nameRows, slug);
    // A future slug and an unknown slug intentionally share this path.
    if (row) resolved.set(slug, row);
    else identities.set(slug, null);
  }
  if (resolved.size === 0) return identities;

  const identity = await resolveReaderIdentityIndex(db, scope, [
    ...resolved.values(),
  ]);
  for (const [slug, row] of resolved) {
    const resolution = identity.resolve(row.entityId);
    identities.set(
      slug,
      resolution.canonicalName
        ? {
            slug,
            sourceEntityId: row.entityId,
            memberEntityIds: resolution.memberEntityIds,
            canonicalName: resolution.canonicalName,
          }
        : null,
    );
  }
  return identities;
}

/** The canonical name's row, as `getEntityPage` reads it before presenting it. */
export interface ReaderPageHeadingRow {
  entityId: string;
  slug: string;
  name: string;
  firstKnownChapter: number;
  kind: EntityKind;
}

export interface ReaderPageHead extends ReaderPageIdentity {
  headingRow: ReaderPageHeadingRow;
  /** The article's presented topic: `getEntityPage(...).topic`. */
  topic: ReaderTopic;
}

/**
 * `getEntityPage`'s heading step for every identity at once: the canonical
 * name's row and its presented topic. Null where `getEntityPage` returns null
 * at this step. Presentation resolves each topic on its own, so batching does
 * not change any page's topic. Keyed by slug.
 */
export async function presentReaderPageHeads(
  db: Database,
  scope: ReaderScope,
  identities: readonly ReaderPageIdentity[],
): Promise<Map<string, ReaderPageHead | null>> {
  const heads = new Map<string, ReaderPageHead | null>();
  if (identities.length === 0) return heads;
  const headingRows = await db
    .select({
      entityId: entityNames.entityId,
      slug: entityNames.slug,
      name: entityNames.displayName,
      firstKnownChapter: entityNames.visibleFromChapter,
      kind: visibleEntityKindSql(scope),
      nameId: entityNames.id,
    })
    .from(entityNames)
    .innerJoin(entities, eq(entities.id, entityNames.entityId))
    .where(
      and(
        inArray(entityNames.id, [
          ...new Set(identities.map((identity) => identity.canonicalName.id)),
        ]),
        eq(entityNames.publicationState, PUBLISHED),
        lte(entityNames.visibleFromChapter, scope.chapter),
        activeClaimSql("entity_name", entityNames.id),
      ),
    );
  const headingRowByNameId = new Map(
    headingRows.map(({ nameId, ...row }) => [nameId, row]),
  );
  const displayed = await presentReaderTopics(
    db,
    scope,
    [...headingRowByNameId.values()].map((row) => ({
      ...row,
      sourceName: row.name,
    })),
  );
  for (const identity of identities) {
    const headingRow = headingRowByNameId.get(identity.canonicalName.id);
    const topic = headingRow
      ? displayed.bySourceEntityId.get(headingRow.entityId)
      : undefined;
    heads.set(
      identity.slug,
      headingRow && topic ? { ...identity, headingRow, topic } : null,
    );
  }
  return heads;
}

/** `getEntityPage`'s head for every slug: both steps above. */
export async function resolveReaderPageHeads(
  db: Database,
  scope: ReaderScope,
  slugs: readonly string[],
): Promise<Map<string, ReaderPageHead | null>> {
  const identities = await resolveReaderPageIdentities(db, scope, slugs);
  const heads = await presentReaderPageHeads(
    db,
    scope,
    [...identities.values()].filter(
      (identity): identity is ReaderPageIdentity => identity !== null,
    ),
  );
  for (const [slug, identity] of identities) {
    if (!identity) heads.set(slug, null);
  }
  return heads;
}
