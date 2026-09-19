# Case-tested pipeline remediation

Hayden requested addressing the diagnosed failure families before the expensive
next ingestion run (2026-09-19). This is the worklist and evidence log, not the
executable state map; [pipeline.md](./pipeline.md) owns current behavior.
The previous validated checkpoint is `31021db`. The Chapter 290 corpus remains
unchanged. Case results are not a corpus-wide error-reduction percentage.

## Work and release gates

| Work | Evidence / current state | Gate before enabling |
| --- | --- | --- |
| Extraction failures becoming empty passes | Implemented default-on stop; legacy rollback retained | Transport-level tests: 4 attempts, valid empty control, no failed cache artifact |
| Failed component-kind review continuing with an unreviewed kind | Implemented stop under semantic-review flag | Retry tests, trusted-boundary failure, successful cache/resume and legacy controls |
| Malformed grounding batches fabricating semantic rejections; failed grounding becoming accept-all | Implemented exact index coverage inside generation retry and fail-closed transport behavior | Missing/duplicate/foreign indexes, recovery, no failure cache, valid verdict controls |
| Rejected claims publishing with reduced confidence; unchecked rewritten claims | Unrepaired rejection now blocks by default; semantic verification of rewrites still pending | Preserve private work, semantic validation of repairs, no bypass through confidence |
| Revolver / role-holder identity conflation | Private representation experiments running | Exact ordered audit requests, nearby legitimate continuations, 3 unanimous repeats, combined gate; then full owner/controller replay |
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
