import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import { extractionOutputSchema } from "./contracts";
import type { Historian } from "./historian";
import { identityOwnedCandidateIds, reviewExtractionComponents } from "./component-review";
import { deduplicateValidatedClaims, prepareSelfRelationshipsForReview, pruneOrphanEntities } from "./extract";
import { structuredAgentChat } from "./ollama";

vi.mock("../lib/cache", () => ({ cachedJsonArtifact: async (input: { generate: () => Promise<unknown> }) => ({ value: await input.generate(), cacheHit: false }) }));
vi.mock("./ollama", async (original) => ({ ...await original<typeof import("./ollama")>(), structuredAgentChat: vi.fn() }));

const config = { OLLAMA_EXTRACTION_MODEL: "fixture" } as IngestionConfig;
const blocks: SourceBlock[] = [{ id: "b1", order: 1, kind: "paragraph", text: "A lamp stood nearby. The brass lantern glowed.", startCodePoint: 0, endCodePoint: 45 }];
const output = extractionOutputSchema.parse({
  entities: [{ candidateId: "e1", ref: "new:lamp", preferredName: "lamp", nameKind: "provisional", kind: "item", blockId: "b1", evidenceQuote: "A lamp" }],
  aliases: [{ candidateId: "a1", entityRef: "new:lamp", name: "brass lantern", nameKind: "provisional", blockId: "b1", evidenceQuote: "The brass lantern" }],
  observations: [{ candidateId: "o1", entityRef: "new:lamp", readerText: "The lamp glowed.", importance: "context", epistemicStatus: "observed", confidence: 1, blockId: "b1", evidenceQuote: "The brass lantern glowed." }],
  relationships: [], details: [],
});
const registry = [{ ref: "new:lamp", preferredName: "brass lantern", kind: "item" }];
const review = (flags: Partial<IngestionConfig> = {}, proposal = output, reviewedIdentity = output,
  standaloneObservationCandidateIds?: ReadonlySet<string>) => reviewExtractionComponents({ config: { ...config, ...flags }, historian: {} as Historian, chapter: 1, blocks, output: proposal, reviewedIdentity, registry, standaloneObservationCandidateIds });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, _tools, execute) => {
    const request = JSON.parse(messages[1]!.content as string);
    const indexes: number[] = request.candidates.map((c: { candidateIndex: number }) => c.candidateIndex);
    await execute("get_component_source", { candidateIndexes: indexes });
    const decisions = indexes.map((candidateIndex: number) => ({ candidateIndex, disposition: "reject", rationale: "Fixture semantic rejection." }));
    return schema.parse({ decisions: indexes.length > 1
      ? Object.fromEntries(decisions.map(({ candidateIndex, disposition, rationale }) => [String(candidateIndex), [disposition, rationale]]))
      : decisions });
  });
});

describe("identity-owned mentions", () => {
  it.each(["accept", "reject", "defer"] as const)(
    "preserves frozen mentions and routes the whole annotation to its %s owner", async (disposition) => {
      const { entityRef, ...annotation } = output.observations[0]!;
      const proposal = { ...output, observations: [], relationships: [{
        ...annotation, candidateId: "edge:self", confidence: 0.7,
        subjectRef: entityRef, objectRef: entityRef, predicate: "glowed",
      }] };
      const prepared = prepareSelfRelationshipsForReview(proposal, () => undefined);
      vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, _messages, _tools, execute) => {
        await execute("get_component_source", { candidateIndexes: [0] });
        return schema.parse({ decisions: [{ candidateIndex: 0, disposition, rationale: "Fixture model decision." }] });
      });
      const result = await review({}, prepared, output, new Set(["edge:self"]));
      expect(result.output.entities).toEqual(output.entities);
      expect(result.output.aliases).toEqual(output.aliases);
      expect(result.identityOwnedCandidateIds).toEqual(["e1", "a1"]);
      expect(result.reviews[0]?.candidateIds).toEqual(["edge:self"]);
      expect(result.output.relationships).toEqual([]);
      expect(result.output.observations).toEqual(disposition === "accept"
        ? [{ ...annotation, candidateId: "edge:self", confidence: 0.7, entityRef }]
        : []);
      expect(pruneOrphanEntities(deduplicateValidatedClaims(result.output, () => undefined, true), true)).toEqual(result.output);
      expect(structuredAgentChat).toHaveBeenCalledTimes(1);
    },
  );

  it("retains the identity owner's exact mentions when all facts are rejected", async () => {
    const before = structuredClone(output);
    const result = await review();
    expect(result.output).toEqual({ ...output, observations: [] });
    expect(result.identityOwnedCandidateIds).toEqual(["e1", "a1"]);
    expect([...result.acceptedCandidateIds]).toEqual(["e1", "a1"]);
    expect(result.reviews[0]?.candidateIds).toEqual(["o1"]);
    const request = JSON.parse(vi.mocked(structuredAgentChat).mock.calls[0]![2][1]!.content as string);
    expect(request.candidates.map((c: { candidateKind: string }) => c.candidateKind)).toEqual(["observation"]);
    expect(output).toEqual(before);
  });

  it("makes no claim-review call for a mention-only object", async () => {
    const result = await review({}, { ...output, observations: [] });
    expect(result.output.entities).toEqual(output.entities);
    expect(result.output.aliases).toEqual(output.aliases);
    expect(result.reviews).toEqual([]);
    expect(structuredAgentChat).not.toHaveBeenCalled();
  });

  it("restores the original entity/designation veto when disabled", async () => {
    const result = await review({ IDENTITY_OWNS_MENTIONS: "0" });
    expect(result.output.entities).toEqual([]);
    expect(result.output.aliases).toEqual([]);
    expect(result.identityOwnedCandidateIds).toEqual([]);
    expect(result.reviews[0]?.candidateIds).toEqual(["e1", "a1", "o1"]);
  });

  it.each(["missing", "renamed", "extra", "dropped"] as const)("rejects a %s identity handoff before any model work", async (change) => {
    const altered = structuredClone(output);
    if (change === "renamed") altered.entities[0]!.preferredName = "compass";
    if (change === "extra") altered.aliases.push({ ...altered.aliases[0]!, candidateId: "unreviewed" });
    if (change === "dropped") altered.aliases = [];
    await expect(change === "missing"
      ? reviewExtractionComponents({ config, historian: {} as Historian, chapter: 1, blocks, output, registry })
      : review({}, altered)).rejects.toThrow("COMPONENT_REVIEW_IDENTITY_HANDOFF_CHANGED");
    expect(structuredAgentChat).not.toHaveBeenCalled();
  });

  it.each([
    { source: [] },
    { source: [{ ...blocks[0]!, text: "A lamp and A lamp" }] },
    { source: [{ ...blocks[0]!, text: "Nothing here." }] },
  ])("checks unique exact source even when the mention was reviewed", ({ source }) => {
    expect(() => identityOwnedCandidateIds(output, output, source)).toThrow("COMPONENT_REVIEW_IDENTITY_EVIDENCE_INVALID");
  });

  it("does not let a claim reuse a mention acceptance ID", () => {
    const duplicate = { ...output, observations: [{ ...output.observations[0]!, candidateId: "e1" }] };
    expect(() => identityOwnedCandidateIds(duplicate, output, blocks)).toThrow("COMPONENT_REVIEW_IDENTITY_CANDIDATE_DUPLICATE");
  });

  it("preserves approved provisional mentions through cleanup while keeping the legacy arm", () => {
    const mentionsOnly = { ...output, observations: [] };
    const cleaned = deduplicateValidatedClaims(mentionsOnly, () => undefined, true);
    expect(pruneOrphanEntities(cleaned, true)).toEqual(mentionsOnly);
    expect(pruneOrphanEntities(cleaned).entities).toEqual([]);
  });

  it("does not collapse separately approved designation evidence in cleanup", () => {
    const repeated = { ...output, aliases: [...output.aliases, { ...output.aliases[0]!, candidateId: "a2", blockId: "b2" }] };
    expect(deduplicateValidatedClaims(repeated, () => undefined, true).aliases).toEqual(repeated.aliases);
    expect(deduplicateValidatedClaims(repeated).aliases).toHaveLength(1);
  });
});
