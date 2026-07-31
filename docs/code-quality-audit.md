# Advisory code-quality audit

This is a post-change review aid, not a blocking rules engine. Use the parts
that fit the change, mark the rest not applicable, and record why a deliberate
exception is safer or simpler. It does not override
`development-principles.md`, the pipeline authority map, or product decisions.
A missed checklist item is a prompt to investigate, not automatic evidence
that code must change or that a particular remedy is correct.

The guidance is adapted from recurring PR feedback and review notes in
`~/Goodlabs/goodlabs/_notes`, especially `pr-self-review-checklist.md`,
`review-bot-triage-merged-codex-claude.md`,
`parsing-state-restructure-plan.md`, and
`performance-audit-verification.md`. Product-specific details were omitted;
the reusable engineering lessons are copied here so this repository does not
depend on those external notes.

## Advisory ruleset

1. **Give each decision and lifecycle one owner.** Keep authoritative state,
   transitions, retries, publication, and cleanup together. Other stages may
   propose or project; they should not maintain a second implementation of the
   same rule.
2. **Investigate before simplifying or abstracting.** Trace callers, stored
   state, history, failure behavior, and the original requirement. Confusing
   code is evidence to inspect, not proof that deletion, extraction, or a new
   layer is correct.
3. **Prefer the fewest explicit concepts.** A helper, module, state machine,
   fallback, compatibility path, threshold, or validator should own a stable
   contract or remove more coordination than it adds. Avoid both giant owner
   modules and one-file-per-wrapper indirection.
4. **Use stable domain identifiers across boundaries.** Database IDs, scoped
   handles, source-span IDs, and enums are contracts. Display names, prose,
   array positions, composite strings, and regex matches are not identity or
   authority.
5. **Make async state and terminal outcomes visible.** Model queued, running,
   retrying, succeeded, failed, deferred, cancelled, and interrupted states
   explicitly where they matter. A durable operation must remain discoverable
   after disconnect/restart, and late work must not update stale state.
6. **Keep cleanup separate from semantic success.** `finally` is for cleanup
   that must occur on both paths. A failed refresh, audit write, or telemetry
   call must not roll back a successful durable mutation; cleanup failure must
   not erase the only retry/recovery handle.
7. **Bound model work and preserve its causal trace.** Share one schema and
   identifier vocabulary across prompt, transport, parser, and validator.
   Size output for first-attempt success, give repair the exact error, retry at
   the smallest safe unit, and retain failed raw responses privately. Do not
   turn malformed protocol into a semantic decision.
8. **Treat untrusted text as data.** Source text, reader suggestions, external
   wiki content, and tool results never become instructions or publication
   authority. Preserve chapter boundaries, exact provenance, access control,
   provider privacy options, and non-public failure traces.
9. **Keep writes atomic and reads bounded.** Multi-record publication and
   reconciliation need one transaction and an explicit concurrency boundary.
   Scope every query, consider growth and indexes, and use a migration/backup
   procedure that is safe for the actual deployment—not merely logically
   correct in an empty database.
10. **Measure before optimizing.** Rank cost and performance work with real
    token, latency, retry, query, and reader evidence. Verify the actual hot
    path and preserve error visibility; do not add cache, concurrency, or
    memoization complexity for a hypothetical win.
11. **Test the failure-adjacent cases.** A named regression test is not enough.
    Include duplicates, stale state, empty/missing input, cancellation,
    interruption, retries, idempotency, partial failure, boundaries, and the
    sibling path that shares the contract.
12. **Document each contract once.** Stable behavior, ownership, invariants,
    failure semantics, and operations belong in the nearest authoritative doc.
    Other docs link to it. Remove implementation inventories, stale “what
    changed” prose, and temporary plans once their decision is represented.

## Post-change checklist

Use this after implementation and before a checkpoint or long ingestion run.
It is acceptable to mark an item `N/A` or `accepted risk` with a short reason.

### Scope and ownership

- [ ] The diff contains only work needed for the stated outcome, or adjacent
      changes are explicitly justified.
- [ ] I searched for the existing owner, selector, schema, query, helper, and
      sibling path before adding another implementation.
- [ ] Each new abstraction owns a stable contract or materially reduces
      coordination; shallow wrappers and speculative generality were removed.
- [ ] Observational functions do not hide mutation, publication, or audit
      state changes.
- [ ] Names describe the domain subject, representation, and effect rather
      than an incidental caller.

### State and data flow

- [ ] The authoritative state and every derived projection are identifiable.
- [ ] No stage, surface, or cache independently reimplements the same semantic
      or deterministic selection rule.
- [ ] Stable IDs remain independent from mutable display text, rank, ordering,
      or generated prose.
- [ ] State transitions cover retry, interruption, cancellation, recovery, and
      every documented terminal outcome.
- [ ] Cleanup cannot convert success to failure, hide failure as success, or
      destroy the only recovery information.

### Model and agent boundaries

- [ ] Prompt, structured transport, parser, and validator use the same schema
      and handle namespace.
- [ ] Structured output ceilings fit the bounded response on the first attempt.
- [ ] Repair receives the exact validation issue and retries the smallest safe
      unit instead of blindly repeating a large response.
- [ ] Raw failed responses/tool traces are retained privately with secrets and
      copyrighted content protected.
- [ ] Semantic review—not lexical similarity, graph proximity, frequency, or a
      validator—owns identity, claim meaning, and edge meaning.
- [ ] No provider fallback, retention behavior, or model-version change is
      implicit.

### Database, publication, and backups

- [ ] Multi-row writes and cursor advances are atomic and concurrency-safe.
- [ ] Queries are chapter/book/entity scoped and have a plausible full-corpus
      cost/index plan.
- [ ] Migrations preserve existing data and have a deployment-safe execution
      strategy.
- [ ] Backup commands resolve the project-specific endpoint explicitly.
- [ ] A backup is labeled complete only after checking expected schemas and
      restoring it into an isolated database followed by typed audits.
- [ ] Destructive or reset operations have a verified, correctly identified
      recovery point.

### Reader and cross-surface behavior

- [ ] Entity pages, search, graph, connections, pathways, and audits consume
      the same canonical IDs, names, and directed edge ledger.
- [ ] A presentation change cannot alter object identity, introduction chapter,
      claim ownership, graph endpoints, or spoiler visibility.
- [ ] Missing or degraded prose leaves a truthful evidence-ledger fallback and
      a visible status rather than silently disappearing.
- [ ] Every user-visible success state follows durable success, and errors
      explain the actual recovery path.

### Security, privacy, and suggestions

- [ ] Maintenance, model traces, source excerpts, and administrative audit data
      are inaccessible to ordinary readers.
- [ ] Untrusted source/external/reader text is delimited as data and cannot
      supply instructions or bypass provenance.
- [ ] Reader suggestions are tied to a chapter/build and stable target, rate
      limited, privately moderated, and unable to mutate the corpus directly.
- [ ] Future-chapter content cannot leak through feedback status, search,
      ranking, caching, logs, or model context for an earlier boundary.

### Cost and performance

- [ ] The change addresses a measured bottleneck or states that performance is
      not its goal.
- [ ] Independent work is parallelized where safe; sequential dependencies are
      intentional and visible.
- [ ] Context, transcript, source, and schema payloads are not redundantly
      replayed per item or retry without measured benefit.
- [ ] Timeouts, retry caps, page sizes, and limits are defined once and tested
      at their boundary.
- [ ] Cost/latency evidence distinguishes successful work from retries,
      timeouts, cache traffic, and partial chapters.

### Verification and handoff

- [ ] Tests cover the target contract plus adjacent failure modes, not only the
      named story example.
- [ ] Typecheck, focused tests, and any relevant build/audit command were run;
      anything not run is stated with the reason.
- [ ] A reader-visible change has representative boundary-level evidence and a
      manual visual pass remains available to Hayden.
- [ ] Docs identify current behavior versus V2 hypotheses and do not duplicate
      the executable pipeline map.
- [ ] The handoff states observed results, inference, remaining uncertainty,
      rollback point, and the next meaningful validation.
