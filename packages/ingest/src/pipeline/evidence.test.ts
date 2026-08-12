import { describe, expect, it } from "vitest";
import {
  firstOccurrenceUniqueQuote,
  hasUniqueExactEvidence,
  locateExactEvidenceSpan,
} from "./evidence";

describe("exact evidence location", () => {
  it("stores Unicode code-point offsets rather than UTF-16 offsets", () => {
    expect(
      locateExactEvidenceSpan(
        {
          text: "🔮 Klein found the notebook.",
          startCodePoint: 40,
        },
        "Klein found",
      ),
    ).toEqual({
      startCodePoint: 42,
      endCodePoint: 53,
    });
  });

  it("rejects absent and repeated quotations", () => {
    expect(hasUniqueExactEvidence("one clue, one clue", "one clue")).toBe(
      false,
    );
    expect(hasUniqueExactEvidence("one clue", "another clue")).toBe(false);
    expect(hasUniqueExactEvidence("one clue", "one clue")).toBe(true);
  });
});

describe("first-occurrence quote disambiguation", () => {
  it("returns an already-unique quote unchanged and null for an absent one", () => {
    expect(firstOccurrenceUniqueQuote("one clue", "one clue")).toBe(
      "one clue",
    );
    expect(firstOccurrenceUniqueQuote("one clue", "another clue")).toBe(
      null,
    );
    expect(firstOccurrenceUniqueQuote("one clue", "")).toBe(null);
  });

  it("expands an ambiguous quote forward from its FIRST occurrence until unique", () => {
    const source = "one clue here, one clue there";
    const expanded = firstOccurrenceUniqueQuote(source, "one clue");
    expect(expanded).toBe("one clue h");
    expect(hasUniqueExactEvidence(source, expanded!)).toBe(true);
    expect(source.indexOf(expanded!)).toBe(0);
  });

  it("selects the first occurrence even when it starts mid-source", () => {
    const source = "That day, Melissa cooked while Melissa spoke and read.";
    const expanded = firstOccurrenceUniqueQuote(source, "Melissa");
    expect(expanded).toBe("Melissa c");
    expect(source.indexOf(expanded!)).toBe(source.indexOf("Melissa"));
  });

  it("advances by code points, never splitting a surrogate pair", () => {
    const source = "clue 🔮 first, clue 🀄 second";
    const expanded = firstOccurrenceUniqueQuote(source, "clue ");
    expect(expanded).toBe("clue 🔮");
    expect(hasUniqueExactEvidence(source, expanded!)).toBe(true);
  });
});
