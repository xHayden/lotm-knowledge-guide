# V2 suggestions — scoped to a fanmade wiki, driven by the run's real failures

This triages my findings and Codex's plan **through the product's actual scope**: a
fan-made, spoiler-safe wiki for a 1,430-chapter novel, maintained and iterated by
agents — **not** a startup. What must work well: **entities, the graph, naming,
the correction flow, and the sequence/pathway pages.** What is explicitly wanted:
the product **iterable by agents** — tools and audits that pinpoint a problem fast,
and **no repeat work**. What is largely out of scope: startup-grade security,
compliance, accessibility, ops, and abuse controls (keep only the cheap versions
that protect the spoiler promise).

The organizing lens, stated once: **reframe "auditing" from a blocking gate into a
diagnostic tool.** For this project, an audit's job is to let an agent find the
earliest shared cause in one shot and fix it without a full re-run — not to be a
CI wall. Protective gates matter only where they guard the one promise readers
actually rely on: spoiler safety.

## 0. Does this reach V2, or just harden V1? (honest answer, self-corrected)

Fair challenge. Read literally, most of my suggestions below (S1–S4, S6, S8)
**harden V1** — they get the stuck book unstuck and stop shipping corrupt prose.
Necessary, but that is not a V2. A first pass of this plan named your new features
(pathways, correction flow) but treated them as add-ons, and that is a mistake,
because **all of your new features share one architectural prerequisite V1 does
not have.**

Verified: V1 has **no shared reader projection.** Every surface reads the ledger
through its own loader — `getEntityPage`, `getReaderGraph`, `searchReaderKnowledge`,
`getAllReaderTopics`, `buildReaderConnections` — and they already disagree with each
other (F7: article Connections filter identity edges the graph keeps; F14: links key
by display name while connections key by entity ID). There is no
`ReaderKnowledgeSnapshot` object anywhere.

That matters because **every new feature is a new reader surface:**

- **Pathways/sequences** are a projection of the same objects/edges as articles and
  the graph. Bolted onto V1's per-surface loaders, a pathway page becomes a *fourth*
  code path that can disagree with the article and the graph about the same
  connection — i.e. you scale the F7 consistency bug into your flagship new feature.
- **The correction flow** must replay *only the affected downstream projection* after
  a reconciliation. That is impossible unless projections are a deterministic function
  of `(ledger, buildVersion)` with a known dependency closure. V1's scattered loaders
  are not.
- **Importance-aware discovery** must rank home, search, and graph consistently — a
  per-surface score reproduces the same drift.
- **Q&A** answers from, and cites, the same reader-visible corpus.

So the real V2 line is not "fix bugs." It is: **one shared, versioned reader snapshot
that every surface — article, graph, search, pathways, importance, correction replay,
Q&A — consumes.** That is Codex's central proposal, and it is correct.

Where I still diverge from Codex on scope: that shared snapshot lives on the
**projection (read) side**, which is cheap because projections are replaceable over an
*intact* ledger (my "preserve" finding P5). It is a different, much smaller bet than
Codex's headline **ingestion rewrite** (the source-local chapter workspace). The run
evidence supports splitting them: ingestion output is healthy (80 clean topics, 57
edges all present in the graph, 73/80 with articles), while the drift and the new-feature
blocker both live in the read layer. **Build the shared read snapshot; defer the
ingestion rewrite until hardening proves insufficient.**

This adds **S0** below as the load-bearing V2 element; S5 and S7 are re-tagged as
*consumers* of it, not standalone add-ons.

## 1. What the last run's failures actually teach (Observed)

The Chapter 2–5 run failed and retried in a specific, informative pattern:

| Failure class | Count | Where | What it means |
|---|---:|---|---|
| `OLLAMA_STRUCTURED_NETWORK_FAILURE` | ~20 | across chat stages | transient Gateway network drops; **each retry repays the full 12–47K-token prompt** |
| `OLLAMA_STRUCTURED_SCHEMA_INVALID` | ~19 | `entity_resolution`, `entities_recall` | the free-string handle (F2) + empty `decisions` arrays — constrained-decoding gaps |
| `OLLAMA_STRUCTURED_JSON_INVALID` | 1 | `entities_recall` | malformed JSON |
| `EDITORIAL_*` (cardinality/grounding/quality) | ~12 | snapshots | editorial gate misfires (F5) |

Three lessons, all pointing at **repeat work** and **agent-iterability** — exactly
your priorities:

1. **Network failures are the #1 failure class, and the retry model is the single
   biggest source of wasted spend.** A transient drop repays the entire prompt. On a
   47K-token identity-review call, one blip costs more than most whole chapters'
   output. This is a hobby-budget problem, not a theoretical one.
2. **Every failure is mislabeled `OLLAMA_*` even though the transport was the
   Gateway.** An agent triaging the log cannot tell a network blip from a semantic
   defect from a schema gap at a glance. Bad labels = slow diagnosis = repeat work.
3. **The fatal and near-fatal schema failures are constrained-decoding gaps** (the
   `candidate:42` handle, the empty `decisions` array). The model *can* be prevented
   from emitting them; today it isn't, and one such emission halts the book.

## 2. Triage of both reviews through the scope lens

Codex and I independently converged on the same core defects (handle enum, prose
corruption, maintenance leak, identity cost, editorial-should-not-block). We
diverge on **how much to build**. Bucketed for *this* project:

### Do well — core product (both reviews agree these are real)
- **F1 prose corruption** (render-time string rewrite → "Zhou Mingrui … is now Zhou
  Mingrui", "a Their apartment"). Codex names the same fix: canonicalize IDs/links,
  not name strings. **Core: naming.**
- **F2 liveness** (one hallucinated handle halts the book). Codex names the same fix:
  per-referent discriminated enum + in-session repair. **Core: entities.**
- **Graph/article/search consistency** (F7 uncertain-identity edges dropped from
  articles; F14 homonym link-merge by title; edge direction). **Core: the graph.**
- **Correction flow** — Codex's versioned reconciliation ledger (effective-from-chapter,
  earliest-supporting-evidence, deterministic replay). This *is* your "core corrections
  flow." **Core.**
- **Sequence/pathway pages** as projections over the shared snapshot. **Core: your
  "sequence/whatever individual pages."**

### Do — agent-iterability & no-repeat-work (you asked for this explicitly)
- **A replay/eval harness** that re-runs a new controller/validator against **stored**
  model responses without re-paying for unchanged extraction. This is the highest-leverage
  "avoid repeat work" item and it is Codex's Phase 0. **Do it first.**
- **Cheap, resumable retries** (see §3.1) so a network blip doesn't repay a 47K prompt.
- **Self-describing failures** — correct transport labels, and every failure line names
  the referent/entity/stage so an agent fixes it in one shot.
- **Cache separation** so a validation-code or projection change does **not** invalidate
  raw model artifacts and force a cold re-ingest from Chapter 1 (see §3.3).

### Do the cheap version — protects the spoiler promise, nothing more
- **F3 maintenance leak** → don't build auth; just **env-gate / bind local-only / disable
  in prod**. One guard, not a system.
- **F4 boundary audit** → fix it (and reconcile with the canonical/OG tags I added). The
  spoiler-safe promise is the product; its one regression gate should work. Keep it as a
  cheap diagnostic, not CI theatre.
- **F5 editorial gates → warnings**, and guarantee every entity gets *some* page. Cheap,
  high reader value.

### Out of scope / defer — startup-grade for a fanmade wiki
- **F8 rights** — a one-time human decision, not an engineering task. Flag and move on.
- **F11 gateway privacy** — one sentence in the About page, not a subsystem.
- **F12 CSP/HSTS hardening** — skip; do the 2-line open-redirect fix only because it's free.
- **Heavy semantic-eval infrastructure, WCAG AA, perf budgets, Q&A online-inference ops,
  abuse controls** — defer. A ~10-chapter labeled gold slice (§3.2) is enough signal.
- **Importance-aware discovery as a *blocker*** — Codex ranks this a publication blocker;
  for a fanmade wiki it's a **nice-to-have** that improves the home page, not a gate. A
  simple recurrence/degree sort beats nothing and needs no ML.

### Where I'd de-scope Codex specifically
Codex's plan is excellent but **startup-framed** in three ways that don't fit a hobby wiki:
(1) it gates *any further run* behind a full evaluation program; (2) it treats importance,
Q&A, and accessibility as release blockers; and (3) its headline bet is a **large rewrite**
to a "source-local chapter workspace." The run evidence argues against leading with the
rewrite: the **publication and projection machinery is already healthy** (80 topics, no
duplicate titles, 57 edges all present in the graph, 73/80 with snapshots). The failures
are **localized** — a handle enum, a string-rewrite projection, retry cost. So **harden
first, rewrite only if hardening demonstrably fails.** That's cheaper, lower-risk, and
keeps the working core intact.

## 3. Concrete V2 suggestions (ranked, scoped)

Tagged **[V2 substrate]** (the architectural line), **[V2 feature]** (new capability),
or **[V1 hardening]** (necessary groundwork). A real V2 = S0 + the features that ride it;
the hardening items are the price of entry, not the destination.

**S0 — One shared, versioned reader snapshot. [V2 substrate — the spine]**
Introduce a single `ReaderKnowledgeSnapshot(book, boundary, buildVersion)` that every
surface reads: canonical objects, visible designation chronology, claims, one directional
edge-group set with provenance, categories, importance, search metadata. Article, graph,
search, images, pathways, importance, and Q&A all become *views* of this one object — no
surface reads the ledger directly. This (a) kills the F7/F14 divergence structurally
rather than per-surface, (b) makes correction replay (S5) a deterministic function of
`buildVersion` + dependency closure, and (c) means each new feature is a *view*, not a new
extraction path. It is replaceable over the intact ledger, so it needs no re-ingestion —
the cheap half of Codex's design, decoupled from the expensive ingestion rewrite.

**S1 — Make failure cheap, resumable, and self-describing. [V1 hardening] (fixes F2 + the network
repeat-work + labeling, one theme)**
- Per-referent **discriminated `z.enum`** over the exact visible handles (the pattern
  already exists in `extract.ts`/`identity-review.ts`), so `candidate:42` is
  unrepresentable.
- One **in-session repair turn** that hands the model the allowed set + the error before
  any whole-operation retry.
- **Never let one referent halt the chapter:** an exhausted referent becomes an
  `unresolved` *draft* the reviewer still adjudicates — not a chapter-killing throw.
- **Checkpoint mid-chapter** so a network drop resumes from the last good stage instead of
  repaying the whole chapter; and on a transient network failure, retry with **backoff**,
  not an immediate identical replay.
- **Fix the labels:** transport failures say `GATEWAY_*`, semantic say `SEMANTIC_*`, and
  every failure line carries `{stage, chapter, referent/entity, allowedSet?}`. This is the
  cheapest agent-iterability win in the whole plan.

**S2 — Anchor the reader projection to IDs, not strings. [V1 hardening → folds into S0] (fixes F1)**
Canonicalize entity **IDs and links**; render historical prose with the source-attested
designation. Delete the case-insensitive substring rewrite in `reader/identity.ts`. This
also satisfies the project's own rule 4 ("stable domain identifiers across boundaries;
display names and regex matches are not identity"). No data repair — projection only.

**S3 — Stand up the replay + gold-slice harness. [V2 enabler — agent-iterability, no-repeat-work]**
Freeze the Chapter 1–5 requests/responses/tool traces; hand-label the known cases
(Klein/Zhou, Benson/brother, Tingen short/full name, the "Father" mis-resolve, a couple of
edges, the peas/mutton article). An agent can then test a fix against stored evidence in
seconds instead of paying for a cold run — and score identity/edge/article quality on the
slice. Keep it ~10 chapters; resist the full eval program. **This is the multiplier that
makes every later fix cheap to validate.**

**S4 — Editorial gates become warnings; every entity gets a page. [V1 hardening] (F5)**
Style checks influence ranking/regeneration, never corpus availability. A safe
evidence-ledger page always publishes. Evernight Goddess should never be article-less.

**S5 — Correction flow as a first-class feature — a CONSUMER of S0. [V2 feature] (your "core corrections flow")**
Codex's versioned reconciliation ledger: `effectiveFromChapter`, earliest supporting
evidence, superseded IDs, reason, deterministic replay of only the affected closure.
Triggered by an audit finding or a reader report + your approval — never by capitalization
or edit distance. This is what lets agents (and you) fix a bad merge without a full re-run.

**S6 — Cache separation so fixes don't trigger cold re-ingests. [V1 hardening — no-repeat-work]**
Key **raw model artifacts** separately from **trusted validation** and **projection**. A
change to a validator or an article template must not invalidate the expensive extraction
cache. Today a broad fingerprint can force a full-book replay from a late change — the
single worst repeat-work trap for an agent-iterated project.

**S7 — Sequence/pathway pages as VIEWS over S0 — a CONSUMER of S0. [V2 feature] (your "individual pages")**
Build them as projections over the same chapter-gated objects/claims/edges — not a second
extraction path. They stress hierarchy, order, and directional edges, so they also
exercise the graph correctness the core depends on.

**S8 — Cheap safety, then stop. [V1 hardening]** Env-gate maintenance (S1's labels make it less sensitive
anyway); fix the boundary audit and reconcile the canonical/OG tags; 2-line open-redirect
fix. Do **not** invest further in security/compliance for a fanmade wiki.

## 4. Suggested sequence

The shape: **harden (S1–S2) → prove-cheaply (S3) → lay the V2 spine (S0) → build the new
features as views (S5, S7) → run and reassess.** Hardening comes first only because the
book is *stuck* and *corrupt today*; the spine (S0) is what makes it a V2, and it comes
before any new feature so the features are born as views, not new divergent loaders.

1. **S1 + S2** *(V1 hardening)* — unblock the book and stop shipping corrupt prose. Days,
   not weeks; both are localized. S2's ID-anchored rendering is written to fold straight
   into S0.
2. **S3** *(V2 enabler)* — the replay + gold-slice harness, so everything after validates
   against stored evidence for free.
3. **S0** *(V2 substrate)* — the shared, versioned reader snapshot. Migrate article, graph,
   and search onto it first (this retires F7/F14 as a side effect), then S4 + S6.
4. **Run a cold 30 chapters**, then your visual reader pass (per `AGENTS.md`).
5. **S5 + S7** *(V2 features)* — correction flow and pathway pages, built as consumers of
   S0. These are the two features that make it feel like a real, self-correcting wiki;
   importance and Q&A follow the same view-over-S0 pattern later.
6. **S8** cheap safety alongside, whenever convenient.
7. Only if the 30-chapter run shows identity cost/quality is unfixable by hardening,
   revisit Codex's source-local *ingestion* rewrite — with the harness (S3) to prove it
   wins. Note this is a *separate* bet from S0: S0 is the read side and ships regardless.

## 5. One-line rationale per scope call

- Rewrite vs harden → **harden**: the run shows the working parts work; the broken parts are
  small and named.
- Importance/Q&A/accessibility as blockers → **defer**: hobby wiki, not a launch.
- Rights/privacy/CSP → **flag/one-liner/skip**: human or trivial, not projects.
- Eval program → **10-chapter gold slice**: enough signal, no infrastructure tax.
- Auditing → **diagnostic, not gate**: expose the failing referent/entity/trace so agents
  fix the earliest shared cause once, and never pay to re-derive what's already stored.
