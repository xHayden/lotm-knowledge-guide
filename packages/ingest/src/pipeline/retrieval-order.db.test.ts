/**
 * Vector retrieval order against a live Postgres + pgvector.
 *
 * Exact embedding ties are common in the corpus (identical title and body
 * text embeds identically), and Postgres returns tied rows in whatever order
 * its scan meets them. These properties insert one generated corpus twice, in
 * opposite heap orders, and require the historian's prior probe (with
 * RETRIEVAL_TOTAL_ORDER on) and the reader's semantic lane to return exactly
 * what a reference model of the total order (distance, earliest visible
 * chapter, document id) returns. Without ties, the flag must not change the
 * historian's output at all. The historian's rank-first statement
 * (SEMANTIC_PROBE_RANK_FIRST) must return the exact statement's rows, with
 * retracted and republished claims, and fall back exactly when its ranked
 * prefix cannot prove them.
 *
 * Opt-in: set RETRIEVAL_ORDER_TEST_DATABASE to a migrated scratch database on
 * the local endpoint. Every fixture row is rolled back; the shared guard
 * (`@lotm/db/test-support/live-database`) refuses `postgres`, run databases
 * and any database that already holds knowledge or a search document.
 */
import { randomUUID } from "node:crypto";
import fc from "fast-check";
import {
  books,
  claimAdjudications,
  createReaderScope,
  documents,
  entities,
  searchDocuments,
  searchReaderSemanticLane,
  type Database,
} from "@lotm/db";
import { localTestDatabaseUrl, openScratchDatabase } from "@lotm/db/test-support/live-database";
import { eq, sql, type SQL } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import runtimeDefaults from "../../../../config/runtime-defaults.json" with {
  type: "json",
};
import { semanticPriorProbe } from "./historian";

const scratch = process.env.RETRIEVAL_ORDER_TEST_DATABASE;
const DIMENSIONS = 1024;
const SCOPE_CHAPTER = 3;

const scratchDatabase = (name: string) =>
  openScratchDatabase(localTestDatabaseUrl(name, process.env.DATABASE_URL ?? runtimeDefaults.databaseUrl));

/** Unit vector at `rank` hundredths of a radian from the query axis. */
function vectorAt(rank: number) {
  const vector = new Array<number>(DIMENSIONS).fill(0);
  vector[0] = Math.cos(rank / 100);
  vector[1] = Math.sin(rank / 100);
  return vector;
}
const query = vectorAt(0);

interface Doc {
  id: string;
  entity: number;
  rank: number;
  chapter: number;
  body: string;
}
interface Corpus {
  docs: Doc[];
  candidateLimit: number;
  readerLimit: number;
  /** Heap order of the first insertion; the second inserts it reversed. */
  order: number[];
  /** Latest adjudication of each document's claim; absent means none. */
  adjudications?: Map<number, "retract" | "republish">;
}

const uuidList = (length: number) =>
  fc.uniqueArray(fc.uuid({ version: 4 }), { minLength: length, maxLength: length });

const chapter = fc.integer({ min: 1, max: SCOPE_CHAPTER });

/**
 * A few entities own the nearest documents, so the 200-document probe window
 * holds few distinct entities; then one group of identical embeddings, owned
 * by several entities (some twice, with different bodies), straddles the
 * window's edge; then farther documents.
 */
const tiedCorpus: fc.Arbitrary<Corpus> = fc
  .record({
    bulk: fc.integer({ min: 188, max: 199 }),
    extraTies: fc.integer({ min: 1, max: 12 }),
    far: fc.integer({ min: 0, max: 4 }),
  })
  .chain(({ bulk, extraTies, far }) => {
    const ties = 200 - bulk + extraTies;
    const total = bulk + ties + far;
    return fc.record({
      bulk: fc.array(fc.record({ entity: fc.nat(2), rank: fc.integer({ min: 0, max: 20 }), chapter }),
        { minLength: bulk, maxLength: bulk }),
      ties: fc.array(fc.record({ entity: fc.integer({ min: 3, max: 9 }), chapter }),
        { minLength: ties, maxLength: ties }),
      far: fc.array(fc.record({ entity: fc.integer({ min: 3, max: 9 }), rank: fc.integer({ min: 40, max: 45 }), chapter }),
        { minLength: far, maxLength: far }),
      ids: uuidList(total),
      keys: fc.array(fc.nat(), { minLength: total, maxLength: total }),
      candidateLimit: fc.integer({ min: 4, max: 33 }),
    }).map((drawn) => {
      const shapes = [
        ...drawn.bulk,
        ...drawn.ties.map((tie) => ({ ...tie, rank: 30 })),
        ...drawn.far,
      ];
      return {
        docs: shapes.map((shape, index) => ({
          ...shape,
          id: drawn.ids[index]!,
          body: `fixture body ${index}`,
        })),
        candidateLimit: drawn.candidateLimit,
        readerLimit: bulk + 1,
        order: shapes.map((_, index) => index)
          .sort((left, right) => drawn.keys[left]! - drawn.keys[right]! || left - right),
      };
    });
  });

/** Every distance distinct: no ties anywhere. */
const untiedCorpus: fc.Arbitrary<Corpus> = fc
  .integer({ min: 201, max: 215 })
  .chain((total) => fc.record({
    ranks: fc.shuffledSubarray([...Array(total).keys()], { minLength: total, maxLength: total }),
    entities: fc.array(fc.nat(9), { minLength: total, maxLength: total }),
    chapters: fc.array(chapter, { minLength: total, maxLength: total }),
    ids: uuidList(total),
    keys: fc.array(fc.nat(), { minLength: total, maxLength: total }),
    candidateLimit: fc.integer({ min: 4, max: 33 }),
  }))
  .map((drawn) => ({
    docs: drawn.ranks.map((rank, index) => ({
      id: drawn.ids[index]!,
      entity: drawn.entities[index]!,
      rank,
      chapter: drawn.chapters[index]!,
      body: `fixture body ${index}`,
    })),
    candidateLimit: drawn.candidateLimit,
    readerLimit: 150,
    order: drawn.ranks.map((_, index) => index)
      .sort((left, right) => drawn.keys[left]! - drawn.keys[right]! || left - right),
  }));

/**
 * Enough visible documents to fill the rank-first prefix (400), heavy exact
 * ties across both cuts, a few documents past the scope chapter, and claims
 * retracted (or retracted, then republished) at a drawn rate. Rates near one
 * half leave the prefix's survivors on either side of the 200-document window.
 */
const adjudicatedCorpus: fc.Arbitrary<Corpus> = fc
  .record({
    visible: fc.integer({ min: 380, max: 470 }),
    hidden: fc.integer({ min: 0, max: 12 }),
  })
  .chain(({ visible, hidden }) => {
    const total = visible + hidden;
    return fc.record({
      ranks: fc.array(fc.integer({ min: 0, max: 90 }), { minLength: total, maxLength: total }),
      entities: fc.array(fc.nat(9), { minLength: total, maxLength: total }),
      chapters: fc.array(chapter, { minLength: visible, maxLength: visible }),
      ids: uuidList(total),
      keys: fc.array(fc.nat(), { minLength: total, maxLength: total }),
      candidateLimit: fc.integer({ min: 4, max: 33 }),
      retractRate: fc.constantFrom(0, 0.1, 0.45, 0.5, 0.55, 0.9),
      draws: fc.array(fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
        { minLength: total, maxLength: total }),
      republished: fc.array(fc.boolean(), { minLength: total, maxLength: total }),
    }).map((drawn) => {
      const adjudications = new Map<number, "retract" | "republish">();
      drawn.draws.forEach((draw, index) => {
        if (draw < drawn.retractRate) adjudications.set(index, "retract");
        else if (draw < drawn.retractRate + 0.05 && drawn.republished[index]) {
          adjudications.set(index, "republish");
        }
      });
      return {
        docs: drawn.ranks.map((rank, index) => ({
          id: drawn.ids[index]!,
          entity: drawn.entities[index]!,
          rank,
          chapter: drawn.chapters[index] ?? SCOPE_CHAPTER + 1,
          body: `fixture body ${index}`,
        })),
        candidateLimit: drawn.candidateLimit,
        readerLimit: 1,
        order: drawn.ranks.map((_, index) => index)
          .sort((left, right) => drawn.keys[left]! - drawn.keys[right]! || left - right),
        adjudications,
      };
    });
  });

class Rollback extends Error {}

type ProbeRow = { entityId: string; body: string; distance: number };
interface Observed {
  distances: Map<string, number>;
  /** Default arms: total order, rank-first. */
  historian: ProbeRow[];
  /** Statements the rank-first probe sent: 1, or 2 after a fallback. */
  historianStatements: number;
  historianExact: ProbeRow[];
  historianWithoutTiebreak: ProbeRow[];
  reader: Array<{ id: string; entityId: string | null; body: string; chapter: number; distance: number }>;
}

/**
 * Runs `before`, inserts the corpus in `order`, runs every query, then rolls
 * everything back.
 */
async function observe(
  db: Database,
  corpus: Corpus,
  entityIds: string[],
  order: number[],
  before?: (database: Database) => Promise<void>,
): Promise<Observed> {
  const ids = { book: randomUUID(), document: randomUUID() };
  let observed: Observed | undefined;
  await db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    await before?.(database);
    await tx.insert(books).values({ id: ids.book, slug: `retrieval-order-${ids.book}`, title: "Retrieval order fixture" });
    await tx.insert(documents).values({ id: ids.document, bookId: ids.book, spineIndex: 1,
      sourcePath: "fixture-chapter-1", kind: "chapter", canonicalChapter: 1, contentHash: ids.document });
    await tx.insert(entities).values(entityIds.map((id) => ({ id, bookId: ids.book,
      sourceDocumentId: ids.document, originChapter: 1 })));
    const claimIds = corpus.docs.map(() => randomUUID());
    await tx.insert(searchDocuments).values(order.map((index) => {
      const doc = corpus.docs[index]!;
      return {
        id: doc.id,
        bookId: ids.book,
        entityId: entityIds[doc.entity]!,
        sourceDocumentId: ids.document,
        originChapter: 1,
        visibleFromChapter: doc.chapter,
        documentKind: "observation" as const,
        sourceClaimKind: "observation" as const,
        sourceClaimId: claimIds[index]!,
        title: "Fixture",
        body: doc.body,
        contentHash: doc.id,
        embedding: vectorAt(doc.rank),
        publicationState: "published" as const,
      };
    }));
    // A republished claim was retracted first: only the latest action counts.
    const adjudicated = [...(corpus.adjudications ?? new Map())];
    const at = (second: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, second));
    if (adjudicated.length > 0) {
      await tx.insert(claimAdjudications).values(adjudicated.flatMap(([index, latest]) => {
        const row = { bookId: ids.book, claimKind: "observation" as const,
          claimId: claimIds[index]!, reasonCode: "fixture" };
        return latest === "retract"
          ? [{ ...row, action: "retract" as const, recordedAt: at(1) }]
          : [{ ...row, action: "retract" as const, recordedAt: at(1) },
            { ...row, action: "publish" as const, recordedAt: at(2) }];
      }));
    }
    const distanceRows = await tx
      .select({ id: searchDocuments.id, distance: sql<number>`${searchDocuments.embedding} <=> ${JSON.stringify(query)}::vector` })
      .from(searchDocuments)
      .where(eq(searchDocuments.bookId, ids.book));
    const scope = createReaderScope({ bookId: ids.book, bookSlug: "fixture",
      requestedChapter: SCOPE_CHAPTER, publishedThroughChapter: SCOPE_CHAPTER });
    let historianStatements = 0;
    const counting = {
      execute: (statement: SQL) => {
        historianStatements += 1;
        return database.execute(statement);
      },
    } as unknown as Database;
    observed = {
      distances: new Map(distanceRows.map((row) => [row.id, Number(row.distance)])),
      historian: await semanticPriorProbe(counting, scope, query, corpus.candidateLimit, true, true),
      historianStatements,
      historianExact: await semanticPriorProbe(database, scope, query, corpus.candidateLimit, true, false),
      historianWithoutTiebreak: await semanticPriorProbe(database, scope, query, corpus.candidateLimit, false, true),
      reader: await searchReaderSemanticLane(database, scope, query, corpus.readerLimit),
    };
    throw new Rollback();
  }).catch((error: unknown) => {
    if (!(error instanceof Rollback)) throw error;
  });
  return observed!;
}

const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

/** The total order, applied in memory to every eligible document. */
function reference(corpus: Corpus, entityIds: string[], distances: Map<string, number>) {
  const totalOrder = (left: Doc, right: Doc) =>
    distances.get(left.id)! - distances.get(right.id)! ||
    left.chapter - right.chapter ||
    compareText(left.id, right.id);
  const visible = corpus.docs.filter((doc) => doc.chapter <= SCOPE_CHAPTER).sort(totalOrder);
  const retracted = new Set([...(corpus.adjudications ?? new Map())]
    .filter(([, latest]) => latest === "retract")
    .map(([index]) => corpus.docs[index]!.id));
  const ordered = visible.filter((doc) => !retracted.has(doc.id));
  const windowSize = Math.max(corpus.candidateLimit * 6, 200);
  const window = ordered.slice(0, windowSize);
  // The rank-first statement proves its window from the nearest 2 × window
  // visible documents, whatever their adjudications; else it falls back.
  const prefix = visible.slice(0, windowSize * 2);
  const proven = prefix.filter((doc) => !retracted.has(doc.id)).length >= windowSize ||
    visible.length < windowSize * 2;
  const nearestByEntity = new Map<number, Doc>();
  for (const doc of window) if (!nearestByEntity.has(doc.entity)) nearestByEntity.set(doc.entity, doc);
  const historian = [...nearestByEntity.values()]
    .map((doc) => ({ entityId: entityIds[doc.entity]!, body: doc.body, distance: distances.get(doc.id)! }))
    .sort((left, right) => left.distance - right.distance || compareText(left.entityId, right.entityId))
    .slice(0, corpus.candidateLimit);
  const reader = ordered.slice(0, corpus.readerLimit).map((doc) => ({
    id: doc.id, entityId: entityIds[doc.entity]!, body: doc.body, chapter: doc.chapter, distance: distances.get(doc.id)!,
  }));
  return { historian, reader, historianStatements: proven ? 1 : 2 };
}

describe.skipIf(!scratch)("vector retrieval total order (live pgvector)", () => {
  it("returns the total order for tied embeddings whatever the heap order", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    try {
      await fc.assert(
        fc.asyncProperty(tiedCorpus, async (corpus) => {
          const entityIds = Array.from({ length: 10 }, () => randomUUID());
          const forward = await observe(db, corpus, entityIds, corpus.order);
          const reversed = await observe(db, corpus, entityIds, [...corpus.order].reverse());
          const expected = reference(corpus, entityIds, forward.distances);
          expect(reversed.distances).toEqual(forward.distances);
          expect(forward.historian).toEqual(expected.historian);
          expect(reversed.historian).toEqual(expected.historian);
          expect(forward.historianExact).toEqual(expected.historian);
          expect(reversed.historianExact).toEqual(expected.historian);
          expect(forward.reader).toEqual(expected.reader);
          expect(reversed.reader).toEqual(expected.reader);
        }),
        { numRuns: 12 },
      );
    } finally {
      await connection.end();
    }
  }, 300_000);

  it("changes nothing when no two documents tie", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    try {
      await fc.assert(
        fc.asyncProperty(untiedCorpus, async (corpus) => {
          const entityIds = Array.from({ length: 10 }, () => randomUUID());
          const observed = await observe(db, corpus, entityIds, corpus.order);
          expect(new Set(observed.distances.values()).size).toBe(corpus.docs.length);
          const expected = reference(corpus, entityIds, observed.distances);
          expect(observed.historianWithoutTiebreak).toEqual(observed.historian);
          expect(observed.historianExact).toEqual(observed.historian);
          expect(observed.historian).toEqual(expected.historian);
          expect(observed.reader).toEqual(expected.reader);
        }),
        { numRuns: 6 },
      );
    } finally {
      await connection.end();
    }
  }, 300_000);

  it("shows the hole: without the tiebreak, heap order picks the tied survivors", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    try {
      // 195 near documents of one entity, then ten identical embeddings on
      // ten entities: five of the ten fit the 200-document window.
      const docs: Doc[] = [
        ...Array.from({ length: 195 }, (_, index) => ({ entity: 0, rank: index % 20, chapter: 1 })),
        ...Array.from({ length: 10 }, (_, index) => ({ entity: index + 1, rank: 30, chapter: 1 })),
      ].map((shape, index) => ({ ...shape, id: randomUUID(), body: `fixture body ${index}` }));
      const corpus: Corpus = { docs, candidateLimit: 32, readerLimit: 200, order: docs.map((_, index) => index) };
      const entityIds = Array.from({ length: 11 }, () => randomUUID());
      // Without the tiebreak, tied rows keep the order the scan delivers them
      // in, so the hole shows only when that is heap order: pin a serial,
      // unsynchronized sequential scan. Left to the planner, a scratch table
      // whose last vacuum counted no live tuples over many dead pages
      // estimates one row and full-scans search_documents_identity_idx. This
      // fixture's content hash is the document id, so both heap orders then
      // reach the sort in id order and tie alike. The production statements
      // run under the same pin and must still agree.
      const heapOrderScan = async (database: Database) => {
        await database.execute(sql`set local enable_indexscan = off`);
        await database.execute(sql`set local enable_bitmapscan = off`);
        await database.execute(sql`set local max_parallel_workers_per_gather = 0`);
        await database.execute(sql`set local synchronize_seqscans = off`);
      };
      const forward = await observe(db, corpus, entityIds, corpus.order, heapOrderScan);
      const reversed = await observe(db, corpus, entityIds, [...corpus.order].reverse(), heapOrderScan);
      expect(forward.historianWithoutTiebreak).not.toEqual(reversed.historianWithoutTiebreak);
      expect(forward.historian).toEqual(reversed.historian);
      expect(forward.historian).toEqual(reference(corpus, entityIds, forward.distances).historian);
    } finally {
      await connection.end();
    }
  }, 120_000);

  it("ranks first and returns the exact rows under retractions", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    const paths = { proven: 0, fallback: 0 };
    try {
      await fc.assert(
        fc.asyncProperty(adjudicatedCorpus, async (corpus) => {
          const entityIds = Array.from({ length: 10 }, () => randomUUID());
          const observed = await observe(db, corpus, entityIds, corpus.order);
          const expected = reference(corpus, entityIds, observed.distances);
          expect(observed.historianExact).toEqual(expected.historian);
          expect(observed.historian).toEqual(expected.historian);
          expect(observed.historianStatements).toBe(expected.historianStatements);
          paths[expected.historianStatements === 1 ? "proven" : "fallback"] += 1;
        }),
        { numRuns: 16 },
      );
    } finally {
      await connection.end();
    }
    expect(paths.proven).toBeGreaterThan(0);
  }, 600_000);

  it("falls back exactly when one survivor short of the window", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    try {
      // 450 distinct distances. With the nearest k retracted, the 400-document
      // prefix keeps 400 - k survivors: k = 200 proves the 200-document
      // window, k = 201 does not.
      const docs: Doc[] = Array.from({ length: 450 }, (_, index) => ({
        id: randomUUID(), entity: index % 10, rank: index / 2, chapter: 1 + (index % SCOPE_CHAPTER),
        body: `fixture body ${index}`,
      }));
      const entityIds = Array.from({ length: 10 }, () => randomUUID());
      for (const [retracted, statements] of [[200, 1], [201, 2], [450, 2]] as const) {
        const corpus: Corpus = {
          docs, candidateLimit: 32, readerLimit: 1, order: docs.map((_, index) => index),
          adjudications: new Map(docs.slice(0, retracted).map((_, index) => [index, "retract" as const])),
        };
        const observed = await observe(db, corpus, entityIds, corpus.order);
        const expected = reference(corpus, entityIds, observed.distances);
        expect(expected.historianStatements).toBe(statements);
        expect(observed.historianStatements).toBe(statements);
        expect(observed.historian).toEqual(expected.historian);
        expect(observed.historianExact).toEqual(expected.historian);
      }
    } finally {
      await connection.end();
    }
  }, 300_000);

  it("keeps the rank-first and exact rows when a vector index could order the scan", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    try {
      // There is no vector index. An approximate one returns at most
      // `ef_search` rows: a short prefix the "every eligible document"
      // certificate would accept. The prefix, and the exact statement a failed
      // certificate falls back to, order by a function call, which no index
      // can supply. (Forced onto such an index, the former `<=>` probe
      // returned 4 of 32.) Forty entities, so a short prefix cannot still hold
      // the nearest 32.
      const docs: Doc[] = Array.from({ length: 450 }, (_, index) => ({
        id: randomUUID(), entity: index % 40, rank: index / 2, chapter: 1 + (index % SCOPE_CHAPTER),
        body: `fixture body ${index}`,
      }));
      const corpus: Corpus = { docs, candidateLimit: 32, readerLimit: 60, order: docs.map((_, index) => index) };
      const entityIds = Array.from({ length: 40 }, () => randomUUID());
      const forceIndex = async (database: Database) => {
        // Before any insert: deferred triggers block DDL on a written table.
        await database.execute(sql`create index retrieval_order_fixture_hnsw
          on ${searchDocuments} using hnsw (embedding vector_cosine_ops)`);
        await database.execute(sql`set local enable_seqscan = off`);
        await database.execute(sql`set local enable_bitmapscan = off`);
        await database.execute(sql`set local enable_sort = off`);
        await database.execute(sql`set local hnsw.ef_search = 10`);
      };
      const observed = await observe(db, corpus, entityIds, corpus.order, forceIndex);
      const expected = reference(corpus, entityIds, observed.distances);
      expect(expected.historian).toHaveLength(32);
      expect(expected.historianStatements).toBe(1);
      expect(observed.historianStatements).toBe(1);
      expect(observed.historian).toEqual(expected.historian);
      expect(observed.historianExact).toEqual(expected.historian);
      expect(observed.historianWithoutTiebreak).toEqual(expected.historian); // distinct distances: no ties
      expect(observed.reader).toEqual(expected.reader);
      // The nearest 250 retracted: the prefix's 150 survivors cannot prove the
      // 200-document window, so the default probe falls back to the exact
      // statement, which must still return the exact rows.
      const retracted: Corpus = { ...corpus,
        adjudications: new Map(docs.slice(0, 250).map((_, index) => [index, "retract" as const])) };
      const fallback = await observe(db, retracted, entityIds, retracted.order, forceIndex);
      const exact = reference(retracted, entityIds, fallback.distances);
      expect(exact.historian).toHaveLength(32);
      expect(exact.historianStatements).toBe(2);
      expect(fallback.historianStatements).toBe(2);
      expect(fallback.historian).toEqual(exact.historian);
      expect(fallback.historianExact).toEqual(exact.historian);
      expect(fallback.historianWithoutTiebreak).toEqual(exact.historian);
    } finally {
      await connection.end();
    }
  }, 120_000);
});
