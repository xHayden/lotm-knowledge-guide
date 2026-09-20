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
