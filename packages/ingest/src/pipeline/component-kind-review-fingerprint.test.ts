import { describe, expect, it } from "vitest";
import { componentKindReviewSourceDependencies } from "./component-kind-review";

describe("component kind review compiler closure", () => {
  it("orders every semantic, boundary, and retry dependency", () => {
    expect(
      componentKindReviewSourceDependencies.map((dependency) =>
        dependency.pathname.split("/").at(-1),
      ),
    ).toEqual([
      "component-kind-review.ts",
      "component-kind-review-contracts.ts",
      "component-kind-review-boundary.ts",
      "component-kind-review-prompt.ts",
      "focused-model-operation.ts",
      "focused-evidence-contracts.ts",
      "evidence.ts",
    ]);
  });
});
