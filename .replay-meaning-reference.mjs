// The pair step after naming (heading-collision review, then the
// meaning-reference review on the entities it leaves) replayed on recorded runs.
//
// Rebuilds, per chapter, what the production pair step sees after naming, in
// window handles, from private files only (no database):
//   - the window input: the run's recorded identity_batched_window requests
//     (chapter source and referents from the shared prefix, prior cards from
//     each window). A window's decide list shows retrieval candidates followed
//     by exact-name priors that were not retrieved (exactPriorsFor), so the
//     production candidates are a prefix of it: at least up to its last prior
//     that is not an exact-name match. The replay uses that shortest prefix and
//     checks that the longest one selects the same pairs
//     (REPLAY_RETRIEVAL_AMBIGUOUS otherwise; recorded per repeat when sending);
//   - the accepted window decisions: the run's identity-review cache artifact
//     whose identity_batched_window outputs equal the session's last complete
//     set of window outputs for that chapter (its identity_batched_handles
//     bijection maps naming's review handles to window handles);
//   - naming: the recorded identity_naming_heading and identity_naming_admission
//     outputs of that chapter and the windows' ingestion run (responses and
//     cache hits), attached to the component whose review handles they cover;
//     names are production's referenceNames.
// Then it runs production's routeIdentityPairs (selection, request builder,
// verdict application) with production's pair chat options.
//
//   default   No model call. Runs the pair step with a null judge (every verdict
//             uncertain, so nothing joins and the meaning-reference selection is
//             the one on the windows' entities) and prints both routers' pairs,
//             capped pairs and request sizes. --json FILE writes them.
//   --pairs FILE  Offline control pairs for this session:
//             [{"id":"C-x","chapter":5,"a":["r130"],"b":"p1","expect":"different"}]
//             (a side is the window entity holding rN, a prior pN with its
//             continuing members, or an explicit occurrence list), asked in
//             their own meaning-reference request with neutral keys. Neither id
//             nor expect enters a request, an audit record or the report; the
//             key-to-id map is the separate controls-key.json.
//   --standalone  Diagnostic: the meaning-reference review as if the
//             heading-collision review were off.
//   --send    Runs the pair step --repeats times (default 3) per chapter
//             against the local window model, uncached: each repeat sends the
//             heading-collision request, applies it, then sends the
//             meaning-reference request selected on the result (and the control
//             request). Private output goes to --out (must not exist):
//             report.json is rewritten after every chapter ("complete" turns
//             true at the end) and keeps every exact request by hash, verdicts,
//             joins, conflicts and the partitions after each review. Model calls
//             are recorded in this checkout's .data/model-audit.
//   --controls-only  With --send, sends only the control requests.
//
// Run from packages/ingest (the .data root defaults to the main checkout):
//   node --import tsx ../../.replay-meaning-reference.mjs --session c83f3ff1-... \
//     --from 2026-12-04T21:00Z --to 2026-12-05T08:30Z --chapters 1,2,3,4,5,6,7,8
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = dirname(fileURLToPath(import.meta.url));
const { values } = parseArgs({ options: {
  session: { type: "string" }, chapters: { type: "string" }, from: { type: "string" }, to: { type: "string" },
  data: { type: "string", default: "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/.data" },
  pairs: { type: "string" }, json: { type: "string" }, standalone: { type: "boolean" },
  send: { type: "boolean" }, repeats: { type: "string", default: "3" }, out: { type: "string" },
  "controls-only": { type: "boolean" },
  model: { type: "string", default: "inkling-2-mini:26b-a5b-nvfp4" },
} });
if (!values.session || !values.chapters || !values.from || !values.to)
  throw new Error("usage: --session ID --from ISO --to ISO --chapters 1,2 [--pairs FILE] [--json FILE] [--send --out DIR]");
const src = (file) => import(join(root, "packages/ingest/src/pipeline", file));
const core = await src("identity-batched-core.ts");
const hc = await src("identity-heading-collision.ts");
const mr = await src("identity-meaning-reference.ts");
const pj = await src("identity-pair-judgment.ts");

const audit = join(values.data, "model-audit");
const blob = (hash) => JSON.parse(readFileSync(join(audit, "blobs", hash), "utf8"));
const chapters = values.chapters.split(",").map(Number);
const sha = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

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

// ---- recorded windows: the last complete set per chapter, and its ingestion run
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
  const complete = [...runs].map(([run, list]) => {
    const total = Number(list[0].window.split(" of ")[1]);
    const byLabel = new Map(list.sort((a, b) => a.at.localeCompare(b.at)).map((w) => [w.window, w]));
    return byLabel.size === total ? { run, windows: Array.from({ length: total }, (_, i) => byLabel.get(`${i + 1} of ${total}`)) } : null;
  }).filter(Boolean).sort((a, b) => a.windows.at(-1).at.localeCompare(b.windows.at(-1).at));
  if (!complete.length) throw new Error(`REPLAY_NO_COMPLETE_WINDOWS ch${n}`);
  return complete.at(-1);
}

// The chapter input with the shortest and the longest candidate lists the
// windows' decide lists allow (see the header).
function frozenChapters(n, windows) {
  const prefix = windows[0].prefix;
  const decide = new Map(windows.flatMap((w) => w.current.decide.map((d) => [d.r, d])));
  const priors = new Map();
  for (const w of windows) for (const p of w.current.priors ?? []) if (!priors.has(p.p)) priors.set(p.p, p);
  const base = {
    format: core.BATCHED_INPUT_FORMAT, chapter: n, source: prefix.source, distinctions: [],
    priors: [...priors.values()].sort((a, b) => Number(a.p.slice(1)) - Number(b.p.slice(1))),
  };
  const build = (longest) => ({ ...base, referents: prefix.referents.map((referent) => {
    const d = decide.get(referent.r);
    if (!d) throw new Error(`REPLAY_REFERENT_UNDECIDED ch${n} ${referent.r}`);
    const shown = d.candidates.map((c) => c[0]);
    const exactShown = d.mustCompare.filter((h) => h.startsWith("p"));
    if (exactShown.some((p) => !shown.includes(p)) || shown.some((p) => !priors.has(p)))
      throw new Error(`REPLAY_DECIDE_INCONSISTENT ch${n} ${referent.r}`);
    const textMatched = new Set(core.exactPriorsFor(base, { ...referent, exact: [] }));
    const retrieved = shown.reduce((last, p, i) => (textMatched.has(p) ? last : i), -1) + 1;
    const candidates = longest ? shown : shown.slice(0, retrieved);
    // Production's exact list is a subset of its candidates; only their union is read here.
    return { ...referent, candidates, exact: exactShown.filter((p) => candidates.includes(p)) };
  }) });
  return { shortest: build(false), longest: build(true) };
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

// ---- recorded naming outputs (responses and cache hits) of one chapter and ingestion run
function namingOutputs(n, run) {
  const out = [];
  for (const r of records) {
    if (r.context?.chapter !== n || r.context?.ingestionRunId !== run) continue;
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
  if (!out.length) throw new Error(`REPLAY_NAMING_MISSING ch${n} run ${run}`);
  return out.sort((a, b) => a.at.localeCompare(b.at) || a.seq - b.seq);
}

// The named entities of the windows' partition, as production builds them after naming.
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
    const primary = outputs.filter((o) => o.value.primary && set.has(windowOfReview.get(o.value.primary.referentHandle))).at(-1)?.value.primary ?? null;
    const admissions = outputs.filter((o) => o.value.admissions && Object.keys(o.value.admissions).sort().join(",") === reviewSet).at(-1)?.value.admissions ?? null;
    const prior = ps[0] ?? null;
    const reusable = members.filter((r) => admissions?.[reviewOf.get(r)] === "reusable").map((r) => text.get(r));
    targets.push({
      members, prior, heading: primary?.text ?? (prior ? priors.get(prior)?.name : "") ?? "",
      names: mr.referenceNames(primary, prior ? priors.get(prior) : null, reusable), admissionsFound: Boolean(admissions),
    });
  }
  return targets;
}

const describe = (chapter, side) => side.prior
  ? `${side.prior} ${chapter.priors.find((p) => p.p === side.prior)?.name}${side.members.length ? ` (+${side.members.length} here)` : ""}`
  : side.members.slice(0, 3).map((r) => `${r} "${chapter.referents.find((x) => x.r === r).text}"`).join(", ") + (side.members.length > 3 ? ` +${side.members.length - 3}` : "");
const pairView = ({ key, heading, a, b, via }) => ({ key, heading, a, b, ...(via ? { via } : {}) });
const selection = (rounds) => JSON.stringify(rounds.map((r) => [r.router.operation, ...["pairs", "collisions", "distinguished", "capped"]
  .map((k) => (r.listed[k] ?? []).map((p) => [p.a, p.b]))]));
const roundOf = (rounds, router) => rounds.find((r) => r.router === router) ?? null;
const chars = (m) => (m ? m.reduce((n, turn) => n + turn.content.length, 0) : 0);
/** Entities of two or more handles (window referents and priors) in a partition. */
function partition(chapter, decisions) {
  const uf = core.componentsOf(decisions);
  const groups = new Map();
  for (const h of [...chapter.referents.map((r) => r.r), ...chapter.priors.map((p) => p.p)])
    groups.set(uf.find(h), [...(groups.get(uf.find(h)) ?? []), h]);
  return [...groups.values()].filter((g) => g.length > 1);
}
const nullJudge = async (_router, pairs) =>
  ({ cacheHit: true, verdicts: Object.fromEntries(pairs.map((p) => [p.key, { a: "", b: "", rel: "uncertain" }])) });

const extraPairs = values.pairs ? JSON.parse(readFileSync(values.pairs, "utf8")) : [];
const controlIds = extraPairs.map((p) => p.id).filter(Boolean);

/**
 * Blinding, checked on every request before it is sent: no selection text,
 * control id or label key may reach it, and a meaning-reference or control
 * request carries no selecting meaning outside prior cards (a card's recorded
 * history is the production card; its latest meaning can equal a window meaning
 * the model copied from it). The heading-collision request shows meanings by design.
 */
function assertBlind(n, messages, pairs, decisions, showsMeanings) {
  const selecting = new Set(pairs.flatMap((p) => p.via ?? []).map((r) => decisions.find((d) => d.r === r)?.m).filter(Boolean));
  const forbidden = ["heading", "via", "expect", "id", ...(showsMeanings ? [] : ["m"])];
  const leaks = [];
  const walk = (value, path, inCard) => {
    if (typeof value === "string") {
      if (!inCard && selecting.has(value)) leaks.push(`${path} (selecting meaning)`);
      if (controlIds.some((id) => value.includes(id))) leaks.push(`${path} (control id)`);
    } else if (value && typeof value === "object") for (const [key, x] of Object.entries(value)) {
      if (!Array.isArray(value) && forbidden.includes(key)) leaks.push(`${path}.${key}`);
      walk(x, `${path}.${key}`, inCard || key === "prior");
    }
  };
  walk(JSON.parse(messages[1].content), "", false);
  if (controlIds.some((id) => messages[0].content.includes(id))) leaks.push("system (control id)");
  if (leaks.length) throw new Error(`REPLAY_REQUEST_NOT_BLIND ch${n}: ${leaks.slice(0, 5).join(", ")}`);
}

const plans = [];
for (const n of chapters) {
  const { run, windows } = windowsOf(n);
  const { shortest, longest } = frozenChapters(n, windows);
  const decisions = windows.flatMap((w) => w.output.decisions);
  const { artifact, windowOfReview } = artifactFor(decisions);
  const targets = namedTargets(shortest, decisions, windowOfReview, namingOutputs(n, run));
  const named = targets.map(({ admissionsFound, ...target }) => target);
  const route = (chapter, ask) => hc.routeIdentityPairs({
    chapter, decisions, named, ask, headingCollisions: !values.standalone, meaningReferences: true,
  });
  const dry = await route(shortest, nullJudge);
  if (selection(dry.rounds) !== selection((await route(longest, nullJudge)).rounds))
    throw new Error(`REPLAY_RETRIEVAL_AMBIGUOUS ch${n}: the recorded decide lists allow two selections`);
  for (const round of dry.rounds) if (round.messages)
    assertBlind(n, round.messages, round.pairs, decisions, round.router === hc.headingCollisionRouter);
  const hcRound = roundOf(dry.rounds, hc.headingCollisionRouter);
  const mrRound = roundOf(dry.rounds, hc.meaningReferenceRouter);
  const collisions = hcRound?.listed.collisions ?? [], distinguished = hcRound?.listed.distinguished ?? [];
  const { pairs, capped } = mrRound.listed;

  // A control side is a prior pN (with its continuing members), the window
  // entity holding rN, or an explicit occurrence list ["r130"] (no prior).
  const sideOf = (handle) => Array.isArray(handle) ? { members: handle, prior: null }
    : handle.startsWith("p") ? (targets.find((t) => t.prior === handle) ?? { members: [], prior: handle })
    : targets.find((t) => t.members.includes(handle));
  const asked = extraPairs.filter((p) => p.chapter === n && (!p.session || p.session === values.session));
  const controlKey = asked.map((p, i) => ({ chapter: n, key: `k${i + 1}`, id: p.id ?? null }));
  const controls = asked.map((p, i) => {
    const a = sideOf(p.a), b = sideOf(p.b);
    if (!a || !b) throw new Error(`REPLAY_CONTROL_SIDE_MISSING ch${n} ${p.a}/${p.b}`);
    return { key: `k${i + 1}`, heading: "", a: { members: [...a.members], prior: a.prior }, b: { members: [...b.members], prior: b.prior } };
  });
  const controlMessages = controls.length ? pj.buildPairMessages(shortest, decisions, controls, mr.meaningReferenceView) : null;
  if (controlMessages) assertBlind(n, controlMessages, controls, decisions, false);

  const missingAdmissions = targets.filter((t) => !t.admissionsFound).length;
  console.log(`== ch${n}: artifact ${artifact.slice(0, 10)}, run ${run.slice(0, 8)}, ${targets.length} named components (${missingAdmissions} without a recorded admission), heading-collision ${collisions.length} (+${distinguished.length} distinguished) ${chars(hcRound?.messages)} chars, meaning-reference before any join ${pairs.length} (+${capped.length} capped) ${chars(mrRound.messages)} chars, control request ${controls.length} pairs ${chars(controlMessages)} chars`);
  for (const c of collisions) console.log(`  HC ${c.key} "${c.heading}": ${describe(shortest, c.a)}  <->  ${describe(shortest, c.b)}`);
  for (const c of [...pairs, ...capped]) console.log(`  MR ${c.key}${capped.includes(c) ? " (capped)" : ""} name "${c.heading}" via ${c.via.join(",")}: ${describe(shortest, c.a)}  <->  ${describe(shortest, c.b)}`);
  for (const c of controls) console.log(`  control ${c.key}: ${describe(shortest, c.a)}  <->  ${describe(shortest, c.b)}`);
  plans.push({
    chapter: n, artifact, ingestionRunId: run, chapterInput: shortest, decisions, named, controlKey, controlMessages,
    plan: {
      chapter: n, artifact, ingestionRunId: run, collisions: collisions.map(pairView), distinguished: distinguished.map(pairView),
      pairs: pairs.map(pairView), capped: capped.map(pairView),
      hcRequestChars: chars(hcRound?.messages), hcRequestSha256: hcRound?.messages ? sha(hcRound.messages) : null,
      requestChars: chars(mrRound.messages), requestSha256: mrRound.messages ? sha(mrRound.messages) : null,
      controls, controlRequestChars: chars(controlMessages), controlRequestSha256: controlMessages ? sha(controlMessages) : null,
      windowPartition: partition(shortest, decisions),
    },
    route, longest,
  });
}
if (values.json) writeFileSync(values.json, JSON.stringify(plans.map((p) => p.plan), null, 1));

if (values.send) {
  if (!values.out || existsSync(values.out)) throw new Error("--out DIR (must not exist)");
  mkdirSync(values.out, { recursive: true });
  const { structuredChat } = await src("ollama.ts");
  const { windowChatConfig } = await src("identity-batched-windows.ts");
  const { auditOperation, auditScope } = await import(join(root, "packages/llm/src/audit.ts"));
  const config = windowChatConfig({
    LLM_CHAT_PROVIDER: "ollama", OLLAMA_BASE_URL: process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434", OLLAMA_EXTRACTION_MODEL: values.model,
  }, values.model);
  const requests = {};
  // Production's request for one router (reviewHeadingCollisions' ask without its cache), inside an audit span.
  const send = async (n, context, router, pairs, messages, decisions) => {
    assertBlind(n, messages, pairs, decisions, router === hc.headingCollisionRouter);
    const started = Date.now();
    const verdicts = await auditScope({ context }, () => auditOperation(router.operation, { collisions: pairs },
      () => structuredChat(config, pj.pairOutputSchema(pairs), messages, pj.pairChatOptions(router.operation, pairs.length))));
    requests[sha(messages)] = messages;
    return { verdicts, wallMs: Date.now() - started };
  };
  const report = [];
  const write = (complete) => {
    const file = join(values.out, "report.json");
    writeFileSync(`${file}.tmp`, JSON.stringify({
      complete, model: values.model, session: values.session, chapters, standalone: Boolean(values.standalone),
      controlsOnly: Boolean(values["controls-only"]), repeats: Number(values.repeats),
      promptVersions: { [hc.headingCollisionRouter.operation]: hc.HEADING_COLLISION_PROMPT_VERSION, [hc.meaningReferenceRouter.operation]: mr.MEANING_REFERENCE_PROMPT_VERSION },
      report, requests,
    }, null, 1));
    renameSync(`${file}.tmp`, file);
  };
  writeFileSync(join(values.out, "controls-key.json"), JSON.stringify(plans.flatMap((p) => p.controlKey), null, 1));
  for (const plan of plans) {
    const n = plan.chapter;
    const repeats = [];
    for (let repeat = 0; repeat < Number(values.repeats); repeat++) {
      const context = { chapter: n, replay: "meaning-reference", session: values.session, repeat };
      const entry = { repeat, rounds: null, afterHeadingCollision: null, final: null, retrievalAmbiguous: null, controls: null };
      if (!values["controls-only"]) {
        const sent = new Map(), wall = new Map();
        const routed = await plan.route(plan.chapterInput, async (router, pairs, messages) => {
          const { verdicts, wallMs } = await send(n, { ...context, request: router.operation }, router, pairs, messages, plan.decisions);
          sent.set(sha(messages), verdicts);
          wall.set(router.operation, wallMs);
          return { verdicts, cacheHit: false };
        });
        // The longest candidate lists with the same verdicts must select the same pairs.
        let unseen = false;
        const alternative = await plan.route(plan.longest, async (router, pairs, messages) => {
          const verdicts = sent.get(sha(messages));
          if (!verdicts) { unseen = true; return nullJudge(router, pairs); }
          return { verdicts, cacheHit: true };
        });
        entry.retrievalAmbiguous = unseen || selection(alternative.rounds) !== selection(routed.rounds);
        entry.rounds = routed.rounds.map((r) => ({
          operation: r.router.operation, pairs: r.pairs.map(pairView),
          ...(r.listed.distinguished ? { distinguished: r.listed.distinguished.map(pairView) } : {}),
          ...(r.listed.capped ? { capped: r.listed.capped.map(pairView) } : {}),
          requestSha256: r.messages ? sha(r.messages) : null, requestChars: chars(r.messages),
          verdicts: r.verdicts, joined: r.applied?.joined ?? [], conflicts: r.applied?.conflicts ?? [],
          reasons: r.applied?.reasons ?? {}, added: r.applied?.added ?? [], wallMs: wall.get(r.router.operation) ?? null,
        }));
        const afterHc = roundOf(routed.rounds, hc.headingCollisionRouter)?.applied?.decisions ?? plan.decisions;
        entry.afterHeadingCollision = partition(plan.chapterInput, afterHc);
        entry.final = partition(plan.chapterInput, routed.decisions);
      }
      if (plan.controlMessages) {
        const { verdicts, wallMs } = await send(n, { ...context, request: "controls" }, hc.meaningReferenceRouter,
          plan.plan.controls, plan.controlMessages, plan.decisions);
        entry.controls = { requestSha256: sha(plan.controlMessages), verdicts, wallMs };
      }
      repeats.push(entry);
      const summary = (entry.rounds ?? []).map((r) => `${r.operation.replace("identity_", "")} ${r.pairs.length} asked, joined ${r.joined.length}, conflicts ${r.conflicts.length}, ${r.wallMs ?? 0} ms`);
      console.log(`== ch${n} repeat ${repeat}: ${summary.join("; ") || "no pair request"}${entry.controls ? `; controls ${entry.controls.wallMs} ms` : ""}${entry.retrievalAmbiguous ? " RETRIEVAL AMBIGUOUS" : ""}`);
    }
    report.push({ ...plan.plan, pairsAsked: !values["controls-only"], repeats });
    write(false);
  }
  write(true);
  console.log(`wrote ${join(values.out, "report.json")}`);
}
