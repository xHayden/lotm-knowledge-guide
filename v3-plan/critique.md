# V3 performance and richness plan — implementation critique

> Status: follow-up engineering review, captured 2026-08-02.
>
> Recommendation: do not implement the original V3 sequence as written. Keep
> its event-layer direction and several low-risk optimizations, but replace the
> shared-digest thesis, prose stitching, unconditional semantic-stage removal,
> and lint-gated verification with the revised roadmap.

## Executive verdict

The plan identifies two real product problems:

1. entity pages do not communicate narrative progression well; and
2. editorial generation is too slow and unreliable for a full-corpus run.

Its proposed solution is not yet safe or measurable enough to ship. The
performance baseline confuses readable model-call duration with wall time,
omits failed attempts, extrapolates corpus-age growth from a small and highly
variable sample, and adds savings from overlapping changes. The richness plan
also conflates identity evidence with generated reader prose, even though those
artifacts have incompatible trust requirements.

The strongest V3 direction is a hybrid:

- retain exact, chapter-gated claims as authority;
- keep a concise stable entity overview;
- add first-class chapter-local event/appearance projections;
- give reviewers and readers a larger raw source-context envelope around exact
  evidence;
- reuse an overview only when its dependencies are unchanged; and
- preserve semantic verification whenever a model synthesizes prose.

## What the live measurements actually show

The sample below uses completed chapters 2–8 from the active ingestion log.
Partial chapter 9 was excluded.

| Measurement | Observed |
|---|---:|
| Readable model-call duration | about 421 minutes |
| Approximate first-to-last model-event duration | about 635 minutes |
| Readable editorial duration | about 255 minutes |
| Writer network retries | 86 at exactly 120 seconds |
| Planner network retries | 3 at exactly 120 seconds |
| Uncounted editorial timeout time | about 178 minutes |
| Summaries falling back after network failure | 15 |

The model ledger intentionally excludes transport failures and cache hits; it
therefore cannot support a table labeled percent wall time without additional
stage timers. See the accounting contract in
[pipeline.md](../docs/pipeline.md#token-accounting).

Adding only the known timeout attempts puts editorial at a minimum of roughly
433 minutes, about 68% of the observed interval. Editorial really is the
largest bottleneck, but request reliability and runaway generation are a much
larger part of it than the original plan recognizes.

Approximate chapter durations were 31, 60, 135, 84, 83, 85, and 157 minutes.
That is not evidence of a monotonic corpus-age curve. Chapters 4 and 8 also
experienced identity-review retry storms. Future measurements must normalize
for source characters, referent count, accepted claims, changed entities,
retry time, and cache state.

## Blocking findings

### 1. Fix editorial timeouts before changing editorial semantics

The writer allows 8,192 generated tokens for a summary capped at 900
characters. In the sample, readable writer output had a p95 around 378 tokens,
while five calls reached the full 8,192-token ceiling. Many errors labeled as
network failures occur exactly at the two-minute AbortSignal deadline, so at
least some may be generation timeouts rather than connectivity failures.

Before introducing delta prose:

- report an end event for every attempt, including elapsed time, abort reason,
  generated-token progress where available, and fallback outcome;
- calibrate a per-unit output ceiling from observed valid responses;
- shadow-test no-reasoning realization after the planner has already selected
  and grouped the claims;
- distinguish connection failure, generation stall, and total deadline; and
- avoid replaying three full two-minute attempts before degrading.

This is a potentially large performance improvement that should also reduce
the number of lower-quality deterministic fallbacks.

### 2. Reuse unchanged summaries; do not incrementally stitch prose

The persisted snapshot stores one summary string and an aggregate set of claim
IDs, not sentence-level claim provenance. The current protocol explicitly
treats the previous summary as a style scaffold rather than factual evidence.
The repository's existing summary research likewise recommends rebuilding from
the complete active claim set rather than prior prose.

The safe incremental rule is:

1. fingerprint the canonical name, kind, selected claim IDs, selected claim
   fingerprints, and projection policy;
2. if that fingerprint is unchanged, reuse the prior overview verbatim and
   skip its writer and verifier;
3. if it changed, perform the existing bounded full rewrite from active
   structured inputs; and
4. add sentence-level provenance before attempting per-sentence mutation or
   caching.

Do not use a periodic every-K-chapters rebuild. Dependency changes, retractions,
identity merges, and name changes should trigger rebuilding directly.

The original delta argument also overstates input growth: the planner receives
the cumulative candidates, but the writer receives at most six selected
realization units. The main opportunity is safely skipping calls, not shrinking
an unbounded writer prompt.

### 3. Keep semantic verification

The deterministic lints detect quotation, meta-prose, repetition, and a few
surface-level location patterns. They cannot prove:

- factual entailment;
- correct claim ownership;
- relationship direction;
- preserved uncertainty; or
- absence of a plausible outside-knowledge addition.

Lint-gating the verifier would weaken a publication boundary. Instead, replace
the current serial one-call-per-sentence loop with one exact-cardinality,
per-article verifier request that returns a verdict for every sentence.

### 4. Do not delete the semantic resolver without redesigning identity review

Lexical and vector search already retrieve a bounded candidate set. The
per-referent model performs the semantic existing/new/unresolved decision and
designation classification; the whole-chapter reviewer receives that
actionable draft and revises it when necessary.

Removing the resolver does not remove redundant authority. It gives the
chapter reviewer worse drafts and may increase its reconstruction turns,
transcript replay, false splits, and false merges. A safer cascade is:

- deterministic fast paths only for structurally unambiguous cases;
- retain semantic resolution for ambiguous and nonlexical continuities;
- measure reviewer corrections by draft origin; and
- redesign the reviewer explicitly before making it the sole semantic owner.

### 5. The claimed corpus-growth digest is unproven

Prior candidate payloads are already bounded: at most eight candidates, short
candidate excerpts, and capped fact/neighbor lookups. Candidate retrieval is
already routed through the HNSW index.

The more credible current growth mechanisms are:

- repeated static prompt and source context per referent;
- increasing earlier-current-chapter candidate context;
- identity-review transcript replay on every tool turn; and
- complete operation replay after transient failures.

Instrument those sources separately before creating a new digest. If identity
needs a compact artifact, it must be a typed, deterministic identity card made
from chapter-visible designations and accepted identity facts—not generated
article or scene prose.

### 6. The keystone digest crosses incompatible trust boundaries

The V3 README says one per-entity/scene digest should ground both identity and
editorial. The richness analysis elsewhere correctly says generated scene
summaries must not ground identity or claims.

Keep three separate artifacts:

1. a raw chapter-local context envelope;
2. a typed, deterministic identity card; and
3. a generated event/editorial projection.

Only the first two may inform identity decisions. Generated projection prose
must never become evidence for identity, claims, edges, or another generated
summary.

### 7. The fragmentation diagnosis is about representation, not model visibility

Extraction already reads roughly 6,000-character target windows with prior
blocks as context. Identity resolution reads a bounded multi-block
neighborhood, and component review receives the target and adjacent blocks.
Evidence can also span adjacent sentences in one source block.

The real gaps are:

- facts are stored and selected as disconnected atoms;
- narrative events have no first-class reader projection;
- the overview and chapter update have tight selection caps; and
- citation UI exposes only the tight quote even though the source block is
  available.

Generated summaries are not needed as an intermediate reference to fix those
problems.

### 8. Audit cross-entity presentation before adding another projection

Reader relationship queries already include rows where the current entity is
either endpoint, preserve incoming/outgoing direction, and supply those
relationships to editorial. Contextual mentions are also assembled separately.

Before implementing V3's proposed cross-endpoint feature, determine whether
the Tarot Club fact is:

- absent from extraction;
- present as a non-edge observation;
- already visible under Connections;
- linked through a chapter-visible designation the overview does not use; or
- merely omitted by summary/timeline selection.

The likely fix may be presentation policy rather than another storage or
extraction mechanism.

### 9. Character windows are not semantic scenes

The existing chunker packs blocks to a character budget; it does not implement
the proposed heading/scene-break segmentation. The EPUB parser also does not
currently preserve every horizontal-rule/asterism divider.

Preserve real source dividers first. Where no divider exists, call the result a
context window and let a bounded event pass propose a contiguous event span.
Do not label an arbitrary 6,000-character packet as a scene.

### 10. The expected savings are double-counted

Delta editorial, deterministic planning, editorial batching, and verifier
skipping all remove portions of the same planner/writer/verifier work. Their
savings must be measured as sequential ablations against the remaining
runtime, not added.

The headline arithmetic is also inconsistent: a 55% cut changes 78 minutes to
about 35 minutes, not 25–30. Do not publish a 2.5–3x target until a waterfall
measurement includes failed attempts and every proposed optimization exactly
once.

## Verdict on the original optimization stack

| Original proposal | Verdict | Recommended change |
|---|---|---|
| Delta editorial | Keep only safe reuse | Reuse when the selected dependency fingerprint is unchanged; otherwise fully rewrite the bounded overview. |
| Deterministic planner | Experimental cascade | The fallback uses regex and surface scoring. Shadow-test on real pages before letting it replace model curation. |
| Deterministic resolver | Reject as written | Keep semantic handling for ambiguous/nonlexical cases and measure downstream reviewer corrections. |
| Bounded prior digest | Split and measure | Never use editorial prose for identity. First prove which input is growing. |
| Component source pre-injection | Adopt | Inject the same exact target and adjacent blocks currently returned by the mandatory source tool. Keep prior-fact tools lazy. |
| Component batching | Bounded experiment | Group only small shared-source components; retain per-component cache and retry isolation. |
| Editorial batching | Lower priority | The current function rejects batches larger than one, and one-GPU decoding may not benefit. Benchmark by provider. |
| Lint-gated verifier | Reject | Batch semantic verdicts per article instead of skipping semantic verification. |

Two smaller factual corrections:

- editorial reasoning=true already maps to low reasoning, so changing the word
  true to low is not an optimization; and
- one component-source tool call can request every candidate in a component,
  so pre-injection removes a normal two-turn minimum rather than an N-call
  source-inspection loop.

## Richness strategy review

### Direction A — scene summaries as references

Keep raw context grouping. Reject a generated digest as an extraction or
identity reference. The extractor already sees the source, and a summary adds a
hallucination-prone intermediary.

Also reject blanket attribution to every entity present in a scene. Presence
does not imply that every action, property, or relationship belongs on every
participant's page.

### Direction B — rolling entity narrative digest

Reject chained prose as factual state. It accumulates drift, complicates
retractions and identity merges, and creates history-dependent results.

The useful part is separating a stable overview from chapter-local progression.
Reuse the stable overview when its dependencies do not change, and render new
event material separately.

### Direction C — first-class events

Adopt after correcting participant routing and grounding:

1. preserve explicit source boundaries where available;
2. otherwise create deterministic context windows, not asserted scenes;
3. run one bounded event pass over raw chapter text and a closed registry of
   chapter-visible topic handles;
4. let the model select participants and roles from that enum, using
   deterministic mentions only as a recall seed;
5. require every event clause and participant role to cite one or more exact
   same-chapter source spans;
6. batch an independent semantic verifier over those clauses; and
7. store accepted events as chapter-local reader projections, never as
   identity, search, or graph authority.

An event can fail open at the chapter level by being omitted. Every clause that
is actually rendered must fail closed.

All generated labels and links must use the designation visible at that reader
chapter, never a later global canonical name.

### Direction D — wider evidence and denser claims

Adopt the context UX; defer another broad densification pass.

Source blocks are already paragraph-shaped. Reader queries join those blocks
but currently select only the exact quote. Show:

- the full source paragraph;
- the exact evidence anchor highlighted within it; and
- previous/next context only through deliberate expansion.

Keep the exact anchor or explicit multi-anchor bundle as the semantic support
record. Do not make a large context window sufficient evidence merely because
the asserted fact appears plausible within it.

The pipeline already has observation, relationship/detail, whole-window recall,
and targeted-gleaning passes. Add another densification pass only after a gap
audit proves that existing facts are absent rather than merely misrouted or
hidden by reader selection.

## Recommended reader information architecture

Separate the reader's questions instead of forcing every kind of knowledge into
one cumulative paragraph:

- **Overview:** identity, stable role, affiliations, and defining
  relationships.
- **Appearances / Events:** chapter-local narrative progression.
- **What changed:** a concise chapter-specific delta.
- **Connections:** typed incoming and outgoing relationships.
- **Evidence:** the exact anchor shown inside its larger source paragraph.

This makes episodic-only chapters useful without forcing an expensive overview
rewrite, and it prevents recurring events from crowding stable orientation out
of a short lead.

## Quality gates

Hard release gates:

- no future-only name, link, participant, event text, or citation context at
  reader boundary R;
- no regression in false merges, false splits, claim ownership, relationship
  endpoints, or uncertainty;
- compiler-assigned provenance for every generated sentence and event clause;
- direct same-chapter support for every event participant role;
- no generated prose used as evidence for another semantic artifact;
- retractions, supersessions, and identity merges remove every stale
  proposition; and
- ingesting chapter R+1 does not alter normalized reader output at R.

Evaluate on a meaningful 10–30 chapter range, not Tarot Club alone. Include:

- sparse entities and high-degree recurring entities;
- people, organizations, places, rituals, and items;
- uncertain and later-confirmed identities;
- pronoun-only or title-only participants;
- chapters without explicit scene dividers; and
- repeated near-identical events.

Measure supported-proposition precision and important-fact/event recall
separately. Also compare overview usefulness, chronology, attribution,
duplication, evidence clarity, reader fatigue, fallback rate, and end-to-end
performance.

## Implementation recommendation

Use [revised-roadmap.md](./revised-roadmap.md) as the proposed replacement
sequence. The original README, performance analysis, and richness directions
remain valuable design history, but their headline estimates and shared-digest
architecture should be treated as provisional.

