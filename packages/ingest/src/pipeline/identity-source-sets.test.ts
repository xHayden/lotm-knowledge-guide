import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { books, createDatabase, createReaderScope, documents, ingestionRuns, modelVersions,
  reviewedIdentityOccurrences, reviewedIdentitySourceSets, sourceBlocks, type Database } from "@lotm/db";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { getConfig, type IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import { sha256 } from "../lib/hash";
import { loadReviewedIdentityHistory } from "../audit/database-inspector";
import type { ExtractionOutput } from "./contracts";
import type { Historian } from "./historian";
import { loadReviewedIdentityContextForCandidates, storeReviewedIdentitySourceSets } from "./identity-context-data";
import type { ResolutionReviewAssignment } from "./identity-resolution";
import { buildChapterAssignmentReviewItems, buildDraftChapterAssignmentDecisions } from "./identity-review";
import { reviewIdentityComparisons } from "./identity-review-comparisons";
import { publishChapter } from "./ingest";
import { structuredAgentChat } from "./ollama";

vi.mock("./ollama", async (original) => ({ ...await original<typeof import("./ollama")>(),
  embedTexts: vi.fn(async (_config, texts: string[]) => texts.map(() => [1, ...Array(1023).fill(0)])),
  structuredAgentChat: vi.fn(),
}));

// Opt-in only: point IDENTITY_SOURCE_SETS_DATABASE_URL at a local scratch
// database with migrations applied. Every fixture row rolls back; the suite
// never reads whatever DATABASE_URL names.
const databaseUrl = process.env.IDENTITY_SOURCE_SETS_DATABASE_URL;
const migration = readFileSync(new URL(
  "../../../db/drizzle/20261206052302_reviewed_identity_source_sets.sql", import.meta.url), "utf8");
// The migration's own backfill statements, which convert per-row copies.
const backfill = migration.split("--> statement-breakpoint").map((statement) => statement.trim())
  .filter((statement) => /^(INSERT|UPDATE)\b/.test(statement));
// The reverse conversion, as a reverted deployment would need it.
const toCopies = (bookId: string) => sql`
  update ${reviewedIdentityOccurrences} o set
    shown_complete_current_sources = s.sources, shown_sources_hash = null,
    inspected_complete_current_sources = i.sources, inspected_sources_hash = null
  from ${reviewedIdentitySourceSets} s, ${reviewedIdentitySourceSets} i
  where o.book_id = ${bookId}::uuid and s.book_id = o.book_id and s.sources_hash = o.shown_sources_hash
    and i.book_id = o.book_id and i.sources_hash = o.inspected_sources_hash`;

const texts = ["Mira lit the lamp.", "The keeper smiled at Oren.", "Oren left."];
const source = texts.join("\n");
const rollback = new Error("EXPECTED_SOURCE_SET_FIXTURE_ROLLBACK");

async function inRolledBackFixture(flag: "0" | "1", body: (input: {
  tx: Database; bookId: string; blockIds: string[]; comparisonsConfig: IngestionConfig;
}) => Promise<void>) {
  const url = new URL(databaseUrl!);
  const name = url.pathname.slice(1);
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || name === "postgres" ||
    /^lotm_(batched_closed_loop|agent)_/.test(name))
    throw new Error("IDENTITY_SOURCE_SETS_TEST_DATABASE_REFUSED");
  const { db, connection } = createDatabase(databaseUrl, { maxConnections: 1 });
  const config = { ...getConfig(), DATABASE_URL: databaseUrl!, MODEL_AUDIT: "0" as const,
    IDENTITY_REVIEW_PERSISTENT_CONTEXT: "1" as const, IDENTITY_SOURCE_SETS: flag };
  const ids = { book: randomUUID(), document: randomUUID(), run: randomUUID(), model: randomUUID(),
    embedding: randomUUID(), blocks: texts.map(() => randomUUID()) };
  let offset = 0;
  const blocks = texts.map((text, order) => {
    const block = { databaseId: ids.blocks[order]!, id: `b${order}`, order, kind: "paragraph" as const,
      text, textHash: sha256(text), startCodePoint: offset, endCodePoint: offset + text.length };
    offset += text.length + 1;
    return block;
  });
  const output: ExtractionOutput = { entities: [
    { candidateId: "e0", ref: "new:0", preferredName: "Mira", nameKind: "name", kind: "person",
      blockId: "b0", evidenceQuote: texts[0]! },
    { candidateId: "e1", ref: "new:1", preferredName: "Oren", nameKind: "name", kind: "person",
      blockId: "b2", evidenceQuote: texts[2]! },
  ], aliases: [], observations: [], relationships: [], details: [] };
  const all = ["b0", "b1", "b2"];
  const review = {
    reviewInputHash: sha256("source-set-review"),
    finalDecisions: [
      { referentHandle: "r0", decision: "new" as const, targetHandle: null, designationKind: "name" as const,
        designationText: "Mira", rationale: "The source introduces Mira." },
      { referentHandle: "r1", decision: "existing" as const, targetHandle: "r0", designationKind: null,
        designationText: null, rationale: "The keeper is the lamp lighter." },
      { referentHandle: "r2", decision: "new" as const, targetHandle: null, designationKind: "name" as const,
        designationText: "Oren", rationale: "The source introduces Oren." },
    ],
    // r0 and r2 were shown the same list; r1 also inspected one block.
    acceptedComparisons: [
      { referentHandle: "r0", currentMeaning: "Mira, who lit the lamp.",
        shownCompleteCurrentSourceBlockIds: all, inspectedCompleteCurrentSourceBlockIds: [],
        candidateBindings: [], comparisons: [] },
      { referentHandle: "r1", currentMeaning: "The keeper, who is Mira.",
        shownCompleteCurrentSourceBlockIds: all, inspectedCompleteCurrentSourceBlockIds: ["b0"],
        candidateBindings: [{ candidateHandle: "c0", referentHandles: ["r0"], priorTarget: null }],
        comparisons: [{ candidateHandle: "c0", candidateMeaning: "Mira, who lit the lamp.",
          rationale: "The keeper is the lamp lighter.", relationship: "same_object" as const }] },
      { referentHandle: "r2", currentMeaning: "Oren, who left.",
        shownCompleteCurrentSourceBlockIds: all, inspectedCompleteCurrentSourceBlockIds: [],
        candidateBindings: [{ candidateHandle: "c0", referentHandles: ["r0"], priorTarget: null }],
        comparisons: [{ candidateHandle: "c0", candidateMeaning: "Mira, who lit the lamp.",
          rationale: "The keeper smiled at Oren, so they are two people.", relationship: "different_objects" as const }] },
    ],
  };
  const mentions = [
    { referentHandle: "r0", candidateId: "e0", entityRef: "new:0", text: "Mira", blockId: "b0",
      evidenceQuote: texts[0]!, designation: { text: "Mira", kind: "name" as const } },
    { referentHandle: "r1", candidateId: "contextual-r1", entityRef: "new:0", text: "The keeper", blockId: "b1",
      evidenceQuote: texts[1]!, designation: null },
    { referentHandle: "r2", candidateId: "e1", entityRef: "new:1", text: "Oren", blockId: "b2",
      evidenceQuote: texts[2]!, designation: { text: "Oren", kind: "name" as const } },
  ];
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("NO_MODEL_CALLS_IN_SOURCE_SET_TEST"));
  try {
    await db.transaction(async (tx) => {
      await tx.insert(books).values({ id: ids.book, slug: `source-sets-${ids.book}`,
        title: "Private source-set fixture", parsedThroughChapter: 1, publishedThroughChapter: 0 });
      await tx.insert(modelVersions).values([
        { id: ids.model, role: "extraction", provider: "fixture", modelTag: ids.book, configurationHash: ids.book },
        { id: ids.embedding, role: "embedding", provider: "fixture", modelTag: ids.book,
          configurationHash: ids.book, dimensions: 1024 },
      ]);
      await tx.insert(documents).values({ id: ids.document, bookId: ids.book, spineIndex: 1,
        sourcePath: "fixture-ch1", kind: "chapter", canonicalChapter: 1,
        contentHash: sha256(source), normalizedText: source, parseState: "parsed" });
      await tx.insert(sourceBlocks).values(blocks.map((b) => ({ id: b.databaseId, documentId: ids.document,
        blockId: b.id, order: b.order, kind: b.kind, exactText: b.text,
        textHash: b.textHash, startCodePoint: b.startCodePoint, endCodePoint: b.endCodePoint })));
      await tx.insert(ingestionRuns).values({ id: ids.run, bookId: ids.book, documentId: ids.document,
        chapter: 1, stage: "extract", state: "running", modelVersionId: ids.model });
      await publishChapter({ db: tx as unknown as Database, config, bookId: ids.book,
        documentId: ids.document, chapter: 1, runId: ids.run, modelVersionId: ids.model,
        embeddingModelVersionId: ids.embedding, documentContentHash: sha256(source), blocks,
        output, kindAssignments: [], mentionBindings: mentions, reviewedIdentityContext: review,
        historian: {} as Historian });
      await body({ tx: tx as unknown as Database, bookId: ids.book, blockIds: ids.blocks,
        comparisonsConfig: { ...config, IDENTITY_REVIEW_RECONSIDERATION: "0", IDENTITY_REVIEW_REFERENT_SCOPE: "0",
          IDENTITY_REVIEW_DESIGNATION_SCOPE: "0", IDENTITY_REVIEW_EXACT_WORD_COMPARISONS: "0",
          IDENTITY_REVIEW_COMPACT_DIFFERENCES: "0" } });
      throw rollback;
    }).then(() => { throw new Error("SOURCE_SET_FIXTURE_ROLLBACK_MISSING"); }, (error: unknown) => {
      if (error !== rollback) throw error;
    });
    expect(await db.select({ id: books.id }).from(books).where(eq(books.id, ids.book))).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  } finally { fetch.mockRestore(); await connection.end(); }
}

/** Everything a reader returns for the fixture's subject, plus the model-facing
 * inspect_prior_target result built by the production tool executor. */
async function readAll(tx: Database, bookId: string, comparisonsConfig: IngestionConfig) {
  const [occurrence] = await tx.select({ entityId: reviewedIdentityOccurrences.entityId })
    .from(reviewedIdentityOccurrences).where(eq(reviewedIdentityOccurrences.candidateId, "e0"));
  const [other] = await tx.select({ entityId: reviewedIdentityOccurrences.entityId })
    .from(reviewedIdentityOccurrences).where(eq(reviewedIdentityOccurrences.candidateId, "e1"));
  const mira = occurrence!.entityId, oren = other!.entityId;
  const context = await loadReviewedIdentityContextForCandidates(tx, { bookId, boundaryChapter: 1,
    entityIds: [mira, oren], memberEntityIdsByCandidateId: new Map([[mira, [mira]], [oren, [oren]]]) });
  const inspector = await loadReviewedIdentityHistory(tx, createReaderScope({ bookId,
    bookSlug: `source-sets-${bookId}`, requestedChapter: 1, publishedThroughChapter: 1 }), mira);
  const toolResults: unknown[] = [];
  vi.mocked(structuredAgentChat).mockImplementation(async (_c, schema, _messages, _t, execute, options = {}) => {
    toolResults.push(await execute("inspect_prior_target", { candidateHandle: "c0", query: "lamp" }));
    const value = { currentMeaning: "A later mention.", comparisons: [], ifNoPriorMatch: "new",
      designationKind: "provisional" };
    options.onTrace?.({ phase: "assistant", turn: 1, content: JSON.stringify(value), doneReason: "stop",
      toolCalls: [], toolsEnabled: true });
    return schema.parse(value);
  });
  const laterBlock: SourceBlock = { id: "b0", order: 0, kind: "paragraph", text: "Mira returned.",
    startCodePoint: 0, endCodePoint: 14 };
  const assignment: ResolutionReviewAssignment = {
    entity: { candidateId: "later", ref: "new:later", preferredName: "Mira", kind: "person",
      nameKind: "provisional", blockId: "b0", evidenceQuote: "Mira" },
    context: laterBlock.text, priorCandidateSetId: "set:0",
    priorCandidates: [{ candidateHandle: "candidate:0", name: "Mira", nameKind: "name",
      matchedDesignation: null, kind: "person", firstKnownChapter: 1, exactMatch: true,
      lexicalMatch: true, semanticDistance: null, excerpt: "Mira" }],
    initialDecision: { referentId: "later", decision: "new", candidateHandle: null, designationKind: "provisional" },
    initialTarget: null, initialPriorReference: null,
  };
  const historian = {
    resolutionCandidateEntityId: () => mira,
    call: async () => ({ status: "ok" }),
    reviewedIdentityContextForCandidate: () => ({
      entry: context.byEntityId.get(mira) ?? null,
      distinctions: context.distinctions.filter((d) => d.leftCandidateId === mira || d.rightCandidateId === mira),
      historyScope: "origin_and_latest_plus_latest_exposed_pairs", olderHistoryPageAvailable: false,
    }),
  } as unknown as Historian;
  const items = buildChapterAssignmentReviewItems([assignment], [laterBlock]);
  await reviewIdentityComparisons({ config: comparisonsConfig, chapter: 2, items, blocks: [laterBlock],
    draftDecisions: buildDraftChapterAssignmentDecisions(items), historian,
    priorObjectHandle: (target) => target.candidateHandle });
  expect(toolResults).toHaveLength(1);
  return {
    context: JSON.stringify({ byEntityId: [...context.byEntityId], distinctions: context.distinctions }),
    inspector: JSON.stringify(inspector),
    tool: JSON.stringify(toolResults[0]),
    parsed: { context, tool: toolResults[0] as { reviewedIdentityHistory: { origin: {
      shownCompleteCurrentSources: Record<string, string>[];
      inspectedCompleteCurrentSources: Record<string, string>[] } } } },
  };
}

const storage = async (tx: Database, bookId: string) => ({
  rows: await tx.select({
    referentHandle: reviewedIdentityOccurrences.referentHandle,
    shownCopy: reviewedIdentityOccurrences.shownCompleteCurrentSources,
    inspectedCopy: reviewedIdentityOccurrences.inspectedCompleteCurrentSources,
    shownHash: reviewedIdentityOccurrences.shownSourcesHash,
    inspectedHash: reviewedIdentityOccurrences.inspectedSourcesHash,
  }).from(reviewedIdentityOccurrences).where(eq(reviewedIdentityOccurrences.bookId, bookId))
    .orderBy(reviewedIdentityOccurrences.referentHandle),
  sets: await tx.select().from(reviewedIdentitySourceSets).where(eq(reviewedIdentitySourceSets.bookId, bookId)),
});

describe.skipIf(!databaseUrl)("reviewed identity source sets (SQL)", () => {
  it("writes each distinct list once per chapter and reads back the same bytes from either form", async () => {
    await inRolledBackFixture("1", async ({ tx, bookId, blockIds, comparisonsConfig }) => {
      const stored = await storage(tx, bookId);
      // [b0,b1,b2] shared by three rows, [] by two, [b0] by one: three sets.
      expect(stored.sets).toHaveLength(3);
      expect(stored.rows.every((row) => row.shownCopy === null && row.inspectedCopy === null &&
        row.shownHash !== null && row.inspectedHash !== null)).toBe(true);
      expect(new Set(stored.rows.map((row) => row.shownHash)).size).toBe(1);
      const sets = await readAll(tx, bookId, comparisonsConfig);
      const ref = (index: number) => ({ sourceBlockId: `b${index}`, sourceBlockDatabaseId: blockIds[index],
        textHash: sha256(texts[index]!) });
      const origin = sets.parsed.tool.reviewedIdentityHistory.origin;
      expect(origin.shownCompleteCurrentSources).toEqual([0, 1, 2].map(ref));
      expect(origin.inspectedCompleteCurrentSources).toEqual([]);
      // jsonb's key order, as the per-row copies always returned it.
      expect(Object.keys(origin.shownCompleteCurrentSources[0]!))
        .toEqual(["textHash", "sourceBlockId", "sourceBlockDatabaseId"]);
      expect(sets.parsed.context.distinctions).toHaveLength(1);
      expect(sets.parsed.context.distinctions[0]!.shownCompleteCurrentSources).toEqual([0, 1, 2].map(ref));

      // The same list again (a retry or a later chapter) reuses its address.
      const [again] = await storeReviewedIdentitySourceSets(tx, bookId, [[0, 1, 2].map(ref)]);
      expect(again).toBe(stored.rows[0]!.shownHash);
      expect((await storage(tx, bookId)).sets).toHaveLength(3);

      await tx.execute(toCopies(bookId));
      expect((await storage(tx, bookId)).rows.every((row) => row.shownHash === null && row.shownCopy !== null))
        .toBe(true);
      const copies = await readAll(tx, bookId, comparisonsConfig);
      expect(copies.tool).toBe(sets.tool);
      expect(copies.context).toBe(sets.context);
      expect(copies.inspector).toBe(sets.inspector);
    });
  });

  it('flag "0" writes per-row copies, and the migration backfill converts them byte for byte', async () => {
    await inRolledBackFixture("0", async ({ tx, bookId, comparisonsConfig }) => {
      const stored = await storage(tx, bookId);
      expect(stored.sets).toEqual([]);
      expect(stored.rows).toHaveLength(3);
      expect(stored.rows.every((row) => row.shownHash === null && row.inspectedHash === null &&
        row.shownCopy?.length === 3 && row.inspectedCopy !== null)).toBe(true);
      const copies = await readAll(tx, bookId, comparisonsConfig);
      expect(backfill).toHaveLength(2);
      for (const statement of backfill) await tx.execute(sql.raw(statement));
      const converted = await storage(tx, bookId);
      expect(converted.sets).toHaveLength(3);
      expect(converted.rows.every((row) => row.shownCopy === null && row.shownHash !== null)).toBe(true);
      const sets = await readAll(tx, bookId, comparisonsConfig);
      expect(sets.tool).toBe(copies.tool);
      expect(sets.context).toBe(copies.context);
      expect(sets.inspector).toBe(copies.inspector);
    });
  });

  it("rejects a forged address, a missing set, and a row with both or neither form", async () => {
    await inRolledBackFixture("1", async ({ tx, bookId }) => {
      const [row] = await tx.select().from(reviewedIdentityOccurrences)
        .where(eq(reviewedIdentityOccurrences.bookId, bookId)).limit(1);
      const attempt = (statement: ReturnType<typeof sql>) =>
        tx.transaction(async (inner) => { await inner.execute(statement); });
      await expect(attempt(sql`insert into ${reviewedIdentitySourceSets} (book_id, sources_hash, sources)
        values (${bookId}::uuid, ${"0".repeat(64)}, '[]'::jsonb)`)).rejects.toThrow();
      await expect(attempt(sql`update ${reviewedIdentityOccurrences}
        set shown_sources_hash = ${"0".repeat(64)} where id = ${row!.id}::uuid`)).rejects.toThrow();
      await expect(attempt(sql`update ${reviewedIdentityOccurrences}
        set shown_complete_current_sources = '[]'::jsonb where id = ${row!.id}::uuid`)).rejects.toThrow();
      await expect(attempt(sql`update ${reviewedIdentityOccurrences}
        set shown_sources_hash = null where id = ${row!.id}::uuid`)).rejects.toThrow();
    });
  });
});

