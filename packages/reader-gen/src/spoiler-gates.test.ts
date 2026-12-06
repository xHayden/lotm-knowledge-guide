/**
 * Spoiler gates for stored model prose. A digest or recap written at a later
 * chapter must never be served at an earlier one. These pass today; run e's
 * 536 stored digests and 8 recaps were all written before any later chapter's
 * ingestion began, and a full-corpus vs truncated-corpus differential served
 * identical digests at Chapters 1-7.
 */
import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it, vi } from "vitest";
import { createReaderScope, type Database } from "@lotm/db";

// Never reach a model or the private audit trail, even if a gate regresses.
vi.mock("@lotm/llm", async (original) => ({
  ...await original<typeof import("@lotm/llm")>(),
  structuredChat: vi.fn(async () => {
    throw new Error("TEST_MODEL_CALL_FORBIDDEN");
  }),
}));
vi.mock("@lotm/llm/audit", () => ({
  auditScope: (_scope: unknown, run: () => unknown) => run(),
  auditOperation: (_operation: string, _input: unknown, run: () => unknown) => run(),
}));

const { readEntityDigest } = await import("./entity-digest-core");
const { getChapterRecap } = await import("./recaps");

type DigestRow = { entityId: string; asOfChapter: number };

/** Answers the digest lookup, applying `as_of_chapter <= $k` only when the SQL binds it. */
function digestDatabase(rows: readonly DigestRow[]) {
  return drizzle(async (sql, params) => {
    if (!sql.includes('from "reader"."entity_digests"')) throw new Error(`unexpected: ${sql}`);
    const bound = sql.match(/"as_of_chapter" <= \$(\d+)/);
    const through = bound ? Number(params[Number(bound[1]) - 1]) : Number.POSITIVE_INFINITY;
    const entity = sql.match(/"entity_id" = \$(\d+)/);
    const entityId = entity ? params[Number(entity[1]) - 1] : undefined;
    const matching = rows
      .filter((row) => (entityId === undefined || row.entityId === entityId) && row.asOfChapter <= through)
      .sort((left, right) => (sql.includes('"as_of_chapter" desc') ? right.asOfChapter - left.asOfChapter : 0));
    // Columns in table order: id, book_id, entity_id, as_of_chapter, status,
    // portrait, model, created_at, input_hash, updated_at.
    return {
      rows: matching.slice(0, 1).map((row) => [
        `digest-${row.asOfChapter}`, "book", row.entityId, row.asOfChapter,
        `status as of ${row.asOfChapter}`, "portrait", "model",
        "2026-12-04T00:00:00.000Z", "hash", "2026-12-04T00:00:00.000Z",
      ]),
    };
  }) as unknown as Database;
}

describe("stored entity digests", () => {
  it("never serves a digest written for a later milestone than the one asked for", async () => {
    const stored = [3, 5, 8].map((asOfChapter) => ({ entityId: "klein", asOfChapter }));
    const extra = [{ entityId: "other", asOfChapter: 1 }];
    for (let milestone = 1; milestone <= 10; milestone += 1) {
      const row = await readEntityDigest(digestDatabase([...stored, ...extra]), "klein", milestone);
      const expected = stored.filter((digest) => digest.asOfChapter <= milestone).at(-1);
      expect(row?.asOfChapter ?? null).toBe(expected?.asOfChapter ?? null);
      if (row) expect(row.entityId).toBe("klein");
    }
  });
});

describe("chapter recaps", () => {
  it("refuses any chapter beyond the reader's scope without reading or generating", async () => {
    let queries = 0;
    const db = drizzle(async () => {
      queries += 1;
      return { rows: [] };
    }) as unknown as Database;
    for (let readerChapter = 1; readerChapter <= 5; readerChapter += 1) {
      const scope = createReaderScope({
        bookId: "book", bookSlug: "book", requestedChapter: readerChapter, publishedThroughChapter: 8,
      });
      for (const requested of [readerChapter + 1, readerChapter + 3, 8.9, 1000]) {
        if (Math.trunc(requested) <= readerChapter) continue;
        // A model config is supplied: a missed gate would try to generate.
        const config = { OLLAMA_BASE_URL: "http://127.0.0.1:1" } as Parameters<typeof getChapterRecap>[3];
        expect(await getChapterRecap(db, scope, requested, config)).toBeNull();
      }
    }
    expect(queries).toBe(0);
  });

  it("clamps the reader scope to the book's reader-ready boundary", () => {
    const scope = createReaderScope({
      bookId: "book", bookSlug: "book", requestedChapter: 50, publishedThroughChapter: 8,
    });
    expect(scope.chapter).toBe(8);
  });
});
