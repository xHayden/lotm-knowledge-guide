/**
 * Spoiler invariants for reader projections that are computed over the whole
 * corpus but shown at a reader chapter: what a reader at Chapter N sees must
 * not change when chapters after N are added. Each property compares a
 * projection over a generated corpus with the same projection over the corpus
 * truncated to Chapters <= N.
 *
 * No live database: a pg-proxy fake answers each query from the generated
 * corpus and applies only the chapter gate the query's own SQL states, so a
 * dropped or mis-bound gate shows up as a truncation difference. These pass
 * today; they guard channels verified against runs e and f (Chapters 1-8) by a
 * full-corpus vs truncated-corpus differential.
 */
import fc from "fast-check";
import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it } from "vitest";
import type { Database } from "../client";
import { projectArtifactSlugs } from "./project-slugs";
import { getVisibleReaderEdgeEndpointCounts } from "./repository";
import { createReaderScope } from "./scope";

const MAX_CHAPTER = 8;
const chapter = fc.integer({ min: 1, max: MAX_CHAPTER });

// ---------------------------------------------------------------------------
// Public URLs (reader.artifact_slugs)
// ---------------------------------------------------------------------------

type Designation = { id: string; entity: number; name: number; chapter: number };
type SlugCorpus = { designations: Designation[]; observations: Array<{ entity: number; chapter: number }> };

// A tiny name pool forces homonyms across entities, the case that ladders.
const NAMES = ["Klein", "Klein Moretti", "revolver", "Melissa", "About"];

const slugCorpus = fc.integer({ min: 1, max: 5 }).chain((entityCount) => {
  const entity = fc.nat(entityCount - 1);
  return fc.record({
    designations: fc
      .array(fc.record({ entity, name: fc.nat(NAMES.length - 1), chapter }), { minLength: 1, maxLength: 14 })
      .map((rows) => rows.map((row, index) => ({ ...row, id: `name-${String(index).padStart(2, "0")}` }))),
    observations: fc.array(fc.record({ entity, chapter }), { maxLength: 20 }),
  });
});

function truncateSlugCorpus(world: SlugCorpus, through: number): SlugCorpus {
  return {
    designations: world.designations.filter((row) => row.chapter <= through),
    observations: world.observations.filter((row) => row.chapter <= through),
  };
}

/** Fake answering projectArtifactSlugs' three statements; returns the projected slug per designation id. */
async function projectSlugs(world: SlugCorpus) {
  const projected = new Map<string, string>();
  const db = drizzle(async (sql, params, method) => {
    if (sql.startsWith('select "id", "entity_id", "normalized_name", "display_name", "visible_from_chapter" from "knowledge"."entity_names"')) {
      return {
        rows: world.designations.map((row) => [
          row.id, `entity-${row.entity}`, NAMES[row.name]!.toLowerCase(), NAMES[row.name]!, row.chapter,
        ]),
      };
    }
    if (sql.includes("knowledge.observations o")) {
      // The weight of (entity, designation chapter). Gated as-of the
      // designation's chapter only when the SQL says so for both counts.
      const gated = (sql.match(/visible_from_chapter <= d\.chapter/g) ?? []).length >= 2;
      const keys = new Map<string, { entity: number; chapter: number }>();
      for (const row of world.designations) keys.set(`${row.entity}@${row.chapter}`, row);
      return {
        rows: [...keys.values()].map(({ entity, chapter: at }) => ({
          entity_id: `entity-${entity}`,
          chapter: at,
          weight:
            world.observations.filter((row) => row.entity === entity && (!gated || row.chapter <= at)).length +
            world.designations.filter((row) => row.entity === entity && (!gated || row.chapter <= at)).length,
        })),
      };
    }
    if (sql.startsWith('delete from "reader"."artifact_slugs"')) return { rows: [] };
    if (sql.startsWith('insert into "reader"."artifact_slugs"')) {
      // values (default, $book, $slug, $entityNameId, default, default), ...
      for (let index = 0; index < params.length; index += 3) {
        projected.set(String(params[index + 2]), String(params[index + 1]));
      }
      return { rows: [] };
    }
    throw new Error(`unexpected slug projection statement (${method}): ${sql}`);
  }) as unknown as Database;
  // pg-proxy has no transactions; the projection's one transaction runs inline.
  Object.assign(db, { transaction: (run: (tx: Database) => Promise<unknown>) => run(db) });
  await projectArtifactSlugs(db, "book-id");
  return projected;
}

describe("public URL projection", () => {
  it("gives every designation visible at Chapter N the same URL whether or not later chapters exist", async () => {
    await fc.assert(fc.asyncProperty(slugCorpus, chapter, async (world, through) => {
      const full = await projectSlugs(world);
      const truncated = await projectSlugs(truncateSlugCorpus(world, through));
      for (const designation of world.designations.filter((row) => row.chapter <= through)) {
        expect(full.get(designation.id)).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
        expect(full.get(designation.id)).toBe(truncated.get(designation.id));
      }
    }), { numRuns: 300 });
  });

  it("gives one URL per (entity, name) and never one URL to two entities", async () => {
    await fc.assert(fc.asyncProperty(slugCorpus, async (world) => {
      const projected = await projectSlugs(world);
      expect(projected.size).toBe(world.designations.length);
      const ownerBySlug = new Map<string, string>();
      for (const row of world.designations) {
        const slug = projected.get(row.id)!;
        const owner = `${row.entity}:${row.name}`;
        expect(ownerBySlug.get(slug) ?? owner).toBe(owner);
        ownerBySlug.set(slug, owner);
      }
    }), { numRuns: 200 });
  });
});

// ---------------------------------------------------------------------------
// Degree (importance and index visibility)
// ---------------------------------------------------------------------------

type Edge = { subject: number; object: number; chapter: number; structured: boolean };

const edgeCorpus = fc.array(
  fc.record({ subject: fc.nat(5), object: fc.nat(5), chapter, structured: fc.boolean() }),
  { maxLength: 30 },
);

/** Fake answering the two grouped count queries, gated by the bound chapter parameter when the SQL gates. */
function edgeDatabase(edges: readonly Edge[]) {
  return drizzle(async (sql, params) => {
    const structured = sql.includes('from "knowledge"."structured_observations"');
    if (!structured && !sql.includes('from "knowledge"."relationship_observations"')) {
      throw new Error(`unexpected edge query: ${sql}`);
    }
    // Locate the parameter bound to "visible_from_chapter" <= $k, if any.
    const bound = sql.match(/"visible_from_chapter" <= \$(\d+)/);
    const through = bound ? Number(params[Number(bound[1]) - 1]) : Number.POSITIVE_INFINITY;
    const counts = new Map<string, { subject: number; object: number; count: number }>();
    for (const edge of edges) {
      if (edge.structured !== structured || edge.chapter > through) continue;
      const key = `${edge.subject}:${edge.object}`;
      const current = counts.get(key) ?? { subject: edge.subject, object: edge.object, count: 0 };
      current.count += 1;
      counts.set(key, current);
    }
    return {
      rows: [...counts.values()].map((row) => [`entity-${row.subject}`, `entity-${row.object}`, row.count]),
    };
  }) as unknown as Database;
}

const scopeAt = (at: number) =>
  createReaderScope({ bookId: "book-id", bookSlug: "book", requestedChapter: at, publishedThroughChapter: MAX_CHAPTER });

/** Visible degree per raw entity, the input readerTopicSignals folds into page degree. */
async function degreeAt(edges: readonly Edge[], at: number) {
  const degree = new Map<string, number>();
  for (const row of await getVisibleReaderEdgeEndpointCounts(edgeDatabase(edges), scopeAt(at))) {
    degree.set(row.sourceEntityId, (degree.get(row.sourceEntityId) ?? 0) + row.count);
    degree.set(row.targetEntityId, (degree.get(row.targetEntityId) ?? 0) + row.count);
  }
  return degree;
}

describe("visible edge degree", () => {
  it("is unchanged at Chapter N by any edge first visible after N", async () => {
    await fc.assert(fc.asyncProperty(edgeCorpus, chapter, async (edges, through) => {
      const full = await degreeAt(edges, through);
      const truncated = await degreeAt(edges.filter((edge) => edge.chapter <= through), through);
      expect(full).toEqual(truncated);
    }), { numRuns: 300 });
  });

  it("counts every visible edge, with no row cap", async () => {
    await fc.assert(fc.asyncProperty(edgeCorpus, chapter, async (edges, through) => {
      const total = [...(await degreeAt(edges, through)).values()].reduce((sum, value) => sum + value, 0);
      expect(total).toBe(2 * edges.filter((edge) => edge.chapter <= through).length);
    }), { numRuns: 200 });
  });
});
