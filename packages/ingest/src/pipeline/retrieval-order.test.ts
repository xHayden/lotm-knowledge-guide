import { describe, expect, it, vi } from "vitest";

vi.mock("./ollama", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ollama")>();
  return {
    ...actual,
    embedText: vi.fn(async () => Array.from({ length: 1024 }, (_, index) => (index === 0 ? 1 : 0))),
  };
});

import { createReaderScope, type Database } from "@lotm/db";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { Historian } from "./historian";

// The ordering itself is exercised against live pgvector in
// retrieval-order.db.test.ts; this pins the flag wiring and the statement.
const dialect = new PgDialect();
const bookId = "22222222-2222-4222-8222-222222222222";

/**
 * Every statement the probe sends. The rank-first statement is answered with
 * an empty candidate list and the given certificate.
 */
async function probeStatements(config: Record<string, string>, certificate = true) {
  const statements: string[] = [];
  const emptySelect: Record<string, unknown> = {};
  for (const step of ["from", "innerJoin", "where", "orderBy"]) emptySelect[step] = () => emptySelect;
  emptySelect.limit = async () => [];
  const db = {
    execute: async (query: SQL) => {
      const statement = dialect.sqlToQuery(query).sql.replace(/\s+/gu, " ");
      statements.push(statement);
      return statement.includes("with scored as")
        ? [{ entityId: null, body: null, distance: null, complete: certificate }]
        : [];
    },
    select: () => emptySelect,
  } as unknown as Database;
  const historian = new (Historian as unknown as new (...args: unknown[]) => Historian)(
    db,
    createReaderScope({ bookId, bookSlug: "test", requestedChapter: 5, publishedThroughChapter: 5 }),
    config, bookId, null, null, 5,
  );
  await expect(historian.call("search_prior_entities", { mention: "the walker", context: "A walked." }))
    .resolves.toEqual({ status: "ok", candidates: [] });
  return statements;
}

async function probeStatement(config: Record<string, string>) {
  const statements = await probeStatements(config);
  expect(statements).toHaveLength(1);
  return statements[0]!;
}

/** The exact statement's distance: a function call, so no vector index can order its scan. */
const exactDistance = (statement: string) => {
  expect(statement).not.toContain("<=>");
  expect(statement.match(/cosine_distance\("knowledge"\."search_documents"\."embedding", \$\d+::vector\)/gu)).toHaveLength(2);
  expect(statement).toMatch(/cosine_distance\("knowledge"\."search_documents"\."embedding", \$\d+::vector\) as distance/u);
};

const exactTotalOrder = (statement: string) => {
  exactDistance(statement);
  expect(statement).toMatch(
    /order by cosine_distance\("knowledge"\."search_documents"\."embedding", \$\d+::vector\), "knowledge"\."search_documents"\."visible_from_chapter" asc, "knowledge"\."search_documents"\."id" asc limit \$\d+/u,
  );
  expect(statement).toContain("order by entity_id, distance, visible_from_chapter asc, id asc )");
  expect(statement).toMatch(/order by distance asc, entity_id asc limit \$\d+ $/u);
};

describe("historian vector probe order", () => {
  it("breaks exact-distance ties by chapter, then id, with rank-first off", async () => {
    exactTotalOrder(await probeStatement({ SEMANTIC_PROBE_RANK_FIRST: "0" }));
  });

  it("ranks by the same total order before the adjudication test by default", async () => {
    const statement = await probeStatement({});
    const [scored, rest] = statement.split(" ann as (");
    // One distance per document, as a function call no vector index can
    // order by, ranked by the total order, no adjudication.
    expect(scored!.match(/cosine_distance\(/gu)).toHaveLength(1);
    expect(scored).toContain('cosine_distance("knowledge"."search_documents"."embedding", $');
    expect(scored).not.toContain("<=>");
    expect(scored).toMatch(/order by distance asc, visible_from_chapter asc, id asc limit \$\d+ \),$/u);
    expect(scored).not.toContain("claim_adjudications");
    // The adjudication test runs on the ranked prefix only.
    expect(rest).toContain("claim_adjudications");
    expect(rest).toContain("adjudication.claim_id = scored.source_claim_id");
    // The window keeps the total order; SQL does not carry the CTE's order.
    expect(rest).toMatch(/order by distance asc, visible_from_chapter asc, id asc limit \$\d+ \), deduped as/u);
    expect(rest).toContain("order by entity_id, distance, visible_from_chapter asc, id asc )");
    expect(rest).toMatch(/order by distance asc, entity_id asc limit \$\d+ \)/u);
  });

  it("runs the exact statement when the prefix cannot prove the window", async () => {
    const statements = await probeStatements({}, false);
    expect(statements).toHaveLength(2);
    expect(statements[0]).toContain("with scored as");
    exactTotalOrder(statements[1]!);
  });

  it('restores the distance-only order with RETRIEVAL_TOTAL_ORDER="0"', async () => {
    const statement = await probeStatement({ RETRIEVAL_TOTAL_ORDER: "0" });
    exactDistance(statement);
    expect(statement).toMatch(/order by cosine_distance\("knowledge"\."search_documents"\."embedding", \$\d+::vector\) limit \$\d+/u);
    expect(statement).toContain("order by entity_id, distance )");
    expect(statement).not.toContain("visible_from_chapter asc");
    expect(statement).not.toContain('"search_documents"."id"');
  });
});
