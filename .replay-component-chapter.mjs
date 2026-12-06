// Chapter-level component-review replay: re-runs one recorded chapter's
// component_review_input through the production reviewExtractionComponents of
// the checkout in ROOT (env arms applied by the caller), and compares every
// candidate's disposition with the recorded component_review_output.
// Read-only historian at the Chapter N-1 boundary of DATABASE_URL.
// Usage (from ROOT/packages/ingest, run env exported):
//   ROOT=... node --import tsx cr-replay.mjs --session ID --chapter N --out DIR [--only-kind edge|entity]
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: {
  session: { type: "string" }, chapter: { type: "string" }, out: { type: "string" },
} });
if (!values.session || !values.chapter || !values.out) throw new Error("usage: --session ID --chapter N --out DIR");
if (existsSync(values.out)) throw new Error("REPLAY_OUT_EXISTS");
const root = process.env.ROOT ?? "/Users/haydencarpenter/Books/LOTM/kt-phase3";
const { getConfig } = await import(`${root}/packages/ingest/src/config.ts`);
const { reviewExtractionComponents } = await import(`${root}/packages/ingest/src/pipeline/component-review.ts`);
const { Historian } = await import(`${root}/packages/ingest/src/pipeline/historian.ts`);
const { createDatabase, books, documents, sourceBlocks } = await import("@lotm/db");
const { and, asc, eq } = await import("drizzle-orm");

const chapter = Number(values.chapter);
const audit = "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/.data/model-audit";
// Loose or sealed (packed) sessions alike, through the single trail accessor.
const { openTrailStore } = await import(new URL("./packages/llm/src/trail-store.mjs", import.meta.url).href);
const trail = openTrailStore(audit);
const records = trail.readSessionRecords(values.session)
  .map(({ bytes }) => JSON.parse(bytes.toString("utf8")))
  .filter((record) => record.context?.chapter === chapter)
  .sort((a, b) => a.sequence - b.sequence);
const blobOf = (record) => JSON.parse(trail.readBlob(record.payload.hash).toString("utf8"));
const inputRecord = records.filter((r) => r.type === "component_review_input").at(-1);
const outputRecord = records.filter((r) => r.type === "component_review_output").at(-1);
if (!inputRecord || !outputRecord) throw new Error("REPLAY_RECORDED_REVIEW_MISSING");
const recorded = blobOf(inputRecord);
const baseline = new Map();
for (const review of blobOf(outputRecord).reviews ?? []) {
  for (const [index, disposition, rationale] of review.decisions) baseline.set(review.candidateIds[index], { disposition, rationale });
}
const config = { ...getConfig() };
// Gateway arms: PER_CALL_EFFORT=1 drops the .env.local fixed effort so each turn
// maps its own think level (production: tool turns low, constrained turns none).
if (process.env.PER_CALL_EFFORT === "1") delete config.AI_GATEWAY_REASONING_EFFORT;
const { db, connection } = createDatabase(config.DATABASE_URL);
mkdirSync(values.out, { recursive: true, mode: 0o700 });
try {
  const [book] = await db.select({ id: books.id }).from(books).where(eq(books.slug, config.BOOK_SLUG)).limit(1);
  const [document] = await db.select({ id: documents.id }).from(documents).where(and(
    eq(documents.bookId, book.id), eq(documents.kind, "chapter"),
    eq(documents.canonicalChapter, chapter), eq(documents.parseState, "parsed"),
  )).limit(1);
  const blocks = await db.select({
    databaseId: sourceBlocks.id, id: sourceBlocks.blockId, order: sourceBlocks.order, kind: sourceBlocks.kind,
    text: sourceBlocks.exactText, startCodePoint: sourceBlocks.startCodePoint,
    endCodePoint: sourceBlocks.endCodePoint, textHash: sourceBlocks.textHash,
  }).from(sourceBlocks).where(eq(sourceBlocks.documentId, document.id)).orderBy(asc(sourceBlocks.order));
  const historian = await Historian.createReadOnly(db, config, chapter - 1, book.id);
  if (process.env.DRY === "1") {
    console.log(JSON.stringify({ stage: "cr_replay_dry", blocks: blocks.length, baseline: baseline.size, observations: recorded.output.observations.length, relationships: recorded.output.relationships.length, details: recorded.output.details.length, registry: recorded.registry.length, singleCall: config.COMPONENT_REVIEW_SINGLE_CALL ?? null }));
    process.exit(0);
  }
  const started = Date.now();
  const result = await reviewExtractionComponents({
    config, historian, chapter, blocks, output: recorded.output, registry: recorded.registry,
    reviewedIdentity: { entities: recorded.output.entities, aliases: recorded.output.aliases },
    standaloneObservationCandidateIds: new Set(recorded.standaloneObservationCandidateIds),
  });
  const wallMs = Date.now() - started;
  const rows = [];
  for (const review of result.reviews) {
    for (const [index, disposition, rationale] of review.decisions) {
      const id = review.candidateIds[index];
      rows.push({ id, componentKind: review.componentKind ?? null, size: review.candidateIds.length, arm: disposition, armRationale: rationale, baseline: baseline.get(id)?.disposition ?? null, baselineRationale: baseline.get(id)?.rationale ?? null });
    }
  }
  const compared = rows.filter((row) => row.baseline);
  const agree = compared.filter((row) => row.arm === row.baseline).length;
  const matrix = {};
  for (const row of compared) matrix[`${row.baseline}->${row.arm}`] = (matrix[`${row.baseline}->${row.arm}`] ?? 0) + 1;
  const report = {
    session: values.session, chapter, wallMs, reviews: result.reviews.length, candidates: rows.length,
    compared: compared.length, agree, agreement: compared.length ? agree / compared.length : null, matrix,
    env: Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(COMPONENT_REVIEW|CLAIM_|IDENTITY_OWNS|SEMANTIC_REVIEW)/.test(k))),
  };
  writeFileSync(`${values.out}/rows.json`, JSON.stringify(rows, null, 2), { mode: 0o600 });
  writeFileSync(`${values.out}/report.json`, JSON.stringify(report, null, 2), { mode: 0o600 });
  console.log(JSON.stringify({ stage: "cr_replay_complete", ...report }));
} finally {
  await connection.end();
}
