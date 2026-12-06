import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it } from "vitest";
import type { Database } from "../client";
import type { ReaderIdentityIndex } from "./identity";
import { getReaderPagesWithContent } from "./repository";
import { createReaderScope } from "./scope";

const scope = createReaderScope({
  bookId: "book-id",
  bookSlug: "test-book",
  requestedChapter: 8,
  publishedThroughChapter: 8,
});

// One page per kind of content an article can show, plus one with none.
const headings: Record<string, string> = {
  fact: "Klein",
  connected: "Tingen",
  summarized: "Benson",
  mentioned: "Rome",
  empty: "Jotun1",
};

const identity = {
  resolve: (entityId: string) => ({
    canonicalEntityId: entityId,
    memberEntityIds: [entityId],
    canonicalName: headings[entityId]
      ? { displayName: headings[entityId] }
      : null,
    secondaryNames: [],
    canonicalizeReaderReferences: false,
  }),
} as unknown as ReaderIdentityIndex;

function fixture() {
  const contextQueries: unknown[][] = [];
  const db = drizzle(async (query, params) => {
    const table = (name: string) => query.includes(`from "knowledge"."${name}"`);
    if (query.includes("~*")) {
      contextQueries.push(params);
      // Another entity's claim names "Rome"; nothing names "Jotun1".
      return { rows: params.some((value) => String(value).includes("Rome")) ? [["claim-1"]] : [] };
    }
    if (table("observations")) return { rows: [["fact"]] };
    if (table("structured_observations")) return { rows: [["other", "connected"]] };
    if (table("relationship_observations")) return { rows: [] };
    if (table("entity_snapshots")) return { rows: [["summarized"]] };
    if (table("entity_names")) {
      return { rows: [["mentioned", "Rome", "name"], ["empty", "Jotun1", "name"]] };
    }
    throw new Error(`Unexpected page-content query: ${query}`);
  }) as unknown as Database;
  return { db, contextQueries };
}

// Run f, Chapter 8: 13 of 189 index articles rendered a heading and nothing
// else. The index hides a page only when every part of its article is empty.
describe("getReaderPagesWithContent", () => {
  it("finds own facts, connections, summaries and Context rows, and nothing for an empty page", async () => {
    const { db } = fixture();
    const pages = await getReaderPagesWithContent(db, scope, identity, Object.keys(headings));
    expect([...pages].sort()).toEqual(["connected", "fact", "mentioned", "summarized"]);
  });

  it("checks Context rows only for pages the other counts left empty", async () => {
    const { db, contextQueries } = fixture();
    await getReaderPagesWithContent(db, scope, identity, Object.keys(headings));
    // Two tables per remaining page: observations and structured details.
    expect(contextQueries).toHaveLength(4);
    const searched = contextQueries.flat().map(String).join(" ");
    expect(searched).toContain("Rome");
    expect(searched).toContain("Jotun1");
    expect(searched).not.toContain("Klein");
  });

  it("keeps a page with no canonical name rather than judge it", async () => {
    const { db } = fixture();
    const pages = await getReaderPagesWithContent(db, scope, identity, ["unnamed"]);
    expect(pages.has("unnamed")).toBe(true);
  });
});
