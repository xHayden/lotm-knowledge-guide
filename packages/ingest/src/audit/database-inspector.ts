import {
  books,
  createDatabase,
  documents,
  extractionWorkItems,
  getAllReaderTopics,
  getEntityPage,
  getReaderGraph,
  getVisibleReaderEdgeLedger,
  ingestionRuns,
  loadVisibleReaderTopics,
  normalizeReaderTopicKey,
  resolveReaderPageSourceName,
  resolveReaderScope,
  reviewedIdentityDistinctions,
  reviewedIdentityDuplicates,
  reviewedIdentityOccurrences,
  sourceBlocks,
  type Database,
  type ReaderEntityPage,
  type ReaderScope,
} from "@lotm/db";
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  lte,
  or,
  type SQL,
} from "drizzle-orm";
import type { IngestionConfig } from "../config";
import { sha256 } from "../lib/hash";
import { loadChapterClaims, type ClaimViewStatus } from "./claims-view";
import {
  loadAuditSchema,
  notPresentInSchema,
  reviewedIdentitySourceStorage,
  tableAvailability,
  type AuditSchema,
} from "./schema-probe";
import {
  reviewedIdentityInspectedSourceSet,
  reviewedIdentityInspectedSourceSetJoin,
  reviewedIdentityOccurrenceColumns,
  reviewedIdentityShownSourceSet,
  reviewedIdentityShownSourceSetJoin,
  type ReviewedIdentityOccurrenceRow,
} from "../pipeline/identity-context-data";
import { auditEntityResolution } from "./entity-resolution";

function edgeKey(
  source: string,
  target: string,
  predicate: string,
) {
  return `${source}\0${target}\0${predicate}`;
}

function objectRecord(value: unknown) {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

const identityHistoryDisplayLimit = 100;
type IdentityOccurrence = Omit<ReviewedIdentityOccurrenceRow, "sourceBlockText">;
type IdentityDistinction = typeof reviewedIdentityDistinctions.$inferSelect;
type IdentityDuplicate = typeof reviewedIdentityDuplicates.$inferSelect;
type SourceIntegrity = { valid: boolean; gaps: string[] };

export function reviewedIdentitySourceIntegrity(input: {
  occurrence: IdentityOccurrence;
  boundaryChapter: number;
  document?: { canonicalChapter: number | null; contentHash: string };
  block?: { documentId: string; textHash: string; exactText: string };
  run?: { chapter: number | null; state: string };
}): SourceIntegrity {
  const { occurrence: row, boundaryChapter, document, block, run } = input;
  const gaps = [
    ...(!document || document.canonicalChapter === null || row.visibleFromChapter > boundaryChapter ||
      document.canonicalChapter > boundaryChapter ||
      document.canonicalChapter !== row.visibleFromChapter ||
      document.contentHash !== row.sourceContentHash ? ["document_boundary_or_hash_mismatch"] : []),
    ...(!block || block.documentId !== row.sourceDocumentId ||
      block.textHash !== row.sourceBlockTextHash ||
      sha256(row.exactText) !== row.exactTextHash ||
      !block.exactText.includes(row.exactText)
      ? ["source_block_binding_or_hash_mismatch"] : []),
    ...(!run || run.chapter === null || run.chapter > boundaryChapter ||
      run.chapter !== row.visibleFromChapter ||
      run.state !== "succeeded" ? ["ingestion_run_boundary_or_state_mismatch"] : []),
  ];
  return { valid: gaps.length === 0, gaps };
}

/** Stored source text is shown only when its chapter, book, run and hashes agree. */
export function projectReviewedIdentityHistory(input: {
  rawEntityId: string;
  boundaryChapter: number;
  occurrences: readonly IdentityOccurrence[];
  originOccurrences: readonly IdentityOccurrence[];
  distinctions: readonly IdentityDistinction[];
  /** Reviewed duplicate-prior pairs touching the entity (batched windows arm). */
  duplicates?: readonly IdentityDuplicate[];
  sourceIntegrityByOccurrenceId: ReadonlyMap<string, SourceIntegrity>;
}) {
  const occurrenceRows = input.occurrences.slice(0, identityHistoryDisplayLimit);
  const distinctionRows = input.distinctions.slice(0, identityHistoryDisplayLimit);
  const duplicates = input.duplicates ?? [];
  const duplicateRows = duplicates.slice(0, identityHistoryDisplayLimit);
  const occurrenceById = new Map(input.occurrences.concat(input.originOccurrences)
    .map((row) => [row.id, row]));
  const integrity = (id: string) => input.sourceIntegrityByOccurrenceId.get(id) ??
    { valid: false, gaps: ["origin_occurrence_unavailable_at_boundary"] };
  const distinctionIntegrity = (row: IdentityDistinction) => {
    const origin = occurrenceById.get(row.originOccurrenceId);
    const originIntegrity = integrity(row.originOccurrenceId);
    const gaps = [...originIntegrity.gaps,
      ...(!origin || origin.bookId !== row.bookId ||
        origin.ingestionRunId !== row.ingestionRunId ||
        origin.visibleFromChapter !== row.visibleFromChapter ||
        origin.entityId !== row.subjectEntityId
        ? ["distinction_origin_binding_mismatch"] : [])];
    return { valid: gaps.length === 0, gaps };
  };
  const duplicateIntegrity = (row: IdentityDuplicate) => {
    const origin = occurrenceById.get(row.originOccurrenceId);
    const gaps = [...integrity(row.originOccurrenceId).gaps,
      ...(!origin || origin.bookId !== row.bookId ||
        origin.ingestionRunId !== row.ingestionRunId ||
        origin.visibleFromChapter !== row.visibleFromChapter ||
        origin.entityId !== row.keptEntityId
        ? ["duplicate_origin_binding_mismatch"] : [])];
    return { valid: gaps.length === 0, gaps };
  };
  const displayTruncated = input.occurrences.length > identityHistoryDisplayLimit ||
    input.distinctions.length > identityHistoryDisplayLimit ||
    duplicates.length > identityHistoryDisplayLimit;
  const sourceOrReceiptGaps = occurrenceRows.some((row) => !integrity(row.id).valid) ||
    distinctionRows.some((row) => !distinctionIntegrity(row).valid ||
      (row.candidateBinding.priorTarget !== null && row.priorCandidateProvenance === null)) ||
    duplicateRows.some((row) => !duplicateIntegrity(row).valid);
  return {
    rawEntityId: input.rawEntityId,
    boundaryChapter: input.boundaryChapter,
    coverage: {
      occurrenceCountShown: occurrenceRows.length,
      distinctionCountShown: distinctionRows.length,
      occurrencesTruncated: input.occurrences.length > identityHistoryDisplayLimit,
      distinctionsTruncated: input.distinctions.length > identityHistoryDisplayLimit,
      duplicateCountShown: duplicateRows.length,
      duplicatesTruncated: duplicates.length > identityHistoryDisplayLimit,
      displayTruncated,
      sourceOrReceiptGaps,
      incomplete: displayTruncated || sourceOrReceiptGaps || occurrenceRows.length === 0,
      emptyOccurrenceHistory: occurrenceRows.length === 0 ? "legacy_or_unrecorded_unknown" : null,
      comparisons: "stored_different_objects_and_reviewed_duplicates_only",
      occurrenceToClaimLineage: "not_recorded",
    },
    occurrences: occurrenceRows.map((row) => {
      const status = integrity(row.id);
      return { ...row, sourceIntegrity: status,
        ...(!status.valid ? { occurrenceText: null, exactText: null, designation: null,
          reviewedMeaning: null } : {}) };
    }),
    distinctions: distinctionRows.map((row) => {
      const origin = occurrenceById.get(row.originOccurrenceId);
      const status = distinctionIntegrity(row);
      return { ...row, sourceIntegrity: status,
        originOccurrenceVisibleFromChapter: origin?.visibleFromChapter ?? null,
        priorCandidateProvenanceCoverage: row.candidateBinding.priorTarget === null
          ? "not_applicable" : row.priorCandidateProvenance === null
            ? "legacy_or_unrecorded" : "recorded",
        ...(!status.valid ? { candidateMeaning: null, rationale: null,
          candidateBinding: { ...row.candidateBinding, judgmentContext: undefined } } : {}) };
    }),
    duplicates: duplicateRows.map((row) => {
      const status = duplicateIntegrity(row);
      return { ...row, sourceIntegrity: status,
        ...(!status.valid ? { currentMeaning: null, keptCandidateMeaning: null,
          otherCandidateMeaning: null, rationale: null } : {}) };
    }),
  };
}

/** Occurrence columns of a database without shared source sets: both lists are per-row copies. */
function perRowOccurrenceColumns() {
  const { shownSourcesHash: _shown, inspectedSourcesHash: _inspected, ...columns } =
    getTableColumns(reviewedIdentityOccurrences);
  return columns;
}

async function selectIdentityOccurrences(db: Database, storage: "source_sets" | "per_row_copies",
  where: SQL | undefined, limit?: number): Promise<IdentityOccurrence[]> {
  const order = [asc(reviewedIdentityOccurrences.visibleFromChapter),
    asc(reviewedIdentityOccurrences.startCodePoint), asc(reviewedIdentityOccurrences.id)];
  if (storage === "per_row_copies") {
    const query = db.select(perRowOccurrenceColumns()).from(reviewedIdentityOccurrences)
      .where(where).orderBy(...order);
    // Before migration 40 both list columns were NOT NULL per-row copies.
    return (await (limit === undefined ? query : query.limit(limit))) as IdentityOccurrence[];
  }
  const query = db.select(reviewedIdentityOccurrenceColumns()).from(reviewedIdentityOccurrences)
    .leftJoin(reviewedIdentityShownSourceSet, reviewedIdentityShownSourceSetJoin)
    .leftJoin(reviewedIdentityInspectedSourceSet, reviewedIdentityInspectedSourceSetJoin)
    .where(where).orderBy(...order);
  return limit === undefined ? query : query.limit(limit);
}

/**
 * Sections whose tables a run database lacks are reported, never failed: a
 * database created before migration 40 is read through its per-row source
 * lists, one without reviewed duplicates shows none.
 */
export async function loadReviewedIdentityHistory(db: Database, scope: ReaderScope, rawEntityId: string,
  schema?: AuditSchema) {
  const available = schema ?? await loadAuditSchema(db);
  const sources = reviewedIdentitySourceStorage(available);
  const distinctionTable = tableAvailability(available, reviewedIdentityDistinctions);
  if (sources.storage === null || !distinctionTable.available) {
    return { rawEntityId, boundaryChapter: scope.chapter, status: notPresentInSchema,
      missing: [...sources.missing, ...distinctionTable.missing] };
  }
  const duplicateTable = tableAvailability(available, reviewedIdentityDuplicates);
  const schemaNotes = {
    ...(sources.storage === "per_row_copies"
      ? { "knowledge.reviewed_identity_source_sets": `${notPresentInSchema}; per-row source lists read` } : {}),
    ...(!duplicateTable.available ? { [duplicateTable.relation]: notPresentInSchema } : {}),
  };
  const [occurrences, distinctions, duplicates] = await Promise.all([
    selectIdentityOccurrences(db, sources.storage, and(
      eq(reviewedIdentityOccurrences.bookId, scope.bookId),
      eq(reviewedIdentityOccurrences.entityId, rawEntityId),
      lte(reviewedIdentityOccurrences.visibleFromChapter, scope.chapter),
    ), identityHistoryDisplayLimit + 1),
    db.select().from(reviewedIdentityDistinctions).where(and(
      eq(reviewedIdentityDistinctions.bookId, scope.bookId),
      lte(reviewedIdentityDistinctions.visibleFromChapter, scope.chapter),
      or(eq(reviewedIdentityDistinctions.leftEntityId, rawEntityId),
        eq(reviewedIdentityDistinctions.rightEntityId, rawEntityId)),
    )).orderBy(asc(reviewedIdentityDistinctions.visibleFromChapter),
      asc(reviewedIdentityDistinctions.comparisonIndex), asc(reviewedIdentityDistinctions.id))
      .limit(identityHistoryDisplayLimit + 1),
    duplicateTable.available ? db.select().from(reviewedIdentityDuplicates).where(and(
      eq(reviewedIdentityDuplicates.bookId, scope.bookId),
      lte(reviewedIdentityDuplicates.visibleFromChapter, scope.chapter),
      or(eq(reviewedIdentityDuplicates.leftEntityId, rawEntityId),
        eq(reviewedIdentityDuplicates.rightEntityId, rawEntityId)),
    )).orderBy(asc(reviewedIdentityDuplicates.visibleFromChapter), asc(reviewedIdentityDuplicates.id))
      .limit(identityHistoryDisplayLimit + 1) : [],
  ]);
  const originIds = [...distinctions.slice(0, identityHistoryDisplayLimit),
    ...duplicates.slice(0, identityHistoryDisplayLimit)].map((row) => row.originOccurrenceId);
  const missingOriginIds = originIds.filter((id) => !occurrences.some((row) => row.id === id));
  const origins = missingOriginIds.length ? await selectIdentityOccurrences(db, sources.storage, and(
    eq(reviewedIdentityOccurrences.bookId, scope.bookId),
    lte(reviewedIdentityOccurrences.visibleFromChapter, scope.chapter),
    inArray(reviewedIdentityOccurrences.id, missingOriginIds),
  )) : [];
  const allOccurrences = [...occurrences, ...origins];
  const documentIds = [...new Set(allOccurrences.map((row) => row.sourceDocumentId))];
  const blockIds = [...new Set(allOccurrences.map((row) => row.sourceBlockId))];
  const runIds = [...new Set(allOccurrences.map((row) => row.ingestionRunId))];
  const [documentRows, blockRows, runRows] = await Promise.all([
    documentIds.length ? db.select({ id: documents.id, canonicalChapter: documents.canonicalChapter,
      contentHash: documents.contentHash }).from(documents).where(and(eq(documents.bookId, scope.bookId),
      lte(documents.canonicalChapter, scope.chapter), inArray(documents.id, documentIds))) : [],
    blockIds.length ? db.select({ id: sourceBlocks.id, documentId: sourceBlocks.documentId,
      textHash: sourceBlocks.textHash, exactText: sourceBlocks.exactText }).from(sourceBlocks)
      .innerJoin(documents, eq(documents.id, sourceBlocks.documentId)).where(and(
        eq(documents.bookId, scope.bookId), lte(documents.canonicalChapter, scope.chapter),
        inArray(sourceBlocks.id, blockIds))) : [],
    runIds.length ? db.select({ id: ingestionRuns.id, chapter: ingestionRuns.chapter,
      state: ingestionRuns.state }).from(ingestionRuns).where(and(eq(ingestionRuns.bookId, scope.bookId),
      lte(ingestionRuns.chapter, scope.chapter), inArray(ingestionRuns.id, runIds))) : [],
  ]);
  const documentById = new Map(documentRows.map((row) => [row.id, row]));
  const blockById = new Map(blockRows.map((row) => [row.id, row]));
  const runById = new Map(runRows.map((row) => [row.id, row]));
  const sourceIntegrityByOccurrenceId = new Map(allOccurrences.map((row): [string, SourceIntegrity] =>
    [row.id, reviewedIdentitySourceIntegrity({ occurrence: row, boundaryChapter: scope.chapter,
      document: documentById.get(row.sourceDocumentId), block: blockById.get(row.sourceBlockId),
      run: runById.get(row.ingestionRunId) })]));
  const history = projectReviewedIdentityHistory({ rawEntityId, boundaryChapter: scope.chapter,
    occurrences, originOccurrences: origins, distinctions, duplicates, sourceIntegrityByOccurrenceId });
  return Object.keys(schemaNotes).length ? { ...history, schema: schemaNotes } : history;
}

/** Project the already chapter-gated reader page; never re-judge its claims. */
export function projectEntityPageAudit(
  page: ReaderEntityPage | null | undefined,
  includeDetails = false,
) {
  if (page === undefined || page === null) return page;
  return {
    topic: page.topic,
    aliases: page.aliases,
    relationships: page.relationships,
    structuredConnections: page.structuredConnections,
    contextualMentions: page.contextualMentions,
    ...(includeDetails ? {
      chapter: page.chapter,
      overviewStatus: page.overviewStatus,
      summary: page.summary,
      summaryChapter: page.summaryChapter,
      summaryHistory: page.summaryHistory,
      observations: page.observations,
      structuredDetails: page.structuredDetails,
      chapterUpdates: page.chapterUpdates,
    } : {}),
  };
}

/**
 * Read-only, agent-facing corpus inspection. This deliberately shares reader
 * repository functions rather than recreating page rules in shell SQL.
 * Nothing here is called by ingestion, publication, or repair.
 */
export async function inspectCorpusDatabase(
  config: IngestionConfig,
  options: {
    chapter?: number;
    entitySlug?: string;
    includeDetails?: boolean;
    /** Chapter claim listing only (`--claims`), optionally filtered by status. */
    claims?: { statuses?: readonly ClaimViewStatus[] };
  } = {},
) {
  const { db, connection } = createDatabase(config.DATABASE_URL);
  try {
    const [book] = await db
      .select({
        id: books.id,
        readerThroughChapter: books.readerThroughChapter,
      })
      .from(books)
      .where(eq(books.slug, config.BOOK_SLUG))
      .limit(1);
    if (!book) throw new Error("DATABASE_AUDIT_BOOK_UNAVAILABLE");
    const requestedChapter =
      options.chapter ?? book.readerThroughChapter;
    const scope = await resolveReaderScope(
      db,
      config.BOOK_SLUG,
      requestedChapter,
    );
    if (!scope) throw new Error("DATABASE_AUDIT_READER_UNAVAILABLE");
    if (options.claims) {
      return {
        chapter: scope.chapter,
        readerThroughChapter: scope.publishedThroughChapter,
        claims: await loadChapterClaims(db, scope, {
          statuses: options.claims.statuses,
          entitySlug: options.entitySlug,
        }),
      };
    }

    const [edgeLedger, graph, topics, resolution, identityReviewRows] =
      await Promise.all([
        getVisibleReaderEdgeLedger(db, scope, {
          edgeLimit: 1_000_000,
        }),
        getReaderGraph(db, scope, { edgeLimit: 1_000_000 }),
        getAllReaderTopics(db, scope),
        auditEntityResolution(config, {
          chapter: scope.chapter,
          includeDetails: true,
          batchedIdentity: false,
        }),
        db
          .select({
            runId: ingestionRuns.id,
            state: extractionWorkItems.state,
            candidateCount: extractionWorkItems.candidateCount,
            acceptedCount: extractionWorkItems.acceptedCount,
            auditPayload: extractionWorkItems.auditPayload,
            createdAt: ingestionRuns.createdAt,
          })
          .from(extractionWorkItems)
          .innerJoin(
            ingestionRuns,
            eq(ingestionRuns.id, extractionWorkItems.ingestionRunId),
          )
          .where(
            and(
              eq(extractionWorkItems.bookId, scope.bookId),
              eq(extractionWorkItems.chapter, scope.chapter),
              eq(
                extractionWorkItems.protocol,
                "semantic_validation",
              ),
              eq(ingestionRuns.stage, "extract"),
            ),
          )
          .orderBy(desc(ingestionRuns.createdAt))
          .limit(1),
      ]);
    const typedRows = edgeLedger.rows;
    const identityReviewRow = identityReviewRows[0];
    const identityReviewPayload = objectRecord(
      objectRecord(identityReviewRow?.auditPayload)?.identityReview,
    );

    const endpointIds = [
      ...new Set(
        typedRows.flatMap((row) => [
          row.sourceEntityId,
          row.targetEntityId,
        ]),
      ),
    ];
    const presentedEndpoints = await loadVisibleReaderTopics(
      db,
      scope,
      { entityIds: endpointIds },
    );
    const graphKeys = new Set(
      graph.edges.map((edge) =>
        edgeKey(edge.source, edge.target, edge.predicate),
      ),
    );
    const expectedTypedEdges = typedRows.flatMap((row) => {
      const source =
        presentedEndpoints.identity.canonicalEntityId(
          row.sourceEntityId,
        );
      const target =
        presentedEndpoints.identity.canonicalEntityId(
          row.targetEntityId,
        );
      if (
        source === target ||
        !presentedEndpoints.bySourceEntityId.has(
          row.sourceEntityId,
        ) ||
        !presentedEndpoints.bySourceEntityId.has(
          row.targetEntityId,
        )
      ) {
        return [];
      }
      return [{
        ...row,
        source,
        target,
        graphKey: edgeKey(source, target, row.predicate),
      }];
    });
    const missingTypedEdges = expectedTypedEdges.filter(
      (row) => !graphKeys.has(row.graphKey),
    );

    const topicsByTitle = new Map<string, typeof topics>();
    for (const topic of topics) {
      const key = normalizeReaderTopicKey(topic.name);
      const values = topicsByTitle.get(key) ?? [];
      values.push(topic);
      topicsByTitle.set(key, values);
    }
    const duplicateTitles = [...topicsByTitle.values()]
      .filter((values) => values.length > 1)
      .map((values) => ({
        title: values[0]?.name ?? "",
        topics: values,
      }));

    const resolutionChapter = resolution.chapters[0];
    const newWithCurrentCandidate =
      resolutionChapter?.details.filter(
        (detail) =>
          detail.decision === "new" &&
          detail.candidates?.some(
            (candidate) =>
              candidate.source === "current_chapter" &&
              (candidate.exactMatch || candidate.lexicalMatch),
          ),
      ) ?? [];
    const newWithExactCurrentCandidate =
      newWithCurrentCandidate.filter((detail) =>
        detail.candidates?.some(
          (candidate) =>
            candidate.source === "current_chapter" &&
            candidate.exactMatch,
        ),
      );
    const entityPage = options.entitySlug
      ? await getEntityPage(db, scope, options.entitySlug)
      : undefined;
    const sourceName = options.includeDetails && options.entitySlug && entityPage
      ? await resolveReaderPageSourceName(db, scope, options.entitySlug)
      : null;
    if (options.includeDetails && options.entitySlug && entityPage && !sourceName)
      throw new Error("DATABASE_AUDIT_SELECTED_SOURCE_NAME_UNAVAILABLE");
    const reviewedIdentityHistory = sourceName
      ? await loadReviewedIdentityHistory(db, scope, sourceName.entityId)
      : null;

    return {
      chapter: scope.chapter,
      readerThroughChapter: scope.publishedThroughChapter,
      counts: {
        readerTopics: topics.length,
        duplicateReaderTitles: duplicateTitles.length,
        typedEdges: typedRows.length,
        relationshipEdges: typedRows.filter(
          (row) => row.sourceKind === "relationship",
        ).length,
        structuredDetailEdges: typedRows.filter(
          (row) => row.sourceKind === "structured_detail",
        ).length,
        visibleTypedEdges: expectedTypedEdges.length,
        typedEdgesMissingFromGraph: missingTypedEdges.length,
        graphEdges: graph.edges.length,
        resolutionReferents:
          resolutionChapter?.referents ?? 0,
        newDespiteExactCurrentCandidate:
          newWithExactCurrentCandidate.length,
        newDespiteLexicalCurrentCandidate:
          newWithCurrentCandidate.length,
      },
      duplicateTitles:
        options.includeDetails ? duplicateTitles : undefined,
      missingTypedEdges:
        options.includeDetails ? missingTypedEdges : undefined,
      newWithCurrentCandidate:
        options.includeDetails
          ? newWithCurrentCandidate
          : undefined,
      entity: projectEntityPageAudit(entityPage, options.includeDetails),
      ...(reviewedIdentityHistory ? { reviewedIdentityHistory } : {}),
      chapterIdentityReview:
        options.includeDetails && identityReviewRow
          ? {
              runId: identityReviewRow.runId,
              state: identityReviewRow.state,
              candidateCount: identityReviewRow.candidateCount,
              acceptedCount: identityReviewRow.acceptedCount,
              ...identityReviewPayload,
            }
          : options.includeDetails
            ? null
            : undefined,
    };
  } finally {
    await connection.end();
  }
}
