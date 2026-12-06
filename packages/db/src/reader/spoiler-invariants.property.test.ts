/**
 * Spoiler invariants for reader projections that are computed over the whole
 * corpus but shown at a reader chapter: what a reader at Chapter N sees must
 * not change when chapters after N are added. Each property compares a
 * projection over a generated corpus with the same projection over the corpus
 * truncated to Chapters <= N.
 *
 * No live database: a pg-proxy fake answers each query from the generated
 * corpus and evaluates the chapter gate exactly as the query's SQL states it
 * (comparator, bound and any offset), or no gate when the SQL has none. It
 * never substitutes a correct gate of its own, so a dropped, loosened or
 * mis-bound gate shows up as a truncation difference, and SQL it cannot read
 * fails the test. These pass today; they guard channels verified against runs
 * e and f (Chapters 1-7) by a full-corpus vs truncated-corpus differential.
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

type Gate = (rowChapter: number, at: number) => boolean;
const COMPARE: Record<string, (left: number, right: number) => boolean> = {
  "<=": (left, right) => left <= right,
  "<": (left, right) => left < right,
  "=": (left, right) => left === right,
  ">=": (left, right) => left >= right,
  ">": (left, right) => left > right,
};
const COMPARATOR = "(<=|<|=|>=|>)";
const OFFSET = "(?: ([+-]) (\\d+))?";
/** The gate `row <op> bound [+-] k` exactly as written. */
const statedGate = (op: string, sign?: string, amount?: string): Gate => {
  const offset = sign ? Number(`${sign}${amount}`) : 0;
  return (rowChapter, at) => COMPARE[op]!(rowChapter, at + offset);
};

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

/**
 * Reads the attestation count statement: one grouped count per counted table,
 * each correlated to the book's entities. It must state NO chapter gate — the
 * gate is chapterAttestationWeights', which runs for real here — so any
 * condition beyond the entity correlation, or any other shape, throws rather
 * than being answered by a guess.
 */
function attestationCountTables(statement: string) {
  const tables: Array<"observations" | "entity_names"> = [];
  let parameter = 0;
  const skeleton = statement.replace(/\s+/g, " ").trim().replace(
    /select (\w+)\.entity_id, \1\.visible_from_chapter as chapter, count\(\*\) as count from knowledge\.(observations|entity_names) \1 where ([^()]*\([^()]*\)) group by \1\.entity_id, \1\.visible_from_chapter/g,
    (_, alias: string, table: "observations" | "entity_names", where: string) => {
      parameter += 1;
      const correlation = `${alias}.entity_id in (select entity_id from knowledge.entity_names where book_id = $${parameter})`;
      if (where !== correlation) throw new Error(`unreadable attestation count condition: ${where}`);
      tables.push(table);
      return "{count}";
    },
  );
  if (skeleton !== "{count} union all {count}" || tables.join() !== "observations,entity_names") {
    throw new Error(`unreadable attestation count statement: ${skeleton}`);
  }
  return tables;
}

/** Fake answering projectArtifactSlugs' statements; returns the projected slug per designation id. */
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
      // Per-(entity, chapter) counts of each counted table over the whole
      // generated corpus, ungated because the statement states no gate.
      const tables = attestationCountTables(sql);
      const bookEntities = new Set(world.designations.map((row) => row.entity));
      return {
        rows: tables.flatMap((table) => {
          const counts = new Map<string, { entity: number; chapter: number; count: number }>();
          for (const row of table === "observations" ? world.observations : world.designations) {
            if (!bookEntities.has(row.entity)) continue;
            const key = `${row.entity}@${row.chapter}`;
            const group = counts.get(key) ?? { entity: row.entity, chapter: row.chapter, count: 0 };
            group.count += 1;
            counts.set(key, group);
          }
          return [...counts.values()].map((group) => ({
            entity_id: `entity-${group.entity}`,
            chapter: group.chapter,
            count: group.count,
          }));
        }),
      };
    }
    // The projection starts from an empty table here; the write path's
    // equivalence to a wholesale rebuild is project-slugs.property.test.ts'.
    if (sql.startsWith('select "id", "entity_name_id", "slug" from "reader"."artifact_slugs"')) return { rows: [] };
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
    }), {
      numRuns: 300,
      // Two "Klein"s tied at Chapter 1; only a Chapter 2 observation can break
      // the tie. Any gate that lets it count at Chapter 1 moves the URL.
      examples: [[{
        designations: [
          { id: "name-00", entity: 0, name: 0, chapter: 1 },
          { id: "name-01", entity: 1, name: 0, chapter: 1 },
        ],
        observations: [{ entity: 1, chapter: 2 }],
      }, 1]],
    });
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
    // The chapter gate exactly as stated against its bound parameter, if any.
    const stated = [...sql.matchAll(new RegExp(`"visible_from_chapter" ${COMPARATOR} \\$(\\d+)(?!\\d)${OFFSET}(?!\\d| [-+*/])`, "g"))];
    if (stated.length !== (sql.match(/visible_from_chapter/g) ?? []).length || stated.length > 1) {
      throw new Error(`unreadable edge chapter gate: ${sql}`);
    }
    const [, op, index, sign, amount] = stated[0] ?? [];
    const visible = op ? statedGate(op, sign, amount) : () => true;
    const at = Number(params[Number(index) - 1]);
    const counts = new Map<string, { subject: number; object: number; count: number }>();
    for (const edge of edges) {
      if (edge.structured !== structured || !visible(edge.chapter, at)) continue;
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
