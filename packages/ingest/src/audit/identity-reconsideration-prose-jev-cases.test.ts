import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { JEV_MAX_REQUEST_BYTES, jevRequestBytes } from "./jev";
import { buildProseCases, buildProsePacket, prepareProseCases } from "./identity-reconsideration-prose-jev-cases";
import { makeCases } from "./identity-reconsideration-gateway-replay";

const runDirectory = fileURLToPath(new URL("../../../../.data/identity-reconsideration-20261001/row-feedback-gateway-replay/e6bb22f0-ad28-43c2-bcbf-c0f7f4ef36f4/runs/c5068670-26bc-4c46-97a5-7dbcf2e875fa/", import.meta.url));
const privateAvailable = existsSync(`${runDirectory}ch19-r32-row_coordinates-0.json`);

describe("public prose exporter guards", () => {
  it("rejects an unrelated run before inspecting private source or dispatching", () => {
    const replay = { id: "one" } as Parameters<typeof buildProsePacket>[0];
    const run = { caseId: "other", outcome: "completed" } as Parameters<typeof buildProsePacket>[1];
    expect(() => buildProsePacket(replay, run, ["unused", "0".repeat(64), "r0:0", 0]))
      .toThrow("PROSE_JEV_RUN_CASE_OR_OUTCOME");
  });
});

describe.skipIf(!privateAvailable)("private reconsideration prose Jev cases (coverage gap if archive absent)", () => {
  it("uses nine blinded packets, shared neutral questions, full source, exact bindings, and no labels", async () => {
    const built = await buildProseCases();
    expect(built.cases).toHaveLength(9);
    const questions = built.cases[0]!.packet.evaluationQuestions;
    for (const [index, { packet, expected }] of built.cases.entries()) {
      expect(expected).toEqual({});
      expect(packet.id).toMatch(/^j-[a-f0-9]{16}$/);
      expect(packet.focus).not.toMatch(/control|error|bad|correct/i);
      expect(packet.evaluationQuestions).toEqual(questions);
      expect(jevRequestBytes(packet)).toBeLessThanOrEqual(JEV_MAX_REQUEST_BYTES);
      expect(packet.context.sourceBlocks).toHaveLength(built.lineage[index]!.caseId === "ch19-r32" ? 62 : 2);
      const target = packet.context.target as Record<string, any>;
      expect(target.originalBinding.candidateHandle).toBeTruthy();
      expect(target.rowAction.replacements[target.selectedReplacementIndex]).toBeTruthy();
      expect(target.subject.evidenceQuote).toBeTruthy();
    }
    const real = built.cases.filter((_, index) => built.lineage[index]!.caseId === "ch19-r32");
    expect(real).toHaveLength(3);
    expect(real[0]!.packet.context.target).toMatchObject({
      originalBinding: { referentHandles: ["r11", "r29"] },
      originalPriorReceipt: { priorKey: "p47" },
      selectedReplacementIndex: 0,
    });
    const realControl = real[2]!.packet.context.target as Record<string, any>;
    expect(realControl.rowAction.rowId).toBe("r31:2");
    expect(realControl.selectedEndpointMembers.map((item: { referentHandle: string }) => item.referentHandle)).toEqual(["r11"]);
  });

  it("fails closed on tampered case identity, row, and replacement", async () => {
    const dataset = await makeCases("chapter_evidence");
    const replay = dataset.cases.find((candidate) => candidate.id === "s1")!;
    const filename = "s1-row_coordinates-0.json";
    const hash = "1f3fb96c28596488f98370bcbac280e78a54e131bfdc70852f7a33db6244e36b";
    const run = JSON.parse(await readFile(`${runDirectory}${filename}`, "utf8"));
    const spec = [filename, hash, "r1:0", 0] as const;
    expect(() => buildProsePacket(replay, { ...run, caseId: "s2" }, spec)).toThrow("PROSE_JEV_RUN_CASE_OR_OUTCOME");
    expect(() => buildProsePacket(replay, run, [filename, hash, "r77:0", 0] as const)).toThrow("PROSE_JEV_ROW_OR_ACTION_MISSING");
    expect(() => buildProsePacket(replay, run, [filename, hash, "r1:0", 99] as const)).toThrow("PROSE_JEV_REPLACEMENT_MISSING");
  });

  it("preparation never delegates fetch and requires a new private output", async () => {
    const delegate = vi.fn(async () => { throw new Error("NATIVE_NETWORK_CALLED"); });
    const previous = globalThis.fetch;
    globalThis.fetch = delegate as typeof fetch;
    try {
      const out = `.data/jev-audit/reconsideration-prose-test-${randomUUID()}`;
      const prepared = await prepareProseCases(out);
      expect(prepared.manifest.traffic).toBe("not_dispatched");
      expect(delegate).not.toHaveBeenCalled();
      await expect(prepareProseCases(out)).rejects.toThrow();
      expect(delegate).not.toHaveBeenCalled();
    } finally { globalThis.fetch = previous; }
  });
});
