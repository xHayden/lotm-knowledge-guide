# Reader identity authority audit — 2026-09-21

## Finding and correction

The reader had a second identity authority: matching multi-token names of the
same kind could merge otherwise disconnected entities. Four lexical guards
reduced known collisions but did not establish that two names had the same
referent. The guards also read later name rows without a chapter bound, so a
future designation could split a previously merged earlier-chapter page.
The original implementation is recoverable in `41b072f`; its heading guard
followed in `a49dcf9`.

The default now uses only active, published, chapter-visible, confirmed
identity edges to form components. It does not delete, retract, supersede,
rename, or reassign any entity, designation, or claim. This is removal of a
projection-side semantic shortcut, not another model pass or a new name
heuristic. The [pipeline map](./pipeline.md#9-reader-projections) owns the
default-on flag and explicit rollback contract.

This shared selector serves reader pages, topics, search and graph endpoints.
The historian already disabled the shortcut for fact-component expansion, but
its search and neighbor presentation still inherited the reader default.
Editorial page inputs explicitly disabled it. The correction makes the
default consistent across those paths; it does not change prompts or schemas.

## Evidence and validation

- Seventeen identity tests pass. New resolver-level tests use real Drizzle SQL
  generation and row decoding with supplied database results. They cover
  disconnected equal names, confirmed identity edges, chapter/book/publication/
  active-adjudication query predicates, absence of the unbounded name query,
  future-row isolation, explicit rollback, and existing caller/env opt-outs.
- The rollback test reproduces the future-row defect: adding a Chapter 20
  designation changes component membership at Chapter 4. The default never
  queries those rows. SQL assertions verify eligibility predicates; the test
  double does not pretend to execute PostgreSQL filtering.
- A repeatable-read, read-only transaction compared both settings for every
  current boundary from Chapters 1–7. Topic payloads, complete source-ID maps,
  identity resolutions and graph payloads were identical at all seven
  boundaries. The Chapter 7 comparison includes 137 source-topic rows. Private
  payloads and comparison results are in `reader-ledger-authority-1czstA` under
  `.data/jev-audit/`; the helper and summary describe the exact settings.
- That comparison uses current adjudications, not historical database
  reconstruction. It establishes no changed historian presentation inputs for
  the current failed run; it does not certify every older corpus. Existing
  frozen model replay requests are unaffected. The standing combined model
  gate remains required before any ingestion restart.
- The full suite recorded 1,043 passing tests, zero failures and one skipped
  test in `reader-ledger-full-tests-20260921.json`. DB and ingestion typechecks
  and the application build passed. No model calls, cache/receipt writes,
  migrations, corpus repairs or new ingestion were needed for this fix.

## Advisory engineering review and limits

Ownership and stable IDs: reviewed. One ledger component selector now owns
identity across its consumers; names remain presentation and retrieval data.
Privacy/spoiler boundaries: the default no longer reads unbounded names for
component assembly. Existing chapter-gated edge and designation eligibility
is unchanged. Retry/async lifecycle and model output contracts: N/A. Database
migration, destructive recovery and UI changes: N/A. Query cost: the default
removes one full name-table read per identity resolution; no latency gain is
claimed without a benchmark. Rollback: tested, with its unsafe old behavior
explicitly documented rather than silently repaired.

Accepted risks: genuine duplicates that lack a confirmed identity link remain
separate; a wrongly confirmed ledger edge still merges its endpoints. This
does not repair the historical Fool/person edge or the city/country entity
contamination. Those require the semantic owner and reversible adjudication,
not another projection override. The larger identity-review split is still
under evaluation and is not certified by these passing reader tests. Hayden's
visual reader pass remains necessary after a meaningful fresh run.

## December 2026: rollback removed

The `READER_LEDGER_IDENTITY_ONLY=0` rollback, `READER_NAME_UNION`, the
`nameUnion` page option and `computeNameUnionGroups` were deleted on
December 4, 2026. No launch used them, and the arm was not spoiler-safe.
The ledger-only behavior described above is now the only reader identity
policy. The same change removed the lexical prose linker
(`READER_BOUND_MENTIONS_ONLY=0`, `READER_CANONICAL_MENTIONS`) and the
`READER_REVIEWED_DESIGNATIONS=0` heading preference.
