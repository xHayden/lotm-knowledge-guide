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
 * historian's output at all.
 *
 * Opt-in: set RETRIEVAL_ORDER_TEST_DATABASE to a migrated scratch database on
 * the local endpoint. Every fixture row is rolled back; the corpus databases
 * and `postgres` are refused.
 */
import { randomUUID } from "node:crypto";
import fc from "fast-check";
import {
  books,
  createDatabase,
  createReaderScope,
  documents,
  entities,
  searchDocuments,
  searchReaderSemanticLane,
  type Database,
} from "@lotm/db";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import runtimeDefaults from "../../../../config/runtime-defaults.json" with {
  type: "json",
};
import { semanticPriorProbe } from "./historian";

const scratch = process.env.RETRIEVAL_ORDER_TEST_DATABASE;
const DIMENSIONS = 1024;
const SCOPE_CHAPTER = 3;

function scratchDatabase(name: string) {
  if (
    !/^[a-z0-9_]+$/u.test(name) ||
    name === "postgres" ||
    /^lotm_(batched_closed_loop|agent)_/u.test(name)
  ) {
    throw new Error("RETRIEVAL_ORDER_TEST_DATABASE_REFUSED");
  }
  const url = new URL(process.env.DATABASE_URL ?? runtimeDefaults.databaseUrl);
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
    throw new Error("RETRIEVAL_ORDER_TEST_ENDPOINT_NOT_LOCAL");
  }
  url.pathname = `/${name}`;
  return createDatabase(url.toString(), { maxConnections: 1 });
}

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

class Rollback extends Error {}

interface Observed {
  distances: Map<string, number>;
  historian: Array<{ entityId: string; body: string; distance: number }>;
  historianWithoutTiebreak: Array<{ entityId: string; body: string; distance: number }>;
  reader: Array<{ id: string; entityId: string | null; body: string; chapter: number; distance: number }>;
}

/** Inserts the corpus in `order`, runs every query, then rolls back. */
async function observe(
  db: Database,
  corpus: Corpus,
  entityIds: string[],
  order: number[],
): Promise<Observed> {
  const ids = { book: randomUUID(), document: randomUUID() };
  let observed: Observed | undefined;
  await db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    await tx.insert(books).values({ id: ids.book, slug: `retrieval-order-${ids.book}`, title: "Retrieval order fixture" });
    await tx.insert(documents).values({ id: ids.document, bookId: ids.book, spineIndex: 1,
      sourcePath: "fixture-chapter-1", kind: "chapter", canonicalChapter: 1, contentHash: ids.document });
    await tx.insert(entities).values(entityIds.map((id) => ({ id, bookId: ids.book,
      sourceDocumentId: ids.document, originChapter: 1 })));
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
        sourceClaimId: randomUUID(),
        title: "Fixture",
        body: doc.body,
        contentHash: doc.id,
        embedding: vectorAt(doc.rank),
        publicationState: "published" as const,
      };
    }));
    const distanceRows = await tx
      .select({ id: searchDocuments.id, distance: sql<number>`${searchDocuments.embedding} <=> ${JSON.stringify(query)}::vector` })
      .from(searchDocuments)
      .where(eq(searchDocuments.bookId, ids.book));
    const scope = createReaderScope({ bookId: ids.book, bookSlug: "fixture",
      requestedChapter: SCOPE_CHAPTER, publishedThroughChapter: SCOPE_CHAPTER });
    observed = {
      distances: new Map(distanceRows.map((row) => [row.id, Number(row.distance)])),
      historian: await semanticPriorProbe(database, scope, query, corpus.candidateLimit, true),
      historianWithoutTiebreak: await semanticPriorProbe(database, scope, query, corpus.candidateLimit, false),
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
  const ordered = corpus.docs.filter((doc) => doc.chapter <= SCOPE_CHAPTER).sort(totalOrder);
  const window = ordered.slice(0, Math.max(corpus.candidateLimit * 6, 200));
  const nearestByEntity = new Map<number, Doc>();
  for (const doc of window) if (!nearestByEntity.has(doc.entity)) nearestByEntity.set(doc.entity, doc);
  const historian = [...nearestByEntity.values()]
    .map((doc) => ({ entityId: entityIds[doc.entity]!, body: doc.body, distance: distances.get(doc.id)! }))
    .sort((left, right) => left.distance - right.distance || compareText(left.entityId, right.entityId))
    .slice(0, corpus.candidateLimit);
  const reader = ordered.slice(0, corpus.readerLimit).map((doc) => ({
    id: doc.id, entityId: entityIds[doc.entity]!, body: doc.body, chapter: doc.chapter, distance: distances.get(doc.id)!,
  }));
  return { historian, reader };
}

describe.skipIf(!scratch)("vector retrieval total order (live pgvector)", () => {
  it("returns the total order for tied embeddings whatever the heap order", async () => {
    const { db, connection } = scratchDatabase(scratch!);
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
    const { db, connection } = scratchDatabase(scratch!);
    try {
      await fc.assert(
        fc.asyncProperty(untiedCorpus, async (corpus) => {
          const entityIds = Array.from({ length: 10 }, () => randomUUID());
          const observed = await observe(db, corpus, entityIds, corpus.order);
          expect(new Set(observed.distances.values()).size).toBe(corpus.docs.length);
          const expected = reference(corpus, entityIds, observed.distances);
          expect(observed.historianWithoutTiebreak).toEqual(observed.historian);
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
    const { db, connection } = scratchDatabase(scratch!);
    try {
      // 195 near documents of one entity, then ten identical embeddings on
      // ten entities: five of the ten fit the 200-document window.
      const docs: Doc[] = [
        ...Array.from({ length: 195 }, (_, index) => ({ entity: 0, rank: index % 20, chapter: 1 })),
        ...Array.from({ length: 10 }, (_, index) => ({ entity: index + 1, rank: 30, chapter: 1 })),
      ].map((shape, index) => ({ ...shape, id: randomUUID(), body: `fixture body ${index}` }));
      const corpus: Corpus = { docs, candidateLimit: 32, readerLimit: 200, order: docs.map((_, index) => index) };
      const entityIds = Array.from({ length: 11 }, () => randomUUID());
      const forward = await observe(db, corpus, entityIds, corpus.order);
      const reversed = await observe(db, corpus, entityIds, [...corpus.order].reverse());
      expect(forward.historianWithoutTiebreak).not.toEqual(reversed.historianWithoutTiebreak);
      expect(forward.historian).toEqual(reversed.historian);
      expect(forward.historian).toEqual(reference(corpus, entityIds, forward.distances).historian);
    } finally {
      await connection.end();
    }
  }, 120_000);
});
