import { describe, expect, it, vi } from "vitest";
import { createReaderScope, historianToolNameValues, observations, structuredObservations, type Database } from "@lotm/db";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  historianToolArgumentSchemas,
  historianToolDefinitions,
  Historian,
  lexicalRecallTokens,
  priorFactQueryCondition,
  priorFactQueryTokens,
  selectMatchedPriorDesignation,
} from "./historian";

describe("historian tool registry", () => {
  it("keeps runtime definitions exhaustive with the canonical name tuple", () => {
    expect(historianToolNameValues).toEqual([
      "search_prior_entities",
      "get_prior_entity_facts",
      "get_prior_neighbors",
    ]);
    expect(
      historianToolDefinitions.map((tool) => tool.function.name).sort(),
    ).toEqual([...historianToolNameValues].sort());
    expect(
      JSON.stringify(
        historianToolDefinitions.map(
          (tool) => tool.function.parameters,
        ),
      ),
    ).not.toContain('"chapter"');
  });

  it("derives every runtime parameter contract from the typed registry", () => {
    expect(
      historianToolArgumentSchemas.search_prior_entities.parse({
        mention: "Mara",
        context: "Mara checked the same map again.",
      }),
    ).toEqual({
      mention: "Mara",
      context: "Mara checked the same map again.",
      limit: 8,
    });
    expect(
      historianToolArgumentSchemas.get_prior_neighbors.parse({
        entityRef: "11111111-1111-4111-8111-111111111111",
      }),
    ).toEqual({
      entityRef: "11111111-1111-4111-8111-111111111111",
      direction: "both",
      predicates: [],
      limit: 8,
    });
  });

  it("keeps trusted search limits inside the typed tool contract", () => {
    expect(
      historianToolArgumentSchemas.search_prior_entities.safeParse({
        mention: "Mara",
        context: "Mara checked the same map again.",
        limit: 9,
      }).success,
    ).toBe(false);
  });

  it("drops stopword tokens from substring recall when the exact lane is on", () => {
    // "the" substring-matches "norTHErn"/"moTHEr" and, chapter-ordered, can
    // permanently crowd an exact designation out of the bounded window (the
    // audited ch13 "The Hanged Man" hole).
    expect(lexicalRecallTokens("The Hanged Man", true)).toEqual({
      normalizedMention: "the hanged man",
      usefulTokens: ["hanged", "man"],
    });
  });

  it("restores the previous token behavior when the lane is off", () => {
    expect(lexicalRecallTokens("The Hanged Man", false)).toEqual({
      normalizedMention: "the hanged man",
      usefulTokens: ["the", "hanged", "man"],
    });
  });

  it("never filters the normalized mention used for exact designation equality", () => {
    // A stopword-led title must still equal its stored normalized designation.
    expect(lexicalRecallTokens("The Fool", true)).toEqual({
      normalizedMention: "the fool",
      usefulTokens: ["fool"],
    });
  });

  it("retains the exact source designation behind a canonical candidate", () => {
    expect(
      selectMatchedPriorDesignation(
        [
          {
            entityId: "canonical-member",
            name: "Klein Moretti",
            normalizedName: "klein moretti",
          },
          {
            entityId: "alias-member",
            name: "Zhou Mingrui",
            normalizedName: "zhou mingrui",
          },
        ],
        "alias-member",
        "zhou mingrui",
      ),
    ).toEqual({
      exactMatch: true,
      matchedDesignation: "Zhou Mingrui",
    });
  });

  it("normalizes prior-fact query tokens before either bounded SQL lane", () => {
    expect(priorFactQueryTokens("ＯＳ  İ  ΟΣ  Café %_"))
      .toEqual(["os", "i", "ος", "café"]);
    expect(priorFactQueryTokens("%_!?"))
      .toEqual([]);
    expect(priorFactQueryTokens(undefined))
      .toEqual([]);
    const dialect = new PgDialect();
    const tokens = priorFactQueryTokens("İ %_ older");
    for (const readerText of [observations.readerText, structuredObservations.readerText]) {
      const query = dialect.sqlToQuery(sql`SELECT 1 WHERE ${priorFactQueryCondition(readerText, tokens)} LIMIT 32`);
      expect(query.sql).toContain('normalize(');
      expect(query.sql).toContain('COLLATE "und-x-icu"');
      expect(query.sql).toContain('strpos(');
      expect(query.sql).toContain(' LIMIT 32');
      expect(query.params).toEqual(["i", "older"]);
      expect(query.sql).not.toContain("LIKE");
    }
  });

  it.each([
    [undefined, "ΟΣ İ", true],
    ["0", "ΟΣ İ", false],
    [undefined, "%_!?", false],
  ] as const)("routes prior-fact query inside both scoped SQL windows (%s, %s)", async (flag, query, beforeLimit) => {
    const conditions: Array<{ sql: string; params: unknown[]; limit: number }> = [];
    const dialect = new PgDialect();
    const db = {
      select: vi.fn((selection: Record<string, unknown>) => ({
        from: () => ({
          where: (condition: Parameters<PgDialect["sqlToQuery"]>[0]) => {
            const rendered = dialect.sqlToQuery(condition);
            return {
              orderBy: () => ({
                limit: async (limit: number) => {
                  conditions.push({ sql: rendered.sql, params: rendered.params, limit });
                  return Object.hasOwn(selection, "detailKind")
                    ? [{ factRef: "a", chapter: 1, text: "İ witness", status: "observed", detailKind: "object" }]
                    : [{ factRef: "b", chapter: 1, text: "ΟΣ witness", status: "observed" }];
                },
              }),
            };
          },
        }),
      })),
    } as unknown as Database;
    const entityRef = "11111111-1111-4111-8111-111111111111";
    const bookId = "22222222-2222-4222-8222-222222222222";
    const historian = new (Historian as unknown as new (...args: unknown[]) => Historian)(
      db,
      createReaderScope({ bookId, bookSlug: "test", requestedChapter: 50, publishedThroughChapter: 50 }),
      { HISTORIAN_QUERY_BEFORE_LIMIT: flag }, bookId, null, null, 50,
    );
    const state = historian as unknown as {
      exposedEntities: Map<string, unknown>;
      identityMembers: Map<string, readonly string[]>;
    };
    state.exposedEntities.set(entityRef, {});
    state.identityMembers.set(entityRef, [entityRef]);
    const result = await historian.call("get_prior_entity_facts", { entityRef, query });
    expect(result).toMatchObject({ status: "ok", facts: [{ factRef: "a" }, { factRef: "b" }] });
    expect(conditions).toHaveLength(2);
    for (const condition of conditions) {
      expect(condition.limit).toBe(32);
      expect(condition.sql).toContain("book_id");
      expect(condition.sql).toContain("publication_state");
      expect(condition.sql).toContain("visible_from_chapter");
      expect(condition.sql.includes("strpos(lower(normalize(")).toBe(beforeLimit);
      if (beforeLimit) expect(condition.params).toEqual(expect.arrayContaining(["ος", "i"]));
    }
  });
});
