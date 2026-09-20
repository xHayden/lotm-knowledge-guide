import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IngestionConfig } from "../config";
import { extractionOutputSchema } from "./contracts";
import { applyClaimGroundingGate, assertClaimGroundingIndexes } from "./claim-grounding";

const artifacts = vi.hoisted(() => ({ writes: [] as unknown[] }));
vi.mock("../lib/cache", () => ({ cachedJsonArtifact: async (input: {
  generate: () => Promise<unknown>; shouldCache: (value: unknown) => boolean;
}) => {
  const value = await input.generate();
  if (input.shouldCache(value)) artifacts.writes.push(value);
  return { value, cacheHit: false };
} }));

const config = { COMPONENT_REVIEW_OWNS_GROUNDING: "0", LLM_CHAT_PROVIDER: "ollama", OLLAMA_BASE_URL: "http://fixture.invalid", OLLAMA_EXTRACTION_MODEL: "fixture" } as IngestionConfig;
const output = extractionOutputSchema.parse({ entities: [], aliases: [], relationships: [], details: [], observations: [{
  candidateId: "claim:1", entityRef: "prior:mara", readerText: "Oren works at the docks.",
  importance: "context", epistemicStatus: "confirmed", confidence: 1, blockId: "b1", evidenceQuote: "Oren works at the docks.",
}] });
const input = { config, chapter: 1, output, priorNamesByRef: new Map([ ["prior:mara", ["Mara"]], ["prior:oren", ["Oren"]] ]) };
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  artifacts.writes.length = 0;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("grounding protocol is not a semantic judgment", () => {
  it.each([[], [{claimIndex: 1}], [{claimIndex: 0}, {claimIndex: 0}]].map((decisions) => ({decisions})))(
    "rejects missing, foreign and duplicate indexes", ({decisions}) => {
      expect(() => assertClaimGroundingIndexes([0], decisions)).toThrow("INDEX_COVERAGE");
    },
  );
  it("allows exact coverage in either order", () => {
    expect(() => assertClaimGroundingIndexes([0, 2], [{claimIndex: 2}, {claimIndex: 0}])).not.toThrow();
  });
  it("retries malformed batches then stops without fabricating all-false verdicts", async () => {
    fetchMock.mockImplementation(async () => Response.json({message: {content: '{"verdicts":[]}'}}));
    await expect(applyClaimGroundingGate(input)).rejects.toThrow("INDEX_COVERAGE");
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(artifacts.writes).toEqual([]);
    expect(output.observations[0]!.confidence).toBe(1);
  });
  it("can recover a complete answer without poisoning the cache", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({message: {content: '{"verdicts":[]}'}}))
      .mockResolvedValueOnce(Response.json({message: {content: '{"verdicts":[{"claimIndex":0,"aboutBoundSubject":true}]}'}}));
    const result = await applyClaimGroundingGate(input);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.output).toBe(output);
    expect(artifacts.writes).toEqual([{ degraded: false, verdicts: [{claimIndex: 0, aboutBoundSubject: true}] }]);
  });
  it("does not reinterpret an unknown string answer as a negative judgment", async () => {
    fetchMock.mockImplementation(async () => Response.json({message: {content: '{"verdicts":[{"claimIndex":0,"aboutBoundSubject":"uncertain"}]}'}}));
    await expect(applyClaimGroundingGate(input)).rejects.toThrow("SCHEMA_INVALID");
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(artifacts.writes).toEqual([]);
  });
  it.each(["empty", "timeout"])("never turns exhausted %s into accept-all", async (failure) => {
    if (failure === "empty") fetchMock.mockImplementation(async () => Response.json({message:{content:""}}));
    else fetchMock.mockRejectedValue(new DOMException("timeout", "TimeoutError"));
    await expect(applyClaimGroundingGate(input)).rejects.toThrow(/EMPTY|TIMEOUT/);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(artifacts.writes).toEqual([]);
  });
  it("retains explicit legacy failure degradation without caching it", async () => {
    fetchMock.mockImplementation(async () => Response.json({message:{content:""}}));
    const result = await applyClaimGroundingGate({ ...input, config: { ...config, SEMANTIC_REVIEW_FAIL_CLOSED: "0" } });
    expect(result.output).toBe(output);
    expect(artifacts.writes).toEqual([]);
  });
  it("blocks a real subject rejection without retrying, rebinding or deleting the claim", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({message: {content: '{"verdicts":[{"claimIndex":0,"aboutBoundSubject":false}]}'}}));
    const before = structuredClone(output);
    const error = await applyClaimGroundingGate(input).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("CLAIM_GROUNDING_REVIEW_REQUIRED");
    expect((error as Error).cause).toEqual({chapter: 1, audits: [{
      candidateId: "claim:1", claimKind: "observation", reasonCode: "CLAIM_GROUNDING_SUBJECT_MISMATCH",
    }]});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(output).toEqual(before);
    expect(artifacts.writes).toHaveLength(1); // valid judgment survives resume
  });
});
