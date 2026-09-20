import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import type { Historian } from "./historian";
import { extractionOutputSchema, type ExtractionOutput } from "./contracts";
import { reviewClaimRevisions } from "./component-review";
import { structuredAgentChat } from "./ollama";

const artifacts = vi.hoisted(() => ({ writes: [] as unknown[] }));
vi.mock("../lib/cache", () => ({ cachedJsonArtifact: async (input: {
  schema: { parse: (value: unknown) => unknown }; generate: () => Promise<unknown>;
}) => {
  const value = input.schema.parse(await input.generate());
  artifacts.writes.push(value);
  return { value, cacheHit: false };
} }));
vi.mock("./ollama", async (original) => ({ ...await original<typeof import("./ollama")>(), structuredAgentChat: vi.fn() }));

const config = { OLLAMA_EXTRACTION_MODEL: "fixture" } as IngestionConfig;
const blocks: SourceBlock[] = [{ id: "b1", order: 0, kind: "paragraph", text: "Mara carried a lantern. Oren followed her.", startCodePoint: 0, endCodePoint: 41 }];
const originalOutput = extractionOutputSchema.parse({ entities: [], aliases: [], relationships: [], details: [], observations: [{
  candidateId: "claim:1", entityRef: "new:mara", readerText: "Mara, the celebrated scout, carried a lantern.", importance: "context",
  epistemicStatus: "confirmed", confidence: 1, blockId: "b1", evidenceQuote: "Mara carried a lantern.",
}, {
  candidateId: "claim:2", entityRef: "new:mara", readerText: "Oren followed Mara.", importance: "context",
  epistemicStatus: "confirmed", confidence: 1, blockId: "b1", evidenceQuote: "Oren followed her.",
}] });
const revised = (): ExtractionOutput => ({ ...originalOutput, observations: originalOutput.observations.map((claim, index) => index === 0 ? { ...claim, readerText: "Mara carried a lantern." } : claim) });
const input = { config, historian: {} as Historian, chapter: 1, blocks, originalOutput,
  registry: [{ ref: "new:mara", preferredName: "Mara", kind: "person" }] };
function model(disposition: "accept" | "reject" | "defer" = "accept") {
  vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, _tools, execute) => {
    const request = JSON.parse(messages[1]!.content!);
    const indexes: number[] = request.candidates.map((candidate: { candidateIndex: number }) => candidate.candidateIndex);
    await execute("get_component_source", { candidateIndexes: indexes });
    const decisions = indexes.map((candidateIndex: number) => ({ candidateIndex, disposition, rationale: "Fixture model judgment." }));
    return schema.parse({ decisions: indexes.length > 1
      ? Object.fromEntries(decisions.map(({ candidateIndex, disposition, rationale }) => [String(candidateIndex), [disposition, rationale]]))
      : decisions });
  });
}
beforeEach(() => {
  vi.clearAllMocks(); artifacts.writes.length = 0; model();
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});
afterEach(() => vi.restoreAllMocks());

describe("changed claims return to their semantic owner", () => {
  it("does no model work for unchanged wording or confidence-only legacy changes", async () => {
    expect(await reviewClaimRevisions({ ...input, output: originalOutput })).toBeNull();
    const output = structuredClone(originalOutput); output.observations[0]!.confidence = 0.4;
    expect(await reviewClaimRevisions({ ...input, output })).toBeNull();
    expect(structuredAgentChat).not.toHaveBeenCalled();
  });
  it("reviews only changed claims, preserving new refs without re-reviewing their accepted entities", async () => {
    const output = revised(); const before = structuredClone(output);
    const result = await reviewClaimRevisions({ ...input, output });
    expect(result!.rejectedCandidateIds).toEqual([]);
    expect(result!.workItem).toMatchObject({ protocol: "claim_ownership", candidateCount: 1, acceptedCount: 1 });
    const messages = vi.mocked(structuredAgentChat).mock.calls[0]![2];
    const candidates = JSON.parse(messages[1]!.content!).candidates;
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ readerText: "Mara carried a lantern.", subject: { name: "Mara" } });
    expect(output).toEqual(before);
    expect(result!.workItem.auditPayload).toMatchObject({ purpose: "grounding_revision", revisions: [{
      candidateId: "claim:1", before: originalOutput.observations[0], after: output.observations[0],
    }], reviews: [{ candidateIds: ["claim:1"], toolTrace: [{ toolName: "get_component_source" }] }] });
  });
  it.each(["reject", "defer"] as const)("retains a valid %s for the publication barrier without retrying or dropping the claim", async (disposition) => {
    model(disposition);
    const output = revised(); const before = structuredClone(output);
    const result = await reviewClaimRevisions({ ...input, output });
    expect(result!.rejectedCandidateIds).toEqual(["claim:1"]);
    expect(result!.workItem).toMatchObject({ state: "completed", acceptedCount: 0 });
    expect(structuredAgentChat).toHaveBeenCalledTimes(1);
    expect(output).toEqual(before);
    expect(artifacts.writes).toHaveLength(1);
  });
  it("does not treat a malformed or exhausted review as an accepted revision", async () => {
    vi.mocked(structuredAgentChat).mockRejectedValue(new Error("OLLAMA_RESPONSE_EMPTY"));
    await expect(reviewClaimRevisions({ ...input, output: revised() })).rejects.toThrow("OLLAMA_RESPONSE_EMPTY");
    expect(structuredAgentChat).toHaveBeenCalledTimes(4);
    expect(artifacts.writes).toEqual([]);
  });
  it("does not retry a trusted source failure", async () => {
    await expect(reviewClaimRevisions({ ...input, blocks: [], output: revised() })).rejects.toThrow("SOURCE_BLOCK_MISSING");
    expect(structuredAgentChat).not.toHaveBeenCalled();
  });
  it("routes relationship and structured-detail wording through the same owner without changing endpoints or typed fields", async () => {
    const common = { candidateId: "edge:1", subjectRef: "new:mara", readerText: "Mara carries a magical lantern.",
      importance: "context", epistemicStatus: "observed", confidence: 1, blockId: "b1", evidenceQuote: "Mara carried a lantern." };
    const original = extractionOutputSchema.parse({ ...originalOutput, observations: [],
      relationships: [{ ...common, objectRef: "new:lantern", predicate: "carries" }],
      details: [{ ...common, candidateId: "detail:1", relatedRef: "new:lantern", detailKind: "other", amount: "1", unit: null, position: null }],
    });
    const output = { ...original,
      relationships: original.relationships.map((claim) => ({ ...claim, readerText: "Mara carries a lantern." })),
      details: original.details.map((claim) => ({ ...claim, readerText: "Mara carries one lantern." })),
    };
    const before = structuredClone(output);
    const result = await reviewClaimRevisions({ ...input, originalOutput: original, output,
      registry: [...input.registry, { ref: "new:lantern", preferredName: "lantern", kind: "item" }],
    });
    expect(result!.workItem).toMatchObject({ candidateCount: 2, acceptedCount: 2 });
    expect(result!.rejectedCandidateIds).toEqual([]);
    expect(structuredAgentChat).toHaveBeenCalledTimes(2);
    const manifests = vi.mocked(structuredAgentChat).mock.calls.flatMap((call) => JSON.parse(call[2][1]!.content!).candidates);
    expect(manifests).toEqual(expect.arrayContaining([
      expect.objectContaining({ candidateKind: "relationship", object: expect.objectContaining({ name: "lantern" }) }),
      expect.objectContaining({ candidateKind: "structured_detail", related: expect.objectContaining({ name: "lantern" }), amount: "1" }),
    ]));
    expect(output).toEqual(before);
  });
  it.each(["entityRef", "evidenceQuote", "candidateId", "epistemicStatus"])("rejects unauthorized changes to %s before calling the model", async (field) => {
    const output = revised();
    (output.observations[0] as unknown as Record<string, unknown>)[field] = "changed";
    await expect(reviewClaimRevisions({ ...input, output })).rejects.toThrow("CLAIM_REVISION_BINDING_CHANGED");
    expect(structuredAgentChat).not.toHaveBeenCalled();
  });
  it("cannot silently delete an accepted claim", async () => {
    await expect(reviewClaimRevisions({ ...input, output: { ...originalOutput, observations: [] } })).rejects.toThrow("BINDING_CHANGED");
  });
  it("retains the explicit legacy arm without review", async () => {
    expect(await reviewClaimRevisions({ ...input, config: { ...config, CLAIM_GROUNDING_VERIFY_REVISIONS: "0" }, output: revised() })).toBeNull();
    expect(structuredAgentChat).not.toHaveBeenCalled();
  });
});
