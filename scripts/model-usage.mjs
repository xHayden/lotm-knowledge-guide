import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import process from "node:process";

/**
 * Read-only token accounting over a run log. It aggregates the per-call
 * `model_usage` lines the compiler writes and, with prices, projects what the
 * same work would cost on a metered API.
 *
 * Only cold cache misses reach the model, so a warm re-run undercounts the
 * corpus. Compare a chapter range that actually ran cold.
 */

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1] ?? fallback;
}

function numberOption(name, fallback) {
  const raw = option(name, null);
  if (raw === null) return fallback;
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${name} must be a non-negative number`);
  }
  return parsed;
}

const logPath = option(
  "--log",
  new URL("../.data/logs/ingest.log", import.meta.url).pathname,
);
const inputPrice = numberOption("--input-price", null);
const outputPrice = numberOption("--output-price", null);
const projectedChapters = numberOption("--chapters", null);

// Without explicit prices, fall back to the same per-model table the
// maintenance page uses, so both report the same estimates.
let pricingTable = {};
if (inputPrice === null || outputPrice === null) {
  try {
    const { readFile } = await import("node:fs/promises");
    const parsed = JSON.parse(
      await readFile(
        new URL("../config/model-pricing.json", import.meta.url),
        "utf8",
      ),
    );
    pricingTable = parsed.models ?? {};
  } catch {
    pricingTable = {};
  }
}

function emptyTotals() {
  return {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    durationMs: 0,
  };
}

function add(totals, event) {
  totals.calls += 1;
  totals.inputTokens += event.inputTokens ?? 0;
  totals.outputTokens += event.outputTokens ?? 0;
  totals.durationMs += event.durationMs ?? 0;
}

function upsert(index, key, event) {
  let totals = index.get(key);
  if (!totals) {
    totals = emptyTotals();
    index.set(key, totals);
  }
  add(totals, event);
  return totals;
}

const run = emptyTotals();
const byOperation = new Map();
const byChapter = new Map();
const byModel = new Map();
let unattributedCalls = 0;
let chapterlessCalls = 0;
let memoHits = 0;
let lines = 0;

const reader = createInterface({
  input: createReadStream(logPath),
  crlfDelay: Number.POSITIVE_INFINITY,
});
for await (const line of reader) {
  if (!line.includes("\"model_usage\"")) continue;
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    continue;
  }
  if (event?.stage !== "model_usage") continue;
  // Model-call memo hits made no model call; they are timing markers only.
  if (event.memoHit === true) {
    memoHits += 1;
    continue;
  }
  lines += 1;
  add(run, event);
  upsert(byOperation, event.operation ?? "unattributed", event);
  upsert(byModel, event.model ?? "unknown", event);
  if (event.operation === "unattributed") unattributedCalls += 1;
  if (event.chapter === null || event.chapter === undefined) {
    chapterlessCalls += 1;
  } else {
    upsert(byChapter, event.chapter, event);
  }
}

if (lines === 0) {
  process.stderr.write(
    `No model_usage lines in ${logPath}. Run a cold ingestion first.\n`,
  );
  process.exitCode = 1;
}

const chapters = [...byChapter.entries()].sort(
  ([left], [right]) => left - right,
);
const chapterCount = chapters.length;
const perChapter = chapterCount
  ? {
      chapters: chapterCount,
      firstChapter: chapters[0][0],
      lastChapter: chapters[chapterCount - 1][0],
      calls: run.calls / chapterCount,
      inputTokens: run.inputTokens / chapterCount,
      outputTokens: run.outputTokens / chapterCount,
      durationMs: run.durationMs / chapterCount,
    }
  : null;

const round = (value, places = 2) => {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
};

const cost = (input, output, model) => {
  const prices =
    inputPrice !== null && outputPrice !== null
      ? { input: inputPrice, output: outputPrice }
      : model !== undefined
        ? pricingTable[model]
        : null;
  if (!prices) return null;
  const inputCost = (input / 1_000_000) * prices.input;
  const outputCost = (output / 1_000_000) * prices.output;
  return {
    input: round(inputCost, 4),
    output: round(outputCost, 4),
    total: round(inputCost + outputCost, 4),
  };
};

const modelCosts = () => {
  let total = 0;
  for (const [model, totals] of byModel) {
    const modelCost = cost(totals.inputTokens, totals.outputTokens, model);
    if (modelCost === null) return null;
    total += modelCost.total;
  }
  return { total: round(total, 4), basis: "config/model-pricing.json" };
};

const report = {
  log: logPath,
  measured: {
    ...run,
    unattributedCalls,
    chapterlessCalls,
    memoHits,
  },
  perChapter,
  operations: [...byOperation.entries()]
    .map(([operation, totals]) => ({
      operation,
      ...totals,
      inputTokensPerCall: Math.round(totals.inputTokens / totals.calls),
      outputTokensPerCall: Math.round(totals.outputTokens / totals.calls),
      cost: cost(totals.inputTokens, totals.outputTokens),
    }))
    .sort(
      (left, right) =>
        right.inputTokens + right.outputTokens -
        (left.inputTokens + left.outputTokens),
    ),
  models: [...byModel.entries()].map(([model, totals]) => ({
    model,
    ...totals,
    cost: cost(totals.inputTokens, totals.outputTokens, model),
  })),
  chapters: chapters.map(([chapter, totals]) => ({
    chapter,
    ...totals,
  })),
  measuredCost:
    inputPrice !== null && outputPrice !== null
      ? cost(run.inputTokens, run.outputTokens)
      : modelCosts(),
};

if (projectedChapters !== null && perChapter) {
  const inputTokens = perChapter.inputTokens * projectedChapters;
  const outputTokens = perChapter.outputTokens * projectedChapters;
  report.projection = {
    chapters: projectedChapters,
    basis: `${chapterCount} measured chapter(s)`,
    inputTokens: Math.round(inputTokens),
    outputTokens: Math.round(outputTokens),
    hours: round(
      (perChapter.durationMs * projectedChapters) / 3_600_000,
    ),
    cost: cost(inputTokens, outputTokens),
  };
}

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
