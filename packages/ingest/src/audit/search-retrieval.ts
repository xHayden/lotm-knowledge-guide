import {
  activeClaimSql,
  books,
  createReaderScope,
  createDatabase,
  formatReaderEmbeddingQuery,
  loadVisiblePreferredNameRows,
  searchDocuments,
} from "@lotm/db";
import { embedText } from "@lotm/llm";
import { and, asc, desc, eq, lte, sql } from "drizzle-orm";
import type { IngestionConfig } from "../config";

const defaultQueries = [
  "older brother",
  "currency gas",
  "landlord water",
];

async function embedQuery(config: IngestionConfig, query: string) {
  const embedding = await embedText(
    config,
    formatReaderEmbeddingQuery(query),
    { operation: "audit_search_embedding" },
  );
  if (embedding?.length !== config.OLLAMA_EMBEDDING_DIMENSIONS) {
    throw new Error("SEARCH_AUDIT_EMBEDDING_DIMENSION_MISMATCH");
  }
  return embedding;
}

export async function auditSemanticRetrieval(
  config: IngestionConfig,
  options: {
    chapter?: number;
    queries?: string[];
    limit?: number;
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
    if (!book) throw new Error("SEARCH_AUDIT_BOOK_NOT_FOUND");
    const chapter = Math.min(
      options.chapter ?? book.readerThroughChapter,
      book.readerThroughChapter,
    );
    const queries =
      options.queries?.filter(Boolean) ?? defaultQueries;
    const limit = Math.max(1, Math.min(options.limit ?? 12, 50));
    const report = [];
    const selectedNames = new Map(
      (
        await loadVisiblePreferredNameRows(
          db,
          createReaderScope({
            bookId: book.id,
            bookSlug: config.BOOK_SLUG,
            requestedChapter: chapter,
            publishedThroughChapter: book.readerThroughChapter,
          }),
        )
      ).map((topic) => [topic.entityId, topic.name]),
    );

    for (const query of queries) {
      const embedding = await embedQuery(config, query);
      const rows = await db
        .select({
          entityId: searchDocuments.entityId,
          documentKind: searchDocuments.documentKind,
          chapter: searchDocuments.visibleFromChapter,
          body: searchDocuments.body,
          distance: sql<number>`${searchDocuments.embedding} <=> ${JSON.stringify(embedding)}::vector`,
        })
        .from(searchDocuments)
        .where(
          and(
            eq(searchDocuments.bookId, book.id),
            eq(searchDocuments.publicationState, "published"),
            lte(searchDocuments.visibleFromChapter, chapter),
            activeClaimSql(
              sql`${searchDocuments.sourceClaimKind}`,
              searchDocuments.sourceClaimId,
            ),
            sql`${searchDocuments.embedding} is not null`,
            sql`${searchDocuments.documentKind} <> 'entity_name'`,
          ),
        )
        .orderBy(
          sql`${searchDocuments.embedding} <=> ${JSON.stringify(embedding)}::vector`,
          desc(searchDocuments.visibleFromChapter),
          // Exact embedding ties are common; the id makes the report repeatable.
          asc(searchDocuments.id),
        )
        .limit(limit);
      report.push({
        query,
        rows: rows.map((row) => ({
          ...row,
          name: row.entityId
            ? selectedNames.get(row.entityId) ?? null
            : null,
        })),
      });
    }
    return { chapter, queries: report };
  } finally {
    await connection.end();
  }
}
