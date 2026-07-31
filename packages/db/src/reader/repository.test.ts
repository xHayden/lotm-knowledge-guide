import { describe, expect, it } from "vitest";
import {
  maximumReaderSemanticDistance,
  readerNameMatchBoost,
  readerSearchQueryIsPrivateDesignationOnly,
  readerSearchExcerpt,
} from "./repository";
import {
  readerTitleFallback,
} from "./identity";
import {
  placeLinkNameVariants,
  readerTextContainsName,
  readerTextMentionPattern,
} from "./text";

describe("contextual topic mention matching", () => {
  it("uses whole-token boundaries and escapes regex punctuation", () => {
    const javascriptPattern = (name: string) =>
      new RegExp(
        readerTextMentionPattern(name).replaceAll(
          "[^[:alnum:]]",
          "[^\\p{L}\\p{N}]",
        ),
        "iu",
      );
    const pen = javascriptPattern("pen");
    expect(pen.test("A pen rests beside the notebook.")).toBe(true);
    expect(pen.test("He opened the notebook.")).toBe(false);
    expect(pen.test("A copper penny was inserted.")).toBe(false);

    const title = javascriptPattern("Mr. Franky");
    expect(title.test("Mr. Franky is the landlord.")).toBe(true);
  });

  it("matches visible names without substring collisions", () => {
    expect(
      readerTextContainsName(
        "Klein is in the Loen Kingdom on the Northern Continent.",
        "Loen Kingdom",
      ),
    ).toBe(true);
    expect(readerTextContainsName("A copper penny.", "pen")).toBe(false);
    expect(readerTextContainsName("He opened it.", "pen")).toBe(false);
  });

  it("normalizes typographic apostrophes", () => {
    expect(
      readerTextContainsName(
        "The siblings' father left a watch.",
        "siblings’ father",
      ),
    ).toBe(true);
  });

  it("provides conservative common city-name variants", () => {
    expect(placeLinkNameVariants("City of Tingen")).toEqual([
      "Tingen",
      "Tingen City",
    ]);
    expect(placeLinkNameVariants("Tingen City")).toEqual([
      "Tingen",
      "City of Tingen",
    ]);
    expect(placeLinkNameVariants("Loen Kingdom")).toEqual([]);
  });

  it("gives exact and alias name matches decisive search priority", () => {
    expect(readerNameMatchBoost("Zhou Mingrui", ["Klein Moretti", "Zhou Mingrui"]))
      .toBe(2);
    expect(readerNameMatchBoost("Klein", ["Klein Moretti"])).toBe(0.5);
    expect(readerNameMatchBoost("manager", ["Klein Moretti"])).toBe(0);
  });

  it("blocks a future-only designation without blocking an already-known name", () => {
    expect(
      readerSearchQueryIsPrivateDesignationOnly([4], 3),
    ).toBe(true);
    expect(
      readerSearchQueryIsPrivateDesignationOnly([3, 4], 3),
    ).toBe(false);
    expect(
      readerSearchQueryIsPrivateDesignationOnly([], 3),
    ).toBe(false);
  });

  it("uses concise article prose for search excerpts", () => {
    const excerpt = readerSearchExcerpt(
      "Klein Moretti is a history graduate living in Tingen. He lives with his elder brother and younger sister. He is trying to understand his circumstances.",
      100,
    );
    expect(excerpt).toBe(
      "Klein Moretti is a history graduate living in Tingen.",
    );
    expect(maximumReaderSemanticDistance).toBe(0.6);
  });

  it("renders attested common-noun names as sentence-cased headings", () => {
    expect(readerTitleFallback("ink bottle")).toBe("Ink bottle");
    expect(readerTitleFallback("  brass   revolver ")).toBe(
      "Brass revolver",
    );
    expect(readerTitleFallback("Klein Moretti")).toBe("Klein Moretti");
  });
});
