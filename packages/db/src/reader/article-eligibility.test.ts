import { describe, expect, it } from "vitest";
import { classifyArticleVisibility } from "./article-eligibility";

const base = {
  connectionCount: 0,
  wikiPresent: false,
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
});

// Run f, Chapter 8: 13 of 189 index articles ("Rome", "Elvish", "Jotun1")
// rendered a heading and nothing else. They are real, named entities, so no
// heading rule hides them; only a count of what the page shows can.
describe("classifyArticleVisibility for a page with nothing to show", () => {
  it("hides a named page whose article shows nothing", () => {
    const rome = { ...base, heading: "Rome", headingNameKind: "name", kind: "place" };
    expect(classifyArticleVisibility({ ...rome, hasPageContent: false })).toBe("hide");
    expect(classifyArticleVisibility({ ...rome, hasPageContent: true })).toBe("article");
    // Not counted (the caller did not ask): the heading rules alone decide.
    expect(classifyArticleVisibility(rome)).toBe("article");
  });

  it("applies to every kind, including the mysticism domain", () => {
    expect(
      classifyArticleVisibility({
        ...base,
        heading: "Sequence 9",
        kind: "sequence",
        hasPageContent: false,
      }),
    ).toBe("hide");
  });

  it("never returns a suppressed page to search", () => {
    expect(
      classifyArticleVisibility({ ...base, heading: "July", hasPageContent: false }),
    ).toBe("suppress");
  });
});
