/**
 * The batched page reads stay under Postgres's 65,535 bind parameters per
 * statement, and reading in batches gives the same result as reading at once.
 *
 * A pg-proxy database answers each statement from its bound parameters, as a
 * small invented book would: identity edges and reviewed duplicates that join
 * entities on either side of a batch boundary, relationships from each page
 * to the next, and Context rows naming another page. Mechanical only.
 */
import { drizzle } from "drizzle-orm/pg-proxy";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Database } from "../client";
import { loadReaderPageClaimMaterial, type ReaderPageClaimMaterial } from "./page-claims";
import {
  readerBatches,
  readerBatchLimits,
  resolveReaderPageHeads,
  type ReaderBatchLimits,
  type ReaderPageHead,
} from "./page-heads";
import { createReaderScope } from "./scope";

const POSTGRES_PARAMETER_LIMIT = 65_535;
const unbounded: ReaderBatchLimits = {
  slugs: Number.POSITIVE_INFINITY,
  pages: Number.POSITIVE_INFINITY,
  members: Number.POSITIVE_INFINITY,
};
const scope = createReaderScope({
  bookId: "book-id",
  bookSlug: "test-book",
  requestedChapter: 7,
  publishedThroughChapter: 300,
});

describe("readerBatches", () => {
  it("cuts items, in order, into the fewest consecutive batches within both limits", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 9 }), { maxLength: 40 }),
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 1, max: 20 }),
        (weights, limit, weightLimit) => {
          const items = weights.map((weight, index) => ({ index, weight }));
          const batches = readerBatches(items, limit, (item) => item.weight, weightLimit);
          expect(batches.flat()).toEqual(items);
          const total = (batch: readonly (typeof items)[number][]) =>
            batch.reduce((sum, item) => sum + item.weight, 0);
          batches.forEach((batch, position) => {
            expect(batch.length).toBeGreaterThan(0);
            expect(batch.length).toBeLessThanOrEqual(limit);
            // Only an item heavier than the limit exceeds it, alone.
            if (total(batch) > weightLimit) expect(batch).toHaveLength(1);
            // Greedy: the next batch's first item did not fit in this one.
            const next = batches[position + 1]?.[0];
            if (next) {
              expect(batch.length >= limit || total(batch) + next.weight > weightLimit).toBe(true);
            }
          });
        },
      ),
      { numRuns: 500 },
    );
  });

  it("closes a batch exactly at the limit", () => {
    expect(readerBatches([1, 2, 3], 3)).toEqual([[1, 2, 3]]);
    expect(readerBatches([1, 2, 3, 4], 3)).toEqual([[1, 2, 3], [4]]);
    expect(readerBatches([], 3)).toEqual([]);
    expect(readerBatches([5, 1, 9, 1], 9, (item) => item, 6)).toEqual([[5, 1], [9], [1]]);
  });
});

// ---------------------------------------------------------------------------
// A pg-proxy book whose answers depend only on each statement's parameters.

type Statement = { sql: string; params: unknown[] };
const entityPattern = /^[ex]\d+$/;
const indexOf = (entity: string) => Number(entity.slice(1));
const nameOf = (entity: string) => `Name ${entity.toUpperCase()}`;
const distinctParams = (params: readonly unknown[], pattern: RegExp) =>
  [...new Set(params.filter((value): value is string => typeof value === "string" && pattern.test(value)))];
const entitiesIn = (params: readonly unknown[]) =>
  distinctParams(params, entityPattern).sort((left, right) => indexOf(left) - indexOf(right) || left.localeCompare(right));

interface Book {
  pages: number;
  identityEdges: Array<[string, string]>;
  duplicates: Array<[string, string]>;
}

/** The rows a statement returns, recognized by its select list. */
function answer(book: Book, { sql, params }: Statement): unknown[] {
  if (sql.includes('"reader"."artifact_slugs"."slug" in')) {
    return distinctParams(params, /^s:[ex]\d+$/).map((slug) => {
      const entity = slug.slice(2);
      return [entity, slug, nameOf(entity), 1, "person", `n:${entity}`, null];
    });
  }
  if (sql.startsWith('select "subject_entity_id", "object_entity_id", "visible_from_chapter", "created_at"')) {
    return book.identityEdges.map(([subject, object]) => [subject, object, 1, "2026-12-06T00:00:00.000Z"]);
  }
  if (sql.includes('from "knowledge"."reviewed_identity_duplicates"')) return book.duplicates;
  if (sql.startsWith('select "knowledge"."entity_names"."id", "knowledge"."entity_names"."entity_id", "knowledge"."entity_names"."normalized_name"')) {
    return entitiesIn(params).map((entity) => [`n:${entity}`, entity, nameOf(entity).toLowerCase(), nameOf(entity),
      `s:${entity}`, 1, "name", false, indexOf(entity), 0, "person"]);
  }
  if (sql.includes('"knowledge"."entity_names"."id" in')) {
    return distinctParams(params, /^n:[ex]\d+$/).map((nameId) => {
      const entity = nameId.slice(2);
      return [entity, `s:${entity}`, nameOf(entity), 1, "person", nameId];
    });
  }
  if (sql.startsWith('select "knowledge"."entity_names"."entity_id", "knowledge"."entity_names"."slug", "knowledge"."entity_names"."display_name", "knowledge"."entity_names"."normalized_name"')) {
    return entitiesIn(params).map((entity) => [entity, `s:${entity}`, nameOf(entity), nameOf(entity).toLowerCase(), 1,
      "person", `n:${entity}`, "name", false, indexOf(entity), 0]);
  }
  if (sql.startsWith('select "knowledge"."entity_names"."entity_id", "knowledge"."entity_names"."id", coalesce(')) {
    return entitiesIn(params).map((entity) => [entity, `n:${entity}`, `s:${entity}`, nameOf(entity), 1, "person",
      "name", false, indexOf(entity), 0]);
  }
  if (sql.includes('"knowledge"."entity_presentations"')) return [];
  if (sql.startsWith('select "id", "entity_id", "display_name", "name_kind", "visible_from_chapter" from "knowledge"."entity_names"')) {
    return entitiesIn(params).map((entity) => [`n:${entity}`, entity, nameOf(entity), "name", 1]);
  }
  if (sql.startsWith('select "knowledge"."observations"."id"')) {
    return entitiesIn(params).filter((entity) => indexOf(entity) % 3 !== 0).map((entity) =>
      [`o:${entity}`, 1, indexOf(entity) % 5, `${nameOf(entity)} keeps a ledger.`, null, `b:${entity}`, 0, 9, "minor", "observed", entity]);
  }
  if (sql.startsWith('select "knowledge"."structured_observations"."id"')) return [];
  if (sql.startsWith('select "knowledge"."relationship_observations"."id"')) {
    const rows = new Set<number>();
    for (const entity of entitiesIn(params)) {
      if (!entity.startsWith("e")) continue;
      const index = indexOf(entity);
      if (index + 1 < book.pages) rows.add(index);
      if (index > 0) rows.add(index - 1);
    }
    return [...rows].sort((left, right) => left - right).map((index) => [`r:${index}`, 1 + (index % 3), index % 4,
      `${nameOf(`e${index}`)} rowed ${nameOf(`e${index + 1}`)} home.`, null, null, "minor", "observed", "rowed_with",
      {}, `e${index}`, `e${index + 1}`]);
  }
  if (sql.includes("cross join lateral")) {
    const structured = sql.includes('"knowledge"."structured_observations"');
    return distinctParams(params, /^e\d+$/).flatMap((page) => {
      const index = indexOf(page);
      return Array.from({ length: structured ? 1 : 2 }, (_, row) => ({
        pageKey: page,
        id: `${structured ? "cs" : "co"}:${index}:${row}`,
        chapter: 2 + row,
        sequence: index % 4,
        text: `${nameOf(page)} was seen on the quay.`,
        quote: null,
        sourceParagraph: null,
        importance: "minor",
        status: "observed",
        ...(structured ? { kind: "classification" } : {}),
        sourceEntityId: `e${(index + 7 + row) % book.pages}`,
      }));
    });
  }
  throw new Error(`UNRECOGNIZED_STATEMENT ${sql.slice(0, 160)}`);
}

function proxyBook(book: Book) {
  const statements: Statement[] = [];
  const db = drizzle(async (sql, params) => {
    const statement = { sql, params };
    statements.push(statement);
    return { rows: answer(book, statement) };
  }) as unknown as Database;
  return { db, statements };
}

const mostParams = (statements: readonly Statement[]) =>
  statements.reduce((most, statement) => Math.max(most, statement.params.length), 0);

/** Results keyed in a fixed order; component members as a set. */
const comparable = <Value>(results: ReadonlyMap<string, Value>, normalize: (value: Value) => unknown) =>
  [...results].sort(([left], [right]) => left.localeCompare(right)).map(([key, value]) => [key, normalize(value)]);
const normalizeHead = (head: ReaderPageHead | null) =>
  head && { ...head, memberEntityIds: [...head.memberEntityIds].sort() };

describe("batched page reads under the bind-parameter limit", () => {
  // 40,001 slugs: the former single statement bound each slug twice (80,002).
  // Edges and duplicates join entities across the 5,000-slug boundaries.
  const SLUGS = 40_001;
  const headsBook: Book = {
    pages: SLUGS,
    identityEdges: [1, 2, 3, 4, 5, 6, 7, 8].map((batch) => [`e${batch * 5_000 - 1}`, `e${batch * 5_000}`]),
    duplicates: [[`e14998`, `e15003`], [`e29999`, `e30001`]],
  };
  const slugs = Array.from({ length: SLUGS }, (_, index) => `s:e${index}`);

  it("resolves page heads for 40,001 slugs within the limit, as one unbounded read does", async () => {
    const batched = proxyBook(headsBook);
    const heads = await resolveReaderPageHeads(batched.db, scope, slugs);
    const once = proxyBook(headsBook);
    const unbatched = await resolveReaderPageHeads(once.db, scope, slugs, unbounded);

    expect(mostParams(batched.statements)).toBeLessThanOrEqual(POSTGRES_PARAMETER_LIMIT);
    expect(mostParams(once.statements)).toBeGreaterThan(POSTGRES_PARAMETER_LIMIT);
    const nameStatements = batched.statements.filter((statement) =>
      statement.sql.includes('"reader"."artifact_slugs"."slug" in'));
    expect(nameStatements).toHaveLength(Math.ceil(SLUGS / readerBatchLimits.slugs));

    expect(heads.size).toBe(SLUGS);
    expect([...heads.values()].every((head) => head !== null)).toBe(true);
    // Components span batch boundaries: both ends see the whole component.
    expect(heads.get("s:e4999")!.memberEntityIds.slice().sort()).toEqual(["e4999", "e5000"]);
    expect(heads.get("s:e5000")!.topic).toEqual(heads.get("s:e4999")!.topic);
    expect(heads.get("s:e15003")!.memberEntityIds.slice().sort()).toEqual(["e14998", "e15003"]);
    expect(comparable(heads, normalizeHead)).toEqual(comparable(unbatched, normalizeHead));
  }, 120_000);

  // 25,000 pages: the former Context VALUES list bound about three
  // parameters per open page (a key, its members and its name patterns).
  const PAGES = 25_000;
  const materialBook: Book = { pages: PAGES, identityEdges: [], duplicates: [] };
  const heads = Array.from({ length: PAGES }, (_, index): ReaderPageHead => {
    const entity = `e${index}`;
    const topic = { entityId: entity, slug: `s:${entity}`, name: nameOf(entity), sourceName: nameOf(entity),
      firstKnownChapter: 1, kind: "person" as const, nameKind: "name" };
    return {
      slug: `s:${entity}`,
      sourceEntityId: entity,
      // Every tenth page has a second member, so batches differ in weight.
      memberEntityIds: index % 10 === 0 ? [entity, `x${index}`] : [entity],
      canonicalName: { id: `n:${entity}` },
      headingRow: { entityId: entity, slug: `s:${entity}`, name: nameOf(entity), firstKnownChapter: 1, kind: "person" },
      topic,
    } as unknown as ReaderPageHead;
  });
  const normalizeMaterial = (material: ReaderPageClaimMaterial) => JSON.stringify(material);

  it.each<[string, (material: ReaderPageClaimMaterial) => boolean]>([
    ["reading every row", () => false],
    // Settles about one page in fifteen after its own facts.
    ["stopping early where a page is settled", (material) =>
      material.observations.length > 0 && material.topic.entityId.endsWith("1")],
  ])("loads claim material for 25,000 pages within the limit, %s, as one unbounded read does", async (_name, settled) => {
    const batched = proxyBook(materialBook);
    const material = await loadReaderPageClaimMaterial(batched.db, scope, heads, settled);
    const once = proxyBook(materialBook);
    const unbatched = await loadReaderPageClaimMaterial(once.db, scope, heads, settled, unbounded);

    expect(mostParams(batched.statements)).toBeLessThanOrEqual(POSTGRES_PARAMETER_LIMIT);
    expect(mostParams(once.statements)).toBeGreaterThan(POSTGRES_PARAMETER_LIMIT);
    expect(batched.statements.filter((statement) => statement.sql.includes("cross join lateral")).length)
      .toBeGreaterThanOrEqual(2 * Math.ceil(PAGES / readerBatchLimits.pages));

    expect(material.size).toBe(PAGES);
    // A relationship between pages of two batches reaches both pages.
    const boundary = readerBatchLimits.pages;
    const crossing = (page: number) => material.get(`e${page}`)!.relationships?.map((row) => row.id);
    if (material.get(`e${boundary - 1}`)!.relationships) {
      expect(crossing(boundary - 1)).toContain(`r:${boundary - 1}`);
    }
    if (material.get(`e${boundary}`)!.relationships) {
      expect(crossing(boundary)).toContain(`r:${boundary - 1}`);
    }
    expect(comparable(material, normalizeMaterial)).toEqual(comparable(unbatched, normalizeMaterial));
  }, 120_000);
});
