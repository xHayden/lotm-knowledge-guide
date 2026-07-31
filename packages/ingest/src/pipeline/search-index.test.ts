import { describe, expect, it } from "vitest";
import { claimSearchEndpointIds } from "./search-index";

describe("claim search endpoints", () => {
  it("indexes a two-endpoint claim under both topics", () => {
    expect(claimSearchEndpointIds("klein", "elder-brother")).toEqual([
      "klein",
      "elder-brother",
    ]);
  });

  it("does not duplicate an identity-collapsed self endpoint", () => {
    expect(claimSearchEndpointIds("klein", "klein")).toEqual([
      "klein",
    ]);
  });
});
