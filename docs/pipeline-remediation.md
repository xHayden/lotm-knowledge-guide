# Case-tested pipeline remediation

Hayden requested addressing the diagnosed failure families before the expensive
next ingestion run (2026-09-19). This is the worklist and evidence log, not the
executable state map; [pipeline.md](./pipeline.md) owns current behavior.
The initial audit checkpoint is `31021db`; failure handling was checkpointed
in `ea0390b`. The Chapter 290 corpus remains
unchanged. Case results are not a corpus-wide error-reduction percentage.

## September 20 fresh-run repair plan — partially implemented

The new run published Chapters 1–7 and stopped during Chapter 8 component
review. This section supersedes the older worklist for the next repair batch;
implemented behavior is documented in [pipeline.md](./pipeline.md).
No restart, corpus repair, model replacement, or destructive reset is part of
this repair batch. Preserve the current seven-chapter corpus for reader inspection.

Implemented boundaries: frozen designation/endpoint context reaches claim
review, and multi-candidate decisions use an exact keyed-pair contract.
The larger identity, missing-parent proposal, and qualified-heading changes
below remain pending. This is not a repair of already-published Chapters 1–7.

Private evidence:

- `.data/jev-audit/fresh-run-ch1-7-20260920/REVIEW.md`:
  broad source/entity audit, targeted identity traces, endpoint failures.
- `.data/jev-audit/family-coverage-20260920/REVIEW.md`:
  parent naming, missing family relations, Melissa's split and rejected edge,
  actual reader snapshots, and positive/unrelated-family controls.
- Chapter 8 failed component `component:f76fe38182c01015` in the private
  decision trail and retained ingestion log: six decisions serialized as
  repeated keys inside one object, across the initial attempt and three retries.

### Scope and decision ownership

Keep the existing sequence and owners. Fix the information and contracts at
their boundaries, not individual pages after publication:

| Work | Existing owner | Smallest correction to test |
| --- | --- | --- |
| Malformed component decision array | Component reviewer / structured transport | Exact keyed pairs after the multi-object demonstration failed live replay; retain exact coverage and retries |
| Claim owner and edge endpoint confusion | Frozen object registry → component reviewer | Preserve object handles and reviewed designations instead of reducing an endpoint to one display name |
| Melissa split, sergeant capture, ritual-title splits | Resolver proposal → complete identity review | Evidence-grounded comparison cards and final component presentation, tested at both stages |
| Parent/sibling relationship omissions | Existing relationship proposal/recall → edge review | Correct the earliest observed omission or rejection, using typed edge coverage rather than prose coverage |
| Context-free Mother/Father headings | Inventory designation proposal → identity review → shared reader selector | Source-grounded qualified provisional designations, accurate model-emitted kinds, and a mechanical typed heading hierarchy |

No global rename service, duplicate reconciler, kinship string parser, forced
edge creation, additional universal verifier, confidence threshold, or wider
candidate search by default. The relevant sister and ritual candidates were
already supplied. More retrieval is not the demonstrated remedy.

### 0. Freeze the failures before changing their inputs

Export and verify exact private trails for Chapters 1–3, 5, and failed Chapter
8, including cache origins, source blocks, frozen registries, request bytes,
responses, and controller tool events. Retain the full failed output, not just
its parsed JSON: duplicate object keys conceal the earlier decisions.

Resolve two open origins before prescribing their fix:

1. Trace each missing parent relationship through proposal, recall, review,
   transformations, publication, and reader projection. Absence in the ledger
   alone cannot distinguish never-proposed from rejected or dropped.
2. Locate the first wrong Benson-employer endpoint: generated handle,
   registry mapping, and review manifest. Correct prose does not establish
   that the intended entity ID was used.

Origins now verified against the exported trails: Chapter 1 primary
`relationships_details` saw b44–47 and the qualified father/mother registry
entries, but emitted their army/worship edges and no parent-child edge.
`claim_recall` and `targeted_gleaning` did not recover either parent relation.
This is proposal/recall loss, not a rejected parent candidate or graph loss.
Chapter 2 primary `relationships_details` already emitted Benson's employer as
`current:9`, whose supplied registry card was “keyboard politician.” The
mapping preserved that wrong handle; the old terminal review then accepted it
by checking the sentence while overlooking the object.

Use existing typed audits and decision-trail exports. Extend a typed audit
only if it lacks a repeatedly needed observation. Do not build another audit
database or substitute ad hoc SQL for these paths.

### 1. Repair the Chapter 8 protocol failure without weakening validation

First experiment: replace the misleading one-element-only output example
with an unambiguous multi-object example in the existing component-review
contract. Keep generation schema and parser aligned; inspect the transport's
actual schema delivery rather than assuming the local server enforces it.
Do not assume this is an output-budget failure: the observed response stopped
after compact but incorrectly nested decisions.

Replay the exact six-candidate request through the real controller. Controls
include one candidate, mixed accept/reject decisions, a larger recorded batch,
and invalid missing/duplicate/foreign indexes. All six decisions must survive
parsing and source inspection. Do not repair duplicate-key prose with regex,
fabricate dispositions, accept partial arrays, or add a fourth retry layer.
If wording does not work, test one simpler wire representation as a separate
arm; do not stack speculative schema changes onto the first experiment.

### 2. Preserve identity context across the claim-review boundary

`buildChapterObjectRegistry` already carries designation context into claim
extraction. `ComponentReviewRegistryEntry` declares only a preferred name,
kind and optional block, and `endpointSummary` exposes only those display
fields. Correct that lossy handoff before adding more semantic instructions.

Use one compact endpoint representation carrying an opaque object handle,
the reviewed current designation set with kinds/source references, and the
existing chapter-bounded prior-name context when available. Reuse registry
data; do not infer aliases from words or load the entire biography. Expose
the same subject AND object/related endpoint context beside source evidence
for relationships and related details, not just the observation subject.
Key the exact exposed representation and accepted partition in review caches.

The reviewer respects the frozen identity assignment while judging whether
the claim's participants are the supplied endpoints. A different known alias
is not a different person; correct sentence wording is not proof of correct
endpoints. Identity mistakes return to the identity owner during private
replay, not to a hidden merge inside claim review.

Required cases: Melissa/Klein and Benson/Klein legitimate edges must survive;
the wrong Benson-employer edge must not publish. Retain the Hermes grounding,
wrong-owner, false-title, possession, and genuine-title controls. Verify the
final candidate handoff, not just the model's disposition.

### 3. Correct identity proposals AND verify final review can repair them

Replay the original Melissa, sergeant, short/full invocation, and school versus
department decisions with production key order, candidate order, demonstrations,
tools and seeds. Improve the candidate evidence/representation only where a
recorded failure supports it: the person's family/role context and the actual
candidate referent must remain distinguishable from a lexical name match.
Do not turn kind disagreement, equal names, or name containment into rules
that join or separate objects.

Then replay the complete identity reviewer with the original erroneous draft
and source-bound tool state. It must correct the demonstrated split/capture,
not merely accept a newly improved resolver proposal. Separately verify it
preserves a legitimate draft. Do not require arbitrary revisions as proof of
review; correct no-op acceptance is still valid.

Controls include unrelated parents, legitimate family continuity, original
versus impersonated people, separate physical objects versus transfer of one
object, two holders of a shared role, literal cards versus adopted personas,
and country/language homonyms. Test combined identity → registry → claim-review
handoffs so individually passing changes cannot cancel each other out.

### 4. Recover source-explicit connections through existing proposal work

The existing relationship task already explicitly requests kinship and other
durable relations; existing recall already distinguishes observations from
edges. Do not append another generic “remember relationships” instruction.
Use the origins from step 0 to fix the representation/example at the actual
losing stage, after step 2 removes alias-induced rejection.

If a relation was never proposed, replay the existing relationship and recall
inputs with the full frozen object context and explicit typed existing-claim
coverage. The semantic model, not a name parser, decides which relationships
the source asserts. “Klein's mother” in a designation or an event-timing edge
does not substitute for parenthood. Conversely, an existing inverse or
equivalent relation must not be reported missing merely because wording differs.

Gate on both parent relationships, the Melissa sibling edge, existing Benson
and Audrey-family controls, and a wrong-family negative. Broaden the held-out
set to employment, membership and ownership, rather than adding a family-only
special case. Compare accepted typed endpoints through the real reader graph;
do not score only generated prose or total edge count.

### 5. Fix headings without treating a rename as identity repair

Preserve exact source mentions, stable IDs, claim ownership, and chapter
history. A generic family role may be a valid occurrence, but should not become
a globally identifying primary name or displace an established personal name.

Use the existing inventory/identity owner to propose and classify a
source-grounded contextual provisional heading when a proper name is unknown,
retaining the original generic designation as well. Prefer existing qualified
designations; do not introduce a free-form reader renamer. Any newly proposed
qualification needs the explicit source relation and the normal identity
review, and must not be presented as a newly discovered proper name.

Test whether the existing `name`/`provisional`/`title`/`alias` distinction can
express this cleanly. A proposed shared selector would favor a model-classified
primary name, then a model-classified contextual provisional heading, then
other visible designations. Code applies enum priority and source order only;
no word lists, name-length heuristics, or possessive construction. Do not
misclassify a designation merely to force a preferred display result. If the
existing kinds cannot represent this distinction, stop this work item for an
explicit contract decision rather than adding hidden semantic heuristics.

Gate on qualified parent → generic later mention → actual personal name, two
unrelated parents called Father, same-spelling proper names, and earlier-reader
boundaries. Search must retain original mentions and stable entity targets;
heading changes cannot themselves create, remove, or merge graph connections.
Existing lexical selector exceptions are acknowledged debt, not a license to
add another one. Removing them broadly requires its own replay evidence.

### Release, repair, and spending gates

Implement one coherent boundary change at a time, with a default-on rollback
flag whose `0` restores the former authoritative behavior. Record flags and
actual request/schema/context changes in provenance and caches. Keep failed
experiments; update the executable pipeline map only when behavior changes.

Every semantic failure/control case must pass at least three live local
repetitions unanimously, scored by resolved entity and final stored meaning,
not by handle spelling. Reconstruct exact old requests before testing new arms.
Use recorded read-only tools or isolated historical fixtures for stateful
controller replay; never replay mutations into the live corpus.
Run the standing `.replay-joint-gate.mjs` with its item-continuity fixtures
against the combined default-on configuration, plus the new component and
family/identity handoff battery. A failed mandatory case or control blocks
shipping; known uncorrected diagnostics stay explicitly documented.

Jev remains a read-only independent judge/discovery tool, including checks of
accepted AND rejected work. Keep its Benson-endpoint miss, Melissa miss, and
same-ID alias false positive as calibration cases. Do not treat unanimous Jev
agreement or a confidence score as repair/publication authority. No new
always-on Jev pass or generic repair queue is needed for this batch.

Preserve the local production model. Repeated local/Gateway Jev audit tests
are offline validation, not a production multiplier; recurring paid remote
writer tests are excluded. Measure any added endpoint-context tokens and
end-to-end retries alongside existing writer/Jev costs, projecting the
approximately $10 full-book target with non-promotional prices.

Before the next run: relevant unit/integration tests, typecheck/build, exact
replays, combined gates, advisory code-quality review, and a Git checkpoint.
Back up and verify the current DB plus private trails before a proposed clean
rebuild. Merely resuming Chapter 8 will not fix the already-published errors
in Chapters 1–7. Historical corrections must use reversible adjudications
with provenance; do not delete real knowledge or publish in-story identity
revelations to disguise extraction mistakes.

The proposed next ingestion experiment starts at Chapter 1 after an explicitly
authorized backed-up fresh rebuild, with a reader checkpoint around Chapter
10–20 before treating 1–50 as a successful release. Inspect family/role/edge
clusters, schema retries, throughput, and projected cost; let Hayden do the
visual pass. Do not extrapolate a solved-error percentage from the small
replay battery or indefinitely polish Chapters 1–4. Later-corpus formulas,
language variants and impersonation remain separate open audit families.

### Implemented boundary validation — September 20

Steps 1–2 are implemented using the existing frozen designation strings;
no richer designation schema, additional semantic owner, or production call
was needed. Steps 3–5 remain open. See [pipeline.md](./pipeline.md) for the
two independent default-on rollback flags and their current contracts.

The retained private experiment index is
`.data/jev-audit/component-boundaries-joint-1789929094177/REVIEW.md`.
It links exact ordered requests, raw responses, frozen fixtures, failed arms,
and token measurements. Validation against local `gemma4:26b-mlx`:

- Both flags off reproduce every original outgoing request byte-for-byte
  across five historical controller cases, including all Chapter 8 retries.
- The combined default-on component gate passes **14 cases × 3 = 42/42**,
  including correct sibling edges, the wrong employer endpoint, the failed
  six-claim batch, and ownership/title/grounding controls. The 21-candidate
  control scores seven designated claims, not every semantic decision in it.
  A subsequent recorded-response replay verifies the final code sends the
  same requests as this live gate and preserves the same accepted handoff.
- The standing identity joint gate passes **17/17 blocking cases**, each
  unanimously over three repetitions. Its existing Chapter 26 Klein/priest
  diagnostic remains failing; this patch does not change identity decisions.
- The complete unit suite (1,003 passed, 3 skipped), ingestion typecheck, and
  application build pass.
  New tests cover strict keyed coverage, legacy/singleton contracts, cache
  invalidation on changed names, and both relationship/related-detail cards.

The clearer array example still exhausted the Chapter 8 retry group in one
of three runs. Flat tuples passed protocol but accepted wrong-owner claims;
keyed object values regressed larger controls. Those arms were not shipped.
Splitting by source also failed protocol. With the final pair contract,
splitting observations from details passed the larger control but took four
calls rather than two with no scored accuracy gain. Keep multiple focused
calls available when useful; do not make an extra pass universal.

Jev independently completed **24 packets × 3** without transport failures;
20 packets matched expected labels unanimously. It still accepted the wrong
Benson employer and an item-only property under a person, and was unstable
on two large-batch controls. Results are in
`.data/jev-audit/component-boundaries-final-jev-20260920/`. These misses remain
calibration cases, not reasons to overturn production review or trust a
confidence threshold. No new recurring Jev or paid writer calls were added.

Advisory code-quality review: ownership, exact schema/handle coverage,
failure/retry behavior, source boundaries, cache/provenance, private traces,
and failure-adjacent controls reviewed. Database migrations, reset/backup
execution, new reader UI, and publication changes: **N/A**. Accepted risks:
finite fixture coverage, nondeterministic local output, and ordinary JSON
parsing still collapsing duplicate raw keys (strict parsed key coverage is
not a duplicate-key parser). No speculative parser was added. Qualified
headings, absent parent proposals, and upstream identity splits/captures are
not fixed; rejected wrong endpoints are not automatically regenerated.
The existing corpus and stopped worker were left untouched. Token/retry
improvements on these cases do not establish the full-book $10 target.

## Work and release gates

| Work | Evidence / current state | Gate before enabling |
| --- | --- | --- |
| Extraction failures becoming empty passes | Implemented default-on stop; legacy rollback retained | Transport-level tests: 4 attempts, valid empty control, no failed cache artifact |
| Failed component-kind review continuing with an unreviewed kind | Implemented stop under semantic-review flag | Retry tests, trusted-boundary failure, successful cache/resume and legacy controls |
| Malformed grounding batches fabricating semantic rejections; failed grounding becoming accept-all | Implemented exact index coverage inside generation retry and fail-closed transport behavior | Missing/duplicate/foreign indexes, recovery, no failure cache, valid verdict controls |
| Rejected claims publishing with reduced confidence; unchecked rewritten claims | Unrepaired rejection blocks; changed wording now returns to the existing component owner | Recorded bad repairs and legitimate controls, three live repeats; preserve private work, no confidence bypass; residual pronoun-only prose remains |
| Stale review despite changed adjacent identity context | Component cache now keys the same target/neighbor payload the source tool exposes | Reproduced stale hit, exposed/unexposed changes, legacy and missing-source controls |
| Revolver / role-holder identity conflation | Item-only comparison contract implemented; role/person changes still experimental | Exact production-builder/adapter replay: gun failure + 6 item controls + legitimate role introduction + 9 standing controls, each 3/3; final chapter reviewer not replayed |
| Impersonator versus original person | Still pending | Separate original-person inventory and occurrence ownership; preserve legitimate actor-address controls |
| Lost endpoint context and missing connections | Frozen endpoint context fixed; never-proposed connections still pending | Combined component gate passes 42/42; upstream parent proposal and identity handoff gates remain open |
| Formula / potion / Sequence and ingredient alternatives | Still pending | Preserve subject and AND/OR structure without a prose parser; exact source and reader representation tests |
| Language variants / uncertain equivalence | Unresolved evidence, not an automatic merge | Source-backed equivalence or explicit uncertainty, with distinct-variant controls |
| Lexical semantic overrides | Still pending | Recorded affected rows + controls before removing legacy overrides |
| Forced-length prose and total production spending | Still pending | Sparse/rich article replays; all producers share contract/cache identity; non-promotional full workload accounting |
| Jev flags becoming bounded repair work | Shadow only | Calibrate typed outcomes; one decision owner, change-local cache invalidation, bounded correction; no confidence-only approval |

## Private identity experiments

Restart revalidation later found the original distinct-revolver fix marginal
(two false joins in three identical requests). The evidence-first item arm
now quotes current-source context before comparison, with aligned existing
demonstrations. It passed the complete 17-case blocking joint gate, three
times per case. See the restart validation in
[training-data-curation.md](./training-data-curation.md) for failed trials,
exact-wire checks, Jev limitations and remaining diagnostics; the executable
flag contract remains in [pipeline.md](./pipeline.md).

`context-remedy-v1-live` reconstructs the Ch45 gun and Ch285 role decisions
from stored audit rows. Restored pre-projection candidate key order is verified
against each stored `candidateSetHash`; contexts use the production source
window builder. Existing joint fixtures use the previously captured ordered
production-style request bodies. These are **first-response** experiments,
not complete tool-controller or chapter-review runs.

The baseline repeats both false joins 3/3. The first representation/guidance
experiment changes Ch285 to unresolved 3/3, preserves Ch45's legitimate gun
continuation 3/3, but still joins the distinct guns 3/3. Its nine blocking joint
controls retain their expected entity decisions; the known non-blocking Ch26
Klein diagnostic remains wrong. This is not an enabled semantic fix, and
unresolved is not proof the new bearer has been recovered.

The initial `context-remedy-v1` run had only sandbox network failures; those
are retained, not counted as model outcomes. Subsequent attempts use separately
named private directories and never overwrite prior results.

Further experiments deliberately retained failures:

- `v2`: nested bearer/source cards still merge the guns; several timeouts are
  incomplete runs, not successful controls.
- `v3`/`v3-raw`: comparison-before-choice separates the guns, but unchanged
  three-field examples produce invalid serialization. Raw reasoning is not a
  passing protocol result.
- `v3-aligned`/`v4`: aligned five-field examples fix serialization, but break or
  destabilize the legitimate explicit Dunn introduction. Not enabled.
- `v5`: comparison alone does not fix the guns and breaks the Dunn control.
- `v6`: comparison plus physical-item guidance fixes the guns, but applying it
  to people still regresses the Dunn control. Not enabled globally.
- `v7`: route that contract only by the inventory's `item` enum; person and role
  requests stay unchanged. Add held-out Ironheart/walnut cane distinctions and
  continuing cane/hat controls. These are source-inspected controls, not labels
  inferred only from the old pipeline's decision.

The production-adapter check caught a real harness defect: the experiment and
older standing gate formed the response enum from **display-sorted** cards,
while production used the original audit candidate order. `item-production-v1`
stopped mismatched packets before calling the model; those harness exceptions
were unfortunately collapsed by the transport wrapper into network codes.
They are not model failures. The wrapper now retains its original cause, and
`item-production-v2` uses the actual production builder/structured adapter and
original enum ordering. All other request fields and their token-facing key
order are checked against the experiment. The standing combined gate now shares
that builder too; historical single-arm modes remain diagnostic only.

`item-production-v2`: **17/17 blocking cases, each 3/3 (51 successful checks)**.
The two retained diagnostics—Ch285's Nighthawk capture and Ch26's Klein/priest
confusion—still fail 3/3. No tool lookup was requested in these replays; an
unexpected lookup would have stopped as inconclusive rather than receiving
invented historical data. This validates initial resolver decisions, not the
complete chapter identity reviewer, designation-kind accuracy, downstream
claims, or the existing corpus. In particular, a generic gun designation can
still be classified `name`; that occurred in the old baseline too.

The eight new blocking fixtures are frozen privately in
`.data/jev-audit/item-continuity-cases.json`, including audit provenance and
source context. Add them to the standing gate with:

```sh
pnpm --filter @lotm/ingest exec node --import tsx ../../.replay-joint-gate.mjs run --cases ../../.data/jev-audit/item-continuity-cases.json
```

The gate now reads the configured local model. The historical result below
used 26B; it does not certify the subsequently approved 31B configuration.
See the [31B validation record](./local-31b-validation-2026-09-21.md), and set
`OLLAMA_EXTRACTION_MODEL=gemma4:26b-mlx` to reproduce an old-model run.

The final standing combined run passes **17/17 blocking cases, 3/3 each**,
with the existing Ch26 diagnostic still failing. The gun comparison's wording
varies across repeats but its entity decision is unanimously `new`; the gate
does not confuse rationale wording with entity-level correctness.

The item change adds two short response fields inside the **existing** call,
not another pass. Rollback is `RESOLVER_ITEM_CONTINUITY=0`; requests for other
model-emitted kinds are unchanged. Broader artifacts or misclassified items
are not claimed covered. The private first-response `role-bearer-v1` experiment
tests a separate narrower representation change; it is not production behavior.
It retains the legitimate person controls and avoids assigning the Ch285
subordinate to Dunn, but alternates `unresolved/new/new` on that case. That is
a stable non-capture check, not unanimous recovery of the correct identity.
The known Ch26 failure remains. Keep this arm experimental pending a stronger
identity-level gate and additional role/impersonation controls.

## Jev evidence and unresolved equivalence

`context-target-jev` repeats five blinded source/candidate comparisons. Jev
separates the guns, continues the Ch45 gun, abstains on assigning the Ch285
Nighthawk to Dunn, and recognizes the explicit Dunn introduction, each 3/3.
It also abstains 3/3 on the legitimate Ch23 gun continuation: missing history
in that bounded packet is not proof of a distinct gun. This is not 5/5 identity
accuracy or permission to turn confidence into merge authority.

`language-pair-evidence` contains all seven matching source blocks through
Chapter 290 and their neighbors (21 blocks). Elvish/Elfish and
Elfish/Ancient Elvish receive `insufficient` 3/3. Elvish/Ancient Elvish receives
`different` 3/3, but the Ancient Feysac/Ancient Elvish comparison itself varies
between `different` and `insufficient`. These are model judgments, not verified
gold labels. No language merge or split is justified by this battery alone.

## Reliability checkpoint verification

The failure-handling changes preserve successful model request contents; they
change controller handling of failures, protocol-invalid answers, and valid
unrepaired rejection. The tests exercise the actual structured transport for
extraction and grounding, not a replacement retry implementation. Two older
identity-only tests had inadvertently relied on silently degrading invalid
kind-review fixtures; their source ranges are corrected and kind review is
explicitly disabled in those identity-tool fixtures. Dedicated kind-review
tests still exercise the default-on boundary.

Verification: 890 tests pass, 3 skipped; ingest typecheck passes; Astro check
has 0 errors/warnings and 2 pre-existing hints; production build and diff
whitespace check pass. No ingestion, database migration, ledger repair, model
switch, or environmental opt-in was performed.

Advisory code-quality review: existing decision owners retained; generated
index coverage stays inside retries; trusted input errors do not retry;
successful cache artifacts survive failure; bounded diagnostics preserve
causes; rollback flags and publication provenance are recorded. Database
migrations/destructive operations, reader UI, authentication, and new external
transfers are N/A for this checkpoint. Accepted risks: valid but wrong model
judgments remain possible; rejected work now requires intervention instead of
publishing; eligible grounding rewrites still need semantic verification; the
old lexical normalization/selection exceptions remain. This checkpoint does
not claim a semantic error-reduction rate or full-run readiness.

The subsequent item/strict-parser/transport-cause changes pass 907 tests
(3 skipped), ingest typecheck, Astro check (0 errors/warnings, 2 existing hints),
production build and whitespace checks. Grounding's default strict parse schema
now matches its generation schema: an unknown string such as `uncertain` is a
retryable malformed answer, never coerced to a semantic negative. Explicit
legacy rollback retains the tolerant parser. Transport diagnostic codes remain
bounded while private cause chains retain network/timeout/JSON causes and HTTP
status; response bodies and request credentials are not added to those codes.

Advisory follow-up review: the shared builder removes replay/production
assembly drift, code routes solely on the model's kind enum, response comparison
prose is never scored by code, and rollback changes the cache's actual prompt,
schema and demonstrations. Existing final identity authority is unchanged.
Database/UI/migrations are N/A. Accepted limits remain: first-stage case success
does not establish final reader quality; stopping a rejected chapter is
containment, not automatic repair; unresolved role/impersonation, recipe,
omission and spending work is still open. The subsequent checkpoint below
addresses rewrite verification without claiming an automatic correction loop.

## Changed wording returns to its owner

Historical checkpoint: default runs now use the single-owner path documented
below; these repair checks remained available only in the explicit legacy arm,
which was removed in December 2026 (see git history for the code).

The frozen corpus confirms that grounding—not only extraction—published
fragments. Ch105's Daffodil Street and pendulum observations and Ch133's
detective observation have `CLAIM_GROUNDING_REVISED` publication adjudications,
matching repair-cache strings and exact evidence-hash matches to proposal
artifacts. A lexical eligibility check is not semantic acceptance of new prose.

`CLAIM_GROUNDING_VERIFY_REVISIONS` returns only changed claims to the existing
tool-bound component reviewer. It does not add another independent judge over
unchanged accepted facts. Valid rejects/deferrals retain the chapter privately,
with both wordings and complete review traces persisted before publication is
blocked. `audit:resolutions -- --chapter N --tools` exposes these records even
for a failed run. No existing claims or source were modified in this work.

Private `claim-revisions-v1` through `v5-live` preserve the experiments:

- Plain re-entry catches two of the three targeted failures but accepts the
  Daffodil fragment; all three initial legitimate controls survive.
- Showing the original text beside the revision regresses both a bad repair
  and a legitimate control: the model judges the wrong version. Not shipped.
- A repair-only contrast between fragments and complete statements fixes the
  targeted semantic decision, but initially causes invalid JSON serialization.
  Those exhausted retries are failures, not passing judgments.
- Aligning the instruction with the named JSON response shape eliminates that
  observed serialization failure. One case requests prior facts; the initial
  harness stops as inconclusive rather than fabricating them. The next run
  serves the actual read-only historian at N−1, saving the complete payloads.
- Final `v5-live`: all **three targeted bad repairs rejected 3/3**, all **four
  legitimate controls accepted 3/3** (one held out). The additional held-out
  Ch34 pronoun-only notebook sentence is still accepted 3/3 despite the
  standalone-proposition requirement. Overall this is **7/8 cases**, not 100%
  repair accuracy; do not hide the failed case or expand the success claim.

The pilot runs the actual production review controller, tools, schemas, seed,
and default-on configuration, with live calls on every repeat (generated
cache files moved into the private audit directory between repeats). First
request bytes/key order match the frozen `v1` requests except for the explicit
repair instruction, verified for all six initial cases. This is **not** an
exact historical full-component replay: the old reviewer never saw repaired
wording. Repair/evidence/adjudication provenance is frozen; the endpoint heading
is reconstructed from chapter-visible designation enums and prior retrieval is
read-only current N−1 state. No final chapter publication was exercised.

Independent Jev checks inspect the same bounded source/claim without the local
verdict or expected label. All six initial cases receive the expected choice
in every three-repeat audit arm. Jev also accepts the held-out complete control,
but misses the pronoun-only notebook sentence 3/3, with provider confidence
0.95–0.97. Agreement and high confidence do not certify the stricter standalone
prose requirement. Confidence remains diagnostic, not publication authority.
The source-cache correction is mechanical: it preserves model
request/tool bytes and fixes a reproduced omitted dependency on neighboring
blocks. `COMPONENT_REVIEW_CONTEXT_CACHE=0` and
`CLAIM_GROUNDING_VERIFY_REVISIONS=0` retain explicit legacy A/B paths.

Advisory review: the same terminal owner and transport retries are reused;
unchanged claims have no extra model traffic; IDs, endpoints and exact source
cannot change during wording repair; new-entity dependency pruning is not
reapplied to a claim-only subset; valid negative judgments are never retried.
Successful/negative traces remain private and inspectable, and chapter errors
retain their cause. Migrations, destructive operations, reader UI and model
switches are N/A. Accepted risks: a reviewer can still accept a bad rewrite;
the grounding selector and separate initial judgment remain legacy ownership
debt; a blocked repair still needs intervention; total non-promotional cost and
reader quality remain unmeasured by these case tests.

Verification for this checkpoint: **926 tests pass, 3 skipped**; ingest
typecheck, Astro check (0 errors/warnings, 2 existing hints), production build
and whitespace checks pass. The extended typed audit runs successfully against
the existing Ch105 corpus without writing records. The standing combined
identity gate again passes **17/17 blocking cases, three repeats each**; the
known Ch26 Klein/priest diagnostic remains wrong. No fresh ingestion,
historical repair, model switch or runtime Jev opt-in was performed.

## September 20: one source-aware claim owner

The fresh run stopped in Chapter 1 on a valid Hermes-language fact. The
component reviewer inspected the full target block and accepted it; a later
verifier saw only a predicate fragment and rejected it. The repair repeated
the original text, which a capitalization heuristic rejected as containing an
uncovered `The Hermes`. No claims were published. The private trail preserves
the complete failure in `failed-ch1-diagnosis-20260920`.

Removing the second judge alone was not sufficient: the reviewer accepted a
wrong-owner control. A wording-only trial did not fix that; repeating the
whole manifest beside source fixed ownership but regressed a false-title
control. None of those intermediate arms shipped. The final change keeps only
the existing subject card beside observation/detail evidence and explicitly
includes embedded names/titles in the existing review instruction. It then
removes the second verifier, repair and lexical veto from the default flow.
There is no new pass, response schema, confidence threshold or repair loop.
The executable flag/rollback contract is in [pipeline.md](./pipeline.md).

The production controller passed **9/9 cases, three repeats each (27/27)**:
the original Hermes claim, an unsupported addition, a wrong-page binding,
the historical Leumi/title failure shape and its legitimate paraphrase, plus
held-out language, genuine-title and actor/possession controls. The original
Hermes request was first replayed byte-exactly; both production request turns
of the changed controller match the passing experiment's ordered bytes. Other
cases are explicitly source-bound reconstructions/counterfactuals, not claimed
to be exact historical requests. Private fixtures, failed arms, complete tool
traces and results live under `single-claim-owner-*` in `.data/jev-audit/`.
The initial isolated fixtures measured decisions without their new-entity
dependencies. A subsequent full handoff replay retained the identity mentions,
verified every outgoing request against the three saved live trajectories,
and proved accepted claims survive while rejected claims do not. This used
recorded responses, not another 27 model generations. The rollback controller's
two request turns also match the original failed run byte-for-byte.

Independent Jev evaluation agreed on **8/9 cases, three repeats each**. It
incorrectly accepted the Leumi false-title control in all three repeats; the
local owner rejected it. This disagreement remains in
`single-owner-independent-20260920`; neither unanimity nor Jev confidence is
publication authority. This is a bounded regression battery, not a claim that
all ownership mistakes or extraction omissions are solved.

Advisory review: one existing semantic owner, exact source and registry IDs,
unchanged relationship requests/tools and fail-closed retries; the source-tool
payload and instruction participate in cache identity. Defaults bypass the
old judgment cache and prior-name lookup without modifying them. Publication
provenance records both the owner flag and effective gate state. No migration,
corpus deletion, model switch, new remote production call, UI change or
historical repair. Old code remains only for the required A/B rollback.
The full suite passes **1,000 tests (3 skipped)**, ingest typecheck and build
pass, and Astro check reports zero errors/warnings with three existing hints.
The combined identity release gate passes **17/17 blocking cases, three repeats
each**; the pre-existing Ch26 Klein/priest diagnostic remains wrong. Full output
is retained in `single-owner-joint-gate-20260920.log`. No resolver changes were
made in this checkpoint.
