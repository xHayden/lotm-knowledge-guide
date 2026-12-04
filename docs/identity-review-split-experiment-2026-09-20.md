# Identity-review split validation

## Status

The comparison-based identity owner is under validation in the worktree. It
is not yet checkpointed for ingestion. The worker remains stopped: published
and reader boundary 7, failed Chapter 8, target 50. These experiments have not
repaired or reset corpus, cache, receipt, publication, or reader data.
The independently validated content-final transport repair is checkpointed as
`343eab0`; that checkpoint does not accept the comparison owner.
The later progress-scoped repair and concrete schema feedback are independently
checkpointed as `5e66ccc`; they likewise do not certify identity semantics.
Read-only comparison-lineage export, its tests, and measured Jev endpoint-binding
guidance are checkpointed separately as `b077465`.
The independent [reader identity authority fix](./reader-identity-authority-2026-09-21.md)
is checkpointed as `6753033`. It removes name-based component unions by default;
all current Chapter 1–7 topic and graph projections remain unchanged.
The independent [potion-kind scope fix](./potion-kind-scope-replay-2026-09-21.md)
is checkpointed as `61044a4`; it passes all 27 implemented-arm checks and the
54-check standing kind gate. It
corrects a shared 26B/31B kind error; neither that fix nor the teacher's naming
results certifies the complete comparison owner.
The [pipeline map](./pipeline.md#4-complete-pre-claim-assignment-review) owns
the executable contract and retries. The `IDENTITY_REVIEW_COMPARISONS=0`
rollback was removed in December 2026; see the final section. The experiments below used `gemma4:26b-mlx` unless labeled teacher.
Hayden subsequently approved 31B for local pipeline generation; the separate
[31B validation record](./local-31b-validation-2026-09-21.md) tracks that
configuration and its new gates without relabeling historical results.

## Original failure and structural change

Run `468da814-d09b-4e53-86dc-24ff23cfcc42` exhausted a 12,288-token output budget
on a 52,660-token identity-review prompt. Later whole-operation attempts hit
the approximately five-minute headers timeout. The last request contained
85 referents, 680 prior-card occurrences, and 89,976 reported input tokens.
An eight-minute diagnostic replay also failed. Increasing the deadline alone
was not a demonstrated remedy.

The replacement retains one identity authority but uses fresh conversations
for focused comparisons. It assembles only model-declared equivalence, keeps
original referents and mention-bound prior receipts, and requires complete
chapter review before materialization. Exact source replaces generated broad
interpretations on candidate cards. No lexical identity veto, extra Jev
acceptance stage, model switch, or prose-based deterministic repair was added.

## Current acceptance gate

Frozen Chapters 1–8 contain original source, candidate sets, prior-ID mappings,
and request ordering. They are independent historical replays, **not** a newly
ingested eight-chapter corpus. Cache and receipt effects are memory mocks;
publication is never called. Recorded historian responses are reused exactly.
Additional prior tools are separately frozen read-only Chapter N−1
reconstructions with current adjudications, explicitly not original outputs.

The current control file is `comparison-controls-v14-20260921.json`: 74
source-reviewed pairs. Version 13 adds the Chapter 6 naming/person continuation and
two Chapter 5 physical-card negative controls to the prior 69-pair v11 battery.
These were added during the latest breadth run, not preregistered; completed
requests are rescored without changing existing labels. Valid baseline decisions
and designated required fixes are blocking; other old defects remain visible
diagnostics. The new Chapter 6 naming case explicitly expects the established
human root, not its erroneous historical card root; v12 omitted that root
annotation and triggered the scorer's default prior-preservation check.
The old result is retained, not relabeled as a semantic regression.
Version 14 adds the Chapter 5 language-name continuation and language/country
distinction after the typed history trace below. These are also post-run
controls; the original 102 requests are rescored without another live call.
Scoring follows resolved entity identity, not candidate-handle spelling.
Specific bad historical roots are not preservation targets: city/country,
face/person, sergeant/army, and two distinct women have source-grounded root
expectations. These exceptions are private labels, never model inputs.
Chapter 3's additional controls and the second woman's root correction were
added after the first relevant replay; they are not described as preregistered.

Acceptance requires three unanimous repetitions of required cases under the
combined configuration, with component-kind review included, plus the standing
resolver joint gate. Earlier successful experimental arms do not certify the
final arm. Interrupted runs and isolated first-response probes do not count
as completed controller passes.

Observations before the latest scope clarification (not certification of the
changed prompt):

- Chapter 3 completed with all eight controls passing: 93 calls, 593.0 seconds,
  no whole-operation retry. Its complete 93-request sequence remains
  byte-identical after the scoped exact-error repair change.
- Chapter 4 completed with all required controls passing, but one old
  deity-name continuation remains missed. Its unchanged first 63 requests
  were replayed byte-for-byte, followed by 41 live calls including kind review.
  The 188.8-second elapsed time is **only the live suffix**, not full-chapter
  latency. This is one completed hybrid replay, not three fresh repetitions.
- Chapter 6 completed in 83 calls / 447.7 seconds with all six required
  controls passing; the existing flattened-language-footnote diagnostic
  remains distinct. This is one full live repetition.
- Chapter 7 then failed at a subset that the model joined to both the card
  collection and broader system. The controller blocked those incompatible
  prior identities but the model repeated its answer on all attempts.

The latest arm adds a general referent-scope clarification to the prompt.
The exact failure was wrong 3/3 with the original prompt; the new prompt
produced the expected new-object outcome 3/3 and preserved six adjacent
controls 3/3 each (21/21). The original probe scorer incorrectly demanded an
optional negative comparison for the broader system. Retained entity-level
scores instead require an explicit new root and no positive joins; omission
is not treated as a semantic negative label. These initial-response probes
are not full controller passes. The breadth gate remains unaccepted; the
later standing resolver gate result is recorded separately below.
No ingestion restart.
The first full Chapter 7 scope-arm replay completed in 63 calls / 298.8 seconds
with all six required controls passing. Its two pre-existing persona
continuations remain failed diagnostics. The selected prior change for the
second title rejects the old physical-card capture; it does not change the
person's identity, but still leaves an unnecessary separate title object.
The v10 gold root for that title expects the person rather than preserving
the bad historical card binding. All 63 request bodies replay byte-identically
under the corrected gold; this is rescoring, not another live repetition.
Chapter 8 completed identity and kind review in 170 calls / 1,237.7 seconds,
but failed two root checks: the capital continued the historically mixed
city/country prior. Completion alone is not acceptance. No other chapters
ran in that arm after the failure.

An independent Jev audit of Chapter 7 also exposed a designation-scope
regression: a quoted potion name inside a formula sentence was interpreted
as the entire formula, creating a duplicate. Version 11 makes that root and
the two persona continuations required fixes. A general wording probe fixed
none of these three cases (0/9), while preserving six controls (18/18).
Positive examples fixed one persona but destabilized a subset control;
neither prompt arm was adopted. Subsequent source-first ordering, complete
chapter source, separate interpretation calls, hiding the earlier proposal,
and changed output labels did not unanimously resolve the target cases.
Reasoning alone corrected the first persona 3/3 but still missed the second
3/3, so that slower arm was stopped with its completed responses retained.
These initial-response probes do not certify the production controller.

The current worktree experiment combines an explicit mention-coreference
contract with comparison coverage of the existing source-context neighborhood,
using the standard non-thinking agent policy. It adds no new semantic validator,
provider, sampling knob, or acceptance owner. Full combined controller gates
are still pending.

A title-enum reasoning trial was withdrawn: two of its 30 initial responses
exhausted the unchanged 12,288-token ceiling (borrowed code name and father
role). The other 28 selected the expected entity, but only 22/30 also completed
the required comparisons. These are initial-response results, not controller
passes. A separate audit-only sampling experiment uses
[Google's documented parameters](https://huggingface.co/google/gemma-4-26B-A4B/blob/main/README.md)
on a planned five-case title battery. It was time-boxed after five completed
responses to prioritize complete controller replays; the interrupted third
borrowed-name response and remaining cases are not passes. This partial probe
does not establish reliable sampling settings and changed no production defaults.
The ten-case initial battery includes one explicit full-formula-span
counterfactual from the same source sentence; it is not misreported as an
originally inventoried mention. All raw failed and successful responses remain
private; incomplete coverage is not scored as a completed semantic decision.

The complete non-thinking coreference/context arm finished Chapter 7 in
64 calls / 372.2 seconds, including component-kind review. Seven of nine
required pair/root checks passed; both persona continuations still failed.
The named potion root and subset contrast passed this repetition. The harness
stopped on the semantic failures, so its queued Chapter 3 did not run.
This is an unaccepted arm, not a successful restart gate. Exact evidence is
in `focused-identity-production-coreference-context-fX7Gtb`, with source snapshot
`comparison-decision-last-code-VLv7m3`.

The standing combined resolver gate passed all 17 blocking cases, three times
each, including the item-continuity cases. The existing non-blocking Chapter 26
Klein/priest diagnostic failed 3/3 and is not hidden in that result. Complete
ordered requests, responses, and completion metadata are retained in
`comparison-standing-gate-v0SV5j`. This certifies that resolver configuration,
not the still-failing downstream comparison owner.

A subsequent diagnostic breadth run uses this same non-thinking arm and
continues after completed semantic failures without relabeling them as passes.
Chapters 1 and 2 completed identity and kind review: 87 calls / 554.7 seconds
and 65 calls / 426.5 seconds respectively, with all four and two controls
passing. Chapter 3 also completed in 103 calls / 879.9 seconds, with all eight
controls passing, including the father/sergeant root correction. Chapter 4
stopped after 71 calls / 578.0 seconds: the model again placed `same_object`
in `ifNoPriorMatch`. In-context repair sometimes corrected it, but source
confirmation reintroduced the invalid value after the repair budget was spent.
All whole-operation retries exhausted. Chapters 5, 6 and 8 did not run in
this attempt. Evidence is in
`focused-identity-production-coreference-breadth-diagnostic-SDhUtP`, source
snapshot `comparison-decision-last-code-JAZw6y`. This is one repetition per
chapter, not the three-repetition acceptance gate.

After the progress-scoped transport fix, the diagnostic run
`focused-identity-production-repair-breadth-JpHPOZ` completed Chapter 5 in
102 calls, including kind review. All eight original required checks passed;
the old animal-trainer/speaker continuation remains missed. The two newly added
physical-card controls also pass when all 102 request bodies are replayed
byte-for-byte (`focused-identity-production-repair-origin-controls-Yzdu4x`).
This is one live repetition, not three. Source snapshot:
`identity-experiment-source-5NcFNz`. Other local probes briefly shared the
model server, so elapsed time is not an uncontended latency benchmark.
Independent Jev auditing completed 417 evaluations over 139 comparisons,
with 124 unanimous agreements and 15 disagreements, including uncertain prior
continuations and proposed joins among invocation names. These are diagnostic
leads, not 15 confirmed corpus defects. See `comparison-bound-breadth-ch5-repair-20260921`.

Chapter 6 completed in 84 calls including kind review, preserving all six old
required checks. Its naming occurrence now joins the established human and
explicitly rejects the physical-card candidate. The new human-root control
passes when all 84 request bodies are replayed byte-for-byte under v13 gold
(`focused-identity-production-repair-origin-root-controls-RIgYA9`). This is
rescoring one live repetition, not three fresh runs. The original v12 root
annotation mistake is retained in `focused-identity-production-repair-origin-controls-lG28dV`.
Jev completed all 435 evaluations over 145 comparisons, agreeing on 139 and
flagging six (`comparison-bound-breadth-ch6-repair-20260921`). Flags include
inherited city/country contamination and disagreements over valid language,
person and class continuations; agreement is not accuracy.

Chapter 8 completed in 173 calls / 1,655.2 seconds including kind review.
All 20 pair relationships matched their labels, but two checks still fail
because the city's root is the historically contaminated country/city record.
Thus the result is **18/20**, not a passing gate. All 173 request bodies verify
byte-for-byte under v13 controls in
`focused-identity-production-repair-final-controls-yA9yEb`. The earlier
Chapter 5 city/country origin case already exists in v13 and passes with a
new city root; that does not repair the later frozen retrieval records.
Jev completed 636 evaluations over 212 comparisons, agreeing unanimously on
205 and flagging seven (`comparison-bound-breadth-ch8-repair-20260921`). It
flagged the mixed city/country target, but also proposed the wrong face/person
join, was unstable on palm/person and borough/city distinctions, and abstained
on three prior continuations. These are seven leads, not seven confirmed errors.
There are 643 attempt receipts: 636 readable evaluations and seven failed
attempts without usable usage metadata. Returned Gateway cost metadata was
zero; missing failed-call cost is not counted as known zero.

Measured total local input/output tokens for these complete chapter replays
were 530,326/14,503 (Ch5), 448,846/14,192 (Ch6), and 1,207,057/22,084 (Ch8).
Largest requests were 10,062, 9,532, and 14,368 input tokens respectively.
These include identity and kind review, not extraction, articles or a whole
pipeline run. They show bounded requests, not linear total cost. The later
source snapshot `identity-experiment-source-NmR4Ot` includes the v13 scorer
and audit-only footnote hooks; production comparison code is unchanged.

A fallback-field wording probe (`focused-identity-production-fallback-contract-probe-UDiJbX`)
replayed the exact first 60 archived calls, then ran the remaining Chapter 4
controller live. Two repetitions completed with all ten checks passing (116
and 111 total calls, including the archived prefix); the third exhausted the
same enum failure at the target referent. The wording was not adopted.
Jev's bound-endpoint audit of the first completed repetition agreed on 203/208
emitted comparisons and marked five uncertain; it does not cover omissions.
An initial-response boolean fallback probe (`comparison-boolean-fallback-aTLQcc`)
returned valid boolean fields in all 12 responses but had two unrelated malformed
comparison keys. This was not a complete controller pass or an adopted schema.

The newly isolated transport issue is phase ownership: a repaired valid answer
can require new candidate-source confirmation, but the next generated answer
inherits the already-spent repair budget. Progress-scoped renewal alone passed
only 2/3. Renewal plus concrete schema issues completed the target 3/3 both
from its exact 60-call prefix and with the later archived failure injected.
Entity continuity was preserved. These intentionally stop at the next referent,
not chapter completion; see the [transport replay](./content-final-repair-replay-2026-09-21.md)
for exact request deltas, rollback controls and limits. No comparison prompt
or schema changed in this experiment.

Further read-only probes did not justify another production pass. Removing
provisional inventory labels and renaming the meaning/relationship fields did
not fix the chosen-name failure. A reference-assignment wording improved that
case but inconsistently selected the physical card for the borrowed-name case;
adding an explanation of name origin regressed the first case again. Compact
answers without meaning descriptions omitted the relevant bearer. Separate
one-candidate questions linked the borrowed name to both the person and the
card. Full-chapter versions also produced malformed initial responses and
conflated an individual card with its collection. None of these arms was
adopted, and none is a complete controller pass. Raw artifacts include
`comparison-designation-meaning-OFRt3o`, `pct2bY`, `AxNVLg`, `36KwEv`, `hSt9fV`
(with the same prefix), and `comparison-reference-pairs-yuVfIC`, `3daTtF`,
`hwH6OR` (with the latter prefix). The first fail-fast probe's duplicate
result-file write raised `EEXIST` after preserving its results; that audit-only
bookkeeping error was corrected without rerunning or relabeling its decisions.

Further probes remain rejected: adding a `designation_of` label repaired one
name but failed the borrowed-name case (`comparison-designation-meaning-SRxJiQ`);
bound questions sometimes attached a title to an unrelated prior woman
(`tkPysx`); removing earlier distinction history improved both names but
regressed the full-formula-span control (`OSeHwd`); explicit identity-versus-
relevance wording then regressed the potion-name-only span (`YonMaW`);
candidate-neighborhood source focus (`k4gNLy`) and exact selected-span marking
(`ufLVbq`) did not fix the naming case. Prefixes for these abbreviated artifact
names are `comparison-designation-meaning-`.

Supplying already-recorded independent Jev continuation probabilities was also
not robust: the first-response arm missed the borrowed-name target in one of
three repeats; the second-response arm failed the first name in all three
(`nNLulv`, `0pv8ZB`). No Jev advice/correction loop was added to production.
These probes are initial responses: missing coverage or a tool request is
incomplete, not a completed semantic failure. All requested controls and
failed/incomplete outputs are retained; none is relabeled as a pass.

A smaller keyed filing-decision contract (`comparison-designation-meaning-CXUNk7`)
completed none of 30 initial-response probes: most requested tools, while
others echoed schema or returned malformed output. The initial-response harness
did not execute those tools, so this is incomplete evidence, not 30 semantic
failures. No filing-contract implementation was adopted.
The complete shared-agent probe (`filing-controller-nJCj1C`) then failed the
first case's schema contract 3/3. Adding only an explicit response instance
(`filing-controller-H1xMtH`) completed that case with the correct identity 3/3;
the next case requested prior evidence absent from the archive. A separately
frozen, read-only N−1 reconstruction supplies that evidence in the continuation
probe, rather than treating the missing tool record as a model failure.
That continuation (`filing-controller-H2pLWz`) produced the same unnecessary
new-persona record twice and exhausted the output budget on the third repeat.
It is rejected; later queued controls did not run. No smaller filing schema,
negative-history removal or alternate identity authority was adopted.
A separate exact-input representation probe exposed existing model-emitted
kinds on chapter-candidate members (`comparison-designation-meaning-usZjnp`).
The first persona case still failed 3/3, so the arm was stopped and not adopted.

Removing the designation-kind classification task from the same identity
response was also tested (`comparison-designation-meaning-maRLHf`). Only that
system instruction, example field and final-schema field changed; packets,
candidate ordering, tools, seed and the production 26B model stayed identical.
All three responses were schema-valid with required comparison coverage, but
all still treated the chosen name as distinct from its bearer. The probe
stopped at that failed case; later queued controls did not run. This does not
support adding another production classification call to fix that failure.

A model-only initial-response teacher probe
(`comparison-designation-meaning-hApkVq`) changes the local model to the
approved offline `gemma4:31b-mlx`, retaining the request otherwise exactly.
The full-formula-span remains a separately labeled counterfactual. Ten of 18
responses satisfy both schema/required-comparison coverage and identity labels:
the subset, physical-card and full-formula controls pass 3/3, while the named
potion passes 1/3. All eight other responses fail the fallback-field enum.
The six persona responses explicitly select the correct bearer and reject the
physical namesake where supplied, but are still invalid complete responses.
No coercion turns these into valid decisions or approved training targets.
This is evidence for bounded teacher investigation, not a production-model
switch or completed controller gate. The recorded teacher digest is
`637cc0ff15709212de4aa694be67e3af5e80533ca538c86ad69c53c511e40840`.

A bounded production-controller teacher replay is also retained in
`focused-identity-production-teacher-tail-schema-feedback-niflKu`. The first
25 archived 26B responses establish the same incoming Chapter 7 state;
subsequent live calls change only the model field to 31B. Five prefix requests
have the explicitly declared schema-diagnostic suffix added by the committed
transport fix; every other byte is verified. This is not a wholly fresh 31B
chapter, nor a byte-identical historical prefix with no deltas. All three
completed repetitions pass all nine pair/root checks, including both persona
continuations, the physical-card distinction and potion/subset controls. It
uses 42 live calls per repetition after the 25 archived calls and includes
component-kind review. Reviewed assignments, reference maps, entity/alias
outputs and kind labels agree across all three. Their wall times are 1,626,
1,466 and 1,457 seconds; the first and third include contention with other
local probes and must not be presented as clean throughput benchmarks. The actual teacher
wire is saved separately from the reconstructed 26B base request. Production
configuration, cache, receipts and publication remain unchanged.
`teacher-controller-summary-MxcMiW` independently verifies every live model-only
wire delta, all 25 prefix requests and the five allowlisted feedback deltas
per repetition, and retains result hashes and phase-specific usage. Its
provenance clarification qualifies the older `teacher-model.json` shorthand
about prefix equality. The loaded teacher harness is preserved in source
snapshot `identity-experiment-source-gI9yzZ`; later audit helpers and v14 gold
are frozen in `identity-experiment-source-Lpc4rj`. Earlier fixed-prefix controls
are not three fresh teacher samples. These nine identity checks do not score
every kind judgment: both recorded model runs reclassify an established potion
as a Sequence from formula-only wording. The subsequent local-26B
[kind-stage fix](./potion-kind-scope-replay-2026-09-21.md) addresses that separate
finding; these archived teacher runs do not include or validate the new prompt.

Jev independently evaluated all 71 explicit comparisons in that first hybrid
result three times (`comparison-bound-teacher-ch7-20260921`): 63 unanimous
agreements and eight leads, with no failed packets. These are agreement
counts, not accuracy or complete coverage; early decisions come from the
archived 26B prefix. Source inspection finds four abstentions on prior
continuations, an unstable Roselle continuation, a false person/card join,
a false potion/person join, and an unstable person/potion distinction. No
new confirmed teacher defect follows from those eight leads. In particular,
Jev incorrectly recommends joining the adopted Hanged Man persona to the
physical card. This remains evidence against using classifier confidence as
automatic identity authority. Missing comparisons remain outside this audit.

Private current evidence, all under `.data/jev-audit/`:

| Artifact | Purpose |
|---|---|
| `focused-identity-fixtures-combined-jKS1Ur` | Byte-identical combined frozen fixtures, with hashes and original paths |
| `focused-identity-production-source-block-required-9ej7sd` | Completed Chapter 3 and interrupted partial second repetition |
| `focused-identity-production-exact-repair-ch3-wire-UqmBDL` | All 93 Chapter 3 requests reverified after the repair change |
| `focused-identity-production-source-block-breadth-Nb5zKV` | Earlier Chapter 5 success and Chapter 4 schema failure |
| `focused-identity-production-ch5-root-score-UYatX3` | Exact offline replay applying corrected second-woman gold root |
| `comparison-schema-feedback-T1MG8e` | Exact Chapter 4 repair probe: old feedback 0/3, exact-error feedback 3/3 |
| `focused-identity-production-exact-repair-ch4-oYKUKU` | Production-controller Chapter 4 continuation through repaired failure |
| `focused-identity-production-exact-repair-breadth-dZ3u4G` | Remaining breadth gate |
| `comparison-object-scope-pVPdYZ` | Exact failure/controls, original comparison scores and corrected entity-level scores |
| `focused-identity-production-object-scope-breadth-xGDRTo` | Completed Chapters 7 and 8; failed capital root checks |
| `focused-identity-production-ch7-root-score-bQjWgc` | Exact Chapter 7 rescoring with corrected persona root expectation |
| `comparison-decision-last-code-TwKS52` | Current scope-arm source snapshot, fixture labels and hashes |
| `focused-identity-recorded-6YdNQY` | Rollback verifies all 47 archived requests and old decisions/failure |
| `focused-identity-recorded-NjsaDj` | All 47 rollback wires reverified after the scoped reasoning option |
| `comparison-decision-last-code-Wd8OmU` | Source snapshot before later audit-only harness bookkeeping |
| `comparison-decision-last-code-T5C8Dg` | Full earlier investigation report retained before condensing this document |
| `comparison-designation-meaning-Wx7XvS` | Rejected wording-only probe: all three target failures persisted |
| `comparison-designation-meaning-Fg8iWg` | Rejected positive-example probe: one fix, subset regressions |
| `comparison-scope-ch7-20260921` | Independent 144-evaluation Jev audit of 48 Chapter 7 comparisons |
| `comparison-decision-last-code-Y98i6g` | Recoverable source snapshot immediately before the coreference/title-reasoning experiment |
| `comparison-designation-meaning-0esz8N` | Current combined initial-response probes; not completed controller passes |

`replay-focused-identity-20260920.mjs` drives the production entry point and
stores ordered wire requests, raw responses, controller traces, results, and
scores. Recorded-failure success requires every archived wire to match; a
wrapped request-drift assertion cannot count as reproducing a network error.
Rollback checks unchanged historical decisions, not whether the old controller
repaired the new arm's required fixes. Historical identity fixtures exclude
later kind calls; use `KIND_REVIEW=0` for that exact rollback test.

## What the rejected arms taught us

| Experiment | Observation and decision |
|---|---|
| Mutable working-partition split | Completed Chapter 8 in 67 calls / 426.7 seconds but introduced borough/city and later body-part/person joins. Withdrawn. Smaller calls alone were insufficient. |
| Generated meanings on comparison cards | Completed in 117 calls / 661.6 seconds, but merged an island with its harbor and two governing bodies. Rejected; exact member source replaced those meanings. |
| Exact source cards | Three Chapter 8 passes preserved all 20 controls: 117–121 calls, 779.7–815.9 seconds, maximum request 9,700 input tokens. Later broader input changes still needed joint validation. |
| Empty-candidate packet | Chapter 1 returned read-ahead block IDs as candidate handles. Explicit empty-candidate scope passed three Chapter 1 repetitions. |
| Contradiction feedback only | Chapter 2 exhausted all attempts. Current-handle feedback alone did not fix competing earlier decisions. Showing existing explicit distinctions before generation was the better hypothesis. |
| Content-final transport | Closing tools during schema repair/source confirmation fixed some malformed outputs, not all. The local schema field is prompt-grounded, not a grammar guarantee. |
| Relationship enum after rationale | Fifteen bounded responses produced 13 production-parser-valid finals and two valid tool requests. Chapters 2 and 3 then completed three times, but the father/sergeant repair held only 2/3. Rejected as a complete semantic fix. |
| Same-block required comparisons | The model recognized the father but compared only the wrong army proposal. Exact block equality now selects extra comparison work, never identity. Chapter 3 subsequently passed all eight controls on its first full run. |
| Exact schema-error repair feedback | Chapter 4 repeatedly put `same_object` in the new/unresolved field. Generic repair reproduced the mistake 3/3; appending the existing parser diagnostic repaired it 3/3 without changing valid comparisons. Scoped to the new content-final path. |
| Referent scope | Chapter 7 conflated a subset with both its collection and system. A general scope clarification corrected all three exact probes and preserved six nearby controls three times each. Full combined validation remains required. |

The mutable-partition implementation remains recoverable in
`focused-identity-split-experiment-20260920.patch`, SHA-256
`f6fec4f8b5cfa83de957e359bafff5297484f69d268dfb6aff6b9c94724cbc65`.
It was withdrawn against checkpoint `ff61823`, not silently shipped.
The original Chapter 8 archive is `.data/audit-bundles/ch8-network-failure-20260920`;
diagnosis is in `ch8-timeout-diagnostic-lXdQJj/REVIEW.md` under the private audit
directory. The longer history and artifact names remain in the report snapshot.

## Semantic findings and limits

The frozen records locate city/country contamination at Chapter 5: the
resolver selected the country for the capital and old identity review
accepted that proposal. Chapters 6 and 8 retrieved mixed prior cards. New
replays separating the objects do not repair the published historical prefix.

The typed history trace `geography-origin-cOVs0N` narrows that origin further.
At Chapter 4, the root is the country. In Chapter 5, the resolver files the
short language occurrence at b50 on that country and also files the capital
at b83 on it. Both names appear on the published record; its heading changes
to the city. Chapter 6's geographic short name changes the heading again,
without undoing the mixed history. This happens with name unions explicitly
disabled and is not fixed by the separate reader-authority correction.

The revised Chapter 5 replay instead joins the short language occurrence to
the language, preserves the established country, and creates a separate city.
Version 14 freezes the two language controls with an explicit new-language
root expectation, not preservation of its wrong historical country target.
All 102 recorded request bodies verify exactly in
`focused-identity-production-language-origin-rescore-pbnw3Q`; all 12 required
Chapter 5 checks pass, while the old animal-trainer diagnostic still fails.
This remains one live result with additional post-run scoring, not three
successful repetitions or a freshly rebuilt downstream corpus. Do not weaken
the Chapter 8 mixed-prior controls based on this prevention hypothesis.

Jev's original three-packet origin check
(`language-origin-controls-audit-20260921`) correctly separates country/city
and language/country 3/3, but wrongly separates the two occurrences naming the
same language 3/3 at confidence 0.98. That packet retains the inventory's
incorrect `place` label on the short language name. Source review establishes
the expected identity; high classifier confidence does not overrule it.
Removing only both referents' inventory kind/name-kind labels preserves the
two correct distinctions but still misses the language continuation 3/3
(`language-origin-no-labels-audit-20260921`, confidence 0.67–0.76). The bad
inventory label therefore is not established as the sole cause, and removing
it is not adopted as a validated audit remedy.

### Prior evidence does not by itself repair a contaminated identity

The focused owner requires source inspection for a selected current-chapter
object, but allows a pure prior target to be accepted from its retrieval card.
Read-only Historian reconstructions (`bound-prior-evidence-VwZWgG`, `Xc5CD2`,
and `91oFt0`) checked that asymmetry against the bad city target and legitimate
person/alias and country continuations. The mixed target's available facts
and neighbors expose both city and country history. The first reconstruction's
tool trace labels the calls `model` to mirror the original tool interface;
these queries were actually audit-script-selected, not generated by a model.
Subsequent reconstructions correctly use the `orchestrator` origin. All use
read-only N−1 transactions, retain current-adjudication caveats, and change no
corpus state.

In `prior-evidence-probe-5uBNpf`, the exact original city request selected the
bad target 3/3. Prefilling only its actual prior facts/neighbors rejected that
target 3/3, but omitted required comparisons in every answer. Both legitimate
continuations passed 3/3 in both arms. Independent Jev endpoint checks passed
all six packets three times each (`prior-evidence-controls-audit-20260921`),
including rejecting the original bad join without the additional evidence.
These observations do not validate a production inspection policy.

The actual production coverage loop then reversed the apparent fix 3/3
(`focused-identity-production-prior-evidence-target-8jr0bA`): all 25 prefix
requests verified exactly, but after completing the omitted comparisons the
model again selected the country/city root. A separate audit-only readiness
overlay delivered the same evidence only when that prior candidate was
selected (`focused-identity-production-selected-prior-confirmation-DGTNup`,
specification `selected-prior-readiness-spec-6qqWBX`). It also retained the bad
join 3/3. Both probes intentionally stop before the next referent; the wrapped
network error is that injected stop, not a provider failure or chapter pass.
No prior-inspection flag, async readiness API, extra production call or
name-mismatch veto was adopted. This is another measured example of why
initial-response success cannot replace the combined controller gate.

### Lost source footnote structure

The original EPUB's `EPUB/text/ch010.xhtml` explicitly links the marker after
`Jotun` (`fnref1` → `fn1`) to `Language of Giants.`. The parser preserves
`Jotun1` in block `b52` and the note in `b77`, but drops their reference link.
The standalone note then enters identity review without that source structure.
This is a proven source-representation omission, not an inferred language rule.
Private extraction artifacts `footnote-source-probe-ie9QOv` and `C6huVH`
retain the original XHTML/hash and assert every normalized block matches the
frozen production fixture exactly.

Three model-facing probes replayed the first 64 Chapter 6 requests exactly
and changed only the final note occurrence: explicit link metadata, link-based
comparison routing, and nearby DOM markup plus a generic link instruction.
All preserved the existing required controls but missed the translation
continuation 3/3. Artifacts are
`focused-identity-production-footnote-source-probe-I8YS3p`,
`focused-identity-production-footnote-route-probe-R2MNhU`, and
`focused-identity-production-footnote-markup-probe-tnLLqZ`. Kind review was
excluded from this isolated probe. The routing/markup arms change what the
model is asked to compare; they do not implement new controller coverage checks.
No parser, import, schema or production prompt change was adopted. Preserving
structure is needed for faithful evidence, but these probes do not demonstrate
a reliable local-model remedy. Original EPUB retention is now an explicit
decision-trail coverage requirement.

The independent Jev check (`footnote-source-controls-audit-20260921`) also
does not validate a remedy. Without the link, the positive continuation was
unstable; with the explicit link/markup it was incorrectly rejected 3/3.
The nearby Elvish negative control passed 3/3 in both arms. All four packets
completed, so this is a semantic limitation, not a transport failure. The
source-reviewed positive label comes from the original EPUB; the lossy arm
is not claimed to contain enough evidence to establish it.

### Confirmed identity-edge contamination

A typed, read-only reader trace with `nameUnion:false` proves a separate path
for the person/card conflation. At Chapter 5, the human root
`02dbbf6d-89f4-43d8-9618-24ef5b1c8040` and physical-card root
`268f5ce5-0454-41bc-b25f-5acf816e6dcf` are separate. At Chapter 6, published
relationship `6fded0f1-7317-494d-88f0-f63fc4608c72` joins them through
`same_identity_as`. Chapter 7's historian can consequently retrieve combined
person/card history. Reader name union is not necessary for this defect.
The earlier Chapter 6 resolver/review also assigned the naming occurrence to
the card root; the relationship is the later operation that collapses the
already-published human and card objects.

The exact terminal component-review packet identifies its endpoints as a
person and an item. It inspects the adjacent naming dialogue, then accepts the
edge explicitly because the persona-adoption instruction calls this confirmed
identity. The legacy extraction and review contracts both encourage connecting
the bearer to the adopted designation's registry topic without adequately
distinguishing an unrelated object that supplied the name. This is a prompt
contract defect as well as an upstream assignment error; it is not evidence
for a deterministic person/item veto. Legitimate later identity revelations
must remain possible, and types alone cannot decide them.

Private evidence: `persona-publication-beEc7n`, the original Chapter 6 bundle,
and `persona-endpoint-recorded-uAaKsU`. The latter replays all 11 original
request bodies across the failed edge and three nearby relationship controls
byte-for-byte through the current production component-review entry point.
It scores terminal dispositions, not publication/dependency cascades: the
isolated controls omit unrelated approved entity components. The first harness
version read the wrong result field; its raw outputs remain retained, and the
corrected offline replay verifies the archived decisions directly.

Jev independently rejects the bad edge 3/3 using the original evidence and
again 3/3 when a bounded Chapter 5 ledger projection is included. The three
nearby accept/reject controls agree 3/3 each. These are diagnostic checks,
not a validated local-model remedy. The first full prior-page packet exceeded
the existing request cap and was not evaluated; only its explicitly bounded
replacement completed. Artifacts: `persona-endpoint-audit-20260921` and
`persona-endpoint-prior-audit-20260921`. A scoped replacement for the terminal
persona contract passed 21/21 historical-card checks but failed the bad-edge
case 3/3 when combined with today's identity-context cards. Adding an explicit
instruction to inspect both existing endpoints before confirming identity
passed all 21 current-configuration checks, including legitimate revelation
and adoption controls. The implemented replacement reproduces all 84 tested
wire requests exactly; rollback reproduces the original 11 requests. See the
[endpoint replay](./identity-endpoint-replay-2026-09-21.md) for adoption evidence
and limits. This fixes neither the earlier misassignment nor existing rows.

The initial revised Chapter 5 replay preserved the fortune-teller continuation
and separated the second similarly dressed woman, but still assigned the
animal-trainer role to the wrong speaker. That missed continuation remains
an explicit diagnostic. Chapter 4's deity renaming is another old missed
continuation. Continuing consciousness versus a distinct original bearer's
history and a flattened language footnote remain ambiguous audit cases; no
book-memory identity rule was added for them.

Jev found a false governing-body join and an uncertain continuation that led
manual source inspection to the island/harbor mistake. It also confidently
disagreed with valid aliases and sometimes conflated parts/wholes or
departments/institutions. Source inspection, not confidence thresholds,
adjudicates leads. An all-candidate omission question scored 15/15 on five
Chapter 3 controls, then only 6/15 on five Chapter 5 controls. Wrong-answer
confidence overlapped a correct low-confidence father answer.
A subsequent Chapter 7 audit completed 144 evaluations over 48 comparisons:
26 comparisons had unanimous agreement and 22 had disagreement. These are
agreement counts, not accuracy. Useful leads included persona fragmentation
and the potion/formula scope regression; false positives included joining a
physical card to a person and a bar to its borough or harbor.
An all-candidate Chapter 7/8 omission audit matched five of eight expected
choices across three repetitions (15/24 evaluations). Changing the question
to explicit mention coreference corrected both persona choices but regressed
the subset control; an added full-formula-span contrast also failed. That arm
matched six of nine choices (18/27). No new Jev wording was adopted for
production. Exact packets and outputs are retained in
`comparison-scope-omissions-20260921` and
`comparison-coreference-wording-20260921`.
See [Jev auditing](./jev-audit.md) for the contracts and private receipts.

The typed Jev exporter recognizes old partition traces and focused comparison
traces, including later decisions that actually compared an earlier object.
It preserves exact occurrence matching, candidate bindings, and full recorded
tool/control payloads. A listed but unexamined candidate is not counted as a
comparison. These audits observe; they never publish or repair.

## Advisory engineering review

Reviewed ownership, identifier-only assembly, source/provenance boundaries,
failed-referent retries, fresh tool state, no partial durable result, private
traces, explicit rollback, and scoped transport compatibility. Owner and
transport source fingerprints cover cache/publication provenance. Focused
tests cover old/new paths, uncertainty, duplicate names, late prior binding,
incompatible priors, contradictory joins, missing comparison coverage,
trusted failures, and interrupted audit lineage.

The earlier JSON test report records 1,028 passed, zero failed, and three
database-dependent chat-ownership tests skipped. The comparison controller
has 17 focused tests; the shared transport suite passes 40. Both packages
typechecked and the current build passed. Results are retained in
`comparison-nonthinking-full-tests-20260921.json` under the private audit
directory. Rollback still verifies all 47 historical request bytes and the
original decisions/failure (`focused-identity-recorded-mzFufO`). Live gates
remain pending before checkpointing.
After the independent endpoint and transport fixes, the full suite records
1,034 passed, zero failed, three skipped in
`endpoint-repair-full-tests-20260921.json`; the transport suite passes 44/44,
both packages typecheck, and the build passes. Rollback again reproduces all
47 historical requests (`focused-identity-recorded-R2San0`). These engineering
checks do not replace the incomplete semantic gate.
After the independent reader-authority and potion-kind fixes, the latest full
suite records 1,046 passed, zero failed and one skipped in
`potion-kind-full-tests-20260921.json`; ingestion typecheck and build pass.
The standing component-kind gate passes 54/54. Its smaller measured scope must
not be reported as acceptance of the comparison-based identity controller.

At the close of this experiment, the next choice was a bounded 31B identity
trial versus continued 26B input work. Hayden subsequently approved 31B for
all local text generation; configuration and new validation are tracked in
the separate record linked above. The fresh Chapter 7 controller trial then
passed 27/27 identity checks. Hayden approved a backed-up experimental 0–50
restart on September 22 despite the discussed Chapter 42 historical-binding
validation gap. The comparison owner is checkpointed for that trial, not
declared fully validated; existing mixed prior identities, missing continuations
and incomplete three-repeat breadth validation remain explicit. See the
[restart record](./local-31b-validation-2026-09-21.md#september-22-experimental-restart).

Accepted design risks: repeated chapter context increases total input; fresh
conversations are not universally cheaper or faster; groups are monotonic
within a chapter; unresolved/omitted continuations remain possible; historic
candidate contamination is not automatically repaired; Jev is uncalibrated;
the selected-prior trace projection is not whole-corpus coverage.
No extra production Jev call or confidence-based automatic merge was added.
Database migrations, destructive recovery, UI changes, and GitHub actions are
N/A. A fresh bounded ingestion and Hayden's visual reader pass remain necessary
even after replay gates pass.

## December 2026: working-partition controller removed

The `IDENTITY_REVIEW_COMPARISONS=0` arm and the identity degradation that
`SEMANTIC_REVIEW_FAIL_CLOSED=0` used to select were deleted on December 4,
2026. No launch used them after the comparison owner became the default, and
the batched-windows arm already required the comparison owner. The identity
cache key had hashed this controller's prompt, schemas and initial request on
every arm, so removing it rotated identity-review cache keys. The
`structuredAgentChat` `statefulToolNames` option, used only by this
controller, was removed with it. The contract below is the pipeline map's
description as it stood at removal, kept for reading historical traces
(`inspect_chapter_referents`, `review_identity_draft`,
`revise_identity_components`, `accept_identity_partition`).

With `IDENTITY_REVIEW_COMPARISONS=0`, the previous workflow is retained:

One chapter-level tool-bound semantic reviewer receives every original source
referent, including every independently inventoried designation and any
referents the local resolver joined, split, or deferred. The reviewer does not
return the substantive assignments in its final response. It pages through the
chapter and reviews the controller-owned working partition. It accepts a
correct draft directly or revises only the complete components affected by a
semantic correction. The paged catalog lists each Chapter N referent exactly
once with a short invocation-local handle. Every listed handle can be grouped
with every other referent.
Only mention-bound prior targets live on an individual catalog item. For each
referent, the reviewer can compare and group:

- every other Chapter N referent, in either source direction and without a
  lexical filter;
- that referent's own bounded prior-corpus candidate set, preserving the exact
  Historian search and mention provenance; and
- prior facts and typed neighbors through scoped tools.

An earlier vague referent and a later named referent can therefore be placed
directly in one object group, and that complete group can continue a
prior-corpus target supplied on its anchor. Prior candidates are not copied
across mention-bound candidate sets. When separate candidate-set handles
resolve to the same persistent prior object, the controller groups them under
one opaque root in the review projection—the same grouping materialization
will use—without exposing a database ID to the model.

The exact workflow is:

1. `inspect_chapter_referents` pages through every compact manifest, exact
   draft assignment, evidence span, and bounded source context.
2. `review_identity_draft({})` exposes the exact current object components,
   selected targets, designations, and evidence spans. If they are correct,
   the reviewer calls `accept_identity_partition({})` on the next turn; it does not
   copy the draft back to trusted code.
3. For a false join, false split, or unresolved referent,
   `revise_identity_components` selects at least one short handle from every
   affected current component and supplies replacement `newObjects`,
   `priorObjects`, and `unresolved` only for that component union.
4. The controller expands the selection to complete current components,
   requires exact replacement coverage with no outsiders, preserves every
   unselected decision byte-for-byte, applies the revision atomically, and
   returns the normalized changed components for semantic review.
5. The reviewer calls `accept_identity_partition({})` by itself on a later turn. Any
   revision attempt, including malformed or rejected arguments, revokes stale
   acceptance. Recoverable affected-component scopes accumulate until one valid
   atomic revision covers them; an unrelated no-op cannot clear the gate. A
   valid no-op over the pending scope is the explicit way to withdraw a
   mistaken correction.
6. Only after acceptance may the reviewer return the tiny exact final response
   `{"status":"complete"}`. The controller constructs the typed assignment set
   from its accepted working partition.

Controller readiness keeps tools enabled when the model attempts a premature
final answer. The final response is completion acknowledgement, not a second
copy of the object partition.

`IDENTITY_REVIEW_SHARED_PRIOR_HANDLES` (default on) gives each persistent prior
entity one chapter-wide `pN` handle, shared by its candidate cards and draft
root. The namespace explanation is supplied only when prior candidates exist;
chapters with none keep their original model requests. Previously `p0` could
mean a different entity on every referent card while
the draft used another opaque handle. This changes representation, not candidate
retrieval or semantic authority: each anchor remains limited to its original
candidate set, and receipts retain that set's original candidate handle.
`0` restores per-referent handles and the previous prompt. The prompt/card cache
key and publication provenance distinguish these arms.

This working-partition review is the only normal Chapter N identity
freeze. It can:

- extend a vague description with a later proper name;
- keep short/full names, aliases, titles, cards, roles, and personas on one
  continuing object when the story establishes continuity;
- reverse an earlier false split such as two names for one consciousness; and
- reverse an earlier false join such as relational apposition naming another
  person.

It must not collapse relatives, owners and possessions, organizations and
members, successors, class/instance pairs, or homonyms.

Trusted code checks only protocol:

- every referent page was inspected before draft review;
- the exact current partition was projected before revision or acceptance;
- selected handles expand to complete current components;
- replacement handles cover that affected union exactly once with no outsiders;
- each object anchor is one of its members;
- every prior target belongs to its anchor referent;
- a prior-object revision cannot implicitly absorb an unselected current
  component rooted at that persistent object;
- designation kinds and unresolved nullability are exact;
- semantic state-changing tools are isolated across assistant turns;
- completion refers to the latest explicitly accepted revision, never an older
  partition superseded by a rejected correction; and
- the completion final matches its tiny exact schema.

Trusted code normalizes every revised group to one direct object root before it
emits objects or designations. Within each already-reviewed new-object
component, one specific kind refines `unknown`/`other`; conflicting specific
kinds remain `unknown`. Root direction therefore cannot alter object
classification. The final assignments are materialized before claims exist.
There is therefore no downstream merge cleanup or second identity authority.
