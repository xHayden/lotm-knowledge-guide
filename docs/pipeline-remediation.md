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
| Rejected claims publishing with reduced confidence; unchecked rewritten claims | Unrepaired rejection now blocks by default; semantic verification of rewrites still pending | Preserve private work, semantic validation of repairs, no bypass through confidence |
| Revolver / role-holder identity conflation | Item-only comparison contract implemented; role/person changes still experimental | Exact production-builder/adapter replay: gun failure + 6 item controls + legitimate role introduction + 9 standing controls, each 3/3; final chapter reviewer not replayed |
| Impersonator versus original person | Still pending | Separate original-person inventory and occurrence ownership; preserve legitimate actor-address controls |
| Lost endpoint context and missing connections | Still pending | Reconstruct the rejected proposals, route repair to the owning stage, invalidate dependent decisions |
| Formula / potion / Sequence and ingredient alternatives | Still pending | Preserve subject and AND/OR structure without a prose parser; exact source and reader representation tests |
| Language variants / uncertain equivalence | Unresolved evidence, not an automatic merge | Source-backed equivalence or explicit uncertainty, with distinct-variant controls |
| Lexical semantic overrides | Still pending | Recorded affected rows + controls before removing legacy overrides |
| Forced-length prose and total production spending | Still pending | Sparse/rich article replays; all producers share contract/cache identity; non-promotional full workload accounting |
| Jev flags becoming bounded repair work | Shadow only | Calibrate typed outcomes; one decision owner, change-local cache invalidation, bounded correction; no confidence-only approval |

## Private identity experiments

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
omission, rewrite-verification and spending work is still open.
