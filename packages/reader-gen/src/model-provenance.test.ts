import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  chapterRecaps,
  createReaderScope,
  entityDigests,
  getMentionedReaderTopics,
  resolveReaderScope,
  type Database,
  type ReaderEntityPage,
} from "@lotm/db";
import { defaultAIGatewayModel, structuredChat } from "@lotm/llm";
import { generateEntityDigest, type DigestModelConfig } from "./entity-digest-core";
import { getChapterRecap } from "./recaps";

vi.mock("@lotm/llm", async (original) => ({
  ...await original<typeof import("@lotm/llm")>(),
  structuredChat: vi.fn(),
}));
vi.mock("@lotm/db", async (original) => ({
  ...await original<typeof import("@lotm/db")>(),
  resolveReaderScope: vi.fn(),
  getMentionedReaderTopics: vi.fn(),
}));
vi.mock("@lotm/llm/audit", () => ({
  auditScope: (_scope: unknown, run: () => unknown) => run(),
  auditOperation: (_operation: string, _input: unknown, run: () => unknown) => run(),
}));

const scope = createReaderScope({
  bookId: "book", bookSlug: "test", requestedChapter: 1, publishedThroughChapter: 1,
});
const page: ReaderEntityPage = {
  topic: {entityId: "mirror", slug: "mirror", name: "Mirror", kind: "item", firstKnownChapter: 1},
  chapter: 1, overviewStatus: "evidence_fallback", summary: null, summaryChapter: null,
  summaryHistory: [], keyPoints: [], aliases: [], observations: [], structuredDetails: [],
  structuredConnections: [], relationships: [], contextualMentions: [], chapterUpdates: [],
};
const local: DigestModelConfig = {
  OLLAMA_BASE_URL: "http://127.0.0.1:11434", OLLAMA_EXTRACTION_MODEL: "gemma4:31b-mlx",
  OLLAMA_VISION_MODEL: "vision", OLLAMA_EMBEDDING_MODEL: "embedding", OLLAMA_EMBEDDING_DIMENSIONS: 1024,
};

function memoryDatabase() {
  const writes: Array<{table: unknown; row: Record<string, unknown>}> = [];
  const query = {
    from: vi.fn().mockReturnThis(), innerJoin: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockResolvedValue([{text: "Mara found a cracked mirror."}]),
    limit: vi.fn(async () => writes.filter(w => w.table === chapterRecaps).map(w => w.row)),
  };
  const db = {
    select: () => query,
    insert: (table: unknown) => ({values: (row: Record<string, unknown>) => ({
      onConflictDoUpdate: async () => {writes.push({table, row});},
      onConflictDoNothing: async () => {writes.push({table, row});},
    })}),
  } as unknown as Database;
  return {db, writes};
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("READER_DIGEST_LOCAL_NO_THINK", "1");
  vi.mocked(resolveReaderScope).mockResolvedValue(scope);
  vi.mocked(getMentionedReaderTopics).mockResolvedValue([]);
  vi.mocked(structuredChat).mockResolvedValue({
    status: "The mirror is cracked.", portrait: "Mara has found a cracked mirror.", recap: "Mara found a cracked mirror.",
  });
});
afterEach(() => vi.unstubAllEnvs());

describe.each([
  {name: "local with an inactive Gateway model", config: {...local, AI_GATEWAY_MODEL: "remote-inactive"}, expected: "gemma4:31b-mlx"},
  {name: "explicit Gateway", config: {...local, LLM_CHAT_PROVIDER: "vercel-ai-gateway" as const, AI_GATEWAY_MODEL: "remote-selected"}, expected: "remote-selected"},
  {name: "Gateway with its default model", config: {...local, LLM_CHAT_PROVIDER: "vercel-ai-gateway" as const}, expected: defaultAIGatewayModel},
])("reader model provenance: $name", ({config, expected}) => {
  it("stores the digest's active model, not an inactive setting", async () => {
    const {db, writes} = memoryDatabase();
    await generateEntityDigest(db, config, scope, page, 1);
    expect(vi.mocked(structuredChat).mock.calls[0]?.[0]).toBe(config);
    expect(vi.mocked(structuredChat).mock.calls[0]?.[3]?.think).toBe(
      config.LLM_CHAT_PROVIDER === "vercel-ai-gateway" ? "low" : false,
    );
    expect(writes).toHaveLength(1);
    expect(writes[0]?.table).toBe(entityDigests);
    expect(writes[0]?.row.model).toBe(expected);
  });

  it("stores the recap's active model, not an inactive setting", async () => {
    const {db, writes} = memoryDatabase();
    const result = await getChapterRecap(db, scope, 1, config);
    expect(result?.body).toBe("Mara found a cracked mirror.");
    expect(vi.mocked(structuredChat).mock.calls[0]?.[0]).toBe(config);
    expect(vi.mocked(structuredChat).mock.calls[0]?.[3]?.think).toBeUndefined();
    expect(writes).toHaveLength(1);
    expect(writes[0]?.table).toBe(chapterRecaps);
    expect(writes[0]?.row.model).toBe(expected);
  });
});

it("restores the former local digest thinking policy without switching providers", async () => {
  vi.stubEnv("READER_DIGEST_LOCAL_NO_THINK", "0");
  const {db} = memoryDatabase();
  await generateEntityDigest(db, local, scope, page, 1);
  expect(vi.mocked(structuredChat).mock.calls[0]?.[0]).toBe(local);
  expect(vi.mocked(structuredChat).mock.calls[0]?.[3]).toMatchObject({
    operation: "entity_digest", think: "low", numPredict: 4096, timeoutMs: 180_000,
  });
});
