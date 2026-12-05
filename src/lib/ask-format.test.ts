import { describe, expect, it } from "vitest";
import {
  answerParagraphs,
  scopedStepDetail,
  stepLabel,
  traceSummary,
  type AnswerSource,
} from "./ask-format";

const source = (name: string, chapter: number | null = 1): AnswerSource => ({
  name,
  chapter,
  href: `/${name.toLowerCase().replace(/\s+/gu, "-")}`,
});

const text = (segments: ReturnType<typeof answerParagraphs>[number]) =>
  segments
    .map((segment) => (segment.kind === "text" ? segment.value : `[${segment.index}]`))
    .join("");

describe("answerParagraphs", () => {
  it("splits an answer into paragraphs on blank lines", () => {
    const paragraphs = answerParagraphs("One.\n\nTwo.", []);
    expect(paragraphs).toHaveLength(2);
    expect(text(paragraphs[0]!)).toBe("One.");
  });

  it("turns a marker into a citation bound to its source", () => {
    const [paragraph] = answerParagraphs("He woke.[1]", [source("Klein")]);
    const cite = paragraph!.find((segment) => segment.kind === "cite");
    expect(cite).toMatchObject({ index: 1 });
    expect(cite?.kind === "cite" && cite.source.name).toBe("Klein");
  });

  /**
   * The model is inconsistent about the space before a marker, and a citation
   * has to sit against the word it supports the way it does in the articles.
   */
  it("closes the gap the model leaves before a marker", () => {
    const [paragraph] = answerParagraphs("He woke. [1]", [source("Klein")]);
    expect(paragraph![0]).toEqual({ kind: "text", value: "He woke." });
  });

  /**
   * A marker with no matching source would otherwise become a mark pointing at
   * nothing. It stays literal text, spacing included.
   */
  it("leaves an unmatched marker as written", () => {
    const [paragraph] = answerParagraphs("He woke. [7]", [source("Klein")]);
    expect(text(paragraph!)).toBe("He woke. [7]");
    expect(paragraph!.every((segment) => segment.kind === "text")).toBe(true);
  });

  it("keeps repeated citations of one source", () => {
    const [paragraph] = answerParagraphs("A[1] and B[1].", [source("Klein")]);
    expect(paragraph!.filter((segment) => segment.kind === "cite")).toHaveLength(
      2,
    );
  });

  it("drops empty paragraphs rather than rendering blank ones", () => {
    expect(answerParagraphs("One.\n\n\n\n   \n\nTwo.", [])).toHaveLength(2);
  });

  it("returns nothing for an empty answer", () => {
    expect(answerParagraphs("", [])).toEqual([]);
  });
});

describe("traceSummary", () => {
  it("counts lookups, singular and plural", () => {
    expect(traceSummary(1, 2.04)).toBe("1 lookup in 2.0s");
    expect(traceSummary(3, 7.25)).toBe("3 lookups in 7.3s");
  });

  it("reports an answer that needed no lookups", () => {
    expect(traceSummary(0, 1.2)).toBe("Answered in 1.2s");
  });

  it("omits elapsed time for a stored transcript, which has none", () => {
    expect(traceSummary(2)).toBe("2 lookups");
  });
});

describe("stepLabel", () => {
  it("names what the reader's scope returned", () => {
    expect(stepLabel("search_guide", "Klein Moretti, Melissa")).toBe("Found Klein Moretti, Melissa");
    expect(stepLabel("read_article", "Klein Moretti")).toBe("Read Klein Moretti");
    expect(stepLabel("read_chapter_recap", "the Chapter 5 recap")).toBe("Read the Chapter 5 recap");
  });

  it("degrades to the verb when nothing was found", () => {
    expect(stepLabel("search_guide", "")).toBe("Searched");
    expect(stepLabel("read_article", "")).toBe("Read");
  });

  // Steps stored before the fix carry the model's raw query or guessed slug,
  // which can name later-book material the model remembers.
  it("never shows the detail of a step not taken from the reader's scope", () => {
    expect(stepLabel("search_guide", "a later alias", false)).toBe("Searched");
    expect(stepLabel("read_article", "a-guessed-slug", false)).toBe("Read");
  });
});

describe("scopedStepDetail", () => {
  it("copies only names and chapters from a tool result", () => {
    expect(scopedStepDetail("search_guide", { results: [{ name: "A" }, { name: "B" }, { name: "C" }, { name: "D" }] }))
      .toBe("A, B, C, …");
    expect(scopedStepDetail("search_guide", { results: [] })).toBe("");
    expect(scopedStepDetail("read_article", { found: true, name: "Melissa", slug: "melissa" })).toBe("Melissa");
    expect(scopedStepDetail("read_article", { found: false, note: "No such article" })).toBe("");
    expect(scopedStepDetail("read_chapter_recap", { available: true, chapter: 5 })).toBe("the Chapter 5 recap");
    expect(scopedStepDetail("read_chapter_recap", { available: false, note: "x" })).toBe("");
  });

  it("has no access to the model's arguments: a failed call shows nothing", () => {
    expect(scopedStepDetail("search_guide", undefined)).toBe("");
  });
});
