# Plan: occurrence identity is not reusable naming

Status: contract implementation in progress, not approved for an ingestion run.
The combined-prompt prototype is disabled in `.env.local`; its live experiment
was quarantined after source-context replay drift. See the
[experiment record](./designation-scope-experiment-2026-09-23.md).
Subsequent focused-call trials preserve frozen identities but still fail
name-retention, qualified-heading, or new-object-label controls. Do not enable
either approach on the strength of the successful Master/Gentleman cases.
Ingestion remains paused after reader Chapter 20; Chapter 21 has unfinished
private work. No existing corpus names, entities, or claims have been changed.
This document is a design and validation plan, not the executable state map.
The implemented contract is recorded in `pipeline.md`; the remaining validation
and scope questions below are not implied solved by that implementation.

## Product rule

A reusable name, alias, or distinctive title must be established by the source
as identifying the particular entity. Resolving a phrase to that entity in one
passage is not sufficient. Repeated generic address is not sufficient either.
An explicit adopted name can qualify on its first appearance. Genuine names
can have homonyms: source-specific identity, not global string uniqueness, is
the requirement.

Preserve three different things:

1. **Occurrence binding:** which entity this exact source span refers to.
2. **Naming evidence:** whether the wording is an established reusable
   designation, only contextual reference, or not yet decidable.
3. **Reader identification:** a supported, qualified provisional label when a
   real unnamed entity or namesake needs disambiguation.

The third is not permission for code to invent names. The identity owner must
approve the label and its evidence. A contextual mention must not disappear
from evidence, claim ownership, or relationships just because it is not a name.

## Evidence from this run

Private source snapshot: `.data/jev-audit/luna-live-inspection-kZjLVE/`.
Complete local-only decision exports:
`.data/jev-audit/luna-reader-identity-inspection-20260923-b/`.
Do not commit the source-bearing artifacts or expose them through the reader.

| Case | Observed decision/publication | What must be distinguished |
| --- | --- | --- |
| Chapter 6, r14 / b18: Master | Identity review resolves it to the continuing actor and labels it `title` | Situational function versus adopted title |
| Chapter 6, r17 / b23: Gentleman | Correct local person binding, published as `title` | Description versus name |
| Chapter 9, r13 / b24 and r83 / b74: original Klein / Klein | A distinct original bearer is created; later bare `Klein` is classified `name`, yielding two indistinguishable headings | Source-supported identity distinction versus ambiguous reader identification; do not automatically merge |
| Chapter 17, r56 / b65: Nighthawk team | Local Tingen team joins the stored Nighthawks organization | Local branch versus broader organization |
| Chapter 17, r61 / b68: Seventh Unit | Joins that already-conflated group | Valid local alternative designation versus invalid whole-organization equivalence |
| Chapter 19, r10 / b19 and r36 / b39: Church | Same institution is first classified `title`, then `name`; the latter can replace Church of Evernight as heading | Contextual shorthand versus primary naming |

These are earliest inspected decisions for the listed effects, not proof that
every problem started there. Some incorrect kinds already appear in incoming
review packets; inventory and normalization need tracing before attribution.
The original Klein material also warrants a separate claim-ownership review;
fixing headings cannot certify the underlying partition or articles.

The relevant structural constraint is confirmed in
`pipeline/identity-resolution.ts` and `pipeline/identity-review.ts`:
resolved occurrences require a designation kind; materialization maps them to
roots and emits name/alias candidates. There is no explicit resolved-but-not-a-
designation outcome. The comparison prompt already warns about subset/whole
identity; repeating that warning alone is not a demonstrated remedy.

## Implementation sequence

### 1. Freeze the failure set and verify the contract

- Preserve the current DB backup, private decision trail, ordered requests,
  tool payloads, source blocks, and publication mappings before any rebuild.
- Trace the listed examples plus neighboring names from inventory through
  final review, materialization, name publication, historian retrieval, reader
  heading, search, and article linking. Record first observed stage separately
  from proven origin.
- Include later uses of the same generic wording for different people and
  organizations, not only the original attachment. Keep chapter boundaries.
- Do not change the identity convention for the two Kleins to silence a test.
  Preserve their source distinctions and investigate attribution separately.

### 2. Give the existing identity owner an explicit non-name outcome

- Keep identity assignment and naming admission separate in its typed result.
  A resolved occurrence can be contextual-only; an uncertain naming decision
  need not make a known referent unresolved. Retain the existing name-kind enum
  for actual admitted designations, not as a forced classification of every
  mention. Final field names/schema follow the replay experiment.
- Retain one semantic owner. Start by extending its current focused call. If
  identity and naming compete, compare a focused naming call under that SAME
  owner against the combined call; do not introduce a second acceptance gate.
  That comparison has now been attempted. The focused contract still needs
  revision: label sufficiency belongs to the resolved object, not necessarily
  its first occurrence. Keep valid aliases separate from the heading decision;
  rejecting a genuine namesake's name is not a disambiguation strategy.
- Real new entities survive even without an admitted name. The same owner
  supplies/approves an evidence-backed, sufficiently qualified provisional
  label when needed. For example, a specific person's mother must remain an
  entity with family edges, without claiming that all uses of Mother name her.
- Preserve the source qualification needed to distinguish namesakes. Do not
  strip it mechanically, demand minimum occurrence counts, or introduce a
  generic-word blacklist, lexical override, or global uniqueness rule.
- Keep a persistent trace from every accepted occurrence, including those
  without name rows, to its final entity ID and exact evidence. Reuse the
  accepted-review payload and publication map where sufficient. Existing
  prior-target receipts alone cannot cover new entities; test that gap before
  choosing any minimal storage extension.

### 3. Carry the distinction through existing consumers

- Materialization must preserve `referenceMap` and valid claim/edge ownership
  for contextual mentions while emitting only approved naming candidates.
- Historian cards must distinguish approved names from contextual mention
  evidence. A previous use of a generic word is evidence to inspect, not an
  identity key. Contextual mentions can still support contextual retrieval.
- Heading, alias display, name-search, slug projection, writer registries and
  automatic linking must consume the same approved naming decisions. Full-text
  evidence search can still find contextual wording; it must not advertise it
  as an exclusive alias or perform global prose replacement.
- Treat scoped provisional reader labels separately from established aliases.
  Audit the existing lexical reader/normalization exceptions; do not add more
  to compensate for an incomplete model contract.
- A later source-established adoption can add a chapter-stamped designation;
  it does not retroactively turn earlier generic usages into exclusive names.

### 4. Fix scope preservation alongside naming

This is related but not solved by a name-admission field. Seventh Unit can be a
valid name while the selected entity is wrong.

- Preserve source-backed prior-object scope in cards across a chapter's
  comparisons, including when a current group has acquired a prior anchor.
  Compare the whole candidate, not just its newest local label. Do not replace
  source evidence with accumulated generated interpretations.
- Replay the earliest broad-organization/local-team join (r56), not only the
  later Seventh Unit join (r61). Inspect available prior tools before claiming
  missing context is the cause: r56 did inspect prior facts in this run.
- Keep the local team and broader organization separate where source supports
  it. Their membership/part-of connection remains the existing edge owner's
  job; identity code must not invent that relationship from a rejected merge.
- Controls must preserve Seventh Unit ↔ local Tingen team when supported,
  while rejecting Seventh Unit ↔ entire Nighthawks. Include cover names,
  members, generic organization classes, and other cities' units.

### 5. Extend Jev auditing, not its publication authority

Reuse `pnpm audit:jev -- --cases FILE`. Add versioned audit questions for:

- contextual references promoted to reusable designations;
- organization/local-unit scope conflation;
- ambiguous headings or lost disambiguating qualification;
- downstream wrong-person capture and missing connections after a naming change.

Keep occurrence identity and naming admission as separate questions with
explicit span/endpoint binding. A model can be correct on one and wrong on the
other. Do not classify every legitimate contextual coreference as a false merge.

For the offline scan, cover every published designation through Chapter 20,
plus source-first samples of withheld/unresolved names and all reported
examples. Retrieve each designation's exact source, its final identity review,
candidate scope, subsequent same-word uses, and affected projections. Candidate
selection may use stored enums, counts, and exact matches; semantic verdicts
must come from evidence review. Include negatives and a random source sample
to find failures that emitted-name-only auditing cannot see.

Freeze a versioned regression suite from human-reviewed findings. Keep real
failures, nearest valid aliases, unnamed entities, subset controls, namesakes,
first-use adoption, repeated ordinary roles, and insufficient-context cases.
Reserve separate held-out entities/chapters; related trajectories must not
cross into training. Expected labels and diagnostic case names stay out of
model state. Preserve unsuccessful wording arms instead of tuning to agreement.

Every offline packet runs at least three times. Save request bytes, evidence
hashes, original and final decisions, complete tools, probabilities, separate
provider confidence, errors, usage, and disagreements. Report audited coverage,
confirmed false positives/negatives, missing packets, and first observed stage.
Unanimity and confidence do not establish accuracy. A new question version must
not be presented as an exact replay of the old contract.

Production remains constrained: no three-repeat multiplier or full-history
audit per mention. First validate the behavior in the identity owner itself.
Only after held-out calibration consider a bounded, single-pass Jev warning on
new/changed naming decisions, sharing context and preserving source boundaries.
Flags go to the existing owner/review queue; Jev never silently merges,
renames, retracts, or republishes. Measure non-promotional total cost against
the approximately $10 full-run target; do not promise that budget is met.

### 6. Validate and roll out without losing knowledge

- Gate new authoritative behavior behind one default-on rollback flag whose
  `0` restores the old contract. Include the flag and schema/prompt fingerprints
  in caches and provenance; avoid independent flags for inseparable semantics.
- Reconstruct actual production requests/controller paths from frozen
  artifacts, preserving key order, tools, model configuration, and available
  seed behavior. Run each failure and neighboring control at least three times
  and require unanimous entity-level success. Jev probes do not replace this.
- Run the standing combined-default joint gate, including item-continuity
  controls. Keep the already documented historical replay gaps explicit;
  this plan does not waive that gate or authorize recurring remote writer tests.
- Test contextual mentions retaining entities, observations and edges without
  entering the name index; qualified labels; later adoption; conflicting
  holders; chapter gating; rollback; cache separation; resume; and atomic
  publication. Test all shared reader/search consumers, not only an alias list.
- Run relevant unit/integration tests, typecheck/build, and the code-quality
  checklist. Update `pipeline.md`, audit instructions and AGENTS.md when the
  implemented contracts are real; commit validated work before ingestion.
- Existing erroneous rows need a separate reviewed repair manifest, not an
  automatic schema backfill. Use the reversible adjudication ledger only after
  verifying names, entities, facts and connections are preserved or derived
  artifacts are regenerable. Splits require reviewing affected claim ownership.
- First validate frozen cases and an isolated replay of the affected chapter
  sequence, then a bounded meaningful run with explicit operator approval.
  Let Hayden inspect the reader before expanding. Do not automatically resume
  the stopped Chapter 21 worker against changed contracts or reset this corpus.

## Planning audit results

The initial 24-case probe (18 real-source comparisons, 6 synthetic controls)
is stored privately in `designation-scope-probe-20260923`, with inputs and
label key in `designation-scope-inputs-20260923` under `.data/jev-audit/`.
All 24 packets completed three successful repeats; 15 provider-error attempts
were retained in addition to the 72 successful calls. Both questions matched
the initial working expectations unanimously on 17/24 packets. This is a
development comparison, not a corpus accuracy estimate.

It identified contextual Master, Gentleman, Sir, Questioner and the blond,
but admitted ordinary Nighthawk/Captain naming. It also falsely split the
valid local-unit alternative designation and was unstable on a valid adopted
person alias. Its designation question mixed exact-wording admission with
provisional label needs, causing additional expectation disagreements.

A second, frozen arm separates exact naming from provisional display labels;
source and identity questions are unchanged. The original results and labels
remain intact. Mother, original-bearer qualification and unknown-addressee
expectations explicitly change with the question's scope; improvement on them
must not be reported as improved accuracy on an identical task.
The second arm and its provider-failure-only continuation are
`designation-scope-probe-20260923-v2` and
`designation-scope-probe-20260923-v2-retry`; inputs are
`designation-scope-inputs-20260923-v2`. All 24 packets ultimately completed
three successful repeats. The command's nonzero result reflects semantic
expectation mismatches, not a pipeline failure. One initial packet exhausted
503 retries, then completed in the separate continuation with unchanged input.

| Second-arm question | Unanimous match with working expectation | Remaining cases |
| --- | --- | --- |
| Exact-wording naming admission | 23/24 | Ordinary Nighthawk address for Dunn still admitted as established naming |
| Occurrence/candidate identity | 22/24 | Contextual Church unstable; Seventh Unit versus local Tingen team falsely split |
| Both questions | 21/24 | Union of the three cases above |

The narrower question rejects ordinary Captain naming while preserving an
explicitly adopted Doctor code name, The Fool, Justice, and Klein's short name.
It also flags Sir, Questioner and the blond as contextual: these are additional
source-backed audit examples beyond the original Master/Gentleman report.
It keeps the original Klein distinct from the continuing actor in this packet;
that does not settle the reader-heading or claim-ownership repairs.

Across the two arms and continuation, the harness saved 144 successful calls
and 45 HTTP 503 attempts. Successful-call usage totals 588,522 input and
15,397 output tokens; failed transport consumption is not established by these
counts. No production-model calls, writer tests, ingestion, or corpus repairs
were performed. This is a small question-development set, not evidence of
23/24 whole-corpus precision, automatic repair safety, or production cost.

Do not adopt Jev as an automatic admission gate on these results. The retained
miss on a known dangerous role and false split on a valid alias are required
controls in the next experiment. Validate the naming question on held-out
examples; keep scope/identity checks independently calibrated.

## Initial planning-only review (before the prototype)

The following records the earlier source-only calibration, not the later
implementation. Current verification and blockers are in the linked experiment
record above.

- Scope/authority/privacy: planning document plus private read-only audit;
  no corpus, production model, pipeline or publication changes.
- Evidence: source hashes, chapter bounds and occurrence membership checked;
  exact span binding is included. Selected-packet coverage is explicit.
- Private fixture builders passed `node --check`; source hashes, occurrence
  bounds, chapter gates and blinded packet contents were inspected. Git diff
  whitespace check passed. No production source files changed.
- Production tests/build/migration/reader visual verification: N/A for this
  planning-only change; listed as implementation gates, not completed.
- Accepted risk: human working expectations and question wording require
  review; this small development set is not held-out calibration or training
  approval. More evidence can change a proposed label, never silently.
