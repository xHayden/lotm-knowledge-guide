import { describe, expect, it, vi } from "vitest";
import type { ReaderEntityPage } from "@lotm/db";
import type { IngestionConfig } from "../config";
import { editorialSummaryLengthCap } from "../pipeline/snapshots";
import { auditReaderArticles, maximumEditorialSummaryLength } from "./articles";

// f264c60: the article audit flagged every model summary of 901-1,600
// characters as SUMMARY_TOO_LONG. 900 binds only the deterministic fallback;
// the writer's cap is 1,600. The reader is faked below: no database.

const summaryOfLength = (name: string, length: number) => {
  const lead = `${name} is an invented lamplighter of the harbor district.`;
  return (lead + " She trims wicks before dusk.".repeat(Math.ceil(length / 28))).slice(0, length);
};

function page(entityId: string, name: string, summaryLength: number): ReaderEntityPage {
  return {
    topic: { entityId, slug: entityId, name, firstKnownChapter: 1, kind: "person" },
    chapter: 3,
    overviewStatus: "generated",
    summary: summaryOfLength(name, summaryLength),
    summaryChapter: 3,
    summaryHistory: [],
    keyPoints: [],
    aliases: [],
    observations: [],
    structuredDetails: [],
    structuredConnections: [],
    relationships: [],
    contextualMentions: [],
    chapterUpdates: [],
  };
}

const pages = [
  page("between-caps", "Ada Quill", 1_200),
  page("at-writer-cap", "Bram Ostery", 1_600),
  page("above-writer-cap", "Cora Venn", 1_601),
  page("at-fallback-cap", "Dell Marrow", 900),
];

vi.mock("@lotm/db", async (importOriginal) => {
  const original = await importOriginal<typeof import("@lotm/db")>();
  // Every select resolves through this chain: the first (the book) to one row,
  // the duplicate-snapshot and duplicate-presentation groupings to none.
  let selects = 0;
  const chain = (rows: unknown[]) => {
    const query: Record<string, unknown> = {};
    for (const method of ["from", "where", "limit", "groupBy", "having"]) query[method] = () => query;
    query.then = (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve, reject);
    return query;
  };
  return {
    ...original,
    createDatabase: () => ({
      db: { select: () => chain(selects++ === 0 ? [{ id: "invented-book-id", publishedThroughChapter: 3 }] : []) },
      connection: { end: async () => undefined },
    }),
    createReaderScope: (scope: unknown) => scope,
    loadVisiblePreferredNameRows: async () => pages.map((item) => ({
      entityId: item.topic.entityId,
      slug: item.topic.slug,
      name: item.topic.name,
      normalizedName: item.topic.name.toLowerCase(),
      kind: "person",
    })),
    getEntityPage: async (_db: unknown, _scope: unknown, slug: string) =>
      pages.find((item) => item.topic.slug === slug) ?? null,
  };
});

describe("article audit: SUMMARY_TOO_LONG", () => {
  it("binds at the writer's 1,600-character cap, not the fallback's 900", async () => {
    expect(maximumEditorialSummaryLength).toBe(900);
    expect(editorialSummaryLengthCap).toBe(1_600);
    expect(pages.map((item) => item.summary?.length)).toEqual([1_200, 1_600, 1_601, 900]);

    const report = await auditReaderArticles({ BOOK_SLUG: "invented-book", DATABASE_URL: "postgres://127.0.0.1:1/unused" } as IngestionConfig);

    expect(report.canonicalArticles).toBe(pages.length);
    const tooLong = report.failures.filter((failure) => failure.code === "SUMMARY_TOO_LONG").map((failure) => failure.entityId);
    expect(tooLong).toEqual(["above-writer-cap"]);
  });
});
