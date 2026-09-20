import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { IngestionConfig } from "../config";
import type { ExtractionOutput } from "./contracts";
import { buildEntityResolutionModelInput, type ModelCandidateCard } from "./identity-resolution";

function build(
  kind: ExtractionOutput["entities"][number]["kind"] = "item",
  flags: Partial<IngestionConfig> = {},
  cards?: ModelCandidateCard[],
) {
  return buildEntityResolutionModelInput({
    config: flags as IngestionConfig,
    chapter: 8,
    referent: {
      entity: {
        candidateId: "entity:lantern", ref: "new:lantern", kind,
        preferredName: "lantern", blockId: "b1", evidenceQuote: "Mara lifted her lantern.",
      },
      context: "Mara lifted her lantern.",
      cards: cards ?? [{
        candidateHandle: "candidate:0", source: "prior_chapter", name: "lantern",
        nameKind: "provisional", matchedDesignation: "lantern", kind: "item",
        firstKnownChapter: 2, claimCount: 1, claimChapters: "2", exactMatch: true,
        lexicalMatch: true, nameContainment: false, sameEvidence: false,
        semanticDistance: null, excerpt: "Oren bought a lantern.",
      }],
    },
  });
}

describe("resolver item comparison request", () => {
  it("keeps original enum order even when display cards are sorted", () => {
    const card: ModelCandidateCard = {
      candidateHandle: "current:0", source: "current_chapter", name: "other item",
      nameKind: "provisional", matchedDesignation: null, kind: "item",
      firstKnownChapter: 8, exactMatch: false, lexicalMatch: false,
      nameContainment: false, sameEvidence: false, semanticDistance: null,
      excerpt: "A second item.", knownDesignations: ["other item"],
    };
    const built = build("item", {}, [card, {
      ...card, candidateHandle: "current:1", name: "lantern", exactMatch: true,
      lexicalMatch: true, knownDesignations: ["lantern"],
    }]);
    expect(built.request.referent.candidates.map((card) => card.candidateHandle)).toEqual(["current:1", "current:0"]);
    const schema = z.toJSONSchema(built.outputSchema);
    expect(schema.properties!.candidateHandle).toEqual({
      anyOf: [{ type: "string", enum: ["current:0", "current:1"] }, { type: "null" }],
    });
  });

  it("requires comparison before the decision while keeping exact candidate enums", () => {
    const built = build();
    const schema = z.toJSONSchema(built.outputSchema);
    expect(Object.keys(schema.properties!)).toEqual([
      "currentReferent", "candidateComparison", "decision", "candidateHandle", "designationKind",
    ]);
    const decision = { decision: "existing", candidateHandle: "candidate:0", designationKind: "provisional" };
    expect(built.outputSchema.safeParse(decision).success).toBe(false);
    const complete = { currentReferent: "Mara's lantern", candidateComparison: "A different owner's lantern.", ...decision };
    // Code validates protocol only, even when the prose disagrees with the choice.
    expect(built.outputSchema.safeParse(complete).success).toBe(true);
    expect(built.outputSchema.safeParse({ ...complete, candidateHandle: "candidate:99" }).success).toBe(false);
    expect(built.systemPrompt).toContain("do not invent a transfer");
  });

  it("aligns every demonstration and preserves source/candidate content", () => {
    const built = build("item", { RESOLVER_ITEM_SOURCE_EVIDENCE: "0" });
    const old = build("item", { RESOLVER_ITEM_CONTINUITY: "0" });
    expect(built.request).toEqual(old.request);
    expect(built.tools).toEqual(old.tools);
    expect(built.systemPrompt).toContain('{"currentReferent":"The source-local referent."');
    for (const [index, message] of built.messages.entries()) {
      if (message.role !== "assistant") continue;
      const answer = JSON.parse(message.content);
      expect(Object.keys(answer)).toEqual([
        "currentReferent", "candidateComparison", "decision", "candidateHandle", "designationKind",
      ]);
      const { currentReferent: _current, candidateComparison: _comparison, ...choice } = answer;
      expect(choice).toEqual(JSON.parse(old.messages[index]!.content));
    }
    expect(old.outputSchema.safeParse({ decision: "new", candidateHandle: null, designationKind: null }).success).toBe(true);
  });

  it.each(["person", "organization", "term", "document", "unknown"] as const)(
    "leaves %s requests byte-identical with either flag arm", (kind) => {
      const active = build(kind);
      const old = build(kind, { RESOLVER_ITEM_CONTINUITY: "0" });
      expect(JSON.stringify(active.messages)).toBe(JSON.stringify(old.messages));
      expect(JSON.stringify(z.toJSONSchema(active.outputSchema))).toBe(JSON.stringify(z.toJSONSchema(old.outputSchema)));
      const sourceArmOff = build(kind, { RESOLVER_ITEM_SOURCE_EVIDENCE: "0" });
      expect(JSON.stringify(active.messages)).toBe(JSON.stringify(sourceArmOff.messages));
      expect(JSON.stringify(z.toJSONSchema(active.outputSchema))).toBe(JSON.stringify(z.toJSONSchema(sourceArmOff.outputSchema)));
    },
  );

  it("quotes each demonstration's exact target source without changing live evidence, candidates or tools", () => {
    const active = build();
    const old = build("item", { RESOLVER_ITEM_SOURCE_EVIDENCE: "0" });
    expect(active.request).toEqual(old.request);
    expect(active.tools).toEqual(old.tools);
    expect(active.messages).toHaveLength(old.messages.length);
    expect(active.messages.at(-1)).toEqual(old.messages.at(-1));
    expect(active.systemPrompt).toContain("Exact current-source evidence");
    expect(old.systemPrompt).toContain("The source-local referent.");
    for (const [i, message] of active.messages.entries()) {
      if (message.role !== "assistant") continue;
      const user = JSON.parse(active.messages[i - 1]!.content as string);
      const answer = JSON.parse(message.content as string);
      const target = user.sourceBlocks.find((b: { blockId: string }) => b.blockId === user.referent.blockId);
      expect(answer.currentReferent).toBe(target.passages.join("\n\n"));
      expect(answer.currentReferent.length).toBeGreaterThan(0);
      const prior = JSON.parse(old.messages[i]!.content as string);
      expect({ ...answer, currentReferent: prior.currentReferent }).toEqual(prior);
    }
    // Evidence-first text is a model aid, never a deterministic identity rule.
    expect(active.outputSchema.safeParse({ currentReferent: "Different holder", candidateComparison: "Distinct items", decision: "existing", candidateHandle: "candidate:0", designationKind: "provisional" }).success).toBe(true);
  });
});
