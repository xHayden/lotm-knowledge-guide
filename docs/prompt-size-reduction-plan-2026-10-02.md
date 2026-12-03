# Prompt size and prefix-reuse plan

**Status: plan only.** Hayden asked on October 2 for a plan to split prompts
and reduce input sizes after the [local model speed trial](./local-model-speed-trial-2026-10-01.md).
Nothing here is implemented, flagged, or validated. The
[pipeline map](./pipeline.md) is unchanged and must be updated in the same
change as any stage behavior below.

## The problem in one paragraph

Local generation is not the bottleneck; reading the prompt is. On 31B the two
dominant operations (`entity_resolution` 45%, `identity_review` 33% of model
time) prefill at about 100 tokens/s, while calls that reuse Ollama's prefix
cache run at roughly 580–3,700 effective tokens/s. Today almost nothing is
reused, because content that changes on every call is placed *before* content
that never changes, and each resolver call re-sends a chapter roster that is
nearly identical from call to call. The cheapest wins are therefore layout
(what comes first), not deletion.

## Measurements

Sources: the September 22 local 31B session `f229b933` (Chapters 1–5,
timings) and the September 26 Gateway session `cb68fa15` (Chapters 4–19,
request composition on near-HEAD code). Token counts use ~4.1 characters per
token. `prompt_eval_count` includes cached tokens on this runner (a warm
893-token repeat reports 893 tokens and ~20 ms), so cache hits show up in
timing, not counts.

### Entity resolution (current code)

| Part | Median tokens | Same across calls? |
| --- | ---: | --- |
| System message | ~1.6k | Mostly; diverges at the item/non-item response-shape line, then at the appended contract (~0.1–0.3k), whose schema enumerates this referent's candidate handles |
| 9 demonstration pairs | ~2.0k | Yes (two variants: item referents rewrite demo answers) |
| Candidate cards | **~13.6k** | Mostly repeated: 89% of card bytes sent within a chapter repeat earlier calls |
| Other request fields | ~0.7k | No |
| **Messages total** | **~17.7k** (p90 29.8k) | Medians; parts do not sum exactly |
| Tool definitions (in addition) | ~0.3k | Yes |

- A median of 38 cards per call (p90 69, max 91). `selectCurrentResolutionCandidates`
  (`identity-resolution.ts:412`) exposes every distinct earlier referent with
  no count bound; each card's excerpt is up to 2,000 characters (`:1140`), and
  prior cards also carry ~1k characters of `reviewedIdentityContext`.
- On 31B, consecutive resolver calls shared a median **13%** prefix. The
  cache stops inside the system message where the per-call schema begins
  (`withResponseSchemaContract`, `llm/src/index.ts:346`, applied at `:1587`),
  so all nine demonstrations are re-read on every call. The 7 calls that did
  share >50% prefilled at ~3,700 effective tokens/s versus ~104 otherwise.
- Current-chapter cards are re-sorted per referent (`sortCurrentCardSegment`,
  `:360`), so even identical rosters do not form an identical prefix.

### Identity review (current code)

| Part | Median tokens | Scope |
| --- | ---: | --- |
| System prompt + contract | ~1.3k | Static text, but the contract's handle enum and `maxItems` vary per call |
| Tool definitions | ~0.5k | Vary: block-ID enum per chapter; `inspect_candidate`/`inspect_prior_target` present or absent per call |
| `candidates` | **~3.7k** | Per referent; grows through the chapter |
| `reviewedSourceBlocks` | ~0.9k | Grows append-mostly through the chapter |
| `chapterCatalog` | ~0.9k | **Identical for the whole chapter**, but placed last |
| `earlierDifferentObjects` | ~0.5k | Already compacted by `IDENTITY_REVIEW_COMPACT_DIFFERENCES` |
| `priorReviewedDistinctions` | ~0.4k | Per referent |
| `currentReferent` | ~0.3k | Per referent |
| **First-turn total** | **~8.3k** (p90 11k) | |

- Consecutive first turns on 31B shared a **0%** prefix: tool declarations
  render at the start of the prompt, and they change between referents.
- UUIDs are 7.3% and 64-character hashes 8.3% of identity-review message
  text (resolver: 2.0% and 1.3%). They are meaningless to the model and
  tokenize poorly.
- Most conversations are now multi-turn (4–10 messages). **When a turn drops
  the tools array** (content-final phase, repeated-call guard, turn ceiling:
  `llm/src/index.ts:1704, 1804, 1829, 2020`), the whole conversation is
  re-read: median prefill 74.1 s versus 3.4 s when tools are unchanged. On
  31B this happened 84 times in Chapters 1–5, about 1.6 of 21.9 model-hours.

### Ruled out

- Changing `num_ctx` between stages (agent calls send 131,072, `structuredChat`
  sends none) does **not** reload the model on the MLX engine: load time was
  ~0.07 s across all 35 switches.
- Model calls are strictly sequential; there is no concurrency evicting the
  cache within a stage. Extraction calls between resolver chunks do break it.

## Constraints

From [AGENTS.md](../AGENTS.md) and the development principles:

- Every lever below changes what the model is shown, including order alone.
  Each needs a default-on flag whose `0` restores today's request bytes,
  replay of the recorded failures it could affect plus the nearest controls
  (≥3 runs, unanimous, scored at entity level, production key order), and the
  standing joint gate over the **combined** default-on configuration. Flag
  arms have interacted before; single-arm passes are not enough.
- Prefer lossless restructuring. Code may retrieve, order, deduplicate and
  route; it may not decide by itself that a candidate is irrelevant.
  Deterministic candidate drops were the measured root cause of earlier
  subject-binding failures. Anything removed from the default view must stay
  reachable through a model-visible tool.
- Report total tokens and wall time per chapter, not the size of the largest
  request. The [pipeline map](./pipeline.md) already warns that focused
  per-referent comparisons bound each response but repeat earlier objects and
  distinction history, so total context is not linear in chapter size.
- Result caches rotate whenever these modules change (resolver fingerprint
  includes `identity-resolution.ts`; review keys include the transport). The
  first run after each change is a cold rebuild.

## Plan

### Phase 0: measure before changing anything

1. **Prompt economics report.** Extend the read-only `pnpm audit:trail`
   (it already reads model-audit sessions) to report per operation:
   composition by field, shared prefix with the previous request, effective
   prefill rate, and turns where the tools array changed. This replaces the
   ad hoc scripts behind the numbers above and gives every later phase a
   before/after measurement on identical chapters.
2. **Synthetic cache probe** on `gemma4:31b-mlx` and `gemma4:26b-mlx`, with
   no story content: reuse across different suffixes; across an interleaved
   embedding call; across an interleaved different text prompt; effect of a
   changed tool list; and how long a cached prefix survives. Phases 1–2 assume
   single-slot prefix reuse; this confirms it before any model-facing change.
3. Measure how often item and non-item resolver referents alternate, since
   each switch currently breaks the system-prompt prefix.

### Phase 1: cache-stable layout (no information removed)

| Change | What it does | Projected effect (31B, not measured) |
| --- | --- | --- |
| **1a. Keep tool declarations on every turn** | Within a conversation, send the same tools array on every turn; enforce "no more tools" by answering a late tool call with the existing repair/notice instead of deleting the declarations | Removes the ~74 s re-reads: ~7% of 31B time in Chapters 1–5, likely more now that multi-turn reviews are common |
| **1b. Put the per-call contract last** | Keep the static contract preamble in the system message; move the handle-specific schema text to the end of the final user message. `format` still carries the full schema where it is used today | Resolver cache extends from ~1.3k to ~3.6k tokens (system + demos + tools): ~8% of 31B time |
| **1c. Static review tools** | Declare all three identity-review tools on every call, with handle parameters as plain strings validated by the controller rather than per-call enums; the block-ID list becomes run-stable or is validated the same way | Makes the review prefix shareable at all |
| **1d. Chapter-wide content first** | In the review packet, place `chapterCatalog`, then `reviewedSourceBlocks` in block order, before per-referent fields | ~3k of ~8.3k first-turn tokens become cacheable: ~8% of 31B time |
| **1e. Local IDs for opaque strings** | Replace UUIDs and hashes in model-visible cards and tool results with short local handles; the controller keeps the mapping | Opaque strings are 15.6% of identity-review text and 3.3% of resolver text; the saving is somewhat less after short handles replace them |

Notes:

- The tool enums and the schema enum are prompt guidance, not grammar: tool
  turns omit `format`, and the contract is documented as prompt-grounded.
  Replacing enums with controller validation keeps the existing repair path
  as the enforcement mechanism. Validate that repairs do not rise.
- 1a must not let the model keep calling tools indefinitely; reuse the
  existing turn ceiling and repeated-call guard, only without deleting the
  declarations.
- The item/non-item split (system line and rewritten demo answers) is a
  second prefix variant. Either accept one re-read per switch or move the
  item-specific instruction into the per-call suffix; the latter is
  model-facing and must replay the item-continuity fixtures.

### Phase 2: resolver chapter roster (largest single lever)

Today each resolver call carries a per-referent, re-sorted copy of almost the
whole chapter roster. Restructure the request into:

1. static prefix: system text, demonstrations, tools (Phase 1);
2. **chapter roster**: every current-chapter card with its excerpt, in stable
   first-seen order, appended to as new referents are resolved, so each call's
   roster extends the previous call's byte for byte;
3. per-referent suffix: the referent and its source context, its prior-chapter
   cards (per-referent retrieval), the code-computed ranked list of in-scope
   current handles (preserving today's relevance ordering as a hint), and the
   handle-specific contract.

- **Content stays the same:** the model already sees every earlier referent
  today. What changes is position, handle stability, and that relevance
  ordering moves from card order into an explicit ranked list. Those are
  real model-facing changes; the salience and continuation arms were
  validated against card order, so their recorded failures and controls must
  be replayed.
- **Projection:** per-call uncached input falls from ~14–18k to ~2–4k
  tokens, with one roster prefill per chunk. That would remove most of the
  resolver's 45% share on 31B, roughly a third of total model time.
  Unmeasured; Phase 0 must first confirm cache behavior.
- **Optional 2b:** many current-card excerpts overlap the same adjacent
  blocks. They could be replaced by block references into one chapter source
  section. This is riskier, because it asks a local model to cross-reference
  across a long context. Attempt it only if Phase 2 leaves the roster too large.

### Phase 3: splitting prompts (evaluate, do not assume)

Splitting is only a saving when it removes content the model rarely needs
*and* the shared part stays cached. Candidates, in order:

- **S1. Lazy candidate detail in identity review.** Default to the
  catalog-style group list plus `requiredComparisons`, and let the model fetch
  a group's evidence with the existing `inspect_candidate` tool. This targets
  the 3.7k-token `candidates` field. It is lossy by default but model-retrievable.
  Measure added turns against saved tokens.
- **S2. Two-step resolver shortlist.** First call: a compact roster with
  names, kinds and block IDs. Second call: excerpts only for the model's
  shortlist. The model routes and code serves. Consider this only if Phase 2
  falls short. Name-only first passes reproduce the lossy-card failures noted
  in the [training-data audit](./training-data-audit.md).
- **S3. Per-pair identity comparisons.** Not recommended. It multiplies
  calls and loses joint reasoning, and the per-referent conversation is
  already the right unit once its prefix is cached.

## Validation and rollout

For each phase, as a separate change and commit:

1. A mechanical test asserting the intended invariant. For example, the
   static prefix is byte-identical across a chapter's referents, or the
   roster of call *n+1* extends that of call *n*. This checks layout, not
   meaning.
2. The Phase 0 report on recorded chapters, before and after, comparing
   tokens and effective prefill.
3. Model-facing gates on **31B**, and on `gemma4:26b-mlx` if the hybrid
   resolver is still under consideration, because smaller prompts can change
   26B's behavior in either direction:
   - standing joint gate with item-continuity cases;
   - the Chapter 7 identity-and-kind controller trial (v14 controls), 3 repeats
     unanimous;
   - recorded failure/control replays specific to the change.
   Use the trial setup recorded in the speed-trial doc: the restored September
   21 database, the historian stub, and `LLM_CHAT_PROVIDER=ollama`.
4. A backed-up chapter-range run (for example Chapters 1–10) with per-chapter
   wall time, then Hayden's reader pass before any change is treated as
   shipped.

**Proposed flags.** All default-on only after validation; `0` restores today's
bytes.
- `AGENT_STABLE_TOOLS` (1a)
- `RESPONSE_CONTRACT_LAST` (1b)
- `IDENTITY_REVIEW_STATIC_TOOLS` (1c)
- `IDENTITY_REVIEW_CHAPTER_FIRST` (1d)
- `MODEL_VISIBLE_LOCAL_IDS` (1e)
- `RESOLVER_CHAPTER_ROSTER` (2)

**Recommended order:** Phase 0 → 1a and 1b (smallest semantic surface,
clearest measured waste) → 1c, 1d and 1e → Phase 2 → Phase 3 only if needed.

## Expected outcome

**Combined projection (unmeasured):** if Phase 1 and Phase 2 hold and compose,
31B could go from ~5 to roughly 2–2.5 model-hours per chapter. The per-lever
estimates overlap and do not add linearly. The `gemma4:26b-mlx` resolver
hybrid from the speed trial would come on top of that.

**Remote cost:** the same reordering should also help Gateway prompt caching,
which the [compact-history validation](./identity-compact-history-validation-2026-09-24.md)
found strongly affected the reported remote charges. That bears on the ~$10 full-run
target if Luna remains in use.

## Open questions for Hayden

- Is a larger first resolver call per chunk acceptable in exchange for much
  smaller later calls?
- Should the 26B resolver hybrid wait until after Phase 2, so it is validated
  on the final prompt shape?
- Is there a per-chapter time target? For example, under an hour per chapter
  would require Phase 2 plus a faster resolver model, not layout alone.
