// IDENTITY_HEADING_COLLISION_REVIEW replay on a recorded closed-loop run.
//
// Rebuilds, per chapter, exactly what the production step would see after
// naming, in window handles:
//   - the window input: the frozen export of the run (identity-batched freeze),
//   - the accepted window decisions: the run's identity-review cache artifact
//     for that chapter (its identity_batched_handles bijection must cover the
//     same referents; the artifact is selected by referent count and time),
//   - the headings: the recorded identity_naming_heading outputs of that
//     chapter in the run's model-audit sessions (model responses and cache
//     hits), attached to the component holding their referentHandle; a
//     component continuing a prior with a null heading keeps the prior name.
// Then it runs the production selection and request builder.
//
//   default   Prints each chapter's selected pairs, the pairs the windows
//             already marked different, and request sizes. No model call.
//   --send    Sends each chapter's request --repeats times (default 3) to the
//             local window model with the production options; --controls
//             also asks the windows' already-distinguished pairs, which must
//             come back different (they are never asked in production).
//             --negatives N adds up to N pairs per chapter that the windows
//             marked different and whose texts share a word and a kind
//             (offline control selection only), asked the same way.
//             Private output goes to --out (must not exist).
//
// Run from packages/ingest:
//   node --import tsx ../../.replay-heading-collision.mjs --export closed-loop-20261204e-ch1-8 \
//     --sessions 97de405f-...,e9e9866d-... --from 2026-12-04T06:00Z --to 2026-12-04T19:00Z --chapters 2,3,4
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = dirname(fileURLToPath(import.meta.url));
const { values } = parseArgs({ options: {
  export: { type: "string" }, sessions: { type: "string" }, chapters: { type: "string" },
  from: { type: "string" }, to: { type: "string" }, arm: { type: "string", default: "" },
  send: { type: "boolean" }, controls: { type: "boolean" }, repeats: { type: "string", default: "3" },
  negatives: { type: "string", default: "0" },
  out: { type: "string" }, model: { type: "string", default: "inkling-2-mini:26b-a5b-nvfp4" },
} });
if (!values.export || !values.sessions || !values.chapters || !values.from || !values.to)
  throw new Error("usage: --export NAME --sessions A,B --from ISO --to ISO --chapters 2,3 [--send --out DIR]");
const core = await import(join(root, "packages/ingest/src/pipeline/identity-batched-core.ts"));
const hc = await import(join(root, "packages/ingest/src/pipeline/identity-heading-collision.ts"));
const { structuredChat } = await import(join(root, "packages/ingest/src/pipeline/ollama.ts"));
const { windowChatConfig } = await import(join(root, "packages/ingest/src/pipeline/identity-batched-windows.ts"));

const data = join(root, ".data");
const exportDir = join(data, "identity-batched-eval", values.export);
const audit = join(data, "model-audit");
const blob = (hash) => JSON.parse(readFileSync(join(audit, "blobs", hash), "utf8"));
const chapters = values.chapters.split(",").map(Number);

// ---- accepted window decisions per chapter, from the identity-review cache
const from = Date.parse(values.from), to = Date.parse(values.to);
const cacheDir = join(data, "identity-review-cache");
const artifacts = readdirSync(cacheDir).filter((f) => f.endsWith(".json") && !f.endsWith(".audit.json"))
  .map((f) => ({ f, at: statSync(join(cacheDir, f)).mtimeMs }))
  .filter(({ at }) => at >= from && at <= to)
  .map(({ f, at }) => ({ f, at, value: JSON.parse(readFileSync(join(cacheDir, f), "utf8")) }))
  .filter(({ value }) => value.toolTrace?.some((t) => t.toolName === "identity_batched_handles" &&
    JSON.stringify(t.arguments.arm ?? {}) === (values.arm || "{}")));

function windowState(chapter) {
  const matches = artifacts.filter(({ value }) => {
    const handles = value.toolTrace.find((t) => t.toolName === "identity_batched_handles").result;
    return Object.keys(handles.referents).length === chapter.referents.length;
  });
  // Several artifacts can share a referent count (an earlier attempt, another
  // chapter): keep the one whose same-row partition is the published one.
  const labels = JSON.parse(readFileSync(join(exportDir, "labels", `chapter-${chapter.chapter}.json`), "utf8"));
  const partitionOf = (value) => {
    const decisions = value.toolTrace.filter((t) => t.toolName === "identity_batched_window").flatMap((t) => t.result.output.decisions);
    if (decisions.length !== chapter.referents.length) return null;
    const uf = core.componentsOf(decisions);
    return chapter.referents.map((r) => chapter.referents.findIndex((x) => uf.find(x.r) === uf.find(r.r))).join(",");
  };
  const published = chapter.referents.map((r) => chapter.referents.findIndex((x) =>
    labels.referents[x.r]?.entityId && labels.referents[x.r].entityId === labels.referents[r.r]?.entityId)).join(",");
  const exact = matches.length > 1 ? matches.filter(({ value }) => partitionOf(value) === published) : matches;
  if (exact.length !== 1) throw new Error(`REPLAY_WINDOW_ARTIFACT_AMBIGUOUS ch${chapter.chapter}: ${matches.length} by count, ${exact.length} by partition`);
  const { value, f } = exact[0];
  const handles = value.toolTrace.find((t) => t.toolName === "identity_batched_handles").result;
  const decisions = value.toolTrace.filter((t) => t.toolName === "identity_batched_window").flatMap((t) => t.result.output.decisions);
  const rs = new Set(chapter.referents.map((r) => r.r));
  if (decisions.length !== rs.size || decisions.some((d) => !rs.has(d.r))) throw new Error(`REPLAY_DECISIONS_MISMATCH ch${chapter.chapter}`);
  const windowOfReview = new Map(Object.entries(handles.referents).map(([w, review]) => [review, w]));
  return { artifact: f, decisions, windowOfReview };
}

// ---- recorded naming headings (responses and cache hits) per chapter
const sessionRecords = values.sessions.split(",").map((id) => {
  const dir = join(audit, "sessions", id, "records");
  return readdirSync(dir).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")));
});
function namingOutputs(chapterNumber) {
  const out = [];
  for (const records of sessionRecords) {
    const byId = new Map(records.map((r) => [r.id, r]));
    const opName = new Map();
    const opOf = (r) => { let x = r; while (x && x.type !== "operation_start") x = byId.get(x.parentId);
      if (!x) return null; if (!opName.has(x.id)) opName.set(x.id, blob(x.payload.hash).operation); return opName.get(x.id); };
    for (const r of records) {
      if (r.context?.chapter !== chapterNumber) continue;
      if (r.type === "cache_hit") {
        const value = blob(r.payload.hash).value;
        if (value && "primary" in value && Object.keys(value).length === 1) out.push({ seq: r.sequence, at: r.at, primary: value.primary });
      } else if (r.type === "response" && opOf(r) === "identity_naming_heading") {
        const b = blob(r.payload.hash); if (!b.raw?.hash) continue;
        const content = JSON.parse(readFileSync(join(audit, "blobs", b.raw.hash), "utf8")).message?.content;
        try { const parsed = JSON.parse(content); if ("primary" in parsed) out.push({ seq: r.sequence, at: r.at, primary: parsed.primary }); } catch { /* invalid attempt */ }
      }
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at) || a.seq - b.seq);
}

function namedComponents(chapter, decisions, windowOfReview, outputs) {
  const uf = core.componentsOf(decisions);
  const groups = new Map();
  for (const referent of chapter.referents) {
    const root = uf.find(referent.r);
    groups.set(root, [...(groups.get(root) ?? []), referent.r]);
  }
  const byR = new Map(decisions.map((d) => [d.r, d]));
  const priorNames = new Map(chapter.priors.map((p) => [p.p, p.name]));
  const components = [];
  const unnamed = [];
  for (const members of groups.values()) {
    const priors = [...new Set(members.flatMap((r) => core.sameOf(byR.get(r)).filter((h) => h.startsWith("p"))))];
    const resolved = priors.length > 0 || members.some((r) => byR.get(r).ifNoPrior === "new");
    if (!resolved) continue;
    const set = new Set(members);
    const named = outputs.filter((o) => o.primary && set.has(windowOfReview.get(o.primary.referentHandle))).at(-1);
    const heading = named?.primary.text ?? (priors[0] ? priorNames.get(priors[0]) : null);
    if (!heading) { unnamed.push(members); continue; }
    components.push({ members, prior: priors[0] ?? null, heading });
  }
  return { components, unnamed };
}

const describe = (chapter, side) => side.prior
  ? `${side.prior} ${chapter.priors.find((p) => p.p === side.prior).name}${side.members.length ? ` (+${side.members.length} here)` : ""}`
  : side.members.slice(0, 3).map((r) => `${r} "${chapter.referents.find((x) => x.r === r).text}"`).join(", ") + (side.members.length > 3 ? ` +${side.members.length - 3}` : "");

const plans = [];
for (const n of chapters) {
  const chapter = JSON.parse(readFileSync(join(exportDir, "inputs", `chapter-${n}.json`), "utf8"));
  const { artifact, decisions, windowOfReview } = windowState(chapter);
  const outputs = namingOutputs(n);
  const { components, unnamed } = namedComponents(chapter, decisions, windowOfReview, outputs);
  const { collisions, distinguished } = hc.selectHeadingCollisions(chapter, decisions, components);
  const messages = collisions.length ? hc.buildHeadingCollisionMessages(chapter, decisions, collisions) : null;
  const controlPairs = distinguished.map((d, i) => ({ ...d, key: `k${i + 1}` }));
  // Offline negatives: window different rows between same-kind sides sharing a word.
  if (Number(values.negatives) > 0) {
    const componentOf = new Map(components.flatMap((c) => c.members.map((r) => [r, c])));
    const priorComponent = new Map(components.filter((c) => c.prior).map((c) => [c.prior, c]));
    const words = (t) => new Set(core.identityText(t).split(" ").filter((w) => w.length > 2));
    const ref = new Map(chapter.referents.map((r) => [r.r, r]));
    const prior = new Map(chapter.priors.map((p) => [p.p, p]));
    const seen = new Set(controlPairs.map((c) => [c.a.prior ?? c.a.members[0], c.b.prior ?? c.b.members[0]].sort().join("|")));
    let added = 0;
    for (const d of decisions) for (const row of d.cmp) {
      if (row.rel !== "different" || added >= Number(values.negatives)) continue;
      const left = componentOf.get(d.r); if (!left) continue;
      const other = row.h.startsWith("p") ? prior.get(row.h) : ref.get(row.h);
      const otherText = row.h.startsWith("p") ? other?.name : other?.text;
      if (!other || other.kind !== ref.get(d.r).kind) continue;
      const shared = [...words(ref.get(d.r).text)].some((w) => words(otherText).has(w));
      if (!shared) continue;
      const right = row.h.startsWith("p") ? { members: priorComponent.get(row.h)?.members ?? [], prior: row.h } : componentOf.get(row.h);
      if (!right || right === left || (left.prior && left.prior === right.prior)) continue;
      const a = { members: [...left.members], prior: left.prior }, b = { members: [...right.members], prior: right.prior ?? null };
      const id = [a.prior ?? a.members[0], b.prior ?? b.members[0]].sort().join("|");
      if (seen.has(id)) continue;
      seen.add(id); added++;
      controlPairs.push({ key: `k${controlPairs.length + 1}`, heading: `(negative) ${ref.get(d.r).text} / ${otherText}`, a, b });
    }
  }
  const controlMessages = values.controls && controlPairs.length ? hc.buildHeadingCollisionMessages(chapter, decisions, controlPairs) : null;
  console.log(`== ch${n}: artifact ${artifact.slice(0, 10)}, ${components.length} named components (${outputs.length} naming outputs, ${unnamed.length} new without heading), ${collisions.length} pairs, ${distinguished.length} distinguished, request ${messages ? messages[1].content.length : 0} chars`);
  for (const c of collisions) console.log(`  ${c.key} "${c.heading}": ${describe(chapter, c.a)}  <->  ${describe(chapter, c.b)}`);
  for (const d of controlPairs) console.log(`  control ${d.key} "${d.heading}": ${describe(chapter, d.a)}  <->  ${describe(chapter, d.b)}`);
  plans.push({ chapter: n, artifact, collisions, distinguished, messages, controlPairs, controlMessages });
}

if (values.send) {
  if (!values.out || existsSync(values.out)) throw new Error("--out DIR (must not exist)");
  mkdirSync(values.out, { recursive: true });
  const base = { LLM_CHAT_PROVIDER: "ollama", OLLAMA_BASE_URL: process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434", OLLAMA_EXTRACTION_MODEL: values.model };
  const config = windowChatConfig(base, values.model);
  const ask = async (pairs, messages) => {
    const schema = hc.headingCollisionOutputSchema(pairs);
    const started = Date.now();
    const output = await structuredChat(config, schema, messages, {
      operation: "identity_heading_collision", think: false, numPredict: 512 + 192 * pairs.length, maxRepairs: 1,
    });
    return { output, wallMs: Date.now() - started };
  };
  const report = [];
  for (const plan of plans) {
    const runs = [], controls = [];
    for (let repeat = 0; repeat < Number(values.repeats); repeat++) {
      if (plan.messages) runs.push(await ask(plan.collisions, plan.messages));
      if (plan.controlMessages) controls.push(await ask(plan.controlPairs, plan.controlMessages));
    }
    const verdicts = Object.fromEntries(plan.collisions.map((c) => [c.key, runs.map((r) => r.output[c.key].rel)]));
    const controlVerdicts = Object.fromEntries(plan.controlPairs.map((c) => [c.key, controls.map((r) => r.output[c.key].rel)]));
    console.log(`== ch${plan.chapter} verdicts`, JSON.stringify(verdicts), "controls", JSON.stringify(controlVerdicts),
      "wall", runs.map((r) => r.wallMs));
    report.push({ ...plan, runs, controls, verdicts, controlVerdicts });
  }
  writeFileSync(join(values.out, "report.json"), JSON.stringify({ model: values.model, promptVersion: hc.HEADING_COLLISION_PROMPT_VERSION, report }, null, 1));
  console.log(`wrote ${join(values.out, "report.json")}`);
}
