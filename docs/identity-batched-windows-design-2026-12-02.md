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

## Phase 1 measurements (December 3)

**Setup.**

- Code: `pnpm audit:identity-batched freeze|run|score`
  (`packages/ingest/src/audit/identity-batched-*.ts`).
- Inputs: frozen privately for Chapters 1–21 in
  `.data/identity-batched-eval/ch1-21-20261203/`. Labels are kept separate,
  and the mechanical leak check passed.
- Requests:
  - about 20 referents per window, cut at block boundaries;
  - `num_ctx` 131072, `num_predict` 8192, up to 2 repair turns;
  - thinking off unless a row says otherwise.
- Repeats: one per row, except v4 and v5 on Chapters 6, 12 and 17 (three
  each). See the determinism note below.
- Scoring:
  - F1 is entity-level and pairwise, measured against the published binding.
  - "Prior links" counts referents whose prior, or new entity, agrees with the
    published binding.
  - The published binding came from Luna-era runs. It is a reference, not
    gold.

**Representation iterations on Chapter 3 (dev chapter), `gemma4:26b-mlx`:**

| Version | Change | Failed windows | Repairs | Deferred | Prior links | P | R | F1 | Wall |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| v1 | Bare `same` lists | 0 | 0 | 0 | 71/78 | 1.00 | 0.65 | 0.79 | 53 s |
| v2 | Inline candidate names; lexical `earlierMentions` | 0 | 0 | 0 | 67/78 | 0.82 | 0.73 | 0.77 | 64 s |
| v3 | `m`/`cmp` comparison rows; required `mustCompare` rows | 2 | 7 | 34 | 35/44 | 0.55 | 0.60 | 0.57 | 310 s |
| v4 | `hm` must say what the candidate is; candidate kinds shown; joined handles exempt | 1 | 6 | 23 | 45/55 | 0.70 | 0.74 | 0.72 | 573 s |
| v4, think low | | 1 | 8 | 24 | 51/54 | 1.00 | 0.50 | 0.67 | 33 min |

In the batch shape, 26B matched mostly on surface wording. It joined Church of
Evernight to Evernight Goddess, and a department to a different university. It
copied names into `hm`. It refused required comparisons, so repairs churned and
windows were deferred. Thinking made this slower without fixing it.

**`inkling-2-mini:26b-a5b-nvfp4`, v4, thinking off:**

| Chapter | Role | Windows | Calls | Nominal input | Output | Wall | Prior links | P | R | F1 | Duplicate signals |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 3 | dev | 4 | 4 | 166k | 8.6k | 201 s | 73/78 | 0.92 | 0.95 | 0.93 | 0 |
| 19 | held out | 3 | 4 | 197k | 9.0k | 258 s | 56/58 | 0.94 | 0.79 | 0.86 | 1 |
| 8 | held out | 4 | 4 | 221k | 8.0k | 253 s | 80/88 | 0.89 | 0.70 | 0.78 | 0 |
| 14 | held out | 3 | 4 | 220k | 12.5k | 303 s | 59/65 | 0.80 | 0.77 | 0.78 | 2 |
| 20 | held out | 5 | 7 | 601k | 16.5k | 519 s | 99/110 | 0.86 | 0.91 | 0.89 | 2 |

Across these 19 windows, none failed and nothing was deferred. The largest
output was 3,538 tokens, 43% of the ceiling. Fifteen windows were accepted on
the first attempt (79%, below the 95% bar). All four repairs were the
one-prior rule:

- Two were the corpus's Beyonder / Beyonders duplicate, and the model then
  reported it in `priorDuplicates`.
- One was pound / gold pound, joined across windows.
- One was "Klein and Benson", marked same as both Klein and Benson. The repair
  feedback offered only "keep one, mark the other uncertain, report a
  duplicate". The model followed it: it kept Klein and reported **Klein ~
  Benson as a prior duplicate**. That is a false positive on a named control,
  and a stop-early signal under the criteria below. The feedback caused it,
  which is what v5 changes.

Nominal input counts cached prefix tokens: Ollama reports cached and fresh
prompt tokens together.

**Triage of held-out disagreements** (Claude's reading of the source, not yet
confirmed by Hayden):

- **Batched miss from what the model was shown:**
  - "Audrey's father" (Ch 8): an exact-name prior was never compared. Its
    production card had `exactMatch` false.
  - "Daly" / "Spirit Medium" and "two-floored bungalow" / "Welch's rented
    place" (Ch 14): name/description pairs in nearby blocks that share no word
    were never suggested.
- **Batched judgment error:**
  - "Klein and Benson" joined to Klein (Ch 20), plus the duplicate signal
    above.
  - An address joined to its street (Ch 20).
  - A five-pound note joined to the currency (Ch 20).
  - A second "Nighthawk" joined to Dunn Smith (Ch 14). This follows a corpus
    defect: Dunn's page carries "Nighthawk" as a designation, and the reference
    makes the same join for the first "Nighthawk".
- **Reference questionable, batched plausible:**
  - "Gatekeeper" kept apart from Ince Zangwill (Ch 19): a class title, not the
    person.
  - A greeting phrase kept apart from the deity (Ch 8).
  - "Beyonder" as the concept, not the serial killer (Ch 20).
- **Corpus prior duplicates, either link defensible:** Beyonder / Beyonders,
  Church / Church of Evernight, pound / gold pound.
- **Unresolved:** a ghost ship joined to an earlier three-masted sailboat;
  "Keeper of the Sea"; "The Fool" as the tarot card or Klein's persona; "hidden
  god"; and the grade/label pairs of Ch 19.

**v5** (built from the triage of Chapters 8, 14, 19 and 20):

- Exact-name routing adds priors whose name or designation equals the text
  under the pipeline's `normalizeIdentityText`.
- `earlierMentions` adds earlier referents in the same or the preceding block
  ("nearby").
- Repair feedback for two priors lists the alternatives neutrally (one of
  them, something else such as a group or part, or a duplicate pair).
- One scope sentence: a house is not its street, a coin is not its currency,
  and a group named together is not either member.

**v4 / v5 / v5 without nearby, inkling, thinking off** (F1 / prior links). For
v5, Chapters 6, 12 and 17 were fresh and 8, 14, 19 and 20 were dev. The
no-nearby arm was chosen after seeing all seven, so all seven are now dev:

| Chapter | Referents | v4 | v5 | v5 without nearby (= v6) |
| --- | ---: | --- | --- | --- |
| 6 | 56 | 0.837 / 53 | 0.837 / 55 | 0.889 / 55 |
| 8 | 88 | 0.780 / 80 | 0.759 / 82 | 0.714 / 79 |
| 12 | 48 | 0.864 / 42 | 0.864 / 42 | 0.889 / 42 |
| 14 | 65 | 0.784 / 59 | 0.917 / 62 | 0.945 / 64 |
| 17 | 67 | 0.792 / 61 | 0.741 / 59 | 0.745 / 59 |
| 19 | 58 | 0.857 / 56 | 0.824 / 56 | 0.857 / 56 |
| 20 | 110 | 0.886 / 99 | 0.932 / 102 | 0.933 / 99 |
| Mean F1 / links of 492 | | 0.829 / 450 | 0.839 / 458 | 0.853 / 454 |

On the chapters fresh to v5, v5 tied v4 on 6 and 12 and lost on 17. Its
gains are on the chapters its changes came from.

- **v5 fixed:**
  - "Audrey's father" now reaches its prior, through exact-name routing.
  - The bungalow joins Welch's house.
  - "Klein and Benson" stays apart from both, with no duplicate signal (the
    neutral repair feedback).
  - The five-pound note stays apart from the currency.
  - The second "Nighthawk" stays apart from Dunn.
  - Iron Age joins Fifth Epoch.
- **Daly / "Spirit Medium":** the pair the nearby arm targeted. With nearby
  mentions on, v5 still split Daly. Without them (v6), both Daly mentions
  join the reference prior.
- **Still wrong in v5 and v6:** "No. 3 Zouteland Street" is joined to the
  street.
- All the fixes above hold in v6 (checked per referent).
- **Window format** across all v4/v5 inkling runs:
  - none failed and none deferred;
  - peak output was 3,538 tokens, 43% of the ceiling;
  - first-attempt acceptance in the no-nearby runs was 18/23 windows (78%).
- **Repairs in the no-nearby runs:**
  - three were one-prior conflicts (Beyonder / Beyonders twice; "Klein and
    Benson" as both, after which the model chose neither);
  - two removed comparisons with later-window handles;
  - one was an incomplete window answer.

**Determinism.** The 18 repeated runs (v4 and v5 on Chapters 6, 12 and 17)
were byte-identical in every request and output, including when interleaved
with other arms. The consolidation runs also reproduced the no-nearby window
outputs byte for byte (7/7 chapters). On this runtime (Ollama, inkling NVFP4, the 42+retry seed
ladder), extra repeats measured nothing. That does not show marginal flips
are impossible elsewhere, so three repeats stay required before an adoption
claim.

**Where recall is lost (v5 without nearby, seven chapters).** 87 of 492
decisions (18%) have an empty `cmp`. Among the reference joins the run
missed:

| Miss type | No row for the needed handle | `different` | `uncertain` | Handle never shown |
| --- | ---: | ---: | ---: | ---: |
| Prior link (18) | 10 | 3 | 2 | 3 |
| Within-chapter pair (28) | 21 | 3 | 4 | — |

Fifteen of the 21 pair omissions are within a single window. The dominant
failure is omission, not wrong judgment. The model often writes a correct
meaning `m`, but no comparison row for the handle that would join it, so the
referent defaults to new. Nearby retrieval did not change that: the no-nearby
arm lost Ch 8 and did not restore Ch 17, which refutes the idea that nearby
mentions crowded out the right comparison.

**Consolidation turn (not adopted).** After the windows, one more user turn
lists the entities formed by the model's own decisions. Each entity shows up to
six members with their meanings, and a new entity also shows its retrieved
candidate priors. The model may join entities, or link a new one to a prior.
The window outputs were byte-identical to the no-nearby runs, so this turn was
the only variable.

- **v1, bare `merges`:**
  - Mean F1 0.801. F1 fell on 6 of 7 chapters; only Ch 8 rose (0.714 →
    0.813).
  - Of 60 merges, 24 agree with the reference and 35 do not.
  - Many disagreeing rows give the model's own reason that the pair is
    distinct. Examples: "Red Moonlight Street is a street, not the crimson
    moon"; "r17 is Klein and Benson as a pair; r61 is Benson alone". The format
    could not report a checked pair as different, and code joined every row.
  - It did find real misses: Dunn and the gray-eyed policeman, the four
    grade/danger-label pairs, the bronze mirrors, Leonard and the young
    officer, and the Captain.
- **v2, a `same | different | uncertain` verdict after each reason; only same
  joins:**
  - Run with verified window reuse (below).
  - Mean F1 0.863, against 0.853 without the turn. The gain is all from Ch 17
    (0.745 → 0.857): the Captain joins Dunn Smith, the young officer joins
    the young police inspector, and Tingen joins Tingen City.
  - It lost Ch 8 (0.714 → 0.702) and Ch 14 (0.945 → 0.912), and changed
    nothing elsewhere.
  - It marked v1's correct joins uncertain (the mirrors, the airship, the
    Storm).
  - It spent its 60-row cap re-checking pairs already joined (three chapters
    hit the cap).
  - It added a part/whole join (Seventh Unit with Special Operations
    Department) and a handle slip (a ghost-ship row citing another entity's
    handle).
- **Decision:** an extra pass for +0.01 mean F1 from one chapter, with new
  false joins of a known shape, is not supported. `--consolidate` stays
  available offline, with both versions recorded.

**v6** is v5 without the nearby mentions. Its window requests are
byte-identical (sha256, 23/23 windows) to the recorded no-nearby runs, so
those results are v6's.

**Tooling:** `run --reuse-windows RUN_ID` skips a window call only when the
rebuilt request hashes equal to the recorded one under the same model,
thinking and window size. Otherwise it aborts. The run records `reusedFrom`.

**Held-out (v6, Chapters 4, 10, 16 and 21; not used for iteration before this
run):**

| Chapter | Referents | Windows | First attempt | Peak output | Wall | Prior links | P | R | F1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 4 | 82 | 4 | 4 | 1,835 | 220 s | 77/82 | 0.94 | 0.71 | 0.81 |
| 10 (×3) | 60 | 3 | 3 | 2,422 | 167–188 s | 57/60 | 0.93 | 0.97 | 0.95 |
| 16 | 84 | 4 | 2 | 2,431 | 365 s | 81/84 | 0.98 | 0.93 | 0.96 |
| 21 | 72 | 3 | 2 | 2,769 | 280 s | no reference | | | |

- **Overall:** mean F1 0.905 over 4, 10 and 16, and 215/226 prior links.
  First-attempt acceptance was 11/14 windows (79%). None failed and none were
  deferred. Ch 10's three repeats were byte-identical.
- **Chapter 21 cannot be scored.** The published corpus ends at Chapter 20,
  so the reference binds none of its 72 referents. Its F1 of 0 is not a
  measurement. The scorer now reports `referenceBound` so this is visible.
- **Repairs:** the corpus's Beyonder / Beyonders duplicate in Chapters 16 and
  21, and the "civilian staff member" / "civilian staff" pair in Chapter 16.
  The repairs passed.
- **Omission again:**
  - Ch 4 left `cmp` empty on 48 of 82 decisions.
  - All five of its prior misses have an empty `cmp`, though the meaning was
    right. In four, the reference prior was the first candidate shown:
    George III, the brass revolver twice, and God of Craftsmanship → God of
    Steam and Machinery. For Tingen → City of Tingen it was the second.
  - Ch 4's pair misses include the revolver pair, and Roselle Gustav with
    "first Consul", "Consul" and "Emperor Caesar".
  - Ch 16's "Blackthorn Security Company" has the meaning "current name of the
    small mercenary squad", but no row for that prior.
- **Control failure (Ch 10):** "original owner of this body" was marked same
  as p1 (Zhou Mingrui, the protagonist). This is the Original-Klein-vs-Klein
  control and must stay distinct, so it is a judgment error on a named defect
  shape.
- **Known residual:** "No. 36 Zouteland Street" joined to the street (Ch 16),
  the same shape as Chapter 20's address.
- **No reference binding, batched plausible:** Awwa joined to Awwa County;
  "Tribunal" joined to tribunals.
- **Reference questionable, batched plausible:** "Enmat beer" kept apart from
  Enmat, and "Southville beer" from Southville. The reference joins each
  pair.
- **Unresolved:**
  - Diary-like notes joined to the earlier notes.
  - "Nighthawk" as Klein's cover, joined to a Nighthawk prior. This is the
    corpus's four-page defect.
  - Police / Public Security Officers.
  - "Zoeterland" / "Zouteland" spelling variants kept apart.

**Against the stop criteria:**

- **Going to Chapters 1–20** needs ≥95% first-attempt windows and F1 ≥ 0.90.
  The held-out mean F1 (0.905) clears the F1 bar on average, but Chapter 4
  does not (0.81), and first-attempt acceptance is 79%. The one control
  failure would stop an adoption claim.
- **Early-stop criterion:** a duplicate false positive on a control. It was not
  triggered. The only `priorDuplicates` signals were the corpus's Beyonder /
  Beyonders (Chapters 16 and 21) and civilian staff member / civilian staff
  (Chapter 16).
- **The first-attempt bar may not be reachable on this corpus.** Most repairs
  are the model correctly meeting a corpus duplicate (Beyonder / Beyonders)
  that will recur in every chapter until the corpus is cleaned. Whether a
  passed repair on a known duplicate should count against the bar is
  Hayden's call.

**v7: required rows for the top two retrieved priors (reverted).**

- **Motivation:** across the ten scored v6 runs, 16 prior misses had the
  reference prior shown but got no row for it. It was ranked 1st in 7 of
  them, 2nd in 4, and 4th to 7th in 5. Only 46% of decisions compared their
  top-ranked candidate at all.
- **Change:** `mustCompare` added the top two candidates in their recorded
  rank order. This is selection only: the model still decided every row.
- **Chapters:** all dev; 4, 10 and 16 became dev when their triage
  motivated the arm.

| Chapter | v6 F1 / links | v7 F1 / links | v7 P / R |
| --- | --- | --- | --- |
| 4 | 0.810 / 77 | 0.829 / 80 | 1.00 / 0.71 |
| 6 | 0.889 / 55 | 0.780 / 53 | 0.76 / 0.80 |
| 8 | 0.714 / 79 | 0.500 / 78 | 1.00 / 0.33 |
| 10 | 0.950 / 57 | 0.645 / 57 | 0.87 / 0.51 |
| 12 | 0.889 / 42 | 0.846 / 41 | 0.79 / 0.92 |
| 14 | 0.945 / 64 | 0.791 / 59 | 1.00 / 0.65 |
| 16 | 0.955 / 81 | 0.825 / 77 | 1.00 / 0.70 |
| 17 | 0.745 / 59 | 0.667 / 59 | 0.76 / 0.59 |
| 19 | 0.857 / 56 | 0.667 / 55 | 0.91 / 0.53 |
| 20 | 0.933 / 99 | 0.766 / 96 | 0.92 / 0.66 |
| Mean (10 chapters) / links of 718 | 0.869 / 669 | 0.732 / 655 | |

- **Empty `cmp` went to zero, and no window failed.** First-attempt acceptance
  rose from 27/34 to 31/34 windows (79% → 91%), mostly because Chapter 20 lost
  its repairs. Peak output rose to 3,828 tokens (47% of the ceiling).
- **The model answered the required rows, mostly with different.** Over the
  608 decisions of Chapters 4–19, prior rows rose from 353 to 1,222, but prior same rows
  only from 252 to 259. Rows against earlier referents fell from 357 to 133,
  and their same verdicts from 196 to 113.
- **The required prior rows crowded out within-chapter comparisons.** That is
  where recall collapsed. Prior-link agreement also fell slightly
  (669 → 655 of 718).
- **The omission analysis overstated recoverability.** A missing row is not a
  latent same: when forced to compare, the model usually said different.
- **Ch 10's original-owner control failed identically under v7.** Its own
  `hm` describes p1 as "Zhou Mingrui / Klein Moretti, the original owner of
  the body". The p1 card is only "Zhou Mingrui" with no designations, and no
  Original-Klein prior exists at Chapter 10. The conflation is the model's
  judgment, in the corpus's known defect shape.
- **A new control regression:** Chapter 20's "Klein and Benson" became same
  as p1 (Zhou Mingrui). v6 keeps it a new entity.
- **Reverted to v6.** Arm commit `df296ac`; its runs stay recorded under
  `identity-batched-prompt-v7`.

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
