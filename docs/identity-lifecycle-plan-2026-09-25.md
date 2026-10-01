# Identity lifecycle: implementation and validation plan

Status: the initial persistence/retrieval slice is implemented in the local
worktree, with offline verification below; the remaining work packages are
still a plan. The pipeline is stopped after Chapter 4 failed; Chapters 1–3 are
published. No live migration, corpus correction, or restart has occurred.
[Current pipeline](./pipeline.md) remains the executable state map.

## September 25 verification checkpoint

The initial slice passed the full ingest unit suite (729 passed, four opt-in
tests skipped) and two separately enabled scratch-database tests. The latter
exercise publication with optional audit capture disabled, contextual-only
occurrences, final-ID mapping, post-insert rollback, and bounded historical
queries. All fixture rows rolled back. DB/ingest typechecks, migration metadata
validation, and diff whitespace checks passed. This is structural verification,
not a passing production-model gate; the changes are not committed yet.

Hayden approved one new Chapter 1–4 and synthetic-control Luna A/B batch,
three repeats, capped at 1,200 Gateway requests including tools and retries.
Its eight invented comparison-owner controls have completed: 48/48 strict
entity-level passes (24/24 in each arm), using 141/1,200 Gateway requests.
Both arms passed, so this is not measured evidence that persistent context
improves decisions. The real Chapter 1–4 portion has not started. Hayden has
now selected one reader entity for the continuing protagonist/Klein identity,
while requiring inherited pre-continuation history to remain distinguishable
in source-grounded knowledge and ownership. This resolves the product choice,
not the source-level decision/claim review or a new global ontology rule.
Synthetic requests had 141/141 raw Gateway
cost receipts, totaling $0.011092435; this is comparison-only measured cost,
not a full-run projection. The private frozen manifest, exact wires, strict
scores and usage are under `.data/identity-lifecycle-20260925/`.
The new arm used 140,978 prompt tokens versus 99,726 old (about 41% more)
on these controls; fixed-order caching and this tiny synthetic state prevent
extrapolating the token or dollar delta to the book.

Hayden initially **held restart until the legacy gate is resolved**. Read-only
inspection found all eight item
fixture hashes in the September 19 backup. Across 12 actual project application
archives checked, none of the nine August-era resolver decision IDs appeared
in `entity_resolution_decisions`, and five literal historical entity IDs were
absent from `entities` and `historian_tool_invocations`. The item traces retain
hash-verifiable initial search/card components, but not a complete answer map
for new model-tool queries; the old harness stops at its first tool call. This
is partial recovery evidence, not proof that no other archive exists or a
passing gate. Hayden has approved rebuilding the missing regression fixtures
while retaining the incomplete originals. Replacement source and snapshot
bindings still need independent review and an applicable integrated gate;
this approval did not turn newer IDs into the missing August records.

Hayden subsequently limited the legacy replacement work to **offline fixture
rebuilding only**: no Luna/model calls for the nine replacement resolver cases
or eight recovered item cases under the existing 1,200-request authorization.
An isolated September 19 snapshot has been restored and its nine complete
target paragraphs match the originals; six resolver cases have organic later-
snapshot decisions, while Rochelle, Beyonder and Hanged Man require explicitly
curated, source-backed replacement state. The private nine-case bundle,
separately reviewed entity targets, eight self-contained item initial-packet
records, 37-file integrity manifest, and full restorable snapshot are under
`.data/identity-lifecycle-20260925/legacy-replacement/`. Offline builder and
strict-scorer checks pass, but current flag-on Historian cannot read the
untouched older schema, arbitrary-query tool continuation is not implemented,
and no replacement received a live three-repeat verdict. These checks do not
constitute a passing joint gate on their own.

The subsequent offline follow-up used a separate derived September 19 database,
with current migrations and a source-reviewed, fixture-only Hanged Man title
overlay; neither the preserved snapshot nor the live corpus was changed. Nine
replacement initial searches, complete current/adjacent source blocks, and
mechanical candidate bindings are frozen privately. The production resolver and
controller passed 25/25 scripted, no-model offline tests, including real
chapter-gated facts/neighbors on the derived database; focused binding/resolver
tests passed 38/38. These checks establish controller and fixture plumbing, not
Luna semantic accuracy. The original August dependencies remain incomplete,
the real Chapter 1–4 Luna portion has not run, and the rebuilt legacy cases
have no three-repeat live model verdict.

After reviewing those exact gaps, Hayden explicitly authorized **one fresh
experimental 0–20 run despite the unpassed standing legacy gate**. This is a
run-specific exception, not a claim that the gate passed or permission for a
broader legacy replay, additional model validation, or an automatic future
waiver. The run remains conditional on a recoverable code checkpoint, verified
backup, scoped reset/migration checks, and explicit bounded Luna configuration
(`openai/gpt-6-luna`, reasoning `none`). The experiment should be reported as
such, with Chapter 1–4/legacy semantic uncertainty and subsequent reader review
kept visible. At this documentation checkpoint no reset or launch has occurred.

Advisory review: semantic ownership is unchanged; publication is atomic and
history is private, chapter-gated, and nonbinding. Accepted limitations remain:
typed exposure records do not yet cover clipped current-source fragments or
prior-tool source exposure; older history paging is absent; claim contrast
links route bounded exact-designation namesakes rather than every differently
named pair. An isolated synthetic scratch profile observed four context reads
in about 170 ms; it is not a corpus-shaped scalability or production cost
measurement. Reader UI, live
migration, backup/reset and rollout checks are N/A for this stopped-worktree
checkpoint, not waived requirements for a future run.

## Outcome and boundaries

Prevent false new identities before publication, preserve legitimate namesakes,
and stop making each chapter reconstruct earlier identity decisions from names
and generic facts. Keep one pre-claim identity owner and the separate existing
name-admission/heading tasks. New evidence can challenge an earlier decision;
remembering it must not make it infallible.

An entity, a reusable designation, a source occurrence, and a reader display
label are different things. For example:

| Event | Required result |
| --- | --- |
| An unnamed wraith appears at a mill | One entity A, source-bound occurrence, supported provisional heading |
| The source identifies that wraith as Elias | Continue A; change its heading, retain earlier bindings |
| Another wraith appears | Entity B if the source establishes another object; shared wording does not merge it with A |
| Elias adopts “The Wraith” as a code name | Admit that alias on A; the word still is not globally exclusive |
| An ambiguous “wraith” appears later | Resolve this occurrence using context, or retain it unresolved |

Code may route by exact equality, IDs, enums, source positions and limits. It
may not infer identity, invent a distinguishing description, turn a search
miss into `new`, or suppress a real entity. Jev remains observational. No new
provider, automatic fallback, per-mention second reviewer, all-corpus merge
scan, confidence-based acceptance, or universal extra model pass is planned.

## Evidence and actual gaps

The current Chapter 4 r7 failure repeatedly selected two different stored prior
IDs as the same object. Chapters 2 and 3 had explicitly distinguished original
Klein from continuing Zhou. Their candidate headings were both Klein Moretti;
the prior cards and inspector did not carry that reviewed distinction. Earlier
facts also mix their histories. Under Hayden's settled one-reader-entity
convention, source-reviewed Chapter 2 r3 is the earliest confirmed false
split; Chapter 1 r17/r45 were valid continuations. The inherited earlier life
remains distinct in source-grounded claim meaning and ownership, not a second
reader person by default. This book-specific review is not a global ontology
rule or a validated prompt remedy.

Relevant implementation boundaries:

- `identity-resolution.ts` proposes identities using up to eight prior
  candidates; the historian already searches mention plus source context.
- `identity-review-comparisons.ts` owns the final partition. It retains
  same-chapter differences, but starts that memory anew each chapter.
- `identity-review-naming.ts` already separates reusable-name admission from
  heading selection. Preserve that split and its legitimate-name controls.
- `extract.ts` freezes the registry before claim proposals/review.
- `ingest.ts:publishChapter` allocates final IDs and publishes atomically.
  Final contextual mention bindings are currently mapped in the private
  publication audit, not an indexed operational occurrence store.
- Initial `entity_resolution_decisions` are proposals, not final assignments.
  `extraction_work_items.audit_payload` is diagnostic and uses local handles.
- Reader identity is ledger-based; same-name joins are disabled. Ordinary
  publication cannot merge two prior stored identities.

The 72-case target replay did not certify this cross-chapter lifecycle or its
dependent prefix. Its paid approval is spent. The standing legacy joint gate
still has missing historical tool dependencies; the previous one-run exception
is not a permanent waiver.

## Design decisions

### 1. Persist final reviewed occurrence context, not an inferred biography

Add two narrowly scoped operational stores, owned by the identity pipeline:

| Store | Contract |
| --- | --- |
| `reviewed_identity_occurrences` | Accepted occurrence → final entity ID; original candidate/ref provenance; document/block and exact evidence coordinates/hash; chapter/run/model/input provenance; the owner's meaning labeled as interpretation; exact inspected-source references |
| `reviewed_identity_distinctions` | Explicit `different_objects` decisions with both endpoints mapped to different final entity IDs; originating occurrence; directed meanings/rationale; exact inspected-source references and chapter/run provenance |

Use typed values carried out of the identity owner. Never parse private logs
or prose to manufacture these records. Persist only decisions consistent with
the completed final partition. A preliminary distinction later reversed within
the chapter remains in the full audit, not active operational context.
Unresolved occurrences retain their source and explicit unresolved outcome in
the existing private review; they do not receive fabricated entity IDs.

Resolve local references and prior candidate bindings mechanically using the
existing final-ID map. An unselected prior comparison endpoint can have a
validated candidate-set binding without having an occurrence-resolution receipt;
do not fabricate one. Validate its book, boundary and exact candidate provenance.

The occurrence evidence can exist without a published name or fact. Publication
must persist its exact source span independently of the name/claim candidate
list. A bare-name quote does not entail an entire interpretation: store the
actual inspected source references separately, and expose the source on demand.
Keep source evidence, model interpretation and published factual claims distinct.
Coordinates describe the unique exact evidence quote, not an inferred word
position inside it. Do not choose the first repeated name or invent offsets
for a normalized/provisional designation. Distinguish source shown in the
initial packet from source requested through tools, including prior documents;
do not claim complete source inspection merely from a list of current blocks.

Insert operational rows in the existing chapter transaction after final IDs
are available and before cursor advancement. Add normal FK/unique/index/schema
constraints for mechanical integrity; no semantic SQL checks. Start with
book/entity/chapter ordering and book/canonical-ID-pair/chapter lookup indexes.
Retain endpoint direction in the payload even if ID order normalizes the key.

Records are immutable history, not a mutable preferred identity or a second
fact store. Later reviewed decisions can supersede their applicability through
explicit provenance; they cannot silently change earlier published bindings.
The scoped correction design below owns any correction of published knowledge.

`MODEL_AUDIT=0` must not disable these operational records. Optional audit files
still retain complete requests, failed decisions, and tool results. Legacy
entities with no operational records are explicitly unavailable, not empty
identities and not implicitly new. Do not bulk promote old audit prose into
authoritative records.

### 2. Build a bounded candidate-context projection

The historian supplies one shared typed representation to the proposal and
final identity owner: candidate ID binding, source-attested designations,
originating and most recent reviewed occurrence, and relevant recorded
distinctions among the candidates actually exposed. Meanings are labeled
reviewed interpretations; source links identify what can be inspected.

Initial bounds: at most the originating and latest occurrence for each of this
mention's eight imported prior candidates. Show compact links to the latest
eligible distinctions among those IDs, not their complete rationales repeated
in every packet. Earlier Chapter N objects keep their existing source cards;
their other prior histories are available on inspection, not automatically
expanded into a chapter-wide historical matrix. Full reasons and source are
delivered for inspected/conflicting endpoints through the existing tool or
exact corrective feedback. Deduplicate equal record IDs mechanically. Keep
complete older rows retrievable with a bounded history page and explicit
availability/count metadata; do not silently truncate quotes or call the
compact packet complete history. Do not generate new all-pairs comparisons.

Extend the existing prior-target inspector to expose the originating exact
source and decision history. Batch read by exposed IDs within the chapter
invocation; include context hashes in cache dependencies. Query N−1, published
state and book scope before ranking/limits. Record actual selected context IDs
and tool payloads in private audit.
Use the existing chapter-visible confirmed-identity component mapping when
retrieving history for its members; do not erase original record IDs or expose
a past distinction as binding after a later eligible identity revelation.

This same distinction must be available beside the frozen claim subject when
needed for ownership: memorizing it in identity review while giving claim
review two indistinguishable names would leave the earlier failure intact.
Reuse the registry/context selector, not a second profile generator. Component
review continues to judge claim support/ownership, never repartition identity.

### 3. Make creation and missing-candidate handling explicit

Keep `existing | new | unresolved`: `new` is an affirmative source-grounded
object decision, not the default for a weak match, missing history, or an empty
top-eight result. Test the initial creation decision, not only a later guard.
Existing required-comparison routing stays mechanical. The model must consider
plausible continuations and can keep a truly ambiguous occurrence unresolved.

Better context is the first implementation. Then add targeted prior expansion
if the missing-candidate lifecycle control demonstrates the need. Do not only
increase the global candidate count.

The planned expansion contract is a model-requested nonterminal
`needs_candidates` outcome within the same identity owner. It supplies a
source-conditioned search query, not a proposed identity. One additional
historian lookup returns up to eight extra candidates, preserving the original
eight and every original candidate-set receipt. The owner rebuilds this
referent's closed handle/schema packet and gives the model a focused decision
turn. Do not expose new selectable handles inside an unchanged response enum.
The expansion request applies no partial join, creation or distinction to the
working partition; only the complete final decision after expansion can do so.

One expansion is the initial resource bound, not an assertion that retrieval
is complete. If evidence remains insufficient, the model must choose
`unresolved`; code must not synthesize that verdict. Preserve full original
comparison requirements and all received candidates. Deduplicate by persistent
ID only, retain receipt origins, and never copy candidates across mentions
without a source-bound lookup. Cache/retry state includes expanded results;
retries restore the same complete operation boundary. Count all rounds against
one explicit aggregate budget, with the existing initial-plus-three retry
contract, not a retry multiplier per round. Freeze this protocol in tests
before implementation; do not build a general dynamic-agent framework.

### 4. Preserve naming, add collision handling only where missing

Keep the current admission and heading owners. Contextual “Mother,” “Church,”
or “wraith” occurrences remain bound without becoming universal aliases.
Proper names, legitimate short names and explicitly adopted code names remain
admissible at first use. A new proper name normally changes the heading on the
existing ID; it does not create an entity or rewrite historical occurrences.

Shared wording can mechanically route a naming collision for review but cannot
establish duplication. Give the naming owner both source-backed identity
contexts. Review the affected identities once for a new collision/context
version; do not re-run collision adjudication for every later mention.

There is a separate gap when an older namesake is absent from the current
chapter. Current naming cannot update that object. Handle this with a rare,
same-owner display-qualification decision over explicitly affected IDs and
chapter-visible evidence. Do not reuse the article writer as naming authority.
Where the source actually supplies a qualified designation, use the existing
source-attested naming path rather than adding another representation for it.
Keep the source heading and searchable names unchanged if the qualifier is
reader disambiguation rather than an attested designation. A model-authored
display qualifier needs its own typed, source-linked chapter-gated projection
input; do not insert it as a fabricated alias or silently enable presentation
titles as canonical identity. If evidence cannot distinguish them, show honest
ambiguity instead of inventing a biography or a code-generated prose suffix.

This is a separate work package, not a prerequisite for persisting occurrences.
Its integration must update the pipeline/architecture authority map and test
reader, search, graph and direct routes at pre/post-collision chapter boundaries.

### 5. Reconsideration and repair are different operations

The [September 30 reconsideration plan](./identity-reconsideration-plan-2026-09-30.md)
develops this work package against the subsequently recorded Chapter 19 stall.
Its focused private-stage slice is implemented, but its live release gates
remain pending. [Current pipeline](./pipeline.md) alone describes executable
stage ownership and flag behavior; published historical correction remains a
separate follow-on.

| Situation | Owner and action |
| --- | --- |
| New name for the same private/current object | Normal identity continuation and naming; no repair |
| A later passage contradicts an earlier private Chapter N distinction | Explicit source-backed reconsideration by the same identity owner, then refreeze the affected complete components |
| Story later confirms two published identities are one | Existing source-grounded, chapter-gated confirmed-identity relationship path |
| Extraction previously split or merged objects incorrectly | Explicit correction workflow, not a fabricated in-story identity revelation |
| Evidence is still insufficient | Preserve unresolved work and diagnostic evidence; no forced join |

For same-chapter reconsideration, retain the original decision, both endpoint
sources, the new evidence, and the replacement judgment. Invalidate dependent
private decisions for the affected components and refreeze before claims.
Re-use the existing working-partition concepts; do not silently bypass the
contradiction guard or let a partial join leave contradictory component state.

For published mistakes, first implement a read-only repair proposal containing
exact IDs, supporting source, affected occurrence/name/claim/edge IDs,
dependents and before/after reader projections. Jev may flag or classify it;
the semantic owner must author the correction. Its application is a separate
explicitly approved transaction under the compiler writer lock with an
unchanged-input precondition.

Preserve entity rows and all original decisions. Retract/supersede affected
claims only through the existing claim-adjudications ledger after verifying
replacement knowledge or regenerable derived artifacts. Re-review claims when
ownership changes; do not blindly copy every fact or rewrite prose. Record the
correction's effective source boundary separately from execution time. Rebuild
affected names/search/edges/articles from the corrected ledger; invalidate
dependent model decisions by exact input/context changes. Keep stable route
lineage without creating same-name identity unions. Until that apply path is
validated, a verified rebuild is the supported recovery, not ad hoc SQL merges.

## Work packages and handoff

Root/Astra owns diagnosis, source-based acceptance labels, integration review,
and the final restart decision. GPT-6 Sol xhigh agents own implementation and
test tooling. Use narrow, non-overlapping file ownership; no agent resets the
corpus, calls paid models, applies a live migration or starts a worker on its
own. Escalate contract changes back to root rather than inventing another pass.

| Package | Deliverable | Dependency |
| --- | --- | --- |
| A: Evidence and fixture freeze | Current-run Ch1–4 source/decisions, exact ordered wires, complete dependent data, origin/continuation/ownership labels and offline lifecycle controls | First; before any reset |
| B: Operational contract | Typed occurrence/distinction records, final-ID/source mapping, schema/migration plan, transaction/query tests | A's ID/source contract; no model-facing enablement yet |
| C: Context integration | Historian projection/inspection, source-backed identity and frozen-subject context, precise conflict handles, cache/provenance/rollback | B; source/semantic gate before activation |
| D: Upstream creation/recall | Creation controls, bounded candidate expansion only if required by measured recall failure | C; no premature broadening |
| E: Naming lifecycle | Preserve current admissions/renaming; targeted prior/current namesake display qualification | B/C; separate reader-boundary validation |
| F: Reconsideration/repair | Private-component reconsideration; read-only historical repair proposal and dependency inventory | B/C and exact contradiction fixtures |
| G: Joint validation and run | Offline checks, approved live A/B, joint gate, checkpoint, verified recovery, bounded run and reader pass | Applicable preceding packages pass |

First handoff is B's typed storage/mapping contract and A's self-contained
fixture preparation in parallel. Do not activate partial B/C implementation
or silently migrate the running corpus. After root reviews those contracts,
integrate C; decide D from the missing-candidate control rather than speculation.
Implement E/F as separately tested lifecycle changes. Automated historical
repair application and whole-book optimization are subsequent milestones, not
extra machinery required simply to start the next experimental run.

## Acceptance battery

Freeze all source-bearing material privately with hashes and complete DB
provenance. Missing tool payloads are missing, never empty. Distinguish:

1. exact recorded replay with the actual dependent prefix, including defects;
2. corrected-prefix lifecycle execution that recreates publication and later
   retrieval in an isolated database; and
3. synthetic contrast controls, which test a contract but do not reproduce a
   production failure.

The battery includes:

- current Klein creation in Chapters 1/2, continuation in Chapter 3, Chapter 4
  multi-prior failure, and original-versus-successor claim ownership;
- unnamed object → later name → another object with the same generic wording;
- legitimate adopted alias, short personal name and non-person proper name;
- contextual role/address, relation-qualified unnamed person, subset versus
  whole organization, different owners' objects, and recipe versus substance;
- an earlier unnamed target initially outside the returned prior set;
- genuinely distinct same-name entities, ambiguous evidence, and empty legacy
  context without false new creation;
- an incorrect or outdated stored interpretation contradicted by supplied
  source, to ensure memory does not cement the original error;
- source-backed reversal of a private earlier distinction and a legitimate
  later published identity revelation without retroactive spoiler leakage;
- an old unmentioned namesake and chapter-gated display qualification;
- exact-ID binding across alternate candidate handles and receipt sets.

Mechanical tests cover final partition mapping, contextual-only evidence,
foreign/missing IDs, source hash/span checks, future/cross-book exclusion,
transaction rollback, retries/idempotency, `MODEL_AUDIT=0`, legacy absence,
bounded query counts/history paging, cache dependency changes, and `0` rollback
request/tool byte equivalence. Explain query plans on corpus-shaped local data;
do not claim scalability from a tiny fixture.

Live semantic validation uses the configured production Luna model and exact
production builders/controllers, old/new arms and all default-on flags jointly.
Run at least three repeats per case; pass only unanimously at ENTITY level.
An expected join plus an unrelated join fails. Evaluate naming, bindings and
claim ownership separately from JSON/controller completion. Do not pin a
corrected creation outcome and then claim the whole lifecycle regenerated it.
Root independently reviews failures and controls; Sol executes corrections.

Use approved read-only Jev evidence/contrast audits as an independent signal,
including negative and abstaining cases. Jev unanimity is not gold and cannot
replace the production gate. Obtain a new explicitly bounded authorization
before additional paid Luna replay; prior completed batch approvals are not
renewable. The legacy joint gate must pass or receive a new explicit,
documented exception for a particular experiment; do not invent its missing
dependencies or report them as verified.

## Cost, rollback and release

Measure per chapter and per entity: candidate recall, false splits/merges,
ownership/name errors, unresolved outcomes, model calls and tool turns, repeated
lookups, retries, prompt/completion tokens, actual reported cost, database reads,
and context bytes. Compare totals, not only maximum prompt size. Production
does not run three-repeat offline batteries or mandatory Jev checks per mention.
Price the full-run projection against non-promotional rates and the roughly
$10 full-run target; today's discount and the old batch bill do not prove it.

Use one default-on rollback flag per meaningful authoritative behavior change,
not a flag per helper. The context feature must have a byte-compatible `0` arm
and participate in model caches, compiler fingerprints and publication
provenance. Additive storage can remain after rollback; turning off context
does not undo published knowledge. A rollback is not a corpus repair.

Before a run: finish the relevant code-quality checklist, focused/package
tests and typechecks, applicable model gates, source/ownership review, and a
recoverable Git checkpoint. Update `pipeline.md` in the actual integration
change; update architecture if naming/repair authority changes. Preserve the
failed run and private fixtures before any reset. Apply migrations only after
review and backup; verify a scratch restore before claiming recovery complete.

A fresh 0–20 experiment is preferable to resuming Chapter 4 with an old prefix
that lacks the new operational context and has known ownership concerns. Hayden
has granted the specific one-run unpassed-gate exception recorded above; it
does not carry forward to another run. Verify reset/launch conditions and
confirm active configuration and
first successful processing after launch, then let Hayden perform the reader
pass. No perfect-corpus, zero-retry, full-book-cost or training-gold claim follows
from passing a small battery.

## Initial handoff status

The complete plan above was reviewed with the two Sol agents. Package A is
assigned to `sol_controller_scale`: freeze and verify the current-run private
fixtures without calls to models or corpus writes. Package B's first bounded
slice is assigned to `sol_context_scale`: implement the typed final-ID/source
mapping contract and unit tests only, without live schema changes, prompt
changes or publication wiring. Current exported review traces are untyped;
the integration must add an explicit typed producer result rather than parse
those diagnostic traces. Remaining packages wait for root review and their
own acceptance gates. Assignment is not a claim that implementation or semantic
validation has passed.

Initial B slice completed: `identity-context.ts` and its unit tests provide a
disconnected pure mapping contract. Root reviewed it and independently ran the
new tests alongside the existing comparison/naming suites: 48/48 passed, as did
ingest typecheck and whitespace checks. These are mechanical/mocked tests, not
live-model validation. There is no schema migration, production caller, prompt
change, corpus write or restart in this slice. In addition to the typed
producer gap, partial source excerpts and prior-source inspection still need
explicit producer provenance: the initial contract records complete current
blocks and the supplied exact evidence quote only, without pretending clipped
context was a complete block.

Advisory code-quality review for this slice: ownership, stable-ID mapping,
contextual-only binding retention, Unicode quote coordinates, provenance and
known-unresolved endpoint behavior were checked. Existing semantic decisions
are inputs, not judgments made by the mapper. Database atomicity, indexes,
reader rendering, live-model cost/quality and rollback-wire tests are N/A to
this disconnected slice and remain required integration gates above. The
explicit accepted risk is incomplete producer/storage integration; passing
these tests cannot fix the running pipeline on its own.

Initial A slice completed in ignored `.data/identity-lifecycle-20260925/`.
Root independently ran its offline verifier: 196 artifact hashes, 29,896
archive blobs, 89 exact focused request bodies, 324 source-block hashes and
68 bound prior candidates are retained. The recorded archive has no missing
blobs; its four explicit execution/semantic limitations remain in
`coverage-report.json`. In particular, Chapter 4 has no completed partition,
the r8 operation was never reached, and source-reviewed semantic labels plus
corrected-prefix execution are still pending. This is neither a new model
batch nor a claim of hermetic corrected-lifecycle replay.
