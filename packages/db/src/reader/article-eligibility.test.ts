import { describe, expect, it } from "vitest";
import { classifyArticleVisibility } from "./article-eligibility";

const base = {
  connectionCount: 0,
  wikiPresent: false,
  ledgerTruncated: false,
};

describe("classifyArticleVisibility", () => {
  it("suppresses delete-class common words regardless of incidental degree", () => {
    // A copper penny inserted into a meter a dozen times is still not an article.
    expect(
      classifyArticleVisibility({ ...base, heading: "copper penny", connectionCount: 12 }),
    ).toBe("suppress");
    expect(classifyArticleVisibility({ ...base, heading: "July" })).toBe(
      "suppress",
    );
    expect(
      classifyArticleVisibility({ ...base, heading: "five pence", connectionCount: 1 }),
    ).toBe("suppress");
  });

  it("hides a plural collective regardless of degree", () => {
    // "the couple" is not one individuated entity even with several edges.
    expect(
      classifyArticleVisibility({ ...base, heading: "the couple", connectionCount: 5 }),
    ).toBe("hide");
  });

  it("hides an unconnected two-name conjunction but lets a connection rescue it", () => {
    // Whether "X and Y" is two people or one named thing is a language judgment:
    // an unconnected pair stays hidden, but a genuine edge keeps it — a real
    // single entity named "Steam and Machinery" must never be permanently
    // de-indexed by the mechanical conjunction rule.
    expect(
      classifyArticleVisibility({ ...base, heading: "Klein and Benson" }),
    ).toBe("hide");
    expect(
      classifyArticleVisibility({
        ...base,
        heading: "Steam and Machinery",
        connectionCount: 2,
      }),
    ).toBe("article");
    expect(
      classifyArticleVisibility({
        ...base,
        heading: "Steam and Machinery",
        ledgerTruncated: true,
      }),
    ).toBe("article");
  });

  it("hides an unconnected singular anaphor / incidental ingredient only", () => {
    expect(classifyArticleVisibility({ ...base, heading: "the man" })).toBe(
      "hide",
    );
    expect(
      classifyArticleVisibility({ ...base, heading: "onions", kind: "ingredient" }),
    ).toBe("hide");
    // A connected ingredient (used in a recipe) is a real article.
    expect(
      classifyArticleVisibility({
        ...base,
        heading: "cabbage",
        kind: "ingredient",
        connectionCount: 1,
      }),
    ).toBe("article");
  });

  it("hides a generic descriptive referent (provisional, no proper noun, low degree)", () => {
    expect(
      classifyArticleVisibility({
        ...base,
        heading: "communal bathroom",
        headingNameKind: "provisional",
        kind: "place",
        connectionCount: 2,
      }),
    ).toBe("hide");
    expect(
      classifyArticleVisibility({
        ...base,
        heading: "entire edifice",
        headingNameKind: "provisional",
        kind: "place",
      }),
    ).toBe("hide");
  });

  it("does not touch proper-named or name-kind entities via the generic rule", () => {
    // A proper name that merely defaulted to provisional stays.
    expect(
      classifyArticleVisibility({
        ...base,
        heading: "Sefirah Castle",
        headingNameKind: "provisional",
        kind: "place",
      }),
    ).toBe("article");
    // A proper-cased modern reference tagged 'name' is out of reader-layer scope
    // (handled by the extraction prompt), so it stays.
    expect(
      classifyArticleVisibility({
        ...base,
        heading: "Internet",
        headingNameKind: "name",
        kind: "term",
      }),
    ).toBe("article");
  });

  it("never hides the mysticism domain, even an unnamed low-degree member", () => {
    expect(
      classifyArticleVisibility({
        ...base,
        heading: "paths of the divine",
        headingNameKind: "provisional",
        kind: "pathway",
        connectionCount: 1,
      }),
    ).toBe("article");
    expect(
      classifyArticleVisibility({
        ...base,
        heading: "luck enhancement ritual",
        headingNameKind: "provisional",
        kind: "ritual",
      }),
    ).toBe("article");
  });

  it("keeps real entities as articles", () => {
    expect(
      classifyArticleVisibility({ ...base, heading: "Loen Kingdom", kind: "place" }),
    ).toBe("article");
    expect(
      classifyArticleVisibility({ ...base, heading: "Revolver", kind: "item" }),
    ).toBe("article");
  });

  it("spares even a noise-looking heading on a wiki match", () => {
    expect(
      classifyArticleVisibility({ ...base, heading: "copper penny", wikiPresent: true }),
    ).toBe("article");
  });

  it("does not hide a singular anaphor on an untrustworthy truncated degree", () => {
    expect(
      classifyArticleVisibility({ ...base, heading: "the man", ledgerTruncated: true }),
    ).toBe("article");
  });
});
