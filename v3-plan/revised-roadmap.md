# V3 revised roadmap

> Status: recommended replacement sequencing following the implementation
> critique in [critique.md](./critique.md).

## Goals

1. Make full-corpus ingestion materially faster and more reliable.
2. Improve entity pages from disconnected facts to useful, chapter-safe
   narrative context.
3. Preserve identity precision, semantic grounding, uncertainty, and spoiler
   boundaries as hard constraints.
4. Make every claimed saving reproducible through end-to-end measurement.

## Non-goals

- Generated prose will not become identity or claim evidence.
- The semantic verifier will not be replaced by surface lints.
- Lexical/vector similarity will not become identity authority.
- Arbitrary periodic rebuild thresholds will not substitute for dependency
  tracking.
- A tiny single fixture will not define pipeline quality.

## Artifact and trust boundaries

V3 should maintain three deliberately separate inputs:

### Raw context envelope

- current-chapter source blocks;
- exact evidence anchor or explicit anchor set;
- bounded surrounding source context; and
- deterministic block/span references.

This is the shared substrate for semantic review and reader citation context.

### Identity card

- chapter-visible designations;
- kind and identity state;
- compact accepted identity facts; and
- opaque entity/component handles.

This artifact is typed and deterministic. It may help resolver/reviewer
efficiency but does not replace exact source inspection or semantic authority.

### Event/editorial projection

- generated overview or event prose;
- compiler-assigned claim/span provenance;
- chapter-visible participant labels; and
- projection/version dependencies.

This is replaceable reader output. It never feeds identity, claims, edges, or
another generated artifact as evidence.

## Phase 0 — trustworthy performance and quality baseline

### Work

- Add stage-level elapsed timers around extraction, candidate retrieval,
  resolution, identity review, component review, publication, snapshot input
  assembly, editorial, verification, and indexing.
- Emit a terminal record for successful and failed model attempts with elapsed
  time, failure/abort class, input/output counts when available, retry number,
  chapter, and entity/component context.
- Report cold and warm runs separately.
- Record cache hit rate, retry time, fallback rate, and first-attempt success.
- Normalize chapter metrics by source characters, referents, accepted claims,
  reviewed components, and changed entities.
- Freeze a representative 10–30 chapter evaluation range.

### Exit criteria

- End-to-end time reconciles closely with the sum of measured stages and known
  waits.
- Failed attempts are included in stage and operation totals.
- A reproducible baseline report contains p50 and p95 chapter time, tokens,
  attempts, fallbacks, and quality scores.
- No aggregate is labeled wall time when it contains only readable model-call
  duration.

## Phase 1 — editorial reliability before semantic redesign

### Work

- Diagnose the 120-second writer failures as connection, stall, token runaway,
  or total-deadline failures.
- Calibrate the realization output ceiling from valid response length and unit
  count.
- Shadow-test no-reasoning writer realization after the planner has already
  supplied the content structure.
- Replace repeated long blind retries with bounded, observable failover.
- Keep the deterministic article as a safe fallback, but track every fallback
  as a reader-quality loss.

### Exit criteria

- Writer first-attempt completion materially improves.
- Timeout minutes and deterministic summary fallbacks materially decline.
- Grounded-proposition precision and reader preference do not regress.

## Phase 2 — quality-preserving call elimination

### Work

1. Persist the selected overview dependency manifest.
2. Reuse the prior overview when its canonical name, kind, selected claims, and
   selected claim fingerprints are unchanged.
3. Fully rewrite from active structured inputs when that manifest changes.
4. Batch every article's sentence verdicts into one exact-cardinality semantic
   verifier call.
5. Pre-inject component target blocks and bounded adjacent source context.
6. Keep optional prior facts and neighbors lazy.
7. Bulk-load current/previous entity page inputs and batch safe snapshot writes.
8. Narrow presentation hashes to visible names and actually selected
   disambiguating facts.

### Exit criteria

- Reused overviews are byte-identical to the prior accepted projection.
- Every newly generated sentence still receives semantic verification.
- Retraction, supersession, name-change, and identity-merge tests rebuild all
  affected projections.
- Performance savings are reported sequentially against the remaining runtime.

## Phase 3 — reduce repeated identity context without weakening authority

### Work

- Deduplicate raw source neighborhoods and let several referents point into the
  same block-indexed context packet.
- Make identity-review manifest paging adaptive to the remaining context
  budget.
- Checkpoint controller-owned inspection/revision state so a transient failure
  does not replay the complete successful prefix.
- Return sparse corrections over the controller-owned partition.
- Add deterministic fast paths only for structurally unambiguous proposals.
- Retain semantic per-referent resolution for ambiguous and nonlexical cases.
- Record whole-review corrections by draft origin.

### Exit criteria

- Every source referent is still inspected.
- Candidate handles remain closed and chapter-gated.
- False-merge, false-split, unresolved, and correction-rate audits do not
  regress.
- Input-token reduction is not offset by more review turns or harder retries.

## Phase 4 — larger context for reviewers and readers

### Work

- Pass the same raw paragraph/context envelope directly in the initial
  component-review request.
- Preserve the tight exact anchor as the support of record.
- Let an explicit evidence bundle contain more than one exact same-chapter span
  when a proposition genuinely requires multiple sentences.
- Load source-block text in reader queries.
- Update citation UI to show the full source paragraph with the exact anchor
  highlighted.
- Keep previous/next paragraphs behind an explicit expansion.
- Audit the Tarot Club path from extraction through relationship/context
  assembly and overview/timeline selection before adding new claim fan-out.

### Exit criteria

- Review decisions have raw context without additional mandatory round trips.
- Readers can understand speaker, pronoun, and local setting context without
  losing the precise evidentiary anchor.
- No citation context crosses a chapter boundary.
- Larger context does not become a substitute for semantic support.

## Phase 5 — first-class chapter-local events

### Work

1. Preserve source scene dividers such as headings and horizontal-rule or
   asterism markers where present.
2. Build deterministic context windows where explicit boundaries are absent.
3. Run one bounded event pass over raw chapter text plus a closed registry of
   chapter-visible topic handles.
4. Emit contiguous event occurrences, setting/participant handles, and small
   reader-facing clauses.
5. Treat deterministic mention coverage as a recall seed, not participant
   authority.
6. Require every event clause and participant role to carry exact same-chapter
   supporting span IDs.
7. Batch a separate semantic verifier over event clauses, endpoints,
   uncertainty, and name chronology.
8. Store accepted events in dedicated projection tables outside identity,
   search, and graph authority.
9. Render them in an Appearances / Events timeline on participant pages.
10. Retain precise atomic claims not already covered by an event.

### Exit criteria

- A failed event enrichment can be omitted without blocking the chapter.
- Every rendered event clause fails closed on semantic support.
- All labels and links use chapter-visible designations.
- Participant precision and recall meet the quality baseline, including
  title-only and pronoun-heavy fixtures.
- The event layer improves narrative usefulness without unacceptable
  duplication or reader fatigue.

## Phase 6 — experimental semantic cost reductions

Only after the prior phases have stable measurements:

- shadow-test deterministic planner decisions against accepted model plans;
- try a model planner only for structurally ambiguous curation;
- benchmark stage-specific smaller models with a strong semantic verifier;
- benchmark bounded component/editorial batches;
- benchmark prompt-prefix caching where the provider supports it; and
- benchmark bounded concurrency separately for remote providers and local
  single-GPU inference.

Do not promote a fast path based only on lower call count. Measure end-to-end
time and downstream corrections, retries, fallbacks, and reader quality.

## Reader information architecture

The resulting entity page should answer five separate questions:

1. **Overview:** who or what is this?
2. **Appearances / Events:** what happened around it?
3. **What changed:** what did this chapter add?
4. **Connections:** how is it related to other topics?
5. **Evidence:** what exact text supports this, in enough context to understand
   it?

This separation keeps stable orientation concise while making narrative
progression useful and independently cacheable.

## Evaluation scorecard

### Performance

- end-to-end chapter wall time, p50 and p95;
- successful and failed attempt time by stage;
- input/output tokens and call count;
- retry and fallback rate;
- cold/warm cache behavior;
- time per source character, referent, accepted claim, reviewed component, and
  changed entity; and
- projection reuse rate.

### Semantic quality

- false merges and false splits;
- resolver-to-reviewer correction rate;
- claim ownership and relationship endpoint accuracy;
- uncertainty preservation;
- supported-proposition precision;
- important-fact and important-event recall;
- event participant precision and recall; and
- stale-proposition removal after retraction or identity change.

### Reader quality

- ability to answer who/what the entity is;
- defining role and relationships;
- what changed at the current boundary;
- narrative progression and chronology;
- evidence clarity;
- duplication and recurring-event fatigue; and
- blind preference against the current V2 page.

### Spoiler safety

For every tested reader boundary R, ingesting or rebuilding with chapter R+1
must not alter normalized output at R, including:

- overview text;
- event prose;
- participant and setting labels;
- link targets and anchor text;
- citation context;
- search titles and excerpts; and
- connections and chapter updates.

## Forecast policy

Do not commit to 25–30 minutes per chapter or a 2.5–3x speedup yet. Publish a
waterfall after each phase:

1. baseline remaining time;
2. measured change;
3. new remaining time;
4. quality/fallback delta; and
5. confidence interval across the evaluation range.

This prevents overlapping savings from being counted more than once and keeps
quality costs visible beside performance gains.

