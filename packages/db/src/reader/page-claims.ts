/**
 * The rows an article's claims come from, for many pages in a fixed number
 * of statements: own observations and structured details, relationships,
 * and Context rows. Every row is selected by the statement builders and
 * conditions `getEntityPage` uses, and mapped by the same functions, batched
 * over the pages. Heads come from `page-heads.ts`, which `getEntityPage` also
 * calls.
 *
 * The material equals the page's on everything but order among rows that tie
 * on `getEntityPage`'s ORDER BY (the database's choice in both). One cut needs
 * care: an article shows the first 24 Context rows of each claim table. Each
 * page here reads 25; when the 24th and 25th tie on that ORDER BY, which of
 * them the article keeps is the database's choice, so the page is marked
 * `contextCutTied` and its Context rows are not given.
 *
 * Reading stops early for a page once `settled(material)` says so, checked
 * after the own facts and again after the relationships, so a caller that
 * needs only some of the rows does not read the rest.
 *
 * Pages are read in consecutive batches (`readerBatchLimits`) so that no
 * statement exceeds Postgres's bind-parameter limit.
 */
import { and, eq, sql, type AnyColumn } from "drizzle-orm";
import type { Database } from "../client";
import {
  evidenceSpans,
  observations,
  sourceBlocks,
  structuredObservations,
} from "../schema";
import type {
  ReaderAlias,
  ReaderContextualMention,
  ReaderObservation,
  ReaderRelationship,
  ReaderStructuredDetail,
  ReaderTopic,
} from "./contracts";
import {
  readerBatchLimits,
  readerBatches,
  type ReaderBatchLimits,
  type ReaderPageHead,
} from "./page-heads";
import {
  compareEntityPageRelationships,
  contextMentionPatterns,
  contextMentionPredicate,
  entityPageAliasRows,
  entityPageContextualMentionLimit,
  entityPageContextualMentions,
  entityPageObservationContextConditions,
  entityPageObservationContextFields,
  entityPageObservationOrder,
  entityPageOwnObservationConditions,
  entityPageOwnStructuredConditions,
  entityPageReaderAliases,
  entityPageRelatedEntityId,
  entityPageRelationship,
  entityPageRelationshipRows,
  entityPageStructuredContextConditions,
  entityPageStructuredContextFields,
  entityPageStructuredOrder,
  mergeEntityPageContextRows,
  readerEvidenceSpanFields,
  readerSqlArray,
  type EntityPageObservationContextRow,
  type EntityPageStructuredContextRow,
} from "./repository";
import type { ReaderScope } from "./scope";
import { loadVisibleReaderTopics } from "./topics";

/** An own fact as the page lists it, without its source paragraph (not read here). */
export type ReaderPageOwnObservation = Omit<ReaderObservation, "sourceParagraph">;
export type ReaderPageOwnStructuredDetail = Omit<
  ReaderStructuredDetail,
  "sourceParagraph"
>;

export interface ReaderPageClaimMaterial {
  head: ReaderPageHead;
  /** `page.topic`. */
  topic: ReaderTopic;
  /** `page.aliases` (as a set: tied rows may come in another order). */
  aliases: ReaderAlias[];
  /** `page.observations`, as a set. */
  observations: ReaderPageOwnObservation[];
  /** `page.structuredDetails`, as a set. */
  structuredDetails: ReaderPageOwnStructuredDetail[];
  /** `page.relationships`, as a set; absent when reading stopped first. */
  relationships?: ReaderRelationship[];
  /**
   * `page.contextualMentions`; absent when reading stopped first or when
   * `contextCutTied`.
   */
  contextualMentions?: ReaderContextualMention[];
  /** The article's Context cut falls inside a run of tied rows. */
  contextCutTied?: true;
}

type ContextRow<Row> = Row & { pageKey: string } & Record<string, unknown>;

function append<Value>(map: Map<string, Value[]>, key: string, value: Value) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** The first `limit` rows by (chapter, sequence), or null when the cut falls inside a tie. */
export function firstContextRows<Row extends { chapter: number; sequence: number }>(
  rows: Row[],
  limit: number,
): Row[] | null {
  const ordered = rows
    .slice()
    .sort(
      (left, right) =>
        left.chapter - right.chapter || left.sequence - right.sequence,
    );
  if (ordered.length <= limit) return ordered;
  const last = ordered[limit - 1]!;
  const next = ordered[limit]!;
  if (last.chapter === next.chapter && last.sequence === next.sequence) {
    return null;
  }
  return ordered.slice(0, limit);
}

/**
 * The claim material of each distinct page among `heads`, keyed by
 * `head.topic.entityId` (heads with one topic share one identity component,
 * so the first is used).
 */
export async function loadReaderPageClaimMaterial(
  db: Database,
  scope: ReaderScope,
  heads: readonly ReaderPageHead[],
  settled: (material: ReaderPageClaimMaterial) => boolean = () => false,
  limits: ReaderBatchLimits = readerBatchLimits,
): Promise<Map<string, ReaderPageClaimMaterial>> {
  const pages = new Map<string, ReaderPageHead>();
  for (const head of heads) {
    if (!pages.has(head.topic.entityId)) pages.set(head.topic.entityId, head);
  }
  // A page's material depends only on its own head and rows: a relationship
  // between pages of two batches is read by both, each for its own page.
  const materials = new Map<string, ReaderPageClaimMaterial>();
  for (const batch of readerBatches(
    [...pages],
    limits.pages,
    ([, head]) => head.memberEntityIds.length,
    limits.members,
  )) {
    for (const [pageKey, material] of await loadReaderPageClaimMaterialBatch(
      db,
      scope,
      new Map(batch),
      settled,
      limits,
    )) {
      materials.set(pageKey, material);
    }
  }
  return materials;
}

/**
 * `loadVisibleReaderTopics(...).bySourceEntityId` in batches of `limit` ids.
 * Each id's topic comes from its own identity component, whatever the other
 * ids are.
 */
async function visibleTopicsBySourceEntityId(
  db: Database,
  scope: ReaderScope,
  entityIds: readonly string[],
  limit: number,
): Promise<Map<string, ReaderTopic>> {
  const topics = new Map<string, ReaderTopic>();
  for (const batch of readerBatches(entityIds, limit)) {
    const { bySourceEntityId } = await loadVisibleReaderTopics(db, scope, {
      entityIds: batch,
    });
    for (const [entityId, topic] of bySourceEntityId) topics.set(entityId, topic);
  }
  return topics;
}

async function loadReaderPageClaimMaterialBatch(
  db: Database,
  scope: ReaderScope,
  pages: ReadonlyMap<string, ReaderPageHead>,
  settled: (material: ReaderPageClaimMaterial) => boolean,
  limits: ReaderBatchLimits,
): Promise<Map<string, ReaderPageClaimMaterial>> {
  const materials = new Map<string, ReaderPageClaimMaterial>();
  if (pages.size === 0) return materials;
  const pageOfMember = new Map<string, string>();
  for (const [pageKey, head] of pages) {
    for (const member of head.memberEntityIds) pageOfMember.set(member, pageKey);
  }
  const membersOf = (pageKeys: Iterable<string>) => [
    ...new Set(
      [...pageKeys].flatMap((pageKey) => pages.get(pageKey)!.memberEntityIds),
    ),
  ];

  // Own facts and designations: getEntityPage's statements over every page.
  const allMembers = membersOf(pages.keys());
  const [aliasRows, observationRows, structuredRows] = await Promise.all([
    entityPageAliasRows(db, scope, allMembers),
    db
      .select({
        id: observations.id,
        chapter: observations.visibleFromChapter,
        sequence: observations.sequenceInChapter,
        text: observations.readerText,
        quote: observations.evidenceText,
        ...readerEvidenceSpanFields(),
        importance: observations.importance,
        status: observations.epistemicStatus,
        entityId: observations.entityId,
      })
      .from(observations)
      .innerJoin(
        evidenceSpans,
        eq(evidenceSpans.id, observations.evidenceSpanId),
      )
      .innerJoin(
        sourceBlocks,
        eq(sourceBlocks.id, evidenceSpans.sourceBlockId),
      )
      .where(entityPageOwnObservationConditions(scope, allMembers))
      .orderBy(...entityPageObservationOrder),
    db
      .select({
        id: structuredObservations.id,
        chapter: structuredObservations.visibleFromChapter,
        sequence: structuredObservations.sequenceInChapter,
        text: structuredObservations.readerText,
        quote: structuredObservations.evidenceText,
        ...readerEvidenceSpanFields(),
        importance: structuredObservations.importance,
        status: structuredObservations.epistemicStatus,
        kind: structuredObservations.detailKind,
        position: structuredObservations.position,
        amount: structuredObservations.amount,
        unit: structuredObservations.unit,
        subjectEntityId: structuredObservations.subjectEntityId,
      })
      .from(structuredObservations)
      .innerJoin(
        evidenceSpans,
        eq(evidenceSpans.id, structuredObservations.evidenceSpanId),
      )
      .innerJoin(
        sourceBlocks,
        eq(sourceBlocks.id, evidenceSpans.sourceBlockId),
      )
      .where(entityPageOwnStructuredConditions(scope, allMembers))
      .orderBy(...entityPageStructuredOrder),
  ]);
  const aliasRowsOf = new Map<string, typeof aliasRows>();
  for (const row of aliasRows) append(aliasRowsOf, pageOfMember.get(row.entityId)!, row);
  for (const [pageKey, head] of pages) {
    materials.set(pageKey, {
      head,
      topic: head.topic,
      aliases: entityPageReaderAliases(aliasRowsOf.get(pageKey) ?? []),
      observations: [],
      structuredDetails: [],
    });
  }
  for (const { entityId, ...row } of observationRows) {
    materials.get(pageOfMember.get(entityId)!)!.observations.push(row);
  }
  for (const { subjectEntityId, ...row } of structuredRows) {
    materials.get(pageOfMember.get(subjectEntityId)!)!.structuredDetails.push(row);
  }
  const open = () =>
    [...materials].filter(([, material]) => !settled(material)).map(([key]) => key);

  // Relationships: getEntityPage's statement and mapping over the open pages.
  const relationshipPages = open();
  if (relationshipPages.length === 0) return materials;
  const relationshipRows = await entityPageRelationshipRows(
    db,
    scope,
    membersOf(relationshipPages),
  );
  const relationshipRowsOf = new Map<string, typeof relationshipRows>();
  for (const row of relationshipRows) {
    for (const pageKey of new Set([
      pageOfMember.get(row.subjectEntityId),
      pageOfMember.get(row.objectEntityId),
    ])) {
      if (pageKey !== undefined) append(relationshipRowsOf, pageKey, row);
    }
  }
  const relatedIds = new Set<string>();
  for (const pageKey of relationshipPages) {
    const members = pages.get(pageKey)!.memberEntityIds;
    for (const row of relationshipRowsOf.get(pageKey) ?? []) {
      relatedIds.add(entityPageRelatedEntityId(row, members));
    }
  }
  const relatedById = await visibleTopicsBySourceEntityId(
    db,
    scope,
    [...relatedIds],
    limits.slugs,
  );
  for (const pageKey of relationshipPages) {
    const members = pages.get(pageKey)!.memberEntityIds;
    materials.get(pageKey)!.relationships = (relationshipRowsOf.get(pageKey) ?? [])
      .flatMap((row) => {
        const listed = entityPageRelationship(row, members, relatedById);
        return listed ? [listed] : [];
      })
      .sort(compareEntityPageRelationships);
  }

  // Context rows: getEntityPage's columns, conditions and merge, one
  // statement per claim table for every open page.
  const contextPages = open();
  if (contextPages.length === 0) return materials;
  const pageValues = sql`(values ${sql.join(
    contextPages.map((pageKey) => {
      const head = pages.get(pageKey)!;
      const patterns = contextMentionPatterns(
        head.headingRow.name,
        aliasRowsOf.get(pageKey) ?? [],
      );
      return sql`(${pageKey}::text, ${readerSqlArray(head.memberEntityIds, "uuid")}, ${readerSqlArray(patterns, "text")})`;
    }),
    sql`, `,
  )}) as context_page(page_key, member_ids, mention_patterns)`;
  const mentionsPage = (readerText: AnyColumn) =>
    contextMentionPredicate({
      scope,
      memberEntityIds: sql`context_page.member_ids`,
      mentionPatterns: sql`context_page.mention_patterns`,
      readerText,
    });
  const columns = (fields: Record<string, unknown>) =>
    sql.join(
      Object.entries(fields).map(
        ([key, value]) => sql`${value} as ${sql.identifier(key)}`,
      ),
      sql`, `,
    );
  const cut = entityPageContextualMentionLimit + 1;
  const [structuredContextRows, observationContextRows] = await Promise.all([
    db
      .execute<ContextRow<EntityPageStructuredContextRow>>(sql`
        select context_page.page_key as "pageKey", context_row.*
        from ${pageValues}
        cross join lateral (
          select ${columns(entityPageStructuredContextFields())}
          from ${structuredObservations}
          inner join ${evidenceSpans}
            on ${evidenceSpans.id} = ${structuredObservations.evidenceSpanId}
          inner join ${sourceBlocks}
            on ${sourceBlocks.id} = ${evidenceSpans.sourceBlockId}
          where ${and(
            eq(structuredObservations.bookId, scope.bookId),
            sql`${structuredObservations.subjectEntityId} <> all(context_page.member_ids)`,
            ...entityPageStructuredContextConditions(scope, mentionsPage),
          )}
          order by ${structuredObservations.visibleFromChapter} asc,
            ${structuredObservations.sequenceInChapter} asc
          limit ${cut}
        ) as context_row
      `)
      .then((rows) => Array.from(rows)),
    db
      .execute<ContextRow<EntityPageObservationContextRow>>(sql`
        select context_page.page_key as "pageKey", context_row.*
        from ${pageValues}
        cross join lateral (
          select ${columns(entityPageObservationContextFields())}
          from ${observations}
          inner join ${evidenceSpans}
            on ${evidenceSpans.id} = ${observations.evidenceSpanId}
          inner join ${sourceBlocks}
            on ${sourceBlocks.id} = ${evidenceSpans.sourceBlockId}
          where ${and(
            eq(observations.bookId, scope.bookId),
            sql`${observations.entityId} <> all(context_page.member_ids)`,
            ...entityPageObservationContextConditions(scope, mentionsPage),
          )}
          order by ${observations.visibleFromChapter} asc,
            ${observations.sequenceInChapter} asc
          limit ${cut}
        ) as context_row
      `)
      .then((rows) => Array.from(rows)),
  ]);
  // The statement's rows less their page key: the rows getEntityPage reads.
  const byPage = <Row>(rows: ReadonlyArray<ContextRow<Row>>) => {
    const grouped = new Map<string, Row[]>();
    for (const { pageKey, ...row } of rows) {
      append(grouped, pageKey, row as unknown as Row);
    }
    return grouped;
  };
  const structuredOf = byPage<EntityPageStructuredContextRow>(
    structuredContextRows,
  );
  const observationOf = byPage<EntityPageObservationContextRow>(
    observationContextRows,
  );
  const mergedOf = new Map<string, ReturnType<typeof mergeEntityPageContextRows>>();
  for (const pageKey of contextPages) {
    const structured = firstContextRows(
      structuredOf.get(pageKey) ?? [],
      entityPageContextualMentionLimit,
    );
    const observed = firstContextRows(
      observationOf.get(pageKey) ?? [],
      entityPageContextualMentionLimit,
    );
    if (!structured || !observed) {
      materials.get(pageKey)!.contextCutTied = true;
      continue;
    }
    mergedOf.set(pageKey, mergeEntityPageContextRows(structured, observed));
  }
  const contextNamesById = await visibleTopicsBySourceEntityId(
    db,
    scope,
    [
      ...new Set(
        [...mergedOf.values()].flatMap((rows) =>
          rows.map((row) => row.sourceEntityId),
        ),
      ),
    ],
    limits.slugs,
  );
  for (const [pageKey, rows] of mergedOf) {
    materials.get(pageKey)!.contextualMentions = entityPageContextualMentions(
      rows,
      contextNamesById,
    );
  }
  return materials;
}
