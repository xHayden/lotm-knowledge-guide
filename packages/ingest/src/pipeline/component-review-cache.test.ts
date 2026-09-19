import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import type { Historian } from "./historian";
import { extractionOutputSchema } from "./contracts";
import { reviewExtractionComponents } from "./component-review";
import { structuredAgentChat } from "./ollama";

const state = vi.hoisted(() => ({ values: new Map<string, unknown>(), keys: [] as Record<string, unknown>[], sources: [] as unknown[] }));
vi.mock("../lib/cache", () => ({ cachedJsonArtifact: async (input: {
  key: Record<string, unknown>; schema: { parse: (value: unknown) => unknown }; generate: () => Promise<unknown>;
}) => {
  const key = JSON.stringify(input.key);
  state.keys.push(input.key);
  if (state.values.has(key)) return { value: input.schema.parse(state.values.get(key)), cacheHit: true };
  const value = input.schema.parse(await input.generate());
  state.values.set(key, value);
  return { value, cacheHit: false };
} }));
vi.mock("./ollama", async (original) => ({ ...await original<typeof import("./ollama")>(), structuredAgentChat: vi.fn() }));

const config = { OLLAMA_EXTRACTION_MODEL: "fixture" } as IngestionConfig;
const block = (id: string, order: number, text: string): SourceBlock => ({ id, order, kind: "paragraph", text, startCodePoint: order * 100, endCodePoint: order * 100 + text.length });
const blocks = [block("before", 0, "Mara entered."), block("target", 1, "She carried the lantern."), block("after", 2, "Oren stayed outside."), block("outside", 3, "The road was quiet.")];
const output = extractionOutputSchema.parse({ entities: [], aliases: [], relationships: [], details: [], observations: [{ candidateId: "claim:1", entityRef: "prior:mara", readerText: "Mara carried the lantern.", importance: "context", epistemicStatus: "confirmed", confidence: 1, blockId: "target", evidenceQuote: "She carried the lantern." }] });
const review = (source = blocks, flags: Partial<IngestionConfig> = {}) => reviewExtractionComponents({ config: { ...config, ...flags }, historian: {} as Historian, chapter: 2, blocks: source, output, registry: [{ ref: "prior:mara", preferredName: "Mara", kind: "person" }] });

beforeEach(() => {
  vi.clearAllMocks(); state.values.clear(); state.keys.length = 0; state.sources.length = 0;
  vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, _messages, _tools, execute) => {
    state.sources.push(await execute("get_component_source", { candidateIndexes: [0] }));
    return schema.parse({ decisions: [{ candidateIndex: 0, disposition: "accept", rationale: "Fixture model decision." }] });
  });
});

describe("component review evidence cache", () => {
  it("invalidates a verdict when an exposed adjacent block changes", async () => {
    await review();
    const changed = blocks.map((b) => b.id === "before" ? { ...b, text: "Naya entered." } : b);
    const result = await review(changed);
    expect(result.cacheHit).toBe(false);
    expect(structuredAgentChat).toHaveBeenCalledTimes(2);
  });
  it("reuses a verdict when only unexposed source changes", async () => {
    await review();
    const result = await review(blocks.map((b) => b.id === "outside" ? { ...b, text: "The road was wet." } : b));
    expect(result.cacheHit).toBe(true);
    expect(structuredAgentChat).toHaveBeenCalledTimes(1);
  });
  it("keys the same ordered source payload that the model actually reads", async () => {
    await review();
    expect(state.keys[0]!.sourceContext).toEqual(state.sources[0]);
  });
  it("retains the explicit legacy cache arm with identical source-tool output", async () => {
    await review();
    const currentSource = state.sources[0];
    state.values.clear();
    await review(blocks, { COMPONENT_REVIEW_CONTEXT_CACHE: "0" });
    const result = await review(blocks.map((b) => b.id === "before" ? { ...b, text: "Naya entered." } : b), { COMPONENT_REVIEW_CONTEXT_CACHE: "0" });
    expect(state.sources[1]).toEqual(currentSource);
    expect(result.cacheHit).toBe(true);
    expect(state.keys[1]).not.toHaveProperty("sourceContext");
  });
  it("stops missing source before consulting a cached verdict or model", async () => {
    await expect(review(blocks.filter((b) => b.id !== "target"))).rejects.toThrow("COMPONENT_REVIEW_SOURCE_BLOCK_MISSING");
    expect(state.keys).toEqual([]);
    expect(structuredAgentChat).not.toHaveBeenCalled();
  });
});
