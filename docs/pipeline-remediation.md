# Case-tested pipeline remediation

Hayden requested addressing the diagnosed failure families before the expensive
next ingestion run (2026-09-19). This is the worklist and evidence log, not the
executable state map; [pipeline.md](./pipeline.md) owns current behavior.
The initial audit checkpoint is `31021db`; failure handling was checkpointed
in `ea0390b`. The Chapter 290 corpus remains
unchanged. Case results are not a corpus-wide error-reduction percentage.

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
| Lost endpoint context and missing connections | Still pending | Reconstruct the rejected proposals, route repair to the owning stage, invalidate dependent decisions |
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
below; these repair checks remain available only in the explicit legacy arm.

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
