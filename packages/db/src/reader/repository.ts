import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  lte,
  ne,
  notInArray,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import type { Database } from "../client";
import {
  artifactSlugs,
  books,
  assetAnnotations,
  assetEntities,
  assets,
  entities,
  entityNames,
  entitySnapshots,
  evidenceSpans,
  observations,
  relationshipObservations,
  searchDocuments,
  sourceBlocks,
  structuredObservations,
} from "../schema";
import type {
  ReaderContextualMention,
  ReaderEntityPage,
  ReaderImage,
  ReaderObservation,
  ReaderRelationship,
  ReaderSearchResult,
  ReaderStructuredConnection,
  ReaderTopic,
  SearchInput,
} from "./contracts";
import { searchInputSchema } from "./contracts";
import { createReaderScope, type ReaderScope } from "./scope";
import {
  presentReaderPageHeads,
  resolveReaderPageIdentities,
} from "./page-heads";
import { loadReaderSearchPages } from "./search-pages";
import { activeClaimSql } from "./eligibility";
import { visibleEntityKindSql } from "./entity-kinds";
import { isDescriptorDesignation } from "../designations";
import {
  presentReaderTopics,
  type ReaderIdentityIndex,
} from "./identity";
import {
  normalizeReaderSearchText,
  placeLinkNameVariants,
  readerTextContainsName,
  readerTextMentionPatterns,
} from "./text";
import {
  loadVisiblePreferredNameRows,
  loadVisibleReaderTopics,
} from "./topics";

const PUBLISHED = "published" as const;

/**
 * Whether another entity's claim mentions a reader page: the claim's text
 * names the page's heading or one of its reader-visible aliases. One
 * predicate serves the article's Context rows and the index's
 * nothing-to-show check (`getReaderPagesWithContent`), so the index lists a
 * page whenever its article would show a Context row. The inputs are SQL
 * array expressions so the same predicate covers one page (`getEntityPage`)
 * or every candidate page in one statement. The name match does not read
 * `scope` or `memberEntityIds`; they are in the input so a binding by
 * reviewed occurrence can replace the match without changing either caller.
 */
export function contextMentionPredicate(input: {
  scope: ReaderScope;
  /** A `uuid[]` expression: the page's member entities. */
  memberEntityIds: SQL;
  /** A `text[]` expression: `readerTextMentionPatterns` of the names. */
  mentionPatterns: SQL;
  readerText: AnyColumn;
}): SQL {
  return sql`${input.readerText} ~* any(${input.mentionPatterns})`;
}

/** The mention patterns of the names the Context channel matches: the heading and every reader-visible alias. */
export function contextMentionPatterns(
  heading: string,
  aliases: ReadonlyArray<{ name: string; kind: string | null }>,
) {
  return readerTextMentionPatterns([
    ...new Set([
      heading,
      ...aliases
        .filter((alias) => !isDescriptorDesignation(alias.name, alias.kind))
        .map((alias) => alias.name),
    ]),
  ]);
}

export function readerSqlArray(values: readonly string[], type: "uuid" | "text") {
  return sql`array[${sql.join(values.map((value) => sql`${value}`), sql`, `)}]::${sql.raw(type)}[]`;
}

export function readerSourceParagraphSql() {
  return sql<number | null>`
    case
      when ${sourceBlocks.kind} = 'paragraph' then (
        select count(*)::integer
        from ${sourceBlocks} as source_paragraph
        where source_paragraph.document_id = ${sourceBlocks.documentId}
          and source_paragraph.kind = 'paragraph'
          and source_paragraph.block_order <= ${sourceBlocks.order}
      )
      else null
    end
  `;
}

/** A claim's evidence span columns (the statement joins `evidenceSpans`). */
export function readerEvidenceSpanFields() {
  return {
    evidenceBlockId: evidenceSpans.sourceBlockId,
    evidenceStart: evidenceSpans.startCodePoint,
    evidenceEnd: evidenceSpans.endCodePoint,
  };
}

export async function getMentionedReaderTopics(
  db: Database,
  scope: ReaderScope,
  texts: readonly string[],
  excludeEntityId?: string,
): Promise<ReaderTopic[]> {
  const corpus = texts.filter(Boolean).join("\n");
  if (!corpus) return [];
  const normalizedCorpusForSql = corpus
    .normalize("NFKC")
    .replace(/[‘’]/g, "'")
    .toLocaleLowerCase();
  const normalizedNameForSql = sql<string>`lower(
    replace(
      replace(${entityNames.displayName}, ${"’"}, ${"'"}),
      ${"‘"},
      ${"'"}
    )
  )`;
  const rows = await db
    .select({
      entityId: entityNames.entityId,
      slug: entityNames.slug,
      name: entityNames.displayName,
      firstKnownChapter: entityNames.visibleFromChapter,
      kind: visibleEntityKindSql(scope),
    })
    .from(entityNames)
    .innerJoin(entities, eq(entities.id, entityNames.entityId))
    .where(
      and(
        eq(entityNames.bookId, scope.bookId),
        eq(entityNames.publicationState, PUBLISHED),
        lte(entityNames.visibleFromChapter, scope.chapter),
        activeClaimSql("entity_name", entityNames.id),
        or(
          sql`position(${normalizedNameForSql} in ${normalizedCorpusForSql}) > 0`,
          // Place names also need conservative render-time variants such as
          // "Tingen" for "City of Tingen". The final whole-token matcher
          // still decides whether a returned row is actually present.
          sql`${visibleEntityKindSql(scope)} = 'place'`,
        ),
      ),
    )
    .orderBy(
      desc(sql`length(${entityNames.displayName})`),
      asc(entityNames.visibleFromChapter),
      asc(entityNames.id),
    );
  const seen = new Set<string>();
  const topics: ReaderTopic[] = [];
  for (const row of rows) {
    if (row.entityId === excludeEntityId) continue;
    const names = [
      row.name,
      ...(row.kind === "place" ? placeLinkNameVariants(row.name) : []),
    ];
    for (const name of names) {
      const key = name.normalize("NFKC").toLocaleLowerCase();
      if (seen.has(key) || !readerTextContainsName(corpus, name)) {
        continue;
      }
      seen.add(key);
      topics.push({
        entityId: row.entityId,
        slug: row.slug,
        name,
        firstKnownChapter: row.firstKnownChapter,
        kind: row.kind ?? undefined,
      });
    }
  }
  const presented = await presentReaderTopics(db, scope, topics);
  const excludedCanonicalId = excludeEntityId
    ? presented.identity.canonicalEntityId(excludeEntityId)
    : null;
  return [
    ...new Map(
      presented.topics
        .filter((topic) => topic.entityId !== excludedCanonicalId)
        .map((topic) => [topic.entityId, topic]),
    ).values(),
  ];
}

export async function resolveReaderScope(
  db: Database,
  bookSlug: string,
  requestedChapter: number,
): Promise<ReaderScope | null> {
  const [book] = await db
    .select({
      id: books.id,
      slug: books.slug,
      publishedThroughChapter: books.publishedThroughChapter,
      readerThroughChapter: books.readerThroughChapter,
    })
    .from(books)
    .where(eq(books.slug, bookSlug))
    .limit(1);

  if (!book) return null;
  if (book.readerThroughChapter < 1) return null;

  return createReaderScope({
    bookId: book.id,
    bookSlug: book.slug,
    requestedChapter,
    publishedThroughChapter: book.readerThroughChapter,
  });
}

export interface ReaderGraphEdge {
  source: string;
  target: string;
  predicate: string;
  chapter: number;
}

export interface ReaderGraph {
  nodes: ReaderTopic[];
  edges: ReaderGraphEdge[];
  /** True when the edge cap trimmed the result. */
  truncated: boolean;
}

export interface ReaderEdgeLedgerRow {
  id: string;
  sourceKind: "relationship" | "structured_detail";
  predicate: string;
  sourceEntityId: string;
  targetEntityId: string;
  chapter: number;
  sequence: number;
}

/**
 * One chapter-gated typed edge ledger for graph, article-connection audits,
 * and any future reader projection. Semantic edges come only from the two
 * evidence-bearing relationship stores; generated prose never participates.
 */
export async function getVisibleReaderEdgeLedger(
  db: Database,
  scope: ReaderScope,
  options: { edgeLimit?: number } = {},
) {
  const edgeLimit = options.edgeLimit ?? 1500;
  const [relationshipRows, structuredRows] = await Promise.all([
    db
      .select({
        id: relationshipObservations.id,
        predicate: relationshipObservations.predicate,
        sourceEntityId: relationshipObservations.subjectEntityId,
        targetEntityId: relationshipObservations.objectEntityId,
        chapter: relationshipObservations.visibleFromChapter,
        sequence: relationshipObservations.sequenceInChapter,
      })
      .from(relationshipObservations)
      .where(
        and(
          eq(relationshipObservations.bookId, scope.bookId),
          eq(relationshipObservations.publicationState, PUBLISHED),
          lte(
            relationshipObservations.visibleFromChapter,
            scope.chapter,
          ),
          activeClaimSql("relationship", relationshipObservations.id),
        ),
      )
      .orderBy(
        asc(relationshipObservations.visibleFromChapter),
        asc(relationshipObservations.sequenceInChapter),
      )
      .limit(edgeLimit + 1),
    db
      .select({
        id: structuredObservations.id,
        predicate: structuredObservations.detailKind,
        sourceEntityId: structuredObservations.subjectEntityId,
        targetEntityId: structuredObservations.relatedEntityId,
        chapter: structuredObservations.visibleFromChapter,
        sequence: structuredObservations.sequenceInChapter,
      })
      .from(structuredObservations)
      .where(
        and(
          eq(structuredObservations.bookId, scope.bookId),
          isNotNull(structuredObservations.relatedEntityId),
          eq(structuredObservations.publicationState, PUBLISHED),
          lte(
            structuredObservations.visibleFromChapter,
            scope.chapter,
          ),
          activeClaimSql(
            "structured_detail",
            structuredObservations.id,
          ),
        ),
      )
      .orderBy(
        asc(structuredObservations.visibleFromChapter),
        asc(structuredObservations.sequenceInChapter),
      )
      .limit(edgeLimit + 1),
  ]);
  const rows: ReaderEdgeLedgerRow[] = [
    ...relationshipRows.map((row) => ({
      ...row,
      sourceKind: "relationship" as const,
    })),
    ...structuredRows.flatMap((row) =>
      row.targetEntityId
        ? [{
            ...row,
            sourceKind: "structured_detail" as const,
            targetEntityId: row.targetEntityId,
          }]
        : [],
    ),
  ].sort(
    (left, right) =>
      left.chapter - right.chapter ||
      left.sequence - right.sequence ||
      left.id.localeCompare(right.id),
  );
  return {
    rows: rows.slice(0, edgeLimit),
    truncated: rows.length > edgeLimit,
  };
}

export interface ReaderEdgeEndpointCount {
  sourceEntityId: string;
  targetEntityId: string;
  count: number;
}

/**
 * The same visible edges as `getVisibleReaderEdgeLedger`, counted per
 * endpoint pair instead of listed, with no row cap. Ranking and index
 * visibility need only how many edges touch a page. The ledger's earliest
 * 1,500 rows would cover only about the first 40 chapters at run f's rate, and
 * a truncated ledger switched off every degree-based hide.
 */
export async function getVisibleReaderEdgeEndpointCounts(
  db: Database,
  scope: ReaderScope,
): Promise<ReaderEdgeEndpointCount[]> {
  const [relationshipRows, structuredRows] = await Promise.all([
    db
      .select({
        sourceEntityId: relationshipObservations.subjectEntityId,
        targetEntityId: relationshipObservations.objectEntityId,
        count: sql<number>`count(*)::int`,
      })
      .from(relationshipObservations)
      .where(
        and(
          eq(relationshipObservations.bookId, scope.bookId),
          eq(relationshipObservations.publicationState, PUBLISHED),
          lte(relationshipObservations.visibleFromChapter, scope.chapter),
          activeClaimSql("relationship", relationshipObservations.id),
        ),
      )
      .groupBy(
        relationshipObservations.subjectEntityId,
        relationshipObservations.objectEntityId,
      ),
    db
      .select({
        sourceEntityId: structuredObservations.subjectEntityId,
        targetEntityId: structuredObservations.relatedEntityId,
        count: sql<number>`count(*)::int`,
      })
      .from(structuredObservations)
      .where(
        and(
          eq(structuredObservations.bookId, scope.bookId),
          isNotNull(structuredObservations.relatedEntityId),
          eq(structuredObservations.publicationState, PUBLISHED),
          lte(structuredObservations.visibleFromChapter, scope.chapter),
          activeClaimSql("structured_detail", structuredObservations.id),
        ),
      )
      .groupBy(
        structuredObservations.subjectEntityId,
        structuredObservations.relatedEntityId,
      ),
  ]);
  return [
    ...relationshipRows,
    ...structuredRows.flatMap((row) =>
      row.targetEntityId
        ? [{ ...row, targetEntityId: row.targetEntityId }]
        : [],
    ),
  ];
}

/**
 * The whole relationship graph visible at the reader's boundary.
 *
 * Gating is stricter than it looks: an edge survives only when *both* of its
 * endpoints resolve to a name already visible at this chapter. Dropping
 * half-visible edges is what stops the map from revealing that some unnamed
 * later entity exists, which a node with no readable label would otherwise do.
 */
export async function getReaderGraph(
  db: Database,
  scope: ReaderScope,
  options: { edgeLimit?: number } = {},
): Promise<ReaderGraph> {
  const edgeLimit = options.edgeLimit ?? 1500;
  const ledger = await getVisibleReaderEdgeLedger(
    db,
    scope,
    { edgeLimit },
  );
  const edgeRows = ledger.rows;
  if (edgeRows.length === 0) return { nodes: [], edges: [], truncated: false };

  const entityIds = [
    ...new Set(
      edgeRows.flatMap((row) => [row.sourceEntityId, row.targetEntityId]),
    ),
  ];
  const presented = await loadVisibleReaderTopics(db, scope, {
    entityIds,
  });
  const byId = new Map<string, ReaderTopic>();
  for (const topic of presented.topics) {
    byId.set(topic.entityId, topic);
  }

  const seen = new Set<string>();
  const edges: ReaderGraphEdge[] = [];
  for (const row of edgeRows) {
    const source = presented.identity.canonicalEntityId(
      row.sourceEntityId,
    );
    const target = presented.identity.canonicalEntityId(
      row.targetEntityId,
    );
    // Now also catches relations between two aliases of one identity.
    if (source === target) continue;
    if (!byId.has(source) || !byId.has(target)) continue;
    // Collapse repeats of the same relation between the same pair.
    const key = `${source} ${target} ${row.predicate}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({
      source,
      target,
      predicate: row.predicate,
      chapter: row.chapter,
    });
  }

  // Only keep entities that actually anchor a surviving edge.
  const connected = new Set(edges.flatMap((edge) => [edge.source, edge.target]));
  return {
    nodes: [...byId.values()].filter((topic) => connected.has(topic.entityId)),
    edges,
    truncated: ledger.truncated,
  };
}

/**
 * Name-prefix lookup for search typeahead.
 *
 * The main reader search runs through `websearch_to_tsquery`, which only
 * matches whole words, so a partial word like "kle" finds nothing. Suggestions
 * need prefix semantics instead, and they are matched against names rather
 * than document bodies.
 *
 * Chapter gating is identical to every other reader query: only names already
 * visible at the boundary are considered, so a partial spelling can never
 * surface a name the reader has not reached. An unknown prefix and a
 * not-yet-introduced prefix both return an empty list.
 */
export async function suggestReaderTopics(
  db: Database,
  scope: ReaderScope,
  rawQuery: string,
  limit = 8,
): Promise<ReaderTopic[]> {
  const query = rawQuery
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase();
  if (query.length === 0) return [];

  const escaped = query.replace(/[\\%_]/g, (match) => `\\${match}`);
  const rows = await db
    .selectDistinctOn([entityNames.entityId], {
      entityId: entityNames.entityId,
      slug: entityNames.slug,
      name: entityNames.displayName,
      normalized: entityNames.normalizedName,
      firstKnownChapter: entityNames.visibleFromChapter,
      kind: visibleEntityKindSql(scope),
    })
    .from(entityNames)
    .innerJoin(entities, eq(entities.id, entityNames.entityId))
    .where(
      and(
        eq(entityNames.bookId, scope.bookId),
        eq(entityNames.publicationState, PUBLISHED),
        lte(entityNames.visibleFromChapter, scope.chapter),
        activeClaimSql("entity_name", entityNames.id),
        or(
          // Prefix of the whole name, or of any word inside it.
          sql`${entityNames.normalizedName} like ${`${escaped}%`} escape '\\'`,
          sql`${entityNames.normalizedName} like ${`% ${escaped}%`} escape '\\'`,
        ),
      ),
    )
    .orderBy(
      entityNames.entityId,
      desc(entityNames.visibleFromChapter),
      desc(entityNames.id),
    );

  const rankedRows = rows
    .sort((left, right) => {
      // Names that start with the query outrank mid-name word matches, then
      // shorter names, then alphabetical.
      const leftStarts = left.normalized.startsWith(query) ? 0 : 1;
      const rightStarts = right.normalized.startsWith(query) ? 0 : 1;
      return (
        leftStarts - rightStarts ||
        left.name.length - right.name.length ||
        left.name.localeCompare(right.name)
      );
    })
    .slice(0, Math.min(rows.length, limit * 4))
    .map((row) => ({
      entityId: row.entityId,
      slug: row.slug,
      name: row.name,
      firstKnownChapter: row.firstKnownChapter,
      kind: row.kind ?? undefined,
    }));
  const presented = await presentReaderTopics(db, scope, rankedRows);
  return [
    ...new Map(
      presented.topics.map((topic) => [topic.entityId, topic]),
    ).values(),
  ].slice(0, limit);
}

/**
 * Every chapter-visible article, canonicalized through the same identity
 * presentation used by article links and search.
 *
 * Extraction decides which entities deserve records. Once a record has a
 * published name at the reader boundary, relevance may rank it but must never
 * hide it from the article index.
 */
export async function getAllReaderTopics(
  db: Database,
  scope: ReaderScope,
): Promise<ReaderTopic[]> {
  const rows = await loadVisiblePreferredNameRows(db, scope);
  if (rows.length === 0) return [];
  const canonical = await presentReaderTopics(db, scope, rows);
  const topics = new Map<string, ReaderTopic>();
  for (const topic of canonical.topics) {
    topics.set(topic.entityId, topic);
  }
  return [...topics.values()]
    .sort(
      (left, right) =>
        left.firstKnownChapter - right.firstKnownChapter ||
        left.name.localeCompare(right.name),
    );
}

/** The exact visible name row selected by a reader slug, before identity presentation. */
export async function resolveReaderPageSourceName(
  db: Database,
  scope: ReaderScope,
  slug: string,
) {
  const [resolved] = await db
    .select({
      entityId: entityNames.entityId,
      slug: entityNames.slug,
      name: entityNames.displayName,
      firstKnownChapter: entityNames.visibleFromChapter,
      kind: visibleEntityKindSql(scope),
    })
    .from(entityNames)
    .innerJoin(entities, eq(entities.id, entityNames.entityId))
    .leftJoin(artifactSlugs, eq(artifactSlugs.entityNameId, entityNames.id))
    .where(
      and(
        eq(entityNames.bookId, scope.bookId),
        // Public artifact URLs and older internal name slugs both resolve.
        or(eq(artifactSlugs.slug, slug), eq(entityNames.slug, slug)),
        eq(entityNames.publicationState, PUBLISHED),
        lte(entityNames.visibleFromChapter, scope.chapter),
        activeClaimSql("entity_name", entityNames.id),
      ),
    )
    // If the two slug paths match different rows, the published URL wins.
    .orderBy(
      sql`case when ${artifactSlugs.slug} = ${slug} then 0 else 1 end`,
      asc(entityNames.id),
    )
    .limit(1);
  return resolved ?? null;
}

/**
 * The article for one entity, addressed by id rather than URL slug, at the
 * given scope. Producers that render an article at an EARLIER boundary than
 * the one they were asked from need this: the caller's slug can belong to a
 * name that only becomes visible later, so it may not resolve at that scope.
 * Returns null when the entity has no visible name at the scope.
 */
export async function getEntityPageForEntity(
  db: Database,
  scope: ReaderScope,
  entityId: string,
): Promise<ReaderEntityPage | null> {
  const [name] = await db
    .select({ slug: entityNames.slug })
    .from(entityNames)
    .where(
      and(
        eq(entityNames.bookId, scope.bookId),
        eq(entityNames.entityId, entityId),
        eq(entityNames.publicationState, PUBLISHED),
        lte(entityNames.visibleFromChapter, scope.chapter),
        activeClaimSql("entity_name", entityNames.id),
      ),
    )
    .orderBy(asc(entityNames.visibleFromChapter), asc(entityNames.id))
    .limit(1);
  return name ? getEntityPage(db, scope, name.slug) : null;
}

/**
 * The row conditions `getEntityPage` reads a page's own facts and relations
 * by, for the member entities `memberEntityIds`. Shared with the batched
 * claim reads in `page-claims.ts`, which pass every page's members at once.
 */
export function entityPageOwnObservationConditions(
  scope: ReaderScope,
  memberEntityIds: readonly string[],
) {
  return and(
    inArray(observations.entityId, [...memberEntityIds]),
    eq(observations.publicationState, PUBLISHED),
    lte(observations.visibleFromChapter, scope.chapter),
    activeClaimSql("observation", observations.id),
  );
}

export function entityPageOwnStructuredConditions(
  scope: ReaderScope,
  memberEntityIds: readonly string[],
) {
  return and(
    inArray(structuredObservations.subjectEntityId, [...memberEntityIds]),
    eq(structuredObservations.publicationState, PUBLISHED),
    lte(structuredObservations.visibleFromChapter, scope.chapter),
    activeClaimSql("structured_detail", structuredObservations.id),
  );
}

/** A page's own facts' order (not total: ties are the database's choice). */
export const entityPageObservationOrder = [
  asc(observations.visibleFromChapter),
  asc(observations.sequenceInChapter),
  asc(observations.createdAt),
] as const;

export const entityPageStructuredOrder = [
  asc(structuredObservations.visibleFromChapter),
  asc(structuredObservations.sequenceInChapter),
  asc(structuredObservations.createdAt),
] as const;

/** `getEntityPage`'s snapshot rows for an identity component, latest first. */
export function entityPageSnapshotRows(
  db: Database,
  scope: ReaderScope,
  memberEntityIds: readonly string[],
) {
  return db
    .select({
      id: entitySnapshots.id,
      summary: entitySnapshots.summary,
      keyPoints: entitySnapshots.keyPoints,
      chapter: entitySnapshots.visibleFromChapter,
      chapterUpdate: entitySnapshots.chapterUpdate,
    })
    .from(entitySnapshots)
    .where(
      and(
        inArray(entitySnapshots.entityId, [...memberEntityIds]),
        eq(entitySnapshots.publicationState, PUBLISHED),
        lte(entitySnapshots.visibleFromChapter, scope.chapter),
        activeClaimSql("snapshot", entitySnapshots.id),
      ),
    )
    .orderBy(
      desc(entitySnapshots.visibleFromChapter),
      desc(entitySnapshots.createdAt),
    );
}

/** The summary and key points an article shows: its latest snapshot's. */
export function entityPageLatestSummary(
  snapshot: ReadonlyArray<{ summary: string | null; keyPoints: string[] }>,
): Pick<ReaderEntityPage, "summary" | "keyPoints"> {
  return {
    summary: snapshot[0]?.summary ?? null,
    keyPoints: snapshot[0]?.keyPoints ?? [],
  };
}

/** Every visible designation row of an identity component, `getEntityPage`'s alias rows. */
export function entityPageAliasRows(
  db: Database,
  scope: ReaderScope,
  memberEntityIds: readonly string[],
) {
  return db
    .select({
      id: entityNames.id,
      entityId: entityNames.entityId,
      name: entityNames.displayName,
      kind: entityNames.nameKind,
      chapter: entityNames.visibleFromChapter,
    })
    .from(entityNames)
    .where(
      and(
        inArray(entityNames.entityId, [...memberEntityIds]),
        eq(entityNames.publicationState, PUBLISHED),
        lte(entityNames.visibleFromChapter, scope.chapter),
        activeClaimSql("entity_name", entityNames.id),
      ),
    )
    .orderBy(
      asc(entityNames.visibleFromChapter),
      asc(entityNames.createdAt),
    );
}

/**
 * The reader-visible aliases of a page: its designation rows without the
 * descriptive/anaphoric ones, in the rows' order, as `page.aliases` lists them.
 */
export function entityPageReaderAliases(
  aliasRows: ReadonlyArray<{
    id: string;
    name: string;
    kind: string;
    chapter: number;
  }>,
) {
  return aliasRows
    .filter((alias) => !isDescriptorDesignation(alias.name, alias.kind))
    .map(({ id, name, kind, chapter }) => ({ id, name, kind, chapter }));
}

/**
 * `getEntityPage`'s relationship rows: every visible relation with an
 * endpoint among `memberEntityIds`, in chapter order (not total).
 */
export function entityPageRelationshipRows(
  db: Database,
  scope: ReaderScope,
  memberEntityIds: readonly string[],
) {
  const members = [...memberEntityIds];
  return db
    .select({
      id: relationshipObservations.id,
      chapter: relationshipObservations.visibleFromChapter,
      sequence: relationshipObservations.sequenceInChapter,
      text: relationshipObservations.readerText,
      quote: relationshipObservations.evidenceText,
      sourceParagraph: readerSourceParagraphSql(),
      importance: relationshipObservations.importance,
      status: relationshipObservations.epistemicStatus,
      predicate: relationshipObservations.predicate,
      sourceLocator: relationshipObservations.sourceLocator,
      subjectEntityId: relationshipObservations.subjectEntityId,
      objectEntityId: relationshipObservations.objectEntityId,
    })
    .from(relationshipObservations)
    .innerJoin(
      evidenceSpans,
      eq(evidenceSpans.id, relationshipObservations.evidenceSpanId),
    )
    .innerJoin(
      sourceBlocks,
      eq(sourceBlocks.id, evidenceSpans.sourceBlockId),
    )
    .where(
      and(
        eq(relationshipObservations.bookId, scope.bookId),
        eq(relationshipObservations.publicationState, PUBLISHED),
        lte(
          relationshipObservations.visibleFromChapter,
          scope.chapter,
        ),
        activeClaimSql("relationship", relationshipObservations.id),
        or(
          inArray(relationshipObservations.subjectEntityId, members),
          inArray(relationshipObservations.objectEntityId, members),
        ),
      ),
    )
    .orderBy(
      asc(relationshipObservations.visibleFromChapter),
      asc(relationshipObservations.sequenceInChapter),
      asc(relationshipObservations.createdAt),
    );
}

export type EntityPageRelationshipRow = Awaited<
  ReturnType<typeof entityPageRelationshipRows>
>[number];

/** The other endpoint of a relation, seen from the page whose members are `identityEntityIds`. */
export function entityPageRelatedEntityId(
  relationship: Pick<
    EntityPageRelationshipRow,
    "subjectEntityId" | "objectEntityId"
  >,
  identityEntityIds: readonly string[],
) {
  return identityEntityIds.includes(relationship.subjectEntityId)
    ? relationship.objectEntityId
    : relationship.subjectEntityId;
}

/**
 * One relationship row as the article lists it, or null when its other
 * endpoint has no visible topic (`relatedById`, keyed by source entity).
 */
export function entityPageRelationship(
  relationship: EntityPageRelationshipRow,
  identityEntityIds: readonly string[],
  relatedById: ReadonlyMap<string, ReaderTopic>,
): ReaderRelationship | null {
  const outgoing =
    identityEntityIds.includes(relationship.subjectEntityId);
  const relatedId = outgoing
    ? relationship.objectEntityId
    : relationship.subjectEntityId;
  const relatedTopic = relatedById.get(relatedId);
  if (!relatedTopic) return null;
  const relationshipText =
    relationship.text ?? relationship.predicate;
  const identityKindValue =
    relationship.sourceLocator.resolutionKind;
  const identityKind =
    identityKindValue === "same_referent" ||
    identityKindValue === "renamed_designation" ||
    identityKindValue === "evolving_state_name"
      ? identityKindValue
      : null;
  return {
    id: relationship.id,
    chapter: relationship.chapter,
    sequence: relationship.sequence,
    text: relationshipText,
    quote: relationship.quote,
    sourceParagraph: relationship.sourceParagraph,
    importance: relationship.importance,
    status: relationship.status,
    predicate: relationship.predicate,
    direction: outgoing ? "outgoing" : "incoming",
    relatedTopic,
    identityKind,
    relevance:
      (relationship.importance === "critical"
        ? 6
        : relationship.importance === "notable"
          ? 3
          : 1) +
      (relationship.status === "confirmed"
        ? 2
        : relationship.status === "observed"
          ? 1
          : 0),
  };
}

/** The article's relationship order: most relevant, then latest, then by name. */
export function compareEntityPageRelationships(
  left: ReaderRelationship,
  right: ReaderRelationship,
) {
  return (
    right.relevance - left.relevance ||
    right.chapter - left.chapter ||
    left.relatedTopic.name.localeCompare(right.relatedTopic.name)
  );
}

/** How many Context rows an article shows, and reads from each claim table. */
export const entityPageContextualMentionLimit = 24;

/** The Context columns `getEntityPage` reads from structured details. */
export function entityPageStructuredContextFields() {
  return {
    id: structuredObservations.id,
    chapter: structuredObservations.visibleFromChapter,
    sequence: structuredObservations.sequenceInChapter,
    text: structuredObservations.readerText,
    quote: structuredObservations.evidenceText,
    sourceParagraph: readerSourceParagraphSql(),
    ...readerEvidenceSpanFields(),
    importance: structuredObservations.importance,
    status: structuredObservations.epistemicStatus,
    kind: structuredObservations.detailKind,
    sourceEntityId: structuredObservations.subjectEntityId,
  };
}

/** The Context columns `getEntityPage` reads from observations. */
export function entityPageObservationContextFields() {
  return {
    id: observations.id,
    chapter: observations.visibleFromChapter,
    sequence: observations.sequenceInChapter,
    text: observations.readerText,
    quote: observations.evidenceText,
    sourceParagraph: readerSourceParagraphSql(),
    ...readerEvidenceSpanFields(),
    importance: observations.importance,
    status: observations.epistemicStatus,
    sourceEntityId: observations.entityId,
  };
}

/**
 * The Context row conditions besides "not the page's own claim": published,
 * visible, active, and the text names the page (`mentionsPage`).
 */
export function entityPageStructuredContextConditions(
  scope: ReaderScope,
  mentionsPage: (readerText: AnyColumn) => SQL,
) {
  return [
    eq(structuredObservations.publicationState, PUBLISHED),
    lte(structuredObservations.visibleFromChapter, scope.chapter),
    activeClaimSql(
      "structured_detail",
      structuredObservations.id,
    ),
    mentionsPage(structuredObservations.readerText),
  ] as const;
}

export function entityPageObservationContextConditions(
  scope: ReaderScope,
  mentionsPage: (readerText: AnyColumn) => SQL,
) {
  return [
    eq(observations.publicationState, PUBLISHED),
    lte(observations.visibleFromChapter, scope.chapter),
    activeClaimSql("observation", observations.id),
    mentionsPage(observations.readerText),
  ] as const;
}

/** A Context row as `entityPageObservationContextFields` reads it. */
export type EntityPageObservationContextRow = ReaderObservation & {
  sourceEntityId: string;
};

/** A Context row as `entityPageStructuredContextFields` reads it. */
export type EntityPageStructuredContextRow = EntityPageObservationContextRow & {
  kind: string;
};

/**
 * An article's Context rows from each table's first rows: both lists in
 * (chapter, sequence, id) order, cut to the limit.
 */
export function mergeEntityPageContextRows(
  structuredContextualRows: readonly EntityPageStructuredContextRow[],
  observationContextualRows: readonly EntityPageObservationContextRow[],
) {
  return [
    ...structuredContextualRows.map((row) => ({
      ...row,
      sourceClaimKind: "structured_detail" as const,
    })),
    ...observationContextualRows.map((row) => ({
      ...row,
      kind: "observation",
      sourceClaimKind: "observation" as const,
    })),
  ]
    .sort(
      (left, right) =>
        left.chapter - right.chapter ||
        left.sequence - right.sequence ||
        left.id.localeCompare(right.id),
    )
    .slice(0, entityPageContextualMentionLimit);
}

/** The Context rows an article shows: those whose source has a visible topic. */
export function entityPageContextualMentions(
  contextualRows: ReturnType<typeof mergeEntityPageContextRows>,
  contextNamesById: ReadonlyMap<string, ReaderTopic>,
): ReaderContextualMention[] {
  return contextualRows.flatMap((row) => {
    const sourceTopic = contextNamesById.get(row.sourceEntityId);
    if (!sourceTopic) return [];
    return [{
      ...row,
      text: row.text,
      sourceTopic,
    }];
  });
}

/**
 * `{ summary, keyPoints }` of `getEntityPage(db, scope, slug)`, or null
 * exactly when that page is null. It runs the page's own head steps and its
 * snapshot statement and reads nothing else.
 */
export async function getEntityPageSummary(
  db: Database,
  scope: ReaderScope,
  slug: string,
): Promise<Pick<ReaderEntityPage, "summary" | "keyPoints"> | null> {
  const identity = (await resolveReaderPageIdentities(db, scope, [slug])).get(
    slug,
  );
  if (!identity) return null;
  const [head, snapshot] = await Promise.all([
    presentReaderPageHeads(db, scope, [identity]).then(
      (heads) => heads.get(slug) ?? null,
    ),
    entityPageSnapshotRows(db, scope, identity.memberEntityIds),
  ]);
  if (!head) return null;
  return entityPageLatestSummary(snapshot);
}

export async function getEntityPage(
  db: Database,
  scope: ReaderScope,
  slug: string,
): Promise<ReaderEntityPage | null> {
  // The head steps are shared with the batched readers (page-heads.ts).
  const identity = (await resolveReaderPageIdentities(db, scope, [slug])).get(
    slug,
  );
  // A future slug and an unknown slug intentionally share this path.
  if (!identity) return null;
  const identityEntityIds = [...identity.memberEntityIds];

  const [
    head,
    snapshot,
    aliasRows,
    observationRows,
    structuredRows,
    structuredConnectionRows,
    relationshipRows,
  ] = await Promise.all([
    presentReaderPageHeads(db, scope, [identity]).then(
      (heads) => heads.get(slug) ?? null,
    ),
    entityPageSnapshotRows(db, scope, identityEntityIds),
    entityPageAliasRows(db, scope, identityEntityIds),
    db
      .select({
        id: observations.id,
        chapter: observations.visibleFromChapter,
        sequence: observations.sequenceInChapter,
        text: observations.readerText,
        quote: observations.evidenceText,
        sourceParagraph: readerSourceParagraphSql(),
        ...readerEvidenceSpanFields(),
        importance: observations.importance,
        status: observations.epistemicStatus,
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
      .where(entityPageOwnObservationConditions(scope, identityEntityIds))
      .orderBy(...entityPageObservationOrder),
    db
      .select({
        id: structuredObservations.id,
        chapter: structuredObservations.visibleFromChapter,
        sequence: structuredObservations.sequenceInChapter,
        text: structuredObservations.readerText,
        quote: structuredObservations.evidenceText,
        sourceParagraph: readerSourceParagraphSql(),
        ...readerEvidenceSpanFields(),
        importance: structuredObservations.importance,
        status: structuredObservations.epistemicStatus,
        kind: structuredObservations.detailKind,
        position: structuredObservations.position,
        amount: structuredObservations.amount,
        unit: structuredObservations.unit,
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
      .where(entityPageOwnStructuredConditions(scope, identityEntityIds))
      .orderBy(...entityPageStructuredOrder),
    db
      .select({
        id: structuredObservations.id,
        chapter: structuredObservations.visibleFromChapter,
        sequence: structuredObservations.sequenceInChapter,
        text: structuredObservations.readerText,
        quote: structuredObservations.evidenceText,
        sourceParagraph: readerSourceParagraphSql(),
        importance: structuredObservations.importance,
        status: structuredObservations.epistemicStatus,
        kind: structuredObservations.detailKind,
        position: structuredObservations.position,
        amount: structuredObservations.amount,
        unit: structuredObservations.unit,
        subjectEntityId: structuredObservations.subjectEntityId,
        relatedEntityId: structuredObservations.relatedEntityId,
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
      .where(
        and(
          eq(structuredObservations.bookId, scope.bookId),
          isNotNull(structuredObservations.relatedEntityId),
          eq(structuredObservations.publicationState, PUBLISHED),
          lte(
            structuredObservations.visibleFromChapter,
            scope.chapter,
          ),
          activeClaimSql(
            "structured_detail",
            structuredObservations.id,
          ),
          or(
            inArray(
              structuredObservations.subjectEntityId,
              identityEntityIds,
            ),
            inArray(
              structuredObservations.relatedEntityId,
              identityEntityIds,
            ),
          ),
        ),
      )
      .orderBy(
        asc(structuredObservations.visibleFromChapter),
        asc(structuredObservations.sequenceInChapter),
        asc(structuredObservations.createdAt),
      ),
    entityPageRelationshipRows(db, scope, identityEntityIds),
  ]);

  if (!head) return null;
  const stableDisplayTopic = head.topic;

  // Descriptive/anaphoric designations ("the mysterious man", "Sir", "the
  // couple") stay in entity_names for coreference but are not reader-facing
  // names: drop them from the "also known as" list, the search name boost, and
  // the contextual-mention keys. The heading itself is chosen separately by
  // presentReaderTopics, so a descriptor can still be a last-resort heading.
  const readerVisibleAliases = entityPageReaderAliases(aliasRows);

  const memberEntityIdsSql = readerSqlArray(identityEntityIds, "uuid");
  const mentionPatternsSql = readerSqlArray(
    contextMentionPatterns(head.headingRow.name, aliasRows),
    "text",
  );
  const mentionsPage = (readerText: AnyColumn) =>
    contextMentionPredicate({
      scope,
      memberEntityIds: memberEntityIdsSql,
      mentionPatterns: mentionPatternsSql,
      readerText,
    });
  const [structuredContextualRows, observationContextualRows] =
    await Promise.all([
      db
        .select(entityPageStructuredContextFields())
        .from(structuredObservations)
        .innerJoin(
          evidenceSpans,
          eq(evidenceSpans.id, structuredObservations.evidenceSpanId),
        )
        .innerJoin(
          sourceBlocks,
          eq(sourceBlocks.id, evidenceSpans.sourceBlockId),
        )
        .where(
          and(
            eq(structuredObservations.bookId, scope.bookId),
            identityEntityIds.length === 1
              ? ne(
                  structuredObservations.subjectEntityId,
                  identityEntityIds[0] as string,
                )
              : notInArray(
                  structuredObservations.subjectEntityId,
                  identityEntityIds,
                ),
            ...entityPageStructuredContextConditions(scope, mentionsPage),
          ),
        )
        .orderBy(
          asc(structuredObservations.visibleFromChapter),
          asc(structuredObservations.sequenceInChapter),
        )
        .limit(entityPageContextualMentionLimit),
      db
        .select(entityPageObservationContextFields())
        .from(observations)
        .innerJoin(
          evidenceSpans,
          eq(evidenceSpans.id, observations.evidenceSpanId),
        )
        .innerJoin(
          sourceBlocks,
          eq(sourceBlocks.id, evidenceSpans.sourceBlockId),
        )
        .where(
          and(
            eq(observations.bookId, scope.bookId),
            identityEntityIds.length === 1
              ? ne(observations.entityId, identityEntityIds[0] as string)
              : notInArray(observations.entityId, identityEntityIds),
            ...entityPageObservationContextConditions(scope, mentionsPage),
          ),
        )
        .orderBy(
          asc(observations.visibleFromChapter),
          asc(observations.sequenceInChapter),
        )
        .limit(entityPageContextualMentionLimit),
    ]);
  const contextualRows = mergeEntityPageContextRows(
    structuredContextualRows,
    observationContextualRows,
  );
  const contextEntityIds = [
    ...new Set(contextualRows.map((row) => row.sourceEntityId)),
  ];
  const presentedContextNames = await loadVisibleReaderTopics(db, scope, {
    entityIds: contextEntityIds,
  });
  const contextNamesById = presentedContextNames.bySourceEntityId;

  const structuredRelatedIds = structuredConnectionRows.flatMap(
    (detail) => {
      if (!detail.relatedEntityId) return [];
      return [
        identityEntityIds.includes(detail.subjectEntityId)
          ? detail.relatedEntityId
          : detail.subjectEntityId,
      ];
    },
  );
  const relatedIds = [
    ...new Set(
      [
        ...relationshipRows.map((relationship) =>
          entityPageRelatedEntityId(relationship, identityEntityIds),
        ),
        ...structuredRelatedIds,
      ],
    ),
  ];
  const presentedRelatedNames = await loadVisibleReaderTopics(db, scope, {
    entityIds: relatedIds,
  });
  const relatedById = presentedRelatedNames.bySourceEntityId;
  const relationships: ReaderRelationship[] = relationshipRows.flatMap(
    (relationship) => {
      const listed = entityPageRelationship(
        relationship,
        identityEntityIds,
        relatedById,
      );
      return listed ? [listed] : [];
    },
  );

  const structuredConnections: ReaderStructuredConnection[] =
    structuredConnectionRows.flatMap((detail) => {
      if (!detail.relatedEntityId) return [];
      const outgoing = identityEntityIds.includes(
        detail.subjectEntityId,
      );
      const relatedId = outgoing
        ? detail.relatedEntityId
        : detail.subjectEntityId;
      const relatedTopic = relatedById.get(relatedId);
      if (
        !relatedTopic ||
        relatedTopic.entityId === stableDisplayTopic.entityId
      ) {
        return [];
      }
      return [{
        id: detail.id,
        chapter: detail.chapter,
        sequence: detail.sequence,
        text: detail.text,
        quote: detail.quote,
        sourceParagraph: detail.sourceParagraph,
        importance: detail.importance,
        status: detail.status,
        kind: detail.kind,
        position: detail.position,
        amount: detail.amount,
        unit: detail.unit,
        direction: outgoing ? "outgoing" : "incoming",
        relatedTopic,
        relevance:
          (detail.importance === "critical"
            ? 6
            : detail.importance === "notable"
              ? 3
              : 1) +
          (detail.status === "confirmed"
            ? 2
            : detail.status === "observed"
              ? 1
              : 0),
      }];
    });
  const chapterUpdatesByChapter = new Map<
    number,
    ReaderEntityPage["chapterUpdates"][number]
  >();
  for (const row of snapshot) {
    if (
      row.chapterUpdate.length === 0 ||
      chapterUpdatesByChapter.has(row.chapter)
    ) {
      continue;
    }
    chapterUpdatesByChapter.set(row.chapter, {
      snapshotId: row.id,
      chapter: row.chapter,
      items: row.chapterUpdate,
    });
  }

  const latestSummary = entityPageLatestSummary(snapshot);

  // V2 keeps the source-attested designation in historical prose. Navigation to
  // the canonical object belongs to explicit entity-bound connections, not a
  // case-insensitive string rewrite of the prose. The
  // former per-article and cross-entity name replacements corrupted reader text
  // (mid-sentence capitalization, "was X … was X" tautologies, and homonym
  // merges such as "Feysac language Empire") and could inject a later canonical
  // name into earlier prose; both are removed here.
  return {
    topic: stableDisplayTopic,
    chapter: scope.chapter,
    overviewStatus:
      snapshot[0]?.summary
        ? "generated"
        : "evidence_fallback",
    summary: latestSummary.summary,
    summaryChapter: snapshot[0]?.chapter ?? null,
    // Rows arrive DESC with possible same-chapter revisions. First-wins per
    // chapter keeps the latest snapshot (a naive Map would keep the LAST set,
    // i.e. the oldest revision); reversed to ascending for consumers reading
    // the arc forward.
    summaryHistory: (() => {
      const seen = new Set<number>();
      const history: Array<{ chapter: number; summary: string }> = [];
      for (const row of snapshot) {
        if (!row.summary || seen.has(row.chapter)) continue;
        seen.add(row.chapter);
        history.push({ chapter: row.chapter, summary: row.summary });
      }
      return history.reverse();
    })(),
    keyPoints: latestSummary.keyPoints,
    aliases: readerVisibleAliases,
    observations: observationRows,
    structuredDetails: structuredRows,
    structuredConnections: structuredConnections.slice().sort(
      (left, right) =>
        right.relevance - left.relevance ||
        right.chapter - left.chapter ||
        left.relatedTopic.name.localeCompare(right.relatedTopic.name),
    ),
    relationships: relationships.slice().sort(compareEntityPageRelationships),
    contextualMentions: entityPageContextualMentions(
      contextualRows,
      contextNamesById,
    ),
    chapterUpdates: [...chapterUpdatesByChapter.values()],
  };
}

/**
 * The pages among `pageEntityIds` whose article has anything to show at the
 * scope besides its heading, Quick facts, aliases and digest: an own
 * observation or structured detail, a relationship or structured connection,
 * a summary, key point or chapter update, an image, or a Context row
 * (selected by the predicate `getEntityPage` lists them by). Mechanical
 * existence checks over the same chapter-gated, published, active rows, in a
 * fixed number of statements whatever the number of pages: one per content
 * source, then one batched Context check for the pages still empty.
 */
export async function getReaderPagesWithContent(
  db: Database,
  scope: ReaderScope,
  identity: ReaderIdentityIndex,
  pageEntityIds: readonly string[],
): Promise<Set<string>> {
  const pages = pageEntityIds.map((pageId) => ({
    pageId,
    resolution: identity.resolve(pageId),
  }));
  const pageOf = new Map<string, string>();
  for (const { pageId, resolution } of pages) {
    for (const member of resolution.memberEntityIds) pageOf.set(member, pageId);
  }
  const members = [...pageOf.keys()];
  const withContent = new Set<string>();
  if (members.length === 0) return withContent;
  const mark = (entityIds: ReadonlyArray<string | null>) => {
    for (const entityId of entityIds) {
      const pageId = entityId ? pageOf.get(entityId) : undefined;
      if (pageId) withContent.add(pageId);
    }
  };

  const [
    observationRows,
    structuredRows,
    relationshipRows,
    snapshotRows,
    imageRows,
    aliasRows,
  ] = await Promise.all([
    db
      .selectDistinct({ entityId: observations.entityId })
      .from(observations)
      .where(
        and(
          inArray(observations.entityId, members),
          eq(observations.publicationState, PUBLISHED),
          lte(observations.visibleFromChapter, scope.chapter),
          activeClaimSql("observation", observations.id),
        ),
      ),
    db
      .selectDistinct({
        subjectEntityId: structuredObservations.subjectEntityId,
        relatedEntityId: structuredObservations.relatedEntityId,
      })
      .from(structuredObservations)
      .where(
        and(
          or(
            inArray(structuredObservations.subjectEntityId, members),
            inArray(structuredObservations.relatedEntityId, members),
          ),
          eq(structuredObservations.publicationState, PUBLISHED),
          lte(structuredObservations.visibleFromChapter, scope.chapter),
          activeClaimSql("structured_detail", structuredObservations.id),
        ),
      ),
    db
      .selectDistinct({
        subjectEntityId: relationshipObservations.subjectEntityId,
        objectEntityId: relationshipObservations.objectEntityId,
      })
      .from(relationshipObservations)
      .where(
        and(
          or(
            inArray(relationshipObservations.subjectEntityId, members),
            inArray(relationshipObservations.objectEntityId, members),
          ),
          eq(relationshipObservations.publicationState, PUBLISHED),
          lte(relationshipObservations.visibleFromChapter, scope.chapter),
          activeClaimSql("relationship", relationshipObservations.id),
        ),
      ),
    db
      .selectDistinct({ entityId: entitySnapshots.entityId })
      .from(entitySnapshots)
      .where(
        and(
          inArray(entitySnapshots.entityId, members),
          eq(entitySnapshots.publicationState, PUBLISHED),
          lte(entitySnapshots.visibleFromChapter, scope.chapter),
          activeClaimSql("snapshot", entitySnapshots.id),
          or(
            ne(entitySnapshots.summary, ""),
            sql`jsonb_array_length(${entitySnapshots.chapterUpdate}) > 0`,
            sql`cardinality(${entitySnapshots.keyPoints}) > 0`,
          ),
        ),
      ),
    db
      .selectDistinct({ entityId: assetEntities.entityId })
      .from(assetEntities)
      .innerJoin(assetAnnotations, eq(assetAnnotations.id, assetEntities.annotationId))
      .innerJoin(assets, eq(assets.id, assetAnnotations.assetId))
      .where(
        and(
          inArray(assetEntities.entityId, members),
          eq(assetEntities.publicationState, PUBLISHED),
          lte(assetEntities.visibleFromChapter, scope.chapter),
          eq(assetAnnotations.bookId, scope.bookId),
          eq(assetAnnotations.visibilityState, PUBLISHED),
          lte(assetAnnotations.visibleFromChapter, scope.chapter),
          activeClaimSql("image_annotation", assetAnnotations.id),
        ),
      ),
    db
      .select({
        entityId: entityNames.entityId,
        name: entityNames.displayName,
        kind: entityNames.nameKind,
      })
      .from(entityNames)
      .where(
        and(
          inArray(entityNames.entityId, members),
          eq(entityNames.publicationState, PUBLISHED),
          lte(entityNames.visibleFromChapter, scope.chapter),
          activeClaimSql("entity_name", entityNames.id),
        ),
      ),
  ]);
  mark(observationRows.map((row) => row.entityId));
  mark(structuredRows.flatMap((row) => [row.subjectEntityId, row.relatedEntityId]));
  mark(relationshipRows.flatMap((row) => [row.subjectEntityId, row.objectEntityId]));
  mark(snapshotRows.map((row) => row.entityId));
  mark(imageRows.map((row) => row.entityId));
  // Without a canonical name there is no article to judge; keep listing it.
  for (const { pageId, resolution } of pages) {
    if (!resolution.canonicalName) withContent.add(pageId);
  }

  const remaining = pages.filter(({ pageId }) => !withContent.has(pageId));
  if (remaining.length === 0) return withContent;
  const contextPages = sql`(values ${sql.join(
    remaining.map(({ pageId, resolution }) => {
      const memberSet = new Set(resolution.memberEntityIds);
      const patterns = contextMentionPatterns(
        resolution.canonicalName!.displayName,
        aliasRows.filter((row) => memberSet.has(row.entityId)),
      );
      return sql`(${pageId}::text, ${readerSqlArray(resolution.memberEntityIds, "uuid")}, ${readerSqlArray(patterns, "text")})`;
    }),
    sql`, `,
  )}) as context_page(page_id, member_ids, mention_patterns)`;
  const mentionsPage = (readerText: AnyColumn) =>
    contextMentionPredicate({
      scope,
      memberEntityIds: sql`context_page.member_ids`,
      mentionPatterns: sql`context_page.mention_patterns`,
      readerText,
    });
  const mentioned = await db
    .select({ pageId: sql<string>`context_page.page_id` })
    .from(contextPages)
    .where(
      or(
        exists(
          db
            .select({ id: observations.id })
            .from(observations)
            .innerJoin(evidenceSpans, eq(evidenceSpans.id, observations.evidenceSpanId))
            .innerJoin(sourceBlocks, eq(sourceBlocks.id, evidenceSpans.sourceBlockId))
            .where(
              and(
                eq(observations.bookId, scope.bookId),
                sql`${observations.entityId} <> all(context_page.member_ids)`,
                eq(observations.publicationState, PUBLISHED),
                lte(observations.visibleFromChapter, scope.chapter),
                activeClaimSql("observation", observations.id),
                mentionsPage(observations.readerText),
              ),
            ),
        ),
        exists(
          db
            .select({ id: structuredObservations.id })
            .from(structuredObservations)
            .innerJoin(
              evidenceSpans,
              eq(evidenceSpans.id, structuredObservations.evidenceSpanId),
            )
            .innerJoin(sourceBlocks, eq(sourceBlocks.id, evidenceSpans.sourceBlockId))
            .where(
              and(
                eq(structuredObservations.bookId, scope.bookId),
                sql`${structuredObservations.subjectEntityId} <> all(context_page.member_ids)`,
                eq(structuredObservations.publicationState, PUBLISHED),
                lte(structuredObservations.visibleFromChapter, scope.chapter),
                activeClaimSql("structured_detail", structuredObservations.id),
                mentionsPage(structuredObservations.readerText),
              ),
            ),
        ),
      ),
    );
  for (const row of mentioned) withContent.add(row.pageId);
  return withContent;
}

interface RankedDocument {
  id: string;
  entityId: string | null;
  body: string;
  chapter: number;
  rank: number;
}

export const maximumReaderSemanticDistance = 0.6;

export function readerNameMatchBoost(
  query: string,
  names: readonly string[],
) {
  const normalizedQuery = normalizeReaderSearchText(query);
  if (!normalizedQuery) return 0;
  const normalizedNames = names.map(normalizeReaderSearchText);
  if (normalizedNames.some((name) => name === normalizedQuery)) return 2;
  if (
    normalizedNames.some(
      (name) =>
        name.startsWith(normalizedQuery) ||
        normalizedQuery.startsWith(name),
    )
  ) {
    return 0.5;
  }
  if (normalizedNames.some((name) => name.includes(normalizedQuery))) {
    return 0.2;
  }
  return 0;
}

export function readerSearchExcerpt(text: string, limit = 280) {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= limit) return normalized;
  const clipped = normalized.slice(0, limit + 1);
  const sentenceEnd = Math.max(
    clipped.lastIndexOf(". "),
    clipped.lastIndexOf("? "),
    clipped.lastIndexOf("! "),
  );
  if (sentenceEnd >= Math.min(80, Math.floor(limit * 0.4))) {
    return clipped.slice(0, sentenceEnd + 1);
  }
  const wordEnd = clipped.lastIndexOf(" ", limit);
  return `${clipped.slice(0, Math.max(wordEnd, limit - 40)).trim()}…`;
}

function reciprocalRankFuse(
  fullText: RankedDocument[],
  semantic: RankedDocument[],
  k = 50,
) {
  const fused = new Map<
    string,
    { entityId: string; excerpt: string; chapter: number; score: number }
  >();

  for (const list of [fullText, semantic]) {
    for (const document of list) {
      if (!document.entityId) continue;
      const current = fused.get(document.entityId);
      const score = 1 / (k + document.rank);

      if (!current) {
        fused.set(document.entityId, {
          entityId: document.entityId,
          excerpt: document.body,
          chapter: document.chapter,
          score,
        });
      } else {
        current.score += score;
        current.chapter = Math.min(current.chapter, document.chapter);
        if (document.rank === 1) current.excerpt = document.body;
      }
    }
  }

  return [...fused.values()].sort((a, b) => b.score - a.score);
}

export type ReaderSemanticLaneRow = {
  id: string;
  entityId: string | null;
  body: string;
  chapter: number;
  distance: number;
};

/**
 * The semantic lane of reader search (and the ask agent's search tool): an
 * exact scan over chapter-visible documents in a total order. Exact embedding
 * ties are common (identical title and body text embeds identically), so the
 * order continues past distance to the earliest visible chapter, then the
 * document id; the documents that survive `limit` never depend on heap scan
 * order. The historian's prior probe uses the same tiebreak.
 *
 * There is no vector index, and the materialized CTE keeps this an exact
 * scan even if one is added. It carries the distance, not the embedding or
 * body, and a claim's adjudication is read in distance order only until the
 * limit is met, not for every document: a condition with a subquery is never
 * pushed into the ordered subquery. Because the order is total, the rows
 * equal filtering every document first. The body is joined back by id; its
 * chapter bound holds for every ranked row and keeps the read visibly bounded
 * (chapter-bounded-reads.test.ts).
 *
 * That statement still sorts every eligible document (1–2 s per search at
 * 306,000 documents). `READER_SEMANTIC_PREFIX` (default on) first tries
 * `prefixedReaderSemanticLane`, which returns the same rows or proves that
 * it cannot; `0` runs only the statement below.
 */
export async function searchReaderSemanticLane(
  db: Database,
  scope: ReaderScope,
  embedding: readonly number[],
  limit: number,
): Promise<ReaderSemanticLaneRow[]> {
  if (process.env.READER_SEMANTIC_PREFIX !== "0") {
    const prefixed = await prefixedReaderSemanticLane(
      db,
      scope,
      embedding,
      limit,
    );
    if (prefixed) return prefixed;
  }
  const rows = await db.execute<ReaderSemanticLaneRow>(sql`
    with ranked as materialized (
      select
        ${searchDocuments.id} as id,
        ${searchDocuments.entityId} as entity_id,
        ${searchDocuments.visibleFromChapter} as visible_from_chapter,
        ${searchDocuments.sourceClaimKind} as source_claim_kind,
        ${searchDocuments.sourceClaimId} as source_claim_id,
        ${searchDocuments.embedding} <=> ${JSON.stringify(embedding)}::vector as distance
      from ${searchDocuments}
      where
        ${searchDocuments.bookId} = ${scope.bookId}
        and ${searchDocuments.publicationState} = ${PUBLISHED}
        and ${searchDocuments.visibleFromChapter} <= ${scope.chapter}
        and ${searchDocuments.embedding} is not null
        and ${searchDocuments.documentKind} <> 'entity_name'
    )
    select
      ordered.id,
      ordered.entity_id as "entityId",
      document.body,
      ordered.visible_from_chapter as chapter,
      ordered.distance
    from (
      select * from ranked
      order by distance asc, visible_from_chapter asc, id asc
    ) as ordered
    inner join ${searchDocuments} document
      on document.id = ordered.id
      and document.visible_from_chapter <= ${scope.chapter}
    where ${activeClaimSql(
      sql`ordered.source_claim_kind`,
      sql`ordered.source_claim_id`,
    )}
    order by ordered.distance asc, ordered.visible_from_chapter asc, ordered.id asc
    limit ${limit}
  `);
  return Array.from(rows);
}

/**
 * The statement above, from a bounded prefix. Returns its rows, or null when
 * it cannot prove that it has them.
 *
 * Let E be the eligible documents (this book, published, visible by the
 * reader's chapter, embedded, not a name) in the total order T: distance,
 * earliest visible chapter, id. T is total because `id` is the primary key
 * and Postgres sorts float8 totally (NaN last, equal to NaN). Let F be the
 * test the statement above applies after ranking: the claim is active and
 * the join back by id finds the row within the chapter bound. F reads only
 * the document and this statement's snapshot, never its rank. That statement
 * returns the first `limit` documents of E ∩ F in T. It has no OFFSET and no
 * per-entity dedup; the fused search dedups in memory, from these rows, and
 * drops rows beyond the maximum distance only after them.
 *
 * Here P is the first `2 × limit` documents of E in T. Postgres keeps them
 * with a bounded top-N sort (in parallel workers) instead of sorting all of
 * E. The distance is `cosine_distance`, the function pgvector's `<=>`
 * calls on two vectors, on the same stored vectors and query text, so it is
 * the same float8. As a function call it is not an index ordering operator:
 * no vector index can supply this order. One would return an approximate,
 * short P that the second case below would certify (measured on a scratch
 * HNSW index: 46 wrong rows of 60, certified). S is P ∩ F in T, and the
 * statement keeps the first `limit` of S. S is a prefix of E ∩ F: a document
 * of E ∩ F that orders before some member of S orders before a member of P,
 * so it is in P, because P is a prefix of E, and it passes F, so it is in S.
 * Hence:
 * - when at least `limit` documents of P pass F, the first `limit` of S are
 *   the first `limit` of E ∩ F;
 * - when P holds fewer than `2 × limit` documents, P is all of E, so S is
 *   E ∩ F and its first `limit` are the answer however many there are.
 * Otherwise (more than half of the nearest `2 × limit` failed F) this returns
 * null and the caller runs the statement above. The prefix, F, and the
 * certificate are one statement, so they read one snapshot. The prefix size
 * changes only how often that happens, never a row.
 */
async function prefixedReaderSemanticLane(
  db: Database,
  scope: ReaderScope,
  embedding: readonly number[],
  limit: number,
): Promise<ReaderSemanticLaneRow[] | null> {
  const prefixLimit = limit * 2;
  const rows = await db.execute<{
    id: string | null;
    entityId: string | null;
    body: string | null;
    chapter: number | null;
    distance: number | null;
    complete: boolean;
  }>(sql`
    with scored as (
      select
        ${searchDocuments.id} as id,
        ${searchDocuments.entityId} as entity_id,
        ${searchDocuments.visibleFromChapter} as visible_from_chapter,
        ${searchDocuments.sourceClaimKind} as source_claim_kind,
        ${searchDocuments.sourceClaimId} as source_claim_id,
        cosine_distance(${searchDocuments.embedding}, ${JSON.stringify(embedding)}::vector) as distance
      from ${searchDocuments}
      where
        ${searchDocuments.bookId} = ${scope.bookId}
        and ${searchDocuments.publicationState} = ${PUBLISHED}
        and ${searchDocuments.visibleFromChapter} <= ${scope.chapter}
        and ${searchDocuments.embedding} is not null
        and ${searchDocuments.documentKind} <> 'entity_name'
      order by distance asc, visible_from_chapter asc, id asc
      limit ${prefixLimit}
    ),
    kept as (
      select
        scored.id,
        scored.entity_id,
        document.body,
        scored.visible_from_chapter,
        scored.distance
      from scored
      inner join ${searchDocuments} document
        on document.id = scored.id
        and document.visible_from_chapter <= ${scope.chapter}
      where ${activeClaimSql(
        sql`scored.source_claim_kind`,
        sql`scored.source_claim_id`,
      )}
      order by scored.distance asc, scored.visible_from_chapter asc, scored.id asc
      limit ${limit}
    ),
    certificate as (
      select
        (select count(*) from kept) = ${limit}
          or (select count(*) from scored) < ${prefixLimit} as complete
    )
    select
      kept.id,
      kept.entity_id as "entityId",
      kept.body,
      kept.visible_from_chapter as chapter,
      kept.distance,
      certificate.complete
    from certificate
    left join kept on true
    order by kept.distance asc, kept.visible_from_chapter asc, kept.id asc
  `);
  const result = Array.from(rows);
  if (result[0]?.complete !== true) return null;
  return result.flatMap(({ id, entityId, body, chapter, distance }) =>
    id === null
      ? []
      : [{ id, entityId, body: body!, chapter: chapter!, distance: distance! }],
  );
}

/**
 * `READER_SEARCH_ENTITY_CANDIDATES` (default on): each search lane returns
 * entities, not documents. A lane keeps every entity's best document in its
 * own total order and cuts at the candidate limit, so one entity with
 * hundreds of matching documents cannot fill the limit and push a namesake's
 * only document out (run g, Chapter 6: 614 documents matched one heading,
 * the top 60 were one entity's and the other's ranked 295th). The fusion
 * then adds at most one rank per lane per entity. `0` restores the
 * document-capped lanes, whose fusion summed every document an entity had
 * within the cut.
 */
export function readerSearchEntityCandidatesEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  return env.READER_SEARCH_ENTITY_CANDIDATES !== "0";
}

/** The prefix `prefixedReaderSemanticEntityLane` ranks, in documents per entity sought. */
const SEMANTIC_ENTITY_PREFIX_FACTOR = 16;

/**
 * The semantic lane, one row per entity: each entity's first document in
 * `searchReaderSemanticLane`'s total order (distance, earliest visible
 * chapter, id) among the documents it would keep, then the first `limit`
 * entities by that document in the same order. A document without an entity
 * is left out; the fusion has no use for it.
 *
 * The statement below computes it from every eligible document: the claim
 * test runs on each of them, then `distinct on` keeps each entity's first.
 * The body is joined back by id afterwards, on the same row and chapter
 * bound as the ranked scan, so the join cannot drop an entity.
 * `READER_SEMANTIC_PREFIX` (default on) first tries
 * `prefixedReaderSemanticEntityLane`, which returns the same rows or proves
 * that it cannot; `0` runs only the statement below.
 */
export async function searchReaderSemanticEntityLane(
  db: Database,
  scope: ReaderScope,
  embedding: readonly number[],
  limit: number,
): Promise<ReaderSemanticLaneRow[]> {
  if (process.env.READER_SEMANTIC_PREFIX !== "0") {
    const prefixed = await prefixedReaderSemanticEntityLane(
      db,
      scope,
      embedding,
      limit,
    );
    if (prefixed) return prefixed;
  }
  const rows = await db.execute<ReaderSemanticLaneRow>(sql`
    with ranked as materialized (
      select
        ${searchDocuments.id} as id,
        ${searchDocuments.entityId} as entity_id,
        ${searchDocuments.visibleFromChapter} as visible_from_chapter,
        ${searchDocuments.sourceClaimKind} as source_claim_kind,
        ${searchDocuments.sourceClaimId} as source_claim_id,
        ${searchDocuments.embedding} <=> ${JSON.stringify(embedding)}::vector as distance
      from ${searchDocuments}
      where
        ${searchDocuments.bookId} = ${scope.bookId}
        and ${searchDocuments.publicationState} = ${PUBLISHED}
        and ${searchDocuments.visibleFromChapter} <= ${scope.chapter}
        and ${searchDocuments.embedding} is not null
        and ${searchDocuments.documentKind} <> 'entity_name'
        and ${searchDocuments.entityId} is not null
    ),
    best as (
      select distinct on (ranked.entity_id)
        ranked.id,
        ranked.entity_id,
        ranked.visible_from_chapter,
        ranked.distance
      from ranked
      where ${activeClaimSql(
        sql`ranked.source_claim_kind`,
        sql`ranked.source_claim_id`,
      )}
      order by ranked.entity_id, ranked.distance asc, ranked.visible_from_chapter asc, ranked.id asc
    )
    select
      best.id,
      best.entity_id as "entityId",
      document.body,
      best.visible_from_chapter as chapter,
      best.distance
    from best
    inner join ${searchDocuments} document
      on document.id = best.id
      and document.visible_from_chapter <= ${scope.chapter}
    order by best.distance asc, best.visible_from_chapter asc, best.id asc
    limit ${limit}
  `);
  return Array.from(rows);
}

/**
 * The statement above, from a bounded prefix. Returns its rows, or null when
 * it cannot prove that it has them. The argument is
 * `prefixedReaderSemanticLane`'s, carried from documents to entities.
 *
 * Let E be the eligible documents with an entity, in the total order T, F
 * the claim test, and A = E ∩ F in T. The answer takes, for each entity, its
 * first document in A, and returns the first `limit` of those documents in
 * T. P is the first M = 16 × `limit` documents of E in T (the same bounded
 * top-N sort, on `cosine_distance`), and S = P ∩ F is a prefix of A. So an
 * entity's first document in S is its first in A, and the entities that
 * have one in S, ordered by it, are a prefix of the answer's order: an
 * entity whose first document in A precedes a member of S is in S. Hence:
 * - when S holds at least `limit` entities, its first `limit` are the
 *   answer;
 * - when P holds fewer than M documents, P is all of E, S is A, and its
 *   first `limit` entities are the answer however many there are.
 * Otherwise this returns null and the caller runs the statement above. One
 * entity's many documents are what make this fall back: the nearest M
 * documents then hold fewer than `limit` entities. On run g, Chapter 8,
 * reaching 60 entities took 348 documents at the median of 150 stored
 * embeddings used as queries, 609 at p90 and 675 at most, so M is 16 ×
 * `limit` (960 for 60) rather than the document lane's 2 × `limit`. M
 * changes only how often this falls back, never a row.
 */
async function prefixedReaderSemanticEntityLane(
  db: Database,
  scope: ReaderScope,
  embedding: readonly number[],
  limit: number,
): Promise<ReaderSemanticLaneRow[] | null> {
  const prefixLimit = limit * SEMANTIC_ENTITY_PREFIX_FACTOR;
  const rows = await db.execute<{
    id: string | null;
    entityId: string | null;
    body: string | null;
    chapter: number | null;
    distance: number | null;
    complete: boolean;
  }>(sql`
    with scored as (
      select
        ${searchDocuments.id} as id,
        ${searchDocuments.entityId} as entity_id,
        ${searchDocuments.visibleFromChapter} as visible_from_chapter,
        ${searchDocuments.sourceClaimKind} as source_claim_kind,
        ${searchDocuments.sourceClaimId} as source_claim_id,
        cosine_distance(${searchDocuments.embedding}, ${JSON.stringify(embedding)}::vector) as distance
      from ${searchDocuments}
      where
        ${searchDocuments.bookId} = ${scope.bookId}
        and ${searchDocuments.publicationState} = ${PUBLISHED}
        and ${searchDocuments.visibleFromChapter} <= ${scope.chapter}
        and ${searchDocuments.embedding} is not null
        and ${searchDocuments.documentKind} <> 'entity_name'
        and ${searchDocuments.entityId} is not null
      order by distance asc, visible_from_chapter asc, id asc
      limit ${prefixLimit}
    ),
    best as (
      select distinct on (scored.entity_id)
        scored.id,
        scored.entity_id,
        scored.visible_from_chapter,
        scored.distance
      from scored
      where ${activeClaimSql(
        sql`scored.source_claim_kind`,
        sql`scored.source_claim_id`,
      )}
      order by scored.entity_id, scored.distance asc, scored.visible_from_chapter asc, scored.id asc
    ),
    kept as (
      select
        best.id,
        best.entity_id,
        document.body,
        best.visible_from_chapter,
        best.distance
      from best
      inner join ${searchDocuments} document
        on document.id = best.id
        and document.visible_from_chapter <= ${scope.chapter}
      order by best.distance asc, best.visible_from_chapter asc, best.id asc
      limit ${limit}
    ),
    certificate as (
      select
        (select count(*) from kept) = ${limit}
          or (select count(*) from scored) < ${prefixLimit} as complete
    )
    select
      kept.id,
      kept.entity_id as "entityId",
      kept.body,
      kept.visible_from_chapter as chapter,
      kept.distance,
      certificate.complete
    from certificate
    left join kept on true
    order by kept.distance asc, kept.visible_from_chapter asc, kept.id asc
  `);
  const result = Array.from(rows);
  if (result[0]?.complete !== true) return null;
  return result.flatMap(({ id, entityId, body, chapter, distance }) =>
    id === null
      ? []
      : [{ id, entityId, body: body!, chapter: chapter!, distance: distance! }],
  );
}

/**
 * The full-text lane of reader search (and the ask agent's search tool). With
 * `entityCandidates`, each entity's best matching document in the document
 * lane's order (text rank, then latest visible chapter, then id), then the
 * first `limit` entities by that document in the same order; a document
 * without an entity is left out. Otherwise the first `limit` documents, the
 * former statement unchanged. Both test every matching document's claim, as
 * the document lane always did, before ordering, and both orders are total
 * (the id is the key).
 */
export function searchReaderFullTextLane(
  db: Database,
  scope: ReaderScope,
  query: string,
  limit: number,
  entityCandidates: boolean,
) {
  const eligible = and(
    eq(searchDocuments.bookId, scope.bookId),
    eq(searchDocuments.publicationState, PUBLISHED),
    lte(searchDocuments.visibleFromChapter, scope.chapter),
    activeClaimSql(
      sql`${searchDocuments.sourceClaimKind}`,
      searchDocuments.sourceClaimId,
    ),
  );
  const textQuery = sql`websearch_to_tsquery('english', ${query})`;
  const score = sql<number>`ts_rank_cd(${searchDocuments.fts}, ${textQuery})`;
  const matching = and(eligible, sql`${searchDocuments.fts} @@ ${textQuery}`);
  if (!entityCandidates) {
    return db
      .select({
        id: searchDocuments.id,
        entityId: searchDocuments.entityId,
        body: searchDocuments.body,
        chapter: searchDocuments.visibleFromChapter,
        score,
      })
      .from(searchDocuments)
      .where(matching)
      .orderBy(
        desc(score),
        desc(searchDocuments.visibleFromChapter),
        asc(searchDocuments.id),
      )
      .limit(limit);
  }
  const best = db
    .selectDistinctOn([searchDocuments.entityId], {
      id: searchDocuments.id,
      entityId: searchDocuments.entityId,
      body: searchDocuments.body,
      chapter: searchDocuments.visibleFromChapter,
      score: score.as("score"),
    })
    .from(searchDocuments)
    .where(and(matching, isNotNull(searchDocuments.entityId)))
    .orderBy(
      asc(searchDocuments.entityId),
      desc(score),
      desc(searchDocuments.visibleFromChapter),
      asc(searchDocuments.id),
    )
    .as("best");
  return db
    .select()
    .from(best)
    .orderBy(desc(best.score), desc(best.chapter), asc(best.id))
    .limit(limit);
}

export async function searchReaderKnowledge(
  db: Database,
  scope: ReaderScope,
  rawInput: SearchInput,
): Promise<ReaderSearchResult[]> {
  const input = searchInputSchema.parse(rawInput);
  // Entities with entity candidates (the default), else documents.
  const candidateLimit = Math.min(input.limit * 4, 200);
  const entityCandidates = readerSearchEntityCandidatesEnabled();

  const fullTextPromise = searchReaderFullTextLane(
    db,
    scope,
    input.query,
    candidateLimit,
    entityCandidates,
  );

  const semanticPromise = input.embedding
    ? entityCandidates
      ? searchReaderSemanticEntityLane(
          db,
          scope,
          input.embedding,
          candidateLimit,
        )
      : searchReaderSemanticLane(db, scope, input.embedding, candidateLimit)
    : Promise.resolve([]);

  const [fullTextRows, semanticRows] = await Promise.all([
    fullTextPromise,
    semanticPromise,
  ]);
  const rankedText = fullTextRows.map((row, index) => ({
    ...row,
    rank: index + 1,
  }));
  const rankedSemantic = semanticRows
    .filter((row) => row.distance <= maximumReaderSemanticDistance)
    .map((row, index) => ({
      ...row,
      rank: index + 1,
    }));
  const fused = reciprocalRankFuse(rankedText, rankedSemantic).slice(
    0,
    candidateLimit,
  );

  if (fused.length === 0) return [];

  const safeNames = await loadVisiblePreferredNameRows(db, scope, {
    entityIds: fused.map((item) => item.entityId),
  });

  const namesByEntity = new Map(
    safeNames.map((name) => [name.entityId, name]),
  );

  const rawResults = fused.flatMap((item) => {
    const name = namesByEntity.get(item.entityId);
    if (!name) return [];
    return [
      {
        ...name,
        excerpt: item.excerpt,
        score: item.score,
      },
    ];
  });
  // Each result is read as its article: what getEntityPage shows, loaded
  // for every result at once.
  const pages = await loadReaderSearchPages(
    db,
    scope,
    rawResults.map((result) => result.slug),
    (slug) => getEntityPage(db, scope, slug),
  );
  const canonicalResults = rawResults.map((result) => {
    const page = pages.get(result.slug);
    if (!page) {
      return null;
    }
    if (!page.summary && !page.evidence) return null;
    return {
      ...page.topic,
      excerpt: readerSearchExcerpt(
        page.summary ?? page.evidence ?? result.excerpt,
      ),
      score:
        result.score +
        readerNameMatchBoost(input.query, page.names),
    };
  });
  const deduplicated = new Map<string, ReaderSearchResult>();
  for (const result of canonicalResults) {
    if (!result) continue;
    const existing = deduplicated.get(result.entityId);
    if (!existing || result.score > existing.score) {
      deduplicated.set(result.entityId, result);
    }
  }
  return [...deduplicated.values()]
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.name.localeCompare(right.name),
    )
    .slice(0, input.limit);
}

export async function getReaderImages(
  db: Database,
  scope: ReaderScope,
  options: { entityId?: string; limit?: number } = {},
): Promise<ReaderImage[]> {
  const limit = Math.max(1, Math.min(options.limit ?? 60, 500));
  const entityFilter = options.entityId
    ? sql`exists (
        select 1
        from ${assetEntities} link
        where link.annotation_id = ${assetAnnotations.id}
          and link.entity_id = ${options.entityId}
          and link.publication_state = ${PUBLISHED}
          and link.visible_from_chapter <= ${scope.chapter}
    )`
    : undefined;
  const images = await db
    .select({
      annotationId: assetAnnotations.id,
      chapter: assetAnnotations.visibleFromChapter,
      credit: assetAnnotations.sourceCredit,
      width: assets.width,
      height: assets.height,
    })
    .from(assetAnnotations)
    .innerJoin(assets, eq(assets.id, assetAnnotations.assetId))
    .where(
      and(
        eq(assetAnnotations.bookId, scope.bookId),
        eq(assetAnnotations.visibilityState, PUBLISHED),
        lte(assetAnnotations.visibleFromChapter, scope.chapter),
        activeClaimSql("image_annotation", assetAnnotations.id),
        entityFilter,
      ),
    )
    .orderBy(
      desc(assetAnnotations.visibleFromChapter),
      asc(assetAnnotations.createdAt),
    )
    .limit(limit);
  return images.flatMap((image) =>
    image.chapter !== null
      ? [{
          ...image,
          chapter: image.chapter,
        }]
      : [],
  );
}

export async function getReaderImageAsset(
  db: Database,
  scope: ReaderScope,
  annotationId: string,
) {
  const [image] = await db
    .select({
      storageObjectPath: assets.storageObjectPath,
      mediaType: assets.mediaType,
      contentHash: assets.contentHash,
    })
    .from(assetAnnotations)
    .innerJoin(assets, eq(assets.id, assetAnnotations.assetId))
    .where(
      and(
        eq(assetAnnotations.id, annotationId),
        eq(assetAnnotations.bookId, scope.bookId),
        eq(assetAnnotations.visibilityState, PUBLISHED),
        lte(assetAnnotations.visibleFromChapter, scope.chapter),
        activeClaimSql("image_annotation", assetAnnotations.id),
      ),
    )
    .limit(1);
  return image ?? null;
}
