import { describe, expect, it, vi } from "vitest";
import type { IngestionConfig } from "../config";

// 0c3f67a: exact embedding ties are common (two documents with the same title
// and body embed identically), so the semantic-retrieval audit ordered tied
// rows by heap order and its report was not repeatable. Its search now ends
// its order in the document id. The database is a pg-proxy that records each
// statement and answers with no rows; no database and no model are reached.

const statements = vi.hoisted(() => [] as string[]);

vi.mock("@lotm/db", async (importOriginal) => {
  const original = await importOriginal<typeof import("@lotm/db")>();
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return {
    ...original,
    createDatabase: () => ({
      db: drizzle(async (sql) => {
        statements.push(sql.replace(/\s+/gu, " "));
        // The book row, then no search rows.
        return { rows: sql.includes('from "source"."books"') ? [["invented-book-id", 4]] : [] };
      }),
      connection: { end: async () => undefined },
    }),
    loadVisiblePreferredNameRows: async () => [],
  };
});

vi.mock("@lotm/llm", async (importOriginal) => ({
  ...await importOriginal<typeof import("@lotm/llm")>(),
  embedText: async () => Array.from({ length: 8 }, (_, index) => (index === 0 ? 1 : 0)),
}));

const { auditSemanticRetrieval } = await import("./search-retrieval");

describe("semantic retrieval audit order", () => {
  it("breaks distance and chapter ties by document id", async () => {
    statements.length = 0;
    const config = {
      BOOK_SLUG: "invented-book",
      DATABASE_URL: "postgres://127.0.0.1:1/unused",
      OLLAMA_EMBEDDING_DIMENSIONS: 8,
    } as unknown as IngestionConfig;

    const report = await auditSemanticRetrieval(config, { queries: ["an invented query"], limit: 5 });

    expect(report.queries).toEqual([{ query: "an invented query", rows: [] }]);
    const search = statements.filter((statement) => statement.includes('from "knowledge"."search_documents"'));
    expect(search).toHaveLength(1);
    expect(search[0]).toMatch(
      /order by "knowledge"\."search_documents"\."embedding" <=> \$\d+::vector, "knowledge"\."search_documents"\."visible_from_chapter" desc, "knowledge"\."search_documents"\."id" asc limit \$\d+$/u,
    );
  });
});
