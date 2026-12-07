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

With default-on `SOURCE_DROP_SITE_CHROME`, import drops site chrome, the
navigation a web export repeats after the story, before blocks are persisted
(`packages/ingest/src/epub/site-chrome.ts`). The criterion is mechanical:

1. A document's trailing list run is its last run of consecutive
   `list_item` blocks.
2. A text is chrome when it occurs in the trailing list runs of at least three
   documents and of more than half of all spine documents.
3. Each document drops the longest suffix of its trailing list run made only
   of chrome texts.

In the current EPUB this drops exactly the reader-site menu: "Read Comments"
and "Discord", 1,435 blocks each, in 1,422 chapters and 13 side stories. No
other block is dropped, and chapters contain no other list items. In 70
chapters and one side story, end-of-document notes follow the menu. In
Chapter 1355, a stray "Cover Image" caption follows it. Those blocks stay.

Removal is a filter. Kept blocks keep their parsed IDs, order and code
points, so a chapter can have an ID gap where the menu was. For example,
Chapter 2 now ends at `b76`, and a note after a menu keeps its own ID.
`documents.normalized_text` still holds every parsed block, because block code
points are coordinates in it. Import records each dropped block in the private
decision trail as `source_site_chrome`. `pnpm ingest:inspect` reports
`siteChromeBlocks` and `siteChromeTexts`. Author's notes and end-of-document
notes are paragraphs, not recurring list items, so they remain source.

Import upserts and never deletes. A database that already imported the menu
keeps those rows, so only a fresh database sees the change. `0` restores every
parsed block byte for byte.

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
publication confidence because reviewed candidates receive confidence 1.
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
With default-on `EXTRACT_SCOPED_ENTITY_CANDIDATE_REFS`, that scoping treats a
reference field that spells a candidate ID as an intra-packet reference only
when the ID belongs to an entity in the same packet, the only candidate IDs a
wire normalizer resolves a reference to. A registry ref that a model also
reused as an observation, relationship or detail `candidateId` therefore
stays the registry ref; before, it became a split-scoped ID that no registry
entry has, so every claim on that ref was lost. Exact string equality only:
without such a collision the output is unchanged. The flag joins the same
cache identity and provenance; `0` restores the fallback to every candidate
ID in the packet.
Extraction fails closed. Exhausted generated-output failures
stop the private chapter rather than substituting an empty pass. Blocking
timeouts receive the full initial-plus-three retry budget; valid empty model
outputs remain valid. Successful cached passes remain available for resume,
and the original error is retained as the phase error's cause. The legacy
empty-pass fallback (`EXTRACT_FAIL_CLOSED=0`) was removed in December 2026.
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
A one-block split cuts at a space between 30% and 70% of the block, else at
the UTF-16 midpoint. With default-on `EXTRACT_SPLIT_CODE_POINT_BOUNDARY`, a
midpoint cut that would fall inside a surrogate pair moves to the start of
that code point, so neither child request carries a lone surrogate. Every
other split is byte-identical. The flag joins the adaptive extraction cache
key and provenance; `0` restores the raw midpoint.
`normalizeWireOutput` also currently applies lexical name-kind and entity-kind
corrections; those semantic overrides are under audit, not model-emitted enums.

### 3. Per-referent identity proposal

One tool-using model call reviews one referent at a time. It receives exact
evidence, bounded adjacent story context, plausible earlier Chapter N
referents, and up to eight Chapter N−1 candidates returned by the Historian's
lexical/vector lookup. It may inspect prior facts and neighbors.

The vector lane of that lookup (`semanticPriorProbe`) is an exact scan. It
takes the 200 nearest chapter-visible, active, non-name documents, keeps each
entity's nearest one, and returns the nearest 32 entities. `search_documents`
has no vector index: no query ever planned the former HNSW index, and a plan
forced onto it returned 4 of 32 rows, because `hnsw.ef_search` (default 40)
bounds the candidates before the chapter and claim filters run. Migration
`20261206042142_drop_unused_embedding_hnsw` removed it. A future vector index
needs its own recall gate. Exact embedding ties are common, because identical
title and body text embeds identically (18% of run f's documents repeat
another's embedding). With default-on `RETRIEVAL_TOTAL_ORDER`, ties break by
earliest visible chapter, then document id, both at the 200-document cut and
for each entity's row. That is the order the reader's semantic lane already
used. Which tied documents the model sees then no longer depends on heap
order, which VACUUM, updates or a dump/restore can change. On run f's 850
recorded probes, 157 had a tie across the 200-document cut. The tiebreak
changed the vector lane's 32 entities in 2 probes (reversing it changed 6),
and changed no final candidate list. The flag is recorded in
publication provenance as `retrievalTotalOrder`. `0` restores the
distance-only order for A/B.

With the total order on, default-on `SEMANTIC_PROBE_RANK_FIRST` returns the
same rows from a cheaper statement. It ranks the eligible documents without
the claim-adjudication test, keeps the nearest 400 and tests only those. When
at least 200 of the 400 survive, or fewer than 400 are eligible, those are
provably the exact statement's 200 documents. Otherwise it runs the exact
statement. Without the correlated adjudication subquery Postgres can scan in
parallel, and each distance is computed once instead of twice. The scan
still reads every eligible document. The prefix computes distance as
`cosine_distance(...)`, the function behind `<=>`, because a vector index
can order `<=>` and return a short prefix that the certificate would accept.
`0` runs only the exact statement. The flag changes no row, so publication
provenance does not record it; the trail's configuration does when it is
set.

The two lexical name lanes (`priorNameLanes`) recall published,
chapter-visible names whose normalized designation equals the mention (the
exact-designation lane) or contains one of its useful tokens (the substring
lane). Each lane keeps the probe's first `candidateLimit` rows by earliest
visible chapter. A chapter publishes all of its names in one transaction, so
same-chapter names tie on that key. Without a tiebreak, the plan's row order
decides which tied names pass each limit, the order of tied cards (the card
sort is stable, so cards equal on its keys keep lane order), and an entity's
first matched designation. With default-on `RETRIEVAL_LEXICAL_TOTAL_ORDER`,
both lanes end in `entity_names.id`, the lanes' row identity. Earliest
chapter first stays the leading key because it is append-stable: a later
chapter's names sort after every name already visible. Replayed on run f's
850 recorded probes, the total order returns 776 of the recorded candidate
lists (the chapter-only statements return 844, as run f's own code does).
Each of the 74 differences is a same-chapter tie: 52 lists reorder cards
that are equal on the card sort's keys, 6 swap such a card at the eight-card
cut, and 31 show a same-chapter alias of the same entity as
`matchedDesignation` (a list can do more than one). With the names' and
documents' heaps reversed, the chapter-only statements change 41 lists and
the total order none. The flag is recorded in publication provenance as
`retrievalLexicalTotalOrder`, separately from `retrievalTotalOrder` so each
lane's A/B stays separable. `0` restores the chapter-only statements. The
lists become identity cards, so the change is model-facing: the standing
joint gate must pass with it before a closed loop trusts it default-on (see
[follow-ups](./follow-ups.md)).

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

One identity owner reviews every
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
`IDENTITY_NAMING_CHAPTER_PREFIX=1` (experimental, default off) changes only
the layout and the call order. The whole chapter source follows the constant
task prompt, packets drop their per-object `sourceBlocks` and keep the exact
evidence pointers, and every admission runs before every heading. Consecutive
requests then share one prefix that the runtime can reuse. Each heading still
receives only its own object's admissions. Not yet replay-validated.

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
The scoped transport option is not enabled for tool-committed reviewers, whose
readiness may still require further tool actions.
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

October experiments with other call, presentation and feedback contracts for
this owner (a judgment-delta compiler, a positive-support partition check, a
chapter-evidence identity sentence, row-coordinate feedback and shared
reviewed-history presentation) were not adopted. Their code was removed; the
[offline replay record](./identity-reconsideration-offline-replay.md) keeps
the measured results.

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
The former whole-chapter working-partition controller
(`IDENTITY_REVIEW_COMPARISONS=0`) and its resolver-draft degradation were
removed in December 2026; its workflow is recorded in the
[split experiment](./identity-review-split-experiment-2026-09-20.md#december-2026-working-partition-controller-removed).
Identity review always fails closed.

`IDENTITY_REVIEW_SHARED_PRIOR_HANDLES` (default on) gives each persistent prior
entity one chapter-wide `pN` handle. The comparison owner groups prior targets
by it, and batched windows show it to the model. This changes representation,
not candidate retrieval or semantic authority: each anchor remains limited to
its original candidate set, and receipts retain that set's original candidate
handle. `0` restores per-referent handles with separate hashed prior roots;
batched windows refuse that configuration. The review manifests in the cache
key and publication provenance distinguish these arms.

Materialization normalizes every reviewed group to one direct object root
before it emits objects or designations. Within each reviewed new-object
component, one specific kind refines `unknown`/`other`; conflicting specific
kinds remain `unknown`. Root direction therefore cannot alter object
classification. The final assignments are materialized before claims exist, so
there is no downstream merge cleanup or second identity authority.

#### Batched windows arm (`IDENTITY_BATCHED_WINDOWS`, experimental, default off)

`IDENTITY_BATCHED_WINDOWS=1` replaces the comparison owner's per-referent
conversations, and the per-referent resolver call in stage 3, with the v8
window design in
[identity-batched-windows-design-2026-12-02.md](./identity-batched-windows-design-2026-12-02.md).
It is the same identity owner, not a second authority. It requires the
comparison owner, fail-closed review and shared prior handles. Any other
combination throws at provenance setup instead of falling back.
`IDENTITY_BATCHED_WINDOWS_MODEL` selects the window model; it defaults to
`OLLAMA_EXTRACTION_MODEL`. An explicitly set provider/model id (containing `/`)
runs the windows through the Gateway transport; anything else, including an
inherited local model whose Ollama name contains `/`, runs through local Ollama.

The chapter's source blocks and referent inventory form one shared, cacheable
prefix. The referents are decided in windows of about 20, cut only between
source blocks. Each current window carries its own referents' retrieved and
exact-name prior cards and the historical distinctions among them, so a
request's size does not grow with the corpus. `IDENTITY_BATCHED_REQUEST`
selects the request shape. The default, `decided`, sends each window as one
user turn carrying a compact `decided` list (`[handle, meaning, same handles]`)
of the chapter's earlier decisions, so the prompt is bounded by the chapter
(run f, Chs 1–8 on inkling: largest Chapter 8 window about 33k prompt tokens,
no regression in the identity score). `full` restores the v8 conversation, in
which each accepted answer, comparison rows included, stays in the
conversation and the prompt grows within a chapter (run e reached 84–88k
prompt tokens by window 6 and exhausted a Chapter 8 output budget).
`compact` (experimental) also asks for `cmp` rows only for `same`/`uncertain`
candidates and `mustCompare` handles. The arm is part of the cache key and
provenance. Window handles are request-local (`r1..`, `p1..`)
and map one-to-one onto the review's `rN` and shared `pN` handles.

A window's `priorDistinctions` are the chapter's recorded distinctions
between two priors it shows (`windowDistinctionsFor`), in chapter order
(latest chapter first). The historian reads distinctions only within one
referent's candidate set of at most 8, so the list is bounded by the chapter,
at most 28 rows per referent, not by the corpus; a growing corpus only fills
that ceiling. `IDENTITY_WINDOW_DISTINCTION_CAP=1` (experimental, default off)
shows at most 128 rows. Over the cap it keeps, in order: namesake rows (both
priors exact-name priors of one referent decided in the window), rows whose
two priors were retrieved for one referent decided in the window, then the
rest, each group in chapter order, and renders the kept rows in chapter order.
At or below the cap the list is unchanged. No stored distinction is touched;
only what a window shows is selected. The flag enters the request arm
(`distinctionCap`), so it is part of the cache key, the trace and the
provenance only when `1`. Every recorded window of runs e, f and g,
Chapters 1–8 (at most 85 rows), rebuilds byte-identically with it on: 132 of
132 message hashes, and the wire bytes of all 88 f and g windows
(`prove-bytes.mjs` in the ignored
`.data/identity-batched-eval/distinction-cap-proof-20261206/`). Because no
recorded window reaches the cap, the selection itself has no model
validation yet (see the follow-up register).

The model writes every meaning, comparison verdict and new/unresolved choice.
Mechanical checks in `identity-batched-core.ts` (`windowIssues`) route these
violations back to the model as repair turns, never as decisions:

- coverage;
- unknown or later handles;
- one prior per entity;
- a `different` row inside one entity;
- a prior continued only through a referent that retrieved it;
- missing exact-string `mustCompare` rows.

`mustCompare` holds at most the 16 rows an answer can carry
(`IDENTITY_MUST_COMPARE_CAP`, default on). Past the cap it keeps the exact-name
priors and the nearest earlier identical-text mentions; below it the list is
unchanged. Uncapped (`0`), 17 earlier identical mentions that are not one
entity left no acceptable answer that did not join them. Run e's Chapters 1–8
reached 39 identical protagonist mentions in one chapter.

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
cache key and the publication provenance. `.replay-joint-gate.mjs` replays
per-referent resolver requests, which this arm does not make, so it does not
validate this arm. The arm's standing gate is `.replay-batched-gate.mjs` (see
"Batched joint gate" below); closed-loop scratch-database runs cover what it
does not.

Window replays rebuild requests from a frozen chapter
(`pnpm audit:identity-batched freeze`). The freezer loads each referent's
historical distinctions through the historian's own read (its candidates in
retrieval order, the N−1 boundary and N−1 identity components) and orders the
chapter list with the production `chapterDistinctions`. Freezes made before
December 6 queried entity pairs directly; their `priorDistinctions` differ in
order, orientation and component pairs, so their later-chapter requests do not
match production. `verify-requests --session UUID` rebuilds every recorded
window of the frozen runs with the production builder and checks each request
hash against the trail, with no model or database call (run f: 44 of 44
windows; run e: 44 of 44, with `--uncapped-must-compare` because both runs
predate the cap). `requestBatchedWindow` is the one-window production
controller that private replays call.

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

##### Heading-collision review (`IDENTITY_HEADING_COLLISION_REVIEW`, default on in the batched arm)

Runs inside the batched windows arm whenever `COMPONENT_KIND_REVIEW=0`, unless
the flag is `0`, which restores the former partition. An explicit `1` beside
the component-kind review is a configuration error
(`IDENTITY_HEADING_COLLISION_REQUIRES_KIND_REVIEW_OFF`). It became the default
after closed-loop run g (Chapters 1-8, against run f). Of its 9 joins, none
merged two distinct entities, and duplicate index titles at Chapter 8 fell
from 7 to 1. Router calls took about 1% of model time, including re-naming
the joined entities. After naming, `identity-heading-collision.ts` selects
pairs by exact heading equality (`identityText` normalization) and nothing
else:

- a new object whose heading equals the name of a prior one of its members
  retrieved;
- two objects of the chapter with equal headings, at least one of them new.

A pair the windows already marked `different` is not asked; it is listed as
`distinguished` in the trace. Every other pair of the chapter goes to the
window model in one request: the pairs, the window meanings of up to six
occurrences per side, the prior card, and the source blocks within three of
each shown occurrence. The heading that selected a pair is not shown. For each
pair the model describes what each side denotes, then answers `same`,
`different` or `uncertain`. The request, its schema and the verdict
application live in `identity-pair-judgment.ts`.

Only `same` adds a cmp row (marked with the heading-collision rationale, the
side's description as its meaning) to the accepted window decisions, and only
as the model's own direct judgment. Verdicts never chain:

- Each routed entity (side a) with `same` verdicts joins exactly one target:
  the one candidate it was judged the same as that does not itself join
  something else in the same request. A routed entity judged the same as two
  entities (`several_targets`), or whose target moves elsewhere without it
  being judged against where it goes (`target_moves`), joins nothing.
- The resulting group (target plus the routed entities joining it) is checked
  as a whole. One prior at most (`two_priors`), and no window `different` row
  and no pair-review `different` verdict inside it (`different`). On failure
  none of the group's verdicts apply.

Refused verdicts are reported as conflicts with these reasons; the outcome does
not depend on pair order. The window assembly then rebuilds the partition
and accepted comparisons, and only components whose members changed are named
again. The request, verdicts, joins, conflicts and reasons are an
`identity_heading_collision` tool-trace entry, written when the chapter
selected or distinguished any pair. The verdicts are cached under
`.data/identity-heading-collision-cache/`. With the review off nothing runs; the
identity-review module fingerprint still changes the review cache key.

The meaning-reference review (`IDENTITY_MEANING_REFERENCE_REVIEW`), a second
pair router selected by names inside window meanings, failed its dev battery
and was removed. Its record is in the project history (December 6) and on
`exp/meaning-router`; the last `phase3-scale-fixes` commit with the code is
`55e28f0`. Config refuses the flag set to anything but unset or `0`
(`REMOVED_FLAGS` in `packages/ingest/src/config.ts`), so a resumed run's env
cannot carry it silently.

##### Batched joint gate (`.replay-batched-gate.mjs`)

The standing gate for `IDENTITY_BATCHED_WINDOWS=1`. Run it before any run or
default change that depends on this arm's layered flags, and converge it
first. Its fixture holds frozen chapters, recorded outputs and labels from
closed-loop runs e, f and g (Chapters 1–8, inkling). That is copyrighted text
and private traces, so it lives in the ignored
`.data/replay-fixtures/batched-joint-gate/`, with its own README, provenance
and backups.

A unit is one production request, rebuilt by the checkout under test from
frozen inputs, with production's prompts, key order, schema, options and seed:

- **Window unit:** one identity window through `requestBatchedWindow`, with the
  frozen chapter input and production's recorded accepted answers of the
  earlier windows as history.
- **Collision unit:** one heading-collision request over the chapter's recorded
  window decisions and named components. There are three kinds:
  - production's own selection and verdict application (`routeIdentityPairs`,
    run g);
  - the pairs the selection set aside as `distinguished`, asked as a synthetic
    control request that production never sends;
  - frozen pair lists from the v2 replay of run e (e1efc74).

`live` sends each request to local Ollama and scores the model's decision. The
gate never passes by comparing against recorded requests.

The configuration is `IDENTITY_BATCHED_WINDOWS=1`, `COMPONENT_KIND_REVIEW=0`
and `OLLAMA_EXTRACTION_MODEL` = `--model` (default
`inkling-2-mini:26b-a5b-nvfp4`), plus `--env`. Every other flag stays at its
code default. Shell `IDENTITY_*` and `COMPONENT_KIND_*` variables are
dropped. A Gateway transport, or a flag the configuration does not define
(the schema would drop it, so the arm would silently be the default), is
refused.

Commands, from `packages/ingest` (`G=../../.replay-batched-gate.mjs`):

- `node --import tsx $G prepare` rebuilds the fixture's recorded state from
  the private trail.
- `node --import tsx $G dry [--env K=V,...] [--model M]` checks, per unit:
  - fidelity;
  - whether the configuration changes the bytes against the default;
  - label leaks;
  - the recorded outcomes;
  - the measured cost.

  A fidelity `NO` or a label leak exits non-zero.
- `live --set dev --runs 3 --out NAME` sends the requests. It runs only under
  the GPU job runner (`GPU_LOCK_HELD=1`) and resumes the same `--out`. A
  `--env` run also runs the default on the same units unless `--no-baseline`
  is given.

`prepare` and `dry` make no model or database call.

**Fidelity.** For each unit, the run's own recorded configuration
(`runs.json`) must rebuild the bytes production recorded:

- `ok`: the wire bytes are equal.
- `known`: the request hash is equal, and the wire differs only by a declared
  code constant (run e Chapters 1–7: `num_predict` 8192 to 16384).
- `synthetic`: a control request production never sent.
- `NO`: drift. Do not trust the unit until it is explained.

At `371de54`:

- run e windows: 7 `ok`, 37 `known`;
- run f windows: 44 of 44 `ok`;
- run g windows: 44 of 44 `ok`;
- run g's heading-collision selection: equal in 8 of 8 chapters, with
  byte-equal wire in all 6 chapters that sent a request.

**Recorded requests are labels, not answers.** The current default sends
bytes no production run sent in 30 of 49 window units (27 run e, 3 run f).
Each difference is a named code change: the `decided` request shape
(59c25b3), the `mustCompare` cap (9d7a0f6) and the output ceiling (050da0e).
A private proof rewrites each recorded wire body with those three changes,
written independently of the builder. The result is byte-equal to the current
default in 30 of 30 units. For these units, production's recorded output
answered a different request. It remains the label source, and the verdict is
the live answer.

**Scoring.**

- A unit runs at least 3 times; fewer is refused. A target passes only when
  every run passes.
- Scoring is at entity level:
  - **Window target:** the union-find of production's accepted earlier
    decisions and the answer's `same` rows. The target passes through any
    handle of its entity (`expectAny`, `mustNot`, `dk`).
  - **Collision target:** the partition after production's verdict
    application. `apart` also requires the model's own verdict on the pair not
    to be `same`.
- Roles:
  - **Control:** a recorded correct outcome that must hold.
  - **Failure:** a recorded wrong outcome that should flip. It is reported,
    not required.
  - **Diagnostic:** recorded only.
- The gate passes when no control breaks (apart from those marked
  `knownFailing`) and no attempt errors.
- The first request of every attempt must equal the `dry`-built bytes. Repair
  turns and transport retries follow as production sends them.
- Every call records the model name, the Ollama version and the exact weights
  digest from `/api/tags`. A changed digest refuses the rest of the run.
- Case IDs, notes and roles never enter a request, and `dry` checks every
  built body for them.
- Repeats are consecutive, so repeats 2 and 3 reuse the warm prefix.

**Sets.** Dev chapters are 3, 4, 6, 8, 10, 12, 14, 16, 17, 19 and 20. Tune
on dev only. Held-out chapters are 1, 2, 5, 7, 9, 11, 13, 15 and 18. They run
only with `--set heldout --confirm-heldout`, for a configuration frozen on
dev, and are reported separately.

| Set | Units (window + collision) | Failure | Control | Diagnostic |
| --- | --- | ---: | ---: | ---: |
| dev | 39 (27 + 12) | 20 | 54 | 7 |
| held-out | 33 (22 + 11) | 5 | 45 (1 knownFailing) | 19 |

**Cost.** For the default configuration at 3 runs, on AC power:

| Set | Fitted from recorded calls | Upper bound (3 × recorded wall time) |
| --- | --- | --- |
| dev | 140–165 GPU-minutes | 239 |
| held-out | 110–125 GPU-minutes | 133 |

A `--env` arm with a baseline doubles this. The fit uses about 970 prompt and
65 output tokens per second. It scales run e's full-arm windows by their
smaller current request.

**Not covered.** Each of these needs its own gate or a closed-loop run:

- Item continuity and the item resolver's five-field contract. The private
  item-continuity cases belong to `.replay-joint-gate.mjs`, which does not
  replay this arm, and the batched fixture holds no item-continuity case.
- Potion/formula/Sequence conflation, and the component-kind potion scope.
  This arm runs with `COMPONENT_KIND_REVIEW=0`.
- Chapter 21 rank scope, and every chapter past 8. No batched run is frozen
  there, although the set lists name them.
- The per-referent resolver cases of `.replay-joint-gate.mjs` and the
  Chapter 7 v14 controls. The batched design's Phase 2 asks for them to be
  re-expressed as windows; that is not done.
- Naming and heading choice, and the naming controls. Collision units take
  the recorded naming headings as given.
- Window card fields (B8). No target fixture exists.
- Cascades. A unit replays one request on production's recorded earlier
  answers, so a configuration that changes an earlier window (and so the
  later history, `mustCompare` or collision selection) is not modelled.
- The `priorDuplicates` output, kind review, materialization, claims,
  publication and the reader projection.
- Models other than inkling. `--model` runs, but the labels and the v8 prompt
  are validated only on inkling.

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
`claim_adjudications` ledger (`entity_kind`). A terminal model failure stops
before materialization; timeouts also receive three whole retries. Succeeded
components replay from the island's byte-keyed per-component cache on resume.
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
scenes (the persona-adoption contract in the relationships and recall tasks). They have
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

Component review is the sole claim owner. For observations and structured
details, the source tool repeats the existing bound-subject card beside the
exact quote; the request explicitly includes appositive names/titles in what
must be supported. These are the same frozen registry values, not inferred
owners. Relationship requests and tools do not change. The existing source
cache includes this payload. There is no later fragment-only verifier, repair
loop or lexical veto.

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

Reviewing a component in one schema-constrained `think:false` call with its
source supplied in the request (`COMPONENT_REVIEW_SINGLE_CALL`, `1` and the
shared-prefix `chapter` layout) was not adopted and removed. On run e Ch 6 it
took 24 and 16 minutes against 50 recorded, but both layouts accepted claims
filed under the wrong owner: no reasoning turn checks ownership. The
component-review prefix agent that reused the `chapter` layout was not adopted
either (project history, December 6). The last `phase3-scale-fixes` commit
with the code is `d583ef9`; config refuses the flag set to anything but unset
or `0` (`REMOVED_FLAGS`).

Reviewing all relationships of one ordered endpoint pair as one edge component
(`COMPONENT_REVIEW_EDGE_GROUPS`) was rejected on the December 5 inkling replay
and removed. Its record is in the project history (queue 7); the last
`phase3-scale-fixes` commit with the code is `55e28f0`. Config refuses the
flag set to anything but unset or `0` (`REMOVED_FLAGS`).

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
Same-text candidates that survive this key are not collapsed, because they
differ in a field the reviewer sees. In run f's dev chapters (3, 4, 6 and 8),
none of the 233 remaining same-text candidates in one review was byte-identical.
They differ in epistemic status, claim kind or detail fields, and the reviewer
accepts the variant whose field fits. In 35 groups the only published variant
came from recall or gleaning after the primary variant was rejected. See the
[December 6 entry](./project-history.md#december-6-same-text-candidates-inside-one-review-no-collapse).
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

`IDENTITY_SOURCE_SETS` (default on, storage only) writes each distinct
complete-source list of the chapter once, to `reviewed_identity_source_sets`.
Occurrence rows hold its address: the SHA-256 of the stored jsonb's canonical
text, computed by Postgres and enforced by a CHECK. Under the batched windows
arm, every occurrence of a chapter carries the whole chapter's block list, so
the per-row copies were about 95% of the table. Readers
(`reviewedIdentityOccurrenceColumns` in `identity-context-data.ts`, used by
the context loader, the distinction loader and the database inspector) take
the shared list when the row holds a hash and the row's own copy otherwise.
They return the same keys, key order and jsonb bytes for both forms, so the
`inspect_prior_target` results (the reconsideration tool shows the
distinction rows whole) are unchanged. `0` writes the per-row copies again.
The schema allows exactly one form per list. The migration's two backfill
statements convert only rows that still hold a copy, so re-running them
converts `0`-written rows. Reverting the code below this change needs the
copies restored first: `update knowledge.reviewed_identity_occurrences o set
shown_complete_current_sources = s.sources, shown_sources_hash = null,
inspected_complete_current_sources = i.sources, inspected_sources_hash = null
from knowledge.reviewed_identity_source_sets s,
knowledge.reviewed_identity_source_sets i where s.book_id = o.book_id and
s.sources_hash = o.shown_sources_hash and i.book_id = o.book_id and
i.sources_hash = o.inspected_sources_hash`. Revised distinction rows keep
their own `judgmentContext` copy. Cleared copies stay on disk as dead TOAST
until VACUUM; see the
[December 6 entry](./project-history.md#december-6-content-addressed-identity-source-lists-agentsource-sets).

Reviewed claims proceed to publication without another semantic judgment,
wording rewrite, or confidence clamp. The normal source/evidence/provenance
checks, rejection/deferral handling and fail-closed model retry policy apply.
Historical audit records and cached rejected work remain intact.

The legacy post-review grounding gate (the former
`COMPONENT_REVIEW_OWNS_GROUNDING=0` rollback with its capitalized-phrase
selector, batched verifier/repair, `CLAIM_GROUNDING_*` switches and
changed-wording re-review) was removed in December 2026. Its measured record
stays in [pipeline remediation](./pipeline-remediation.md#changed-wording-returns-to-its-owner).

### 9. Reader projections

Reader components join only through active, published, confirmed identity
edges visible at the requested chapter. Equal names or kinds do not establish
identity. The shared projection also supplies historian search/neighbor cards,
fact lookup and editorial page inputs. No entity, name, or claim is deleted by
this policy. Genuine duplicates without an identity edge remain separate until
semantically reviewed. The legacy lexical name union
(`READER_LEDGER_IDENTITY_ONLY=0`, `READER_NAME_UNION`, the `nameUnion` page
option), which was not spoiler-safe, was removed in December 2026; see the
[reader identity authority record](./reader-identity-authority-2026-09-21.md).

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

A persona joins its bearer's page (Hayden's policy, December 6 2026), so when
a joined component has a `person`-kind member with a visible primary name that
could head a page on its own (reviewed, or not a descriptor), the names of
`identity`-kind members (personas, code names) leave the heading pool and stay
on the page as secondary names. The page then takes the bearer's entity ID,
kind and URL. A persona whose bearer has no such name yet can still head. The
kind is the chapter-visible kind the model assigned. Switching the flag changes
those pages' entity IDs, so their digests and their neighbours' digests are
regenerated on next view. `READER_PERSONA_HEADING=0` restores the plain
hierarchy.

Names from runs whose stored model configuration has
`identityReviewObjectNaming=true` keep the owner's name kind at publication.
The shared reader selector recognizes this provenance through the name's
extraction run and does not lexically downgrade its primary names.
Legacy/missing-provenance rows retain the former read-side preference for
non-descriptor primary names, with the previous fallback; existing corpus rows are not rewritten.
No new column, migration, mutable canonical-name flag, or name-based union is
introduced. Search keeps the independently admitted names on their entity IDs.

All other aliases, titles/personas, translations, and provisional headings
remain searchable.

Reader search, and the ask agent's search tool, fuse a full-text lane and a
semantic lane (`searchReaderFullTextLane`, and `searchReaderSemanticEntityLane`
or `searchReaderSemanticLane`). Both are exact scans over chapter-gated
documents in a total order: text rank then latest chapter, or cosine distance
then earliest chapter, and finally document id. Tied embeddings therefore
never leave a lane's cut to heap order. The historian's vector probe uses the
same tiebreak, and there is no vector index (see
[Stage 3](#3-per-referent-identity-proposal)).

Each lane's cut is the candidate limit: four times the result limit, at most
200 (60 for the search page, 32 for the ask agent's `search_guide`). With
default-on `READER_SEARCH_ENTITY_CANDIDATES` the cut counts entities: the
statement keeps each entity's first document in the lane's order, then the
first 60 (or 32) entities by that document, so the database returns a bounded
list however many documents match. The fusion then adds at most one rank per
lane to an entity. Until December 6, 2026 the cut counted documents, and an
entity with many matching documents filled it: on run g, at Chapter 6, 614
documents matched one heading, all of the first 60 belonged to one entity,
and its namesake's only document ranked 295th, so search showed one page. The
fusion also summed every document an entity had within the cut, which could
outweigh a partial name match. A document without an entity is no longer
returned; the fusion always skipped it. This changes what the ask agent's
`search_guide` returns. `0` restores the document cut, its statement byte for
byte, and the summed fusion. A read-only crawl of a run-g clone with both
search flags on returned every listed page for its own heading (745 of 745,
formerly 738). With both flags at `0`, all 745 result lists matched the
former crawl. That crawl is lexical only. A semantic search now reads up to
60 articles (32 for the ask agent), where the document cut reached a median
of 14 entities (8). The cost is measured under
[Reader ranking and index visibility](./follow-ups.md#reader-ranking-and-index-visibility).

The semantic lane's exact statement sorts every eligible document. Default-on
`READER_SEMANTIC_PREFIX` first keeps the nearest twice-the-limit documents in
that order with a bounded top-N sort, tests claim status on those only, and
returns them when it can prove they are the exact statement's rows: at least
`limit` of them are active, or fewer than twice the limit are eligible.
Otherwise the exact statement runs. The proof is the comment on
`prefixedReaderSemanticLane`. The prefix computes the distance with
`cosine_distance`, the function behind `<=>`, so no vector index can supply
its order: an approximate index scan would return a short prefix that the
certificate would accept. `0` runs only the exact statement, which is
unchanged. The entity lane does the same with entities: its prefix is 16
times the limit, and it is proved when the active documents in it hold
`limit` entities or the prefix is every eligible document
(`prefixedReaderSemanticEntityLane`). One entity's documents can fill a
smaller prefix: on run g at Chapter 8, with 150 stored embeddings as queries,
reaching 60 entities took 348 nearest documents at the median, 609 at p90 and
675 at most. Its exact statement tests the claim status of every eligible
document before it keeps each entity's first.

The two edge stores are relationship observations and structured details with
a related endpoint. `getVisibleReaderEdgeLedger` combines them for the full
graph and graph audit (earliest 1,500 rows, for display).
`getVisibleReaderEdgeEndpointCounts` counts the same edges per endpoint pair
with no row cap; index importance reads only that count, and article
visibility reads it with the content count below.
Article/focused connections read the same endpoint families and group by
canonical entity ID. Equal display names never merge
homonyms, and generated article prose never creates an edge.

The index does not list a page with no article content. For each listed page
with no connection, `getReaderPagesWithContent` checks the chapter-gated,
published, active rows the article renders: an own observation or structured
detail, a relationship or structured connection, a snapshot summary, key point
or chapter update, a linked image, and an article Context row. Aliases alone
and the empty digest ("No information is recorded…") are not content, so these
pages show a heading, the Quick facts panel, and possibly aliases or an empty
digest. The Context check uses the same `contextMentionPredicate` as
`getEntityPage`, on the heading and reader-visible aliases. The count is a
fixed seven statements however many pages it checks: one per content source
and the alias read, then one batched Context check for the pages still empty.
Search skips it, because search drops only `suppress`. A page with no content
is classified `hide`: it stays linkable, and it is listed again at the first
boundary where it has anything to show. Search shows a page only with a result
line: its summary, else the first row it lists among its own facts, then its
typed connections, then Context (`readerSearchPage`). With default-on
`READER_SEARCH_CONNECTION_LINE`, its structured connections are among those
rows. Until December 6, 2026 they were not, so a listed page whose only
record was a structured detail another topic owns had no line and was missing
from search: on run g, searching one listed page's exact heading (a
university department) returned only the page that owns the detail, at
Chapters 3–8. `0` restores the former lines. A page whose only content is a
linked image still has no line
(a snapshot always has a summary). The count only lowers
`article` to `hide`; it never returns a suppressed page to search, and it
judges nothing about the entity, which keeps its names, occurrences and claims.
Run f, Chapter 8: 13 of 189 index articles (Rome, Elvish, Jotun1) had no
content and are no longer listed (run e: 15 of 192).
`READER_HIDE_EMPTY_PAGES=0` lists them again.

How the reader evaluates these reads, not what they select (`agent/reader-perf`,
December 2026; every rendered byte was unchanged on run f, Chapters 4 and 8):

- **Context patterns.** `contextMentionPatterns` joins a page's names into at
  most 16 alternations, each of up to 32 escaped names between the same token
  boundaries (`readerTextMentionPatterns`). A text matches an alternation
  exactly when it matches one of its names, so the rows are the same.
  Postgres caches only 32 compiled expressions per connection. With one
  expression per name, a page with more names recompiled each one on every
  row.
- **Trigram index.** Published `reader_text` on observations and structured
  details has a trigram GIN index (`pg_trgm`). The Context checks probe it
  instead of testing every claim.
- **Search result lines.** Search reads each candidate's heading, names and
  summary in a fixed number of statements (`loadReaderSearchPages`). It
  calls `getEntityPage` only for a page with no summary, whose line comes
  from a fact, typed connection or Context row, or whose two latest
  snapshots tie on their order key.
- **Exact semantic lane.** The semantic lane still ranks by exact distance.
  The approximate HNSW index was dropped on December 6. The exact statement's
  materialized scan, and the prefix's function-form distance
  (`READER_SEMANTIC_PREFIX`), keep any later vector index out of the plan.
- **Adjudication lookup.** The claim-status check finds the latest
  adjudication through an index that ends in its `id` tie-breaker.
- **Duplicate facts.** With `READER_FACT_DEDUPE_MECHANICAL=0`, the article's
  duplicate-fact filter compares a fact only with kept facts that share a
  token any duplicate must share. It keeps the same facts as the pairwise
  loop. The default filter (below) compares a fact only with kept facts of
  its own source block.
- **Article steps for many pages** (`agent/snapshot-recovery-gate`).
  `getEntityPage`'s head (slug, identity component, canonical heading,
  presented topic) is `resolveReaderPageIdentities` and
  `presentReaderPageHeads` (page-heads.ts). Search result lines and the
  snapshot boundary call the same two functions for many slugs at once.
  `loadReaderPageClaimMaterial` reads the rows a page turns into claims
  (aliases, own facts, relationships, Context) with the page's own
  statement builders and mappers, in a fixed number of statements per
  batch. Both read in consecutive batches (`readerBatchLimits`: 5,000 slugs,
  or 1,000 pages with at most 8,000 identity members), because Postgres
  accepts at most 65,535 bind parameters in one statement. One unbatched
  statement would reach that limit at about 22,000 pages or 33,000 slugs.
  Every result is per slug or per page, so the batch does not change it; a
  relationship between pages of two batches is read by both. The identity
  index groups designations and its first identity row by component once,
  instead of scanning every designation per component. When the
  article's 24-row Context cut falls inside a tie on its ORDER BY, the
  database's order would decide which rows the page keeps, so the material
  withholds them (`contextCutTied`). `getEntityPageSummary` returns a page's
  summary and key points from its head and snapshot steps only. Every page
  was byte-identical before and after, on runs f and g, Chapters 1–8.

**Snapshot boundary candidates.** Each boundary's
`collectSnapshotBoundaryInputs` (snapshots.ts) considers the entities its
chapter's claims touch or name. It also considers every entity with no
published snapshot, because an earlier boundary may have failed to publish
one (zero-snapshot recovery). About half of all entities never get a
snapshot, so that set grows every chapter. The boundary selects a page's
claim ids with `boundaryClaimIds`: its ownable claims at this chapter, or,
for a recovery candidate with none, its latest ownable claims. Default-on
`SNAPSHOT_OWNABLE_GATE` reads every candidate's head and claim material in
one batch. It builds the full page only when `pageMaySelectBoundaryClaims`
allows a selection: that function asks the same ownability question of
every claim before deduplication, which only removes claims. A skipped page
is therefore one whose full build selects nothing, in any row order. Two
inputs whose order would decide always go to the full build: a Context cut
inside a tie, and an identity edge written as meta prose (its rendering
picks among equally long aliases by order). A skipped page receives the
same stale-projection retractions. The previous chapter's summary comes
from `getEntityPageSummary` instead of a full page. On clones of runs f and
g, rewound so each boundary saw its own candidates (Chapters 1–8, 2,648
candidates), every candidate's outcome, the inputs and the retractions were
identical with the gate on and off. Page builds fell from
1,295 and 1,353 to 267 and 275. The pass at Chapter 8 fell from 7.1–8.7 s to
2.4–2.5 s. The gate's batched reads take about 0.1 s of that; the rest
builds the pages that publish. The batched reads still visit every
recovery candidate, about 0.35 ms each at Chapter 8 against 26–30 ms per
full build. This term therefore still grows with the corpus, at about an
eightieth of its former cost per candidate.
The boundary logs one `snapshot_candidates` line: candidates, recovery
candidates, pages skipped and built, inputs and the pass's milliseconds.
Its `gatedRetractions` lists each retraction that the gate decided without
a page build, with the page's entity and the retracted claim. The skipped
candidates themselves are not listed, because that list grows with the
recovery set. `collectSnapshotBoundaryInputs` only reads, so a clone in the
boundary's state reproduces them (see the follow-up register).
`0` restores a full `getEntityPage` per candidate and for the previous page.
The compiler fingerprints hash snapshots.ts, so re-running an already-built
boundary republishes from the editorial cache instead of skipping.

A page with no own observation or structured detail is known only through
claims other topics own. Extraction gives a fact to its grammatical subject,
and component review rejects attaching it to a mere participant, so a place,
god or organization that the text names in passing usually has no fact of its
own. Its reviewed typed connections (relationships except identity edges, and
structured details, from either side) are then its record:
`READER_CONNECTION_RECORD` (default on) lists them in the chapter timeline,
newest chapter first, each in its stored wording with its own citation, and
merges claims with exactly the same text in one chapter into one item. It
reads only rows `getEntityPage` already loads, so it adds no statement. Code
writes no lead: the lead is the summary, else an own fact, else the most
relevant typed connection (earliest among equals), else none. The former
fallback lead was a code-written sentence, "This topic is known through its
connection to X", where X was the subject of the first Context row. Context is
a name-string match, so a page called "Lord" named "Lord Ye". Context rows keep
their own section. A connection's wording centres its own subject ("Audrey
knows about the Machinery Hivemind"). Because it names that subject, it reads
true on either endpoint's page, but a structured detail's text need not name
the page, and its citation then carries the link. Pages with own facts keep
their record. Run f, Chapter 8: all 83 listed pages without own facts changed
and no other listed page did. 36 gained a timeline (61 items) and a lead taken
from a connection, and 47 known only through Context lost the template lead.
`READER_CONNECTION_RECORD=0` restores the former lead and the empty record.

**Duplicate facts in an article** (`buildReaderArticle`, src/lib/article.ts).
A page's own facts are read in story order, and a fact that restates a kept
fact is left out of the article's sections and of its fact record. The fact
record is the timeline only for a page with no snapshot chapter updates.
With default-on `READER_FACT_DEDUPE_MECHANICAL`, one fact restates another
only when:

- their normalized wording is equal (letters and digits in order;
  `normalizedFactWording`), wherever each is cited; or
- their evidence spans overlap in one source block
  (`readerEvidenceSpanFields`) and the wording rule also holds.

The wording rule is the former whole filter: 72% of the shorter fact's
words, less eight ignored words, occur in the other
(`substantiallyDuplicatesFact`). It applied to any two facts on a page, so a
sentence in another paragraph or chapter hid a different fact that shared
its common words. On run g at Chapter 8 it dropped 442 of 1,458 own facts.
89 of those had no shared evidence (75 in another paragraph or chapter, 14
on another span of the same paragraph), and on reading, 58 of the 89 were
different facts: steps two to four of a ritual behind step one, a second
interview behind the first, an age behind "had just turned". Whether two
sentences about different evidence state one fact is a language judgment,
so code no longer makes it. Overlapping evidence alone is not used either:
it would newly drop 60 facts, because one sentence often yields several
facts (where a thing is, and what it looks like). The same rule curates a
section's facts and the Context rows. A lead taken from an own fact is
compared as that fact. A summary lead is prose without a span and keeps the
wording rule ([follow-up](./follow-ups.md#reader-wording-rule-residue-found-december-7)).

Runs g and f, Chapter 8: kept own facts rose from 1,016 to 1,076 and from
956 to 998. 62 and 47 of the facts dropped without shared evidence return;
each of the others collapses into a kept fact with overlapping evidence or
equal wording. The rendered change is small, because every page whose kept
facts changed takes its timeline from snapshot chapter updates: 26 and 32
pages differ, with a net four and six more section facts and 17 and 21 more
Context rows. The claims a page is eligible to show are unchanged: the
statements gained three selected columns and no condition. `0` restores the
former filter exactly (every article and timeline was identical to the
previous code on both runs).

Current prose producers supply no occurrence-to-entity bindings, so prose
renders unchanged as plain text. Neither a lexical hyperlink nor
current-heading substitution is authorized by a designation string match.
Explicit typed connections keep their links. The legacy lexical linker
(`READER_BOUND_MENTIONS_ONLY=0`, with its `READER_CANONICAL_MENTIONS`
substitution) was removed in December 2026. This corrects Fors's rendered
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
inventory normalization overrides and lexical reader behavior described above and in the Jev findings; they must not be
mistaken for validated examples of that intended boundary.

Every structured call receives the exact final JSON Schema in the system prompt
and through the model transport's structured-format field. Trusted code parses
the same schema. The shared structured-output protocol has an explicit version
in every semantic model cache key, so changing this boundary cannot silently
reuse artifacts generated under an older contract. Ordinary calls return their
typed payload directly. Packet-specific closed sets such as opaque claim
references are encoded as enums in that visible schema, not introduced only as
a post-generation custom rejection. The
comparison owner returns its bounded substantive decisions in the final
response; its readiness checks source inspection and comparison coverage.

The shared decoder (`parseStructuredContent`) may restore a dropped envelope
from a root array of envelope fragments. With default-on
`STRUCTURED_REJECT_REPEATED_FRAGMENTS`, a fragment that repeats an earlier
fragment's item byte for byte is treated as a repeated answer, not a
fragment: the root is refused as `OLLAMA_STRUCTURED_SCHEMA_INVALID` and
enters the existing in-context repair and whole-operation retry path instead
of being concatenated with every item duplicated. The decoder joins newline-
or comma-separated complete values into that array with an exact `JSON.parse`
of each, before any jsonrepair rewrite (jsonrepair's string heuristics could
merge two copies into one corrupted object). Every other decoded answer is
unchanged. `STRUCTURED_REJECT_REPEATED_FRAGMENTS=0` restores concatenation.

With default-on `STRUCTURED_REJECT_MULTIPLE_VALUES`, any other answer text
that holds two or more complete top-level answers never reaches jsonrepair.
This covers copies separated only by spaces, copies in separate fences, and
prose between copies. An answer here is a span that parses exactly and is an
object or an array holding an object, counted in the whole answer text. Scalar
arrays (a `[1]` citation in prose) and the elements of one malformed root
array do not count, so a single fixable answer decodes exactly as with the
flag at `0`. Known limit: a stray unescaped quote can close a malformed object
early and expose two later object members; that answer is refused and
repaired, not merged. Such a text is refused as
`OLLAMA_STRUCTURED_JSON_INVALID`, the code an undecodable answer already
gets. Code only detects the values; it never picks one or joins them.
Every path repairs that code as it does `OLLAMA_STRUCTURED_SCHEMA_INVALID`,
and retries it wherever that code is retried (the reader's ask agent has one
repair turn and no whole-operation retry); only one repair text differs:

- **`structuredChat`.** Its in-context repair turn uses the generic "return
  only one JSON object" text. A caller's `repairFeedback` maps only its own
  validation errors, so it declines this code. Whole-operation retries
  follow, because both codes are retryable. Caller `isRetryable` predicates
  (extraction budget policy, focused operations, identity review) defer to
  `isRetryableModelFailure`.
- **Agent final answer.** The answer gets the agent's one repair turn. A
  content-final agent's repair names the code (`Validation error:
  OLLAMA_STRUCTURED_JSON_INVALID`); a schema failure would also list schema
  issues. Identity comparison and reconsideration also parse each assistant
  turn in `onTrace`; there the refusal is retryable, so the proposal is
  cleared, as for any unparsed turn.
- **Vision.** `visionStructuredChat` maps every parse failure to
  `OLLAMA_VISION_STRUCTURED_OUTPUT_INVALID` already.

Before the flag, plain-string copies were already refused: space-separated
copies as `JSON_INVALID`, fenced or prose-separated copies as
`SCHEMA_INVALID`. A string ending in an unclosed bracket (`"/["` before `]`)
let jsonrepair accept one schema-valid object with a corrupted extra item.
`STRUCTURED_REJECT_MULTIPLE_VALUES=0` restores jsonrepair for these texts.

A format-enforcing Ollama runtime emits one value. In the recorded trail to
December 6, all 18 multi-value answers came from runtimes that do not enforce
the format: Gateway Luna, with or without `response_format`, and gemma4 MLX,
including formatted extraction calls. All 18 were refused before and after the
flag, and 2 changed code from `SCHEMA_INVALID` to `JSON_INVALID`.

**Decoder flags in cache keys.** The stage caches (`lib/cache.ts`) store the
decoded answer, so the decoder arm is part of their identity.
`cachedJsonArtifact` appends every `STRUCTURED_REJECT_*` flag set to `0` to
the key's `structuredOutputProtocolVersion`, for example
`prompt-grounded-json-schema-v1+STRUCTURED_REJECT_MULTIPLE_VALUES=0`. With
every flag at its default nothing is appended, so default-arm keys and
existing entries are unchanged. An A/B of a decoder flag can share one cache
directory: neither arm is answered from the other's entries. The fold sits in
`lib/cache.ts` rather than at the call sites because the stage modules'
sources are hashed into their cache keys, and `packages/llm/src/index.ts` into
identity review's. Editing them would make those caches cold.

- **Model-call memo.** Needs nothing. It stores response bytes and parses them
  again under the current arm on every use. An answer the current arm refuses
  goes to repair, which is a different request.
- **Jev shadow cache.** Unchanged. Its key has no protocol version, and Jev
  does not use this decoder.
- **Recaps and digests.** Database rows, not keyed on any model setting (by
  policy), so A/B arms on separate databases never share them.
- **A new decoder flag** goes in `@lotm/llm/structured-decoder`.
  `structured-decoder.test.ts` fails if `index.ts` reads a
  `STRUCTURED_REJECT_*` flag that the list does not name.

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
Component review at `COMPONENT_REVIEW_THINK=low` caps its tool-enabled
working turns at 6,144 output tokens instead of 12,288
(`COMPONENT_REVIEW_TURN_BUDGET=0` restores 12,288; other think levels keep
12,288 because they were not measured; schema-constrained turns, including the
recovery turn, keep 12,288). Measured over 2,433 inkling think:low working
turns in 14 sessions: legitimate turns peak at 3,049 tokens (p99 1,955). All 14
turns that reached 12,288 were exact periodic loops in the thinking channel
(period 166–931 characters) that began within the first 13% of the output;
run e lost 17.9 minutes to five of them. The recovery request excludes the
stopped turn, so it is byte-identical under either ceiling (unit-tested); the
cap changes only how long a loop runs, roughly halving its cost. A turn that
would have ended legitimately between 6,144 and 12,288 tokens would instead
take the recovery path; none was observed.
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
resets tool coverage and per-referent identity state. Ollama retries use a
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
Identity, component and component-kind review always fail closed, with
three whole-operation timeout retries, and a failed review is never cached.
The `SEMANTIC_REVIEW_FAIL_CLOSED=0` accept-all and keep-kind fallbacks were
deleted in December 2026; the variable is now ignored, and its constant
`failClosed` cache-key field and `semanticReviewFailClosed` provenance key
are gone.

The non-authoritative per-referent resolver's exhausted
retryable failure degrades that single referent to an unresolved draft the
authoritative review still adjudicates, so one referent cannot wedge the corpus.
Extraction also fails closed.
Other transport callers retain the shared shorter timeout cap. These are not
proof of successful semantic inspection.
Identical-call suppression applies to every agent tool call. (Its per-tool
opt-out existed only for the removed working-partition identity actions.)
Structured agent calls request a named 131,072-token context window, and that
contract participates in semantic cache keys. Focused comparisons bound each
response, but repeat earlier chapter objects and explicit distinction history
across calls; total context is not linear in chapter size. A smaller maximum
request must not be reported as lower total token cost without measurement.

## Model-call memo (staged rollout)

`@lotm/llm/memo` keys every model request on its exact bytes: SHA-256 over the
endpoint, the runtime identity and the unchanged UTF-8 body. The body already
holds every model-facing input: prompts, schema, tool definitions, the whole
history including earlier tool results, sampling options and the seed. The
runtime identity is:

- **Ollama:** the server version (`/api/version`), the weights digest of the
  requested tag (`/api/tags`), the listening server's executable, and the
  output-affecting server settings `OLLAMA_CONTEXT_LENGTH`,
  `OLLAMA_FLASH_ATTENTION`, `OLLAMA_KV_CACHE_TYPE`, `OLLAMA_NEW_ENGINE` and
  `OLLAMA_NUM_PARALLEL`. Both endpoints read metadata only; neither loads a
  model.
- **Settings:** `ollama serve` reads its settings only from its environment,
  and the API does not expose them. For a local base URL, the probe finds the
  process listening on the port (`lsof`) and reads its executable and
  environment from the process table (`ps -E` on macOS, `/proc` on Linux).
  Both the Ollama app (which turns its own settings store into that
  environment) and the Homebrew launch agent are covered this way. That
  environment counts only when the listener's executable is named `ollama`. An
  SSH tunnel or a socat/Docker proxy on the port is recorded as
  `ignoredListener`, and its environment is ignored. For a server this machine
  cannot observe, `OLLAMA_RUNTIME_SETTINGS=KEY=VALUE,...` declares them. A
  declaration that contradicts an observed server is recorded as
  `declaredMismatch`, and the observed environment wins. Otherwise the settings
  are `unknown`: requests are keyed and recorded, but `MODEL_CALL_MEMO=1`
  never serves them.
- **Gateway:** the provider. The model and reasoning effort are in the body.
  Gateway cannot pin upstream weights.

Each chapter scope reads the runtime afresh, once per base URL (about 0.1 s).
The chapter's first requests share that probe and wait for it, for at most 3
seconds; later requests in the chapter never wait. A failed probe is
remembered for the chapter, and requests go live without the memo; it is
retried in the background after 60 seconds. A transport failure means the
server may have restarted. It starts a background re-probe, and requests go
live without the memo until the re-probe lands. A reading that started before
the latest transport failure is discarded and taken again, so a probe of the
old server cannot win, and only one probe runs at a time. A restart between
chapters is therefore always seen. A restart in the middle of a chapter is
seen only if a request fails across it; otherwise the chapter keeps its
identity until it ends. A transport failure outside any chapter scope (for
example, reader editorial) needs no re-probe, because the next chapter reads
the runtime anyway. To change server settings during a chapter, set
`MODEL_CALL_MEMO=0` or a new `MODEL_CALL_MEMO_RUNTIME_SALT`. When the identity
cannot be read, the request goes live and nothing is stored.

| `MODEL_CALL_MEMO` | Behavior |
|---|---|
| unset or `shadow` | Default during the staged rollout. Computes keys, builds the store, and records would-hit/miss and whether the live answer matched. Every request still reaches the model. |
| `1` | Serves a hit recorded by an earlier process in the same lineage. |
| `0` | Off. Requests, results and the trail are exactly as before. |

**Staged rollout.** The project rule is default-on with `0` restoring the
previous behavior. This memo departs from it on purpose: serving a recorded
answer changes what a resumed controller sees, so the default stays `shadow`
until the GPU A/A kill test below passes. Then the default becomes `1`, and `0`
restores live calls.

**Scope.** Only `ingestChapterRange` opens a memo scope, one per chapter.
Replay batteries, the joint gate, audits, Jev and every other process never
open one, so they always reach the model. The namespace is one run lineage,
`lineage-<hash>` over the database host and port, database name, `pg_database`
OID and book row ID. The OID changes on drop/recreate, on a template clone, and
when a dump is restored into a new database; a rebuild's import re-mints the
book row. A restore in place (`pg_restore --clean` into the same database)
keeps both, so the namespace and its answers carry over. A/B arms must
therefore use separate databases, or a new `MODEL_CALL_MEMO_RUNTIME_SALT` per
arm. Credentials are never part of the namespace. Slot counters belong to one
chapter scope: its k-th identical request maps to slot k. A scope never
receives an answer it recorded itself, so an uninterrupted run is unchanged.
Any later scope for the same chapter re-walks the recorded sequence: normally
a resumed process, but also a second run of that chapter in the same process.
A deliberate re-run of a chapter in the same database also counts as a resume:
set `MODEL_CALL_MEMO=0` or a new `MODEL_CALL_MEMO_RUNTIME_SALT` to sample the
model again. Cross-lineage reuse is explicit and read-only:
`MODEL_CALL_MEMO_INHERIT=ns1,ns2`. Keep it opt-in. Rebuilds re-mint row UUIDs
that requests carry, and experiments must sample the model.

**Validity.** A response is stored as an answer only when its outermost
whole-operation attempt succeeds: a `retryTransientModelOperation` attempt or
a whole `structuredAgentChat` conversation. Non-200 responses, incomplete
captures, controller rejections (schema repair, length recovery, an empty
post-tool reply, invalid tool arguments) and every response inside a failed
attempt are failure lines, never served. A repair turn is a different request
with its own key. A request outside any attempt is never stored. Retry policy
is unchanged: a served response passes the same parsing and validation, and a
whole-operation retry after it is the next slot (live unless the killed
process also reached that slot).

**Chapter failure.** Answers commit at the end of each attempt, before the
chapter publishes. They stay usable after a kill (no code runs) and after a
chapter failure that is a model transport failure: a timeout, a dropped
connection, or an HTTP status that waiting can change (408, 429, 5xx). Those
are the interruptions a resume exists for. Any other chapter failure appends
an invalidation barrier to the chapter's scope and every other scope the
process sent requests in: exhausted schema, budget or empty-reply retries, an
assembly or publication invariant, or a database error. The barrier is written
even when the failed chapter keyed no request, so answers an earlier process
recorded for it are barred too. Every answer above the barrier is unusable, and
answers that settle after it are not stored. A supervisor relaunch therefore
samples the model again, as before the memo, rather than replaying into the
same deterministic failure. A kill leaves no barrier, so `supervise.mjs` gives
every relaunch after a stuck attempt (a stall, or a crash without progress) a
new `MODEL_CALL_MEMO_RUNTIME_SALT` and keeps it for later relaunches in that
session. The relaunch then samples the stuck chapter again instead of replaying
into the same hang. `MODEL_CALL_MEMO=0` remains the escape hatch.

**Storage.** The index is append-only JSON lines per namespace and chapter,
`.data/model-call-memo/<namespace>/chapter-NNNN.jsonl` (fsynced; a torn last
line is ignored). An accepted call costs about 320 bytes there, about 160 KB
per chapter at about 500 calls. Response bytes live in the decision trail's
content-addressed blob store, so they cost nothing extra when `MODEL_AUDIT` is
on. They are written even when `MODEL_AUDIT=0`. All storage goes through the
`ModelCallMemoStore` interface; its `readResponse`/`writeResponse` use
`readAuditBlob`/`writeAuditBlob`. `readAuditBlob` reads through
`readTrailBlob`, so an answer whose blob a trail seal packed is still served.
A blob that is missing or no longer hashes to its address is a miss. Back the
index up with `.data/model-audit/`; pruning must keep memo-referenced blobs. A response the memo served is marked `memo.served` in
the trail. `scripts/model-spend-ledger.mjs` counts it as
`memoServedResponses`, never as spend or tokens, and the training inventory
excludes it as `memoServedRequests`: it is a copy of the original sample.

**Old caches.** The stage caches (`lib/cache.ts`) are unchanged and still
answer first. In shadow mode, their hits are recorded as `old_cache_hit`, and
requests made under an old-cache miss carry its `oldCacheKey`. Deleting them
waits on adoption; see [follow-ups](./follow-ups.md#model-call-memo-adoption).
This change edits `packages/llm/src/index.ts`. That file is covered by the
identity-review `comparisonTransportFingerprint` and the model-configuration
provenance, so those caches are cold once after it lands. No request changes.

**GPU A/A kill test (not yet run).** Clone a checkpoint database at Chapter
N−1 twice. Arm U runs Chapter N uninterrupted with `MODEL_CALL_MEMO=1`. Arm K
runs Chapter N, is killed with `kill -9` during identity review, then resumed
with `MODEL_CALL_MEMO=1`. Kill and resume it again during component review.
Pass when every request that the killed process completed and accepted, and
that the resume re-sends, is a `memoHit` line with no GPU call. The resume's
live calls must equal the calls not completed before the kill. On a runtime
shown deterministic for these requests, K and U must publish the same output
hashes. Otherwise K's first divergence from U must follow a live post-kill
call, never a memo hit. Check AC power first, and record the runtime identity
records. An optional arm R clones again with `MODEL_CALL_MEMO_INHERIT` set to
K's namespace, and should replay with zero live calls up to the first
request that carries a re-minted row ID.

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
| Not counted | Cache hits, because no request is made, and transport failures, which return no counts; a warm re-run therefore undercounts what the corpus cost. A served model-call memo hit emits a `model_usage` line with zero tokens and `memoHit: true`; the run totals exclude it and `pnpm audit:usage` counts it as `memoHits`. Its `model_call_start` activity line remains |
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
ladder. The whole projection is recomputed every time (the homonym weights
from one grouped count per entity and chapter, gated to each designation's
chapter in code), but only rows whose slug differs are written: stale rows
are deleted and missing rows inserted in one transaction, so the table ends
as a wholesale delete+reinsert would leave it. The stage log reports
`rowsDeleted` and `rowsInserted`. The same implementation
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

The interactive ask agent replays prior turns of a stored chat as history.
`READER_ASK_HISTORY_GATED` defaults on. A reader can move their progress back,
and a turn stored above the reader's current chapter holds what that later
scope could see. Such turns never feed, seed or resume a new answer: they are
excluded from history and cited sources, their model-written follow-up chips
render disabled, and an unanswered question asked at a later chapter is not
auto-resumed (`/api/ask` answers 409). One shared gate (`gatedAskInputs`,
src/lib/chats.ts) serves the route and the chat page. By design the stored
transcript still shows every turn, later ones included: it is a record of what
the reader already saw, not a capability. `0` restores the ungated behavior.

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
| During proposal/review | `C=N-1` | Mark stale run failed; reuse only fully validated artifacts. With `MODEL_CALL_MEMO=1`, accepted answers recorded in the same lineage are re-walked without model calls after a kill or a model transport failure; any other chapter failure invalidates them, so the relaunch samples again |
| During publication | `C=N-1` or complete `C=N` | Transaction rollback or projection completion |
| After ledger, before projections | `C=N`, `R=N-1` | Finish projections before N+1 |
| After reader activation | `C=N`, `R=N` | Start N+1 |

The writer lock prevents overlapping compilers. It is a session-level advisory
lock on one dedicated connection (`compiler-lock.ts`), so it needs a direct
session, not a transaction-mode pooler. Every session one compiler opens for
the lock carries one `application_name`, `lotm-writer-lock:<OS pid>:<random>`,
unique to that compiler (each lock call draws its own). The compiler tells
its own holders from another writer's by that name in `pg_stat_activity`,
never by server process id: a server restart reuses those. If that session
drops during a run, the compiler:

1. Logs `{"stage":"compiler_lock","state":"session_lost"}` and sends nothing
   more to the dropped connection.
2. Tries the lock again at once on a new connection, with a try-lock that
   never waits. If it gets it, it logs `"state":"relocked"` and goes on.
3. If a session without this compiler's name holds it, writes a
   `"state":"relock_failed"` line (`"reason":"held_by_another_session"` and
   the holder's `pid`) and `COMPILER_WRITER_LOCK_LOST` on stderr, and exits 1
   at once, sending nothing more to the database. Only ending the process
   also stops work already under way, and a run may stop at any point: each
   is a restart boundary in the table above, as for a kill.
4. Otherwise it keeps trying, with no deadline, while the lock is held only
   by this compiler's own sessions (`held_by_lost_session`: the lost one, or
   an attempt it abandoned after the server granted it the lock, that the
   server has not ended yet; no one else can take it) or the database cannot
   be reached (`database_unreachable`: the rest of the run fails on its own
   if that lasts). Waits double from half a second to 30 seconds. It logs
   `"state":"relock_waiting"` with the reason when the reason changes and at
   least every 5 minutes, not on every attempt. Step 3 applies to every
   attempt. An attempt still unsettled after 10 seconds is abandoned and
   counts as unreachable. This is shorter than the pool's own 30-second
   bound on connections that are closed unanswered (see database outages
   below).

Trying stops when the command's work finishes, after at most the attempt
under way; a loss after that is only logged. The final unlock has the same
10-second limit. If it fails, a `"state":"unlock_failed"` line records the
error, the command's own result or error stands, and every lock connection
is still ended: a session that hangs cannot keep a finished command running.
A waiting `pnpm ingest:images` is granted the lock as soon as the
server releases it, so a drop while one waits stops the run and lets the
images command go ahead.

The lost session can outlive its client by hours. The local Supabase Postgres
(17.6) runs with `tcp_keepalives_idle` 7200, `tcp_keepalives_interval` 75 and
`tcp_keepalives_count` 9 (all defaults; `SHOW`, December 6). So it first
probes a silent connection after 2 hours and gives it up about 11 minutes
later. Its peer is Docker's port forwarder, not the host, so the forwarder may
answer the probes for as long as it keeps its own side open. Until then the
run keeps going, and the lost session keeps other compilers out.

The remaining window is from the server ending the lost session until the
compiler locks again. In it nothing keeps a second compiler out, and this
compiler's writes go on: those already sent, any it sends before it notices
the loss, and any it sends between attempts. Because waits grow to 30 seconds,
the lock can be free for up to 30 seconds after a long-held lost session
ends, and for as long as this compiler cannot reach the database. A closed
socket is noticed at once. A silent drop is noticed only if the endpoint stops
answering (the pool's check under database outages below). TCP keep-alive
probes, which postgres.js starts after 60 idle seconds, reach only the
forwarder, which answers them itself. A second compiler
that starts and ends inside the window goes unseen. One still holding the lock
is found at the next attempt, and this compiler stops; statements it had
already sent complete or roll back as after a kill. Publication still checks
its cursor inside its transaction (`INGEST_PUBLICATION_BOUNDARY_RACE`), so two
compilers cannot both publish one chapter. Keep-alive cannot prevent the drop
itself: a hibernating host sends nothing.

A database outage stops the run with an error, at one of the boundaries in
the table above, instead of leaving it waiting, with one exception (a
connection the forwarder alone has lost, below). Every pipeline connection
comes from `createDatabase` (`packages/db/src/client.ts`), which bounds the
three waits that postgres.js 3.4.9 leaves open:

- **Connecting.** A refused connection fails at once. One that is accepted
  and never answered fails at `connect_timeout` (30 s). One that is accepted
  and closed before any answer fails after 30 seconds of such closes, with
  `DATABASE_CONNECT_UNANSWERED`. OrbStack's forwarder does this while Postgres
  is not listening in a running container (as it starts or stops). postgres.js
  reconnected such a query in a loop, about 600 times a second, and each close
  cancelled its timeout. A shorter window, such as a restart, is waited
  through as before.
- **A query whose endpoint stops answering.** An example is a paused or wedged
  Docker VM. TCP keep-alive cannot see it through the forwarder. When a
  connection has received nothing for 60 seconds, its pool opens a new
  connection to the endpoint and sends Postgres's 8-byte SSL request, which
  the server answers before any login. If no answer comes within 30 seconds,
  the silent connections are ended and their queries fail with
  `DATABASE_ENDPOINT_UNRESPONSIVE`. That is 1.5 to 2.5 minutes after the last
  byte received. A long statement or a lock wait on an endpoint that still
  answers goes on. So does the writer lock's idle session, which costs one
  such check a minute.
- **`end()`.** It waits at most 30 seconds, then destroys every connection
  still open. postgres.js's timed-out `end()` only half-closes them, and one
  whose peer never closes its side kept a finished process alive. Without
  this bound, postgres.js's `end()` never settled once a connection had
  closed under a query. Every stage ends its pool in `finally`, so a database
  restart during any query left the process running forever on the writer
  lock's idle session, with the error never reported.

Nothing is retried: the failing statement's error ends the operation, as a
database invariant failure does. A transaction that fails before its `COMMIT`
is sent commits nothing. A chapter records `INGEST_CHAPTER_FAILED:<code>` when
that failure write reaches the database, and the command exits 1 either way.
Relaunch when the database answers.

A transaction whose connection the server or forwarder closes mid-flight (a
container stop, kill or restart) stops the same way: it rejects with
`CONNECTION_CLOSED`. The server rolls back what was not committed, but a
transaction whose connection closes after its `COMMIT` was sent may have
committed, and the error cannot tell which (see the run-row rule below).
postgres.js 3.4.9 is patched for this (`patches/postgres@3.4.9.patch`;
upstream fixed it only in 4.x): once the connection has closed, the transaction sends nothing
more, its rollback included. Unpatched, the rollback was written to the
closed socket and threw from a timer, ending the process before the chapter
recorded its failure. And a statement the callback sent after the pool had
reconnected that connection ran outside the transaction and was committed.

A connection the forwarder alone has lost, while the endpoint still answers,
is not detected, and a query on it waits until that connection closes. This
is the one unbounded wait. It was not observed: OrbStack closed the client's
side on every stop, kill and restart.

PID files are operator state;
database cursors and run rows are durable truth. A publication transaction can
commit and still raise on the client (for example, a dropped connection before
the commit acknowledgement). Chapter, image-backfill and snapshot failure
writes therefore update a run only while it is still `running`, so a committed
`succeeded` run is never relabelled `failed`; the reader and identity cards
select succeeded runs.

## GPU job runner

`scripts/gpu-jobs.mjs` runs GPU jobs (replays, batteries, timed experiments, and
optionally a resumable ingest) one at a time, using only tools built into macOS:
launchd, `lockf`, `caffeinate`, `nice` and `pmset`. Usage:
`pnpm gpu-jobs add [--replace] [--force] [--no-preflight] <manifest.json> | list | status | lint [<id>...] | bump <id> <priority> | cancel <id> | run [--drain]`.

- **Job directory.** Jobs live in `.data/gpu-jobs/{queued,running,done,failed}/<id>.json`
  in the main checkout. It is private and Git-ignored, and worktrees share it.
  Each job's log and markers are in `logs/`.
  - A manifest has an `id`, an integer `priority`, an absolute `cwd`, a `command`
    array and an `env` map.
  - Optional fields: `requiresCommit` (`{repo, sha}`), `after` (job ids),
    `idempotent`, `estimateMinutes`, `nice` (default 10), `note`, `preflight` and
    `stall`.
  - `add` copies the manifest. Editing the source file afterwards changes nothing.
  - `add --replace` re-queues an id whose job failed or was cancelled. It moves the
    old record to `failed-archive/<id>.<UTC timestamp>.json` and notes the move in
    the new record and the job log. It refuses an id that is queued, running or done.
- **Lint.** `add` checks, without running anything:
  - the `requiresCommit` repo exists and is at the sha;
  - `cwd` (and the preflight's `cwd`) exists;
  - a cwd inside a worktree of this repository has `.env.local` at the worktree's top;
  - `command[0]` (and the preflight's) is executable on the job's PATH. That is the
    manifest's `env.PATH`, or else the PATH the last runner recorded in
    `runner.path`.

  On a problem, `add` refuses; `--force` queues anyway and records why.
  `lint [<id>...]` re-checks queued jobs read-only and exits 1 on any problem.
- **Preflight.** `preflight` is `{command, cwd?, env?, timeoutMinutes?, staleHours?}`.
  It is a dry check that must exit 0 **without the GPU**.
  - It runs outside the GPU lock, in its own process group, at `nice` 10. It is
    killed at `timeoutMinutes` (default 10, at most 1440; `add` refuses more, even
    with `--force`, and `lint` reports it).
  - Its environment starts from the process that runs it: at `add`, the caller's
    shell; before a launch, the runner's. Only PATH comes from the runner (its
    recorded `runner.path`, else the caller's). Then come the job's `env`, then
    the preflight's `env`, `GPU_JOB_ID` and `GPU_JOB_PREFLIGHT=1`, but never
    `GPU_LOCK_HELD`. Harness lock-held variables in the job's `env` therefore
    apply, so pass `--no-wait` there too.
  - Credentials are stripped before the preflight's own `env` is applied: every
    variable named `*_API_KEY`, `*_TOKEN` or `*_SECRET` (any case), and every
    `AI_GATEWAY_*`, whether from the shell, the runner or the job's `env`. A
    Gateway job's key therefore never reaches its preflight. Naming one in the
    preflight's own `env` is the explicit opt-in. Stripping covers the
    environment only: a command that loads `.env.local` (the ingest config does)
    refills unset variables from that file, and the provider selector
    (`LLM_CHAT_PROVIDER`) is not stripped. Keep the dead-port convention below.
  - `cwd` defaults to the job's. A missing `cwd` fails the preflight as
    `cwd missing (<path>)`, without starting it.
  - SIGINT, SIGTERM or SIGHUP while a preflight runs kills its process group, and
    the process exits 130, 143 or 129.
  - The runner cannot enforce "no model calls". By convention, set
    `"OLLAMA_BASE_URL": "http://127.0.0.1:9"` (a dead port) in the preflight's `env`.
  - `add` runs it first and refuses on failure, printing the output's tail. Output
    goes to `logs/<id>.preflight.log`. `--no-preflight` skips this, with a note in
    the record; the runner then runs it before launch.
  - Just before launch, the runner runs it again if it last passed more than
    `staleHours` ago, and always if it never passed (`--no-preflight`). The default
    is `GPU_JOBS_PREFLIGHT_STALE_HOURS`, or 6; `0` means before every launch.
    Worktrees, databases and env change while a job waits. A pass the runner
    records belongs to that queued record: a job queued again with `add --replace`
    starts from its own `add` result.
  - A failure moves the job to `failed/` with reason `preflight: …`. It is not a
    GPU attempt: `attempt` and `restarts` are unchanged and nothing was claimed.
    Dependents are skipped, and the runner moves on.
  - Manifests without `preflight` behave as before.
- **Order.** Higher priority runs first, ties first in, first out. A job runs only
  after every job in its `after` list is done. `bump` reorders a queued job; a
  waiting dependent does not raise its dependency's priority.
- **Gate.** Before each start, while holding nothing, the runner checks four
  things. If any fails, it waits and checks again every 30 s:
  1. The Mac is on AC power (`pmset -g ps`). Timed jobs never start on battery.
  2. No live pid is listed in `.data/gpu-jobs/external-busy` (one pid or pid-file
     path per line).
  3. No `.data/ingest.pid` or `.data/closed-loop-runs/*/pid` names a live ingest.
     This is the replay harnesses' own test.
  4. The shared GPU lock is free. It is `.data/gpu-jobs/gpu.lock` unless
     `GPU_JOBS_LOCK` names another file; harnesses that take their own lock must
     use the same file.

  Pid files written before the last boot are ignored.
- **Run.** The runner starts
  `lockf -k -t 0 <shared gpu.lock> caffeinate -i nice -n 10 <command>` in its own
  process group, writing output to `logs/<id>.log`.
  - The record stores the start and end times, exit code, power source at start
    and end, HEAD and the number of dirty paths.
  - Jobs see `GPU_JOB_ID` and `GPU_LOCK_HELD=1`.
  - `nice` only lowers CPU-side client priority. For wall-clock comparisons under
    CPU contention, set `"nice": 0`.
- **Failure.**
  - A non-zero exit, a `requiresCommit` mismatch or a failed stale preflight moves
    the job to `failed/`.
  - Jobs that list it in `after` are moved to `failed/` as skipped. Independent
    jobs still run.
  - `cancel` fails a queued job, or sends SIGTERM to a running job's process group.
  - A job that stops making progress without exiting is reported as stalled (below).
    `estimateMinutes` only feeds `list`.
- **Stall.** The runner polls a running job every 30 s. A poll shows progress if
  the job's log grew, or if the job's process group or the local model server spent
  CPU of at least 1% of the time since the last poll. A job waiting on a model call
  is idle itself, so the model server's CPU is the only sign of that call's progress.
  No progress for the whole stall window is a stall.
  - The model server is any process whose `ps` command line matches
    `GPU_JOBS_MODEL_PROCESS`, a regular expression; the default matches
    `ollama runner` and `ollama serve`. Tests point it at a fake.
  - The window is the manifest's `stall.minutes`, else `GPU_JOBS_STALL_MINUTES`,
    else 120 minutes. `stall.action` is `warn` (the default) or `kill`.
  - A stall writes `<id> stalled: no log output, job CPU or model-server CPU for
    <N> min; …` to the runner's log, where watchers grep for `stalled`. It also
    adds a note and `stalledSince` to the running record, and `status` and `list`
    show it. `status` shows how long each running job's log has been quiet.
    Progress after a warning clears `stalledSince` and adds a note.
  - `kill` cancels the job the way `cancel` does: a cancel marker, then SIGTERM to
    its process group. The job fails with the stall as its reason and is never
    requeued, even if it is `idempotent`. Anything left in the group a poll later
    gets SIGKILL.
  - Polls more than four intervals plus a minute apart (the Mac slept, or the
    runner was stopped) do not add quiet time. A job adopted from an earlier runner
    is watched from adoption.
  - Why 120 minutes. On December 6, 21 job logs and 7 closed-loop ingest logs were
    measured. Working jobs left their logs quiet for up to about 62 minutes (harnesses
    that print once per run or chapter), and one model call took up to 14 minutes.
    Where it could be checked, the model server stayed busy: in the 6 job runs the
    private model-audit archive covers, no stretch without a local model call in
    flight exceeded 1.6 minutes, and in the ingest logs none exceeded 0.2 minutes.
    The other job runs have no model-call record to check. A job waiting on
    a model call used 0.08% of a core and `ollama serve` at most 0.2%; a generating
    `ollama runner` used 4.7% to 61%. So the window is about twice the longest quiet
    log even if the model server were missed.
  - Not seen: CPU the job causes elsewhere, such as Postgres or a remote (Gateway)
    model. A job that waits only on those, printing nothing for the whole window,
    is reported. A job that spins on CPU is not a stall. Another client keeping the
    model server busy hides a stalled job.
- **No deadlock by construction.** The runner never holds the lock; it waits only
  before a job's `lockf` exists.
  - A harness that takes the lock itself would wait forever behind its own job.
    Set its lock-held variable in `env`, for example `REPLAY_LOCK_HELD=1`,
    `PERSONA_JOIN_LOCK_HELD=1` or `CR_SHAPE_LOCKED=1`, and pass `--no-wait` where
    the harness has it.
  - If the runner sees a same-lock `lockf` inside the job in two consecutive
    polls, it fails the job as `self-deadlock`.
- **Crash and reboot.** At startup and after every job, the runner settles each
  `running/` job whose processes are gone:
  - It has an exit marker: the job goes to `done/` or `failed/` with its real code.
    A job survives a runner restart and is adopted.
  - It never acquired the lock: the job goes back to `queued/`.
  - It was interrupted and declares `idempotent: true`: the job goes back to
    `queued/` with a "restarted" note, at most three times.
  - Anything else goes to `failed/` with the reason.

  `scripts/gpu-jobs.plist.example` is a launchd user agent that starts `run` at
  login (`RunAtLoad`, `KeepAlive` on crash). It is not installed; its header shows
  how. With FileVault, nothing resumes after a reboot until someone logs in.

It replaces these practices:
- pid-chained scratchpad queue scripts, which start early when a pid file is
  missing and are lost on reboot;
- editing a queue script to reorder work, and the rule never to edit a running
  queue script;
- harness loops that wait for earlier GPU work while holding the lock;
- `pmset -g batt` lines that only log battery power;
- `| tail` as a job's only record;
- the manual relaunch after a reboot.

`supervise.mjs` still supervises an ingest run.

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
| Model-call memo | A recorded answer reaches the wrong process, a rejected one is replayed, or a relaunch replays into the same failure | Exact-bytes key with a per-chapter runtime identity from the listening Ollama process; never served under unknown settings; lineage namespace, chapter scope and per-scope slots; only accepted responses stored; non-transport chapter failures invalidate; stuck relaunches get a new salt; replays and audits open no scope; default `shadow`, `0` off |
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

Sealing is the last step of each chapter. After `complete` writes a chapter's
state line, after `baseline` projects reader slugs, and after a published
`ingest` range, the process packs its own session's loose records of chapters
up to N into per-chapter packs when `TRAIL_PACK=1` (opt-in; unset or `0` keeps
loose files).
It verifies every object by SHA-256 through a fresh reader before removing
loose files, and logs one `{"stage":"trail_pack",…}` line. It removes the loose
copy of a blob only while no loose file of any session references it, so every
loose session stays readable by tools at older commits; it removes session
files before blobs and, after a one-second pause, writes back any removed blob
that a writer referenced meanwhile. The seal is awaited, so the next chapter
starts after it, but it has no retry and no corpus authority. A failure prints
`MODEL_AUDIT_PACK_FAILED` and leaves the chapter committed and the trail
readable. The seal shares one archive-wide lock with the CLI's pack, unpack,
recompress and reindex; it never waits for it. While the lock is held it prints
`MODEL_AUDIT_PACK_SKIPPED: TRAIL_PACK_BUSY`. While the loose-reference index is
still being built (30 s of indexing per seal; `pnpm audit:trail -- --index`
builds it ahead of a run) it prints `MODEL_AUDIT_PACK_SKIPPED:
TRAIL_INDEX_INCOMPLETE` and keeps the indexing progress. Either way the next
chapter's seal covers the skipped chapters. A restart starts a new session.
The previous one stays loose until `pnpm audit:trail -- --pack SESSION` seals
it, which happens only after its writer process has exited. Every trail
reader goes through `openTrailStore`, so loose and packed objects read
identically. See
[sealed packs](./decision-trail.md#sealed-packs).

Use typed read-only commands:

1. `pnpm ingest:status`
2. `pnpm audit:coverage -- --chapter N`
3. `pnpm audit:resolutions -- --chapter N --suspects --tools`
4. `pnpm audit:db -- --chapter N --details`
5. `pnpm audit:db -- --chapter N --entity <slug> --details`
6. `pnpm audit:db -- --chapter N --claims [--status S1,S2] [--entity <slug>]`
7. `pnpm audit:trail -- --proposals --session ID --chapter N`
8. `pnpm audit:search -- --chapter N --query='<designation>'`
9. `pnpm audit:boundary -- --chapter N`
10. optional `pnpm audit:review -- --chapter N --tools`
11. `pnpm audit:spoilers -- --template <run database> --chapters 1:N`
    (see [Spoiler differential](#spoiler-differential))

`audit:db` reports relationship edges, related structured-detail edges, the
combined visible edge count, graph edges, parity, and the latest chapter
assignment decisions. The experimental semantic review is a diagnostic probe,
never publication or completeness authority.
Under the batched identity arm (`IDENTITY_BATCHED_WINDOWS`) the resolver rows
are placeholders: every referent reads `unresolved / resolver_unavailable`
with no model tool calls, so the legacy counts of `audit:resolutions` say
nothing about identity. Each such chapter therefore also carries
`batchedIdentity`, read from the stored window trace: per referent its window,
window and review handles, designation text, the model-written meaning, the
decision (`same` with its target and entity, `new`, `unresolved`), every
comparison row with its target and verdict (window rows and heading-collision
rows are marked apart), and the retrieved prior cards it was shown but wrote no
row for. Its summary counts three mechanical routing flags, which `--suspects`
uses to select referents: decided `new` with zero comparison rows; decided
`new` with a meaning that contains a page heading from before the chapter as an
exact, case-sensitive substring; and a `different` row against an entity the
referent was joined to. `referentsWithoutWindowComparison` counts zero-row
window answers under any decision. These are equality and counting only: they
route a look and are not identity verdicts. `coverage` states when page
headings or the prior-handle-to-entity binding could not be established rather
than reporting zero. Earlier referents the window saw in the chapter prefix are
not stored per referent, so "shown but not compared" lists prior cards only.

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
On a run database created before migration 40
(`reviewed_identity_source_sets`), history reads the per-row source lists and
names each absent table or column as "not present in this schema"; an absent
occurrence or distinction table reports the whole history that way.
`audit:identity-batched freeze` instead stops before writing with
`BATCHED_FREEZE_SCHEMA_PREDATES_SOURCE_SETS`: its frozen requests depend on the
current context query, so use a checkout from before that migration.

`--claims` lists every stored observation, relationship and structured-detail
claim visible from Chapter N, plus each component-review decision
(`semantic_validation` audit payload) of the latest extraction run and of each
run whose claims are listed. Every decision is one row named by its run
(`extractionRunId`), and joins only its own run's claims, so a later blocked
run's decisions never repeat an earlier run's claims; `coverage.reviewRuns`
lists each run with its state. Each row carries the
owner's reader slug and name, predicate, status (`published`, `retracted`,
`superseded` from the latest adjudication; `accepted`/`rejected` for review
decisions without a joined claim), decision, rationale and source block ID. The
database stores no candidate-to-claim lineage, so a claim joins a decision only
when exactly one accepted candidate and one claim of that run share the block,
evidence-quote hash and claim kind; otherwise both rows stay separate and
list the other IDs on that evidence. `--entity` matches the page slug, or a
review card's designation for review-only rows (a text match, not an identity
verdict). Exact quotes and source text are omitted.

`audit:trail -- --proposals` reads one chapter of one recorded session (a
unique UUID prefix is accepted): the entity inventory and recall passes,
referent and coverage gaps with their dispositions, and every proposed claim
with its owner ref, resolved through the recorded component-review registry
and, when that registry aligns with the request registry, its packet handle
(`current:N`). Evidence quotes are replaced by SHA-256 hashes. It makes no model
call and reads no database.

`pnpm audit:jev` adds an independent, read-only TypeSafe Jev classifier through
AI Gateway. It observes chronological ledger/source packets, selected recorded
identity traces, and stored-versus-rendered prose; it has no pipeline or repair
authority. See [Jev audit workflow](./jev-audit.md) for controls, evidence
coverage, private artifacts, retries, and interpretation limits.

After a meaningful run, Hayden's visual reader pass is the semantic quality
gate. Trace symptom clusters to their earliest shared state before adding
another rule.

### Spoiler differential

`pnpm audit:spoilers -- --template <run database> --chapters 1:8 [--out DIR]`
checks that what a reader at Chapter N sees does not depend on later
chapters. For each N it computes every covered surface twice: on the full
corpus, and on the corpus truncated to chapters ≤ N. It reports each probe key
whose content differs. Run it with the `READER_*` flags of the configuration
under test; the report records them. It makes no model call and has no
ingestion, publication, repair or reader authority.

- **Database.** The command clones the template with `CREATE DATABASE ...
  TEMPLATE` and works only on the clone. It drops the clone in a finally
  block, and on SIGINT or SIGTERM.
  - The template must have no open sessions.
  - It refuses the live `postgres` and template databases by the shared
    guard's name rule (`liveDatabaseNameRefusal`), and a non-local endpoint.
  - The endpoint comes from `DATABASE_URL`, then `.env.local`, as for the
    other commands. It is never printed.
  - Each arm is one transaction that is always rolled back.
  - A process killed outright can leave a `lotm_audit_spoilers_<time>_<pid>`
    clone; drop it by hand.
- **Truncation.** The truncated arm deletes these rows:
  - every `knowledge`/`reader` row whose `visible_from_chapter` exceeds N
    (tables found by catalog query);
  - later ingestion runs, with their evidence spans and adjudications;
  - entities by origin chapter;
  - presentation builds of later presentations;
  - digests and recaps above N, and later chapter documents.

  It also lowers the book's published and reader boundaries to N, with user
  triggers disabled inside the arm. Both arms then re-run the slug projection.
  The report lists, per chapter, each integer chapter column that still holds
  values above N (`residue`). On run g that is presentation-build bookkeeping
  and the book's parse boundary, which no covered surface reads.
- **Surfaces.** The reader's own functions, called with the arm's
  transaction:
  - `index`: topics with `readerTopicSignals` importance and visibility;
  - `pages`: `getEntityPage` for every slug the full corpus knows (designation
    and projected public slugs), which also covers each `/e/<slug>` URL;
  - `connections` and `digests`: per page, the article's Connections list and
    the stored digest with its freshness check;
  - `permalinks`: `/e/<entity id>` for every entity;
  - `graph`: the full graph;
  - `suggest`: letters and name prefixes, limit 8;
  - `search`: keyword search for the first 25 index topics and every name
    probe (limit 15). Semantic search uses one stored embedding per chapter as
    the query vector, in the search-page shape and in the ask agent's
    `search_guide` shape (limit 8);
  - `mentions`: prose linking over text naming every probe;
  - `images`;
  - `recaps`: stored recaps through the reader-gen gate, with no writer.

  Name probes are the designations of identity and page-join edge endpoints,
  plus up to five per chapter, so later names are queried at earlier
  chapters. The ask agent's `read_article` result is a function of
  `getEntityPage`, so `pages` covers it.
- **Output.** Standard output carries per-chapter counts only. The JSON report
  holds surface names, chapters, probe keys (entity IDs, slugs, name-row IDs,
  fixed labels) and content hashes: no corpus text.
  - Slugs come from names, so the report defaults to the ignored
    `.data/spoiler-audits/<template>-<time>/`.
  - The script exits 1 on any difference and 2 on a refusal or failure.
    Through `pnpm`, any failure shows as 1.
- **Reading a difference.** Claim adjudications are not chapter-gated. A later
  run's retraction of an earlier claim therefore applies at every chapter, and
  truncation removes it, so it reports as a difference. Check such keys
  against the adjudication ledger before calling them leaks.
- **Not covered.**
  - The live ask agent loop, and chat history gating (`reader.chats` and its
    messages).
  - Rendered HTML and route handling: redirects, headers, `?chapter=` version
    views. `pnpm audit:boundary` compares a few rendered routes on a running
    server.
  - Ingestion-side writers (snapshots, digests, historian cards,
    presentations). The audit compares what they stored, not what they would
    write at an earlier boundary.
  - Search and suggest beyond the probe set: other query strings, and the
    embedder's own vectors.
  - A reader-read table whose rows are chapter-bound by anything other than
    the truncated columns. Both arms would keep its later rows, masking a leak
    there; the `residue` list is the check.
- **Validation.**
  - The unit tests plant the December 6 mutant M1, a page join applied
    without its chapter gate, in an invented corpus. The differential reports
    differences before the join's chapter and none from it on.
  - Run g, Chapters 1–8: 0 differences in 458 s.
  - With `getEntityPage`'s observation gate removed, run g's Chapter 4
    reported 78 differences (76 pages, 2 searches).
- **Cost.** Each chapter loads a page for every known slug, so time grows with
  slugs × chapters: 21–97 s per chapter on run g (1,077 slugs). On a longer
  run, pass a chapter list (`--chapters 5,20,40`) rather than a full range.
