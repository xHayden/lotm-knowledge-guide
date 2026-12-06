/**
 * Property tests for the reader identity index (resolveReaderIdentityIndex):
 * confirmed identity edges and reviewed duplicate pairs (commit 5235637) union
 * into reader components. No live database: a pg-proxy fake answers each
 * query from a generated corpus, applying the gate each query's SQL states
 * (visible_from_chapter <= the query's own bound chapter parameter; for
 * duplicates also the joined run's chapter and state). The chapter the code
 * binds is therefore what gates the corpus, so a mis-bound or missing chapter
 * shows up as a spoiler-safety failure. The SQL text itself is covered by the
 * example tests in identity.test.ts.
 */
import fc from "fast-check";
import { drizzle } from "drizzle-orm/pg-proxy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../client";
import { resolveReaderIdentityIndex } from "./identity";
import { createReaderScope } from "./scope";

type Edge = { left: number; right: number; chapter: number };
type Duplicate = Edge & { runState: "succeeded" | "failed" | "running"; runChapter: number };
type Name = { entity: number; chapter: number; nameKind: "name" | "alias" | "title" };
type Kind = "person" | "identity" | "unknown";
type Corpus = { entityCount: number; edges: Edge[]; duplicates: Duplicate[]; names: Name[]; kinds?: Kind[] };

const MAX_CHAPTER = 8;
const entityId = (index: number) => `entity-${index}`;

const corpus = fc.integer({ min: 1, max: 8 }).chain((entityCount) => {
  const entity = fc.nat(entityCount - 1);
  const chapter = fc.integer({ min: 1, max: MAX_CHAPTER });
  return fc.record({
    entityCount: fc.constant(entityCount),
    edges: fc.array(fc.record({ left: entity, right: entity, chapter }), { maxLength: 6 }),
    duplicates: fc.array(fc.record({
      left: entity, right: entity, chapter,
      runState: fc.constantFrom("succeeded" as const, "succeeded" as const, "failed" as const, "running" as const),
      // Usually the duplicate's own chapter; sometimes a run row for another chapter.
      runChapter: fc.oneof({ weight: 4, arbitrary: fc.constant(-1) }, { weight: 1, arbitrary: chapter }),
    }).map((row) => ({ ...row, runChapter: row.runChapter === -1 ? row.chapter : row.runChapter })), { maxLength: 6 }),
    names: fc.array(fc.record({ entity, chapter, nameKind: fc.constantFrom("name" as const, "alias" as const, "title" as const) }), { maxLength: 10 }),
    kinds: fc.array(fc.constantFrom<Kind>("person", "identity", "unknown"), { minLength: entityCount, maxLength: entityCount }),
  });
});

/** A fake database answering the three identity queries from the corpus, gated by each query's bound chapter. */
function fakeDatabase(world: Corpus, options: { reverseDuplicates?: boolean } = {}) {
  return drizzle(async (sql, params) => {
    const chapters = params.filter((value): value is number => typeof value === "number");
    // The designation query binds the chapter more than once (its kind subquery is gated too).
    if (chapters.length === 0 || new Set(chapters).size !== 1) throw new Error(`expected one chapter value: ${sql}`);
    const [chapter] = chapters as [number];
    if (sql.includes('from "knowledge"."reviewed_identity_duplicates"')) {
      const rows = world.duplicates
        .filter((row) => row.chapter <= chapter && row.runState === "succeeded" && row.runChapter === row.chapter)
        .sort((a, b) => a.chapter - b.chapter || entityId(a.left).localeCompare(entityId(b.left)) || entityId(a.right).localeCompare(entityId(b.right)))
        .map((row) => [entityId(row.left), entityId(row.right)]);
      return { rows: options.reverseDuplicates ? rows.reverse() : rows };
    }
    if (sql.includes('from "knowledge"."relationship_observations"')) {
      return {
        rows: world.edges
          .map((row, index) => ({ ...row, index }))
          .filter((row) => row.chapter <= chapter)
          .sort((a, b) => b.chapter - a.chapter || b.index - a.index)
          .map((row) => [entityId(row.left), entityId(row.right), row.chapter, new Date(Date.UTC(2026, 0, 1, 0, 0, row.index)).toISOString()]),
      };
    }
    if (sql.includes('"evidence_spans"')) {
      const wanted = new Set(params.filter((value): value is string => typeof value === "string"));
      return {
        rows: world.names
          .map((row, index) => ({ ...row, index }))
          .filter((row) => row.chapter <= chapter && wanted.has(entityId(row.entity)))
          .sort((a, b) => a.chapter - b.chapter || a.index - b.index)
          .map((row) => [
            `name-${row.index}`, entityId(row.entity), `name ${row.index}`, `Name ${row.index}`, `name-${row.index}`,
            row.chapter, row.nameKind, false, row.index, 0, world.kinds?.[row.entity] ?? "person",
          ]),
      };
    }
    throw new Error(`unexpected identity query: ${sql}`);
  }) as unknown as Database;
}

const scopeAt = (chapter: number) => createReaderScope({ bookId: "book", bookSlug: "book", requestedChapter: chapter, publishedThroughChapter: MAX_CHAPTER });
const seedsOf = (world: Corpus) => Array.from({ length: world.entityCount }, (_, index) => ({ entityId: entityId(index), name: `Entity ${index}` }));

async function componentsAt(world: Corpus, chapter: number, options?: { reverseDuplicates?: boolean }) {
  const index = await resolveReaderIdentityIndex(fakeDatabase(world, options), scopeAt(chapter), seedsOf(world));
  return { index, members: seedsOf(world).map((seed) => [...index.resolve(seed.entityId).memberEntityIds].sort()) };
}

/** Connected components of visible confirmed edges and succeeded-run duplicates, computed independently. */
function expectedComponents(world: Corpus, chapter: number) {
  const parent = Array.from({ length: world.entityCount }, (_, index) => index);
  const find = (value: number): number => (parent[value] === value ? value : (parent[value] = find(parent[value]!)));
  const pairs = [
    ...world.edges.filter((row) => row.chapter <= chapter),
    ...world.duplicates.filter((row) => row.chapter <= chapter && row.runState === "succeeded" && row.runChapter === row.chapter),
  ];
  for (const pair of pairs) parent[find(pair.right)] = find(pair.left);
  return parent.map((_, index) => parent.map((__, other) => other).filter((other) => find(other) === find(index)).map(entityId).sort());
}

describe("reader identity index properties", () => {
  beforeEach(() => vi.stubEnv("READER_LEDGER_IDENTITY_ONLY", "1"));
  afterEach(() => vi.unstubAllEnvs());

  it("forms exactly the connected components of visible confirmed edges and succeeded-run duplicate pairs", async () => {
    await fc.assert(fc.asyncProperty(corpus, fc.integer({ min: 1, max: MAX_CHAPTER }), async (world, chapter) => {
      const { index, members } = await componentsAt(world, chapter);
      expect(members).toEqual(expectedComponents(world, chapter));
      for (const seed of seedsOf(world)) {
        const resolution = index.resolve(seed.entityId);
        expect(resolution.memberEntityIds).toContain(seed.entityId);
        expect(resolution.memberEntityIds).toContain(resolution.canonicalEntityId);
        // Every member resolves to the same component record.
        for (const member of resolution.memberEntityIds) expect(index.resolve(member)).toEqual(resolution);
        if (resolution.canonicalName) {
          expect(resolution.memberEntityIds).toContain(resolution.canonicalName.entityId);
          expect(resolution.canonicalName.firstKnownChapter).toBeLessThanOrEqual(chapter);
        }
      }
    }), { numRuns: 200 });
  });

  it("is unchanged at chapter N by any edge, duplicate or name first visible after N", async () => {
    await fc.assert(fc.asyncProperty(corpus, corpus, fc.integer({ min: 1, max: MAX_CHAPTER - 1 }), async (world, later, chapter) => {
      const future = <Row extends { chapter: number }>(row: Row): Row => ({ ...row, chapter: chapter + 1 + (row.chapter % (MAX_CHAPTER - chapter)) });
      const inRange = (row: { left?: number; right?: number; entity?: number }) =>
        [row.left, row.right, row.entity].every((value) => value === undefined || value < world.entityCount);
      const extended: Corpus = {
        ...world,
        edges: [...world.edges, ...later.edges.filter(inRange).map(future)],
        duplicates: [...world.duplicates, ...later.duplicates.filter(inRange).map((row) => {
          const moved = future(row);
          return { ...moved, runChapter: moved.chapter };
        })],
        names: [...world.names, ...later.names.filter(inRange).map(future)],
      };
      const before = await componentsAt(world, chapter);
      const after = await componentsAt(extended, chapter);
      for (const seed of seedsOf(world)) expect(after.index.resolve(seed.entityId)).toEqual(before.index.resolve(seed.entityId));
    }), { numRuns: 200 });
  });

  it("only coarsens components as the reading chapter advances", async () => {
    await fc.assert(fc.asyncProperty(corpus, fc.integer({ min: 1, max: MAX_CHAPTER - 1 }), async (world, chapter) => {
      const earlier = (await componentsAt(world, chapter)).members;
      const next = (await componentsAt(world, chapter + 1)).members;
      earlier.forEach((members, index) => {
        for (const member of members) expect(next[index]).toContain(member);
      });
    }), { numRuns: 200 });
  });

  it("ignores duplicate pairs whose run did not succeed for that chapter", async () => {
    await fc.assert(fc.asyncProperty(corpus, fc.integer({ min: 1, max: MAX_CHAPTER }), async (world, chapter) => {
      const recorded = world.duplicates.filter((row) => row.runState === "succeeded" && row.runChapter === row.chapter);
      const before = await componentsAt({ ...world, duplicates: recorded }, chapter);
      const after = await componentsAt(world, chapter);
      for (const seed of seedsOf(world)) expect(after.index.resolve(seed.entityId)).toEqual(before.index.resolve(seed.entityId));
    }), { numRuns: 200 });
  });

  it("does not depend on the order duplicate pairs are returned in", async () => {
    await fc.assert(fc.asyncProperty(corpus, fc.integer({ min: 1, max: MAX_CHAPTER }), async (world, chapter) => {
      const forward = await componentsAt(world, chapter);
      const reversed = await componentsAt(world, chapter, { reverseDuplicates: true });
      expect(reversed.members).toEqual(forward.members);
      for (const seed of seedsOf(world)) {
        expect(reversed.index.resolve(seed.entityId).canonicalEntityId).toBe(forward.index.resolve(seed.entityId).canonicalEntityId);
        expect(reversed.index.resolve(seed.entityId).canonicalName).toEqual(forward.index.resolve(seed.entityId).canonicalName);
      }
    }), { numRuns: 200 });
  });
});

describe("persona heading through the production loader (READER_PERSONA_HEADING)", () => {
  afterEach(() => vi.unstubAllEnvs());
  // Entity 0 is a person named in Ch1; entity 1 is a persona (identity kind)
  // named in Ch6 and joined to it by a confirmed Ch6 edge.
  const world: Corpus = {
    entityCount: 2,
    edges: [{ left: 0, right: 1, chapter: 6 }],
    duplicates: [],
    names: [{ entity: 0, chapter: 1, nameKind: "name" }, { entity: 1, chapter: 6, nameKind: "name" }],
    kinds: ["person", "identity"],
  };
  const canonicalAt = async (chapter: number) => (await componentsAt(world, chapter)).index.resolve(entityId(1)).canonicalEntityId;

  it("heads the joined page with the person's name, not the later persona's", async () => {
    vi.stubEnv("READER_LEDGER_IDENTITY_ONLY", "1");
    expect(await canonicalAt(8)).toBe(entityId(0));
  });

  it("restores the latest-name heading when the flag is 0", async () => {
    vi.stubEnv("READER_LEDGER_IDENTITY_ONLY", "1");
    vi.stubEnv("READER_PERSONA_HEADING", "0");
    expect(await canonicalAt(8)).toBe(entityId(1));
  });

  it("never lets a persona head a component holding a person with a visible primary name", async () => {
    vi.stubEnv("READER_LEDGER_IDENTITY_ONLY", "1");
    await fc.assert(fc.asyncProperty(corpus, fc.integer({ min: 1, max: MAX_CHAPTER }), async (generated, chapter) => {
      const { index } = await componentsAt(generated, chapter);
      const kindOf = (id: string) => generated.kinds![Number(id.slice("entity-".length))]!;
      for (let entity = 0; entity < generated.entityCount; entity++) {
        const resolution = index.resolve(entityId(entity));
        const personNamed = resolution.memberEntityIds.some((member) =>
          kindOf(member) === "person" &&
          generated.names.some((name) => entityId(name.entity) === member && name.nameKind === "name" && name.chapter <= chapter));
        if (personNamed && resolution.memberEntityIds.length > 1) expect(kindOf(resolution.canonicalEntityId)).not.toBe("identity");
      }
    }), { numRuns: 200 });
  });
});

