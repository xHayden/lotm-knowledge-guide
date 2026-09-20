import {
  books,
  createDatabase,
  extractionWorkItems,
  getAllReaderTopics,
  getEntityPage,
  getReaderGraph,
  getVisibleReaderEdgeLedger,
  ingestionRuns,
  loadVisibleReaderTopics,
  normalizeReaderTopicKey,
  resolveReaderScope,
  type ReaderEntityPage,
} from "@lotm/db";
import {
  and,
  desc,
  eq,
} from "drizzle-orm";
import type { IngestionConfig } from "../config";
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
