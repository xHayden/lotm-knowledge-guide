import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it } from "vitest";
import type { Database } from "../client";
import {
  getAllReaderTopics,
  getEntityPage,
  getEntityPageForEntity,
  getVisibleReaderEdgeEndpointCounts,
  getVisibleReaderEdgeLedger,
  searchReaderKnowledge,
} from "./repository";
import { createReaderScope } from "./scope";

const chapter = 7;
const scope = createReaderScope({
  bookId: "book-id",
  bookSlug: "test-book",
  requestedChapter: chapter,
  publishedThroughChapter: 300,
});

// Tables whose rows carry the chapter a reader may first see them in.
const chapterStamped = new Set([
  "search_documents",
  "entity_names",
  "observations",
  "relationship_observations",
  "structured_observations",
  "entity_kind_assignments",
]);

/**
 * Chapter-stamped tables a statement reads without bounding them by the
 * reader's chapter: `<table or alias>.visible_from_chapter <= $n` where the
 * n-th parameter is the reader chapter. Mechanical text inspection only.
 */
function unboundedReads(sql: string, params: readonly unknown[]) {
  const missing: string[] = [];
  const reads = sql.matchAll(
    /(?:from|join) "knowledge"\."(\w+)"(?: (?!where\b|inner\b|left\b|on\b|order\b|group\b|limit\b)(\w+))?/g,
  );
  for (const [, table, alias] of reads) {
    if (!table || !chapterStamped.has(table)) continue;
    const reference = alias ? `${alias}\\.` : `"knowledge"\\."${table}"\\."`;
    const bound = new RegExp(`${reference}"?visible_from_chapter"? <= \\$(\\d+)`, "g");
    if (![...sql.matchAll(bound)].some((match) => params[Number(match[1]) - 1] === chapter)) {
      missing.push(table);
    }
  }
  return missing;
}

function recordingDatabase(respond: (sql: string) => unknown[][] = () => []) {
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const db = drizzle(async (sql, params) => {
    statements.push({ sql, params });
    return { rows: respond(sql) };
  }) as unknown as Database;
  return { db, statements };
}

// eb3cb60 removed a search pre-check that read every published designation
// matching the query, at any chapter, and returned an empty list when only
// later-chapter names matched. Every other query went on to retrieval, so
// the empty list told a reader which names exist later. The class: a reader
// read must not consult rows past the reader's chapter, even to decide what
// to return.
describe("reader reads are bounded by the reader's chapter", () => {
  it("search consults only rows visible at the reader's chapter", async () => {
    const { db, statements } = recordingDatabase((sql) =>
      sql.includes("ts_rank_cd") ? [["doc-1", "entity-1", "Body text", 3, 0.5]] : [],
    );
    await searchReaderKnowledge(db, scope, {
      query: "Zzlater Alias",
      limit: 8,
      embedding: Array.from({ length: 1024 }, () => 0.01),
    });
    expect(statements.length).toBeGreaterThanOrEqual(3);
    for (const statement of statements) {
      expect(unboundedReads(statement.sql, statement.params)).toEqual([]);
    }
  });

  it("the edge, topic and article reads consult only rows visible at the reader's chapter", async () => {
    const { db, statements } = recordingDatabase();
    await getVisibleReaderEdgeEndpointCounts(db, scope);
    await getVisibleReaderEdgeLedger(db, scope);
    await getAllReaderTopics(db, scope);
    await getEntityPageForEntity(db, scope, "entity-1");
    await getEntityPage(db, scope, "zzlater-alias");
    expect(statements.length).toBeGreaterThan(0);
    for (const statement of statements) {
      expect(unboundedReads(statement.sql, statement.params)).toEqual([]);
    }
  });

  it("detects an unbounded read (the removed pre-check's shape)", () => {
    expect(unboundedReads(
      'select "knowledge"."entity_names"."visible_from_chapter" from "knowledge"."entity_names" where ("knowledge"."entity_names"."book_id" = $1 and "knowledge"."entity_names"."normalized_name" = $2)',
      ["book-id", "zzlater alias"],
    )).toEqual(["entity_names"]);
    expect(unboundedReads(
      'select 1 from "knowledge"."observations" o where o.visible_from_chapter <= $1',
      [chapter + 1],
    )).toEqual(["observations"]);
  });
});
