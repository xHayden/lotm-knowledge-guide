import { describe, expect, it } from "vitest";
import { genericSparseTopicSeverity } from "./topic-admission";

describe("generic sparse topic review", () => {
  it("flags an unnamed one-observation referent without making review destructive", () => {
    expect(
      genericSparseTopicSeverity({
        sourceName: "distant archive",
        claimCount: 1,
        claimChapterCount: 1,
        relationshipCount: 0,
      }),
    ).toBe("high");
  });

  it("keeps named, connected, recurring, and substantive topics out of the queue", () => {
    expect(
      genericSparseTopicSeverity({
        sourceName: "Lantern Archive",
        claimCount: 1,
        claimChapterCount: 1,
        relationshipCount: 0,
      }),
    ).toBeNull();
    expect(
      genericSparseTopicSeverity({
        sourceName: "orientation ritual",
        claimCount: 2,
        claimChapterCount: 1,
        relationshipCount: 1,
      }),
    ).toBeNull();
    expect(
      genericSparseTopicSeverity({
        sourceName: "copper token",
        claimCount: 6,
        claimChapterCount: 1,
        relationshipCount: 0,
      }),
    ).toBeNull();
  });

  it("keeps a distinctive but sparse generic item as review rather than rejection", () => {
    expect(
      genericSparseTopicSeverity({
        sourceName: "silver compass",
        claimCount: 2,
        claimChapterCount: 1,
        relationshipCount: 0,
      }),
    ).toBe("review");
  });
});
