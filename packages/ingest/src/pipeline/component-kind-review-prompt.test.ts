import { entityKindValues } from "@lotm/db";
import { describe, expect, it } from "vitest";
import {
  componentKindReviewSystemPrompt,
  selectComponentKindReviewPrompt,
} from "./component-kind-review-prompt";

describe("component kind prompt scope", () => {
  it("clarifies accepted-member scope only when final meanings are present and enabled", () => {
    const oldOpening = "Review only the object kind of this accepted identity component. Its identity,\nmember designations, and root are immutable.";
    const newOpening = "Review only the object kind of this accepted identity component. The accepted partition already establishes that its listed members denote one object. Do not re-review their co-reference. Determine that object's kind from the supplied source blocks for any accepted member. Its member designations and root are immutable.";
    const enabled = selectComponentKindReviewPrompt({}, "person", true);
    expect(enabled).toContain(newOpening);
    expect(enabled.replace(newOpening, oldOpening)).toBe(componentKindReviewSystemPrompt);
    expect(selectComponentKindReviewPrompt({}, "person", false)).toBe(componentKindReviewSystemPrompt);
    expect(selectComponentKindReviewPrompt({ COMPONENT_KIND_ACCEPTED_MEANING: "0" }, "person", true))
      .toBe(componentKindReviewSystemPrompt);
    const potion = selectComponentKindReviewPrompt({}, "potion", true);
    expect(potion).toContain(newOpening);
    expect(potion).toContain("A reference to the formula for an established potion");
  });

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
