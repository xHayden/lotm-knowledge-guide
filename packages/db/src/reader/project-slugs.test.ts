import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it } from "vitest";
import type { Database } from "../client";
import { chapterAttestationWeights, designationSlugOrder, projectArtifactSlugs, slugWeightKey } from "./project-slugs";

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
// Since December 6 the database returns ungated per-(entity, chapter) counts
// and chapterAttestationWeights applies that gate.
describe("chapterAttestationWeights", () => {
  it("counts each homonym's attestation only through the designation's own chapter", () => {
    const counts = [
      { entityId: "a", chapter: 3, count: 5 },
      { entityId: "b", chapter: 3, count: 2 },
      { entityId: "b", chapter: 200, count: 898 },
      // Observations and designations arrive as separate groups.
      { entityId: "b", chapter: 2, count: 1 },
    ];
    const weights = chapterAttestationWeights([row("1", "a", 3), row("2", "b", 3), row("3", "b", 200), row("4", "c", 9), row("5", "b", 1)], counts);
    expect(Object.fromEntries(weights)).toEqual({
      [slugWeightKey("a", 3)]: 5,
      [slugWeightKey("b", 3)]: 3,
      [slugWeightKey("b", 200)]: 901,
      [slugWeightKey("c", 9)]: 0,
      [slugWeightKey("b", 1)]: 0,
    });
  });
});

describe("projectArtifactSlugs", () => {
  function recordingDatabase(
    counts: Array<{ entity_id: string; chapter: number; count: number }>,
    existing: Array<[string, string, string]> = [],
  ) {
    const statements: Array<{ sql: string; params: unknown[] }> = [];
    const db = drizzle(async (sql, params) => {
      statements.push({ sql, params });
      if (sql.startsWith("select") && sql.includes('from "knowledge"."entity_names"')) {
        // id, entityId, normalizedName, displayName, chapter
        return { rows: [["name-b", "b", "klein", "Klein", 3], ["name-a", "a", "klein", "Klein", 3], ["name-b2", "b", "klein", "Klein", 200]] };
      }
      if (sql.includes("knowledge.observations o")) return { rows: counts };
      // id, entityNameId, slug
      if (sql.startsWith('select "id", "entity_name_id", "slug" from "reader"."artifact_slugs"')) return { rows: existing };
      return { rows: [] };
    }) as unknown as Database;
    (db as unknown as { transaction: unknown }).transaction =
      async (run: (transaction: Database) => Promise<unknown>) => run(db);
    return { db, statements };
  }

  function insertedSlugs(statements: Array<{ sql: string; params: unknown[] }>) {
    const rows: Array<[unknown, unknown, unknown]> = [];
    for (const insert of statements.filter((statement) => statement.sql.startsWith('insert into "reader"."artifact_slugs"'))) {
      for (let index = 0; index < insert.params.length; index += 3) {
        rows.push([insert.params[index], insert.params[index + 1], insert.params[index + 2]]);
      }
    }
    return new Map(rows.map(([, slug, nameId]) => [nameId, slug]));
  }

  it("gives the bare URL to the homonym better attested by that chapter, whatever comes later", async () => {
    const { db, statements } = recordingDatabase([
      { entity_id: "a", chapter: 3, count: 5 },
      { entity_id: "b", chapter: 3, count: 2 },
      { entity_id: "b", chapter: 200, count: 898 },
    ]);
    await projectArtifactSlugs(db, "book-id");
    const slugOf = insertedSlugs(statements);
    expect(slugOf.get("name-a")).toBe("klein");
    expect(slugOf.get("name-b")).toBe("klein-2");
    expect(slugOf.get("name-b2")).toBe("klein-2");
  });

  it("rewrites only the rows whose URL changed", async () => {
    const { db, statements } = recordingDatabase(
      [{ entity_id: "a", chapter: 3, count: 5 }, { entity_id: "b", chapter: 3, count: 2 }],
      [["row-a", "name-a", "klein"], ["row-b", "name-b", "klein"], ["row-b2", "name-b2", "klein-2"]],
    );
    const result = await projectArtifactSlugs(db, "book-id");
    const deletes = statements.filter((statement) => statement.sql.startsWith('delete from "reader"."artifact_slugs"'));
    expect(deletes.flatMap((statement) => statement.params)).toEqual(["row-b"]);
    expect([...insertedSlugs(statements)]).toEqual([["name-b", "klein-2"]]);
    expect([result.rowsDeleted, result.rowsInserted]).toEqual([1, 1]);
  });
});
