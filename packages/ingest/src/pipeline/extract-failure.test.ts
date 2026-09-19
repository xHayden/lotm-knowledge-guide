import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IngestionConfig } from "../config";
import type { Historian } from "./historian";
import { extractChapter } from "./extract";

const cache = vi.hoisted(() => ({ keys: [] as Record<string, unknown>[], writes: [] as unknown[] }));
vi.mock("../lib/cache", () => ({
  cachedJsonArtifact: async (input: {
    key: Record<string, unknown>;
    generate: () => Promise<unknown>;
  }) => {
    cache.keys.push(input.key);
    // Reaching recall proves primary completed. Stop before any other model or
    // historian work; this test exercises the production primary failure path.
    if (input.key.phase !== "entities_aliases") throw new Error("TEST_NEXT_PHASE");
    const value = await input.generate();
    cache.writes.push(value);
    return { value, cacheHit: false };
  },
}));

const config = {
  LLM_CHAT_PROVIDER: "ollama",
  OLLAMA_BASE_URL: "http://fixture.invalid",
  OLLAMA_EXTRACTION_MODEL: "fixture-model",
} as IngestionConfig;
const input = {
  config,
  historian: {} as Historian,
  chapter: 1,
  blocks: [{ id: "b1", order: 0, kind: "paragraph" as const,
    text: "Mara arrived.", startCodePoint: 0, endCodePoint: 13 }],
};
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  cache.keys.length = 0;
  cache.writes.length = 0;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("extraction operation failure boundary", () => {
  it.each(["empty", "timeout", "network"])(
    "retries %s three times then stops without an empty artifact", async (failure) => {
      if (failure === "empty") {
        fetchMock.mockImplementation(async () => Response.json({ message: { content: "" } }));
      } else {
        fetchMock.mockRejectedValue(failure === "timeout"
          ? new DOMException("timeout", "TimeoutError") : new TypeError("network"));
      }
      const error = await extractChapter(input).catch((cause: unknown) => cause);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/^EXTRACT_PHASE_ENTITIES_ALIASES:/);
      expect((error as Error).cause).toBeInstanceOf(Error);
      expect(fetchMock).toHaveBeenCalledTimes(4);
      expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).options.seed)).toEqual([42, 43, 44, 45]);
      expect(cache.writes).toEqual([]);
      expect(cache.keys).toHaveLength(1);
      expect(cache.keys[0]).toMatchObject({ failClosed: true });
    },
  );

  it("keeps the uncached legacy fallback behind the explicit flag", async () => {
    fetchMock.mockImplementation(async () => Response.json({ message: { content: "" } }));
    await expect(extractChapter({ ...input, config: { ...config, EXTRACT_FAIL_CLOSED: "0" } }))
      .rejects.toThrow("TEST_NEXT_PHASE");
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(cache.writes).toEqual([]);
    expect(cache.keys[0]).toMatchObject({ failClosed: false });
  });

  it("allows an actual successful empty inventory and caches it", async () => {
    fetchMock.mockImplementation(async () => Response.json({ message: { content: '{"entities":[],"aliases":[]}' } }));
    await expect(extractChapter(input)).rejects.toThrow("TEST_NEXT_PHASE");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cache.writes).toEqual([{ entities: [], aliases: [] }]);
  });
});
