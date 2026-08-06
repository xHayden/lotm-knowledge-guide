import { describe, expect, it } from "vitest";
import { correctEntityKind, matchKindSignals } from "./entity-kind-signals";

describe("correctEntityKind", () => {
  it("overrides any stored kind for lexically unambiguous signals", () => {
    // Nations are places, however the model kinded them.
    expect(correctEntityKind(["Loen Kingdom"], "unknown")).toBe("place");
    expect(correctEntityKind(["Feysac Empire"], "organization")).toBe("place");
    expect(correctEntityKind(["Solomon Empire"], "unknown")).toBe("place");
    expect(correctEntityKind(["Loen language"], "unknown")).toBe("language");
    expect(correctEntityKind(["Sequence 9"], "term")).toBe("sequence");
    expect(correctEntityKind(["five pence"], "unknown")).toBe("currency");
    expect(correctEntityKind(["July"], "unknown")).toBe("measurement");
  });

  it("rescues an unknown kind with a lower-confidence signal", () => {
    expect(correctEntityKind(["notebook"], "unknown")).toBe("document");
  });

  it("does not re-kind a real entity on a lower-confidence signal", () => {
    // "Audrey Hall" — a person — must not become a place via the "hall" surname.
    expect(correctEntityKind(["Audrey", "Audrey Hall"], "person")).toBe(
      "person",
    );
    // A real item keeps its kind despite a weak signal.
    expect(correctEntityKind(["Dresser"], "item")).toBe("item");
  });

  it("leaves an entity with no signal unchanged", () => {
    expect(correctEntityKind(["Sailor"], "unknown")).toBe("unknown");
    expect(correctEntityKind(["Klein Moretti"], "person")).toBe("person");
    // A dynasty is a ruling house, not a document; the name carries no
    // lexical kind signal at all.
    expect(
      matchKindSignals(["Tudor Dynasty"]).some(
        (signal) => signal.ruleId === "document",
      ),
    ).toBe(false);
    expect(correctEntityKind(["Tudor Dynasty"], "unknown")).toBe("unknown");
  });

  it("does not flag a currency surname or food weight", () => {
    // Guarded by the whole-name currency check.
    expect(
      matchKindSignals(["Mrs. Guinea"], "person").some((s) => s.ruleId === "currency"),
    ).toBe(false);
    expect(
      matchKindSignals(["pound of mutton"], "ingredient").some((s) => s.ruleId === "currency"),
    ).toBe(false);
  });
});
