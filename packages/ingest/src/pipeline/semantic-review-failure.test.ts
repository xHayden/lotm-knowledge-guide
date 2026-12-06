import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IngestionConfig } from "../config";
import type { Historian } from "./historian";
import { extractionOutputSchema } from "./contracts";
import { reviewExtractionComponents } from "./component-review";
import { reviewChapterAssignments } from "./identity-review";
import { structuredAgentChat } from "./ollama";
import { runJevClaimShadow } from "./jev-claim-shadow";

const cacheKeys: unknown[] = [];
vi.mock("../lib/cache", () => ({ cachedJsonArtifact: async (input: { key: unknown; generate: () => Promise<unknown> }) => {
  cacheKeys.push(input.key);
  return { value: await input.generate(), cacheHit: false };
} }));
vi.mock("./ollama", async (original) => ({ ...await original<typeof import("./ollama")>(), structuredAgentChat: vi.fn() }));
vi.mock("./jev-claim-shadow", async (original) => ({ ...await original<typeof import("./jev-claim-shadow")>(),
  runJevClaimShadow: vi.fn(async () => ({ status: "skipped", reason: "disabled", candidates: 0 })) }));

const config = { OLLAMA_EXTRACTION_MODEL: "test", COMPONENT_KIND_REVIEW: "0" } as IngestionConfig;
const entity = { candidateId: "e", ref: "new:a", preferredName: "Mara", kind: "person" as const,
  nameKind: "name" as const, blockId: "b1", evidenceQuote: "Mara" };
const blocks = [{ id: "b1", order: 0, text: "Mara arrived.", kind: "paragraph" as const, startCodePoint: 0, endCodePoint: 13 }];
const historian = {} as Historian;
const review = {
  component: (cfg: IngestionConfig) => reviewExtractionComponents({ config: cfg, historian, chapter: 1, blocks,
    output: extractionOutputSchema.parse({ entities: [entity], aliases: [], observations: [{
      candidateId: "arrival", entityRef: entity.ref, readerText: "Mara arrived.",
      importance: "context", epistemicStatus: "observed", confidence: 1,
      blockId: "b1", evidenceQuote: "Mara arrived.",
    }], relationships: [], details: [] }), reviewedIdentity: { entities: [entity], aliases: [] }, registry: [] }),
  identity: (cfg: IngestionConfig) => reviewChapterAssignments({ config: cfg, historian, chapter: 1, blocks,
    priorReferenceOffset: 0, assignments: [{ entity, context: blocks[0]!.text, priorCandidateSetId: "set:1", priorCandidates: [],
      initialDecision: { referentId: "e", decision: "new", candidateHandle: null, designationKind: null },
      initialTarget: null, initialPriorReference: null }] }),
};

beforeEach(() => { vi.clearAllMocks(); cacheKeys.length = 0; });
it("keeps Jev shadow failures outside the authoritative acceptance path", async () => {
  vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, _messages, _tools, execute) => {
    await execute("get_component_source", { candidateIndexes: [0] });
    return schema.parse({ decisions: [{ candidateIndex: 0, disposition: "accept", rationale: "Source names Mara." }] });
  });
  vi.mocked(runJevClaimShadow).mockRejectedValueOnce(new Error("observer failed"));
  const result = await review.component({ ...config, JEV_CLAIM_SHADOW: "1" });
  expect(result.output.entities).toHaveLength(1);
  expect(result.jevShadow.status).toBe("observer_failed");
});

// 95adbf5: reviews run over the bound parts of an over-size component, so the
// Jev shadow packets must be assembled from those same parts. Assembling from
// the unbounded components paired a split component's claims with another
// part's trace (and, paired by handle, finds no review at all).
it("assembles Jev shadow claims from the bound parts the reviews ran over", async () => {
  const texts = ["Mara arrived.", "She sat down.", "She left early."];
  const splitBlocks = texts.map((text, order) => ({
    id: `b${order + 1}`, order, text, kind: "paragraph" as const, startCodePoint: 0, endCodePoint: text.length,
  }));
  const observations = texts.map((quote, index) => ({
    candidateId: `fact-${index}`, entityRef: entity.ref, readerText: quote,
    importance: "context", epistemicStatus: "observed", confidence: 1,
    blockId: `b${index + 1}`, evidenceQuote: quote,
  }));
  vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, _messages, _tools, execute) => {
    for (let count = 1; count <= 2; count += 1) {
      const indexes = Array.from({ length: count }, (_, index) => index);
      const keyed = { decisions: Object.fromEntries(indexes.map((index) => [String(index), ["accept", "Source supports it."]])) };
      const listed = { decisions: indexes.map((candidateIndex) => ({ candidateIndex, disposition: "accept", rationale: "Source supports it." })) };
      for (const answer of [keyed, listed]) {
        if (!schema.safeParse(answer).success) continue;
        await execute("get_component_source", { candidateIndexes: indexes });
        return schema.parse(answer);
      }
    }
    throw new Error("TEST_UNEXPECTED_PART_SIZE");
  });
  vi.mocked(runJevClaimShadow).mockResolvedValueOnce({ status: "skipped", reason: "disabled", candidates: 0 } as never);

  await reviewExtractionComponents({
    config: { ...config, JEV_CLAIM_SHADOW: "1", COMPONENT_REVIEW_MAX_CANDIDATES: 2 } as IngestionConfig,
    historian, chapter: 1, blocks: splitBlocks,
    output: extractionOutputSchema.parse({ entities: [{ ...entity, blockId: "b1" }], aliases: [], observations, relationships: [], details: [] }),
    reviewedIdentity: { entities: [{ ...entity, blockId: "b1" }], aliases: [] }, registry: [],
  });

  expect(vi.mocked(structuredAgentChat).mock.calls.length).toBeGreaterThan(1);
  expect(runJevClaimShadow).toHaveBeenCalledTimes(1);
  const claims = vi.mocked(runJevClaimShadow).mock.calls[0]![0].claims;
  expect(claims.map((claim) => claim.candidateId).sort()).toEqual(["fact-0", "fact-1", "fact-2"]);
  for (const claim of claims) {
    const own = observations.find((observation) => observation.candidateId === claim.candidateId)!;
    expect(claim.sourceBlocks.map((block) => block.blockId)).toContain(own.blockId);
  }
});
describe.each(["component", "identity"] as const)("%s review failure boundary", (owner) => {
  it.each(["OLLAMA_STRUCTURED_SCHEMA_INVALID:bad", "OLLAMA_AGENT_TURN_BUDGET_EXHAUSTED", "OLLAMA_NETWORK_FAILURE", "OLLAMA_TIMEOUT"])(
    "stops after initial plus three whole-operation attempts: %s", async (code) => {
      vi.mocked(structuredAgentChat).mockRejectedValue(new Error(code));
      await expect(review[owner](config)).rejects.toThrow(code);
      expect(structuredAgentChat).toHaveBeenCalledTimes(4);
    });
  it("does not retry a trusted provenance failure", async () => {
    vi.mocked(structuredAgentChat).mockRejectedValue(new Error("SOURCE_PROVENANCE_INVALID"));
    await expect(review[owner](config)).rejects.toThrow("SOURCE_PROVENANCE_INVALID");
    expect(structuredAgentChat).toHaveBeenCalledTimes(1);
  });
});
// The accept-all arm was deleted in December 2026. A stale environment value
// from an old run script must not revive it: the review still stops.
it.each(["component", "identity"] as const)("ignores a stale SEMANTIC_REVIEW_FAIL_CLOSED=0 (%s)", async (owner) => {
  vi.mocked(structuredAgentChat).mockRejectedValue(new Error("OLLAMA_STRUCTURED_SCHEMA_INVALID:bad"));
  await expect(review[owner]({ ...config, SEMANTIC_REVIEW_FAIL_CLOSED: "0" } as IngestionConfig))
    .rejects.toThrow("OLLAMA_STRUCTURED_SCHEMA_INVALID:bad");
  expect(structuredAgentChat).toHaveBeenCalledTimes(4);
  expect(JSON.stringify(cacheKeys)).not.toContain("failClosed");
});
