import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it } from "vitest";
import type { Database } from "../client";
import * as schema from "../schema";
import {
  loadReviewedIdentityDuplicatePairs,
  resolveReaderIdentityIndex,
  type ReaderIdentityIndex,
} from "./identity";
import { loadReaderPageClaimMaterial } from "./page-claims";
import { resolveReaderPageHeads, type ReaderPageHead } from "./page-heads";
import {
  getAllReaderTopics,
  getEntityPage,
  getEntityPageForEntity,
  getEntityPageSummary,
  getMentionedReaderTopics,
  getReaderGraph,
  getReaderImageAsset,
  getReaderImages,
  getReaderPagesWithContent,
  getVisibleReaderEdgeEndpointCounts,
  getVisibleReaderEdgeLedger,
  resolveReaderPageSourceName,
  searchReaderKnowledge,
} from "./repository";
import { createReaderScope } from "./scope";
import { loadReaderSearchPages } from "./search-pages";
import { loadEntityDesignationNames, loadVisibleReaderTopics } from "./topics";

const chapter = 7;
const scope = createReaderScope({
  bookId: "book-id",
  bookSlug: "test-book",
  requestedChapter: chapter,
  publishedThroughChapter: 300,
});

// Tables whose rows carry the chapter a reader may first see them in: every
// knowledge table with a visible_from_chapter column, read from the schema.
const chapterStamped = new Set(
  Object.values(schema as Record<string, unknown>)
    .filter((value): value is PgTable => value instanceof PgTable)
    .map((table) => getTableConfig(table))
    .filter((config) => config.schema === "knowledge" && config.columns.some((column) => column.name === "visible_from_chapter"))
    .map((config) => config.name),
);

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

  it("search result pages consult only rows visible at the reader's chapter", async () => {
    // One slug that resolves to a name heading a page, so every batched read runs.
    const { db, statements } = recordingDatabase((sql) =>
      sql.includes('"normalized_name"')
        ? [["name-1", "entity-1", "zzlater alias", "Zzlater Alias", "zzlater-alias", 3, "name", false, 1, 0, "person"]]
        : sql.includes('"reader"."artifact_slugs"."slug" in')
          ? [["entity-1", "zzlater-alias", "Zzlater Alias", 3, "person", "name-1", null]]
          : [],
    );
    await loadReaderSearchPages(db, scope, ["zzlater-alias"], async () => null);
    expect(statements.some((statement) => statement.sql.includes('"knowledge"."entity_snapshots"'))).toBe(true);
    for (const statement of statements) {
      expect(unboundedReads(statement.sql, statement.params), statement.sql).toEqual([]);
    }
  });

  it.each<[string, (db: Database) => Promise<unknown>]>([
    ["page heads", (db) => resolveReaderPageHeads(db, scope, ["zzlater-alias"])],
    ["page summary", (db) => getEntityPageSummary(db, scope, "zzlater-alias")],
  ])("%s consult only rows visible at the reader's chapter", async (_name, read) => {
    // One slug that resolves to a name heading a page, so every read runs.
    const { db, statements } = recordingDatabase((sql) =>
      sql.includes('"normalized_name"')
        ? [["name-1", "entity-1", "zzlater alias", "Zzlater Alias", "zzlater-alias", 3, "name", false, 1, 0, "person"]]
        : sql.includes('"reader"."artifact_slugs"."slug" in')
          ? [["entity-1", "zzlater-alias", "Zzlater Alias", 3, "person", "name-1", null]]
          : [],
    );
    await read(db);
    expect(statements.length).toBeGreaterThan(1);
    for (const statement of statements) {
      expect(unboundedReads(statement.sql, statement.params), statement.sql).toEqual([]);
    }
  });

  it("page claim material consults only rows visible at the reader's chapter", async () => {
    const { db, statements } = recordingDatabase();
    const head = {
      slug: "zzlater-alias",
      sourceEntityId: "entity-1",
      memberEntityIds: ["entity-1"],
      headingRow: { entityId: "entity-1", slug: "zzlater-alias", name: "Zzlater Alias", firstKnownChapter: 3, kind: "person" },
      topic: { entityId: "entity-1", slug: "zzlater-alias", name: "Zzlater Alias", firstKnownChapter: 3 },
    } as unknown as ReaderPageHead;
    // No row settles the page, so the relationship and Context reads run too.
    await loadReaderPageClaimMaterial(db, scope, [head]);
    expect(statements.some((statement) => statement.sql.includes("cross join lateral"))).toBe(true);
    for (const statement of statements) {
      expect(unboundedReads(statement.sql, statement.params), statement.sql).toEqual([]);
    }
  });

  it("knows the chapter-stamped tables from the schema", () => {
    for (const table of ["search_documents", "entity_names", "observations", "relationship_observations",
      "structured_observations", "entity_kind_assignments", "reviewed_identity_duplicates", "asset_annotations"]) {
      expect(chapterStamped.has(table), table).toBe(true);
    }
  });

  it.each<[string, (db: Database) => Promise<unknown>]>([
    ["edge counts", (db) => getVisibleReaderEdgeEndpointCounts(db, scope)],
    ["edge ledger", (db) => getVisibleReaderEdgeLedger(db, scope)],
    ["graph", (db) => getReaderGraph(db, scope)],
    ["all topics", (db) => getAllReaderTopics(db, scope)],
    ["visible topics", (db) => loadVisibleReaderTopics(db, scope)],
    ["mentioned topics", (db) => getMentionedReaderTopics(db, scope, ["Zzlater Alias went home."])],
    ["designation names", (db) => loadEntityDesignationNames(db, scope, ["entity-1"])],
    ["reviewed duplicates", (db) => loadReviewedIdentityDuplicatePairs(db, scope)],
    ["identity index", (db) => resolveReaderIdentityIndex(db, scope, [{ entityId: "entity-1", name: "Zzlater Alias" }])],
    ["page by entity", (db) => getEntityPageForEntity(db, scope, "entity-1")],
    ["page by slug", (db) => getEntityPage(db, scope, "zzlater-alias")],
    ["page source name", (db) => resolveReaderPageSourceName(db, scope, "zzlater-alias")],
    ["images", (db) => getReaderImages(db, scope)],
    ["image asset", (db) => getReaderImageAsset(db, scope, "00000000-0000-4000-8000-000000000000")],
    // Every content read runs: with no rows back, the page reaches the Context check.
    ["pages with content", (db) => getReaderPagesWithContent(db, scope, {
      resolve: (entityId: string) => ({
        canonicalEntityId: entityId,
        memberEntityIds: [entityId],
        canonicalName: { displayName: "Zzlater Alias" },
        secondaryNames: [],
        canonicalizeReaderReferences: false,
      }),
    } as unknown as ReaderIdentityIndex, ["entity-1"])],
  ])("%s consults only rows visible at the reader's chapter", async (_name, read) => {
    const { db, statements } = recordingDatabase();
    await read(db);
    expect(statements.length).toBeGreaterThan(0);
    for (const statement of statements) {
      expect(unboundedReads(statement.sql, statement.params), statement.sql).toEqual([]);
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
