// IDENTITY_MEANING_REFERENCE_REVIEW selection and replay on recorded runs.
//
// Rebuilds, per chapter, what the production pair step sees after naming, in
// window handles, from private files only (no database):
//   - the window input: the run's recorded identity_batched_window requests
//     (chapter source and referents from the shared prefix; candidates and
//     prior cards from each window's decide list); retrieval candidates are
//     the decide lists' candidates, which already include exact-name priors;
//   - the accepted window decisions: the run's identity-review cache artifact
//     whose identity_batched_window outputs equal the session's last complete
//     set of window outputs for that chapter (its identity_batched_handles
//     bijection maps naming's review handles to window handles);
//   - naming: the recorded identity_naming_heading and identity_naming_admission
//     outputs of that chapter (responses and cache hits), attached to the
//     component whose review handles they cover.
// Then it runs both production selections (heading collisions, then meaning
// references that skip the heading-collision pairs) and the production
// meaning-reference request builder.
//
//   default   Prints each chapter's pairs of both routers, capped pairs and
//             request sizes. No model call. --json FILE writes them.
//   --pairs FILE  Adds offline control pairs for this session:
//             [{"chapter":5,"a":["r130"],"b":"p1","expect":"different"}]
//             (a side is the component holding a window handle rN, a prior pN
//             with its continuing members, or an explicit occurrence list),
//             asked in their own request built the same way. "expect" stays
//             in the report only; it never enters the request.
//   --standalone  Selects meaning references as if the heading-collision
//             router were off (its pairs are not skipped).
//   --send    Sends each chapter's request (and control request) --repeats
//             times (default 3) to the local window model with the production
//             options. Private output goes to --out (must not exist).
//
// Run from packages/ingest (the .data root defaults to the main checkout):
//   node --import tsx ../../.replay-meaning-reference.mjs --session c83f3ff1-... \
//     --from 2026-12-04T21:00Z --to 2026-12-05T08:30Z --chapters 1,2,3,4,5,6,7,8
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = dirname(fileURLToPath(import.meta.url));
const { values } = parseArgs({ options: {
  session: { type: "string" }, chapters: { type: "string" }, from: { type: "string" }, to: { type: "string" },
  data: { type: "string", default: "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/.data" },
  pairs: { type: "string" }, json: { type: "string" }, standalone: { type: "boolean" },
  send: { type: "boolean" }, repeats: { type: "string", default: "3" }, out: { type: "string" },
  model: { type: "string", default: "inkling-2-mini:26b-a5b-nvfp4" },
} });
if (!values.session || !values.chapters || !values.from || !values.to)
  throw new Error("usage: --session ID --from ISO --to ISO --chapters 1,2 [--pairs FILE] [--json FILE] [--send --out DIR]");
const core = await import(join(root, "packages/ingest/src/pipeline/identity-batched-core.ts"));
const hc = await import(join(root, "packages/ingest/src/pipeline/identity-heading-collision.ts"));
const mr = await import(join(root, "packages/ingest/src/pipeline/identity-meaning-reference.ts"));

const audit = join(values.data, "model-audit");
const blob = (hash) => JSON.parse(readFileSync(join(audit, "blobs", hash), "utf8"));
const chapters = values.chapters.split(",").map(Number);

// ---- session records
const recordsDir = join(audit, "sessions", values.session, "records");
const records = readdirSync(recordsDir).map((f) => JSON.parse(readFileSync(join(recordsDir, f), "utf8")));
const children = new Map();
for (const r of records) if (r.parentId) children.set(r.parentId, [...(children.get(r.parentId) ?? []), r]);
const operationOf = new Map();
const recordById = new Map(records.map((r) => [r.id, r]));
const opName = (r) => {
  let x = r;
  while (x && x.type !== "operation_start") x = recordById.get(x.parentId);
  if (!x) return null;
  if (!operationOf.has(x.id)) operationOf.set(x.id, blob(x.payload.hash).operation);
  return operationOf.get(x.id);
};
const starts = records.filter((r) => r.type === "operation_start").map((r) => ({ r, op: blob(r.payload.hash).operation }));

// ---- recorded windows: the last complete set per chapter
function windowsOf(n) {
  const runs = new Map();
  for (const { r, op } of starts) {
    if (op !== "identity_batched_window" || r.context?.chapter !== n) continue;
    const kids = (children.get(r.id) ?? []).sort((a, b) => a.sequence - b.sequence);
    const ok = kids.filter((k) => k.type === "operation_succeeded").at(-1);
    const request = kids.find((k) => k.type === "request");
    if (!ok || !request) continue;
    const messages = JSON.parse(blob(request.payload.hash).body).messages;
    const current = JSON.parse(messages.at(-1).content);
    const run = r.context.ingestionRunId;
    const list = runs.get(run) ?? [];
    list.push({ at: r.at, window: current.window, current, prefix: JSON.parse(messages[1].content), output: blob(ok.payload.hash).output });
    runs.set(run, list);
  }
  const complete = [...runs.values()].map((list) => {
    const total = Number(list[0].window.split(" of ")[1]);
    const byLabel = new Map(list.sort((a, b) => a.at.localeCompare(b.at)).map((w) => [w.window, w]));
    return byLabel.size === total ? Array.from({ length: total }, (_, i) => byLabel.get(`${i + 1} of ${total}`)) : null;
  }).filter(Boolean).sort((a, b) => a.at(-1).at.localeCompare(b.at(-1).at));
  if (!complete.length) throw new Error(`REPLAY_NO_COMPLETE_WINDOWS ch${n}`);
  return complete.at(-1);
}

function frozenChapter(n, windows) {
  const prefix = windows[0].prefix;
  const decide = new Map(windows.flatMap((w) => w.current.decide.map((d) => [d.r, d])));
  const priors = new Map();
  for (const w of windows) for (const p of w.current.priors ?? []) if (!priors.has(p.p)) priors.set(p.p, p);
  const ordered = [...priors.values()].sort((a, b) => Number(a.p.slice(1)) - Number(b.p.slice(1)));
  return {
    format: core.BATCHED_INPUT_FORMAT, chapter: n, source: prefix.source, priors: ordered, distinctions: [],
    referents: prefix.referents.map((r) => {
      const d = decide.get(r.r);
      return { ...r, candidates: d.candidates.map((c) => c[0]), exact: d.mustCompare.filter((h) => h.startsWith("p")) };
    }),
  };
}

// ---- the identity-review cache artifact with these decisions (handle bijection)
const from = Date.parse(values.from), to = Date.parse(values.to);
const cacheDir = join(values.data, "identity-review-cache");
const artifacts = readdirSync(cacheDir).filter((f) => f.endsWith(".json") && !f.endsWith(".audit.json"))
  .filter((f) => { const at = statSync(join(cacheDir, f)).mtimeMs; return at >= from && at <= to; })
  .map((f) => ({ f, value: JSON.parse(readFileSync(join(cacheDir, f), "utf8")) }))
  .filter(({ value }) => value.toolTrace?.some((t) => t.toolName === "identity_batched_handles"));
function artifactFor(decisions) {
  const key = JSON.stringify(decisions);
  const found = artifacts.filter(({ value }) => JSON.stringify(value.toolTrace.filter((t) => t.toolName === "identity_batched_window")
    .flatMap((t) => t.result.output.decisions)) === key);
  if (found.length !== 1) throw new Error(`REPLAY_ARTIFACT_NOT_UNIQUE (${found.length})`);
  const handles = found[0].value.toolTrace.find((t) => t.toolName === "identity_batched_handles").result;
  return { artifact: found[0].f, windowOfReview: new Map(Object.entries(handles.referents).map(([w, review]) => [review, w])) };
}

// ---- recorded naming outputs (responses and cache hits) per chapter
function namingOutputs(n) {
  const out = [];
  for (const r of records) {
    if (r.context?.chapter !== n) continue;
    let value = null;
    if (r.type === "cache_hit") value = blob(r.payload.hash).value;
    else if (r.type === "response" && ["identity_naming_heading", "identity_naming_admission"].includes(opName(r))) {
      const b = blob(r.payload.hash); if (!b.raw?.hash) continue;
      try { value = JSON.parse(JSON.parse(readFileSync(join(audit, "blobs", b.raw.hash), "utf8")).message?.content); } catch { continue; }
    }
    if (!value || typeof value !== "object") continue;
    const keys = Object.keys(value);
    if (keys.length === 1 && (keys[0] === "primary" || keys[0] === "admissions")) out.push({ at: r.at, seq: r.sequence, value });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at) || a.seq - b.seq);
}

function namedTargets(chapter, decisions, windowOfReview, outputs) {
  const uf = core.componentsOf(decisions);
  const groups = new Map();
  for (const referent of chapter.referents) groups.set(uf.find(referent.r), [...(groups.get(uf.find(referent.r)) ?? []), referent.r]);
  const byR = new Map(decisions.map((d) => [d.r, d]));
  const priors = new Map(chapter.priors.map((p) => [p.p, p]));
  const text = new Map(chapter.referents.map((r) => [r.r, r.text]));
  const reviewOf = new Map([...windowOfReview].map(([review, w]) => [w, review]));
  const targets = [];
  for (const members of groups.values()) {
    const ps = [...new Set(members.flatMap((r) => core.sameOf(byR.get(r)).filter((h) => h.startsWith("p"))))];
    if (!ps.length && !members.some((r) => byR.get(r).ifNoPrior === "new")) continue;
    const set = new Set(members);
    const reviewSet = members.map((r) => reviewOf.get(r)).sort().join(",");
    const heading = outputs.filter((o) => o.value.primary && set.has(windowOfReview.get(o.value.primary.referentHandle))).at(-1)?.value.primary ?? null;
    const admissions = outputs.filter((o) => o.value.admissions && Object.keys(o.value.admissions).sort().join(",") === reviewSet).at(-1)?.value.admissions ?? null;
    const prior = ps[0] ?? null;
    const names = [...new Set([
      ...(heading?.kind === "name" ? [heading.text] : []),
      ...(prior && priors.has(prior) ? mr.priorNames(priors.get(prior)) : []),
      ...members.filter((r) => admissions?.[reviewOf.get(r)] === "reusable").map((r) => text.get(r)),
    ])].filter(Boolean);
    targets.push({ members, prior, heading: heading?.text ?? (prior ? priors.get(prior)?.name : "") ?? "", names, admissionsFound: Boolean(admissions) });
  }
  return targets;
}

const describe = (chapter, side) => side.prior
  ? `${side.prior} ${chapter.priors.find((p) => p.p === side.prior)?.name}${side.members.length ? ` (+${side.members.length} here)` : ""}`
  : side.members.slice(0, 3).map((r) => `${r} "${chapter.referents.find((x) => x.r === r).text}"`).join(", ") + (side.members.length > 3 ? ` +${side.members.length - 3}` : "");

const extraPairs = values.pairs ? JSON.parse(readFileSync(values.pairs, "utf8")) : [];
const plans = [];
for (const n of chapters) {
  const windows = windowsOf(n);
  const chapter = frozenChapter(n, windows);
  const decisions = windows.flatMap((w) => w.output.decisions);
  const { artifact, windowOfReview } = artifactFor(decisions);
  const targets = namedTargets(chapter, decisions, windowOfReview, namingOutputs(n));
  const { collisions, distinguished } = hc.selectHeadingCollisions(chapter, decisions, targets);
  // --standalone: as if the heading-collision router were off (its pairs are not skipped).
  const skip = new Set(values.standalone ? [] : [...collisions, ...distinguished].map((c) => hc.collisionPairId(c.a, c.b)));
  const { pairs, capped } = mr.selectMeaningReferences(chapter, decisions, targets, skip);
  const messages = pairs.length ? hc.buildHeadingCollisionMessages(chapter, decisions, pairs, mr.meaningReferenceView) : null;
  // A side is a prior pN (with its continuing members), the component holding
  // a window handle rN, or an explicit occurrence list ["r130"] (no prior).
  const sideOf = (handle) => Array.isArray(handle) ? { members: handle, prior: null }
    : handle.startsWith("p") ? (targets.find((t) => t.prior === handle) ?? { members: [], prior: handle })
    : targets.find((t) => t.members.includes(handle));
  const controls = extraPairs.filter((p) => p.chapter === n && (!p.session || p.session === values.session)).map((p, i) => {
    const a = sideOf(p.a), b = sideOf(p.b);
    if (!a || !b) throw new Error(`REPLAY_CONTROL_SIDE_MISSING ch${n} ${p.a}/${p.b}`);
    return { key: `k${i + 1}`, heading: p.id ?? "", a: { members: [...a.members], prior: a.prior }, b: { members: [...b.members], prior: b.prior }, expect: p.expect };
  });
  const controlMessages = controls.length ? hc.buildHeadingCollisionMessages(chapter, decisions, controls, mr.meaningReferenceView) : null;
  const missingAdmissions = targets.filter((t) => !t.admissionsFound).length;
  console.log(`== ch${n}: artifact ${artifact.slice(0, 10)}, ${targets.length} named components (${missingAdmissions} without a recorded admission), heading-collision ${collisions.length} (+${distinguished.length} distinguished), meaning-reference ${pairs.length} (+${capped.length} capped), request ${messages ? messages[1].content.length : 0} chars`);
  for (const c of collisions) console.log(`  HC ${c.key} "${c.heading}": ${describe(chapter, c.a)}  <->  ${describe(chapter, c.b)}`);
  for (const c of [...pairs, ...capped]) console.log(`  MR ${c.key}${capped.includes(c) ? " (capped)" : ""} name "${c.heading}" via ${c.via.join(",")}: ${describe(chapter, c.a)}  <->  ${describe(chapter, c.b)}`);
  for (const c of controls) console.log(`  control ${c.key} (${c.expect ?? "?"}): ${describe(chapter, c.a)}  <->  ${describe(chapter, c.b)}`);
  plans.push({ chapter: n, artifact, collisions, distinguished, pairs, capped, messages, controls, controlMessages,
    requestChars: messages ? messages[0].content.length + messages[1].content.length : 0 });
}
if (values.json) writeFileSync(values.json, JSON.stringify(plans.map(({ messages, controlMessages, ...rest }) => rest), null, 1));

if (values.send) {
  if (!values.out || existsSync(values.out)) throw new Error("--out DIR (must not exist)");
  mkdirSync(values.out, { recursive: true });
  const { structuredChat } = await import(join(root, "packages/ingest/src/pipeline/ollama.ts"));
  const { windowChatConfig } = await import(join(root, "packages/ingest/src/pipeline/identity-batched-windows.ts"));
  const base = { LLM_CHAT_PROVIDER: "ollama", OLLAMA_BASE_URL: process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434", OLLAMA_EXTRACTION_MODEL: values.model };
  const config = windowChatConfig(base, values.model);
  const ask = async (pairs, messages) => {
    const schema = hc.headingCollisionOutputSchema(pairs);
    const started = Date.now();
    const output = await structuredChat(config, schema, messages, {
      operation: "identity_meaning_reference", think: false, numPredict: 512 + 192 * pairs.length, maxRepairs: 1,
    });
    return { output, wallMs: Date.now() - started };
  };
  const report = [];
  for (const plan of plans) {
    const runs = [], controls = [];
    for (let repeat = 0; repeat < Number(values.repeats); repeat++) {
      if (plan.messages) runs.push(await ask(plan.pairs, plan.messages));
      if (plan.controlMessages) controls.push(await ask(plan.controls, plan.controlMessages));
    }
    const verdicts = Object.fromEntries(plan.pairs.map((c) => [c.key, runs.map((r) => r.output[c.key].rel)]));
    const controlVerdicts = Object.fromEntries(plan.controls.map((c) => [c.key, controls.map((r) => r.output[c.key].rel)]));
    console.log(`== ch${plan.chapter} verdicts`, JSON.stringify(verdicts), "controls", JSON.stringify(controlVerdicts), "wall", runs.map((r) => r.wallMs));
    report.push({ ...plan, runs, controls, verdicts, controlVerdicts });
  }
  writeFileSync(join(values.out, "report.json"), JSON.stringify({ model: values.model, promptVersion: mr.MEANING_REFERENCE_PROMPT_VERSION, report }, null, 1));
  console.log(`wrote ${join(values.out, "report.json")}`);
}
