/**
 * `readerTextMentionPatterns(names)` must match exactly the texts that one
 * pattern per name (`readerTextMentionPattern`) matches, for any names,
 * including regular-expression punctuation, case and non-ASCII letters. The
 * pure checks run a JavaScript reading of the patterns; the database check
 * asks Postgres itself (`~* any(...)`). Invented names and text.
 *
 * The database check is opt-in: RETRIEVAL_ORDER_TEST_DATABASE names a local
 * scratch database (it reads no table, so an unmigrated one is enough). The
 * shared guard (`../test-support/live-database`) refuses `postgres`, run
 * databases and any database that holds knowledge or run bookkeeping; the
 * suite never connects to whatever DATABASE_URL names.
 */
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import runtimeDefaults from "../../../../config/runtime-defaults.json" with {
  type: "json",
};
import { localTestDatabaseUrl, openScratchDatabase } from "../test-support/live-database";
import { readerTextMentionPattern, readerTextMentionPatterns } from "./text";

const CHARACTERS = [
  ..."orenvalqiumst", ..."ORENV", ..."0123", " ", " ", "'", "’", "-",
  ..."é", "ß", "Ω", "ж", "İ", "中",
  ...".*+?^${}()|[]\\",
];
const name = fc
  .array(fc.constantFrom(...CHARACTERS), { minLength: 1, maxLength: 10 })
  .map((characters) => characters.join(""))
  .filter((value) => value.trim().length > 0);
const names = fc.uniqueArray(name, { minLength: 1, maxLength: 80 });
/** Text made of some of the names (case-changed or not) and filler. */
const textFor = (pool: readonly string[]) =>
  fc
    .array(
      fc.oneof(
        fc.constantFrom(...pool),
        fc.constantFrom(...pool).map((value) => value.toLocaleUpperCase()),
        fc.array(fc.constantFrom(...CHARACTERS), { maxLength: 6 }).map((characters) => characters.join("")),
      ),
      { maxLength: 6 },
    )
    .map((parts) => parts.join(""));
const namesAndTexts = names.chain((pool) =>
  fc.tuple(fc.constant(pool), fc.array(textFor(pool), { minLength: 1, maxLength: 6 })),
);

const javascript = (pattern: string) =>
  new RegExp(pattern.replaceAll("[:alnum:]", "\\p{L}\\p{N}"), "iu");

describe("readerTextMentionPatterns", () => {
  it("keeps every name exactly once, in at most 16 patterns of at most 32 names below 512", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2000 }), (count) => {
        const pool = Array.from({ length: count }, (_, index) => `n${index}`);
        const patterns = readerTextMentionPatterns(pool);
        const branches = patterns.flatMap((pattern) =>
          pattern.slice("(^|[^[:alnum:]])(?:".length, -")([^[:alnum:]]|$)".length).split("|"),
        );
        expect(branches).toEqual(pool);
        expect(patterns.length).toBeLessThanOrEqual(16);
        if (count <= 512) expect(patterns.length).toBe(Math.ceil(count / 32));
      }),
      { numRuns: 200 },
    );
  }, 60_000);

  it("matches a text exactly when one name's own pattern does", () => {
    fc.assert(
      fc.property(namesAndTexts, ([pool, texts]) => {
        const separate = pool.map((value) => javascript(readerTextMentionPattern(value)));
        const combined = readerTextMentionPatterns(pool).map(javascript);
        for (const text of texts) {
          expect(combined.some((pattern) => pattern.test(text))).toBe(
            separate.some((pattern) => pattern.test(text)),
          );
        }
      }),
      { numRuns: 300 },
    );
  }, 60_000);
});

const scratch = process.env.RETRIEVAL_ORDER_TEST_DATABASE;

describe.skipIf(!scratch)("readerTextMentionPatterns in Postgres", () => {
  let database: Awaited<ReturnType<typeof openScratchDatabase>> | undefined;
  beforeAll(async () => {
    database = await openScratchDatabase(
      localTestDatabaseUrl(scratch!, process.env.DATABASE_URL ?? runtimeDefaults.databaseUrl),
    );
  });
  afterAll(() => database?.connection.end());

  it("matches under ~* any(...) exactly the texts the per-name patterns match", async () => {
    const client = database!.connection;
    await fc.assert(
      fc.asyncProperty(namesAndTexts, async ([pool, texts]) => {
        const [row] = await client`
          select coalesce(bool_and(
            (text ~* any(${pool.map(readerTextMentionPattern)}::text[]))
            = (text ~* any(${readerTextMentionPatterns(pool)}::text[]))
          ), true) as same
          from unnest(${texts}::text[]) as text`;
        expect(row?.same).toBe(true);
      }),
      { numRuns: 150 },
    );
  }, 60_000);
});
