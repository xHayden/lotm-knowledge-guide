import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Database, ReaderEntityPage, ReaderScope } from "@lotm/db";

const getEntityPageForEntity = vi.fn();
vi.mock("@lotm/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@lotm/db")>()),
  getEntityPageForEntity: (...args: unknown[]) => getEntityPageForEntity(...args),
}));
const structuredChat = vi.fn();
vi.mock("@lotm/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@lotm/llm")>()),
  structuredChat: (...args: unknown[]) => structuredChat(...args),
}));
vi.mock("@lotm/llm/audit", () => ({
  auditScope: (_scope: unknown, run: () => unknown) => run(),
  auditOperation: (_operation: string, _input: unknown, run: () => unknown) => run(),
}));

const {
  digestInput,
  digestInputHash,
  digestSourcePage,
  ensureEntityDigestFresh,
  generateEntityDigest,
} = await import("./entity-digest-core");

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

// The producers, not just the helper: a digest row keyed by milestone M is
// served to every reader from M on, so whichever later scope asks for it,
// generation input and the freshness hash must both come from the article as
// of M (90d9738). Reverting either producer to the request page re-opens the
// later-chapter leak into prose an earlier reader sees.
describe("digest producers asked from a later chapter", () => {
  const model = {
    OLLAMA_BASE_URL: "http://127.0.0.1:11434", OLLAMA_EXTRACTION_MODEL: "local-test-model",
    OLLAMA_VISION_MODEL: "vision", OLLAMA_EMBEDDING_MODEL: "embedding", OLLAMA_EMBEDDING_DIMENSIONS: 1024,
  };
  const later = pageAt(2, [{ chapter: 2, text: "later mention" }]);
  const atMilestone = pageAt(1, []);
  const milestoneHash = digestInputHash(digestInput(atMilestone, 1));
  const laterHash = digestInputHash(digestInput(later, 1));

  function memoryDatabase(stored: Record<string, unknown> | null) {
    const writes: Array<Record<string, unknown>> = [];
    const query = {
      from: () => query, where: () => query, orderBy: () => query,
      limit: async () => (stored ? [stored] : []),
    };
    const memory = {
      select: () => query,
      insert: () => ({
        values: (row: Record<string, unknown>) => ({
          onConflictDoUpdate: async () => { writes.push(row); },
        }),
      }),
    } as unknown as Database;
    return { db: memory, writes };
  }
  const storedRow = (inputHash: string) => ({
    entityId: "tingen", asOfChapter: 1, status: "stored status", portrait: "stored portrait",
    inputHash, updatedAt: new Date(0),
  });

  beforeEach(() => {
    getEntityPageForEntity.mockReset();
    getEntityPageForEntity.mockResolvedValue(atMilestone);
    structuredChat.mockReset();
    structuredChat.mockResolvedValue({
      status: "Tingen is a city as of the first chapter, with nothing further known.",
      portrait: "A city.",
    });
  });

  it("writes the digest from the milestone page, with the milestone page's hash", async () => {
    const { db: memory, writes } = memoryDatabase(null);
    await generateEntityDigest(memory, model, scopeAt(2), later, 1);
    const prompt = JSON.stringify(structuredChat.mock.calls[0]?.[2]);
    expect(prompt).not.toContain("Franky");
    expect(prompt).not.toContain("later mention");
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ asOfChapter: 1, inputHash: milestoneHash });
  });

  it("keeps a digest that matches the milestone page, however the later page differs", async () => {
    const { db: memory, writes } = memoryDatabase(storedRow(milestoneHash));
    const result = await ensureEntityDigestFresh(memory, model, scopeAt(2), later, 1);
    expect(result.generated).toBe(false);
    expect(structuredChat).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it("regenerates a digest that was hashed from a later page", async () => {
    const { db: memory, writes } = memoryDatabase(storedRow(laterHash));
    const result = await ensureEntityDigestFresh(memory, model, scopeAt(2), later, 1);
    expect(result.generated).toBe(true);
    expect(writes[0]).toMatchObject({ inputHash: milestoneHash });
  });
});
