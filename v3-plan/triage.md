# V3 critique triage

Triage of [critique.md](./critique.md) against the code and the measured log.
Bottom line: **the critique is substantially correct. Adopt
[revised-roadmap.md](./revised-roadmap.md) as the live V3 plan.** The original
[README.md](./README.md), [performance.md](./performance.md), and
[richness.md](./richness.md) stand as design history, with the specific
corrections recorded here. Verdicts: **Accept** / **Accept w/ nuance** /
**Push back**.

## Measurement & forecasting

| # | Finding | Verdict | Reasoning |
|---|---|---|---|
| M1 | "% wall time" is really % of *model-call duration*; omits failed attempts, timeouts (~178 min), and cache hits | **Accept** | Correct and important. The ledger excludes transport failures by contract (`docs/pipeline.md#token-accounting`). My `performance.md` table is mislabeled; true editorial share of the observed interval is ~68%, and reliability/runaway is a big part of it. Phase 0 stage timers are the right fix. |
| M2 | The 31→60→135→84→83→85→157 curve is not a clean corpus-age growth; ch4/ch8 had identity-review retry storms | **Accept w/ nuance** | The *evidence* was confounded and the *mechanism* I named (unbounded candidate context) is wrong (see S1). But the underlying concern — per-chapter cost rising with corpus via transcript/context growth — is still real and worth instrumenting, which the critique itself agrees with. |
| M3 | Savings are double-counted; 55% of 78 min is ~35 min, not 25–30; don't commit to 2.5–3× | **Accept** | My aggregate summed overlapping editorial changes and the arithmetic was inconsistent. The honest form is a per-phase waterfall (baseline remaining → measured change → new remaining), which the roadmap's forecast policy specifies. My "~2.5–3×, ~25–30 min/ch" answer should be treated as directional intuition, not a target. |

## Architecture & safety (the blocking findings)

| # | Finding | Verdict | Reasoning |
|---|---|---|---|
| A1 | Fix editorial **timeouts** before changing editorial semantics (86 writer retries at the 120s deadline; 8,192-tok ceiling vs p95 378; runaway generation) | **Accept** | High-value and I missed it entirely. This becomes Phase 1: per-attempt terminal records, a calibrated output ceiling, distinguishing connection/stall/deadline, and bounded failover instead of three blind 2-min retries. Likely the single biggest *real* speedup. |
| A2 | Delta editorial should be **reuse-when-unchanged**, not incrementally *stitch* prose | **Accept** | Decisive: the snapshot stores one summary + aggregate claim IDs, **no sentence-level provenance**, and the prior summary is a style scaffold, not evidence. So "realize the delta and merge into prior article" is unsafe as written. Correct rule = fingerprint deps → reuse verbatim or full bounded rewrite from active claims. The win is *skipping calls*, not shrinking the ≤6-unit writer prompt. |
| A3 | Keep semantic verification; **batch** it, don't lint-gate it | **Accept** | Lints can't prove entailment, claim ownership, edge direction, or preserved uncertainty — gating them off weakens a publication boundary. Replace the serial one-call-per-sentence loop with one exact-cardinality per-article verdict call. Strictly better than my proposal. |
| A4 | Don't delete the semantic resolver without redesigning identity review | **Accept** | I under-weighted that routing (lexical+vector) only *retrieves candidates*; the model still makes the existing/new/unresolved + designation decision that seeds the reviewer. Removing it hands the reviewer worse drafts → more turns, false merges/splits. Cascade (deterministic fast paths for unambiguous only; keep semantic for ambiguous; measure reviewer corrections by draft origin) is correct. |
| A5 | The keystone "one digest grounds identity **and** editorial" crosses incompatible trust boundaries | **Accept** | This is the core flaw in my synthesis, and the critique is right. Keep **three** artifacts: raw context envelope + typed deterministic identity card (may inform identity) and a generated event/editorial projection (reader output only, never evidence). My "build the digest once, both land on it" thesis is retracted. |
| S1 | The corpus-growth *digest* is unproven — prior payloads are already bounded (≤8 candidates, capped lookups, HNSW-routed) | **Accept** | My "bounded prior-context digest = THE scaling fix" rested on a wrong assumption. The credible growth sources are repeated static prompt/source per referent, identity-review transcript replay per tool turn, and full operation replay after failures. Instrument those first; an identity *card* (typed, deterministic) is the artifact, not generated prose. |

## Diagnosis & richness

| # | Finding | Verdict | Reasoning |
|---|---|---|---|
| D1 | Fragmentation is a **representation** problem, not model *visibility* | **Accept** | My premise "the pipeline only ever sees fragments" is wrong: extraction reads ~6,000-char windows with prior context, identity reads a multi-block neighborhood, component review gets adjacent blocks. The real gaps are atomic storage/selection, no first-class event projection, tight overview/update caps, and citation UI showing only the tight quote. This reframes richness away from "feed wider context to extraction." |
| D2 | A 6,000-char packet is **not** a scene; the chunker/EPUB don't do scene segmentation or preserve dividers | **Accept** | Preserve real source dividers (headings/asterisms) first; where none exist, call it a *context window* and let a bounded event pass propose the span. Don't assert an arbitrary packet is a scene. |
| D3 | Reject **blanket attribution** to every entity present in a scene | **Accept** | Presence ≠ ownership. The right mechanism is the event object with model-selected participants+roles from a closed chapter-visible enum, each role citing an exact same-chapter span — not fan-out of every fact to every co-present entity. |
| D4 | **Audit** the Tarot Club path before adding cross-entity fan-out | **Accept w/ nuance** | Reader relationship queries already include both endpoints + direction and feed editorial, so the gap may be presentation policy, not a missing feature. Nuance: this audit is cheap and *diagnostic* — I'd pull it forward to Phase 0/1 (it may reveal the whole Tarot-Club fix is selection/rendering, the cheapest possible outcome) rather than waiting for Phase 4. |
| D5 | Direction C (first-class events) is the keeper, with participant-enum + clause-level fail-closed grounding | **Accept** | This matches my 1b; the critique adds the safety rigor I hand-waved (fail-open at chapter, fail-closed per rendered clause; chapter-visible labels only; projection tables outside identity/search/graph). Adopt as specified. |

## Optimization-stack verdicts (agree with the critique's table)

- **Component source pre-injection — Adopt.** Minor factual correction accepted: it removes a normal ~2-turn minimum, not an N-call inspection loop (one tool call can request every candidate).
- **Deterministic planner — experimental cascade, shadow-test first** (it's regex/surface scoring). Accept; also accepted: `reasoning:true` already maps to *low*, so that was never an optimization.
- **Component batching / editorial batching — bounded, benchmark by provider** (the batch fn currently rejects >1; single-GPU may not benefit). Accept.

## What I'd add on top of the roadmap (minor)

1. **Pull the Tarot-Club path audit (D4) into Phase 0.** It's pure diagnosis and may collapse a chunk of the "richness" work into a presentation fix. Cheapest thing on the board; do it before designing storage.
2. **Keep the reader IA as the north star.** The critique's five-question page (Overview / Appearances / What changed / Connections / Evidence) is a better articulation than my "rolling digest" and should anchor the richness phases.

## Reconciliation

- **Live plan:** `revised-roadmap.md` (Phase 0 baseline → Phase 1 editorial reliability → Phase 2 quality-preserving call elimination → Phase 3 identity context → Phase 4 larger context/UX → Phase 5 first-class events → Phase 6 experimental).
- **Retracted from my README:** the single-keystone-digest synergy (A5) and the committed ~2.5–3× / 25–30 min target (M3).
- **Survives intact:** the event-layer direction and the reader IA; several low-risk optimizations (component pre-injection, per-article verifier batching, reuse-when-unchanged).
