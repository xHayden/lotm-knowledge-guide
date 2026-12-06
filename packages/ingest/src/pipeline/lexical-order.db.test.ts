/**
 * Lexical name lane order against a live Postgres.
 *
 * A chapter publishes all of its names together, so same-chapter names tie on
 * the lanes' leading key, and Postgres returns tied rows in whatever order its
 * plan meets them. These properties insert one generated set of names twice,
 * in opposite heap orders, and require both lanes of `search_prior_entities`
 * (with RETRIEVAL_LEXICAL_TOTAL_ORDER on) to return exactly what a reference
 * model of the total order (earliest visible chapter, then name id) returns,
 * under the planner's own choices and under a pinned heap-order scan. The
 * whole search must return the same cards for both heap orders. Without ties,
 * the flag must not change either lane at all.
 *
 * Opt-in: set RETRIEVAL_ORDER_TEST_DATABASE to a migrated scratch database on
 * the local endpoint. Every fixture row is rolled back; the shared guard
 * (`@lotm/db/test-support/live-database`) refuses `postgres`, run databases
 * and any database that already holds knowledge.
 */
import { randomUUID } from "node:crypto";
import fc from "fast-check";
import {
  books,
  createReaderScope,
  documents,
  entities,
  entityNames,
  evidenceSpans,
  ingestionRuns,
  modelVersions,
  sourceBlocks,
  type Database,
} from "@lotm/db";
import { localTestDatabaseUrl, openScratchDatabase } from "@lotm/db/test-support/live-database";
import { sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import runtimeDefaults from "../../../../config/runtime-defaults.json" with {
  type: "json",
};
import { sha256 } from "../lib/hash";

vi.mock("./ollama", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ollama")>();
  return {
    ...actual,
    embedText: vi.fn(async () => Array.from({ length: 1024 }, (_, index) => (index === 0 ? 1 : 0))),
  };
});

import { Historian, lexicalRecallTokens, priorNameLanes, type PriorNameLaneRow } from "./historian";

const scratch = process.env.RETRIEVAL_ORDER_TEST_DATABASE;
const MENTION = "The Lantern Warden";
const { normalizedMention, usefulTokens } = lexicalRecallTokens(MENTION, true);

const scratchDatabase = (name: string) =>
  openScratchDatabase(localTestDatabaseUrl(name, process.env.DATABASE_URL ?? runtimeDefaults.databaseUrl));

/**
 * Designations: exact matches in two spellings, substring matches on either
 * useful token, and names that match nothing.
 */
const VOCABULARY = [
  "The Lantern Warden", "the lantern warden", "Lantern", "Lantern Warden's Key", "Warden",
  "Wardenry", "Lanternfish", "The Gray Ferry", "Salt Market", "Ferry's Bell",
] as const;
const normalize = (text: string) =>
  (text.normalize("NFKC").toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");

interface Name {
  id: string;
  entity: number;
  chapter: number;
  text: string;
  published: boolean;
}
interface Corpus {
  names: Name[];
  entityCount: number;
  scopeChapter: number;
  candidateLimit: number;
  /** Heap order of the first insertion; the second inserts it reversed. */
  order: number[];
}

const uuidList = (length: number) =>
  fc.uniqueArray(fc.uuid({ version: 4 }), { minLength: length, maxLength: length });
const shuffled = (length: number) =>
  fc.array(fc.nat(), { minLength: length, maxLength: length })
    .map((keys) => keys.map((_, index) => index).sort((left, right) => keys[left]! - keys[right]! || left - right));

/** Few chapters, many names: heavy ties inside both lanes and across their cuts. */
const tiedCorpus: fc.Arbitrary<Corpus> = fc
  .record({ total: fc.integer({ min: 12, max: 60 }), entityCount: fc.integer({ min: 4, max: 14 }) })
  .chain(({ total, entityCount }) => fc.record({
    shapes: fc.array(fc.record({
      entity: fc.nat(entityCount - 1),
      // Scope is 3: chapter 4 is not yet visible.
      chapter: fc.constantFrom(1, 1, 1, 2, 2, 3, 4),
      text: fc.constantFrom(...VOCABULARY),
      published: fc.integer({ min: 0, max: 9 }).map((draw) => draw > 0),
    }), { minLength: total, maxLength: total }),
    ids: uuidList(total),
    order: shuffled(total),
    candidateLimit: fc.integer({ min: 2, max: 16 }),
  }).map((drawn) => ({
    names: drawn.shapes.map((shape, index) => ({ ...shape, id: drawn.ids[index]! })),
    entityCount,
    scopeChapter: 3,
    candidateLimit: drawn.candidateLimit,
    order: drawn.order,
  })));

/** Every name in its own chapter: no ties anywhere. */
const untiedCorpus: fc.Arbitrary<Corpus> = fc
  .record({ total: fc.integer({ min: 12, max: 50 }), entityCount: fc.integer({ min: 4, max: 14 }) })
  .chain(({ total, entityCount }) => fc.record({
    chapters: shuffled(total),
    entities: fc.array(fc.nat(entityCount - 1), { minLength: total, maxLength: total }),
    texts: fc.array(fc.constantFrom(...VOCABULARY), { minLength: total, maxLength: total }),
    ids: uuidList(total),
    order: shuffled(total),
    hidden: fc.integer({ min: 0, max: 4 }),
    candidateLimit: fc.integer({ min: 2, max: 16 }),
  }).map((drawn) => ({
    names: drawn.chapters.map((chapter, index) => ({
      id: drawn.ids[index]!, entity: drawn.entities[index]!, chapter: chapter + 1,
      text: drawn.texts[index]!, published: true,
    })),
    entityCount,
    scopeChapter: total - drawn.hidden,
    candidateLimit: drawn.candidateLimit,
    order: drawn.order,
  })));

type LaneIdentity = Pick<PriorNameLaneRow, "entityId" | "name" | "normalizedName" | "firstKnownChapter">;
interface Observed {
  lanes: Record<"on" | "off", { exactNames: PriorNameLaneRow[]; lexicalNames: PriorNameLaneRow[] }>;
  search: Record<"on" | "off", unknown>;
}

class Rollback extends Error {}

/** Without the tiebreak, tied rows keep the order the plan meets them in: pin a serial heap-order scan. */
async function pinHeapOrderScan(database: Database) {
  for (const setting of ["enable_indexscan", "enable_indexonlyscan", "enable_bitmapscan", "enable_hashjoin", "enable_mergejoin"]) {
    await database.execute(sql.raw(`set local ${setting} = off`));
  }
  await database.execute(sql`set local max_parallel_workers_per_gather = 0`);
  await database.execute(sql`set local synchronize_seqscans = off`);
}

/** Inserts the corpus in `order` (entities in first-appearance order), runs both arms, rolls back. */
async function observe(
  db: Database,
  corpus: Corpus,
  entityIds: string[],
  order: number[],
  pinned: boolean,
): Promise<Observed> {
  const ids = { book: randomUUID(), document: randomUUID(), block: randomUUID(), model: randomUUID(),
    run: randomUUID(), span: randomUUID() };
  const blockText = "Fixture evidence.";
  const contentHash = sha256(`lexical order ${ids.document}`);
  let observed: Observed | undefined;
  await db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    if (pinned) await pinHeapOrderScan(database);
    const slug = `lexical-order-${ids.book}`;
    await tx.insert(books).values({ id: ids.book, slug, title: "Lexical order fixture" });
    await tx.insert(modelVersions).values({ id: ids.model, role: "extraction", provider: "fixture",
      modelTag: ids.book, configurationHash: ids.book });
    await tx.insert(documents).values({ id: ids.document, bookId: ids.book, spineIndex: 1,
      sourcePath: "fixture-chapter-1", kind: "chapter", canonicalChapter: 1, contentHash });
    await tx.insert(sourceBlocks).values({ id: ids.block, documentId: ids.document, blockId: "b0", order: 0,
      kind: "paragraph", exactText: blockText, startCodePoint: 0, endCodePoint: blockText.length,
      textHash: sha256(blockText) });
    await tx.insert(ingestionRuns).values({ id: ids.run, bookId: ids.book, documentId: ids.document,
      chapter: 1, stage: "extract", state: "running", modelVersionId: ids.model });
    await tx.insert(evidenceSpans).values({ id: ids.span, bookId: ids.book, sourceDocumentId: ids.document,
      sourceBlockId: ids.block, originChapter: 1, startCodePoint: 0, endCodePoint: blockText.length,
      exactTextHash: sha256(blockText), sourceContentHash: contentHash, extractionRunId: ids.run,
      publicationState: "published" });
    const entityOrder = [...new Set([
      ...order.map((index) => corpus.names[index]!.entity),
      ...Array.from({ length: corpus.entityCount }, (_, entity) => entity),
    ])];
    await tx.insert(entities).values(entityOrder.map((entity) => ({ id: entityIds[entity]!, bookId: ids.book,
      sourceDocumentId: ids.document, originChapter: 1 })));
    await tx.insert(entityNames).values(order.map((index) => {
      const name = corpus.names[index]!;
      return {
        id: name.id, bookId: ids.book, entityId: entityIds[name.entity]!, evidenceSpanId: ids.span,
        sourceDocumentId: ids.document, originChapter: 1, visibleFromChapter: name.chapter,
        displayName: name.text, normalizedName: normalize(name.text), slug: `name-${name.id}`,
        publicationState: name.published ? "published" as const : "candidate" as const,
      };
    }));
    const scope = createReaderScope({ bookId: ids.book, bookSlug: slug,
      requestedChapter: corpus.scopeChapter, publishedThroughChapter: corpus.scopeChapter });
    const lanes = (totalOrder: boolean) => priorNameLanes(database, scope, {
      normalizedMention, usefulTokens, exactLane: true, candidateLimit: corpus.candidateLimit, totalOrder });
    const search = (config: Record<string, string>) =>
      new (Historian as unknown as new (...args: unknown[]) => Historian)(
        database, scope, config, ids.book, null, null, corpus.scopeChapter,
      ).call("search_prior_entities", { mention: MENTION, context: "Fixture evidence.", limit: 8 });
    observed = {
      lanes: { on: await lanes(true), off: await lanes(false) },
      search: { on: await search({}), off: await search({ RETRIEVAL_LEXICAL_TOTAL_ORDER: "0" }) },
    };
    throw new Rollback();
  }).catch((error: unknown) => {
    if (!(error instanceof Rollback)) throw error;
  });
  return observed!;
}

const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

/** The total order, applied in memory to every eligible name. */
function reference(corpus: Corpus, entityIds: string[]) {
  const eligible = corpus.names
    .filter((name) => name.published && name.chapter <= corpus.scopeChapter)
    .sort((left, right) => left.chapter - right.chapter || compareText(left.id, right.id));
  const matching = {
    exactNames: eligible.filter((name) => normalize(name.text) === normalizedMention),
    lexicalNames: eligible.filter((name) => usefulTokens.some((token) => normalize(name.text).includes(token))),
  };
  const window = (names: Name[]): LaneIdentity[] => names
    .slice(0, corpus.candidateLimit)
    .map((name) => ({ entityId: entityIds[name.entity]!, name: name.text,
      normalizedName: normalize(name.text), firstKnownChapter: name.chapter }));
  /** A chapter's names straddle the lane's LIMIT. */
  const tiedAcrossCut = (names: Name[]) => names.length > corpus.candidateLimit &&
    names[corpus.candidateLimit - 1]!.chapter === names[corpus.candidateLimit]!.chapter;
  return {
    lanes: { exactNames: window(matching.exactNames), lexicalNames: window(matching.lexicalNames) },
    tiedAcrossCut: tiedAcrossCut(matching.exactNames) || tiedAcrossCut(matching.lexicalNames),
  };
}

const identity = (lanes: { exactNames: PriorNameLaneRow[]; lexicalNames: PriorNameLaneRow[] }) => ({
  exactNames: lanes.exactNames.map(({ entityId, name, normalizedName, firstKnownChapter }) =>
    ({ entityId, name, normalizedName, firstKnownChapter })),
  lexicalNames: lanes.lexicalNames.map(({ entityId, name, normalizedName, firstKnownChapter }) =>
    ({ entityId, name, normalizedName, firstKnownChapter })),
});

describe.skipIf(!scratch)("lexical name lane total order (live database)", () => {
  it("returns the total order for tied names whatever the heap order or plan", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    let tiedAcrossCut = 0;
    let tiedCards = 0;
    try {
      await fc.assert(
        fc.asyncProperty(tiedCorpus, async (corpus) => {
          const entityIds = Array.from({ length: corpus.entityCount }, () => randomUUID());
          const expected = reference(corpus, entityIds);
          const reversed = [...corpus.order].reverse();
          const runs = [
            await observe(db, corpus, entityIds, corpus.order, false),
            await observe(db, corpus, entityIds, reversed, false),
            await observe(db, corpus, entityIds, corpus.order, true),
            await observe(db, corpus, entityIds, reversed, true),
          ];
          for (const run of runs) {
            expect(identity(run.lanes.on)).toEqual(expected.lanes);
            expect(run.lanes.on).toEqual(runs[0]!.lanes.on);
            expect(run.search.on).toEqual(runs[0]!.search.on);
          }
          if (expected.tiedAcrossCut) tiedAcrossCut += 1;
          // Cards the card sort cannot order (same keys) keep the lanes' order.
          const cards = (runs[0]!.search.on as { candidates: Array<Record<string, unknown>> }).candidates;
          const keys = cards.map((card) => JSON.stringify([card.exactMatch, card.lexicalMatch,
            card.semanticDistance, card.firstKnownChapter]));
          if (new Set(keys).size < keys.length) tiedCards += 1;
        }),
        { numRuns: 40 },
      );
    } finally {
      await connection.end();
    }
    // The generator must actually put ties across a lane's cut, and tied
    // cards into the search result.
    expect(tiedAcrossCut).toBeGreaterThan(5);
    expect(tiedCards).toBeGreaterThan(20);
  }, 600_000);

  it("changes nothing when no two names share a chapter", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    try {
      await fc.assert(
        fc.asyncProperty(untiedCorpus, async (corpus) => {
          const entityIds = Array.from({ length: corpus.entityCount }, () => randomUUID());
          const observed = await observe(db, corpus, entityIds, corpus.order, false);
          expect(identity(observed.lanes.on)).toEqual(reference(corpus, entityIds).lanes);
          expect(observed.lanes.off).toEqual(observed.lanes.on);
          expect(observed.search.off).toEqual(observed.search.on);
        }),
        { numRuns: 20 },
      );
    } finally {
      await connection.end();
    }
  }, 300_000);

  it("shows the hole: without the tiebreak, heap order picks and orders the tied names", async () => {
    const { db, connection } = await scratchDatabase(scratch!);
    try {
      // Forty entities, one Chapter 1 substring match each: every card ties
      // on the card sort's keys, and a 16-row lane window holds 16 of 40.
      const names: Name[] = Array.from({ length: 40 }, (_, index) => ({
        id: randomUUID(), entity: index, chapter: 1, text: index % 2 === 0 ? "Lantern" : "Wardenry", published: true,
      }));
      const corpus: Corpus = { names, entityCount: 40, scopeChapter: 3, candidateLimit: 16,
        order: names.map((_, index) => index) };
      const entityIds = Array.from({ length: 40 }, () => randomUUID());
      const forward = await observe(db, corpus, entityIds, corpus.order, true);
      const reversed = await observe(db, corpus, entityIds, [...corpus.order].reverse(), true);
      expect(forward.lanes.off.lexicalNames).not.toEqual(reversed.lanes.off.lexicalNames);
      expect(forward.search.off).not.toEqual(reversed.search.off);
      expect(forward.lanes.on).toEqual(reversed.lanes.on);
      expect(forward.search.on).toEqual(reversed.search.on);
      expect(identity(forward.lanes.on)).toEqual(reference(corpus, entityIds).lanes);
    } finally {
      await connection.end();
    }
  }, 120_000);
});
