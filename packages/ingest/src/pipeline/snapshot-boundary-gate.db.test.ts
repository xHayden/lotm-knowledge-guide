/**
 * The snapshot boundary's batched page gate (SNAPSHOT_OWNABLE_GATE) against a
 * live Postgres, on generated invented corpora:
 *
 * - the boundary returns the same inputs, stale-projection retractions and
 *   candidate outcomes with the gate on and off;
 * - every page's batched head and claim material equal `getEntityPage`'s
 *   (rows as sets; Context rows unless the cut falls inside a tie), and a
 *   page the gate skips selects no claim id in its full build;
 * - `getEntityPageSummary` equals the page's summary and key points.
 *
 * Opt-in only: point SNAPSHOT_GATE_TEST_DATABASE_URL at a local scratch
 * database with migrations applied. Every fixture row rolls back. The shared
 * guard (`@lotm/db/test-support/live-database`) refuses `postgres`, run,
 * legacy, restore and context-replay databases, and any database that
 * already holds knowledge or run bookkeeping.
 */
import { randomUUID } from "node:crypto";
import {
  books,
  createReaderScope,
  documents,
  entities,
  entityNames,
  entitySnapshots,
  evidenceSpans,
  getEntityPage,
  getEntityPageSummary,
  ingestionRuns,
  loadReaderPageClaimMaterial,
  modelVersions,
  observations,
  relationshipObservations,
  resolveReaderPageHeads,
  sourceBlocks,
  structuredObservations,
  type Database,
  type ReaderEntityPage,
} from "@lotm/db";
import { openScratchDatabase } from "@lotm/db/test-support/live-database";
import { eq } from "drizzle-orm";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { sha256 } from "../lib/hash";
import {
  boundaryClaimIds,
  collectSnapshotBoundaryInputs,
  pageClaims,
  pageMaySelectBoundaryClaims,
} from "./snapshots";

const databaseUrl = process.env.SNAPSHOT_GATE_TEST_DATABASE_URL;
const rollback = new Error("EXPECTED_SNAPSHOT_GATE_FIXTURE_ROLLBACK");
const CHAPTERS = [1, 2, 3] as const;

// Invented names; the last three are second designations.
const NAMES = ["Pell Arden", "Orrin Vale", "Sable Fenn", "Wick", "Marrow Lantern", "Quill Ashby", "Tamsin Rook"];
const SECOND_NAMES = ["the Lamplighter", "Old Fenn", "the Glass Ferry"];
const TEMPLATES: Array<(a: string, b: string) => string> = [
  (a) => `${a} is a lamplighter on the eastern quay.`,
  (a, b) => `${a}, a ferryman, was known to ${b}.`,
  (a, b) => `${a} rowed ${b} across the harbor.`,
  (a, b) => `This chapter establishes that ${a} is the same person as ${b}.`,
  (a, b) => `${b} owed ${a} three copper coins.`,
];
const PREDICATES = ["same_identity_as", "is_located_in", "is_part_of", "rowed_with", "is_a"];
const DETAIL_KINDS = ["classification", "title", "use"] as const;

const entityIndex = fc.integer({ min: 0, max: NAMES.length - 1 });
const chapter = fc.constantFrom(...CHAPTERS);
const sequence = fc.integer({ min: 0, max: 6 });
const statement = fc.record({ template: fc.integer({ min: 0, max: TEMPLATES.length - 1 }), a: entityIndex, b: entityIndex });
const corpus = fc.record({
  firstChapter: fc.array(chapter, { minLength: NAMES.length, maxLength: NAMES.length }),
  secondNames: fc.array(fc.option(fc.record({ entity: entityIndex, chapter }), { nil: null }), {
    minLength: SECOND_NAMES.length,
    maxLength: SECOND_NAMES.length,
  }),
  observations: fc.array(fc.record({ entity: entityIndex, chapter, sequence, statement }), { maxLength: 12 }),
  // Many rows naming one entity, so its Context reaches the article's cut,
  // with ties on (chapter, sequence) at the cut in some corpora.
  crowd: fc.record({
    target: entityIndex,
    rows: fc.array(fc.record({ entity: entityIndex, chapter, sequence }), { minLength: 0, maxLength: 36, size: "max" }),
  }),
  details: fc.array(
    fc.record({ entity: entityIndex, chapter, sequence, kind: fc.constantFrom(...DETAIL_KINDS), statement }),
    { maxLength: 6 },
  ),
  relationships: fc.array(
    fc.record({
      subject: entityIndex,
      object: entityIndex,
      chapter,
      sequence,
      predicate: fc.constantFrom(...PREDICATES),
      statement: fc.option(statement, { nil: null }),
    }),
    { maxLength: 6 },
  ),
  snapshots: fc.array(fc.option(fc.record({ chapter, keyPoints: fc.integer({ min: 0, max: 2 }) }), { nil: null }), {
    minLength: NAMES.length,
    maxLength: NAMES.length,
  }),
});
type Corpus = typeof corpus extends fc.Arbitrary<infer Value> ? Value : never;

const slugify = (name: string) => name.toLocaleLowerCase().replace(/[^a-z0-9]+/gu, "-");
const write = (value: { template: number; a: number; b: number }) => TEMPLATES[value.template]!(NAMES[value.a]!, NAMES[value.b]!);

async function insertCorpus(tx: Database, input: Corpus) {
  const ids = { book: randomUUID(), run: randomUUID(), model: randomUUID() };
  const bookSlug = `snapshot-gate-${ids.book}`;
  await tx.insert(books).values({ id: ids.book, slug: bookSlug, title: "Invented snapshot-gate fixture",
    parsedThroughChapter: 3, publishedThroughChapter: 3 });
  await tx.insert(modelVersions).values({ id: ids.model, role: "extraction", provider: "fixture", modelTag: ids.book,
    configurationHash: ids.book });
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
  const entityIds = NAMES.map(() => randomUUID());
  await tx.insert(entities).values(entityIds.map((id, index) => ({ id, bookId: ids.book,
    internalKindHint: (["person", "place", "item"] as const)[index % 3]!,
    sourceDocumentId: perChapter.get(input.firstChapter[index]!)!.document, originChapter: input.firstChapter[index]! })));
  const nameRows = NAMES.map((name, index) => ({ entity: index, name, chapter: input.firstChapter[index]! }));
  input.secondNames.forEach((second, index) => {
    if (second) nameRows.push({ entity: second.entity, name: SECOND_NAMES[index]!, chapter: second.chapter });
  });
  await tx.insert(entityNames).values(nameRows.map((row) => {
    const { evidenceSpanId, sourceDocumentId, bookId, originChapter, visibleFromChapter, publicationState,
      extractionRunId } = at(Math.max(row.chapter, input.firstChapter[row.entity]!));
    return { bookId, entityId: entityIds[row.entity]!, evidenceSpanId, sourceDocumentId, originChapter,
      visibleFromChapter, publicationState, extractionRunId, displayName: row.name,
      normalizedName: row.name.toLocaleLowerCase(), slug: slugify(row.name), nameKind: "name" as const };
  }));
  const observationRows = [
    ...input.observations.map((row) => ({ ...at(row.chapter), entityId: entityIds[row.entity]!,
      sequenceInChapter: row.sequence, readerText: write(row.statement) })),
    ...input.crowd.rows.map((row) => ({ ...at(row.chapter), entityId: entityIds[row.entity]!,
      sequenceInChapter: row.sequence, readerText: `Someone saw ${NAMES[input.crowd.target]} near the quay.` })),
  ];
  if (observationRows.length > 0) await tx.insert(observations).values(observationRows);
  if (input.details.length > 0) {
    await tx.insert(structuredObservations).values(input.details.map((row) => ({ ...at(row.chapter),
      subjectEntityId: entityIds[row.entity]!, sequenceInChapter: row.sequence, detailKind: row.kind,
      readerText: write(row.statement) })));
  }
  const edges = input.relationships.filter((row) => row.subject !== row.object);
  if (edges.length > 0) {
    await tx.insert(relationshipObservations).values(edges.map((row) => ({ ...at(row.chapter),
      subjectEntityId: entityIds[row.subject]!, objectEntityId: entityIds[row.object]!,
      sequenceInChapter: row.sequence, predicate: row.predicate,
      readerText: row.statement ? write(row.statement) : null })));
  }
  const snapshotRows = input.snapshots.flatMap((snapshot, index) =>
    snapshot
      ? [{ ...at(Math.max(snapshot.chapter, input.firstChapter[index]!)), entityId: entityIds[index]!,
          summary: `${NAMES[index]} keeps an invented ledger.`,
          keyPoints: Array.from({ length: snapshot.keyPoints }, (_, point) => `Invented point ${point}.`),
          inputHash: `fixture-${index}` }]
      : [],
  ).map(({ evidenceSpanId: _span, ...row }) => row);
  if (snapshotRows.length > 0) await tx.insert(entitySnapshots).values(snapshotRows);
  return { bookId: ids.book, bookSlug };
}

/** Rows compared as sets: sorted by id, then serialized. */
const asSet = (rows: ReadonlyArray<{ id: string }>) =>
  rows.slice().sort((left, right) => left.id.localeCompare(right.id)).map((row) => JSON.stringify(row));
const withoutParagraph = <Row extends { sourceParagraph: unknown }>(rows: readonly Row[]) =>
  rows.map(({ sourceParagraph: _paragraph, ...row }) => row);

const tally = { gated: 0, built: 0, cutTied: 0, contextCompared: 0 };

async function checkCorpus(tx: Database, input: Corpus) {
  const { bookId, bookSlug } = await insertCorpus(tx, input);
  for (const number of CHAPTERS) {
    const boundary = (ownableGate: boolean) =>
      collectSnapshotBoundaryInputs(tx, { book: { id: bookId, publishedThroughChapter: 3 }, bookSlug,
        chapter: number, versions: { articleCompilerFingerprint: "fixture-article",
          presentationCompilerFingerprint: "fixture-presentation" },
        refresh: false, requestedEntitySlugs: null, ownableGate });
    const gated = await boundary(true);
    const former = await boundary(false);
    expect(JSON.stringify(gated.inputs)).toBe(JSON.stringify(former.inputs));
    expect(gated.staleProjectionRetractions).toEqual(former.staleProjectionRetractions);
    expect(gated.outcomes.map(({ gated: _gated, ...row }) => row)).toEqual(
      former.outcomes.map(({ gated: _gated, ...row }) => row));
    tally.gated += gated.outcomes.filter((row) => row.gated).length;
    tally.built += gated.pageBuilds;

    const scope = createReaderScope({ bookId, bookSlug, requestedChapter: number, publishedThroughChapter: 3 });
    const slugs = (await tx.select({ slug: entityNames.slug }).from(entityNames)
      .where(eq(entityNames.bookId, bookId))).map((row) => row.slug);
    const heads = await resolveReaderPageHeads(tx, scope, slugs);
    const material = await loadReaderPageClaimMaterial(tx, scope,
      [...heads.values()].flatMap((head) => (head ? [head] : [])));
    for (const slug of slugs) {
      const page = await getEntityPage(tx, scope, slug);
      const head = heads.get(slug) ?? null;
      expect(head === null, slug).toBe(page === null);
      expect(await getEntityPageSummary(tx, scope, slug)).toEqual(
        page ? { summary: page.summary, keyPoints: page.keyPoints } : null);
      if (!page || !head) continue;
      expect(head.topic).toEqual(page.topic);
      const rows = material.get(head.topic.entityId)!;
      expect(asSet(rows.aliases)).toEqual(asSet(page.aliases));
      expect(asSet(rows.observations)).toEqual(asSet(withoutParagraph(page.observations)));
      expect(asSet(rows.structuredDetails)).toEqual(asSet(withoutParagraph(page.structuredDetails)));
      expect(asSet(rows.relationships!)).toEqual(asSet(page.relationships));
      if (rows.contextCutTied) {
        tally.cutTied += 1;
      } else {
        tally.contextCompared += 1;
        expect(asSet(rows.contextualMentions!)).toEqual(asSet(page.contextualMentions));
      }
      const subject = page.topic.sourceName ?? page.topic.name;
      for (const recovering of [false, true]) {
        if (pageMaySelectBoundaryClaims(rows, number, recovering)) continue;
        expect(boundaryClaimIds(pageClaims(page as ReaderEntityPage), subject, number, recovering)).toEqual([]);
      }
    }
  }
}

describe.skipIf(!databaseUrl)("snapshot boundary gate on a live database", () => {
  it("decides every candidate as the full page build does, on generated corpora", async () => {
    const { db, connection } = await openScratchDatabase(databaseUrl!);
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("NO_MODEL_CALLS_IN_SNAPSHOT_GATE_TEST"));
    try {
      await fc.assert(
        fc.asyncProperty(corpus, async (input) => {
          await db.transaction(async (tx) => {
            await checkCorpus(tx as unknown as Database, input);
            throw rollback;
          }).then(() => { throw new Error("SNAPSHOT_GATE_FIXTURE_ROLLBACK_MISSING"); }, (error: unknown) => {
            if (error !== rollback) throw error;
          });
        }),
        { numRuns: 30, seed: 20261206, endOnFailure: true },
      );
      expect(fetch).not.toHaveBeenCalled();
      // Not vacuous: candidates were skipped and built, and Context was
      // compared both below the cut and with a tie at it.
      expect(tally.gated).toBeGreaterThan(0);
      expect(tally.built).toBeGreaterThan(0);
      expect(tally.contextCompared).toBeGreaterThan(0);
      expect(tally.cutTied).toBeGreaterThan(0);
      expect(await db.select({ id: books.id }).from(books).where(eq(books.title, "Invented snapshot-gate fixture")))
        .toEqual([]);
    } finally {
      fetch.mockRestore();
      await connection.end();
    }
  }, 600_000);
});
