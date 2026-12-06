import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReaderEntityPage, ReaderScope } from "@lotm/db";

const readEntityDigest = vi.fn();
const digestSourcePage = vi.fn();
const generateEntityDigest = vi.fn();
vi.mock("./database", () => ({ db: {} }));
vi.mock("./gateway", () => ({ readerWriterConfig: () => ({ OLLAMA_EXTRACTION_MODEL: "local-test-model" }) }));
vi.mock("@lotm/reader-gen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@lotm/reader-gen")>()),
  readEntityDigest: (...args: unknown[]) => readEntityDigest(...args),
  digestSourcePage: (...args: unknown[]) => digestSourcePage(...args),
  generateEntityDigest: (...args: unknown[]) => generateEntityDigest(...args),
}));

const { digestInput, digestInputHash } = await import("@lotm/reader-gen");
const { ensureEntityDigest } = await import("./entity-digest");

const scopeAt = (chapter: number) =>
  ({ bookId: "book", bookSlug: "lotm", chapter, publishedThroughChapter: 20 }) as ReaderScope;
const pageAt = (entityId: string, chapter: number, mentions: Array<{ chapter: number; text: string }>) =>
  ({
    topic: { entityId, slug: entityId, name: "Tingen", firstKnownChapter: 1 },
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

const storedRow = (entityId: string, inputHash: string) => ({
  entityId, asOfChapter: 1, status: "stored status", portrait: "stored portrait",
  // Older than the regeneration cooldown, so only a hash check can keep it.
  inputHash, updatedAt: new Date(0),
});

// 90d9738, request path: a later-chapter view must not judge the milestone
// digest fresh against its OWN page. A row hashed from a later page (what the
// unfixed lazy path wrote, carrying later mentions) matches that later page
// exactly, so a same-scope check would keep serving it to milestone readers.
describe("app digest freshness from a later chapter", () => {
  beforeEach(() => {
    readEntityDigest.mockReset();
    digestSourcePage.mockReset();
    generateEntityDigest.mockReset();
    generateEntityDigest.mockResolvedValue({ status: "regenerated", portrait: "regenerated", asOfChapter: 1 });
  });

  it("regenerates a digest hashed from the later page instead of serving it as fresh", async () => {
    const later = pageAt("tingen-a", 2, [{ chapter: 2, text: "later mention" }]);
    const atMilestone = pageAt("tingen-a", 1, []);
    readEntityDigest.mockResolvedValue(storedRow("tingen-a", digestInputHash(digestInput(later, 1))));
    digestSourcePage.mockResolvedValue(atMilestone);

    const result = await ensureEntityDigest(scopeAt(2), later, 1);

    expect(result.generated).toBe(true);
    expect(generateEntityDigest).toHaveBeenCalledTimes(1);
  });

  it("keeps a digest that matches the milestone page without regenerating it", async () => {
    const later = pageAt("tingen-b", 2, [{ chapter: 2, text: "later mention" }]);
    const atMilestone = pageAt("tingen-b", 1, []);
    readEntityDigest.mockResolvedValue(storedRow("tingen-b", digestInputHash(digestInput(atMilestone, 1))));
    digestSourcePage.mockResolvedValue(atMilestone);

    const result = await ensureEntityDigest(scopeAt(2), later, 1);

    expect(result.generated).toBe(false);
    expect(result.digest?.status).toBe("stored status");
    expect(generateEntityDigest).not.toHaveBeenCalled();
  });

  it("serves a matching digest at the milestone itself without reloading any page", async () => {
    const atMilestone = pageAt("tingen-c", 1, []);
    readEntityDigest.mockResolvedValue(storedRow("tingen-c", digestInputHash(digestInput(atMilestone, 1))));

    const result = await ensureEntityDigest(scopeAt(1), atMilestone, 1);

    expect(result).toEqual({
      digest: { status: "stored status", portrait: "stored portrait", asOfChapter: 1 },
      generated: false,
    });
    expect(digestSourcePage).not.toHaveBeenCalled();
    expect(generateEntityDigest).not.toHaveBeenCalled();
  });
});
