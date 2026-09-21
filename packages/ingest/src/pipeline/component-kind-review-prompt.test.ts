import { entityKindValues } from "@lotm/db";
import { describe, expect, it } from "vitest";
import {
  componentKindReviewSystemPrompt,
  selectComponentKindReviewPrompt,
} from "./component-kind-review-prompt";

describe("component kind prompt scope", () => {
  it("defaults on only for the accepted potion kind", () => {
    expect(selectComponentKindReviewPrompt({}, "potion")).toContain(
      "A reference to the formula for an established potion",
    );
    expect(selectComponentKindReviewPrompt({}, "potion")).toBe(
      selectComponentKindReviewPrompt({ COMPONENT_KIND_POTION_SCOPE: "1" }, "potion"),
    );
    for (const kind of entityKindValues.filter((value) => value !== "potion")) {
      expect(selectComponentKindReviewPrompt({}, kind)).toBe(componentKindReviewSystemPrompt);
    }
  });

  it("restores every old prompt byte with the flag off", () => {
    for (const kind of entityKindValues) {
      expect(selectComponentKindReviewPrompt({ COMPONENT_KIND_POTION_SCOPE: "0" }, kind))
        .toBe(componentKindReviewSystemPrompt);
    }
  });
});
