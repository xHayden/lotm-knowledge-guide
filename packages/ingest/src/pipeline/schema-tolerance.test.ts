import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  coerceSingleObject,
  isKeyWithinOneEdit,
  tolerantArray,
  withKeyAliases,
} from "./schema-tolerance";

describe("isKeyWithinOneEdit", () => {
  it.each([
    ["rationale", "rationale", true],
    ["rationale", "rationle", true], // deletion (the observed RATIONLE typo, lowered)
    ["rationale", "rationalee", true], // insertion
    ["rationale", "rationalx", true], // substitution
    ["rationale", "ratonle", false], // two edits
    ["gapid", "disposition", false],
    ["ab", "abcd", false], // length gap > 1
  ])("%s ~ %s => %s", (a, b, expected) => {
    expect(isKeyWithinOneEdit(a, b)).toBe(expected);
  });
});

describe("withKeyAliases", () => {
  const schema = withKeyAliases(
    z.object({ gapId: z.string(), rationale: z.string() }),
    ["gapId", "rationale"],
  );

  it("repairs a single mistyped key without an exact key present", () => {
    expect(schema.parse({ gapId: "g1", RATIONLE: "because" })).toEqual({
      gapId: "g1",
      rationale: "because",
    });
  });

  it("never overwrites an exact key that was supplied", () => {
    const parsed = schema.parse({
      gapId: "g1",
      rationale: "real",
      rationalee: "typo-collision",
    });
    expect(parsed.rationale).toBe("real");
  });

  it("leaves an unrelated key alone (parse then fails on the missing field)", () => {
    expect(
      withKeyAliases(z.object({ gapId: z.string() }), ["gapId"]).safeParse({
        totallyDifferent: "x",
      }).success,
    ).toBe(false);
  });
});

describe("coerceSingleObject", () => {
  const schema = coerceSingleObject(z.object({ a: z.number() }));
  it("unwraps a one-element array wrapping an object", () => {
    expect(schema.parse([{ a: 1 }])).toEqual({ a: 1 });
  });
  it("passes a plain object through", () => {
    expect(schema.parse({ a: 2 })).toEqual({ a: 2 });
  });
  it("does not unwrap a multi-element array", () => {
    expect(schema.safeParse([{ a: 1 }, { a: 2 }]).success).toBe(false);
  });
});

describe("tolerantArray", () => {
  const schema = tolerantArray(z.object({ id: z.string() }));

  it("treats a missing/null value as an empty array", () => {
    expect(schema.parse(undefined)).toEqual([]);
    expect(schema.parse(null)).toEqual([]);
  });

  it("wraps a lone object into a single-element array", () => {
    expect(schema.parse({ id: "x" })).toEqual([{ id: "x" }]);
  });

  it("drops an invalid item and keeps the valid ones", () => {
    expect(
      schema.parse([{ id: "a" }, { nope: 1 }, { id: "b" }]),
    ).toEqual([{ id: "a" }, { id: "b" }]);
  });
});
