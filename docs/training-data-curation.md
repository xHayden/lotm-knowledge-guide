# Structural fixes and local teacher curation

Follow-up to the [training-data audit](./training-data-audit.md), September
19–20, 2026. The [pipeline map](./pipeline.md) remains the executable contract.
These experiments generate private alternatives, not published articles or
automatically approved training targets. Production still uses the existing
local model. No model training, corpus repair, or ingestion restart occurred.

## Writer contract: remove forced expansion, retain grounded coverage

The old digest schema asked for a 300–600-word portrait and imposed minimum
character lengths even when an item had one recorded property. The new
evidence-proportional contract removes that pressure and explicitly retains
useful synthesis for richer subjects. Its prompt/schema participate in shared
digest freshness. Rollback and producer behavior are documented in the pipeline
map, not reimplemented by the audit.

Hayden approved exactly one remote writer batch after clarifying that recurring
generation must stay local. The batch used four stored Chapter 1–2 requests,
old/new contracts, three repetitions each: **24/24 successful calls**, no
automatic retries, **$0.01137446** reported cost. Old-arm request bytes matched
the archived requests. New arms changed only the production writing contract;
model, source, and provider privacy options were preserved. Exclusive per-call
intent receipts prevent this private script from resending an authorized slot.
No further remote writer generation is part of this work.

The six new sparse portraits were 17–18 words, down from 103–218 words. Across
all 24 responses, blinded Jev review judged combined status/portrait coverage
useful in every trial. All six old sparse entries had padding; all six new ones
did not. Richer controls retained biography/relationships and ritual quantities,
order, and uncertainty without a fixed length target. Those observations support
removing forced expansion, **not a claim of perfect grounded prose**:

- Two new mirror statuses inferred age from cracks. Jev flagged both; direct
  inspection confirmed the source supports damage but not age. The portraits
  themselves retained the two cracks and patterned wooden base accurately.
- The Klein packet already mixes descriptions associated with Klein and Zhou
  Mingrui. Both arms produce ownership/attribution problems; one new response
  additionally describes him as young without that property in the input.
- The ritual packet already contains a questionable claim that its *purpose*
  includes transmigration alongside a separately qualified suspicion about its
  effect. Faithfully repeating a supplied claim is not source-level verification.

Do not use these responses as gold training data. This change addresses a
measured writing incentive while leaving a separate grounding/ownership problem
visible. The bounded replay is not a meaningful-range reader acceptance test.

## Kind contract: diagnosed, not yet a validated fix

The controller forbids evidence when the output kind exactly equals the input
kind, but the first request does not explicitly state that prohibition. The
stored repair request does. Three original first responses correctly classified
their objects but failed on unnecessary evidence; their legitimate recovery
responses omitted it. An initial prompt clarification fixed all nine failure
replays and a synthetic changed-kind control. That was **not enough**.

Expanding to a real `unknown` → `other` decision exposed regressions: variants
changed the category to `item`, treated a different enum as unchanged and
omitted mandatory evidence, or restored the initial unnecessary-evidence
failure. One variant flipped on byte-identical requests. All three legitimate
recovery controls remained stable, but no tested variant passed the complete
seven-case battery unanimously. **The kind-prompt edits and flag were removed
from production.** This corrects the earlier provisional conclusion based on
the narrower battery. Do not ship a one-sided omission instruction or teach a
failed change-without-evidence response as a positive target.

The frozen initial experimental contract remains available to the local 31B
teacher pilot, explicitly labeled **unshipped**. Testing whether a teacher can
obey it is different from validating it for production 26B. The future design
question is how to express both branches of this mechanical conditional
contract without perturbing classification, and whether the keep-evidence
prohibition earns its repair cost. No validator was weakened in this work.

## Ownership repair experiments: rejected, not shipped

The frozen Chapter 2 registry retains Klein/Zhou's established designations,
but the component reviewer sees a heading-only endpoint called “history
graduate.” This loses useful identity context. The same 19-candidate component
also puts lamp properties under that person, while legitimate neighboring
candidates describe his education, injuries, and actions using the lamp.

Five prompt/card variants were tested with the live production local model:
known-name cards, explicit independent judgments, an example, rationale-first
ordering, and a `publicationTarget` label distinguishing storage owner from
sentence subject. None converged on the complete failure/control packet across
three repetitions. Names recovered legitimate name/education decisions but did
not reliably reject lamp properties. Some variants also produced malformed
native JSON or exhausted the output budget. The earliest card experiments did
not transform one related endpoint; later variants covered every endpoint and
still failed. Preserve that fidelity distinction when comparing results.

An additional one-candidate isolation diagnostic helped some lamp claims but
still accepted the lamp's glow under the person and rejected an already-frozen
designation by applying a persona-adoption rule. Isolation was counterfactual,
not a production controller replay. This points toward task-instruction
interference and ownership reasoning as further investigation targets, not a
validated reason to add a per-claim pass.

**All production ownership edits from these experiments were removed.** No
semantic regex, deterministic reassignment, dropped claim, second publication
authority, or unvalidated default-on ownership flag was introduced. The exact
private requests and outputs remain available for future audits.

A later **local 31B teacher probe passed all 17 prespecified disposition checks
in all six responses**: three baseline packets and three using the frozen
unshipped ownership representation. Each response covered all 19 candidates;
the two additional deduction claims were not part of the prespecified scoring.
The baseline result changes only the model, not the input representation.
This supports a teacher role for this case, but does not validate 26B prompt
changes, the full native-tool controller, a model switch, or broad accuracy.
Whole-packet Jev nevertheless flagged all six responses, so its disagreement
must be localized rather than silently overruled or converted into gold labels.

The localized audit asked about individual dispositions while preserving the
complete request/response and adding a known-bad 26B control. Jev recognized
the teacher's correct rejection of lamp properties, but repeatedly opposed
legitimate name/education acceptances and missed the 26B acceptance of the
lamp's glow under the person. It also disagreed or varied on a deduction and
the frozen “history graduate” designation. Thus this was **not merely an
aggregate score confusing a rejected proposal with a bad review**. The
disagreement persists at individual decisions. Retain both positive and
negative calibration cases, and distinguish judging compliance with a frozen
stage contract from auditing whether that earlier identity partition was
itself sound. The raw model does not explain Jev's internal reasoning, so
attributing these flags to a specific internal cause would be speculation.
The localized battery matched 42 of 51 prespecified decision labels; that is
a calibration result for these packets, not a general Jev accuracy estimate.

## Curation boundaries

Ongoing generative teacher work uses local `gemma4:31b-mlx`, with model digest
verified before and after generation. Jev independently evaluates portable
request/response state, not provider metadata, expected labels, or controller
outcomes. It does not create prose targets. Strict JSON, production-parser
acceptance, deterministic source/citation checks, semantic review, and training
approval remain separate fields.

The first pilot generated **36 alternatives from 12 requests**: six kind tasks
and six digest tasks, three times each. All 36 passed strict JSON/schema and
the applicable mechanical contract checks. Blinded Jev judged all 36 supported
across three evaluations each, with useful coverage and no padding. Direct
inspection also retained simple distinctions such as an institution versus a
place, language versus learner, and a deceased parent's military affiliation.
This is a deliberately small, simple-task pilot, not a pipeline-quality score.
Its 46,782 input and 1,399 output tokens took about 131 seconds of local request
time, including model loading and cached repeats—not an apples-to-apples runtime
benchmark. The model digest was unchanged before and after the batch.

Across this follow-up's five Jev review batches, 492 successful evaluations
reported 2,696,808 input and 119,582 output tokens, $0 actual charges, and
$0.113265936 market cost. Another 45 failed attempts are preserved; their
unreported usage/cost is unknown. These are offline audit costs, not a measured
full-production-run budget.

The available early-chapter examples overlap reserved regression source and
entity groups. Different request IDs do not make them independent training
examples. The pilot is therefore quarantined, with **no train/test split or
training export approved**. Use it to validate collection and review, then
collect genuinely disjoint source/trajectory groups for training. Verify model,
source, and provider rights before actual training or export. Three offline
repeats measure stability and are not a production multiplier.

## Private evidence

- `structural-contract-replay-1789860889722/` through
  `structural-contract-replay-1789861617906/`: all five ownership variants,
  initial kind-contract tests, ordered requests, source registry, raw outputs.
- `atomic-owner-probe-1789861813493/`: isolated diagnostic, not a production gate.
- `digest-structural-replay-1789861396601/`: the completed 24-call writer batch.
- `digest-remote-once-20260919/`: exclusive call-intent receipts.
- `structural-jev-cases-1789862098410/` and `structural-review-20260919/`:
  blinded lineage and three Jev evaluations of 65 complete packets; one
  output-budget failure exceeded the evaluator envelope and was retained
privately but excluded, rather than silently truncated.
- `kind-contract-controls-1789862351418/`, `1789862421626/`, `1789862480230/`,
  `1789862603665/`, and `1789862670279/` (each suffix uses the full
  `kind-contract-controls-` prefix): successive kind-contract failure/control
  batteries, not independent gold. `kind-contract-review-20260920/` screens
  the 42 responses from the third battery with Jev.
- `local31-curation-1789862767200/`: private local teacher pilot, model identity,
  original/modified requests, raw alternatives, mechanical checks, and blinded
  evaluation packets. No training approval is implied.
- `local31-curation-review-20260920/`: three Jev evaluations per alternative.
- `local31-owner-probe-1789862994448/` and `local31-owner-review-20260920/`:
  six hard-packet teacher responses and the disagreeing whole-packet Jev review.
- `owner-review-localized-1789863336894/` and
  `owner-review-localized-results-20260920/`: decision-specific questions over
  complete evidence, with both teacher responses and a known-bad 26B control.

## Advisory review and verification

- Ownership: inventory and teacher/Jev experiments remain observational.
  The only retained pipeline behavior change is the digest writing contract
  and its shared freshness hash. Failed authoritative prompt experiments were
  removed, not hidden behind an unvalidated default-on flag.
- Privacy/recovery: raw source-bearing requests/results stay in ignored
  private directories with exclusive files. No corpus/ledger/article writes,
  actual training, or public export occurred. The remote writer exception is
  bounded by durable call-intent receipts; all continuing generation is local.
- Tests: 965 passed, 3 skipped across 81 files; the relocated two-test digest
  contract suite also passed independently. Ingest and reader-gen typechecks
  passed. `pnpm check` had no errors and three unrelated existing hints;
  `pnpm build` and `git diff --check` passed.
  The read-only inventory CLI was also rerun on the Chapter 2 bundle: 183 chat
  candidates, three empty responses, and zero approved training examples.
- N/A: migrations, database writes, UI layout/accessibility, backup restoration,
  and long-run publication behavior were not changed. The resolver joint gate
  was not rerun: no resolver behavior survived these experiments and no
  ingestion was started. It remains required before a dependent ingestion run.
- Accepted risks: no meaningful chapter-range or visual reader acceptance pass
  occurred; short prose can still contain unsupported inferences; Jev agreement
  is not correctness; these source groups cannot be exported as independent
  train/test examples. No production spending or model-switch conclusion is
  established by this pilot.

The typed status check still reports reader/published boundaries at Chapter 2,
with Chapter 3 failed at extraction (`OLLAMA_AGENT_OUTPUT_BUDGET_EXHAUSTED`).
This work did not resolve that stop or restart the 0–50 run.

Paths above are relative to ignored `.data/jev-audit/`. Preserve these private
artifacts with the decision-trail archive; do not commit source-bearing data.

## Restart preparation: unchanged-kind evidence (September 20)

The earlier kind-prompt experiments added a language burden to satisfy a
needless rejection rule. A keep does not publish a new type claim, so there is
no reason to reject an otherwise valid source citation accompanying it. The
pipeline now accepts that optional annotation after the same provenance,
unique exact-span, duplicate-span, and role checks as changed-kind evidence.
It retains the raw decision in the private receipt/cache and still emits no
new type assignment for a keep. See the rollback flag and contract in
[Current pipeline](./pipeline.md#component-kind-review-component_kind_review-default-on).
No prompts, schemas, source ordering, or model settings changed.

`keep-evidence-replay-1789864366709/` reconstructed seven original ordered
production requests (three initial failures, three recovery controls, and the
real unknown-to-other moon control). Each ran three times against the same
local 26B model. The two production validator arms scored the *same* raw
answers: 12/21 passed the legacy contract, 21/21 passed the new contract, and
all 21 retained their prespecified kinds. All nine removed rejections were
valid optional evidence on an unchanged kind. This is a protocol improvement,
not a measured full-corpus semantic accuracy percentage.

`keep-evidence-review-20260920/` independently evaluated all 21 answers three
times with Jev. It supported the kind and citation answers for all 18
failure/recovery responses. It consistently disagreed with both answers for
the three unchanged moon control outputs (`other`): the current instruction
also says physical objects are items. That taxonomy ambiguity remains; it was
not caused or fixed by accepting optional keep evidence. Jev is not a blanket
approval of these controls.

The scoped tests cover both flag arms, identical wire inputs, raw evidence
retention, cache separation, changed-kind evidence requirements, and invalid
optional citations. At this checkpoint, 79 relevant tests, the full suite
(971 passed, 3 skipped across 81 files), and the ingest typecheck passed.
Advisory review: no additional semantic owner, lexical
heuristic, model call, database mutation, or claim deletion was introduced.
UI, migrations, and backup restoration are N/A for this isolated change.
The Chapter 3 identity-review failure and fresh-run readiness are separate
work; this evidence alone does not justify restarting ingestion.
