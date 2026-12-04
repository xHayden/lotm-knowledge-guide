# Current ingestion pipeline

This is the sole executable state map for the active pipeline. It describes
what the code does now. [Development principles](./development-principles.md)
defines the engineering rules; [Architecture](./architecture.md) defines the
stable data boundaries.

## Semantic unit

One durable story/world object owns:

- one persistent identity;
- every source-attested designation in source order;
- chapter-stamped facts and typed connections;
- exact source evidence and model/tool provenance; and
- a reader heading selected from its designation history.

A mention, extraction candidate, article, search row, and graph node are not
independent identity authorities.

## State flow

```mermaid
flowchart TD
    S["Chapter N source blocks"] --> I["Strict source-local referent inventory"]
    I --> R["Per-referent proposal<br/>existing | new | unresolved"]
    R --> IR["One identity owner<br/>focused source-backed comparisons per referent<br/>assemble explicit equivalence"]
    IR --> F["Freeze one object partition<br/>admitted designations and occurrence bindings"]
    F --> C["Strict fact and typed-edge proposals"]
    C --> CR["Tool-bound object/edge component review<br/>accept | reject | defer"]
    CR -. "optional, no authority" .-> JS["Bounded Jev claim shadow<br/>private flags + suggested review routes"]
    CR --> T["Trusted structural checks"]
    T --> P["Atomic ledger publication + C=N"]
    P --> E["Visible typed edge stores"]
    E --> A["Article/focused connections"]
    E --> G["Shared graph edge ledger → full graph + graph audit"]
    P --> Q["Search and article projections"]
```

Database entity IDs are allocated only during publication. `new:`, `prior:`,
`referent:`, and `current:` values are private invocation-local handles.

## Stages

### 1. Source import

Normalized EPUB blocks carry stable IDs, source order, code-point boundaries,
and content hashes. Every published candidate must cite a unique contiguous
substring of one Chapter N block.

Inline markup is currently flattened; EPUB footnote-reference links are not
retained in the model source representation. A linked note may consequently
appear as an unrelated end-of-chapter paragraph. Exact text/hash provenance
does not certify preservation of that structure; retain the original EPUB.
See the [audit limitation](./decision-trail.md#limits-and-operations).

Source, evidence, and chapter-boundary failures are trusted failures and stop
immediately.

### 2. Strict source-local referent inventory

Primary inventory, bounded recall, and typed designation census propose
durable designation-bearing referents. Every source designation initially
receives its own source-local `new:` ref—even an appositive name, short form,
title, persona, or vague description that appears to name the same object.
Inventory never attaches an alias to an object or decides identity.

The legacy `aliases` response field remains only for model compatibility. Its
target must be an entity emitted in the same packet, and trusted code promotes
it to another independent referent with `unknown` ontology before any
filtering or resolution. Thus a bad early proposal such as “Benson is an alias
of Klein” cannot alter Klein or inherit Klein's classification; both
designations must pass the same semantic identity review.

The active wire schema is also the generation schema. It requires semantic
enums, references, evidence, and nullable fields. It does not ask the model for
publication confidence because reviewed candidates initially receive confidence 1
(the legacy grounding rollback may clamp it).
Narrow lossless numeric spellings are normalized for structured quantities.
The contract forbids silently dropping an accepted record.

Trusted code checks:

- strict shape and complete gap disposition sets;
- unique candidate IDs;
- source-local refs;
- exact block/evidence membership; and
- lossless active-path normalization.

Deterministic mention detectors may create recall work. They cannot decide
whether a referent exists or whether two referents are identical.

`EXTRACT_SCOPED_INVENTORY_REFS` defaults on: split/phase assembly scopes each
packet's declared `new:` handles and all exact intra-packet references before
combining packets. Claim-only packets retain their external registry refs.
This preserves both valid Ch62 Lanevus designations from primary/recall;
identity review, not namespacing, decides whether they are one person.
Duplicate handles within a single invocation remain ambiguous and still reach
the existing structural filtering. `0` restores the observed cross-pass loss.
The flag participates in adaptive extraction cache identity and publication
provenance. See the [Ch62 reproduction](./jev-audit-findings-2026-09-19.md).
`EXTRACT_FAIL_CLOSED` also defaults on. Exhausted generated-output failures
stop the private chapter rather than substituting an empty pass. Blocking
timeouts receive the full initial-plus-three retry budget; valid empty model
outputs remain valid. Successful cached passes remain available for resume,
and the original error is retained as the phase error's cause. `0` restores
the uncached legacy empty-pass fallback and shorter timeout cap. The flag is
part of proposal-cache identity and publication provenance.
An extraction pass that stops on its output budget (16,384 tokens) splits its
target blocks and extracts each half, down to depth 3. With default-on
`EXTRACT_SPLIT_BEFORE_RETRY`, a budget stop that still has that fallback (a
split, or a larger budget) goes to it at once instead of first taking three
whole-operation retries. At temperature 0 the retries repeat the stop byte for
byte: in the Chapter 3 closed loop on inkling, one `relationships_details`
window repeated one relationship with incrementing IDs to 16,384 tokens on all
four attempts (about 15 minutes), and then the split succeeded. Requests are
unchanged; only the recovery order changes. A budget stop with no fallback left,
and every other retryable failure, keep the three retries. The flag is not in
the cache key, because a cached pass is a successful output of the same
request. `0` restores retry-then-split.
`normalizeWireOutput` also currently applies lexical name-kind and entity-kind
corrections; those semantic overrides are under audit, not model-emitted enums.

### 3. Per-referent identity proposal

One tool-using model call reviews one referent at a time. It receives exact
evidence, bounded adjacent story context, plausible earlier Chapter N
referents, and up to eight Chapter N−1 candidates returned by the Historian's
lexical/vector lookup. It may inspect prior facts and neighbors.

`IDENTITY_REVIEW_PERSISTENT_CONTEXT` defaults on. For each exposed prior
candidate, the historian chapter-gates operational review history to the
published N−1 boundary, then shows the originating and latest reviewed
occurrence (or explicit `legacy_unavailable`) with source references and
model-authored meanings. It also shows compact, handle-bound links to the
latest recorded distinctions among exposed prior candidates. These are
revisable interpretations, not facts or merge vetoes. The same candidate
set and scalar decision schema remain; no extra model call is added. `0`
removes these additions from resolver and downstream requests/tools for A/B.
The compact `sourceBlockDatabaseId` is a provenance ID, not a Chapter N `bN`
handle accepted by `inspect_chapter_source`; the prior inspector returns its
exact stored source text.

The wire request and response are scalar, not one-item batches. Candidate
tools are bound to that sole referent, and trusted code attaches its opaque
referent ID after generation. The model proposes:

- `existing`: extend one supplied current/prior target;
- `new`: begin a private object; or
- `unresolved`: keep the referent private.

This is deliberately provisional. Local candidate routing improves focus but
has no final identity authority.

With default-on `RESOLVER_ITEM_CONTINUITY`, a model-classified `item` writes
`currentReferent` and `candidateComparison` before its choice in the same call.
The prompt distinguishes separate possessions from continuing possession or
source-supported transfer. Prompt examples, demonstrations, generation schema,
parser and cache share this contract; comparison text is private diagnostic
output, never a code-scored identity rule. Non-item requests are unchanged;
`0` restores the three-field contract. The flag is recorded in publication
provenance. Request assembly is shared with recorded-failure replay tooling.

`RESOLVER_ITEM_SOURCE_EVIDENCE` (default on within that item contract) makes
`currentReferent` quote the current scene's evidence before the comparison.
Its schema description, prompt example and existing demonstrations agree;
demonstrations copy their authored target passage instead of echoing the noun.
The actual source, candidates, candidate order, tools and five-field shape are
unchanged. Code never interprets this private comparison text or overrides the
chosen identity. `0` restores the earlier five-field item request; non-item
requests remain byte-identical. The flag is recorded in publication provenance.

`candidateHandle` is generated against a per-referent enum of that referent's
exact candidate handles, so an out-of-set handle cannot be produced. Because
this stage is a non-authoritative proposal, a single referent that still
exhausts its retries on a transient/protocol model failure is degraded to an
unresolved draft (`entity_resolution_degraded_to_unresolved`) rather than
stopping the chapter; the complete identity review below still adjudicates that
draft. This resolver-only degrade is not a fabricated semantic `defer` and does
not apply to the authoritative identity review or component review, which remain
fail-closed. The degrade is not cached, so a re-run retries the referent.

With experimental `IDENTITY_BATCHED_WINDOWS=1` (default off; see the batched
windows arm under stage 4), this per-referent model call is not made. Retrieval
and candidate sets are unchanged; each draft is an explicit `unresolved`
proposal audited with reason `resolver_unavailable`.

### 4. Complete pre-claim assignment review

`IDENTITY_REVIEW_COMPARISONS` defaults on. One identity owner reviews every
original referent in source order, using a fresh, focused conversation per
referent. There is no second downstream identity acceptance pass.

Each call receives the current occurrence, its resolver proposal, all earlier
reviewed chapter objects, and its own bounded prior candidates. A single `cN`
candidate namespace avoids mixing current-referent and prior-target handles.
Current-object cards carry every member's source wording, exact quote and block
ID; deduplicated exact source blocks accompany them. With designation scope
enabled, each member also carries its admitted designation or explicit null.
Current-chapter generated interpretations
are retained in the audit result, not recycled into these chapter-object cards. The
read-ahead catalog contains source locations, not selectable identity handles.
Earlier explicit distinctions are shown before generation as labeled decision
history in the same `cN` vocabulary, not as additional source evidence. They
are projected from the model's own enum decisions; code does not infer them
from names or rationale text.
With persistent context enabled, prior cards also carry the bounded reviewed
origin/latest projection and compact earlier-corpus distinction links. The
prior-target inspector supplies exact originating/latest source blocks and
stored rationale for the inspected exposed pair. It labels the projection as
partial: older history paging is not yet available, and a missing legacy row
is unavailable rather than evidence of a new object. A later eligible source
revelation may reconsider an old distinction; neither the packet nor code
silently promotes historical model prose into an identity constraint.
`IDENTITY_REVIEW_COMPACT_DIFFERENCES` defaults on: same-chapter decision history presents every
distinct candidate pair as `[leftCandidate, rightCandidate]`, retaining the
original pair order and handles while keeping model-authored rationales in the
private pre-call audit and completed decision trace. Contradiction checks and
their corrective feedback still use the full pairs and rationales.
`IDENTITY_REVIEW_COMPACT_DIFFERENCES=0` restores the former model packet with
object-shaped pairs and rationales. The flag is part of the identity cache key
and publication provenance. This model-facing change requires the live joint
failure/control replay before an ingestion run; see the
[compact-history validation record](./identity-compact-history-validation-2026-09-24.md).

For the September 25 identity-lifecycle integration, structural verification
passed 729 ingest unit tests, 25 private no-model controller checks, and 38
focused resolver/binding checks. The invented Luna comparison controls passed
48/48 across both arms, but the real Chapter 1–4 portion and rebuilt legacy
semantic gate have not run. Hayden explicitly authorized one fresh experimental
0–20 run with this known, unpassed standing-gate gap; it is not a passing gate
or a reusable waiver. The derived fixture database and its constructed Hanged
Man title state are offline-only, not production corpus changes. See the
[lifecycle verification and exception record](./identity-lifecycle-plan-2026-09-25.md#september-25-verification-checkpoint).

The model describes the current referent and plausible candidates, then emits
`same_object`, `different_objects`, or `uncertain` comparisons. Identity is
judged at the same referent scope: a subset or category is not its entire
collection or system, while another name for the same object can continue it.
The prompt distinguishes a mention's referent from its wording: a code name
can name its bearer, and a named substance inside a recipe phrase need not
denote the recipe itself.
`IDENTITY_REVIEW_REFERENT_SCOPE` defaults on and adds one rank-holder contrast
to that existing scope paragraph: the exact supplied rank mention denotes the
rank, even when a containing title phrase identifies its holder. `0` restores
the previous comparison prompt byte-for-byte; schema, packet, tools, controller,
and semantic authority are unchanged. A bounded Chapter 21 terminal-request
A/B observed the three completed scope-on r71 trajectories identify a new
Sequence 8; seven other historical/control trajectories ended with unserved
tool dependencies. This is not a whole-controller replay or joint release
gate. Synthetic owner controls passed separately and do not close that gap.
On October 2, after those limits were reported, Hayden explicitly requested
resuming toward Chapter 25. This authorizes only that bounded experimental
continuation from the reader's Chapter 20 boundary; it does not make the
historical tool-dependent replays or standing joint gate pass, and is not a
reusable release exception. Chapters 1–20 and the failed Chapter 21 traces
are preserved; the normal production retry and publication boundaries remain.
Extraction model provenance records the effective flag as false when comparison
review is disabled.
It must address its resolver's proposed target when available, and chapter
candidates with a member in the current source-context neighborhood (the same
three preceding/following blocks used by `sourceContextForEntity`). Block
positions select comparisons, not identity. With
`IDENTITY_REVIEW_EXACT_WORD_COMPARISONS` enabled by default,
exact equality between the current source designation and any existing chapter
member designation also requires a comparison, including across distant source
blocks. Equality is a routing fact only: the model may judge the referents
different or uncertain. `IDENTITY_REVIEW_EXACT_WORD_COMPARISONS=0` restores the
former required-comparison set.
This requires a judgment on those source-local candidates even when the model
rejects the resolver's proposal. Other omitted continuations remain an audit
concern. The model also owns new/unresolved status and designation kind. Only explicit `same_object` labels
join groups; code never interprets the descriptions or rationales.

`IDENTITY_REVIEW_DESIGNATION_SCOPE` defaults on at the identity owner. The
production comparison call keeps the validated identity-only prompt/schema;
the earlier coupled comparison/naming prototype is not selected there.
After partition and kind review, `identity-review-naming.ts` makes two focused
calls per resolved object: occurrence-level reusable-name admission, then
identifying-heading selection. The second receives the first's decisions but
cannot overwrite them. Neither changes identity decisions, references, receipts
or kind assignments. Unresolved objects do not receive naming calls.

Packets retain exact member evidence, adjacent source, same-word current
objects, the prior heading's stored kind/chapter/matched designation/excerpt,
and supplied prior candidates for new objects. These are model context, not
code-based identity or name judgments. A new object needs a model-selected
name or qualified provisional heading; the supporting occurrence may be later
than the identity root. The root ID stays unchanged. Admitted source spellings
materialize independently as secondary names when different from the selected
heading, including when both judgments cite the SAME occurrence. Contextual
wording retains its occurrence binding without becoming a reusable name.

Each focused call uses the existing structured transport and initial-plus-three
retry contract, non-thinking generation, a minimum 4096-token output ceiling,
and its own exact prompt/schema/packet/model-keyed private cache. Failed work
is not cached. Exact source errors stop before calls. Private semantic audit
payloads retain `namingDecisions` and `mentionBindings`, with complete transport
requests/results and cache origins in the decision trail. There is no new Jev
acceptance authority or three-repeat multiplier in production.

`IDENTITY_REVIEW_DESIGNATION_SCOPE=0` skips both naming calls and preserves the former materialization and
publication behavior. Effective `identityReviewObjectNaming` and module
fingerprints participate in publication provenance. Hayden explicitly approved
a fresh 0–10 experimental run instead of further local/historical replays;
this is not a declaration that the standing gate passed. See the
[restart decision](./naming-fresh-run-2026-09-24.md), the
[prior verification](./identity-naming-verification-2026-09-23.md), and the
[experiment history](./designation-scope-experiment-2026-09-23.md).

Comparisons retain the shared agent's non-thinking generation policy. The
reasoning-enabled trial was withdrawn after repeated output-budget exhaustion;
sampling experiments remain audit-only. The controller remains experimental.
The fresh 31B Chapter 7 trial passed 27/27 identity checks across three repeats;
Hayden approved a backed-up 0–50 run with the separate historical binding
validation gap explicitly retained. See the [restart record](./local-31b-validation-2026-09-21.md#september-22-experimental-restart)
and [experiment report](./identity-review-split-experiment-2026-09-20.md).

Selected chapter objects require complete member source inspection. Read-only
tools provide chapter blocks, member evidence, or chapter-gated prior facts and
neighbors. `IDENTITY_REVIEW_TOOL_SCOPES` defaults on: `inspect_candidate`
advertises only current-chapter objects, and `inspect_prior_target` only objects
with a prior-corpus anchor. A current object with a prior anchor supports both.
These enums match the existing handler scopes; they do not judge identity.
`IDENTITY_REVIEW_TOOL_SCOPES=0` restores the overbroad advertised enums for A/B.
If an early final selects an unread chapter object, the controller
delivers its exact evidence and requires another model answer. Structural
feedback covers missing required comparisons, duplicate handles, incompatible
stored prior identities, and joins contradicting earlier explicit differences.
Optional evidence lookup is tool-enabled. After a content final, source
confirmation and JSON repair use the structured response schema with tools
closed; repair includes the exact parser/schema diagnostic, and the controller
delivers missing selected-source evidence directly.
`CONTENT_FINAL_PHASE_RESERVE` defaults on for content-final agents with a
readiness check. It closes optional tools with four of the existing 16 turns
remaining, leaving room for a complete decision, one schema repair, required
source feedback, and a corrected decision. The readiness check still requires
all comparisons and evidence; the controller cannot omit an unresolved item
or invent a disposition. A tool-call payload after lookup closure is a
retryable invalid response and executes no tool.
`CONTENT_FINAL_PHASE_RESERVE=0` restores optional
lookups through the full turn budget for A/B. Tool-committed reviewers retain
their action tools because their readiness checks may require more tool calls.
The local server's schema request is not a grammar guarantee; typed parsing
and the same bounded retry policy remain necessary.
The scoped transport option is not enabled for the rollback or tool-committed
reviewers, whose readiness may still require further tool actions.
`HISTORIAN_QUERY_BEFORE_LIMIT` defaults on for `get_prior_entity_facts`.
For nonempty query tokens, the historian searches published, active,
chapter-visible facts for the exposed entity with PostgreSQL's ICU
normalization and literal substring matching before taking the existing
32-row window from each plain and structured fact lane. The final result
keeps its current order and limit. Empty or punctuation-only queries use the
former unfiltered windows; `HISTORIAN_QUERY_BEFORE_LIMIT=0` restores
post-window query filtering. The database must provide the `und-x-icu`
collation (verified on the configured PostgreSQL instance). The entity,
book, publication, and chapter predicates remain scoped; no new index is
assumed for the normalized substring. Crowding in other retrieval lanes is
separate from this prior-facts lookup.
An uncertain comparison can resolve later; an earlier explicit difference is
not silently overridden. Published prior identities cannot be merged here.

`IDENTITY_REVIEW_RECONSIDERATION` defaults on inside the comparison owner. A
typed proposal that selects incompatible published priors, or repeats a join
across an explicit private `different_objects` judgment after corrective
feedback, can route the affected private components to a separate focused
reconsideration operation. Required comparisons, duplicate checks and complete
selected-source delivery still apply before routing. Ordinary comparison
requests, schemas, tools and call counts are unchanged on a healthy turn; the
model does not request a reconsideration field in that response. `0` restores
the previous feedback/controller path for these conflicts.

The reconsideration packet binds the triggering referent and complete selected
components to their original source and candidate-set evidence. The affected
set also includes holders of prior destinations in those original candidate
sets. Candidate alternatives of those newly included holders stay available
for historical row inspection, but cannot expand the set or become replacement
destinations. Earlier decisions are revisable history, not new source facts. A
dedicated model prompt and chapter-gated source/prior tools
let the same identity owner propose a complete replacement at this turn. It
may split, join, re-anchor or leave referents unresolved; code checks coverage,
source and candidate provenance, and that no two published prior IDs merge.
The response uses one `objects[]` list with a model-emitted `assignment` of
`new`, `prior` or `unresolved`; `priorKey` and `anchorReferentHandle` are
non-null only for a prior-bound object and null otherwise.
Production keeps the open-handle, unbounded `meanings[]` response schema and
checks duplicate handles, full occurrence coverage and source provenance in
the controller. An explicit audit-only `bounded` meaning contract can instead
use an affected-handle enum and exact array length with the same schema for
generation and trace parsing. It was not adopted for production: a live Luna
control split explicitly same-object Society occurrences and stalled, while
the existing contract passed that control. See the
[offline replay](./identity-reconsideration-offline-replay.md).
For each affected comparison row, the owner explicitly retains its judgment
and binding or replaces it with one or more fresh judgments, including
`uncertain` where evidence is insufficient. No row can be deleted by a bare
supersede action. Unrelated rows remain active. The accepted partition
and active rows replace the affected private state atomically, then the
controller advances to the next referent. There is no suffix rewind or routine
second pass. Invalid generated protocol stays inside the same turn's
initial-plus-three whole-operation retry envelope; deterministic provenance
failures stop. Complete failed and superseded decisions remain in the private
decision trail. The existing operational identity context receives only the
coherent final assignments and active rows. A fresh revised meaning records
only source blocks shown or inspected in that reconsideration invocation;
retained judgments preserve their own earlier row-level exposure. Revised
distinction rows retain their judgment-local meaning and validated source
exposure in an optional typed `candidate_binding.judgmentContext` snapshot;
next-chapter history reads prefer that snapshot and use the linked occurrence
for legacy rows. The snapshot preserves provenance and supplies no new
semantic judgment. This
private route does not alter already published identities or claims;
historical correction is follow-on
work. See the [reconsideration plan](./identity-reconsideration-plan-2026-09-30.md)
for the recorded failure and validation status.

A separate judgment-delta schema/compiler has an explicit audit-only call arm
(`reconsiderIdentityComponents`' fourth argument, `delta`). It asks for row
retentions/replacements, additional identity judgments, occurrence meanings
and new/unresolved choices; code derives the groups from those judgments rather
than a second model-authored partition. It shares the existing tools and
controller limits. Fresh affected judgments use the selected current meaning;
retained rows keep their historical meaning and source exposure. No production
caller selects this arm: the operation above still emits `objects[]` and row
actions. Its failure/control experiment and remaining release gates belong in
the [offline replay record](./identity-reconsideration-offline-replay.md), not
active pipeline behavior.

The separate audit-only `partition_supported` call arm keeps that existing
partition request byte-for-byte. After the normal row/provenance checks, it
requires each proposed affected class to have a surviving explicit
`same_object` path. Only active positive judgments and frozen unaffected groups
connect nodes; proposed membership and affected old groups do not. A missing
path returns the planned class and its disconnected positive components to
the same owner, which can supply a source-backed judgment or revise its plan.
This checks mechanical consistency, not whether the model's labels or prose
are true. Production does not select this arm.
An audit-only `partition_supported_chapter_evidence` arm uses the same schema,
packet, tools, limits and support check, changing only the prompt's identity sentence to direct
judgment from all supplied or inspected source through the current chapter,
including later source that identifies an earlier occurrence. It has no
production caller.

An optional audit-only fifth `reconsiderIdentityComponents` argument,
`row_coordinates`, changes only feedback after an existing mechanical row
rejection. It reports the frozen row ID, judgment label and binding receipt,
the proposed subject/endpoint assignments, and any uncovered original endpoint.
When the existing check reaches a retained composite binding conflict, it
reports all broken retained rows together. The same row/partition checks still
decide acceptance, and the existing failure codes, progress keys, retry limits,
schema, packet, prompt, tools and healthy requests are unchanged. The default
`existing` feedback keeps the previous bytes; no production caller selects
`row_coordinates`. The coordinates do not decide identity or supply a new
judgment label.

The one-hop closure bounds which components enter the packet, not its token
size. A large component can still bring enough source or row actions to exceed
the model context or output ceiling; this remains a measured-run risk, with no
source or judgment silently trimmed to fit.

An offline-only presentation experiment can share byte-identical, whole
`reviewedIdentityContext` values once in a `reviewedIdentityContexts` table and
put a `ctx:N` reference on each original prior-candidate receipt. Receipt-specific
prior keys and designations, row endpoints, source, prompt, tools and response
schema stay unchanged. `ctx:N` is historical context, not an identity or
selectable prior root. The production caller still uses the inline packet by
default. This presentation has no environment flag or publication authority
and needs replay validation before adoption.

A later designation can join an earlier group and bind it through its own
prior candidate set. Receipt issuance retains that original anchor and candidate
set. Every original referent survives in the complete reviewed assignment set,
including unresolved ones. Only the complete chapter result is durably cached
and passed to component-kind review and materialization; no partial chapter is
published. A blocking model failure retries only the failed referent three
times from fresh invocation state, preserving earlier accepted private work.
This arm never degrades to the resolver draft. Deterministic evidence and
historian failures are not retried.

Private per-referent audit spans record candidate-to-referent/prior bindings
before generation, including interrupted or failed chapters. Successful review
traces retain packets, bindings, model meanings, and complete tool/control
payloads. Comparison-owner and shared-transport source fingerprints, tool-scope,
exact-word-comparison, reconsideration, and batch-repair flags and module
fingerprints are cache/publication provenance.
`IDENTITY_REVIEW_COMPARISONS=0` restores the original request and
working-partition controller below; it does not change corpus records.
The existing global `SEMANTIC_REVIEW_FAIL_CLOSED=0` rollback also selects that
original controller, preserving its resolver-draft degradation behavior.

#### Batched windows arm (`IDENTITY_BATCHED_WINDOWS`, experimental, default off)

`IDENTITY_BATCHED_WINDOWS=1` replaces the comparison owner's per-referent
conversations, and the per-referent resolver call in stage 3, with the v8
window design in
[identity-batched-windows-design-2026-12-02.md](./identity-batched-windows-design-2026-12-02.md).
It is the same identity owner, not a second authority. It requires the
comparison owner, fail-closed review and shared prior handles. Any other
combination throws at provenance setup instead of falling back.
`IDENTITY_BATCHED_WINDOWS_MODEL` selects the window model; it defaults to
`OLLAMA_EXTRACTION_MODEL`. A provider/model id (containing `/`) runs the
windows through the Gateway transport; anything else through local Ollama.

The chapter's source blocks and referent inventory form one shared, cacheable
prefix. The referents are decided in windows of about 20, cut only between
source blocks. Each current window carries its own referents' retrieved and
exact-name prior cards and the historical distinctions among them. Accepted
windows stay in the conversation without their cards, so a request's size does
not grow with the corpus. It does grow within a chapter: each accepted answer,
comparison rows included, stays in the conversation (run e reached 84–88k
prompt tokens by window 6 of 131k). `IDENTITY_BATCHED_REQUEST` (experimental,
default `full`) selects the request shape: `decided` sends each window as one
user turn carrying a compact `decided` list (`[handle, meaning, same handles]`)
of earlier decisions instead of the earlier answers, so the prompt is bounded
by the chapter; `compact` also asks for `cmp` rows only for `same`/`uncertain`
candidates and `mustCompare` handles. The arm is part of the cache key and
provenance. Window handles are request-local (`r1..`, `p1..`)
and map one-to-one onto the review's `rN` and shared `pN` handles.

The model writes every meaning, comparison verdict and new/unresolved choice.
Mechanical checks in `identity-batched-core.ts` (`windowIssues`) route these
violations back to the model as repair turns, never as decisions:

- coverage;
- unknown or later handles;
- one prior per entity;
- a `different` row inside one entity;
- a prior continued only through a referent that retrieved it;
- missing exact-string `mustCompare` rows.

Code groups the model's own `same` rows into components. A prior anchors on a
member whose candidate set offered it. The decisions and accepted comparison
records then map onto the comparison owner's contracts. Every window row
becomes a typed comparison, and different rows persist as reviewed
distinctions. A model `null` designation kind falls back to extraction's
emitted kind. Kind review, naming, materialization and the persistent identity
history run unchanged.

Because every resolver draft is `unresolved`, every resolved component counts
as changed from its draft. That makes every component eligible for kind
review, which adds kind-review calls.

A window that cannot pass the checks after two repair turns fails the chapter
(fail-closed). The transport's three whole-operation retries still apply.
Model-usage receipts carry operation `identity_batched_window`. The private tool
trace records:

- `identity_batched_handles`: the handle bijection;
- `identity_batched_window`: one record per window, holding the request hash,
  the accepted output and every invalid attempt.

The prompt version, model, settings and module fingerprints are part of the
cache key and the publication provenance. Known gap: the standing joint gate
replays per-referent resolver requests, which this arm does not make, so it
does not validate this arm. Validation is the offline battery in the design
document plus closed-loop scratch-database runs.

##### Reviewed duplicate priors (`IDENTITY_BATCHED_PRIOR_DUPLICATES`)

When the window model sees two published priors that denote one entity, its
`priorDuplicates` output names the pair and the referent that showed it
(`via`). Without a record, nothing stops the same duplicate from being
re-flagged every chapter, and no stage merges published entities.

Under the batched windows arm this flag defaults on. Publication keeps a signal
only when the `via` referent's own accepted rows match the prompt's contract:

- one prior is `same`, and it is the referent's final entity;
- the other prior is `uncertain`;
- both priors resolve to different, exposed, published entities;
- the pair has not already been recorded in this chapter.

These checks pick out consistent model output and never judge identity. Other
signals are logged with a mechanical reason on the `identity_prior_duplicates`
stage line. Kept signals are written in the publication transaction to
`reviewed_identity_duplicates`, beside the distinctions. Each row holds the
origin occurrence, both prior candidate receipts, the meanings and the model's
rationale.

A signal that contradicts a recorded distinction for the same pair is not
blocked. The window shows the model that distinction, so the signal is its
reconsideration (see the closed-loop controls in the design document). `0`
records no rows. Existing rows stay; the reader flag below ignores them.

#### Working-partition rollback arm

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

#### Component-kind review (`COMPONENT_KIND_REVIEW`, default on)

`COMPONENT_KIND_POTION_SCOPE` defaults on. Only an accepted
`priorOrInitialKind=potion` receives the formula/rank scope clarification:
mentioning its formula does not by itself establish a new kind. Explicit
rank or recipe evidence may still justify a model-owned change. The existing
enum selects prompt context, never a verdict. Other kinds keep the previous
prompt exactly; broad insertion regressed a person control. The selected
prompt participates in cache identity. `0` restores the previous prompt for
all kinds, with no extra call, output field, validator or retry.
The [recorded replay](./potion-kind-scope-replay-2026-09-21.md) includes the
rejected broad instruction and legitimate potion-to-rank/recipe controls.

`COMPONENT_KIND_KEEP_EVIDENCE` (default on) allows optional evidence when the
returned kind equals `priorOrInitialKind`. All supplied citations still pass
the same role, source-reference, unique exact-span, and duplicate-span checks.
The full response stays in the private model receipt and cache; a keep emits
no new kind-assignment claim. Changed kinds still require evidence. This does
not change the model prompt, schema, or input. `0` restores the previous
unchanged-kind evidence rejection; the acceptance-policy cache keys differ.

`COMPONENT_KIND_ACCEPTED_MEANING` defaults on. Each kind-review member card
includes the identity owner's final accepted `currentMeaning` verbatim for that
referent when the accepted comparison record has one. A reconsideration's final
record takes precedence over earlier row-local meanings. Legacy members with
no accepted meaning omit the field; the exact source blocks remain the only
citable kind evidence. `0` restores the former member cards and model request.
The member meaning participates in the component fingerprint and cache key
when present; absent or disabled meanings preserve the former semantic packet.
Extraction model provenance records the effective flag as false when
component-kind review is disabled.
When this flag is enabled and at least one member has an accepted meaning, the
kind prompt's opening clarifies that the accepted members already denote one
object; the kind owner judges that object's category from supplied source, not
co-reference again. With the flag off or no accepted member meaning, the old
prompt is byte-identical. In the approved fixed-meaning opening A/B, both
openings passed all 36 kind outcomes; the earlier meaning-field-only arm had
passed 35 of 36. Thus the new opening passed its measured controls but did not
demonstrate an improvement over the old opening. One normal citation repair
occurred. The change adds no authority or call.
A separate synthetic combined handoff used actual accepted comparison-owner
outputs for direct-title and two adopted-code-name person controls, including
a rank-like code name. The first occurrence was a disclosed local fixture;
each control's three accepted owner results per arm supplied 18 fixed kind
packets in total, each run three times with fresh application caches (provider
prefix caching remained active). All 54 kind-owner outcomes were person (27 per arm;
54 HTTP requests). This checks those invented identity-to-kind inputs, not a
recorded Chapter 21 integrated partition or the standing joint release gate.

After the accepted partition and before materialization, a focused
constrained-format model call (never a tool turn) reviews the object kind of
each eligible component: every new root, plus prior roots whose stored kind is
generic (`unknown`/`other`), conflicts with a member candidate kind, or whose
component was revision-routed, including a private reconsideration that
revises comparison evidence without changing its final assignment. The
accepted partition is also the downstream validation scope: decision handles,
fingerprints, coverage, degraded components, and exact citations are checked
against its required components, without rebuilding revision eligibility or
source windows from draft/final decisions. The deterministic member-kind
collapse above is the review baseline for new roots,
so a keep decision preserves today's
extractor-derived kind; only a decision citing exact supplied-source evidence
(one primary plus at most eight supporting spans from the ±3-block window
around each member's evidence) can change it. An evidence-backed change
replaces the new entity's kind at insert and publishes an
`entity_kind_assignments` claim (candidate → ordered evidence links → publish
adjudication, sealed at publication); a prior-root change publishes only the
chapter-stamped assignment while the prior entity's immutable
`internal_kind_hint` stays the reader fallback floor under
`visibleEntityKindSql`. Later supersession goes through the
`claim_adjudications` ledger (`entity_kind`). With default
`SEMANTIC_REVIEW_FAIL_CLOSED`, a terminal model failure stops before
materialization; timeouts also receive three whole retries. Succeeded
components replay from the island's byte-keyed per-component cache on resume.
Only `SEMANTIC_REVIEW_FAIL_CLOSED=0` retains the legacy uncached
`component_kind_review_degraded` keep-prior/extractor fallback.
`COMPONENT_KIND_REVIEW=0` restores the
pre-review pipeline byte-for-byte.

### 5. Freeze one claim registry

Only admitted designations from reviewed `existing` assignments materialize
names on another object. All resolved occurrences retain an entity binding,
including those that admitted no name. The resulting partition becomes one
registry record per object:

```text
opaque claim handle
├── final local or prior reference
├── latest eligible primary name as preferredName
├── every known designation in source order
├── source-bound contextual mentions, separate from names
└── root-order-independent kind hint
```

Reviewed designations that extend prior objects are included. A later proper
name never lives in a detached entry while claims still see only the earlier
vague heading, and an unreviewed alias can never change claim ownership.
Claims receive only the opaque registry handle. Prior receipts remain
provenance context keyed by that handle and are not a second selectable
reference namespace.
Contextual bindings also survive in the private identity-review payload and
publication plan (with final entity IDs), not in the searchable alias list.
Coverage marks only an unambiguous exact occurrence within its evidence quote,
not other uses of the same word or other entities inside that quote. Ambiguous
locations remain uncovered diagnostics without discarding the identity binding.

### 6. Strict fact and typed-edge proposals

Observation, relationship/detail, claim-recall, and targeted-gleaning calls
propose atomic knowledge only against the frozen registry.

Identity uncertainty remains a typed relationship using the canonical
`same_identity_as` predicate and its source epistemic status. It does not
silently repartition objects. A later source-confirmed identity between two
already published objects may join their reader identity component from that
chapter onward.

Legacy proposal clauses still encourage identity edges for naming/adoption
scenes (`EXTRACT_PERSONA_IDENTITY_CONTRACT` and its recall mirrors). They have
no acceptance authority. A Chapter 6 trace shows the former terminal contract
accepted a person/card join, exposing mixed history in Chapter 7. The endpoint
contract below addresses that acceptance path; existing rows are not repaired.
See the
[recorded failure](./identity-review-split-experiment-2026-09-20.md#confirmed-identity-edge-contamination).

Trusted checks enforce strict refs, exact evidence, unique candidate IDs,
complete gap responses, and typed nullable fields. They do not judge semantic
support or ownership.

`SELF_RELATIONSHIP_AS_OBSERVATION` defaults on. Before component review and
optional legacy current-entity cleanup, a relationship whose frozen endpoint
refs are exactly equal, or whose prior receipts resolve to the same persistent
ID, is routed to a standalone observation component on its subject. Each routed
proposal uses its candidate-ID singleton work slot; it does not enter or
enlarge the subject's existing observation/detail packet. Its candidate ID,
reader text, evidence, importance, epistemic status and confidence are unchanged. The
existing component owner still accepts, rejects or defers the fact; routing
does not accept it or alter identity. The database's exact `same_as` and
`self_reference` self-edge predicates retain their relationship shape. Private
transformation records preserve both proposal shapes and the mechanically
routed IDs. The existing owner/controller reviews each routed observation
using its unchanged observation contract. Unaffected component manifests,
candidate ordering, source tools and schemas remain byte-identical. Review
caches key the routed manifest and source payload. The effective flag and extraction
fingerprint are publication provenance. `0` restores the former order and
resolved-prior self-edge filter, including its removal behavior. The database
self-reference constraint is unchanged.

### 7. Tool-bound component review

`IDENTITY_OWNS_MENTIONS` defaults on. Entities and designations come exclusively
from the accepted pre-claim identity output; the handoff must match it exactly,
including IDs, refs, kinds, wording and evidence. Every retained mention still
requires a unique exact source span. A changed, missing, extra, or
evidence-invalid mention stops before cache/model access, without model retries.
Claim review cannot veto those mentions a second time. Its private audit names
`identityOwnedCandidateIds` separately from model-reviewed claim decisions.

Each object owns its observation/detail component. Each relationship is an
edge component. Mention-only objects require no claim-review call. The complete
compact manifest is supplied directly; the reviewer must inspect source for
every candidate and may inspect prior facts or neighbors.

The semantic outcomes are `accept`, `reject`, and `defer`. The reviewer owns:

- complete source support;
- claim ownership;
- relationship endpoints;
- epistemic fit.

`COMPONENT_REVIEW_OWNS_GROUNDING` defaults on. For observations and structured
details, the source tool repeats the existing bound-subject card beside the
exact quote; the request explicitly includes appositive names/titles in what
must be supported. These are the same frozen registry values, not inferred
owners. This flag alone does not change relationship requests or tools. The
existing source cache includes this payload. No new call, response field, repair loop, or
lexical exception is added. `0` restores the previous review request and the
legacy post-review gate described below.

`COMPONENT_REVIEW_IDENTITY_CONTEXT` defaults on. Endpoint cards retain the
frozen registry's designation strings and a stable invocation-local opaque
object handle, alongside the selected name and kind. The source tool repeats
both relationship endpoints and any structured detail's related endpoint
beside their evidence. These are existing registry values, not newly inferred
aliases or names. The reviewer respects the frozen identity but still judges
whether the actual claim belongs to those endpoints. Manifest, source payload,
cache dependencies, and optional read-only Jev shadow share the same cards.
`0` restores display-name-only cards and the prior source-tool payload.
With persistent context enabled, the same frozen endpoint card additionally
shows the accepted current-chapter origin/latest interpretation and any
published prior origin/latest context for a selected prior identity. Bounded
recorded distinction links among exact-designation namesakes are displayed as
historical context, not a second owner choice; the existing prior-facts tool
can reveal their stored source and rationale. Claim review still judges
support and ownership, and cannot repartition the accepted identity.

`COMPONENT_REVIEW_IDENTITY_ENDPOINTS` defaults on within the existing
`COMPONENT_REVIEW_PERSONA_CONTRACT`. A naming utterance establishes a
designation of its bearer, not identity with another object that supplied the
name. The terminal reviewer judges the actual endpoints and is instructed to
inspect both existing endpoints' prior facts before accepting a confirmed
identity edge. This is model judgment, not a kind-based veto or a new pass;
the existing scoped tools and retry contract are unchanged. Legitimate later
identity revelations remain admissible. `0` restores the legacy adoption
sentence byte-for-byte; disabling the parent contract removes either sentence.
The selected prompt keys the review cache, and the effective flag is recorded
in publication provenance. See the [endpoint replay](./identity-endpoint-replay-2026-09-21.md).

`COMPONENT_REVIEW_KEYED_DECISIONS` defaults on for multi-candidate components.
Their generation schema requires an exact object key for every candidate
index, each containing `[disposition, rationale]`. Single-candidate requests
keep the previous named-object array. Both contracts normalize to the existing
stored `[index, disposition, rationale]` decisions only after strict coverage
validation; missing or foreign indexes never become a semantic result. The
prompt, generation schema, parser, cache and wording-revision path agree on
the selected contract. `0` restores the former array-of-named-objects contract;
both flags at `0` reproduce the historical requests byte-for-byte. Both flags
are captured in publication provenance. No new model
pass, fallback, retry layer, database shape, or publication authority is added.

Trusted code checks exact candidate coverage and supplied indexes.
Component review cannot repartition identity, reject its accepted mentions, or
reclassify a designation. `IDENTITY_OWNS_MENTIONS=0` restores the previous
entity/designation/claim manifests and their dependency cascade, plus the
legacy downstream mention and orphan cleanup. Claim-only manifests are
unchanged; the prompt, model, and retry contract are unchanged in either arm.
If the reviewer returns decisions before inspecting every candidate's
source, controller readiness continues the same agent invocation with the
exact missing indexes; the post-run coverage check is only a defensive
invariant, not the normal retry path.

`COMPONENT_REVIEW_MAX_CANDIDATES` (default 32) bounds one review request. A
longer component is reviewed as consecutive, source-ordered parts of balanced
size (93 candidates become 3 parts of 31), each its own request, handle, cache
entry and private review record. Each decision already depends only on its own
candidate's source, the frozen endpoint cards and the prior tools, so a part
is a routing unit, not a new judgment or pass; prompt, tools, schema and retry
contract are unchanged, and components at or under the bound send
byte-identical requests. Measured cause: an inkling Ch 2 protagonist
component of 93 candidates reached about 157k prompt tokens (above the 131k
agent context setting) and exhausted the 12,288-token output budget on all
four attempts; the largest earlier request on this stage was about 78k
(Luna, Ch 4–18). Validation (`.replay-component-bound.mjs`, production
path, cold cache, 3 runs, local inkling): the 93-candidate failure completes
in all runs with identical decisions (that replay predates the harness
registry fix noted below, so its handle numbering may differ from
production; closed-loop runs c and d then completed the bounded component in
production); the harness reproduces the recorded
Ch 1 63-candidate requests byte-for-byte unbounded; bounded, that control is
unanimous but rejects 8 claims the single request had accepted (it accepted
63/63). In each, readerText adds a detail ("right" hand, "Hermes language")
present in the block but absent from the evidenceQuote, which the prompt's
"the exact evidenceQuote must itself support the proposition" rejects; the
long request was not applying its own contract. `0` restores one unbounded request per component. The
effective bound is recorded in publication provenance, and the stage log
reports `reviewRequests` beside `components`. (That 157k turn also returned
no visible output; the hidden-thinking mechanism below may have contributed.
The bound stands on the context overflow alone.)

`COMPONENT_REVIEW_THINK` (unset or `0` = `think:false`, the previous request;
`low`/`medium`/`high`) sets the thinking level on component review's
unconstrained turns only: the tool-enabled finalReadiness turns sent without
`format` (`structuredAgentChat` option `unconstrainedTurnThink`). Constrained
turns keep `think:false`. It is off by default because it is validated only
on inkling; the default model's behavior is unchanged. Inkling runs set `low`.
Measured cause (closed-loop run c, Ch 2): inkling does not stop reasoning
under `think:false` on unconstrained turns. It opens its thinking channel,
which the server's inkling2 parser discards, so the reasoning is invisible
(streaming returns nothing; `logprobs` shows the tokens). On a one-candidate,
3.5k-token request it repeated one sentence of reasoning until the
12,288-token budget, on all four attempts. Across that run, component review
emitted 0.48 visible characters per output token (other stages 1.8–4.3):
most of its generated tokens were discarded reasoning. With `low` the same
request finishes in 405 tokens. Validation (`.replay-component-bound.mjs`,
production path, cold cache, 3 runs, inkling). Every replayed request is
byte-identical to the recorded production request except for `think`;
`objectHandle` numbering requires the recorded entities in the registry,
which an earlier version of the harness dropped. The failure completes in
all runs (10–12 s, unanimous). Ten Ch 1 entity components (121 candidates) are
unanimous across runs and take about half the time (304 s warm against
645 s recorded). 25 decisions differ from the recorded `think:false`
review:
- 11 are wrongful rejections the recorded review made of core Klein
  biography. It gave reasons such as "observed stance is not supported"
  for narrated facts, or called a fact about his father a wrong subject.
  `low` accepts them.
- 8 are the narrow-evidenceQuote cases above, with the detail in the target
  block. `low` accepts them, as the unbounded request did.
- 2 are a near-duplicate pair whose dispositions swap.
- 4 are changes either way: one subject-mismatch acceptance, two
  detail-kind or epistemic-fit rejections, and one acceptance where the
  recorded review said the text was the subject.

The thinking text is kept in the raw response of the private model audit;
it is not added to later turns.

`COMPONENT_REVIEW_CONTEXT_CACHE` (default on) keys the exact ordered source
payload available to `get_component_source`, including target ±1 adjacent
blocks. Changing exposed context invalidates the verdict; changing an
unexposed block does not. `0` restores target-block-only cache inputs without
changing model requests. Module fingerprints still rotate cache keys on code
changes. Missing cited blocks fail before cache/model access, without retry.

#### Jev claim shadow (explicit opt-in, no acceptance authority)

`JEV_CLAIM_SHADOW=1`, a Gateway key, and an explicit
`JEV_SHADOW_THROUGH_CHAPTER` enable an observational check of accepted AND
rejected observation/detail/relationship proposals after component review.
Entity/designation candidates and `same_identity_as` edges are excluded.
This module is separate from the offline audit harness. It changes neither
reviewer prompts nor their decisions, confidence fields, or publication.

One normal evaluation asks independent typed support, ownership, structured
fidelity, and next-review-route questions. Candidate IDs and existing verdicts
are withheld from model state; an external private mapping preserves lineage.
Exact source and bounded prior tools already inspected by the owner are shared
across the four questions for ONE claim per packet, with explicit context
indexes. Multi-claim packets produced stable false ownership flags during the
40-chapter audit and are not the production strategy. Packets contain at most
48,000 serialized request bytes. Oversized claims are
reported, never truncated. The default traffic cap is 128,000 request bytes
per chapter invocation (`JEV_SHADOW_CHAPTER_REQUEST_BYTES`); retries count,
exact content-keyed cache hits do not. Restarted failed work can spend again;
this is not a cumulative dollar cap or a full-run cost guarantee.

Routes are `no_change`, `claim_revision`, `identity_review`,
`evidence_retrieval`, or `novel_problem`. They are model suggestions, NOT an
executed repair queue or approval. Independent answers can contradict the
route and all are retained. Confidence/probabilities are recorded separately;
there is no calibrated automatic confidence threshold yet.

Private `.data/jev-shadow/` receipts retain ordered requests, hashes, mappings,
pre-call intents, responses, usage/cost metadata, errors, and coverage status.
The private semantic-validation audit payload links the result. Readable model
responses report `model_usage` under `jev_claim_shadow`, including later-invalid
answers. Unknown usage on failed transport is marked, not priced as zero.
Retryable transport/empty/generated-schema failures get up to three retries
with bounded backoff, subject to the observational traffic cap. Auth/request
and local storage/provenance failures are not model retries. Skipped, failed,
oversized and budget-exhausted work is never a fabricated semantic verdict;
observer failure does not fail a successfully completed authoritative review.
All requests disallow prompt training; this does not guarantee zero retention.

### 8. Trusted cleanup and atomic publication

Final cleanup removes duplicate fact realizations and resolved self-edges.
With default-on `CLAIM_DEDUPE_BEFORE_REVIEW`, the same exact key (resolved refs,
epistemic status and normalized wording) already collapses same-chapter copies
before component review, keeping the first emission, so each distinct claim is
reviewed once (gate `same_chapter_claim_identity_before_review`). In run e about
19% of review slots were such copies, mostly `claim_recall` re-emissions, and
the reviewer gave identical copies different verdicts in 11 of 432 groups. `0`
reviews every copy and collapses only afterwards.
With `IDENTITY_OWNS_MENTIONS`, there is no post-freeze entity canonicalization,
designation deduplication, or orphan pruning: the identity owner's exact
mentions survive even when all fact proposals are rejected. This includes
provisional descriptions, which can publish as searchable mention-only pages.
No later fact count or name-kind test can erase an accepted object.
The flag's legacy arm retains the old cleanup: it preserves proper named
entities but prunes claimless provisional entities, reporting their refs on
the `orphan_prune` gate. Source inventory's pre-review cleanup is unchanged.

One transaction resolves every private/prior ref and writes evidence,
designations, facts, typed edges, search inputs, adjudication events, and the
published cursor `C=N`. The chapter publishes completely or not at all.
When persistent identity context is enabled, that same transaction also maps
the identity owner's accepted occurrence meanings and explicit distinctions
(and, under the batched windows arm, its reviewed duplicate pairs) to final
entity IDs and stores their exact source/provenance references before
cursor advancement. It does not backfill legacy chapters, publish rejected or
unresolved comparisons, or change an earlier binding. Operational records
remain independent of optional model-audit files.

With default `COMPONENT_REVIEW_OWNS_GROUNDING`, reviewed claims proceed to
publication without another semantic judgment, wording rewrite, or confidence
clamp. The legacy grounding cache and its prior-name lookup are not consulted.
The normal source/evidence/provenance checks, rejection/deferral handling and
fail-closed model retry policy are unchanged. Private `grounding_output` records
the unchanged handoff with an empty audit list, not a fabricated model verdict.
Publication provenance records the owner flag and effective legacy-gate state.
Historical audit records and cached rejected work remain intact.

#### Legacy post-review gate (explicit rollback only)

Only with `COMPONENT_REVIEW_OWNS_GROUNDING=0`, `ingest.ts` runs
`applyClaimGroundingGate` on the post-review/post-cleanup extraction output
unless `CLAIM_GROUNDING_GATE=0`.
The gate routes selected claims to batched model judgments and possible model
revisions. A rejected claim takes an eligible revision or blocks publication
with `CLAIM_GROUNDING_REVIEW_REQUIRED`. This valid unresolved decision receives
no transport retry; source, proposals, cached verdicts and candidate-specific
diagnostics remain available for repair. `CLAIM_GROUNDING_BLOCK_UNRESOLVED=0`
restores the legacy original-text/confidence-0.4 publication path. No published
claim is retracted or deleted by this gate. Grounding audits are stored at
successful publication. This is an additional
semantic path after component review, not a trusted structural check, and is
one of the ownership conflicts identified by the September Jev investigation.
With default `SEMANTIC_REVIEW_FAIL_CLOSED`, generated verdict/revision index
sets must cover the requested batch exactly inside the generation retry
boundary. Missing/duplicate/foreign indexes are protocol failures, never
fabricated all-false semantic answers. The parser uses the same strict schema
as generation; an unknown string such as `uncertain` cannot become boolean
false through legacy coercion. Exhausted transport, empty, or generated
protocol failures stop rather than producing accept-all; timeout retries use
the full three-retry budget. Successful grounding cache entries are separated
by the flag. `0` restores legacy protocol/failure handling.

`CLAIM_GROUNDING_VERIFY_REVISIONS` (default on) returns changed `readerText`
values to the **existing component reviewer**, using the same frozen registry,
source tools, optional N−1 historian, schema and retry boundary. Only changed
claims are reviewed; unchanged claims incur no additional model work. A
repair-specific instruction contrasts complete claims with source fragments.
The original wording stays in private audit, not model context: a tested
before/after manifest made the reviewer confuse the original with the repair.
Mechanical checks forbid revisions from changing IDs, endpoints, evidence or
typed fields. No entity dependency pruning is repeated on the changed subset.

Completed repair reviews are persisted before any publication decision in a
`claim_ownership` work item with purpose `grounding_revision`: original and
proposed claims, registry, dispositions, complete tool payloads and cache status.
Any valid `reject`/`defer` blocks the chapter with
`CLAIM_GROUNDING_REVISION_REVIEW_REQUIRED`, without retrying the verdict,
deleting the claim, or silently restoring the rejected original. Successful
reviews are cached; malformed/transport failures use the normal review retry
policy. `0` restores unchecked revisions. The chapter error preserves its
private cause chain. Inspect completed reviews, including blocked runs, with
`pnpm audit:resolutions -- --chapter N --tools` (`claimRevisionReviews`).

The rollback retains the old ownership conflict: its grounding selector,
lexical eligibility and separate judgments remain. Rejected work still needs
a bounded correction workflow;
there is no automatic historical repair or guarantee that every model verdict
is correct. Production does not perform the offline three-repeat battery.
The opt-in Jev shadow still observes the original proposal review, not this
repair re-entry; offline Jev repair experiments do not imply a second runtime
check or silently increase the production shadow's chapter traffic cap.

### 9. Reader projections

`READER_LEDGER_IDENTITY_ONLY` defaults on: reader components join only through
active, published, confirmed identity edges visible at the requested chapter.
Equal names or kinds do not establish identity. The shared projection also
supplies historian search/neighbor cards; fact lookup and editorial page inputs
already explicitly excluded name-based unions. No entity, name, or claim is
deleted by this change. Genuine duplicates without an identity edge remain
separate until semantically reviewed. Setting the flag to `0` restores the
legacy `READER_NAME_UNION` / `nameUnion` option behavior, including its lexical
guards and future-row-dependent suppression; that arm is not spoiler-safe.

The identity owner's reviewed duplicate pairs (`reviewed_identity_duplicates`,
see the batched windows arm) also join components. A pair joins from its
recorded chapter onward, and only when the run that wrote it is a succeeded
run of that chapter. This is the one reader union that is not a published
claim: it is an identity-owner verdict with its own receipts, as a distinction
is. It deletes or rewrites no entity, designation or claim, and historian
candidate cards use the same projection. `READER_IDENTITY_DUPLICATES=0`
ignores every row for A/B.

Reader headings use this chapter-gated hierarchy:

1. latest chapter-visible source-attested `name`;
2. otherwise latest visible designation.

Names from runs whose stored model configuration has
`identityReviewObjectNaming=true` keep the owner's name kind at publication.
The shared reader selector recognizes this provenance through the name's
extraction run and does not lexically downgrade its primary names.
`READER_REVIEWED_DESIGNATIONS=0` restores the former read-side preference.
Legacy/missing-provenance rows retain that preference for non-descriptor primary
names, with the previous fallback; existing corpus rows are not rewritten.
No new column, migration, mutable canonical-name flag, or name-based union is
introduced. Search keeps the independently admitted names on their entity IDs.

All other aliases, titles/personas, translations, and provisional headings
remain searchable.

The two edge stores are relationship observations and structured details with
a related endpoint. `getVisibleReaderEdgeLedger` combines them for the full
graph and graph audit. Article/focused connections read the same endpoint
families and group by canonical entity ID. Equal display names never merge
homonyms, and generated article prose never creates an edge.

`READER_BOUND_MENTIONS_ONLY` defaults on. Current prose producers supply no
occurrence-to-entity bindings, so prose renders unchanged as plain text.
Neither a lexical hyperlink nor current-heading substitution is authorized by
a designation string match. Explicit typed connections keep their links.
`0` restores the legacy lexical linker and its optional
`READER_CANONICAL_MENTIONS` substitution. This corrects Fors's rendered
"doctor" corruption without changing her valid stored claim.

## Model transport boundary

Semantic text chat defaults to local Ollama `gemma4:31b-mlx`, following the
September 21 approval for higher-quality pipeline/data generation. This
selects one local text model across stages, not a per-stage fallback. Vision
remains `gemma4:26b-mlx`; embeddings remain `qwen3-embedding:8b`. The existing
`OLLAMA_EXTRACTION_MODEL` override selects `gemma4:26b-mlx` for old-model A/B
and byte-faithful historical replays. The standing resolver gate uses the
configured text provider/model, including the production Gateway adapter.
It scores the first response without executing tools against a different
corpus; a lookup request is reported as `TOOL_CALL`, not a passing decision.
Model selection participates in existing caches and private provenance; it does not certify
semantic correctness or turn generated outputs into approved training data.
See the [31B validation record](./local-31b-validation-2026-09-21.md).
Setting
`LLM_CHAT_PROVIDER=vercel-ai-gateway` routes the same extraction, identity,
component-review, audit-review, and editorial controller calls
through Vercel's fixed OpenAI-compatible endpoint. For the requested fresh
20-chapter Luna trial, explicitly select `AI_GATEWAY_MODEL=openai/gpt-6-luna`
and `AI_GATEWAY_REASONING_EFFORT=none`: Luna's Chat Completions tool calling
requires non-reasoning mode. Select `READER_LOCAL_WRITER=0` to include recaps
and digests; these content-only calls retain their existing low-reasoning
policy. `pnpm setup` preserves that writer selection in `.env.local`.
Vision and embeddings remain on their local Ollama models. This is an
explicit run configuration, not a change to the default local provider or
an automatic promotion of model output into training labels.
See the [Luna preflight record](./luna-validation-2026-09-22.md) for the
first-response replay's unresolved tool-lookup coverage and restart status.

`pnpm ingest:images` is model-free. It publishes every stored asset with a
canonical chapter placement through the parsed corpus boundary, records that
chapter as its visibility boundary, and waits on the compiler writer lock when
text ingestion is already running.

The adapter translates the shared structured schema, tool declarations,
assistant tool-call IDs, correlated tool results, finish reasons, output
ceilings, reasoning effort, and usage counters at this one boundary. Cache
keys, compiler fingerprints, and model provenance use the same active
provider/model/reasoning identity. The API key is transport-only and never
enters those records, traces, or request bodies.

The compiler selects one transport and does not silently fail over between
local and remote models. Vercel may route a Gateway model among its own
available upstream providers. Gateway mode sends prompts, source excerpts,
accumulated conversation history, and tool results to Vercel and that upstream
provider.
Every Gateway request opts out of prompt training. This is distinct from
zero-data-retention, which remains a Vercel team policy rather than a hidden
compiler assumption.

## Structured model contract

The configured semantic chat model owns extraction and review. The intended
controller boundary is mechanical verification. Current exceptions include the
inventory normalization overrides, rollback-only post-review grounding gate,
and lexical reader behavior described above and in the Jev findings; they must not be
mistaken for validated examples of that intended boundary.

Every structured call receives the exact final JSON Schema in the system prompt
and through the model transport's structured-format field. Trusted code parses
the same schema. The shared structured-output protocol has an explicit version
in every semantic model cache key, so changing this boundary cannot silently
reuse artifacts generated under an older contract. Ordinary calls return their
typed payload directly. Packet-specific closed sets such as opaque claim
references are encoded as enums in that visible schema, not introduced only as
a post-generation custom rejection. The
working-partition rollback identity reviewer instead writes substantive
decisions through bounded tools and uses the deliberately tiny final schema
`{"status":"complete"}`. Its completion is accepted only when controller
readiness proves that full inspection, draft review, and one exact-coverage
replacement partition have occurred. Readiness never disables revision tools:
The reviewer receives the normalized partition result and unrestricted turns to
replace it again before voluntarily acknowledging completion.
The comparison owner returns its bounded substantive decisions in the final
response instead; its readiness checks source inspection and comparison
coverage. These are alternative protocols, not two consecutive reviewers.

## Retry state

```mermaid
stateDiagram-v2
    [*] --> Attempt
    Attempt --> ArgumentRepair: first batch with malformed arguments
    ArgumentRepair --> Attempt: corrected next response
    ArgumentRepair --> WholeRetry: malformed arguments in a later response
    Attempt --> WholeRetry: transport / empty / budget / generated-schema failure
    WholeRetry --> Attempt: retries remain
    WholeRetry --> FailedProtocol: initial + 3 retries exhausted
    Attempt --> FailedTrusted: evidence / provenance / source / DB invariant
    Attempt --> SemanticTerminal: accept / reject / defer
    SemanticTerminal --> [*]
    FailedProtocol --> [*]
    FailedTrusted --> [*]
```

One malformed-argument repair is available per agent attempt, not per tool
signature. With default-on `AGENT_TOOL_BATCH_REPAIR`, all malformed calls in
one assistant response receive their own correlated error results before the
model gets its one corrective turn. Valid calls in that response still run in
order. The repeated-lookup guard cannot close tools before that feedback turn;
malformed arguments in any later response exhaust the allowance. Trusted
handler failures still stop immediately. `AGENT_TOOL_BATCH_REPAIR=0` restores
the old per-call consumption, which could exhaust repair within one response
before the model saw any feedback.
With default-on `AGENT_LENGTH_RECOVERY`, an unconstrained working turn of a
finalReadiness agent gets one recovery turn when both hold: the turn stops on
`done_reason: length`, and the readiness check reports all required work
done. The recovery turn is schema-constrained, with no tools and
`think:false`. It carries feedback that the previous reply reached the output
limit; the looping reply is not added to history. Recovery happens once per
attempt. A length stop on any other turn still fails the attempt, and the
three whole-operation retries are unchanged. The control event and the
`structured_agent_control` log line use reason
`unconstrained_output_budget`. `AGENT_LENGTH_RECOVERY=0` restores failing on
every length stop.
Measured cause (closed-loop run d, Ch 2, `COMPONENT_REVIEW_THINK=low`):
inkling's visible reasoning on a one-candidate ownership question repeated
one 341-character passage until the 12,288-token budget ran out. Its four
attempts were byte-identical (at temperature 0 the seed has no effect), so
retrying the operation cannot escape a deterministic loop. The largest
non-loop component review output in that run was 2,069 tokens. Validation:
the exact production request was replayed (byte-identical turns) 3 times. It
looped each time, recovered once, and returned a unanimous decision. Each
loop still costs about 2–3 minutes before recovery. Component review cache
entries do not key on this flag: an A/B of `0` needs a cold component review
cache.
Content-final agents also have one final-schema repair; when their
controller supplies required-work feedback with a changed progress key, that
answer phase receives a fresh schema-repair opportunity. Repeating the same
progress state does not renew it. Repair includes the bounded diagnostic plus
the first three schema issue paths/messages, including allowed enum values.
The existing turn ceiling and consecutive incomplete-terminal limit still
bound the operation; changing progress keys is not proof of semantic progress.
Tool-committed agents retain their original final-schema repair budget; the
batch-argument correction above applies to all shared agents.
See the [recorded transport replay](./content-final-repair-replay-2026-09-21.md).
An initial attempt plus at most three whole retries applies only to
transient model failures and invalid generated protocol. Every whole retry
resets tool coverage and identity working-partition state. Ollama retries use a
different deterministic seed; Gateway exposes no seed, so those retries reset
state without claiming deterministic seed variation. Trusted source, evidence,
provenance, visibility, migration, and database-invariant failures bypass this
retry group and stop immediately. Failed private agent traces include complete
tool arguments/results plus controller feedback and progress keys. A protocol
failure is never converted to a semantic `defer` in an authoritative stage
(identity review, component review): there it stops the chapter.
Network and timeout retries wait before re-sending (15 s, 60 s, then 240 s by
default; `MODEL_TRANSPORT_RETRY_BACKOFF_MS` overrides, `0` disables) so a
briefly unavailable host, such as the first seconds after the machine wakes,
does not exhaust every retry within a second. Retry counts are unchanged, and
schema/empty/budget failures still retry immediately, as do other HTTP 4xx
rejections (only 408, 429 and 5xx wait). HTTP 401, 402 and 403 responses are
not retried: credentials or the provider account must be fixed first.
`model_retry` events record `backoffMs`.
Transport errors keep bounded diagnostic codes and preserve the original
network/timeout/JSON exception in the private cause chain. HTTP failures retain
status metadata, not response bodies or request credentials, in that chain.
Local non-streaming Ollama requests use a request-scoped dispatcher with no
independent headers/body timer; the existing per-request `AbortSignal` deadline
(15 minutes by default) remains the ceiling. A nested Undici headers timeout
is classified as a timeout if encountered. Gateway requests do not use this
dispatcher; model payloads, seeds, and retry implementation are unchanged.
An error classified as a timeout uses its caller's existing timeout retry cap;
authoritative identity review retains its three whole-operation retries.
`SEMANTIC_REVIEW_FAIL_CLOSED` defaults on for identity, component, component-kind
and grounding operations, including three
whole-operation timeout retries. Cache identity and publication provenance
include the flag. `0` restores the legacy unsafe fallbacks (component
accept-all / identity resolver draft) and identity's shorter non-convergence
retry policy. Failed reviews are not cached on the default path.

The non-authoritative per-referent resolver's exhausted
retryable failure degrades that single referent to an unresolved draft the
authoritative review still adjudicates, so one referent cannot wedge the corpus.
Extraction also fails closed under its default-on `EXTRACT_FAIL_CLOSED` flag.
Other transport callers retain the shared shorter timeout cap. These are not
proof of successful semantic inspection.
Identical-call suppression applies only to read-only fixed-boundary lookups.
Identity actions that review, revise, or accept controller state always
execute; readiness and the turn ceiling bound that workflow.
Structured agent calls request a named 131,072-token context window, and that
contract participates in semantic cache keys. The working-partition rollback
manifest is linear in the number of referents. Focused comparisons bound each
response, but repeat earlier chapter objects and explicit distinction history
across calls; total context is not linear in chapter size. A smaller maximum
request must not be reported as lower total token cost without measurement.

## Token accounting

The model transport reports the prompt and generation counts the selected
provider returned for every request it actually made. The compiler ledger
attributes each one to the chapter scope and stage operation that asked for
the work and writes a content-free `model_usage` line per call, plus one
`model_usage_run` summary when the command ends—including a command that
failed, because its calls were already paid for.

| Property | Value |
|---|---|
| Counted | Every request that returned a readable response, including responses later rejected by schema, whole-operation retries, and in-context repairs |
| Not counted | Cache hits, because no request is made, and transport failures, which return no counts; a warm re-run therefore undercounts what the corpus cost |
| Attribution | `operation` labels the stage (`extract:<phase>`, `entity_resolution`, `identity_review`, `component_review`, `editorial:<namespace>`, `*_embedding`); an unlabeled call reports `unattributed` rather than joining another stage |
| Authority | None. Accounting observes the transport and never changes control flow, cache keys, retries, or corpus state; a failing observer cannot fail a model operation |

`pnpm audit:usage` recomputes any grouping from those lines. Without price
flags it prices each model from `config/model-pricing.json`; with
`--input-price`/`--output-price` in dollars per million tokens and
`--chapters`, it projects a metered-API cost from the measured chapters.

Public artifact URLs are a projection, not claim data: after each chapter's
reader boundary activates, `projectReaderSlugBoundary` (pipeline/repair.ts)
rebuilds `reader.artifact_slugs` through `projectArtifactSlugs` in `@lotm/db` —
one clean slug per (entity, normalized name), attestation-weighted homonym
ladder, wholesale delete+reinsert in one transaction. The same implementation
backs the manual `pnpm project:slugs -- --apply` escape hatch. The stage is
idempotent, outside every pipeline fingerprint, and fail-soft: a projection
failure logs `reader_slug_projection: failed` and never fails the chapter,
because the reader degrades to internal slugs rather than to dead links.

The boundary also generates reader content (`generateReaderContentBoundary`,
pipeline/reader-content.ts, shared core in `@lotm/reader-gen`): the chapter's
recap into `reader.chapter_recaps`, and a fresh digest for every article that
gained a claim at this chapter into `reader.entity_digests`. Both use the
configured local text model (`gemma4:31b-mlx` by default), without requiring a
Gateway key. `readerContentModelConfig` owns this selection for boundary,
lazy page, backfill, and ask-tool recap generation. `READER_LOCAL_WRITER=0`
explicitly restores the previous low-reasoning Gateway writer and its key
requirement; local failures never fall back to Gateway. The interactive ask
agent and Jev audit provider are separate and unchanged.
The stage is disabled by `READER_BOUNDARY_CONTENT=0` and fail-soft per item
(`reader_content_boundary` log line carries the tallies) — this prose is
regenerable derived data with lazy and backfill producers behind it, and a
model outage must never fail a committed chapter. The `baseline` command
deliberately skips it; `pnpm recaps:backfill` / `pnpm digests:backfill` cover
bulk catch-up.

Writer prompts, schemas, 180-second per-call ceilings, existing retry policy,
concurrency, chapter gates, and publication ownership are unchanged by the
provider switch. Stored prose records obtain their model label from
`chatModelIdentity`, the same provider-aware selection used by the transport.
Existing cached prose is retained with its original provenance; selecting a
new model does not erase or mass-regenerate it. New/stale generation uses the
selected writer. Local latency, especially lazy recap calls, remains a
measured rollout risk; the boundary producer and backfills pre-warm that cache.

`READER_DIGEST_LOCAL_NO_THINK` defaults on: local entity-digest calls request
`think: false`; `0` restores their previous `low` setting without changing
provider, model, prompt, schema, seed, limits, or retry ownership. Gateway
digest calls and all chapter-recap calls retain their original policy. This
stage-specific setting reduced the recorded digest battery from 21 calls to
12, with all 12 operations completing in one call; the analogous recap arm
was not adopted because a control required more repairs and semantic results
were mixed. See the [31B validation record](./local-31b-validation-2026-09-21.md).
This is not a semantic acceptance gate or permission to train on the outputs.

`READER_DIGEST_EVIDENCE_LENGTH` defaults on. The existing digest writer sizes
status and portrait to the supplied evidence instead of a 300–600-word portrait
target and character floors that forced sparse entries to expand. Both fields
must still be nonempty; the model, chapter boundary, generation ceiling,
publication owner, and failure behavior are unchanged. All digest producers
share a freshness hash of the input plus the actual prompt/schema, so prose
written under the old contract is not silently considered current. `0` restores
the exact legacy prompt/schema and input-only hash. This fixes an incentive to
pad, not upstream claim ownership or all writer hallucinations; see the
[curation replay findings](./training-data-curation.md).

A digest row is keyed by the article's last milestone (`as_of_chapter`) and is
served to every reader at or after that chapter. Every producer therefore
builds its input from the article as of that milestone (`digestSourcePage`),
not from the requesting reader's later page, which can carry later contextual
mentions. Before December 2, 2026, lazy requests from a later chapter wrote the
milestone row from the later page, so a reader at the milestone could be served
prose drawn from later chapters. `scripts/audit-digest-boundaries.ts` lists
stored digests whose input hash differs from the milestone page and, with
`--delete-mismatched`, removes them for regeneration (derived data; take a
database dump first).

### Live telemetry on `/maintenance`

The launchers bind the worker PID, log path, start time and chapter target in
`.data/ingest-run.json`. The maintenance page follows that binding through
`/api/maintenance/stream` (server-sent events), falling back to the canonical
`.data/logs/ingest.log` with an explicit unknown target for an unbound worker.
It never follows the legacy `logs/.current-run` pointer: that pointer can refer
to an old run while the PID file already identifies a new worker. Supervised
launches also publish the binding when using the standard PID file.

On macOS both launchers hold a `caffeinate -i -s -w PID` assertion for the
worker (or supervisor) so idle or system sleep cannot suspend a multi-hour run;
it ends with that process. `INGEST_CAFFEINATE=0` disables it. Display sleep and
lid-close sleep on battery are not prevented.

The page aggregates in the browser:
per-phase calls, tokens, model time, retry counters by failure code,
agent-loop interventions, per-chapter cost, and a content-free activity feed. Cost
estimates price each `model_usage` line per model via
`/api/maintenance/pricing`, which refreshes Vercel AI Gateway catalog rates
hourly and falls back to `config/model-pricing.json`; local Ollama models
price at zero. ETA uses the bound run target, not the full-book chapter count;
full-book cost projection remains separate and waits for completed, observed
chapters. A read-only database snapshot refreshes corpus boundaries, recent runs
and model provenance every five seconds. The view has no worker or corpus-write
authority. Database outages are shown as unavailable, never as a reset to zero.

Log reads are bounded and preserve split UTF-8 characters. Reconnection replays
from zero after clearing aggregates; file identity, path, run binding and size
changes detect rotation/replacement/truncation. Private failure/tool arguments,
source text and raw model responses never cross this endpoint: it forwards only
allowlisted operational fields and bare diagnostic codes. Complete originals
remain in the private run log and decision trail. Timers and EventSource close
on page exit; routine clock ticks are outside the screen-reader live region.

Alongside `model_usage`, the ledger emits `model_call_start` lines and — when
`AI_GATEWAY_STREAM=1` streams Gateway chat responses — throttled
`model_stream` progress lines, all carrying `at` timestamps. Streaming
reassembles the exact non-streaming payload before validation, so contracts,
retries, and cache keys are unchanged; only observability improves. A worker
started before these lines existed still feeds the page: every aggregate
degrades gracefully to what its log contains.

## Restart boundaries

| Interruption | Durable reader state | Resume |
|---|---|---|
| Before Chapter N | `C=N-1`, `R≤C` | Start N |
| During proposal/review | `C=N-1` | Mark stale run failed; reuse only fully validated artifacts |
| During publication | `C=N-1` or complete `C=N` | Transaction rollback or projection completion |
| After ledger, before projections | `C=N`, `R=N-1` | Finish projections before N+1 |
| After reader activation | `C=N`, `R=N` | Start N+1 |

The writer lock prevents overlapping compilers. PID files are operator state;
database cursors and run rows are durable truth.

## Sensitive boundaries

| Boundary | Failure risk | Containment |
|---|---|---|
| Inventory designation ownership | An appositive or alternate name is attached to the wrong object before review | Every designation is an independent referent; legacy aliases are promoted before resolution |
| Local resolver candidates | Nonlexical identities can be absent | Broader bounded Historian lookup; complete reviewer sees every other Chapter N referent, while each mention retains its own prior candidate set |
| Identity review ordering | A false join/split contaminates every claim | Review original assignments and freeze before claims |
| Designation hierarchy | A title or vague label replaces a proper name | One typed history and shared selector, currently including the lexical descriptor exception described above |
| Tool arguments | A model omits required fields | One in-context repair, then whole-operation retry |
| Wire parsing | Tolerant drops look like missing knowledge | Invocation-scoped refs prevent cross-pass collisions; semantic normalization overrides remain under audit |
| Snapshot diagnostics | A library wrapper collapses a specific publication failure into `unclassified` | Traverse the complete cause chain for the bounded run code and emit the structured private trace to the compiler log |
| Edge projection | Separate loaders drift | Shared graph ledger; article paths use the same typed stores and canonical IDs |
| Cache evidence | A stale semantic verdict repeats | Full assignment/source inputs and run-bound Historian candidate sets in the review key |
| Audit | Aggregate parity hides semantic errors | Typed audits expose decisions, traces, claims, endpoints, and reader projections |

## Audit route

### Durable private decision trail

New calls and stage handoffs also write `.data/model-audit/` through the shared
transport/operation boundary, default on (`MODEL_AUDIT=0` disables capture).
This retains ordered wire requests before dispatch, raw responses, retries,
incremental tool/coverage events, cache origins, transformation snapshots and
publication mappings/outcomes. It has no semantic or publication authority;
capture failure is visible and fail-soft, never an extra model retry. Compiler
logs rotate on restart instead of replacing the previous run.

`pnpm audit:trail` exports private self-contained bundles, verifies available
evidence and explicit gaps, and reconstructs exact request bodies without a
model call or access to the original database/cache. See
[Private decision trail](./decision-trail.md) for commands, archive/backup
requirements, coverage, and the distinction between request reconstruction
and hermetic historical controller replay. Legacy missing traces remain
missing; no new archive proves extraction completeness or model correctness.

Use typed read-only commands:

1. `pnpm ingest:status`
2. `pnpm audit:coverage -- --chapter N`
3. `pnpm audit:resolutions -- --chapter N --suspects --tools`
4. `pnpm audit:db -- --chapter N --details`
5. `pnpm audit:db -- --chapter N --entity <slug> --details`
6. `pnpm audit:search -- --chapter N --query='<designation>'`
7. `pnpm audit:boundary -- --chapter N`
8. optional `pnpm audit:review -- --chapter N --tools`

`audit:db` reports relationship edges, related structured-detail edges, the
combined visible edge count, graph edges, parity, and the latest chapter
assignment decisions. The experimental semantic review is a diagnostic probe,
never publication or completeness authority.
For `--entity <slug> --details`, the report also includes the chapter-gated
reader summary/status/history, observations and structured facts with their
claim IDs, exact quotes and paragraph locations, and chapter updates with
claim links. These are the existing reader projection, not a second claim
selector or the complete private source archive; use the decision trail for
the latter. Without `--details`, the entity report stays compact.

Selected-entity details also expose `reviewedIdentityHistory` for the exact
stored entity selected by the visible slug, before reader identity
canonicalization. Its `rawEntityId` can differ from the page's topic ID; they
must not be substituted for each other. History is gated to the resolved
reader boundary and book. It preserves stored occurrence IDs, run/source
hashes, meanings, exposure references, and explicit nonidentity rows with
their original bindings and prior receipts. Each list displays at most 100
rows in deterministic chronological order; coverage reports truncation,
unavailable legacy history and source/receipt gaps. Invalid source links keep
their diagnostic IDs but withhold source-bearing prose. These checks are
mechanical provenance checks, not semantic support or identity verdicts.
Same-object and uncertain comparisons are not stored in the distinction
ledger; use `audit:resolutions --tools` and the private trail for those and
exact ordered requests. The one exception is a reviewed duplicate-prior pair
(batched windows arm), listed under `duplicates` with its origin binding check. Occurrence-to-claim lineage is explicitly unrecorded:
even clean, untruncated history is not a correction-ready impact inventory.
This view has no model call, publication, repair or reader authority.

`pnpm audit:jev` adds an independent, read-only TypeSafe Jev classifier through
AI Gateway. It observes chronological ledger/source packets, selected recorded
identity traces, and stored-versus-rendered prose; it has no pipeline or repair
authority. See [Jev audit workflow](./jev-audit.md) for controls, evidence
coverage, private artifacts, retries, and interpretation limits.

After a meaningful run, Hayden's visual reader pass is the semantic quality
gate. Trace symptom clusters to their earliest shared state before adding
another rule.
