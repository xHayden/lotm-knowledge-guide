import { describe, expect, it, vi } from "vitest";

vi.mock("./ollama", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ollama")>();
  return {
    ...actual,
    embedText: vi.fn(async () => Array.from({ length: 1024 }, (_, index) => (index === 0 ? 1 : 0))),
  };
});

import { createReaderScope, type Database } from "@lotm/db";
import { drizzle } from "drizzle-orm/pg-proxy";
import { Historian, priorNameLanes } from "./historian";

// The ordering itself is exercised against a live database in
// lexical-order.db.test.ts; this pins the flag wiring and both statements.
const bookId = "22222222-2222-4222-8222-222222222222";
const scope = createReaderScope({ bookId, bookSlug: "test", requestedChapter: 5, publishedThroughChapter: 5 });

type Statement = { sql: string; params: unknown[] };

/** A real query builder whose driver records each statement and returns no rows. */
function recordingDatabase() {
  const statements: Statement[] = [];
  const db = drizzle(async (sql, params) => {
    statements.push({ sql: sql.replace(/\s+/gu, " "), params });
    return { rows: [] };
  }) as unknown as Database;
  return { db, statements };
}

const isNameLane = (statement: Statement) =>
  statement.sql.includes(' from "knowledge"."entity_names" inner join "knowledge"."entities"');
const isExactLane = (statement: Statement) => /"normalized_name" = \$\d+/u.test(statement.sql);

/** Statements `search_prior_entities` sends for one mention under `config`. */
async function searchStatements(config: Record<string, string>) {
  const { db, statements } = recordingDatabase();
  const historian = new (Historian as unknown as new (...args: unknown[]) => Historian)(
    db, scope, config, bookId, null, null, 5,
  );
  await expect(historian.call("search_prior_entities", { mention: "The Lantern Warden", context: "She waited." }))
    .resolves.toEqual({ status: "ok", candidates: [] });
  return statements;
}

async function laneStatements(totalOrder: boolean) {
  const { db, statements } = recordingDatabase();
  await expect(priorNameLanes(db, scope, {
    normalizedMention: "the lantern warden",
    usefulTokens: ["lantern", "warden"],
    exactLane: true,
    candidateLimit: 32,
    totalOrder,
  })).resolves.toEqual({ exactNames: [], lexicalNames: [] });
  expect(statements).toHaveLength(2);
  expect(statements.every(isNameLane)).toBe(true);
  expect(statements.map(isExactLane)).toEqual([true, false]);
  return statements;
}

const TOTAL_ORDER =
  / order by "knowledge"\."entity_names"\."visible_from_chapter" asc, "knowledge"\."entity_names"\."id" asc limit \$\d+$/u;
const CHAPTER_ORDER = / order by "knowledge"\."entity_names"\."visible_from_chapter" asc limit \$\d+$/u;
const ID_KEY = ', "knowledge"."entity_names"."id" asc';

describe("historian lexical name lane order", () => {
  it("ends both lanes in the name id after the chapter", async () => {
    for (const statement of await laneStatements(true)) {
      expect(statement.sql).toMatch(TOTAL_ORDER);
    }
  });

  it("restores the chapter-only order with the flag off", async () => {
    for (const statement of await laneStatements(false)) {
      expect(statement.sql).toMatch(CHAPTER_ORDER);
      expect(statement.sql).not.toContain(ID_KEY);
    }
  });

  it("changes nothing but the appended key", async () => {
    const on = await laneStatements(true);
    const off = await laneStatements(false);
    expect(on.map((statement) => ({ ...statement, sql: statement.sql.replace(ID_KEY, "") }))).toEqual(off);
  });

  it("is on by default in search_prior_entities, and \"0\" restores the former statements", async () => {
    const defaults = (await searchStatements({})).filter(isNameLane);
    const off = (await searchStatements({ RETRIEVAL_LEXICAL_TOTAL_ORDER: "0" })).filter(isNameLane);
    expect(defaults).toHaveLength(2);
    for (const statement of defaults) expect(statement.sql).toMatch(TOTAL_ORDER);
    expect(off).toHaveLength(2);
    for (const statement of off) expect(statement.sql).toMatch(CHAPTER_ORDER);
    expect(defaults.map((statement) => ({ ...statement, sql: statement.sql.replace(ID_KEY, "") }))).toEqual(off);
  });

  it("keeps the vector lane's flag and the lexical lanes' flag separable", async () => {
    const both = await searchStatements({});
    const lexicalOff = await searchStatements({ RETRIEVAL_LEXICAL_TOTAL_ORDER: "0" });
    const vectorOff = await searchStatements({ RETRIEVAL_TOTAL_ORDER: "0" });
    // The lexical flag leaves every other statement alone...
    expect(lexicalOff.filter((statement) => !isNameLane(statement)))
      .toEqual(both.filter((statement) => !isNameLane(statement)));
    // ...and the vector flag leaves the name lanes alone.
    expect(vectorOff.filter(isNameLane)).toEqual(both.filter(isNameLane));
    expect(vectorOff.filter((statement) => !isNameLane(statement)))
      .not.toEqual(both.filter((statement) => !isNameLane(statement)));
  });
});
