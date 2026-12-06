/**
 * The reader's semantic lane against a live Postgres + pgvector.
 *
 * `searchReaderSemanticLane` (READER_SEMANTIC_PREFIX, default on) answers from
 * a ranked prefix of twice the limit when it can prove that prefix holds the
 * full sort's rows, and otherwise runs the full sort. Both arms must return
 * exactly what a reference model returns: every eligible document sorted in
 * memory by the total order (distance, earliest visible chapter, id), then
 * filtered by claim status, then cut at the limit. The generated corpora tie
 * heavily across both cuts, hide documents past the reader's chapter, in
 * another book, unpublished, unembedded or name-kind (all near the query), and
 * retract, supersede, or retract then republish claims at rates around one
 * half. Each corpus is inserted in two opposite heap orders. Deterministic
 * cases pin the certificate's edges, a tie across the prefix's cut, and a
 * vector index the planner is pushed onto. The lane has no OFFSET, so there
 * is no later page to cover.
 *
 * Opt-in: set RETRIEVAL_ORDER_TEST_DATABASE to a migrated, empty scratch
 * database on the local endpoint. Every fixture row is rolled back; `postgres`,
 * the closed-loop and legacy databases, and any database that holds a search
 * document are refused.
 */
import { randomUUID } from "node:crypto";
import fc from "fast-check";
import { eq, sql, type SQL } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import runtimeDefaults from "../../../../config/runtime-defaults.json" with {
  type: "json",
};
import { createDatabase, type Database } from "../client";
import {
  books,
  claimAdjudications,
  documents,
  entities,
  searchDocuments,
} from "../schema";
import { searchReaderSemanticLane, type ReaderSemanticLaneRow } from "./repository";
import { createReaderScope } from "./scope";

const scratch = process.env.RETRIEVAL_ORDER_TEST_DATABASE;
const DIMENSIONS = 1024;
const SCOPE_CHAPTER = 3;

async function scratchDatabase(name: string) {
  if (
    !/^[a-z0-9_]+$/u.test(name) ||
    name === "postgres" ||
    /^lotm_(batched_closed_loop|legacy)_/u.test(name)
  ) {
    throw new Error("RETRIEVAL_ORDER_TEST_DATABASE_REFUSED");
  }
  const url = new URL(process.env.DATABASE_URL ?? runtimeDefaults.databaseUrl);
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
    throw new Error("RETRIEVAL_ORDER_TEST_ENDPOINT_NOT_LOCAL");
  }
  url.pathname = `/${name}`;
  const database = createDatabase(url.toString(), { maxConnections: 1 });
  const [held] = await database.db.select({ id: searchDocuments.id }).from(searchDocuments).limit(1);
  if (held) {
    await database.connection.end();
    throw new Error("RETRIEVAL_ORDER_TEST_DATABASE_NOT_EMPTY");
  }
  return database;
}

/** Unit vector at `rank` hundredths of a radian from the query axis. */
function vectorAt(rank: number) {
  const vector = new Array<number>(DIMENSIONS).fill(0);
  vector[0] = Math.cos(rank / 100);
  vector[1] = Math.sin(rank / 100);
  return vector;
}
const query = vectorAt(0);

type Hidden = "later" | "book" | "candidate" | "unembedded" | "name";
type Adjudication = "retract" | "supersede" | "republish";
interface Doc {
  id: string;
  entity: number | null;
  /** Null: the zero vector, whose cosine distance is NaN. */
  rank: number | null;
  chapter: number;
  /** Snapshots carry no claim, so no adjudication applies. */
  kind: "observation" | "snapshot";
  hidden: Hidden | null;
  adjudication: Adjudication | null;
  body: string;
}
interface Corpus {
  docs: Doc[];
  limit: number;
  /** Heap order of the first insertion; the second inserts it reversed. */
  order: number[];
}

const nearRank = fc.integer({ min: 0, max: 12 });

/**
 * About `limit` to `4 × limit` visible documents on a dozen distinct ranks, so
 * ties straddle the limit and the prefix; a few hidden documents, all near.
 */
const corpusArbitrary: fc.Arbitrary<Corpus> = fc
  .record({
    limit: fc.integer({ min: 1, max: 40 }),
    scale: fc.double({ min: 0.8, max: 4, noNaN: true }),
    hidden: fc.integer({ min: 0, max: 10 }),
    rate: fc.constantFrom(0, 0.1, 0.45, 0.5, 0.55, 0.9),
  })
  .chain(({ limit, scale, hidden, rate }) => {
    const visible = Math.max(1, Math.round(limit * scale));
    const total = visible + hidden;
    return fc.record({
      shapes: fc.array(fc.record({
        entity: fc.option(fc.nat(5), { freq: 8 }),
        rank: fc.option(nearRank, { freq: 30 }),
        chapter: fc.integer({ min: 1, max: SCOPE_CHAPTER }),
        snapshot: fc.nat(9).map((value) => value < 2),
        draw: fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
        how: fc.constantFrom<Adjudication>("retract", "retract", "supersede", "republish"),
      }), { minLength: total, maxLength: total }),
      hiddenKinds: fc.array(fc.constantFrom<Hidden>("later", "book", "candidate", "unembedded", "name"),
        { minLength: hidden, maxLength: hidden }),
      ids: fc.uniqueArray(fc.uuid({ version: 4 }), { minLength: total, maxLength: total }),
      keys: fc.array(fc.nat(), { minLength: total, maxLength: total }),
    }).map((drawn) => ({
      limit,
      docs: drawn.shapes.map((shape, index): Doc => {
        const hiddenKind = index >= visible ? drawn.hiddenKinds[index - visible]! : null;
        const kind = shape.snapshot && hiddenKind !== "name" ? "snapshot" : "observation";
        const adjudicated = kind === "observation" && shape.draw < rate;
        return {
          id: drawn.ids[index]!,
          entity: shape.entity,
          rank: shape.rank,
          chapter: hiddenKind === "later" ? SCOPE_CHAPTER + 1 : shape.chapter,
          kind,
          hidden: hiddenKind,
          // Rates near one half leave the prefix's survivors on either side
          // of the limit; a republished claim is active again.
          adjudication: adjudicated ? shape.how : null,
          body: `invented fixture body ${index}`,
        };
      }),
      order: drawn.shapes.map((_, index) => index)
        .sort((left, right) => drawn.keys[left]! - drawn.keys[right]! || left - right),
    }));
  });

class Rollback extends Error {}

interface Observed {
  distances: Map<string, number>;
  /** Default arm. */
  prefixed: ReaderSemanticLaneRow[];
  /** Statements the default arm sent: 1, or 2 after a fallback. */
  prefixedStatements: number;
  /** READER_SEMANTIC_PREFIX=0. */
  fullSort: ReaderSemanticLaneRow[];
}

/**
 * Runs `before`, inserts the corpus in `order`, runs both arms, then rolls
 * everything back.
 */
async function observe(
  db: Database,
  corpus: Corpus,
  entityIds: string[],
  order: number[],
  before?: (database: Database) => Promise<void>,
): Promise<Observed> {
  const ids = { book: randomUUID(), other: randomUUID(), document: randomUUID(), otherDocument: randomUUID() };
  let observed: Observed | undefined;
  await db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    await before?.(database);
    await tx.insert(books).values([
      { id: ids.book, slug: `semantic-lane-${ids.book}`, title: "Semantic lane fixture" },
      { id: ids.other, slug: `semantic-lane-${ids.other}`, title: "Another fixture book" },
    ]);
    await tx.insert(documents).values([
      { id: ids.document, bookId: ids.book, spineIndex: 1, sourcePath: "fixture-chapter-1",
        kind: "chapter", canonicalChapter: 1, contentHash: ids.document },
      { id: ids.otherDocument, bookId: ids.other, spineIndex: 1, sourcePath: "fixture-chapter-1",
        kind: "chapter", canonicalChapter: 1, contentHash: ids.otherDocument },
    ]);
    await tx.insert(entities).values(entityIds.map((id) => ({
      id, bookId: ids.book, sourceDocumentId: ids.document, originChapter: 1,
    })));
    const claimIds = corpus.docs.map(() => randomUUID());
    if (order.length > 0) await tx.insert(searchDocuments).values(order.map((index) => {
      const doc = corpus.docs[index]!;
      const otherBook = doc.hidden === "book";
      const kind = doc.hidden === "name" ? "entity_name" as const : doc.kind;
      return {
        id: doc.id,
        bookId: otherBook ? ids.other : ids.book,
        entityId: doc.entity === null || otherBook ? null : entityIds[doc.entity]!,
        sourceDocumentId: otherBook ? ids.otherDocument : ids.document,
        originChapter: 1,
        visibleFromChapter: doc.chapter,
        documentKind: kind,
        sourceClaimKind: kind === "snapshot" ? null : kind,
        sourceClaimId: kind === "snapshot" ? null : claimIds[index]!,
        title: "Fixture",
        body: doc.body,
        contentHash: doc.id,
        embedding: doc.hidden === "unembedded"
          ? null
          : doc.rank === null ? new Array<number>(DIMENSIONS).fill(0) : vectorAt(doc.rank),
        publicationState: doc.hidden === "candidate" ? "candidate" as const : "published" as const,
      };
    }));
    // Only the latest action counts: a republished claim was retracted first.
    const at = (second: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, second));
    const adjudications = corpus.docs.flatMap((doc, index): Array<typeof claimAdjudications.$inferInsert> => {
      if (!doc.adjudication) return [];
      const row = { bookId: doc.hidden === "book" ? ids.other : ids.book,
        claimKind: doc.hidden === "name" ? "entity_name" as const : "observation" as const,
        claimId: claimIds[index]!, reasonCode: "fixture" };
      if (doc.adjudication === "supersede") {
        return [{ ...row, action: "supersede", replacementClaimId: randomUUID(), recordedAt: at(1) }];
      }
      return doc.adjudication === "retract"
        ? [{ ...row, action: "retract", recordedAt: at(1) }]
        : [{ ...row, action: "retract", recordedAt: at(1) }, { ...row, action: "publish", recordedAt: at(2) }];
    });
    if (adjudications.length > 0) await tx.insert(claimAdjudications).values(adjudications);
    const distanceRows = await tx
      .select({ id: searchDocuments.id, distance: sql<number>`${searchDocuments.embedding} <=> ${JSON.stringify(query)}::vector` })
      .from(searchDocuments)
      .where(eq(searchDocuments.bookId, ids.book));
    const scope = createReaderScope({ bookId: ids.book, bookSlug: "fixture",
      requestedChapter: SCOPE_CHAPTER, publishedThroughChapter: SCOPE_CHAPTER });
    let prefixedStatements = 0;
    const counting = {
      execute: (statement: SQL) => {
        prefixedStatements += 1;
        return database.execute(statement);
      },
    } as unknown as Database;
    vi.stubEnv("READER_SEMANTIC_PREFIX", undefined);
    const prefixed = await searchReaderSemanticLane(counting, scope, query, corpus.limit);
    vi.stubEnv("READER_SEMANTIC_PREFIX", "0");
    const fullSort = await searchReaderSemanticLane(database, scope, query, corpus.limit);
    vi.unstubAllEnvs();
    observed = {
      distances: new Map(distanceRows.map((row) => [row.id, Number(row.distance)])),
      prefixed,
      prefixedStatements,
      fullSort,
    };
    throw new Rollback();
  }).catch((error: unknown) => {
    if (!(error instanceof Rollback)) throw error;
  });
  return observed!;
}

const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);
/** Postgres float8 order: NaN after every number, equal to NaN. */
const compareDistance = (left: number, right: number) =>
  Number.isNaN(left) ? (Number.isNaN(right) ? 0 : 1) : Number.isNaN(right) ? -1 : left - right;

/** The total order, applied in memory to every eligible document. */
function reference(corpus: Corpus, entityIds: string[], distances: Map<string, number>) {
  const totalOrder = (left: Doc, right: Doc) =>
    compareDistance(distances.get(left.id)!, distances.get(right.id)!) ||
    left.chapter - right.chapter ||
    compareText(left.id, right.id);
  const eligible = corpus.docs.filter((doc) => doc.hidden === null).sort(totalOrder);
  const active = (doc: Doc) => doc.adjudication === null || doc.adjudication === "republish";
  const rows = eligible.filter(active).slice(0, corpus.limit).map((doc) => ({
    id: doc.id,
    entityId: doc.entity === null ? null : entityIds[doc.entity]!,
    body: doc.body,
    chapter: doc.chapter,
    distance: distances.get(doc.id)!,
  }));
  // The prefix proves the rows from the nearest 2 × limit eligible documents,
  // whatever their claims' status; else the full sort runs.
  const prefix = eligible.slice(0, corpus.limit * 2);
  const proven = prefix.filter(active).length >= corpus.limit || eligible.length < corpus.limit * 2;
  return { rows, statements: proven ? 1 : 2 };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.skipIf(!scratch)("reader semantic lane prefix (live pgvector)", () => {
  it("returns the full sort's rows from either arm, whatever the heap order", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    const paths = { proven: 0, fallback: 0 };
    try {
      await fc.assert(
        fc.asyncProperty(corpusArbitrary, async (corpus) => {
          const entityIds = Array.from({ length: 6 }, () => randomUUID());
          const forward = await observe(db, corpus, entityIds, corpus.order);
          const reversed = await observe(db, corpus, entityIds, [...corpus.order].reverse());
          const expected = reference(corpus, entityIds, forward.distances);
          expect(reversed.distances).toEqual(forward.distances);
          for (const observed of [forward, reversed]) {
            expect(observed.fullSort).toEqual(expected.rows);
            expect(observed.prefixed).toEqual(expected.rows);
            expect(observed.prefixedStatements).toBe(expected.statements);
          }
          paths[expected.statements === 1 ? "proven" : "fallback"] += 1;
        }),
        { numRuns: 100 },
      );
    } finally {
      await connection.end();
    }
    expect(paths.proven).toBeGreaterThan(0);
    expect(paths.fallback).toBeGreaterThan(0);
  }, 600_000);

  it("proves at exactly `limit` survivors, falls back one short, and proves a short prefix", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    try {
      const limit = 16;
      const entityIds = Array.from({ length: 6 }, () => randomUUID());
      const docsOf = (count: number) => Array.from({ length: count }, (_, index): Doc => ({
        id: randomUUID(), entity: index % 6, rank: index / 4, chapter: 1 + (index % SCOPE_CHAPTER),
        kind: "observation", hidden: null, adjudication: null, body: `invented fixture body ${index}`,
      }));
      const retracting = (docs: Doc[], count: number) =>
        docs.map((doc, index) => (index < count ? { ...doc, adjudication: "retract" as const } : doc));
      const cases: Array<[string, Doc[], number, number]> = [
        // 40 eligible: the 32-document prefix keeps 32 - k survivors.
        ["16 survivors", retracting(docsOf(40), 16), 1, limit],
        ["15 survivors", retracting(docsOf(40), 17), 2, limit],
        ["none active", retracting(docsOf(40), 40), 2, 0],
        // Exactly 2 × limit eligible: not provably all of them.
        ["prefix exactly full", retracting(docsOf(32), 20), 2, 12],
        // Fewer than 2 × limit eligible: the prefix is every document.
        ["prefix short", retracting(docsOf(31), 20), 1, 11],
        ["prefix short, none active", retracting(docsOf(31), 31), 1, 0],
        ["no documents", [], 1, 0],
      ];
      for (const [name, docs, statements, length] of cases) {
        const corpus: Corpus = { docs, limit, order: docs.map((_, index) => index) };
        const observed = await observe(db, corpus, entityIds, corpus.order);
        const expected = reference(corpus, entityIds, observed.distances);
        expect(expected.statements, name).toBe(statements);
        expect(observed.prefixedStatements, name).toBe(statements);
        expect(expected.rows, name).toHaveLength(length);
        expect(observed.prefixed, name).toEqual(expected.rows);
        expect(observed.fullSort, name).toEqual(expected.rows);
      }
    } finally {
      await connection.end();
    }
  }, 120_000);

  it("keeps the lowest ids of a tie that straddles the prefix", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    try {
      // limit 10, prefix 20: five survivors of 15 near documents, then ten
      // identical embeddings in one chapter across the prefix's cut, then
      // far documents. The answer takes five of the ten, by id.
      const shape = (rank: number, adjudication: Adjudication | null, index: number): Doc => ({
        id: randomUUID(), entity: index % 6, rank, chapter: 2, kind: "observation",
        hidden: null, adjudication, body: `invented fixture body ${index}`,
      });
      const docs = [
        ...Array.from({ length: 15 }, (_, index) => shape(index, index % 3 === 0 ? null : "retract", index)),
        ...Array.from({ length: 10 }, (_, index) => shape(20, null, 15 + index)),
        ...Array.from({ length: 10 }, (_, index) => shape(40, null, 25 + index)),
      ];
      const corpus: Corpus = { docs, limit: 10, order: docs.map((_, index) => index) };
      const entityIds = Array.from({ length: 6 }, () => randomUUID());
      for (const order of [corpus.order, [...corpus.order].reverse()]) {
        const observed = await observe(db, corpus, entityIds, order);
        const expected = reference(corpus, entityIds, observed.distances);
        expect(expected.statements).toBe(1);
        expect(expected.rows.filter((row) => row.distance === expected.rows[9]!.distance)).toHaveLength(5);
        expect(observed.prefixed).toEqual(expected.rows);
        expect(observed.fullSort).toEqual(expected.rows);
      }
    } finally {
      await connection.end();
    }
  }, 120_000);

  it("keeps the exact rows when a vector index could order the scan", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    try {
      // There is no vector index. An approximate one returns at most
      // `ef_search` rows: a short prefix the certificate would accept. The
      // prefix orders by a function call, which no index can supply.
      const docs = Array.from({ length: 200 }, (_, index): Doc => ({
        id: randomUUID(), entity: index % 6, rank: index % 90, chapter: 1 + (index % SCOPE_CHAPTER),
        kind: "observation", hidden: null, adjudication: null, body: `invented fixture body ${index}`,
      }));
      const corpus: Corpus = { docs, limit: 60, order: docs.map((_, index) => index) };
      const entityIds = Array.from({ length: 6 }, () => randomUUID());
      const observed = await observe(db, corpus, entityIds, corpus.order, async (database) => {
        await database.execute(sql`create index semantic_lane_fixture_hnsw
          on ${searchDocuments} using hnsw (embedding vector_cosine_ops)`);
        await database.execute(sql`set local enable_seqscan = off`);
        await database.execute(sql`set local enable_bitmapscan = off`);
        await database.execute(sql`set local enable_sort = off`);
        await database.execute(sql`set local hnsw.ef_search = 10`);
      });
      const expected = reference(corpus, entityIds, observed.distances);
      expect(expected.rows).toHaveLength(60);
      expect(observed.prefixedStatements).toBe(1);
      expect(observed.prefixed).toEqual(expected.rows);
      expect(observed.fullSort).toEqual(expected.rows);
    } finally {
      await connection.end();
    }
  }, 120_000);
});
