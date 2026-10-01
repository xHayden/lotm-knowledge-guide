import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { parseIngestionConfig, type IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import type { Historian } from "./historian";
import type { ResolutionReviewAssignment } from "./identity-resolution";
import { buildChapterAssignmentReviewItems } from "./identity-review";
import type { AcceptedIdentityComparison } from "./identity-context";
import type { ObjectGroup } from "./identity-review-comparisons";
import { structuredAgentChat } from "./ollama";
import {
  applyReconsideration,
  buildReconsiderationScope,
  reconsiderIdentityComponents,
  reconsiderationResponseSchema,
  reconsiderationResponseSchemaForAffectedHandles,
  shareReconsiderationHistory,
  type ReconsiderationInput,
  type ReconsiderationResponse,
} from "./identity-review-reconsideration";

vi.mock("./ollama", async (original) => ({
  ...(await original<typeof import("./ollama")>()),
  structuredAgentChat: vi.fn(),
}));

const blocks: SourceBlock[] = [
  "The Church spoke.", "The Church of Night answered.",
  "The northern court stood nearby.", "Another chapel appeared.",
].map((text, i) => ({ id: `b${i}`, order: i, kind: "paragraph", text,
  startCodePoint: i * 60, endCodePoint: i * 60 + text.length }));
const names = ["The Church", "The Church of Night", "the northern court", "another chapel"];
const candidates = (keys: string[]) => keys.map((key) => ({
  candidateHandle: key, name: key, nameKind: "name" as const,
  matchedDesignation: null, kind: "organization", firstKnownChapter: 1,
  exactMatch: false, lexicalMatch: true, semanticDistance: null, excerpt: key,
}));
const assignments: ResolutionReviewAssignment[] = names.map((name, i) => ({
  entity: { candidateId: `e${i}`, ref: `new:${i}`, preferredName: name,
    kind: "organization", nameKind: "provisional" as const,
    blockId: `b${i}`, evidenceQuote: name },
  context: blocks[i]!.text,
  priorCandidateSetId: `set:${i}`,
  priorCandidates: candidates(i === 0 ? ["p46", "p47", "p48"] : i === 1 ? ["p46", "p47"] : i === 2 ? ["p48", "p49"] : ["p49"]),
  initialDecision: { referentId: `e${i}`, decision: "new" as const,
    candidateHandle: null, designationKind: "provisional" as const },
  initialTarget: null,
  initialPriorReference: null,
}));
const items = buildChapterAssignmentReviewItems(assignments, blocks);
const prior = (itemIndex: number, key: string) => {
  const target = [...items[itemIndex]!.targets.values()].find((target) =>
    target.kind === "prior_candidate" && target.candidateHandle === key);
  if (!target || target.kind !== "prior_candidate") throw Error("fixture target missing");
  return { key, anchor: items[itemIndex]!, target };
};
const oldGroup: ObjectGroup = {
  members: [{ item: items[0]!, kind: "provisional", designationText: names[0] }],
  prior: prior(0, "p47"), createNew: false,
};
const holder: ObjectGroup = {
  members: [{ item: items[2]!, kind: "provisional", designationText: names[2] }],
  prior: prior(2, "p48"), createNew: false,
};
const chainedHolder: ObjectGroup = {
  members: [{ item: items[3]!, kind: "provisional", designationText: names[3] }],
  prior: prior(3, "p49"), createNew: false,
};
const row = (referentHandle: string, currentMeaning: string,
  bindings: AcceptedIdentityComparison["candidateBindings"],
  judgments: AcceptedIdentityComparison["comparisons"]): AcceptedIdentityComparison => ({
  referentHandle, currentMeaning,
  shownCompleteCurrentSourceBlockIds: ["b0"],
  inspectedCompleteCurrentSourceBlockIds: [],
  candidateBindings: bindings, comparisons: judgments,
});

describe("reconsideration response wire", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(structuredAgentChat).mockReset();
  });

  it.each([
    ["foreign handle", (answer: ReconsiderationResponse) => {
      answer.meanings[0]!.referentHandle = "r999";
    }],
    ["missing meaning", (answer: ReconsiderationResponse) => {
      answer.meanings.pop();
    }],
  ] as const)("repairs a %s through the bounded schema with the same trace parser", async (_name, alter) => {
    const { structuredAgentChat: transport } = await vi.importActual<typeof import("./ollama")>("./ollama");
    vi.mocked(structuredAgentChat).mockImplementation(transport);
    const invalid = replacement();
    alter(invalid);
    const valid = replacement();
    valid.meanings.reverse();
    const answers = [invalid, valid];
    const requests: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)));
      return { ok: true, json: async () => ({ message: { role: "assistant", content: JSON.stringify(answers.shift()) } }) };
    }));
    const state = input();
    state.config = parseIngestionConfig({ SUPABASE_SERVICE_ROLE_KEY: "test", OLLAMA_BASE_URL: "http://ollama.invalid" });
    const result = await reconsiderIdentityComponents(state, "inline", "bounded");
    expect(result.response.meanings).toEqual(valid.meanings);
    expect(requests).toHaveLength(2);
    expect(requests[0]).toHaveProperty("tools");
    expect(requests[0]).not.toHaveProperty("format");
    expect(requests[1]).not.toHaveProperty("tools");
    expect(requests[1]).toHaveProperty("format");
    expect(JSON.stringify(requests[1]!.format)).toContain('"enum":["r0","r1"]');
    expect((requests[1]!.messages as Array<{ content: string }>).at(-1)!.content)
      .toContain("Validation error: OLLAMA_STRUCTURED_SCHEMA_INVALID");
    expect(result.trace).toContainEqual(expect.objectContaining({ phase: "final_parse_error" }));
  });

  it.each(["open", "bounded"] as const)("keeps duplicate in-scope handles on the controller feedback path with %s contract", async (meaningContract) => {
    const { structuredAgentChat: transport } = await vi.importActual<typeof import("./ollama")>("./ollama");
    vi.mocked(structuredAgentChat).mockImplementation(transport);
    const duplicate = replacement();
    duplicate.meanings[1]!.referentHandle = "r0";
    const answers = [duplicate, replacement()];
    const requests: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)));
      return { ok: true, json: async () => ({ message: { role: "assistant", content: JSON.stringify(answers.shift()) } }) };
    }));
    const state = input();
    state.config = parseIngestionConfig({ SUPABASE_SERVICE_ROLE_KEY: "test", OLLAMA_BASE_URL: "http://ollama.invalid" });
    const result = await reconsiderIdentityComponents(state, "inline", meaningContract);
    expect(result.response).toEqual(replacement());
    expect(requests).toHaveLength(2);
    expect((requests[1]!.messages as Array<{ content: string }>).at(-1)!.content)
      .toContain("IDENTITY_RECONSIDERATION_MEANING_COVERAGE");
    expect(result.trace).toContainEqual(expect.objectContaining({ phase: "control", action: "continue_required_work",
      reason: "application_incomplete", progressKey: expect.stringContaining("MEANING_COVERAGE") }));
    expect(result.trace).not.toContainEqual(expect.objectContaining({ phase: "final_parse_error" }));
  });

  it("keeps the old open-handle schema and controller feedback as the production default", async () => {
    const { structuredAgentChat: transport } = await vi.importActual<typeof import("./ollama")>("./ollama");
    vi.mocked(structuredAgentChat).mockImplementation(transport);
    const foreign = replacement();
    foreign.meanings[0]!.referentHandle = "r999";
    const answers = [foreign, replacement()];
    const requests: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)));
      return { ok: true, json: async () => ({ message: { role: "assistant", content: JSON.stringify(answers.shift()) } }) };
    }));
    const state = input();
    state.config = parseIngestionConfig({ SUPABASE_SERVICE_ROLE_KEY: "test", OLLAMA_BASE_URL: "http://ollama.invalid" });
    const result = await reconsiderIdentityComponents(state);
    expect(requests).toHaveLength(2);
    const initialMessages = requests[0]!.messages as Array<{ content: string }>;
    expect(initialMessages[0]!.content).toContain(JSON.stringify(z.toJSONSchema(reconsiderationResponseSchema)));
    expect(JSON.parse(initialMessages.at(-1)!.content).affectedReferents.map((item: { referentHandle: string }) => item.referentHandle))
      .toEqual(["r0", "r1"]);
    expect((requests[1]!.messages as Array<{ content: string }>).at(-1)!.content)
      .toContain("IDENTITY_RECONSIDERATION_MEANING_COVERAGE");
    expect(result.trace).not.toContainEqual(expect.objectContaining({ phase: "final_parse_error" }));
  });
});
const judgment = (candidateHandle: string, relationship: "same_object" | "different_objects" | "uncertain") => ({
  candidateHandle, relationship, candidateMeaning: "The candidate object.", rationale: "Source-backed fixture judgment.",
});
const input = (): ReconsiderationInput => ({
  config: {} as IngestionConfig, chapter: 19, current: items[1]!,
  currentMember: { item: items[1]!, kind: "name", designationText: names[1] },
  blocks, groups: [oldGroup], selectedGroups: new Set([oldGroup]),
  selectedPriorKeys: new Set(["p46", "p47"]),
  historian: {} as Historian,
  priorObjectHandle: (target) => target.candidateHandle,
  comparisons: [
    row("r0", "A church body.", [
      { candidateHandle: "c0", referentHandles: [], priorTarget: { candidateSetId: "set:0", candidateHandle: "p47" } },
    ], [judgment("c0", "same_object")]),
    row("r1", "The named church body.", [
      { candidateHandle: "c0", referentHandles: ["r0"], priorTarget: { candidateSetId: "set:0", candidateHandle: "p47" } },
      { candidateHandle: "c1", referentHandles: [], priorTarget: { candidateSetId: "set:1", candidateHandle: "p46" } },
    ], [judgment("c0", "same_object"), judgment("c1", "same_object")]),
  ],
});
const replacement = (): ReconsiderationResponse => ({
  objects: [{ objectId: "church", members: ["r1", "r0"], assignment: "prior",
    priorKey: "p46", anchorReferentHandle: "r0" }],
  meanings: [
    { referentHandle: "r0", currentMeaning: "The church named later.", evidenceBlockId: "b1", evidenceQuote: "The Church of Night" },
    { referentHandle: "r1", currentMeaning: "The named church.", evidenceBlockId: "b1", evidenceQuote: "The Church of Night" },
  ],
  rowActions: [
    { rowId: "r0:0", action: "replace", replacements: [{
      endpoint: { kind: "prior", id: "p47", anchorReferentHandle: "r0" },
      relationship: "different_objects", candidateMeaning: "The older candidate.",
      rationale: "Current source separates the two candidates.", evidenceBlockIds: ["b1"],
    }] },
    { rowId: "r1:0", action: "replace", replacements: [
      { endpoint: { kind: "object", id: "church", anchorReferentHandle: null },
        relationship: "same_object", candidateMeaning: "The named church.",
        rationale: "Current source supports continuity.", evidenceBlockIds: ["b1"] },
      { endpoint: { kind: "prior", id: "p47", anchorReferentHandle: "r0" },
        relationship: "different_objects", candidateMeaning: "The other old candidate.",
        rationale: "Current source separates the old candidate.", evidenceBlockIds: ["b1"] },
    ] },
    { rowId: "r1:1", action: "retain", replacements: [] },
  ],
});

describe("focused private identity reconsideration", () => {
  it("bounds occurrence meanings without prescribing their order or shared group meaning", () => {
    const handles = buildReconsiderationScope(input()).affected.map((item) => item.handle);
    const schema = reconsiderationResponseSchemaForAffectedHandles(handles);
    const valid = replacement();
    valid.meanings.reverse();
    valid.meanings[0]!.currentMeaning = "The named occurrence of the church.";
    valid.meanings[1]!.currentMeaning = "The earlier occurrence of the church.";
    expect(schema.parse(valid).meanings).toEqual(valid.meanings);
    expect(z.toJSONSchema(schema).properties?.meanings).toMatchObject({ minItems: 2, maxItems: 2 });
    expect(z.toJSONSchema(schema).properties?.meanings).toHaveProperty("items.properties.referentHandle.enum", handles);
    expect(schema.safeParse({ ...valid, meanings: valid.meanings.slice(0, 1) }).success).toBe(false);
    expect(schema.safeParse({ ...valid, meanings: valid.meanings.concat(valid.meanings[0]!) }).success).toBe(false);
    expect(schema.safeParse({ ...valid, meanings: valid.meanings.map((meaning, index) =>
      index ? { ...meaning, referentHandle: "r999" } : meaning) }).success).toBe(false);
    const unresolved = replacement();
    unresolved.objects[0] = { ...unresolved.objects[0]!, assignment: "unresolved",
      priorKey: null, anchorReferentHandle: null };
    expect(schema.safeParse(unresolved).success).toBe(true);
    const duplicated = { ...valid, meanings: valid.meanings.map((meaning) => ({ ...meaning, referentHandle: "r0" })) };
    expect(schema.safeParse(duplicated).success).toBe(true);
    expect(() => applyReconsideration(input(), buildReconsiderationScope(input()), duplicated, []))
      .toThrow("MEANING_COVERAGE");
  });
  it("shares only byte-identical whole historical contexts and reverses to the exact inline packet", () => {
    const sharedContext = { availability: "reviewed", origin: { chapter: 3, labels: ["first", "second"] },
      distinctions: [{ candidateHandle: "c0", relationship: "different_objects" }] };
    const differentContext = { availability: "reviewed", origin: { labels: ["first", "second"], chapter: 3 },
      distinctions: [{ candidateHandle: "c0", relationship: "different_objects" }] };
    const legacyContext = { availability: "legacy_unavailable", origin: null, latest: null };
    const packet = {
      chapter: 19, triggeringReferentHandle: "r1",
      affectedReferents: [
        { referentHandle: "r0", originalPriorCandidates: [
          { priorKey: "p0", name: "first receipt", reviewedIdentityContext: sharedContext },
          { priorKey: "p1", name: "another root", reviewedIdentityContext: sharedContext },
          { priorKey: "p0", name: "different history", reviewedIdentityContext: differentContext },
          { priorKey: "p2", name: "no history", reviewedIdentityContext: null },
          { priorKey: "p3", name: "legacy history", reviewedIdentityContext: legacyContext },
        ] },
        { referentHandle: "r1", originalPriorCandidates: [
          { priorKey: "p4", name: "third root", reviewedIdentityContext: sharedContext },
        ] },
      ],
      oldComponents: [{ oldComponentId: "old:0", members: ["r0"] }],
      revisableRows: [{ rowId: "r0:0", subjectMeaning: "Exact old interpretation." }],
      sourceBlocks: [{ id: "b0", text: "Exact source." }],
    };
    const originalBytes = JSON.stringify(packet);
    const normalized = shareReconsiderationHistory(packet);
    expect(JSON.stringify(packet)).toBe(originalBytes);
    expect(normalized.reviewedIdentityContexts).toEqual({
      "ctx:0": sharedContext, "ctx:1": differentContext, "ctx:2": legacyContext,
    });
    expect(normalized.affectedReferents.flatMap((referent) => referent.originalPriorCandidates)
      .map((candidate) => candidate.reviewedIdentityContextId))
      .toEqual(["ctx:0", "ctx:0", "ctx:1", null, "ctx:2", "ctx:0"]);
    expect(normalized.affectedReferents[0]!.originalPriorCandidates[0])
      .toEqual({ priorKey: "p0", name: "first receipt", reviewedIdentityContextId: "ctx:0" });
    expect(normalized.revisableRows).toBe(packet.revisableRows);
    expect(normalized.sourceBlocks).toBe(packet.sourceBlocks);

    const { reviewedIdentityContexts, ...withoutTable } = normalized;
    const expanded = {
      ...withoutTable,
      affectedReferents: normalized.affectedReferents.map((referent) => ({
        ...referent,
        originalPriorCandidates: referent.originalPriorCandidates.map((candidate) => {
          const { reviewedIdentityContextId, ...receipt } = candidate;
          return { ...receipt, reviewedIdentityContext: reviewedIdentityContextId === null
            ? null : reviewedIdentityContexts[reviewedIdentityContextId] };
        }),
      })),
    };
    expect(JSON.stringify(expanded)).toBe(originalBytes);
  });

  it("leaves default model arguments byte-identical to explicit open/inline and retains the same owner trace", async () => {
    const calls: Array<{ schema: unknown; messages: unknown; tools: unknown }> = [];
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, tools, _execute, options = {}) => {
      calls.push({ schema: z.toJSONSchema(schema), messages, tools });
      const answer = replacement();
      options.onTrace?.({ phase: "assistant", turn: 1, content: JSON.stringify(answer),
        doneReason: "stop", toolCalls: [], toolsEnabled: true });
      expect(options.finalReadiness?.()).toEqual({ ready: true });
      return schema.parse(answer);
    });
    const state = input();
    const originalGroups = state.groups.slice();
    const originalRows = state.comparisons.slice();
    const defaultResult = await reconsiderIdentityComponents(state);
    const inlineResult = await reconsiderIdentityComponents(state, "inline");
    const explicitOpenResult = await reconsiderIdentityComponents(state, "inline", "open");
    const sharedResult = await reconsiderIdentityComponents(state, "shared_history");
    expect(calls[0]).toEqual(calls[1]);
    expect(calls[0]).toEqual(calls[2]);
    expect(calls[0]!.schema).toEqual(z.toJSONSchema(reconsiderationResponseSchema));
    expect(calls[3]!.schema).toEqual(calls[0]!.schema);
    expect(calls[3]!.tools).toEqual(calls[0]!.tools);
    const inlineMessages = calls[0]!.messages as Array<{ role: string; content: string }>;
    const sharedMessages = calls[3]!.messages as Array<{ role: string; content: string }>;
    expect(sharedMessages[0]).toEqual(inlineMessages[0]);
    const inlinePacket = JSON.parse(inlineMessages[1]!.content);
    const sharedPacket = JSON.parse(sharedMessages[1]!.content);
    expect(sharedPacket.reviewedIdentityContexts).toEqual({});
    expect(sharedPacket.affectedReferents[0].originalPriorCandidates[0])
      .toHaveProperty("reviewedIdentityContextId", null);
    expect(sharedPacket.revisableRows).toEqual(inlinePacket.revisableRows);
    expect(sharedPacket.sourceBlocks).toEqual(inlinePacket.sourceBlocks);
    expect(defaultResult.trace).toHaveLength(1);
    expect(inlineResult.trace).toEqual(defaultResult.trace);
    expect(explicitOpenResult.trace).toEqual(defaultResult.trace);
    expect(sharedResult.trace).toEqual(defaultResult.trace);
    expect(state.groups).toEqual(originalGroups);
    expect(state.comparisons).toEqual(originalRows);
  });

  it("rebinds only selected components and requires explicit judgments for the old composite endpoint", () => {
    const state = input();
    const scope = buildReconsiderationScope(state);
    expect(scope.affected.map((item) => item.handle)).toEqual(["r0", "r1"]);
    const applied = applyReconsideration(state, scope, replacement(), []);
    expect(applied.groups[0]!.members.map((member) => member.item.handle)).toEqual(["r0", "r1"]);
    expect(applied.groups[0]!.prior?.key).toBe("p46");
    expect(applied.comparisons[1]!.comparisons.map((item) => item.relationship))
      .toEqual(["same_object", "different_objects", "same_object"]);
    expect(applied.distinct.map((edge) => edge.right)).toEqual(["prior:p47", "prior:p47"]);
    expect(applied.revisionRoutedReferentHandles).toEqual(["r0", "r1"]);
    const missingOldPrior = replacement();
    missingOldPrior.rowActions[1]!.replacements.pop();
    expect(() => applyReconsideration(state, scope, missingOldPrior, []))
      .toThrow("OLD_ENDPOINT_NOT_REJUDGED:r1:0:p:p47");
  });

  it("cannot represent a source-established duplicate of two published prior roots", () => {
    // This synthetic source establishes identity; it does not assign gold to
    // the archived Chapter 19 Church candidates.
    const state = input();
    state.blocks = state.blocks.map((block) => block.id === "b1"
      ? { ...block, text: "The Church of Night is the same organization as The Church." }
      : block);
    const scope = buildReconsiderationScope(state);
    const truthful = replacement();
    truthful.rowActions[0]!.replacements[0]!.relationship = "same_object";
    truthful.rowActions[1]!.replacements[1]!.relationship = "same_object";
    expect(() => applyReconsideration(state, scope, truthful, []))
      .toThrow("SAME_OBJECT_FINAL_CONFLICT");
  });

  it("accepts a new object with no prior binding while rejudging old prior rows", () => {
    const state = input(), scope = buildReconsiderationScope(state);
    const response = replacement();
    response.objects[0] = { objectId: "church", members: ["r0", "r1"],
      assignment: "new", priorKey: null, anchorReferentHandle: null };
    response.rowActions[2] = { rowId: "r1:1", action: "replace", replacements: [{
      endpoint: { kind: "prior", id: "p46", anchorReferentHandle: "r1" },
      relationship: "different_objects", candidateMeaning: "The old prior root.",
      rationale: "The new group remains separate from this prior root.", evidenceBlockIds: ["b1"],
    }] };
    const applied = applyReconsideration(state, scope, response, []);
    expect(applied.groups[0]).toMatchObject({ createNew: true });
    expect(applied.groups[0]!.prior).toBeUndefined();
  });

  it("keeps destination-holder closure one hop and does not include a holder's alternative holder", () => {
    const state = { ...input(), groups: [oldGroup, holder, chainedHolder] };
    const scope = buildReconsiderationScope(state);
    expect(scope.affected.map((item) => item.handle)).toEqual(["r0", "r2", "r1"]);
    expect(scope.selectablePriorKeys.has("p49")).toBe(false);
  });

  it("can inspect an old outsider prior endpoint without selecting its holder for revision", () => {
    const initial = input();
    const state: ReconsiderationInput = {
      ...initial,
      groups: [...initial.groups, chainedHolder],
      comparisons: [{
        ...initial.comparisons[0]!,
        candidateBindings: [{ candidateHandle: "old-outsider", referentHandles: ["r3"],
          priorTarget: { candidateSetId: "set:3", candidateHandle: "p49" } }],
        comparisons: [judgment("old-outsider", "different_objects")],
      }, initial.comparisons[1]!],
    };
    const scope = buildReconsiderationScope(state);
    expect(scope.affected.map((item) => item.handle)).toEqual(["r0", "r1"]);
    expect(scope.selectablePriorKeys.has("p49")).toBe(false);
    expect(scope.inspectablePriorOptions.some((option) => option.key === "p49" && option.anchor.handle === "r3")).toBe(true);
  });

  it("rejects an uninspected meaning source and an unlisted prior root", () => {
    const state = input(), scope = buildReconsiderationScope(state);
    const badSource = replacement();
    badSource.meanings[0]!.evidenceBlockId = "missing";
    expect(() => applyReconsideration(state, scope, badSource, []))
      .toThrow("MEANING_SOURCE_INVALID:r0:missing");
    const badPrior = replacement();
    badPrior.objects[0]!.priorKey = "p49";
    expect(() => applyReconsideration(state, scope, badPrior, []))
      .toThrow("PRIOR_NOT_IN_ANCHOR_ORIGINAL_SET");
    const incompletePrior = replacement();
    incompletePrior.objects[0]!.anchorReferentHandle = null;
    expect(() => applyReconsideration(state, scope, incompletePrior, []))
      .toThrow("PRIOR_BINDING_INCOMPLETE:church");
    const nonpriorBinding = replacement();
    nonpriorBinding.objects[0]!.assignment = "new";
    expect(() => applyReconsideration(state, scope, nonpriorBinding, []))
      .toThrow("NONPRIOR_BINDING_UNEXPECTED:church");
    const extra = ["Unshown fourth source.", "Unshown fifth source.", "Unshown sixth source."].map((text, index): SourceBlock => ({
      id: `far${index}`, order: 4 + index, kind: "paragraph", text,
      startCodePoint: 300 + index * 60, endCodePoint: 300 + index * 60 + text.length,
    }));
    const distant = { ...state, blocks: blocks.concat(extra) };
    const distantScope = buildReconsiderationScope(distant);
    const unshown = replacement();
    unshown.meanings[0]!.evidenceBlockId = "far2";
    unshown.meanings[0]!.evidenceQuote = "Unshown sixth source.";
    expect(() => applyReconsideration(distant, distantScope, unshown, []))
      .toThrow("MEANING_SOURCE_INVALID:r0:far2");
  });

  it("attributes a fresh meaning only to this reconsideration's source exposure", () => {
    const state = input();
    const far = ["Far older source one.", "Far older source two.", "Far older source three."].map((text, index): SourceBlock => ({
      id: `far${index}`, order: 4 + index, kind: "paragraph", text,
      startCodePoint: 300 + index * 60, endCodePoint: 300 + index * 60 + text.length,
    }));
    state.blocks = blocks.concat(far);
    const oldRetained = {
      ...state.comparisons[1]!.comparisons[1]!,
      shownCompleteCurrentSourceBlockIds: ["far2"],
      inspectedCompleteCurrentSourceBlockIds: ["far2"],
    };
    state.comparisons = [state.comparisons[0]!, {
      ...state.comparisons[1]!,
      shownCompleteCurrentSourceBlockIds: ["b0", "far2"],
      inspectedCompleteCurrentSourceBlockIds: ["far2"],
      meaningShownCompleteCurrentSourceBlockIds: ["far2"],
      meaningInspectedCompleteCurrentSourceBlockIds: ["far2"],
      comparisons: [state.comparisons[1]!.comparisons[0]!, oldRetained],
    }];
    const scope = buildReconsiderationScope(state);
    expect(scope.shownBlocks.map((block) => block.id)).not.toContain("far2");
    const applied = applyReconsideration(state, scope, replacement(), []);
    const revised = applied.comparisons[1]!;
    expect(revised.meaningShownCompleteCurrentSourceBlockIds).toEqual(scope.shownBlocks.map((block) => block.id));
    expect(revised.meaningInspectedCompleteCurrentSourceBlockIds).toEqual([]);
    expect(revised.comparisons[2]).toBe(oldRetained);
    expect(revised.comparisons[2]).toMatchObject({
      shownCompleteCurrentSourceBlockIds: ["far2"], inspectedCompleteCurrentSourceBlockIds: ["far2"],
    });
  });

  it("updates a zero-row affected meaning and preserves unrelated prior-only distinction bytes", () => {
    const initial = input();
    const state: ReconsiderationInput = { ...initial, groups: [...initial.groups, chainedHolder] };
    state.comparisons = [
      { ...state.comparisons[0]!, comparisons: [], candidateBindings: [] },
      state.comparisons[1]!,
      row("r3", "A separate chapel.", [
        { candidateHandle: "c0", referentHandles: [], priorTarget: { candidateSetId: "set:3", candidateHandle: "p49" } },
      ], [judgment("c0", "different_objects")]),
    ];
    const scope = buildReconsiderationScope(state);
    expect(scope.affected.map((item) => item.handle)).toEqual(["r0", "r1"]);
    const response = replacement();
    response.rowActions = response.rowActions.filter((action) => action.rowId !== "r0:0");
    const applied = applyReconsideration(state, scope, response, []);
    expect(applied.comparisons[0]!.currentMeaning).toBe("The church named later.");
    expect(applied.comparisons[2]).toBe(state.comparisons[2]);
    expect(applied.distinct.some((edge) => edge.left === "r3" && edge.right === "prior:p49")).toBe(true);
  });

  it("preserves an outside subject's row-specific meaning across two replacement handles", () => {
    const initial = input();
    const outsider = {
      ...row("r3", "Aggregate outsider meaning.", [
        { candidateHandle: "c0", referentHandles: ["r0"],
          priorTarget: { candidateSetId: "set:0", candidateHandle: "p47" } },
        { candidateHandle: "c1", referentHandles: [],
          priorTarget: { candidateSetId: "set:3", candidateHandle: "p49" } },
      ], [judgment("c0", "different_objects"), judgment("c1", "same_object")]),
      rowSubjectMeanings: {
        c0: "The outsider as interpreted for the old Church comparison.",
        c1: "The outsider as interpreted for its own prior comparison.",
      },
    } satisfies AcceptedIdentityComparison;
    const state: ReconsiderationInput = {
      ...initial, groups: [...initial.groups, chainedHolder],
      comparisons: [...initial.comparisons, outsider],
    };
    const scope = buildReconsiderationScope(state);
    expect(scope.rows.map((entry) => entry.id)).toContain("r3:0");
    expect(scope.rows.map((entry) => entry.id)).not.toContain("r3:1");
    const response = replacement();
    response.rowActions.push({ rowId: "r3:0", action: "replace", replacements: [
      { endpoint: { kind: "object", id: "church", anchorReferentHandle: null },
        relationship: "different_objects", candidateMeaning: "The re-anchored Church group.",
        rationale: "The outsider remains separate from this group.", evidenceBlockIds: ["b1"] },
      { endpoint: { kind: "prior", id: "p47", anchorReferentHandle: "r0" },
        relationship: "different_objects", candidateMeaning: "The old prior root.",
        rationale: "The outsider remains separate from this root.", evidenceBlockIds: ["b1"] },
    ] });
    const applied = applyReconsideration(state, scope, response, []);
    const revised = applied.comparisons.find((record) => record.referentHandle === "r3")!;
    expect(revised.currentMeaning).toBe(outsider.currentMeaning);
    expect(revised.comparisons.map((decision) => decision.candidateHandle))
      .toEqual(["revision:r1:r3:0:0", "revision:r1:r3:0:1", "c1"]);
    expect(revised.rowSubjectMeanings).toEqual({
      "revision:r1:r3:0:0": outsider.rowSubjectMeanings.c0,
      "revision:r1:r3:0:1": outsider.rowSubjectMeanings.c0,
      c1: outsider.rowSubjectMeanings.c1,
    });
    expect(revised.comparisons[2]).toBe(outsider.comparisons[1]);
  });

  it("names revised rows by their triggering turn across later array-index shifts", () => {
    const state = input();
    state.comparisons[0]!.candidateBindings.push({ candidateHandle: "c1", referentHandles: [],
      priorTarget: { candidateSetId: "set:0", candidateHandle: "p48" } });
    state.comparisons[0]!.comparisons.push(judgment("c1", "different_objects"));
    const firstScope = buildReconsiderationScope(state);
    const firstResponse = replacement();
    firstResponse.rowActions[0]!.replacements.unshift({
      endpoint: { kind: "object", id: "church", anchorReferentHandle: null },
      relationship: "same_object", candidateMeaning: "The re-anchored group.",
      rationale: "The current group is the subject's group.", evidenceBlockIds: ["b1"],
    });
    firstResponse.rowActions.push({ rowId: "r0:1", action: "replace", replacements: [{
      endpoint: { kind: "prior", id: "p48", anchorReferentHandle: "r0" },
      relationship: "different_objects", candidateMeaning: "A separate prior root.",
      rationale: "The roots remain separate.", evidenceBlockIds: ["b1"],
    }] });
    const first = applyReconsideration(state, firstScope, firstResponse, []);
    expect(first.comparisons[0]!.comparisons.map((decision) => decision.candidateHandle))
      .toEqual(["revision:r1:r0:0:0", "revision:r1:r0:0:1", "revision:r1:r0:1:0"]);

    const next: ReconsiderationInput = {
      ...state, current: items[3]!,
      currentMember: { item: items[3]!, kind: "provisional", designationText: names[3] },
      groups: first.groups, selectedGroups: new Set(first.groups),
      comparisons: first.comparisons.concat(row("r3", "The chapel.", [], [])),
    };
    const nextScope = buildReconsiderationScope(next);
    const secondResponse: ReconsiderationResponse = {
      objects: [
        { objectId: "chapel", members: ["r3"], assignment: "unresolved",
          priorKey: null, anchorReferentHandle: null },
        { objectId: "church", members: ["r0", "r1"], assignment: "prior",
          priorKey: "p46", anchorReferentHandle: "r0" },
      ],
      meanings: replacement().meanings.concat({ referentHandle: "r3", currentMeaning: "The chapel.",
        evidenceBlockId: "b3", evidenceQuote: "Another chapel" }),
      rowActions: nextScope.rows.map((entry) => entry.id === "r0:1"
        ? { rowId: entry.id, action: "replace" as const, replacements: [{
          endpoint: { kind: "prior" as const, id: "p47", anchorReferentHandle: "r0" },
          relationship: "different_objects" as const, candidateMeaning: "The old prior root.",
          rationale: "The roots remain separate.", evidenceBlockIds: ["b1"],
        }] }
        : { rowId: entry.id, action: "retain" as const, replacements: [] }),
    };
    const second = applyReconsideration(next, nextScope, secondResponse, []);
    const repeated = applyReconsideration(next, nextScope, secondResponse, []);
    expect(second.comparisons[0]!.comparisons.map((decision) => decision.candidateHandle))
      .toEqual(["revision:r1:r0:0:0", "revision:r3:r0:1:0", "revision:r1:r0:1:0"]);
    expect(second.comparisons[0]!.comparisons[2]).toBe(first.comparisons[0]!.comparisons[2]);
    expect(repeated.comparisons[0]!.comparisons.map((decision) => decision.candidateHandle))
      .toEqual(second.comparisons[0]!.comparisons.map((decision) => decision.candidateHandle));
  });

  it("keeps a revised row's exact source exposure through another focused revision", () => {
    const state = input(), scope = buildReconsiderationScope(state);
    const first = applyReconsideration(state, scope, replacement(), []);
    const original = first.comparisons[1]!.comparisons[0]!;
    const next: ReconsiderationInput = {
      ...state, current: items[3]!, currentMember: { item: items[3]!, kind: "provisional", designationText: names[3] },
      groups: first.groups, comparisons: first.comparisons,
      selectedGroups: new Set(first.groups),
    };
    const nextScope = buildReconsiderationScope(next);
    const repeat: ReconsiderationResponse = {
      objects: [
        { objectId: "chapel", members: ["r3"], assignment: "unresolved",
          priorKey: null, anchorReferentHandle: null },
        { objectId: "church", members: ["r0", "r1"], assignment: "prior",
          priorKey: "p46", anchorReferentHandle: "r0" },
      ],
      meanings: replacement().meanings.concat({ referentHandle: "r3", currentMeaning: "The chapel.", evidenceBlockId: "b3", evidenceQuote: "Another chapel" }),
      rowActions: nextScope.rows.map((row) => ({ rowId: row.id, action: "retain" as const, replacements: [] })),
    };
    const second = applyReconsideration(next, nextScope, repeat, []);
    expect(second.comparisons[1]!.comparisons[0]).toEqual(original);
  });
});
