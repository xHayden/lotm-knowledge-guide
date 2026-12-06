import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it } from "vitest";
import type { Database } from "../client";
import { designationSlugOrder, projectArtifactSlugs, slugWeightKey } from "./project-slugs";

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

// eb3cb60: the homonym weight is a count as of the designation's own chapter.
// A whole-corpus count let a later chapter decide which same-chapter homonym
// owns the bare URL, so the URL told an early reader which one matters later.
describe("projectArtifactSlugs", () => {
  function recordingDatabase(weights: Array<{ entity_id: string; chapter: number; weight: number }>) {
    const statements: Array<{ sql: string; params: unknown[] }> = [];
    const db = drizzle(async (sql, params) => {
      statements.push({ sql, params });
      if (sql.startsWith("select") && sql.includes('from "knowledge"."entity_names"')) {
        // id, entityId, normalizedName, displayName, chapter
        return { rows: [["name-b", "b", "klein", "Klein", 3], ["name-a", "a", "klein", "Klein", 3], ["name-b2", "b", "klein", "Klein", 200]] };
      }
      if (sql.includes("d.entity_id")) return { rows: weights };
      return { rows: [] };
    }) as unknown as Database;
    (db as unknown as { transaction: unknown }).transaction =
      async (run: (transaction: Database) => Promise<unknown>) => run(db);
    return { db, statements };
  }

  it("counts each homonym's attestation only through the designation's own chapter", async () => {
    const { db, statements } = recordingDatabase([]);
    await projectArtifactSlugs(db, "book-id");
    const weightQuery = statements.find((statement) => statement.sql.includes("d.entity_id"))?.sql ?? "";
    const counts = [...weightQuery.matchAll(/count\(\*\) from knowledge\.(\w+) (\w+)\s+where ([^)]*)\)/g)];
    expect(counts.map(([, table]) => table).sort()).toEqual(["entity_names", "observations"]);
    for (const [, table, alias, where] of counts) {
      expect(where, table).toContain(`${alias}.visible_from_chapter <= d.chapter`);
    }
  });

  it("gives the bare URL to the homonym better attested by that chapter, whatever comes later", async () => {
    const { db, statements } = recordingDatabase([
      { entity_id: "a", chapter: 3, weight: 5 },
      { entity_id: "b", chapter: 3, weight: 2 },
      { entity_id: "b", chapter: 200, weight: 900 },
    ]);
    await projectArtifactSlugs(db, "book-id");
    const insert = statements.find((statement) => statement.sql.startsWith('insert into "reader"."artifact_slugs"'));
    const rows: Array<[unknown, unknown, unknown]> = [];
    for (let index = 0; index < (insert?.params.length ?? 0); index += 3) {
      rows.push([insert!.params[index], insert!.params[index + 1], insert!.params[index + 2]]);
    }
    const slugOf = new Map(rows.map(([, slug, nameId]) => [nameId, slug]));
    expect(slugOf.get("name-a")).toBe("klein");
    expect(slugOf.get("name-b")).toBe("klein-2");
    expect(slugOf.get("name-b2")).toBe("klein-2");
  });
});
