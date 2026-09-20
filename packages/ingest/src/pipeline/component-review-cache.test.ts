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

const config = { OLLAMA_EXTRACTION_MODEL: "fixture", COMPONENT_REVIEW_KEYED_DECISIONS: "0", COMPONENT_REVIEW_IDENTITY_CONTEXT: "0" } as IngestionConfig;
const block = (id: string, order: number, text: string): SourceBlock => ({ id, order, kind: "paragraph", text, startCodePoint: order * 100, endCodePoint: order * 100 + text.length });
const blocks = [block("before", 0, "Mara entered."), block("target", 1, "She carried the lantern."), block("after", 2, "Oren stayed outside."), block("outside", 3, "The road was quiet.")];
const output = extractionOutputSchema.parse({ entities: [], aliases: [], relationships: [], details: [], observations: [{ candidateId: "claim:1", entityRef: "prior:mara", readerText: "Mara carried the lantern.", importance: "context", epistemicStatus: "confirmed", confidence: 1, blockId: "target", evidenceQuote: "She carried the lantern." }] });
const review = (source = blocks, flags: Partial<IngestionConfig> = {}) => reviewExtractionComponents({ config: { ...config, ...flags }, historian: {} as Historian, chapter: 2, blocks: source, output, registry: [{ ref: "prior:mara", preferredName: "Mara", kind: "person" }] });

beforeEach(() => {
  vi.clearAllMocks(); state.values.clear(); state.keys.length = 0; state.sources.length = 0;
  vi.mocked(structuredAgentChat).mockImplementation(async (_cfg, schema, _messages, _tools, execute) => {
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
  it("keeps the exact bound subject beside evidence without inferring from prose", async () => {
    await review();
    expect(state.sources[0]).toMatchObject({ candidates: [{
      candidateIndex: 0, targetBlockId: "target", evidenceQuote: "She carried the lantern.",
      subject: { name: "Mara", kind: "person", introducedInBlock: null },
    }] });
    const currentRequest = state.keys[0]!.request as { instruction: string };
    expect(currentRequest.instruction).toContain("including appositive names and titles");
    await review(blocks, { COMPONENT_REVIEW_OWNS_GROUNDING: "0" });
    const legacySource = state.sources[1] as { candidates: Record<string, unknown>[] };
    expect(legacySource.candidates[0]).not.toHaveProperty("subject");
    const legacyRequest = state.keys[1]!.request as { instruction: string };
    expect(legacyRequest.instruction).toBe("Inspect every candidate's source with the scoped tool, then return one exact named decision object per candidate index inside the decisions array.");
    expect(currentRequest).toEqual({ ...legacyRequest, instruction: currentRequest.instruction });
    expect(structuredAgentChat).toHaveBeenCalledTimes(2);
  });
  it("leaves relationship requests and source tools unchanged across owner arms", async () => {
    const relationshipOutput = extractionOutputSchema.parse({
      entities: [], aliases: [], observations: [], details: [], relationships: [{
        candidateId: "edge:1", subjectRef: "prior:mara", objectRef: "prior:lantern",
        predicate: "owns", durability: "durable", readerText: "Mara owns the lantern.",
        importance: "context", epistemicStatus: "confirmed", confidence: 1,
        blockId: "target", evidenceQuote: "She carried the lantern.",
      }],
    });
    for (const flag of ["1", "0"] as const) {
      state.values.clear();
      await reviewExtractionComponents({
        config: { ...config, COMPONENT_REVIEW_OWNS_GROUNDING: flag },
        historian: {} as Historian, chapter: 2, blocks, output: relationshipOutput,
        registry: [{ ref: "prior:mara", preferredName: "Mara", kind: "person" },
          { ref: "prior:lantern", preferredName: "lantern", kind: "item" }],
      });
    }
    expect(state.keys[0]!.request).toEqual(state.keys[1]!.request);
    expect(state.sources[0]).toEqual(state.sources[1]);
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
  it("preserves frozen names and distinct opaque handles beside BOTH edge endpoints", async () => {
    const cfg = { ...config, COMPONENT_REVIEW_KEYED_DECISIONS: "1", COMPONENT_REVIEW_IDENTITY_CONTEXT: "1" } as IngestionConfig;
    const edge = extractionOutputSchema.parse({ entities: [], aliases: [], observations: [], details: [], relationships: [{
      candidateId: "edge:1", subjectRef: "prior:mara", objectRef: "prior:oren", predicate: "sibling_of",
      readerText: "Mara and Oren are siblings.", importance: "context", epistemicStatus: "confirmed", confidence: 1,
      blockId: "target", evidenceQuote: "She carried the lantern.",
    }] });
    const registry = [{ ref: "prior:mara", preferredName: "the captain", names: ["Mara", "the captain"], kind: "person" },
      { ref: "prior:oren", preferredName: "the captain", names: ["Oren", "the captain"], kind: "person" }];
    const run = () => reviewExtractionComponents({ config: cfg, historian: {} as Historian, chapter: 2, blocks, output: edge, registry });
    await run();
    const request = state.keys[0]!.request as { candidates: Record<string, unknown>[] };
    const source = state.sources[0] as { candidates: Record<string, unknown>[] };
    expect(request.candidates[0]!.subject).toEqual(source.candidates[0]!.subject);
    expect(request.candidates[0]!.object).toEqual(source.candidates[0]!.object);
    expect(source.candidates[0]!.subject).toMatchObject({ objectHandle: "object:0", names: ["Mara", "the captain"] });
    expect(source.candidates[0]!.object).toMatchObject({ objectHandle: "object:1", names: ["Oren", "the captain"] });
    expect(JSON.stringify(request.candidates)).not.toContain("prior:");
    registry[0]!.names.push("Mara Vale");
    expect((await run()).cacheHit).toBe(false);
    expect(state.keys[1]!.sourceContext).toEqual(state.sources[1]);
    expect(structuredAgentChat).toHaveBeenCalledTimes(2);
  });
  it("keeps a structured detail's related endpoint beside its source", async () => {
    const detail = extractionOutputSchema.parse({ entities: [], aliases: [], observations: [], relationships: [], details: [{
      candidateId: "detail:1", subjectRef: "prior:mara", relatedRef: "prior:lantern", detailKind: "possession",
      readerText: "Mara carried the lantern.", importance: "context", epistemicStatus: "confirmed", confidence: 1,
      position: null, amount: null, unit: null, blockId: "target", evidenceQuote: "She carried the lantern.",
    }] });
    await reviewExtractionComponents({
      config: { ...config, COMPONENT_REVIEW_IDENTITY_CONTEXT: "1" }, historian: {} as Historian,
      chapter: 2, blocks, output: detail,
      registry: [{ ref: "prior:mara", preferredName: "Mara", kind: "person" },
        { ref: "prior:lantern", preferredName: "lantern", names: ["lantern", "brass lamp"], kind: "item" }],
    });
    const request = state.keys[0]!.request as { candidates: Record<string, unknown>[] };
    const source = state.sources[0] as { candidates: Record<string, unknown>[] };
    expect(source.candidates[0]!.related).toEqual(request.candidates[0]!.related);
    expect(source.candidates[0]!.related).toMatchObject({ objectHandle: "object:1", names: ["lantern", "brass lamp"] });
  });
});
