/**
 * The slug projection's December 6 rewrite against its reference path.
 *
 * The reference is the former implementation, verbatim: a correlated
 * per-(entity, chapter) count for the homonym weight, and a wholesale
 * delete-and-reinsert of the book's rows. The new path counts once per
 * (entity, chapter) group and applies the chapter gate in
 * chapterAttestationWeights, then writes only the rows that differ. Both run
 * against one stateful pg-proxy fake that answers each statement by the
 * semantics its SQL states (and throws on any other statement), starting from
 * the same prior table. The final (book, designation, slug) rows must match.
 */
import fc from "fast-check";
import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it } from "vitest";
import type { Database } from "../client";
import { artifactSlugs, entityNames } from "../schema";
import {
  artifactSlugChanges,
  chapterAttestationWeights,
  designationSlugOrder,
  projectArtifactSlugs,
  slugWeightKey,
} from "./project-slugs";
import { resolveReaderSlug } from "./routes";

/** The pre-December 6 projectArtifactSlugs, verbatim apart from its name. */
async function referenceProjectArtifactSlugs(db: Database, bookId: string) {
  const designations = await db
    .select({
      id: entityNames.id,
      entityId: entityNames.entityId,
      normalizedName: entityNames.normalizedName,
      displayName: entityNames.displayName,
      chapter: entityNames.visibleFromChapter,
    })
    .from(entityNames)
    .where(eq(entityNames.bookId, bookId))
    .orderBy(asc(entityNames.visibleFromChapter), asc(entityNames.id));

  const weights = new Map<string, number>();
  for (const row of await db.execute<{ entity_id: string; chapter: number; weight: number }>(sql`
    select d.entity_id, d.chapter,
           (select count(*) from knowledge.observations o
             where o.entity_id = d.entity_id and o.visible_from_chapter <= d.chapter)
         + (select count(*) from knowledge.entity_names n
             where n.entity_id = d.entity_id and n.visible_from_chapter <= d.chapter)
             as weight
      from (select distinct entity_id, visible_from_chapter as chapter
              from knowledge.entity_names
             where book_id = ${bookId}) d
  `)) {
    weights.set(slugWeightKey(row.entity_id, Number(row.chapter)), Number(row.weight) || 0);
  }
  designations.sort(designationSlugOrder(weights));

  const taken = new Set<string>();
  const slugByGroup = new Map<string, string>();
  const projected: Array<{ entityNameId: string; slug: string }> = [];
  for (const designation of designations) {
    const group = `${designation.entityId} ${designation.normalizedName}`;
    let slug = slugByGroup.get(group);
    if (!slug) {
      slug = await resolveReaderSlug(
        designation.displayName,
        async (candidate) => taken.has(candidate),
      );
      taken.add(slug);
      slugByGroup.set(group, slug);
    }
    projected.push({ entityNameId: designation.id, slug });
  }

  await db.transaction(async (transaction) => {
    await transaction
      .delete(artifactSlugs)
      .where(eq(artifactSlugs.bookId, bookId));
    for (let start = 0; start < projected.length; start += 500) {
      await transaction.insert(artifactSlugs).values(
        projected.slice(start, start + 500).map((row) => ({
          bookId,
          slug: row.slug,
          entityNameId: row.entityNameId,
        })),
      );
    }
  });

  return {
    designations: projected.length,
    publicUrls: slugByGroup.size,
    ladderedUrls: [
      ...new Set(
        projected
          .filter((row) => /-\d+$/u.test(row.slug))
          .map((row) => row.slug),
      ),
    ].length,
  };
}

const BOOK = "book-a";
const OTHER_BOOK = "book-b";
// A tiny name pool forces homonyms across entities, the case that ladders.
const NAMES = ["Klein", "Klein Moretti", "revolver", "Melissa", "About"];

type Designation = { id: string; entity: number; name: number; chapter: number; book: string };
type SlugRow = { id: string; book: string; entityNameId: string; slug: string };
type World = {
  designations: Designation[];
  observations: Array<{ entity: number; chapter: number }>;
};

const normalize = (statement: string) => statement.replace(/\s+/g, " ").trim();
const DESIGNATIONS =
  'select "id", "entity_id", "normalized_name", "display_name", "visible_from_chapter" from "knowledge"."entity_names" ' +
  'where "knowledge"."entity_names"."book_id" = $1 order by "knowledge"."entity_names"."visible_from_chapter" asc, "knowledge"."entity_names"."id" asc';
const CORRELATED_WEIGHTS =
  "select d.entity_id, d.chapter, (select count(*) from knowledge.observations o where o.entity_id = d.entity_id and o.visible_from_chapter <= d.chapter) " +
  "+ (select count(*) from knowledge.entity_names n where n.entity_id = d.entity_id and n.visible_from_chapter <= d.chapter) as weight " +
  "from (select distinct entity_id, visible_from_chapter as chapter from knowledge.entity_names where book_id = $1) d";
const GROUPED_COUNTS =
  "select o.entity_id, o.visible_from_chapter as chapter, count(*) as count from knowledge.observations o " +
  "where o.entity_id in (select entity_id from knowledge.entity_names where book_id = $1) group by o.entity_id, o.visible_from_chapter " +
  "union all select n.entity_id, n.visible_from_chapter as chapter, count(*) as count from knowledge.entity_names n " +
  "where n.entity_id in (select entity_id from knowledge.entity_names where book_id = $2) group by n.entity_id, n.visible_from_chapter";
const DELETE_BOOK = 'delete from "reader"."artifact_slugs" where "reader"."artifact_slugs"."book_id" = $1';
const SELECT_BOOK_SLUGS =
  'select "id", "entity_name_id", "slug" from "reader"."artifact_slugs" where "reader"."artifact_slugs"."book_id" = $1';
const DELETE_IDS = /^delete from "reader"\."artifact_slugs" where "reader"\."artifact_slugs"\."id" in \((\$\d+(?:, \$\d+)*)\)$/;
const INSERT =
  'insert into "reader"."artifact_slugs" ("id", "book_id", "slug", "entity_name_id", "created_at", "updated_at") values ';

const entityId = (entity: number) => `entity-${entity}`;

/**
 * A stateful fake over one world and one artifact_slugs table. Every statement
 * is answered by what its SQL says, evaluated over the whole world (all
 * books), and an unrecognized statement throws.
 */
function slugDatabase(world: World, table: SlugRow[]) {
  let nextRow = 0;
  const statements: string[] = [];
  const db = drizzle(async (rawSql, params) => {
    const statement = normalize(rawSql);
    statements.push(statement);
    const bookEntities = () =>
      new Set(world.designations.filter((row) => row.book === params[0]).map((row) => row.entity));
    if (statement === DESIGNATIONS) {
      return {
        rows: world.designations
          .filter((row) => row.book === params[0])
          .sort((left, right) => left.chapter - right.chapter || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
          .map((row) => [row.id, entityId(row.entity), NAMES[row.name]!.toLowerCase(), NAMES[row.name]!, row.chapter]),
      };
    }
    if (statement === CORRELATED_WEIGHTS) {
      const keys = new Map<string, { entity: number; chapter: number }>();
      for (const row of world.designations.filter((row) => row.book === params[0])) {
        keys.set(`${row.entity}@${row.chapter}`, row);
      }
      return {
        rows: [...keys.values()].map(({ entity, chapter }) => ({
          entity_id: entityId(entity),
          chapter,
          // bigint arrives as a string from postgres-js
          weight: String(
            world.observations.filter((row) => row.entity === entity && row.chapter <= chapter).length +
              world.designations.filter((row) => row.entity === entity && row.chapter <= chapter).length,
          ),
        })),
      };
    }
    if (statement === GROUPED_COUNTS) {
      if (params[0] !== params[1]) throw new Error("grouped counts bound to two books");
      const inBook = bookEntities();
      const groups = (rows: Array<{ entity: number; chapter: number }>) => {
        const counts = new Map<string, { entity: number; chapter: number; count: number }>();
        for (const row of rows) {
          if (!inBook.has(row.entity)) continue;
          const key = `${row.entity}@${row.chapter}`;
          const group = counts.get(key) ?? { entity: row.entity, chapter: row.chapter, count: 0 };
          group.count += 1;
          counts.set(key, group);
        }
        return [...counts.values()].map((group) => ({
          entity_id: entityId(group.entity),
          chapter: group.chapter,
          count: String(group.count),
        }));
      };
      return { rows: [...groups(world.observations), ...groups(world.designations)] };
    }
    if (statement === DELETE_BOOK) {
      for (let index = table.length - 1; index >= 0; index -= 1) {
        if (table[index]!.book === params[0]) table.splice(index, 1);
      }
      return { rows: [] };
    }
    if (statement === SELECT_BOOK_SLUGS) {
      return {
        rows: table.filter((row) => row.book === params[0]).map((row) => [row.id, row.entityNameId, row.slug]),
      };
    }
    if (DELETE_IDS.test(statement)) {
      const ids = new Set(params.map(String));
      for (let index = table.length - 1; index >= 0; index -= 1) {
        if (ids.has(table[index]!.id)) table.splice(index, 1);
      }
      return { rows: [] };
    }
    if (statement.startsWith(INSERT)) {
      // values (default, $book, $slug, $entityNameId, default, default), ...
      for (let index = 0; index < params.length; index += 3) {
        const entityNameId = String(params[index + 2]);
        if (table.some((row) => row.entityNameId === entityNameId)) {
          throw new Error(`duplicate key value violates unique constraint "artifact_slugs_designation_idx" (${entityNameId})`);
        }
        nextRow += 1;
        table.push({ id: `row-${nextRow}`, book: String(params[index]), slug: String(params[index + 1]), entityNameId });
      }
      return { rows: [] };
    }
    throw new Error(`unexpected slug projection statement: ${statement}`);
  }) as unknown as Database;
  // pg-proxy has no transactions; the projection's one transaction runs inline.
  Object.assign(db, { transaction: (run: (tx: Database) => Promise<unknown>) => run(db) });
  return { db, statements };
}

const tableState = (table: readonly SlugRow[]) =>
  table.map((row) => `${row.book}|${row.entityNameId}|${row.slug}`).sort();

const chapter = fc.integer({ min: 1, max: 8 });
const world = fc.integer({ min: 1, max: 6 }).chain((entityCount) => {
  const entity = fc.nat(entityCount - 1);
  return fc.record({
    designations: fc
      .array(
        fc.record({
          entity,
          name: fc.nat(NAMES.length - 1),
          chapter,
          // A few rows in another book, some for this book's entities: the
          // former SQL counted designations of an entity without a book gate.
          book: fc.constantFrom(BOOK, BOOK, BOOK, BOOK, OTHER_BOOK),
        }),
        { minLength: 1, maxLength: 16 },
      )
      .map((rows) => rows.map((row, index) => ({ ...row, id: `name-${String(index).padStart(2, "0")}` }))),
    observations: fc.array(fc.record({ entity: fc.nat(entityCount + 1), chapter }), { maxLength: 24 }),
  });
});

/**
 * The table a previous boundary left: the reference projection of an earlier
 * world (truncated at a chapter, some designations then owned by another
 * entity), plus hand damage — rewritten slugs, dropped rows — and the other
 * book's rows, which neither path may touch.
 */
const priorTable = (current: World) =>
  fc
    .record({
      through: fc.integer({ min: 0, max: 8 }),
      reassigned: fc.array(fc.nat(15), { maxLength: 3 }),
      rewritten: fc.array(fc.tuple(fc.nat(15), fc.constantFrom("klein", "klein-2", "melissa", "about-2", "zzz")), { maxLength: 3 }),
      dropped: fc.array(fc.nat(15), { maxLength: 3 }),
    })
    .map(({ through, reassigned, rewritten, dropped }) => ({ current, through, reassigned, rewritten, dropped }));

async function buildPriorTable({
  current,
  through,
  reassigned,
  rewritten,
  dropped,
}: {
  current: World;
  through: number;
  reassigned: number[];
  rewritten: Array<[number, string]>;
  dropped: number[];
}) {
  const earlier: World = {
    designations: current.designations
      .filter((row) => row.chapter <= through)
      .map((row, index) => (reassigned.includes(index) ? { ...row, entity: row.entity + 1 } : row)),
    observations: current.observations.filter((row) => row.chapter <= through),
  };
  const table: SlugRow[] = [];
  const { db } = slugDatabase(earlier, table);
  await referenceProjectArtifactSlugs(db, BOOK);
  for (const row of current.designations.filter((row) => row.book === OTHER_BOOK)) {
    table.push({ id: `other-${row.id}`, book: OTHER_BOOK, entityNameId: row.id, slug: "elsewhere" });
  }
  for (const [index, slug] of rewritten) {
    const row = table.filter((row) => row.book === BOOK)[index];
    if (row) row.slug = slug;
  }
  const doomed = new Set(dropped.map((index) => table.filter((row) => row.book === BOOK)[index]?.id));
  return table.filter((row) => !doomed.has(row.id));
}

describe("chapterAttestationWeights", () => {
  it("equals the correlated count of every row at or before the designation's chapter", () => {
    const rows = fc.array(fc.record({ entity: fc.nat(4), chapter: fc.integer({ min: 1, max: 12 }) }), { maxLength: 40 });
    fc.assert(
      fc.property(rows, rows, fc.array(fc.record({ entity: fc.nat(5), chapter: fc.integer({ min: 1, max: 12 }) }), { maxLength: 20 }), (first, second, keys) => {
        // Groups arrive per source, so one (entity, chapter) can have two.
        const group = (source: typeof first) => {
          const counts = new Map<string, { entityId: string; chapter: number; count: number }>();
          for (const row of source) {
            const key = `${row.entity}@${row.chapter}`;
            const entry = counts.get(key) ?? { entityId: entityId(row.entity), chapter: row.chapter, count: 0 };
            entry.count += 1;
            counts.set(key, entry);
          }
          return [...counts.values()];
        };
        const weights = chapterAttestationWeights(
          keys.map((key) => ({ entityId: entityId(key.entity), chapter: key.chapter })),
          [...group(first), ...group(second)],
        );
        for (const key of keys) {
          const expected = [...first, ...second].filter((row) => row.entity === key.entity && row.chapter <= key.chapter).length;
          expect(weights.get(slugWeightKey(entityId(key.entity), key.chapter))).toBe(expected);
        }
        expect(weights.size).toBe(new Set(keys.map((key) => `${key.entity}@${key.chapter}`)).size);
      }),
      { numRuns: 400 },
    );
  });
});

describe("artifactSlugChanges", () => {
  it("leaves exactly the projected (designation, slug) rows and writes nothing when they already match", () => {
    const ids = fc.constantFrom("a", "b", "c", "d", "e");
    const slugs = fc.constantFrom("klein", "klein-2", "melissa");
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.record({ entityNameId: ids, slug: slugs }), { selector: (row) => row.entityNameId }),
        fc.array(fc.record({ entityNameId: ids, slug: slugs }), { maxLength: 7 }),
        (projected, existingRows) => {
          const existing = existingRows.map((row, index) => ({ ...row, id: `row-${index}` }));
          const { staleIds, missing } = artifactSlugChanges(existing, projected);
          const stale = new Set(staleIds);
          const after = [...existing.filter((row) => !stale.has(row.id)), ...missing];
          expect(after.map((row) => `${row.entityNameId}|${row.slug}`).sort()).toEqual(
            projected.map((row) => `${row.entityNameId}|${row.slug}`).sort(),
          );
          const again = artifactSlugChanges(after.map((row, index) => ({ ...row, id: `again-${index}` })), projected);
          expect(again).toEqual({ staleIds: [], missing: [] });
        },
      ),
      { numRuns: 400 },
    );
  });
});

describe("projectArtifactSlugs against the former implementation", () => {
  it("ends with the same (book, designation, slug) rows from any prior table", async () => {
    await fc.assert(
      fc.asyncProperty(world.chain(priorTable), async (prior) => {
        const start = await buildPriorTable(prior);
        const referenceTable = start.map((row) => ({ ...row }));
        const reference = await referenceProjectArtifactSlugs(slugDatabase(prior.current, referenceTable).db, BOOK);
        const table = start.map((row) => ({ ...row }));
        const result = await projectArtifactSlugs(slugDatabase(prior.current, table).db, BOOK);
        expect(tableState(table)).toEqual(tableState(referenceTable));
        expect({
          designations: result.designations,
          publicUrls: result.publicUrls,
          ladderedUrls: result.ladderedUrls,
        }).toEqual(reference);
        // Idempotent: a second run over an unchanged corpus writes nothing.
        const { db, statements } = slugDatabase(prior.current, table);
        const again = await projectArtifactSlugs(db, BOOK);
        expect([again.rowsDeleted, again.rowsInserted]).toEqual([0, 0]);
        expect(statements.some((statement) => !statement.startsWith("select"))).toBe(false);
      }),
      {
        numRuns: 300,
        examples: [[{
          // Two "Klein"s tied at Chapter 1; only a Chapter 2 observation can
          // break the tie, and it must not count at Chapter 1.
          current: {
            designations: [
              { id: "name-00", entity: 0, name: 0, chapter: 1, book: BOOK },
              { id: "name-01", entity: 1, name: 0, chapter: 1, book: BOOK },
              { id: "name-02", entity: 1, name: 0, chapter: 2, book: BOOK },
            ],
            observations: [{ entity: 1, chapter: 2 }, { entity: 0, chapter: 1 }],
          },
          through: 1,
          reassigned: [],
          rewritten: [],
          dropped: [],
        }]],
      },
    );
  });
});
