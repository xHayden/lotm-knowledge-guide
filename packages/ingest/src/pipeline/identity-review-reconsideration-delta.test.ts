import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import type { Historian } from "./historian";
import type { ResolutionReviewAssignment } from "./identity-resolution";
import { buildChapterAssignmentReviewItems } from "./identity-review";
import type { AcceptedIdentityComparison } from "./identity-context";
import type { ObjectGroup } from "./identity-review-comparisons";
import { buildReconsiderationScope, type ReconsiderationInput } from "./identity-review-reconsideration";
import { compileReconsiderationDelta, reconsiderationDeltaResponseSchema,
  ReconsiderationDeltaProtocolError } from "./identity-review-reconsideration-delta";
import { isRetryableModelFailure } from "./ollama";

type Delta = z.infer<typeof reconsiderationDeltaResponseSchema>;

const text = [
  "The original institution spoke.",
  "The named institution answered.",
  "An unrelated court stood nearby.",
];
const blocks: SourceBlock[] = text.map((value, index) => ({
  id: `b${index}`, order: index, kind: "paragraph", text: value,
  startCodePoint: index * 60, endCodePoint: index * 60 + value.length,
}));
const names = ["the original institution", "the named institution", "an unrelated court"];
const assignments: ResolutionReviewAssignment[] = names.map((name, index) => ({
  entity: { candidateId: `e${index}`, ref: `new:${index}`, preferredName: name,
    kind: "organization", nameKind: "provisional", blockId: `b${index}`, evidenceQuote: name },
  context: text[index]!, priorCandidateSetId: `set:${index}`,
  priorCandidates: (index === 0 ? ["pA", "pB"] : index === 1 ? ["pA", "pB"] : ["pC"])
    .map((key) => ({ candidateHandle: key, name: key, nameKind: "name" as const,
      matchedDesignation: null, kind: "organization", firstKnownChapter: 1,
      exactMatch: false, lexicalMatch: true, semanticDistance: null, excerpt: key })),
  initialDecision: { referentId: `e${index}`, decision: "new" as const,
    candidateHandle: null, designationKind: "provisional" as const },
  initialTarget: null, initialPriorReference: null,
}));
const items = buildChapterAssignmentReviewItems(assignments, blocks);
const prior = (index: number, key: string) => {
  const target = [...items[index]!.targets.values()].find((entry) =>
    entry.kind === "prior_candidate" && entry.candidateHandle === key);
  if (!target || target.kind !== "prior_candidate") throw Error("fixture prior missing");
  return { key, anchor: items[index]!, target };
};
const original: ObjectGroup = {
  members: [{ item: items[0]!, kind: "provisional", designationText: names[0] }],
  prior: prior(0, "pA"), createNew: false,
};
const unrelated: ObjectGroup = {
  members: [{ item: items[2]!, kind: "provisional", designationText: names[2] }],
  prior: prior(2, "pC"), createNew: false,
};
const binding = (handle: string, referentHandles: string[], priorKey: string | null,
  priorSet = "set:0"): AcceptedIdentityComparison["candidateBindings"][number] => ({
  candidateHandle: handle, referentHandles,
  priorTarget: priorKey ? { candidateSetId: priorSet, candidateHandle: priorKey } : null,
});
const judgment = (candidateHandle: string, relationship: "same_object" | "different_objects" | "uncertain") => ({
  candidateHandle, relationship, candidateMeaning: `Old meaning for ${candidateHandle}.`,
  rationale: `Old rationale for ${candidateHandle}.`,
  shownCompleteCurrentSourceBlockIds: ["b0"], inspectedCompleteCurrentSourceBlockIds: [],
});
const record = (referentHandle: string, currentMeaning: string,
  candidateBindings: AcceptedIdentityComparison["candidateBindings"],
  comparisons: AcceptedIdentityComparison["comparisons"]): AcceptedIdentityComparison => ({
  referentHandle, currentMeaning, shownCompleteCurrentSourceBlockIds: ["b0"],
  inspectedCompleteCurrentSourceBlockIds: [], meaningShownCompleteCurrentSourceBlockIds: ["b0"],
  meaningInspectedCompleteCurrentSourceBlockIds: [], candidateBindings, comparisons,
});
const input = (): ReconsiderationInput => ({
  config: {} as IngestionConfig, chapter: 19, current: items[1]!,
  currentMember: { item: items[1]!, kind: "name", designationText: names[1] },
  blocks, groups: [original, unrelated], selectedGroups: new Set([original]),
  selectedPriorKeys: new Set(["pA", "pB"]), historian: {} as Historian,
  priorObjectHandle: (target) => target.candidateHandle,
  comparisons: [
    record("r0", "Exact old interpretation of r0.", [binding("a0", [], "pA")],
      [judgment("a0", "same_object")]),
    record("r1", "Exact old interpretation of r1.", [
      binding("a0", ["r0"], "pA"), binding("a1", [], "pB", "set:1"),
    ], [judgment("a0", "same_object"), judgment("a1", "same_object")]),
    record("r2", "Exact unrelated interpretation.", [binding("a0", [], "pC", "set:2")],
      [judgment("a0", "same_object")]),
  ],
});
const replacement = (endpoint: Delta["replacedRows"][number]["replacements"][number]["endpoint"],
  relationship: "same_object" | "different_objects" | "uncertain") => ({
  endpoint, relationship, candidateMeaning: "New source backed candidate interpretation.",
  rationale: "The reviewer explicitly reconsidered this endpoint.", evidenceBlockIds: ["b1"],
});
const base = (): Delta => ({
  retainedRowIds: ["r1:1"],
  replacedRows: [
    { rowId: "r0:0", replacements: [replacement({ kind: "prior", priorKey: "pA",
      anchorReferentHandle: "r0" }, "different_objects")] },
    { rowId: "r1:0", replacements: [
      replacement({ kind: "referent", referentHandle: "r0" }, "same_object"),
      replacement({ kind: "prior", priorKey: "pA", anchorReferentHandle: "r0" }, "different_objects"),
    ] },
  ],
  bridgingJudgments: [], unanchoredChoices: [],
  meanings: [{ referentHandle: "r0", action: "keep" }, { referentHandle: "r1", action: "keep" }],
});
const compile = (state: ReconsiderationInput, delta: Delta, inspected: string[] = []) =>
  compileReconsiderationDelta(state, buildReconsiderationScope(state), delta, inspected);
const clone = <T>(value: T): T => structuredClone(value);

describe("private judgment delta compiler", () => {
  it("derives the partition from explicit judgments and keeps untouched records byte exact", () => {
    const state = input();
    const before = JSON.stringify(state.comparisons);
    const result = compile(state, base());
    expect(result.groups.find((group) => group.prior?.key === "pB")?.members
      .map((member) => member.item.handle)).toEqual(["r0", "r1"]);
    expect(result.groups.find((group) => group.prior?.key === "pA")).toBeUndefined();
    expect(result.groups.find((group) => group.prior?.key === "pC")).toBe(unrelated);
    expect(result.comparisons[2]).toBe(state.comparisons[2]);
    expect(result.comparisons[0]!.currentMeaning).toBe("Exact old interpretation of r0.");
    expect(result.comparisons[0]!.meaningShownCompleteCurrentSourceBlockIds).toEqual(["b0"]);
    expect(result.comparisons[1]!.comparisons[2]).toBe(state.comparisons[1]!.comparisons[1]);
    expect(JSON.stringify(state.comparisons)).toBe(before);
  });

  it("requires an explicit disposition for every row and rejects duplicate or foreign IDs", () => {
    for (const alter of [
      (delta: Delta) => delta.retainedRowIds.pop(),
      (delta: Delta) => delta.retainedRowIds.push("r1:1"),
      (delta: Delta) => delta.retainedRowIds.push("foreign:0"),
      (delta: Delta) => delta.retainedRowIds.push("r0:0"),
    ]) {
      const delta = base(); alter(delta);
      expect(() => compile(input(), delta)).toThrow(/IDENTITY_RECONSIDERATION_DELTA_(ROW_COVERAGE|RETAIN_ROW|ROW_DISPOSITION)/);
    }
  });

  it("rejects blind retention after changed bindings and accepts withdrawal of the newer bridge", () => {
    const state = input();
    const blind = base();
    blind.retainedRowIds.push("r1:0");
    blind.replacedRows = blind.replacedRows.filter((entry) => entry.rowId !== "r1:0");
    expect(() => compile(state, blind)).toThrow(/PUBLISHED_ROOTS_MERGE|RETAIN_BINDING_BROKEN|SAME_OBJECT_FINAL_CONFLICT/);

    // The old r0↔pA judgment survives; the later r1 proposal is amended.
    const withdrawn = base();
    withdrawn.retainedRowIds = ["r0:0", "r1:1"];
    withdrawn.replacedRows = [{ rowId: "r1:0", replacements: [
      replacement({ kind: "original", rowId: "r1:0" }, "different_objects"),
    ] }];
    const result = compile(state, withdrawn);
    expect(result.groups.find((group) => group.prior?.key === "pA")?.members
      .map((member) => member.item.handle)).toEqual(["r0"]);
    expect(result.groups.find((group) => group.prior?.key === "pB")?.members
      .map((member) => member.item.handle)).toEqual(["r1"]);
    expect(result.comparisons[0]!.comparisons[0]).toBe(state.comparisons[0]!.comparisons[0]);
    expect(result.comparisons[0]!.candidateBindings[0]).toBe(state.comparisons[0]!.candidateBindings[0]);
  });

  it("keeps one uncertain judgment over an unchanged original composite binding", () => {
    const state = input();
    const delta = base();
    delta.retainedRowIds = ["r0:0", "r1:1"];
    delta.replacedRows = [{ rowId: "r1:0", replacements: [
      replacement({ kind: "original", rowId: "r1:0" }, "uncertain"),
    ] }];
    const result = compile(state, delta);
    const revised = result.comparisons[1]!.comparisons[0]!;
    const bound = result.comparisons[1]!.candidateBindings[0]!;
    expect(revised.relationship).toBe("uncertain");
    expect(bound.referentHandles).toEqual(["r0"]);
    expect(bound.priorTarget).toEqual({ candidateSetId: "set:0", candidateHandle: "pA" });
    expect(result.comparisons[1]!.comparisons).toHaveLength(2);
  });

  it("does not silently keep a broken composite or choose one of its fragments", () => {
    const broken = base();
    broken.replacedRows[1]!.replacements = [replacement({ kind: "original", rowId: "r1:0" }, "uncertain")];
    expect(() => compile(input(), broken)).toThrow(/ORIGINAL_ENDPOINT_BROKEN|CANDIDATE_BINDING_CONFLICT/);
    const missingPrior = base();
    missingPrior.replacedRows[1]!.replacements.pop();
    expect(() => compile(input(), missingPrior)).toThrow(/OLD_ENDPOINT_NOT_REJUDGED/);
  });

  it("requires source-exposed evidence for replacements and optional meaning rewrites", () => {
    const state = input();
    const delta = base();
    delta.meanings[0] = { referentHandle: "r0", action: "rewrite",
      currentMeaning: "Revised interpretation from source.", evidenceBlockId: "b1",
      evidenceQuote: "The named institution" };
    const result = compile(state, delta);
    expect(result.comparisons[0]!.currentMeaning).toBe("Revised interpretation from source.");
    expect(result.comparisons[0]!.meaningShownCompleteCurrentSourceBlockIds)
      .toEqual(buildReconsiderationScope(state).shownBlocks.map((block) => block.id));
    const wrongQuote = clone(delta);
    wrongQuote.meanings[0] = { referentHandle: "r0", action: "rewrite",
      currentMeaning: "Revised interpretation from source.", evidenceBlockId: "b1",
      evidenceQuote: "not in source" };
    expect(() => compile(state, wrongQuote)).toThrow(/MEANING_QUOTE_INVALID/);
    const notExposed = clone(delta);
    notExposed.replacedRows[0]!.replacements[0]!.evidenceBlockIds = ["not-exposed"];
    expect(() => compile(state, notExposed)).toThrow(/SOURCE_NOT_EXPOSED/);
  });

  it("rejects foreign bridge and prior receipts that the named member never held", () => {
    const foreign = base();
    foreign.bridgingJudgments.push({ judgmentId: "foreign-bridge", leftReferentHandle: "r1",
      rightEndpoint: { kind: "referent", referentHandle: "r2" }, relationship: "different_objects",
      candidateMeaning: "Foreign judgment.", rationale: "Outside this scope.", evidenceBlockIds: ["b1"] });
    expect(() => compile(input(), foreign)).toThrow(/ENDPOINT_REFERENT_OUT_OF_SCOPE/);
    const wrongReceipt = base();
    wrongReceipt.replacedRows[0]!.replacements[0]!.endpoint = {
      kind: "prior", priorKey: "pA", anchorReferentHandle: "r2",
    };
    expect(() => compile(input(), wrongReceipt)).toThrow(/PRIOR_NOT_IN_ANCHOR_ORIGINAL_SET|PRIOR_ENDPOINT_NOT_EXPOSED/);
  });

  it("accepts a fresh selected prior endpoint only through the choosing member's receipt", () => {
    const state = input();
    state.comparisons = [state.comparisons[0]!, { ...state.comparisons[1]!,
      candidateBindings: [state.comparisons[1]!.candidateBindings[0]!],
      comparisons: [{ ...state.comparisons[1]!.comparisons[0]!, relationship: "different_objects" }],
    }, state.comparisons[2]!];
    const delta: Delta = {
      retainedRowIds: ["r0:0", "r1:0"], replacedRows: [],
      bridgingJudgments: [{ judgmentId: "r1-pB", leftReferentHandle: "r1",
        rightEndpoint: { kind: "prior", priorKey: "pB", anchorReferentHandle: "r1" },
        relationship: "same_object", candidateMeaning: "The reviewed second prior.",
        rationale: "The source establishes this identity.", evidenceBlockIds: ["b1"] }],
      unanchoredChoices: [], meanings: [
        { referentHandle: "r0", action: "keep" }, { referentHandle: "r1", action: "keep" },
      ],
    };
    const result = compile(state, delta);
    expect(result.groups.find((group) => group.prior?.key === "pA")?.members
      .map((member) => member.item.handle)).toEqual(["r0"]);
    expect(result.groups.find((group) => group.prior?.key === "pB")?.members
      .map((member) => member.item.handle)).toEqual(["r1"]);
  });

  it("preserves an outside subject's exact row meaning and exposure across a broken endpoint replacement", () => {
    const state = input();
    const outside = state.comparisons[2]!;
    state.comparisons = [state.comparisons[0]!, state.comparisons[1]!, {
      ...outside,
      candidateBindings: outside.candidateBindings.concat(binding("a1", ["r0"], "pA")),
      comparisons: outside.comparisons.concat(judgment("a1", "different_objects")),
      rowSubjectMeanings: { a0: "Court in its own prior comparison.",
        a1: "Court in its comparison with the original institution." },
    }];
    const delta = base();
    delta.replacedRows.push({ rowId: "r2:1", replacements: [
      replacement({ kind: "referent", referentHandle: "r0" }, "different_objects"),
      replacement({ kind: "prior", priorKey: "pA", anchorReferentHandle: "r0" }, "different_objects"),
    ] });
    const result = compile(state, delta);
    const revised = result.comparisons[2]!;
    expect(revised.currentMeaning).toBe(outside.currentMeaning);
    expect(revised.comparisons[0]).toBe(outside.comparisons[0]);
    expect(revised.candidateBindings[0]).toBe(outside.candidateBindings[0]);
    expect(revised.shownCompleteCurrentSourceBlockIds).toEqual(["b0"]);
    expect(revised.inspectedCompleteCurrentSourceBlockIds).toEqual([]);
    expect(revised.rowSubjectMeanings?.[revised.comparisons[1]!.candidateHandle])
      .toBe("Court in its comparison with the original institution.");
    expect(revised.rowSubjectMeanings?.[revised.comparisons[2]!.candidateHandle])
      .toBe("Court in its comparison with the original institution.");
  });

  it("assembles the same partition when selected groups arrive in reverse order", () => {
    const forward = input();
    forward.selectedGroups = new Set([original, unrelated]);
    forward.selectedPriorKeys = new Set(["pA", "pB", "pC"]);
    const reverse = { ...forward, selectedGroups: new Set([unrelated, original]) };
    const delta = base();
    delta.retainedRowIds.push("r2:0");
    delta.meanings.push({ referentHandle: "r2", action: "keep" });
    const summary = (state: ReconsiderationInput) => compile(state, delta).groups
      .map((group) => ({ key: group.prior?.key ?? null, createNew: group.createNew,
        members: group.members.map((member) => member.item.handle) }));
    expect(summary(forward)).toEqual([
      { key: "pB", createNew: false, members: ["r0", "r1"] },
      { key: "pC", createNew: false, members: ["r2"] },
    ]);
    expect(summary(reverse)).toEqual(summary(forward));
  });

  it("handles a large decision change without assuming one replacement among many retained rows", () => {
    const state = input();
    const record = state.comparisons[1]!;
    const count = 48;
    state.comparisons = [state.comparisons[0]!, {
      ...record,
      candidateBindings: record.candidateBindings.concat(Array.from({ length: count }, (_, index) =>
        binding(`extra${index}`, [], "pA", "set:1"))),
      comparisons: record.comparisons.concat(Array.from({ length: count }, (_, index) =>
        judgment(`extra${index}`, "uncertain"))),
    }, state.comparisons[2]!];
    const delta = base();
    for (let index = 0; index < count; index++) delta.replacedRows.push({
      rowId: `r1:${index + 2}`,
      replacements: [replacement({ kind: "prior", priorKey: "pA",
        anchorReferentHandle: "r1" }, "uncertain")],
    });
    const result = compile(state, delta);
    expect(result.comparisons[1]!.comparisons).toHaveLength(count + 3);
    expect(delta.replacedRows).toHaveLength(count + 2);
    expect(result.groups.find((group) => group.prior?.key === "pB")?.members
      .map((member) => member.item.handle)).toEqual(["r0", "r1"]);
  });

  it("uses exactly one explicit new or unresolved choice per derived class after a split", () => {
    const split = base();
    split.retainedRowIds = [];
    split.replacedRows[1]!.replacements[0]!.relationship = "different_objects";
    split.replacedRows.push({ rowId: "r1:1", replacements: [
      replacement({ kind: "prior", priorKey: "pB", anchorReferentHandle: "r1" }, "different_objects"),
    ] });
    split.unanchoredChoices = [
      { referentHandle: "r0", decision: "new" },
      { referentHandle: "r1", decision: "unresolved" },
    ];
    const result = compile(input(), split);
    expect(result.groups.map((group) => ({ members: group.members.map((member) => member.item.handle),
      prior: group.prior?.key ?? null, createNew: group.createNew })))
      .toContainEqual({ members: ["r0"], prior: null, createNew: true });
    expect(result.groups.map((group) => ({ members: group.members.map((member) => member.item.handle),
      prior: group.prior?.key ?? null, createNew: group.createNew })))
      .toContainEqual({ members: ["r1"], prior: null, createNew: false });
    const missing = clone(split);
    missing.unanchoredChoices.pop();
    expect(() => compile(input(), missing)).toThrow(/CHOICE_CLASS_MISSING/);
    const duplicate = clone(split);
    duplicate.unanchoredChoices.push({ referentHandle: "r0", decision: "unresolved" });
    expect(() => compile(input(), duplicate)).toThrow(/CHOICE_CLASS_DUPLICATE/);
    const priorClass = base();
    priorClass.unanchoredChoices.push({ referentHandle: "r0", decision: "new" });
    expect(() => compile(input(), priorClass)).toThrow(/CHOICE_ON_PRIOR_CLASS/);
  });

  it("preserves a retained row's local interpretation and exposure when current meaning is rewritten", () => {
    const state = input();
    const old = state.comparisons[1]!;
    state.comparisons = [state.comparisons[0]!, {
      ...old, rowSubjectMeanings: { a1: "The original local reading of this retained row." },
    }, state.comparisons[2]!];
    const delta = base();
    delta.meanings[1] = { referentHandle: "r1", action: "rewrite",
      currentMeaning: "A later revised whole-occurrence meaning.", evidenceBlockId: "b1",
      evidenceQuote: "The named institution" };
    const result = compile(state, delta);
    const current = result.comparisons[1]!;
    const retained = current.comparisons[2]!;
    expect(current.currentMeaning).toBe("A later revised whole-occurrence meaning.");
    expect(retained).toBe(old.comparisons[1]);
    expect(current.candidateBindings[2]).toBe(old.candidateBindings[1]);
    expect(current.rowSubjectMeanings?.[retained.candidateHandle])
      .toBe("The original local reading of this retained row.");
    expect(retained.shownCompleteCurrentSourceBlockIds).toEqual(["b0"]);
    expect(retained.inspectedCompleteCurrentSourceBlockIds).toEqual([]);
  });

  it("keeps the exact selected receipt when two aliases name one canonical prior root", () => {
    const state = input();
    const originalTarget = [...state.current.targets.values()].find((target) =>
      target.kind === "prior_candidate" && target.candidateHandle === "pB");
    if (!originalTarget || originalTarget.kind !== "prior_candidate") throw Error("fixture target missing");
    const alias = { ...originalTarget, handle: "pB_alias", candidateHandle: "pB_alias" };
    state.current = { ...state.current, targets: new Map([...state.current.targets,
      ["pB_alias", alias]]) };
    state.currentMember = { ...state.currentMember, item: state.current };
    state.priorObjectHandle = (target) => target.candidateHandle === "pB_alias" ? "pB" : target.candidateHandle;
    const old = state.comparisons[1]!;
    state.comparisons = [state.comparisons[0]!, { ...old,
      candidateBindings: [old.candidateBindings[0]!],
      comparisons: [{ ...old.comparisons[0]!, relationship: "different_objects" }],
    }, state.comparisons[2]!];
    const delta: Delta = {
      retainedRowIds: ["r0:0", "r1:0"], replacedRows: [],
      bridgingJudgments: [{ judgmentId: "alias-receipt", leftReferentHandle: "r1",
        rightEndpoint: { kind: "prior", priorKey: "pB", anchorReferentHandle: "r1",
          candidateSetId: alias.candidateSetId, candidateHandle: alias.candidateHandle },
        relationship: "same_object", candidateMeaning: "Selected alias receipt.",
        rationale: "The reviewer selected this original candidate.", evidenceBlockIds: ["b1"] }],
      unanchoredChoices: [], meanings: [
        { referentHandle: "r0", action: "keep" }, { referentHandle: "r1", action: "keep" },
      ],
    };
    const result = compile(state, delta);
    expect(result.groups.find((group) => group.prior?.key === "pB")?.prior?.target.candidateHandle)
      .toBe("pB_alias");
    const ambiguous = clone(delta);
    ambiguous.bridgingJudgments[0]!.rightEndpoint = {
      kind: "prior", priorKey: "pB", anchorReferentHandle: "r1",
    };
    expect(() => compile(state, ambiguous)).toThrow(/PRIOR_RECEIPT_AMBIGUOUS/);
  });

  it("separates malformed owner output from corrupt frozen input for retry routing", () => {
    const invalidShape = { ...base(), meanings: "missing array" } as unknown as Delta;
    let shapeError: unknown;
    try { compile(input(), invalidShape); } catch (error) { shapeError = error; }
    expect(shapeError).toBeInstanceOf(ReconsiderationDeltaProtocolError);
    expect((shapeError as Error).message).toContain("SCHEMA_SHAPE:meanings");
    expect((shapeError as ReconsiderationDeltaProtocolError).stallKey)
      .toBe("IDENTITY_RECONSIDERATION_DELTA_SCHEMA_SHAPE");
    expect(isRetryableModelFailure(shapeError)).toBe(true);
    const malformed = base();
    malformed.retainedRowIds = [];
    let modelError: unknown;
    try { compile(input(), malformed); } catch (error) { modelError = error; }
    expect((modelError as Error).message).toMatch(/OLLAMA_STRUCTURED_SCHEMA_INVALID:IDENTITY_RECONSIDERATION_DELTA_ROW_COVERAGE/);
    expect(isRetryableModelFailure(modelError)).toBe(true);
    const corrupt = input();
    corrupt.comparisons = [corrupt.comparisons[0]!, corrupt.comparisons[0]!, corrupt.comparisons[1]!];
    let inputError: unknown;
    try { compile(corrupt, base()); } catch (error) { inputError = error; }
    expect((inputError as Error).message).toMatch(/IDENTITY_RECONSIDERATION_DELTA_INPUT_ORIGINAL_ROW_DUPLICATE/);
    expect(isRetryableModelFailure(inputError)).toBe(false);
    const missingRecord = input();
    missingRecord.comparisons = [missingRecord.comparisons[0]!, missingRecord.comparisons[2]!];
    let missingError: unknown;
    try { compile(missingRecord, base()); } catch (error) { missingError = error; }
    expect((missingError as Error).message).toMatch(/IDENTITY_RECONSIDERATION_DELTA_INPUT_ORIGINAL_RECORD_MISSING:r1/);
    expect(isRetryableModelFailure(missingError)).toBe(false);
    const absentExposure = input();
    absentExposure.comparisons = [{ ...absentExposure.comparisons[0]!,
      shownCompleteCurrentSourceBlockIds: ["not-in-chapter"] },
      absentExposure.comparisons[1]!, absentExposure.comparisons[2]!];
    let exposureError: unknown;
    try { compile(absentExposure, base()); } catch (error) { exposureError = error; }
    expect((exposureError as Error).message).toMatch(/IDENTITY_RECONSIDERATION_DELTA_INPUT_ORIGINAL_EXPOSURE_BLOCK_UNKNOWN/);
    expect(isRetryableModelFailure(exposureError)).toBe(false);
    const unknownEndpoint = input();
    unknownEndpoint.comparisons = [{ ...unknownEndpoint.comparisons[0]!,
      candidateBindings: [{ ...unknownEndpoint.comparisons[0]!.candidateBindings[0]!,
        referentHandles: ["missing-r"] }],
      comparisons: [{ ...unknownEndpoint.comparisons[0]!.comparisons[0]!, relationship: "uncertain" }],
    }, unknownEndpoint.comparisons[1]!, unknownEndpoint.comparisons[2]!];
    const retaining = base();
    retaining.retainedRowIds.push("r0:0");
    retaining.replacedRows = retaining.replacedRows.filter((entry) => entry.rowId !== "r0:0");
    let endpointError: unknown;
    try { compile(unknownEndpoint, retaining); } catch (error) { endpointError = error; }
    expect((endpointError as Error).message).toMatch(/IDENTITY_RECONSIDERATION_DELTA_INPUT_ORIGINAL_ENDPOINT_UNKNOWN:r0:a0:missing-r/);
    expect(isRetryableModelFailure(endpointError)).toBe(false);
  });

  it("cannot route an affected holder through its unselectable alternate root into an outside holder", () => {
    const state = input();
    const oldR2 = items[2]!;
    const pC = [...oldR2.targets.values()].find((target) =>
      target.kind === "prior_candidate" && target.candidateHandle === "pC");
    if (!pC || pC.kind !== "prior_candidate") throw Error("fixture pC missing");
    const pB = { ...pC, handle: "pB", candidateHandle: "pB" };
    const r2 = { ...oldR2, targets: new Map([...oldR2.targets, ["pB", pB]]) };
    const r3 = { ...oldR2, handle: "r3", assignment: {
      ...oldR2.assignment, priorCandidateSetId: "set:3", entity: {
        ...oldR2.assignment.entity, candidateId: "e3", blockId: "b3",
      },
    }, targets: new Map([["pC", { ...pC, candidateSetId: "set:3" }]]) };
    const holder: ObjectGroup = { members: [{ item: r2, kind: "provisional", designationText: names[2] }],
      prior: { key: "pB", anchor: r2, target: pB }, createNew: false };
    const outside: ObjectGroup = { members: [{ item: r3, kind: "provisional", designationText: "outside holder" }],
      prior: { key: "pC", anchor: r3, target: [...r3.targets.values()][0]! }, createNew: false };
    const extraText = "An outside organization held the alternate prior root.";
    state.blocks = blocks.concat({ id: "b3", order: 3, kind: "paragraph", text: extraText,
      startCodePoint: 180, endCodePoint: 180 + extraText.length });
    state.groups = [original, holder, outside];
    state.comparisons = [state.comparisons[0]!, state.comparisons[1]!,
      record("r2", "Holder's original interpretation.", [
        binding("a0", [], "pB", "set:2"), binding("a1", [], "pC", "set:2"),
      ], [judgment("a0", "same_object"), judgment("a1", "uncertain")]),
      record("r3", "Outside prior holder.", [binding("a0", [], "pC", "set:3")],
        [judgment("a0", "same_object")]),
    ];
    const scope = buildReconsiderationScope(state);
    expect(scope.affected.map((item) => item.handle)).toEqual(["r0", "r2", "r1"]);
    expect(scope.selectablePriorKeys.has("pC")).toBe(false);
    const delta = base();
    delta.replacedRows.push({ rowId: "r2:0", replacements: [
      replacement({ kind: "prior", priorKey: "pB", anchorReferentHandle: "r2" }, "different_objects"),
    ] }, { rowId: "r2:1", replacements: [
      replacement({ kind: "prior", priorKey: "pC", anchorReferentHandle: "r2" }, "same_object"),
    ] });
    delta.meanings.push({ referentHandle: "r2", action: "keep" });
    expect(() => compileReconsiderationDelta(state, scope, delta, []))
      .toThrow(/PRIOR_ROOT_NOT_SELECTABLE|PRIOR_NOT_SELECTABLE|OUTSIDE_COMPONENT_JOIN/);
    const withoutOutsideHolder: ReconsiderationInput = { ...state,
      groups: [original, holder], comparisons: state.comparisons.slice(0, 3) };
    expect(() => compile(withoutOutsideHolder, delta)).toThrow(/PRIOR_ROOT_NOT_SELECTABLE/);
  });

  it("scopes generated bridge handles to the triggering reconsideration turn", () => {
    const first = input();
    const firstDelta = base();
    firstDelta.bridgingJudgments.push({ judgmentId: "j0", leftReferentHandle: "r0",
      rightEndpoint: { kind: "referent", referentHandle: "r1" }, relationship: "same_object",
      candidateMeaning: "The named continuation.", rationale: "Reviewed source connects them.",
      evidenceBlockIds: ["b1"] });
    const firstHandle = compile(first, firstDelta).comparisons[0]!.comparisons.at(-1)!.candidateHandle;

    const second = input();
    const later = { ...second.current, handle: "r3" };
    second.current = later;
    second.currentMember = { ...second.currentMember, item: later };
    second.comparisons = [second.comparisons[0]!, {
      ...second.comparisons[1]!, referentHandle: "r3",
    }, second.comparisons[2]!];
    const secondDelta = base();
    secondDelta.retainedRowIds = ["r3:1"];
    secondDelta.replacedRows = secondDelta.replacedRows.map((entry) => ({
      ...entry, rowId: entry.rowId.replace("r1:", "r3:"),
    }));
    secondDelta.meanings[1] = { referentHandle: "r3", action: "keep" };
    secondDelta.bridgingJudgments.push({ judgmentId: "j0", leftReferentHandle: "r0",
      rightEndpoint: { kind: "referent", referentHandle: "r3" }, relationship: "same_object",
      candidateMeaning: "The later named continuation.", rationale: "Reviewed source connects them.",
      evidenceBlockIds: ["b1"] });
    const secondHandle = compile(second, secondDelta).comparisons[0]!.comparisons.at(-1)!.candidateHandle;
    expect(firstHandle).toContain("r1");
    expect(secondHandle).toContain("r3");
    expect(secondHandle).not.toBe(firstHandle);
  });
});
