import { describe, expect, it } from "vitest";
import type { SourceBlock } from "../epub/contracts";
import {
  inventoryExplicitDesignationCandidates,
  inventoryTypedDesignationCandidates,
} from "./designations";

function block(text: string): SourceBlock {
  return {
    id: "block-1",
    order: 0,
    kind: "paragraph",
    text,
    startCodePoint: 100,
    endCodePoint: 100 + [...text].length,
  };
}

describe("explicit designation census", () => {
  it("recovers a long explicitly titled document with exact offsets", () => {
    const prefix = "Mara found a thread-bound ";
    const designation = "Field Manual of Lantern Orientation";
    const [candidate] = inventoryExplicitDesignationCandidates([
      block(`${prefix}book titled ‘${designation}’ at the market.`),
    ]);

    expect(candidate).toMatchObject({
      blockId: "block-1",
      originChapter: null,
      designation,
      kind: "document",
      kindNoun: "book",
      cue: "titled",
      evidenceQuote:
        `book titled ‘${designation}’`,
      startCodePoint: 100 + [...`${prefix}book titled ‘`].length,
      endCodePoint:
        100 + [...`${prefix}book titled ‘${designation}`].length,
    });
  });

  it("supports bounded typed designation cues", () => {
    const candidates = inventoryExplicitDesignationCandidates([
      block(
        'They performed a ritual called "Lantern Orientation" using a technique named “Still Flame”.',
      ),
    ]);

    expect(
      candidates.map(({ designation, kind, cue }) => ({
        designation,
        kind,
        cue,
      })),
    ).toEqual([
      {
        designation: "Lantern Orientation",
        kind: "ritual",
        cue: "called",
      },
      {
        designation: "Still Flame",
        kind: "ability",
        cue: "named",
      },
    ]);
  });

  it("does not promote dialogue, generic nouns, or unquoted guesses", () => {
    expect(
      inventoryExplicitDesignationCandidates([
        block(
          '“Call me Oren,” he said beside a cathedral and a book named Field Notes.',
        ),
      ]),
    ).toEqual([]);
  });

  it("recovers a proper polity designation without its possessive suffix", () => {
    const prefix = "Oren overthrew the ";
    const [candidate] = inventoryTypedDesignationCandidates([
      block(
        `${prefix}Kingdom of Orvale’s royal rule and founded the Republic of Orvale.`,
      ),
    ]).filter(
      (item) =>
        item.detector === "proper_kind_suffix" &&
        item.designation === "Kingdom of Orvale",
    );

    // Prefix-form polity names are deliberately not in the first narrow
    // suffix grammar; this prevents the census from pretending broad NER is
    // deterministic.
    expect(candidate).toBeUndefined();

    const suffixCandidate = inventoryTypedDesignationCandidates([
      block(`${prefix}Orvale Kingdom’s royal rule.`),
    ]).find((item) => item.detector === "proper_kind_suffix");
    expect(suffixCandidate).toMatchObject({
      designation: "Orvale Kingdom",
      kind: "organization",
      kindNoun: "kingdom",
      cue: null,
      evidenceQuote: "Orvale Kingdom",
      startCodePoint: 100 + [...prefix].length,
      endCodePoint:
        100 + [...`${prefix}Orvale Kingdom`].length,
    });
  });

  it("removes sentence frames and a preceding possessive referent", () => {
    const candidates = inventoryTypedDesignationCandidates([
      block(
        "Regarding the Orvale Kingdom, trade changed. A citizen of the Northern Continent’s Loen Kingdom arrived.",
      ),
    ]).filter((item) => item.detector === "proper_kind_suffix");

    expect(
      candidates.map((candidate) => candidate.designation),
    ).toEqual(["Orvale Kingdom", "Loen Kingdom"]);
    expect(
      candidates.map((candidate) => candidate.evidenceQuote),
    ).toEqual(["Orvale Kingdom", "Loen Kingdom"]);
  });
});
