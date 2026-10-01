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
