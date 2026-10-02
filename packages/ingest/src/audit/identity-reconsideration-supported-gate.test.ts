import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildInput, type CasesFile, type ExpectedFile } from "./identity-reconsideration-local-controls";
import { makeCases } from "./identity-reconsideration-gateway-replay";
import { applyReconsideration, assertReconsiderationPositiveSupport,
  buildReconsiderationScope, ReconsiderationPositiveSupportError,
  reconsiderationResponseSchema, reconsiderIdentityComponents,
  type ReconsiderationResponse } from "../pipeline/identity-review-reconsideration";
import { structuredAgentChat } from "../pipeline/ollama";

vi.mock("../pipeline/ollama", async (original) => ({
  ...(await original<typeof import("../pipeline/ollama")>()),
  structuredAgentChat: vi.fn(),
}));

const root = fileURLToPath(new URL("../../../../.data/identity-reconsideration-20260930/", import.meta.url));
const casesPath = `${root}local-controls-flat-v1/cases.json`;
const expectedPath = `${root}local-controls-flat-v1/expected-valid-responses.json`;
const s3Path = fileURLToPath(new URL("../../../../.data/identity-reconsideration-20261001/delta-controls-v1/s3.json", import.meta.url));
const runs = `${root}gateway-replay/meaning-contract-v1/runs/46a863c4-6099-49f1-b50f-5aaa830d5d5e/`;
const fixturePath = `${root}ch19-fixture-v3/fixture.json`;
const required = [fixturePath, casesPath, expectedPath, s3Path,
  ...[0, 1].flatMap((arm) => [0, 1, 2].map((repeat) => `${runs}ch19-r32-${arm}-${repeat}.json`))];
const available = required.every(existsSync);
const read = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const sha = (value: Uint8Array) => createHash("sha256").update(value).digest("hex");
const stopped = new Error("SUPPORTED_CAPTURE_NO_MODEL_CALL");

afterEach(() => {
  vi.mocked(structuredAgentChat).mockReset();
  vi.unstubAllGlobals();
});

if (!available) {
  it.skip("private frozen support-gate fixtures unavailable: explicit coverage gap", () => {});
} else describe("supported partition, frozen no-model gate", () => {
  it("retains four supported archived finals and rejects the unsupported fifth join", async () => {
    vi.stubGlobal("fetch", () => { throw Error("FROZEN_NETWORK_FORBIDDEN"); });
    expect(sha(await readFile(fixturePath))).toBe("dbefa7b7a53ddf014cb0ad2b26332e2add2c0239c1da521d43fcae7c852d6035");
    const real = (await makeCases("supported")).cases[0]!;
    const accepted = [[0, 0], [0, 1], [1, 0], [1, 1]];
    for (const [arm, repeat] of accepted) {
      const run = await read(`${runs}ch19-r32-${arm}-${repeat}.json`);
      expect(run.outcome).toBe("completed");
      const response = reconsiderationResponseSchema.parse(run.response);
      const applied = applyReconsideration(real.input, real.scope, response, []);
      expect(() => assertReconsiderationPositiveSupport(real.input, real.scope, response, applied))
        .not.toThrow();
    }
    const run = await read(`${runs}ch19-r32-1-2.json`);
    expect(run.outcome).toBe("completed");
    const response = reconsiderationResponseSchema.parse(run.response);
    const applied = applyReconsideration(real.input, real.scope, response, []);
    expect(() => assertReconsiderationPositiveSupport(real.input, real.scope, response, applied))
      .toThrow(ReconsiderationPositiveSupportError);
    try { assertReconsiderationPositiveSupport(real.input, real.scope, response, applied); }
    catch (error) {
      expect(error).toBeInstanceOf(ReconsiderationPositiveSupportError);
      const failure = error as ReconsiderationPositiveSupportError;
      expect(failure.stallKey).toBe("IDENTITY_RECONSIDERATION_POSITIVE_SUPPORT_MISSING");
      expect(failure.proposedObject.members).toContain("r29");
      expect(failure.positiveComponents.length).toBeGreaterThan(1);
      expect(failure.positiveComponents.some((part) => part.referentHandles.includes("r29"))).toBe(true);
    }
  });

  it("accepts source-backed reanchor, new and unresolved controls without extra identity links", async () => {
    vi.stubGlobal("fetch", () => { throw Error("FROZEN_NETWORK_FORBIDDEN"); });
    const dataset = await makeCases("supported");
    const expected = await read(expectedPath) as ExpectedFile;
    const supplemental = await read(s3Path);
    const responses: Record<string, ReconsiderationResponse> = {
      ...expected.responses, s3: supplemental.expectedPartitionResponse,
    };
    expect(dataset.cases.map((entry) => entry.id)).toEqual(["ch19-r32", "s0", "s1", "s2", "s3"]);
    for (const specimen of dataset.cases.slice(1)) {
      const response = reconsiderationResponseSchema.parse(responses[specimen.id]);
      const applied = applyReconsideration(specimen.input, specimen.scope, response, []);
      expect(() => assertReconsiderationPositiveSupport(specimen.input, specimen.scope,
        response, applied)).not.toThrow();
    }
    expect(responses.s1!.objects.some((object) => object.assignment === "new")).toBe(true);
    expect(responses.s3!.objects.some((object) => object.assignment === "unresolved")).toBe(true);
  });

  it("keeps partition and supported selectors on identical model inputs", async () => {
    const specs = await read(casesPath) as CasesFile;
    const built = buildInput(specs.cases[0]!);
    built.input.config = { ...built.input.config, SUPABASE_SERVICE_ROLE_KEY: "test",
      AI_GATEWAY_API_KEY: "test" };
    const calls: Array<Parameters<typeof structuredAgentChat>> = [];
    vi.mocked(structuredAgentChat).mockImplementation(async (...args) => {
      calls.push(args);
      throw stopped;
    });
    await expect(reconsiderIdentityComponents(built.input, "inline", "open", "partition"))
      .rejects.toThrow("SUPPORTED_CAPTURE_NO_MODEL_CALL");
    await expect(reconsiderIdentityComponents(built.input, "inline", "open", "partition_supported"))
      .rejects.toThrow("SUPPORTED_CAPTURE_NO_MODEL_CALL");
    expect(calls).toHaveLength(2);
    expect(calls[0]![1]).toBe(calls[1]![1]);
    expect(calls[0]![2]).toEqual(calls[1]![2]);
    expect(calls[0]![3]).toEqual(calls[1]![3]);
    for (const call of calls)
      expect(call[5]).toEqual(expect.objectContaining({ operation: "identity_review_reconsideration",
        seed: 42, maxTurns: 16, maxCallsPerToolSignature: 2, contentFinal: true }));
  });

  it("gives actionable feedback on an unsupported archived proposal without mutating input", async () => {
    const real = (await makeCases("supported")).cases[0]!;
    real.input.config = { ...real.input.config, SUPABASE_SERVICE_ROLE_KEY: "test",
      AI_GATEWAY_API_KEY: "test" };
    const unsupported = reconsiderationResponseSchema.parse(
      (await read(`${runs}ch19-r32-1-2.json`)).response);
    const before = JSON.stringify({ groups: real.input.groups, comparisons: real.input.comparisons });
    let feedback: unknown;
    vi.mocked(structuredAgentChat).mockImplementation(async (...args) => {
      const options = args[5]!;
      options.onTrace?.({ phase: "assistant", content: JSON.stringify(unsupported), toolCalls: [] } as never);
      feedback = options.finalReadiness?.();
      throw stopped;
    });
    const output = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      await expect(reconsiderIdentityComponents(real.input, "inline", "open", "partition_supported"))
        .rejects.toThrow("SUPPORTED_CAPTURE_NO_MODEL_CALL");
    } finally { output.mockRestore(); }
    expect(feedback).toEqual(expect.objectContaining({ ready: false,
      progressKey: "IDENTITY_RECONSIDERATION_POSITIVE_SUPPORT_MISSING",
      feedback: expect.stringContaining("r29") }));
    expect(JSON.stringify({ groups: real.input.groups, comparisons: real.input.comparisons })).toBe(before);
  });

});

const publicSpec: CasesFile["cases"][number] = {
  id: "support-public", chapter: 19,
  blocks: [
    { id: "b0", text: "The Eastport Council recorded earlier continued setting river tolls." },
    { id: "b1", text: "The same Eastport Council spoke again." },
  ],
  priorCorpus: [{ key: "p0", entityRef: "11111111-1111-4111-8111-111111111111",
    name: "Eastport Council", excerpt: "Earlier Eastport Council sets river tolls.",
    factRef: "11111111-1111-4111-8111-111111111112",
    factText: "The Eastport Council sets river tolls." }],
  referents: [
    { handle: "r0", name: "Eastport Council", nameKind: "name", blockId: "b0",
      evidenceQuote: "Eastport Council", priorKeys: ["p0"] },
    { handle: "r1", name: "Eastport Council", nameKind: "name", blockId: "b1",
      evidenceQuote: "Eastport Council", priorKeys: ["p0"] },
  ],
  oldComponent: { members: ["r0"], priorKey: "p0", anchorReferentHandle: "r0" },
  selectedPriorKeys: [],
  comparisonHistory: [
    { referentHandle: "r0", currentMeaning: "The council setting river tolls.",
      candidateBindings: [{ candidateHandle: "c0", referentHandles: [],
        priorKey: "p0", anchorReferentHandle: "r0" }],
      comparisons: [{ candidateHandle: "c0", relationship: "same_object",
        candidateMeaning: "The earlier Eastport Council.", rationale: "The source says it continued." }] },
    { referentHandle: "r1", currentMeaning: "The council speaking again.",
      candidateBindings: [{ candidateHandle: "c0", referentHandles: ["r0"],
        priorKey: "p0", anchorReferentHandle: "r0" }],
      comparisons: [{ candidateHandle: "c0", relationship: "same_object",
        candidateMeaning: "The earlier Eastport Council and its occurrence.",
        rationale: "The source says it is the same council." }] },
  ],
};

const publicResponse = () => reconsiderationResponseSchema.parse({
  objects: [{ objectId: "council", members: ["r0", "r1"], assignment: "prior",
    priorKey: "p0", anchorReferentHandle: "r0" }],
  meanings: [
    { referentHandle: "r0", currentMeaning: "The council setting river tolls.",
      evidenceBlockId: "b0", evidenceQuote: "Eastport Council" },
    { referentHandle: "r1", currentMeaning: "The same council speaking again.",
      evidenceBlockId: "b1", evidenceQuote: "Eastport Council" },
  ],
  rowActions: [{ rowId: "r0:0", action: "retain", replacements: [] },
    { rowId: "r1:0", action: "retain", replacements: [] }],
});

describe("supported partition public mechanical boundaries", () => {
  it("changes only the identity sentence in the audit chapter-evidence request", async () => {
    const built = buildInput(publicSpec);
    const calls: Array<Parameters<typeof structuredAgentChat>> = [];
    vi.mocked(structuredAgentChat).mockImplementation(async (...args) => {
      calls.push(args);
      throw stopped;
    });
    const output = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      for (const contract of ["partition", "partition_supported",
        "partition_supported_chapter_evidence"] as const)
        await expect(reconsiderIdentityComponents(built.input, "inline", "open", contract))
          .rejects.toThrow("SUPPORTED_CAPTURE_NO_MODEL_CALL");
    } finally { output.mockRestore(); }
    expect(calls).toHaveLength(3);
    const [ordinary, supported, chapterEvidence] = calls;
    expect(supported![1]).toBe(ordinary![1]);
    expect(supported![2]).toEqual(ordinary![2]);
    expect(supported![3]).toEqual(ordinary![3]);
    expect(chapterEvidence![1]).toBe(supported![1]);
    expect(chapterEvidence![2][1]).toEqual(supported![2][1]);
    expect(chapterEvidence![3]).toEqual(supported![3]);
    const oldSentence = "Identity means the same referent in this occurrence.";
    const newSentence = "Identity means the same referent, judged for each occurrence using all supplied or inspected source through this chapter, including later source that identifies an earlier occurrence.";
    expect(supported![2][0]!.content).toContain(oldSentence);
    expect(chapterEvidence![2][0]!.content)
      .toBe(String(supported![2][0]!.content).replace(oldSentence, newSentence));
    for (const call of calls)
      expect(call[5]).toEqual(expect.objectContaining({ operation: "identity_review_reconsideration",
        seed: 42, maxTurns: 16, maxCallsPerToolSignature: 2, contentFinal: true }));
  });

  it("retains public existing, new and unresolved controller capability with stubbed chapter-evidence answers", async () => {
    const existing = buildInput(publicSpec);
    const novelty = buildInput(publicSpec);
    novelty.input.comparisons = novelty.input.comparisons.map((record) => ({
      ...record, comparisons: [], candidateBindings: [],
    }));
    const noveltyAnswer = reconsiderationResponseSchema.parse({
      objects: [
        { objectId: "new-council", members: ["r0"], assignment: "new",
          priorKey: null, anchorReferentHandle: null },
        { objectId: "unresolved-council", members: ["r1"], assignment: "unresolved",
          priorKey: null, anchorReferentHandle: null },
      ],
      meanings: publicResponse().meanings,
      rowActions: [],
    });
    for (const [built, answer] of [[existing, publicResponse()], [novelty, noveltyAnswer]] as const) {
      vi.mocked(structuredAgentChat).mockImplementationOnce(async (_config, _schema, _messages,
        _tools, _execute, options) => {
        options?.onTrace?.({ phase: "assistant", content: JSON.stringify(answer), toolCalls: [] } as never);
        expect(options?.finalReadiness?.()).toEqual({ ready: true });
        return answer;
      });
      const result = await reconsiderIdentityComponents(built.input, "inline", "open",
        "partition_supported_chapter_evidence");
      expect(result.response).toEqual(answer);
      if (built === existing) {
        expect(result.groups).toHaveLength(1);
        expect(result.groups[0]!.prior?.key).toBe("p0");
      } else {
        expect(result.groups.map((group) => group.createNew)).toEqual([true, false]);
        expect(result.groups.every((group) => !group.prior)).toBe(true);
      }
    }
  });

  it("accepts an indirect r1 → r0 → prior path and an explicit composite endpoint", () => {
    const built = buildInput(publicSpec);
    const composite = publicResponse();
    composite.rowActions[1] = { rowId: "r1:0", action: "replace", replacements: [{
      endpoint: { kind: "object", id: "council", anchorReferentHandle: null },
      relationship: "same_object", candidateMeaning: "The proposed complete Council object.",
      rationale: "The source explicitly calls this the same Council.", evidenceBlockIds: ["b1"],
    }] };
    const compositeApplied = applyReconsideration(built.input, built.scope, composite, []);
    expect(() => assertReconsiderationPositiveSupport(built.input, built.scope,
      composite, compositeApplied)).not.toThrow();
    built.input.comparisons[1]!.candidateBindings[0]!.priorTarget = null;
    const scope = buildReconsiderationScope(built.input);
    const transitive = publicResponse();
    const transitiveApplied = applyReconsideration(built.input, scope, transitive, []);
    expect(() => assertReconsiderationPositiveSupport(built.input, scope,
      transitive, transitiveApplied)).not.toThrow();
  });

  it("does not turn uncertain rows or affected old membership into positive proof", () => {
    const built = buildInput(publicSpec);
    const response = publicResponse();
    response.rowActions[0] = { rowId: "r0:0", action: "replace", replacements: [{
      endpoint: { kind: "prior", id: "p0", anchorReferentHandle: "r0" },
      relationship: "uncertain", candidateMeaning: "The earlier council.",
      rationale: "The proposed link is not established.", evidenceBlockIds: ["b0"],
    }] };
    response.rowActions[1] = { rowId: "r1:0", action: "replace", replacements: [{
      endpoint: { kind: "original", id: "r1:0", anchorReferentHandle: null },
      relationship: "uncertain", candidateMeaning: "The original composite endpoint.",
      rationale: "The proposed link is not established.", evidenceBlockIds: ["b1"],
    }] };
    const applied = applyReconsideration(built.input, built.scope, response, []);
    expect(() => assertReconsiderationPositiveSupport(built.input, built.scope,
      response, applied)).toThrow(ReconsiderationPositiveSupportError);
  });

  it("uses frozen outside components as context without treating affected old groups as proof", () => {
    const built = buildInput(publicSpec);
    const oldGroup = built.input.groups[0]!;
    const outsideMembers = ["r2", "r3"].map((handle) => ({
      item: { ...built.input.current, handle }, kind: "name" as const,
      designationText: "another council",
    }));
    const outsideGroup = { members: outsideMembers, createNew: true };
    const input = { ...built.input, groups: [oldGroup, outsideGroup] };
    const scope = buildReconsiderationScope(input);
    const response = reconsiderationResponseSchema.parse({ ...publicResponse(),
      objects: [{ objectId: "both", members: ["r0", "r1"], assignment: "new",
        priorKey: null, anchorReferentHandle: null }] });
    // This isolates the support graph. The full controller additionally rejects
    // fresh joins to outside groups at its own boundary.
    const applied = { comparisons: [
      { referentHandle: "r0", candidateBindings: [{ candidateHandle: "x", referentHandles: ["r2"], priorTarget: null }],
        comparisons: [{ candidateHandle: "x", relationship: "same_object" }] },
      { referentHandle: "r1", candidateBindings: [{ candidateHandle: "y", referentHandles: ["r3"], priorTarget: null }],
        comparisons: [{ candidateHandle: "y", relationship: "same_object" }] },
    ] } as unknown as ReturnType<typeof applyReconsideration>;
    expect(() => assertReconsiderationPositiveSupport(input, scope, response, applied)).not.toThrow();
    expect(() => assertReconsiderationPositiveSupport({ ...input, groups: [oldGroup] }, scope,
      response, applied)).toThrow(ReconsiderationPositiveSupportError);
  });

  it("allows singleton new/unresolved assignments when trusted comparison records have zero rows", () => {
    const built = buildInput(publicSpec);
    const input = { ...built.input, comparisons: built.input.comparisons.map((record) => ({
      ...record, candidateBindings: [], comparisons: [],
    })) };
    const scope = buildReconsiderationScope(input);
    expect(scope.rows).toHaveLength(0);
    const meanings = input.groups.flatMap((group) => group.members.map((member) => member.item))
      .concat(input.current).map((item) => ({ referentHandle: item.handle,
        currentMeaning: `The ${item.assignment.entity.preferredName} occurrence.`,
        evidenceBlockId: item.assignment.entity.blockId,
        evidenceQuote: item.assignment.entity.evidenceQuote }));
    const singleton = reconsiderationResponseSchema.parse({ objects: [
      { objectId: "one", members: ["r0"], assignment: "new", priorKey: null, anchorReferentHandle: null },
      { objectId: "two", members: ["r1"], assignment: "unresolved", priorKey: null, anchorReferentHandle: null },
    ], meanings, rowActions: [] });
    const applied = applyReconsideration(input, scope, singleton, []);
    expect(() => assertReconsiderationPositiveSupport(input, scope, singleton, applied)).not.toThrow();
    const unsupported = reconsiderationResponseSchema.parse({ ...singleton,
      objects: [{ objectId: "both", members: ["r0", "r1"], assignment: "new",
        priorKey: null, anchorReferentHandle: null }] });
    const unsupportedApplied = applyReconsideration(input, scope, unsupported, []);
    expect(() => assertReconsiderationPositiveSupport(input, scope, unsupported, unsupportedApplied))
      .toThrow(ReconsiderationPositiveSupportError);
  });

  it("rejects a missing trusted affected record before any model dispatch", async () => {
    const built = buildInput(publicSpec);
    built.input.config = { ...built.input.config, SUPABASE_SERVICE_ROLE_KEY: "test",
      AI_GATEWAY_API_KEY: "test" };
    const input = { ...built.input,
      comparisons: built.input.comparisons.filter((record) => record.referentHandle !== "r1") };
    const network = vi.fn();
    vi.mocked(structuredAgentChat).mockImplementation(network);
    await expect(reconsiderIdentityComponents(input, "inline", "open", "partition_supported"))
      .rejects.toThrow("IDENTITY_RECONSIDERATION_SUPPORT_INPUT_ORIGINAL_RECORD_MISSING:r1");
    expect(network).not.toHaveBeenCalled();
  });
});
