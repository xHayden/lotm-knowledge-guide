/**
 * Reader search against a live Postgres, on generated invented corpora.
 *
 * - The candidate lanes (READER_SEARCH_ENTITY_CANDIDATES, default on) equal
 *   an in-memory reference: every eligible document ordered by the lane's
 *   total order, each entity's first, then the first `limit` entities. One
 *   entity dominates most corpora. The document-capped full-text lane (`0`)
 *   equals its own reference. The semantic entity lane gives the same rows
 *   from its prefix and from its exact statement, under both heap orders, and
 *   sends the number of statements its certificate predicts.
 * - Whole searches: a namesake of an entity with many matching documents, and
 *   a page known only through a connection another topic owns, are both
 *   found (and lost again with each flag at 0); with one dominant entity,
 *   every entity with a matching document and a page line is returned when
 *   they fit the limit.
 * - Spoiler differential: at Chapter N, a search over the whole corpus
 *   returns exactly what it returns over the corpus truncated to Chapters
 *   1..N, every result is a page visible at N, and every result line is a
 *   text visible at N.
 *
 * Opt-in: set RETRIEVAL_ORDER_TEST_DATABASE to a migrated, empty scratch
 * database on the local endpoint. Every fixture row is rolled back; the shared
 * guard (`test-support/live-database.ts`) refuses `postgres`, run databases
 * and any database that already holds knowledge or a search document.
 * Invented names and text only.
 */
import { createHash, randomUUID } from "node:crypto";
import fc from "fast-check";
import { eq, sql, type SQL } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import runtimeDefaults from "../../../../config/runtime-defaults.json" with {
  type: "json",
};
import type { Database } from "../client";
import {
  books,
  claimAdjudications,
  documents,
  entities,
  entityNames,
  entitySnapshots,
  evidenceSpans,
  ingestionRuns,
  modelVersions,
  observations,
  searchDocuments,
  sourceBlocks,
  structuredObservations,
} from "../schema";
import type { ReaderSearchResult } from "./contracts";
import {
  searchReaderFullTextLane,
  searchReaderKnowledge,
  searchReaderSemanticEntityLane,
} from "./repository";
import { createReaderScope } from "./scope";
import { localTestDatabaseUrl, openScratchDatabase } from "../test-support/live-database";

const scratch = process.env.RETRIEVAL_ORDER_TEST_DATABASE;
const DIMENSIONS = 1024;
const SCOPE_CHAPTER = 3;
const TOKEN = "lantern";

const scratchDatabase = (name: string) =>
  openScratchDatabase(localTestDatabaseUrl(name, process.env.DATABASE_URL ?? runtimeDefaults.databaseUrl));
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
/** A UUID derived from `seed`, so two insertions of one corpus share ids and tiebreaks. */
const uuidFrom = (seed: string) => {
  const hex = sha256(seed);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

/** Unit vector at `rank` hundredths of a radian from the query axis. */
function vectorAt(rank: number) {
  const vector = new Array<number>(DIMENSIONS).fill(0);
  vector[0] = Math.cos(rank / 100);
  vector[1] = Math.sin(rank / 100);
  return vector;
}
const query = vectorAt(0);

class Rollback extends Error {}

/** Runs `body` in a transaction that is always rolled back. */
async function rolledBack<T>(db: Database, body: (tx: Database) => Promise<T>): Promise<T> {
  let value: T | undefined;
  await db.transaction(async (tx) => {
    value = await body(tx as unknown as Database);
    throw new Rollback();
  }).catch((error: unknown) => {
    if (!(error instanceof Rollback)) throw error;
  });
  return value as T;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

// ---------------------------------------------------------------------------
// The candidate lanes against a reference.

type Hidden = "later" | "book" | "candidate" | "unembedded" | "name" | "unmatched";
type Adjudication = "retract" | "supersede" | "republish";
interface LaneDoc {
  id: string;
  entity: number | null;
  /** How often the body repeats the query token: the text rank, with ties. */
  strength: number;
  /** Null: the zero vector, whose cosine distance is NaN. */
  rank: number | null;
  chapter: number;
  hidden: Hidden | null;
  adjudication: Adjudication | null;
}
interface LaneCorpus {
  limit: number;
  docs: LaneDoc[];
  /** Heap order of the first insertion; the second inserts it reversed. */
  order: number[];
}
const ENTITY_COUNT = 10;

const laneDocShape = (near: boolean) =>
  fc.record({
    // Entity 0 dominates; some documents have no entity.
    entity: fc.oneof(
      { arbitrary: fc.constant<number | null>(0), weight: 6 },
      { arbitrary: fc.integer({ min: 1, max: ENTITY_COUNT - 1 }), weight: 3 },
      { arbitrary: fc.constant<number | null>(null), weight: 1 },
    ),
    strength: fc.integer({ min: 1, max: 3 }),
    rank: fc.option(fc.integer({ min: 0, max: 12 }), { freq: 30 }),
    chapter: fc.integer({ min: 1, max: SCOPE_CHAPTER }),
    hidden: fc.oneof(
      { arbitrary: fc.constant<Hidden | null>(null), weight: 8 },
      { arbitrary: fc.constantFrom<Hidden>("later", "book", "candidate", "unembedded", "name", "unmatched"), weight: 2 },
    ),
    adjudication: fc.oneof(
      { arbitrary: fc.constant<Adjudication | null>(null), weight: 5 },
      { arbitrary: fc.constantFrom<Adjudication>("retract", "retract", "supersede", "republish"), weight: 1 },
    ),
  }).map((shape) => ({
    ...shape,
    // When `near`, the dominant entity's documents are the nearest, so the
    // semantic prefix holds few entities and must fall back.
    rank: shape.rank === null || !near ? shape.rank : shape.entity === 0 ? shape.rank % 3 : 3 + (shape.rank % 10),
  }));

const laneCorpusArbitrary: fc.Arbitrary<LaneCorpus> = fc
  .record({ limit: fc.integer({ min: 1, max: 8 }), size: fc.integer({ min: 0, max: 140 }), near: fc.boolean() })
  .chain(({ limit, size, near }) =>
    fc.record({
      shapes: fc.array(laneDocShape(near), { minLength: size, maxLength: size }),
      ids: fc.uniqueArray(fc.uuid({ version: 4 }), { minLength: size, maxLength: size }),
      keys: fc.array(fc.nat(), { minLength: size, maxLength: size }),
    }).map(({ shapes, ids, keys }) => ({
      limit,
      docs: shapes.map((shape, index) => ({ ...shape, id: ids[index]! })),
      order: shapes.map((_, index) => index).sort((left, right) => keys[left]! - keys[right]! || left - right),
    })),
  );

interface LaneObserved {
  /** Per document: text rank, whether the query matches, cosine distance. */
  facts: Map<string, { score: number; matches: boolean; distance: number }>;
  textEntities: unknown[];
  textDocuments: unknown[];
  semanticPrefixed: unknown[];
  semanticStatements: number;
  semanticExact: unknown[];
}

const bodyOf = (doc: LaneDoc, index: number) =>
  doc.hidden === "unmatched" ? `invented quill ${index}` : `invented ${`${TOKEN} `.repeat(doc.strength)}${index}`;

async function observeLanes(db: Database, corpus: LaneCorpus, entityIds: string[], order: number[]) {
  return rolledBack(db, async (tx): Promise<LaneObserved> => {
    const ids = { book: randomUUID(), other: randomUUID(), document: randomUUID(), otherDocument: randomUUID() };
    await tx.insert(books).values([
      { id: ids.book, slug: `search-lanes-${ids.book}`, title: "Search lane fixture" },
      { id: ids.other, slug: `search-lanes-${ids.other}`, title: "Another fixture book" },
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
      const kind = doc.hidden === "name" ? "entity_name" as const : "observation" as const;
      return {
        id: doc.id,
        bookId: otherBook ? ids.other : ids.book,
        entityId: doc.entity === null || otherBook ? null : entityIds[doc.entity]!,
        sourceDocumentId: otherBook ? ids.otherDocument : ids.document,
        originChapter: 1,
        visibleFromChapter: doc.hidden === "later" ? SCOPE_CHAPTER + 1 : doc.chapter,
        documentKind: kind,
        sourceClaimKind: kind,
        sourceClaimId: claimIds[index]!,
        title: "Fixture",
        body: bodyOf(doc, index),
        contentHash: doc.id,
        embedding: doc.hidden === "unembedded"
          ? null
          : doc.rank === null ? new Array<number>(DIMENSIONS).fill(0) : vectorAt(doc.rank),
        publicationState: doc.hidden === "candidate" ? "candidate" as const : "published" as const,
      };
    }));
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
    const textQuery = sql`websearch_to_tsquery('english', ${TOKEN})`;
    const factRows = await tx
      .select({
        id: searchDocuments.id,
        score: sql<number>`ts_rank_cd(${searchDocuments.fts}, ${textQuery})`,
        matches: sql<boolean>`${searchDocuments.fts} @@ ${textQuery}`,
        distance: sql<number>`${searchDocuments.embedding} <=> ${JSON.stringify(query)}::vector`,
      })
      .from(searchDocuments)
      .where(eq(searchDocuments.bookId, ids.book));
    const scope = createReaderScope({ bookId: ids.book, bookSlug: "fixture",
      requestedChapter: SCOPE_CHAPTER, publishedThroughChapter: SCOPE_CHAPTER });
    const textEntities = await searchReaderFullTextLane(tx, scope, TOKEN, corpus.limit, true);
    const textDocuments = await searchReaderFullTextLane(tx, scope, TOKEN, corpus.limit, false);
    let semanticStatements = 0;
    const counting = {
      execute: (statement: SQL) => {
        semanticStatements += 1;
        return tx.execute(statement);
      },
    } as unknown as Database;
    vi.stubEnv("READER_SEMANTIC_PREFIX", undefined);
    const semanticPrefixed = await searchReaderSemanticEntityLane(counting, scope, query, corpus.limit);
    vi.stubEnv("READER_SEMANTIC_PREFIX", "0");
    const semanticExact = await searchReaderSemanticEntityLane(tx, scope, query, corpus.limit);
    vi.unstubAllEnvs();
    return {
      facts: new Map(factRows.map((row) => [row.id, {
        score: Number(row.score), matches: row.matches, distance: Number(row.distance),
      }])),
      textEntities, textDocuments, semanticPrefixed, semanticStatements, semanticExact,
    };
  });
}

const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);
/** Postgres float8 order: NaN after every number, equal to NaN. */
const compareDistance = (left: number, right: number) =>
  Number.isNaN(left) ? (Number.isNaN(right) ? 0 : 1) : Number.isNaN(right) ? -1 : left - right;
const active = (doc: LaneDoc) => doc.adjudication === null || doc.adjudication === "republish";

/** Each entity's first document in an ordered list, then the first `limit` of those. */
function firstPerEntity<Doc extends { entity: number | null }>(ordered: Doc[], limit: number) {
  const seen = new Set<number>();
  const kept: Doc[] = [];
  for (const doc of ordered) {
    if (doc.entity === null || seen.has(doc.entity)) continue;
    seen.add(doc.entity);
    kept.push(doc);
  }
  return kept.slice(0, limit);
}

function laneReference(corpus: LaneCorpus, entityIds: string[], observed: LaneObserved) {
  const fact = (doc: LaneDoc) => observed.facts.get(doc.id)!;
  const indexOf = new Map(corpus.docs.map((doc, index) => [doc.id, index]));
  const visible = (doc: LaneDoc) => doc.hidden !== "later" && doc.hidden !== "book" && doc.hidden !== "candidate";
  const textOrder = (left: LaneDoc, right: LaneDoc) =>
    fact(right).score - fact(left).score || right.chapter - left.chapter || compareText(left.id, right.id);
  const textEligible = corpus.docs
    .filter((doc) => visible(doc) && fact(doc).matches && active(doc))
    .sort(textOrder);
  const textRow = (doc: LaneDoc) => ({
    id: doc.id, entityId: doc.entity === null ? null : entityIds[doc.entity]!,
    body: bodyOf(doc, indexOf.get(doc.id)!), chapter: doc.chapter, score: fact(doc).score,
  });
  const semanticOrder = (left: LaneDoc, right: LaneDoc) =>
    compareDistance(fact(left).distance, fact(right).distance) || left.chapter - right.chapter ||
    compareText(left.id, right.id);
  const semanticEligible = corpus.docs
    .filter((doc) => visible(doc) && doc.hidden !== "unembedded" && doc.hidden !== "name" && doc.entity !== null)
    .sort(semanticOrder);
  const semanticRows = firstPerEntity(semanticEligible.filter(active), corpus.limit).map((doc) => ({
    id: doc.id, entityId: entityIds[doc.entity!]!, body: bodyOf(doc, indexOf.get(doc.id)!),
    chapter: doc.chapter, distance: fact(doc).distance,
  }));
  // The prefix proves the rows when its survivors hold `limit` entities, or
  // when it is every eligible document.
  const prefixLimit = corpus.limit * 16;
  const survivors = semanticEligible.slice(0, prefixLimit).filter(active);
  const proven = new Set(survivors.map((doc) => doc.entity)).size >= corpus.limit ||
    semanticEligible.length < prefixLimit;
  return {
    textEntities: firstPerEntity(textEligible, corpus.limit).map(textRow),
    textDocuments: textEligible.slice(0, corpus.limit).map(textRow),
    textMatchingEntities: new Set(textEligible.flatMap((doc) => (doc.entity === null ? [] : [entityIds[doc.entity]!]))),
    semanticRows,
    semanticStatements: proven ? 1 : 2,
  };
}

describe.skipIf(!scratch)("reader search candidate lanes (live Postgres)", () => {
  it("cap distinct entities at each one's best document, in a total order, whatever the heap order", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    const tally = { proven: 0, fallback: 0, crowded: 0 };
    try {
      await fc.assert(
        fc.asyncProperty(laneCorpusArbitrary, async (corpus) => {
          const entityIds = Array.from({ length: ENTITY_COUNT }, () => randomUUID());
          const forward = await observeLanes(db, corpus, entityIds, corpus.order);
          const reversed = await observeLanes(db, corpus, entityIds, [...corpus.order].reverse());
          const expected = laneReference(corpus, entityIds, forward);
          for (const observed of [forward, reversed]) {
            expect(observed.textEntities).toEqual(expected.textEntities);
            expect(observed.textDocuments).toEqual(expected.textDocuments);
            expect(observed.semanticPrefixed).toEqual(expected.semanticRows);
            expect(observed.semanticExact).toEqual(expected.semanticRows);
            expect(observed.semanticStatements).toBe(expected.semanticStatements);
          }
          // Every entity with an eligible matching document is a candidate
          // when they fit the cap, however many documents one of them has.
          const candidates = new Set((forward.textEntities as Array<{ entityId: string }>).map((row) => row.entityId));
          if (expected.textMatchingEntities.size <= corpus.limit) {
            expect(candidates).toEqual(expected.textMatchingEntities);
          } else {
            expect(candidates.size).toBe(corpus.limit);
          }
          const documentCandidates = new Set(
            (forward.textDocuments as Array<{ entityId: string | null }>).flatMap((row) => (row.entityId ? [row.entityId] : [])),
          );
          if (documentCandidates.size < Math.min(corpus.limit, expected.textMatchingEntities.size)) tally.crowded += 1;
          tally[expected.semanticStatements === 1 ? "proven" : "fallback"] += 1;
        }),
        { numRuns: 80 },
      );
    } finally {
      await connection.end();
    }
    // The corpora exercise both certificate outcomes, and the document lane's
    // crowding that the entity lane removes.
    expect(tally.proven).toBeGreaterThan(0);
    expect(tally.fallback).toBeGreaterThan(0);
    expect(tally.crowded).toBeGreaterThan(0);
  }, 600_000);

  it("proves the semantic prefix at exactly `limit` entities and falls back one short", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    try {
      const limit = 4;
      const prefixLimit = limit * 16;
      const entityIds = Array.from({ length: ENTITY_COUNT }, () => randomUUID());
      const doc = (entity: number, rank: number, index: number): LaneDoc => ({
        id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, entity, strength: 1, rank,
        chapter: 1 + (index % SCOPE_CHAPTER), hidden: null, adjudication: null,
      });
      // `dominant` documents of entity 0 nearest the query, then one document
      // each of entities 1..3, all within or just past the prefix.
      const corpusOf = (dominant: number): LaneCorpus => {
        const docs = [
          ...Array.from({ length: dominant }, (_, index) => doc(0, index % 3, index)),
          ...[1, 2, 3].map((entity, offset) => doc(entity, 5 + offset, dominant + offset)),
        ];
        return { limit, docs, order: docs.map((_, index) => index) };
      };
      for (const [dominant, statements] of [
        [prefixLimit - 3, 1], // the prefix ends at the third other entity: four entities
        [prefixLimit - 2, 2], // one short of four entities in the prefix
        [prefixLimit + 30, 2], // the prefix is all one entity
      ] as const) {
        const corpus = corpusOf(dominant);
        const observed = await observeLanes(db, corpus, entityIds, corpus.order);
        const expected = laneReference(corpus, entityIds, observed);
        expect(expected.semanticStatements, String(dominant)).toBe(statements);
        expect(observed.semanticStatements, String(dominant)).toBe(statements);
        // Whichever statement answers, all four entities are returned.
        expect(new Set((observed.semanticPrefixed as Array<{ entityId: string }>).map((row) => row.entityId)))
          .toEqual(new Set(entityIds.slice(0, 4)));
        expect(observed.semanticPrefixed).toEqual(expected.semanticRows);
        expect(observed.semanticExact).toEqual(expected.semanticRows);
      }
    } finally {
      await connection.end();
    }
  }, 120_000);
});

// ---------------------------------------------------------------------------
// Whole searches over invented pages.

interface PageEntity {
  id: string;
  nameId: string;
  name: string;
  slug: string;
  chapter: number;
  /** Chapter of the entity's snapshot summary, or null for none. */
  summaryChapter: number | null;
}
interface PageFact {
  id: string;
  subject: number;
  related: number | null;
  /** A structured detail (searchable under both endpoints) or an observation. */
  detail: boolean;
  chapter: number;
  /** Its order within its chapter, kept when a corpus is truncated. */
  sequence: number;
  text: string;
  rank: number;
}
interface PageCorpus {
  entities: PageEntity[];
  facts: PageFact[];
}
const CHAPTERS = [1, 2, 3, 4] as const;
const summaryOf = (entity: PageEntity) => `${entity.name} keeps an invented ledger (${entity.slug}).`;

/** Rows as ingestion publishes them, with their search documents. */
async function insertPages(tx: Database, corpus: PageCorpus) {
  const ids = { book: randomUUID(), run: randomUUID(), model: randomUUID() };
  await tx.insert(books).values({ id: ids.book, slug: `search-pages-${ids.book}`,
    title: "Invented search fixture", parsedThroughChapter: 4, publishedThroughChapter: 4 });
  await tx.insert(modelVersions).values({ id: ids.model, role: "extraction", provider: "fixture",
    modelTag: ids.book, configurationHash: ids.book });
  const perChapter = new Map<number, { document: string; span: string }>();
  for (const number of CHAPTERS) {
    const text = `Invented chapter ${number}.`;
    const document = randomUUID();
    const block = randomUUID();
    await tx.insert(documents).values({ id: document, bookId: ids.book, spineIndex: number,
      sourcePath: `fixture-ch${number}`, kind: "chapter", canonicalChapter: number, contentHash: sha256(text),
      normalizedText: text, parseState: "parsed" });
    await tx.insert(sourceBlocks).values({ id: block, documentId: document, blockId: "b0", order: 0,
      kind: "paragraph", exactText: text, textHash: sha256(text), startCodePoint: 0, endCodePoint: text.length });
    if (number === 1) {
      await tx.insert(ingestionRuns).values({ id: ids.run, bookId: ids.book, documentId: document, chapter: 1,
        stage: "extract", state: "running", modelVersionId: ids.model });
    }
    const [span] = await tx.insert(evidenceSpans).values({ bookId: ids.book, sourceDocumentId: document,
      sourceBlockId: block, originChapter: number, startCodePoint: 0, endCodePoint: text.length,
      exactTextHash: sha256(text), sourceContentHash: sha256(text), extractionRunId: ids.run,
      publicationState: "published" }).returning({ id: evidenceSpans.id });
    perChapter.set(number, { document, span: span!.id });
  }
  const at = (number: number) => {
    const { document, span } = perChapter.get(number)!;
    return { bookId: ids.book, sourceDocumentId: document, evidenceSpanId: span, originChapter: number,
      visibleFromChapter: number, publicationState: "published" as const, extractionRunId: ids.run };
  };
  const searchRow = (input: { entityId: string; chapter: number; kind: "entity_name" | "observation" | "structured_detail";
    claimId: string; title: string; body: string; rank: number }) => {
    const { bookId, sourceDocumentId, originChapter, visibleFromChapter } = at(input.chapter);
    const id = uuidFrom(`${input.claimId}:${input.entityId}`);
    return { id, bookId, entityId: input.entityId, sourceDocumentId, originChapter, visibleFromChapter,
      documentKind: input.kind, sourceClaimKind: input.kind, sourceClaimId: input.claimId, title: input.title,
      body: input.body, contentHash: id, embedding: vectorAt(input.rank), publicationState: "published" as const };
  };
  const { entities: pages, facts } = corpus;
  if (pages.length > 0) {
    await tx.insert(entities).values(pages.map((page) => ({ id: page.id, bookId: ids.book,
      internalKindHint: "person" as const, sourceDocumentId: perChapter.get(page.chapter)!.document,
      originChapter: page.chapter })));
    await tx.insert(entityNames).values(pages.map((page) => ({ ...at(page.chapter), id: page.nameId,
      entityId: page.id, displayName: page.name, normalizedName: page.name.toLocaleLowerCase(), slug: page.slug,
      nameKind: "name" as const })));
  }
  const observationFacts = facts.filter((fact) => !fact.detail);
  const detailFacts = facts.filter((fact) => fact.detail);
  if (observationFacts.length > 0) {
    await tx.insert(observations).values(observationFacts.map((fact) => ({ ...at(fact.chapter),
      id: fact.id, entityId: pages[fact.subject]!.id, sequenceInChapter: fact.sequence, readerText: fact.text })));
  }
  if (detailFacts.length > 0) {
    await tx.insert(structuredObservations).values(detailFacts.map((fact) => ({ ...at(fact.chapter),
      id: fact.id, subjectEntityId: pages[fact.subject]!.id,
      relatedEntityId: fact.related === null ? null : pages[fact.related]!.id, sequenceInChapter: fact.sequence,
      detailKind: "classification" as const, readerText: fact.text })));
  }
  const summaries = pages.flatMap((page) =>
    page.summaryChapter === null
      ? []
      : [(({ evidenceSpanId: _span, ...row }) => row)({ ...at(page.summaryChapter), entityId: page.id,
          summary: summaryOf(page), keyPoints: [], inputHash: `fixture-${page.slug}` })],
  );
  if (summaries.length > 0) await tx.insert(entitySnapshots).values(summaries);
  const searchRows = [
    ...pages.map((page) => searchRow({ entityId: page.id, chapter: page.chapter, kind: "entity_name",
      claimId: page.nameId, title: page.name, body: `person: ${page.name}`, rank: 40 })),
    ...facts.flatMap((fact) => {
      const subject = pages[fact.subject]!;
      const related = fact.related === null ? null : pages[fact.related]!;
      const title = fact.detail && related ? `${subject.name} — classification — ${related.name}` : subject.name;
      const endpoints = fact.detail && related && related.id !== subject.id ? [subject, related] : [subject];
      return endpoints.map((page) => searchRow({ entityId: page.id, chapter: fact.chapter,
        kind: fact.detail ? "structured_detail" : "observation", claimId: fact.id, title, body: fact.text,
        rank: fact.rank }));
    }),
  ];
  if (searchRows.length > 0) await tx.insert(searchDocuments).values(searchRows);
  return { bookId: ids.book, bookSlug: `search-pages-${ids.book}` };
}

async function searchPages(
  db: Database,
  corpus: PageCorpus,
  searches: Array<{ chapter: number; query: string; embedding: number[] | null; limit: number }>,
) {
  return rolledBack(db, async (tx) => {
    const { bookId, bookSlug } = await insertPages(tx, corpus);
    const results: ReaderSearchResult[][] = [];
    for (const search of searches) {
      const scope = createReaderScope({ bookId, bookSlug, requestedChapter: search.chapter, publishedThroughChapter: 4 });
      results.push(await searchReaderKnowledge(tx, scope, search));
    }
    return results;
  });
}

const page = (name: string, slug: string, chapter: number, summaryChapter: number | null): PageEntity => ({
  id: randomUUID(), nameId: randomUUID(), name, slug, chapter, summaryChapter,
});
let factSequence = 0;
const fact = (subject: number, chapter: number, text: string, extra: Partial<PageFact> = {}): PageFact => ({
  id: randomUUID(), subject, related: null, detail: false, chapter, sequence: factSequence++, text, rank: 20, ...extra,
});

describe.skipIf(!scratch)("reader search over invented pages (live Postgres)", () => {
  /**
   * Run g's two shapes, invented: a namesake whose only matching documents
   * rank below the other entity's 70, and a page whose only record is a
   * structured detail another page owns, in text that does not name it.
   */
  const shapes = (): PageCorpus => {
    const entitiesInCorpus = [
      page("Oren Vale", "oren-vale", 1, 1),
      page("Oren Vale", "oren-vale-2", 2, 2),
      page("Copper Quill", "copper-quill", 2, null),
    ];
    return {
      entities: entitiesInCorpus,
      facts: [
        ...Array.from({ length: 70 }, (_, index) =>
          fact(0, 1 + (index % 3), `Oren Vale counted the Oren Vale quay lamps, entry ${index}.`)),
        fact(0, 2, "Oren Vale studied there for two winters.", { detail: true, related: 2 }),
      ],
    };
  };

  it("finds a namesake and a page known only through a connection, and loses each with its flag at 0", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    try {
      const corpus = shapes();
      const searches = [
        { chapter: 3, query: "Oren Vale", embedding: null, limit: 15 },
        { chapter: 3, query: "Oren Vale", embedding: query, limit: 8 },
        { chapter: 3, query: "Copper Quill", embedding: null, limit: 15 },
        { chapter: 1, query: "Copper Quill", embedding: null, limit: 15 },
      ];
      const slugs = (results: ReaderSearchResult[]) => results.map((result) => result.slug);
      const [namesakes, namesakesAsked, connected, early] = await searchPages(db, corpus, searches);
      expect(slugs(namesakes!).slice(0, 2).sort()).toEqual(["oren-vale", "oren-vale-2"]);
      expect(slugs(namesakesAsked!).slice(0, 2).sort()).toEqual(["oren-vale", "oren-vale-2"]);
      expect(namesakes!.find((result) => result.slug === "oren-vale-2")!.excerpt)
        .toBe(summaryOf(corpus.entities[1]!));
      const quill = connected!.find((result) => result.slug === "copper-quill");
      expect(quill?.excerpt).toBe("Oren Vale studied there for two winters.");
      expect(connected![0]!.slug).toBe("copper-quill");
      // Nothing before the page's chapter.
      expect(slugs(early!)).not.toContain("copper-quill");

      vi.stubEnv("READER_SEARCH_ENTITY_CANDIDATES", "0");
      const [crowded] = await searchPages(db, corpus, searches.slice(0, 1));
      expect(slugs(crowded!)).toEqual(["oren-vale"]);
      vi.unstubAllEnvs();
      vi.stubEnv("READER_SEARCH_CONNECTION_LINE", "0");
      const [, , dropped] = await searchPages(db, corpus, searches);
      expect(slugs(dropped!)).not.toContain("copper-quill");
    } finally {
      await connection.end();
    }
  }, 120_000);

  it("returns every entity with a matching document and a line when they fit, however many one entity has", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    const FIRST = ["Pell", "Sable", "Marrow", "Quill", "Tamsin", "Wick"];
    let crowdedFormerly = 0;
    try {
      await fc.assert(
        fc.asyncProperty(
          fc.record({
            others: fc.integer({ min: 1, max: FIRST.length }),
            dominant: fc.integer({ min: 0, max: 90 }),
            chapters: fc.array(fc.constantFrom(...CHAPTERS), { minLength: FIRST.length + 1, maxLength: FIRST.length + 1 }),
            reader: fc.constantFrom(1, 2, 3, 4),
          }),
          async ({ others, dominant, chapters, reader }) => {
            const corpus: PageCorpus = {
              entities: [
                page("Oren Vale", "oren-vale", chapters[0]!, chapters[0]!),
                ...FIRST.slice(0, others).map((first, index) =>
                  page(`${first} Vale`, `${first.toLowerCase()}-vale`, chapters[index + 1]!, chapters[index + 1]!)),
              ],
              facts: Array.from({ length: dominant }, (_, index) =>
                fact(0, Math.max(chapters[0]!, 1 + (index % 4)), `Oren Vale crossed the Vale ferry, entry ${index}.`)),
            };
            const limit = others + 1;
            const search = { chapter: reader, query: "Vale", embedding: null, limit };
            const [results] = await searchPages(db, corpus, [search]);
            const visible = corpus.entities.filter((entity) => entity.chapter <= reader).map((entity) => entity.slug);
            expect(results!.map((result) => result.slug).sort()).toEqual(visible.sort());
            vi.stubEnv("READER_SEARCH_ENTITY_CANDIDATES", "0");
            const [former] = await searchPages(db, corpus, [search]);
            vi.unstubAllEnvs();
            if (former!.length < visible.length) crowdedFormerly += 1;
          },
        ),
        { numRuns: 30 },
      );
    } finally {
      await connection.end();
    }
    // The document-capped lanes lost entities in some of these corpora.
    expect(crowdedFormerly).toBeGreaterThan(0);
  }, 600_000);

  const NAMES = ["Oren Vale", "Pell Vale", "Sable Fenn", "Marrow Lantern", "Quill Ashby", "Oren Vale"];
  const SLUGS = ["oren-vale", "pell-vale", "sable-fenn", "marrow-lantern", "quill-ashby", "oren-vale-2"];
  const TEMPLATES: Array<(a: string, b: string, index: number) => string> = [
    (a, b, index) => `${a} rowed ${b} across the harbor, entry ${index}.`,
    (a, _b, index) => `${a} trims the harbor lamps, entry ${index}.`,
    (a, b, index) => `${b} owed ${a} three copper coins, entry ${index}.`,
    (a, _b, index) => `${a} keeps a ledger of tides, entry ${index}.`,
  ];
  const differentialCorpus: fc.Arbitrary<PageCorpus> = fc
    .record({
      chapters: fc.array(fc.constantFrom(...CHAPTERS), { minLength: NAMES.length, maxLength: NAMES.length }),
      summaries: fc.array(fc.option(fc.constantFrom(...CHAPTERS), { nil: null }), {
        minLength: NAMES.length, maxLength: NAMES.length }),
      facts: fc.array(fc.record({
        subject: fc.integer({ min: 0, max: NAMES.length - 1 }),
        related: fc.option(fc.integer({ min: 0, max: NAMES.length - 1 }), { nil: null }),
        detail: fc.boolean(),
        chapter: fc.constantFrom(...CHAPTERS),
        template: fc.integer({ min: 0, max: TEMPLATES.length - 1 }),
        rank: fc.integer({ min: 0, max: 12 }),
      }), { maxLength: 40 }),
    })
    .map(({ chapters, summaries, facts }) => {
      const pages = NAMES.map((name, index) => page(name, SLUGS[index]!, chapters[index]!,
        summaries[index] === null ? null : Math.max(summaries[index]!, chapters[index]!)));
      return {
        entities: pages,
        facts: facts.map((row, index) => {
          const related = row.related === row.subject ? null : row.related;
          // A claim is published no earlier than either endpoint's entity.
          const chapter = Math.max(row.chapter, chapters[row.subject]!, related === null ? 1 : chapters[related]!);
          const text = TEMPLATES[row.template]!(NAMES[row.subject]!, related === null ? "a stranger" : NAMES[related]!, index);
          return { id: randomUUID(), subject: row.subject, related: row.detail ? related : null, detail: row.detail,
            chapter, sequence: index, text, rank: row.rank };
        }),
      };
    });

  it("shows at Chapter N exactly what the corpus truncated to Chapter N shows, and only rows visible at N", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    let results = 0;
    try {
      await fc.assert(
        fc.asyncProperty(differentialCorpus, async (corpus) => {
          const queries = [...new Set(NAMES), "Vale", "harbor"];
          const searchesAt = (chapter: number) => queries.flatMap((text) => [
            { chapter, query: text, embedding: null, limit: 15 },
            { chapter, query: text, embedding: query, limit: 8 },
          ]);
          const full = await searchPages(db, corpus, [1, 2, 3].flatMap(searchesAt));
          for (const chapter of [1, 2, 3]) {
            const truncated: PageCorpus = {
              entities: corpus.entities.map((entity) => ({ ...entity,
                summaryChapter: entity.summaryChapter !== null && entity.summaryChapter <= chapter
                  ? entity.summaryChapter : null })).filter((entity) => entity.chapter <= chapter),
              facts: corpus.facts.filter((row) => row.chapter <= chapter),
            };
            // Truncation drops entities, so facts index the kept list.
            const kept = new Map(truncated.entities.map((entity, index) => [entity.id, index]));
            truncated.facts = truncated.facts.map((row) => ({ ...row,
              subject: kept.get(corpus.entities[row.subject]!.id)!,
              related: row.related === null ? null : kept.get(corpus.entities[row.related]!.id)! }));
            const expected = await searchPages(db, truncated, searchesAt(chapter));
            const offset = (chapter - 1) * searchesAt(chapter).length;
            const observed = full.slice(offset, offset + expected.length);
            expect(observed).toEqual(expected);
            const visibleIds = new Set(truncated.entities.map((entity) => entity.id));
            const visibleTexts = new Set([
              ...truncated.facts.map((row) => row.text),
              ...truncated.entities.flatMap((entity) => (entity.summaryChapter === null ? [] : [summaryOf(entity)])),
            ]);
            for (const result of observed.flat()) {
              results += 1;
              expect(result.firstKnownChapter).toBeLessThanOrEqual(chapter);
              expect(visibleIds.has(result.entityId)).toBe(true);
              expect(visibleTexts.has(result.excerpt)).toBe(true);
            }
          }
        }),
        { numRuns: 20 },
      );
    } finally {
      await connection.end();
    }
    expect(results).toBeGreaterThan(0);
  }, 900_000);
});
