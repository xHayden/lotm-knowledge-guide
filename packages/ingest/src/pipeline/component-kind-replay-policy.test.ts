import { describe, expect, it } from "vitest";
import {
  componentKindReplayMatrixIssues,
  parseComponentKindReplayArguments,
  parseComponentKindReplayRuns,
  selectComponentKindReplayCaseKeys,
} from "./component-kind-replay-policy";

describe("component-kind replay policy", () => {
  it("requires at least three cold attempts", () => {
    expect(parseComponentKindReplayRuns(undefined)).toBe(3);
    expect(parseComponentKindReplayRuns("4")).toBe(4);
    for (const invalid of ["0", "2", "3.5", "not-a-number"]) {
      expect(() => parseComponentKindReplayRuns(invalid)).toThrow(
        "COMPONENT_KIND_REPLAY_RUNS_BELOW_MINIMUM",
      );
    }
  });

  it("parses repeatable exact case filters and one pnpm separator", () => {
    expect(parseComponentKindReplayArguments([])).toEqual({
      runs: 3,
      caseKeys: undefined,
    });
    expect(
      parseComponentKindReplayArguments([
        "--",
        "--runs",
        "4",
        "--case",
        "hound-pub-place",
        "--case",
        "bare-anchor-unknown",
      ]),
    ).toEqual({
      runs: 4,
      caseKeys: ["hound-pub-place", "bare-anchor-unknown"],
    });
  });

  it("rejects malformed CLI arguments before model execution", () => {
    expect(() => parseComponentKindReplayArguments(["--case"])).toThrow(
      "COMPONENT_KIND_REPLAY_ARGUMENT_VALUE_MISSING:--case",
    );
    expect(() =>
      parseComponentKindReplayArguments(["--runs", "3", "--runs", "4"]),
    ).toThrow("COMPONENT_KIND_REPLAY_RUNS_DUPLICATE");
    expect(() =>
      parseComponentKindReplayArguments(["--unknown", "value"]),
    ).toThrow("COMPONENT_KIND_REPLAY_ARGUMENT_UNKNOWN:--unknown");
  });

  it("selects known cases once in canonical gate order", () => {
    const availableCaseKeys = [
      "hound-pub-place",
      "forsaken-land-place",
      "bare-anchor-unknown",
    ];
    expect(
      selectComponentKindReplayCaseKeys({
        availableCaseKeys,
        requestedCaseKeys: ["bare-anchor-unknown", "hound-pub-place"],
      }),
    ).toEqual(["hound-pub-place", "bare-anchor-unknown"]);
    expect(() =>
      selectComponentKindReplayCaseKeys({
        availableCaseKeys,
        requestedCaseKeys: ["missing"],
      }),
    ).toThrow("COMPONENT_KIND_REPLAY_CASE_UNKNOWN:missing");
    expect(() =>
      selectComponentKindReplayCaseKeys({
        availableCaseKeys,
        requestedCaseKeys: ["hound-pub-place", "hound-pub-place"],
      }),
    ).toThrow("COMPONENT_KIND_REPLAY_CASE_DUPLICATE:hound-pub-place");
  });

  it("passes only one issue-free result for every requested run and case", () => {
    const complete = ["hound-pub-place", "bare-anchor-unknown"].flatMap(
      (key) =>
        [1, 2, 3].map((run) => ({
          key,
          run,
          issues: [],
        })),
    );
    expect(
      componentKindReplayMatrixIssues({
        keys: ["hound-pub-place", "bare-anchor-unknown"],
        runs: 3,
        attempts: complete,
      }),
    ).toEqual([]);
    expect(
      componentKindReplayMatrixIssues({
        keys: ["hound-pub-place"],
        runs: 3,
        attempts: [
          { key: "hound-pub-place", run: 1, issues: [] },
          { key: "hound-pub-place", run: 2, issues: ["cache hit"] },
          { key: "hound-pub-place", run: 4, issues: [] },
          { key: "unexpected", run: 3, issues: [] },
        ],
      }),
    ).toEqual([
      "hound-pub-place run 2: cache hit",
      "hound-pub-place run 3 completed 0 times",
      "unexpected replay run hound-pub-place run 4",
      "unexpected replay key unexpected",
    ]);
    expect(
      componentKindReplayMatrixIssues({
        keys: ["hound-pub-place"],
        runs: 3,
        attempts: [],
      }),
    ).toEqual(["no replay attempts completed"]);
  });
});
