import { describe, expect, it } from "vitest";
import {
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
