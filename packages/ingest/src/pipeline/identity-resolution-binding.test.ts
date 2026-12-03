import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import type { ExtractionOutput } from "./contracts";
import type { Historian, ResolutionCandidateCard, ResolutionDecisionAuditInput } from "./historian";
import { resolveInventoryEntities } from "./identity-resolution";
import { structuredAgentChat } from "./ollama";

vi.mock("../lib/cache", () => ({
  cachedJsonArtifact: async (input: { generate: () => Promise<unknown> }) => ({
    value: await input.generate(), cacheHit: false,
  }),
}));
vi.mock("./ollama", async (original) => ({
  ...await original<typeof import("./ollama")>(),
  structuredAgentChat: vi.fn(),
}));

// Mechanical controller checks, not model-quality replays. Semantic choices
// are supplied explicitly; names never determine the expected destination.
const config = { OLLAMA_EXTRACTION_MODEL: "test", LLM_CHAT_PROVIDER: "ollama" } as IngestionConfig;
const entities: ExtractionOutput["entities"] = ["Mara Vale", "Mara", "Mara"].map((name, index) => ({
  candidateId: `e${index}`, ref: `new:${index}`, preferredName: name,
  kind: "person", nameKind: "name", blockId: `b${index}`, evidenceQuote: name,
}));
const blocks: SourceBlock[] = entities.map((entity, index) => ({
  id: entity.blockId, order: index, kind: "paragraph", text: entity.preferredName,
  startCodePoint: index * 20, endCodePoint: index * 20 + entity.preferredName.length,
}));
const candidates: ResolutionCandidateCard[] = ["Mara Vale", "Orin"].map((name, index) => ({
  candidateHandle: `candidate:${index}`, name, nameKind: "name", kind: "person",
  firstKnownChapter: 1, matchedDesignation: name, exactMatch: false,
  lexicalMatch: false, semanticDistance: null, excerpt: name,
}));
const choice = (handle: string | null, decision: "existing" | "new" | "unresolved" = "existing") => ({
  decision, candidateHandle: handle, designationKind: decision === "existing" ? "name" : null,
});

function fixture() {
  const references = new Map<string, string>();
  let receipt = 0;
  const historian = {
    findResolutionCandidates: vi.fn(async () => ({ candidateSetId: "set:1", candidates })),
    resolutionCandidateEntityId: vi.fn((_set: string, handle: string) => `entity:${handle}`),
    resolveReference: vi.fn((ref: string) => references.get(ref)),
    issueResolutionReceipt: vi.fn(async (args: { candidateHandle: string }) => {
      const ref = `receipt:${receipt++}`;
      references.set(ref, `entity:${args.candidateHandle}`);
      return ref;
    }),
    bindReferenceAlias: vi.fn((alias: string, ref: string) => references.set(alias, references.get(ref)!)),
    recordResolutionDecisions: vi.fn(async (_rows: ResolutionDecisionAuditInput[]) => {}),
  };
  const run = (
    selected: ExtractionOutput["entities"],
    currentRegistry: Parameters<typeof resolveInventoryEntities>[0]["currentRegistry"] = [],
  ) => resolveInventoryEntities({
    config, historian: historian as unknown as Historian, chapter: 2, blocks,
    output: { entities: selected, aliases: [], observations: [], relationships: [], details: [] },
    currentRegistry, priorReferenceOffset: 0,
  });
  return { historian, references, run };
}

beforeEach(() => vi.clearAllMocks());

describe("resolver proposal binding", () => {
  it.each(["candidate:0", "candidate:1"])(
    "follows a same-window chain to the model-selected root %s, including a wrong-root control",
    async (root) => {
      const { historian, run } = fixture();
      vi.mocked(structuredAgentChat)
        .mockResolvedValueOnce(choice(root))
        .mockResolvedValueOnce(choice("current:0"))
        .mockResolvedValueOnce(choice("current:1"));

      // Input order cannot substitute for source order.
      const result = await run([...entities].reverse());
      expect(result.currentEntries.map((entry) => entry.ref)).toEqual(["prior:0", "prior:0", "prior:0"]);
      expect(result.reviewAssignments.map((entry) => entry.initialTarget?.ref)).toEqual(["prior:0", "prior:0", "prior:0"]);
      expect(historian.recordResolutionDecisions.mock.calls[0]?.[0]).toEqual(expect.arrayContaining([
        expect.objectContaining({ referentCandidateId: "e2", selectedCandidateHandle: "current:1", selectedEntityId: `entity:${root}` }),
      ]));
      expect(historian.issueResolutionReceipt).toHaveBeenCalledTimes(1);
      expect(structuredAgentChat).toHaveBeenCalledTimes(3);
    },
  );

  it("passes a resolved root across a chunk boundary and regroups candidate handles", async () => {
    const { historian, run } = fixture();
    vi.mocked(structuredAgentChat)
      .mockResolvedValueOnce(choice("candidate:0"))
      .mockResolvedValueOnce(choice("current:0"))
      .mockResolvedValueOnce(choice("current:0"));
    const prefix = await run(entities.slice(0, 2));
    const suffix = await run(entities.slice(2), prefix.currentEntries);
    expect(suffix.currentEntries[0]?.ref).toBe("prior:0");
    const lastAudit = historian.recordResolutionDecisions.mock.calls.at(-1)?.[0];
    expect(lastAudit).toEqual([expect.objectContaining({ selectedEntityId: "entity:candidate:0" })]);
    // Resolved registry entries now share a ref: their cards combine. A frozen
    // pre-resolution current:1 handle must not be replayed across this boundary.
    expect(lastAudit?.[0]?.candidateSet).toEqual([
      expect.objectContaining({ candidateHandle: "candidate:0", source: "prior_chapter" }),
      expect.objectContaining({ candidateHandle: "candidate:1", source: "prior_chapter" }),
      expect.objectContaining({ candidateHandle: "current:0", source: "current_chapter" }),
    ]);
  });

  it("does not silently redirect an unresolved chain to an available prior", async () => {
    const { run } = fixture();
    vi.mocked(structuredAgentChat)
      .mockResolvedValueOnce(choice(null, "unresolved"))
      .mockResolvedValueOnce(choice("current:0"));
    const result = await run(entities.slice(0, 2));
    expect(result.unresolvedCount).toBe(2);
    expect(result.currentEntries).toEqual([]);
    expect(result.reviewAssignments).toHaveLength(2);
    expect(result.reviewAssignments.every((entry) => entry.initialTarget === null)).toBe(true);
  });

  it("preserves a model-selected new homonym instead of inheriting the earlier root", async () => {
    const { run } = fixture();
    vi.mocked(structuredAgentChat)
      .mockResolvedValueOnce(choice("candidate:0"))
      .mockResolvedValueOnce(choice("current:0"))
      .mockResolvedValueOnce(choice(null, "new"));
    const result = await run(entities);
    expect(result.currentEntries.map((entry) => entry.ref)).toEqual(["prior:0", "prior:0", "new:2"]);
    expect(result.output.entities.map((entry) => entry.ref)).toEqual(["new:2"]);
  });

  it("skips the model call under IDENTITY_BATCHED_WINDOWS but keeps retrieval and the review work items", async () => {
    const { historian } = fixture();
    const result = await resolveInventoryEntities({
      config: { ...config, IDENTITY_BATCHED_WINDOWS: "1" },
      historian: historian as unknown as Historian, chapter: 2, blocks,
      output: { entities, aliases: [], observations: [], relationships: [], details: [] },
      currentRegistry: [], priorReferenceOffset: 0,
    });
    expect(structuredAgentChat).not.toHaveBeenCalled();
    expect(historian.findResolutionCandidates).toHaveBeenCalledTimes(3);
    expect(result.unresolvedCount).toBe(3);
    expect(result.reviewAssignments.map((entry) => entry.priorCandidates.length)).toEqual([2, 2, 2]);
    expect(historian.recordResolutionDecisions.mock.calls[0]?.[0]).toEqual(entities.map(() =>
      expect.objectContaining({ reasonCode: "resolver_unavailable" })));
  });
});
