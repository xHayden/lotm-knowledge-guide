/**
 * Search reads every result's article in one batch (`loadReaderSearchPages`)
 * instead of one `getEntityPage` per result. The batch must pick the same
 * name row for a slug and the same first row per page as the per-page
 * statements, and defer to `getEntityPage` whenever the database's order of
 * tied rows would decide. The database check compares the two paths on the
 * first 120 Chapter 8 pages of the corpus named by
 * READER_SEARCH_CORPUS_DATABASE_URL (opt-in) and skips otherwise. Invented slugs and values.
 */
import fc from "fast-check";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import runtimeDefaults from "../../../../config/runtime-defaults.json" with {
  type: "json",
};
import { createDatabase } from "../client";
import { checkedLocalTestDatabaseUrl } from "../test-support/live-database";
import type { ReaderEntityPage } from "./contracts";
import { getAllReaderTopics, getEntityPage, resolveReaderScope } from "./repository";
import {
  firstPerPage,
  loadReaderSearchPages,
  pickReaderSourceName,
  readerSearchConnectionLineEnabled,
  readerSearchPage,
  tiedFirstRow,
  type RankedRow,
} from "./search-pages";

const runs = { numRuns: 400 };
const SLUGS = ["oren-vale", "copper-quill", "harbor"];
const hex = fc.constantFrom(..."0123456789abcdef");
const uuid = fc
  .array(hex, { minLength: 32, maxLength: 32 })
  .map((digits) => {
    const value = digits.join("");
    return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
  });
const nameRow = fc.record({
  slug: fc.constantFrom(...SLUGS),
  artifactSlug: fc.option(fc.constantFrom(...SLUGS), { nil: null }),
  nameId: fc.oneof(uuid, fc.constantFrom("00000000-0000-4000-8000-000000000001")),
});

describe("pickReaderSourceName", () => {
  it("picks the row resolveReaderPageSourceName's ORDER BY puts first", () => {
    fc.assert(
      fc.property(fc.array(nameRow, { maxLength: 12 }), fc.constantFrom(...SLUGS), (rows, slug) => {
        // The statement: rows matching either slug, ordered by
        // `case when artifact slug = slug then 0 else 1 end`, then name id
        // as Postgres orders uuids (by bytes), first row.
        const bytes = (id: string) => Buffer.from(id.replaceAll("-", ""), "hex");
        const expected = rows
          .filter((row) => row.artifactSlug === slug || row.slug === slug)
          .map((row, index) => ({ row, index }))
          .sort(
            (left, right) =>
              (left.row.artifactSlug === slug ? 0 : 1) - (right.row.artifactSlug === slug ? 0 : 1) ||
              Buffer.compare(bytes(left.row.nameId), bytes(right.row.nameId)) ||
              left.index - right.index,
          )[0]?.row;
        expect(pickReaderSourceName(rows, slug)).toBe(expected);
      }),
      runs,
    );
  }, 60_000);
});

describe("firstPerPage", () => {
  // A page's full row set; the statement returns the first two in some order
  // consistent with its ORDER BY (ties in any order).
  const page = fc.array(
    fc.record({ key: fc.integer({ min: 0, max: 3 }), value: fc.constantFrom("lantern", "orchard", "comet") }),
    { maxLength: 6 },
  );

  it("returns a value only when every row tied for first has it, and is never wrong", () => {
    fc.assert(
      fc.property(fc.array(page, { maxLength: 5 }), fc.nat(), (pages, seed) => {
        const returned: RankedRow[] = [];
        pages.forEach((rows, pageIndex) => {
          // Any order the database may choose among equal keys.
          const ordered = rows
            .map((row, index) => ({ row, tieBreak: (index * 7919 + seed) % 13 }))
            .sort((left, right) => left.row.key - right.row.key || left.tieBreak - right.tieBreak)
            .slice(0, 2);
          ordered.forEach(({ row }, position) =>
            returned.push({ pageKey: `p${pageIndex}`, position: position + 1, value: row.value, rankKey: String(row.key) }),
          );
        });
        const first = firstPerPage(returned);
        pages.forEach((rows, pageIndex) => {
          const result = first.get(`p${pageIndex}`);
          if (rows.length === 0) return expect(result).toBeUndefined();
          const minimum = Math.min(...rows.map((row) => row.key));
          const tiedForFirst = rows.filter((row) => row.key === minimum);
          if (result === tiedFirstRow) expect(tiedForFirst.length).toBeGreaterThan(1);
          else expect(tiedForFirst.every((row) => row.value === result)).toBe(true);
          if (tiedForFirst.length === 1) expect(result).toBe(tiedForFirst[0]!.value);
        });
      }),
      runs,
    );
  }, 60_000);
});

describe("readerSearchPage's evidence line", () => {
  // The rows the line reads, each a list the article shows; texts are unique.
  const SECTIONS = [
    "observations",
    "structuredDetails",
    "relationships",
    "structuredConnections",
    "contextualMentions",
  ] as const;
  type Section = (typeof SECTIONS)[number];
  const pageArbitrary = fc
    .record({
      summary: fc.option(fc.constant("An invented summary."), { nil: null }),
      counts: fc.tuple(...SECTIONS.map(() => fc.integer({ min: 0, max: 2 }))),
    })
    .map(({ summary, counts }) => {
      const rows = Object.fromEntries(
        SECTIONS.map((section, index) => [
          section,
          Array.from({ length: counts[index]! }, (_, row) => ({
            id: `${section}-${row}`,
            text: `Invented ${section} line ${row}.`,
          })),
        ]),
      ) as Record<Section, Array<{ id: string; text: string }>>;
      const page = {
        topic: { entityId: "entity-1", slug: "copper-quill", name: "Copper Quill", firstKnownChapter: 1 },
        summary,
        aliases: [],
        ...rows,
      } as unknown as ReaderEntityPage;
      return { page, rows };
    });

  it("is the first shown row of facts, typed connections, then Context, and never another text", () => {
    fc.assert(
      fc.property(pageArbitrary, ({ page, rows }) => {
        const shown = SECTIONS.flatMap((section) => rows[section].map((row) => row.text));
        const line = readerSearchPage(page, { connectionLine: true }).evidence;
        expect(line).toBe(shown[0] ?? null);
        // A page that lists any of these rows always has a line.
        expect(line === null).toBe(shown.length === 0);
        // The former line skipped structured connections only.
        const former = SECTIONS.filter((section) => section !== "structuredConnections")
          .flatMap((section) => rows[section].map((row) => row.text));
        expect(readerSearchPage(page, { connectionLine: false }).evidence).toBe(former[0] ?? null);
      }),
      runs,
    );
  });

  it("gives a page known only through a connection its connection as its line", () => {
    const page = {
      topic: { entityId: "entity-1", slug: "copper-quill", name: "Copper Quill", firstKnownChapter: 2 },
      summary: null,
      aliases: [],
      observations: [],
      structuredDetails: [],
      relationships: [],
      structuredConnections: [{ id: "detail-1", text: "Oren Vale studied there for two winters." }],
      contextualMentions: [],
    } as unknown as ReaderEntityPage;
    expect(readerSearchPage(page, { connectionLine: true }).evidence).toBe(
      "Oren Vale studied there for two winters.",
    );
    expect(readerSearchPage(page, { connectionLine: false }).evidence).toBeNull();
  });

  it("reads READER_SEARCH_CONNECTION_LINE: on unless 0", () => {
    expect(readerSearchConnectionLineEnabled({})).toBe(true);
    expect(readerSearchConnectionLineEnabled({ READER_SEARCH_CONNECTION_LINE: "1" })).toBe(true);
    expect(readerSearchConnectionLineEnabled({ READER_SEARCH_CONNECTION_LINE: "0" })).toBe(false);
  });
});

// Opt-in only: point READER_SEARCH_CORPUS_DATABASE_URL at a scratch clone of a
// finished run. The suite must never read whatever database DATABASE_URL names.
// It only reads and needs a corpus, so the shared guard's name and endpoint
// policy applies (no `postgres`, run, legacy or restore database) but not its
// empty-database check.
const databaseUrl = process.env.READER_SEARCH_CORPUS_DATABASE_URL
  ? checkedLocalTestDatabaseUrl(process.env.READER_SEARCH_CORPUS_DATABASE_URL)
  : undefined;
const probe = databaseUrl ? postgres(databaseUrl, { max: 1, connect_timeout: 3, onnotice: () => {} }) : null;
const reachable = probe ? await probe`select 1`.then(() => true, () => false) : false;
await probe?.end();
const connection = reachable && databaseUrl ? createDatabase(databaseUrl, { maxConnections: 4 }) : null;
const scope = connection
  ? await resolveReaderScope(connection.db, runtimeDefaults.bookSlug, 8).catch(() => null)
  : null;
afterAll(() => connection?.connection.end());

describe.runIf(scope !== null)("loadReaderSearchPages against getEntityPage", () => {
  it("shows the same search line for every page read", async () => {
    const db = connection!.db;
    const topics = (await getAllReaderTopics(db, scope!)).slice(0, 120);
    const slugs = topics.map((topic) => topic.slug);
    const batched = await loadReaderSearchPages(db, scope!, slugs, (slug) => getEntityPage(db, scope!, slug));
    for (const slug of slugs) {
      const page = await getEntityPage(db, scope!, slug);
      const expected = page ? readerSearchPage(page) : null;
      const actual = batched.get(slug) ?? null;
      // The evidence line is read only when the summary is empty, and the
      // name boost reads the names as a set.
      const shown = (value: typeof actual) =>
        value && {
          ...value,
          names: [...value.names].sort(),
          evidence: value.summary ? null : value.evidence,
        };
      expect(shown(actual), slug).toEqual(shown(expected));
    }
  }, 120_000);
});
