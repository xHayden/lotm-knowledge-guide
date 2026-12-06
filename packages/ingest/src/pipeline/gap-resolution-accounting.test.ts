import { describe, expect, it } from "vitest";
import { gapResolutionAccounting } from "./extract";

// The recall coverage checkpoint used to record unresolvedGapIds [] and
// rejectedResolutionCount 0 without counting. A provider that ignores the
// format's item count (the Gateway sends json_schema without strict) can return
// an empty gapResolutions list; the checkpoint must then say which gaps went
// unanswered instead of claiming completeness.
describe("gapResolutionAccounting", () => {
  it("is empty for a complete answer in any order", () => {
    expect(gapResolutionAccounting(["g1", "g2", "g3"], ["g3", "g1", "g2"])).toEqual({
      unresolvedGapIds: [],
      rejectedResolutionCount: 0,
    });
  });

  it("names every supplied gap when the answer is empty", () => {
    expect(gapResolutionAccounting(["g1", "g2"], [])).toEqual({
      unresolvedGapIds: ["g1", "g2"],
      rejectedResolutionCount: 0,
    });
  });

  it("counts unknown and repeated ids as rejected, and keeps supplied order for the unresolved", () => {
    expect(gapResolutionAccounting(["g1", "g2", "g3"], ["g2", "gx", "g2"])).toEqual({
      unresolvedGapIds: ["g1", "g3"],
      rejectedResolutionCount: 2,
    });
  });

  it("treats an answer with no supplied gaps as complete", () => {
    expect(gapResolutionAccounting([], [])).toEqual({ unresolvedGapIds: [], rejectedResolutionCount: 0 });
  });
});
