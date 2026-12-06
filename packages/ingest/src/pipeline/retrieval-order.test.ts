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

async function probeStatement(config: Record<string, string>) {
  const statements: string[] = [];
  const emptySelect: Record<string, unknown> = {};
  for (const step of ["from", "innerJoin", "where", "orderBy"]) emptySelect[step] = () => emptySelect;
  emptySelect.limit = async () => [];
  const db = {
    execute: async (query: SQL) => {
      statements.push(dialect.sqlToQuery(query).sql.replace(/\s+/gu, " "));
      return [];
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
  expect(statements).toHaveLength(1);
  return statements[0]!;
}

describe("historian vector probe order", () => {
  it("breaks exact-distance ties by chapter, then id, by default", async () => {
    const statement = await probeStatement({});
    expect(statement).toMatch(
      /order by "knowledge"\."search_documents"\."embedding" <=> \$\d+::vector, "knowledge"\."search_documents"\."visible_from_chapter" asc, "knowledge"\."search_documents"\."id" asc limit \$\d+/u,
    );
    expect(statement).toContain("order by entity_id, distance, visible_from_chapter asc, id asc )");
    expect(statement).toMatch(/order by distance asc, entity_id asc limit \$\d+ $/u);
  });

  it('restores the distance-only order with RETRIEVAL_TOTAL_ORDER="0"', async () => {
    const statement = await probeStatement({ RETRIEVAL_TOTAL_ORDER: "0" });
    expect(statement).toMatch(/order by "knowledge"\."search_documents"\."embedding" <=> \$\d+::vector limit \$\d+/u);
    expect(statement).toContain("order by entity_id, distance )");
    expect(statement).not.toContain("visible_from_chapter asc");
    expect(statement).not.toContain('"search_documents"."id"');
  });
});
