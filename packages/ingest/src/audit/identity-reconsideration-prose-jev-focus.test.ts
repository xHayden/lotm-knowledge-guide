import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { JEV_MAX_REQUEST_BYTES, jevRequestBytes } from "./jev";
import { focusProsePacket, buildFocusedCases, focusedOriginHelperDrift, prepareFocusedCases } from "./identity-reconsideration-prose-jev-focus";

const originalPath = fileURLToPath(new URL("../../../../.data/jev-audit/reconsideration-prose-19b35d73-2c58-41fa-af2b-642332bc9c50/cases.json", import.meta.url));
const available = existsSync(originalPath);
// The archived experiment pins its helpers' source hashes. After any change to
// them (for example the LLM transport), it cannot be re-prepared byte-for-byte:
// that is a coverage gap, and preparation must fail closed.
const drift = available ? await focusedOriginHelperDrift() : [];

describe("public focused presentation guards", () => {
  it("rejects a packet with no matching immutable lineage before inspecting source", () => {
    expect(() => focusProsePacket({ id: "x" } as Parameters<typeof focusProsePacket>[0],
      { packetId: "y" } as Parameters<typeof focusProsePacket>[1],
      {} as Parameters<typeof focusProsePacket>[2])).toThrow("PROSE_JEV_FOCUS_ORIGIN_PACKET_MISMATCH");
  });
});

describe.runIf(available && drift.length > 0)(`private focused Jev packet experiment: pinned helpers changed (${drift.join(", ")}); coverage gap`, () => {
  it("fails closed instead of re-preparing with changed helpers", async () => {
    await expect(buildFocusedCases()).rejects.toThrow("PROSE_JEV_FOCUS_ORIGIN_HELPER_CHANGED");
  });
});

describe.skipIf(!available || drift.length > 0)("private focused Jev packet experiment (coverage gap if origin absent or helpers changed)", () => {
  it("promotes only exact selected prose; preserves complete source, exposure, tools, gaps, and sibling coverage", async () => {
    const original = JSON.parse(await readFile(originalPath, "utf8"));
    const focused = await buildFocusedCases();
    expect(focused.cases).toHaveLength(9);
    const sharedQuestions = focused.cases[0]!.packet.evaluationQuestions;
    for (const [index, { packet, expected }] of focused.cases.entries()) {
      const old = original.cases[index].packet;
      const oldTarget = old.context.target;
      const selected = oldTarget.rowAction.replacements[oldTarget.selectedReplacementIndex];
      const context = packet.context as Record<string, any>;
      expect(packet.id).toBe(old.id);
      expect(expected).toEqual({});
      expect(Object.keys(context)[0]).toBe("selectedComparison");
      expect(context.selectedComparison).toMatchObject({
        candidateMeaning: selected.candidateMeaning, rationale: selected.rationale,
        relationship: selected.relationship, evidenceBlockIds: selected.evidenceBlockIds,
        endpoint: { endpoint: selected.endpoint },
      });
      expect(context.selectedComparison.subjectOccurrence.proposedCurrentMeaning)
        .toEqual(oldTarget.proposedMeanings.find((meaning: { referentHandle: string }) =>
          meaning.referentHandle === oldTarget.subject.referentHandle) ?? null);
      expect(context.originalBinding).toMatchObject({ ...oldTarget.originalBinding,
        endpointMembers: oldTarget.originalEndpointMembers, priorReceipt: oldTarget.originalPriorReceipt,
        sourceExposure: oldTarget.originalExposure });
      expect(context.siblingEndpointBindings).toHaveLength(oldTarget.rowAction.replacements.length - 1);
      const oldSiblings = oldTarget.rowAction.replacements.filter((_: unknown, siblingIndex: number) =>
        siblingIndex !== oldTarget.selectedReplacementIndex);
      for (const [siblingIndex, sibling] of oldSiblings.entries()) {
        const binding = context.siblingEndpointBindings[siblingIndex];
        expect(binding.endpoint).toEqual(sibling.endpoint);
        expect(binding.relationship).toBe(sibling.relationship);
        const object = oldTarget.proposedObjects.find((candidate: { objectId: string }) =>
          candidate.objectId === sibling.endpoint.id);
        if (sibling.endpoint.kind === "object") {
          expect(binding.members.map((item: { referentHandle: string }) => item.referentHandle)).toEqual(object.members);
          expect(binding.objectAssignment).toMatchObject({ objectId: object.objectId, assignment: object.assignment });
          if (object.priorKey) expect(binding.priorReceipt).toMatchObject({ priorKey: object.priorKey,
            anchor: { referentHandle: object.anchorReferentHandle }, candidateSetId: expect.any(String), candidateHandle: expect.any(String) });
        } else if (sibling.endpoint.kind === "prior") {
          expect(binding.priorReceipt).toMatchObject({ priorKey: sibling.endpoint.id,
            anchor: { referentHandle: sibling.endpoint.anchorReferentHandle }, candidateSetId: expect.any(String), candidateHandle: expect.any(String) });
        }
      }
      expect(context.sourceBlocks).toEqual(old.context.sourceBlocks);
      expect(context.actualSourceInspectionBlockIds).toEqual(old.context.actualSourceInspectionBlockIds);
      expect(context.relevantPriorInspectionResults).toEqual(old.context.relevantPriorInspectionResults);
      expect(context.originalRunRetrievalGaps).toEqual(old.context.originalRunRetrievalGaps);
      expect(context).not.toHaveProperty("target");
      expect(JSON.stringify(context)).not.toContain(oldTarget.originalJudgment.rationale);
      expect(packet.evaluationQuestions).toEqual(sharedQuestions);
      expect(packet.evaluationQuestions?.source_grounding?.instructions).toContain("selectedComparison's candidateMeaning and rationale");
      expect(packet.evaluationQuestions?.endpoint_explanation?.instructions).toContain("siblingEndpointBindings");
      expect(jevRequestBytes(packet)).toBeLessThanOrEqual(JEV_MAX_REQUEST_BYTES);
    }
    const split = focused.cases[0]!.packet.context as Record<string, any>;
    expect(split.selectedComparison.endpoint.members.map((item: { referentHandle: string }) => item.referentHandle)).toEqual(["r11"]);
    expect(split.siblingEndpointBindings[0].members.map((item: { referentHandle: string }) => item.referentHandle)).toEqual(["r29"]);
    expect(split.selectedComparison.endpoint.priorReceipt).toMatchObject({ priorKey: "p47", candidateSetId: expect.any(String) });
    const s2 = focused.cases[6]!.packet.context as Record<string, any>;
    expect(s2.selectedComparison.endpoint.priorReceipt).toMatchObject({ priorKey: "p0", candidateSetId: "set:s2:r1" });
    expect(s2.originalBinding.priorReceipt).toMatchObject({ priorKey: "p0", candidateSetId: "set:s2:r0" });
    expect(s2.siblingEndpointBindings[0].members.map((item: { referentHandle: string }) => item.referentHandle)).toEqual(["r0", "r1"]);
    const subjectAssignment = (index: number) =>
      (focused.cases[index]!.packet.context as Record<string, any>).selectedComparison.subjectOccurrence.proposedObject.assignment;
    expect(subjectAssignment(5)).toBe("new");
    expect(subjectAssignment(7)).toBe("unresolved");
    expect(subjectAssignment(6)).toBe("prior");
  });

  it("prepares privately without delegating fetch and will not overwrite", async () => {
    const native = vi.fn(async () => { throw new Error("NETWORK_CALLED"); });
    const previous = globalThis.fetch;
    globalThis.fetch = native as typeof fetch;
    try {
      const out = `.data/jev-audit/reconsideration-prose-focus-test-${randomUUID()}`;
      const prepared = await prepareFocusedCases(out);
      expect(prepared.manifest.traffic).toBe("not_dispatched");
      expect(native).not.toHaveBeenCalled();
      await expect(prepareFocusedCases(out)).rejects.toThrow();
      expect(native).not.toHaveBeenCalled();
    } finally { globalThis.fetch = previous; }
  });
});
