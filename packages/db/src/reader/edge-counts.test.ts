import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it } from "vitest";
import type { Database } from "../client";
import { getVisibleReaderEdgeEndpointCounts } from "./repository";
import { createReaderScope } from "./scope";

const scope = createReaderScope({
  bookId: "book-id",
  bookSlug: "test-book",
  requestedChapter: 290,
  publishedThroughChapter: 300,
});

// Ranking and index visibility used to read the ledger's earliest 1,500 rows.
// At run f's rate (284 edges by Chapter 8) that cap binds around Chapter 40;
// past it a page connected only in later chapters scored as unconnected, and a
// truncated ledger switched off every degree-based hide. The counts query has
// no row cap, so every visible edge reaches the degree.
describe("visible edge endpoint counts", () => {
  function fixture(relationshipPairs: number) {
    const queries: string[] = [];
    const db = drizzle(async (sql) => {
      queries.push(sql);
      if (sql.includes('from "knowledge"."relationship_observations"')) {
        return {
          rows: Array.from({ length: relationshipPairs }, (_, index) => [
            `subject-${index}`,
            `object-${index}`,
            2,
          ]),
        };
      }
      if (sql.includes('from "knowledge"."structured_observations"')) {
        return { rows: [["subject-0", "place", 3]] };
      }
      throw new Error(`Unexpected edge query: ${sql}`);
    }) as unknown as Database;
    return { db, queries };
  }

  it("returns every endpoint pair past the ledger's row cap, with counts", async () => {
    const { db, queries } = fixture(2_000);
    const counts = await getVisibleReaderEdgeEndpointCounts(db, scope);

    expect(counts).toHaveLength(2_001);
    expect(counts.at(-2)).toEqual({
      sourceEntityId: "subject-1999",
      targetEntityId: "object-1999",
      count: 2,
    });
    expect(counts.at(-1)).toEqual({
      sourceEntityId: "subject-0",
      targetEntityId: "place",
      count: 3,
    });
    for (const sql of queries) {
      expect(sql).toContain("group by");
      // Drizzle renders `.limit(n)` as a bound parameter; the only literal
      // `limit 1` is the latest-adjudication subquery.
      expect(sql).not.toMatch(/\blimit \$\d+/);
      expect(sql).toContain('"visible_from_chapter" <= $');
      expect(sql).toContain('"publication_state" = $');
    }
  });
});
