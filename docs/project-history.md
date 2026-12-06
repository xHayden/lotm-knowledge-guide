# Project history and decision record

How the ingestion pipeline got from V1 (July 30, 2026) to the December 2
assessment: what each era tried, what it cost, what worked, what did not, and
where the evidence lives. Read this first when you need to retrace a decision.
It summarizes; the linked experiment records and the private archive hold the
detail. Current behavior is still defined only by [pipeline.md](./pipeline.md)
and [decisions.md](./decisions.md).

## Where the evidence is

| Evidence | Location | Notes |
| --- | --- | --- |
| Private history archive (Dec 2) | `.data/run-archives/history-20261203-YM7z9I` (date stamp is UTC) | Database dumps of every corpus still on disk, the model-audit trail, run logs, Jev audits, experiment outputs, a Git bundle and the spend ledger. See its `README.md` and `MANIFEST.json`. Git-ignored: contains copyrighted source and private traces. |
| Earlier archives | `.data/run-archives/pre-restart-*`, `pre-resume25-*`, `luna-*`, `ollama-*` | Snapshots taken before each September restart. The July `luna-*` archive is evidence-only; its dump belonged to another project (see its `RECOVERY.md`). |
| Spend ledger | `node scripts/model-spend-ledger.mjs --out DIR` | Read-only. Per-session tokens plus charged and market cost from the model-audit trail. Prints no content. |
| Rebuild the archive | `node scripts/archive-history.mjs --label NAME` | Non-destructive. Dumps, restore-tests, clones and checksums. |
| Run logs | `logs/rebuild-v3-*.log` (August), `.data/logs/ingest-*.log` (September onward) | JSONL; `model_usage` events carry chapter, operation and tokens. |
| Experiment records | `docs/*-2026-09-*.md`, `docs/*-2026-10-*.md` | One file per experiment, linked from the era sections below. |

To inspect an old corpus without touching the live one, restore its dump into
a scratch database (the archive `README.md` has the exact commands), then
point read-only audits at it.

## Timeline

| Era | Dates | Design | Model(s) | Furthest reader boundary | Per chapter |
| --- | --- | --- | --- | --- | --- |
| V1 → V3 | Jul 30 – Aug 28 | Fail-soft: every stage degrades instead of stopping | local `gemma4:26b-mlx`; Gateway Luna 5.6 for articles | **Chapter 290** | ~271 calls, ~1.7M input tokens, ~42 min (Ch 190–291) |
| Audit and reset | Sep 19 | Diagnose Hayden's reported defects; switch to fail-closed | Jev (audit only) | — | — |
| Reviewed identity | Sep 20 – Sep 26 | Per-referent identity review before allocation (D-003); component review owns grounding | local `gemma4:31b-mlx`, then Gateway `gpt-6-luna` as a diagnostic | Chapter 18 | 31B: 130–490 calls, 1–3M tokens, 2.5–8 h. Luna: 280–1,244 calls, 2–15M tokens, 9–38 min |
| Reconsideration | Sep 30 – Oct 5 | Private same-chapter identity revision; many contract experiments | Gateway `gpt-6-luna` | **Chapter 20** | Ch 20: 1,270 calls, 15M tokens, 47 min |
| Assessment | Dec 2 | Read-only review of cost, failures, process and reader quality | none | Chapter 20 | — |

### V1 → V3: fast, fail-soft, wrong at scale (July 30 – August 28)

- **Design.** Extraction, resolution, a whole-chapter identity agent,
  component review and articles. Each stage could degrade: malformed output
  was salvaged, an exhausted resolver referent became unresolved, and a failed
  component review accepted everything (`0de8197`, `95368a8`, `47c60cb`).
- **Result.** The pipeline ran unattended under `scripts/supervise.mjs` from
  Chapter 189 to Chapter 291 (`logs/rebuild-v3-20260825-resume189.log`). In
  those ~100 chapters it logged 23 degraded identity reviews, 26 degraded
  component reviews, 14 resolutions degraded to unresolved and 10 degraded
  extraction phases. It stopped on August 28 after three supervisor attempts
  hit a database connection timeout.
- **Preserved corpus.** `lotm_legacy_controller_20260925_sol1` holds that
  Chapter 290 build (1,394 entities); its dump is in the December archive.
- **Lesson.** Throughput was good. But the degraded paths let wrong identities
  and lost candidates publish silently, and the errors compounded over 290
  chapters.

### September 19: audit and reset

- Hayden reported reader defects in the Chapter 290 build: revolvers,
  Dunn/Nighthawk, Qilangos/Gramir, Fors/doctor, Elvish variants,
  formula/potion/Sequence, and missing connections.
- The [Jev audit](./jev-audit-findings-2026-09-19.md) traced them to two
  sources. Some were **mechanical losses**: source-local references treated as
  global identity, candidates dropped at handoffs, and reader string
  replacement making new decisions. Others were **genuine model review
  errors**.
- Cost: the broad audit was $0 charged but **$33.80 at market price**. Its
  output was diagnostic leads, not verified defect counts.
- **Decision.** Fail closed instead of degrading, review identity before
  allocating entities ([decisions.md](./decisions.md) D-003), let the
  source-aware component review own claim grounding, and rebuild from
  Chapter 1.

### September 20–26: reviewed identity, the 31B trial and the Luna diagnostic

- **Per-referent identity review.** Each referent gets its own tool-using
  identity conversation. Naming admission was separated from reader headings
  (`86704f7`), exact-word comparisons are required before a new object
  (`b95c921`), and distinction history was compacted (`865f5eb`), which saved
  43% of tokens with 36/36 decisions intact
  ([record](./identity-compact-history-validation-2026-09-24.md)).
- **Local 31B approved** as the text default on September 21
  ([validation](./local-31b-validation-2026-09-21.md)). Its September 22 run
  took 3–8 hours per chapter for Chapters 1–5.
- **Luna as a diagnostic.** Chapters 1–20 were rebuilt several times on
  Gateway `openai/gpt-6-luna` to test whether the local model was at fault
  ([Luna validation](./luna-validation-2026-09-22.md),
  [naming run](./naming-fresh-run-2026-09-24.md)). Luna still stalled: the
  September 26 run stopped in Chapter 19 identity review (the "Church" /
  "Church of Evernight" conflict).
- Per-chapter calls and tokens on the same chapters rose 2–3.5× between the
  September 22 and September 26 code.

### September 30 – October 5: reconsideration and experiment arms

- **Reconsideration.** A private route lets the model revise its earlier
  same-chapter assignments when a later proposal conflicts (`7f686fd`,
  [plan](./identity-reconsideration-plan-2026-09-30.md)). It let Chapter 19
  complete.
- **Contract experiments**
  ([offline replay record](./identity-reconsideration-offline-replay.md)).
  None became the production default:

  | Arm | Outcome |
  | --- | --- |
  | Luna occurrence contract | Not adopted |
  | Judgment delta | Not adopted; dormant code remains |
  | Positive support | Semantic gate failed |
  | Chapter evidence | Controls passed; operational gate held |
  | Row-coordinate feedback | Recovered the targeted case 3/3, versus 0/3 with today's feedback; semantic gate held, not the production default |
  | Jev prose presentations | Failed |

  The live `r32` owner replay was prepared and never dispatched.
- **Speed trial**
  ([record](./local-model-speed-trial-2026-10-01.md)). No faster local model
  replaces 31B. `gemma4:26b-mlx` passes the resolver gate but re-mints an
  established potion in identity review; both Qwen3.6 builds fail. Prefill,
  not generation, is the bottleneck. This led to the
  [prompt-size plan](./prompt-size-reduction-plan-2026-10-02.md), which is
  unimplemented.
- **Chapters 19–20 published** on October 2. Chapter 21 then failed with
  `IDENTITY_REVIEW_KIND_OUTPUT_SCOPE_INVALID`; `b0eaef1` fixed it.
- **Approved continuation to Chapter 25.** It started on October 2 and
  stalled once on referent `r39`. The retry request then hung across a
  ~3-day machine sleep, and the remaining retries failed within half a second
  of waking (DNS not yet available). Nothing ran after October 5.

## What worked and what did not

| Approach | Evidence | Verdict |
| --- | --- | --- |
| Chapter-gated evidence (D-001) | No published claim, name or summary row visible after Ch 20 in the Ch 20 build | **Worked.** One gap: a stored digest can cite a later-chapter fact through contextual mentions (Tingen digest at Ch 1 cites a Ch 2 fact) |
| Component review owning claim grounding | ~0 wrong-owner claims in a random sample of 60 observations | **Worked** |
| Chapter recaps | Strongest reader surface at Ch 20 | **Worked** |
| Compact identity history | 36/36 decisions, 43% fewer prompt tokens | **Worked** |
| Capped prior context (8 prior cards, origin + latest history) | Per-referent prior context flat from Ch 4 to Ch 21 | **Worked:** cost does not explode with corpus size |
| Fail-soft degradation (August) | Silent identity corruption by Ch 290 | **Failed** at scale |
| Per-referent multi-turn identity review | ~127k input tokens per referent (about the whole per-chapter budget); ~93% of input repeats earlier content in the same chapter; each review shows ~42 candidates and compares ~6 | **Too expensive by 50–150×** for a 1,430-chapter run. Identity-review calls per chapter are 13–24× August's (~23 → 300–560) |
| Halt the whole run on any unresolved referent | 13 stops in 64 chapter publications since Sep 19. Recurring incompatible-prior stalls recovered 0/3 times on retry. Identity-review work is never reused after a restart | **Not workable** unattended |
| Faster local models (Oct 1) | 26B re-mints; Qwen alters typographic quotes | **Not yet.** Retest on Ollama 0.40 |
| Luna diagnostic | Same structural stalls as local; $12.12 for the Ch 1–21 corpus | **Answered its question:** the main stall is structural, not model capability |
| Broad Jev audits | $33.80 market for leads, not verified counts | **Useful for leads, expensive at market price** |
| Standing joint gate with 3/3 unanimity | 17/17 only on 26B; 16/17 on 31B; 8/17 on Luna. Every run since Sep 21 needed an exception | **Not a working release gate** |
| Rollback flag per change | 66 flags, 36 added Sep 19 – Oct 2, none retired | **Complexity debt** |

## Spend

Ledger over the private model-audit trail (September 2026 onward), generated
December 2 by `scripts/model-spend-ledger.mjs`:

| Provider / model | Responses | Prompt tokens | Charged | Market |
| --- | ---: | ---: | ---: | ---: |
| Gateway `openai/gpt-6-luna` | 35,854 | 333.9M | $24.79 | $24.79 |
| Gateway `typesafe-ai/jev` (in-trail calls) | 18,085 (5,321 HTTP errors) | 62.2M | $0.03 | $2.61 |
| Gateway `openai/gpt-5.6-luna` | 232 | 0.2M | $0.10 | $0.10 |
| Local Ollama (26B, 31B, embeddings) | 8,785 | 27.6M | $0 | $0 |
| **Total in trail** | | | **$24.92** | **$27.50** |

Outside the trail: the September 19 Jev audit batteries (`.data/jev-audit/`,
$33.80 market, $0 charged at the time) and the August Gateway article
generation. The Gateway billing dashboard is authoritative. The budget target
is ~$10 for a whole 1,430-chapter run (~$0.007 per chapter). The current
per-referent design costs $0.52–1.00 per chapter on Luna.

## Where we ended up (December 2, 2026)

- **Corpus:** reader published through Chapter 20 of 1,430, built on Luna.
  578 pages: 117 have no content, 334 have no connections, and 53% of headings
  are provisional. Main-cast identity errors remain (the protagonist headed
  "Zhou Mingrui", "Nighthawk" split across four pages). No reader pass has
  been recorded for this build.
- **Runtime:** Ollama upgraded from 0.32.13 to 0.40.19 on December 2. All
  earlier speed and gate numbers were measured on 0.32.13. `inkling-2-mini`
  is being installed for evaluation.
- **Jev** is no longer free. On December 2 AGENTS.md was revised so paid Jev
  and Gateway runs need a receipt-based cost estimate and Hayden's approval,
  and `.env.local` was switched back to local models (it had still selected
  Luna, with recaps and digests also sent to the Gateway).

## Direction set on December 2

Hayden delegated the next decisions. The read-only assessment concluded:

1. **The unit of work is the main lever.** Deciding identity per chapter (or
   per window of referents) over one shared, cacheable context could cut
   identity and resolver tokens 10–30× (estimate, not measured). It also gives
   a fine-tuned small model a bounded task to learn.
2. **Runs need to survive single-referent failures and machine sleep** before
   any long unattended run.
3. **Release by reader outcome (proposed; needs Hayden's explicit decision).**
   A meaningful chapter range plus Hayden's reader pass, with the joint gate
   kept as a diagnostic. AGENTS.md still requires converging the joint gate
   before layered-flag runs; that rule was deliberately not changed without
   Hayden's sign-off.
4. **Reader quality beyond identity:** page admission (nearly every referent
   becomes a page) and relationship extraction, plus the digest boundary gap.
5. **Fine-tuning a smaller local model** comes after the task shape is fixed,
   trained on evidence-conditioned behavior only.

Follow-up records should be appended as new dated sections below, not by
rewriting the history above.

## December 2 follow-up: archive and first fixes

- **Archive:** `.data/run-archives/history-20261203-YM7z9I` holds 11 database
  dumps (the live Chapter 20 corpus, two copies of the August Chapter 290
  corpus, and every September pre-restart snapshot still on disk), clones of
  186 `.data` evidence directories including all 663,679 model-audit files, the
  repository's `logs/`, a Git bundle and the spend ledger. The live and Chapter
  290 dumps passed restore tests with exact per-table row counts (160,402 and
  384,972 rows), and every checksum in `SHA256SUMS` verifies. Its `README.md`
  maps each database to its era and model and gives restore commands. The
  clones share disk blocks with the originals, so the archive still needs a
  copy on external storage.
- **Digest boundary gap fixed.** Digests are now written from the article as of
  their own milestone chapter, never from a later reader's page. The audit
  found 25 of 776 stored digests built from a later page (for example Tingen at
  Chapters 1, 10 and 17). They were deleted for regeneration, and all 751
  remaining digests match their milestone page. The deleted rows are preserved
  in the archive's `postgres` dump.
- **Retries:** connection failures, timeouts, 408, 429 and 5xx now wait 15 s,
  60 s and then 240 s between the existing retries. HTTP 401, 402 and 403 stop
  immediately instead of spending the retry budget.
- **Sleep:** on macOS the ingest launchers hold a `caffeinate` assertion for the
  life of the worker.
- **Not changed:** the joint-gate release rule (direction item 3) awaits
  Hayden's decision.

## December 3: window-batched identity prototype (offline)

Design, measurements and every arm, including the failed ones:
[identity-batched-windows-design-2026-12-02.md](./identity-batched-windows-design-2026-12-02.md).
Code: `pnpm audit:identity-batched` (offline only; it never writes corpus
state). Runs: `.data/identity-batched-eval/ch1-21-20261203/runs/` (private).

- **Model:** `inkling-2-mini:26b-a5b-nvfp4`, thinking off. `gemma4:26b-mlx`
  failed the batch format, and Hayden judged 31B too heavy.
- **What worked:**
  - About 20 referents per request over a shared, cached prefix.
  - Exact-name routing.
  - Neutral repair feedback, which removed v4's false "Klein ~ Benson"
    duplicate signal.
  - One scope sentence (house/street, coin/currency, group/member).
- **What did not:**
  - Nearby-block retrieval (v5), removed in v6.
  - A whole-chapter consolidation turn: v1 joined pairs its own reasons
    called distinct; v2 was neutral at an extra call.
  - Thinking on 26B.
- **Held-out v6 (Chapters 4, 10, 16):**
  - Mean F1 0.905 against the published bindings.
  - 79% of windows accepted first time; none failed or deferred.
  - Repeats were byte-identical.
  - One control error: "original owner of this body" was joined to the
    protagonist.
  - Chapter 21 has no reference.
- **Dominant failure:** omission. The model writes the right meaning but no
  comparison row for the right candidate. Next arm: required rows for the top
  retrieved candidates.
- **Chapter bookkeeping:**
  - Dev: 3, 4, 6, 8, 10, 12, 14, 16, 17, 19, 20.
  - Unseen with a reference: 1, 2, 5, 7, 9, 11, 13, 15, 18.

## December 3 follow-up: required comparisons reverted

v7 required comparison rows for each referent's top two retrieved priors.
Over the ten dev chapters, mean F1 fell from 0.869 to 0.732. The model
answered the extra rows mostly "different", and they displaced within-chapter
comparisons, which collapsed recall. v7 also joined "Klein and Benson" to the
protagonist. It was reverted to v6 (`df296ac` and its revert).

Three consecutive arms have now failed to beat v6:
- nearby-block retrieval;
- a consolidation turn;
- required top-candidate rows.

v6 stands as the prototype's current form: held-out mean F1 0.905 on
Chapters 4, 10 and 16, with one control error.

## December 3, later: scaling decisions and window-local prior cards (v8)

Hayden delegated the open prototype decisions and set the goal: thousands of
chapters. The main error patterns are already known, so further early-book
accuracy measurement is not the priority.

- **Decisions:**
  - Passed repairs on known corpus duplicates do not count against the
    first-attempt bar.
  - No more held-out chapters are spent on Ch 1–21 F1; the unseen chapters
    are reserved for the final adoption claim.
  - The defects draft is the working list.
  - Inkling-class models are the scale target. Each production stage
    switches only after its own replay gate.
- **The first scale blocker was context.** v6 put every retrieved prior in
  the shared prefix. Chapter 20 already used 103k of the 131k-token context,
  and the prior union grows with the corpus.
- **v8 shows each window only its own candidates' cards.** Request size now
  depends on the chapter, not the corpus.
  - Peak input fell to 71k tokens and total input by 37%; wall time was
    unchanged.
  - Mean dev F1 fell from 0.869 to 0.834 with equal prior-link agreement.
    The 47 changed pairs touch 63 of 718 referents; the regressions are
    recorded as residuals.
  - Adopted because v6 cannot run past the early book.
- **Next scale step:** the closed loop (Phase 3). Priors come from the
  pipeline's own output, so compounding errors and accumulating duplicates
  become measurable.
- **Needs Hayden:** the data volume has 99 GB free (95% full). Production
  traces will need the 47 GB archive moved off this machine before a long run.

## December 4: dead-arm deletions (no behavior change on live runs)

Code reachable only through off-arms that no launch used was deleted, one
commit per candidate so each can be reverted alone. The live configuration
was the batched-windows closed-loop launch (`IDENTITY_BATCHED_WINDOWS=1`,
`COMPONENT_KIND_REVIEW=0`, `COMPONENT_REVIEW_THINK=low`) plus defaults.

- **Removed:** source-bearing replay fixtures from Git (now in the private
  `.data/replay-fixtures/`); 16 finished August replay harnesses; the
  audit-only reconsideration arms and October experiment modules; the
  legacy post-review claim-grounding gate; the working-partition identity
  rollback; extraction task splices and off-arms; the reader name union
  and lexical prose linker.
- **Flags retired:** `COMPONENT_REVIEW_OWNS_GROUNDING`, `CLAIM_GROUNDING_GATE`,
  `CLAIM_GROUNDING_BLOCK_UNRESOLVED`, `CLAIM_GROUNDING_VERIFY_REVISIONS`,
  `IDENTITY_REVIEW_COMPARISONS`, `EXTRACT_CONTRACT_SYMMETRY`,
  `EXTRACT_PERSONA_IDENTITY_CONTRACT`, `EXTRACT_RECALL_PROPOSAL_VERIFIED`,
  `EXTRACT_FAIL_CLOSED`, `READER_LEDGER_IDENTITY_ONLY`, `READER_NAME_UNION`,
  `READER_BOUND_MENTIONS_ONLY`, `READER_CANONICAL_MENTIONS`,
  `READER_REVIEWED_DESIGNATIONS`.
- **Evidence that live requests did not change:** golden captures before
  and after each step (identity windows, naming and comparison requests;
  component review on the live and default configurations; reconsideration
  feedback scenarios; every extraction task string) were byte-identical.
- **Not behavior-neutral for caches:** identity-review, component-review,
  extraction-proposal, identity-resolution and editorial article caches
  rotate, and the extraction model-version configuration hash changes. A
  fresh run regenerates them.
- **One semantic change on an unused arm:** `SEMANTIC_REVIEW_FAIL_CLOSED=0`
  no longer selects a degradable identity controller; identity review
  always fails closed.
- **Left for later:** the rest of the long-default off-arms (component-review
  legacy request variants, `SEMANTIC_REVIEW_FAIL_CLOSED=0` accept-all and
  kind keep-prior paths, `IDENTITY_OWNS_MENTIONS=0`, editorial, historian,
  coverage, publish and transport off-arms). Each touches live request
  construction or the component-kind island and needs its own golden.

## December 4, evening: what a chapter costs, and the first levers

[Token budget](./token-budget-2026-12-04.md) measured run e's chapters at
about 700 times their own length in input tokens and 45 times in output.
Component review is the largest consumer, then identity windows (on long
chapters), naming and extraction. Results so far, all on recorded run e
inputs:

- **Single-call component review** (`COMPONENT_REVIEW_SINGLE_CALL`, off by
  default). Measured on Chapter 6: 2–3× cheaper, but it accepts claims filed
  under the wrong owner, so it is not a replacement. The reasoning turn is what
  checks ownership.
- **The reviewer's own noise.** Two byte-identical Luna replays of the
  Chapter 6 review agreed on 84% of 339 candidates. The disagreements are
  marginal calls: considered against chosen, paraphrase strictness, and the
  owner of a shared fact. Agreement with one recorded run is therefore not
  pass/fail evidence for an arm. Compare against a repeated baseline and
  inspect clear errors.
- **Blind ownership routing** (a cheap "whose fact is this?" question). It was
  parked because none of its wordings routed well. The wording itself encodes
  an ownership policy for reported speech and shared facts, and the agent
  reviewer applies that policy inconsistently.
- **Edge components by ordered endpoint pair** (`COMPONENT_REVIEW_EDGE_GROUPS`,
  off by default). On Luna, Chapter 6 went from 82 to 69 reviews, and the
  decisions stayed within the noise floor. The inkling replay is queued.
- **mustCompare liveness** (`IDENTITY_MUST_COMPARE_CAP`, on by default). Run e
  reached 39 identical-text referents in one chapter, past the 16-row answer
  limit. Without the cap that forces a join or fails the chapter closed.
- **Naming chapter prefix** (`IDENTITY_NAMING_CHAPTER_PREFIX`, off by
  default). Naming took 9–37 model-minutes per chapter, almost all of it
  re-prefilled source. On Luna, Chapter 6 admissions shifted toward
  contextual (97% to 91% agreement with recorded). The inkling replay is
  queued.
- **Observations pass.** Half of its candidates are rejected in review (run e
  Chapters 3, 4, 6 and 7), mostly because an actor's action is filed under
  the prop it touches. That follows from the task's "For every registry topic,
  enumerate…" coverage instruction. Inkling extraction arms are queued for
  removing it and for adding a binding sentence. Luna is not representative
  here: it writes 36 observations where inkling writes 84.
- **Thinking-loop stops** (`COMPONENT_REVIEW_TURN_BUDGET`, on by default under
  `COMPONENT_REVIEW_THINK=low`). Every one of the 14 component-review working
  turns that reached 12,288 tokens (of 2,433 in 14 inkling sessions) was an
  exact periodic loop in the thinking channel. Each loop began within the
  first 13% of its output and cost about three minutes; legitimate turns peak
  at 3,049 tokens. Working turns now stop at 6,144. The forced final request
  never includes the stopped turn, so it is byte-identical under either
  ceiling. Detecting the repetition while streaming would save the other
  half, but it needs Ollama streaming; it is deferred.
- **Extraction budget stops are not all loops.** Of the
  `relationships_details` stops, run e's Chapter 3 output was genuinely long
  (116 of 120 items distinct), which the split-before-retry path handles. An
  earlier run's stops repeated items (39 of 120 distinct).
- **Investigated, unchanged: cross-referent exact-name routing.**
  `exactPriorsFor` also selects a prior that was retrieved only for another
  referent with the same name. That prior is then a required row whose `same`
  answer the retrieval check (3c) rejects. Restricting the selection was
  byte-identical on all 41 frozen chapters (3,602 referents; the case never
  occurs because retrieval returns exact matches), and fast-check found the
  minimal counterexample in seconds. It was reverted all the same. The routing
  is a deliberate recall feature from the validated prototype, encoded in
  tests, and the rejection leaves a repair path: a later referent that did
  retrieve the prior can join both.

## December 5, early: refactor branches

Three larger refactors were built on their own branches off
`phase3-scale-fixes`, each behind an off-by-default flag. Each pins the
default request bytes with digests from the parent commit and ships a dry-run
harness that rebuilds the recorded run e requests byte-for-byte before
measuring. None is validated against the model yet; their replays are queued
(`gpu-queue-5`).

- **`exp/review-prefix-agent`** (`COMPONENT_REVIEW_PREFIX_AGENT`). Ollama's
  inkling2 renderer declares tools before the system message. The source
  tool's schema carries each component's index bounds, so consecutive
  component reviews share a median 277 bytes (Chapter 3) of prompt: review
  gets essentially no prefix reuse today. The arm closes the system message
  with the chapter source, drops the source tool (coverage holds by layout)
  and keeps the prior tools, so a chapter's reviews share about 7.9k tokens.
  The projection, not yet measured: Chapter 3 review falls from about 42 to
  about 31 model-minutes, mostly by removing the second call. About 15 minutes
  of reasoning decode is a floor this layout cannot remove.
- **`exp/naming-batched`** (`IDENTITY_NAMING_BATCHED`). Admission and heading
  stay separate decisions, batched up to 24 objects (64k characters) per
  request on the chapter-prefix layout: 96–152 calls per chapter become 10–22.
  Estimated prompt tokens fall 28–32% with prefix reuse. Most of each packet
  is other prior objects' context, about a quarter of it database identifiers
  (follow-up register).
- **`exp/extract-code-ids`** (`EXTRACTION_CODE_IDS`). The model stops writing
  `candidateId`; code assigns IDs right after parsing. Candidate IDs are about
  11.6% of extraction output characters, roughly 1.5–2.5 decode-minutes per
  chapter. The change also removes a rare silent drop (follow-up register).
- **Fixed on phase3:** the opt-in Jev claim shadow paired unbounded components
  with bound-part reviews by position, so once a component exceeded 32
  candidates its claims got another part's evidence (`95adbf5`). Acceptance was
  never affected.

## December 5, night: where decode goes, and run f so far

- **JSON punctuation is most of the structured output.** Counted with
  inkling's own tokenizer (`tokenizer.json` from the Ollama store; totals match
  the recorded `eval_count` to within about 3 tokens per response), run e's
  extraction output (Chs 1–8, 475k tokens) is 57.9% JSON keys and punctuation.
  The tokenizer gives every quote, colon, comma and bracket its own token.
  Evidence quotes are 10.5%, model-written IDs 6.3%. Identity windows already
  use short keys and are still 59.6% keys and punctuation. Decode runs at
  about the same speed per token for JSON as for prose (68 tok/s extraction;
  50–59 for longer-context prose stages), so these tokens cost full decode
  time. In run f Chapter 3, extraction and windows spend about 31 of 105
  minutes decoding. Re-encoding the same recorded content: positional JSON
  tuples cost 64% of the tokens; a tab-separated line format 46%.
- **The runtime enforces the schema.** Ollama 0.40.19's MLX runner constrains
  `format` with xgrammar: 0 violations across 42,347 recorded extraction
  values, including 42-value enums and length limits. So a tuple layout keeps
  every enum, and a free-text line format would give that up. That is why the
  fourth branch uses tuples.
- **`exp/extract-positional`** (`EXTRACTION_POSITIONAL_OUTPUT`, default off,
  `f36fb40`). Each extraction item becomes a fixed-length tuple
  (`prefixItems` with a `title` per slot, `items:false`), decoded mechanically
  back to today's objects before the tolerant parse. Flag-off requests and
  cache keys are byte-identical to the parent commit. All 127 parseable
  recorded run e extraction outputs round-trip exactly (one other was a budget
  stop). Replay queued: Chs 3 and 6, control and positional arms, 1 repeat
  early, then 2 more.
- **Concurrent CPU work slows the GPU run.** Naming normally prefills at
  1.57–1.63 ms per input token. While three subagents installed dependencies
  and ran test suites (01:43–02:00Z), it ran at 1.77–1.87. Run f's Chapter 4
  (143 model-minutes against run e's 120) is partly this. Compare per-token
  rates, or keep the machine quiet, when timing matters.
- **Run f's `decided` window request on inkling.** Input falls about 30% per
  chapter, but there is no time gain: windows took 51.8 minutes over Chs 1–5
  against run e's 47.0. The difference is repairs, 8 against 3, and each is a
  full re-generation (Chapter 1, with no repairs, has the same output as run
  e). Every repair is the same case: one mention marked as continuing two
  published priors with the same name, two "Klein Moretti" pages among them.
  The prior corpus already holds those duplicates, and the window cannot merge
  them (each entity continues at most one prior), so the repair recurs in
  later chapters.

## December 5, morning: heading collisions as an identity router (exp/heading-collision)

- **Where run e's duplicate pages come from.** The window decides a
  description ("elder brother", "medium-built figure", "golden retriever")
  `new` with an empty `cmp`, although its own meaning names the entity
  ("Klein's elder brother, Benson."). Naming then heads the new object with
  that name. Run e's 13 duplicate-title groups by Chapter 8 (two Klein
  Moretti, two Benson, three Melissa, Roselle Gustav, Annie, Susie, the Prime
  Minister) all have this shape except one real namesake (Cabinet the
  government vs a cabinet). The reviewed-duplicate record catches about half,
  one chapter late, through a repair turn each time.
- **Router.** Equal headings after naming (`identityText` equality) select a
  pair; the window model answers same/different/uncertain; only same adds a
  cmp row and the window assembly rebuilds the partition. Pairs the windows
  already marked different are never asked. Flag
  `IDENTITY_HEADING_COLLISION_REVIEW`, default off.
- **Replay on run e (13 production pairs, 3 runs each, all unanimous).**
  - v1 showed the shared heading. Every pair came back same, and so did 6 of 7
    pairs the windows had kept apart, including a daughter's "Father" joined
    to the Moretti siblings' father with an invented reason.
  - v2 hides the heading and asks for each side's description before the
    verdict. Production pairs: 10 correct joins (Klein, Benson, Melissa x3,
    the notebook, the mirror persona, Annie, Susie, the Prime Minister), the
    second notebook prior uncertain (one entity cannot continue two priors),
    Roselle Gustav vs "the Consul of that era" now different (a miss: the
    windows' own meaning called the Consul "the title Roselle held"), and the
    specific coin joined to the copper-penny currency (doubtful by the scope
    rules, though the windows later reported the same pair as a duplicate).
  - Negatives: 22 window-different pairs sharing a word and a kind (brother
    vs Klein, Southern vs Northern Continent, one- vs five-soli notes, two
    revolver priors, district vs city, hats, lamps): 20 different, 2
    uncertain, no join. Cabinet vs cabinet stayed different. The "Father"
    pair still joins under v2; production never asks it because the windows
    marked it different.
- **Status.** Not adopted. Validation is a closed-loop run against run f:
  duplicate titles, identity F1 against the frozen labels, and repairs.

## December 5, afternoon: meaning references as a second router (exp/meaning-router, offline only)

- **Shape.** Run f wrote a window meaning that named the entity, compared
  nothing and decided the referent new: "Sir" for Zhou (f4), "The Fool" for
  Zhou (f6). Heading equality cannot see these, because naming gives each one
  its own heading.
- **Rule.** A new object is paired with another object when its member's own
  meaning contains that object's name as whole `identityText` tokens. Names
  are a name heading, prior card names and designations, and reusable
  admissions. Extraction kinds must be equal or identity/person, and no window
  row may connect the pair. HC-owned pairs are skipped, and at most 24 are
  asked per chapter. The request is the HC request without meanings. Flag
  `IDENTITY_MEANING_REFERENCE_REVIEW`, default off. No model call was made.
- **Selection on recorded runs (files only).** These counts are for the
  combined configuration, which skips HC pairs:

  | Run | Chapters | Pairs per chapter | Total | Without the HC skip |
  | --- | --- | --- | --- | --- |
  | e | 1–8 | 0, 0, 10, 9, 1, 7, 4, 2 | 33 | 42 |
  | f | 1–8 | 1, 0, 2, 16, 11, 5, 5, 8 | 48 | 56 |
  | g | 1–6 | 1, 0, 4, 14, 8, 3 | 30 | 36 |

  The cap never bound; the largest chapter had 17. HC selected 13 pairs in
  run e, 12 in run f and 7 in run g.
- **Labels from source** (111 combined pairs):
  - 24 same (3 of them reach a duplicate prior);
  - 82 different;
  - 2 policy (Zhou vs Klein, Chapter 1);
  - 3 ambiguous.

  About 22% are positives; HC's are about 85–90%. Negatives are a possessor
  or interlocutor named in the meaning (mother/Melissa, mentor/Klein), a
  container (square/streets, Feysac/Intis), a card and its deck, a chant and
  its deity, and a coin and its currency.
- **Covered:**
  - f4/e4/g4 "Sir" → Zhou;
  - f6/g6 "The Fool" → Zhou;
  - a third e3 Melissa page ("Zhou Mingrui's sister");
  - e7 Justice → Audrey;
  - f7 Hanged Man and partner → Alger;
  - Countess → Mrs. Hall;
  - The Pritz → Pritz.

  The e3 Melissa twins and e8/f8 Annie are selected only without the HC skip;
  in the combined configuration HC owns them. MR does not cover:
  - f7 Justice, which the windows compared;
  - targets whose heading is provisional;
  - pairs whose meaning names neither side (Prime Minister, the notebooks).
- **Cost estimate.** One request per chapter, about 12–15 GPU seconds and
  at most about 33. This is two to three times HC's cost per chapter, plus
  re-naming for each join.
- **Status.** Prototype only. A labeled battery and controls are in the
  ignored `.data/replay-fixtures/meaning-reference-20261206/`. The next step
  is a three-repeat replay, dev chapters first, with the combined HC+MR flags.

## December 5, evening: independent review of the meaning router (exp/meaning-router, offline only)

- **Found.** Two blockers in `b26b245`:
  - Verdicts chained. "younger sister" judged the same as Klein and as a
    Melissa page would have merged Klein and Melissa. A description judged the
    same as two pages that HC had called different would have merged those
    pages.
  - MR selected on the pre-HC partition but applied after HC.
- **Fixed.** Verdict application is now shared by both routers
  (`identity-pair-judgment.ts`). A routed entity joins one target that does
  not itself move. Several targets, a moving target, two priors, or a
  window/pair-review `different` inside the group refuses the whole group,
  with a recorded reason. Different verdicts constrain later routers. MR now
  selects on the post-HC entities and requires the HC flag, which keeps
  `identity-review.ts` and the flag-off cache keys byte-identical to `12b7091`.
- **Trade-off.** f6 "The Fool" retrieves three duplicate Zhou priors. A same
  verdict to more than one is now `several_targets` and joins nothing; before,
  the first row won. The conflict is recorded in the trace, not routed.
- **Tests.** An exhaustive property test over 3^6 verdict combinations, and
  35 mutants (the reviewer's list plus new ones), all killed.
- **Status.** Unchanged: prototype only. The preregistered three-repeat
  battery is prepared and waits for the GPU.
