import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabase, createReaderScope, getEntityPage, loadVisibleReaderTopics, resolveReaderScope } from "@lotm/db";
import { articleMilestones, ensureEntityDigestFresh, getChapterRecap } from "@lotm/reader-gen";
import type { IngestionConfig } from "../config";
import { generateReaderContentBoundary } from "./reader-content";

vi.mock("@lotm/db", async (original) => ({
  ...await original<typeof import("@lotm/db")>(),
  createDatabase: vi.fn(), resolveReaderScope: vi.fn(),
  loadVisibleReaderTopics: vi.fn(), getEntityPage: vi.fn(),
}));
vi.mock("@lotm/reader-gen", async (original) => ({
  ...await original<typeof import("@lotm/reader-gen")>(),
  getChapterRecap: vi.fn(), articleMilestones: vi.fn(), ensureEntityDigestFresh: vi.fn(),
}));
const config = {
  DATABASE_URL: "unused", BOOK_SLUG: "test", LLM_CHAT_PROVIDER: "ollama",
  OLLAMA_BASE_URL: "http://127.0.0.1:11434", OLLAMA_EXTRACTION_MODEL: "gemma4:31b-mlx",
  OLLAMA_VISION_MODEL: "vision", OLLAMA_EMBEDDING_MODEL: "embedding", OLLAMA_EMBEDDING_DIMENSIONS: 1024,
} as IngestionConfig;
const scope = createReaderScope({bookId: "book", bookSlug: "test", requestedChapter: 1, publishedThroughChapter: 1});
const end = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("READER_LOCAL_WRITER", "1");
  vi.stubEnv("READER_BOUNDARY_CONTENT", "1");
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  const query = {from: vi.fn().mockReturnThis(), where: vi.fn().mockResolvedValue([{entityId: "mirror"}])};
  vi.mocked(createDatabase).mockReturnValue({
    db: {selectDistinct: () => query}, connection: {end},
  } as unknown as ReturnType<typeof createDatabase>);
  vi.mocked(resolveReaderScope).mockResolvedValue(scope);
  vi.mocked(loadVisibleReaderTopics).mockResolvedValue({
    topics: [{entityId: "mirror", slug: "mirror"}],
  } as Awaited<ReturnType<typeof loadVisibleReaderTopics>>);
  vi.mocked(getEntityPage).mockResolvedValue({topic: {entityId: "mirror"}} as Awaited<ReturnType<typeof getEntityPage>>);
  vi.mocked(articleMilestones).mockReturnValue([1]);
  vi.mocked(getChapterRecap).mockResolvedValue({chapter: 1, body: "A mirror cracked.", mentions: []});
  vi.mocked(ensureEntityDigestFresh).mockResolvedValue({generated: true, digest: {status: "Cracked.", portrait: "A cracked mirror.", asOfChapter: 1}});
});
afterEach(() => {vi.restoreAllMocks(); vi.unstubAllEnvs();});

describe("boundary reader writer", () => {
  it("generates recaps and changed digests locally without a Gateway key", async () => {
    await generateReaderContentBoundary(config, 1);
    expect(getChapterRecap).toHaveBeenCalledOnce();
    const writer = vi.mocked(getChapterRecap).mock.calls[0]![3];
    expect(writer).toMatchObject({LLM_CHAT_PROVIDER: "ollama", OLLAMA_EXTRACTION_MODEL: "gemma4:31b-mlx"});
    expect(writer).not.toHaveProperty("DATABASE_URL");
    expect(vi.mocked(ensureEntityDigestFresh).mock.calls[0]![1]).toBe(writer);
    expect(end).toHaveBeenCalledOnce();
  });

  it("does not fall back to Gateway after a local recap failure and still generates digests", async () => {
    vi.mocked(getChapterRecap).mockRejectedValue(new Error("LOCAL_UNAVAILABLE"));
    await generateReaderContentBoundary({...config, AI_GATEWAY_API_KEY: "unused-test-key"}, 1);
    expect(getChapterRecap).toHaveBeenCalledOnce();
    expect(vi.mocked(ensureEntityDigestFresh).mock.calls[0]![1].LLM_CHAT_PROVIDER).toBe("ollama");
    expect(end).toHaveBeenCalledOnce();
  });

  it("preserves the publication boundary without model work", async () => {
    vi.mocked(resolveReaderScope).mockResolvedValue(null);
    await generateReaderContentBoundary(config, 1);
    expect(getChapterRecap).not.toHaveBeenCalled();
    expect(ensureEntityDigestFresh).not.toHaveBeenCalled();
    expect(end).toHaveBeenCalledOnce();
  });

  it("keeps the existing stage-disable switch", async () => {
    vi.stubEnv("READER_BOUNDARY_CONTENT", "0");
    await generateReaderContentBoundary(config, 1);
    expect(createDatabase).not.toHaveBeenCalled();
  });

  it("skips the explicit remote rollback without a key", async () => {
    vi.stubEnv("READER_LOCAL_WRITER", "0");
    await generateReaderContentBoundary(config, 1);
    expect(createDatabase).not.toHaveBeenCalled();
  });

  it("restores the former Gateway writer only when explicitly selected", async () => {
    vi.stubEnv("READER_LOCAL_WRITER", "0");
    await generateReaderContentBoundary({...config, AI_GATEWAY_API_KEY: "test-key"}, 1);
    expect(vi.mocked(getChapterRecap).mock.calls[0]![3]).toMatchObject({LLM_CHAT_PROVIDER: "vercel-ai-gateway", AI_GATEWAY_REASONING_EFFORT: "low"});
  });
});
