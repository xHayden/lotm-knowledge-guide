import { describe, expect, it } from "vitest";
import { compareChapterEvidenceArms } from "./identity-reconsideration-gateway-replay";

const oldClause = "Identity means the same referent in this occurrence.";
const newClause = "Identity means the same referent, judged for each occurrence using all supplied or inspected source through this chapter, including later source that identifies an earlier occurrence.";
const oldBody = () => JSON.stringify({
  model: "openai/gpt-6-luna", temperature: 0, reasoning: { effort: "none" },
  providerOptions: { gateway: { disallowPromptTraining: true } }, stream: false,
  messages: [
    { role: "system", content: `Chapter identity owner. ${oldClause}\nFINAL RESPONSE CONTRACT:\n{}` },
    { role: "user", content: JSON.stringify({ chapter: 19, revisableRows: [{ rowId: "r0:0" }] }) },
  ], tools: [{ type: "function", function: { name: "inspect_chapter_source", parameters: {} } }],
});

describe("chapter-evidence replay first-wire comparator", () => {
  it("accepts exactly the one frozen identity clause change", () => {
    const old = oldBody();
    const newer = old.replace(oldClause, newClause);
    expect(compareChapterEvidenceArms(old, newer)).toEqual(expect.objectContaining({
      onlyIdentityClauseChanged: true,
      oldBodyHash: expect.any(String), newBodyHash: expect.any(String),
    }));
  });

  it("rejects changed packet, schema, tools, transport, and extra prompt edits", () => {
    const old = oldBody();
    const changed = old.replace(oldClause, newClause);
    for (const bad of [
      changed.replace("r0:0", "r0:1"),
      changed.replace("CONTRACT", "FORMAT"),
      changed.replace("inspect_chapter_source", "inspect_prior_target"),
      changed.replace('"temperature":0', '"temperature":1'),
      changed.replace("Chapter identity owner.", "Different owner."),
    ]) expect(() => compareChapterEvidenceArms(old, bad)).toThrow();
  });
});
