// Standing joint gate for the batched identity arm (IDENTITY_BATCHED_WINDOWS=1).
// See docs/pipeline.md, "Batched joint gate". The fixture holds frozen source
// text and private model traces, so it lives in the ignored
// .data/replay-fixtures/batched-joint-gate/ and never in the tree.
//
// Run from packages/ingest of the checkout under test (tsx resolves there):
//   node --import tsx ../../.replay-batched-gate.mjs prepare
//   node --import tsx ../../.replay-batched-gate.mjs dry  [--env K=V,...] [--model M] [--name N]
//   node --import tsx ../../.replay-batched-gate.mjs live --out NAME [--set dev|heldout|all] [--runs 3]
//        [--env K=V,...] [--model M] [--no-baseline] [--confirm-heldout] [--only id,...]
//
// Every request is built by THIS checkout's production code from frozen
// inputs: a window unit through requestBatchedWindow (one recorded identity
// window, with the recorded accepted answers of the earlier windows as
// history); a collision unit through the heading-collision review's selection,
// pair-request builder and verdict application, over the recorded window
// decisions and named components of its chapter. `prepare` and `dry` make no
// model call and never write a database; `live` sends to local Ollama only,
// must run under scripts/gpu-jobs.mjs, and scores the model's DECISIONS at
// entity level against the fixture's labels. Case IDs, notes and roles never
// enter a request; `dry` checks every built body for them.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

// Before any production module loads: replays never write the decision trail
// and never consult the request-bytes memo.
process.env.MODEL_AUDIT = "0";
process.env.MODEL_CALL_MEMO = "0";

const ROOT = dirname(fileURLToPath(import.meta.url));
const DEFAULT_MODEL = "inkling-2-mini:26b-a5b-nvfp4"; // the only model the v8 window prompt is validated on
const DEV = new Set([3, 4, 6, 8, 10, 12, 14, 16, 17, 19, 20]);
const HELDOUT = new Set([1, 2, 5, 7, 9, 11, 13, 15, 18]); // evaluation only, never tuning
// The batched arm as closed-loop runs e-g launched it; every other flag stays at its code default.
const BASE_ENV = { IDENTITY_BATCHED_WINDOWS: "1", COMPONENT_KIND_REVIEW: "0" };
const HC_OPERATION = "identity_heading_collision";

const { positionals, values: opts } = parseArgs({
  allowPositionals: true,
  options: {
    env: { type: "string", default: "" },
    model: { type: "string", default: DEFAULT_MODEL },
    name: { type: "string" },
    out: { type: "string" },
    set: { type: "string", default: "dev" },
    runs: { type: "string", default: "3" },
    only: { type: "string" },
    fixture: { type: "string" },
    "confirm-heldout": { type: "boolean", default: false },
    "no-baseline": { type: "boolean", default: false },
  },
});
const mode = positionals[0];
if (!["prepare", "dry", "live"].includes(mode)) throw new Error("usage: .replay-batched-gate.mjs prepare | dry | live --out NAME (see header)");
const FIXTURE = opts.fixture ?? join(ROOT, ".data/replay-fixtures/batched-joint-gate");
const AUDIT = process.env.BATCHED_GATE_AUDIT_ROOT ?? join(ROOT, ".data/model-audit");
const BASE_URL = process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434";

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const writePrivate = (path, value) => {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
};
const log = (stage, data = {}) => console.log(JSON.stringify({ stage, ...data }));
const parseEnv = (text) => Object.fromEntries(text.split(",").map((pair) => pair.trim()).filter(Boolean).map((pair) => {
  const at = pair.indexOf("=");
  if (at < 1) throw new Error(`GATE_ENV_PAIR_INVALID:${pair}`);
  return [pair.slice(0, at), pair.slice(at + 1)];
}));
const git = (...args) => spawnSync("git", ["-C", ROOT, ...args], { encoding: "utf8" }).stdout.trim();

// ------------------------------------------------------------------ production modules (this checkout)
const src = (path) => import(join(ROOT, "packages/ingest/src", path));
const core = await src("pipeline/identity-batched-core.ts");
const win = await src("pipeline/identity-batched-windows.ts");
const hc = await src("pipeline/identity-heading-collision.ts");
const pj = await src("pipeline/identity-pair-judgment.ts");
const { identityMeaningReferenceReviewEnabled } = await src("pipeline/identity-meaning-reference.ts");
const { structuredChat } = await src("pipeline/ollama.ts");
const { parseIngestionConfig } = await src("config.ts");
const { openTrailStore } = await import(join(ROOT, "packages/llm/src/trail-store.mjs"));

// Shell flags must not leak into a configuration: the gate's configuration is
// BASE_ENV + --env + --model on the code defaults, and nothing else.
const strayShellEnv = Object.keys(process.env).filter((key) => /^(IDENTITY_|COMPONENT_KIND_)/.test(key));
for (const key of strayShellEnv) delete process.env[key];

function withEnv(env, action) {
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  const restore = () => { for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value; };
  return Promise.resolve().then(action).finally(restore);
}
/** The production configuration for one gate arm, and its window transport. */
function armConfig(env, model) {
  const flags = { ...BASE_ENV, OLLAMA_EXTRACTION_MODEL: model, ...env };
  const config = parseIngestionConfig({
    SUPABASE_SERVICE_ROLE_KEY: "batched-gate-unused", LLM_CHAT_PROVIDER: "ollama", OLLAMA_BASE_URL: BASE_URL, ...flags,
  });
  if (!win.identityBatchedWindowsEnabled(config)) throw new Error("GATE_BATCHED_WINDOWS_OFF");
  if (identityMeaningReferenceReviewEnabled(config)) throw new Error("GATE_MEANING_REFERENCE_REVIEW_NOT_COVERED");
  const windowModel = win.identityBatchedWindowsModel(config);
  const transport = win.windowChatConfig(config, windowModel);
  if (transport.LLM_CHAT_PROVIDER !== "ollama") throw new Error("GATE_REFUSES_REMOTE_TRANSPORT");
  return {
    flags, transport, model: windowModel, arm: win.identityBatchedRequestArm(config),
    headingCollisions: hc.identityHeadingCollisionReviewEnabled(config),
  };
}

// ------------------------------------------------------------------ fixture
const RUNS = readJson(join(FIXTURE, "runs.json")).runs;
const setOf = (chapter) => (DEV.has(chapter) ? "dev" : HELDOUT.has(chapter) ? "heldout" : null);
const CASES = readJson(join(FIXTURE, "cases.json")).units;
for (const unit of CASES) {
  if (!setOf(unit.chapter)) throw new Error(`GATE_CHAPTER_IN_NEITHER_SET:${unit.id}`);
  if (!RUNS[unit.run]) throw new Error(`GATE_UNKNOWN_RUN:${unit.id}`);
}
const chapterCache = new Map();
function frozenChapter(run, chapter) {
  const key = `${run}:${chapter}`;
  if (!chapterCache.has(key)) chapterCache.set(key, readJson(join(FIXTURE, RUNS[run].freeze, "inputs", `chapter-${chapter}.json`)));
  return chapterCache.get(key);
}
const recordedPath = (run, chapter) => join(FIXTURE, "recorded", `${run}-ch${chapter}.json`);
const recordedCache = new Map();
function recorded(run, chapter) {
  const key = `${run}:${chapter}`;
  if (!recordedCache.has(key)) recordedCache.set(key, readJson(recordedPath(run, chapter)));
  return recordedCache.get(key);
}
let trail = null;
const store = () => (trail ??= openTrailStore(AUDIT));
const trailBlob = (hash) => {
  const bytes = store().readBlob(hash);
  if (!bytes) throw new Error(`GATE_TRAIL_BLOB_UNAVAILABLE:${hash.slice(0, 12)}`);
  return JSON.parse(bytes.toString("utf8"));
};
function selectedUnits(set) {
  const only = opts.only ? new Set(opts.only.split(",")) : null;
  return CASES.filter((unit) => (set === "all" || setOf(unit.chapter) === set) && (!only || only.has(unit.id)));
}

/** One window's replay context: the production plan, and the earlier windows' recorded accepted outputs as history. */
function windowContext(run, chapterNumber, windowNumber) {
  const chapter = frozenChapter(run, chapterNumber);
  const record = recorded(run, chapterNumber);
  const windows = core.planWindows(chapter.referents, win.batchedWindowSettings.windowSize);
  const index = windowNumber - 1;
  const planOk = windows.length === record.windows.length &&
    windows.every((window, i) => JSON.stringify(window) === JSON.stringify(record.windows[i].referents));
  if (!planOk) throw new Error(`GATE_WINDOW_PLAN_DIFFERS:${run}:${chapterNumber}`);
  const earlier = record.windows.slice(0, index);
  return {
    chapter, windows, index, window: record.windows[index],
    history: earlier.map((window) => ({ index: window.index, content: JSON.stringify(window.output) })),
    accepted: earlier.flatMap((window) => window.output.decisions),
  };
}

/**
 * One collision unit's state: the chapter's recorded window decisions and
 * named components, and its pairs. `selected` pairs come from production's
 * selection (the request production sends); `distinguished` are the pairs the
 * windows already marked different, which production never asks, re-keyed and
 * asked as a synthetic control request; an array is a frozen offline pair list.
 */
function collisionContext(unit) {
  const chapter = frozenChapter(unit.run, unit.chapter);
  const record = recorded(unit.run, unit.chapter);
  const decisions = record.windows.flatMap((window) => window.output.decisions);
  const named = (record.collision?.named ?? []).map((c) => ({ ...c, names: [] })); // names feed only the meaning-reference review
  let pairs;
  if (Array.isArray(unit.pairs)) pairs = unit.pairs.map(({ key, heading, a, b }) => ({ key, heading, a, b }));
  else {
    if (!record.collision) throw new Error(`GATE_NO_RECORDED_COLLISION_STATE:${unit.id}`);
    const selection = hc.selectHeadingCollisions(chapter, decisions, named);
    pairs = unit.pairs === "selected" ? selection.collisions
      : selection.distinguished.map((pair, i) => ({ key: `k${i + 1}`, ...pair }));
  }
  return { chapter, decisions, named, pairs, record };
}

// ------------------------------------------------------------------ requests
const realFetch = globalThis.fetch;
async function withFetch(handler, action) {
  globalThis.fetch = handler;
  try { return await action(); } finally { globalThis.fetch = realFetch; }
}
const refusal = () => new Response(JSON.stringify({ error: "batched gate: not sent" }), { status: 401, headers: { "content-type": "application/json" } });
const pathOf = (url) => new URL(String(url instanceof Request ? url.url : url)).pathname;

/** The pair request's transport, exactly as production's ask (minus its response cache). */
const pairAsk = (cfg) => async (_router, pairs, messages) => ({
  verdicts: await structuredChat(cfg.transport, pj.pairOutputSchema(pairs), messages, pj.pairChatOptions(HC_OPERATION, pairs.length)),
  cacheHit: false,
});

/** Runs a unit's production request path once under `cfg`; the fetch handler decides what is sent. */
async function runUnit(unit, ctx, cfg) {
  if (unit.type === "collision") {
    if (unit.pairs === "selected") {
      const routed = await hc.routeIdentityPairs({
        chapter: ctx.chapter, decisions: ctx.decisions, named: ctx.named, headingCollisions: true, meaningReferences: false, ask: pairAsk(cfg),
      });
      const round = routed.rounds[0];
      return { after: routed.decisions, verdicts: round?.verdicts ?? null, pairs: round?.pairs ?? [] };
    }
    const messages = hc.buildHeadingCollisionMessages(ctx.chapter, ctx.decisions, ctx.pairs);
    const { verdicts } = await pairAsk(cfg)(null, ctx.pairs, messages);
    const applied = hc.applyHeadingCollisionVerdicts(ctx.chapter, ctx.decisions, ctx.pairs, verdicts);
    return { after: applied.decisions, verdicts, pairs: ctx.pairs };
  }
  const result = await win.requestBatchedWindow({
    config: cfg.transport, chapter: ctx.chapter, windows: ctx.windows, index: ctx.index, history: ctx.history, accepted: ctx.accepted, arm: cfg.arm,
  });
  return { output: result.output, invalid: result.invalid };
}

/** The exact first wire request a unit sends under `cfg`, captured without sending. */
async function wireRequest(unit, ctx, cfg) {
  if (unit.type === "collision" && !cfg.headingCollisions) return null; // the arm under test does not run the review
  if (unit.type === "collision" && ctx.pairs.length === 0) return { body: null, sha256: null, captured: 0, messagesSha256: null };
  const captured = [];
  let error = null;
  await withEnv(cfg.flags, () => withFetch(async (url, init) => {
    captured.push({ path: pathOf(url), body: typeof init?.body === "string" ? init.body : null });
    return refusal();
  }, () => runUnit(unit, ctx, cfg))).catch((caught) => { error = caught instanceof Error ? caught.message : String(caught); });
  const first = captured[0];
  if (!first || first.path !== "/api/chat" || !first.body) throw new Error(`GATE_NO_CHAT_REQUEST_CAPTURED:${unit.id}:${error}`);
  const messagesSha256 = sha256(JSON.stringify(unit.type === "collision"
    ? hc.buildHeadingCollisionMessages(ctx.chapter, ctx.decisions, ctx.pairs)
    : core.buildWindowMessages(ctx.chapter, ctx.windows, ctx.index, ctx.history, cfg.arm)));
  return { body: first.body, sha256: sha256(first.body), captured: captured.length, messagesSha256 };
}

// Labels stay outside model state: no case ID, target ID, note or offline-control marker in any request.
function labelLeaks(unit, body) {
  if (!body) return [];
  const needles = [unit.id, ...unit.targets.flatMap((t) => [t.id, ...(t.note && t.note.length >= 16 ? [t.note] : [])]), "(negative)"];
  return needles.filter((needle) => body.includes(needle));
}

// Paths where two JSON values differ (strings holding JSON are descended). Paths and lengths only: no text.
function diffPaths(a, b, path = "", out = []) {
  if (typeof a === "string" && typeof b === "string" && a !== b && a.startsWith("{") && b.startsWith("{")) {
    try { return diffPaths(JSON.parse(a), JSON.parse(b), `${path}>json`, out); } catch {}
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length && a.every((item) => typeof item !== "object")) { out.push(`${path} (${a.length}->${b.length})`); return out; }
    for (let i = 0; i < Math.max(a.length, b.length); i += 1) diffPaths(a[i], b[i], `${path}[${i}]`, out);
    return out;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) diffPaths(a[key], b[key], path ? `${path}.${key}` : key, out);
    return out;
  }
  if (a !== b) out.push(typeof a === "string" && typeof b === "string" ? `${path} (text ${a.length}->${b.length} chars)` : `${path} (${JSON.stringify(a)}->${JSON.stringify(b)})`);
  return out;
}
const shape = (paths) => [...new Set(paths.map((path) => path.replace(/\[\d+\]/g, "[]").replace(/ \(.*\)$/, "")))];

/**
 * Fidelity: the run's own recorded configuration must rebuild the bytes
 * production recorded. ok = wire bytes equal; known = request hash equal and
 * the wire differs only by the run's declared code constant; synthetic = a
 * control request production never sends (nothing to compare); NO = drift.
 */
async function fidelityOf(unit, ctx) {
  const spec = RUNS[unit.run];
  const cfg = armConfig(spec.env ?? {}, spec.model);
  const built = await wireRequest(unit, ctx, cfg);
  if (unit.type === "collision") {
    if (unit.pairs === "distinguished") return "synthetic";
    if (Array.isArray(unit.pairs)) return built?.messagesSha256 === unit.recorded?.messagesSha256 ? "ok" : "NO";
    const request = ctx.record.collision.request;
    const pairsAsRecorded = JSON.stringify(ctx.pairs) === JSON.stringify(ctx.record.collision.pairs);
    return pairsAsRecorded && built?.sha256 === request?.wireSha256 ? "ok" : "NO";
  }
  if (built.messagesSha256 !== ctx.window.requestSha256) return "NO";
  if (built.sha256 === ctx.window.firstRequest?.wireSha256) return "ok";
  const known = spec.knownWireDiff;
  if (!known?.chapters.includes(unit.chapter) || !ctx.window.firstRequest) return "NO";
  const archived = JSON.parse(trailBlob(ctx.window.firstRequest.blobHash).body);
  return JSON.stringify(diffPaths(archived, JSON.parse(built.body))) === JSON.stringify(known.paths) ? "known" : "NO";
}

// ------------------------------------------------------------------ entity-level scoring
/**
 * Window targets: production's accepted earlier decisions plus this answer's
 * same rows; a target passes through any handle of its entity (a prior, or a
 * referent that reached it), never through one specific row.
 */
function scoreWindow(ctx, unit, output) {
  const uf = core.componentsOf([...ctx.accepted, ...(output?.decisions ?? [])]);
  return unit.targets.map((target) => {
    const decision = output?.decisions.find((item) => item.r === target.r) ?? null;
    if (!decision) return { id: target.id, role: target.role, pass: target.role === "diagnostic" ? null : false, reasons: [output ? "no decision" : "no accepted output"] };
    const root = uf.find(target.r);
    const handles = new Set([...ctx.accepted, ...output.decisions].flatMap((d) => [d.r, ...d.cmp.map((row) => row.h)]));
    const entity = [...handles].filter((h) => h !== target.r && uf.find(h) === root).sort();
    const reasons = [];
    if (target.expectAny && !target.expectAny.some((h) => entity.includes(h))) reasons.push("expected entity not reached");
    const joined = (target.mustNot ?? []).filter((h) => entity.includes(h));
    if (joined.length) reasons.push(`joined ${joined.join(",")}`);
    if (target.dk && !target.dk.includes(decision.dk)) reasons.push(`dk ${decision.dk}`);
    return { id: target.id, role: target.role, pass: target.role === "diagnostic" ? null : reasons.length === 0, reasons, entity, dk: decision.dk,
      ...(target.watch ? { watchReached: target.watch.filter((h) => entity.includes(h)) } : {}) };
  });
}

/**
 * Collision targets: the partition AFTER production's verdict application
 * (no chaining, different rows block). `joined` passes when the two sides end
 * in one entity; `apart` passes when they do not and the model's own verdict on
 * their pair is not same (a synthetic control's join would be refused by the
 * windows' different row, so the verdict is what it measures).
 */
function scoreCollision(unit, result) {
  if (!result) return unit.targets.map((t) => ({ id: t.id, role: t.role, pass: t.role === "diagnostic" ? null : false, reasons: ["no accepted output"] }));
  const uf = core.componentsOf(result.after);
  return unit.targets.map((target) => {
    const joined = uf.find(target.a) === uf.find(target.b);
    const pair = result.pairs.find((p) => {
      const [a, b] = [pj.sideHandles(p.a), pj.sideHandles(p.b)];
      return (a.includes(target.a) && b.includes(target.b)) || (a.includes(target.b) && b.includes(target.a));
    });
    const rel = pair ? result.verdicts?.[pair.key]?.rel ?? null : null;
    const reasons = [];
    if (target.expect === "joined" && !joined) reasons.push(pair ? `not joined (verdict ${rel})` : "pair not asked");
    if (target.expect === "apart" && joined) reasons.push("joined");
    if (target.expect === "apart" && rel === "same") reasons.push("verdict same");
    return { id: target.id, role: target.role, pass: target.role === "diagnostic" ? null : reasons.length === 0, reasons, joined, rel, asked: Boolean(pair) };
  });
}

/** Recorded outcome(s) under the recorded configuration: production's own output, or the recorded replay runs. */
function recordedScores(unit, ctx) {
  if (unit.type !== "collision") return [scoreWindow(ctx, unit, ctx.window.output)];
  const verdictRuns = Array.isArray(unit.pairs) ? unit.recorded?.verdicts ?? []
    : unit.pairs === "selected" && ctx.record.collision.verdicts ? [ctx.record.collision.verdicts] : [];
  return verdictRuns.map((verdicts) => {
    const applied = hc.applyHeadingCollisionVerdicts(ctx.chapter, ctx.decisions, ctx.pairs, verdicts);
    return scoreCollision(unit, { after: applied.decisions, verdicts, pairs: ctx.pairs });
  });
}
const unanimity = (passes, role) => passes.length === 0 ? "none" : passes.every((p) => p === true) ? "pass"
  : passes.every((p) => p === false) ? "fail" : role === "diagnostic" ? "diagnostic" : "split";

/** Measured wall time of the recorded request(s), for the estimate. */
function recordedMs(unit, ctx) {
  if (unit.type !== "collision") return ctx.window.calls.reduce((sum, call) => sum + call.durationMs, 0);
  if (Array.isArray(unit.pairs)) { const ms = [...(unit.recorded?.ms ?? [])].sort((a, b) => a - b); return ms[Math.floor(ms.length / 2)] ?? 0; }
  return unit.pairs === "selected" ? ctx.record.collision.ms ?? 0 : null; // distinguished: never sent
}
const contextOf = (unit) => (unit.type === "collision" ? collisionContext(unit) : windowContext(unit.run, unit.chapter, unit.window));

// ------------------------------------------------------------------ prepare: recorded state from the private trail (no model)
function sessionIndex(sessionId) {
  const records = store().readSessionRecords(sessionId).map(({ bytes }) => JSON.parse(bytes.toString("utf8")))
    .sort((a, b) => a.sequence - b.sequence);
  const byId = new Map(records.map((record) => [record.id, record]));
  const children = new Map();
  for (const record of records) if (record.parentId) children.set(record.parentId, [...(children.get(record.parentId) ?? []), record]);
  const operation = new Map();
  const operationOf = (record) => {
    let start = record;
    while (start && start.type !== "operation_start") start = byId.get(start.parentId);
    if (!start) return null;
    if (!operation.has(start.id)) operation.set(start.id, trailBlob(start.payload.hash));
    return operation.get(start.id);
  };
  const descendants = (id) => (children.get(id) ?? []).flatMap((child) => [child, ...descendants(child.id)]);
  return { records, byId, children, operationOf, descendants };
}

/**
 * The heading-collision review's recorded state for one chapter of a run that
 * ran it: the named components (window handles) production paired, rebuilt
 * from the naming outputs recorded between the windows and the review, and the
 * recorded request, verdicts and wall time. The component headings are the
 * naming review's own outputs; a component continuing a prior with no output
 * keeps the prior's name, as production does.
 */
function recordedCollision(index, review, chapter) {
  const inRun = (record) => record.context?.chapter === review.chapter && record.context?.ingestionRunId === review.ingestionRunId;
  const cacheOp = index.byId.get(review.operationId);
  const end = index.children.get(cacheOp.id).find((record) => record.type === "operation_succeeded");
  const toolTrace = trailBlob(end.payload.hash).output.value.toolTrace;
  const handles = toolTrace.find((step) => step.toolName === "identity_batched_handles").result;
  const windowOfReview = new Map(Object.entries(handles.referents).map(([w, reviewHandle]) => [reviewHandle, w]));
  const start = index.records.find((record) => record.type === "operation_start" && inRun(record) && record.sequence > cacheOp.sequence &&
    (() => { const op = index.operationOf(record); return op.operation === HC_OPERATION && Array.isArray(op.input?.collisions); })());
  const limit = start?.sequence ?? Infinity;
  const headings = [];
  for (const record of index.records) {
    if (!inRun(record) || record.sequence < cacheOp.sequence || record.sequence > limit) continue;
    if (record.type === "cache_hit") {
      const value = trailBlob(record.payload.hash).value;
      if (value && typeof value === "object" && "primary" in value && Object.keys(value).length === 1) headings.push(value.primary);
    } else if (record.type === "response" && index.operationOf(record)?.operation === "identity_naming_heading") {
      const raw = trailBlob(record.payload.hash).raw;
      if (!raw?.hash) continue;
      try { const parsed = JSON.parse(trailBlob(raw.hash).message?.content); if ("primary" in parsed) headings.push(parsed.primary); } catch { /* an invalid attempt */ }
    }
  }
  const decisions = review.windows.flatMap((window) => window.output.decisions);
  const byR = new Map(decisions.map((decision) => [decision.r, decision]));
  const uf = core.componentsOf(decisions);
  const groups = new Map();
  for (const referent of chapter.referents) groups.set(uf.find(referent.r), [...(groups.get(uf.find(referent.r)) ?? []), referent.r]);
  const priorName = new Map(chapter.priors.map((prior) => [prior.p, prior.name]));
  const named = [];
  for (const members of groups.values()) {
    const priors = [...new Set(members.flatMap((r) => core.sameOf(byR.get(r)).filter((h) => h.startsWith("p"))))];
    if (!priors.length && !members.some((r) => byR.get(r).ifNoPrior === "new")) continue; // unresolved: never named
    const set = new Set(members);
    const primary = headings.filter((p) => p && set.has(windowOfReview.get(p.referentHandle))).at(-1);
    named.push({ members, prior: priors[0] ?? null, heading: primary?.text ?? (priors[0] ? priorName.get(priors[0]) : "") ?? "" });
  }
  if (!start) return { named, pairs: [], request: null, verdicts: null, ms: null };
  const op = index.operationOf(start);
  const below = index.descendants(start.id);
  const request = below.find((record) => record.type === "request");
  const done = index.children.get(start.id)?.find((record) => record.type === "operation_succeeded");
  return {
    named,
    pairs: op.input.collisions,
    request: request && { recordId: request.id, blobHash: request.payload.hash, wireSha256: sha256(trailBlob(request.payload.hash).body) },
    verdicts: done ? trailBlob(done.payload.hash).output : null,
    ms: below.filter((record) => record.type === "model_usage").reduce((sum, record) => sum + (trailBlob(record.payload.hash).durationMs ?? 0), 0),
  };
}

async function prepare() {
  const { readRecordedBatchedReviews } = await src("audit/identity-batched-replay.ts");
  const summary = [];
  for (const [run, spec] of Object.entries(RUNS)) {
    const provenance = readJson(join(FIXTURE, spec.freeze, "provenance.json"));
    if (provenance.distinctionSource !== "historian-candidate-sets") throw new Error(`GATE_FREEZE_PREDATES_FIDELITY_FIX:${run}`);
    const reviews = [];
    for (const session of spec.sessions)
      for (const review of await readRecordedBatchedReviews({ auditRoot: AUDIT, sessionId: session })) reviews.push({ session, ...review });
    const indexes = new Map();
    for (const frozen of provenance.chapters) {
      const review = reviews.find((item) => item.chapter === frozen.chapter && item.ingestionRunId === frozen.resolverRunId && !item.cacheHit);
      if (!review) { log("prepare_missing", { run, chapter: frozen.chapter }); continue; }
      const windows = review.windows.map((window) => ({
        ...window,
        firstRequest: window.firstRequest && { ...window.firstRequest, wireSha256: sha256(trailBlob(window.firstRequest.blobHash).body) },
      }));
      const chapter = frozenChapter(run, frozen.chapter);
      let collision;
      if (spec.collisionReview) {
        if (!indexes.has(review.session)) indexes.set(review.session, sessionIndex(review.session));
        collision = recordedCollision(indexes.get(review.session), review, chapter);
      }
      writePrivate(recordedPath(run, frozen.chapter), {
        format: "batched-gate-recorded-v2", run, chapter: frozen.chapter, session: review.session,
        ingestionRunId: review.ingestionRunId, arm: review.arm, windows, ...(collision ? { collision } : {}),
      });
      recordedCache.delete(`${run}:${frozen.chapter}`);
      for (const window of windows) {
        const unit = { id: `${run}-ch${frozen.chapter}-w${window.index + 1}`, run, chapter: frozen.chapter, window: window.index + 1, targets: [] };
        summary.push({ unit: unit.id, fidelity: await fidelityOf(unit, contextOf(unit)) });
      }
      if (collision) {
        const unit = { id: `${run}-ch${frozen.chapter}-hc`, type: "collision", run, chapter: frozen.chapter, pairs: "selected", targets: [] };
        const ctx = contextOf(unit);
        summary.push({ unit: unit.id, selection: JSON.stringify(ctx.pairs) === JSON.stringify(collision.pairs),
          fidelity: collision.request ? await fidelityOf(unit, ctx) : "no request" });
      }
    }
  }
  const counts = summary.reduce((acc, row) => ({ ...acc, [row.fidelity]: (acc[row.fidelity] ?? 0) + 1 }), {});
  const selectionMisses = summary.filter((row) => row.selection === false).map((row) => row.unit);
  log("prepare_done", { fidelity: counts, selectionMisses, notOk: summary.filter((row) => !["ok", "known", "no request"].includes(row.fidelity)).map((row) => row.unit) });
  writePrivate(join(FIXTURE, "recorded", "fidelity.json"), { at: new Date().toISOString(), head: git("rev-parse", "HEAD"), summary });
}

// ------------------------------------------------------------------ dry: bytes, fidelity, labels, estimate (no model)
async function dry() {
  const env = parseEnv(opts.env);
  const base = armConfig({}, DEFAULT_MODEL);
  const config = armConfig(env, opts.model);
  const name = opts.name ?? ([...Object.entries(env).map(([k, v]) => `${k}=${v}`), ...(opts.model !== DEFAULT_MODEL ? [`model=${opts.model}`] : [])].join(",") || "default");
  const rows = [];
  for (const unit of selectedUnits("all")) {
    const ctx = contextOf(unit);
    const fidelity = await fidelityOf(unit, ctx);
    const spec = RUNS[unit.run];
    const recordedBuild = unit.type === "collision" ? null : await wireRequest(unit, ctx, armConfig(spec.env ?? {}, spec.model));
    const baseBuild = await wireRequest(unit, ctx, base);
    const armBuild = Object.keys(env).length || opts.model !== DEFAULT_MODEL ? await wireRequest(unit, ctx, config) : baseBuild;
    const changed = armBuild?.sha256 !== baseBuild?.sha256;
    const recordedRuns = recordedScores(unit, ctx);
    rows.push({
      id: unit.id, type: unit.type ?? "window", run: unit.run, chapter: unit.chapter, set: setOf(unit.chapter), targets: unit.targets.length,
      fidelity, requests: armBuild?.captured ?? 0, pairs: unit.type === "collision" ? ctx.pairs.length : undefined,
      // Window units: where the current default's request differs from what production recorded (see the drift proof in the fixture README).
      defaultVsRecorded: recordedBuild && baseBuild && recordedBuild.sha256 !== baseBuild.sha256
        ? shape(diffPaths(JSON.parse(recordedBuild.body), JSON.parse(baseBuild.body))) : [],
      configSha256: armBuild?.sha256 ?? null, changed,
      changedPaths: changed && armBuild?.body && baseBuild?.body ? shape(diffPaths(JSON.parse(baseBuild.body), JSON.parse(armBuild.body))) : [],
      labelLeaks: [...new Set([...labelLeaks(unit, baseBuild?.body), ...labelLeaks(unit, armBuild?.body)])],
      recorded: unit.targets.map((target, i) => ({ id: target.id, role: target.role, knownFailing: target.knownFailing ?? false,
        outcome: unanimity(recordedRuns.map((run) => run[i].pass), target.role), runs: recordedRuns.length })),
      recordedMs: recordedMs(unit, ctx),
    });
  }
  const minutes = (set, runs) => rows.filter((row) => set === "all" || row.set === set).reduce((sum, row) => sum + (row.recordedMs ?? 0), 0) * runs / 60_000;
  const tally = (set) => {
    const targets = rows.filter((row) => row.set === set).flatMap((row) => row.recorded);
    return Object.fromEntries(["failure", "control", "diagnostic"].map((role) => [role, targets.filter((t) => t.role === role).length]));
  };
  const totals = {
    head: git("rev-parse", "HEAD"), configuration: config.flags, model: config.model, arm: config.arm, headingCollisions: config.headingCollisions,
    ignoredShellEnv: strayShellEnv,
    units: rows.length, windowUnits: rows.filter((row) => row.type === "window").length, collisionUnits: rows.filter((row) => row.type === "collision").length,
    targets: { dev: tally("dev"), heldout: tally("heldout") },
    fidelity: rows.reduce((acc, row) => ({ ...acc, [row.fidelity]: (acc[row.fidelity] ?? 0) + 1 }), {}),
    fidelityNO: rows.filter((row) => row.fidelity === "NO").map((row) => row.id),
    labelLeaks: rows.filter((row) => row.labelLeaks.length).map((row) => row.id),
    defaultDiffersFromRecorded: rows.filter((row) => row.defaultVsRecorded.length).map((row) => row.id),
    changedUnits: rows.filter((row) => row.changed).map((row) => row.id),
    recordedControlsNotPassing: rows.flatMap((row) => row.recorded.filter((t) => t.role === "control" && t.outcome !== "pass" && t.outcome !== "none").map((t) => `${t.id}${t.knownFailing ? " (knownFailing)" : ""}`)),
    syntheticUnitsWithoutTiming: rows.filter((row) => row.recordedMs === null).map((row) => row.id),
    recordedGpuMinutesAt3Runs: { dev: +minutes("dev", 3).toFixed(1), heldout: +minutes("heldout", 3).toFixed(1), all: +minutes("all", 3).toFixed(1) },
  };
  for (const row of rows) console.log(`${row.changed ? "CHANGED" : "same   "} ${row.id.padEnd(24)} ${row.set.padEnd(7)} fidelity=${row.fidelity.padEnd(9)} recorded=${row.recorded.map((t) => `${t.role[0]}:${t.outcome}`).join(",")}${row.labelLeaks.length ? " LABEL-LEAK" : ""} ${row.changedPaths.join(" ")}`);
  log("dry_done", totals);
  writePrivate(join(FIXTURE, "dry", `${new Date().toISOString().replace(/[:.]/g, "-")}-${name.replace(/[^A-Za-z0-9_=,.:-]+/g, "_")}.json`), { totals, rows });
  if (totals.fidelityNO.length || totals.labelLeaks.length) process.exitCode = 1;
}

// ------------------------------------------------------------------ live (GPU, local Ollama only)
const { probeOllamaRuntime } = await import(join(ROOT, "packages/llm/src/memo.ts"));
/** Metadata only (/api/version, /api/tags, the listener's settings): the exact weights digest serving `model`. */
async function runtimeOf(model) {
  try {
    const report = await probeOllamaRuntime(BASE_URL);
    return { version: report.version, digest: report.models.find((m) => m.name === model)?.digest ?? null,
      settings: report.settings, settingsSource: report.settingsSource };
  } catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
}

async function attempt(unit, ctx, cfg, expected, startDigest) {
  const trace = [];
  const started = Date.now();
  let result = null;
  let error = null;
  await withEnv(cfg.flags, () => withFetch(async (url, init) => {
    if (pathOf(url) !== "/api/chat") return realFetch(url, init); // the runtime probe's metadata reads
    const body = typeof init?.body === "string" ? init.body : null;
    // Once anything was refused, nothing of this attempt reaches the model (not even a retry).
    if (trace.some((call) => call.refused)) return refusal();
    // The first request must be exactly the dry-built bytes; repair turns and retries follow as production sends them.
    if (trace.length === 0 && sha256(body ?? "") !== expected.sha256) { trace.push({ refused: "first request differs from the built bytes" }); return refusal(); }
    const runtime = await runtimeOf(cfg.model);
    if (runtime.digest !== startDigest) { trace.push({ refused: "model digest changed", runtime }); return refusal(); }
    const callStarted = Date.now();
    const response = await realFetch(url, init);
    const text = await response.text();
    trace.push({ sha256: body ? sha256(body) : null, status: response.status, ms: Date.now() - callStarted, model: cfg.model, digest: runtime.digest, ollama: runtime.version, raw: text });
    return new Response(text, { status: response.status, headers: { "content-type": response.headers.get("content-type") ?? "application/json" } });
  }, () => runUnit(unit, ctx, cfg).then((value) => { result = value; }))).catch((caught) => { error = caught instanceof Error ? caught.message : String(caught); });
  if (trace.some((call) => call.refused)) error = `GATE_REFUSED:${trace.find((call) => call.refused).refused}`;
  const scores = unit.type === "collision" ? scoreCollision(unit, error ? null : result) : scoreWindow(ctx, unit, error ? null : result?.output);
  // `after` is the whole chapter's partition: keep only the verdicts, not a copy of every decision.
  const kept = unit.type === "collision" ? result && { verdicts: result.verdicts, pairs: result.pairs.map((p) => p.key) } : result;
  return { ms: Date.now() - started, error, result: kept, scores, trace };
}

function summarize(results, units) {
  const byUnit = new Map(units.map((unit) => [unit.id, unit]));
  const tallies = {};
  for (const row of results) {
    const unit = byUnit.get(row.unit);
    const set = setOf(unit.chapter);
    const t = (tallies[row.config] ??= {})[set] ??= { units: 0, attempts: 0, errors: 0, controls: 0, controlsHeld: 0, broken: [], knownFailing: [],
      failures: 0, failuresFlipped: [], diagnostics: {} };
    t.units += 1;
    t.attempts += row.attempts.length;
    t.errors += row.attempts.filter((a) => a.error).length;
    for (const verdict of row.verdicts) {
      const target = unit.targets.find((item) => item.id === verdict.id);
      if (verdict.role === "control" && target.knownFailing) t.knownFailing.push(`${verdict.id}:${verdict.unanimous}`);
      else if (verdict.role === "control") { t.controls += 1; if (verdict.unanimous === "pass") t.controlsHeld += 1; else t.broken.push(`${verdict.id}:${verdict.unanimous}`); }
      else if (verdict.role === "failure") { t.failures += 1; if (verdict.unanimous === "pass") t.failuresFlipped.push(verdict.id); }
      else t.diagnostics[verdict.id] = verdict.passes;
    }
  }
  for (const sets of Object.values(tallies)) for (const t of Object.values(sets)) t.gate = t.broken.length === 0 && t.errors === 0 ? "PASS" : "FAIL";
  return tallies;
}

async function live() {
  const env = parseEnv(opts.env);
  const runs = Number(opts.runs);
  if (!Number.isInteger(runs) || runs < 3) throw new Error("GATE_LIVE_NEEDS_AT_LEAST_3_RUNS");
  if (!["dev", "heldout", "all"].includes(opts.set)) throw new Error("GATE_SET_INVALID");
  if (opts.set !== "dev" && !opts["confirm-heldout"]) throw new Error("GATE_HELDOUT_NEEDS_--confirm-heldout (evaluation of a frozen configuration only, never tuning)");
  if (process.env.GPU_LOCK_HELD !== "1") throw new Error("GATE_LIVE_RUNS_UNDER_GPU_JOBS (queue it with scripts/gpu-jobs.mjs, which holds the shared GPU lock)");
  if (!opts.out || !/^[A-Za-z0-9._-]+$/.test(opts.out)) throw new Error("GATE_LIVE_NEEDS_--out NAME");
  const configs = [...(opts["no-baseline"] ? [] : [["default", {}]]), ...(Object.keys(env).length ? [["config", env]] : [])];
  if (configs.length === 0) throw new Error("GATE_NOTHING_TO_RUN");
  const runtime = await runtimeOf(opts.model);
  if (!runtime.digest) throw new Error(`GATE_MODEL_NOT_SERVED:${opts.model}:${runtime.error ?? "absent from /api/tags"}`);
  const units = selectedUnits(opts.set);
  const out = join(FIXTURE, "results", opts.out);
  const plan = {
    head: git("rev-parse", "HEAD"), dirty: git("status", "--porcelain").split("\n").filter(Boolean).length, root: ROOT,
    set: opts.set, runs, model: opts.model, digest: runtime.digest, ollama: runtime.version, ollamaSettings: runtime.settings,
    configs: Object.fromEntries(configs.map(([n, e]) => [n, armConfig(e, opts.model).flags])), units: units.map((unit) => unit.id),
  };
  // Resume: an interrupted job re-runs with the same --out and continues after its finished units.
  const planKey = (p) => JSON.stringify([p.head, p.set, p.runs, p.model, p.digest, p.configs, p.units]);
  let results = [];
  if (existsSync(join(out, "plan.json"))) {
    if (planKey(readJson(join(out, "plan.json"))) !== planKey(plan)) throw new Error(`GATE_OUT_EXISTS_WITH_ANOTHER_PLAN:${out}`);
    results = existsSync(join(out, "results.json")) ? readJson(join(out, "results.json")) : [];
    log("live_resume", { out, finished: results.length });
  } else writePrivate(join(out, "plan.json"), { ...plan, startedAt: new Date().toISOString(), ignoredShellEnv: strayShellEnv });
  for (const unit of units) {
    const ctx = contextOf(unit);
    for (const [configName, configEnv] of configs) {
      if (results.some((row) => row.unit === unit.id && row.config === configName)) continue;
      const cfg = armConfig(configEnv, opts.model);
      const expected = await wireRequest(unit, ctx, cfg);
      const attempts = [];
      if (!expected || !expected.sha256) {
        // No request: this arm does not run the review, or selects no pair. The
        // partition is then the windows' own, so the outcome is scored without a model call.
        const scores = scoreCollision(unit, { after: ctx.decisions, verdicts: null, pairs: [] });
        attempts.push({ run: 0, noRequest: expected ? "no pairs selected" : "heading-collision review off in this arm", ms: 0, error: null, scores, trace: [] });
      } else {
        if (labelLeaks(unit, expected.body).length) throw new Error(`GATE_LABEL_IN_REQUEST:${unit.id}`);
        for (let run = 0; run < runs; run += 1) {
          const outcome = await attempt(unit, ctx, cfg, expected, runtime.digest);
          attempts.push({ run, ...outcome });
          log("live_attempt", { unit: unit.id, config: configName, run, ms: outcome.ms, calls: outcome.trace.length, error: outcome.error,
            scores: outcome.scores.map((s) => `${s.id}:${s.pass === null ? "-" : s.pass ? "pass" : "FAIL"}`).join(" ") });
        }
      }
      const verdicts = unit.targets.map((target) => {
        const passes = attempts.map((a) => a.scores.find((score) => score.id === target.id)?.pass ?? null);
        return { id: target.id, role: target.role, unanimous: unanimity(passes, target.role), passes };
      });
      results.push({ unit: unit.id, config: configName, set: setOf(unit.chapter), requestSha256: expected?.sha256 ?? null, verdicts, attempts });
      writePrivate(join(out, "results.json"), results);
    }
  }
  const summary = { ...plan, finishedAt: new Date().toISOString(), tallies: summarize(results, units),
    noRequest: results.filter((row) => row.attempts[0]?.noRequest).map((row) => `${row.unit}:${row.config}:${row.attempts[0].noRequest}`) };
  writePrivate(join(out, "summary.json"), summary);
  log("live_done", { out, tallies: summary.tallies, noRequest: summary.noRequest });
}

if (mode === "prepare") await prepare();
else if (mode === "dry") await dry();
else await live();
