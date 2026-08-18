import { describe, expect, it } from "vitest";
import {
  answerParagraphs,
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
  it("names what the agent did with what", () => {
    expect(stepLabel("search_guide", "Klein")).toBe("Searched “Klein”");
    expect(stepLabel("read_article", "klein-moretti")).toBe(
      "Read “klein-moretti”",
    );
  });

  it("degrades to the verb when arguments could not be read", () => {
    expect(stepLabel("search_guide", "")).toBe("Searched");
  });
});
