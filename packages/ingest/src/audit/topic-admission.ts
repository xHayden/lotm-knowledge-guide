import {
  activeClaimSql,
  books,
  createDatabase,
  createReaderScope,
  documents,
  entityNames,
  getEntityPage,
  loadVisiblePreferredNameRows,
  sourceBlocks,
  type ReaderEntityPage,
  type ReaderScope,
} from "@lotm/db";
import { and, asc, eq, lte } from "drizzle-orm";
import type { IngestionConfig } from "../config";
import { inventoryTypedDesignationCandidates } from "../pipeline/designations";

function normalizeName(value: string) {
  return value.normalize("NFKC").replace(/\s+/gu, " ").trim().toLocaleLowerCase();
}

function hasUppercaseLetter(value: string) {
  return [...value].some(
    (character) =>
      character === character.toLocaleUpperCase() &&
      character !== character.toLocaleLowerCase(),
  );
}

export function genericSparseTopicSeverity(input: {
  sourceName: string;
  claimCount: number;
  claimChapterCount: number;
  relationshipCount: number;
}) {
  if (
    hasUppercaseLetter(input.sourceName) ||
    input.relationshipCount > 0 ||
    input.claimChapterCount > 1
  ) {
    return null;
  }
  if (input.claimCount <= 1) return "high" as const;
  if (input.claimCount <= 2) return "review" as const;
  return null;
}

function distinctClaims(page: ReaderEntityPage) {
  return [
    ...page.observations,
    ...page.structuredDetails,
    ...page.relationships,
    ...page.contextualMentions,
  ].filter(
    (claim, index, claims) =>
      claims.findIndex((candidate) => candidate.id === claim.id) === index,
  );
}

async function mapWithConcurrency<T, R>(
  values: readonly T[],
  concurrency: number,
  operation: (value: T) => Promise<R>,
) {
  const output = new Array<R>(values.length);
  let cursor = 0;
  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, values.length) },
      async () => {
        while (cursor < values.length) {
          const index = cursor;
          cursor += 1;
          output[index] = await operation(values[index] as T);
        }
      },
    ),
  );
  return output;
}

async function loadCanonicalPagesAtScope(
  db: Parameters<typeof loadVisiblePreferredNameRows>[0],
  scope: ReaderScope,
) {
  const rows = await loadVisiblePreferredNameRows(db, scope);
  const loaded = await mapWithConcurrency(rows, 8, (row) =>
    getEntityPage(db, scope, row.slug),
  );
  return [
    ...new Map(
      loaded.flatMap((page) =>
        page ? [[page.topic.entityId, page] as const] : [],
      ),
    ).values(),
  ];
}

/**
 * Diagnostic only. It measures candidate recall and article admission; it does
 * not publish, retract, merge, or hide any topic.
 */
export async function auditTopicAdmission(
  config: IngestionConfig,
  requestedThrough?: number,
  includeAllTopics = false,
) {
  const { db, connection } = createDatabase(config.DATABASE_URL);
  try {
    const [book] = await db
      .select({
        id: books.id,
        publishedThroughChapter: books.publishedThroughChapter,
        readerThroughChapter: books.readerThroughChapter,
      })
      .from(books)
      .where(eq(books.slug, config.BOOK_SLUG))
      .limit(1);
    if (!book) throw new Error("TOPIC_ADMISSION_AUDIT_BOOK_NOT_FOUND");
    const through = Math.min(
      requestedThrough ?? book.readerThroughChapter,
      book.readerThroughChapter,
      book.publishedThroughChapter,
    );
    const scope = createReaderScope({
      bookId: book.id,
      bookSlug: config.BOOK_SLUG,
      requestedChapter: through,
      publishedThroughChapter: book.readerThroughChapter,
    });
    const [blockRows, visibleNameRows] =
      await Promise.all([
        db
          .select({
            id: sourceBlocks.blockId,
            order: sourceBlocks.order,
            kind: sourceBlocks.kind,
            text: sourceBlocks.exactText,
            startCodePoint: sourceBlocks.startCodePoint,
            endCodePoint: sourceBlocks.endCodePoint,
            chapter: documents.canonicalChapter,
          })
          .from(sourceBlocks)
          .innerJoin(
            documents,
            eq(documents.id, sourceBlocks.documentId),
          )
          .where(
            and(
              eq(documents.bookId, book.id),
              lte(documents.canonicalChapter, through),
            ),
          )
          .orderBy(
            asc(documents.canonicalChapter),
            asc(sourceBlocks.order),
          ),
        db
          .select({
            normalizedName: entityNames.normalizedName,
            visibleFromChapter: entityNames.visibleFromChapter,
          })
          .from(entityNames)
          .where(
            and(
              eq(entityNames.bookId, book.id),
              eq(entityNames.publicationState, "published"),
              lte(entityNames.visibleFromChapter, through),
              activeClaimSql("entity_name", entityNames.id),
            ),
          ),
      ]);
    const typedDesignationCandidates =
      inventoryTypedDesignationCandidates(blockRows);
    const designationCoverage = typedDesignationCandidates.map((candidate) => ({
      ...candidate,
      covered: visibleNameRows.some(
        (row) =>
          row.normalizedName === normalizeName(candidate.designation) &&
          row.visibleFromChapter <=
            (candidate.originChapter ?? through),
      ),
    }));

    const pages = await loadCanonicalPagesAtScope(db, scope);
    const firstBoundaryChapters = [
      ...new Set(pages.map((page) => page.topic.firstKnownChapter)),
    ].sort((left, right) => left - right);
    const firstBoundaryPages = new Map<
      string,
      ReaderEntityPage
    >();
    for (const boundaryChapter of firstBoundaryChapters) {
      const boundaryScope = createReaderScope({
        bookId: book.id,
        bookSlug: config.BOOK_SLUG,
        requestedChapter: boundaryChapter,
        publishedThroughChapter: book.readerThroughChapter,
      });
      const boundaryPages = await loadCanonicalPagesAtScope(
        db,
        boundaryScope,
      );
      const expectedIds = new Set(
        pages
          .filter(
            (page) =>
              page.topic.firstKnownChapter === boundaryChapter,
          )
          .map((page) => page.topic.entityId),
      );
      for (const page of boundaryPages) {
        if (expectedIds.has(page.topic.entityId)) {
          firstBoundaryPages.set(page.topic.entityId, page);
        }
      }
    }
    const topicMetrics = pages.flatMap((currentPage) => {
      const page = firstBoundaryPages.get(currentPage.topic.entityId);
      if (!page) return [];
      const claims = distinctClaims(page);
      const claimChapters = [
        ...new Set(claims.map((claim) => claim.chapter)),
      ].sort((left, right) => left - right);
      const sourceName = page.topic.sourceName ?? page.topic.name;
      const lowercaseDesignation = !hasUppercaseLetter(sourceName);
      const relationshipCount = page.relationships.length;
      const genericSparseSeverity = genericSparseTopicSeverity({
        sourceName,
        claimCount: claims.length,
        claimChapterCount: claimChapters.length,
        relationshipCount,
      });
      return {
        entityId: page.topic.entityId,
        name: page.topic.name,
        sourceName,
        kind: page.topic.kind,
        firstKnownChapter: page.topic.firstKnownChapter,
        auditBoundary: page.topic.firstKnownChapter,
        claimCount: claims.length,
        claimChapters,
        relationshipCount,
        lowercaseDesignation,
        genericSparseSeverity,
      };
    });
    return {
      through,
      totals: {
        canonicalTopics: pages.length,
        typedDesignationCandidates: designationCoverage.length,
        coveredTypedDesignations: designationCoverage.filter(
          (candidate) => candidate.covered,
        ).length,
        missingTypedDesignations: designationCoverage.filter(
          (candidate) => !candidate.covered,
        ).length,
        highRiskGenericSparseTopics: topicMetrics.filter(
          (topic) => topic.genericSparseSeverity === "high",
        ).length,
        reviewGenericSparseTopics: topicMetrics.filter(
          (topic) => topic.genericSparseSeverity === "review",
        ).length,
        missingFirstBoundaryTopics:
          pages.length - topicMetrics.length,
      },
      missingTypedDesignations: designationCoverage.filter(
        (candidate) => !candidate.covered,
      ),
      genericSparseTopics: topicMetrics.filter(
        (topic) => topic.genericSparseSeverity !== null,
      ),
      ...(includeAllTopics ? { topics: topicMetrics } : {}),
    };
  } finally {
    await connection.end();
  }
}
