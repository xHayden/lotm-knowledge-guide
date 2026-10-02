# Revisable identity decisions: bounded private reconsideration

Status: the private implementation slice and structural checks are complete;
authoritative production-model replay and release gates remain pending.
[Current pipeline](./pipeline.md#4-complete-pre-claim-assignment-review)
is the executable state map. This supersedes the original September 30 proposal's
ordinary-response `revisitCandidateHandles` field, revision schedule, endpoint
table, dependency closure and suffix replay. The [lifecycle plan](./identity-lifecycle-plan-2026-09-25.md#5-reconsideration-and-repair-are-different-operations)
still describes the wider problem. Published correction proposals and their
application remain separate follow-on work.

## Recorded failure and limits

The latest retained run reported `reader_ready` through Chapter 18 and stopped
in Chapter 19's identity review. These are log observations, not a reader
quality verdict. The private trace shows that `r11` and `r29`, contextual
“Church” occurrences, selected prior `p47` while their original candidate
sets also contained `p46` (“Church of Evernight”). Later `r32` selected both
their current group and `p46`. The controller correctly refused to join two
published prior identities, but its comparison contract could not revise the
earlier private assignments. Four attempts stopped on the incompatible
proposal. The current group card exposed members and a prior name, not the
members' full original prior candidate context.

This establishes a missing private revision route. It does not establish
whether `p47` and `p46` are globally the same object or that all “Church”
occurrences refer to Evernight. The source-aware identity owner may rebind
some earlier occurrences, split their group, or retain uncertainty while
assigning `r32` to `p46`. It must make that judgment from the supplied evidence.
The planning checkpoint was `d3b2cd5`.

## First slice: conditional same-turn identity reconsideration

Keep focused source-order comparisons as the usual identity path. With
`IDENTITY_REVIEW_RECONSIDERATION` enabled by default, an otherwise complete
typed proposal that selects incompatible stored prior roots can route to a
standalone reconsideration operation. A join that contradicts an earlier
explicit private `different_objects` judgment first receives the existing
feedback; route it only if the model repeats the same crossing after that
feedback. Missing required comparisons, duplicate rows, missing selected
source inspection and naming protocol errors are handled before routing.
Code detects typed conflict and selects work; it never decides the referents.

Healthy turns keep the current comparison prompt, schema, tools, request bytes
and call count. There is no ordinary response revisit field or universal second
pass. The `0` flag restores the prior requests, schemas, tools, conflict
feedback and controller behavior. The rollback whole-chapter reviewer remains
untouched. Broad model-requested or audit-routed reconsideration may be studied
later with its own failure/control replay; this first slice does not claim to
find every wrong assignment.

The separate operation uses its own prompt, bounded packet and private trace.
Its affected set includes the triggering referent, complete selected private
components, and holders of prior destinations from those initial members'
original candidate sets. Closure stops at those holders. Their other prior
candidates remain available for inspecting and rejudging historical rows,
but do not enlarge the set or become replacement destinations.
For each member it exposes exact Chapter N source, the original candidate
set and receipt binding, current and alternative prior meanings, and relevant
earlier comparison rows as revisable history. The trigger and conflicting
endpoints are bound explicitly. Chapter-gated source and prior inspectors can
provide additional exact evidence. It does not send an accumulated chapter
biography or later-story material.

The same identity owner supplies a complete replacement for the affected
referents: new objects, prior-bound objects and genuinely unresolved
referents in one `objects[]` list with an exclusive `assignment` enum;
`priorKey` and `anchorReferentHandle` are non-null only for `prior` objects.
It may split, join or re-anchor private objects. Each member receives
one final source-backed meaning. The controller checks exact affected-set
coverage, source and supplied-handle validity, one prior per object, and that
a chosen prior was in the anchor member's *own* original candidate set. A
destination prior's current private component joins the affected set. No
published prior IDs are merged by this private operation; a final receipt
still derives from the chosen anchor's own candidate set.

This is a deliberate boundary, not a guarantee of recovery for historical
duplicate roots. If source review establishes that two published prior IDs
already denote the same object, the private stage cannot truthfully re-anchor
one to the other while retaining `same_object` judgments across those IDs;
it fails closed. `different_objects` or `uncertain` must not be substituted for
established identity merely to complete the partition. A synthetic regression
demonstrates this contract limit; it does not decide whether the archived
`p47` and `p46` are duplicates. Published-root correction remains follow-on work.

The private authority is the partition **and** its active comparison rows.
For each affected row, the owner either retains its exact old judgment and
binding or replaces it with at least one fresh judgment, including `uncertain`
where needed. There is no bare supersede or delete action. The controller may
identify rows whose old bindings no longer agree with the replacement, but it cannot silently delete a distinction or relabel
`p47` evidence as `p46` evidence. Unrelated valid rows remain. Superseded
packets, decisions and tool results stay in the existing private decision
trail. Only one coherent final row set and source-backed meanings feed the
operational identity context. A newly authored meaning records only source
blocks shown or inspected in that reconsideration; retained rows keep their
own original source exposure. Revised distinction rows persist their own
model-authored meaning and validated source exposure as a typed optional
snapshot inside the existing `candidate_binding` JSON; next-chapter history
reads prefer it and fall back to the linked occurrence for legacy rows. A
changed private component is also routed to
kind review even when the final assignment happens to match its resolver draft.

The affected partition and rows replace the accepted private turn state
atomically. The controller then advances to the next referent; it does not
rewind or replay the suffix. At most one focused continuation occurs in a turn
attempt. Invalid model protocol receives its exact diagnostic inside the
existing initial-plus-three whole-operation retry envelope, reset to the
pre-turn snapshot. Deterministic source, provenance and invariant errors stop
immediately. Exhaustion stops the private chapter with a causal trace; code
does not manufacture `unresolved`. Kind, naming, claim review and publication
then use the existing paths after a coherent full-chapter result. The private
slice makes no historical corpus repair.

One-hop selection bounds the affected *topology*, not the packet's token size.
Large components may still exceed the context or structured-output ceiling
when all source and row actions are supplied. A frozen, model-mocked Chapter 19
`r32` builder probe on September 30 produced 3 affected referents, 39 row
actions, 13 shown blocks and 24 original prior options. Its prompt, JSON
packet, tools and schema totalled 66,958 UTF-8 component bytes. That is not
the exact HTTP request, token usage or a live semantic result. Measure later
conflict ranges; do not silently omit affected source or judgments to fit.
The first old-contract local 31B teacher request on 2026-10-01 measured 72,748
HTTP body bytes and 19,997 input tokens. The subsequent three flat-contract
operations each started with an identical 72,486-byte body and 19,963 input
tokens; none completed successfully. Read-only packet accounting found 12,361
byte-for-byte repeated `reviewedIdentityContext` bytes across the original
prior cards. The subsequent audit-only shared-context experiment leaves
normal production requests inline; no compaction is adopted in production. See
[offline replay evidence](./identity-reconsideration-offline-replay.md) for
the diagnostic and its limits.

Keeping the operation separate prevents naming, kind, claim support and
article duties from accumulating in the ordinary identity comparison. It
does not by itself solve historical context volume or the burden of jointly
revising the partition and its 39 comparison rows. Those are separate design
questions; these failures do not establish context size as their cause.
Any later packet-normalization or focused-call experiment must preserve
original endpoint evidence and every affected judgment, retain one identity
owner and atomic application, and pass the actual failure/control replay
before adoption. No compaction or extra semantic pass is adopted here.

## Judgment-delta slice — October 1 Opus design review

Status: **controller candidate and audit-only invocation implemented;
delta-only model contract rejected after live validation**. The current
operation above, its requests, flags and retry
behavior remain unchanged. This section records the design and its first
checkpoint, not another executable pipeline map.

### Decision and evidence

Prefer a narrow refactor of **conditional reconsideration**, not an extra
chapter-wide pass or a wholesale pipeline rewrite. Reuse the ordinary identity
review's judgment-first design: the model declares identity judgments, and code
assembles their explicit equivalence into a partition. Remove the conditional
operation's obligation to independently author both that partition and a
complete, verbose row-action list.

Three source-free consultations ran through Hayden's Claude Max account with
the pinned `claude-opus-5-5` model. Tools, repository customization and session
persistence were disabled. Opus saw architecture, code-inspection summaries
and aggregate measurements, **not book source**. These are design critiques,
not production replays or semantic labels. Packets, responses, model/usage
receipts and a reproducible read-only measurement are private under
`.data/architecture-review-20261001/`.

The measured Chapter 19 packet contains 39 rows: four `same_object`, 26
`different_objects`, nine `uncertain`. Against every completed archived
prospective partition, **38 old rows remain mechanically coherent and one
does not** (`r32:1`). The failed first split proposal has 35 coherent rows,
three broken composite endpoints and one label conflict. Those counts route
review; they neither approve the 38 rows semantically nor authorize retiring
the four problematic rows. The accepted finals explicitly retain 37–38 rows
and replace one or two. Some first proposals retain the conflicting row and
need repair. The accounting uses the existing endpoint/enum checks and reads
frozen artifacts only: no database, model, embedding or tokenizer calls.

Of the 62,137 packet bytes, old row detail accounts for 31,082 (about 50%),
original candidate/history cards for 26,833 (about 43%), and supplied current
source blocks for 3,579 (about 6%). This supports reducing repeated bookkeeping,
not assuming source complexity caused the model failure. These are correlated
proposals from one case, not a full-corpus distribution or a latency forecast.
The three-to-five historian query mismatches per invocation remain explicit;
none of this establishes global `p46`/`p47` identity.

Opus first recommended snapshot-based partitions with automatically
nonbinding “stale” judgments. Root challenged that boundary; Opus withdrew
the semantic classifier and the bare-override design. The agreed plan keeps
changed endpoint dispositions with the identity owner. Opus also withdrew its
categorical objection to multiple focused calls within one owner. We are not
adopting every proposal from the consultation.

### 1. Smallest implementation boundary

Build and test the private **judgment-delta contract and assembler** before
changing the prompt or making further model calls. Scope it to the existing
conditional reconsideration module and its production-caller integration.

- Reuse original candidate bindings: they already freeze the shown member
  handles and original prior-candidate receipts. They are not pointers that
  silently gain members. Missing legacy snapshots remain incomplete; do not
  reconstruct them from names or current groups.
- The owner's output proposes source-backed replacement/bridging judgments,
  compact **explicit retention of named row IDs**, prior anchors, and
  `new`/`unresolved` choices where needed. It does not independently emit an
  `objects[]` partition that can contradict those judgments. Prior equivalence
  remains tied to the selecting member's original candidate receipt.
- Assemble groups only from model-declared equivalence. Do not generate new
  pairwise semantic judgments, use names as identity, merge published roots,
  or expand the candidate scope to make closure succeed. There is no quadratic
  all-pairs review. Reuse ordinary comparison assembly where its contract fits;
  do not assume old composite judgments can be reinterpreted as singleton
  judgments without owner review.
- Every original affected row needs exactly one disposition: explicit compact
  retention or source-backed replacement. A single ID list removes repeated
  retain objects without omitting the owner's decision. If named retention
  groups are used, their exact membership and bindings must be shown and bound
  to the reviewed input; an opaque digest is not readable evidence. Do not use
  omission or `retainEverythingElse` as semantic approval.
- Only mechanically coherent, unchanged bindings are eligible for compact
  retention. Changed/broken bindings require explicit rejudgment of every old
  endpoint. Code selects that work; it cannot decide which fragment an old
  distinction concerns, classify it as obsolete, or choose its replacement.
- A contradiction is symmetric: the owner may revise the old judgment **or
  withdraw/amend the newer proposal**. Never force history to agree with the
  most recent output. After any change, recompute eligibility and validate the
  retention approval against the actual final bindings.
- Preserve every original row, meaning and source-exposure snapshot. The owner
  chooses per-occurrence meaning **keep or rewrite**, rather than being forced
  to paraphrase every occurrence again. Code copies a retained interpretation
  exactly; it never judges prose as root-independent. Rewrites need inspected
  source and keep their new exposure separate from retained row history.
- Return exact offending row IDs, endpoint IDs and field coordinates in
  protocol feedback, while preserving bounded durable diagnostic codes and
  stall-count keys. No new natural-language validator is added.

Coverage, original endpoint preservation, prior-anchor provenance and the
derived partition must pass together before atomic application. Preserve the
current initial-plus-three whole-operation envelope and pre-turn retry reset;
no per-subcall retry multiplier, partial cache acceptance or fabricated
`uncertain`/`unresolved` recovery. New authoritative behavior needs a default-on
rollback flag after validation; exploratory arms do not change production.
Healthy ordinary comparisons must keep their existing request bytes and call
counts. No database versioning framework or historical mutation is required
for this private slice.

First no-model tests re-express the archived proposals in the candidate
contract: reject blind retention of the required row, preserve the successful
partitions when their actual reviewed judgments support them, and require
all four dispositions for the broken split. Include a large-delta synthetic
case; 38/1 is not a hard-coded expected workload. These tests prove controller
structure, not that a live model will produce the right judgments. If the
assembler cannot preserve old composite semantics, revise its contract before
implementing a broader rewrite.

### 2. Split responsibilities only if simplification is insufficient

Keep **decision versus source-local description** as the optional split, not
partition versus a second call commanded to reconcile it. First measure the
simplified contract. If real replays still show failures concentrated between
identity and meaning authoring, use two focused subcalls of the same owner:
judgments/novelty first, occurrence meanings second. The first result remains
provisional. Source-supported inconsistency returns to that owner within the
same aggregate operation budget; only the coherent combined result applies.

This is not a second publication authority or a universal verifier. Naming,
kind, facts, edges and reader prose keep their existing owners. Measure total
tokens, output, tool turns, retries and wall time: two smaller calls are not
automatically cheaper or better than one.

### 3. Upstream context and full-run performance are separate experiments

After the private contract gate, test the recovered Chapter 15 comparison
with receipt-bound prior-source neighborhoods. Prior tools already supplied
complete origin/latest blocks; the missing adjacent bridge is an exposure
gap, not proof of a false creation. Prefer bounded on-demand neighborhood
inspection over adding every historical paragraph to every normal request.
Keep exact source visibly distinct from model-authored interpretation. Test
legitimate generic references, distinct institutions/buildings/subsets,
continuations and **real new entities with uncertain prior alternatives**.
No rule may equate uncertainty with mandatory creation or mandatory deferral.

Ordinary identity review consumed 80.80M of the recorded 119.36M input tokens
(about 68%). Its packet repeats already reviewed current-chapter source as
well as candidate cards, despite complete-source inspectors. Measure those
sections and repeated/tool-delivered bytes across a chapter before selecting
an optimization. Candidate arms include exact shared history, stable cached
prefix presentation, or replacing unrelated repeated inline blocks with
source references while preserving complete-source access and required
inspection. Each changes model presentation and needs its own failure/control
replay. Batching source-order decisions must preserve their dependencies; do
not assume they are independent to obtain parallelism.

Do not combine context, ordering, schema and neighborhood changes in one
exploratory arm. After separately justified adoption, test their **combined**
configuration. No automatic local/remote model fallback, production voting,
global candidate-count increase or general dynamic revision scheduler.

### 4. Auditability and later correction

The private decision trail remains the audit source: original and replacement
judgments, snapshots, source exposure, tools, exact requests, failed attempts,
retention membership and derived bindings. Distinguish mechanical validation,
model/controller completion and semantic approval.

Before the next long ingestion run, inventory and carry forward the exact
claim/edge identity dependencies already present in the dataflow. Keep this
separate from the reconsideration checkpoint. A component/binding dependency
is **not** proof of a particular supporting occurrence; record unknown
occurrence support as unlinked. Shared blocks, names or entity IDs cannot
manufacture that provenance. Additional semantic linking, if needed, returns
to the existing claim/edge owner rather than another identity judge.

Jev remains an independent diagnostic, including unresolved/new failure
categories and candidate/control experiments. Probabilities may inform
calibrated inspection routing, never force a merge or become a training gold
label. Existing chapter-effective revelation edges stay unchanged. Historical
error correction starts with the read-only proposals below, not automatic
reassignment of every fact or global aliasing. A general correction apply path
is justified by reviewed published failures and sufficient dependency lineage,
not required just to simplify this private operation.

### 5. Validation, checkpoints and larger-refactor triggers

Root/Astra owns source-bounded diagnosis, labels and integration verification;
GPT-6 Sol xhigh agents own narrow implementation and test work when delegated.
No agent independently starts a worker, calls a local model during Hayden's
benchmark, resets the corpus or applies historical corrections.

Run exact baseline/candidate failure and nearest valid-control replays on the
**intended production provider/model**, at least three times per case and at
entity level. Hosted Luna not reproducing a local 31B failure cannot certify
the local remedy. Incomplete historian snapshots are protocol/structural
evidence, not a semantic release certificate. Characterize query mismatches
per arm and freeze complete dependent state wherever recoverable.

Keep the current unanimous release gate. Three successes do not establish
determinism or accuracy; one failed repeat does not establish causation.
Use additional **balanced, preregistered** baseline/candidate repetitions on
marginal packets, not selective reruns until green. Freeze source-grounded
labels or acceptable outcome sets before judging outputs; the unknown global
root pair remains unknown. Jev unanimity and coherent JSON are not substitutes.
Report protocol exhaustion, recovery, false merges/splits, uncertainty and
novelty separately, including their distributions on held-out examples.

Before restarting, resolve the standing joint gate for the selected combined
configuration, checkpoint the validated structural change, and verify the
recovery backup. Then run a contiguous 10–30-chapter experiment covering the
15–19 failure range and unseen chapters, followed by Hayden's reader pass.
Measure trigger frequency, delta sizes, retries by cause, latency, semantic
quality and projected full-run cost at non-promotional rates including tools,
articles and repair. Do not promise zero retries or the $10 target from the
cached diagnostic batch. This planning review does not authorize a restart.

A larger refactor becomes justified if composite endpoint revisions still
dominate work, reconsiderations regularly cascade beyond the bounded scope,
decision/description interactions persist after simplification, or measured
ordinary context costs cannot meet the budget. Published correction requires
its own provenance and reader-boundary gate. Conversely, a successful small
contract plus a useful reader run is a reason **not** to add more machinery.

The design review's frozen-artifact measurement completed without model calls.
Controller implementation and its separate verification are recorded below;
neither replaces the proposed live gates.

### Controller-only implementation checkpoint

The candidate schema and pure compiler live in
`packages/ingest/src/pipeline/identity-review-reconsideration-delta.ts`.
Only tests call it. No prompt, production selector, tool, retry envelope,
cache, publication flow or corpus state changed. No model, embedding or
tokenizer calls were made for this checkpoint.

The compiler derives groups from explicit judgments, requires every original
row's disposition, and preserves exact candidate receipts and retained row
meaning/exposure. Coherent composite endpoints stay single judgments; a split
requires explicit endpoint coverage, not invented singleton judgments.
Fresh bridge handles are invocation-scoped. Generated protocol diagnostics
include field coordinates and a separate bounded stall key; invalid frozen
input is nonretryable. Meaning rewrites and new/unresolved choices remain
model-emitted decisions.

The private frozen Chapter 19 tests re-express **four** completed finals using
only their recorded judgments and chosen receipts. A fifth completed response
authored `objects[]` membership without a surviving positive judgment for
that join; its translation is explicitly rejected rather than inventing one.
Blind retention and the failed first split are also rejected. These are
mechanical controller tests, not semantic labels or live model replays.
Existing historian gaps remain visible, and unavailable private archives
produce an explicit skipped-coverage notice.

Verification on the final combined files:

- `pnpm --filter @lotm/ingest typecheck`: passed.
- Full ingest Vitest suite with two workers and a 15-second **test-runner**
  timeout: **815 passed, four existing tests skipped**. Production deadlines
  are unchanged. The 20 candidate synthetic/frozen tests all ran and passed.
- Independent Astra review: 49 focused tests passed, including existing
  reconsideration and identity-context controls; no unresolved must-fix finding.
- Existing offline rollback replay still matches the archived request bytes
  and controller failure; no requests were dispatched.
- Staged diff whitespace check: passed.

Advisory review covered one semantic owner, mechanical-only assembly, stable
IDs, complete row coverage, nonmutation, source/privacy boundaries and
generated-protocol versus trusted-input failure routing. Database migrations,
publication, reader changes and live cost/latency checks are N/A to this
dormant slice. Accepted risk: archival re-expression cannot establish how
often a live model will supply a sufficient delta or whether its judgments are
correct. The candidate adds no production gate or extra model call.

At this controller-only checkpoint, production integration, exact live
failure/control comparisons and the standing combined gate remained
outstanding. The subsequent audit-only invocation and rejected live contract
are recorded in the [offline replay record](./identity-reconsideration-offline-replay.md#gateway-judgment-delta-experiment-not-adopted).
Production still uses its existing contract; neither these controller tests
nor the failed live candidate authorize a restart or certify the full-run budget.

The subsequent positive-support experiment keeps that existing request
byte-identical and checks only whether explicit surviving positive judgments
support each proposed class. Its controller tests passed, but live validation
retained an accepted false split on the later-identification control. No live
invocation exercised its new missing-support feedback. The candidate remains
audit-only, with no production activation or restart; see the
[measured result and limits](./identity-reconsideration-offline-replay.md#gateway-positive-support-experiment-inactive-semantic-gate-failed).

Two presentation hypotheses remain separate. The failed later-identification
control explicitly discounted evidence that was not present at the first
occurrence, despite inspecting the later identifying source. A one-clause
chapter-evidence experiment tests that scope ambiguity without changing the
schema, prior-root restriction, packet or controller. It does not command the
owner to accept the newest proposal.

Separately, the existing focused packet shows row-local `subjectMeaning`
without a temporal label and does not show the affected occurrence's latest
`currentMeaning` beside it. Retained rows can therefore expose an older
interpretation after the occurrence meaning changes. A future experiment may
show both exact versions as model-authored interpretations, preserving their
distinct source exposure and all originals. The measured s0 dual-state output
is evidence of different interpretation versions, not an observed second-turn
misassignment or proof that retention is invalid. Test a constructed second
reconsideration, harmless descriptive evolution, distinct namesakes and
genuine uncertainty before adopting such a presentation change. Keep it out
of the one-clause experiment so the result remains attributable.

The one-clause candidate passed all 12 nearest control repeats, but its real
repair still failed to update dependent composite rows in one repeat. The
next controller-only slice supplies exact mechanical row coordinates through
an explicit audit-only feedback arm, with original acceptance and retry keys
unchanged. A separate hard-no-send probe successfully reproduced four complete
archived request/response/tool steps and captured the new support feedback.
It preserves historical gaps and proves no live semantic correction. See the
[continuation evidence](./identity-reconsideration-offline-replay.md#mechanical-row-feedback-and-exact-no-send-continuation).
The paired live continuation completed 3/3 real candidate repairs versus 0/3
with old feedback and preserved all 12 candidate control partitions/relations.
It did not pass the full semantic gate: fresh rationale inaccuracies remain,
including one reversed action in a valid-continuation control. These are forced
continuations, not a fresh combined production replay. Jev prose diagnostics,
fresh combined validation and the standing joint gate remain outstanding;
production stays unchanged. See the linked replay record for exact receipts
and the contingent same-owner responsibility split.

## Published knowledge: follow-on work

Keep three cases distinct:

| Case | Authority and visibility |
| --- | --- |
| A later story reveals whole entities are identical | Existing source-grounded confirmed identity edge, visible from the revelation chapter |
| An earlier extraction was wrong using evidence available then | Explicit source-reviewed correction, effective no earlier than affected publication and the evidence exposed to its reviewer |
| Later evidence clarifies a particular earlier occurrence or claim | Targeted correction from that evidence chapter; older reader views remain chapter-safe |

The next capability is a typed **read-only correction proposal**, not automatic
historical application. The closest audit command should show original and
proposed reviewed decisions, exact occurrence/name/claim/edge IDs, inspected
source, current adjudications, input hashes, affected artifacts, and reader
projections on both sides of the proposed effective chapter. Missing legacy
provenance must be explicit. Audit code assembles evidence and dependencies;
the existing identity owner proposes identity changes, and the existing
component/edge owners judge changed support and ownership. Shared names or
source blocks cannot fill missing occurrence-to-claim links. Without those
links, retain the lead for archival recovery or a verified rebuild.

Application later needs append-only occurrence/distinction correction lineage,
chapter-effective claim adjudications, identity-decision artifact dependencies,
and immediate invalidation of affected article and digest prose. The current
global-latest `activeClaimSql` action would hide a claim on older reader pages;
the digest cooldown can serve a stale same-milestone portrait, and fallback to
older milestones also needs invalidation at or after the effective chapter.
The effective chapter must be no earlier than the latest source the reviewer
*saw*, even if it cited only an older passage. An earlier-effective correction
requires a fresh owner review under that earlier chapter's source boundary.
This prevents hindsight from appearing on an earlier reader page.

An eventual apply operation needs the compiler writer lock and one transaction
conditional on unchanged source hashes, original assignments, adjudications,
affected identity components and cursor. Keep entity rows and original
decisions as lineage. Prepare replacement search embeddings before commit;
publish corrected ledger/search rows atomically, suppress stale prose at once,
then regenerate projections. Changed facts return to their existing owners.
Retract or supersede only enumerated affected claims through the existing
ledger after verifying replacement knowledge or a regenerable derived
artifact. A universal alias or fabricated revelation is never a repair.

## Evidence and release gate

Freeze the complete Chapter 19 `r11 → r29 → r32` trajectory before a reset:
ordered requests, source, full tools, candidate sets, model configuration and
DB provenance. The archived four-field comparison response is intentional;
naming is a separate subtask. Distinguish exact old-arm request/controller
replay, a corrected-prefix lifecycle in an isolated DB, and synthetic controls.
A frozen-prefix `r32` continuation from archived `r0–r31` decisions proves
controller plumbing, not an unpinned end-to-end recovery. If a fresh model chooses `p46`
earlier, it can pass entity scoring without exercising reconsideration.

Use the production request builder and all default-on flags jointly. The old
arm must reproduce the recorded request and conflict failure; healthy turns
under the enabled arm must keep ordinary request bytes and call counts. For
model-facing conflict packets, replay the recorded failure and legitimate
neighbor controls at least three times each and pass unanimously at **entity**
level. Include an accepted split from `p47` to `p46`, a legitimate `p47`
distinction, a private false join and false split, a reversed difference and
an unrelated difference retained byte-identically. Test unnamed-to-named
continuity with a generic namesake, roles versus aliases, subset versus whole,
owned object versus owner, organization versus cathedral/court, and the
project's one-continuing-actor convention. Score final naming and ownership as
well as identity and controller completion; source review must define the
acceptable outcome set without presuming `p47`'s global identity.

Mechanical checks cover exact replacement coverage, anchor-owned candidate
provenance, active row retention and supersession, stale bindings, no published
prior merge, retry reset, cancellation, cache/provenance separation, and the
flag-`0` failure path. A repeated conflict cannot rewind; an invalid
replacement can exhaust the bounded retries but cannot publish. Measure
additional calls, tokens and latency per conflict, plus zero extra calls on
healthy turns. The retained Chapters 4–18 plus partial 19 logs reported
119.36 million input tokens, 80.80 million in identity review; those figures
do not establish full-book cost. The target remains approximately $10 for a
whole run at non-promotional prices, including articles and production repair.

Jev remains an independent read-only diagnostic, not identity or publication
authority. The standing legacy joint gate has incomplete historical coverage;
these new checks do not make it pass or grant a reusable restart waiver.
Additional paid replays remain within their separately authorized scope.
After mechanical and exact production gates, a meaningful 10–30-chapter run
needs a recoverable checkpoint and a separate run decision. Hayden's visual
reader pass then determines whether historical correction proposals are the
next priority. No live corpus, worker or reader validation is claimed by this
implementation note.

Post-change advisory review scope: ownership, stable handles, source boundary,
bounded retry, cache identity, row-level lineage and failure-adjacent tests.
At the 2026-10-01 final structural check, ingestion and database typechecks
passed; the full ingestion suite reported 775 passed and 4 skipped tests
(67 passing files, 1 skipped). An independent exposure-provenance probe
reported 22 passed and 2 skipped tests. The opt-in identity
context SQL suite passed all three tests against the preexisting, isolated
local scratch database: temporary fixture writes and a JSON update occurred
inside rollback transactions, with no persistent corpus change or model call.
No schema migration was needed. Healthy legacy and combined default-on request
controls passed, and the archived rollback replay reproduced all 38 failure
requests and 26 recorded tool events across four attempts; see
[offline replay evidence](./identity-reconsideration-offline-replay.md).
The direct focused stage/comparison tests passed 55/55, including a mocked
transport timeout that checks fresh attempt state and identical retry packet,
and a simulated `AbortError` that checks propagation without retry or advancement.
Those tests do not exercise cancellation of an in-flight live provider call,
a live worker interruption, or a corpus restart.
The read-only Jev trace projection now includes relevant reconsideration
responses/tool traces separately from provisional comparisons and final
assignments. Its dedicated initial packet remains in the decision trail, not
implicitly included in that projection. Live production-model replay, the standing
joint gate, a meaningful ingestion run, cost measurement and Hayden's visual
reader evidence remain pending.

The subsequent forced-continuation experiment recovered the real mechanical
row conflict in 3/3 repeats, with 12/12 valid partition/relation controls, but
fresh explanatory prose still contained source and endpoint errors. The first
blinded Jev prose audit missed three of four leads and wrongly flagged valid
controls; its confidence did not rescue accuracy. These are audit-only
results, not release clearance. See the retained [offline replay evidence](./identity-reconsideration-offline-replay.md)
for exact packets, measured cost, disagreements and the single focused
presentation diagnostic. Those results do not justify activating a production
arm or restarting ingestion; the existing combined-controller and standing
joint gates remain required. The subsequent consumer trace identifies the
selected prose defects as rationale-only, with contingent later model-input
risk rather than direct published claims. Do not add another release gate or
universal Jev veto merely to perfect explanations; validate the owning
controller and reader outcome instead.

The next comparison-owner continuation is now prepared and independently
reviewed: all 159 archived prefix exchanges run through the native controller,
and both arms reach the exact first fresh `r32` request without sending it.
Fresh controls and the real continuation retain different, explicit coverage
limits. Live dispatch was rejected before process creation for missing scope
authorization, so there are no new model outcomes or cost receipts. See the
[frozen preparation and remaining gate](./identity-reconsideration-offline-replay.md#fresh-comparison-owner-continuation-preparation--october-2).
This is a validated audit harness, not production activation, a passed joint
gate, or permission to restart ingestion.
