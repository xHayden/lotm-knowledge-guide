import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IngestionConfig } from "../config";
import type { Historian } from "../pipeline/historian";
import { buildReconsiderationScope, type ReconsiderationInput } from "../pipeline/identity-review-reconsideration";
import { compileReconsiderationDelta, type ReconsiderationDeltaResponse } from "../pipeline/identity-review-reconsideration-delta";
import { reconstructAcceptedPrefix, type FrozenIdentityFixture } from "./identity-reconsideration-prefix";

const root = fileURLToPath(new URL("../../../../.data/identity-reconsideration-20260930/", import.meta.url));
const archive = `${root}gateway-replay/meaning-contract-v1/`;
const runs = `${archive}runs/46a863c4-6099-49f1-b50f-5aaa830d5d5e/`;
const fixturePath = `${root}ch19-fixture-v3/fixture.json`;
const measurementPath = fileURLToPath(new URL(
  "../../../../.data/architecture-review-20261001/row-scope-measurement.json", import.meta.url));
const required = [fixturePath, measurementPath, `${archive}ch19-r32-old-first-request.json`,
  ...[0, 1].flatMap((arm) => [0, 1, 2].map((repeat) => `${runs}ch19-r32-${arm}-${repeat}.json`))];
const present = required.every(existsSync);
const read = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

type OldEndpoint = { kind: "object" | "prior" | "original"; id: string; anchorReferentHandle: string | null };
type OldReplacement = { endpoint: OldEndpoint; relationship: "same_object" | "different_objects" | "uncertain";
  candidateMeaning: string; rationale: string; evidenceBlockIds: string[] };
type OldResponse = { objects: Array<{ objectId: string; members: string[]; assignment: string;
  priorKey: string | null; anchorReferentHandle: string | null }>;
  meanings: Array<{ referentHandle: string; currentMeaning: string; evidenceBlockId: string; evidenceQuote: string }>;
  rowActions: Array<{ rowId: string; action: "retain" | "replace"; replacements: OldReplacement[] }> };

function firstProposal(run: { trace: unknown; privateStdout: string[] }) {
  let trace = Array.isArray(run.trace) ? run.trace : null;
  if (!trace) for (const line of run.privateStdout ?? []) {
    try {
      const parsed = JSON.parse(line);
      if (Array.isArray(parsed.agentTrace)) { trace = parsed.agentTrace; break; }
    } catch { /* Preserve malformed private stdout as a gap, not a judgment. */ }
  }
  const first = trace?.find((event: any) => event.phase === "assistant" && event.content &&
    Array.isArray(event.toolCalls) && !event.toolCalls.length) as { content: string } | undefined;
  if (!first) throw Error("FROZEN_FIRST_PROPOSAL_UNAVAILABLE");
  return JSON.parse(first.content) as OldResponse;
}

function frozenInput(fixture: FrozenIdentityFixture): ReconsiderationInput {
  const prefix = reconstructAcceptedPrefix(fixture);
  const selected = prefix.groups.find((group) => group.prior?.key === "p47" &&
    group.members.some((member) => member.item.handle === "r11"));
  if (!selected) throw Error("FROZEN_SELECTED_GROUP_UNAVAILABLE");
  const provisional = fixture.r32ProvisionalProposal;
  const turn = fixture.turns[32];
  if (!provisional || !turn) throw Error("FROZEN_TRIGGER_UNAVAILABLE");
  const triggerRecord = {
    referentHandle: "r32", currentMeaning: provisional.result.currentMeaning,
    shownCompleteCurrentSourceBlockIds: turn.shownCompleteCurrentSourceBlockIds,
    inspectedCompleteCurrentSourceBlockIds: provisional.inspectedCompleteCurrentSourceBlockIds,
    candidateBindings: turn.input.candidateBindings.map((entry) => ({
      candidateHandle: entry.candidateHandle, referentHandles: entry.referentHandles,
      priorTarget: entry.priorTarget ? { candidateSetId: entry.priorTarget.candidateSetId,
        candidateHandle: entry.priorTarget.candidateHandle } : null,
    })),
    comparisons: provisional.result.comparisons,
  };
  return {
    config: { IDENTITY_REVIEW_PERSISTENT_CONTEXT: "1" } as IngestionConfig,
    chapter: 19, current: prefix.items[32]!, blocks: prefix.blocks,
    currentMember: { item: prefix.items[32]!, kind: provisional.result.designationKind,
      designationText: null },
    groups: prefix.groups, selectedGroups: new Set([selected]),
    selectedPriorKeys: new Set(["p46"]), comparisons: [...prefix.comparisons, triggerRecord],
    historian: { call: () => { throw Error("FROZEN_DB_CALL_FORBIDDEN"); } } as unknown as Historian,
    priorObjectHandle: (target) => target.handle,
  };
}

/** Converts only labels and endpoints the archived response actually emitted.
 * Every object endpoint remains one composite judgment. Its receipt is taken
 * from the frozen selecting member, never inferred from its wording. */
function translateRecordedEndpoints(response: OldResponse, scope: ReturnType<typeof buildReconsiderationScope>): ReconsiderationDeltaResponse {
  const rows = new Set(scope.rows.map((row) => row.id));
  const objects = new Map(response.objects.map((object) => [object.objectId, object]));
  const retainedRowIds: string[] = [];
  const replacedRows: ReconsiderationDeltaResponse["replacedRows"] = [];
  for (const action of response.rowActions) {
    if (action.action === "retain") { retainedRowIds.push(action.rowId); continue; }
    if (!rows.has(action.rowId)) throw Error(`FROZEN_ROW_FOREIGN:${action.rowId}`);
    const replacements = action.replacements.map((entry) => {
      let endpoint: ReconsiderationDeltaResponse["replacedRows"][number]["replacements"][number]["endpoint"];
      if (entry.endpoint.kind === "original") {
        endpoint = { kind: "original", rowId: entry.endpoint.id };
      } else if (entry.endpoint.kind === "prior") {
        const option = scope.priorOptions.filter((candidate) => candidate.key === entry.endpoint.id &&
          candidate.anchor.handle === entry.endpoint.anchorReferentHandle);
        if (option.length !== 1) throw Error(`FROZEN_TRANSLATION_PRIOR_RECEIPT_GAP:${action.rowId}`);
        endpoint = { kind: "prior", priorKey: option[0]!.key,
          anchorReferentHandle: option[0]!.anchor.handle,
          candidateSetId: option[0]!.target.candidateSetId,
          candidateHandle: option[0]!.target.candidateHandle };
      } else {
        const object = objects.get(entry.endpoint.id);
        if (!object) throw Error(`FROZEN_TRANSLATION_OBJECT_MISSING:${action.rowId}`);
        const option = object.priorKey === null ? null : scope.priorOptions.filter((candidate) =>
          candidate.key === object.priorKey && candidate.anchor.handle === object.anchorReferentHandle);
        if (Array.isArray(option) && option.length !== 1)
          throw Error(`FROZEN_TRANSLATION_COMPOSITE_RECEIPT_GAP:${action.rowId}`);
        endpoint = { kind: "composite", referentHandles: object.members,
          priorKey: object.priorKey, anchorReferentHandle: object.anchorReferentHandle,
          ...(option ? { candidateSetId: option[0]!.target.candidateSetId,
            candidateHandle: option[0]!.target.candidateHandle } : {}) };
      }
      return { endpoint,
        relationship: entry.relationship, candidateMeaning: entry.candidateMeaning,
        rationale: entry.rationale, evidenceBlockIds: entry.evidenceBlockIds };
    });
    replacedRows.push({ rowId: action.rowId, replacements });
  }
  return {
    retainedRowIds, replacedRows, bridgingJudgments: [],
    unanchoredChoices: response.objects.filter((object) => object.assignment !== "prior")
      .map((object) => ({ referentHandle: object.members[0]!, decision: object.assignment as "new" | "unresolved" })),
    meanings: response.meanings.map((meaning) => ({ ...meaning, action: "rewrite" as const })),
  };
}

afterEach(() => vi.unstubAllGlobals());

if (!present) {
  it.skip("private Chapter 19 frozen archive unavailable: no-model delta replay coverage gap", () => {});
} else describe("frozen Chapter 19 judgment delta, no model or database", () => {
  it("re-expresses the four supported accepted finals without inventing individual composite labels", async () => {
    vi.stubGlobal("fetch", () => { throw Error("FROZEN_NETWORK_CALL_FORBIDDEN"); });
    const fixtureBytes = await readFile(fixturePath);
    expect(sha256(fixtureBytes)).toBe("dbefa7b7a53ddf014cb0ad2b26332e2add2c0239c1da521d43fcae7c852d6035");
    const requestBytes = await readFile(`${archive}ch19-r32-old-first-request.json`);
    expect(sha256(requestBytes)).toBe("5fc017e555ab7a647c8e1e2d68cdac0116b7aa70eca8a06356f105d861928f4a");
    const fixture = JSON.parse(fixtureBytes.toString()) as FrozenIdentityFixture;
    const state = frozenInput(fixture);
    const packet = JSON.parse(JSON.parse(requestBytes.toString())
      .messages.find((message: any) => message.role === "user").content);
    const scope = buildReconsiderationScope(state);
    expect(scope.affected.map((item) => item.handle)).toEqual(["r11", "r29", "r32"]);
    expect(scope.rows.map((row) => row.id)).toEqual(packet.revisableRows.map((row: any) => row.rowId));
    expect(scope.rows).toHaveLength(39);
    const originalComparisons = JSON.stringify(state.comparisons);
    const revisedRecordHandles = new Set(scope.rows.map((row) => row.record.referentHandle));
    for (const [arm, repeat, retainedCount] of [[0, 0, 38], [0, 1, 38], [1, 0, 37], [1, 1, 37]]) {
      const run = await read(`${runs}ch19-r32-${arm}-${repeat}.json`);
      expect(run.outcome).toBe("completed");
      expect(run.historianGaps.length).toBeGreaterThanOrEqual(3);
      expect(run.historianGaps.length).toBeLessThanOrEqual(5);
      const translated = translateRecordedEndpoints(run.response, scope);
      expect(translated.retainedRowIds).toHaveLength(retainedCount);
      expect(translated.replacedRows.map((row) => row.rowId)).toEqual(arm === 0
        ? ["r32:1"] : ["r29:1", "r32:1"]);
      const applied = compileReconsiderationDelta(state, scope, translated, []);
      expect(applied.groups.find((group) => group.prior?.key === "p47")?.members
        .map((member) => member.item.handle)).toEqual(["r11", "r29"]);
      expect(applied.groups.find((group) => group.prior?.key === "p46")?.members
        .map((member) => member.item.handle)).toEqual(["r32"]);
      const revised = applied.comparisons[32]!.comparisons[1]!;
      expect(revised.relationship).toBe("uncertain");
      expect(applied.comparisons[32]!.candidateBindings[1]).toMatchObject({
        referentHandles: ["r11", "r29"],
        priorTarget: { candidateSetId: state.groups.find((group) => group.prior?.key === "p47")!.prior!.target.candidateSetId,
          candidateHandle: state.groups.find((group) => group.prior?.key === "p47")!.prior!.target.candidateHandle },
      });
      expect(applied.comparisons.slice(0, 11)).toEqual(state.comparisons.slice(0, 11));
      for (const group of state.groups.filter((entry) => !scope.oldGroups.includes(entry)))
        expect(applied.groups).toContain(group);
      for (const [index, record] of state.comparisons.entries())
        if (!revisedRecordHandles.has(record.referentHandle)) expect(applied.comparisons[index]).toBe(record);
      expect(JSON.stringify(state.comparisons)).toBe(originalComparisons);
    }
  });

  it("rejects an archived first blind retain and records the failed split's four mandatory review rows", async () => {
    vi.stubGlobal("fetch", () => { throw Error("FROZEN_NETWORK_CALL_FORBIDDEN"); });
    const state = frozenInput(await read(fixturePath) as FrozenIdentityFixture);
    const scope = buildReconsiderationScope(state);
    const blind = firstProposal(await read(`${runs}ch19-r32-0-1.json`));
    const translated = translateRecordedEndpoints(blind, scope);
    expect(translated.retainedRowIds).toContain("r32:1");
    expect(() => compileReconsiderationDelta(state, scope, translated, []))
      .toThrow(/PUBLISHED_ROOTS_MERGE|RETAIN_BINDING_BROKEN|SAME_OBJECT_FINAL_CONFLICT/);

    const measurement = await read(measurementPath);
    const split = measurement.results.find((entry: any) => entry.file === "ch19-r32-0-2.json");
    expect(split.firstProposal.counts).toEqual({ mechanically_coherent: 35,
      endpoint_incoherent: 3, label_incoherent: 1 });
    expect(split.firstProposal.selectedReviewRowIds).toEqual(["r29:1", "r30:2", "r31:2", "r32:1"]);
    const failedSplit = firstProposal(await read(`${runs}ch19-r32-0-2.json`));
    const splitDelta = translateRecordedEndpoints(failedSplit, scope);
    expect(splitDelta.retainedRowIds).toContain("r30:2");
    expect(splitDelta.retainedRowIds).toContain("r31:2");
    expect(() => compileReconsiderationDelta(state, scope, splitDelta, []))
      .toThrow(/RETAIN_BINDING_BROKEN|ORIGINAL_ENDPOINT_BROKEN|PUBLISHED_ROOTS_MERGE/);
  });

  it("records the fifth completed final's missing positive support as an unsupported translation", async () => {
    vi.stubGlobal("fetch", () => { throw Error("FROZEN_NETWORK_CALL_FORBIDDEN"); });
    const state = frozenInput(await read(fixturePath) as FrozenIdentityFixture);
    const scope = buildReconsiderationScope(state);
    const unsupported = await read(`${runs}ch19-r32-1-2.json`);
    expect(unsupported.outcome).toBe("completed");
    const unsupportedDelta = translateRecordedEndpoints(unsupported.response, scope);
    expect(unsupportedDelta.replacedRows.map((row) => row.rowId)).toEqual(["r29:1", "r32:1"]);
    expect(unsupportedDelta.replacedRows[0]!.replacements.map((entry) => entry.relationship))
      .toEqual(["uncertain"]);
    expect(unsupportedDelta.unanchoredChoices).toEqual([]);
    // The archived objects[] assigns r29 to p47, but this final withdrew its
    // only explicit positive link. Its uncertain composite endpoint is broken
    // under the derived groups. A delta cannot repair either gap by treating
    // objects[] as an unrecorded positive judgment.
    expect(() => compileReconsiderationDelta(state, scope, unsupportedDelta, []))
      .toThrow(/ORIGINAL_ENDPOINT_BROKEN/);
  });
});
