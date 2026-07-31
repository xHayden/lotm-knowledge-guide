import { describe, expect, it } from "vitest";
import {
  chapterProjectionState,
  validatedReplacementPublication,
} from "./publication";

describe("replacement publication", () => {
  it("supersedes each distinct prior artifact before publishing its replacement", () => {
    expect(
      validatedReplacementPublication({
        bookId: "book",
        claimKind: "snapshot",
        claimId: "replacement",
        previousClaimIds: ["old-a", "old-b", "old-a", "replacement"],
        publishReasonCode: "VALIDATED",
        supersedeReasonCode: "REPLACED_AT_BOUNDARY",
        ingestionRunId: "run",
      }),
    ).toEqual([
      {
        bookId: "book",
        claimKind: "snapshot",
        claimId: "old-a",
        action: "supersede",
        replacementClaimId: "replacement",
        reasonCode: "REPLACED_AT_BOUNDARY",
        ingestionRunId: "run",
      },
      {
        bookId: "book",
        claimKind: "snapshot",
        claimId: "old-b",
        action: "supersede",
        replacementClaimId: "replacement",
        reasonCode: "REPLACED_AT_BOUNDARY",
        ingestionRunId: "run",
      },
      {
        bookId: "book",
        claimKind: "snapshot",
        claimId: "replacement",
        action: "publish",
        replacementClaimId: null,
        reasonCode: "VALIDATED",
        ingestionRunId: "run",
      },
    ]);
  });
});

describe("chapter projection state", () => {
  it("keeps private progress terminal when optional reader prose is blocked", () => {
    expect(chapterProjectionState(1, 2)).toBe(
      "private_ready_reader_blocked",
    );
    expect(chapterProjectionState(2, 2)).toBe("reader_ready");
  });
});
