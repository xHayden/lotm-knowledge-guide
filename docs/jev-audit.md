# Jev corpus audit

`pnpm audit:jev` calls `typesafe-ai/jev` through Vercel AI Gateway using the
pinned AI SDK evaluation API and existing `AI_GATEWAY_API_KEY`. It does not
change the compiler's model. Jev makes typed decisions; an expert explains
and verifies the leads. Background: [LangChain's guide](https://www.langchain.com/blog/building-a-harness-with-jev)
and [Vercel's model reference](https://vercel.com/ai-gateway/models/jev).

## Usage

```sh
pnpm audit:jev -- --controls
pnpm audit:jev -- --reported --query formula --sample 24 --out reader-scan
pnpm audit:jev -- --entity revolver-6941032b-422e002d --to 50 --out revolver-history
pnpm audit:jev -- --source-chapter 107 --out chapter-107
pnpm audit:jev -- --reported --inspect-only --trace-chapter 285 --projection-chapter 290 --out inspection
pnpm audit:jev -- --replay .data/jev-audit/reader-scan --failed-only --out retry
pnpm audit:jev -- --all-entities --source-range 1:290 --page-oversized --concurrency 12 --out full-prefix
pnpm audit:jev -- --cases .data/jev-audit/design-cases.json --repeats 10 --out decision-tests
```

Entity, query, kind, source-chapter, trace-chapter, and projection-chapter
options are repeatable. `--kind` routes by the stored creation-kind enum.
`--sample` selects by stable UUID-hash order independently of suspected errors.
`--from`, `--packet`, and `--max-packets` explicitly narrow the work.
`--inspect-only` selects only requested traces/projections. `--dry-run` exports
without model calls. Output is always a new directory inside the private,
ignored `.data/jev-audit/`; existing runs are never overwritten.
`--all-entities` selects the whole prefix, and `--source-range START:END`
covers every source window in that range. Concurrency is bounded at 32.
The September 19 external full-prefix audit through Chapter 290 was explicitly
approved by Hayden.

## Evidence and interpretation

Database reads use a repeatable-read, read-only transaction, bounded by the
reader chapter. Historical packets contain up to ten current records, four
earliest and six most recent earlier records, adjacent source blocks, cited
summary claims, and complete stored connections through that chapter for the
selected entity. Omission counts are explicit. Source quotes use document-level
Unicode code-point offsets and are checked against stored SHA-256 hashes.

Originally published rows remain inspectable after administrative retractions;
the correction history is disclosed separately because adjudications have no
story-chapter clock. Source-first packets cover blocks with zero extracted
records and both edge stores. They include all same-chapter connections and
earlier connections between source-name-retrieved/current-record endpoints.
Lexical retrieval selects candidates, not identity: unmatched endpoints remain
a coverage limitation, and an already-recorded relation is not missing.

Trace exports preserve complete candidate sets, historian arguments/results,
receipts, and final identity-review traces. Jev receives a smaller projection
with the selected card, prior lookup, source, affected decisions, and published
records. Only that projection counts as model-inspected evidence. It is not a
byte-exact reconstruction of the original local-model request.
Both the working-partition and focused-comparison review formats are supported.
Comparison packets retain the occurrence's decision and later comparisons
that actually address its object, including candidate bindings and complete
recorded control/tool payloads. Merely appearing in a candidate list is not
reported as a model comparison.
This remains a selected-prior-entity projection: resolver rows with no selected
persistent entity do not automatically become Jev trace packets. They remain
in the complete private chapter export; use source-coverage packets and the
typed resolution audit to investigate new or unresolved objects.

Projection packets use the reader repository, cached digests, and production
article/linker functions to compare stored and rendered strings under current
reader flags. The default preserves prose unchanged. Use
`READER_BOUND_MENTIONS_ONLY=0` to reproduce the old corruption explicitly;
`READER_CANONICAL_MENTIONS=0` additionally disables legacy heading replacement.
They never invoke lazy generation. The audit mirrors the
page's caller assembly; update it if the page's linker inputs change. It is
an observational reproduction, not a historical HTML capture.

| Category | Failure shape |
| --- | --- |
| `object_identity_conflation` | Different physical objects treated as one |
| `role_holder_capture` | One bearer captures a shared title/profession/membership |
| `persona_identity_conflation` | Impersonator confused with the original bearer |
| `missing_connection` | Explicit durable relation absent within inspected coverage |
| `prose_reference_corruption` | Stored/rendered reference changes meaning |
| `designation_fragmentation` | One source-established referent split across entity IDs |
| `formula_potion_sequence_conflation` | Recipe/product/rank/pathway or recipe structure confused |
| `unclassified_problem` | Other concrete defect requiring expert review |

Categories are independent and permit `supported`, `not_supported`, or
`insufficient_context`. Separate questions select an observed stage and one
current-record witness. These answers can contradict one another; preserve
that fact. A witness does not prove every category, and no label authorizes
a repair. Earliest observed means earliest in the inspected evidence, not
the first possible cause or an earlier deleted corpus build.
Per-entity earliest-lead summaries use only single-entity history/projection
packets. Source, trace, and comparison classifications remain unassigned;
context entity IDs are not evidence that each entity owns the defect. Older
summary artifacts retain their original aggregation and must be interpreted
with this limitation; model requests/results are unchanged.

## Replays, reliability, and operations

Offline testing and production have different spending policies. The approved
promotional audit can inspect the full prefix, repeat liberally, try
counterfactuals, and lift the production shadow traffic cap. Do not use the
production cap to limit audit coverage. Conversely, those repeated broad
passes must not become routine ingestion work. The optional production
claim-shadow implementation and its defaults are documented in
[the pipeline map](./pipeline.md#jev-claim-shadow-explicit-opt-in-no-acceptance-authority).
Its single-pass receipts are not a replacement for repeated offline validation.

Each packet runs at least three times. Disagreement becomes `unstable`.
No seed is exposed by this transport. Simple synthetic controls cover object
transfers, title holders, prose substitutions, and a certainty error; they are
not a precision/recall benchmark. Stable mistakes were measured on the real
corpus, so review negative results and category confusion as well as positives.

Artifacts include `manifest.json`, `packets.json`, exact ordered
`requests.json`, each call's response/probabilities/metadata/usage, per-packet
results, and `summary.json`. Finished calls survive interruption.
Results keep provider confidence separately from choice probabilities; missing
confidence is null, not zero. Confidence in `inspect` or `unresolved` can be
useful. No universal acceptance threshold is assumed.
The September 21 identity comparison experiment illustrates both limits:
Jev rejected one false join and flagged an uncertain later continuation that
led source inspection to another, both missed by the initial local controls. It
also confidently disagreed with source-established role/person aliases.
Removing inventory labels and supplying the full chapter did not eliminate
those disagreements and regressed another valid alias control. More context
is not automatically better evidence presentation. Preserve the question and
packet arm, inspect the actual source, and calibrate any proposed production
routing on that specific contract; repeated agreement or high provider
confidence is not an automatic merge/retraction license. Private runs are
`comparison-controls-audit-20260921`, `comparison-decisions-ch8-first-20260921`,
and `source-only-jev-controls-20260921` under `.data/jev-audit/`.

Audit omissions as well as emitted comparisons. An accepted-comparisons-only
audit could not see a supplied father candidate that the local owner never
compared with a sergeant. A separate question asking Jev to choose a supported
continuation from **all supplied candidates**, plus `new_object` and
`uncertain`, found that omitted continuation in three repetitions and preserved
four adjacent positive/negative controls (15/15 evaluations). The expected
labels and local verdict were withheld. This small question-design probe is
`comparison-missed-continuation-20260921`; it is not production calibration or
a new ingestion pass. The father case's provider confidence was only
0.42–0.46 despite being correct. Score equivalent candidates at entity level,
check the final partition for a later correction, and retain ambiguity rather
than turning a candidate-selection score into an automatic merge.
A second five-case omission probe in Chapter 5 was only 6/15 correct:
Jev preserved a valid alias and the city/country distinction but missed the
speaker's role continuation and proposed wrong continuations for a second
woman and an unrelated father. Wrong-answer confidence overlapped the correct
father result above. Results are in `comparison-ch5-omissions-20260921`;
this evidence rules out treating the promising first sample as a calibrated
production gate.
An independent Chapter 7 comparison audit completed 144 evaluations across
48 comparisons (`comparison-scope-ch7-20260921`). Twenty-six comparisons
had unanimous agreement and 22 had disagreements; these are agreement counts,
not accuracy. Its useful leads included a person/code-name split and a quoted
potion name incorrectly expanded to the surrounding formula. It also proposed
false card/person and bar/borough/harbor joins. Inspect the source behind
disagreements before changing either production behavior or evaluation gold.
A subsequent all-candidate omission probe matched five of eight expected
choices three times each (15/24). Explicit coreference wording corrected the
two person/code-name choices but regressed a subset control; an added exact
full-formula-span contrast also failed (18/27 across nine cases). The inherited
city/country candidate remained misleading under both wordings. Those private
runs are `comparison-scope-omissions-20260921` and
`comparison-coreference-wording-20260921`. Neither wording is a calibrated
production gate, and a better result on names must not hide regressions on
collections or formula scope.

Bind narrow identity questions to their actual endpoints. A generic
"compare the current occurrence with the candidate" question produced 62/154
disagreements in Chapter 1 and 31/89 in Chapter 2, including obvious false
joins between a pen and a revolver or a university and a person. Repeating
the supplied occurrence, block ID and candidate designations in the question
passed ten source-reviewed positive/negative controls three times each.
Applying that wording to all 243 comparisons yielded 154/154 agreements in
Chapter 1 and 80/89 in Chapter 2. These broader numbers measure agreement
with local decisions, **not accuracy**; the ten controls are a subset, not
independent holdouts. Remaining leads include incantation/name scope and
body/continuing-actor identity; some packets also omit the narrative bridge
needed to interpret a family-role continuation. Do not resolve those through
confidence or label agreement alone. The source and candidate evidence were
unchanged by the question-binding experiment, and no ingestion authority or
new production call was added. Private artifacts are
`comparison-bound-pair-probe-20260921`, `comparison-breadth-ch1-20260921`,
`comparison-breadth-ch2-20260921`, and the two
`comparison-bound-breadth-ch{1,2}-20260921` runs. The same bound questions
agreed on 167/173 Chapter 3 comparisons and 66/75 Chapter 7 comparisons
(`comparison-bound-breadth-ch{3,7}-20260921`). Chapter 7 correctly flagged
both person/code-name splits, but still produced false card/person and
potion/person joins. These are diagnostic leads, not automatic corrections.
Chapter 4's completed replay agreed on 203/208 comparisons; all five remaining
questions chose insufficient identity context rather than an opposite join
(`comparison-bound-breadth-ch4-20260921`). This still does not audit omitted
comparisons or certify the local decisions.

Explicit endpoint names also improved the all-candidate continuation probe:
eight of nine cases matched their source-reviewed expectation in all three
repeats (`comparison-bound-continuation-probe-20260921`). The full-formula-span
contrast remained unstable. The earlier potion-name-only span and the full
formula span must not be treated as interchangeable, and this result is still
not calibration for a production confidence threshold.

A later 14-case endpoint battery adds the physical namesake and exact
full-formula-span contrasts explicitly. Bound identity wording passed 12/14
cases unanimously: it wrongly joined the borrowed persona to the physical
card 3/3 and was unstable on the formula/potion contrast. Asking whether the
occurrence belongs among the candidate's **designations** passed 13/14,
correcting the formula contrast but retaining the card false join 3/3.
Quoting the candidate's supplied evidence directly in that question did not
repair it (13/14 after retrying one failed packet). Correct description/father
continuations and wrong card joins had overlapping confidence ranges.
Artifacts are `scope-pair-controls-audit-20260921`,
`scope-filing-controls-audit-20260921`,
`scope-filing-evidence-controls-audit-20260921`, and its separate
`scope-filing-evidence-controls-retry-20260921` continuation. These are
source-reviewed controls, not whole-corpus accuracy estimates; none establishes
an automatic identity-repair gate. Preserve the negative namesake control even
when a wording fixes the positive person/name comparison.

`--replay` verifies the question-contract hash; use the original contract for
an exact replay. `--failed-only` skips matching completed packet receipts even
if the earlier run was interrupted before writing its summary. Partial repeats
are retained privately but restarted for the full repeated evaluation.
The model alias can change upstream; identical requests do not prove an
identical model build. Original production-model replay and joint-gate rules
remain mandatory for authoritative changes.

Transport and malformed model responses get three retries after the first
attempt with bounded backoff. Authentication and invalid-request errors fail
immediately. Source/provenance and local file failures are not model retries.
Oversized packets fail explicitly before calls; evidence is never silently
truncated. The measured request envelope includes state, questions, and JSON
escaping. `--page-oversized` distributes arrays across explicit partial-context
pages, preserves parent hashes and record IDs, and references record text from
shared state instead of repeating it in witness labels. It is a new packet
experiment, not an exact replay, and cannot certify a missing connection from
one page. `--oversized-only` selects parents for follow-up. Full arrays and
ordered requests stream to disk to avoid JavaScript's single-string limit.
Independent packets continue after a failed packet. Failed packets
or calibration controls cause a nonzero exit.

All output is private. Credentials and request headers are excluded; provider
errors are retained with the configured key redacted. Requests explicitly
disallow prompt training; zero-data-retention is not assumed. Actual cost,
latency, token usage, and provider confidence are retained rather than inferred
from promotional claims.

### Bounded decision experiments

`--cases FILE` reads private JSON shaped as
`{cases:[{packet:{id,mode:"decision_experiment",chapter,entityIds,focus,records,context,limitations,evaluationQuestions},expected:{question:choice}}]}`.
Each question contains `type:"choice"`, `instructions`, and a `criteria` map.
Expected labels are validated and saved in provenance but never supplied to
Jev. Empty expectations permit unscored probes. Replay retains expectations
and scores unanimous outcomes. Use source questions and legitimate controls,
not questions asking Jev merely to endorse a proposed fix.

The audit-only `src/audit/identity-reconsideration-prose-jev-cases.ts` exporter
prepares the frozen October 2 comparison-prose leads and adjacent valid rows
for this existing interface. Run it from the ingest package with
`node --import tsx`; preparation forbids network dispatch and performs no
database reads. It requires the private original archives and writes a new
private directory, preserving exact original/selected endpoint receipts,
complete frozen chapter source, inspected prior results and retrieval gaps.
Its three shared questions distinguish source assertions, endpoint coverage
wording and other defects. The immutable cases have empty expected fields;
manual pre-call expectations and ambiguous unscored questions stay in a
separate private file that is never sent. This is an observational experiment,
not identity gold, training approval or a production repair stage. See the
[measured continuation and prose tests](./identity-reconsideration-offline-replay.md#live-paired-continuation-result-targeted-recovery-semantic-gate-held).

The separate `src/audit/identity-reconsideration-prose-jev-focus.ts` exporter
mechanically projects those immutable packets into one focused presentation
arm. Exact selected wording appears first, with its subject, endpoint and all
sibling endpoint coverage; complete source, inspected prior results and gaps
remain. Unrelated historical model interpretations are omitted from model
state, not erased from the original archive. Preparation is also no-send and
private. Both measured presentations failed source/endpoint discrimination;
neither is a production gate or training-label authority. Keep their results
and the unchanged pre-call expectations rather than rerunning until green.

Diagnostic IDs and case-specific question wording can still cue answers.
Blinded comparisons should use opaque IDs, omit correctness/counterfactual
labels from model state, and use shared wording for paired controls. Record
those transformations as a new experiment rather than overwriting earlier
requests. An exact production-interface evaluation is still required.

See [September 19 findings](./jev-audit-findings-2026-09-19.md) for measured
origins, design conclusions, and component-replacement experiments.

## Next experiments

- Include reader-reported family-role names and missing family links in every
  relevant audit scope. Inspect `Mother`, `Father`, and sibling designations
  with their source-established speaker/family anchor, historical headings,
  identity assignments, and both edge stores. Record an ambiguous heading or
  loss of context separately from an actually observed role-holder capture;
  a generic designation is not by itself a false merge. Check whether explicit
  parent/child and sibling relations survive as typed connections, not just
  names, prose, or unrelated event-timing edges. Distinguish proposal omission,
  review rejection, wrong endpoint/identity fragmentation, and reader loss.
  Include controls for an already-connected family member and another
  character's parent: not every `Father` should connect to the protagonist.
  Any future display-name qualification must preserve source mentions, stable
  entity IDs, chapter visibility, and audit history; renaming alone does not
  repair a missing or incorrect connection. These are audit requirements, not
  automatic renaming, kinship parsing, or corpus-repair authority.
- Grow a human-reviewed confusion matrix from real positives, negatives, and
  abstentions, including the existing failure-adjacent replay controls.
- Compare resolver proposals with accepted partitions to measure which errors
  final review corrects or preserves.
- Inspect rejected claim/edge components to distinguish proposal omissions
  from review-induced losses.
- Expand source-window sampling to discover completely missing entities.
- Run Jev alongside the existing model before considering bounded candidate
  selection, evidence checks, or routing. Measure task-specific accuracy and
  latency. Free-form extraction and writing still need a generative model.

## Advisory review

For the original audit-only implementation: independent audit modules, no
ingestion/publication/repair/reader authority changes. Migrations and corpus
writes: N/A. The subsequent implementation findings below are separate.
Full-prefix in-memory packet construction is an accepted audit-only limit;
large exports/replays stream their arrays, but select `--to` to bound memory.
Reader query helpers type their input as a database pool; the projection
adapter casts its transaction to that interface because those helpers only
use queries. PostgreSQL still enforces read-only access.
Verification covers protocol failures, disagreement, earliest-observed
reporting, Unicode/hash provenance, future-context exclusion, earlier edges,
partial-context pagination, confidence separation, and empty source windows.
The September 19 verification passed 836 tests (3 skipped), ingest typecheck,
Astro check (zero errors/warnings; two pre-existing unused-variable hints),
production build, and `git diff --check`. Observed-source lead attribution now
has a regression test preventing multi-entity/source packets from being
reported as defects on every context entity. Public UI, migrations, repair
transactions, and ingestion/model-selection changes remain N/A.
That audit-only checkpoint did not run the production-model joint gate.
The subsequent implementation did run the corrected joint gate; see
[implementation validation](./jev-audit-findings-2026-09-19.md#implementation-and-validation).
Live findings, false positives and calibration limits belong in that report.
