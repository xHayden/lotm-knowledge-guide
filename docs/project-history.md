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

## December 5, morning: run f finishes Chapters 1–8

Run f (`ce3c0c5`, `IDENTITY_BATCHED_REQUEST=decided`, otherwise run e's flags)
finished all eight chapters at 09:24Z with no failure. Run e had stopped in
Chapter 8 on an exhausted window output budget at an 84k-token prompt and
needed a resume. Run f's largest Chapter 8 window prompt averaged 33k tokens.
Scored against the same frozen reference (`ch1-21-20261203`, not human gold)
with one script, `.data/closed-loop-runs/tools/report.sh`, which reproduces
run e's earlier hand-made score exactly:

| Chs 1–8 | run e | run f |
|---|---|---|
| cross-chapter P / R / F1 | 0.964 / 0.446 / 0.610 | 0.963 / 0.471 / 0.633 |
| same, with the reader's duplicate union | 0.961 / 0.496 / 0.655 | 0.956 / 0.530 / 0.682 |
| F1 without the protagonist (union) | 0.829 | 0.880 |
| mean within-chapter F1 | 0.699 | 0.728 |
| reference entities split / joined | 22 / 6 | 20 / 6 |
| duplicate published titles | 13 | 10 |
| model minutes, Chs 1–7 | 610.7 | 594.6 |
| model minutes, Ch 8 | 220.6 (incl. failed attempt) | 106.4 |
| window repairs | 8 | 18 |

- Precision is unchanged and recall is up. This is one closed-loop run per
  arm, so the recall gain is within run-to-run noise until repeated; the
  result is "no regression, bounded prompt, no Chapter 8 failure".
- Repairs are the cost. 13 of run f's 18 are one mention marked as continuing
  two published pages that are really one entity. The same pair repeats in
  each window of a chapter that meets it (Zhou Mingrui three times in
  Chapter 6), because a duplicate recorded by an earlier window does not reach
  the later windows' validation. Fewer duplicate pages should remove most of
  these repairs; run g tests that.
- The heading-collision selection on run f (no model call) picks 12 pairs in
  7 chapters, covering 8 of the 10 duplicate title groups: Klein Moretti,
  copper penny, Benson, the siblings' father, Zhou Mingrui, Annie, Susie and
  the Admiral. Cabinet (government vs a cabinet) is correctly left out as
  already distinguished; brass revolver is not selected.
- Next: make `decided` the default after queue 7, whose Chapter 3 window step
  still replays run e's `full` requests.

## December 5, afternoon: queue 7 replays of the refactor branches

All replays use run e's recorded Chapter 3 and 6 inputs on inkling. Every
control arm reproduced the recorded run: 339/339 component-review decisions,
56/56 extraction responses byte for byte, and naming headings 100% on both
chapters. With deterministic controls, every difference in an arm comes from
the change itself, so one repeat was enough to reject an arm. Adopting one
still needs the three-repeat battery.

| arm (branch or flag) | time | output change | verdict |
|---|---|---|---|
| component-review turn cap (`554de8e`), Ch 6 | force_final loops 7.1 / 4.6 min (run e 8.4 / 5.9) | none (339/339) | kept |
| review prefix agent, Ch 6 | 32.2 model-min against 49.9 recorded (−35%) | 46 of 339 flip: 29 reject→accept, 3 defer→accept, 14 accept→reject | open |
| code-assigned extraction IDs, Ch 6 | −10% output tokens, −9.5% decode | relationships 93 vs 133, claim recall 148 vs 108, observations 100 vs 84 | rejected |
| positional tuple extraction, Chs 3 + 6 | −19% output tokens, −13% decode (1,898 vs 2,188 s) | aliases 289 vs 140, relationships 174 vs 229, claim recall 366 vs 284; one call ran to the 16,384-token ceiling (control stopped at 5,660) | rejected |
| batched naming, Chs 6 + 3 | 9.2 / 17.7 min vs 10.3 / 20.3 (10 / 22 calls vs 96 / 168) | headings 81% / 80% equal to recorded, stable over 3 repeats | rejected |
| naming chapter prefix, Ch 6 | 10.7 min vs 10.4 | headings 71% equal to recorded | rejected |
| component-review edge groups, Ch 6 | about 46.0 model-min vs 47.5 | 3 accept→reject; 82 review requests become 69 | rejected |
| `mustCompare` cap, Ch 3 windows | — | same partition | kept |

- **A shorter output format changes what the model extracts.** Both
  extraction formats move content out of relationships and into claim recall.
  The positional saving measured on recorded content (64% of the tokens) did
  not hold, because the model writes different content in the new format, and
  more of it (1,272 candidates against 1,027). Output-format compression is
  closed for extraction. The remaining speed lever is prompt reuse.
- **Batched naming would have avoided run e's duplicate Benson and Melissa
  headings.** It headed the new "elder brother" and "sister" mentions by
  description, not by the prior's name. Elsewhere its headings lost
  qualification ("mother", "months", "notebook"), so this is not a fix.
  Heading collisions are the heading-collision router's job (run g).
- **The prefix agent is the one open arm.** The flips run both ways when
  judged by rationale. It needs two more repeats and a claim-level review of
  the flips before adoption.
- **The artifact cache spans replay sessions.** The edge-group replay finished
  in 5 minutes because 56 of its 69 reviews were served from the base replay's
  cache. Only 13 reviews called the model. Its model-time figure is the base
  cost of the reused groups plus the new calls. Read a second arm's wall time
  only after checking `cache_hit` records.
- **The cap is a no-op on Chapter 3.** Windows 1–5 had byte-identical requests
  and outputs. In windows 6–7 the cap changed which 16 earlier Klein mentions
  were listed, and every row stayed "same" with him. The identical windows
  still timed 15–20% apart between the two runs, so one run's timing is noise
  at that scale.
- Two redundant repeats were skipped: positional extraction repeats 2–3 (the
  control was byte-deterministic) and naming-prefix Chapter 3 (no time gain on
  Chapter 6, and Chapter 3's plain arm was already measured). This saved about
  4.5 GPU-hours.

## December 5, evening: observation wording, think switches, and the `decided` default

- **`decided` is now the default window request (`59c25b3`).** Run f
  (Chapters 1–8 on inkling) bounded every window prompt by its chapter
  (largest, Chapter 8: about 33k tokens) with no score regression against run
  e, whose growing `full` conversation reached 84–88k tokens and exhausted a
  Chapter 8 budget. `IDENTITY_BATCHED_REQUEST=full` restores the old request.
- **A think-level switch forces a full prefill, but almost never happens.**
  On the MLX runner an 8.4k-token prompt re-sent at the same think level took
  0.47 s to prefill; the same prompt after a `low` → `false` switch took about
  12 s. Component review switches only on `force_final`, which run f hit once
  in eight chapters, so no change is needed.
- **Observation-wording arms (rejected).** Chapters 6 and 3 were extracted on
  inkling under four observation prompts, and each set was reviewed three times
  by Luna with a fresh review cache per pass. An observation counts as accepted
  when at least two passes accept it.

  | arm | Ch 6 accepted / entities / split | Ch 3 accepted / entities / split |
  |---|---|---|
  | base (current) | 30 of 62 / 14 / 14 | 52 of 96 / 21 / 27 |
  | remove the per-topic anchor | 25 of 59 / 11 / 5 | 35 of 81 / 11 / 9 |
  | remove + ownership sentence (`bind`) | 53 of 68 / 8 / 6 | 52 of 76 / 14 / 14 |
  | ownership sentence only (`bindOnly`) | 39 of 59 / 8 / 5 | 53 of 75 / 18 / 15 |

  The ownership sentence ("an action, thought or feeling belongs to whoever
  performs it") raises acceptance by moving background knowledge onto the
  speaker: under `bind` the Sailor and Spectator potion descriptions land on
  the person explaining them, and on Chapter 3 the Churches, the Beyonders and
  the orthodox gods lose their observations. `bindOnly` still loses the
  potions. Both are rejected because they drop real topic knowledge.
- **The reviewer is unstable on base observations.** Luna's verdict changed
  between passes for 23–28% of base observations, against 8–20% under the
  arms whose owners are clearer. A single production pass therefore decides a
  quarter of the unclear-owner observations close to a coin flip. The next arm
  (`bindTopic`) keeps the ownership sentence but adds that what a speaker
  states about a topic belongs to that topic.
- Run g (run f plus `IDENTITY_HEADING_COLLISION_REVIEW=1`) started at 17:09Z.
  Its heading-collision review joined Klein Moretti with the figure in the
  mirror on Chapter 1 (correct) and the coin Zhou Mingrui takes out with the
  copper penny currency on Chapter 2 (an instance joined to its type; run f
  published two "copper penny" pages). The full score comes when run g ends.

## December 5, late evening: seven angles, reader fixes, and what is left

Hayden asked whether the system is "good as it can be", with only token fill
and model speed left. Seven agents examined it from separate angles
(identity error anatomy, reader defects, batching, hosted execution, a clean
sheet, safety, smaller models).

- **Speed on this Mac: mostly yes.** Every local lever is small: prompt
  layout 1.2–1.4×, more concurrent requests 1.05–1.13× (the GPU is already
  about 98% busy), a smaller model 1.1–1.3×. The `dflash2` inkling tag is not
  a runtime-only speedup: 232 weight tensors differ from the production
  digest. The real levers are hardware (a second identical Mac, 1.8–2×) or
  hosted inkling running each chapter's independent calls in parallel
  (11–15× wall-clock, about $240 per book at list price). The chain from one
  chapter to the next caps throughput either way.
- **Quality: no.** Scored as the reader shows it (confirmed identity claims
  plus reviewed duplicates), run f's Chapters 1–8 reach pairwise F1 0.772 and
  B³ F1 0.935. The earlier report scored raw entities (0.633) or reviewed
  duplicates alone (0.682). 81% of the missing pairs are one error: the
  protagonist split into a "Klein Moretti" page and a Zhou Mingrui / The Fool /
  Sir page, identical in runs e and f. Outside the protagonist the remaining
  errors are about ten small units. The reference itself has about eleven
  disputed units.
- **Reader code, not the model, owned most visible defects.** Fixed on
  `phase3-scale-fixes`:
  - `a2cbc30`: importance is counted per merged page (intra-page edges
    skipped), and index visibility tests the stored name rather than the
    title-cased heading, which had made every one-word provisional heading
    look like a proper noun. Re-rendering run f changed only article→hide:
    index articles 74→54 (Ch 3), 175→135 (Ch 6), 242→189 (Ch 8). The
    protagonist page went from importance 6 to first.
  - `57527dc`: ask-agent step chips show only names the reader's scope
    returned, never the model's own search strings, which can carry
    memorized later aliases. Saved chats without the new marker show bare
    verbs. Not yet checked in a signed-in session.
  - `56b5740`: a lost commit acknowledgement can no longer relabel a
    published run as failed; the three failure writes now require
    `state = 'running'`.
  - `d1e45df`: the `SEMANTIC_REVIEW_FAIL_CLOSED=0` accept-all arm is deleted
    (−248 lines). A failed review now stops after its retries.
- **Prior cards were blind (B8, confirmed).** All 1,964 frozen prior cards
  had empty designations and a null claim span. `exp/window-card-fields`
  (`826b383`, flag `IDENTITY_WINDOW_CARD_FIELDS`) copies the span and the
  designation retrieval matched; its flag-off freeze is byte-identical to the
  December 3 freeze. It does not reach the protagonist by itself: his merged
  card gains no designation, because retrieval never matched it on another
  name. Replays on Chapters 3, 4, 6 and 8 are queued.
- **HNSW recall is a latent risk, not an active one.** The historian query
  seq-scans (exact recall) even at 290 chapters (18k documents). Raising
  `ef_search` alone made the planner choose the index and lose rows; the code
  comment now records this (`066a31e`).
- **Observation subject wording S1 is rejected** on a three-pass Luna
  screen: it accepted fewer targeted observations than the additive topic
  sentence (Ch 6: 5/14/10 per pass against 20/18/17; Ch 3: 2/4/2 against
  6/6/4) and lost the Zhou Mingrui observer fix. The topic sentence goes to
  inkling confirmation.
- `report.sh` now scores what the reader shows: the reader union, B³, the
  protagonist on its own line, the split and joined units that cost the most
  pairs, and duplicate titles in the rendered index.
- Gateway spend stands at $28.02 on the ledger (stop line $34.91).

## December 6, early: metric audits, a protagonist policy, and seven agent findings

Hayden doubted the scores. Four agents audited them (scorer mechanics,
reference labels, review screens, timing and cost), four more researched how
to run the evaluation loop, and an external reviewer (Codex) critiqued the
result. The arithmetic held, as two auditors reproduced every number, but
several conclusions above were overstated. **Corrections to earlier entries:**

- **Run f vs run e is not a measured gain.** As the reader sees it, e scores
  pair F1 0.760 and f 0.772. Without e's retried Chapter 8 the raw gap is
  0.002. The December 5 morning entry already called it noise, and later
  wording that treated f as better is withdrawn.
- **The headline scores flatter both runs.** Reader B³ (0.935 for f) is
  inflated by reference singletons, which are 41% of scored mentions; without
  them it is about 0.90. One unlabelled "Sir" mention caused 24 of f's 40
  wrong pairs. Only 43% of run mentions align with the reference, and those
  are the easier ones.
- **The reference is about 4% wrong** (19–22 of 509 labels, one annotator),
  and it contradicted itself on the protagonist's former owner and on
  personas.
- **The review prefix agent's −35% (December 5 afternoon table) is −32%,**
  and its neutral verdict hid two opposite effects: all 9 speaker-lore flips
  went against it, while other flips favoured it 25 to 11. It is not adopted
  until the lore regression is understood.
- **The S1 vs topic-sentence screen counted accepts, not correct accepts.**
  In a blind label of 20 accepted claims, 7 should have been rejected. The
  topic sentence stays a candidate, not a winner.
- **Hosted inkling costs $287–315 per book,** not about $240. Uncached input
  is billed as a cache write.
- **Run g's slow Chapter 3 was battery power,** not concurrent CPU work. The
  Mac reached 1% and entered a low-power sleep. Timing comparisons now check
  the power log first.

**Hayden's protagonist policy (December 6).** The transmigrated protagonist
and the body's former owner share one page. Personas (The Fool, Justice, The
Hanged Man) join their holder's page once the story reveals them to the
reader. Scoring now applies it: the former owner's mentions are scored on the
protagonist, and only the audit's ambiguous mentions are left out. Under the
corrected reference, run f's reader pair F1 is 0.798 (e 0.760) and B³ 0.947
(e 0.932). The protagonist split into a Zhou Mingrui / The Fool page and a
Klein Moretti page remains the largest single loss.

**Evaluation process, as decided after the critique:**

- Each closed-loop flag decision is written down before its run and decided
  by inspecting every unit whose page partition changed, attributed to the
  flag's own joins or to drift. Metric deltas under about 0.03 only veto.
- `run-diff.mjs` (private tools) compares two runs on mentions aligned in
  both, in strata, with chapter-gated B³, and lists every fixed or broken
  unit. A sign test and bootstrap were dropped: one false join breaks several
  units at once, so units are not independent trials.
- Dropped as overbuilt: a 100-item gold set for Hayden, Luna as a screen,
  placebo and A/A closed loops (about 16 GPU-hours), and a new job runner.

**Agent findings, December 6 (CPU only, on database clones):**

- **Personas are never joined by the model.** The batched window mints each
  persona as a separate `identity`-kind entity; its `mustCompare` routing
  reaches only the namesake tarot card. Component review then rejects the
  persona→holder identity edges extraction did propose, reading them as the
  card. Zhou and Klein are never compared in Chapter 1. This needs a model-
  facing change. A 25-case replay battery (failures plus controls such as the
  card terms, a role vs its holder, a different man addressed as "Sir") is in
  `.data/replay-fixtures/persona-join-20261206/`, split into dev and held-out
  chapters. A live false merge also showed up: a second man addressed as
  "Sir" in Chapter 5 joined the protagonist's "Sir" entity.
- **Throughput scales linearly.** Per-chapter cost is flat across Chapters
  2–8 because every per-item input is bounded (8 candidates, 12 prior facts).
  The book projects to about 1,870 GPU-hours plus about 120 of digests and
  recaps. Prefill is 51% of model time and decode 48%. No output-identical
  lever in the repository exceeds 2%. The largest output-identical one is in
  Ollama's prefix cache (reuse only at 2,048-token checkpoints), worth 6.5–14%.
  Model-facing levers stack to about 1.5× on this Mac.
- **Spoiler safety holds on runs e and f, Chapters 1–7.** Each reader
  surface was compared with the same view computed on a copy truncated to the
  reader's chapter, and two injected gate bugs were caught. The one leak is
  in the ask agent: history written at a later chapter was replayed into
  answers after the reader moved back. It is fixed on `agent/spoiler-
  invariants` behind `READER_ASK_HISTORY_GATED`, with invariant tests, and is
  under review before merging.
- **A joined persona took its bearer's heading.** Run f's protagonist page
  read "The Fool" from Chapter 6. `fix/persona-heading` keeps the bearer's
  primary name as the heading (flag `READER_PERSONA_HEADING`); re-rendering
  runs e and f changes only those pages.
- **The 1,500-edge ranking cap** is removed (`26c1f6b`): importance and index
  visibility count every visible edge. Run e's Chapter 4 and 8 pages render
  identically.
- **Dead code:** eight default-on flags lost their off paths, along with dead
  database helpers and the August curation SQL (net −697 lines). Editorial
  requests are byte-identical. Editorial caches rotate, and so does the
  extraction provenance hash (the configuration no longer records the removed
  duplicate-skip flag), so the next ingest writes a new extraction model-version
  row. The article audit's `SUMMARY_TOO_LONG` now uses the writer's
  1,600-character cap instead of the fallback's 900.

## December 6: second dead-arm pass (`agent/cut-dead-code`)

Continues the December 4 pass on the off-arms it left for later. Only
flags with no pending A/B were cut: default on since August, never set to
`"0"` by any launch script, run receipt or `.env.local`, absent from the
docs, and outside the replay harnesses and in-flight branches.

- **Flags retired:** `EDITORIAL_RICH_SUMMARY`, `EDITORIAL_VERIFIER_BATCH`,
  `EDITORIAL_OWNED_ONLY`, `EDITORIAL_SAFE_INVERSE`,
  `EDITORIAL_PRESENTATION_OWNED_ONLY`, `SNAPSHOT_ZERO_PUBLISHED_RETRY`,
  `SNAPSHOT_PROVISIONAL_TITLE`, `PUBLISH_DUPLICATE_SKIP`.
- **Dead code removed:** unused `@lotm/db` reader helpers and the
  drizzle-zod contract schemas (with the dependency), and the August
  curation SQL, whose UUIDs no longer exist after rebuilds.
- **Evidence that requests did not change:** a mocked-transport golden of
  `generateEditorialBatch` (5-, 40- and 150-claim subjects; every planner,
  writer and verifier message, option, schema and cache key minus the
  generator-source hash) is byte-identical before and after.
- **Not behavior-neutral for caches:** editorial snapshot and article caches
  rotate, because `snapshots.ts` changed.
- **Left in place, and why:** off-arms in `extract.ts` (coverage designation
  match, relationship demotions, heading context), `historian.ts` and
  `identity-resolution.ts` (resolver card v1, historian lanes), and
  `@lotm/llm` (tool batch repair, content-final reserve, vision helpers).
  Each module's source feeds the extraction, resolver or identity-review
  cache fingerprint, so editing it rotates those caches. Several are also
  under in-flight branches or the joint gate. Batch them with the next
  change to each file.

## December 6: the reader-site menu leaves the source (`agent/site-chrome`)

Hayden's run-f reader pass at Chapter 8 showed "Discord" and "Read Comments"
as entities, with 12 facts. The EPUB is a web export, and most chapters end
with the reader site's two-link menu. Extraction saw the menu as story text.
In the run e and f joint-gate freezes, 15 of 913 Chapter 1–8 referents are
these menu items.

- **Fix:** import drops site chrome before blocks are persisted (flag
  `SOURCE_DROP_SITE_CHROME`, default on). A text is chrome when it is a list
  item in the trailing list run of at least three documents and of more than
  half of the spine. Each document drops only a trailing suffix of such items.
  The rule uses no list of strings.
- **Measured on the whole book:** exactly "Read Comments" and "Discord" are
  dropped, 1,435 blocks each (1,422 chapters and 13 side stories). Chapters
  contain no other list items, and every menu item links to the reader site's
  comments page or chat invite. No menu is mid-chapter. End-of-document notes
  follow the menu in 71 documents, and they stay. So do author's notes, which
  are paragraphs.
- **Stable IDs:** kept blocks keep their parsed IDs, order and code points;
  only the dropped IDs are missing. With `0`, the parser output matches the
  previous parser's digest exactly.
- **Effect on a fresh run:** each chapter loses two blocks and about 40–120
  characters per request that shows its tail. It also loses two referents,
  which no longer need resolver, identity, kind, claim and review work, and no
  longer compete for later chapters' candidate slots. Existing databases keep
  the rows they imported. Recorded replay fixtures (joint gate, persona-join,
  recall-copies, naming-continuation) still contain the menu blocks and
  referents, so they no longer match a fresh run's source.

## December 6: per-chapter whole-corpus scans (`agent/pipeline-perf`)

Non-model work is 1–1.4% of wall time today. Work that rescans the whole
corpus at every chapter, however, projects to 150–250 extra hours over 1,430
chapters. This pass removed two such scans mechanically and assessed three
more. No model request, candidate list or published row changed.

- **Slug projection** (`projectArtifactSlugs`). The homonym weight was a
  correlated count per (entity, chapter). The observations index covers only
  published rows, so that count scanned every observation once per entity.
  It is now one grouped count per (entity, chapter). The chapter gate moved
  into `chapterAttestationWeights`, and the spoiler property now runs that
  code instead of reading a SQL gate. Every chapter also rewrote every slug
  row. Now only rows whose slug differs are deleted or inserted.
  - *Speed:* on the 290-chapter legacy database the weight query went from
    1.0–1.2 s to 11 ms, and the whole function from about 1.1 s to 40–50 ms.
    The write went from all 3,812 rows to the changed rows only: in run f,
    42–122 rows per chapter, its new designations.
  - *Equivalence:* chapter-prefix replays of run f, Chapters 1–8, on a
    scratch copy, the former and new code each carrying its own table. Their
    (book, designation, slug) hashes were identical at every chapter. From
    run f's production table, the new code converged to the replayed
    former result in 6 deletes and 6 inserts. A property test against the
    former implementation, verbatim, starts from random prior tables. A
    mutation check killed 8 of 9 mutants. The survivor was an equivalent
    merge step, since deleted.
- **Snapshot mention schedule.** The candidate loop compiled a regex for
  every name × chapter-claim pair. It now compiles one per distinct name
  (`readerTextsMentionName`). Run f Chapter 8: 120 ms → 12 ms. Legacy
  Chapters 50–290: 165–490 ms → 4–51 ms.
  - *Equivalence:* the ordered candidate lists are hash-identical for run f
    Chapters 1–8 and legacy Chapters 50–290. A 2,000-run property test
    against the former per-pair test covers case-folding edge cases (Kelvin
    sign, long s, final sigma, dotted İ, U+0345), regex metacharacters and
    NUL. All 6 mutants were killed.
  - *Caches:* model requests and the editorial model-call cache keys are
    unchanged, because the generator closures were untouched. The snapshot
    and presentation compiler fingerprints hash `snapshots.ts`, though, so
    re-running an already-built boundary republishes from the cache instead
    of skipping.
- **Assessed, not changed** (see follow-ups, "Per-chapter work that grows
  with the corpus"):
  - *Never-snapshotted pages:* the zero-snapshot recovery set rebuilds about
    half of all pages at every chapter, almost all as no-ops: 176 of 292
    candidates at run f Chapter 8, about 60% of that chapter's page time.
    That makes it the largest remaining superlinear term. No
    snapshot-side skip can be proven equivalent.
  - *Occurrence source lists:* `reviewed_identity_occurrences` repeats the
    chapter's source list on every row (about 1.9 GB projected). The fix is
    a content-addressed source-set table, with one model-facing reader that
    must stay byte-identical.
  - *Historian probe:* it has no exact sublinear form. Its result also
    depends on scan order wherever embeddings tie (18% of run f's
    documents).

## December 6: architecture research (runtime, storage, identity, orchestration)

Four research agents looked for outside technology that could solve the
scale problems. Each read the "we don't need this" essay first and had to
name what not to adopt. They made no model calls. Measurements came from
recorded traces, the read-only run f clone, and a copied trail sample. The
private reports are in the session scratchpad. What they concluded:

- **Inference runtime.** The M4 Max (40-core GPU) already runs the levers
  people usually hope for.
  - Ollama.app 0.40.19 loads inkling's own draft head: 3.45–4.0 tokens per
    target pass, 0.77–0.81 acceptance.
  - Greedy decode stays exact across draft depths.
  - The 2,048-token prefix checkpoint is deliberate. Inkling opts into
    `AlignPrefillToSnapshots`, so a cached state is reused only where a
    cold prefill would also end a batch. No setting changes it.
  - Prefill runs at about 570–650 tok/s.
  - Runtime changes are worth only about 1.12–1.3× combined. Two are
    candidates, both needing an exactness-gated replay before use: the
    0.40.22 upgrade and upstream message-boundary restore points (an open
    PR).
  - **Do not adopt:** switching runtimes (mlx-lm, llama.cpp, LM Studio,
    oMLX), turning off prefill alignment, parallel slots, prompt-lookup
    drafting, or jump-forward decoding.
  - The large levers are request shape. Naming is 54% of prefill minutes,
    and component-review thinking is 104 of 319 decode minutes.
- **Storage.** No new service or database is needed.
  - Per-chapter trail packs (1 MiB zstd blocks plus a SQLite index) cut a
    copied session 15.4×, with 0.4 ms random reads and exact bytes. They
    are being built on `agent/trail-packs`.
  - Neither vector query uses the HNSW index. If one ever did,
    `ef_search=40` would silently return 40 of 200 rows. Dropping the
    index and adding a total order is on `agent/retrieval-order`.
  - For a reader at 1,430 chapters: render page versions when a chapter is
    published, keyed by (entity, from-chapter). Only 75–145 pages change per
    chapter. A later retraction changes earlier chapters, so a stored
    version must be re-rendered from the affected claim's chapter onward.
  - **Do not adopt:** pg_ivm, Materialize, Feldera/DBSP, Dolt, temporal-table
    extensions, DuckDB, or per-file compression of the trail.
- **Identity.** The useful work is entity-resolution and noisy-oracle
  research, not literary coreference.
  - Off-the-shelf book coreference scores 41–47 CoNLL-F1 and models no
    personas, so **do not adopt** it, even as a router.
  - Questions about a set beat pairwise questions (ComEM: 81.6 against
    64.0 F1, at about a third of the cost).
  - A conflict between same and different verdicts is a mechanical graph
    fact, but resolving it is a judgment. Run f has a real case: a "Sir" and
    Zhou judged different in Chapter 6 are joined through "The Fool".
    Under the persona policy the chain is right and the verdict is wrong,
    so neither "different wins" nor "same wins" is safe as a code rule.
  - Next design: one identity component review per chapter. It would
    replace the heading-collision and meaning-reference pair calls, show
    conflict witnesses, and add a transitivity repair turn. A second
    candidate is reveal-aware scoring.
- **Orchestration.** The pipeline is already a chapter-level durable
  workflow: one transaction per chapter, a compare-and-set cursor, and
  resume at the next chapter.
  - The loss is cache semantics. Caches key on source-file fingerprints, so
    any edit rotates them. The identity-review key includes a per-call
    random candidate-set UUID, so every restart re-asks the model for the
    whole identity review.
  - A memo keyed on the exact request bytes and the runtime identity is
    being built in shadow mode on `agent/request-memo`.
  - **Do not adopt:** DBOS, Temporal, Restate, Inngest, Hatchet, pg-boss,
    graphile-worker, or OpenTelemetry/Langfuse/Phoenix as a replacement
    for the trail.
  - FileVault means that, after a power loss, nothing resumes until someone
    logs in.

## December 6: reader reads that grew with the corpus (`agent/reader-perf`)

Three reader paths grew faster than the corpus. This pass changed only how
they are evaluated. Every rendered byte stayed the same on run f's scratch
clone: all 418 Chapter 8 and 239 Chapter 4 pages, the index, the suggestions,
31 searches (30 with a stored query embedding) and the full and focused
graphs. That held with `READER_CONNECTION_RECORD` unset and with `=0`, against
`phase3-scale-fixes` at a726b28 and at e3597d8.

- **Context regexes.** The lexical Context match ran one `~*` pattern per
  name. Postgres caches 32 compiled patterns per connection, so a page with
  more names recompiled every pattern on every row. On the 290-chapter legacy
  database, the protagonist's 35 names took 7.8 s, against 0.14 s as one
  alternation with the same rows. `readerTextMentionPatterns` now joins up
  to 32 escaped names per pattern. A new trigram GIN index on published
  `reader_text` lets the Context and nothing-to-show checks probe candidate
  claims instead of testing every claim.
- **Search.** Search loaded the full `getEntityPage` for each of up to 60
  candidates: 368 statements per query at run f Chapter 8.
  `loadReaderSearchPages` reads the heading, names and summary for all of
  them in a fixed set of statements. It still loads the whole article for a
  page with no summary (226 of 418 pages) or with tied latest snapshots
  (none here). A batched path for a page's first own fact was dropped: no
  run f page has an own fact and no summary, so neither the data nor the byte
  proof exercised it, and two of its mutants survived. The semantic lane
  still scans exactly, but it now reads the adjudication only in distance
  order until the limit is met, and fetches only the returned bodies.
- **Adjudication sort.** `claim_adjudications_claim_idx` now ends with `id`.
  The latest-adjudication probe is a backward index scan with no sort.
- **Duplicate facts.** The article compared every fact pair and re-tokenized
  both sides each time. `FactDuplicateIndex` caches token sets and compares
  a fact only with kept facts that share one of the tokens any duplicate
  must share. That is exact prefix filtering for the 0.72 overlap
  threshold.

*Speed* (warm, median of 5; ms, then statements):

| Read | Base | New |
| --- | --- | --- |
| Run f Ch8 home | 167 / 18 | 136 / 18 |
| Run f Ch8 protagonist page | 211 / 31 | 44 / 31 |
| Run f Ch8 name search | 231 / 368 | 95 / 170 |
| Legacy Ch290 home | 2,798 / 16 | 1,928 / 16 |
| Legacy Ch290 protagonist page | 8,233 / 27 | 260 / 27 |
| Legacy Ch290 name search | 7,201 / 319 | 86 / 17 |

Both databases are read-only, so these rows have no new indexes.

On a scratch copy with claims copied ×1, ×10, ×50 and ×100 (×100 median of
3), with the indexes:

| Read | Base (×1 / ×10 / ×50 / ×100) | New |
| --- | --- | --- |
| Protagonist page | 210 / 1,446 / 7,973 / 15,356 | 60 / 124 / 472 / 839 |
| Home | 253 / 821 / 4,336 / 7,119 | 105 / 344 / 300 / 520 |
| Name search | 234 / 438 / 1,386 / 3,270 | 155 / 72 / 402 / 701 |
| Full graph | 107 / 207 / 865 / 2,170 | 147 / 132 / 297 / 680 |

The graph gained from the adjudication index alone. Timings are noisy,
because another GPU run was going, so read them as orders of magnitude.
Statement counts were unchanged except search's. That count depends on how
many results lack a summary: 170 at run f Chapter 8, and 20 on the copies,
whose top results all had one.

*Tests.* Property tests check four paths against their references on random
inputs, all with invented names and wording:
- the duplicate-fact index against the pairwise test;
- `buildReaderArticle`'s kept facts against the pairwise loop, in both
  `connectionRecord` arms;
- the combined patterns against the per-name patterns, in JavaScript and in
  Postgres;
- the batched search lines against `getEntityPage`, when a database is
  reachable.

The chapter-bound guard (`chapter-bounded-reads.test.ts`) now also runs the
batched search reads. It flagged the semantic lane's join back to the body,
which was bounded only through the ranked ids, so the join now states the
chapter bound itself. All 16 mutants were killed, including three that drop a
chapter bound. The migration was applied to a fresh restore of the clone. What still grows is listed in follow-ups ("Reader reads that
still grow with the corpus").

## December 6: same-text candidates inside one review (no collapse)

An earlier analysis counted 1,002 of 2,750 component-review candidates (runs e
and f, dev Chapters 3, 4, 6 and 8) that share their exact `readerText` with
another candidate in the same review, and said their verdicts disagreed. The
proposed fix was to collapse byte-identical candidates before review. The
decision trail says no. Nothing was called and no database was written; the
private analysis is in `.data/replay-fixtures/candidate-dedup-20261206/`.

- **The count mixes two code lines.** The 1,002 reproduce exactly. 769 are in
  run e, whose `v3` code (0290449, 050da0e) lacks `CLAIM_DEDUPE_BEFORE_REVIEW`.
  Run e has 230 fully identical extra candidates. Run f (ce3c0c5, flag on)
  has none, within a review or across a chapter. The flag removed 284
  candidates in run f's dev chapters. That saved about 24 minutes, against
  137 minutes of recorded review time.
- **What is left is not duplication.** All 112 run f same-text groups (233
  candidates) differ in a field the reviewer sees. 53 differ only in
  epistemic status; the rest differ in claim kind (observation against
  structured detail) or in detail fields. The subject never differs, because
  entity components group by subject.
- **The disagreements are the reviewer's job.** In inconsistent run f groups,
  31 of 34 rejected status variants are rejected with a status reason, and 8
  of 11 kind rejections with a shape reason. In run e, fully identical copies
  in one review were never split (0 of 223 groups).
- **The variants carry knowledge.** In 35 run f groups, the only accepted and
  published variant came from `claim_recall` or `targeted_gleaning`, after the
  primary variant was rejected (26 over status, 8 over kind). Collapsing or
  suppressing those copies would lose published facts. Nothing was lost to
  duplication otherwise. 24 groups publish the same sentence twice as
  different shapes, which the publication skip keeps on purpose, and the
  article shows it once.
- **Where they come from.** 105 of the 121 extra candidates are recall or
  gleaning members beside a primary member: recall restates a primary claim
  with a changed status or shape. No group spans two extraction windows.
- **Cost.** A new collapse would save nothing on `phase3-scale-fixes`. If
  every remaining variant disappeared, review would save about 9 of 137
  minutes (6.6%), at the price of the 35 facts above.

Decisions: no collapse, no flag, no GPU battery. The review request stays as
it is. 106 of 112 groups are already adjacent, and a "same text" cue would
show the equality that selected the pair. The queued recall-copies screen
calls a lost listed copy "excused". 29 of the 38 accepted rescue variants
have that shape, so its excused losses must be checked against the rescue
list before an arm is adopted. Runs must come from the phase3 lineage, because
`v3` still reviews every exact copy.

## December 6: vector ties and the unused HNSW index (`agent/retrieval-order`)

Two findings from the architecture research were checked on run f's
read-only clone before any change. Nothing here called a model: recorded
embedding responses were served back from the decision trail.

- **Ties.** 296 of run f's 1,678 embedded non-name documents repeat another
  document's embedding exactly (575 rows in 279 groups). Every group shares
  one title and body, and 259 groups span more than one entity. The
  historian probe and the audit search ordered by distance alone, so which
  tied document passed a `LIMIT`, and which body `distinct on (entity_id)`
  kept, followed heap order. VACUUM, updates or a dump/restore can change
  that order. Of 849 recorded probes with an embedding, 746 had more than
  200 eligible documents and 157 had a tie straddling the 200-document cut.
  A total tiebreak changed the vector lane's 32 entities in 2 probes, and
  reversing it changed 6.
- **Reproduction.** On the restored clone, run f's own code (run with that
  tree's packages) reproduced 844 of 850 recorded candidate lists byte for
  byte. The other 6 swap two lexical-only cards with the same first
  chapter: the lexical name lanes order by first chapter only (new
  follow-up). Code at this branch's base reproduces 777. In 69 of its
  differences the candidate set changes because a joined component is now
  shown under a different page entity: projection drift since run f, not
  retrieval. The cards stored in `entity_resolution_decisions` match the
  recorded tool results in all 850.
- **The index.** No production query planned `search_documents_embedding_idx`
  under default settings or with sequential scans off. Forced onto it
  (sequential scans, bitmap scans and sorts off), the historian probe
  returned 4 of 32 rows, the audit search 11 of 50, and an unfiltered
  `order by embedding <=> q limit 200` control 49 of 200, because
  `hnsw.ef_search` (40) bounds the candidates before the chapter and claim
  filters. The reader lane never used it, in either its former shape or the
  `agent/reader-perf` shape. On a scratch restore, the same forced settings
  returned every row once the index was dropped. Results were byte-identical
  with and without the index: 849 probes for the historian (both flag arms)
  and the reader lane, 85 full reader searches, and all 850 candidate lists
  in both arms. Plans were unchanged (bitmap heap scan, top-N heapsort).

*Change.* `RETRIEVAL_TOTAL_ORDER` (default on, recorded in provenance as
`retrievalTotalOrder`) orders the historian probe by distance, then earliest
visible chapter, then document id, at the 200-document cut and in the
per-entity `distinct on`. Earliest chapter first is append-stable: a later
document never displaces an earlier tied one, and it matches the reader lane
and the historian's own card sort. The id makes the order total. `0`
restores the former statement exactly (equal after whitespace
normalization, with equal parameters). The audit search ends in `id` too.
The flag changed no candidate list on run f (850 of 850 equal), and costs
5.77 against 5.70 ms per probe. Migration
`20261206042142_drop_unused_embedding_hnsw` drops the index (about 2.8 GB
projected at 1,430 chapters), and the misleading "recall identical" comment
in the historian is gone. The reader's semantic lane already had this total
order. It moved unchanged into `searchReaderSemanticLane`, so the property
test can call it, after this branch was rebased onto `agent/reader-perf`.
On a fresh restore of the clone, with both December 6 migrations applied,
the rebased code returned the same bytes as before the rebase for every
probe, lane, search and candidate list above. `iterative_scan` and a larger
`ef_search` were not adopted: the exact scan needs no index, and any future
vector index needs its own recall gate.

*Tests.* A database property test inserts invented documents with forced
ties in random and reversed heap order and checks both lanes against a
reference sort. With no ties, the flag-off statement returns the same rows.
A pure test pins the statement for both flag arms, and a migration test
checks the chain, the journal, the schema and the snapshot, and applies the
drop to a recreated index in a rolled-back transaction.
Of 15 mutants, 14 were killed: six that drop, reverse or remove the
historian tiebreaks at the cut or in the dedup, a flag that defaults off,
two reader-lane mutants before the rebase and three after, an emptied drop
migration, and the index restored to the schema. One survived: dropping
`id` from only the reader lane's outer `ORDER BY`. The ordered subquery
already ends in `id`, and the planner kept that order through the join, so
the test's plans could not tell the two apart. The outer key stays, because
SQL does not promise that a subquery's order survives a join.

*Model-facing.* Yes: the probe's candidates become the resolver's and the
identity window's cards. On run f the flag changed none of them, but before
it is trusted default-on in a closed loop it needs the standing joint gate
(`.replay-joint-gate.mjs`) and a closed-loop replay, because a later run can
tie at the cut where run f did not.

## December 6: one GPU job runner (`agent/gpu-jobs`)

Experiments were queued as bash scripts in the session scratchpad
(`gpu-queue-*.sh`, `prot-queue-17`, `cr-queue-18`). They waited on each
other's pid files and on the shared `lockf -k` GPU lock, and checked power
with `pmset`.
- Waiting work could not be reordered, because `lockf` waiters are unordered.
- A running script could not be edited.
- A job could hold the lock while waiting on a newer job's pid.
- A reboot lost the queue.

The orchestration research recommended launchd, `lockf`, a job directory and
an AC check, with no new service. `scripts/gpu-jobs.mjs` (382 lines of code,
plain Node) does exactly that.

- **Shape.** JSON manifests in `.data/gpu-jobs/{queued,running,done,failed}`
  run under one runner: priority, then first in first out, with `after`
  dependencies.
  - Each job runs under `lockf -k -t 0` on the same shared lock, plus
    `caffeinate -i` and `nice`.
  - The runner never holds the lock. Every wait (battery, an externally busy
    pid, a live closed-loop or `.data/ingest.pid` ingest, the lock) happens
    before the job's `lockf` exists.
  - The CLI is `add`, `list` (with ETA hints), `status`, `bump`, `cancel` and
    `run`.
- **Durable by files.** The job wrapper writes a started marker once it holds
  the lock, and an exit marker on exit.
  - A busy lock is told apart from a job that exits 75.
  - A job that outlives its runner is adopted with its real exit code.
  - After a crash, an interrupted `idempotent` job is requeued, up to three
    times, and any other job fails with a reason.
  - `scripts/gpu-jobs.plist.example` starts `run` at login. It is not
    installed, and FileVault still blocks resuming until someone logs in.
- **One new guard.** Every replay harness re-takes the shared lock unless its
  own `*_LOCK_HELD` variable is set. Inside a job, that waits forever behind the
  job's own lock. The runner fails such a job as `self-deadlock` instead of
  hanging the queue.
- **Tests.** `pnpm test:gpu-jobs` runs 13 tests in about 9 s, using fake locks,
  fake power and fake closed-loop directories, never the real lock. They cover:
  - priority and FIFO order, and `bump`;
  - battery refusal, busy pids, closed-loop and boot-stale pid files;
  - `after` skips and `cancel`;
  - crash requeue and failure, the restart cap, and adoption;
  - an external `lockf` holder, and self-deadlock.

  A mutation pass confirmed that each guard's test fails without that guard.

The existing queue scripts and their waiters were not touched. New work should
be added as manifests.

## December 6: content-addressed identity source lists (`agent/source-sets`)

The pipeline-perf assessment found that `reviewed_identity_occurrences`
copies one chapter's source list onto every row. This branch stores each
list once. No model was called. The protected databases were only read; all
writes went to two scratch restores, both dropped afterwards.

- **The finding holds for batched runs.** On the read-only run f clone
  (Chapters 1–8): 912 rows, 8 distinct shown lists (one per chapter, 71–123
  blocks), and one inspected list, `[]`. The shown list is 10,498 of the
  average row's 11,104 bytes (94.5%). The table is 11.0 MB, 10.2 MB of it
  TOAST. The legacy per-referent database (Chapters 1–20, 1,251 rows) differs:
  627 distinct shown and 1,206 distinct inspected lists. Sharing saves little
  there (7.0 MB became 6.1 MB). The redundancy comes from the batched windows,
  which give every occurrence the whole chapter.
- **Design.** `reviewed_identity_source_sets (book_id, sources_hash, sources
  jsonb)` is keyed by book and SHA-256 of the stored jsonb's text, and a CHECK
  enforces that hash. Occurrence rows gain two hash columns with composite
  foreign keys, and a CHECK allows exactly one form per list. The lists stay
  jsonb, not the writer's text: the model has always seen jsonb's key order
  (`textHash`, `sourceBlockId`, `sourceBlockDatabaseId`), so text "as
  written" would have changed the tool bytes. Publication stores the
  chapter's distinct lists in one statement. One column selection with two
  left joins serves the context loader, the distinction loader and the
  database inspector. `IDENTITY_SOURCE_SETS=0` writes per-row copies.
- **Byte identity.** The production loaders and the inspector were run for
  every entity and stored distinction pair at every boundary: old code on old
  storage, then new code on migrated storage. All 7,926 run f calls and all
  21,970 legacy calls were byte-identical, and stayed so with half the legacy
  rows converted back to copies. The trail holds 2,124 recorded
  `inspect_prior_target` comparison results (3,424 origin/latest records) and
  27 reconsideration results (62 distinction rows shown whole). All rebuilt
  byte for byte from both storage forms. They come from the legacy database;
  batched windows never call the tool.
- **Migration.** Run f's 912 rows take about 100 ms of statements (backfill
  insert 44 ms, update 51 ms) and 129 ms through the migrator. The legacy 1,251
  rows take 602 ms. The backfill only touches rows that still hold a copy, so
  it can be re-run after `0`-arm writes. After the rebase onto the
  retrieval-order merge, the migration is idx 40
  (`20261206052302_reviewed_identity_source_sets`), after the HNSW drop. On a
  fresh restore with all migrations applied, its statements took 111–138 ms
  under the running GPU job. Both byte proofs still matched code at 54f85c8.
- **Space (run f scratch).** The table was 11.47 MB. After the migration the
  cleared copies are dead TOAST. Plain VACUUM brought it to 5.24 MB, and
  VACUUM FULL to 0.88 MB, plus 0.16 MB for the 9 set rows. The average row
  went from 11,104 to 731 bytes. At 1,430 chapters that is roughly 130 MB
  instead of 1.9 GB.
- **Tests.** The opt-in `identity-source-sets.test.ts`
  (`IDENTITY_SOURCE_SETS_DATABASE_URL`, rolled back) covers four things: the
  writer–reader round trip, the real tool executor's result in both forms,
  the migration backfill run on `0`-arm rows, and the constraints. All 9
  mutants were killed. The existing legacy-copy DB tests also pass on the
  migrated scratch.
- **Costs and risks.** `identity-context-data.ts` is fingerprinted into the
  extraction model configuration, so one new model version is recorded even
  though no request bytes change. A process running older code against a
  migrated database would read null lists, so migrate only between runs.
  Reverting the code needs the reverse statement in the pipeline map first.
  `lotm_identity_context_scratch_20260925_sol1` is at migration 36, so its
  opt-in tests need `db:migrate` before they can run.

## December 6: per-chapter trail packs (`agent/trail-packs`)

The private decision trail stored every object as its own file. Run f's first
session (Chapters 1–8) held 54,220 files: 284 MB of content in 479 MB of disk.
At that rate a full book needs 71–80 GB and about 9 million files. This change
seals each committed chapter's trail objects into one SQLite pack of zstd
blocks. Exact bytes stay recoverable. See
[sealed packs](./decision-trail.md#sealed-packs) for the format and commands.

- **One reader.** `openTrailStore` in `@lotm/llm/trail-store` now serves export,
  verify, request reconstruction, the training inventory, identity replay,
  the spend ledger and the `.replay-component-*` scripts. It reads loose files
  first and packed bytes only after their SHA-256 matches the index.
  `readTrailBlob` follows the model-call memo's `readAuditBlob` contract, so
  the memo can read sealed blobs.
- **One packer.** The packer writes, fsyncs, renames and registers the pack,
  then re-reads every object through the catalog with a fresh reader. Only
  when every SHA-256 matches the loose file are loose files removed. It packs
  its own session in process, or another session only after a recorded writer
  has exited. A session without that record needs a matching pid file; when
  the state is unknown it refuses.
- **Automatic seal.** `complete`, `baseline` and `ingest` seal after each
  committed chapter (`TRAIL_PACK=0` keeps loose files). The seal is awaited
  and fail-soft. A background seal was considered and rejected: it would
  have saved 0.1–0.3% of chapter time, but it would block the event loop
  during live model streams.

*Real-data check on a scratch copy* of session `c83f3ff1`. The live trail was
not packed. The copy shrank to 10 files: 34.7 MB of content, 38.2 MB
allocated (12.6 times smaller). Per-chapter CLI seals took 5–23 s, mostly
unlinking files. `--unpack` restored all 54,220 files in 6.0 minutes (11.4
minutes before restores ran 32 at a time), with paths, sizes, modes,
millisecond mtimes and digests identical to the original. Chapter 6 exports
from the loose and the packed copy gave byte-identical `--verify` output,
identical `--request` reconstructions, byte-identical training inventories,
and identical blob sets and manifests apart from `createdAt`. The copy was
deleted afterwards.

*Tests* (invented content). A fast-check round trip; an object larger than a
block; loose-versus-packed equivalence through export, verify and
reconstruction; refusals for a live, foreign or legacy session; interruption
at each of the eight pack steps and four unpack steps; a real SIGKILL at three
steps; a blob shared across sessions; catalog loss and `--reindex`; the
in-process seal with `TRAIL_PACK=0`; and the memo blob seam. Two mutants of the
verify-before-delete line were killed: skipping the check, and comparing the
pack with itself.

*Open.* The projection is 5.6–6.4 GB for 1,430 chapters, above the 5 GB goal.
The remaining lever is offline recompression of finished packs, which is not
built. `node:sqlite` is still experimental; packs stay readable with the
`sqlite3` and `zstd` tools. Private tools under `.data/` that open `blobs/` or
`sessions/` directly must move to the accessor before they read a packed
session.

*Review fixes, same day.* An independent review found two ways to lose a
shared blob's only copy. Locks were per session, but blob dedupe and pack
retirement act on the whole archive. In one race, a pack of session B removed
the loose copy that session A's unverified pack still relied on, and A's
failed verification then retired that pack. In the other, a pack removed a
shared blob between an unpack's verification and its retirement of the pack
holding it. Pack, unpack, reindex and the seal now share one archive lock, an
OS lock that the kernel frees when its holder dies, so there is no stale-lock
takeover to race. The seal skips when the lock is busy. A failed verification
now retires its pack only while every object is still loose. A lost catalog
used to be recreated empty, so other sessions' packs vanished from listings
without an error. Now every operation reconciles the catalog with all pack
files first, and readers probe packs the catalog does not list. Regression
tests for both races and both catalog cases fail at `c6a7f97` and pass now.
With the lock disabled, the two race tests fail again: one loses the blob, the
other is no longer refused. `engines` now requires Node 22.15, the first release
with zstd in `node:zlib`. Memo response blobs are trail `response.raw` blobs,
so `readAuditBlob` must delegate to `readTrailBlob` before or with the memo
merge.

*Re-review fixes (`agent/trail-packs-2`).* The automatic seal became opt-in
(`TRAIL_PACK=1`) first, because packing one session removes loose copies of
blobs that loose sessions share. Two reader faults were fixed. First, one
unreadable pack anywhere made every miss throw `TRAIL_PACK_UNREADABLE`, and
exports look up a partial response for nearly every request, so `--list` and
every export stopped. Session paths are now probed only in their own
session's packs. Blob misses stay archive-wide, because a shared blob can live
in any session's pack. `--list` and export report a session that cannot be
read (`session_unreadable:<id>`, coverage incomplete) and keep the rest.
Second, a catalog writer killed mid-transaction left a hot journal. A
read-only reader cannot roll that back, so readers threw a raw SQLite error
and `readTrailBlob` missed packed blobs. Readers now bypass a catalog that
will not open and probe the pack files. Both regression tests fail on
`e0fef57` and pass now, and each fails again when its fix is removed. A probe
also showed that `--unpack` does not restore blobs a session shares with an
earlier-sealed session's pack, so unpacking is not a complete escape hatch for
tools that read loose files. The live archive was measured read-only for the
default-on decision; see the
[follow-up](./follow-ups.md#decision-trail-packs-december-6).

## December 6: loose sessions stay loose-readable (`agent/trail-packs-3`)

Packing one session removed the loose copy of every blob it held, including
blobs that sessions still loose share with it. Tools at older commits and
private scripts read `blobs/` directly, so a pack of run f broke reads of run
e. Now a pack removes a loose blob only while no loose file of any session
references it. See
[loose sessions stay loose-readable](./decision-trail.md#loose-sessions-stay-loose-readable).

- **A derived index.** `packs/loose-refs.sqlite` lists the blobs that each
  loose record and manifest links: the payload, a response's raw body, and
  code files. Each record file is read once, by name. A session folder whose
  inode, size and nanosecond mtime match its last complete scan is skipped.
  The refresh runs only inside pack and seal, under the archive lock, so the
  writer is unchanged. It commits every 500 files and takes a budget. The
  in-process seal gets 30 s, and is skipped (`TRAIL_INDEX_INCOMPLETE`) until a
  cold index is complete. The CLI is unbounded, and `--index` builds the index
  ahead of a run.
- **Writers take no lock.** A unit's session files are removed first, then its
  blobs, so no loose file ever points at a removed blob. Removed blobs are
  recorded as pending. After a one-second pause the pack refreshes the index
  and writes back any blob that a new loose record references, from the pack,
  with its recorded mode and mtime. The next pack settles an interrupted
  pack's pending blobs.
- **A complete unpack.** `--unpack` also makes loose every blob that the
  session's loose files reference and another session's pack holds
  (`sharedRestored`). It reports any that no pack holds (`missingBlobs`).

*Tests* (invented content). Two sessions share a request payload, a response
raw body and a code file. After one is packed, an old-style reader (plain file
reads) still reads the other completely. Later packs see a session created
after the index was built and a record added to a scanned one. A lockless
writer that records a reference to a blob just removed gets it written back
with its mtime. An interruption between the two removal steps leaves no loose
record pointing at a removed blob. `--unpack` restores a blob held by another
session's pack. A bounded cold build resumes without rereading any record. The
in-process seal is skipped and then catches up. The index returns the pages of
packed sessions to the filesystem.

*Mutations.* Thirteen mutants, one per guard, are each killed by at least one
test. They switch off the reference filter, response raw links and manifest
code links; ignore the session signature; never refresh after the first build;
skip the re-check; remove blobs before session files; skip settling leftover
pending blobs; unpack without restoring shared blobs; ignore the seal budget;
discard partial progress; count kept blobs per unit instead of at the end; and
drop the index vacuum (two mutants). Two mutants were first written as no-ops
and survived. One was `[] && x`, which returns `x`. The other swapped the
removals on the same side of the interruption point. Rewritten faithfully,
both are killed.

*A lock fix.* The archive lock's SQLite connection was reachable only through
the holding operation's suspended async chain. A holder parked on a promise
that nothing resolves (the S1 test's hook) became garbage, and a collection
closed the connection and freed the lock. The code dates from `agent/trail-packs`;
the index refresh's extra allocation made S1 fail under parallel test load.
Locks are now held in a module-level set until released. S1 forces a
collection in the holder before reporting ready, and fails every time without
the set.

*Measured on a copy* of run f's session `c83f3ff1`, run e's `97de405f` and
`49f1242d` (132,613 files, 887 MiB). The live trail was not touched. Packing
run f under the earlier rule freed 410 MiB. A plain-file reader then failed on
4,289 paths of `97de405f` and 1,349 of `49f1242d`. Under this rule the pack
freed 352 MiB and both sessions read completely. The 58 MiB difference is
5,048 shared blobs kept loose (48 MiB) and a 10 MB index. The cold index build
read 61,397 files in 10–15 s. With all three sessions packed, both rules leave
the same 65.4 MiB of packs, and the index is 28 KB. The copies were deleted.

*Open.* Packing stays opt-in. Flipping the default needs `--index` run on the
archive first and the separate `v3` trail-store decision; see the
[follow-up](./follow-ups.md#decision-trail-packs-december-6).

## December 6: a request-bytes model-call memo, in shadow (`agent/request-memo`)

A killed chapter re-asks the model for work it already finished. The stage
caches do not help reliably. They over-key: a comment edit in a fingerprinted
module makes them cold. They also under-key: the Ollama tag instead of its
weights digest, and no tool definitions or tool results. The identity-review
key also includes a candidate-set ID minted per Historian call.

- **Design:** `@lotm/llm/memo` keys each request on SHA-256 over the endpoint,
  the runtime identity (Ollama version, weights digest and output-affecting
  server settings; the Gateway provider) and the exact body. Only ingestion
  opens a memo scope: one namespace per database incarnation and book row,
  one file per chapter, and per-process slots for repeated identical requests.
  A process never receives its own answers, so only a resume in the same
  lineage re-walks them. Only responses that the controller accepted are
  stored. Response bytes reuse the trail's blob store behind
  `ModelCallMemoStore`. See the
  [pipeline map](./pipeline.md#model-call-memo-staged-rollout).
- **Staged rollout:** `MODEL_CALL_MEMO` defaults to `shadow`, which observes
  without serving. `1` serves and `0` is off. The default flips only after the
  GPU A/A kill test passes. That test is written down but not run, because a
  timed GPU run was in progress.

Offline evaluation used the recorded trail, with no model calls. Historical
records lack runtime identity, so these keys reduce to endpoint and body.

- **Resumes:**
  - In run e's Chapter 8 resume (97de405f → e9e9866d), the resume re-sent 141 of
    the killed chapter's 157 requests byte-for-byte. All were Historian
    candidate embeddings, and all 141 answers were identical. The rest were
    failed window attempts whose bytes 050da0e changed (0 of 9 matched).
  - In the December Chapter 2 resume (d7ca0f24 → 7d88fb09), there were 109
    lineage hits, all with identical answers: 103 embeddings and 6 identity
    windows. Component review matched only 2 of 86 requests, because the old
    cache had already served 30 component reviews and 136 naming answers from
    the killed session.
  - Masking UUIDs and timestamps found no further matches in any resume.
- **Same bytes gave the same local answer; the Gateway differed** (corrected
  December 6, see below):
  - Across lineages, local component review gave the same answer on all 114
    (run e) and all 16 (run f) byte-identical requests: content, thinking,
    tool-call names and arguments, and finish reason. Each pair also had the
    same prompt-cache state. A first count of 57 of 114 and 8 of 16 compared
    whole messages, and every mismatch was a tool call that differed only in
    the random `id` Ollama gives each call.
  - In two September Gateway resumes, the memo would have served 1 and 3
    identity reviews from byte-identical requests. Two of those live calls
    returned an HTTP quota error, not an answer. The other 2, and the retry
    after the second error, all chose a different tool argument or tool than
    the recorded answer.
  - Serving a recorded Gateway answer is therefore a choice to keep the killed
    run's decision, not a reproduction.
- **Repeats within a session:** run e had 4,136 requests and 4,135 distinct
  keys (1 entity-digest repeat with an identical answer). Run f had 3,916 of
  3,916 distinct, and run g (live, read only) 3,060 of 3,060. Slots almost never
  matter.
- **Old caches:**
  - They served 263, 324 and 315 hits in runs e, f and g. Of these, 253, 318
    and 308 crossed lineages, all identity naming and editorial; the rest
    came from the same session.
  - The memo would serve none of those cross-lineage hits. Their bodies carry
    row or plan IDs that the rebuild re-minted.
  - The same-session hits are editorial requests that repeat in a later
    chapter, which a per-chapter memo does not serve.
  - A global memo would have matched 921 requests in run f (849 embeddings, 54
    extraction calls with identical answers) and 712 in run g.
- **Volatile values:**
  - No body contains an ISO timestamp, an ingestion run ID, or a candidate-set
    or invocation ID.
  - UUIDs are database row IDs, about 71,000 each of `recordId` and
    `sourceBlockDatabaseId`. They are stable within one database and re-minted
    by rebuilds.
  - Plan-minted IDs appear only in editorial planner and writer requests:
    367, 460 and 330 requests in runs e, f and g. Every one came after the
    publication commit, so they are stable on resume. September code had 238
    before commit.
- **Size:** request bodies have a median of about 9 KB and a maximum of 260 KB.
  Responses have a median of 0.5–0.7 KB, a maximum of 408 KB, and total about
  41 MB per 8 chapters, already in the trail. An index line is about 320 bytes
  per accepted call.

Tests cover key properties (fast-check), framing, runtime identity,
namespaces, the store, resume, isolation, failure-never-stored, and shadow
byte-identity against no memo, for Ollama, Gateway, agent and embedding paths.
All 32 mutations of the key, runtime, namespace, scope, slot, mode, commit,
blob and usage lines were killed. The first pass left three survivors. One
showed a real defect: after a kill mid-append, the next process's first
index line fused with the torn fragment and was lost. Appends now start on a
fresh line.

An independent review found no blocker for shadow mode. Its fixes, on the same
branch:

- **Probe cost:** the runtime probe runs once per process and Ollama base URL.
  Only requests that arrive during the first probe wait, for at most 3 s. A
  failed probe is cached and retried in the background after 60 s. A model
  transport failure starts a background re-probe, and requests bypass the
  memo until it finishes.
- **Settings:** output-affecting settings are read from the environment of
  the process that is listening on the Ollama port. `OLLAMA_RUNTIME_SETTINGS`
  is used only for servers this machine cannot observe. When the settings are
  unknown, the key records that, and `MODEL_CALL_MEMO=1` never serves those
  hits.
- **Chapter failure:** a chapter that fails for a reason other than a model
  transport failure appends an invalidation line to its memo scopes, so a
  relaunch samples the model again. After a timeout, dropped connection or
  kill, the accepted answers stay servable.
- **Accounting:** served responses are marked in the trail. The spend ledger
  and the training inventory exclude them.
- **Restore in place:** `pg_restore --clean` keeps the database OID and book
  ID, so it keeps the namespace. A/B arms need separate databases or a new
  `MODEL_CALL_MEMO_RUNTIME_SALT`.

A second mutation pass killed all 58 mutations. They covered the probe,
settings, invalidation, transport classification, answer comparison,
accounting and the ingest wiring, as well as the original lines.

A second review found the memo safe to merge in shadow mode. Before the `=1`
A/A test, it asked for these fixes:

- **Runtime freshness:** the runtime identity was read once per process, so a
  server restarted with other settings between chapters kept the old key. Each
  chapter scope now reads it afresh. A reading taken before a later transport
  failure is discarded and taken again, and only one probe runs at a time. A
  restart in the middle of a chapter, with no request failing across it, is
  still seen only at the next chapter.
- **Listeners:** a tunnel or proxy listening on the Ollama port no longer
  counts as a server whose settings are known.
- **Barriers:** a failed chapter that keyed no request now still bars what an
  earlier process recorded for it.
- **Supervisor:** a relaunch after a stuck attempt gets a new runtime salt, so
  it samples the stuck chapter again.

The tests now cover the reviewer's repros, the served flag in the trail, the
single-flight probe, the transport classifier under a wrapped schema failure,
and the ingest call site, which is checked structurally because it needs a
database.

After `agent/trail-packs` merged, `readAuditBlob` returns
`readTrailBlob(hash, directory)`. A memo test now serves an answer whose
response blob exists only inside a sealed pack, and it fails with the former
loose-only reader.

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

## December 6: closed-loop run g and the heading-collision default

- **Run.** Run g repeated run f's configuration (batched windows, `decided`
  requests, `COMPONENT_KIND_REVIEW=0`) with `IDENTITY_HEADING_COLLISION_REVIEW=1`
  (code `12b7091`). It covered Chapters 1-8.
- **Decision rule.** It was written while the run was in Chapter 4 and amended
  twice before any score existed. It sits in the session scratchpad, and its
  substance is recorded here.
- **Router joins.** 9 in all: 8 correct and 1 doubtful (a coin joined into the
  copper-penny currency, Ch2, an UNSEEN chapter). None merged two distinct
  entities, no join chained through another, and no join crossed a
  `different` judgment.
  - Joins visible in the reader: the two deity chant phrases with their
    deities (Ch5), and the maidservant with Annie (Ch8). Each removed a
    duplicate page that run f had published.
- **Scores against run f.**
  - Reader B³ without reference singletons: 0.900 → 0.911. On the corrected
    reference it rose by 0.018. Both are inside noise, so the result shows no
    harm and no proven gain.
  - Duplicate index titles at Ch8: 7 → 1.
  - Wrong pairs, excluding the protagonist: 16 → 28 on the raw reference. 8 of
    the extra pairs are Alger joined with The Hanged Man, which is correct
    under the Dec 6 persona policy, and the corrected reference counts it as
    fixed.
- **Changes not caused by the router** (window drift, logged only).
  - Fixed: Audrey/Justice, Alger/The Hanged Man, the crimson moon.
  - Broken: Pritz Harbor + Oak Island, the tarot cards + Tarot or tarot
    divination merges, and a truncated "Lettuce and Meat’" heading.
- **Cost.** Router calls took 0.09% of model time, or 1.01% including the
  re-naming of joined components.
- **Adopted.** The review is now on by default in the batched arm whenever
  `COMPONENT_KIND_REVIEW=0`. `0` restores the former partition. An explicit
  `1` beside the kind review is a configuration error.
  - The merge carries the meaning-router branch's shared apply step, so pair
    verdicts never chain and `different` verdicts block joins.
  - Run g had no chains and no `different` verdicts, so this step would have
    applied the same 9 joins. HC requests are byte-identical to run g's.
  - The meaning-reference review stays default off until its battery runs.
- **Out of the router's reach (follow-ups).**
  - An address entity, "Sir", was headed "Zhou Mingrui" in Ch6 and took
    Ch7's Zhou Mingrui mentions. The router never pairs two components that
    both continue earlier entities. Run f had the same defect.
  - Run g reached `reader_ready` for Ch8, then exited 1 in postgres.js
    teardown (`Cannot read properties of null (reading 'write')`).

## December 6: the vector probe at full-book scale (`agent/vector-scale`)

The historian's exact vector probe was timed against corpus size, projected to
1,430 chapters, and made cheaper without changing a row. No model was called:
the 849 probe embeddings of run f (one of its 850 embedding calls failed) were
read from the decision trail. Corpora were run f's read-only clone, a scratch
copy of the 290-chapter legacy database (`lotm_legacy_controller_20260925_sol1`;
the live `postgres` database now holds 20 chapters), and a synthetic tiling of
the legacy rows to 306,390 eligible documents, each copy's vector rotated so
that the copies do not tie. Timings are warm wall times on a busy machine (a
GPU run and other agents shared it), so absolute values varied by up to 1.8×
between repeats; ratios within one run were stable.

| Corpus | Chapters | Eligible documents | ms per probe (production statement) |
|---|---|---|---|
| run f | 1 / 3 / 5 / 6 | 134 / 653 / 1,180 / 1,316 | 1.7 / 4.2 / 7.0 / 7.7 |
| legacy | 50 / 100 / 150 / 250 / 290 | 2,702 / 5,129 / 7,618 / 12,768 / 14,590 | 16 / 30 / 52 / 94 / 103–133 |
| synthetic | — | 36,590 / 72,950 / 145,900 / 306,390 | 254 / 514–546 / 1,057–1,168 / 1,937–3,499 |

The cost is linear, about 6.4–7 µs per eligible document. Run f made 121
probes per chapter on average (75–178), every text distinct within its
chapter. At run f's density (210 eligible documents per chapter, about
300,000 at Chapter 1,430), the last chapter's probes would take about 4 min,
5.6% of its 70 min of model time, and the whole book about 48 h, 2.9%. At the
legacy density (50 per chapter) it is about 11 h, 0.7%.

*Where the time went* (306,390 documents, one process): the distance's
detoast about 740 ms, the adjudication subquery about 395 ms, the distance
arithmetic about 125 ms and the filters about 57 ms. The statement also
computed each distance twice, because its select list and ORDER BY bind the
query vector as separate parameters; that cost about 0.6 s more. The
correlated subquery kept the scan out of a parallel plan.

*Options.*
- *HNSW, `hnsw.iterative_scan = strict_order`* (pgvector 0.8.0), on the real
  14,590 documents with all 849 probes: candidate lists differed from the
  exact scan in 762 probes at `ef_search` 40, 408 at 200 and 24 at 1,000, and
  the index gives no per-query certificate. Rejected.
- *Sign-bit prefilter, exact re-rank* (offline, same data): to contain the
  exact 200-document window the prefilter had to keep a median of 1,626
  documents and up to 5,987 (41% of the corpus), with no bound. Rejected.
- *halfvec prefilter, exact re-rank*: the worst rounding error on the same
  data was 5.5e-5, so a certified margin of 2e-3 leaves 223–252 documents to
  re-rank. It would be exact, but it needs a second column, a storage change
  and bound arithmetic, and it still scans every row. Not built.
- *Inline embedding storage* (`SET STORAGE MAIN`): on 92,005 copied rows the
  scan took 110 ms instead of 204–217 ms in one process, with identical rows,
  but the heap grew from 40 MB to 719 MB and existing rows need a rewrite.
  Not adopted (follow-up).
- *Partitioning by chapter*: no gain, because production's bound covers every
  published document.
- *Deduplicating probe texts*: no gain; the historian's result cache already
  does it, and no chapter repeated a text.
- *Rank first, then test adjudication on a certified prefix*: adopted.

*Change.* `SEMANTIC_PROBE_RANK_FIRST` (default on, effective with
`RETRIEVAL_TOTAL_ORDER`) ranks the eligible documents by the total order
without the adjudication test, computing each distance once, keeps the
nearest 400 and tests only those. If at least 200 of them survive, or fewer
than 400 are eligible, they are provably the exact statement's 200 documents;
otherwise the exact statement runs. Without the correlated subquery Postgres
plans a parallel scan (two workers by default). `0` runs only the exact
statement, which is unchanged. The flag changes no row, so it is not in
publication provenance.

| Corpus | Probes | Exact ms | Rank-first ms | Speedup | Different lists | Fallbacks |
|---|---|---|---|---|---|---|
| run f, each probe at its own chapter | 849 | 4.93 | 2.73 | 1.8× | 0 | 0 |
| legacy, Chapter 290 | 849 | 132.8 | 42.3 | 3.1× | 0 | 0 |
| synthetic, 72,950 documents | 20 | 546 | 117 | 4.7× | 0 | 0 |
| synthetic, 145,900 documents | 20 | 1,168 | 214 | 5.5× | 0 | 0 |
| synthetic, 306,390 documents | 20 | 2,460–3,499 | 435–763 | 4.6–5.7× | 0 | 0 |

The two 306,390-document rows were separate runs under different load; the
first used an equivalent scratch form of the statement. In one process the
rewrite is 2.2× faster there (906 against 1,974 ms); the planner's two
workers give the rest, and four workers gave 312 ms. No corpus had a
retracted claim, so no probe fell back. Scaling the baseline projection by
the measured ratios, a probe at Chapter 1,430 takes about 0.35–0.45 s at run
f's density: about 1.0–1.3% of the last chapter's model time, and 8.5–10.5 h
(0.5–0.6%) over the book.

*Tests.* The live-pgvector property test now checks the rank-first and exact
statements against the reference total order, including a new generated
corpus of 380–470 documents with heavy ties across both cuts, documents past
the scope chapter, and claims retracted or retracted and republished at
rates around one half. A deterministic case retracts the nearest 200, 201
and all 450 documents: one statement, then a fallback, then a fallback that
returns nothing. Pure tests pin both statements, the fallback and both flags.
All 11 mutants were killed, among them an always-true certificate, no
over-fetch, `<=` at the prefix test, a one-short survivor count, an empty
fallback, a missing adjudication test, missing tiebreaks at the prefix, the
window and the dedup, and a flag that defaults off. The window-tiebreak
mutant survived the database tests, because the sorted CTE fed Postgres's
top-N heap in order, and is killed by the statement test.

*Model-facing.* No. The probe's rows are the only input the change touches,
and they are equal by construction and on every recorded probe above, so
candidate lists and model requests are unchanged.

*Also found.* The reader's semantic lane already tests adjudication after
ranking, but it sorts every eligible document: about 1 s per search at
306,390 documents (50 ms at 14,590). The existing "shows the hole" database
test depends on heap placement and failed once on a test database full of
dead tuples from interrupted runs; it passed again after `VACUUM FULL`.

## December 6: the page policy in the window prompt (exp/page-policy, not adopted)

- **Policy.** Hayden decided on Dec 6:
  - the transmigrated protagonist and the body's former owner share one page;
  - a persona joins its holder's page once the story discloses the holder.
- **First attempt.** Routing the pairs into forced comparison rows
  (`IDENTITY_PRIOR_CROSS_NAMES`) gave `different` in 18 of 18 runs. The
  policy was not in what the model saw.
- **Arm.** `IDENTITY_PAGE_POLICY` stated entry rules in the batched window
  prompt, and from v2 also in the arm's repair text, with the default bytes
  pinned. There were three wordings (v1–v3) on `exp/page-policy`, screened on
  Luna (within-model, against a Luna baseline) under a preregistered rule.
- **Result.** None passed. The best wording, v2, joined 1 of 4 target pairs
  3/3. Persona/holder pairs (Fool/Klein, Alger/The Hanged Man) did not join
  under v1 or v2, and Alger/The Hanged Man never joined under any wording.
  Across the arms, no control pair joined: the persona before disclosure, the
  twins, a shared office, object versus kind.
  - The model's descriptions state the relationship ("The Fool, held by …").
    It then writes `uncertain` against the second prior and leaves the pair
    out of `priorDuplicates`.
  - v3 also joined pairs no control covered, across a recorded distinction.
- **Reading.** A persona is literally not the same entity as its holder, and
  the window's join path for two priors (`priorDuplicates`) is the
  bottleneck. A fourth wording is unlikely to help. The next lever is the
  claims layer: the reader already unions pages joined by confirmed
  identity-predicate claims. That is being investigated (`exp/page-claims`).
- **Cost.** $0.47 of Gateway calls (315). No GPU. Battery and results are in
  ignored `.data/replay-fixtures/page-policy-20261206/`.

## December 6: the component-review topic sentence on inkling (not adopted)

- **Arm.** `COMPONENT_REVIEW_TOPIC_SUBJECT=1` (`822fb5b`, experimental) adds
  one sentence to the claim review: what a speaker states about a topic
  belongs to that topic. It passed a three-pass Luna screen, so it went to
  local confirmation. That ran on inkling, replaying run e's Chapters 3 and 6
  component review.
- **Changed decisions.** 72 of 742: Ch6 37 of 339, Ch3 35 of 403. Every one
  was judged from the source:
  - fixed 14;
  - broken 28;
  - neutral 25;
  - unclear 5.
- **Unique real knowledge lost.** Seven broken rows carried facts that no
  other accepted candidate holds:
  - the Blasphemy Slate's only Ch6 fact;
  - the definition of core characteristics;
  - the clandestine route to becoming a Beyonder;
  - the church conflict that school neutrality avoids;
  - three minor school facts.
- **New false accepts.**
  - Scenery filed on a character pair's page.
  - A spoken line attributed to the wrong speaker.
- **The target class was not rescued.** On Ch6, 6 targeted rows were rescued
  (2 correct, 1 acceptable, 3 misattributed) and 5 were lost, 4 of them
  unique. On Ch3 no targeted row changed.
- **Failure pattern.** The sentence makes the reviewer find a narrower
  "topic" inside each statement, such as "the essence of potions" or "the
  schools", and then reject the fact because the owner is not that topic.
  Those narrower topics are not registry entities, so the fact has nowhere
  to go.
  - The deeper cause looks like extraction. It files facts about non-registry
    topics under the nearest existing entity. This is a lead, not verified.
- **Noise.**
  - **Same-model repeat:** the inkling base replay of Ch6, with no cache hits
    and identical messages, reproduced all 339 production decisions. So
    every flip comes from the sentence, not from sampling.
  - **Marginal rows:** 25 of the 37 Ch6 flips also move under unrelated
    inkling arms. Many rows are marginal under any prompt change, and the flip
    rate of a meaningless edit is unmeasured.
- **Lesson.** Luna's within-model screen passed an arm that local inkling
  then failed. A Luna pass still only means the arm is "not rejected yet".

## December 6: cross-window bridge repair (not adopted)

- **Arm.** `IDENTITY_BATCHED_BRIDGE_REPAIR` (`exp/bridge-repair`,
  `b2e3dad`, default off) targets a batched-window repair failure. The
  window's repair turn withdraws a correct "different" row because rows from
  an earlier window bridge the two endpoints into one entity. Examples are
  the Ch4 tarot rows and the Ch8 Pritz Harbor rows. The arm names that
  earlier-window bridge in the repair message and offers the model a way to
  correct the earlier row instead.
- **Battery.** `.data/replay-fixtures/bridge-repair-20261206/` replays the
  failure cases, chain cases and a within-window control. The rule was
  preregistered before any live result, and any early reject stops the
  battery.
- **Result on inkling: REJECT after repeat 1.** That was 27 GPU minutes
  instead of 140.
  - **Bridge offered, never used.** In both failure cases (S4, S8) and both
    chains, B's repair message carried the bridge offer, and the model
    corrected no earlier row.
  - **The model still withdrew the current row.** So B failed exactly the
    same primary labels as A0.
  - **Controls:** the control (`ch3-w1`) and every control label held. The
    arm did no harm and fixed nothing.
- **Status.** The flag stays off, and the branch is kept as the record.
- **Lesson.** Giving the model the option to correct the bridge did not
  change its choice. The next lever is structural, about what the repair
  turn is asked to decide, rather than more wording in the repair
  message.

## December 6: where component-review time goes (measurement, no change)

- **What was measured.** Run g's 1,166 `component_review` requests, from the
  private trail.
  - Token counts come from the inkling tokenizer. They match the recorded
    `prompt_eval_count` on 1,166 of 1,166 requests, and on 1,195 of 1,195 in
    run f.
  - A whole-2,048-token-block model of Ollama's prefix cache matches the
    recorded cached counts on 99% of requests.
- **Time split.** 299.8 model minutes:
  - prefill 55%;
  - decode 45%, of which 69% is thinking, 26% the final JSON and 5% tool
    calls.
- **Prompt tokens.** Subject cards are 63% of uncached prompt tokens.
  - **Repetition:** 82% of card tokens repeat an earlier card in the same
    request byte for byte. Every candidate repeats its subject card, and the
    source-lookup tool result repeats it beside each quote.
  - **Identity sub-objects:** 80% of card tokens are the two
    reviewed-identity sub-objects.
  - **Opaque IDs and hashes:** 32% of card tokens.
  - **Rest of the prompt:** the system prompt is 13.7%, tool definitions
    7.9%, candidate claims 4.6% and source blocks 4.6%.
- **The naming table layout does not transfer.** It adds 1.0% to review
  minutes, and the best table variant saves only 1.0%. The repetition here is
  whole identical cards, not repeated keys.
- **Estimated savings** (share of review minutes, prefill only):
  - the queued ID strip (`cr-shape-strip-c`): 13.5%;
  - strip plus removing exact-duplicate cards: 29.8%;
  - cr-shape's objects arm (`d165b87`): 27.1% together with the strip.
- **Prefix sharing.**
  - First-turn calls share only 17% of tokens with the previous call. The
    match usually breaks in the tool definitions, which carry per-component
    index bounds.
  - Token-granular caching would save 9.9%; that is a runtime change.
- **Forced source round trip.** The first, forced source lookup costs 84
  minutes of prefill and 7 of decode.
- **Decision.**
  - No new flag. The duplicate-card lever belongs to the preregistered
    cr-shape objects stage, which runs only if strip passes.
  - `cr-shape-strip-c` moved ahead of run h in the GPU queue.
  - **Stable tool definitions: closed by projection, no change.** The lead
    was to keep index bounds out of the cached prefix.
    - With the bounds, response schema and decision example all moved after
      the stable head, that head is only 1,484 tokens. That is below
      inkling's first 2,048-token cache checkpoint, so no first-turn call
      reaches a reusable block.
    - The best variant saves 0.2% of review minutes, and moving everything
      costs 0.44% in run g and run f.
    - Even token-granular caching would save only 3–5%.

## December 6: the reader's semantic lane from a certified prefix (`agent/reader-lane-prefix`)

The reader's semantic lane (`searchReaderSemanticLane`, used by reader search
and the ask agent's search tool) already tested claim status after ranking,
but it sorted every eligible document: an external merge sort of 25 MB at
306,390 documents, after a materialized scan that Postgres did not run in
parallel. No model was called and no row changed.

*Change.* `READER_SEMANTIC_PREFIX` (default on) first ranks the eligible
documents by the lane's total order (distance, earliest visible chapter, id)
with a bounded top-N sort, keeps the nearest twice the limit, and tests claim
status and the join back by id on those only. It returns them when at least
`limit` survive, or when fewer than twice the limit are eligible; the comment
on `prefixedReaderSemanticLane` proves those are the full sort's rows.
Otherwise the full sort runs. The lane has no OFFSET and no per-entity dedup
(search fuses and dedups in memory, after the lane), so the proof needs no
page or entity case. `0` runs only the full sort, byte for byte the former
statement and parameters. The flag changes no row, so publication provenance
does not record it.

*An index would break the certificate.* With a scratch HNSW index on the
legacy rows, a prefix that orders by `embedding <=> query` chose the index
under default planner settings, held 46 documents and certified them as the
answer (60 expected). The prefix therefore computes its distance as
`cosine_distance(embedding, query)`, the function pgvector's `<=>` calls on two
vectors, so the same float8, which no index can order by. A function-form
prefix, an `OFFSET 0` fence and a materialized fence all ignored the index
and returned the exact rows. Only the function form kept the parallel plan:
both fences ran serially, at about 1.2 s against the full sort's 1.5 s. The
historian's rank-first probe had the same exposure: with that index it
certified 14 entities where the exact probe returns 32. It now uses the
function form too (below). Run h's database has no vector index; run g's
still has one.

*Timing.* Warm wall time through the production function, both arms on the
same recorded probe embeddings (run f's historian probes, standing in for
reader queries), alternating arm order, on a machine running GPU jobs and
other agents (load average 3.4–8.1 on 16 cores). The legacy rows were read
read-only. The synthetic corpus tiles them 21 times into a scratch database,
each copy shifted 290 chapters and its vector rotated, as for the historian;
smaller sizes are chapter bounds within it, so they also read its whole heap.

| Corpus | Eligible documents | Limit | Searches | Full sort ms | Prefix ms | Speedup | Different lists |
|---|---|---|---|---|---|---|---|
| legacy, Chapter 2 | 80 | 60 | 849 | 2.5 | 2.6 | 0.96× | 0 |
| legacy, Chapter 50 | 2,702 | 60 | 849 | 8.5 | 8.3 | 1.03× | 0 |
| legacy, Chapter 290 | 14,590 | 60 / 32 / 4 | 849 each | 32.6–36.6 | 30.1–34.0 | 1.07–1.08× | 0 |
| synthetic | 72,950 | 60 | 24 | 340–370 | 152–236 | 1.6–2.2× | 0 |
| synthetic | 145,900 | 60 | 24 | 601–749 | 238–355 | 2.1–2.5× | 0 |
| synthetic | 306,390 | 60 / 32 | 72 | 1,134–2,100 | 413–1,358 | 1.2–2.9× | 0 |

No search fell back: no corpus has a retracted claim. At 306,390 documents
the gain depends on free cores, because most of it is the two parallel
workers. Four of seven bursts gave 2.3–2.9× (0.41–0.65 s against
1.13–1.69 s); the other three gave 1.2–1.6×, one of them the first burst at
that size and two at load average 6.3 and 8.1. With parallel workers off, the
bounded sort alone gave 1.26× (1.06 s against 1.33 s). Most of the remaining
time is the embedding detoast, the inline-storage follow-up. A fallback costs
both statements.

*Tests.* A live-pgvector property test (`semantic-lane.db.test.ts`, opt-in
`RETRIEVAL_ORDER_TEST_DATABASE`, which must be an empty scratch database)
inserts each generated corpus in two opposite heap orders and checks both
arms, and the number of statements, against an in-memory reference of the
total order. Corpora tie heavily across the limit and the prefix, include
zero vectors (NaN distance) and, all near the query, documents past the
chapter, in another book, unpublished, unembedded and name-kind, and retract,
supersede, or retract then republish claims at rates around one half. It
runs 100 corpora. An instrumented 60-run sample proved 52 (35 of them with
fewer than twice the limit eligible) and fell back on 8; 12 had a tie across
the prefix's cut and 11 had NaN distances among the rows. Deterministic
cases cover exactly `limit` survivors, one short, none active, an exactly
full and a short prefix, an empty corpus, a tie straddling the prefix's cut,
and a forced HNSW index. A pure test pins both statements,
the certificate's bounds, the fallback, and the flag.
Of 25 mutants, all were killed. Twenty-one were killed by the database
tests, among them an always-true certificate, `<=` at the prefix bound, one
survivor short, counting the prefix instead of survivors, no adjudication
test, no over-fetch, each eligibility filter dropped from the prefix, the
chapter bound tightened, wrong or missing prefix tiebreaks, `<=>` instead of
the function form, another distance, a flag that defaults off, an empty
fallback, and a certified-empty row returned as a result. The prefix's id
tiebreak needed the straddling-tie case: the generated corpora rarely put
the survivor cut inside a tie at the prefix's cut. Three, the survivor cut's
tiebreak, the final order's tiebreak and the final order itself, survived
the database tests because Postgres kept the CTE's order, and the statement
test kills them. Removing the join's chapter bound never changes a row; the
statement test and the chapter-bounded-reads test kill it.

*Model-facing.* No. The lane's rows are unchanged by construction and on every
search above, so reader search, the ask agent's tool results and any model
request built from them are unchanged.

*The historian's prefix (follow-up).* `rankFirstPriorProbe` now computes its
distance as `cosine_distance(...)`. The statement is otherwise byte-identical,
with the same parameters. A new live-database test builds an HNSW index before
the fixture rows and forces index plans (`ef_search = 10`). Under it the
function form returns the exact 32 entities, and the `<=>` form certifies 7.
On run f's database (its clone, `lotm_agent_f_20261206`, which has an HNSW
index), all 849 recorded probes, read-only, at each probe's N−1 boundary
returned the same entities from the function form, the former `<=>` prefix and
the exact statement: zero differences, zero fallbacks. The planner did not
choose the index at 1,678 documents, so this replay shows equivalence, not the
hazard; the forced test shows the hazard.

## December 6: meaning-reference review and combined identity-component review fail on inkling (not adopted)

- **What was tested.** Two designs for the duplicates a heading collision
  cannot route, both on the preregistered dev batteries (Chapters 3, 4, 6
  and 8 of runs e, f and g; 3 repeats; entity-level scoring):
  - `IDENTITY_MEANING_REFERENCE_REVIEW`, which routes pairs by recorded
    window meaning (pin c49ffb0);
  - a combined identity-component review (pin 91d5e91).
- **Meaning-reference: FAIL.**
  - False merges on "different" labels, all 3/3 unanimous:
    - `e6-k1` and `e6-k3`: one misreading under two labels;
    - `f8-k1`: a borough merged into its city;
    - `e4-k2`: a bread price merged into the currency.
  - Three of seven controls failed.
- **Combined component review: FAIL.**
  - Higher entity recall than its comparison arm: 25/26 against 23/26.
  - Faster: 16.7 s against 18.4 s per dev chapter.
  - False merges, 3/3: `e6-k1` and `e6-k3`, plus `g4-k4` (a square merged
    into the street intersection it sits on).
  - The same three controls failed.
- **Source audit of every failure.** It was blind to the labels and the
  model answers, and checked against the EPUB.
  - **The shared false merge is genuine.** `e6-k1`/`e6-k3` is a "Mister"
    that Audrey addresses to Alger right after he speaks. Both designs,
    and the production windows of runs e, f and g, read it as Zhou.
    `C-mister-alger-e6` is the same occurrence, so both designs also miss
    the true Alger join.
  - **Two control labels were wrong.** `C-sir-to-teller-*-f5`: the "Sir" at
    the end of Ch5 is Audrey and Alger addressing Zhou in the gray fog, not
    the fortune-teller. The label had copied the window's own misreading,
    and the model was right both times.
  - **Policy.** No failure depends on Hayden's December 6 page policy.
  - **The verdicts stand.** Correcting the two Sir labels would not rescue
    either design, because the Mister false merge remains.
- **Joint-gate labels corrected before its first live run.** The same two
  misreadings were in `batched-joint-gate/cases.json`:
  - `persona:W6` expected the fortune-teller; it now expects Zhou.
  - `persona:D2` expected Zhou; it now expects Alger, as a recorded failure.

  Labels never enter requests. The dry check is unchanged: no fidelity
  differences, no label leaks.
- **Status.** Both flags stay off and the branches are kept as records.
- **Lesson.** A label written from the trail inherits the window's
  misreadings. Write identity labels from the source text.

## December 6: topic admission at extraction inventory (Luna rejected)

- **Lead.** It came from a read-only trace of run e.
  - Chapters 3 and 6 lost about 8% of their candidate facts the same way.
    Their topic was something the passage explains, and inventory never
    registered it: Sunday school, public primary schools, a palace,
    potions, a cathedral bell.
  - The observations pass must bind every fact to a registry ref, so those
    facts landed on the nearest entity: a coin, a currency, a kingdom.
    Review then rejected most of them.
  - No code dropped anything; the model never proposed the topics.
- **Arm.** `EXTRACTION_TOPIC_ADMISSION` (`exp/topic-admission` `5e49036`,
  default off). It adds one admission clause and one invented demonstration
  to both inventory tasks. With the flag off, the 24 recorded inventory
  requests rebuild byte-identically.
- **Luna screen: REJECT** (preregistered rule, 3 repeats, arms
  interleaved, $0.14).
  - **Targets:** slightly better. Two primary targets were unanimous
    against one in the baseline.
  - **Controls:** the calendar "Sunday" controls held, and no baseline
    entity was lost.
  - **Junk:** it grew by 5.67 registrations per run against a limit of
    2.0. Examples are machine parts, tea leaves, and generic roles such as
    "visitors".
  - **Cost:** about 3–7% more GPU time per chapter, from the extra
    objects.
- **Status.** The flag stays off.
- **Remaining narrow lead.** Show each recall gap inside its sentence. The
  capitalized-word cue had cut "Sunday school" to "Sunday", and the model
  then dismissed it as a calendar day.

## December 6: recall gaps shown inside their sentence (not queued)

- **Arm.** `EXTRACTION_RECALL_GAP_CONTEXT` (`exp/recall-gap-context`,
  `f74fd83`, default off) gives each recall gap its source sentence. The
  sentence is located by position and punctuation only, and is an exact
  substring of the block.
- **Byte checks.** With the flag off, 24 of 24 recorded run e inventory
  requests rebuild byte-identically. With it on, primary requests are
  unchanged and recall bytes grow by 17.9%.
- **The target is small.** Of 114 recorded dismissed gaps, only the two
  Sunday-school cues are cut from a longer durable phrase.
- **Luna: not rejected under its rule, but uninformative.**
  - **Target:** Sunday school came from the shared primary call in both
    arms. Recall proposed it 0/3 under either arm, and the arm still called
    the cue a time term.
  - **Junk:** it fell by 3.0 registrations per run.
  - **New failure the rule did not count:** in 2 of 3 runs, the arm's recall
    answer for the target chunk was empty. Production's parse accepts such
    an answer without error, so 48 gaps went silently unresolved.
- **Decision.** Not queued for inkling. The benefit is at most two cues,
  the screen cannot show it, and it adds a silent failure and 17.9% more
  recall prefill.
- **Lead.** An empty recall answer that resolves none of the gaps it was
  shown is accepted silently. That needs measuring in production.

## December 6: the batched joint gate's first live run (dev chapters, PASS)

- **What ran.** `.replay-batched-gate.mjs live --set dev --runs 3`
  (`kt-agent-batched-gate` at `9ef8cf0`) on inkling
  (`inkling-2-mini:26b-a5b-nvfp4`, digest `d183b132…`, Ollama 0.40.19)
  under `scripts/gpu-jobs.mjs`. It replays 39 recorded window,
  heading-collision and twin units from runs e and f through the current
  default configuration. Each unit ran 3 times and passed only if all 3
  agreed. The time was 2 h 12 min.
- **Labels: one stale.** The W6 and D2 labels were corrected from the
  source 8 minutes *after* the run started (cases.json written at 09:25:30Z,
  run started at 09:17:33Z). The harness reads labels once, at start, so the
  run scored D2 ("Mister", Audrey addressing Alger) as a control expecting
  Zhou. W6 is a held-out unit, so the held-out run uses its corrected
  label. Rescored under the corrected labels, with no model call, the
  figures below hold.
- **Result: PASS.**
  - **Controls.** All 53 held unanimously, and no attempt errored.
  - **Recorded failures that now pass: 6 of 21.** These are heading
    collisions e-ch3-k1, k5, k6 and e-ch6-k1, and twins e-ch3-r67 and r139.
  - **Still failing: 15.** These are 13 distinct decisions, because two
    pairs score the same decision (k4 with r57, e-ch8-k1 with r44). The
    stale label adds D2: the window still joins "Mister" to Zhou, and Alger
    was never among its candidates.
- **"3 of 3" here is one sample.** Every unit returned byte-identical
  responses on all 3 attempts. All 12 run f window units reproduced
  production's recorded output exactly. Inkling is deterministic on this
  runtime, so the gate measures stability, not how often a small edit
  flips a marginal decision. Only a placebo arm can measure that.
- **Diagnosis of the 15** (read-only; private note `gate-failures-1206.md`):
  - **The common cause.** In 9 of 11 window decisions the model's own
    description names the right entity, yet it writes no `same` row.
    - All 98 decisions with no rows had an empty `mustCompare` list.
    - With only prior candidates offered, 39% of decisions wrote no row.
      With earlier mentions offered, 10% did.
  - **C1: recovered downstream.** e-ch3-k3, k4/r57, e-ch8-k1/r44 and k3.
    Heading-collision controls on these pairs held, and naming gave them
    the colliding heading. Only a closed loop proves the reader outcome.
  - **C2: a form of address, persona or title made into its own entity.**
    W5 "Sir", W4 "The Fool" and D9 "the Countess", with D2 related. The
    bearer's own mention is never offered as a candidate. W5 is the proven
    origin of run f's conflated "Sir" entity. W4 is marginal: it joins Zhou
    when one Zhou prior is offered and splits when there are two
    duplicates.
  - **C3: label or stale-input problems.** In e-ch8-k2 "golden retriever"
    is the breed, so its control rewards a likely false join.
    hc:e-ch4-k1 shows run e's old window descriptions. f-ch8-r114 is a
    nested sub-span. e-ch8-k3 also accepts the office "Prime Minister".
- **Next.** Candidate R1 is selection only, with no prompt text change. For
  a person referent with no earlier same-text mention, offer its nearest
  earlier person mentions. v5 "nearby" was a broader version with mixed
  results, which is the main risk. R1 needs new controls first: W5 must
  not join its speaker, and "maidservants" stays apart from Annie.
- **What it does not show.** The gate holds every control and fixes some
  failures. It does not show that the batched arm beats run g end to end;
  closed-loop run h and its paired score answer that. The held-out set
  (33 units, 45 controls) is queued as an evaluation of the same frozen
  configuration and is not used for tuning.

## December 6: bound Context for snapshot writers (fix/bound-context, not adopted now)

- **The change.** With `READER_BOUND_CONTEXT_ONLY` (`fix/bound-context`,
  `266dd3e`), a page's Context rows come only from occurrences that identity
  review bound to the page. The lexical same-name match is no longer used. The
  snapshot writer sees only "ownable" claims, so the flag reaches it through
  rows that one same-name page borrows from another.
- **First replay invalid.** It covered only one failure, and its controls
  could not flip by construction (see the private score note).
- **Second replay (v2).** Before replaying, it restored each page's state from
  before the boundary. It replayed 18 boundaries on run f clones with inkling,
  one sample per arm:
  - the 3 targets;
  - every boundary where a read-only scan of all 258 found the flag changes
    the writer's slate: 11 same-name twin boundaries and 1 homonym;
  - 4 invariance controls.
- **Arm 0 is faithful.** All 18 reproduce run f's served summary byte for
  byte from cache, including the furniture summary on the institution page
  "The Cabinet".
- **Controls.** All 4 invariance controls are byte-identical in arm 1.
- **Fixed by the arm (1).** The Cabinet (Ch8) no longer carries the
  furniture summary. This is the one homonym, and the only wrong-referent
  case.
- **The other target.** benson-2 (Ch3) loses Benson's overview. benson-2 is
  the same man, minted from "elder brother", so this is a twin page losing
  content, not a wrong referent removed.
- **Worse on the twin pages (≈9).** These are pages split from their twin
  by the same name, so the borrowed rows described the same referent.
  - Klein Moretti (Ch1) goes from a full background paragraph to one sentence
    of appearance.
  - The Fool (Ch7, Ch8) and the navy admiral page lose their overview.
  - Copper penny, Roselle Gustav (second page), Zhou Mingrui (second page),
    Annie and Susie (second pages) get thinner.
  - One regenerated summary misgenders Roselle Gustav, and one repeats a
    sentence. That is single-sample writer noise, not attributable to the
    flag.
- **Context rows.** Reader Context rows fall from 1,049 to 424 at run f
  Chapter 8, and many of the lost rows are real mentions. Reviewed
  occurrences are sparse, and containment needs the name inside the evidence
  span.
- **Decision.** Not adopted. Lexical borrowing between same-name pages is a
  name-equality shortcut standing in for an identity judgment. Removing it is
  the boundary-correct direction, but its cost falls wherever identity left a
  twin split. Today that is about 10 twin pages lost or thinned, counting benson-2, against 1 homonym fixed.
  Re-measure on run h's database once the batched identity arm has reduced
  twins. The rerun is the same read-only boundary scan plus the v2 replay
  wrapper. The branch stays as a record.

## December 6: inkling on 31B's own September checks (same inputs)

- **Question.** Can inkling (`inkling-2-mini:26b-a5b-nvfp4`) replace
  `gemma4:31b-mlx` as the default text model? This compares them on the
  checks 31B passed on September 21. Every first request was checked equal
  to 31B's recorded request except for `model`, and preflights replayed
  31B's own archived answers through the same harness. The rule was
  preregistered in the private `replay-fixtures/inkling-vs-31b-20261206/`.
  All four jobs took about 40 GPU-min in total.

| check | 31B (Sept 21) | inkling (today) | notes |
|---|---|---|---|
| Standing resolver gate (per-referent) | 16/17 | 14/17 | Regressions, each 3/3: `leonard-b80` binds the current "Klee and Leonard Mitchell" conjunction, and `item-3` answers unresolved. `b84` fails for both, as expected. |
| Kind controller, 21 cases ×3 | 63/63 | 60/63 | `established-potion-seer-formula-recipe` keeps the kind potion instead of recipe, 3/3: the formula/potion conflation category. The known exact-quote capitalisation stop (K3) did not occur, and every evaluation was one call. |
| Chapter 7 per-referent controller | 9/9 ×3 | stopped in repeat 1 | Known failure K1, hidden reasoning under `think:false` on tool-bearing turns. Four calls of 12,288 output tokens with nothing returned, then `OLLAMA_AGENT_OUTPUT_BUDGET_EXHAUSTED`. |
| Writer arms, 4 digests + 2 recaps ×3 | all 18 completed in both arms; one-call 14/18 (`low`), 15/18 (`off`) | all 18 completed in both arms; one-call 18/18 in both | Every inkling repeat was identical. |

- **Writer quality is not decided automatically.** The outputs were put
  side by side privately for Hayden to read. On a first read, inkling's
  digests are as faithful as 31B's but wordier, with filler about what is
  "not recorded". Its recaps retell the scene in order and in detail, where
  31B summarises.
- **Reading.** Inkling cannot replace 31B on the per-referent path. It
  regresses on 3 recorded cases and cannot run the per-referent tool loop
  at all, because of K1. That path's validation belongs to 31B. Inkling's
  validated path is batched windows, where no window turn sends tools. So
  the choice is still between configurations: "31B plus per-referent" (about
  5 h a chapter in September) and "inkling plus batched windows" (about
  100 model-min a chapter, and the batched gate passes). It is not a choice
  between models on one pipeline.
- **Kind review on inkling.** Production inkling runs set
  `COMPONENT_KIND_REVIEW=0` because of the K3 stop. Here kind review ran
  cleanly on all 21 cases, with one stable semantic failure. Re-enabling it
  for inkling would need its own replay on run-recorded partitions.

## December 6: a whole-pipeline GPU-time ledger (measurement, no change)

- **Method.** Every chat request in runs f and g, Chapters 1–8, was
  re-tokenised with the inkling port. The counts match `prompt_eval_count`
  on all 2,921 requests in g and all 2,991 in f. Run g ran slow for reasons
  outside its workload: battery for Chapter 3, and an unexplained slowdown
  on AC power for Chapters 6–8. Its token counts are therefore priced at run
  f's per-operation rates. Work served from earlier runs' caches is added
  back. Private note `throughput-ledger-1206.md`.
- **Full book with today's code: about 2,070 GPU-h.** That is about 1,950
  for ingestion plus about 120 for digests and recaps. It rises to roughly
  2,100–2,500 as the registry grows. The earlier 1,870 figure left out the
  work served from cache.
  - **Component review: 672 h.** 213 h of it is thinking.
  - **Extraction: 493 h.** About 75% is decode.
  - **Naming: 420 h.** About 94% is prefill.
  - **Identity windows: 212 h.**
  - **Editorial: 121 h.**
  - **Embeddings: 29 h.**
  - Non-model wall time is 2.4%, so overlapping CPU with GPU saves no
    GPU-h.
- **Cost tracks a chapter's referent count, not its index** (R² 0.71–0.82).
  Chapter 4, with 178 referents, cost 4.6× Chapter 1. Review, naming,
  extraction and embeddings stay flat per referent because their inputs are
  capped.
- **Growth terms.**
  - **Window `priorDistinctions`.** They grew from 4 to 41 per window over
    Chapters 2–8, and prior-card tokens grew from 3.7k to 8.3k. The ledger
    called the rows uncapped and quadratic, but that was wrong. The
    8-candidate limit bounds them, and they grow linearly in the priors
    shown. See "window prior distinctions are bounded by the candidate cap"
    below.
  - **Capped ramps.** The editorial planner re-sends up to 120 claims per
    entity each chapter. Digests, if on, add about 50–120 GPU-h.
- **Structural waste.**
  - 90% of uncached prompt tokens repeat content already sent in the same
    or previous chapter. That is about half of all model time, and it is
    the ceiling for any send-once design.
  - The 2,048-token prefix cache already gets nearly all the reuse its
    alignment allows.
  - 30.5% of window output is `different` rows that `mustCompare` does not
    require.
  - Component-review rationale is 58% of its answer JSON.
  - Repairs and retries take 4–5% of model time.
  - A straight-through run repeats no byte-identical request, so
    `MODEL_CALL_MEMO` saves 0 GPU-h outside resumes.
- **Levers, by projected book GPU-h saved.** The savings overlap, and
  everything except the runtime lever is model-facing.
  - **Component-review prefix agent: about 235 h.** One chapter measured, and
    that GPU job is running.
  - **Naming strip-prior-IDs plus continuation: about 215 h.** Queued.
  - **Component-review thinking off: at most 213 h.** Being prepared; high
    risk.
  - **Ollama message-boundary restore points: about 105–210 h.** Runtime
    only; queued.
  - **cr-shape strip: about 80–93 h.** Queued.
  - If the plausible levers land, about 1,950 h falls to roughly
    1,250–1,350 h (about 1.5×). Bounding the planner slate would avoid most of the
    projected growth. The window distinctions add only 2–71 h.

## December 6: component-review thinking "off" is not off on inkling (battery prepared, not run)

- **What `COMPONENT_REVIEW_THINK=0` sends.** Two fields change. `think`
  becomes false on the working turns. `num_predict` goes from 6,144 back up
  to 12,288, because the turn budget applies only under `low`. Ollama
  0.40.19 maps `think:false` to reasoning effort 0, not to no reasoning.
  The server discards the reasoning, but the model still generates it and
  is timed on it.
- **Recorded evidence.** Run c, against the December 3 `low` replays, gives
  22 request pairs identical apart from `think`.
  - **More output, not less.** Output is 2.32× higher under `false`, and
    turn-1 output is higher on 10 of 10 non-looping pairs. One turn-1
    request looped to 12,288 tokens, none under `low`.
  - **Different decisions.** On December 3, 25 of 121 decisions differed
    between the two settings, 11 of them wrongful rejections under `false`.
  - **The ledger's "up to 213 GPU-h" from turning thinking off does not
    exist.**
- **Battery prepared, not queued.** `exp/cr-nothink` at `15e926a` holds a
  preregistered rule, with a probe, rep-1 and final checkpoints and a time
  fuse. A zero-model preflight passed on all 1,157 units. The recorded
  evidence predicts a stop at the probe after about 20–25 GPU-min, so it
  has no queue slot.
- **Untested middle setting.** Effort "minimal" (0.1) is not in the config
  enum. It is the only remaining thinking lever.
- **Hidden reasoning elsewhere: none.** Over every chat request of runs f
  and g, `eval_count` minus the tokens returned (thinking, content and tool
  arguments) is 0–2 per call on the tool-free, format-constrained
  `think:false` requests: identity windows, all extraction phases, naming
  and editorial. Their decode time is real, visible output. Discarded
  reasoning occurs only on tool-bearing turns, which is known failure K1
  (component review's thinking turns under `false`, and the per-referent
  controller).
- **Scratch databases to drop when closed.** `lotm_cr_nothink_f_20261206`
  and `lotm_cr_nothink_g_20261206`.

## December 6: extraction shared-prefix layout (measured, not pursued) and a corrected cache model

- **A better cache model.** "Restore `floor(LCP with the previous call /
  2048) × 2048`" fits only 101 of 142 recorded extraction cache counts (run
  f). In Ollama 0.40.19 (`mlxrunner/prefix_cache.go`), inkling resumes only
  where a full-state snapshot exists. Snapshots are taken:
  - every 8,192 tokens;
  - at L−4;
  - at the last full 2,048-token batch;
  - at branch points left by earlier requests.

  That rule fits 139 of 142 (f) and 96 of 96 (g) extraction calls, and
  2,942 of 2,991 (f) and 2,867 of 2,921 (g) chat calls overall. A second
  call sharing a new prefix restores nothing; only the third benefits.
  Layout predictions made with the older model (component-review, naming
  and ledger estimates) may be a little optimistic.
- **The saving is too small.** Moving extraction's shared content into a
  common prefix saves 11–16 prefill-min per 8 chapters, under every layout
  and cache variant tried, against a threshold of about 20. Nearly all of
  it is the chapter registry, which is re-sent about 12 times per chapter.
  The window text saves nothing, because a single linear prefix can share
  either the window text or the phase content, not both. Reordering calls
  gains nothing. Book projection: 34–41 GPU-h for the best layout (1.5–2%),
  not the ledger's 60–105. No code was written. Private analysis is in
  `extract-prefix-analysis.md`.

## December 6: window prior distinctions are bounded by the candidate cap (exp/window-distinction-bound)

- **What they are.** `priorDistinctions` lists `[a, b, chapter]` for two
  priors shown in a window that an earlier identity review judged different.
  The rows reached the windows from the September 25 reviewed-identity
  context. That context was added after the Chapter 4 r7 failure, in which a
  referent selected two same-headed priors that Chapters 2–3 had
  distinguished. Every window `different` row now persists as such a
  distinction.
- **Not quadratic in the corpus.** The ledger above called the rows the one
  uncapped superlinear term. The historian reads distinctions only within
  one referent's candidate set of at most 8, so a window can show only pairs
  that some chapter referent retrieved together: at most 28 per referent.
  - Runs f and g: about 6.5–8.5 possible rows per shown prior; 38–45 shown
    at Chapter 8 (largest 85), 9–12% of the possible rows.
  - At 14 tokens a row, they are under 3% of a window prompt.
  - Projected: about 2 GPU-h per book at today's fill, and 22–71 GPU-h only
    if every co-retrieved pair is distinguished.
  - The prior cards themselves, at 191 tokens each, are the larger term.
- **Use is unmeasured.** No decision text or duplicate reason refers to the
  rows. The rate of `uncertain` against a second prior is no lower for
  distinguished pairs (5.7%) than for others (4.1%). 6 of the 19 invalid
  two-prior joins joined a pair the window had just shown as distinguished.
- **Bound (default off).** `IDENTITY_WINDOW_DISTINCTION_CAP=1` shows at most
  128 rows. Over the cap it keeps namesake rows first, then rows among one
  decided referent's own priors, then the rest, each in chapter order.
  - All 132 recorded windows of runs e, f and g, Chapters 1–8, rebuild with
    the same message hash; the 88 f and g windows also with the same wire
    bytes.
  - A synthetic test with invented registries of 400 to 40,000 priors shows
    the uncapped rows growing to about 750 per window while the capped rows
    stay at 128.
  - In the legacy Chapters 1–21 freeze, the cap first binds at Chapter 13.
- **Needs before adoption.** A GPU replay of over-cap windows with controls,
  then the batched joint gate (follow-up register). No model call was made
  here.

## December 6: component-review prefix agent on a second chapter (speed weaker, churn large)

- **Run.** `COMPONENT_REVIEW_PREFIX_AGENT=1` (`exp/review-prefix-agent`) on
  run e Chapter 3, inkling, `think=low`, cold, under the job runner. Chapter
  6 was already measured.

| chapter | arm model-min | recorded model-min | change | decisions changed |
|---|---:|---:|---:|---:|
| 3 | 43.3 | 47.8 | −9.4% | 77 of 403 (19%): 45 accept→reject, 28 reject→accept |
| 6 | 32.2 | 49.9 | −35.5% | 46 of 339 (14%) |

- **Reading.** Over both chapters the saving is about 23%, not the 35% the
  ledger took from Chapter 6 alone. The same-configuration baseline replay
  reproduces production exactly (339 of 339 on Chapter 6), so every change
  is caused by the arm. That churn exceeds the rejected topic-subject arm's
  9–11%. Speed alone cannot justify adoption.
- **Blinded judgement of the 123 changed decisions: no measurable
  difference.** The rule was preregistered.
  - **Judges.** DeepSeek v4.1 flash and gpt-6-luna, each with reasoning off
    and 3 repeats. Each gave its own verdict from the source and never
    picked a side. The cost was $0.21.
  - **Calibration.** On 40 controls where the arm and production agreed,
    accuracy was 85.0% (DeepSeek) and 87.5% (Luna). Both pass, but only
    just.
  - **Result.** Among flips with a unanimous verdict from both judges, the
    arm was favoured 30 times and production 32 (p = 0.90). Every direction,
    chapter and single-judge cut is also non-significant.
  - **Single-judge results reflect leniency.** DeepSeek favours whichever
    side accepted and Luna whichever side rejected, so these show where each
    judge draws the line on marginal claims, not which arm is right.
  - **Where the flips are.** Most fall in two contested areas: a person's
    action filed under a topic card, and epistemic labels.
  - **Unregistered hint.** On real content-support and reference errors,
    the arm was favoured 4 times and production 12 (p = 0.077). One example:
    the arm accepted a claim that the source contradicts.
- **Third chapter (run e Chapter 4): slower, not faster.** The arm took
  45.5 model-min against 39.9 recorded (+14%), and 52 of 396 decisions
  changed (13%). Over Chapters 3, 4 and 6 it took 121.0 against 137.6
  model-min, a saving of about 12%. Private material is in
  `replay-fixtures/prefix-agent-judge-20261206/`.
- **Decision: not adopted.** A 12% saving does not justify a 13–19% decision
  churn when the blinded judgement found no gain and hints at loss on
  content and reference errors. The follow-up register's condition now
  applies: with the prefix agent rejected, `COMPONENT_REVIEW_SINGLE_CALL`
  and its single-call request path can be removed.

## December 6: R1, offering a person's nearest earlier person mentions in identity windows (FAIL, not adopted)

- **Arm.** `IDENTITY_WINDOW_PERSON_ANCHORS=1` (`exp/window-person-anchors`,
  `07b8f97`) affects person and identity referents that have no earlier
  same-text mention. It adds their 3 nearest earlier person or identity
  referents to `earlierMentions`. This is selection only: the prompt, the
  checks and `mustCompare` are unchanged. With the flag off the bytes are
  identical on 660 recorded requests, and a pre-run review found no defect.
- **Screen.** 21 dev window units, 3 runs, scored with the new labels
  (`cases.r1-20261206.json`, which adds 29 anchor controls). The pass rule
  was written before any model call.

| rule part | result |
|---|---|
| P1 W4 (the Fool, run f) | pass 3/3 |
| P2 D9 (the Countess) | pass 3/3 |
| P3 twins f-ch8-r44 | pass 3/3 |
| P4 W5 ("Sir", run f) | **fail 3/3** (run g's W5 passes) |
| P5 controls held, no errors | **fail**: 53 of 55. `persona:e-W4-positive` broke: run e's correct Fool→Zhou join became a split. `anchor:e-ch4-r125` broke because window e-ch4-w6 failed validation after both repairs in all 3 attempts, a new hard failure. |
| P6 baseline passes kept | pass. All 5 kept, and e-ch8-k1, e-ch8-r44 and e-ch8-k3 also flipped to pass. |

- **Decision.** FAIL under the preregistered rule. K, the kind gate, the
  prompt and the labels are not retuned to rescue it.
- **Reading.**
  - The same Fool decision flips in both directions across runs: fixed in
    run f, broken in run e. That points to a marginal decision that moves
    with any change to the candidate list, not one R1 corrects.
  - The new window failure means R1 can also stop a chapter.
  - A placebo arm is queued after run h as a calibration. It changes one
    token per entry on the same 21 units, so it measures how many flips any
    window arm gets for free.

## December 6: smaller local models for identity naming (screen, all four rejected)

Identity naming is about 420 of the book's ~2,070 GPU-hours, 94% of it
prefill. The screen asked whether a much smaller local model could make the
same naming decisions (reusable-name admission and heading) at no more than
40% of inkling's time. Its rule was written before any model call (private
fixture `naming-model-screen-20261206`, branch `exp/naming-model`, knob
`IDENTITY_NAMING_MODEL`, default unset and byte-identical on 1,840 recorded
units).

- **Units.** 140 dev naming units from runs f and g (66 admissions, 74
  headings), stratified as in the naming-table battery. The reference is
  inkling's recorded decision: deterministic, but not a correctness label.
- **Calibration valid.** Inkling reproduced all 16 calibration decisions
  live; time factor k = 1.013.

| model | speed vs inkling | parse | agreement | verdict |
|---|---|---|---|---|
| gemma4:e4b-mlx | 0.34 | 0 failures | 0.47 overall; controls `head_keep` 0/12, `adm_all_contextual` 11/15, `adm_all_reusable` 11/15; pooled risk 31/69 | REJECT (R3) |
| lfm2.5:8b-a1b (GGUF) | 0.22 | 0 failures | 0.26 overall; `head_keep` 1/12, pooled risk 16/69 | REJECT (R3) |
| nemotron-3-nano:4b (GGUF) | 1.02, stopped at 30 units | 0 failures | 0.40 on the units run | REJECT (R2) |
| granite4.2:3b (GGUF) | 0.83, stopped at 30 units | 0 failures | 0.27 on the units run | REJECT (R2) |

- **Reading.**
  - The two fast models are fast because they are small, and they disagree
    with inkling even on the control strata, where packaging and model
    changes did not move Luna (0.89–1.00). gemma4:e4b rewrote every heading
    inkling kept. This is a capability gap, not marginal decisions.
  - The small GGUF dense models were not faster than inkling's MLX nvfp4
    MoE at all on this Mac. Small active parameters alone do not buy prefill
    speed across runtimes.
  - gemma4:e2b was preregistered to run only if e4b passed capability and
    failed speed, so it was not run.
- **Decision.** No naming model swap. `exp/naming-model` stays unmerged. The
  remaining naming levers are request shape (`naming-shape`,
  `naming-table`), queued as GPU batteries.

## December 6: spoiler differential for the two pending reader branches (no differences)

Before merging `fix/reader-owner-heading-2` (076cd93) and `exp/page-claims-2`
(385cba4), each reader surface at Chapter N was compared with the same view
on the corpus truncated to Chapter N, for N = 1–8 on clones of runs g and f.
Each branch was tested merged onto phase3 (1340e1a), with its flags on, and
both were tested together.

- **Surfaces compared:**
  - index (heading, slug, importance, visibility);
  - entity pages and permalinks, plus every known slug's URL resolution;
  - graph and article Connections;
  - suggest, keyword search, and semantic search on stored embeddings;
  - mentions and images;
  - the ask agent's `read_article` payload and the digest freshness check.
- **Data.**
  - Owner-heading rows were filled in from the recorded provenance: 461 in
    g and 469 in f.
  - No run has published page-join claims yet, so ten counterfactual joins
    with invented text were inserted. They cover transmigration, a late
    persona disclosure, `claimed` and unpublished candidates.
- **Result.** 0 differences in all 7 configurations.
  - The joins and heading changes really took effect: Chapter 7 shows 336
    pages against 339, and 1–12 headings change per chapter.
  - A mutant with the page-join chapter gate removed produced 172
    differences across 11 surfaces at Chapter 6.
- **Not covered.**
  - The ingestion-side writers for joined pages (snapshots, digests,
    historian cards) need a model run with `CLAIM_PAGE_JOIN_PREDICATES=1`.
  - Not run: the live ask agent, chat history gating, and rendered HTML.
- **Tool.** The differential script (`oracle2.mts`) is kept privately under
  `.data/spoiler-differential-20261206/`, because its mutant output carries
  source text. Committing a reusable version is a follow-up.

## December 6: speculative decoding is already on; prompt lookup is not worth a fork

A desk study (no GPU and no model calls) asked whether output-preserving
decode acceleration could cut the book's roughly 940 decode GPU-hours.

- **Already on.** Ollama 0.40.19's MLX runner already speculates for both
  models.
  - Inkling uses its packaged DSpark block-8 draft head. Over 16,657 logged
    requests it commits 3.81 tokens per target pass and 0.79 of its drafts
    are accepted. That saves about 560 decode GPU-hours per book against no
    speculation.
  - gemma4:31b-mlx uses its packaged assistant drafter: 5.34 tokens per pass,
    up to 22 drafts.
  - The runner applies the JSON-schema grammar mask to draft rows, so grammar
    enforcement holds.
- **Prompt lookup loses.** Exact n-gram drafting was simulated against all
  15,911 recorded inkling generations with the real tokenizer. It commits
  1.97, 2.45 and 2.86 tokens per pass at k = 2, 4 and 8, which is below DSpark
  on every operation. It is below even in the most copy-heavy third of
  requests, because DSpark already handles copied spans.
  - Fitted pass cost: 21.95 ms + 10.35 ms per draft + 0.30 ms per 1k context.
  - Every buildable hybrid projects −214 to +37 GPU-hours per book. The
    perfect-choice ceiling is +85 to +181.
  - Ollama has no lookup drafter, so any of these would need a runner fork.
    Not pursued.
- **Why inkling is deterministic and gemma4 may not be.** The runner's depth
  controller picks the draft depth that maximizes accepted tokens per unit of
  measured cost. Cost is an exponentially weighted average of wall-clock round
  times (`mlxrunner/speculate_depth.go`), and acceptance statistics carry
  across requests, so the number of verification rows depends on timing and
  on earlier traffic.
  - Inkling verifies at most 8 rows on a row-stable kernel
    (`shortTargetRows = 8`), so its greedy output does not depend on the
    depth. Measured: across run lineages, local component review gave the
    same answer on all 114 (run e) and 16 (run f) byte-identical requests
    once Ollama's random tool-call id is excluded, and stock cold equalled
    warm on 40 of 40 in the PR #20056 check. (An earlier version of this
    entry said "57 of 114" and "identical only from the same cache state";
    both came from the tool-call id.) Inkling's results do depend on batch
    width, so a runtime change that splits prefill differently can still move
    them: the PR build differed from stock on 14 of 40.
  - gemma4:31b-mlx verifies up to 22 rows with no row-stable path. Its greedy
    output can therefore plausibly change with timing and history. This is a
    hypothesis, not yet tested.
  - **Correction (same day).** AGENTS.md's 1-in-8 and 1-in-3 flips come from
    one gemma4:**26b**-mlx joint-gate case (`klein-ch26`, August 5), not from
    31B. Recorded 31B byte flips do exist: the September 21 batteries on
    Ollama 0.32.13, with drafting on. Kind flipped on 7 of 21 requests,
    writers on 3 of 6 (think off) and 6 of 7 (think low), and the resolver on
    3 of 18. Their scored decisions held. A check with a no-draft variant
    (same weights, drafter layers left out of a hand-built manifest; private
    fixture `gemma4-flip-cause-20261206`) is prepared.

## December 6: the spoiler differential becomes `pnpm audit:spoilers`

The private differential script (`oracle2.mts`, previous section) is now a
committed, read-only command:
`pnpm audit:spoilers -- --template <run database> --chapters 1:8`. It clones
the template, compares the reader surfaces on the full and truncated corpus
in rolled-back transactions, drops the clone, and writes a hash-only report
under `.data/spoiler-audits/`. See "Spoiler differential" in the pipeline map.

- **Changes from the script.**
  - Pages are loaded for every known slug, not only the index topics. That
    also covers URL resolution, so the separate slug-resolution and
    `read_article` hash surfaces were dropped.
  - The index uses the reader's own `readerTopicSignals`, which now takes an
    optional database. It includes the empty-page check the script left out.
  - Name probes add up to five designations per chapter; the five fixed
    common-word queries were dropped. Probe keys are row IDs, never query text.
  - Each chapter reports the chapter columns that still hold later values
    after truncation (`residue`).
- **Tests.** An invented corpus with the M1 mutant (a page join applied
  without its chapter gate) gives differences at Chapters 1–3 and none at 4–5.
  The test fails if the truncated arm is run on the full corpus.
- **Run g, Chapters 1–8.** 0 differences in 458 s (the script took 6–7
  minutes). The residue is presentation-build boundary rows and the book's
  parse boundary; no covered surface reads either.
- **End-to-end mutant.** With `getEntityPage`'s observation gate removed,
  Chapter 4 reported 78 differences (76 pages, 2 searches) and a non-zero
  exit.

## December 6: telling recall not to restate existing claims (R1 screen; fewer tokens, more time; not adopted)

In run f, 21% of claim-recall and gleaning output tokens restated a listed
`existingClaims` entry word for word. R1 added one sentence to both tasks: "Do
not restate any existingClaims entry". The rule was registered before any arm
ran (private fixture `recall-copies-20261206`). R2, a compact tuple list, was
dropped after its Luna screen suppressed real recall.

- **Screen.** One repeat on 24 dev calls (Chapters 3, 4, 6 and 8, run f's
  exact requests). The canary reproduced the recorded output byte for byte,
  and every call completed.

| | control | R1 |
|---|---:|---:|
| output tokens | 108,406 | 91,451 (−16%) |
| decode seconds | 1,681 | 1,847 (+10%) |
| decode rate, recall / gleaning (tok/s) | 64.8 / 63.0 | 50.1 / 46.0 |
| listed copies | 370 | 272 |
| candidate losses / gains | | 286 / 308 |

- **Reading.**
  - Removing copies did not save time. Copied text is what inkling's DSpark
    draft head predicts best, so the remaining output decoded more slowly
    per token. Total model time also rose (2,647 to 3,225 s), though prefill
    is confounded by cache state.
  - Copies fell only 26%. The answers changed widely: 286 control claims are
    missing and 308 new ones appear, each of which would need a reviewer's
    rewording check.
- **Decision.** Not adopted. Under the preregistered rule it cannot pass (b)
  without inspecting 286 losses, and its purpose, saving time, already
  failed. **General lesson:** output-token savings are not time savings when
  the removed tokens are copies. Decode-side levers must be judged on
  measured decode seconds.

    output can therefore plausibly change with timing and history. That is a
    candidate cause of the measured temperature-0 flips on byte-identical
    requests (1 in 8 and 1 in 3). It is a hypothesis, not yet tested.

## December 6: a total order for the lexical name lanes (`agent/lexical-total-order`)

The follow-up left by `agent/retrieval-order`: the exact-designation and
substring lanes of `search_prior_entities` ordered names by first visible
chapter only. Nothing here called a model. Recorded query embeddings were
served back from the decision trail, as in that branch's replay.

- **Where the ties come from.** Run f writes each chapter's names in one
  transaction (one `created_at` per chapter), and never adds a name to an
  already visible chapter. So same-chapter names tie on the lanes' only key,
  `created_at` cannot break the tie, and the plan's row order decided three
  things:
  - which tied names passed each lane's `LIMIT`;
  - the order of cards that are equal on the card sort's keys (exact,
    lexical, semantic distance, first chapter), because that sort is stable
    and falls back to lane order;
  - which alias `selectMatchedPriorDesignation` shows when an entity has two
    names in its first chapter.
- **The six unreproduced lists were not a restore effect.** On a
  `createdb -T` copy of run f's database, which keeps its files, run f's own
  code (`ce3c0c5`) returns the same 844 of 850 recorded lists as on the
  vector-lane branch's restored clone, the same 6 missing and all 850
  replayed lists identical to that replay. A `pg_dump`/`pg_restore` of the
  copy then changed no list in either arm. The recorded tie order moved during
  the run itself, after the probes.

*Change.* `priorNameLanes` (extracted unchanged from the historian) orders
both lanes by earliest visible chapter, then `entity_names.id`, behind
`RETRIEVAL_LEXICAL_TOTAL_ORDER` (default on; recorded in publication
provenance as `retrievalLexicalTotalOrder`).
- *Key.* `entity_names.id` is the lanes' row identity and primary key. The
  entity id is not total: one entity can have several matching names in one
  chapter, and their order is exactly the designation tie above.
- *Append-stable.* Earliest chapter stays the leading key. A later chapter's
  names sort after every name already visible, so they never displace or
  reorder one in a window. Within a chapter the id is arbitrary but fixed,
  and a chapter's names are complete before any probe can see them.
- *A separate flag.* `RETRIEVAL_TOTAL_ORDER` already defaults on and is
  recorded as `true` in runs made with the chapter-only lexical lanes.
  Extending it would give one provenance value two meanings, and would tie
  the lexical A/B, which changes lists, to the vector A/B, which did not.
- *Flag off.* `0` sends the former statements. A one-time check against this
  branch's base sent byte-identical SQL and parameters for four mentions
  under three configurations. On the run f copy, the patched run f code with
  the flag off returned all 850 lists byte-identical to the unpatched code.

*Replay of the 850 recorded probes* (run f code `ce3c0c5` with the same
two-line change; the branch's own code gives the same arm differences):

| Database | Flag 0 equal to recording | Flag 1 equal to recording |
|---|---|---|
| `createdb -T` copy | 844 | 776 |
| after `pg_dump`/`pg_restore` | 844, same bytes | 776, same bytes |
| names' and documents' heaps reversed (`CLUSTER` on `id desc`) | 812 (41 lists changed) | 776, same bytes |

The branch's own code reproduces 777 at flag 0 and 711 at flag 1
(projection drift since run f, as before). Its two arms differ on the same 73
probes as run f's, the restore changes none of its lists in either arm, and
the reversed heaps change the same 41 flag-0 lists and no flag-1 list.

*Every flag-1 difference is a tie broken by the new key.* All 74 lists
that differ from the recording were classified mechanically from traced lane
rows:
- In all 849 probes with lane rows, the flag-1 lanes are in strict
  (chapter, id) order and differ from flag 0 only within one chapter: the
  same chapter sequence, and the same rows below the cut chapter. The rows
  differ in 207 probes. The card sort's other keys and the eight-card cut
  absorb all but 73 of them.
- In all 74 lists, the cards' sequence of sort keys equals the recording's.
  52 lists reorder cards with equal keys. 6 replace a card at the eight-card
  cut with another card of the same keys from the candidate pool. 31 show a
  different `matchedDesignation` for the same entity: in every case both
  names belong to that entity, share its first chapter, and the new one has
  the smaller id. A list can do more than one.
- Of the 6 lists that flag 0 does not reproduce, flag 1 restores 1; the
  other 5 stay different.

*Model-facing.* Yes. Every one of the 74 lists appears in a recorded
identity window request of its chapter, with its recorded card order. 53
change what a window shows (card order or membership); the other 21 change
only `matchedDesignation`, which window priors do not show. Naming requests
show it, through `otherPriorObjects` for new components. In total, 116
recorded requests render a changed list directly: 38 of the 62 window
requests and 39 heading and 39 admission naming requests. Window prior
handles are numbered chapter-wide by first exposure, so a reorder can also
renumber priors in later windows of the chapter: 44 of the 53 window requests
in Chapters 3–8 come at or after a direct change. The first change is in
Chapter 3, and 12,325 of the run's 14,983 recorded requests come at or after
it, so in a closed loop any of them can differ through model outputs. Before
the flag is trusted default-on in a closed loop it needs the standing joint
gates (`.replay-joint-gate.mjs`, and `.replay-batched-gate.mjs` with windows
on) and a closed-loop replay, as the vector lane does. The follow-up register
carries both orders' gate.

*Tests.* `lexical-order.test.ts` pins both statements for each arm through a
real query builder (`drizzle-orm/pg-proxy`): flag on ends both lanes in
`visible_from_chapter asc, id asc`; flag off ends them in
`visible_from_chapter asc`; the arms differ only by the appended key, with
equal parameters. It also checks the flag is on by default in
`search_prior_entities`, and that the vector and lexical flags change only
their own statements. `lexical-order.db.test.ts` (opt-in
`RETRIEVAL_ORDER_TEST_DATABASE`, the shared live-database guard) inserts
generated names with forced ties (12–60 names, 4–14 entities, chapters 1–4
around a scope of 3, two spellings of an exact designation, unpublished
names) in random and reversed heap order. Under the planner's own plan and
under a pinned heap-order scan, both lanes must equal an in-memory reference
of the total order, and the whole search must return the same cards. It
requires ties across a lane's cut and tied cards in the result; in one
40-corpus run, 31 corpora put a tie across a cut and 39 returned cards with
equal sort keys. Without ties, flag off returns the same lanes and cards
as flag on. A fixed case shows the hole: with the flag off, 40 tied names
give different lanes and cards for the two heap orders.
All 10 mutants were killed, each by both files: the id key dropped from the
total-order arm, from the exact lane only and from the substring lane only;
the id descending; the entity id in place of the name id; the id alone; the
keys swapped; the flag defaulting off; and the flag ignored in either
direction. (The mutation runs stopped at the first counterexample instead of
shrinking it.) On run f's 589 names one lane statement takes about 1 ms
with or without the key; performance was not the goal.

## December 6: value ledger, what each stage's GPU time buys (runs f and g, Chapters 1–8)

The throughput ledger prices each stage. This ledger pairs that price with
what the stage contributes to the published corpus. It is read-only, uses
counts only, and is kept privately at
`.data/analysis-tools-20261206/value-ledger-1206.md`. "Equal" claims use the
production dedup key, re-implemented and checked to reproduce production's
removals on all 16 chapter-runs. Unique counts are therefore upper bounds,
because paraphrases are not caught.

- **Extraction passes.** Unique published claims per GPU-hour, including each
  pass's share of review:
  - claim recall: 191 / 188 (runs f / g);
  - observations: 156 / 157;
  - relationships and details: 95 / 106;
  - targeted gleaning: 84 / 78.

  Two thirds to three quarters of published claims come from one pass only.
  Gleaning costs about 95 book GPU-hours for 3.4% of published claims, almost
  all of them unique.
- **Component review.**
  - 43% of components are accepted unchanged, which is 23% of review GPU.
  - Every cheap-looking category still rejects claims: edges 18–24%,
    single-candidate components 38–39%, all-`context` components 50–52%. No
    category can be skipped.
  - A fixed cost of 7–8 GPU-seconds per component makes up 22–33% of review
    time.
- **Naming.**
  - On new entities, 79–80% of heading calls return exactly the heading the
    preceding admission call already implies.
  - On existing entities, 69–70% of calls change nothing. A rule of "skip when
    every name string is known" does not isolate them: 4 and 7 such calls
    still changed a heading or kind.
  - Together these are about 170 book GPU-hours, the least value per hour in
    the pipeline.
- **Identity windows.** 18–22% of referents land on entities that gain no
  claim or connection through Chapter 8.
- **Editorial.** 95–96% of model-written snapshots publish new or changed
  text. It is not a target.
- **Ranked targets** (they overlap, so savings do not add):
  1. Naming: one admission-and-heading call per object.
  2. Late naming for entities that never gain content.
  3. A router for gleaning gaps.
  4. Bounded multi-candidate component review.
  5. Recall referents that repeat a known name string.

  Each needs exact recorded replays, controls and a blinded review of every
  changed decision.

## December 6: Ollama PR #20056 (message-boundary restore points) GPU check: gates pass once a scoring bug is fixed; adoption deferred

The preregistered check took 40 recorded run-f requests. Each was sent as a
primer, then warm, then cold, on the stock v0.40.19 runtime and on a private
build with the PR. Gates: patched cold equals warm on 40 of 40, and at least
5% book model time saved.

- **Speed: pass.** Primer plus warm model time fell 6.7% on the sample. The
  book projection is −5.3%, about 108 GPU-hours. Every patched warm request
  restored a prefix at a message boundary (40 of 40, cached exactly as
  predicted).
- **Exactness: pass after a scoring fix.** As first scored it was 33 of 40,
  on both stock and patched builds, failing on the same 7
  component-review first turns. Those 7 differ only in the tool call's
  `id`. Ollama's chat handler mints a random `call_xxxxxxxx` for every tool
  call (`server/routes.go`), and the harness hashed the whole message. With
  the id excluded, stock and patched cold equal warm on 40 of 40, and stock
  cold equals the recorded run-f answer on 40 of 40. I rechecked this from
  the saved responses (80 of 80 pairs equal, against 66 of 80 with the id
  included).
- **Patched differs from stock on 14 of 40 cold answers.** The PR splits
  prefill at message boundaries even when nothing is cached. Adopting it
  means re-baselining every replay gate and running a private Ollama build
  that conflicts with later releases.
- **Decision.** Not switched now: run h starts next on stock Ollama, and
  changing the runtime would confound it. Revisit after run h, as an
  explicit fork-or-wait decision with the re-baselining cost; upstream may
  merge first.
- **Retraction.** An earlier version of this entry, pushed the same day,
  said "stock inkling is not deterministic, even with no cached prefix". It
  was the tool-call id artifact and is wrong. Drafting state did vary
  between warm and cold on all 40 stock cases (different iterations,
  accepted drafts and depths), yet the generated bytes were identical. That
  includes two long identity-window answers of 2,339 and 6,602 tokens.
  Measured so far, inkling's output does not depend on the draft depth.
- **Note.** The run log warns that the Ollama model store changed during the
  run. I installed the no-draft gemma4 manifest (a 280-byte config blob plus
  a manifest) mid-run. It touches no inkling file, but it should have waited.

## December 6: never-snapshotted pages gated by the page's own claim rows (`agent/snapshot-recovery-gate`)

The zero-snapshot recovery set gave every boundary a full `getEntityPage`
build for each entity without a published snapshot, about half of all
entities, nearly all ending in a no-op. The pipeline-perf assessment found no
exact snapshot-side skip. The exact form is reader-side: answer "can this page
select a claim id?" from the page's own rows, read with the page's own steps.

- **Reader steps for many pages.** `getEntityPage`'s head became
  `resolveReaderPageIdentities` and `presentReaderPageHeads` (page-heads.ts),
  now also used by search result lines. Its statement builders, conditions
  and row mappers became shared helpers. `loadReaderPageClaimMaterial` runs
  them for many pages in a fixed number of statements: own facts and
  aliases, then relationships, then Context rows in one LATERAL statement per
  claim table (trigram index probes, 11–18 ms for 228 pages at Chapter 8).
  It reads one Context row past the article's 24-row cut and withholds the
  Context when the cut falls inside a tie. `getEntityPageSummary` runs only
  the head and snapshot steps.
- **The gate** (`SNAPSHOT_OWNABLE_GATE`, default on). The boundary's
  selection is one function, `boundaryClaimIds`. `pageMaySelectBoundaryClaims`
  asks its ownability question of every claim before deduplication, which
  only removes claims, so "no" proves the full build selects nothing in any
  row order. Order-dependent inputs answer "yes": a tied Context cut, and an
  identity edge in meta prose, whose rendering picks among equally long
  aliases by order. "Yes" only sends the page to the unchanged full build.
- **Exactness evidence.** Clones of runs f and g, Chapters 1–8, base tree
  (df9a515), new tree with the gate off, and on. Every candidate's outcome,
  the inputs and the retractions agreed: 2,639 decisions in the final state
  and 2,648 on clones rewound (later projections retracted) to each
  boundary's own candidates. Every page and summary was byte-identical:
  13,078 slug-and-chapter pairs. No model was called. Gate false positives
  (built, then no-op) were 0–1 per chapter.
- **Speed.** Page builds over Chapters 1–8 fell from 1,295 and 1,353 to 267
  and 275. The pass at Chapter 8 fell from 7.1 s to 2.4 s (g) and 8.7 s to
  2.5 s (f), medians of 3 on a machine running GPU jobs. Fits over Chapters
  2–8 moved from c^1.18–1.30 to c^0.85–0.90. The gate's reads cost about
  0.35 ms per recovery candidate against 26–30 ms per full build. That part
  still grows with the corpus; removing it needs the approved-only
  behaviour change in the follow-up.
- **Tests and mutants.** A fast-check property (any row order) and two
  regressions for the order-dependent inputs; a Context-cut property; an
  opt-in live-database property (`SNAPSHOT_GATE_TEST_DATABASE_URL`) over 30
  generated invented corpora comparing the boundary with the gate on and
  off and every page's material with `getEntityPage` (121 skipped
  candidates, 283 builds, 8 tied cuts, 545 Context comparisons). Nine
  mutants, all killed: the gate ignoring recovery, ignoring contextual
  claims, ignoring a tied cut, or without the meta-prose guard; the cut
  without its tie check or reading only 24 rows; the material without its
  Context stage or with relationships only on their subject's page; and
  the boundary passing no recovery flag to the gate. The compiler
  fingerprints hash snapshots.ts, so the next run's already-built
  boundaries republish from the editorial cache.
- **Review follow-up (same day).** An independent review found no
  correctness bug and reproduced exactness on an adversarial clone of run g.
  It raised three items, all addressed below. Fixing the first exposed a
  quadratic cost in the identity index, also fixed.
  - *Bind-parameter ceiling.* The batched reads bound a few parameters per
    slug, page or member in one statement. Claim material would have failed
    at about 22,000 pages and page heads at about 33,000 slugs (Postgres
    accepts 65,535). Both now read in consecutive batches
    (`readerBatchLimits`: 5,000 slugs; 1,000 pages with at most 8,000
    members), as do the related-topic and Context-name lookups. Results are
    per slug or page, so the batch changes none. A pg-proxy test answers each
    statement from its own parameters: 40,001 slugs and 25,000 pages stay
    under the limit, one unbounded read exceeds it, and both give the same
    heads and material. That includes identity components and relationships
    that cross batch boundaries, and pages that stop early. Four mutants were
    killed: limits too large (two), a relationship dropped across a
    boundary, and components cut at a batch.
  - *Identity index cost.* The same test showed `resolveReaderIdentityIndex`
    scanning every designation and identity row once per component, which is
    quadratic in its seeds (40,001 slugs: 25.7 s unbatched, 4.4 s in batches,
    in the fake). It now groups both by component once, with the same lists
    in the same order: 1.2 s either way.
  - *Multi-member pages were untested.* The live-database fixture never
    confirmed an identity edge or wrote a reviewed duplicate, so dropping a
    non-canonical member's own facts survived. Corpora now carry confirmed
    and merely claimed identity claims, and reviewed duplicates from review
    runs that succeeded or failed. Both review mutants are now killed:
    dropping non-canonical members' own facts, and excluding only the first
    member from Context (`<> context_page.member_ids[1]`). The tally:
    100 skipped candidates, 309 builds, 172 multi-member pages, duplicates
    visible in 29 chapter scopes, 45 gate-decided retractions. Heads and
    material read in batches of two pages equal one batch.
  - *Audit of gate-decided retractions.* The `snapshot_candidates` line
    lists `gatedRetractions` (page entity, claim kind and ID). Skipped
    candidates are not listed; see the follow-up register.
  - *Real corpora.* On fresh clones of runs f and g, every page and summary
    for every slug at Chapters 1–8 (13,078 pairs) hashed the same with the
    previous commit and with these changes. The boundary's 2,639 decisions,
    inputs and retractions were identical with the gate on and off; the gate
    decided 10 retractions. No model was called.

## December 6: a gap router for targeted gleaning does not work (G1, measured, no model)

Targeted gleaning costs about 95 book GPU-hours and yields 3.4% of published
claims. G1 asked whether a mechanical rule could send far fewer gaps while
keeping at least 90% of gleaning's published-unique claims. It read runs f and
g (Chapters 1–8) from the decision trail only, and reproduced the value ledger's
counts exactly (51 and 54 unique claims).

- **No rule holds.** 841 skip rules (29 mechanical predicates and their pairwise
  combinations) were chosen on run f's dev chapters and then frozen. The dev
  picks kept 93% on dev, 73% on run f's held-out chapters and 74% on run g.
  Every rule that kept at least 90% on all three splits still sent at least 195
  of 241 gaps and saved at most 7 book GPU-hours.
- **The gap is not the unit that yields claims.** The response writes its claim
  arrays before `gapResolutions`. In 41 of 46 requests every gap got the same
  disposition, and 22 of 46 requests emitted no claim at all. Across the two
  runs, one emitted claims and the other nothing in 10 of 23 windows, and only 8
  of 237 shared gaps yielded a unique claim in both.
- **The cost is per request.** 41–43% of gleaning's request and review GPU is
  fixed prefill, mostly the whole window's `existingClaims` list (48% of the
  prompt; only a third of it cites a gap block). Even a hindsight oracle router
  saves only 44–47%.
- **Claim recall never received a gap list** (0 of 23 requests per run). The
  list is computed after recall, and recall has no gap contract, so folding
  gleaning into recall (G3) needs a new model-facing contract.

Not queued: the G2 replay. A preregistered rule is in the private report
(`.data/analysis-tools-20261206/gleaning-g1/REPORT.md`) in case it is wanted;
G1 projects it fails its own cost criterion. The remaining levers are listed
in the follow-up register.

## December 6: recall referents that repeat a known string (E1, measured, no model)

About 160 of the roughly 300 entity-recall referents per 8 chapters repeat a
string that a primary referent in the same chapter already carries (runs f
and g, Chapters 1–8). The value ledger asked whether they could be carried
more cheaply.

- **They are not inert.** Their bindings feed six model-facing consumers:
  later identity cards, distinctions, claim-pass `priorReferences`, naming
  packets, component-review cards and editorial inputs. In a counterfactual
  on clones (their alias rows retracted through the adjudication ledger, then
  restored byte for byte), one rendered page-chapter per run changed, and no
  topic, visibility, importance or snapshot candidate. No gleaning gap depends
  on them.
- **Their cost is about 25.5 GPU-minutes per 8 chapters** (run f, measured;
  about 67 book GPU-hours). Half of their window output is forced `same` rows:
  the window must answer every `mustCompare` handle, including earlier
  identical-text referents the model already joined into one entity. Their
  decode cost per token matches other tokens, so drafting does not make these
  rows cheap.
- **A string-specific compact form is rejected on principle.** The "known"
  primary often comes later in the source than the repeat. Showing it as the
  anchor is a selection cue, and the one homonym in the set (a language and a
  place sharing a name, run f Chapter 6) is the case it would push toward a
  false merge.
- **A general arm is preregistered but not built:** one `mustCompare` handle per
  component of the model's own earlier `same` rows. Its projected upper bound is
  about 22 book GPU-hours (1.1%). The rule (joint gate dev set, 20 invariance
  windows, homonym controls, decode-seconds threshold) is in the private report
  (`.data/analysis-tools-20261206/recall-e1/REPORT.md`). Low priority.
- **Side finding.** Naming writes one alias row per reusable member whose text
  differs from the heading, with no deduplication, and editorial inputs receive
  the duplicates (one entity's names list holds 20 entries where 8 are
  distinct). The reader deduplicates them for display.

## December 6: component-review card strip (cr-shape stage C) fails on decision churn

- **Arm.** `COMPONENT_REVIEW_COMPACT_CARDS=strip` removes opaque IDs and
  hashes from component-review cards (`exp/cr-shape`), the smallest change
  to the card bytes. The amendment made it the gating test for every compact
  layout: if strip cannot keep the parity limits, no compact layout will.
  Inkling, run under the job runner on dev Chapters f3, f6 and e6, with a
  same-configuration control (99.7–100% agreement with the recorded
  decisions).
- **Speed passes.** Model time fell 33% (130.6 → 87.9 model-minutes; f3
  −22%, f6 −26%, e6 −44%), and uncached prompt tokens fell 30%.
- **Quality fails the preregistered parity limits after rep 1**, so the early
  stop skipped reps 2–3:

  | rule | measured | limit |
  |---|---:|---:|
  | any decision changes | 11.2% | 8% |
  | recorded owner/subject rejects that the arm accepts (G1) | 18.1% of 149 | 3% |
  | recorded accepts naming another card's participant that change (G3) | 8.4% of 154 | 5% |
  | identity-context reviews that change (G2) | 16.7% of 48 | 5% |

- **Reading.** The IDs on cards are not just cost; the reviewer leans on them
  in exactly the owner and subject decisions G1 targets. Under the amendment,
  no compact card layout goes further on this evidence. The saving is large
  (component review is 38% of model time, so about 12% of a book), so the 99
  changed decisions go to a blinded judgement under its own preregistered
  rule, like the prefix-agent study. That asks a different question (is the
  arm worse, not is it identical), and it cannot reverse this parity result.

## December 6: search's semantic lane shows no detected future-alias bias at Chapter 8 (low power)

- **Question.** The query embedding (`qwen3-embedding:8b`) may have learned
  the book, so typing a later alias could rank its bearer's visible page
  first, making search a spoiler oracle.
- **Method.** A clone of run g at Chapter 8 was queried through the reader's
  own search path. There were 163 queries and 12 byte-identical repeats, one
  GPU job of 20 s wall time. The rule was preregistered, the validity gate
  passed 8 of 8, and the clone was dropped afterwards.
- **Result: `NO_DETECTED_BIAS`.**
  - Future names of the protagonist scored p = 0.12 against shape-matched
    invented names.
  - Future epithets scored p = 0.37 against one-word synonym swaps.
  - None of the 3 future names showed the protagonist among the 15 search
    results.
  - Epithets rank their referent, but their full paraphrases do too. That is
    meaning, not memory.
- **Limits.** Only 3 future personal names exist for pages visible at
  Chapter 8, so a small bias cannot be ruled out. The follow-up stays open
  for a re-run at a later boundary.

## December 6: blinded judgement of the strip arm's changed decisions (unreliable judges; owner/subject direction against the arm)

- **Rule.** The protocol, preregistration and judges were the same as the
  prefix-agent study: DeepSeek v4.1 flash and gpt-6-luna, 3 repeats each,
  with 40 calibration controls. The rule could only support a new
  confirmation, never reverse the parity failure. Cost: $0.17.
- **Calibration failed for both judges.** DeepSeek scored 70% and Luna 77.5%,
  against a threshold of 85%. Their misses were claims both sides had rejected
  for epistemic-label, form or duplicate reasons, which the judge rubric does
  not encode. By rule, the result is "unreliable" and supports no
  confirmation.
- **Descriptively, the owner/subject cut runs against the arm.** Production
  was favoured 20 to 3 (p = 0.0005; about 17 independent claims). 19 of the
  20 are the arm accepting a person's action or speech filed under a topic,
  object or creature card. The judges' measured lenience would push the
  other way. This agrees with the parity failure. The arm's rejects of
  production's accepts of another card's participant were favoured 6 to 0.
- **Decision.** The strip arm and the compact-card line stay closed.
- **Lesson.** A judge rubric that checks only support and ownership can pass
  calibration on one chapter set and fail on another. Future judge studies
  need the reviewer's form and epistemic rules in the rubric, or controls that
  exclude them.

## December 6: where an order-of-magnitude saving could come from (analysis, no model)

A read-only decomposition of the book's roughly 2,070 GPU-hours, from the
throughput and value ledgers and the trail.

- **Floor at today's product: about 765 h.** It covers:
  - writing the published claims and the inventory (about 220 h);
  - review reasoning on accepted candidates (about 180 h, about 450 h at
    measured per-candidate review costs);
  - required window rows (about 100 h);
  - naming, editorial and prose decode (about 125 h);
  - prompt content sent for the first time (about 110 h);
  - embeddings (29 h).
- **Repetition and overhead: about 1,245 h.** Most of it is prompt content
  re-sent within or across chapters (about 950 h).
- **Verdict.** Removing all repetition gives at most about 2.7×. The three
  repetition removals already tested all moved decisions:
  - single-call review;
  - the card strip;
  - the prefix agent.

  The realistic stack without product changes is about 1.6×, and only if every
  untested lever passes. Ten times would need fewer claims per character, no
  per-claim reasoning, and faster tokens.
- **Untested levers, by expected value per test cost:**
  - Fold naming into the identity window (C1). About 400 h gross, about 190 h
    beyond the queued naming arms. Its first screen is a no-GPU
    card-containment check.
  - Product change: publish `critical` and `notable` claims and defer review
    of `context` candidates (C2). Deferred, never deleted. About 255–300 h of
    review.
  - Product change: compile editorial prose on a page's first view (C3).
    About 121 h, plus the planner-slate growth. It would reverse the design
    brief's rule that opening a page never invokes a model.
  - Others, smaller or riskier:
    - pack single-candidate review components into bounded requests (C4,
      60–130 h);
    - late naming (C5);
    - extraction self-check (C6, which resembles the single-call failure);
    - dropping gleaning and recall (C7, a product choice; G1 and E1 measured
      it).

## December 6: no-GPU screens for the top three order-of-magnitude levers

These are read-only measurements on runs f and g, Chapters 1–8, with no
model calls. Figures are given as f / g.

- **C1, fold naming into the identity window: go.**
  - Kill test: is a naming object shown a prior card its identity windows
    lacked?
    - 0 of 525 / 527 objects, against a 10% threshold.
    - This is structural: naming's prior cards are a subset of the windows'
      prior cards.
  - The fold needs a new per-occurrence admission field. The window's
    existing `dk` field is empty on 70% of the members that naming admits
    as reusable, and code may not map one signal onto the other.
  - Projected costs:
    - adding admission, heading and kind to the window: about 8–10 GPU-hours
      per book in compact form;
    - the naming work it would replace: about 400 GPU-hours.
  - Objects that span several windows (about 14%) and existing entities keep
    a heading call.
  - The arm is being built behind a default-off `IDENTITY_WINDOW_NAMING` flag
    and will be validated by replaying the dev chapters.
- **C2, defer review of `context` claims: owner decision.**
  - The editorial planner picked at least one context claim in 60% / 66% of
    plans.
  - About 30% of lead sentences cite only context claims.
  - At Chapter 8, 13 / 11 listed pages have only context claims. They would
    drop out of the index.
- **C3, compile prose when a page is first viewed: owner decision.**
  - 32–37% of editorial GPU time goes to pages the index hides at that
    chapter.
  - 40–46% goes to pages that are hidden or have fewer than 2 claims.
  - Planner calls per chapter do not grow through Chapter 8. Rebuild slates
    do grow, by about +0.5 to +1.0 claims per chapter.
  - Adopting C3 would reverse the design brief's rule that opening a page
    never invokes a model.

## December 7: page-join predicates fail the run-f dev battery (not adopted)

`CLAIM_PAGE_JOIN_PREDICATES=1` (branch `exp/page-claims-2`) teaches
extraction two predicates for the owner's page policy:
`holds_persona` and `transmigrated_into_body_of`. It was replayed on run f's
dev chapters, 3 runs per arm, under the preregistered rule. It is **not** an
adoption candidate.

- **Target missed.** No Chapter 4 request emitted the protagonist-to-body row
  in any run.
- **A control was hit, but by an echo of the demonstration.** The model copied
  the invented demonstration's rows into its answer, including the demo's own
  block ids, with references pointing at real chapter objects. Echoes are 12
  of the 21 page-join rows seen. Whether production's evidence validation
  would drop them is being traced.
- **Passed:** the Chapter 6 persona hold (3 of 3). The reviewer stage also
  passed: page-join controls were rejected under the arm, and holds were
  accepted.
- **Run g batteries withdrawn.** The rule needs both runs to pass, so their
  outcome could not change the verdict. That saves about 4.8 GPU-hours.
- **Next step:** a no-GPU diagnosis of the echo, the missed target, and a
  Chapter 6 parse failure. It ends with a preregistered proposal for a revised
  arm text. The branch is kept unmerged as the record of this arm.

## December 7: what component review rejects (no-GPU studies, runs f and g, Chapters 1–8)

Three independent read-only studies agree on this.

- **Most rejections are misfilings, not falsehoods.**
  - A blind labelling of 150 sampled rejects against the source found 57%
    (Wilson 95% 49–64) are true facts filed under the wrong subject.
    **Corrected below:** a second blind rater puts this at 25%; the two
    differ on one definition.
    Typically a person's action is filed on the item, place or term it
    touches.
  - Only 3% state something the source does not establish.
  - Another 34% looked correctly filed and were rejected for a defect the
    size of a relabel, such as certainty status or a fragment quote. That
    figure is soft: one labeller, one pass.
- **Review cannot move a claim.** Its outcomes are accept, reject and defer.
  - Of the misfiled facts, 45% are also published under the true subject.
  - 36% appear nowhere in the run. That is about 21% of rejects, or roughly
    7% of all candidates. Most are minor scene beats.
- **A refile limited to cards in the same component would rarely help.** It
  has a valid target in 6% of cases. The chapter registry holds the true
  subject in about 86%.
- **No stratum can skip review.** Among 94,738 mechanical strata, none has a
  non-accept rate at or under 5% in both runs.
  - Extraction confidence is 1.0 on every candidate.
  - `context` candidates are rejected as often as the rest.
- **Review is not stable on identical input.** On candidates matched between
  the runs, 10% of decisions differ.
- **Exact-wording variants.** About a third of non-accepts sit in groups of
  the same wording inside one component.
- **Control.** Of 40 accepted candidates, the labeller would have rejected 7.
- **Consequences.**
  - Stop testing cheaper shapes of the current review contract.
  - Next arms: a registry-wide refile outcome, and subject binding at
    extraction. Judge both against source-written labels, not recorded
    decisions.

The reader audit of run g found the matching symptom on pages (person
actions on item pages, speech content on the speaker). It also found the
main cause of duplicate pages: the identity window offers comparison
candidates by shared wording only, and never by the meaning the model wrote
for the referent. Between 6 and 38 referents per chapter were decided with
no comparison row.

## December 7: naming continuation is as fast as predicted and fails on heading churn (not adopted)

`IDENTITY_NAMING_CONTINUATION=1` (branch `exp/naming-continuation`, `d96c7cb`)
sends the heading request as a continuation of the admission conversation, so
the runtime reuses the admission prefix. One run of the preregistered replay
on run f's dev chapters 3, 4, 6 and 8 (309 admission/heading pairs, inkling,
AC power) rejects it. One run may reject under the rule.

- **Speed held exactly.** Every continued heading reused the predicted number
  of cached tokens (309 of 309). Naming model time fell from 117.6 to 77.2
  minutes (−34%; predicted −35%). Heading prefill fell from 3,292 s to 862 s.
- **The baseline reproduced the record** on all 309 pairs, admissions
  included, so the changes below are the arm's and not runtime noise.
- **Headings changed on 35 of 309 pairs (11.3%; limit 3%).**
  - 14: an existing page's new heading was withdrawn (the prior heading is
    kept instead).
  - 13: same text, different heading kind (12 from provisional to name).
  - 8: different text. At least one is a regression under the rule: a named
    person became headed by a form of address.
- **Reading.** Prefix reuse is not free here: with the admission exchange in
  view the model answers the heading question differently. This is the fourth
  December arm where removing repeated prompt text moved about a tenth of
  decisions (single-call review, the card strip, the chapter prefix).
- **Not pursued further.** Folding naming into the identity window
  (`IDENTITY_WINDOW_NAMING`, queued) would replace both naming calls and is
  worth about three times as much. If that arm fails, the 14 withdrawn
  headings are worth a source-labelled look before retrying this one: keeping
  a prior heading may be the better answer.

Private results: `.data/replay-fixtures/naming-continuation-20261206/results/live-2026-12-07T0130/`.

## December 7: why page leads are weak (no-GPU diagnosis, runs f and g at Chapter 8)

One grader read every stored lead on listed pages against a rubric written
first (98 in g, 96 in f) and joined each to its planner, writer and verifier
calls from the decision trail. Flags are one reader's judgment.

- **About 42% of leads are weak or misleading** (g 41 of 98, f 41 of 96;
  Wilson 33–53%). 8–10% are misleading: wrong referent, or more than the
  cited claims say. Defects are spread evenly over page kinds and sizes.
- **Causes, all upstream of the verifier:**
  - *Chapter narration.* The writer packet carries chapter numbers in four
    places. Leads whose claims span several chapters cite a chapter number
    18% of the time in g, against 4% otherwise.
  - *Required context.* The writer is told to name a "required context"
    subject and adds a connection no claim states (45–62% of such attempts).
    The verifier rejects 37–48% of them, against 6% otherwise.
  - *Fallback text.* After a rejection, code publishes the claims joined end
    to end. Those leads are weak or misleading 67–75% of the time.
  - *Forced orientation.* The first sentence must say what the subject is
    even when no claim does, so the writer uses the kind label or name
    metadata. The kind is unknown or wrong on about a fifth of listed pages.
  - *Code overrides the planner.* A regex treats any claim starting with the
    name and "is" as a definition and puts it first; a word list decides
    which claims are momentary. In 42–46% of multi-claim attempts the
    writer's first unit mixes in a claim the planner ranked momentary or did
    not pick. This is language judgment made by code.
  - *Same-name rows.* A row from another page with an equal heading is
    treated as the page's own.
- **Not causes:** the 120-claim cap (only the protagonist reaches it) and the
  previous summary.
- **Cost finding:** 41–45% of planner calls rank a single claim (9–11% of
  editorial GPU time).
- **Not fixable in editorial:** pages with no defining fact at all (18 of 20
  "no definition" leads) and claims already wrong at extraction.
- **Next:** branch `exp/editorial-leads` builds the changes behind flags
  (skip the one-claim planner; drop required context; a slim writer packet
  with no chapter numbers; the planner's ranking stands; no unstated
  category; say a repeated fact once) with a preregistered replay: 24 failure
  pages, 16 controls, a neutral-edit placebo arm, two blind graders.

Private report: `.data/analysis-tools-20261207/lead-quality/REPORT.md`.

## December 7: a second blind rater does not reproduce the 57% misfiling share

A second agent labelled the same 150 rejects and 40 accepts blind, plus a new
sample from dev chapters 3, 4, 6 and 8 (120 rejects, 60 accepts). Labels were
frozen by hash before any disposition or the first rater's labels were opened.

- **Wrong-subject share on the same 150 rejects: 25%** (37 of 150; Wilson
  19–32), against the first rater's 57%. The new sample gives 20% (14–28).
- **The gap is one definitional question, not noise.** All 37 are also
  wrong-subject for the first rater, with the same true subject in 36. The
  disputed rows are true sentences about an agent filed on the object the
  action involves: a thing used, worn, handled or spoken about. The first
  rater calls that a misfiling; the second does not when the object is a
  direct participant. Counting those rows gives 46% in both samples.
- **Agreement:** five-way Cohen's kappa 0.47; wrong-subject yes/no 0.44,
  rising to 0.81 when the participant rows count as wrong-subject.
- **The reviewer sides with the first rater:** its rationale is a subject
  objection for 48 of the 64 participant rows it rejected.
- **This is a page-design policy the source cannot settle:** does a fact
  about what someone did with an object belong on the object's page as well
  as the person's? It is an owner decision.
- **What holds under both raters:**
  - Unsupported claims are rare among rejects (3–4%).
  - About a third of strictly misfiled rejects are published nowhere in the
    run (22 of 61). 16 of those 22 have no card for the true subject, so a
    refile outcome could recover at most the other 6.
  - Review is inconsistent on twins: in 10 cases a rejected candidate's
    content is published under the same card from another extraction pass.
  - Accepts are mostly right: 91 of 100 correct as filed.
- **Consequences.**
  - The refile battery is scored on consensus rows only (37, of which 24 are
    on dev chapters). Participant rows are reported, not scored.
  - The expected recall gain from a refile outcome is smaller than the
    earlier entry implied.

Private report and key: `.data/analysis-tools-20261207/reject-labels-r2/`.

## December 7: why extraction files a person's act on the object it touches (no-GPU diagnosis)

Every reviewed candidate in runs f and g (Chapters 1–8) was joined to the
response item that produced it, and the labelled wrong-subject rejects were
classified. Figures use the first rater's labels; the second rater disputes
the "object is a direct participant" rows (see the entry above).

- **One wrong owner per fact, not one sentence per topic.** Same-wording
  copies under a second owner are 3–7 candidates per chapter. Fixing the
  binding will not shrink the candidate count.
- **The wording is already about the true subject.** In 52 of 70 labelled
  cases with a card for the true subject, the sentence leads with that
  subject. The model writes "person did X to the thing" and then selects the
  thing's ref.
- **It is specific to observation-kind claims.** In the same requests, a
  person-led sentence is filed on the person in 88–97% of structured details
  and relationships, and in 47–50% of observations. The trigger is a
  non-person card named in the quote (70–72% filed on it).
- **The demonstrations teach it (inference, untested).** Every demonstration
  in the four claim phases files every observation on an item; none shows an
  observation owned by a person.
- **The per-topic "enumerate" sentence is a contributor, not the cause.** The
  December 5 arm outputs show removing it barely changed the shape; an
  ownership sentence cut it 64–75% but lost topic facts, because it had no
  converse clause and no demonstration.
- **Lost at extraction:** 44 of 85 labelled cases have no copy under the true
  subject anywhere in the extraction output; 15 have no card at all.
- **Side finding:** 50–62% of claim-recall and gleaning output repeats an
  existing claim's wording verbatim, 24–30% of claim-extraction decode time.
- **Next:** branch `exp/observation-owner` adds one owner sentence stating
  both directions plus a demonstration pair, behind a flag, with a replay on
  dev chapters scored against rows both raters agree on, a neutral-edit
  placebo arm, and a second stage joint with claim recall and review.

Private report: `.data/analysis-tools-20261207/subject-binding/REPORT.md`.

## December 7: why an offered identity candidate is not joined (no-GPU case study)

Every window request and answer of runs f and g was read for the misses the
routing screen listed. Cause assignment is one reader's judgment.

- **About a third of the "offered, not joined" misses are refusals worth
  keeping** (2 of 9 in g, 5 of 13 in f): a chant phrase held apart from its
  deity, and the protagonist's two priors. The reference is inconsistent
  there.
- **Largest real cause: an `uncertain` row that nothing follows up** (3 of 9,
  4 of 13). No stage reads an `uncertain` verdict, and none of the 7
  reference-true rows was joined by Chapter 8.
- **Second cause: the model's own meaning describes the wording** ("X, the
  designation Y gives himself") and then treats X as distinct from Y. That
  covers most "never offered" misses too: the target was in the chapter and
  named in the model's own meaning (3 of 5 in g, 6 of 10 in f).
- **The model compares what it is listed and almost nothing else:** under 1%
  of comparison rows cite a handle not listed for that referent.
- **Position matters:** a true prior listed first is joined 95% of the time;
  listed second to eighth, 10 of 13 (g) and 7 of 16 (f).
- **Correction to the reader audit:** the "Father" prior was shown to the
  later mention, third in its list; that case is a judgment miss, not a
  routing miss.
- **Arms.**
  - Being built: `IDENTITY_UNCERTAIN_PAIR_REVIEW` (branch
    `exp/uncertain-pair-review`) re-asks open `uncertain` rows through the
    existing pair request, without showing the earlier verdict. About 20
    GPU-minutes to test; it can recover at most 3–4 misses per run, and four
    of five asks are true negatives, so false merges are the risk.
  - Specified, not built: a meaning that describes the bearer. It belongs to
    a family of window wording arms that has failed four times, and its
    author read the unseen chapters' cases, so it waits for the placebo floor.

## December 7: how much of the claim store is restatement or scene beats (no-GPU study)

One reader labelled 613 published claims on six run-g pages blind, plus 80
elsewhere. A second rater is running.

- **Half of what extraction emits is never published; a third of what is
  published restates another claim on the same page** (31%, 27–34). On the
  six pages there are 7.5 published claims per distinct fact.
- **About 41% of published claims are momentary scene beats** (35–48), mostly
  on person pages. Durable facts are about a quarter of the large pages.
- **Restatement is born in the later passes.** 64% of claim-recall and
  gleaning candidates that reach review restate an earlier one, and 48% of
  the relationships/details pass's do. That pass is told not to omit a
  relationship because an observation can express it. Claim recall still
  supplies 22% of durable facts, so it cannot be switched off.
- **Gleaning** costs 17% of claim-extraction time for 57 published claims in
  g; none of 28 sampled was a new durable fact.
- **Saving.** Removing restatement with no loss of knowledge: 25–35% fewer
  reviewed candidates, about 13–19% of book GPU-hours. Also moving beats out
  of the claim store: about 28–40%, and that is an owner decision.
- **Six pages hold 53% of all facts and show 8% of them above the fold.** No
  surface reads the tail of a large page except search.
- **Reader defect.** The article's duplicate filter drops 26–30% of stored
  facts. 17–18% of those drops are against a claim in a different paragraph
  or chapter on shared words alone, and 4% of distinct durable facts lose
  every wording that way. A fix is in progress
  (`fix/reader-duplicate-filter`).

Private reports: `.data/analysis-tools-20261207/identity-judgment-gap/` and
`.data/analysis-tools-20261207/claim-granularity/`.

## December 7: second blind rater confirms the claim-granularity shares

A second agent labelled the same 613 claims blind (labels frozen by hash
before the first rater's were opened).

- **Agreement is good:** Cohen's kappa 0.76 on all classes, 0.78 on beat or
  not, 0.90 on restatement of any kind.
- **Restatement:** 32% (first rater 31%); both raters agree on 29%.
- **Beat-class on the six pages:** 61% (first rater 53%); both agree on 51%.
  The gap is one question: whether a restated sensation or errand is a fact
  with repeats or a beat with repeats. Both call those rows redundant.
- **Redundant or momentary under both raters:** 70% of the six pages' claims.
- **Distinct facts:** 64 units (first rater 82); the difference is whether an
  enumeration is one unit or several.
- Both raters are models reading the same sheet, so this measures stability
  of the definitions, not accuracy.

Private: `.data/analysis-tools-20261207/claim-granularity-r2/`.

## December 7: the article duplicate filter collapses only on shared evidence or equal wording (merged)

`READER_FACT_DEDUPE_MECHANICAL` (default on; `0` restores the former filter).
The article's token-overlap rule dropped a fact against any kept fact sharing
72% of its words, wherever it came from. All 75 cross-paragraph drops in run
g at Chapter 8 were read: 50 are different facts (67%, Wilson 55–76), 18 true
duplicates, 7 lost an added detail. The rule now applies only when the two
facts' evidence spans overlap in one source block, or their normalized
wording is equal.

- Run g: kept own facts 1,016 to 1,076; 49 of the 75 return. Run f: 956 to
  998. Spoiler gating is unchanged (identical eligible id sets).
- Visible change is small (26 and 32 pages), because large pages render
  stored chapter updates, not this record.
- Left as follow-ups: the summary-lead rule and the ingestion-side 72% rule
  in snapshot building, which is model-facing and needs a replay.

## December 7: ways to remove restatement before review (no-GPU simulation)

- **The restated sentence is redundant; its typed twin is not.** Removing the
  457 published restatements in run g loses under 1% of real knowledge by
  blind label, but 91 of 222 connected page pairs and 146 of 300 graph edges,
  because the typed detail or relationship carries the endpoint. If the
  surviving claim carries the typed fields, nothing is lost.
- **Best engineering design (not built):** the second pass refers to a
  first-pass observation by id and adds only typed fields, so the twin is one
  candidate; review gains an "accept without typed fields" outcome. About
  60–100 book GPU-hours.
- **Second (not built):** candidates with the same owner and identical
  wording shown to review as one item with its forms. About 40–70 hours.
- **Mechanical collapse stays rejected:** every keep-policy loses 16–107
  accepted claims per eight chapters.
- **Gleaning is not free to drop.** All 109 gleaning-only published claims
  were read: about 9% are new durable facts, including run g's only confirmed
  Chapter 7 persona identity edge. Dropping it saves about 110 hours and is
  an owner decision.
- Together the two engineering designs are 6–8% of the book. They wait
  behind the queued batteries.

Private: `.data/analysis-tools-20261207/restatement-designs/REPORT.md`.
