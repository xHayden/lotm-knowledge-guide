# Independent readiness review (Fable): full analysis

- Status: independent review + V2 direction, not an approved architecture
- Author: Fable, via a two-phase read-only review (8 parallel domain reviews with
  adversarial verification, then a git-history classification pass). Produced
  **without** reading `v2-plan/**`, the `research/` memos, `docs/roadmap.md` for
  conclusions, or any other reviewer's output during the review. This folder was
  formatted to sit beside the existing plan only after the review was frozen;
  the analysis does not compare itself to the other plan — Hayden will do that.
- Evidence boundary: V1 working tree at the current session; the latest
  `complete --to 5` run through the failed Chapter 5 attempt; `.data/logs/ingest.log`;
  typed read-only reader audits through Chapter 4; the running reader app; and,
  in Phase 2 only, git history on `archive/pre-v1-history-2026-07-30`.
- Date: 2026-07-31

## Files in this folder

This `README.md` is the full synthesized analysis **with the reasoning kept in**.
The appendices are the complete, un-summarized supporting material:

- **[Appendix A](./appendix-a-phase1-domain-findings.md)** — all eight Phase 1
  domain reviews *verbatim*: reconstruction, every finding (label, evidence,
  detail, contradicting evidence), and the adversarial verifier's verdict on each
  load-bearing finding. This is the raw reasoning behind everything below (167 KB).
- **[Appendix B](./appendix-b-phase2-history.md)** — the full Phase 2 git-history
  classification *verbatim*: commit SHAs, diff hunks, and per-finding explanations
  of what history changed.
- **[Appendix C](./appendix-c-measured-evidence.md)** — raw measured evidence:
  corpus cursors, the whole-run token ledger, the Chapter 5 failure trace (all four
  rejected attempts), the editorial snapshot-failure codes, and the pricing config.
- **[Appendix D](./appendix-d-phase1-frozen-record.md)** — my Phase 1 conclusions
  exactly as frozen to disk **before** any git history was opened. Diffing D against
  the "what changed after history" section below shows which conclusions moved and why.

Throughout, statements are labeled **Observed** (measured in the run, a typed audit,
or current code), **Inferred** (a projection/deduction from Observed facts),
**Hypothesized** (a causal claim needing an experiment), or **Proposed** (a V2 choice
or gate). Where a finding was independently re-checked, the verdict (CONFIRMED /
PARTIALLY-CONFIRMED / REFUTED) is stated; the full verifier reasoning is in Appendix A.

## Why the method matters

Commit messages and prior fixes anchor a reviewer on the project's existing
explanations, so the review was split into two ordered phases with a hard freeze
between them:

1. **Phase 1 (current state).** Reconstruct the pipeline from code, logs, and typed
   audits. Run eight parallel domain reviews — pipeline/authority, identity,
   claims/connections/consistency, editorial/spoiler, resumability/ops,
   security/privacy/rights, cost/scale, tests/validators — each blind to the others
   and to history. Adversarially verify every load-bearing finding with an independent
   pass instructed to *refute* it. **Freeze** the conclusions to a file outside the
   repo (Appendix D) before opening any git history.
2. **Phase 2 (history).** Only then read git history and classify each frozen finding
   as a **regression**, a **known tradeoff**, or an **unresolved pattern**, and record
   which conclusions changed.

**Two disclosures.** (1) My environment pre-exposed the five most recent commit
*subjects* before the task; I did not open those commits in Phase 1, and Phase 2
re-derived the relevant history from diffs. (2) Earlier in this same session I added
SEO metadata (`canonical`/OG tags) and a Ko-fi support page; the review found my SEO
change is the likely cause of finding **F4** (the spoiler boundary audit going red).
It is reported below against my own work, not around it.

## Executive conclusion

**Not publishable yet — but the gap is a short list of concrete, mostly-isolated
defects plus one unresolved rights question, not a broken architecture.** This is the
load-bearing judgment, and it rests on a distinction the automated checks do not make:
the pipeline can *complete its protocol* while shipping a false identity, a corrupted
sentence, a missing article, or a blind safety gate. Passing 291 tests and clearing
the structural audits is evidence the plumbing works; it is **not** evidence of
reader-visible semantic quality (see F6, and Appendix A → tests-validators).

The safety spine is genuinely sound and must be preserved: centralized fail-closed
reader scoping (`reader/scope.ts` clamps the requested chapter to the published
boundary, and every probed surface — entity, search, images, graph — honors it);
atomic publication that advances the `C` cursor inside one transaction with a
compare-and-set; a crash-safe Postgres session-scoped advisory writer lock; exactly
two evidence-bearing edge stores grouped by canonical entity ID; and replaceable
projections over an immutable ledger. That last property is *why* the worst
reader-facing defects below need **no data repair** — the stored claims are intact;
only the projection is wrong.

The corpus sits at **Chapter 4 of 1,430 (0.28%)** for two reasons, and neither is "the
model can't do the work":

1. **Liveness.** One hallucinated candidate handle in Chapter 5 halted the entire
   pipeline, and the current design hard-stops that one referent rather than degrading it.
2. **Reader-facing projection quality.** The article layer corrupts the prose it ships
   (render-time string rewriting) and the editorial gates leave some central entities
   with no article at all.

Underneath both: **identity work is simultaneously the largest cost center (77% of input
tokens) and the most dangerous error center.** That is the structural fact that shapes
the V2 options — cost, correctness, and liveness all concentrate in the same two stages.

## What the latest run actually established (Observed)

`complete --to 5` started at Chapter 2. Chapters 2–4 reached the reader boundary;
Chapter 5 failed during identity resolution. Full ledger in
[Appendix C](./appendix-c-measured-evidence.md).

| Metric | Value |
|---|---:|
| Total requests | 1,356 |
| Input tokens | 6,526,261 |
| Output tokens | 246,440 |
| Model time | ~58.4 min |
| Nominal Luna cost ($0.20/M in, $1.20/M out) | ~$1.586 |
| Corpus after run (C = R) | 4 |
| Parsed / target chapters | 1,430 / 1,430 |

Input is ~81% of the nominal bill and the pipeline sends ~26 input tokens per output
token — it pays enormous *prompt* cost to make a few decisions. Where that input went:

| Stage | Calls | Input tokens | Input/call | Share of input |
|---|---:|---:|---:|---:|
| Per-referent entity resolution | 258 | 3,296,046 | 12,775 | 50.5% |
| Whole-chapter identity review | 36 | 1,721,465 | 47,818 | 26.4% |
| Component review | 382 | 553,780 | 1,449 | 8.5% |
| All other stages | — | ~955K | — | 14.6% |

Identity resolution + identity review = **76.9% of input tokens** for ~33K output
tokens combined. The reasoning matters: the resolver is documented as a
*non-authoritative proposal* stage whose decisions the reviewer re-adjudicates anyway,
yet it is the single most expensive stage in the pipeline **and** it holds a fatal veto
over the chapter (F2). That is the paradox the cost data exposes — the project pays the
most for a stage the architecture says doesn't own the answer.

The Chapter 4 audits, separately, show the *publication* machinery is healthy: 80 reader
topics with no duplicate titles, 57 visible typed edges all present in the graph
projection, 73 of 80 topics with validated editorial snapshots. That is real evidence
that atomic publication and canonical routing work — and it is exactly why this review
concludes "isolated defects," not "rewrite."

## Findings

Severity is **P0/blocker** (fix before any launch), **high**, or **medium/low**. Each
finding gives the label, the reasoning, the contradicting evidence, the adversarial
verdict (full text in Appendix A), and the Phase-2 history classification (full text in
Appendix B).

### P0 / blockers

**F1 — Render-time identity rewrite corrupts article prose. Shipping now. (Observed; verdict CONFIRMED)**
`packages/db/src/reader/identity.ts::canonicalizeIdentityReferenceText` rewrites article
text by regex-replacing every designation with the entity's capitalized heading, using a
**case-insensitive `giu`** flag, a length-sorted **secondary-name substring pass**, and an
`introducesDesignation` phrase-list guard that omits common connectors like "is now."
`repository.ts:1068,1130` apply it unconditionally to summary, key points, observations,
structured details, connections, and chapter updates. The mechanism guarantees three
corruption classes: mid-sentence forced capitalization of a heading, tautologies when a
provisional heading is rewritten to the canonical name, and cross-entity merges when one
entity's name is a substring of another's.

*Why it matters / reasoning:* this is the first thing a reader sees on every article, and
it degrades the product's core artifact. **Reproduced live over HTTP at the Chapter 1
boundary:** "The **Two bedroom apartment** is where Klein lives" (forced capitalization),
"was a sergeant… and **was Klein's father**" (tautology), a stray "**Zhou Mingrui**"
fragment, doubled punctuation. The verifier independently reproduced worse cases against
the DB at Chapter 4: "lives in **a Their apartment**", "carries **His** notes", "he is now
Zhou Mingrui" (the novel's transmigration premise reduced to a tautology), "**Feysac
language** Empire" (homonym merge). The replacement map it dumped contained landmines like
`"Klein Moretti" => "Zhou Mingrui"`, `"Mr." => "Mr. Franky"`, `"Consul" => "Roselle Gustav"`.

*Contradicting/limiting evidence:* the corruption is **render-time only** — the stored rows
in `knowledge.observations` / `entity_snapshots` are intact, so the fix needs **no data
repair**. *History (Appendix B): unresolved-pattern.* Introduced fully formed in `db6a029`;
never had a safer version; the guard phrase-list was expanded once and the application
surface widened repeatedly, but the case-insensitive-substring approach was never replaced
with entity-ID-anchored rendering. *Fix:* canonicalize IDs and links, not name strings
inside prose; keep the source-attested designation in historical text.

**F2 — One hallucinated candidate handle hard-stops the whole pipeline. (Observed; verdict CONFIRMED)**
Two coupled defects. **(a)** `candidateHandle` is a free `z.string().min(1)` in the
resolver's *generation* schema (`identity-resolution.ts:50`); the valid closed set
(`candidate:0..7`, `current:N`) is enforced only *after* generation by a trusted membership
check (`:348-384`) that throws `ENTITY_RESOLUTION_DECISION_INVALID` (`:729-733`). So the
model can emit any string the schema permits. In Chapter 5, referent
`c2:entity:recall:entity:father` returned `candidate:42` (a pure hallucination — demos only
show `candidate:0/1`) on all four attempts. **(b)** Gateway retries are byte-identical (no
seed is sent on the Gateway transport; the `seed: 42 + retryIndex` is ignored) and carry
**no corrective feedback** telling the model which handles are valid — contrast the tool-arg
repair path at `llm/index.ts:1630` that *does* feed the error back. So "initial + 3 retries"
degenerates into paying 4× tokens to reproduce the same invalid answer, then a hard stop.
A `new`/`unresolved` decision is always valid, so the chapter *could* have proceeded by
degrading this one referent — but the pipeline halts instead, wedging the reader boundary at
C=4 for the whole 1,430-chapter book.

*Why it matters / reasoning:* this is the direct cause of the corpus being stuck. The fix
pattern already exists **in the same package** — `extract.ts` and `identity-review.ts` build
a runtime `z.enum` over the exact valid handles — so constrained decoding would make
`candidate:42` unrepresentable. *Contradicting evidence:* blind seed-varied retries *did*
recover three other instances of this exact failure code in the same run; and enum-encoding
cannot fix a model that refuses to pick any valid handle (it would force a possibly-wrong
choice instead of a clean stop) — so an in-session repair turn is the necessary complement.
*History (Appendix B) — this is where a Phase-1 conclusion changed:* the free-string handle
is an **unresolved-pattern** (the resolver was simply never migrated to the enum its siblings
use). But the hard-stop itself is a **deliberate, documented, very recent tradeoff** — the
resolver used to be fail-open (it caught the exhausted error and demoted the batch to
`unresolved`), that machinery was **removed** in `3c76a67 "harden whole-operation model
retries"` (2026-07-30), and the fail-closed policy ("a protocol failure is never converted to
semantic defer") was written into `docs/pipeline.md` by `b9133a6`. So F2 is not an accidental
liveness bug; it is a policy tightened two days ago whose cost was not weighed against the
1,430-chapter goal. The demote-to-unresolved reason codes I pointed at in Phase 1 are
**vestigial** for this failure — the throw fires before normalization is reached.
*Fix (P0 regardless of the rest of V2):* per-referent discriminated `z.enum` over the exact
visible handles; a single in-session error listing the allowed set before the whole-operation
retry; keep whole retries for transport/empty/budget/schema-gen failures only. Classification
of a new referent's designation stays owned by the complete identity review.

**F3 — Unauthenticated `/api/maintenance/stream` replays the entire ingest log. (Observed; verdict CONFIRMED)**
`src/pages/api/maintenance/stream.ts` streams the whole log from offset 0 — confirmed live:
an unauthenticated `curl -N` returns `"backlog":true` followed by the full history: model
outputs, the token ledger, in-flight **Chapter N+1** designation slugs (spoilers, e.g.
`c1:entity:recall:new:sky-lord-of-heaven-and-earth` across the 320 Chapter-5 lines), and
local `/Users/haydencarpenter` paths in stack traces. There is no auth/IP/env gate.
`middleware.ts:47` exempts `/api/*` from the not-ready redirect, and `:55` sends every
not-ready visitor to `/maintenance`, which auto-connects the EventSource (`live.ts:418`).

*Why it matters / reasoning:* the page advertises "content-free diagnostics," which the
raw-line replay directly contradicts, and the leaked slugs are a spoiler channel for the
exact chapter being ingested. *Contradicting evidence:* the app binds `127.0.0.1:4321`, so
internet exposure requires a reverse proxy — the risk is **deployment-contingent** but the
production intent (PROD cookie flags, `SITE_URL`, CSP, `X-Robots-Tag`) is clearly present.
*History (Appendix B): regression* — introduced whole-cloth in `e5c1474 "Prepare V1 snapshot"`;
the diffs show the author reasoned about noindex and write-safety but **never about read
authorization**. *Fix:* maintenance/audit routes must be local-only, admin-authenticated, or
compile-time disabled before any public deploy.

**F4 — The spoiler regression gate (`audit:boundary`) is blind — partly by my hand. (Observed; verdict CONFIRMED)**
`boundary.ts:38,175` compares the **full HTML body** (`body: await response.text()`) of a
future-only route against an unknown route and flags a leak if they differ. My session's SEO
change makes `BaseLayout` echo each URL's distinct pathname into `<link rel="canonical">` and
`<meta property="og:url">`, so two different nonexistent slugs now produce different bodies —
confirmed live — and the gate reds out with ~40 false positives.

*Why it matters / reasoning:* the practical leak is low (the path is already in the URL bar),
but this violates the architecture's D-001 invariant that "an unknown route and a future-only
route are intentionally indistinguishable," and — worse — it **blinds the one automated guard
for the entire spoiler promise**, so a real future-content leak elsewhere would now hide in the
noise. *History (Appendix B): unresolved-pattern* — the audit has diffed raw bodies since
inception, and the fix pattern (compare extracted structural signal, which the search-surface
audit already does) was never applied to the entity/graph surfaces. *Fix:* suppress
path-specific `canonical`/OG on `noindex` "entry unavailable" responses, and/or make the audit
compare structural signal rather than raw bodies.

### High

**F5 — Editorial quality gates are semantic judgments enforced as blocking English regexes, and misfire both ways. (Observed; verdict CONFIRMED)**
`snapshots.ts` runs a deterministic battery (a copula "definition-first" test, an English
phrase blocklist, a 0.78 token-overlap repetition check) and a doubled gate: when the
deterministic *fallback* also trips a check, `safeFallback` throws `CODE:CODE`. The
`ingestion_runs` table shows both gates firing in production (`DEFINITION_NOT_FIRST:DEFINITION_NOT_FIRST`
at ch2; `SPARSE_CONTEXT_OMITTED:SPARSE_CONTEXT_OMITTED` for Evernight Goddess at ch3).

*Why it matters / reasoning — the misfires go both directions, verified against live data:*
(a) **Evernight Goddess** (a series-central deity) has zero snapshot rows → a published page
with **no article**; (b) the "peas" article's stored summary leads with "**mutton**" and
published anyway because repetition is not in the blocking chain; (c) a clean "Klein's mother"
lead was flagged `WEAK_LEAD` because the topic-name check failed under the alias "their mother."
So the gate blocks safe articles and passes bad ones — 4 of 80 published articles misfire after
only 4 chapters. *Contradicting evidence:* the LLM grounding verifier handles spoiler-grounding
separately and merely falls back rather than throwing, which is correctly placed; and
`development-principles.md` itself endorses warn-not-block for incomplete-but-safe articles.
*History (Appendix B): unresolved-pattern of audit-driven add/revert churn* — and it changes two
Phase-1 sub-claims: blocking→warning **was** tried and adopted at the run/boundary level
(ADR-069, `5ac8c05`), justified for a minor "ink-bottle" entity and never reconsidered for a
central one, so the per-article throw still yields empty prose; and my "repetition is a blocking
gate" sub-claim was **stale** (it was replaced by constructive selection in `018b7e7`). *Fix:*
editorial *style* must not erase an otherwise-safe evidence-ledger page — make style a
ranking/warning signal, keep spoiler/evidence blocking, and guarantee every published entity
gets *some* article.

**F6 — No scalable semantic-quality signal; the gate is a manual human reader pass. (Observed; verdict CONFIRMED)**
The only semantic ground-truth checks (corpus canaries) are hardwired to Chapter-2 fixtures that
cannot extend to chapters 3..1430 without hand-written per-chapter truth; the article audit is
deterministic structural/lexical lint; `/maintenance` telemetry tracks only cost/volume/retry;
and `audit:review` is an advisory LLM-judges-LLM probe with no ground truth and no authority. So
past Chapter 2, **well-formed-but-semantically-wrong output passes every automated check** — which
is exactly how F1 and F5 shipped while all 291 tests passed and "Melissa" is unsearchable by name.
*Why it matters:* at 4/1430 chapters, there is no mechanical way to know whether chapter 200's
identities and articles are any good. *Fix:* a non-blocking per-chapter quality score against a
small labeled gold slice (V2-C below).

**F7 — Article "Connections" silently drop unconfirmed identity edges the graph keeps. (Observed, latent; verdict CONFIRMED)**
The entity page pre-filters *all* identity-predicate relationships before the shared connection
compiler; that compiler (used unfiltered by the graph page) deliberately keeps identity edges
whose status is not "confirmed." So a claimed/deduced/disputed identity edge would appear on the
graph and in `getReaderGraph` but be **silently absent** from the article's Connections and
`linkedTopics` — contradicting the dedicated unit test "keeps uncertain identity as a visible
connection." *Contradicting evidence:* the DB currently has **zero** identity-predicate
relationship rows (4 chapters), so no reader sees it today — but the domain is identity-heavy, so
it will surface as soon as any uncertain identity claim publishes.

**F8 — Rights exposure (flag, not legal advice). (Observed facts; legal conclusion Hypothesized)**
Images extracted from the copyrighted EPUB are republished publicly; verbatim novel quotes are
reproduced at scale; the source EPUB is an unauthorized fan archive of the official translation;
and the site is monetized via Ko-fi with copy describing a "high-quality full-novel run." This is
the single largest **non-engineering** blocker to *publishing*. Obtain an explicit
rights/attribution review before public launch; source attribution alone is not a technical
substitute for that review.

### Medium / low

- **F9 (Observed; CONFIRMED).** The reader cursor `R` advances past chapters whose article
  projections failed, leaving durable degraded reader pages with only a manual repair path; a
  stale comment in `src/lib/database.ts` claims `R` advances only after articles "clear the strict
  audit" — it advances after a mere projection attempt. *History: the nonblocking behavior is a
  documented tradeoff (ADR-069); the per-article residue and the stale comment are unaddressed.*
- **F10 (Observed; CONFIRMED).** `ingest:status` masks the Chapter 5 terminal failure behind a
  later image-run row (`ORDER BY createdAt DESC LIMIT 1`, structural since inception), and
  `ingest-start` truncates `ingest.log`. *History changes the framing:* the truncation is a
  **documented tradeoff** (`2c22c5d`: durable accounting lives in Postgres `ingestionRuns`, so a
  stale log "makes current failures harder to diagnose") — downgrade from "destroys the only copy";
  the status masking is an unresolved pattern with no acknowledgement.
- **F11 (Observed; privacy).** Gateway data egress (prompts + source excerpts + accumulated tool
  results to Vercel and its upstream provider) is disclosed only in developer docs; the reader
  AI-disclaimer banner discloses AI authorship but **not** the egress. The training opt-out flag
  may be a silent no-op (Hypothesized).
- **F12 (Observed; security).** Open redirect in `/api/progress` `returnTo` via a backslash bypass
  (`/\evil.com` passes the `!startsWith("//")` guard yet browsers treat `\` as `/`); CSP allows
  `unsafe-inline` for script and style site-wide; no HSTS. *History: both unchanged since the
  initial commit — unresolved gaps, not regressions; the `//` guard shows partial awareness.*
- **F13 (Observed).** `search_prior_entities` accepts a kind hint but never uses it; 7 of 8
  candidate cards for the person-mention "Father" were items, lamps, and rituals — bad candidate
  sets inflate resolver cost and invite wrong merges (and set up the F2 hallucination).
- **F14 (Observed; low).** Link projection merges homonyms by display title, not entity ID
  (`entity/[slug].astro` keys `linkedTopics` by normalized name, last-write-wins); latent at 4
  chapters, but `connections.ts` already fixed this exact bug class by keying on `entityId`, so the
  LinkedText path was left behind.
- **F15 — retracted after history.** In Phase 1 the post-identity-review exact-duplicate merge
  (`extract.ts:2836`) looked like it contradicted the docs' "no downstream merge cleanup." History
  (Appendix B) shows it predates the doc, was narrowed to `[blockId, normalizedName, evidenceQuote]`
  exact-*occurrence* emission dedup, and is genuinely distinct from the *semantic* identity merge
  the docs disclaim (with an in-code comment that anticipates exactly this objection). **Not a
  defect** — a documentation-precision nit at most. Kept here to show the two-phase method
  correcting a Phase-1 overreach.
- **F16 (Observed; observability).** Failure codes are prefixed `OLLAMA_` even in Gateway mode, and
  `audit:usage` prints `cost:null` per operation despite a populated pricing table.

## Preserve and reuse across V2 (Observed)

These are working assets; V2 must not break them.

- **Centralized fail-closed reader scope** (`reader/scope.ts`) — the crown jewel; consistent and
  fail-closed across every probed surface.
- **Crash-safe writer lock + CAS cursors** — pg session-scoped advisory lock (dies with the process,
  no stale-PID hazard) plus compare-and-set cursor advance inside the publication transaction.
- **Two evidence-bearing edge stores → `getVisibleReaderEdgeLedger`, grouped by canonical ID.**
- **The vague-description→name / alias / title / persona / chronology identity model** — coherent and
  well-tested; the failures are mechanical, not conceptual.
- **Atomic publication with replaceable projections** — the reason F1/F5 need no data repair.
- **The LLM grounding verifier and deterministic evidence/visibility invariants** — correctly placed.
- **Reader cookie signing and crawl posture** — well-engineered; the `/api/progress` POST even has
  origin/CSRF protection (returns 403 cross-origin).
- **Declared non-features genuinely absent** — no book identity policy, no mutable preferred flag, no
  post-publication duplicate reconciler.

## Cost and scale (Measured vs Inferred)

**Measured:** ~$0.37–0.63 per complete chapter (Ch2–4); ~14.6 min/chapter; identity = 77% of input.

**Inferred (linear, current prices, zero re-runs):** ~$40–63 to Ch100, ~$185–315 to Ch500,
**~$530–905 to Ch1,430**; ~350 serial model-hours (~2 weeks continuous). Your ~$400–800 estimate is
consistent **only** under flat-linear growth with no re-runs.

**Growth mechanism (Observed) — the reasoning behind the "$400–800 is a floor" claim:**
- The dominant term, `identity_review`, **re-sends the full conversation each turn**, so per-review
  cost is quadratic in turn count, driven by per-chapter **referent density**, not corpus length.
  It is already at **61% of the 131,072-token window at a 73-referent chapter** — and chapters 2–5
  are unusually sparse, so denser action chapters later will push harder.
- The one genuinely **corpus-unbounded** term is the editorial planner, which receives an entity's
  **complete accumulated claims list with no input cap** (uncapped since inception). Recurring major
  characters therefore get monotonically more expensive every chapter they appear in — the classic
  Σ-history quadratic.
- **Re-runs multiply everything:** any structural fix re-ingests from Chapter 1 with no warm reuse of
  rejected work, and broad cache fingerprints can force a cold replay from a late-book code change.

*History note (Appendix B):* the two-pass identity architecture (resolver + reviewer) is **~2 days
old and deliberate for correctness** — repairing false splits (Zhou/Klein) and false joins
(Benson/Klein) before claims attach. The specific cost of running the demoted, non-authoritative
resolver at full 3.30M-token scale **and** a second full review is acknowledged nowhere; it is
unaddressed residue of a very recent, still-in-flight split, not a defended cost decision.

## Competing V2 designs (Proposed)

Not mutually exclusive; recommended sequence **A → C → B-if-cost-forces**. The reasoning: A is a
prerequisite (nothing else can be measured while one bad handle halts the run and the articles are
corrupt); C buys the missing quality signal needed to trust any later chapter; B is a cost bet worth
making only once A+C let you measure identity quality against ground truth.

| Design | Change | Tradeoff | Distinguishing evidence |
|---|---|---|---|
| **V2-A "Harden current"** (prerequisite, lowest risk) | Enum-encode `candidateHandle` per referent + one in-session repair turn + demote a single exhausted referent to an unresolved *draft* (the reviewer still decides); replace render-time string rewrite with ID-anchored resolution; editorial style gates → warnings (keep spoiler/evidence blocking); auth-gate maintenance; fix the boundary audit | Preserves the well-tested identity core and every invariant; **does not** reduce identity's 77% cost | A 30-chapter run completes with zero hard stops and zero article-corruption signatures |
| **V2-B "Cheaper identity"** (cost-first) | Collapse the non-authoritative resolver into the chapter-level review (the resolver mostly adds cost + a fatal veto) | Could cut the 3.30M-token resolver stage substantially; risks losing the focused prior-candidate routing that aids recall | A/B merge/split precision-recall on a labeled 10-chapter slice, resolver-on vs off, at equal or lower tokens |
| **V2-C "Scalable quality gate"** (quality-first) | Promote `audit:review` into a non-blocking per-chapter quality score against a small gold slice; gate publication on spoiler/evidence only | Adds model cost per chapter; buys the missing scalable signal (F6) | Does the score track Hayden's manual reader-pass verdicts on held-out chapters? |

## Falsifiable experiments, metrics, and publishability gates (Proposed)

- **Liveness gate:** a 30-chapter run completes with **zero** hard stops. (Falsifies the F2 fix if any
  single referent halts it.)
- **Article-text integrity:** **zero** corruption signatures (forced heading capitalization,
  "was X … was X" tautology, "a Their/His", double punctuation) across all published articles. (F1.)
- **Identity quality:** hand-label merge/split truth for ≥10 representative chapters (must include a
  delayed reveal such as Klein/Zhou/Sherlock once reached); measure partition precision/recall. No
  fixture below 10 chapters counts.
- **Spoiler:** `audit:boundary` green **and** an adversarial probe confirming no boundary-N surface
  (page, search, stream, sitemap, graph, images) exposes a Chapter > N designation.
- **Cost:** $/published-chapter and tokens/chapter tracked per run; alarm if editorial planner input
  grows with entity age.
- **Publishability = all gates green + maintenance endpoints authenticated + a documented rights posture.**

## What changed after seeing git history (Phase 2 summary)

Full evidence in [Appendix B](./appendix-b-phase2-history.md); the frozen pre-history conclusions are
[Appendix D](./appendix-d-phase1-frozen-record.md). Five conclusions **moved**:

1. **Chapter-5 hard stop (F2):** "bug" → **deliberate, documented, two-day-old tradeoff** (`3c76a67`,
   policy in `b9133a6`); the demote-to-unresolved codes I cited are vestigial for this failure. The
   cheap fix (enum-encode the handle) is unambiguously endorsed as an un-migrated inconsistency.
2. **Two-pass identity architecture:** confirmed **recent and deliberate for correctness**; the extra
   cost is unaddressed residue, not an accidental regression.
3. **Exact-duplicate merge (F15):** **retracted** — consistent by design, not a contradiction.
4. **`ingest-start` log truncation (F10):** downgraded to a **documented tradeoff**.
5. **Editorial "no article for a central entity" (F5):** reframed — blocking→warning was adopted at
   the run level (ADR-069); the per-article residue and the stale repetition sub-claim were corrected.

**Sharpened but unchanged:** the render-time corruption is origin-baked and never fixed; the
unauthenticated log stream is a genuine new exposure (`e5c1474`) where auth was never considered; the
boundary-audit fragility, open redirect, and `unsafe-inline` CSP have existed since the first commit.

## What an AI research/engineering agent should do next (Proposed, ranked)

1. Fix F1 (render-time rewrite) — highest reader impact, no data repair, isolated to
   `reader/identity.ts` + `repository.ts`.
2. Fix F2 (per-referent handle `z.enum` + in-session repair + demote-to-unresolved) — unblocks scale;
   replay the failed Chapter 5 referent with fault injection.
3. Auth-gate maintenance endpoints (F3); fix the boundary audit (F4) and reconcile it with the
   canonical/OG tags I added (suppress path-specific canonical on `noindex` 404s).
4. Editorial style gates → non-blocking; guarantee every published entity gets *some* article (F5).
5. Stand up a scalable semantic-quality signal (V2-C) + a 10-chapter labeled slice.
6. Run a cold 30-chapter gate, then pause for Hayden's visual reader pass (per `AGENTS.md`).
7. Decide the rights posture (F8) before any public launch.

Reward reducing uncertainty, not the largest diff. Every change should name the hypothesis it tests,
the stored case it must improve, the invariant it preserves, and the rollback point.

## Explicit anti-goals

V2 should not: add a heuristic auto-merge rule for a named failure; use edit distance, capitalization,
or graph proximity as identity authority; let the model invent opaque references; relax
provenance/boundary/direction/referential-integrity checks to make a run finish; make editorial style
a corpus-availability invariant; build separate extraction pipelines per feature; expose future-aware
importance in strict spoiler-safe mode; or launch another long paid run before a replay harness and
stage-level evaluation can falsify the proposed changes.
