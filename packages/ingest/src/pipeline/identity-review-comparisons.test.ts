import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { z } from "zod";
import { auditOperation } from "@lotm/llm/audit";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import type { Historian } from "./historian";
import type { ResolutionReviewAssignment } from "./identity-resolution";
import {
  buildChapterAssignmentReviewItems,
  buildDraftChapterAssignmentDecisions,
} from "./identity-review";
import { reviewIdentityComparisons } from "./identity-review-comparisons";
import { structuredAgentChat } from "./ollama";

vi.mock("./ollama", async (original) => ({
  ...(await original<typeof import("./ollama")>()),
  structuredAgentChat: vi.fn(),
}));
vi.mock("@lotm/llm/audit", async (original) => {
  const actual = await original<typeof import("@lotm/llm/audit")>();
  return { ...actual, auditOperation: vi.fn(actual.auditOperation) };
});
const blocks: SourceBlock[] = [
  "Nera held her compass.",
  "The captain smiled.",
  "Nera's face was wet.",
].map((text, i) => ({
  id: `b${i}`,
  order: i,
  kind: "paragraph",
  text,
  startCodePoint: i * 50,
  endCodePoint: i * 50 + text.length,
}));
const assignments = ["Nera", "The captain", "Nera's face"].map(
  (name, i): ResolutionReviewAssignment => ({
    entity: {
      candidateId: `e${i}`,
      ref: `new:${i}`,
      preferredName: name,
      kind: "person",
      nameKind: "provisional",
      blockId: `b${i}`,
      evidenceQuote: name,
    },
    context: blocks[i]!.text,
    priorCandidateSetId: `set:${i}`,
    priorCandidates: [],
    initialDecision: {
      referentId: `e${i}`,
      decision: "new",
      candidateHandle: null,
      designationKind: "provisional",
    },
    initialTarget: null,
    initialPriorReference: null,
  }),
);
// Keep the original controller battery on its original wire contract. The
// default-on contract has its own controls below, not upgraded legacy mocks.
const config = { OLLAMA_EXTRACTION_MODEL: "fixture", IDENTITY_REVIEW_RECONSIDERATION: "0", IDENTITY_REVIEW_REFERENT_SCOPE: "0", IDENTITY_REVIEW_DESIGNATION_SCOPE: "0", IDENTITY_REVIEW_EXACT_WORD_COMPARISONS: "0", IDENTITY_REVIEW_COMPACT_DIFFERENCES: "0", IDENTITY_REVIEW_PERSISTENT_CONTEXT: "0" } as IngestionConfig;
const result = (
  comparisons: Array<{
    candidateHandle: string;
    relationship: "same_object" | "different_objects" | "uncertain";
  }> = [],
  ifNoPriorMatch: "new" | "unresolved" = "new",
) => ({
  currentMeaning: "A source-attested referent.",
  comparisons: comparisons.map((c) => ({
    ...c,
    candidateMeaning: "The supplied candidate.",
    rationale: "Fixture semantic judgment.",
  })),
  ifNoPriorMatch,
  designationKind: "provisional",
});
type Options = NonNullable<Parameters<typeof structuredAgentChat>[5]>;
function final(options: Options, value: unknown, turn = 1) {
  options.onTrace?.({
    phase: "assistant",
    turn,
    content: JSON.stringify(value),
    doneReason: "stop",
    toolCalls: [],
    toolsEnabled: true,
  });
}
function receiveSource(options: Options) {
  const readiness = options.finalReadiness?.();
  expect(readiness?.ready).toBe(false);
  if (!readiness || readiness.ready) throw Error("Expected evidence delivery");
  options.onTrace?.({
    phase: "control",
    turn: 1,
    action: "continue_required_work",
    reason: "application_incomplete",
    feedback: readiness.feedback,
    progressKey: readiness.progressKey,
  });
  return readiness.feedback;
}
function run(input = assignments, historian = {} as Historian, runtimeConfig = config,
  sourceBlocks: readonly SourceBlock[] = blocks) {
  const items = buildChapterAssignmentReviewItems(input, sourceBlocks);
  return reviewIdentityComparisons({
    config: runtimeConfig,
    chapter: 2,
    items,
    blocks: sourceBlocks,
    draftDecisions: buildDraftChapterAssignmentDecisions(items),
    historian,
    priorObjectHandle: (target) => target.candidateHandle,
  });
}
function focusedConflictFixture() {
  const priorCandidates = ["p46", "p47"].map((candidateHandle) => ({
    candidateHandle, name: candidateHandle, nameKind: "name" as const,
    matchedDesignation: null, kind: "organization", firstKnownChapter: 1,
    exactMatch: false, lexicalMatch: true, semanticDistance: null, excerpt: candidateHandle,
  }));
  const chapter = assignments.slice(0, 2).map((assignment, index) => ({
    ...assignment, priorCandidates: index === 0 ? priorCandidates : priorCandidates.slice(0, 1),
  }));
  const sourceBlocks = blocks.concat([
    { ...blocks[2]!, id: "b3", order: 3, text: "An unrelated interval.",
      startCodePoint: 150, endCodePoint: 150 + "An unrelated interval.".length },
    { ...blocks[2]!, id: "b4", order: 4, text: "A remote witness appeared.",
      startCodePoint: 200, endCodePoint: 200 + "A remote witness appeared.".length },
  ]);
  const accepted = {
    objects: [{ objectId: "church", members: ["r0", "r1"], assignment: "prior",
      priorKey: "p46", anchorReferentHandle: "r0" }],
    meanings: [
      { referentHandle: "r0", currentMeaning: "Nera in the source.", evidenceBlockId: "b0", evidenceQuote: "Nera" },
      { referentHandle: "r1", currentMeaning: "The captain in the source.", evidenceBlockId: "b1", evidenceQuote: "The captain" },
    ],
    rowActions: [
      { rowId: "r0:0", action: "replace", replacements: [{
        endpoint: { kind: "prior", id: "p47", anchorReferentHandle: "r0" },
        relationship: "different_objects", candidateMeaning: "The other prior.",
        rationale: "The source distinguishes it.", evidenceBlockIds: ["b0"],
      }] },
      { rowId: "r1:0", action: "replace", replacements: [
        { endpoint: { kind: "object", id: "church", anchorReferentHandle: null },
          relationship: "same_object", candidateMeaning: "The current object.",
          rationale: "The source joins it.", evidenceBlockIds: ["b1"] },
        { endpoint: { kind: "prior", id: "p47", anchorReferentHandle: "r0" },
          relationship: "different_objects", candidateMeaning: "The other prior.",
          rationale: "The source distinguishes it.", evidenceBlockIds: ["b1"] },
      ] },
      { rowId: "r1:1", action: "retain", replacements: [] },
    ],
  };
  return { chapter, sourceBlocks, accepted };
}
beforeEach(() => vi.clearAllMocks());

describe("comparison identity owner", () => {
  it("changes only the scope contrast in the default-on comparison request", async () => {
    const contrast = ' In "I am Mara, a Level 4 healer", the supplied mention "Level 4" denotes the level, not Mara. A title or description used to address or identify Mara can still denote Mara; a rank or class mentioned within that description does not become her identity merely because she holds it.';
    const wires: string[] = [];
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, tools, _execute, options = {}) => {
      wires.push(JSON.stringify({ schema: z.toJSONSchema(schema), messages, tools }));
      const value = result();
      final(options, value);
      return schema.parse(value);
    });
    for (const flag of ["0", undefined, "1"] as const)
      await run(assignments.slice(0, 1), {} as Historian,
        { ...config, IDENTITY_REVIEW_REFERENT_SCOPE: flag });
    const encodedContrast = JSON.stringify(contrast).slice(1, -1);
    expect(wires).toHaveLength(3);
    expect(wires[0]).not.toContain(encodedContrast);
    expect(wires[1]).toContain(encodedContrast);
    expect(wires[1]!.replace(encodedContrast, "")).toBe(wires[0]);
    expect(wires[2]).toBe(wires[1]);
  });

  it.each([
    { name: "legacy flags", base: config, assignmentCount: 1, expectedCalls: 1 },
    { name: "combined default-on flags", base: { OLLAMA_EXTRACTION_MODEL: "fixture" } as IngestionConfig, assignmentCount: 2, expectedCalls: 2 },
  ])("keeps healthy $name comparison wires and call counts identical across reconsideration arms", async ({ base, assignmentCount, expectedCalls }) => {
    const continuationText = "Nera, the captain, smiled.";
    const controlBlocks = assignmentCount === 2
      ? [blocks[0]!, { ...blocks[1]!, text: continuationText,
          endCodePoint: blocks[1]!.startCodePoint + [...continuationText].length }, ...blocks.slice(2)]
      : blocks;
    const controlAssignments = assignmentCount === 2
      ? [assignments[0]!, { ...assignments[1]!, entity: {
          ...assignments[1]!.entity, preferredName: "the captain", evidenceQuote: "the captain",
        }, context: continuationText }]
      : assignments.slice(0, 1);
    const wires: string[][] = [[], []];
    let arm = 0;
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, tools, _execute, options = {}) => {
      wires[arm]!.push(JSON.stringify({ schema: z.toJSONSchema(schema), messages, tools }));
      const packet = JSON.parse(messages[1]!.content!);
      const first = packet.currentReferent.referentHandle === "r0";
      const value = base.IDENTITY_REVIEW_DESIGNATION_SCOPE === "0"
        ? result()
        : {
            ...result(first ? [] : [{ candidateHandle: "c0", relationship: "same_object" }]),
            designationKind: first ? "name" : null,
            designationText: first ? "Nera" : null,
          };
      final(options, value);
      if (!first) {
        const feedback = receiveSource(options);
        expect(feedback).toContain("inspectCandidates");
        final(options, value, 2);
        expect(options.finalReadiness?.()).toEqual({ ready: true });
      }
      return schema.parse(value);
    });
    for (const flag of ["0", "1"] as const) {
      await run(controlAssignments, {} as Historian, {
        ...base, IDENTITY_REVIEW_RECONSIDERATION: flag,
      }, controlBlocks);
      arm++;
    }
    expect(wires[0]).toHaveLength(expectedCalls);
    expect(wires[1]).toHaveLength(expectedCalls);
    expect(wires[1]).toEqual(wires[0]);
  });
  it("routes a ready typed prior conflict to one focused owner call and then advances", async () => {
    const previous = ["p46", "p47"].map((candidateHandle) => ({
      candidateHandle, name: candidateHandle, nameKind: "name" as const,
      matchedDesignation: null, kind: "organization", firstKnownChapter: 1,
      exactMatch: false, lexicalMatch: true, semanticDistance: null, excerpt: candidateHandle,
    }));
    const chapter = assignments.slice(0, 2).map((assignment, index) => ({
      ...assignment,
      priorCandidates: index === 0 ? previous : [{ ...previous[0]!, name: "p46 via r1", excerpt: "r1-specific p46 excerpt" }],
    }));
    const calls: Array<{ schema: unknown; messages: unknown; tools: unknown }> = [];
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, tools, _execute, options = {}) => {
      calls.push({ schema: z.toJSONSchema(schema), messages, tools });
      const packet = JSON.parse(messages[1]!.content!);
      if (messages[0]!.content!.includes("one focused reconsideration")) {
        expect(packet.triggeringReferentHandle).toBe("r1");
        expect(packet.revisableRows.map((row: { rowId: string }) => row.rowId))
          .toEqual(["r0:0", "r1:0", "r1:1"]);
        expect(packet.revisableRows.find((row: { rowId: string }) => row.rowId === "r1:1")
          .candidateEndpoint.prior).toMatchObject({
            priorKey: "p46", designation: "p46 via r1", originalAnchor: { referentHandle: "r1" },
          });
        const response = {
          objects: [{ objectId: "church", members: ["r1", "r0"], assignment: "prior",
            priorKey: "p46", anchorReferentHandle: "r0" }],
          meanings: [
            { referentHandle: "r0", currentMeaning: "The person Nera.", evidenceBlockId: "b0", evidenceQuote: "Nera" },
            { referentHandle: "r1", currentMeaning: "The captain.", evidenceBlockId: "b1", evidenceQuote: "The captain" },
          ],
          rowActions: [
            { rowId: "r0:0", action: "replace", replacements: [{ endpoint: { kind: "prior", id: "p47", anchorReferentHandle: "r0" }, relationship: "different_objects", candidateMeaning: "The old candidate.", rationale: "Source distinguishes this candidate.", evidenceBlockIds: ["b0"] }] },
            { rowId: "r1:0", action: "replace", replacements: [
              { endpoint: { kind: "object", id: "church", anchorReferentHandle: null }, relationship: "same_object", candidateMeaning: "The current object.", rationale: "Source identifies the object.", evidenceBlockIds: ["b1"] },
              { endpoint: { kind: "prior", id: "p47", anchorReferentHandle: "r0" }, relationship: "different_objects", candidateMeaning: "The other prior.", rationale: "Source separates the prior.", evidenceBlockIds: ["b1"] },
            ] },
            { rowId: "r1:1", action: "retain", replacements: [] },
          ],
        };
        final(options, response);
        expect(options.finalReadiness?.()).toEqual({ ready: true });
        return schema.parse(response);
      }
      const first = packet.currentReferent.referentHandle === "r0";
      const value = result(first
        ? [{ candidateHandle: "c1", relationship: "same_object" }]
        : [{ candidateHandle: "c0", relationship: "same_object" }, { candidateHandle: "c1", relationship: "same_object" }]);
      final(options, value);
      if (!first) {
        receiveSource(options);
        final(options, value, 2);
      }
      return schema.parse(value);
    });
    const reviewed = await run(chapter, {} as Historian, {
      ...config, IDENTITY_REVIEW_RECONSIDERATION: "1",
    });
    expect(calls).toHaveLength(3);
    expect(reviewed.revisionRoutedReferentHandles).toEqual(["r0", "r1"]);
    expect(reviewed.review.decisions).toMatchObject([
      { referentHandle: "r0", decision: "existing", targetHandle: "p0" },
      { referentHandle: "r1", decision: "existing", targetHandle: "r0" },
    ]);
    expect(reviewed.acceptedComparisons).toBeUndefined();
    expect(reviewed.toolTrace.at(-1)?.toolName).toBe("identity_reconsideration_decision");
    expect(reviewed.toolTrace.at(-1)?.arguments).toMatchObject({
      trigger: "incompatible_priors", referentHandle: "r1", originalComparisonCount: 2,
    });
  });
  it("gives an earlier-difference crossing ordinary feedback before routing its repeated proposal", async () => {
    let focused = 0;
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, tools, _execute, options = {}) => {
      const packet = JSON.parse(messages[1]!.content!);
      if (messages[0]!.content!.includes("one focused reconsideration")) {
        focused++;
        expect((tools as Array<{ function: { name: string } }>).map((tool) => tool.function.name)).toEqual(["inspect_chapter_source"]);
        const response = {
          objects: [
            { objectId: "one", members: ["r0", "r2"], assignment: "new", priorKey: null, anchorReferentHandle: null },
            { objectId: "two", members: ["r1"], assignment: "new", priorKey: null, anchorReferentHandle: null },
          ],
          meanings: [
            { referentHandle: "r0", currentMeaning: "Nera.", evidenceBlockId: "b0", evidenceQuote: "Nera" },
            { referentHandle: "r1", currentMeaning: "The captain.", evidenceBlockId: "b1", evidenceQuote: "The captain" },
            { referentHandle: "r2", currentMeaning: "Nera's face.", evidenceBlockId: "b2", evidenceQuote: "Nera's face" },
          ],
          rowActions: [
            { rowId: "r1:0", action: "retain", replacements: [] },
            { rowId: "r2:0", action: "retain", replacements: [] },
            { rowId: "r2:1", action: "replace", replacements: [{
              endpoint: { kind: "object", id: "two", anchorReferentHandle: null },
              relationship: "different_objects", candidateMeaning: "The other object.",
              rationale: "The source keeps them apart.", evidenceBlockIds: ["b2"],
            }] },
          ],
        };
        final(options, response);
        expect(options.finalReadiness?.()).toEqual({ ready: true });
        return schema.parse(response);
      }
      const handle = packet.currentReferent.referentHandle;
      const value = result(handle === "r0" ? [] : handle === "r1"
        ? [{ candidateHandle: "c0", relationship: "different_objects" }]
        : [{ candidateHandle: "c0", relationship: "same_object" }, { candidateHandle: "c1", relationship: "same_object" }]);
      final(options, value);
      if (handle === "r2") {
        const sourceFeedback = receiveSource(options);
        expect(sourceFeedback).toContain("inspectCandidates");
        final(options, value, 2);
        const differenceFeedback = receiveSource(options);
        expect(differenceFeedback).toContain("contradictoryEarlierComparisons");
        final(options, value, 3);
        expect(options.finalReadiness?.()).toEqual({ ready: true });
      }
      return schema.parse(value);
    });
    const reviewed = await run(assignments, {} as Historian, {
      ...config, IDENTITY_REVIEW_RECONSIDERATION: "1",
    });
    expect(focused).toBe(1);
    expect(reviewed.review.decisions).toMatchObject([
      { referentHandle: "r0", decision: "new" },
      { referentHandle: "r1", decision: "new" },
      { referentHandle: "r2", decision: "existing", targetHandle: "r0" },
    ]);
  });
  it("retries an invalid focused replacement within the same whole-turn envelope", async () => {
    const priorCandidates = ["p46", "p47"].map((candidateHandle) => ({
      candidateHandle, name: candidateHandle, nameKind: "name" as const,
      matchedDesignation: null, kind: "organization", firstKnownChapter: 1,
      exactMatch: false, lexicalMatch: true, semanticDistance: null, excerpt: candidateHandle,
    }));
    const chapter = assignments.slice(0, 2).map((assignment, index) => ({
      ...assignment, priorCandidates: index === 0 ? priorCandidates : priorCandidates.slice(0, 1),
    }));
    let comparisonCalls = 0, focusedCalls = 0;
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, _tools, execute, options = {}) => {
      if (messages[0]!.content!.includes("one focused reconsideration")) {
        focusedCalls++;
        return schema.parse({ objects: [], meanings: [], rowActions: [] });
      }
      comparisonCalls++;
      const first = JSON.parse(messages[1]!.content!).currentReferent.referentHandle === "r0";
      if (!first) await execute("inspect_candidate", { candidateHandle: "c0" });
      const value = result(first
        ? [{ candidateHandle: "c1", relationship: "same_object" }]
        : [{ candidateHandle: "c0", relationship: "same_object" }, { candidateHandle: "c1", relationship: "same_object" }]);
      final(options, value);
      return schema.parse(value);
    });
    await expect(run(chapter, {} as Historian, { ...config, IDENTITY_REVIEW_RECONSIDERATION: "1" }))
      .rejects.toThrow("OLLAMA_STRUCTURED_SCHEMA_INVALID:IDENTITY_RECONSIDERATION_MEMBER_COVERAGE");
    expect(comparisonCalls).toBe(5);
    expect(focusedCalls).toBe(4);
  });
  it("retries a failed focused call with fresh proposal, exposure, trace, and original rows", async () => {
    const { chapter, sourceBlocks, accepted } = focusedConflictFixture();
    const tentative = { ...accepted, meanings: [
      { referentHandle: "r0", currentMeaning: "The remote witness.", evidenceBlockId: "b4", evidenceQuote: "A remote witness" },
      accepted.meanings[1]!,
    ] };
    const packets: string[] = [];
    const comparisonVisits: Array<{ handle: string; seed: number | undefined }> = [];
    let focusedCalls = 0;
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, _tools, execute, options = {}) => {
      const packet = JSON.parse(messages[1]!.content!);
      if (messages[0]!.content!.includes("one focused reconsideration")) {
        packets.push(messages[1]!.content!);
        expect(packet.revisableRows.map((row: { rowId: string }) => row.rowId))
          .toEqual(["r0:0", "r1:0", "r1:1"]);
        expect(packet.oldComponents).toMatchObject([{ members: ["r0"], priorKey: "p47" }]);
        expect(packet.sourceBlocks.map((block: { id: string }) => block.id)).not.toContain("b4");
        if (focusedCalls++ === 0) {
          expect(options.seed).toBe(42);
          await execute("inspect_chapter_source", { blockIds: ["b4"] });
          final(options, tentative);
          expect(options.finalReadiness?.()).toEqual({ ready: true });
          throw new Error("OLLAMA_TIMEOUT");
        }
        expect(options.seed).toBe(43);
        expect(options.finalReadiness?.()).toEqual({ ready: true });
        final(options, tentative);
        expect(options.finalReadiness?.()).toMatchObject({
          ready: false, feedback: expect.stringContaining("MEANING_SOURCE_INVALID:r0:b4"),
        });
        final(options, accepted, 2);
        expect(options.finalReadiness?.()).toEqual({ ready: true });
        return schema.parse(accepted);
      }
      const handle = packet.currentReferent.referentHandle;
      comparisonVisits.push({ handle, seed: options.seed });
      const first = handle === "r0";
      if (!first) await execute("inspect_candidate", { candidateHandle: "c0" });
      const value = result(first
        ? [{ candidateHandle: "c1", relationship: "same_object" }]
        : [{ candidateHandle: "c0", relationship: "same_object" }, { candidateHandle: "c1", relationship: "same_object" }]);
      final(options, value);
      return schema.parse(value);
    });
    const reviewed = await run(chapter, {} as Historian,
      { ...config, IDENTITY_REVIEW_RECONSIDERATION: "1" }, sourceBlocks);
    expect(focusedCalls).toBe(2);
    expect(comparisonVisits).toEqual([
      { handle: "r0", seed: 42 },
      { handle: "r1", seed: 42 },
      { handle: "r1", seed: 43 },
    ]);
    expect(packets[1]).toBe(packets[0]);
    expect(reviewed.review.decisions).toMatchObject([
      { referentHandle: "r0", decision: "existing", targetHandle: "p0" },
      { referentHandle: "r1", decision: "existing", targetHandle: "r0" },
    ]);
    expect(reviewed.toolTrace.at(-1)?.result).toMatchObject({ inspectedBlockIds: [],
      trace: [{ phase: "assistant", turn: 1 }, { phase: "assistant", turn: 2 }] });
  });
  it("propagates focused-call cancellation without retrying or advancing to another referent", async () => {
    const { chapter, sourceBlocks, accepted } = focusedConflictFixture();
    const input = [...chapter, assignments[2]!];
    const originalInput = JSON.stringify(input);
    const abort = new DOMException("Operation cancelled", "AbortError");
    const visited: string[] = [];
    let focusedCalls = 0;
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, _tools, execute, options = {}) => {
      const packet = JSON.parse(messages[1]!.content!);
      if (messages[0]!.content!.includes("one focused reconsideration")) {
        focusedCalls++;
        expect(packet.revisableRows.map((row: { rowId: string }) => row.rowId))
          .toEqual(["r0:0", "r1:0", "r1:1"]);
        expect(packet.oldComponents).toMatchObject([{ members: ["r0"], priorKey: "p47" }]);
        await execute("inspect_chapter_source", { blockIds: ["b4"] });
        final(options, accepted);
        expect(options.finalReadiness?.()).toEqual({ ready: true });
        throw abort;
      }
      const handle = packet.currentReferent.referentHandle;
      visited.push(handle);
      if (handle === "r1") await execute("inspect_candidate", { candidateHandle: "c0" });
      const value = result(handle === "r0"
        ? [{ candidateHandle: "c1", relationship: "same_object" }]
        : [{ candidateHandle: "c0", relationship: "same_object" }, { candidateHandle: "c1", relationship: "same_object" }]);
      final(options, value);
      return schema.parse(value);
    });
    await expect(run(input, {} as Historian,
      { ...config, IDENTITY_REVIEW_RECONSIDERATION: "1" }, sourceBlocks)).rejects.toBe(abort);
    expect(focusedCalls).toBe(1);
    expect(visited).toEqual(["r0", "r1"]);
    expect(JSON.stringify(input)).toBe(originalInput);
  });
  it("does not retry a nested trusted prior lookup failure or advance the owner", async () => {
    const { chapter, sourceBlocks } = focusedConflictFixture();
    const input = [...chapter, assignments[2]!];
    const originalInput = JSON.stringify(input);
    const historian = {
      resolutionCandidateEntityId: vi.fn(() => undefined),
      call: vi.fn(() => { throw new Error("TRUSTED_LOOKUP_SHOULD_NOT_RUN"); }),
    } as unknown as Historian;
    const visited: string[] = [];
    let focusedCalls = 0;
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, _tools, execute, options = {}) => {
      const packet = JSON.parse(messages[1]!.content!);
      if (messages[0]!.content!.includes("one focused reconsideration")) {
        focusedCalls++;
        expect(packet.triggeringReferentHandle).toBe("r1");
        expect(packet.revisableRows.map((row: { rowId: string }) => row.rowId))
          .toEqual(["r0:0", "r1:0", "r1:1"]);
        await execute("inspect_prior_target", { priorKey: "p47", anchorReferentHandle: "r0",
          query: "Check the frozen prior receipt." });
        throw new Error("TRUSTED_PRIOR_LOOKUP_UNEXPECTED_RETURN");
      }
      const handle = packet.currentReferent.referentHandle;
      visited.push(handle);
      if (handle === "r1") await execute("inspect_candidate", { candidateHandle: "c0" });
      const value = result(handle === "r0"
        ? [{ candidateHandle: "c1", relationship: "same_object" }]
        : [{ candidateHandle: "c0", relationship: "same_object" }, { candidateHandle: "c1", relationship: "same_object" }]);
      final(options, value);
      return schema.parse(value);
    });
    await expect(run(input, historian, { ...config, IDENTITY_REVIEW_RECONSIDERATION: "1" }, sourceBlocks))
      .rejects.toThrow("IDENTITY_RECONSIDERATION_PRIOR_TARGET_NOT_EXPOSED");
    expect(focusedCalls).toBe(1);
    expect(visited).toEqual(["r0", "r1"]);
    expect(historian.resolutionCandidateEntityId).toHaveBeenCalledTimes(1);
    expect(historian.call).not.toHaveBeenCalled();
    expect(JSON.stringify(input)).toBe(originalInput);
  });
  it("retries whitespace-only operational meaning inside the owner, before publication", async () => {
    let attempts = 0;
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, _messages, _tools, _execute, options = {}) => {
      const value = { ...result(), currentMeaning: attempts++ === 0 ? "   " : "The reviewed source person." };
      final(options, value);
      return schema.parse(value);
    });
    const reviewed = await run(assignments.slice(0, 1), {} as Historian,
      { ...config, IDENTITY_REVIEW_PERSISTENT_CONTEXT: "1" });
    expect(attempts).toBe(2);
    expect(reviewed.acceptedComparisons?.[0]?.currentMeaning).toBe("The reviewed source person.");
  });

  it("binds prior history to shown handles and keeps rollback tool bytes unchanged", async () => {
    const reviewedIdentityContext = {
      availability: "recorded" as const, occurrenceCount: 1,
      origin: { recordId: "occurrence-1", chapter: 1,
        occurrenceText: "an unnamed wraith", reviewedMeaning: "The wraith by the gate.",
        sourceBlockDatabaseId: "source-1", exactTextHash: "hash-1" },
      latest: { recordId: "occurrence-1", chapter: 1,
        occurrenceText: "an unnamed wraith", reviewedMeaning: "The wraith by the gate.",
        sourceBlockDatabaseId: "source-1", exactTextHash: "hash-1" },
      historyScope: "origin_and_latest_only" as const,
    };
    const priorCandidates = ["gate wraith", "river wraith"].map((name, index) => ({
      candidateHandle: `candidate:${index}`, name,
      nameKind: "provisional" as const, matchedDesignation: null,
      kind: "person", firstKnownChapter: 1, exactMatch: false,
      lexicalMatch: true, semanticDistance: null, excerpt: name,
      reviewedIdentityContext,
    }));
    const assignment: ResolutionReviewAssignment = {
      ...assignments[0]!, priorCandidates,
      reviewedDistinctions: [{ leftCandidateHandle: "candidate:0",
        rightCandidateHandle: "candidate:1", chapter: 1, recordId: "difference-1",
        status: "historical_review_not_binding" }],
    };
    const historian = {
      resolutionCandidateEntityId: (_set: string, handle: string) => handle,
      call: async () => ({ status: "ok" }),
      reviewedIdentityContextForCandidate: () => ({
        entry: { ...reviewedIdentityContext, origin: {
          id: "occurrence-1", visibleFromChapter: 1,
          occurrenceText: "an unnamed wraith", reviewedMeaning: "The wraith by the gate.",
          sourceDocumentId: "document-1", sourceContentHash: "document-hash",
          sourceBlockId: "source-1", sourceBlockTextHash: "block-hash",
          sourceBlockText: "An unnamed wraith stood by the gate.",
          exactText: "an unnamed wraith", exactTextHash: "hash-1",
          startCodePoint: 0, endCodePoint: 17,
          shownCompleteCurrentSources: [], inspectedCompleteCurrentSources: [],
        }, latest: null }, distinctions: [],
        historyScope: "origin_and_latest_plus_latest_exposed_pairs",
        olderHistoryPageAvailable: false,
      }),
    } as unknown as Historian;
    const inspectResults: unknown[] = [];
    const packets: unknown[] = [];
    vi.mocked(structuredAgentChat).mockImplementation(async (_c, schema, messages, _t, execute, options = {}) => {
      packets.push(JSON.parse(messages[1]!.content!));
      inspectResults.push(await execute("inspect_prior_target", {
        candidateHandle: "c0", query: "wraith",
      }));
      const value = result();
      final(options, value);
      return schema.parse(value);
    });
    await run([assignment], historian, { ...config, IDENTITY_REVIEW_PERSISTENT_CONTEXT: "1" });
    await run([assignment], historian, config);
    expect(packets[0]).toHaveProperty("candidates.0.priorCorpusTarget.reviewedIdentityContext.origin.reviewedMeaning", "The wraith by the gate.");
    expect(packets[0]).toHaveProperty("priorReviewedDistinctions.pairs.0.leftCandidate", "c0");
    expect(packets[0]).toHaveProperty("priorReviewedDistinctions.pairs.0.rightCandidate", "c1");
    expect(inspectResults[0]).toHaveProperty("reviewedIdentityHistory.origin.source.blockText", "An unnamed wraith stood by the gate.");
    expect(inspectResults[0]).toHaveProperty("reviewedIdentityHistory.olderHistoryPageAvailable", false);
    expect(packets[1]).not.toHaveProperty("priorReviewedDistinctions");
    expect(packets[1]).not.toHaveProperty("candidates.0.priorCorpusTarget.reviewedIdentityContext");
    expect(inspectResults[1]).not.toHaveProperty("reviewedIdentityHistory");
  });
  it("preserves the verified legacy prompt and contract when naming scope is disabled", async () => {
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, _tools, execute, options = {}) => {
      // Verified against HEAD 8401502 and the exact 145-request Chapter 6
      // reconstruction, not a hash blessed from an unvalidated new prompt.
      expect(createHash("sha256").update(messages[0]!.content!).digest("hex")).toBe(
        "fddc16fc74deea9cf9360af4dcac857f28461c24816bd4e3ae0bea3a2ce3edc7",
      );
      expect(z.toJSONSchema(schema).properties).not.toHaveProperty("designationText");
      const packet = JSON.parse(messages[1]!.content!);
      const first = packet.currentReferent.referentHandle === "r0";
      for (const candidate of packet.candidates) {
        for (const member of candidate.currentChapterObject ?? []) {
          expect(member).not.toHaveProperty("admittedDesignation");
          expect(packet.reviewedSourceBlocks.map((block: { id: string }) => block.id)).toContain(member.blockId);
        }
      }
      if (!first) await execute("inspect_candidate", { candidateHandle: "c0" });
      const value = result(first ? [] : [{ candidateHandle: "c0", relationship: "same_object" }]);
      final(options, value);
      return schema.parse(value);
    });
    const reviewed = await run(assignments.slice(0, 2));
    expect(reviewed.review.decisions).toMatchObject([
      { referentHandle: "r0", decision: "new", targetHandle: null, designationKind: "provisional" },
      { referentHandle: "r1", decision: "existing", targetHandle: "r0", designationKind: "provisional" },
    ]);
    for (const decision of reviewed.review.decisions) expect(decision).not.toHaveProperty("designationText");
  });

  it.each([null, "alias"] as const)("keeps identity when the naming owner returns %s", async (designationKind) => {
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, _tools, execute, options = {}) => {
      const packet = JSON.parse(messages[1]!.content!);
      const first = packet.currentReferent.referentHandle === "r0";
      expect(messages[0]!.content).toContain('Use Captain as my code name');
      expect(messages[0]!.content).toContain('A named physical star remains a different entity');
      if (!first) {
        expect(packet.candidates[0].currentChapterObject[0].admittedDesignation).toEqual({ text: "Nera", kind: "name" });
        await execute("inspect_candidate", { candidateHandle: "c0" });
      }
      const value = {
        ...result(first ? [] : [{ candidateHandle: "c0", relationship: "same_object" }]),
        designationKind: first ? "name" : designationKind,
        designationText: first ? "Nera" : designationKind ? "The captain" : null,
      };
      final(options, value);
      return schema.parse(value);
    });
    const reviewed = await run(assignments.slice(0, 2), {} as Historian, { ...config, IDENTITY_REVIEW_DESIGNATION_SCOPE: undefined });
    expect(reviewed.review.decisions).toMatchObject([
      { decision: "new", targetHandle: null, designationKind: "name", designationText: "Nera" },
      { decision: "existing", targetHandle: "r0", designationKind, designationText: designationKind ? "The captain" : null },
    ]);
  });

  it("keeps an unnamed new object and repairs missing or inconsistent naming fields in-context", async () => {
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, _messages, _tools, _execute, options = {}) => {
      const unnamed = { ...result(), designationKind: null, designationText: null };
      final(options, unnamed);
      expect(options.finalReadiness?.()).toMatchObject({ ready: false, feedback: expect.stringContaining('"newObjectNeedsLabel":true') });
      final(options, { ...unnamed, designationText: "Nera" }, 2);
      expect(options.finalReadiness?.()).toMatchObject({ ready: false, feedback: expect.stringContaining('"inconsistentDesignation":true') });
      const labeled = { ...result(), designationText: "Nera" };
      final(options, labeled, 3);
      expect(options.finalReadiness?.()).toEqual({ ready: true });
      return schema.parse(labeled);
    });
    const reviewed = await run(assignments.slice(0, 1), {} as Historian, { ...config, IDENTITY_REVIEW_DESIGNATION_SCOPE: "1" });
    expect(reviewed.review.decisions[0]).toMatchObject({ decision: "new", designationKind: "provisional", designationText: "Nera" });
    expect(structuredAgentChat).toHaveBeenCalledTimes(1);
  });

  it("retains an unresolved occurrence when a later named referent supplies its new-object anchor", async () => {
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, _tools, execute, options = {}) => {
      const packet = JSON.parse(messages[1]!.content!);
      const first = packet.currentReferent.referentHandle === "r0";
      if (!first) {
        expect(packet.candidates[0].currentChapterObject[0].admittedDesignation).toBeNull();
        await execute("inspect_candidate", { candidateHandle: "c0" });
      }
      const value = {
        ...result(first ? [] : [{ candidateHandle: "c0", relationship: "same_object" }], first ? "unresolved" : "new"),
        designationKind: first ? null : "name",
        designationText: first ? null : "Nera",
      };
      final(options, value);
      return schema.parse(value);
    });
    const reviewed = await run(assignments.slice(0, 2), {} as Historian, { ...config, IDENTITY_REVIEW_DESIGNATION_SCOPE: "1" });
    expect(reviewed.review.decisions).toMatchObject([
      { decision: "existing", targetHandle: "r1", designationKind: null, designationText: null },
      { decision: "new", targetHandle: null, designationKind: "name", designationText: "Nera" },
    ]);
  });

  it.each([undefined, "1", "0"])("advertises each lookup's actual scope, including dual-scope candidates (%s)", async (flag) => {
    const prior = (handle: string) => ({
      candidateHandle: handle, name: "Earlier person", nameKind: "name" as const,
      matchedDesignation: null, kind: "person", firstKnownChapter: 1,
      exactMatch: false, lexicalMatch: false, semanticDistance: 0.2, excerpt: "Earlier source.",
    });
    const input = assignments.map((a, i) => ({
      ...a, priorCandidates: i === 0 ? [prior("prior:0")] : i === 2 ? [prior("prior:0"), prior("prior:1")] : [],
    }));
    const historian = {
      resolutionCandidateEntityId: (_set: string, handle: string) => handle,
      call: vi.fn(async () => ({ status: "ok" })),
    } as unknown as Historian;
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, tools, execute, options = {}) => {
      const packet = JSON.parse(messages[1]!.content!);
      const definitions = tools as Array<{function: {name: string; parameters: {properties: {candidateHandle?: {enum: string[]}}}}}>;
      const handles = (name: string) => definitions.find(t => t.function.name === name)?.function.parameters.properties.candidateHandle?.enum;
      const first = packet.currentReferent.referentHandle === "r0";
      if (first) {
        expect(handles("inspect_candidate")).toBeUndefined();
        expect(handles("inspect_prior_target")).toEqual(["c0"]);
      }
      if (packet.currentReferent.referentHandle === "r2") {
        expect(handles("inspect_candidate")).toEqual(flag === "0" ? ["c0", "c1", "c2"] : ["c0", "c1"]);
        expect(handles("inspect_prior_target")).toEqual(flag === "0" ? ["c0", "c1", "c2"] : ["c0", "c2"]);
        await expect(execute("inspect_candidate", {candidateHandle: "c2"})).rejects.toMatchObject({issues: expect.any(Array)});
        await expect(execute("inspect_prior_target", {candidateHandle: "c1", query: "Evidence"})).rejects.toMatchObject({issues: expect.any(Array)});
        for (const candidateHandle of ["c0", "c1"]) await execute("inspect_candidate", {candidateHandle});
        for (const candidateHandle of ["c0", "c2"]) await execute("inspect_prior_target", {candidateHandle, query: "Evidence"});
      }
      const value = result(packet.candidates.map((c: {candidateHandle: string}) => ({
        candidateHandle: c.candidateHandle, relationship: first ? "same_object" : "different_objects",
      })));
      final(options, value);
      return schema.parse(value);
    });
    await run(input, historian, {...config, IDENTITY_REVIEW_TOOL_SCOPES: flag as "0" | "1" | undefined});
    expect(historian.call).toHaveBeenCalledTimes(4);
  });

  it("returns an empty review without model work when no referents exist", async () => {
    expect(await run([])).toEqual({ review: { decisions: [] }, toolTrace: [] });
    expect(structuredAgentChat).not.toHaveBeenCalled();
  });

  it("rejects missing source before starting model work", async () => {
    const items = buildChapterAssignmentReviewItems(assignments, blocks);
    await expect(reviewIdentityComparisons({
      config,
      chapter: 2,
      items,
      blocks: blocks.slice(1),
      draftDecisions: buildDraftChapterAssignmentDecisions(items),
      historian: {} as Historian,
      priorObjectHandle: (target) => target.candidateHandle,
    })).rejects.toThrow("IDENTITY_REVIEW_SOURCE_BLOCK_MISSING");
    expect(structuredAgentChat).not.toHaveBeenCalled();
  });

  it("distinguishes a displayed prior card's origin from its retained receipt anchor", async () => {
    const input = assignments.slice(0, 2).map((assignment, index) => ({
      ...assignment,
      priorCandidates: [
        {
          candidateHandle: `candidate:${index}`,
          name: "Nera",
          nameKind: "name" as const,
          matchedDesignation: null,
          kind: "person",
          firstKnownChapter: 1,
          exactMatch: false,
          lexicalMatch: false,
          semanticDistance: 0.1,
          excerpt: "Nera is the captain.",
        },
      ],
    }));
    const items = buildChapterAssignmentReviewItems(input, blocks);
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_config, schema, messages, _tools, _execute, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        expect(packet.candidates).toHaveLength(1);
        expect(packet.candidates[0]).not.toHaveProperty("priorCard");
        const value = result([
          { candidateHandle: "c0", relationship: "same_object" },
        ]);
        final(options, value);
        if (packet.currentReferent.referentHandle === "r1") {
          receiveSource(options);
          final(options, value, 2);
        }
        return schema.parse(value);
      },
    );
    const reviewed = await reviewIdentityComparisons({
      config,
      chapter: 2,
      items,
      blocks,
      draftDecisions: buildDraftChapterAssignmentDecisions(items),
      historian: {} as Historian,
      priorObjectHandle: () => "one-persistent-entity",
    });
    expect(reviewed.toolTrace[1]!.arguments).toMatchObject({
      candidateBindings: [
        {
          candidateHandle: "c0",
          priorTarget: {
            anchorReferentHandle: "r0",
            candidateSetId: "set:0",
            candidateHandle: "candidate:0",
          },
          priorCardSource: {
            referentHandle: "r1",
            candidateSetId: "set:1",
            candidateHandle: "candidate:1",
          },
        },
      ],
    });
    expect(
      reviewed.review.decisions.map((d) => [d.decision, d.targetHandle]),
    ).toEqual([
      ["existing", "p0"],
      ["existing", "r0"],
    ]);
  });

  it("records candidate bindings before a later referent fails", async () => {
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_config, schema, messages, _tools, _execute, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        if (packet.currentReferent.referentHandle === "r1")
          throw Error("HISTORIAN_SOURCE_INVARIANT_FAILED");
        const value = result();
        final(options, value);
        return schema.parse(value);
      },
    );
    await expect(run()).rejects.toThrow("HISTORIAN_SOURCE_INVARIANT_FAILED");
    const scopes = vi
      .mocked(auditOperation)
      .mock.calls.filter(
        ([operation]) => operation === "chapter_identity_comparison",
      );
    expect(scopes).toHaveLength(2);
    expect(scopes[1]![1]).toMatchObject({
      chapter: 2,
      referentHandle: "r1",
      candidateBindings: [
        { candidateHandle: "c0", referentHandles: ["r0"], priorTarget: null },
      ],
    });
  });

  it("assembles only explicit equivalence and delivers selected source before acceptance", async () => {
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_config, schema, messages, _tools, _execute, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        expect(packet).not.toHaveProperty("candidateBindings");
        const handle = packet.currentReferent.referentHandle;
        if (handle === "r0") {
          expect(packet.candidates).toEqual([]);
          expect(packet.comparisonScope).toContain("Return comparisons: []");
        } else {
          expect(packet).not.toHaveProperty("comparisonScope");
        }
        const value = result(
          handle === "r0"
            ? []
            : [
                {
                  candidateHandle: "c0",
                  relationship:
                    handle === "r1" ? "same_object" : "different_objects",
                },
              ],
        );
        final(options, value);
        if (handle === "r1") {
          expect(packet.candidates[0].currentChapterObject).toEqual([
            { designation: "Nera", blockId: "b0", evidenceQuote: "Nera" },
          ]);
          expect(packet.reviewedSourceBlocks).toEqual([
            { id: "b0", text: blocks[0]!.text },
          ]);
          expect(receiveSource(options)).toContain("Nera held her compass.");
          final(options, value, 2);
        }
        expect(options.finalReadiness?.()).toEqual({ ready: true });
        return schema.parse(value);
      },
    );
    const output = await run();
    expect(
      output.review.decisions.map((d) => [d.decision, d.targetHandle]),
    ).toEqual([
      ["new", null],
      ["existing", "r0"],
      ["new", null],
    ]);
    expect(output.toolTrace).toHaveLength(3);
    expect(output.toolTrace[1]!.arguments).toMatchObject({
      candidateBindings: [
        { candidateHandle: "c0", referentHandles: ["r0"], priorTarget: null },
      ],
    });
    expect(output.toolTrace[2]!.arguments).toMatchObject({
      candidateBindings: [
        {
          candidateHandle: "c0",
          referentHandles: ["r0", "r1"],
          priorTarget: null,
        },
      ],
    });
    expect(output.toolTrace[1]!.result).toMatchObject({
      trace: expect.arrayContaining([
        expect.objectContaining({
          phase: "control",
          action: "continue_required_work",
        }),
      ]),
    });
  });

  it("does not infer identity from identical names or explanatory prose", async () => {
    const input = assignments.slice(0, 2).map((a) => ({
      ...a,
      entity: { ...a.entity, preferredName: "Captain" },
    }));
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        const value = result(
          packet.currentReferent.referentHandle === "r0"
            ? []
            : [{ candidateHandle: "c0", relationship: "different_objects" }],
        );
        value.currentMeaning = "These words resemble another name.";
        final(options, value);
        return schema.parse(value);
      },
    );
    expect((await run(input)).review.decisions.map((d) => d.decision)).toEqual([
      "new",
      "new",
    ]);
  });

  it("requires same-block comparisons without treating shared source as identity", async () => {
    const sourceBlocks = [{ ...blocks[0]!, text: "Nera, the captain, held her compass." }];
    const input = ["Nera", "the captain", "her compass"].map((name, index) => ({
      ...assignments[index]!,
      entity: { ...assignments[index]!.entity, preferredName: name, evidenceQuote: name, blockId: "b0" },
      context: sourceBlocks[0]!.text,
    }));
    const items = buildChapterAssignmentReviewItems(input, sourceBlocks);
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_config, schema, messages, _tools, _execute, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        const handle = packet.currentReferent.referentHandle;
        expect(packet.draftDecision).toBe("new");
        expect(packet.requiredComparisons).toEqual(handle === "r0" ? [] : ["c0"]);
        const value = result(handle === "r0" ? [] : [{ candidateHandle: "c0",
          relationship: handle === "r1" ? "same_object" : "different_objects" }]);
        final(options, value);
        if (handle === "r1") { receiveSource(options); final(options, value, 2); }
        return schema.parse(value);
      },
    );
    const reviewed = await reviewIdentityComparisons({ config, chapter: 2, items,
      blocks: sourceBlocks, draftDecisions: buildDraftChapterAssignmentDecisions(items),
      historian: {} as Historian, priorObjectHandle: (target) => target.candidateHandle });
    expect(reviewed.review.decisions.map(d => [d.decision, d.targetHandle])).toEqual([
      ["new", null], ["existing", "r0"], ["new", null],
    ]);
  });

  it("retains explicit unresolved referents without publishing or silently dropping them", async () => {
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        const value = result(packet.requiredComparisons.map((candidateHandle: string) => ({
          candidateHandle, relationship: "uncertain" as const,
        })), "unresolved");
        final(options, value);
        return schema.parse(value);
      },
    );
    const output = await run();
    expect(output.review.decisions).toHaveLength(3);
    expect(
      output.review.decisions.every(
        (d) =>
          d.decision === "unresolved" &&
          d.targetHandle === null &&
          d.designationKind === null,
      ),
    ).toBe(true);
  });

  it("keeps the standard non-thinking agent policy for every designation kind", async () => {
    const input = assignments.map((a, i) => ({
      ...a,
      entity: { ...a.entity, preferredName: "Captain", nameKind: i === 1 ? "title" as const : "provisional" as const },
    }));
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        expect(options).not.toHaveProperty("think");
        const value = result(packet.requiredComparisons.map((candidateHandle: string) => ({
          candidateHandle, relationship: "different_objects" as const,
        })));
        final(options, value);
        return schema.parse(value);
      },
    );
    expect((await run(input)).review.decisions.map(d => d.decision)).toEqual(["new", "new", "new"]);
  });

  it("requires adjacent-context candidates and a distant draft target without deciding identity", async () => {
    const sourceBlocks = Array.from({ length: 9 }, (_, i) => ({
      ...blocks[0]!, id: `b${i}`, order: i, text: `Entity ${i} stood there.`,
    }));
    const input = [0, 3, 4, 8].map((blockIndex, i) => ({
      ...assignments[0]!,
      entity: { ...assignments[0]!.entity, candidateId: `e${i}`, ref: `new:${i}`,
        preferredName: `Entity ${blockIndex}`, evidenceQuote: `Entity ${blockIndex}`, blockId: `b${blockIndex}` },
      context: sourceBlocks[blockIndex]!.text,
      ...(i === 3 ? { initialDecision: { ...assignments[0]!.initialDecision, decision: "existing" as const },
        initialTarget: { ref: "new:0", preferredName: "Entity 0", kind: "person" as const } } : {}),
    }));
    const items = buildChapterAssignmentReviewItems(input, sourceBlocks);
    const expected = [[], ["c0"], ["c1"], ["c0"]];
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        expect(packet.requiredComparisons).toEqual(expected[Number(packet.currentReferent.referentHandle.slice(1))]);
        const value = result(packet.requiredComparisons.map((candidateHandle: string) => ({
          candidateHandle, relationship: "different_objects" as const,
        })));
        final(options, value);
        return schema.parse(value);
      },
    );
    const reviewed = await reviewIdentityComparisons({ config, chapter: 2, items,
      blocks: sourceBlocks, draftDecisions: buildDraftChapterAssignmentDecisions(items),
      historian: {} as Historian, priorObjectHandle: target => target.candidateHandle });
    expect(reviewed.review.decisions.map(d => d.decision)).toEqual(["new", "new", "new", "new"]);
  });

  it.each([
    { flag: "1" as const, relationship: "different_objects" as const, decisions: ["new", "new"] },
    { flag: "1" as const, relationship: "same_object" as const, decisions: ["new", "existing"] },
    { flag: "0" as const, relationship: "different_objects" as const, decisions: ["new", "new"] },
  ])("routes distant equal wording while the model owns $relationship (flag $flag)", async ({ flag, relationship, decisions }) => {
    const sourceBlocks = Array.from({ length: 10 }, (_, index) => ({
      ...blocks[0]!, id: `b${index}`, order: index,
      text: index === 0 ? "Morgan arrived from the north." : index === 9 ? "Morgan arrived from the south." : `Other event ${index}.`,
    }));
    const input = [0, 9].map((blockIndex, index) => ({
      ...assignments[0]!,
      entity: { ...assignments[0]!.entity, candidateId: `e${index}`, ref: `new:${index}`,
        preferredName: "Morgan", evidenceQuote: "Morgan", blockId: `b${blockIndex}` },
      context: sourceBlocks[blockIndex]!.text,
    }));
    const items = buildChapterAssignmentReviewItems(input, sourceBlocks);
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, _tools, _execute, options = {}) => {
      const packet = JSON.parse(messages[1]!.content!);
      const first = packet.currentReferent.referentHandle === "r0";
      expect(packet.requiredComparisons).toEqual(first || flag === "0" ? [] : ["c0"]);
      expect(createHash("sha256").update(messages[0]!.content!).digest("hex")).toBe(
        "fddc16fc74deea9cf9360af4dcac857f28461c24816bd4e3ae0bea3a2ce3edc7",
      );
      const value = result(first ? [] : [{ candidateHandle: "c0", relationship }]);
      final(options, value);
      if (!first && relationship === "same_object") {
        receiveSource(options);
        final(options, value, 2);
      }
      return schema.parse(value);
    });
    const reviewed = await reviewIdentityComparisons({
      config: { ...config, IDENTITY_REVIEW_EXACT_WORD_COMPARISONS: flag }, chapter: 2,
      items, blocks: sourceBlocks, draftDecisions: buildDraftChapterAssignmentDecisions(items),
      historian: {} as Historian, priorObjectHandle: target => target.candidateHandle,
    });
    expect(reviewed.review.decisions.map(decision => decision.decision)).toEqual(decisions);
  });

  it("can keep a continuing actor distinct from an original bearer while reusing the original bearer", async () => {
    const sourceBlocks = Array.from({ length: 9 }, (_, index) => ({
      ...blocks[0]!, id: `b${index}`, order: index,
      text: index === 0 ? "The continuing actor spoke." :
        index === 1 ? "The original bearer was remembered." :
          index === 8 ? "The original bearer was remembered again." : `Other event ${index}.`,
    }));
    const names = ["the continuing actor", "the original bearer", "the original bearer"];
    const input = [0, 1, 8].map((blockIndex, index) => ({
      ...assignments[0]!,
      entity: { ...assignments[0]!.entity, candidateId: `e${index}`, ref: `new:${index}`,
        preferredName: names[index]!, evidenceQuote: names[index]!, blockId: `b${blockIndex}` },
      context: sourceBlocks[blockIndex]!.text,
    }));
    const items = buildChapterAssignmentReviewItems(input, sourceBlocks);
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, _tools, _execute, options = {}) => {
      const packet = JSON.parse(messages[1]!.content!);
      const handle = packet.currentReferent.referentHandle;
      expect(packet.requiredComparisons).toEqual(handle === "r0" ? [] : handle === "r1" ? ["c0"] : ["c1"]);
      const value = result(handle === "r0" ? [] : [{
        candidateHandle: handle === "r1" ? "c0" : "c1",
        relationship: handle === "r1" ? "different_objects" : "same_object",
      }]);
      final(options, value);
      if (handle === "r2") { receiveSource(options); final(options, value, 2); }
      return schema.parse(value);
    });
    const reviewed = await reviewIdentityComparisons({
      config: { ...config, IDENTITY_REVIEW_EXACT_WORD_COMPARISONS: "1" }, chapter: 2,
      items, blocks: sourceBlocks, draftDecisions: buildDraftChapterAssignmentDecisions(items),
      historian: {} as Historian, priorObjectHandle: target => target.candidateHandle,
    });
    expect(reviewed.review.decisions.map(decision => [decision.decision, decision.targetHandle])).toEqual([
      ["new", null], ["new", null], ["existing", "r1"],
    ]);
  });

  it("retries the failed referent with fresh invocation state, retaining earlier accepted work", async () => {
    const seeds: number[] = [];
    let calls = 0;
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        calls++;
        if (packet.currentReferent.referentHandle === "r1") {
          seeds.push(options.seed!);
          if (seeds.length < 4) throw Error("OLLAMA_AGENT_RESPONSE_EMPTY");
        }
        const value = result(packet.requiredComparisons.map((candidateHandle: string) => ({
          candidateHandle, relationship: "different_objects" as const,
        })));
        final(options, value);
        return schema.parse(value);
      },
    );
    expect((await run()).review.decisions).toHaveLength(3);
    expect(seeds).toEqual([42, 43, 44, 45]);
    expect(calls).toBe(6);
  });

  it("fails closed on an omitted draft comparison without leaking partial mutations", async () => {
    const input = assignments.slice(0, 2).map((a, i) =>
      i
        ? {
            ...a,
            initialDecision: {
              ...a.initialDecision,
              decision: "existing" as const,
            },
            initialTarget: {
              ref: "new:0",
              preferredName: "Nera",
              kind: "person" as const,
            },
          }
        : a,
    );
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, _m, _t, _e, options = {}) => {
        const value = result();
        final(options, value);
        return schema.parse(value);
      },
    );
    await expect(run(input)).rejects.toThrow("IDENTITY_COMPARISONS_INCOMPLETE");
    expect(structuredAgentChat).toHaveBeenCalledTimes(5);
  });

  it.each(["0", "1"] as const)("rejects a transitive join contradicting an explicit different-object judgment with compact flag %s", async (flag) => {
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        const handle = packet.currentReferent.referentHandle;
        const value = result(
          handle === "r0"
            ? []
            : handle === "r1"
              ? [{ candidateHandle: "c0", relationship: "different_objects" }]
              : [
                  { candidateHandle: "c0", relationship: "same_object" },
                  { candidateHandle: "c1", relationship: "same_object" },
                ],
        );
        final(options, value);
        if (handle === "r2") {
          expect(packet.earlierDifferentObjects.pairs).toEqual(flag === "0"
            ? [{ leftCandidate: "c1", rightCandidate: "c0", rationale: "Fixture semantic judgment." }]
            : [["c1", "c0"]]);
          receiveSource(options);
          final(options, value, 2);
          expect(options.finalReadiness?.()).toMatchObject({
            ready: false,
            feedback: expect.stringContaining(
              "contradictoryEarlierComparisons",
            ),
          });
          const readiness = options.finalReadiness?.();
          if (!readiness || readiness.ready) throw Error("Expected conflict feedback");
          expect(readiness.feedback).toContain('"leftCandidate":"c1","rightCandidate":"c0"');
          expect(readiness.feedback).not.toContain('"left":"r1"');
        }
        return schema.parse(value);
      },
    );
    await expect(run(assignments, {} as Historian, { ...config, IDENTITY_REVIEW_COMPACT_DIFFERENCES: flag })).rejects.toThrow("IDENTITY_COMPARISONS_INCOMPLETE");
    expect(structuredAgentChat).toHaveBeenCalledTimes(6);
  });

  it("keeps every distinction and source binding while compacting only the model packet", async () => {
    const packets: string[][] = [];
    const traces: Array<Awaited<ReturnType<typeof run>>> = [];
    for (const flag of ["0", undefined] as const) {
      const seen: string[] = [];
      vi.mocked(structuredAgentChat).mockImplementation(
        async (_c, schema, messages, _tools, _execute, options = {}) => {
          const raw = messages[1]!.content!;
          seen.push(raw);
          const packet = JSON.parse(raw);
          const value = result(packet.candidates.map((candidate: { candidateHandle: string }) => ({
            candidateHandle: candidate.candidateHandle,
            relationship: "different_objects",
          })));
          final(options, value);
          expect(options.finalReadiness?.()).toEqual({ ready: true });
          return schema.parse(value);
        },
      );
      traces.push(await run(assignments, {} as Historian, {
        ...config,
        IDENTITY_REVIEW_COMPACT_DIFFERENCES: flag,
      }));
      packets.push(seen);
    }
    const legacy = JSON.parse(packets[0]![2]!);
    const compact = JSON.parse(packets[1]![2]!);
    expect(legacy.earlierDifferentObjects.pairs).toEqual([{
      leftCandidate: "c1", rightCandidate: "c0", rationale: "Fixture semantic judgment.",
    }]);
    expect(compact.earlierDifferentObjects.pairs).toEqual([["c1", "c0"]]);
    expect(compact.earlierDifferentObjects.instruction).toContain("[leftCandidate, rightCandidate]");
    expect(compact.earlierDifferentObjects.instruction).toContain("not source evidence or extra required comparisons");
    expect(compact.earlierDifferentObjects).not.toHaveProperty("rationale");
    const { earlierDifferentObjects: _legacyHistory, ...legacyOther } = legacy;
    const { earlierDifferentObjects: _compactHistory, ...compactOther } = compact;
    expect(compactOther).toEqual(legacyOther);
    expect(packets[1]![0]).toBe(packets[0]![0]);
    expect(packets[1]![1]).toBe(packets[0]![1]);
    expect(traces[1]!.toolTrace[2]!.arguments).toMatchObject({
      earlierDifferentObjectsFull: legacy.earlierDifferentObjects.pairs,
    });
    expect(traces[0]!.review.decisions).toEqual(traces[1]!.review.decisions);
    const auditCalls = vi.mocked(auditOperation).mock.calls.filter(
      ([name]) => name === "chapter_identity_comparison",
    );
    expect(auditCalls.at(-1)?.[1]).toMatchObject({
      referentHandle: "r2",
      earlierDifferentObjectsFull: legacy.earlierDifferentObjects.pairs,
    });
    expect(createHash("sha256").update(packets[0]![2]!).digest("hex")).toBe("7679cd5083c27946557dbaa03d5f9f63869493c0a96a6362728d1d132d865563");
  });

  it.each(["0", "1"] as const)("preserves a valid continuation beside an earlier distinction with compact flag %s", async (flag) => {
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _tools, execute, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        const handle = packet.currentReferent.referentHandle;
        const comparisons = handle === "r0" ? [] : handle === "r1"
          ? [{ candidateHandle: "c0", relationship: "different_objects" as const }]
          : [
              { candidateHandle: "c0", relationship: "same_object" as const },
              { candidateHandle: "c1", relationship: "different_objects" as const },
            ];
        if (handle === "r2") await execute("inspect_candidate", { candidateHandle: "c0" });
        const value = result(comparisons);
        final(options, value);
        expect(options.finalReadiness?.()).toEqual({ ready: true });
        return schema.parse(value);
      },
    );
    const reviewed = await run(assignments, {} as Historian, {
      ...config, IDENTITY_REVIEW_COMPACT_DIFFERENCES: flag,
    });
    expect(reviewed.review.decisions).toMatchObject([
      { referentHandle: "r0", decision: "new", targetHandle: null },
      { referentHandle: "r1", decision: "new", targetHandle: null },
      { referentHandle: "r2", decision: "existing", targetHandle: "r0" },
    ]);
  });

  it("records full earlier rationale before a compact-packet model attempt fails", async () => {
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _tools, _execute, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        if (packet.currentReferent.referentHandle === "r2")
          throw new Error("HISTORIAN_SOURCE_INVARIANT_FAILED");
        const value = result(packet.candidates.map((candidate: { candidateHandle: string }) => ({
          candidateHandle: candidate.candidateHandle,
          relationship: "different_objects",
        })));
        final(options, value);
        return schema.parse(value);
      },
    );
    await expect(run(assignments, {} as Historian, {
      ...config, IDENTITY_REVIEW_COMPACT_DIFFERENCES: "1",
    })).rejects.toThrow("HISTORIAN_SOURCE_INVARIANT_FAILED");
    const auditCalls = vi.mocked(auditOperation).mock.calls.filter(
      ([name]) => name === "chapter_identity_comparison",
    );
    expect(auditCalls.at(-1)?.[1]).toMatchObject({
      referentHandle: "r2",
      earlierDifferentObjectsFull: [{
        leftCandidate: "c1", rightCandidate: "c0", rationale: "Fixture semantic judgment.",
      }],
    });
  });

  it("lets a later designation bind an earlier new object through its own prior candidate set", async () => {
    const input = assignments.slice(0, 2).map((a, i) =>
      i
        ? {
            ...a,
            priorCandidates: [
              {
                candidateHandle: "prior:captain",
                name: "Nera",
                nameKind: "name" as const,
                matchedDesignation: "Nera",
                kind: "person" as const,
                firstKnownChapter: 1,
                exactMatch: false,
                lexicalMatch: false,
                semanticDistance: 0.2,
                excerpt: "Nera is the captain.",
              },
            ],
          }
        : a,
    );
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        const value = result(
          packet.currentReferent.referentHandle === "r0"
            ? []
            : [
                { candidateHandle: "c0", relationship: "same_object" },
                { candidateHandle: "c1", relationship: "same_object" },
              ],
        );
        final(options, value);
        if (packet.currentReferent.referentHandle === "r1") {
          receiveSource(options);
          final(options, value, 2);
        }
        return schema.parse(value);
      },
    );
    expect(
      (await run(input)).review.decisions.map((d) => [
        d.referentHandle,
        d.decision,
        d.targetHandle,
      ]),
    ).toEqual([
      ["r0", "existing", "r1"],
      ["r1", "existing", "p0"],
    ]);
  });

  it("does not silently merge two distinct stored prior identities", async () => {
    const input = assignments.slice(0, 2).map((a, i) => ({
      ...a,
      priorCandidates: [
        {
          candidateHandle: `prior:${i}`,
          name: a.entity.preferredName,
          nameKind: "name" as const,
          matchedDesignation: null,
          kind: "person" as const,
          firstKnownChapter: 1,
          exactMatch: false,
          lexicalMatch: false,
          semanticDistance: 0.2,
          excerpt: "Earlier source.",
        },
      ],
    }));
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        const value = result(
          packet.candidates.map((c: { candidateHandle: string }) => ({
            candidateHandle: c.candidateHandle,
            relationship: "same_object" as const,
          })),
        );
        final(options, value);
        if (packet.currentReferent.referentHandle === "r1") {
          receiveSource(options);
          final(options, value, 2);
        }
        return schema.parse(value);
      },
    );
    await expect(run(input)).rejects.toThrow("IDENTITY_COMPARISONS_INCOMPLETE");
    expect(structuredAgentChat).toHaveBeenCalledTimes(5);
  });

  it("returns source-backed historical contrast on multi-prior repair without making it a veto", async () => {
    const input = assignments.slice(0, 2).map((assignment, index) => ({
      ...assignment,
      priorCandidates: [{
        candidateHandle: `prior:${index}`, name: `wraith ${index}`,
        nameKind: "provisional" as const, matchedDesignation: null,
        kind: "person", firstKnownChapter: 1, exactMatch: false,
        lexicalMatch: false, semanticDistance: null, excerpt: "Earlier source.",
      }],
    }));
    const distinction = {
      id: "review-difference", visibleFromChapter: 1,
      leftCandidateId: "prior:0", rightCandidateId: "prior:1",
      leftEntityId: "old-a", rightEntityId: "old-b",
      subjectEntityId: "old-a", candidateEntityId: "old-b",
      currentMeaning: "The wraith by the gate.",
      candidateMeaning: "The separate wraith by the river.",
      rationale: "The source places both wraiths in different locations at once.",
      originExactText: "Two wraiths appeared, one at each bank.",
      originExactTextHash: "source-hash",
    };
    const historian = {
      resolutionCandidateEntityId: (_set: string, handle: string) => handle,
      reviewedIdentityContextForCandidate: () => ({
        entry: null, distinctions: [distinction],
        historyScope: "origin_and_latest_plus_latest_exposed_pairs",
        olderHistoryPageAvailable: false,
      }),
    } as unknown as Historian;
    vi.mocked(structuredAgentChat).mockImplementation(async (_c, schema, messages, _t, _e, options = {}) => {
      const packet = JSON.parse(messages[1]!.content!);
      const allSame = result(packet.candidates.map((candidate: {candidateHandle: string}) => ({
        candidateHandle: candidate.candidateHandle,
        relationship: "same_object" as const,
      })));
      final(options, allSame);
      if (packet.currentReferent.referentHandle === "r0") return schema.parse(allSame);
      const feedback = receiveSource(options);
      expect(feedback).toContain("The source places both wraiths in different locations at once.");
      expect(feedback).toContain("Two wraiths appeared, one at each bank.");
      const corrected = result(packet.candidates.map((candidate: {candidateHandle: string}, index: number) => ({
        candidateHandle: candidate.candidateHandle,
        relationship: index === 0 ? "same_object" as const : "different_objects" as const,
      })));
      final(options, corrected, 2);
      return schema.parse(corrected);
    });
    const items = buildChapterAssignmentReviewItems(input, blocks);
    const reviewed = await reviewIdentityComparisons({
      config: { ...config, IDENTITY_REVIEW_PERSISTENT_CONTEXT: "1" },
      chapter: 2, items, blocks,
      draftDecisions: buildDraftChapterAssignmentDecisions(items),
      historian, priorObjectHandle: (target) => target.candidateHandle,
    });
    expect(reviewed.review.decisions).toHaveLength(2);
  });

  it("allows later evidence to resolve a previously uncertain comparison", async () => {
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        const handle = packet.currentReferent.referentHandle;
        const value = result(
          handle === "r0"
            ? []
            : handle === "r1"
              ? [{ candidateHandle: "c0", relationship: "uncertain" }]
              : [
                  { candidateHandle: "c0", relationship: "same_object" },
                  { candidateHandle: "c1", relationship: "same_object" },
                ],
        );
        final(options, value);
        if (handle === "r2") {
          receiveSource(options);
          final(options, value, 2);
        }
        return schema.parse(value);
      },
    );
    expect(
      (await run()).review.decisions.map((d) => [d.decision, d.targetHandle]),
    ).toEqual([
      ["new", null],
      ["existing", "r0"],
      ["existing", "r0"],
    ]);
  });

  it("does not retry a deterministic historian failure", async () => {
    const input = [
      {
        ...assignments[0]!,
        priorCandidates: [
          {
            candidateHandle: "prior:0",
            name: "Nera",
            nameKind: "name" as const,
            matchedDesignation: null,
            kind: "person" as const,
            firstKnownChapter: 1,
            exactMatch: false,
            lexicalMatch: false,
            semanticDistance: 0.2,
            excerpt: "Earlier source.",
          },
        ],
      },
    ];
    const historian = {
      resolutionCandidateEntityId: () => "prior-id",
      call: vi.fn(async () => {
        throw Error("HISTORIAN_SOURCE_INVARIANT_FAILED");
      }),
    } as unknown as Historian;
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, _schema, _messages, _tools, execute) =>
        execute("inspect_prior_target", {
          candidateHandle: "c0",
          query: "Nera",
        }),
    );
    await expect(run(input, historian)).rejects.toThrow(
      "HISTORIAN_SOURCE_INVARIANT_FAILED",
    );
    expect(structuredAgentChat).toHaveBeenCalledTimes(1);
  });
});
