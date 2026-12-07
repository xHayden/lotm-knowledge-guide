/**
 * Search's candidate lanes (READER_SEARCH_ENTITY_CANDIDATES, default on) cap
 * distinct entities, each at its best document, in the database. This pins
 * the flag wiring and the statements; the rows are checked against live
 * Postgres in search-candidates.db.test.ts. Invented values only.
 */
import { and, asc, desc, eq, lte, sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pg-proxy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../client";
import { searchDocuments } from "../schema";
import { activeClaimSql } from "./eligibility";
import {
  readerSearchEntityCandidatesEnabled,
  searchReaderKnowledge,
  searchReaderSemanticEntityLane,
} from "./repository";
import { createReaderScope } from "./scope";

const scope = createReaderScope({
  bookId: "22222222-2222-4222-8222-222222222222",
  bookSlug: "test",
  requestedChapter: 5,
  publishedThroughChapter: 5,
});
const query = Array.from({ length: 1024 }, (_, index) => (index === 0 ? 1 : 0));

type Statement = { sql: string; params: unknown[] };

/** Every statement `searchReaderKnowledge` sends; every statement answers no rows. */
async function searchStatements(input: { query: string; limit: number; embedding: number[] | null }) {
  const statements: Statement[] = [];
  const db = drizzle(async (text, params) => {
    statements.push({ sql: text.replace(/\s+/gu, " "), params });
    return { rows: [] };
  }) as unknown as Database;
  expect(await searchReaderKnowledge(db, scope, input)).toEqual([]);
  return statements;
}

const parameter = (statement: Statement, pattern: RegExp) => {
  const match = statement.sql.match(pattern);
  expect(match, String(pattern)).not.toBeNull();
  return statement.params[Number(match![1]) - 1];
};

/** The full-text statement before entity candidates: the former builder, verbatim. */
function formerFullTextStatement(text: string, candidateLimit: number): Statement {
  const db = drizzle(async () => ({ rows: [] }));
  const eligible = and(
    eq(searchDocuments.bookId, scope.bookId),
    eq(searchDocuments.publicationState, "published"),
    lte(searchDocuments.visibleFromChapter, scope.chapter),
    activeClaimSql(
      sql`${searchDocuments.sourceClaimKind}`,
      searchDocuments.sourceClaimId,
    ),
  );
  const textQuery = sql`websearch_to_tsquery('english', ${text})`;
  const { sql: raw, params } = db
    .select({
      id: searchDocuments.id,
      entityId: searchDocuments.entityId,
      body: searchDocuments.body,
      chapter: searchDocuments.visibleFromChapter,
      score: sql<number>`ts_rank_cd(${searchDocuments.fts}, ${textQuery})`,
    })
    .from(searchDocuments)
    .where(and(eligible, sql`${searchDocuments.fts} @@ ${textQuery}`))
    .orderBy(
      desc(sql`ts_rank_cd(${searchDocuments.fts}, ${textQuery})`),
      desc(searchDocuments.visibleFromChapter),
      asc(searchDocuments.id),
    )
    .limit(candidateLimit)
    .toSQL();
  return { sql: raw.replace(/\s+/gu, " "), params };
}

beforeEach(() => {
  vi.stubEnv("READER_SEARCH_ENTITY_CANDIDATES", undefined);
  vi.stubEnv("READER_SEMANTIC_PREFIX", undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("READER_SEARCH_ENTITY_CANDIDATES", () => {
  it("is on unless 0", () => {
    expect(readerSearchEntityCandidatesEnabled({})).toBe(true);
    expect(readerSearchEntityCandidatesEnabled({ READER_SEARCH_ENTITY_CANDIDATES: "1" })).toBe(true);
    expect(readerSearchEntityCandidatesEnabled({ READER_SEARCH_ENTITY_CANDIDATES: "0" })).toBe(false);
  });

  it.each([
    // The ask agent's search_guide, the search page, the schema's maximum.
    [8, 32],
    [15, 60],
    [50, 200],
  ])("caps the full-text lane at limit %i's %i entities, each at its best document", async (limit, cap) => {
    const [text] = await searchStatements({ query: "copper quill", limit, embedding: null });
    const statement = text!;
    expect(statement.sql).toContain('ts_rank_cd("knowledge"."search_documents"."fts"');
    // Each entity's first document in the lane's order: rank, latest chapter, id.
    expect(statement.sql).toContain('select distinct on ("knowledge"."search_documents"."entity_id")');
    expect(statement.sql).toContain('"knowledge"."search_documents"."entity_id" is not null');
    expect(statement.sql).toMatch(
      /order by "knowledge"\."search_documents"\."entity_id" asc, ts_rank_cd\([^)]*\)\) desc, "knowledge"\."search_documents"\."visible_from_chapter" desc, "knowledge"\."search_documents"\."id" asc\) "best"/u,
    );
    // Then the entities in the same total order, cut at the cap.
    expect(parameter(statement,
      /\) "best" order by "score" desc, "best"\."visible_from_chapter" desc, "best"\."id" asc limit \$(\d+)$/u,
    )).toBe(cap);
    // The chapter gate and the claim test run before the cut.
    expect(parameter(statement,
      /"knowledge"\."search_documents"\."visible_from_chapter" <= \$(\d+)/u)).toBe(scope.chapter);
    expect(statement.sql).toContain("claim_adjudications");
  });

  it('restores the document-capped full-text statement byte for byte with "0"', async () => {
    vi.stubEnv("READER_SEARCH_ENTITY_CANDIDATES", "0");
    const [text] = await searchStatements({ query: "copper quill", limit: 15, embedding: null });
    expect(text).toEqual(formerFullTextStatement("copper quill", 60));
    expect(text!.sql).not.toContain("distinct on");
  });

  it("uses the entity semantic lane by default and the document lane with 0", async () => {
    const on = await searchStatements({ query: "copper quill", limit: 15, embedding: query });
    const semanticOn = on.filter((statement) => statement.sql.includes("cosine_distance("));
    expect(semanticOn).toHaveLength(1);
    expect(semanticOn[0]!.sql).toContain("distinct on (scored.entity_id)");
    expect(parameter(semanticOn[0]!,
      /order by distance asc, visible_from_chapter asc, id asc limit \$(\d+) \),/u)).toBe(60 * 16);

    vi.stubEnv("READER_SEARCH_ENTITY_CANDIDATES", "0");
    const off = await searchStatements({ query: "copper quill", limit: 15, embedding: query });
    const semanticOff = off.filter((statement) => statement.sql.includes("cosine_distance("));
    expect(semanticOff).toHaveLength(1);
    expect(semanticOff[0]!.sql).not.toContain("distinct on");
    expect(parameter(semanticOff[0]!,
      /order by distance asc, visible_from_chapter asc, id asc limit \$(\d+) \),/u)).toBe(60 * 2);
  });
});

// The entity semantic lane's prefix, certificate and fallback, as
// semantic-lane.test.ts pins the document lane's.
const dialect = new PgDialect();
const limit = 60;
const row = (id: string, distance: number) => ({
  id, entityId: `entity-${id}`, body: `Body ${id}.`, chapter: 2, distance,
});

async function entityLaneStatements(prefixRows: Array<Record<string, unknown>>) {
  const statements: Statement[] = [];
  const db = {
    execute: async (statement: SQL) => {
      const { sql: text, params } = dialect.sqlToQuery(statement);
      statements.push({ sql: text.replace(/\s+/gu, " "), params });
      return text.includes("with scored as") ? prefixRows : [row("exact", 0.4)];
    },
  } as unknown as Database;
  const rows = await searchReaderSemanticEntityLane(db, scope, query, limit);
  return { statements, rows };
}

function expectExactEntityStatement(statement: Statement) {
  expect(statement.sql).toContain("with ranked as materialized (");
  expect(statement.sql).not.toContain("with scored as");
  expect(statement.sql).toContain('"knowledge"."search_documents"."entity_id" is not null');
  // The claim test runs on every eligible document, then each entity keeps
  // its first in the total order.
  expect(statement.sql).toContain("adjudication.claim_id = ranked.source_claim_id");
  expect(statement.sql).toContain(
    "order by ranked.entity_id, ranked.distance asc, ranked.visible_from_chapter asc, ranked.id asc )",
  );
  expect(parameter(statement,
    /order by best\.distance asc, best\.visible_from_chapter asc, best\.id asc limit \$(\d+) $/u,
  )).toBe(limit);
  expect(parameter(statement,
    /"knowledge"\."search_documents"\."visible_from_chapter" <= \$(\d+)/u)).toBe(scope.chapter);
  expect(parameter(statement, /document\.visible_from_chapter <= \$(\d+) order by/u)).toBe(scope.chapter);
}

describe("reader semantic entity lane statements", () => {
  it("ranks a prefix of 16 times the limit and certifies by entities kept", async () => {
    const { statements } = await entityLaneStatements([{ ...row("a", 0.1), complete: true }]);
    expect(statements).toHaveLength(1);
    const [statement] = statements as [Statement];
    const [scored, rest] = statement.sql.split(" best as (") as [string, string];
    expect(scored).toContain('cosine_distance("knowledge"."search_documents"."embedding", $');
    expect(scored).not.toContain("<=>");
    for (const filter of [
      '"knowledge"."search_documents"."book_id" = $',
      '"knowledge"."search_documents"."publication_state" = $',
      '"knowledge"."search_documents"."visible_from_chapter" <= $',
      '"knowledge"."search_documents"."embedding" is not null',
      "\"knowledge\".\"search_documents\".\"document_kind\" <> 'entity_name'",
      '"knowledge"."search_documents"."entity_id" is not null',
    ]) expect(scored).toContain(filter);
    expect(scored).not.toContain("claim_adjudications");
    expect(parameter({ ...statement, sql: scored },
      /order by distance asc, visible_from_chapter asc, id asc limit \$(\d+) \),$/u)).toBe(limit * 16);
    // The claim test on the prefix, each entity's first survivor, then the
    // first `limit` entities in the total order.
    expect(rest).toContain("adjudication.claim_id = scored.source_claim_id");
    expect(rest).toContain(
      "order by scored.entity_id, scored.distance asc, scored.visible_from_chapter asc, scored.id asc )",
    );
    expect(parameter({ ...statement, sql: rest },
      /order by best\.distance asc, best\.visible_from_chapter asc, best\.id asc limit \$(\d+) \), certificate as/u,
    )).toBe(limit);
    expect(parameter({ ...statement, sql: rest },
      /\(select count\(\*\) from kept\) = \$(\d+) or/u)).toBe(limit);
    expect(parameter({ ...statement, sql: rest },
      /or \(select count\(\*\) from scored\) < \$(\d+) as complete/u)).toBe(limit * 16);
  });

  it("returns the certified rows in order, without the certificate", async () => {
    const certified = [row("a", 0.1), row("b", 0.2)].map((value) => ({ ...value, complete: true }));
    const { statements, rows } = await entityLaneStatements(certified);
    expect(statements).toHaveLength(1);
    expect(rows).toEqual([row("a", 0.1), row("b", 0.2)]);
    const empty = { id: null, entityId: null, body: null, chapter: null, distance: null };
    expect((await entityLaneStatements([{ ...empty, complete: true }])).rows).toEqual([]);
  });

  it("runs the exact statement when the prefix cannot prove the rows", async () => {
    const empty = { id: null, entityId: null, body: null, chapter: null, distance: null };
    for (const prefixRows of [[{ ...empty, complete: false }], [{ ...row("a", 0.1), complete: false }], []]) {
      const { statements, rows } = await entityLaneStatements(prefixRows);
      expect(statements).toHaveLength(2);
      expect(statements[0]!.sql).toContain("with scored as");
      expectExactEntityStatement(statements[1]!);
      expect(rows).toEqual([row("exact", 0.4)]);
    }
  });

  it('runs only the exact statement with READER_SEMANTIC_PREFIX="0"', async () => {
    vi.stubEnv("READER_SEMANTIC_PREFIX", "0");
    const off = await entityLaneStatements([{ ...row("a", 0.1), complete: true }]);
    expect(off.statements).toHaveLength(1);
    expectExactEntityStatement(off.statements[0]!);
    vi.stubEnv("READER_SEMANTIC_PREFIX", undefined);
    const fallback = await entityLaneStatements([]);
    expect(fallback.statements[1]).toEqual(off.statements[0]);
  });
});
