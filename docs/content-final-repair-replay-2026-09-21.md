# Content-final repair replay

## Decision

Keep schema repair inside the shared content-final controller. After a repaired
answer, the application can supply new required source and require another
answer. Previously that answer inherited an exhausted repair budget. The
scoped correction renews one schema repair when required-work state changes
and gives the model concrete schema paths and allowed values. It never coerces
an answer, changes identity judgments, or increases whole-operation retries.
The [pipeline map](./pipeline.md#retry-state) owns the executable limits.

This is independently validated transport work, not acceptance of the
experimental comparison-based identity owner. Its caller opts into
`contentFinal`; existing tool-committed agents are unchanged. The comparison
owner's rollback disables this path, and shared transport source participates
in that owner's cache/publication fingerprint.

## Recorded failure and controls

All artifacts below are private under `.data/jev-audit/`. The local model is
unchanged. Requests preserve production ordering, schema, tools and seed;
cache/receipt effects are memory-only. No corpus writes occur.

- Original failure: Chapter 4, referent `r43`, in
  `focused-identity-production-coreference-breadth-diagnostic-SDhUtP`.
  `same_object` was repeatedly generated in a `new | unresolved` field.
  An initially repaired answer failed again after required source confirmation.
- Renewal alone (`focused-identity-production-progress-repair-exact-Kz8cx2`)
  completed only two of three repetitions. Rejected as the complete remedy.
- Renewal plus concrete issues
  (`focused-identity-production-progress-issues-repair-Xa116e`) replayed the
  first 60 wires byte-for-byte, then completed the target through the actual
  controller **3/3** with three live calls per repetition.
- A forced historical-failure replay
  (`focused-identity-production-progress-issues-forced-failure-TRQ7PP`) supplied
  the first 65 recorded responses, including the second malformed answer.
  All request fields were verified except the explicitly added schema-issue
  suffix on three repair-history requests. One live recovery call then
  completed the target **3/3**. Frozen responses are failure injection, not
  evidence that the changed prompt would naturally produce those responses.
- In both batteries, the following referent's candidate state contains exactly
  the three expected kingdom occurrences (`b9`, `b33`, `b92`) on the same
  object, with no additional members. This checks entity continuity, not just
  syntactic acceptance.

The harness intentionally stops before `r44`; it does **not** complete the
chapter. Its injected stop is wrapped by the transport as a network error,
with `boundaryReached:true` retained separately. No provider request is made
for the stopped referent. This must not be reported as a real outage or full
chapter pass.

The rollback replay (`focused-identity-recorded-R2San0`) verifies all 47
historical request bodies and original decisions/failure across Chapters
1, 2, 3 and 8 byte-for-byte. Unit controls cover changing versus unchanged
progress, legacy callers, tools closed during repair, schema feedback and
bounded failure. The shared transport tests pass **44/44**, typecheck passes,
and `endpoint-repair-full-tests-20260921.json` records **1,034 passed, zero
failed, three skipped**.

## Engineering review and limits

One existing controller still owns protocol and repair; semantic authority,
source boundaries, model selection, turn ceiling and retry count are unchanged.
Private traces retain failed responses. No new production Jev call, database
schema, publication path, or prose rewrite is introduced. Database migrations,
destructive recovery and UI review are N/A.

Accepted risk: progress keys denote controller states, not monotonic semantic
progress. Oscillating states can renew repair, still bounded by the existing
turn ceiling. The local server does not guarantee grammar enforcement. This
fix removes one demonstrated failure mode, not every malformed response or
the separate persona/formula identity errors. Full-chapter breadth and the
combined semantic gate remain required before ingestion.
