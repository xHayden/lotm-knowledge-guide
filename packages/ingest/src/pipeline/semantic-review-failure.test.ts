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
describe.each(["component", "identity"] as const)("%s review failure boundary", (owner) => {
  it.each(["OLLAMA_STRUCTURED_SCHEMA_INVALID:bad", "OLLAMA_AGENT_TURN_BUDGET_EXHAUSTED", "OLLAMA_NETWORK_FAILURE", "OLLAMA_TIMEOUT"])(
    "stops after initial plus three whole-operation attempts: %s", async (code) => {
      vi.mocked(structuredAgentChat).mockRejectedValue(new Error(code));
      await expect(review[owner](config)).rejects.toThrow(code);
      expect(structuredAgentChat).toHaveBeenCalledTimes(4);
      expect(cacheKeys[0]).toMatchObject({ failClosed: true });
    });
  it("does not retry a trusted provenance failure", async () => {
    vi.mocked(structuredAgentChat).mockRejectedValue(new Error("SOURCE_PROVENANCE_INVALID"));
    await expect(review[owner](config)).rejects.toThrow("SOURCE_PROVENANCE_INVALID");
    expect(structuredAgentChat).toHaveBeenCalledTimes(1);
  });
});
it("keeps the explicit component legacy arm in a distinct cache namespace", async () => {
  vi.mocked(structuredAgentChat).mockRejectedValue(new Error("OLLAMA_STRUCTURED_SCHEMA_INVALID:bad"));
  const result = await review.component({ ...config, SEMANTIC_REVIEW_FAIL_CLOSED: "0" });
  expect(result.output.entities).toHaveLength(1);
  expect(cacheKeys[0]).toMatchObject({ failClosed: false });
});
it("keeps identity review fail-closed without a degradable controller", async () => {
  vi.mocked(structuredAgentChat).mockRejectedValue(new Error("OLLAMA_STRUCTURED_SCHEMA_INVALID:bad"));
  await expect(review.identity({ ...config, SEMANTIC_REVIEW_FAIL_CLOSED: "0" }))
    .rejects.toThrow("OLLAMA_STRUCTURED_SCHEMA_INVALID:bad");
  expect(structuredAgentChat).toHaveBeenCalledTimes(4);
});
