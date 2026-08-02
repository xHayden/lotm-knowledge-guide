# V3 plan — richer narrative capture + a runnable full corpus

> [!IMPORTANT]
> A follow-up implementation audit found that the performance baseline omits
> failed-attempt time, several projected savings overlap, and the shared
> identity/scene digest crosses incompatible trust boundaries. Read
> [the critique](./critique.md) and
> [the revised roadmap](./revised-roadmap.md) before implementing this proposal.
> The original material below is retained as design history.

V2 works and is provably spoiler-safe, but two things surfaced while running it
to chapter ~7 on a local model:

1. **Coverage is thin.** Every fact must anchor to a single one-line quote, so
   the pipeline only ever sees fragments. It captures true-but-disconnected
   sentences and never the *scene* that links them. Canonical example — the
   **Tarot Club** page carries exactly one observation ("Audrey and Alger are
   the founding members"), and entirely misses that Klein leads it as **The
   Fool**, that they meet in the **gray fog**, and that The Fool wields god-like
   power there. Those facts were extracted, but attributed to Klein / The Fool /
   the gray fog — never to the Club.
2. **It is slow and it gets slower.** Editorial (plan + write + verify) is
   **~58% of wall time**; `entity_resolution` + `identity_review` are **~58% of
   input tokens and grow with the corpus**. Measured per-chapter wall time
   climbed 31 → 60 → 84 min over the first chapters. Extrapolated flat, the full
   1,430-chapter corpus is ~80 days *and rising*.

V3 targets both, and the key realization is that **the same artifact fixes
both**: a bounded, chapter-gated per-entity/per-scene context digest gives the
resolver and editorial better grounding *and* caps the token-growth curve.

Companion docs:

- [`critique.md`](./critique.md) — follow-up evidence-backed implementation
  review;
- [`revised-roadmap.md`](./revised-roadmap.md) — recommended replacement
  sequencing and release gates;
- [`richness.md`](./richness.md) — four directions, full designs, and
  adversarial verdicts; and
- [`performance.md`](./performance.md) — the original measured distribution
  and optimization stack.

---

## Part 1 — Richness: give the corpus a scene/event layer

The atomic-claim-on-a-fragment model *structurally cannot* represent scene
progression. Three layers fix it, cheapest first. (Scores are the adversarial
critic's 1–10 V3-viability rating.)

### 1a. Deterministic scene grouping → broadened attribution (the salvaged core of the owner's idea)
The owner's instinct — build paragraph/scene summaries and use them as
references — was right about the **grouping** and wrong about the **summary**.
The adversarial pass (direction A, 5/10 "mixed") found that a *generated* scene
digest fed to the editorial writer is capped by the per-sentence atomic-claim
verifier, so it cannot add the missing Tarot Club facts — it only adds a
summarization pass to an already editorial-heavy pipeline. **But the
deterministic grouping underneath it is the unlock.** Group a chapter's
contiguous blocks into scenes (break on headings, pack to a char budget — the
6000-char logic already exists in `extract.ts`), then feed the scene's *raw*
block text to the extraction/gleaning phases so a scene's facts attach to
**every registry entity present in the scene**, not just the salient one. No new
model pass; it just widens the attribution worklist. This is what makes the
Club inherit "meets in the gray fog / led by The Fool."

### 1b. Scenes/events as first-class objects (the marquee win — direction C, 7/10)
Promote a scene to a stored object with a bounded, model-authored "what
happened" summary and a **participant set constrained to the chapter-N
registry** (a closed enum — spoiler-safe and high-precision). Rendered on each
participant's page as a *Gatherings / Appearances* strand in the chapter
timeline:

> *Ch5 — the Tarot Club convenes above the gray fog; presiding as The Fool,
> Klein wields seemingly divine authority.*

Authored **once per scene**, rendered on every participant — so cost is bounded
(~1 whole-chapter read per chapter), and it captures the narrative the atomic
method cannot. This is the highest-value reader-quality change in V3.

### 1c. Cross-entity claim rendering (nearly free — from direction D's salvage)
When a claim is a relationship or `same_identity_as` edge between two registry
topics, render it on **both** entities' pages. Deterministic. This alone is why
"The Fool leads the Tarot Club" shows on Klein today but not on the Club.

### Stretch: rolling per-entity narrative digest (direction B, 7/10)
An accumulating, chapter-gated "story so far" lead per entity reads better than a
fact list, but its richness and its spoiler-risk come from the *same* lever
(widening past exact spans), so it must push exact-span, fail-closed grounding
down to the clause level before it is safe. Build it **on top of** the event
layer, not instead of it.

**What we are NOT doing:** a generated scene-summary used as the grounding
*reference* for downstream stages (direction A's digest layer). It costs model
calls without adding verified facts. Keep the grouping, drop the digest.

---

## Part 2 — Performance & scaling

Full table in [`performance.md`](./performance.md). The stack, by leverage:

1. **Delta editorial (headline, ~35–50% of wall time).** Today every entity that
   gains ≥1 claim re-plans and re-writes its *entire* cumulative article. Realize
   only the delta and merge into the prior article. Gate full regeneration on
   stable-claim / identity changes. This is the single biggest lever and it also
   kills editorial's hidden growth for recurring entities.
2. **Deterministic editorial planner (~15–20%).** The plan is just a salience
   ranking of claims; `buildDeterministicEditorialPlan` already exists in the
   code. Make it the default and delete the planner model call.
3. **Deterministic resolver routing (~15% time, ~30% tokens).** Replace the
   non-authoritative per-referent *model* resolver with lexical + vector
   nearest-neighbor blocking feeding the same candidate set; identity-review
   remains the authority and backstops mis-routes.
4. **Bounded prior-context digests (THE scaling fix).** `entity_resolution` and
   `identity_review` grow because they carry ever-larger prior-corpus context.
   Cap each entity's prior context to a fixed-size identity digest → per-chapter
   cost stops climbing. This is what makes 1,430 chapters tractable at all.
5. **component_review: kill the round-trip + batch (~70–85% fewer round-trips).**
   Pre-inject each candidate's evidence + adjacent source into the first request
   (remove the mandatory `get_component_source` tool call), and batch components
   that share source blocks into one review.
6. **Editorial batching + lint-gated verifier (long-tail cleanup).** Batch
   sparse 1–2-claim entities into one editorial call; run the model grounding
   verifier only when the deterministic lint suite is unsure.

### The keystone synergy
> [!WARNING]
> **Retracted** — see [triage.md](./triage.md) A5. One artifact cannot ground
> both identity and editorial: generated prose must never be identity/claim
> evidence. Use three separate artifacts (raw context envelope + typed
> deterministic identity card, which may inform identity; and a generated
> event/editorial projection, which is reader output only). The prior-context
> growth premise is also unproven (triage S1).

Optimization #4's "fixed-size prior-context digest" and richness #1b's "compact
per-entity/scene context" are the **same artifact**. Build one bounded,
chapter-gated per-entity digest and it simultaneously flattens the token curve
and grounds the resolver/editorial. **Build the digest substrate once; both the
perf plan and the richness plan land on it.**

---

## Expected impact

> [!WARNING]
> **Not a committed target** — see [triage.md](./triage.md) M1/M3. These figures
> came from *model-call duration* mislabeled as wall time, omit failed-attempt/
> timeout time (~178 min of editorial timeouts alone), and sum overlapping
> editorial savings. Replace with a per-phase waterfall (revised-roadmap forecast
> policy); treat the multiplier below as directional intuition only.

- **Per-chapter wall time: ~55–65% cut (~2.5–3×).** ~78 min/ch today → a target
  of **~25–30 min/ch**. Derivation in `performance.md`; the irreducible floor is
  the ~20% of raw extraction passes.
- **The scaling curve flattens** — arguably the bigger win. Instead of climbing
  (31 → 60 → 84 min), per-chapter time stays roughly flat, turning the full
  corpus from "~80 days and rising" into a predictable **~25–35 days and flat**
  on gemma (proportionally less on a faster/metered model).
- **Honest caveats:** delta-editorial savings depend on cast recurrence
  (favourable in LOTM but model-dependent); deterministic resolver routing is a
  *quality* trade that leans on identity-review to catch mis-routes; the
  extraction floor caps the ceiling.

---

## Sequencing

**Do performance first — it makes a full run feasible — then richness makes it
worth reading.** They share the digest substrate, so build that once.

1. **Perf foundation:** delta editorial, deterministic planner, resolver
   routing, component_review round-trip elimination. (Baseline ~2.5–3× before
   any richness work.)
2. **The keystone:** the bounded per-entity/scene context digest — flattens the
   scaling curve *and* becomes the grounding substrate for richness.
3. **Richness on the substrate:** scene grouping → broadened attribution (1a),
   scene/event objects (1b), cross-entity rendering (1c).
4. **Stretch:** rolling narrative digest (B) with clause-level grounding.

Each step is independently shippable and independently validated against the
Tarot Club as the standing quality fixture.
