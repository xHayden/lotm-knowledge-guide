# Window-batched identity decisions: offline prototype design (December 2, 2026)

Status: **design plus Phase 0 measurements. Nothing here changes production.**
The current pipeline remains defined by [pipeline.md](./pipeline.md). Background
and the measurements that motivated this design are in
[project-history.md](./project-history.md#direction-set-on-december-2).

## Why

The reviewed-identity design decides one referent at a time:

- Each referent costs ~127k input tokens, and ~93% of it repeats content
  already sent earlier in the same chapter.
- Each review shows ~42 candidates, compares ~6, and judges ~0.6 the same.
- Chapters have 23–110 referents, so a chapter costs 3–14M input tokens. The
  whole-run target is ~130k per chapter.
- The resolver and identity review agree on new/existing/unresolved 88–90% of
  the time. Naming admission and kind review re-read the same evidence.
- The most common run-stopping stall: a referent proposes joins to two
  different published prior entities. The controller correctly refuses, but
  the contract has no legal way to say "these priors look like duplicates".
- A smaller fine-tuned model needs a bounded decision with compact output to
  learn.

The proposal: decide windows of ~20 referents against one shared, cacheable
context. That context holds the chapter source, the referent inventory, and
each prior candidate rendered once. The model still makes every co-reference
and naming judgment. Code only retrieves, deduplicates by exact equality,
orders, chapter-gates, routes, and checks coverage and schema.

## Current-state map (verified December 2)

| Concern | Owner | Prototype |
| --- | --- | --- |
| Prior candidate retrieval, ≤8 per referent | `historian.ts:635-731`, called per referent at `identity-resolution.ts:1094-1103` | Reuse unchanged |
| Resolver request, call, cache key, degrade | `identity-resolution.ts:737-1065`, key `:921-936` | Not used: no resolver draft is shown |
| Review items and chapter-wide `pN` handles | `identity-review.ts:204-297`, `:1203-1218` | Reuse |
| Comparison packet and controller readiness | `identity-review-comparisons.ts:148-421`; `ready()` at `:471`, incompatible priors at `:546` | Replace with a window controller |
| `inspect_prior_target` | `identity-review-comparisons.ts:623-756` | Reuse its body; cache each result once per chapter |
| Partition validators | `finalDecisionSetIsValid` `identity-review.ts:412`; `assignmentPartitionIssues` `:501` | Reuse as a second check |
| Distinction ledger | `buildReviewedIdentityContext` `identity-context.ts:166` (called at `ingest.ts:1047`); loader `identity-context-data.ts:46` | Reuse persistence. The loader and `historian.ts:759` reject more than 8 entities, so a chapter-union loader is needed |
| Naming admission | `identity-review-naming.ts:40-134` | Replace admission with the window's designation output; keep the heading call |
| Kind review, materialization, receipts | `identity-review-kind.ts`, `identity-review.ts:698-823` | Reuse unchanged |
| Orchestration | `extract.ts:3026` (resolve), `:3145` (review) | One flagged branch, Phase 3 only |
| Transport | `numContext` already exists (`llm/src/index.ts:533`, `:1607`); agent default 131,072 (`:167`); agent `numPredict` 12,288 (`:1781`) | No transport change needed |

## Request shape

Everything before the window part is byte-identical across a chapter's
windows, so a prefix cache can reuse it. Key order is fixed in code, never
copied from jsonb, which alphabetizes keys.

1. **Tools:** one tool, `inspect_prior_target{prior, query}`, declared on
   every turn and never dropped. Tool declarations render at the start of the
   prompt, so changing them shared a 0% prefix between referents, and dropping
   them forced a full re-read: a median prefill of 74.1 s versus 3.4 s
   ([prompt-size plan](./prompt-size-reduction-plan-2026-10-02.md)).
2. **System message:** a fixed prompt reusing clauses already validated in
   identity review, naming, and the resolver (conjunctions, items). Handles
   are pattern-typed (`^r\d+$`, `^p\d+$`), not per-window enums, because the
   response schema is rendered into the system message.
3. **Shared prefix (one user message):**
   - `chapter`
   - `priors`: the union of every referent's candidate set, deduplicated by
     exact entity ID and ordered by first exposure. Each card holds a short
     handle, name, kind, first chapter, designations, excerpt, origin and
     latest reviewed history.
   - `priorDistinctions`: existing recorded differences as `[pA, pB, ch]`.
   - `source`: every block as `{b, text}`.
   - `referents`: in source order, as `{r, text, kind, b, quote,
     candidates:[pN], exact:[pN]}`. No resolver draft.
4. **Window part (varies):**
   - `decided`: earlier windows' accepted rows, appended in order.
   - `decide`: this window's referent handles.
   - `mustCompare`: pairs selected mechanically by exact string equality or
     the `exactMatch` flag.

**Windows:** target 20 referents (15–25), cut only between source blocks. A
chapter with 25 or fewer referents is one window. There is no overlap: every
window sees the full source and inventory, and earlier decisions carry forward.

## Output and controller

```json
{"decisions": [{"r": "r23", "same": ["p4"], "ifNoPrior": "new", "dk": "name", "dt": "Klein", "m": "≤20-word meaning"}],
 "pairs": [{"a": "r23", "b": "p9", "rel": "different", "why": "≤15 words"}],
 "priorDuplicates": [{"priors": ["p4", "p9"], "via": "r23", "why": "≤20 words"}],
 "reopen": [{"r": "r5", "why": "≤15 words"}]}
```

- `same` plus `ifNoPrior` mirror today's group semantics
  (`identity-review-comparisons.ts:924-930`), so the existing group-to-decision
  code applies.
- `m` feeds the reviewed-occurrence history that later chapters see.
- `priorDuplicates` is the missing legal signal. It is recorded as a private
  proposal for the adjudication path, never a merge.
- Output is ~60 tokens per referent. A ceiling of 8,192 gives ~4× headroom for
  a 25-referent window.

Mechanical checks (each routes work back to the model; none is a semantic
judgment):

1. **Coverage:** exactly the window's handles, once each.
2. **Handles in range:** every unjoined `mustCompare` pair has a `pairs` row.
3. **Priors per component:** at most one published prior in each identity
   component (union-find over the chapter, keyed by entity ID).
4. **Acyclic chains:** then re-run `finalDecisionSetIsValid` and
   `assignmentPartitionIssues`.
5. **Designations:** consistent with the decision, and a new object needs a
   label.
6. **Recorded differences:** a join across an earlier `different` pair needs a
   fresh `pairs` row.

Failure routing:

- Transport, empty, output-budget or parse failures: whole-window retry under
  the existing three-retry contract.
- Controller issue: one feedback turn that names the row, both entities and
  the legal alternative. Example: "r23 joins p4 and p9, two published
  entities. Join at most one; if they are the same entity, list them in
  `priorDuplicates`." Row-coordinate feedback recovered the targeted case 3/3,
  versus 0/3 with today's feedback.
- Still invalid: keep the valid rows that do not depend on invalid ones, and
  re-decide the invalid referents in one residual window.
- **Decisions reserved for Hayden** (the prototype measures them only):
  - A referent the residual window cannot settle would be `deferred`:
    private, visible to later referents, and queued for re-decision. That
    relaxes today's fail-closed stop.
  - Joining a prior that appears in the chapter union but outside the
    referent's own candidate set.

## Phase 0 measurements (no model judgments)

### Prior-union size

Measured from the latest recorded resolver run per chapter in the live corpus
(`entity_resolution_decisions` joined to `historian_tool_invocations`;
priors deduplicated by exact `entityRef`; characters, not tokens):

| Ch | Referents | Cards shown today | Distinct priors | Source chars |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 41 | 810 | 0 | 9,079 |
| 2 | 53 | 1,732 | 24 | 12,889 |
| 3 | 78 | 3,415 | 44 | 12,486 |
| 4 | 82 | 3,907 | 64 | 14,795 |
| 5 | 56 | 1,817 | 57 | 13,992 |
| 6 | 56 | 1,822 | 65 | 12,655 |
| 7 | 55 | 1,830 | 70 | 12,306 |
| 8 | 88 | 4,325 | 99 | 15,207 |
| 9 | 68 | 2,769 | 115 | 13,320 |
| 10 | 60 | 2,082 | 94 | 11,009 |
| 11 | 23 | 437 | 76 | 11,332 |
| 12 | 48 | 1,377 | 81 | 10,289 |
| 13 | 26 | 533 | 73 | 10,432 |
| 14 | 65 | 2,405 | 110 | 13,700 |
| 15 | 52 | 1,742 | 108 | 10,462 |
| 16 | 84 | 3,899 | 150 | 17,414 |
| 17 | 67 | 2,747 | 124 | 11,711 |
| 18 | 95 | 4,963 | 132 | 12,499 |
| 19 | 58 | 2,090 | 108 | 13,013 |
| 20 | 110 | 6,417 | 206 | 15,128 |
| 21 | 72 | 3,087 | 164 | 11,299 |

The query and its output are kept privately in `.data/identity-batched-eval/`
(`phase0-prior-union.sql`). The Phase 1 freezer replaces it with a typed audit
command. Findings:

- **Today the same content is sent many times.** Chapter 20 shows 6,417 cards
  to decide 110 referents. Its 206 distinct priors are rendered as 308
  variants.
- **Prior history dominates card size.** In Chapter 20,
  `reviewedIdentityContext` is ~970 characters per card and the excerpt ~300.
  Rendering each prior once gives a prefix of ~80k tokens for Chapter 20 and
  ~35–40k for a typical chapter (estimate at ~4 characters per token). That is
  about twice the design agent's first estimate.
- **The union grows with the corpus**, from 24 priors at Chapter 2 to 206 at
  Chapter 20. Later in the book a single chapter-wide prefix will reach the
  131k context window. Phase 2 therefore needs a second arm: shared prefix of
  source plus inventory, and each window's own priors (~60–100) in the window
  part. Compare its accuracy and prefill cost against the chapter-union arm.

### Prefix cache on Ollama 0.40.19

Synthetic registry text only (no novel text), one fixed tool declared,
temperature 0, seed 42, `num_ctx` 131,072, each model unloaded before its cold
request. Raw results, the probe script and two failed attempts are in
`.data/identity-batched-eval/cache-probe-*`.

| Model | Prompt tokens | Cold prefill | Same prefix, new last message | Append-only turn | Decode at this context | Recall |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `gemma4:31b-mlx` | 50,686 | 469 s (108 tok/s) | 17.8 s | 0.86 s | 5–9 tok/s | 3/3 |
| `gemma4:26b-mlx` | 50,686 | 75 s (675 tok/s) | 3.3 s | 0.25 s | 20–29 tok/s | 3/3 |
| `inkling-2-mini:26b-a5b-nvfp4` | 39,340 | 48–79 s (500–820 tok/s) | 0.6–0.9 s | 0.9–1.0 s | 34–80 tok/s | 3/3 at 512 output tokens |

Findings:

- **Prefix reuse works on this runtime for all three models.** An append-only
  turn costs about a second, compared with 1–8 minutes cold. Append-only is
  the cheapest shape. That supports carrying `decided` forward in order rather
  than rebuilding the window part.
- **31B's cold prefill did not improve** with Ollama 0.40.19. It is still
  about 108 tokens/s, matching October's ~100 on 0.32. Decode was 5–9 tokens/s
  at ~50k context, so a 110-referent chapter (~6,600 output tokens) would
  need 12–22 minutes of decode alone. On Hayden's call (December 2: "32b is pretty much always too
  much"), the prototype uses the two sparse models, `gemma4:26b-mlx` and
  `inkling-2-mini`, with 31B only as an optional reference arm. This does not
  change the production default.
- **inkling's tokenizer** produces about 22% fewer tokens for the same text.
- **inkling generates tokens that are never returned.** Visible answers were
  about 20 tokens, but `eval_count` was 85–125 with no `thinking` text, under
  both `think: false` and `think: "none"`. With a 96-token ceiling, one answer
  came back empty (`done_reason: length`). Its output ceiling must leave
  headroom for these hidden tokens. What they are is not visible through the
  API; this is a recorded gap.
- **Two failed attempts.** Node's `fetch` aborts after 300 s without response
  headers, and Ollama sends none until a long prefill finishes, even when
  streaming. Offline harnesses must use the repository's Ollama dispatcher or
  `node:http`.
- **Not measured:** whether the cache survives interleaved requests with
  other prefixes (extraction, kind review) on the same model, and recall on
  real chapter text. The synthetic recall test is a capability smoke check,
  not semantic validation.

## Offline evaluation

- **Inputs:** frozen privately under `.data/identity-batched-eval/`. For each
  chapter, the recorded referents, candidate cards and entity refs, plus
  source blocks. Drop the reference run's resolver draft
  (`initialDecision`/`initialTarget`). Serve tool calls from
  `Historian.createReadOnly` (`historian.ts:401`) at boundary N−1.
- **Mode:** open loop. Chapter N sees the reference corpus as of N−1, so errors
  do not compound and today's duplicates appear as real priors.
- **Reference:** published Chapter N bindings, canonicalized through the reader
  identity index, plus a `defects.json` that Hayden confirms. It covers the four
  "Nighthawk" pages, "Original Klein" across three pages, the protagonist's
  heading, and "Klein and Benson" as a wrong alias. Each defect has paired
  controls that must stay distinct (Original Klein vs Klein, Benson vs Klein).
  The reference is not gold: every disagreement is triaged.
- **Keeping labels out:** the freezer writes `inputs/` and `labels/`
  separately. The runner reads only `inputs/`. Scoring runs after responses
  are sealed by hash. A mechanical leak test asserts that requests contain no
  Chapter N entity IDs, case IDs or defect terms.
- **Metrics:** entity-level pairwise F1 within each chapter; prior-link
  agreement by canonical entity; defect fixes and control regressions;
  duplicate-signal precision; nominal and uncached input tokens; output
  tokens; wall time including retries; feedback turns; residual windows;
  accuracy by position in the chapter; errors on pairs that cross a window
  seam. Three repeats per window, scored at entity level, unanimous to pass.

**Stop criteria:**

- **Go from Phase 1 to Chapters 1–20:**
  - ≥95% of windows parse-valid on the first attempt;
  - no silently dropped referent;
  - at most one residual referent per chapter;
  - entity-level F1 ≥ 0.90;
  - no output-ceiling hit.
- **Adopt for integration:**
  - Chapters 1–20 reach F1 ≥ 0.95 on non-defect referents;
  - triaged disagreements net in favor of the batched path;
  - at least half the listed defects are fixed;
  - 0 control regressions (3/3);
  - residual referents ≤1%;
  - median uncached input ≤80k tokens per chapter.
- **Stop early:** Chapters 1–5 show F1 < 0.85, residual referents > 5%, or any
  duplicate false positive on a control.

## Phases

- **Phase 0 (no model judgments):**
  - Freeze inputs and measure prior unions (done above).
  - Probe prefix caching with synthetic content.
  - Write the leak test.
- **Phase 1:**
  - Chapters 3 (the September 19 failure: 48 referents, ~58k tokens) and 19
    (the incompatible-prior stall), on `gemma4:26b-mlx` and
    `inkling-2-mini:26b-a5b-nvfp4`, 3 repeats each. Keep the request
    byte-identical across the two models, so only the model changes.
  - New files: a pure request builder shared with replay, a window controller,
    a runner with a per-window cache, and an eval runner and scorer under
    `packages/ingest/src/audit/`.
  - Tests:
    - the prefix is byte-identical across windows;
    - key order is fixed;
    - every controller check fires;
    - residual routing drops nothing.
- **Phase 2:**
  - Chapters 1–20 on the better Phase 1 model. Record exact weights and
    quantization: the inkling build is NVFP4, not MLX.
  - Optional reference arm: `gemma4:31b-mlx` on the same chapters, only if a
    disagreement needs a stronger local comparison.
  - The window-local-priors arm, and a seam arm that re-decides each window's
    last three referents.
  - Re-express the validated per-referent cases as windows: the joint gate,
    item continuity, Chapter 7 v14 controls, Chapter 21 rank scope, the potion
    and formula case, and the naming controls.
- **Phase 3:**
  - Integrate behind `IDENTITY_BATCHED_WINDOWS`, default off.
  - Rebuild Chapters 1–20 closed loop in a scratch database restored from the
    December 2 archive, then Hayden's reader pass.
  - AGENTS.md's default-on with `0` rollback applies only at adoption.

## Risks

| Risk | Evidence | Measure |
| --- | --- | --- |
| Long-context accuracy | On September 19 a ~58k-token whole-chapter request returned empty content or exhausted the output ceiling. Adding the full chapter source once gave three empty responses ([curation findings](./training-data-curation.md)). Both ran on Ollama 0.32 | Empty-response rate, F1 by prefix size and position |
| Prefix outgrows the context | The union grows from 24 to 206 priors by Chapter 20 | Window-local-priors arm |
| Window seams | A vague early referent is named later | Errors on pairs that cross a seam; `reopen` rate |
| Output ceiling | The 12,288-token exhaustion on September 19 | Output tokens against the ceiling; p99 under 50% |
| Validated per-referent fixes regress | Joint gate, item continuity, naming controls | Each re-expressed as a window, 3/3 at entity level |
| Duplicate-signal false positives | Original Klein and Klein are distinct | Precision on controls |
| Cache eviction under interleaved work | Reuse measured only for consecutive requests | Uncached tokens per window during a real chapter |
| Hidden output tokens (inkling) | 65–105 unreturned tokens per short answer | `eval_count` against visible output; ceiling headroom |
| Training contamination | Benchmark chapters carry reference labels | Exclude them from every training export |
