import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Database, ReaderEntityPage, ReaderScope } from "@lotm/db";

const getEntityPageForEntity = vi.fn();
vi.mock("@lotm/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@lotm/db")>()),
  getEntityPageForEntity: (...args: unknown[]) => getEntityPageForEntity(...args),
}));

const { digestInput, digestSourcePage } = await import("./entity-digest-core");

const db = {} as Database;
const scopeAt = (chapter: number) =>
  ({ bookId: "book", bookSlug: "lotm", chapter, publishedThroughChapter: 20 }) as ReaderScope;
const pageAt = (chapter: number, mentions: Array<{ chapter: number; text: string }>) =>
  ({
    topic: { entityId: "tingen", slug: "tingen", name: "Tingen", firstKnownChapter: 1 },
    chapter,
    summary: null,
    summaryHistory: [],
    chapterUpdates: [],
    observations: [],
    structuredDetails: [],
    relationships: [],
    contextualMentions: mentions.map((mention, index) => ({
      ...mention,
      id: `m${index}`,
      sequence: index,
      kind: "observation",
      sourceTopic: { entityId: "franky", slug: "franky", name: "Mr. Franky", firstKnownChapter: 2 },
    })),
    aliases: [],
  }) as unknown as ReaderEntityPage;

describe("digest source page", () => {
  beforeEach(() => getEntityPageForEntity.mockReset());

  it("uses the request page when the reader is at the milestone", async () => {
    const page = pageAt(1, []);
    expect(await digestSourcePage(db, scopeAt(1), page, 1)).toBe(page);
    expect(getEntityPageForEntity).not.toHaveBeenCalled();
  });

  it("reloads the article as of the milestone when asked from a later chapter", async () => {
    // A Chapter 2 reader sees a Chapter 2 mention on an article whose last
    // milestone is Chapter 1. The digest stored at Chapter 1 is also served to
    // Chapter 1 readers, so it must not be written from the Chapter 2 page.
    const later = pageAt(2, [{ chapter: 2, text: "later mention" }]);
    const atMilestone = pageAt(1, []);
    getEntityPageForEntity.mockResolvedValue(atMilestone);

    const source = await digestSourcePage(db, scopeAt(2), later, 1);

    expect(getEntityPageForEntity).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ chapter: 1, bookId: "book" }),
      "tingen",
    );
    expect(source).toBe(atMilestone);
    expect(digestInput(source!, 1).mentions).toEqual([]);
    expect(JSON.stringify(digestInput(source!, 1))).not.toContain("Franky");
    // The unfixed behavior this replaces: the later page leaks into input M.
    expect(JSON.stringify(digestInput(later, 1))).toContain("Franky");
  });

  it("returns null when the entity has no visible article at the milestone", async () => {
    getEntityPageForEntity.mockResolvedValue(null);
    expect(await digestSourcePage(db, scopeAt(5), pageAt(5, []), 3)).toBeNull();
  });
});
