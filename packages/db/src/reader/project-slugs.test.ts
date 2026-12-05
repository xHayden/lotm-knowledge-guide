import { describe, expect, it } from "vitest";
import { designationSlugOrder, slugWeightKey } from "./project-slugs";

const row = (id: string, entityId: string, chapter: number) => ({ id, entityId, chapter });

describe("designationSlugOrder", () => {
  it("lets the entity better attested by the designation's chapter take the bare URL", () => {
    const weights = new Map([[slugWeightKey("a", 3), 5], [slugWeightKey("b", 3), 2]]);
    const rows = [row("1", "b", 3), row("2", "a", 3)];
    expect(rows.sort(designationSlugOrder(weights)).map((r) => r.entityId)).toEqual(["a", "b"]);
  });

  it("is not changed by attestation published after the designation's chapter (no spoiler in URLs)", () => {
    const early = new Map([[slugWeightKey("a", 3), 5], [slugWeightKey("b", 3), 2]]);
    // Later chapters make b far more prominent and give b a later designation.
    const later = new Map([...early, [slugWeightKey("b", 200), 900], [slugWeightKey("a", 200), 6]]);
    const rows = () => [row("1", "b", 3), row("2", "a", 3), row("3", "b", 200)];
    expect(rows().sort(designationSlugOrder(later)).map((r) => r.id))
      .toEqual(rows().filter((r) => r.chapter <= 3).sort(designationSlugOrder(early)).map((r) => r.id).concat("3"));
  });

  it("orders earlier designations first regardless of weight", () => {
    const weights = new Map([[slugWeightKey("a", 4), 100], [slugWeightKey("b", 2), 1]]);
    expect([row("1", "a", 4), row("2", "b", 2)].sort(designationSlugOrder(weights)).map((r) => r.id)).toEqual(["2", "1"]);
  });
});
