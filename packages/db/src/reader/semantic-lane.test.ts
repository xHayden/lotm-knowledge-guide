import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../client";
import { searchReaderSemanticLane } from "./repository";
import { createReaderScope } from "./scope";

// The rows themselves are checked against live pgvector in
// semantic-lane.db.test.ts; this pins the flag wiring and both statements.
const dialect = new PgDialect();
const scope = createReaderScope({
  bookId: "22222222-2222-4222-8222-222222222222",
  bookSlug: "test",
  requestedChapter: 5,
  publishedThroughChapter: 5,
});
const query = Array.from({ length: 1024 }, (_, index) => (index === 0 ? 1 : 0));
const limit = 60;

type Statement = { sql: string; params: unknown[] };
const row = (id: string, distance: number) => ({
  id, entityId: `entity-${id}`, body: `Body ${id}.`, chapter: 2, distance,
});

/** Every statement the lane sends; the prefixed one gets `prefixRows`. */
async function laneStatements(prefixRows: Array<Record<string, unknown>>) {
  const statements: Statement[] = [];
  const db = {
    execute: async (statement: SQL) => {
      const { sql, params } = dialect.sqlToQuery(statement);
      statements.push({ sql: sql.replace(/\s+/gu, " "), params });
      return sql.includes("with scored as") ? prefixRows : [row("exact", 0.4)];
    },
  } as unknown as Database;
  const rows = await searchReaderSemanticLane(db, scope, query, limit);
  return { statements, rows };
}

const parameter = (statement: Statement, pattern: RegExp) => {
  const match = statement.sql.match(pattern);
  expect(match, String(pattern)).not.toBeNull();
  return statement.params[Number(match![1]) - 1];
};

/** The statement that sorts every eligible document, unchanged. */
function expectFullSort(statement: Statement) {
  expect(statement.sql).toContain("with ranked as materialized (");
  expect(statement.sql).toContain(
    "select * from ranked order by distance asc, visible_from_chapter asc, id asc ) as ordered",
  );
  expect(statement.sql).toContain("adjudication.claim_id = ordered.source_claim_id");
  expect(parameter(statement,
    /order by ordered\.distance asc, ordered\.visible_from_chapter asc, ordered\.id asc limit \$(\d+) $/u,
  )).toBe(limit);
  expect(statement.sql).not.toContain("with scored as");
}

// Every case starts from the default (flag unset), whatever the shell sets.
beforeEach(() => {
  vi.stubEnv("READER_SEMANTIC_PREFIX", undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("reader semantic lane statements (READER_SEMANTIC_PREFIX)", () => {
  it("ranks a prefix of twice the limit and tests adjudication only on it", async () => {
    const { statements } = await laneStatements([{ ...row("a", 0.1), complete: true }]);
    expect(statements).toHaveLength(1);
    const [statement] = statements as [Statement];
    const [scored, rest] = statement.sql.split(" kept as (") as [string, string];
    // One distance per document, as a function call no vector index can
    // order by, every eligibility filter, the total order, no adjudication.
    expect(scored.match(/cosine_distance\(/gu)).toHaveLength(1);
    expect(scored).toContain('cosine_distance("knowledge"."search_documents"."embedding", $');
    expect(scored).not.toContain("<=>");
    for (const filter of [
      '"knowledge"."search_documents"."book_id" = $',
      '"knowledge"."search_documents"."publication_state" = $',
      '"knowledge"."search_documents"."visible_from_chapter" <= $',
      '"knowledge"."search_documents"."embedding" is not null',
      "\"knowledge\".\"search_documents\".\"document_kind\" <> 'entity_name'",
    ]) expect(scored).toContain(filter);
    expect(scored).not.toContain("claim_adjudications");
    expect(parameter({ ...statement, sql: scored },
      /"knowledge"\."search_documents"\."visible_from_chapter" <= \$(\d+)/u)).toBe(scope.chapter);
    const prefix = parameter({ ...statement, sql: scored },
      /order by distance asc, visible_from_chapter asc, id asc limit \$(\d+) \),$/u);
    expect(prefix).toBe(limit * 2);
    // The join back and the adjudication test run on the prefix, in the
    // total order, until the limit is met.
    expect(rest).toContain("adjudication.claim_id = scored.source_claim_id");
    expect(parameter({ ...statement, sql: rest },
      /document\.visible_from_chapter <= \$(\d+) where/u)).toBe(scope.chapter);
    expect(parameter({ ...statement, sql: rest },
      /order by scored\.distance asc, scored\.visible_from_chapter asc, scored\.id asc limit \$(\d+) \), certificate as/u,
    )).toBe(limit);
    // At least `limit` survivors, or a prefix shorter than its bound.
    expect(parameter({ ...statement, sql: rest },
      /\(select count\(\*\) from kept\) = \$(\d+) or/u)).toBe(limit);
    expect(parameter({ ...statement, sql: rest },
      /or \(select count\(\*\) from scored\) < \$(\d+) as complete/u)).toBe(limit * 2);
    expect(rest).toMatch(
      /order by kept\.distance asc, kept\.visible_from_chapter asc, kept\.id asc $/u,
    );
  });

  it("returns the certified rows in order, without the certificate", async () => {
    const certified = [row("a", 0.1), row("b", 0.2)].map((value) => ({ ...value, complete: true }));
    const { statements, rows } = await laneStatements(certified);
    expect(statements).toHaveLength(1);
    expect(rows).toEqual([row("a", 0.1), row("b", 0.2)]);
    expect(rows.map((value) => Object.keys(value))).toEqual([
      ["id", "entityId", "body", "chapter", "distance"],
      ["id", "entityId", "body", "chapter", "distance"],
    ]);
  });

  it("returns no rows when the whole eligible set is certified empty", async () => {
    const empty = { id: null, entityId: null, body: null, chapter: null, distance: null };
    const { statements, rows } = await laneStatements([{ ...empty, complete: true }]);
    expect(statements).toHaveLength(1);
    expect(rows).toEqual([]);
  });

  it("runs the full sort when the prefix cannot prove the rows", async () => {
    const empty = { id: null, entityId: null, body: null, chapter: null, distance: null };
    for (const prefixRows of [[{ ...empty, complete: false }], [{ ...row("a", 0.1), complete: false }], []]) {
      const { statements, rows } = await laneStatements(prefixRows);
      expect(statements).toHaveLength(2);
      expect(statements[0]!.sql).toContain("with scored as");
      expectFullSort(statements[1]!);
      expect(rows).toEqual([row("exact", 0.4)]);
    }
  });

  it('runs only the full sort with READER_SEMANTIC_PREFIX="0"', async () => {
    vi.stubEnv("READER_SEMANTIC_PREFIX", "0");
    const off = await laneStatements([{ ...row("a", 0.1), complete: true }]);
    expect(off.statements).toHaveLength(1);
    expectFullSort(off.statements[0]!);
    expect(off.rows).toEqual([row("exact", 0.4)]);
    // The flag-off statement is the fallback's, byte for byte.
    vi.stubEnv("READER_SEMANTIC_PREFIX", undefined);
    const fallback = await laneStatements([]);
    expect(fallback.statements[1]).toEqual(off.statements[0]);
  });
});
