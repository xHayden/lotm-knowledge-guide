/**
 * Offline prototype for window-batched identity decisions (Phase 1 of
 * docs/identity-batched-windows-design-2026-12-02.md). Never writes corpus
 * state; outputs stay under the private, git-ignored .data/identity-batched-eval/.
 *
 *   freeze --chapter N [--chapter M ...] --out NAME
 *       Read-only. Writes NAME/inputs/chapter-N.json (what the model may see)
 *       and NAME/labels/chapter-N.json (the published reference), separately.
 *   run --in NAME --chapter N --model MODEL [--repeat K] [--window-size 20]
 *       [--consolidate] (offline A/B arm: one chapter roster turn with a verdict per checked pair)
 *       [--reuse-windows RUN_ID] (skip window calls whose rebuilt request is
 *                       byte-identical to RUN_ID's; aborts on any mismatch)
 *       [--compact] (offline arm: bounded single-turn windows, sparse cmp rows)
 *       [--uncapped-must-compare] (IDENTITY_MUST_COMPARE_CAP=0 arm)
 *       Local Ollama, or AI Gateway when MODEL contains "/" (paid: check
 *       scripts/model-spend-ledger.mjs first). Reads NAME/inputs only; writes NAME/runs/<id>/.
 *   score --in NAME --run RUN_ID
 *       Compares a run with NAME/labels at entity level; the reference is not
 *       gold, so every disagreement is listed for triage.
 *   verify-requests --in NAME --session UUID [--chapter N ...] [--audit-root DIR]
 *       [--uncapped-must-compare] (runs whose code predates IDENTITY_MUST_COMPARE_CAP, e.g. e and f)
 *       No model or database calls. Rebuilds every window request of the
 *       recorded batched review that produced each frozen chapter (decision
 *       trail session UUID, matched by the freeze's resolver run ID) with the
 *       production builder, the recorded arm and the recorded accepted earlier
 *       windows, and compares sha256 with the recorded requestSha256. Exits 1
 *       on any mismatch.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createDatabase } from "@lotm/db";
import { setModelUsageObserver, structuredChat, type ModelUsageEvent } from "@lotm/llm";
import { getConfig } from "../config";
import { Historian } from "../pipeline/historian";
import {
  assemblePrediction,
  BATCHED_INPUT_FORMAT,
  BATCHED_PROMPT_VERSION,
  batchedWindowOutputSchema,
  buildWindowMessages,
  chapterDistinctions,
  opaqueIdentifiersIn,
  planWindows,
  windowIssues,
  type BatchedWindowOutput,
  type FrozenChapter,
  type FrozenDistinction,
  type FrozenPrior,
  type FrozenReferent,
  type RequestArm,
  type ConsolidationOutput,
  type LegacyConsolidationOutput,
  CONSOLIDATION_PROMPT_VERSION,
  addCandidateCardExcerpt,
  collapseRepeatedHistory,
  priorFromCandidateCard,
  mergesOf,
  buildConsolidationMessages,
  consolidationIssues,
  consolidationOutputSchema,
} from "../pipeline/identity-batched-core";
import { modelAuditRoot } from "@lotm/llm/audit";
import { readRecordedBatchedReviews, rebuildRecordedWindows } from "./identity-batched-replay";
import { scoreChapter, type ChapterLabels } from "./identity-batched-score";
import { loadAuditSchema, reviewedIdentitySourceStorage } from "./schema-probe";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const evalRoot = resolve(root, ".data/identity-batched-eval");
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

function privateDir(name: string) {
  const dir = resolve(evalRoot, name);
  const rel = relative(evalRoot, dir);
  if (!rel || rel.startsWith("..") || rel.startsWith("/")) throw new Error("BATCHED_OUTPUT_MUST_BE_PRIVATE_SUBDIRECTORY");
  return dir;
}
const writeJson = (file: string, value: unknown) =>
  writeFile(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: "wx" });

// ---------------------------------------------------------------- freeze

type CardRow = Record<string, unknown>;
type DecisionRow = {
  referent_candidate_id: string;
  block_id: string;
  proposed_name: string;
  proposed_kind: string;
  evidence_quote: string;
  candidate_set: CardRow[];
  historian_candidates: CardRow[] | null;
  book_id: string;
};

const asString = (value: unknown) => (typeof value === "string" ? value : null);

/** The same database with every session read only at the server (a postgres.js startup parameter). */
function readOnlySessionUrl(databaseUrl: string) {
  const url = new URL(databaseUrl);
  url.searchParams.set("default_transaction_read_only", "on");
  return url.toString();
}

async function freeze(chapters: number[], name: string) {
  const config = getConfig();
  const out = privateDir(name);
  // Every session is read only at the server; the historian reads below run
  // outside the raw-SQL transaction, so the pool needs a second connection.
  const { connection, db } = createDatabase(readOnlySessionUrl(config.DATABASE_URL), { maxConnections: 2 });
  const provenance: unknown[] = [];
  try {
    // Distinctions come from production's reviewed-identity loader, which reads
    // migration 40's shared source sets. That loader's source hash keys the
    // extraction cache, so it has no legacy-schema arm: freeze an older run
    // database from a checkout that predates the migration.
    if (chapters.some((chapter) => chapter > 1) && config.IDENTITY_REVIEW_PERSISTENT_CONTEXT !== "0" &&
      reviewedIdentitySourceStorage(await loadAuditSchema(db)).storage !== "source_sets")
      throw new Error("BATCHED_FREEZE_SCHEMA_PREDATES_SOURCE_SETS: use a checkout before migration 20261206052302");
    await mkdir(evalRoot, { recursive: true, mode: 0o700 });
    await mkdir(out, { mode: 0o700 });
    await mkdir(join(out, "inputs"), { mode: 0o700 });
    await mkdir(join(out, "labels"), { mode: 0o700 });
    for (const chapter of chapters) {
      await connection.begin("read only", async (sql) => {
        const [latest] = await sql<{ ingestion_run_id: string }[]>`
          select ingestion_run_id from knowledge.entity_resolution_decisions
          where current_chapter = ${chapter} order by created_at desc limit 1`;
        if (!latest) throw new Error(`BATCHED_NO_RESOLVER_RUN:${chapter}`);
        const decisions = await sql<DecisionRow[]>`
          select distinct on (d.referent_candidate_id)
            d.referent_candidate_id, d.block_id, d.proposed_name, d.proposed_kind, d.evidence_quote,
            d.candidate_set, h.result->'candidates' as historian_candidates, d.book_id
          from knowledge.entity_resolution_decisions d
          left join knowledge.historian_tool_invocations h on h.id = d.candidate_tool_invocation_id
          where d.current_chapter = ${chapter} and d.ingestion_run_id = ${latest.ingestion_run_id}
          order by d.referent_candidate_id, d.created_at desc`;
        const blocks = await sql<{ block_id: string; block_order: number; exact_text: string; document_id: string }[]>`
          select b.block_id, b.block_order, b.exact_text, b.document_id
          from source.source_blocks b join source.documents doc on doc.id = b.document_id
          where doc.canonical_chapter = ${chapter} order by b.block_order`;
        if (new Set(blocks.map((block) => block.document_id)).size !== 1) throw new Error(`BATCHED_CHAPTER_DOCUMENT_COUNT:${chapter}`);
        const blockOrder = new Map(blocks.map((block) => [block.block_id, block]));

        // Source order: block order, then the quote's position in its block.
        const ordered = [...decisions].sort((a, b) => {
          const blockA = blockOrder.get(a.block_id);
          const blockB = blockOrder.get(b.block_id);
          if (!blockA || !blockB) throw new Error(`BATCHED_BLOCK_MISSING:${chapter}`);
          if (blockA.block_order !== blockB.block_order) return blockA.block_order - blockB.block_order;
          const position = (row: DecisionRow, text: string) => Math.max(0, text.indexOf(row.evidence_quote));
          return position(a, blockA.exact_text) - position(b, blockB.exact_text) ||
            a.referent_candidate_id.localeCompare(b.referent_candidate_id);
        });

        // Priors: deduplicated by exact entity ID, in order of first exposure.
        const priorByEntity = new Map<string, FrozenPrior & { entityId: string }>();
        const referents: FrozenReferent[] = [];
        const candidateIdByHandle: Record<string, string> = {};
        // Per referent: the prior each shown candidate entity became.
        const shownPriorByEntity: Array<Map<string, string>> = [];
        ordered.forEach((row, index) => {
          const r = `r${index + 1}`;
          candidateIdByHandle[r] = row.referent_candidate_id;
          const candidates: string[] = [];
          const exact: string[] = [];
          const shown = new Map<string, string>();
          shownPriorByEntity.push(shown);
          row.candidate_set.forEach((card) => {
            const handle = asString(card.candidateHandle) ?? "";
            const match = /^candidate:(\d+)$/u.exec(handle);
            if (!match) return; // current-chapter cards: every referent is in the inventory
            const entityId = asString(row.historian_candidates?.[Number(match[1])]?.entityRef);
            if (!entityId) throw new Error(`BATCHED_PRIOR_ENTITY_MISSING:${chapter}:${row.referent_candidate_id}`);
            let prior = priorByEntity.get(entityId);
            if (!prior) {
              prior = { entityId, ...priorFromCandidateCard(`p${priorByEntity.size + 1}`, card) };
              priorByEntity.set(entityId, prior);
            }
            addCandidateCardExcerpt(prior, card);
            shown.set(entityId, prior.p);
            if (!candidates.includes(prior.p)) candidates.push(prior.p);
            if (card.exactMatch === true && !exact.includes(prior.p)) exact.push(prior.p);
          });
          referents.push({
            r, text: row.proposed_name, kind: row.proposed_kind, b: row.block_id,
            quote: row.evidence_quote, candidates, exact,
          });
        });
        for (const prior of priorByEntity.values()) collapseRepeatedHistory(prior);

        const entityIds = [...priorByEntity.keys()];
        // Distinctions: production's own path, not a separate query. Each
        // referent's candidate set loads the reviewed identity context the
        // historian loaded for it (its candidates in retrieval order, the N-1
        // boundary and N-1 identity components, latest record per pair, stored
        // orientation); chapterDistinctions then orders the chapter list as
        // buildBatchedChapterInput does.
        const links: FrozenDistinction[] = [];
        if (ordered.length > 0 && chapter > 1) {
          const historian = await Historian.createReadOnly(db, config, chapter - 1, ordered[0]!.book_id);
          for (const [index, row] of ordered.entries()) {
            const retrieved = (row.historian_candidates ?? []).map((card) => asString(card.entityRef));
            if (retrieved.length === 0) continue;
            if (retrieved.some((entityId) => entityId === null)) throw new Error(`BATCHED_PRIOR_ENTITY_MISSING:${chapter}:${row.referent_candidate_id}`);
            const context = await historian.loadReviewedIdentityContextForEntities(retrieved as string[]);
            const shown = shownPriorByEntity[index]!;
            for (const record of context?.distinctions ?? []) {
              const a = shown.get(record.leftCandidateId);
              const b = shown.get(record.rightCandidateId);
              if (a && b && a !== b) links.push({ a, b, ch: record.visibleFromChapter });
            }
          }
        }
        const distinctions = chapterDistinctions(links);

        const frozen: FrozenChapter = {
          format: BATCHED_INPUT_FORMAT,
          chapter,
          source: blocks.map((block) => ({ b: block.block_id, text: block.exact_text })),
          priors: [...priorByEntity.values()].map(({ entityId: _entityId, ...prior }) => prior),
          distinctions,
          referents,
        };
        const leaked = opaqueIdentifiersIn(JSON.stringify(frozen));
        if (leaked.length > 0) throw new Error(`BATCHED_INPUT_OPAQUE_ID:${chapter}:${leaked.length}`);

        // Labels: the published reviewed occurrence for each referent.
        const occurrences = await sql<{ candidate_id: string; entity_id: string; designation: unknown }[]>`
          select distinct on (candidate_id) candidate_id, entity_id, designation
          from knowledge.reviewed_identity_occurrences
          where visible_from_chapter = ${chapter} and candidate_id = any(${sql.array(Object.values(candidateIdByHandle))}::text[])
          order by candidate_id, created_at desc`;
        const occurrenceByCandidate = new Map(occurrences.map((row) => [row.candidate_id, row]));
        const labelEntityIds = [...new Set([...entityIds, ...occurrences.map((row) => row.entity_id)])];
        const names = labelEntityIds.length === 0 ? [] : await sql<{ entity_id: string; display_name: string }[]>`
          select distinct on (entity_id) entity_id, display_name from knowledge.entity_names
          where entity_id = any(${sql.array(labelEntityIds)}::uuid[]) and visible_from_chapter <= ${chapter}
          order by entity_id, visible_from_chapter, created_at`;
        const labels: ChapterLabels = {
          chapter,
          priorEntityIds: Object.fromEntries([...priorByEntity.values()].map((prior) => [prior.p, prior.entityId])),
          referents: Object.fromEntries(Object.entries(candidateIdByHandle).map(([r, candidateId]) => {
            const occurrence = occurrenceByCandidate.get(candidateId);
            return [r, { candidateId, entityId: occurrence?.entity_id ?? null, designation: occurrence?.designation ?? null }];
          })),
          entityNames: Object.fromEntries(names.map((row) => [row.entity_id, row.display_name])),
        };
        const inputText = JSON.stringify(frozen);
        await writeJson(join(out, "inputs", `chapter-${chapter}.json`), frozen);
        await writeJson(join(out, "labels", `chapter-${chapter}.json`), labels);
        const summary = {
          chapter,
          resolverRunId: latest.ingestion_run_id,
          referents: referents.length,
          priors: frozen.priors.length,
          distinctions: distinctions.length,
          blocks: blocks.length,
          inputChars: inputText.length,
          inputSha256: sha256(inputText),
          labeled: occurrences.length,
        };
        provenance.push(summary);
        console.log(JSON.stringify({ phase: "frozen", ...summary }));
      });
    }
  } finally {
    await connection.end();
  }
  await writeJson(join(out, "provenance.json"), {
    format: BATCHED_INPUT_FORMAT,
    frozenAt: new Date().toISOString(),
    database: new URL(config.DATABASE_URL).pathname.slice(1),
    // Freezes without this field derived distinctions from a direct
    // entity-pair query (other order, orientation and no identity
    // components); their priorDistinctions do not reproduce production's.
    distinctionSource: "historian-candidate-sets",
    chapters: provenance,
  });
}

// ---------------------------------------------------------------- run

class BatchedControllerIssues extends Error {
  constructor(readonly issues: string[]) {
    super("BATCHED_CONTROLLER_ISSUES");
  }
}

type Think = false | "low" | "medium" | "high";
type RecordedRun = {
  chapter: number; model: string; promptVersion: string;
  settings: { think: Think; windowSize: number };
  windows: Array<{ requestSha256: string; output: BatchedWindowOutput | null }>;
};

async function run(input: { name: string; chapter: number; model: string; repeat: number; windowSize: number; think: Think; arm: RequestArm; reuseWindows?: string }) {
  const dir = privateDir(input.name);
  const chapter = JSON.parse(await readFile(join(dir, "inputs", `chapter-${input.chapter}.json`), "utf8")) as FrozenChapter;
  if (chapter.format !== BATCHED_INPUT_FORMAT) throw new Error("BATCHED_INPUT_FORMAT_MISMATCH");
  // Reuse is only for requests proven byte-identical to a recorded run's
  // (checked per window below); it never substitutes a different request.
  const reuse = input.reuseWindows
    ? JSON.parse(await readFile(join(dir, "runs", input.reuseWindows, "run.json"), "utf8")) as RecordedRun
    : null;
  if (reuse && (reuse.chapter !== input.chapter || reuse.model !== input.model || reuse.promptVersion !== BATCHED_PROMPT_VERSION
    || reuse.settings.think !== input.think || reuse.settings.windowSize !== input.windowSize)) throw new Error("BATCHED_REUSE_SETTINGS_MISMATCH");
  const consolidateTag = (input.arm.consolidate ? `-consolidate-${CONSOLIDATION_PROMPT_VERSION.replace("identity-consolidation-", "")}` : "")
    + (input.arm.compact ? "-compact" : "") + (input.arm.decidedList ? "-decided" : "") + (input.arm.sparseCmp ? "-sparse" : "")
    + (input.arm.uncappedMustCompare ? "-uncapped" : "");
  const runId = `ch${input.chapter}-${BATCHED_PROMPT_VERSION.replace("identity-batched-prompt-", "")}-${input.model.replace(/[^a-z0-9.-]+/giu, "_")}-think_${input.think}${consolidateTag}-r${input.repeat}-${new Date().toISOString().replace(/[:.]/gu, "-")}`;
  const out = join(dir, "runs", runId);
  await mkdir(join(dir, "runs"), { recursive: true, mode: 0o700 });
  await mkdir(out, { mode: 0o700 });
  const config = input.model.includes("/")
    ? { ...getConfig(), LLM_CHAT_PROVIDER: "vercel-ai-gateway" as const, AI_GATEWAY_MODEL: input.model }
    : { ...getConfig(), LLM_CHAT_PROVIDER: "ollama" as const, OLLAMA_EXTRACTION_MODEL: input.model };
  const windows = planWindows(chapter.referents, input.windowSize);
  const history: Array<{ index: number; content: string }> = [];
  const accepted: BatchedWindowOutput["decisions"] = [];
  const windowRecords: unknown[] = [];
  let usage: ModelUsageEvent[] = [];
  setModelUsageObserver((event) => usage.push(event));
  const started = Date.now();
  for (let index = 0; index < windows.length; index += 1) {
    const messages = buildWindowMessages(chapter, windows, index, history, input.arm);
    const leaked = opaqueIdentifiersIn(JSON.stringify(messages));
    if (leaked.length > 0) throw new Error(`BATCHED_REQUEST_OPAQUE_ID:${leaked.length}`);
    if (reuse) {
      const recorded = reuse.windows[index];
      if (!recorded?.output || recorded.requestSha256 !== sha256(JSON.stringify(messages))) throw new Error(`BATCHED_REUSE_REQUEST_MISMATCH:window_${index}`);
      accepted.push(...recorded.output.decisions);
      history.push({ index, content: JSON.stringify(recorded.output) });
      windowRecords.push({ ...recorded, reusedFrom: input.reuseWindows });
      console.log(JSON.stringify({ phase: "window", runId, window: `${index + 1}/${windows.length}`, reusedFrom: input.reuseWindows }));
      continue;
    }
    const invalid: Array<{ repairAttempt: number; seed: number; content: string; error: string }> = [];
    usage = [];
    const windowStarted = Date.now();
    let output: BatchedWindowOutput | null = null;
    let failure: string | null = null;
    try {
      output = await structuredChat(config, batchedWindowOutputSchema, messages, {
        operation: "identity_batched_window",
        think: input.think,
        numPredict: 8_192,
        numContext: 131_072,
        maxRepairs: 2,
        // No seed override: whole-operation retries use the default
        // 42 + retryIndex ladder instead of replaying an exhausted seed.
        timeoutMs: 30 * 60_000,
        validateOutput: (candidate) => {
          const issues = windowIssues(chapter, windows, index, accepted, candidate, input.arm);
          if (issues.length > 0) throw new BatchedControllerIssues(issues);
        },
        repairFeedback: (error) => error instanceof BatchedControllerIssues
          ? `The answer cannot be accepted yet:\n- ${error.issues.join("\n- ")}\nReturn the complete corrected JSON for this message, deciding only the referents in its decide list.`
          : null,
        onInvalidOutput: (event) => invalid.push({
          repairAttempt: event.repairAttempt,
          seed: event.seed,
          content: event.content,
          error: event.error instanceof BatchedControllerIssues ? event.error.issues.join(" | ") : String(event.error),
        }),
      });
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    if (output) {
      accepted.push(...output.decisions);
      history.push({ index, content: JSON.stringify(output) });
    }
    const record = {
      index,
      referents: windows[index],
      requestMessages: messages.length,
      requestChars: JSON.stringify(messages).length,
      requestSha256: sha256(JSON.stringify(messages)),
      wallMs: Date.now() - windowStarted,
      calls: usage.map(({ inputTokens, outputTokens, durationMs }) => ({ inputTokens, outputTokens, durationMs })),
      invalid,
      failure,
      output,
    };
    windowRecords.push(record);
    console.log(JSON.stringify({
      phase: "window", runId, window: `${index + 1}/${windows.length}`, referents: windows[index]!.length,
      calls: record.calls.length, inputTokens: record.calls.map((call) => call.inputTokens),
      outputTokens: record.calls.map((call) => call.outputTokens), wallMs: record.wallMs,
      repairs: invalid.length, failure,
    }));
  }
  let consolidation: unknown = null;
  if (input.arm.consolidate && accepted.length > 0) {
    const messages = buildConsolidationMessages(chapter, windows, history, accepted);
    const leaked = opaqueIdentifiersIn(JSON.stringify(messages));
    if (leaked.length > 0) throw new Error(`BATCHED_REQUEST_OPAQUE_ID:${leaked.length}`);
    const invalid: Array<{ repairAttempt: number; seed: number; content: string; error: string }> = [];
    usage = [];
    const consolidationStarted = Date.now();
    let output: ConsolidationOutput | null = null;
    let failure: string | null = null;
    try {
      output = await structuredChat(config, consolidationOutputSchema, messages, {
        operation: "identity_batched_consolidation",
        think: input.think,
        numPredict: 4_096,
        numContext: 131_072,
        maxRepairs: 2,
        timeoutMs: 30 * 60_000,
        validateOutput: (candidate) => {
          const issues = consolidationIssues(chapter, accepted, candidate);
          if (issues.length > 0) throw new BatchedControllerIssues(issues);
        },
        repairFeedback: (error) => error instanceof BatchedControllerIssues
          ? `The answer cannot be accepted yet:\n- ${error.issues.join("\n- ")}\nReturn the complete corrected JSON for this message.`
          : null,
        onInvalidOutput: (event) => invalid.push({
          repairAttempt: event.repairAttempt,
          seed: event.seed,
          content: event.content,
          error: event.error instanceof BatchedControllerIssues ? event.error.issues.join(" | ") : String(event.error),
        }),
      });
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    consolidation = {
      promptVersion: CONSOLIDATION_PROMPT_VERSION,
      requestMessages: messages.length,
      requestChars: JSON.stringify(messages).length,
      requestSha256: sha256(JSON.stringify(messages)),
      wallMs: Date.now() - consolidationStarted,
      calls: usage.map(({ inputTokens, outputTokens, durationMs }) => ({ inputTokens, outputTokens, durationMs })),
      invalid,
      failure,
      output,
    };
    console.log(JSON.stringify({ phase: "consolidation", runId, checks: output?.checks.length ?? null, merges: output ? mergesOf(output).length : null, repairs: invalid.length, failure }));
  }
  setModelUsageObserver(null);
  await writeJson(join(out, "run.json"), {
    runId,
    chapter: input.chapter,
    model: input.model,
    repeat: input.repeat,
    promptVersion: BATCHED_PROMPT_VERSION,
    inputSha256: sha256(JSON.stringify(chapter)),
    settings: { think: input.think, numPredict: 8_192, numContext: 131_072, maxRepairs: 2, seedLadder: "42+retryIndex", windowSize: input.windowSize, arm: input.arm, ...(input.reuseWindows ? { reuseWindowsFrom: input.reuseWindows } : {}) },
    windows: windowRecords,
    consolidation,
    wallMs: Date.now() - started,
  });
  console.log(JSON.stringify({ phase: "run_done", runId, wallMs: Date.now() - started }));
  return runId;
}

// ---------------------------------------------------------------- score

async function score(name: string, runId: string) {
  const dir = privateDir(name);
  const record = JSON.parse(await readFile(join(dir, "runs", runId, "run.json"), "utf8")) as {
    chapter: number; windows: Array<{ output: BatchedWindowOutput | null; calls: Array<{ inputTokens: number; outputTokens: number }>; invalid: unknown[]; failure: string | null }>;
    wallMs: number; model: string;
    consolidation?: { output: ConsolidationOutput | LegacyConsolidationOutput | null; calls: Array<{ inputTokens: number; outputTokens: number }>; invalid: unknown[]; failure: string | null } | null;
  };
  const chapter = JSON.parse(await readFile(join(dir, "inputs", `chapter-${record.chapter}.json`), "utf8")) as FrozenChapter;
  const labels = JSON.parse(await readFile(join(dir, "labels", `chapter-${record.chapter}.json`), "utf8")) as ChapterLabels;
  const decisions = record.windows.flatMap((window) => window.output?.decisions ?? []);
  const merges = mergesOf(record.consolidation?.output);
  const prediction = assemblePrediction(chapter, decisions, merges);
  const result = scoreChapter(chapter, labels, prediction);
  const calls = [...record.windows.flatMap((window) => window.calls), ...(record.consolidation?.calls ?? [])];
  const summary = {
    runId,
    model: record.model,
    chapter: record.chapter,
    windows: record.windows.length,
    failedWindows: record.windows.filter((window) => window.failure).length,
    reusedWindows: record.windows.filter((window) => "reusedFrom" in window).length,
    repairTurns: record.windows.reduce((sum, window) => sum + window.invalid.length, 0) + (record.consolidation?.invalid.length ?? 0),
    consolidationMerges: record.consolidation ? merges.length : null,
    consolidationFailed: Boolean(record.consolidation?.failure),
    calls: calls.length,
    nominalInputTokens: calls.reduce((sum, call) => sum + call.inputTokens, 0),
    outputTokens: calls.reduce((sum, call) => sum + call.outputTokens, 0),
    wallMs: record.wallMs,
    referents: result.referents,
    // Referents the published reference binds. Unbound ones score as
    // singletons; with none bound (a chapter past the published range) the
    // scores below are not a measurement.
    referenceBound: chapter.referents.filter((referent) => labels.referents[referent.r]?.entityId).length,
    deferred: result.deferred,
    priorLinkAgreement: `${result.priorLink.agree}/${result.priorLink.total}`,
    priorLinks: { reference: result.priorLink.referenceLinked, predicted: result.priorLink.predictedLinked, bothSame: result.priorLink.bothLinkedSame },
    pairwise: {
      precision: Number(result.pairwise.precision.toFixed(3)),
      recall: Number(result.pairwise.recall.toFixed(3)),
      f1: Number(result.pairwise.f1.toFixed(3)),
    },
    priorDuplicateSignals: record.windows.flatMap((window) => window.output?.priorDuplicates ?? []).length,
  };
  await writeJson(join(dir, "runs", runId, "score.json"), { summary, prediction, disagreements: result.disagreements });
  console.log(JSON.stringify(summary));
}

// ---------------------------------------------------------------- verify-requests

async function verifyRequests(input: {
  name: string; sessionId: string; auditRoot: string; chapters: number[] | null; uncappedMustCompare: boolean;
}) {
  const dir = privateDir(input.name);
  const provenance = JSON.parse(await readFile(join(dir, "provenance.json"), "utf8")) as {
    chapters: Array<{ chapter: number; resolverRunId: string }>;
  };
  const reviews = await readRecordedBatchedReviews({ auditRoot: input.auditRoot, sessionId: input.sessionId });
  let windows = 0;
  let mismatched = 0;
  for (const frozen of provenance.chapters) {
    if (input.chapters && !input.chapters.includes(frozen.chapter)) continue;
    const chapter = JSON.parse(await readFile(join(dir, "inputs", `chapter-${frozen.chapter}.json`), "utf8")) as FrozenChapter;
    // Only the review of the run the freeze read; another run's review of the
    // same chapter saw other inputs and proves nothing about this freeze.
    const matching = reviews.filter((review) => review.chapter === frozen.chapter && review.ingestionRunId === frozen.resolverRunId);
    if (matching.length === 0) {
      console.log(JSON.stringify({ phase: "verify", chapter: frozen.chapter, status: "no_recorded_batched_review", resolverRunId: frozen.resolverRunId }));
      continue;
    }
    for (const review of matching) {
      const arm: RequestArm = { ...(review.arm ?? {}), ...(input.uncappedMustCompare ? { uncappedMustCompare: true } : {}) };
      const rebuilt = rebuildRecordedWindows(chapter, review, arm);
      const failed = rebuilt.filter((window) => !window.equal);
      windows += rebuilt.length;
      mismatched += failed.length;
      console.log(JSON.stringify({
        phase: "verify", chapter: frozen.chapter, ingestionRunId: review.ingestionRunId, cacheHit: review.cacheHit, arm,
        equal: `${rebuilt.length - failed.length}/${rebuilt.length}`,
        mismatched: failed.map((window) => ({ window: window.label, referentsMatch: window.referentsMatch, rebuilt: window.requestSha256, recorded: window.recordedSha256 })),
      }));
    }
  }
  console.log(JSON.stringify({ phase: "verify_done", windows, mismatched }));
  if (mismatched > 0 || windows === 0) process.exitCode = 1;
}

// ---------------------------------------------------------------- main

function thinkOption(value: string | undefined): Think {
  if (value === undefined || value === "false") return false;
  if (value === "low" || value === "medium" || value === "high") return value;
  throw new Error(`BATCHED_INVALID_THINK:${value}`);
}

async function main() {
  const [command, ...args] = process.argv.slice(2).filter((arg) => arg !== "--");
  const { values } = parseArgs({ args, options: {
    chapter: { type: "string", multiple: true }, out: { type: "string" }, in: { type: "string" },
    model: { type: "string" }, repeat: { type: "string" }, "window-size": { type: "string" }, run: { type: "string" },
    think: { type: "string" }, consolidate: { type: "boolean" }, compact: { type: "boolean" }, "decided-list": { type: "boolean" }, "sparse-cmp": { type: "boolean" }, "uncapped-must-compare": { type: "boolean" }, "reuse-windows": { type: "string" },
    session: { type: "string" }, "audit-root": { type: "string" },
  } });
  const integer = (value: string | undefined, fallback?: number) => {
    const n = value === undefined ? fallback : Number(value);
    if (n === undefined || !Number.isInteger(n) || n < 0) throw new Error(`BATCHED_INVALID_INTEGER:${value}`);
    return n;
  };
  if (command === "freeze") {
    if (!values.out || !values.chapter?.length) throw new Error("usage: freeze --chapter N --out NAME");
    await freeze(values.chapter.map((value) => integer(value)), values.out);
  } else if (command === "run") {
    if (!values.in || !values.model || values.chapter?.length !== 1) throw new Error("usage: run --in NAME --chapter N --model MODEL [--repeat K]");
    await run({
      name: values.in, chapter: integer(values.chapter[0]), model: values.model,
      repeat: integer(values.repeat, 1), windowSize: integer(values["window-size"], 20),
      think: thinkOption(values.think),
      arm: { ...(values.consolidate ? { consolidate: true } : {}), ...(values.compact ? { compact: true } : {}),
        ...(values["decided-list"] ? { decidedList: true } : {}), ...(values["sparse-cmp"] ? { sparseCmp: true } : {}),
        ...(values["uncapped-must-compare"] ? { uncappedMustCompare: true } : {}) },
      reuseWindows: values["reuse-windows"],
    });
  } else if (command === "score") {
    if (!values.in || !values.run) throw new Error("usage: score --in NAME --run RUN_ID");
    await score(values.in, values.run);
  } else if (command === "verify-requests") {
    if (!values.in || !values.session) throw new Error("usage: verify-requests --in NAME --session UUID [--chapter N ...]");
    await verifyRequests({
      name: values.in, sessionId: values.session, auditRoot: values["audit-root"] ?? modelAuditRoot,
      chapters: values.chapter?.length ? values.chapter.map((value) => integer(value)) : null,
      uncappedMustCompare: Boolean(values["uncapped-must-compare"]),
    });
  } else {
    console.log("identity-batched: freeze | run | score | verify-requests (see file header)");
  }
}

await main();
