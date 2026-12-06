import {
  activeClaimSql,
  books,
  createReaderScope,
  entities,
  entityResolutionDecisions,
  entityNames,
  loadVisiblePreferredNameRows,
  loadVisibleReaderTopics,
  historianResolutionReceipts,
  historianToolInvocations,
  observations,
  relationshipObservations,
  searchDocuments,
  structuredObservations,
  resolveReaderIdentityIndex,
  type Database,
  type EntityResolutionDecision as PersistedResolutionDecision,
  type EntityResolutionReason,
  historianToolNameValues,
  resolutionDesignationKindValues,
  type HistorianToolName,
  type ReaderScope,
  type ResolutionDesignationKind,
  visibleEntityKindSql,
} from "@lotm/db";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  lte,
  or,
  sql,
  type AnyColumn,
} from "drizzle-orm";
import { z } from "zod";
import type { IngestionConfig } from "../config";
import { sha256 } from "../lib/hash";
import { locateExactEvidenceSpan } from "./evidence";
import {
  loadReviewedIdentityContextForCandidates,
  type ReviewedIdentityCandidateContext,
  type ReviewedIdentityOccurrenceRow,
} from "./identity-context-data";
import { embedText } from "./ollama";

interface InvocationProvenance {
  invocationId: string;
  argumentsHash: string;
  resultHash: string;
}

export interface ResolutionCandidateCard {
  candidateHandle: string;
  name: string;
  nameKind: ResolutionDesignationKind;
  matchedDesignation: string | null;
  kind: string;
  firstKnownChapter: number;
  /**
   * Trusted claim-record salience (RESOLVER_CONCEPT_CONTINUATION arm):
   * mechanical count of published, active, boundary-visible claims across the
   * candidate's identity-union members, and the chapter span they cover
   * ("3-8", "19", or null when zero). Context for the resolver, never an
   * identity judgment. Absent when the arm is disabled.
   */
  claimCount?: number;
  claimChapters?: string | null;
  exactMatch: boolean;
  lexicalMatch: boolean;
  semanticDistance: number | null;
  excerpt: string;
  /** Reviewed interpretation, not a fact or an identity constraint. Absent in
   * the rollback arm; explicit legacy_unavailable is shown for old entities. */
  reviewedIdentityContext?: ReviewedIdentityCardContext;
}

export interface ReviewedIdentityCardContext {
  availability: "recorded" | "legacy_unavailable";
  occurrenceCount: number;
  origin: ReviewedIdentityOccurrenceSummary | null;
  latest: ReviewedIdentityOccurrenceSummary | null;
  historyScope: "origin_and_latest_only";
}

export interface ReviewedIdentityOccurrenceSummary {
  recordId: string;
  chapter: number;
  occurrenceText: string;
  reviewedMeaning: string;
  sourceBlockDatabaseId: string;
  exactTextHash: string;
}

export interface ReviewedIdentityDistinctionLink {
  leftCandidateHandle: string;
  rightCandidateHandle: string;
  chapter: number;
  recordId: string;
  status: "historical_review_not_binding";
}

export interface ResolutionCandidateSet {
  candidateSetId: string;
  candidates: ResolutionCandidateCard[];
  reviewedDistinctions?: ReviewedIdentityDistinctionLink[];
}

export function selectMatchedPriorDesignation(
  rows: readonly {
    entityId: string;
    name: string;
    normalizedName: string;
  }[],
  sourceEntityId: string,
  normalizedMention: string,
) {
  const sourceRows = rows.filter(
    (row) => row.entityId === sourceEntityId,
  );
  const exact = sourceRows.find(
    (row) => row.normalizedName === normalizedMention,
  );
  return {
    exactMatch: exact !== undefined,
    matchedDesignation: (exact ?? sourceRows[0])?.name ?? null,
  };
}

// Grammatical tokens whose substring recall matches ("the" hitting
// "norTHErn", "and" hitting "sANDstone") crowd real designations out of the
// bounded chapter-ordered lexical window.
const LEXICAL_RECALL_STOPWORDS = new Set(["the", "a", "an", "of", "and"]);

/**
 * Mechanical mention tokenization for prior-entity recall. The normalized
 * mention (every token, stopwords included) drives exact designation string
 * equality; the useful tokens drive the substring window and, with the
 * exact-designation lane enabled, exclude stopwords so window rank measures
 * designation overlap rather than article frequency.
 */
export function lexicalRecallTokens(
  mention: string,
  filterStopwords: boolean,
) {
  const mentionTokens =
    mention
      .normalize("NFKC")
      .toLocaleLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  return {
    normalizedMention: mentionTokens.join(" "),
    usefulTokens: [
      ...new Set(
        mentionTokens.filter(
          (token) =>
            [...token].length >= 3 &&
            (!filterStopwords ||
              !LEXICAL_RECALL_STOPWORDS.has(token)),
        ),
      ),
    ],
  };
}

export function priorFactQueryTokens(query: string | undefined) {
  return query
    ?.normalize("NFKC")
    .toLocaleLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function priorFactQueryCondition(
  readerText: AnyColumn,
  queryTokens: readonly string[],
) {
  return or(...queryTokens.map((token) =>
    // PostgreSQL's default C.UTF-8 lower differs from JavaScript's ICU lower
    // for dotted I and contextual Greek sigma. Use its ICU collation so the
    // bounded SQL window matches the existing JavaScript filter.
    sql<boolean>`strpos(lower(normalize(${readerText}, NFKC) COLLATE "und-x-icu"), ${token}) > 0`
  ));
}

export type HistorianInvocationOrigin = "model" | "orchestrator";

export interface HistorianReadOnlyInvocation {
  sequence: number;
  boundaryChapter: number;
  toolName: HistorianToolName;
  origin: HistorianInvocationOrigin;
  arguments: unknown;
  result: unknown;
  resultCount: number;
  cacheHit: boolean;
  argumentsHash: string;
  resultHash: string;
}

export interface ResolutionDecisionAuditInput {
  candidateSetId: string;
  blockId: string;
  referentCandidateId: string;
  proposedName: string;
  proposedKind: string;
  evidenceQuote: string;
  candidateSet: unknown[];
  decision: PersistedResolutionDecision;
  designationKind:
    | "name"
    | "alias"
    | "title"
    | "translation"
    | "provisional"
    | null;
  reasonCode: EntityResolutionReason;
  selectedCandidateHandle: string | null;
  selectedRef: string | null;
  selectedEntityId: string | null;
  resolverCacheHit: boolean;
}

const identityCandidateArgumentsSchema = z.object({
  mention: z.string().trim().min(1).max(200),
  context: z.string().trim().min(1).max(2_000),
  kind: z.string().trim().min(1).max(80).optional(),
  limit: z.number().int().min(1).max(8).default(8),
});
const entityFactsArgumentsSchema = z.object({
  entityRef: z.uuid(),
  query: z.string().trim().min(1).max(200).optional(),
  limit: z.number().int().min(1).max(12).default(8),
});
const neighborArgumentsSchema = z.object({
  entityRef: z.uuid(),
  direction: z
    .enum(["incoming", "outgoing", "both"])
    .default("both"),
  predicates: z
    .array(z.string().trim().min(1).max(100))
    .max(8)
    .default([]),
  otherHint: z.string().trim().min(1).max(200).optional(),
  limit: z.number().int().min(1).max(12).default(8),
});

export const historianToolArgumentSchemas = {
  search_prior_entities: identityCandidateArgumentsSchema,
  get_prior_entity_facts: entityFactsArgumentsSchema,
  get_prior_neighbors: neighborArgumentsSchema,
} as const satisfies Record<HistorianToolName, z.ZodType>;
const historianToolNameSchema = z.enum(historianToolNameValues);
type HistorianToolArguments<Name extends HistorianToolName> =
  z.input<(typeof historianToolArgumentSchemas)[Name]>;

const historianToolDescriptions = {
  search_prior_entities:
    "Find possible earlier entities for one current mention and its local context using chapter-scoped exact-alias, lexical, and vector search. Candidates are not proof of identity.",
  get_prior_entity_facts:
    "Read compact typed facts published before the current chapter for an entity returned by exact resolution or entity search. Prior facts are context, never evidence for a new claim.",
  get_prior_neighbors:
    "Read compact directed relationships published before the current chapter for an entity returned by exact resolution or entity search.",
} as const satisfies Record<HistorianToolName, string>;

export const historianToolDefinitions = historianToolNameValues.map((name) => {
  const { $schema: _schema, ...parameters } = z.toJSONSchema(
    historianToolArgumentSchemas[name],
  );
  return {
    type: "function" as const,
    function: {
      name,
      description: historianToolDescriptions[name],
      parameters,
    },
  };
});

// A terminal embedding-model failure on the non-authoritative semantic
// candidate probe (or transient transport that exhausted its retries). The probe
// degrades to lexical-only recall; a programming bug does not match and still
// propagates.
function isDegradableEmbeddingFailure(code: string): boolean {
  return /EMBEDDING|_NETWORK_FAILURE$|_TIMEOUT$|_REQUEST_FAILED$|_RESPONSE_EMPTY$|_RESPONSE_INVALID$/u.test(
    code,
  );
}

export type SemanticPriorProbeRow = {
  entityId: string;
  body: string;
  distance: number;
};

/**
 * The vector lane of `search_prior_entities`: the nearest chapter-visible
 * documents, then one row (the entity's nearest document) per entity.
 *
 * This is an exact nearest-neighbour scan; `search_documents` has no vector
 * index (20261206042142_drop_unused_embedding_hnsw). The planner never chose
 * the former HNSW index for this query. Forced to use it, the probe returned
 * 4 of 32 rows, because `hnsw.ef_search` (default 40) bounds the candidates
 * before the chapter, entity and adjudication filters run. A database migrated
 * before that drop may still hold one, so the distance is written as
 * `cosine_distance(...)`, the function `<=>` calls on two vectors, with the
 * same parameters: the same float8, but not an index ordering operator, so
 * no vector index can order this scan (see `rankFirstPriorProbe`). A future
 * index here needs its own recall gate.
 *
 * Exact embedding ties are common: two documents with the same title and
 * body embed identically, and 18% of run f's documents repeat another's
 * embedding. With `distance` as the only key, which tied documents survive
 * the probe LIMIT, and which row each entity keeps, follow the heap's scan
 * order, which VACUUM, updates or a dump/restore can change. `totalOrder`
 * (`RETRIEVAL_TOTAL_ORDER`, default on) breaks every tie by earliest visible
 * chapter, then document id, the order the reader's semantic lane already
 * uses. Ordering is mechanical retrieval, not a judgment. `false` restores the
 * former statement for A/B.
 *
 * `rankFirst` (`SEMANTIC_PROBE_RANK_FIRST`, default on, effective only with
 * `totalOrder`) returns the same rows from a cheaper statement; see
 * `rankFirstPriorProbe`. `false` runs only the statement below.
 */
export async function semanticPriorProbe(
  db: Database,
  scope: ReaderScope,
  embedding: readonly number[],
  candidateLimit: number,
  totalOrder: boolean,
  rankFirst: boolean,
): Promise<SemanticPriorProbeRow[]> {
  // Over-fetch documents so the per-entity dedup still yields enough
  // distinct candidates when one entity owns many near documents.
  const annProbeLimit = Math.max(candidateLimit * 6, 200);
  if (totalOrder && rankFirst) {
    const ranked = await rankFirstPriorProbe(
      db,
      scope,
      embedding,
      candidateLimit,
      annProbeLimit,
    );
    if (ranked) return ranked;
  }
  const query = sql`${JSON.stringify(embedding)}::vector`;
  const tieColumns = totalOrder
    ? sql`,
        ${searchDocuments.id} as id,
        ${searchDocuments.visibleFromChapter} as visible_from_chapter`
    : sql``;
  const documentTiebreak = totalOrder
    ? sql`, ${searchDocuments.visibleFromChapter} asc, ${searchDocuments.id} asc`
    : sql``;
  const entityTiebreak = totalOrder
    ? sql`, visible_from_chapter asc, id asc`
    : sql``;
  const rows = await db.execute<SemanticPriorProbeRow>(sql`
    with ann as (
      select
        ${searchDocuments.entityId} as entity_id,
        ${searchDocuments.body} as body,
        cosine_distance(${searchDocuments.embedding}, ${query}) as distance${tieColumns}
      from ${searchDocuments}
      where ${searchDocuments.bookId} = ${scope.bookId}
        and ${searchDocuments.publicationState} = 'published'
        and ${searchDocuments.visibleFromChapter} <= ${scope.chapter}
        and ${searchDocuments.entityId} is not null
        and ${searchDocuments.embedding} is not null
        and ${searchDocuments.documentKind} <> 'entity_name'
        and ${activeClaimSql(
          sql`${searchDocuments.sourceClaimKind}`,
          searchDocuments.sourceClaimId,
        )}
      order by cosine_distance(${searchDocuments.embedding}, ${query})${documentTiebreak}
      limit ${annProbeLimit}
    ),
    deduped as (
      select distinct on (entity_id)
        entity_id,
        body,
        distance
      from ann
      order by entity_id, distance${entityTiebreak}
    )
    select
      entity_id as "entityId",
      body,
      distance
    from deduped
    order by distance asc, entity_id asc
    limit ${candidateLimit}
  `);
  return Array.from(rows);
}

/**
 * The total-order probe above, ranked before the adjudication test. Returns
 * the exact statement's rows, or null when it cannot prove that it has them.
 *
 * The exact statement runs the claim-adjudication subquery on every eligible
 * document and computes each distance twice (the select list and the ORDER
 * BY bind the query vector as separate parameters, so each detoasts the
 * embedding); Postgres never planned it in parallel. Here the
 * eligible documents are ranked by the same total order (distance, earliest
 * visible chapter, id) without the adjudication test, the first
 * `2 × annProbeLimit` are kept, and only those are tested.
 *
 * The test only removes documents. When at least `annProbeLimit` of the
 * prefix survive, every surviving document that orders before the last of
 * them is inside the prefix, so the window holds the same documents in the
 * same order. When the prefix holds every eligible document, it trivially
 * does. Otherwise (more than half the nearest documents retracted) this
 * returns null and the caller runs the exact statement. Without a total order
 * the window is not unique, so this path requires one.
 *
 * The distance is `cosine_distance`, the function pgvector's `<=>` calls on
 * two vectors, on the same stored vectors and query text, so it is the same
 * float8. As a function call it is not an index ordering operator, so no
 * vector index can supply the prefix's order. One would return at most
 * `hnsw.ef_search` rows, a short prefix the "every eligible document" case
 * would certify: on a scratch HNSW index the `<=>` form certified 14 entities
 * where the exact probe returns 32. The reader's semantic lane does the same
 * (`prefixedReaderSemanticLane`).
 */
async function rankFirstPriorProbe(
  db: Database,
  scope: ReaderScope,
  embedding: readonly number[],
  candidateLimit: number,
  annProbeLimit: number,
): Promise<SemanticPriorProbeRow[] | null> {
  const prefixLimit = annProbeLimit * 2;
  const rows = await db.execute<{
    entityId: string | null;
    body: string | null;
    distance: number | null;
    complete: boolean;
  }>(sql`
    with scored as (
      select
        ${searchDocuments.entityId} as entity_id,
        ${searchDocuments.body} as body,
        cosine_distance(${searchDocuments.embedding}, ${JSON.stringify(embedding)}::vector) as distance,
        ${searchDocuments.id} as id,
        ${searchDocuments.visibleFromChapter} as visible_from_chapter,
        ${searchDocuments.sourceClaimKind} as source_claim_kind,
        ${searchDocuments.sourceClaimId} as source_claim_id
      from ${searchDocuments}
      where ${searchDocuments.bookId} = ${scope.bookId}
        and ${searchDocuments.publicationState} = 'published'
        and ${searchDocuments.visibleFromChapter} <= ${scope.chapter}
        and ${searchDocuments.entityId} is not null
        and ${searchDocuments.embedding} is not null
        and ${searchDocuments.documentKind} <> 'entity_name'
      order by distance asc, visible_from_chapter asc, id asc
      limit ${prefixLimit}
    ),
    ann as (
      select entity_id, body, distance, id, visible_from_chapter
      from scored
      where ${activeClaimSql(
        sql`scored.source_claim_kind`,
        sql`scored.source_claim_id`,
      )}
      order by distance asc, visible_from_chapter asc, id asc
      limit ${annProbeLimit}
    ),
    deduped as (
      select distinct on (entity_id)
        entity_id,
        body,
        distance
      from ann
      order by entity_id, distance, visible_from_chapter asc, id asc
    ),
    ranked as (
      select entity_id, body, distance
      from deduped
      order by distance asc, entity_id asc
      limit ${candidateLimit}
    ),
    certificate as (
      select
        (select count(*) from ann) = ${annProbeLimit}
          or (select count(*) from scored) < ${prefixLimit} as complete
    )
    select
      ranked.entity_id as "entityId",
      ranked.body,
      ranked.distance,
      certificate.complete
    from certificate
    left join ranked on true
    order by ranked.distance asc, ranked.entity_id asc
  `);
  const result = Array.from(rows);
  if (result[0]?.complete !== true) return null;
  return result.flatMap(({ entityId, body, distance }) =>
    entityId === null ? [] : [{ entityId, body: body!, distance: distance! }],
  );
}

export type PriorNameLaneRow = {
  entityId: string;
  name: string;
  normalizedName: string;
  slug: string;
  firstKnownChapter: number;
  kind: string;
};

/**
 * The two lexical name lanes of `search_prior_entities`: published, active,
 * chapter-visible `entity_names` rows whose normalized designation equals the
 * mention (the exact lane, when enabled), or contains one of its useful
 * tokens (the substring lane). Each lane keeps its first `candidateLimit`
 * rows.
 *
 * Both lanes order by earliest visible chapter. That key alone is not total:
 * a chapter publishes all of its names in one transaction, so same-chapter
 * rows tie. Which tied rows pass the LIMIT, the order of those that do (the
 * caller's candidate order, which its stable card sort keeps for tied cards),
 * and an entity's first matched designation then follow the order the plan
 * meets the rows in, which writes, VACUUM, statistics or a restore can
 * change. Run f's own code reproduces 844 of its 850 recorded candidate lists
 * on a file-level copy of its database; the other 6 swap two such cards,
 * because the order moved during the run. With the names' heap reversed, 41
 * lists change.
 *
 * `totalOrder` (`RETRIEVAL_LEXICAL_TOTAL_ORDER`, default on) ends both lanes
 * in `entity_names.id`, the lanes' row identity (its primary key; an entity
 * id is not unique per row). Earliest chapter stays the leading key: it is
 * append-stable, because a later chapter's names sort after every name
 * already visible, so they never displace or reorder one in the window.
 * Within a chapter `id` is an arbitrary but fixed tiebreak; `created_at`
 * cannot break the tie, because the chapter's names share one transaction
 * timestamp. Ordering is mechanical retrieval, not a judgment. `false`
 * restores the former statements for A/B.
 */
export async function priorNameLanes(
  db: Database,
  scope: ReaderScope,
  input: {
    normalizedMention: string;
    usefulTokens: readonly string[];
    exactLane: boolean;
    candidateLimit: number;
    totalOrder: boolean;
  },
): Promise<{ exactNames: PriorNameLaneRow[]; lexicalNames: PriorNameLaneRow[] }> {
  const laneOrder = input.totalOrder
    ? [asc(entityNames.visibleFromChapter), asc(entityNames.id)]
    : [asc(entityNames.visibleFromChapter)];
  // Exact-designation recall lane (flagged): stored-designation string
  // equality, the explicitly permitted mechanical determinism. The
  // substring window below is chapter-ordered and bounded, so junk
  // matches ahead of an exact prior designation exclude it forever (the
  // audited ch13 "The Hanged Man" hole); recalling exact rows directly
  // makes that impossible, and the final exact-first sort already ranks
  // them correctly.
  const exactNames =
    input.exactLane && input.normalizedMention.length > 0
      ? await db
          .select({
            entityId: entityNames.entityId,
            name: entityNames.displayName,
            normalizedName: entityNames.normalizedName,
            slug: entityNames.slug,
            firstKnownChapter: entityNames.visibleFromChapter,
            // Reviewed kind at the historian's spoiler-safe boundary:
            // refined kinds reach future resolver candidate cards.
            kind: visibleEntityKindSql(scope),
          })
          .from(entityNames)
          .innerJoin(
            entities,
            eq(entities.id, entityNames.entityId),
          )
          .where(
            and(
              eq(entityNames.bookId, scope.bookId),
              eq(entityNames.publicationState, "published"),
              lte(
                entityNames.visibleFromChapter,
                scope.chapter,
              ),
              activeClaimSql("entity_name", entityNames.id),
              eq(
                entityNames.normalizedName,
                input.normalizedMention,
              ),
            ),
          )
          .orderBy(...laneOrder)
          .limit(input.candidateLimit)
      : [];
  const lexicalNames = await db
    .select({
      entityId: entityNames.entityId,
      name: entityNames.displayName,
      normalizedName: entityNames.normalizedName,
      slug: entityNames.slug,
      firstKnownChapter: entityNames.visibleFromChapter,
      // Same boundary-visible kind as the exact lane above.
      kind: visibleEntityKindSql(scope),
    })
    .from(entityNames)
    .innerJoin(entities, eq(entities.id, entityNames.entityId))
    .where(
      and(
        eq(entityNames.bookId, scope.bookId),
        eq(entityNames.publicationState, "published"),
        lte(entityNames.visibleFromChapter, scope.chapter),
        activeClaimSql("entity_name", entityNames.id),
        input.usefulTokens.length > 0
          ? or(
              ...input.usefulTokens.map(
                (token) =>
                  sql`${entityNames.normalizedName} like ${`%${token}%`}`,
              ),
            )
          : sql`false`,
      ),
    )
    .orderBy(...laneOrder)
    .limit(input.candidateLimit);
  return { exactNames, lexicalNames };
}

export function projectReviewedIdentityCardContext(
  entry: {
    availability: "recorded" | "legacy_unavailable";
    occurrenceCount: number;
    origin: ReviewedIdentityOccurrenceRow | null;
    latest: ReviewedIdentityOccurrenceRow | null;
  } | undefined,
): ReviewedIdentityCardContext {
  const occurrence = (row: ReviewedIdentityOccurrenceRow) => ({
    recordId: row.id,
    chapter: row.visibleFromChapter,
    occurrenceText: row.occurrenceText,
    reviewedMeaning: row.reviewedMeaning,
    sourceBlockDatabaseId: row.sourceBlockId,
    exactTextHash: row.exactTextHash,
  });
  return {
    availability: entry?.availability ?? "legacy_unavailable",
    occurrenceCount: entry?.occurrenceCount ?? 0,
    origin: entry?.origin ? occurrence(entry.origin) : null,
    latest: entry?.latest ? occurrence(entry.latest) : null,
    historyScope: "origin_and_latest_only",
  };
}

export class Historian {
  private readonly exposedEntities = new Map<string, InvocationProvenance>();
  private readonly identityMembers = new Map<string, readonly string[]>();
  private readonly receiptEntities = new Map<string, string>();
  private readonly resultCache = new Map<string, unknown>();
  private readonly reviewedIdentityContextCache = new Map<
    string,
    Promise<ReviewedIdentityCandidateContext>
  >();
  private readonly resolutionCandidateSets = new Map<
    string,
    {
      provenance: InvocationProvenance;
      candidates: Map<
        string,
        { entityId: string; name: string }
      >;
      reviewedContext?: ReviewedIdentityCandidateContext;
    }
  >();
  private readOnlyInvocationSequence = 0;

  private constructor(
    private readonly db: Database,
    private readonly scope: ReaderScope | null,
    private readonly config: IngestionConfig,
    private readonly bookId: string,
    private readonly runId: string | null,
    private readonly sourceDocumentId: string | null,
    private readonly boundaryChapter: number,
    private readonly readOnlyInvocationSink:
      | ((invocation: HistorianReadOnlyInvocation) => void)
      | null = null,
  ) {}

  static async create(
    db: Database,
    config: IngestionConfig,
    chapter: number,
    runId: string,
    bookId: string,
    sourceDocumentId: string,
  ) {
    // Chapter 1 deliberately has no prior-story knowledge.
    let scope: ReaderScope | null = null;
    if (chapter > 1) {
      const [book] = await db
        .select({
          id: books.id,
          slug: books.slug,
          publishedThroughChapter: books.publishedThroughChapter,
        })
        .from(books)
        .where(
          and(
            eq(books.id, bookId),
            eq(books.slug, config.BOOK_SLUG),
          ),
        )
        .limit(1);
      if (
        !book ||
        book.publishedThroughChapter < chapter - 1
      ) {
        throw new Error("HISTORIAN_PRIOR_BOUNDARY_UNAVAILABLE");
      }
      scope = createReaderScope({
        bookId: book.id,
        bookSlug: book.slug,
        requestedChapter: chapter - 1,
        publishedThroughChapter: book.publishedThroughChapter,
      });
    }
    return new Historian(
      db,
      scope,
      config,
      bookId,
      runId,
      sourceDocumentId,
      Math.max(0, chapter - 1),
    );
  }

  static async createReadOnly(
    db: Database,
    config: IngestionConfig,
    boundaryChapter: number,
    bookId: string,
    onInvocation?: (invocation: HistorianReadOnlyInvocation) => void,
  ) {
    const [book] = await db
      .select({
        id: books.id,
        slug: books.slug,
        publishedThroughChapter: books.publishedThroughChapter,
      })
      .from(books)
      .where(
        and(
          eq(books.id, bookId),
          eq(books.slug, config.BOOK_SLUG),
        ),
      )
      .limit(1);
    if (
      !book ||
      boundaryChapter < 0 ||
      book.publishedThroughChapter < boundaryChapter
    ) {
      throw new Error("HISTORIAN_READ_ONLY_BOUNDARY_UNAVAILABLE");
    }
    const scope =
      boundaryChapter === 0
        ? null
        : createReaderScope({
            bookId: book.id,
            bookSlug: book.slug,
            requestedChapter: boundaryChapter,
            publishedThroughChapter: book.publishedThroughChapter,
          });
    return new Historian(
      db,
      scope,
      config,
      bookId,
      null,
      null,
      boundaryChapter,
      onInvocation ?? null,
    );
  }

  mayReference(receiptId: string) {
    return this.receiptEntities.has(receiptId);
  }

  resolveReference(receiptId: string) {
    return this.receiptEntities.get(receiptId);
  }

  wasExposed(entityId: string) {
    return this.exposedEntities.has(entityId);
  }

  bindReferenceAlias(alias: string, receiptId: string) {
    const entityId = this.receiptEntities.get(receiptId);
    if (!entityId || !/^prior:\d+$/.test(alias)) {
      throw new Error("HISTORIAN_REFERENCE_ALIAS_INVALID");
    }
    this.receiptEntities.set(alias, entityId);
  }

  hasPriorKnowledge() {
    return this.scope !== null;
  }

  private async identityMemberEntityIds(entityId: string) {
    const cached = this.identityMembers.get(entityId);
    if (cached) return cached;
    if (!this.scope) return [entityId];
    const [seed] = await loadVisiblePreferredNameRows(
      this.db,
      this.scope,
      { entityIds: [entityId], limit: 1 },
    );
    if (!seed) return [entityId];
    const identity = await resolveReaderIdentityIndex(
      this.db,
      this.scope,
      [{
        entityId: seed.entityId,
        name: seed.name,
        kind: seed.kind ?? "unknown",
      }],
    );
    const members = identity.resolve(entityId).memberEntityIds;
    for (const member of members) {
      this.identityMembers.set(member, members);
    }
    this.identityMembers.set(
      identity.canonicalEntityId(entityId),
      members,
    );
    return members;
  }

  /**
   * Trusted claim-record salience for one shown resolution candidate: a
   * mechanical count of published, active, boundary-visible claims
   * (observations, relationship edges touching either endpoint, structured
   * details) across the candidate's confirmed identity-union members, plus
   * the chapter span they cover. Counting and chapter gating only — context
   * for the resolver, never an identity judgment.
   */
  private async claimRecordSalience(entityId: string): Promise<{
    claimCount: number;
    claimChapters: string | null;
  }> {
    if (!this.scope) return { claimCount: 0, claimChapters: null };
    const scope = this.scope;
    const members = [
      ...(await this.identityMemberEntityIds(entityId)),
    ];
    const span = (column: AnyColumn) => ({
      claimCount: sql<number>`count(*)::int`,
      minChapter: sql<number | null>`min(${column})`,
      maxChapter: sql<number | null>`max(${column})`,
    });
    const [observationSpan, relationshipSpan, structuredSpan] =
      await Promise.all([
        this.db
          .select(span(observations.visibleFromChapter))
          .from(observations)
          .where(
            and(
              eq(observations.bookId, scope.bookId),
              inArray(observations.entityId, members),
              eq(observations.publicationState, "published"),
              lte(observations.visibleFromChapter, scope.chapter),
              activeClaimSql("observation", observations.id),
            ),
          ),
        this.db
          .select(
            span(relationshipObservations.visibleFromChapter),
          )
          .from(relationshipObservations)
          .where(
            and(
              eq(relationshipObservations.bookId, scope.bookId),
              or(
                inArray(
                  relationshipObservations.subjectEntityId,
                  members,
                ),
                inArray(
                  relationshipObservations.objectEntityId,
                  members,
                ),
              ),
              eq(
                relationshipObservations.publicationState,
                "published",
              ),
              lte(
                relationshipObservations.visibleFromChapter,
                scope.chapter,
              ),
              activeClaimSql(
                "relationship",
                relationshipObservations.id,
              ),
            ),
          ),
        this.db
          .select(span(structuredObservations.visibleFromChapter))
          .from(structuredObservations)
          .where(
            and(
              eq(structuredObservations.bookId, scope.bookId),
              inArray(
                structuredObservations.subjectEntityId,
                members,
              ),
              eq(
                structuredObservations.publicationState,
                "published",
              ),
              lte(
                structuredObservations.visibleFromChapter,
                scope.chapter,
              ),
              activeClaimSql(
                "structured_detail",
                structuredObservations.id,
              ),
            ),
          ),
      ]);
    const parts = [
      observationSpan[0],
      relationshipSpan[0],
      structuredSpan[0],
    ];
    const claimCount = parts.reduce(
      (sum, part) => sum + (part?.claimCount ?? 0),
      0,
    );
    const chapters = parts.flatMap((part) =>
      [part?.minChapter, part?.maxChapter].filter(
        (value): value is number => typeof value === "number",
      ),
    );
    if (claimCount === 0 || chapters.length === 0) {
      return { claimCount, claimChapters: null };
    }
    const minChapter = Math.min(...chapters);
    const maxChapter = Math.max(...chapters);
    return {
      claimCount,
      claimChapters:
        minChapter === maxChapter
          ? `${minChapter}`
          : `${minChapter}-${maxChapter}`,
    };
  }

  async call<Name extends HistorianToolName>(
    name: Name,
    rawArguments: HistorianToolArguments<Name>,
    origin: HistorianInvocationOrigin = "orchestrator",
  ) {
    return this.callUntrusted(name, rawArguments, origin);
  }

  async findResolutionCandidates(
    rawArguments: HistorianToolArguments<"search_prior_entities">,
  ): Promise<ResolutionCandidateSet> {
    const { result, provenance } = await this.callAudited(
      "search_prior_entities",
      rawArguments,
      "orchestrator",
    );
    const parsed = z.object({
      status: z.literal("ok"),
      candidates: z.array(
        z.object({
          entityRef: z.uuid(),
          name: z.string().min(1),
          nameKind: z.enum(resolutionDesignationKindValues),
          matchedDesignation: z.string().min(1).nullable(),
          kind: z.string().min(1),
          firstKnownChapter: z.number().int().nonnegative(),
          claimCount: z.number().int().nonnegative().optional(),
          claimChapters: z.string().min(1).nullable().optional(),
          exactMatch: z.boolean(),
          lexicalMatch: z.boolean(),
          semanticDistance: z.number().nullable(),
          excerpt: z.string(),
        }),
      ),
    }).parse(result);
    const candidateSetId = `resolution-set:${provenance.invocationId}`;
    const reviewedContext = await this.loadReviewedIdentityContextForEntities(
      parsed.candidates.map((candidate) => candidate.entityRef),
    );
    const candidateMap = new Map<
      string,
      { entityId: string; name: string }
    >();
    const candidates = parsed.candidates.map((candidate, index) => {
      const candidateHandle = `candidate:${index}`;
      candidateMap.set(candidateHandle, {
        entityId: candidate.entityRef,
        name: candidate.name,
      });
      return {
        candidateHandle,
        name: candidate.name,
        nameKind: candidate.nameKind,
        matchedDesignation: candidate.matchedDesignation,
        kind: candidate.kind,
        firstKnownChapter: candidate.firstKnownChapter,
        // Salience keys keep their tool-result position directly after
        // firstKnownChapter (the replay-validated shown-card key order).
        ...(candidate.claimCount === undefined
          ? {}
          : {
              claimCount: candidate.claimCount,
              claimChapters: candidate.claimChapters ?? null,
            }),
        exactMatch: candidate.exactMatch,
        lexicalMatch: candidate.lexicalMatch,
        semanticDistance: candidate.semanticDistance,
        excerpt: candidate.excerpt,
        ...(reviewedContext
          ? { reviewedIdentityContext: projectReviewedIdentityCardContext(
              reviewedContext.byEntityId.get(candidate.entityRef),
            ) }
          : {}),
      };
    });
    this.resolutionCandidateSets.set(candidateSetId, {
      provenance,
      candidates: candidateMap,
      ...(reviewedContext ? { reviewedContext } : {}),
    });
    const handlesById = new Map<string, string[]>();
    for (const [handle, candidate] of candidateMap) {
      const handles = handlesById.get(candidate.entityId) ?? [];
      handles.push(handle);
      handlesById.set(candidate.entityId, handles);
    }
    const reviewedDistinctions = reviewedContext?.distinctions.flatMap(
      (record) => (handlesById.get(record.leftCandidateId) ?? []).flatMap(
        (leftCandidateHandle) => (handlesById.get(record.rightCandidateId) ?? []).map(
          (rightCandidateHandle) => ({
            leftCandidateHandle,
            rightCandidateHandle,
            chapter: record.visibleFromChapter,
            recordId: record.id,
            status: "historical_review_not_binding" as const,
          }),
        ),
      ),
    );
    return {
      candidateSetId,
      candidates,
      ...(reviewedContext ? { reviewedDistinctions } : {}),
    };
  }

  reviewedIdentityContextForCandidate(
    candidateSetId: string,
    candidateHandle: string,
  ) {
    const candidateSet = this.resolutionCandidateSets.get(candidateSetId);
    const entityId = candidateSet?.candidates.get(candidateHandle)?.entityId;
    if (!entityId) return null;
    const reviewedContext = candidateSet.reviewedContext;
    if (!reviewedContext) return null;
    return {
      entry: reviewedContext.byEntityId.get(entityId) ?? null,
      distinctions: reviewedContext.distinctions.filter(
        (record) => record.leftCandidateId === entityId || record.rightCandidateId === entityId,
      ),
      historyScope: "origin_and_latest_plus_latest_exposed_pairs" as const,
      olderHistoryPageAvailable: false,
    };
  }

  /** Bounded, memoized projection for already exposed or selected IDs. Caller
   * owns handle binding; this read is never an identity adjudication. */
  async loadReviewedIdentityContextForEntities(
    entityIds: readonly string[],
  ): Promise<ReviewedIdentityCandidateContext | undefined> {
    if (this.config.IDENTITY_REVIEW_PERSISTENT_CONTEXT === "0") return undefined;
    const unique = [...new Set(entityIds)];
    if (unique.length > 8) throw new Error("IDENTITY_CONTEXT_CANDIDATE_LIMIT");
    const memberEntityIdsByCandidateId = new Map(await Promise.all(unique.map(
      async (id) => [
        id,
        [...new Set(await this.identityMemberEntityIds(id))].sort(),
      ] as const,
    )));
    const key = JSON.stringify([...memberEntityIdsByCandidateId].sort(
      ([left], [right]) => left.localeCompare(right),
    ));
    let pending = this.reviewedIdentityContextCache.get(key);
    if (!pending) {
      pending = loadReviewedIdentityContextForCandidates(this.db, {
        bookId: this.bookId,
        boundaryChapter: this.boundaryChapter,
        entityIds: unique,
        memberEntityIdsByCandidateId,
      });
      this.reviewedIdentityContextCache.set(key, pending);
    }
    return pending;
  }

  resolutionCandidateEntityId(
    candidateSetId: string,
    candidateHandle: string,
  ) {
    return this.resolutionCandidateSets
      .get(candidateSetId)
      ?.candidates.get(candidateHandle)?.entityId;
  }

  /** The registered search exposure, including its exact chapter boundary.
   * Publication cannot infer this binding from a matching entity ID alone. */
  resolutionCandidateIdentityBinding(
    candidateSetId: string,
    candidateHandle: string,
  ) {
    const entityId = this.resolutionCandidateEntityId(
      candidateSetId,
      candidateHandle,
    );
    return entityId
      ? {
          candidateSetId,
          candidateHandle,
          entityId,
          bookId: this.bookId,
          boundaryChapter: this.boundaryChapter,
        }
      : null;
  }

  resolutionCandidateName(
    candidateSetId: string,
    candidateHandle: string,
  ) {
    return this.resolutionCandidateSets
      .get(candidateSetId)
      ?.candidates.get(candidateHandle)?.name;
  }

  resolutionCandidateProvenance(candidateSetId: string) {
    const candidateSet =
      this.resolutionCandidateSets.get(candidateSetId);
    if (!candidateSet) return null;
    return {
      toolInvocationId: candidateSet.provenance.invocationId,
      argumentsHash: candidateSet.provenance.argumentsHash,
      resultHash: candidateSet.provenance.resultHash,
    };
  }

  async recordResolutionDecisions(
    inputs: readonly ResolutionDecisionAuditInput[],
  ) {
    if (inputs.length === 0) return;
    const runId = this.runId;
    const sourceDocumentId = this.sourceDocumentId;
    if (!runId || !sourceDocumentId) {
      throw new Error("HISTORIAN_READ_ONLY_MUTATION_FORBIDDEN");
    }
    const rows = inputs.map((input) => {
      const provenance = this.resolutionCandidateProvenance(
        input.candidateSetId,
      );
      if (!provenance) {
        throw new Error(
          "HISTORIAN_RESOLUTION_CANDIDATE_SET_UNAVAILABLE",
        );
      }
      return {
        ingestionRunId: runId,
        candidateToolInvocationId: provenance.toolInvocationId,
        bookId: this.bookId,
        sourceDocumentId,
        boundaryChapter: this.boundaryChapter,
        currentChapter: this.boundaryChapter + 1,
        blockId: input.blockId,
        referentCandidateId: input.referentCandidateId,
        proposedName: input.proposedName,
        proposedKind: input.proposedKind,
        evidenceQuote: input.evidenceQuote,
        evidenceTextHash: sha256(input.evidenceQuote),
        candidateSet: input.candidateSet,
        candidateSetHash: sha256(JSON.stringify(input.candidateSet)),
        candidateCount: input.candidateSet.length,
        decision: input.decision,
        designationKind: input.designationKind,
        reasonCode: input.reasonCode,
        selectedCandidateHandle: input.selectedCandidateHandle,
        selectedRef: input.selectedRef,
        selectedEntityId: input.selectedEntityId,
        resolverCacheHit: input.resolverCacheHit,
      };
    });
    await this.db.insert(entityResolutionDecisions).values(rows);
  }

  private async callUntrusted(
    name: string,
    rawArguments: unknown,
    origin: HistorianInvocationOrigin,
  ) {
    return (await this.callAudited(name, rawArguments, origin)).result;
  }

  private async callAudited(
    name: string,
    rawArguments: unknown,
    origin: HistorianInvocationOrigin,
  ) {
    const toolName = historianToolNameSchema.parse(name);

    const normalizedArguments = JSON.stringify(rawArguments);
    const cacheKey = `${this.bookId}:${this.boundaryChapter}:${toolName}:${normalizedArguments}`;
    const cached = this.resultCache.get(cacheKey);
    if (cached !== undefined) {
      const provenance = await this.recordInvocation(
        toolName,
        normalizedArguments,
        cached,
        true,
        origin,
      );
      this.rememberExposedEntities(cached, provenance);
      return { result: cached, provenance };
    }

    let result: unknown;
    if (!this.scope) {
      result = toolName === "search_prior_entities"
        ? { status: "ok" as const, candidates: [] }
        : { status: "not_found" as const };
    } else {
      result = await this.execute(toolName, rawArguments);
    }
    this.resultCache.set(cacheKey, result);
    const provenance = await this.recordInvocation(
      toolName,
      normalizedArguments,
      result,
      false,
      origin,
    );
    this.rememberExposedEntities(result, provenance);
    return { result, provenance };
  }

  async issueResolutionReceipt(input: {
    candidateSetId: string;
    candidateHandle: string;
    blockId: string;
    blockStartCodePoint: number;
    blockText: string;
    currentMention: string;
  }) {
    const runId = this.runId;
    const sourceDocumentId = this.sourceDocumentId;
    if (!runId || !sourceDocumentId) {
      throw new Error("HISTORIAN_READ_ONLY_MUTATION_FORBIDDEN");
    }
    const candidateSet = this.resolutionCandidateSets.get(
      input.candidateSetId,
    );
    const candidate = candidateSet?.candidates.get(
      input.candidateHandle,
    );
    if (!candidateSet || !candidate) return null;
    const provenance = candidateSet.provenance;
    const location = locateExactEvidenceSpan(
      {
        text: input.blockText,
        startCodePoint: input.blockStartCodePoint,
      },
      input.currentMention,
    );
    if (!location) return null;
    const {
      startCodePoint: mentionStartCodePoint,
      endCodePoint: mentionEndCodePoint,
    } = location;
    const [receipt] = await this.db
      .insert(historianResolutionReceipts)
      .values({
        ingestionRunId: runId,
        toolInvocationId: provenance.invocationId,
        bookId: this.bookId,
        sourceDocumentId,
        entityId: candidate.entityId,
        boundaryChapter: this.boundaryChapter,
        currentChapter: this.boundaryChapter + 1,
        blockId: input.blockId,
        mentionStartCodePoint,
        mentionEndCodePoint,
        mentionTextHash: sha256(input.currentMention),
        argumentsHash: provenance.argumentsHash,
        resultHash: provenance.resultHash,
      })
      .onConflictDoNothing()
      .returning({ id: historianResolutionReceipts.id });
    if (!receipt) {
      const [existing] = await this.db
        .select({ id: historianResolutionReceipts.id })
        .from(historianResolutionReceipts)
        .where(
          and(
            eq(historianResolutionReceipts.ingestionRunId, runId),
            eq(historianResolutionReceipts.blockId, input.blockId),
            eq(
              historianResolutionReceipts.mentionStartCodePoint,
              mentionStartCodePoint,
            ),
            eq(
              historianResolutionReceipts.mentionEndCodePoint,
              mentionEndCodePoint,
            ),
            eq(
              historianResolutionReceipts.entityId,
              candidate.entityId,
            ),
          ),
        )
        .limit(1);
      if (!existing) return null;
      this.receiptEntities.set(existing.id, candidate.entityId);
      return existing.id;
    }
    this.receiptEntities.set(receipt.id, candidate.entityId);
    return receipt.id;
  }

  private async execute(
    name: HistorianToolName,
    rawArguments: unknown,
  ) {
    if (!this.scope) return { status: "not_found" as const };
    switch (name) {
      case "search_prior_entities": {
        const input = identityCandidateArgumentsSchema.parse(rawArguments);
        const candidateLimit = Math.max(input.limit * 4, 16);
        // The semantic probe is a NON-AUTHORITATIVE recall aid (the chapter
        // identity reviewer adjudicates, and the lexical-name path below is a
        // backstop). This call runs every chapter >= 2, so if the embedding model
        // fails terminally, degrade the probe to empty and fall through to
        // lexical recall rather than hard-failing the whole chapter.
        let embedding: number[] | null = null;
        try {
          embedding = await embedText(
            this.config,
            `${input.mention}\n${input.context}`,
            { operation: "historian_candidate_embedding" },
          );
        } catch (error) {
          const failureCode =
            error instanceof Error ? error.message : "UNKNOWN";
          if (!isDegradableEmbeddingFailure(failureCode)) throw error;
          process.stdout.write(
            `${JSON.stringify({
              stage: "historian_semantic_probe_degraded",
              chapter: this.scope.chapter,
              failureCode,
              fallback: "lexical_only",
            })}\n`,
          );
        }
        // Exact vector lane (see semanticPriorProbe). This candidate set is
        // non-authoritative (the chapter identity reviewer adjudicates it) and
        // the lexical name path below is a recall backstop.
        const semantic = embedding
          ? await semanticPriorProbe(
              this.db,
              this.scope,
              embedding,
              candidateLimit,
              this.config.RETRIEVAL_TOTAL_ORDER !== "0",
              this.config.SEMANTIC_PROBE_RANK_FIRST !== "0",
            )
          : [];
        const exactLaneEnabled =
          this.config.HISTORIAN_EXACT_DESIGNATION_LANE !== "0";
        const { normalizedMention, usefulTokens: usefulMentionTokens } =
          lexicalRecallTokens(input.mention, exactLaneEnabled);
        // Exact-designation and substring name lanes (see priorNameLanes).
        const { exactNames, lexicalNames } = await priorNameLanes(
          this.db,
          this.scope,
          {
            normalizedMention,
            usefulTokens: usefulMentionTokens,
            exactLane: exactLaneEnabled,
            candidateLimit,
            totalOrder:
              this.config.RETRIEVAL_LEXICAL_TOTAL_ORDER !== "0",
          },
        );
        // Exact-lane rows join the lexical name rows for candidate identity,
        // designation selection, and the lexicalMatch signal, ahead of the
        // bounded window so they can never be crowded out of it.
        const nameRows = [...exactNames, ...lexicalNames];
        const candidateIds = [
          ...new Set([
            ...nameRows.map((row) => row.entityId),
            ...semantic.map((row) => row.entityId),
          ]),
        ];
        if (candidateIds.length === 0) {
          return { status: "ok" as const, candidates: [] };
        }
        const presented = await loadVisibleReaderTopics(
          this.db,
          this.scope,
          { entityIds: candidateIds },
        );
        const semanticByEntity = new Map(
          semantic.map((row) => [row.entityId, row]),
        );
        const lexicalEntityIds = new Set(
          nameRows.map((row) => row.entityId),
        );
        const canonicalCandidates = new Map<
          string,
          {
            entityRef: string;
            name: string;
            nameKind: ResolutionDesignationKind;
            matchedDesignation: string | null;
            kind: string;
            firstKnownChapter: number;
            exactMatch: boolean;
            lexicalMatch: boolean;
            semanticDistance: number | null;
            excerpt: string;
          }
        >();
        for (const sourceEntityId of candidateIds) {
          const topic =
            presented.bySourceEntityId.get(sourceEntityId);
          if (!topic) continue;
          const semanticRow = semanticByEntity.get(sourceEntityId);
          const lexicalDesignation =
            selectMatchedPriorDesignation(
              nameRows,
              sourceEntityId,
              normalizedMention,
            );
          const candidate = {
            entityRef: topic.entityId,
            name: topic.sourceName ?? topic.name,
            nameKind: topic.nameKind ?? "provisional",
            matchedDesignation:
              lexicalDesignation.matchedDesignation,
            kind: topic.kind ?? "unknown",
            firstKnownChapter: topic.firstKnownChapter,
            exactMatch: lexicalDesignation.exactMatch,
            lexicalMatch: lexicalEntityIds.has(sourceEntityId),
            semanticDistance: semanticRow?.distance ?? null,
            excerpt: semanticRow?.body.slice(0, 320) ?? "",
          };
          const existing = canonicalCandidates.get(topic.entityId);
          if (!existing) {
            canonicalCandidates.set(topic.entityId, candidate);
            continue;
          }
          canonicalCandidates.set(topic.entityId, {
            ...existing,
            exactMatch: existing.exactMatch || candidate.exactMatch,
            matchedDesignation:
              candidate.exactMatch && !existing.exactMatch
                ? candidate.matchedDesignation
                : existing.matchedDesignation ??
                  candidate.matchedDesignation,
            lexicalMatch:
              existing.lexicalMatch || candidate.lexicalMatch,
            semanticDistance:
              existing.semanticDistance === null
                ? candidate.semanticDistance
                : candidate.semanticDistance === null
                  ? existing.semanticDistance
                  : Math.min(
                      existing.semanticDistance,
                      candidate.semanticDistance,
                    ),
            excerpt:
              existing.semanticDistance !== null &&
              (candidate.semanticDistance === null ||
                existing.semanticDistance <=
                  candidate.semanticDistance)
                ? existing.excerpt
                : candidate.excerpt,
          });
        }
        const candidates = [...canonicalCandidates.values()]
          .sort(
            (left, right) =>
              Number(right.exactMatch) - Number(left.exactMatch) ||
              Number(right.lexicalMatch) - Number(left.lexicalMatch) ||
              (left.semanticDistance ?? 2) -
                (right.semanticDistance ?? 2) ||
              left.firstKnownChapter - right.firstKnownChapter,
          )
          .slice(0, input.limit);
        if (this.config.RESOLVER_CONCEPT_CONTINUATION === "0") {
          return { status: "ok" as const, candidates };
        }
        // Concept-continuation arm: claim-record salience on each shown
        // candidate, keyed directly after firstKnownChapter (the
        // replay-validated card key order).
        const salientCandidates = await Promise.all(
          candidates.map(async (candidate) => {
            const salience = await this.claimRecordSalience(
              candidate.entityRef,
            );
            return {
              entityRef: candidate.entityRef,
              name: candidate.name,
              nameKind: candidate.nameKind,
              matchedDesignation: candidate.matchedDesignation,
              kind: candidate.kind,
              firstKnownChapter: candidate.firstKnownChapter,
              claimCount: salience.claimCount,
              claimChapters: salience.claimChapters,
              exactMatch: candidate.exactMatch,
              lexicalMatch: candidate.lexicalMatch,
              semanticDistance: candidate.semanticDistance,
              excerpt: candidate.excerpt,
            };
          }),
        );
        return { status: "ok" as const, candidates: salientCandidates };
      }
      case "get_prior_entity_facts": {
        const input = entityFactsArgumentsSchema.parse(rawArguments);
        if (!this.wasExposed(input.entityRef)) {
          return { status: "entity_not_exposed" as const };
        }
        const memberEntityIds =
          await this.identityMemberEntityIds(input.entityRef);
        const queryTokens = priorFactQueryTokens(input.query);
        const queryBeforeLimit =
          this.config.HISTORIAN_QUERY_BEFORE_LIMIT !== "0" &&
          queryTokens.length > 0;
        const [plainFacts, structuredFacts] = await Promise.all([
          this.db
            .select({
              factRef: observations.id,
              chapter: observations.visibleFromChapter,
              text: observations.readerText,
              status: observations.epistemicStatus,
            })
            .from(observations)
            .where(
              and(
                eq(observations.bookId, this.scope.bookId),
                inArray(observations.entityId, [...memberEntityIds]),
                eq(observations.publicationState, "published"),
                lte(observations.visibleFromChapter, this.scope.chapter),
                activeClaimSql("observation", observations.id),
                queryBeforeLimit
                  ? priorFactQueryCondition(observations.readerText, queryTokens)
                  : undefined,
              ),
            )
            .orderBy(
              desc(observations.visibleFromChapter),
              desc(observations.sequenceInChapter),
            )
            .limit(32),
          this.db
            .select({
              factRef: structuredObservations.id,
              chapter: structuredObservations.visibleFromChapter,
              text: structuredObservations.readerText,
              status: structuredObservations.epistemicStatus,
              detailKind: structuredObservations.detailKind,
            })
            .from(structuredObservations)
            .where(
              and(
                eq(structuredObservations.bookId, this.scope.bookId),
                inArray(
                  structuredObservations.subjectEntityId,
                  [...memberEntityIds],
                ),
                eq(
                  structuredObservations.publicationState,
                  "published",
                ),
                lte(
                  structuredObservations.visibleFromChapter,
                  this.scope.chapter,
                ),
                activeClaimSql(
                  "structured_detail",
                  structuredObservations.id,
                ),
                queryBeforeLimit
                  ? priorFactQueryCondition(structuredObservations.readerText, queryTokens)
                  : undefined,
              ),
            )
            .orderBy(
              desc(structuredObservations.visibleFromChapter),
              desc(structuredObservations.sequenceInChapter),
            )
            .limit(32),
        ]);
        const matchesQuery = (text: string) => {
          if (queryTokens.length === 0) return true;
          const normalized = text.normalize("NFKC").toLocaleLowerCase();
          return queryTokens.some((token) => normalized.includes(token));
        };
        const facts = [
          ...plainFacts.map((fact) => ({
            ...fact,
            factKind: "observation" as const,
          })),
          ...structuredFacts.map((fact) => ({
            ...fact,
            factKind: "structured" as const,
          })),
        ]
          .filter((fact) => matchesQuery(fact.text))
          .sort(
            (left, right) =>
              right.chapter - left.chapter ||
              left.factRef.localeCompare(right.factRef),
          )
          .slice(0, input.limit);
        return {
          status: "ok" as const,
          entityRef: input.entityRef,
          facts,
        };
      }
      case "get_prior_neighbors": {
        const input = neighborArgumentsSchema.parse(rawArguments);
        if (!this.wasExposed(input.entityRef)) {
          return { status: "entity_not_exposed" as const };
        }
        const memberEntityIds =
          await this.identityMemberEntityIds(input.entityRef);
        const endpointCondition =
          input.direction === "outgoing"
            ? inArray(
                relationshipObservations.subjectEntityId,
                [...memberEntityIds],
              )
            : input.direction === "incoming"
              ? inArray(
                  relationshipObservations.objectEntityId,
                  [...memberEntityIds],
                )
              : or(
                  inArray(
                    relationshipObservations.subjectEntityId,
                    [...memberEntityIds],
                  ),
                  inArray(
                    relationshipObservations.objectEntityId,
                    [...memberEntityIds],
                  ),
                );
        const relationships = await this.db
          .select({
            relationshipRef: relationshipObservations.id,
            subjectEntityId: relationshipObservations.subjectEntityId,
            objectEntityId: relationshipObservations.objectEntityId,
            predicate: relationshipObservations.predicate,
            text: relationshipObservations.readerText,
            status: relationshipObservations.epistemicStatus,
            chapter: relationshipObservations.visibleFromChapter,
          })
          .from(relationshipObservations)
          .where(
            and(
              eq(relationshipObservations.bookId, this.scope.bookId),
              eq(relationshipObservations.publicationState, "published"),
              lte(
                relationshipObservations.visibleFromChapter,
                this.scope.chapter,
              ),
              activeClaimSql(
                "relationship",
                relationshipObservations.id,
              ),
              endpointCondition,
              input.predicates.length > 0
                ? inArray(
                    relationshipObservations.predicate,
                    input.predicates,
                  )
                : undefined,
            ),
          )
          .orderBy(
            desc(relationshipObservations.visibleFromChapter),
            desc(relationshipObservations.sequenceInChapter),
          )
          .limit(Math.max(input.limit * 4, 24));

        const relatedIds = [
          ...new Set(
            relationships.flatMap((relationship) => [
              relationship.subjectEntityId,
              relationship.objectEntityId,
            ]),
          ),
        ];
        const presented = await loadVisibleReaderTopics(
          this.db,
          this.scope,
          { entityIds: relatedIds },
        );
        return {
          status: "ok" as const,
          entityRef: input.entityRef,
          neighbors: relationships.flatMap((relationship) => {
            const subject = presented.bySourceEntityId.get(
              relationship.subjectEntityId,
            );
            const object = presented.bySourceEntityId.get(
              relationship.objectEntityId,
            );
            if (!subject || !object) return [];
            if (subject.entityId === object.entityId) return [];
            const other =
              memberEntityIds.includes(
                relationship.subjectEntityId,
              )
                ? object
                : subject;
            if (
              input.otherHint &&
              !other.name
                .toLocaleLowerCase()
                .includes(input.otherHint.toLocaleLowerCase())
            ) {
              return [];
            }
            return [
              {
                relationshipRef: relationship.relationshipRef,
                subject: {
                  entityRef: subject.entityId,
                  name: subject.sourceName ?? subject.name,
                  kind: subject.kind ?? "unknown",
                },
                predicate: relationship.predicate,
                object: {
                  entityRef: object.entityId,
                  name: object.sourceName ?? object.name,
                  kind: object.kind ?? "unknown",
                },
                text: relationship.text,
                status: relationship.status,
                chapter: relationship.chapter,
              },
            ];
          }).slice(0, input.limit),
        };
      }
    }
  }

  private rememberExposedEntities(
    result: unknown,
    provenance: InvocationProvenance,
  ) {
    if (!result || typeof result !== "object") return;
    const record = result as Record<string, unknown>;
    const remember = (value: unknown) => {
      if (
        value &&
        typeof value === "object" &&
        "entityRef" in value &&
        typeof value.entityRef === "string"
      ) {
        this.exposedEntities.set(value.entityRef, provenance);
      }
    };
    if (Array.isArray(record.candidates)) record.candidates.forEach(remember);
    if (Array.isArray(record.matches)) record.matches.forEach(remember);
    if (Array.isArray(record.neighbors)) {
      for (const neighbor of record.neighbors) {
        if (!neighbor || typeof neighbor !== "object") continue;
        remember((neighbor as Record<string, unknown>).subject);
        remember((neighbor as Record<string, unknown>).object);
      }
    }
  }

  private async recordInvocation(
    name: HistorianToolName,
    normalizedArguments: string,
    result: unknown,
    cacheHit: boolean,
    origin: HistorianInvocationOrigin,
  ) {
    const serializedResult = JSON.stringify(result);
    const resultCount =
      result &&
      typeof result === "object" &&
      ("matches" in result ||
        "neighbors" in result ||
        "facts" in result ||
        "candidates" in result)
        ? (
            ("matches" in result
                ? result.matches
                : "neighbors" in result
                  ? result.neighbors
                  : "facts" in result
                    ? result.facts
                  : result.candidates) as unknown[]
          ).length
        : result &&
            typeof result === "object" &&
            "status" in result &&
            result.status === "ok"
          ? 1
          : 0;
    const argumentsHash = sha256(normalizedArguments);
    const resultHash = sha256(serializedResult);
    if (!this.runId) {
      this.readOnlyInvocationSequence += 1;
      const invocationId =
        `read-only:${this.boundaryChapter}:${this.readOnlyInvocationSequence}`;
      this.readOnlyInvocationSink?.({
        sequence: this.readOnlyInvocationSequence,
        boundaryChapter: this.boundaryChapter,
        toolName: name,
        origin,
        arguments: JSON.parse(normalizedArguments) as unknown,
        result: result ?? null,
        resultCount,
        cacheHit,
        argumentsHash,
        resultHash,
      });
      return { invocationId, argumentsHash, resultHash };
    }
    const [invocation] = await this.db
      .insert(historianToolInvocations)
      .values({
        ingestionRunId: this.runId,
        bookId: this.bookId,
        boundaryChapter: this.boundaryChapter,
        toolName: name,
        origin,
        arguments: JSON.parse(normalizedArguments) as unknown,
        result: result ?? null,
        argumentsHash,
        resultHash,
        resultCount,
        cacheHit,
      })
      .returning({ id: historianToolInvocations.id });
    if (!invocation) throw new Error("HISTORIAN_INVOCATION_AUDIT_FAILED");
    process.stdout.write(
      `${JSON.stringify({
        stage: "historian_tool",
        origin,
        boundaryChapter: this.boundaryChapter,
        tool: name,
        resultCount,
        resultCharacters: serializedResult.length,
        cacheHit,
      })}\n`,
    );
    return {
      invocationId: invocation.id,
      argumentsHash,
      resultHash,
    };
  }
}
