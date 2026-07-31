import { describe, expect, it } from "vitest";
import { compilerWriteLockKey } from "./compiler-lock";

describe("compiler writer lock", () => {
  it("uses one stable writer namespace per book", () => {
    expect(compilerWriteLockKey("book-a")).toBe(
      "lotm:compiler-writer:book-a",
    );
    expect(compilerWriteLockKey("book-a")).not.toBe(
      compilerWriteLockKey("book-b"),
    );
  });
});
