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

Following Hayden's September 21 approval, 31B is also the configured local
pipeline text model, not only an offline teacher. This selection does not
approve its outputs for training or certify a full ingestion run. Follow the
[31B validation record](./local-31b-validation-2026-09-21.md) for live gates;
retain this pilot's original provenance and quarantine rules below.

For identity examples, distinguish interpretation of the selected source
occurrence from correctness of its resolved stored destination. A valid
reading can inherit a wrong upstream binding. Such a trajectory remains
unapproved; do not turn the bad filing into a positive action target or
mislabel the source reading as wrong. Preserve both judgments and their
supplied-state boundary (see the 31B validation record).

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

## Restart readiness and reviewer diagnostics (September 20)

The old corpus remains intact: published/reader boundary 2, failed Chapter 3,
target 50, worker stopped. No database reset or new ingestion was performed.
The standing combined resolver gate, run against checkpoint `74a62ca`, passed
all 17 blocking cases three times (51/51 entity-level decisions). Its existing
nonblocking `klein-ch26` diagnostic still chose the priest three times. This
gate exercises the per-referent resolver, **not** the chapter identity
controller or terminal claim reviewer. It cannot certify those later stages.
Private gate log and manifest: `restart-joint-gate-1789865730259/`.

The Chapter 3 failure is inside the complete identity review, not evidence
that the initial extraction needs a larger output ceiling. The recorded
controller supplied 48 referents, repeated prior cards and source contexts,
and a full draft in roughly 58K input tokens. A revision mixed a revolver with
people and duplicated two referents across destinations. Later attempts
returned empty content or exhausted the 12,288-token output ceiling. The
original ordered requests, candidate-to-entity mapping, source, successful
and failed tool history are frozen in `ch3-stop-20260919.OIklbi/`.

Read-only local experiments did not yet establish a replacement controller:

| Diagnostic representation | Observed result; not a production gate |
| --- | --- |
| One chapter-wide handle per recorded prior entity | Three next responses accepted the draft without resolving the revolver; full controller completion was not tested by these responses. |
| Same handles plus full chapter source once | Three empty next responses. |
| Explicit mutually exclusive destinations and an invented example | Three malformed or semantically invalid revision calls. |
| Lazy prior-card retrieval | Three invalid revisions; missing prior targets and incorrect new-object decisions. |
| Focus one component, retain its original cards, compact other components | Three draft acceptances; the revolver remained unresolved. |
| Object-specific claim prompt with frozen known names | Three malformed structured responses on the recorded 19-candidate ownership packet. |
| Same claim prompt split by object/source block | 23/39 responses passed, ten malformed responses and six valid-but-mismatched groups; not a viable fix. |

An unresolved semantic decision is an allowed pipeline outcome. Leaving it
unchanged is not evidence that the reported continuity problem was repaired;
likewise, a valid next tool call is not a complete controller replay. None of
these experimental representations was shipped. One overlapping large local
request timed out and was cancelled with the remaining batch; exclude that
latency from serialized comparisons. The JSON-action variant of the lazy
experiment also had a harness bug that removed retrieval instructions; that
arm is quarantined, not evidence against correctly implemented action
transport. The local server's schema format remains prompt-grounded, not a
demonstrated grammar guarantee.

The reader evidence audit found a concrete input weakness: the prior revolver
card exposed only the observation about a yellow bullet near a wall, despite
other stored observations about the revolver's contents. The claim reviewer
also received only a heading for the resolved person, although the frozen
registry had four designations. These are observed representation omissions,
not permission to infer identity or ownership mechanically. Remedies still
need joint local replay with legitimate neighboring controls.

Jev stage-specific questions were more informative than a combined overall
verdict. `owner-stage-review-20260920/` evaluated 19 single-candidate packets
three times, separately asking ownership and source support, with frozen
known names and exact evidence/context. Expected labels were withheld from
Jev. It unanimously matched 16/17 prespecified ownership labels, including all
11 legitimate controls and five of six wrong-owner cases. It missed the
valve/switch structured detail, with provider confidence 0.09–0.25, and its
source-support answers for one legitimate ritual mention were unstable.
The two unscored claims stay diagnostic. This supports further calibration
of separate questions; it does not authorize Jev to repair the ledger or
establish a production confidence threshold.

The typed entity audit now exposes already chapter-gated observations,
structured facts, exact quotes, paragraph locations, and reader claim links
with `--details`; see [Current pipeline](./pipeline.md). No new query or
semantic selection was added. Live checks returned no revolver page at
Chapter 1 and its existing facts at Chapter 2; private reports are in
`restart-reader-inspection-1789865958784/`. Three new tests cover the compact
contract, detail provenance, and unavailable/unrequested pages. The full
suite passed 974 tests (3 skipped, 82 files), ingest typecheck passed, and
`git diff --check` passed.

Advisory review: audit projection only, no corpus mutation, new publication
authority, migration, provider fallback, or extra production model call.
Accepted limitation: `audit:db --details` includes large private chapter tool
traces; save its output privately rather than sending it to reader logs.
UI/build checks and backup restoration are N/A to the audit projection; a
verified recovery point is still required before the eventual fresh 0–50
run. Replay quality, not the unit-test count, remains the restart criterion.

### Earlier revolver loss: verified claim-review boundary

Following the missing Chapter 1 reader page back through the stored trace
found an earlier, shared failure than the Chapter 3 continuity symptom.
The Chapter 1 resolver proposed a new revolver and correctly attached the
later brass-revolver mention to it. The identity-reviewed object reached
terminal component `component:8e8325353ab8eb31`. In request
`9b00f030-a26a-47e1-b1be-c06aadfdfe8e`, the reviewer rejected the entity
because its source mention was not a self-contained proposition, and rejected
its provisional designation because it was descriptive rather than a name
adoption. It accepted the material observation, but
`enforceAcceptedEntityDependencies` then removed that dependent acceptance
along with the rejected new entity. The reader consequently had no revolver
at Chapter 1. This is a demonstrated loss at the component-review boundary,
not a guessed resolver failure.

`mention-scope-review-20260920/` gave Jev these two recorded decisions plus
three neighboring legitimate entity-mention controls under identical,
candidate-type-aware questions. All five matched the prespecified answers
unanimously (15/15 judgments). This narrow diagnostic supports the diagnosis,
not complete identity correctness or any untested replacement design.

`mention-scope-probe-1789866916583/` replayed both the original four-message
request and its six-message protocol-repair continuation with three repeats
per old/new arm. The added candidate-type clause fixed the entity rejection
in the valid repair-continuation responses, but still rejected the provisional
designation; the initial changed responses were malformed and also rejected
the material observation. No prompt change shipped. The next structural
question is whether source-attested mentions should remain solely with the
identity owner instead of receiving a second semantic veto during claim
review. That is an unimplemented ownership change requiring a complete
provenance path and failure/control replays, not permission to accept
unreviewed mentions or weaken exact evidence checks.

The later serialized namespace stress replay
`identity-namespace-probe-1789866539344/` also timed out on the recorded
post-rejection request after 240 seconds. The remaining diagnostic batch was
cancelled and its artifacts preserved. Thus the initial draft-acceptance
responses do not establish that namespace changes repair the failing
controller. The production controller remains unchanged.

### Restart validation: ownership and identity presentation

The subsequent implementation removes the duplicate mention authority instead
of adding another semantic pass. `IDENTITY_OWNS_MENTIONS` transfers the accepted
identity output unchanged, with exact handoff/evidence checks; facts and edges
still require their existing reviewer. See `docs/pipeline.md` for the executable
contract and the explicit legacy arm.

`identity-owned-controller-replay-1789869133938/` reconstructs the stored
Chapter 1 inputs and runs the complete production claim controller and cleanup,
with live calls and isolated caches. The six cases include the revolver loss,
the younger-sister description, and four neighboring mention/fact controls.
All 18 default-on replays passed. Legacy passed 14/18; its intermittent revolver
designation rejection and consistent relational-description rejection remain
in the saved results. Mention-only objects require no second model call.
The original first-request bytes and upstream accepted identity decisions are
checked, not reconstructed from alphabetized database JSON.

`shared-prior-controller-replay-1789869404618/` runs the full Chapter 3 identity
controller, including kind review, three times with one prior handle per
persistent entity across the chapter. All completed (23, 25, 25 model calls).
The entity-level partition equals the recorded resolver draft in all repeats;
this demonstrates controller recovery, not a fix for unresolved continuity.

The neighboring Chapter 1 test caught an unnecessary perturbation: adding a
prior-handle explanation when no prior candidates existed stalled. The shipped
selection supplies that explanation only when prior cards exist. Three live
legacy controls completed with their original entity assignments, sometimes
after empty-response retries. `shared-prior-controller-replay-1789870628920/`
then drove the default-on controller through those saved responses and checked
every outgoing request byte (51, 43, 50 calls) against the three live controls.
Thus the no-prior branch is request-identical, not an untested prompt variant.

`restart-identity-review-20260920/` independently asked Jev about 13 complete
multi-mention/unresolved Chapter 3 components, three times each. Ten groups
were consistently supported; the person-name group was unstable; the two
unresolved mentions were consistently flagged as defective. Those packets
have limited prior history and are diagnostic leads, not completeness proofs
or authority to change the partition. The revolver remains unresolved in this
old frozen upstream input, and the compound-university mention requires further
inspection. Neither is claimed solved by the namespace change.

The Chapter 2 neighbor controller also completed three times (24, 24, 23 calls)
in `shared-prior-controller-replay-1789870755373/`, retaining the recorded
entity assignments after translating the prior handle namespace. Chapter 1
had no prior targets; its complete default-on request equivalence check above
is the no-prior control. These are controller tests, not a fresh ingestion.

`identity-owned-controller-replay-1789870642893/` separately reran the existing
Chapter 2 person/possession packet. The ownership handoff retained every
prespecified legitimate mention/fact in all three default-on replays, including
two that legacy rejected. It did **not** fix the six wrong-owner item facts;
legacy accepted these in two repeats and rejected them in one. Jev independently
flagged all six in `restart-owner-review-20260920/` with frozen designations
supplied and local verdicts withheld; the unscored healing-time claim remained
unstable. This is an existing acceptance weakness, not a claim of solved
ownership. Names-only and two ownership-prompt experiments either kept wrong
owners or rejected a legitimate person action, sometimes producing incomplete
JSON. None of those prompt/card experiments shipped.

The required standing gate `restart-joint-gate-1789871167559/` found another
blocker: **16/17 blocking cases converged**, but the distinct-revolver fixture
joined Klein's object twice and chose a new object once on identical requests.
The pre-existing Klein/priest diagnostic also remains wrong. The two validated
ownership/namespace changes do not change resolver request bytes. The failed
gate is preserved and must be resolved before a fresh run; it is not being
reclassified as a passing diagnostic. Item-example and ordering experiments
are private and unshipped until the complete control battery converges.

Advisory code-quality review for the ownership/namespace checkpoint: one
identity owner, exact handoff and source checks, untouched claim semantics,
source/candidate membership preserved, reversible flag arms, private receipts,
and existing retry/fail-closed boundaries reviewed. 989 tests passed (3 skipped),
ingestion type-check and production build passed; `pnpm check` reported no
errors and three existing hints. The final focused boundary suite passed 45
tests after the no-prior prompt selection adjustment. UI/accessibility,
migrations, and new database query/index design are N/A. Accepted residuals are
the documented model errors, not weaker validators or silent fallbacks.
The stopped corpus remains intact. Its 39 application tables have been restored
to an isolated database and compared by row count and typed Chapter 2 audit;
only the audit's unordered top-level suspect list required sorting. Private
decision trails/caches and source EPUB are separately archived. Completing the
remaining audit archive and passing the model gate still precede any reset.

### Item restart blocker resolved: source evidence before comparison

The item examples and source-last ordering trials did not pass their controls.
The smaller successful change keeps the five-field item contract but asks
`currentReferent` to quote the current scene, and makes the existing examples
copy their target passage rather than echo their proposed noun. No new
demonstrations, semantic parser, additional model pass, or identity override
was retained. `RESOLVER_ITEM_SOURCE_EVIDENCE=0` restores the previous request.

`restart-item-source-probe-1789872210434/` passed all eight item/neighbor cases,
three repeats each. The committed request builder's on/off arms were then
compared byte-for-byte with all 16 saved experiment/baseline requests. The
complete production joint gate `restart-joint-gate-1789872400766/` passed
**17/17 blocking cases, each 3/3**. This supersedes the failed readiness gate
above without hiding it. The existing non-blocking Klein/priest diagnostic
still fails. Scoring is at entity level: varying comparison prose and
designation-kind choices are not certificates of naming accuracy.

Jev's independent pair audit `restart-item-review-20260920/` supported the
distinct-revolver diagnosis and six of seven prespecified pair labels across
three repeats; it abstained on the Welch-heading continuity pair given only
that pair's limited prior context. These are retained limitations, not an
automatic reason to change the corpus or control labels.

Final code-quality pass: 990 tests passed (3 skipped), ingestion type-check and
production build passed, and `pnpm check` reported zero errors with the same
three existing hints. The source-evidence flag is captured in provenance and
request/cache identity; non-item request bytes, candidate membership/order,
source values, tools, output fields and semantic authority are unchanged.
The next step is the approved fresh 0–50 validation run, not a claim that all
model mistakes or the retained wrong-owner claim cases have been solved.
