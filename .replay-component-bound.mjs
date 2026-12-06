// Component review request-bound replay (COMPONENT_REVIEW_MAX_CANDIDATES).
//
// Re-runs ONE recorded entity component through the PRODUCTION
// reviewExtractionComponents path: the chapter's recorded
// component_review_input (private model-audit session), filtered to the
// observations/details owned by one primary ref, the chapter's persisted
// source blocks, and a read-only historian at the Chapter N-1 boundary of the
// database in DATABASE_URL (use the scratch DB the input came from).
// Each run starts cold: component-review cache files written by a run are
// removed before the next one. Results go to a private --out directory.
//
// Usage (from packages/ingest, with the run's env, e.g. the launch.sh exports):
//   node --import tsx ../../.replay-component-bound.mjs --session ID --chapter N \
//     --ref REF --out DIR [--runs 3] [--max 32]
//
// Reports per run: request count, part sizes, per-candidate dispositions,
// unanimity across runs, and agreement with the recorded component_review_output
// for the same candidates when that chapter recorded one.
import { mkdirSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    session: { type: "string" },
    chapter: { type: "string" },
    ref: { type: "string" },
    out: { type: "string" },
    runs: { type: "string", default: "3" },
    max: { type: "string", default: "32" },
  },
});
if (!values.session || !values.chapter || !values.ref || !values.out) {
  throw new Error("usage: --session ID --chapter N --ref REF --out DIR [--runs 3] [--max 32]");
}
if (existsSync(values.out)) throw new Error("REPLAY_OUT_EXISTS");
process.env.COMPONENT_REVIEW_MAX_CANDIDATES = values.max;

const root = "/Users/haydencarpenter/Books/LOTM/knowledge-tracker";
const { getConfig } = await import(`${root}/packages/ingest/src/config.ts`);
const { reviewExtractionComponents } = await import(`${root}/packages/ingest/src/pipeline/component-review.ts`);
const { Historian } = await import(`${root}/packages/ingest/src/pipeline/historian.ts`);
const { createDatabase, books, documents, sourceBlocks } = await import("@lotm/db");
const { and, asc, eq } = await import("drizzle-orm");

const chapter = Number(values.chapter);
const audit = `${root}/.data/model-audit`;
// Loose or sealed (packed) sessions alike, through the single trail accessor.
const { openTrailStore } = await import(new URL("./packages/llm/src/trail-store.mjs", import.meta.url).href);
const trail = openTrailStore(audit);
const records = trail.readSessionRecords(values.session)
  .map(({ bytes }) => JSON.parse(bytes.toString("utf8")))
  .filter((record) => record.context?.chapter === chapter)
  .sort((a, b) => a.sequence - b.sequence);
const blobOf = (record) => JSON.parse(trail.readBlob(record.payload.hash).toString("utf8"));
const inputRecord = records.filter((record) => record.type === "component_review_input").at(-1);
if (!inputRecord) throw new Error("REPLAY_COMPONENT_INPUT_MISSING");
const recorded = blobOf(inputRecord);
const standalone = new Set(recorded.standaloneObservationCandidateIds);
// Keep the recorded entities/aliases: production builds the review registry
// from output.entities first, and each card's objectHandle is its position in
// that registry. Under IDENTITY_OWNS_MENTIONS (default) they are not reviewed
// here, so they change no request except through that numbering. Dropping them
// renumbered handles (object:21 -> object:28) and changed a marginal decision.
const output = {
  entities: recorded.output.entities,
  aliases: recorded.output.aliases,
  relationships: [],
  observations: recorded.output.observations.filter(
    (candidate) => candidate.entityRef === values.ref && !standalone.has(candidate.candidateId),
  ),
  details: recorded.output.details.filter((candidate) => candidate.subjectRef === values.ref),
};
const candidateIds = [...output.observations, ...output.details].map((candidate) => candidate.candidateId);
if (candidateIds.length === 0) throw new Error("REPLAY_COMPONENT_EMPTY");
const outputRecord = records.filter((record) => record.type === "component_review_output").at(-1);
const baseline = new Map();
if (outputRecord) {
  for (const review of blobOf(outputRecord).reviews ?? []) {
    for (const [index, disposition] of review.decisions) {
      const id = review.candidateIds[index];
      if (candidateIds.includes(id)) baseline.set(id, disposition);
    }
  }
}

const config = getConfig();
const { db, connection } = createDatabase(config.DATABASE_URL);
const cacheDir = `${root}/.data/component-review-cache`;
mkdirSync(values.out, { recursive: true, mode: 0o700 });
const runs = [];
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
  for (let run = 1; run <= Number(values.runs); run++) {
    const before = new Set(existsSync(cacheDir) ? readdirSync(cacheDir) : []);
    const started = Date.now();
    let result;
    let failure = null;
    try {
      result = await reviewExtractionComponents({
        config, historian, chapter, blocks, output, registry: recorded.registry,
        reviewedIdentity: { entities: output.entities, aliases: output.aliases }, standaloneObservationCandidateIds: standalone,
      });
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    for (const file of readdirSync(cacheDir)) if (!before.has(file)) rmSync(`${cacheDir}/${file}`);
    const dispositions = {};
    for (const review of result?.reviews ?? []) {
      for (const [index, disposition] of review.decisions) dispositions[review.candidateIds[index]] = disposition;
    }
    const summary = {
      run, wallMs: Date.now() - started, failure,
      requests: result?.reviews.length ?? 0,
      partSizes: result?.reviews.map((review) => review.candidateIds.length) ?? [],
      dispositions,
    };
    runs.push(summary);
    writeFileSync(`${values.out}/run-${run}.json`, JSON.stringify({ ...summary, reviews: result?.reviews ?? null }, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ stage: "component_bound_replay_run", run, wallMs: summary.wallMs, failure, requests: summary.requests, partSizes: summary.partSizes }));
  }
} finally {
  await connection.end();
}

const unanimous = candidateIds.filter((id) => new Set(runs.map((run) => run.dispositions[id])).size === 1);
const flips = candidateIds.filter((id) => !unanimous.includes(id));
const vsBaseline = baseline.size
  ? candidateIds.filter((id) => baseline.has(id)).map((id) => ({ id, baseline: baseline.get(id), runs: runs.map((run) => run.dispositions[id] ?? null) }))
  : [];
const changed = vsBaseline.filter((row) => row.runs.some((value) => value !== row.baseline));
const counts = (dispositions) => Object.values(dispositions).reduce((acc, value) => ({ ...acc, [value]: (acc[value] ?? 0) + 1 }), {});
const report = {
  session: values.session, chapter, ref: values.ref, max: Number(values.max), candidates: candidateIds.length,
  runs: runs.map((run) => ({ run: run.run, failure: run.failure, requests: run.requests, partSizes: run.partSizes, wallMs: run.wallMs, counts: counts(run.dispositions) })),
  allCompleted: runs.every((run) => !run.failure),
  unanimousCandidates: unanimous.length, nonUnanimous: flips,
  baselineCandidates: baseline.size, baselineCounts: counts(Object.fromEntries(baseline)), differsFromBaseline: changed,
};
writeFileSync(`${values.out}/report.json`, JSON.stringify(report, null, 2), { mode: 0o600 });
console.log(JSON.stringify({ stage: "component_bound_replay_complete", ...report, differsFromBaseline: changed.length }));
