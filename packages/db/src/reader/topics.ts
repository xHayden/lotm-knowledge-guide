import {
  and,
  asc,
  eq,
  inArray,
  lte,
} from "drizzle-orm";
import type { Database } from "../client";
import {
  entities,
  entityNames,
  evidenceSpans,
  sourceBlocks,
} from "../schema";
import type { ReaderTopic } from "./contracts";
import { activeClaimSql } from "./eligibility";
import { visibleEntityKindSql } from "./entity-kinds";
import { presentReaderTopics } from "./identity";
import { reviewedDesignationSql, selectReaderDesignation } from "./policies";
import type { ReaderScope } from "./scope";

export interface VisibleReaderNameRow extends ReaderTopic {
  normalizedName: string;
}

/**
 * Every published, chapter-visible designation name for the given entities,
 * one row per name (NOT collapsed to a single canonical heading the way
 * loadVisiblePreferredNameRows is). Used to link prose that refers to a related
 * entity by any of its attested names — e.g. "Wendy Smyrin" when that entity's
 * reader heading is "Mrs. Smyrin" — instead of only the one selected heading.
 *
 * Returns the FULL set (including descriptors/provisional): the article's own
 * self-names use it to suppress self-links, so it must not be pre-filtered.
 * Callers linking OTHER entities drop descriptor names via isDescriptorDesignation.
 */
export async function loadEntityDesignationNames(
  db: Database,
  scope: ReaderScope,
  entityIds: readonly string[],
): Promise<Array<{ entityId: string; name: string; nameKind: string }>> {
  if (entityIds.length === 0) return [];
  return db
    .select({
      entityId: entityNames.entityId,
      name: entityNames.displayName,
      nameKind: entityNames.nameKind,
    })
    .from(entityNames)
    .where(
      and(
        eq(entityNames.bookId, scope.bookId),
        eq(entityNames.publicationState, "published"),
        lte(entityNames.visibleFromChapter, scope.chapter),
        activeClaimSql("entity_name", entityNames.id),
        inArray(entityNames.entityId, [...entityIds]),
      ),
    );
}

export async function loadVisiblePreferredNameRows(
  db: Database,
  scope: ReaderScope,
  options: {
    entityIds?: readonly string[];
    limit?: number;
  } = {},
): Promise<VisibleReaderNameRow[]> {
  if (options.entityIds?.length === 0) return [];

  const rows = await db
    .select({
      entityId: entityNames.entityId,
      slug: entityNames.slug,
      name: entityNames.displayName,
      normalizedName: entityNames.normalizedName,
      firstKnownChapter: entityNames.visibleFromChapter,
      kind: visibleEntityKindSql(scope),
      nameId: entityNames.id,
      nameKind: entityNames.nameKind,
      namingReviewed: reviewedDesignationSql(),
      sourceOrder: sourceBlocks.order,
      evidenceStartCodePoint: evidenceSpans.startCodePoint,
    })
    .from(entityNames)
    .innerJoin(entities, eq(entities.id, entityNames.entityId))
    .innerJoin(
      evidenceSpans,
      eq(evidenceSpans.id, entityNames.evidenceSpanId),
    )
    .innerJoin(
      sourceBlocks,
      eq(sourceBlocks.id, evidenceSpans.sourceBlockId),
    )
    .where(
      and(
        eq(entityNames.bookId, scope.bookId),
        eq(entityNames.publicationState, "published"),
        lte(entityNames.visibleFromChapter, scope.chapter),
        activeClaimSql("entity_name", entityNames.id),
        options.entityIds
          ? inArray(entityNames.entityId, [...options.entityIds])
          : undefined,
      ),
    )
    .orderBy(
      asc(entityNames.entityId),
      asc(entityNames.visibleFromChapter),
      asc(sourceBlocks.order),
      asc(evidenceSpans.startCodePoint),
      asc(entityNames.id),
    );

  const rowsByEntity = new Map<string, typeof rows>();
  for (const row of rows) {
    const names = rowsByEntity.get(row.entityId) ?? [];
    names.push(row);
    rowsByEntity.set(row.entityId, names);
  }
  const selected = [...rowsByEntity.values()].flatMap((names) => {
    const designation = selectReaderDesignation(
      scope.bookSlug,
      scope.chapter,
      names.map((name) => ({
        ...name,
        id: name.nameId,
        text: name.name,
        chapter: name.firstKnownChapter,
      })),
    );
    if (!designation) return [];
    const {
      nameId: _nameId,
      sourceOrder: _sourceOrder,
      evidenceStartCodePoint: _evidenceStartCodePoint,
      id: _id,
      text: _text,
      chapter: _chapter,
      ...topic
    } = designation.sourceName;
    return [topic];
  });
  return options.limit === undefined
    ? selected
    : selected.slice(0, options.limit);
}

export async function loadVisibleReaderTopics(
  db: Database,
  scope: ReaderScope,
  options: {
    entityIds?: readonly string[];
    limit?: number;
  } = {},
) {
  const rows = await loadVisiblePreferredNameRows(db, scope, options);
  return presentReaderTopics(db, scope, rows);
}
