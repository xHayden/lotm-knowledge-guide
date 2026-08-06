# Project working agreement

Read [Development principles](./docs/development-principles.md) before changing
the ingestion, identity, graph, article, search, or audit pipelines.
[Current pipeline](./docs/pipeline.md) is the sole executable state map; update
it in the same change whenever stage ownership, retries, or publication flow
changes.

The default goal is a useful, spoiler-safe, reader-ready run across a meaningful
chapter range. Do not optimize for a perfect four-chapter fixture. Prefer
removing complexity and clarifying ownership over adding a special case,
natural-language parser, threshold, pass, or invariant.

# Determinism boundary

Language judgment is the model's job, never code's. Deterministic code may
decide only MECHANICAL facts: exact string equality, retrieval and ordering,
counting, chapter gating, and schema-shaped values (enum labels, predicates,
name kinds the model itself emitted). Code must never decide whether two
designations denote the same referent, whether a phrase is a name or a
description, whether a claim is entailed by its evidence, or author/strip/
rewrite prose on its own authority. When the model gets such judgments wrong,
fix what the model is SHOWN (candidate representation, ordering, prompt
wording, demonstrations — each validated by replaying the audited failure
against the live model) rather than overriding what it decides. A deterministic
check may SELECT or ROUTE work to a model judgment; it may not be the judgment.
The local model stays: treat its failures as structural input problems first,
and validate any proposed remedy against the recorded failure before shipping.

Never drop a genuinely real entity or claim. Retraction/supersession through
the claim-adjudications ledger is the only removal mechanism, is reversible,
and requires verifying the knowledge exists elsewhere (or is a regenerable
derived artifact) before use. Gate new behavior on authoritative decision
paths behind a default-on env flag whose "0" restores the previous behavior
for A/B.

# Validating model-facing changes

A change to what the model is shown (cards, prompts, demonstrations, ordering)
is validated by REPLAYING the recorded failure it claims to fix: reconstruct
the exact production request from the audit rows (`entity_resolution_decisions`
candidate sets plus source blocks), with production key order, prompts,
demonstrations, tool definitions, and seed — psql's jsonb alphabetizes keys and
that alone can flip a marginal decision, so key order is part of the request.
The battery must include CONTROLS: the legitimate decisions nearest the failure
shape, which must not flip.

Single-arm validation is not sufficient. Flag arms interact: a concept-salience
arm and a current-continuation arm each passed alone, and their combination
silently reverted the validated fix — current-chapter cards carry no claim
records, so the concept framing made an exact-name current card read as
unestablished and the model minted the duplicate again. Only a JOINT gate over
the combined default-on configuration caught it, one prompt clause fixed it,
and the rebuild would otherwise have shipped the regression. Before any run
that depends on layered flags, run the standing joint gate
(`.replay-joint-gate.mjs`, frozen fixture with its own DB provenance because
rebuilds wipe the audit rows it was built from) and converge it first.

Two scoring rules from measured failure: temp-0 same-seed generation is
nondeterministic on marginal packets (observed 1-in-8 and 1-in-3 flips on
byte-identical requests), so every replay case runs at least 3 times and passes
only unanimously; and score decisions at ENTITY level, not handle level — a
decision that reaches the expected entity through a different candidate handle
(a same-chapter referent chaining to the same prior) is correct, and
handle-level scoring reports false regressions. Document residual marginal
cases honestly instead of chasing them with remedies the evidence does not
support.

After a meaningful ingestion run, let Hayden perform a visual reader pass
before treating individual page symptoms as implementation requirements.
Investigate the resulting cluster of missing entries, duplicate names, wrong
connections, missing connections, claim ownership errors, and weak articles
through stored model outputs, complete private tool arguments/results,
receipts, claims, identity edges, and reader projections. Fix the earliest
shared structural cause.

Prefer the typed, read-only `pnpm audit:*` commands over ad hoc database SQL.
Use `pnpm audit:resolutions -- --chapter N --suspects --tools` for resolver
decisions, candidate sets, and complete historian tool arguments/results, and
`pnpm audit:db -- --chapter N --entity <slug> --details` for the corresponding
reader projection. With `--details`, the chapter report also includes the
latest stored private chapter referent assignments and complete tool trace.
Use the experimental
`pnpm audit:review -- --chapter N --tools` for a read-only, tool-using semantic
probe of the final private Chapter N corpus. It records complete tool payloads
in its output, validates every cited ID and source quote against what the
reviewer actually inspected, and never publishes or repairs claims. It is not a
completeness certificate: treat validated findings as diagnostic leads. If a
diagnosis repeatedly requires a manual SQL query,
extend the closest typed audit command and test that capability before
continuing. Keep audit code outside ingestion, publication, repair, and reader
authority; it observes the pipeline and never changes corpus state.

Use Git for recoverable checkpoints. Commit a validated structural change
before starting a fresh ingestion run. Do not rewrite or discard Hayden's
changes.

After implementing meaningful work, run the relevant parts of the advisory
[code-quality audit](./docs/code-quality-audit.md). It is a review checklist,
not a blocking ruleset: mark irrelevant items `N/A`, document accepted risks,
and do not add code or validators merely to satisfy the checklist.

Blocking model transport, empty-response, output-budget, and schema-generation
failures receive three whole-operation retries before stopping the pipeline.
Do not retry deterministic evidence, provenance, schema-history, spoiler, or
database-invariant failures.
Size bounded structured-output ceilings for a successful first attempt.
Ollama may stop early, while a retry repays prompt ingestion and generation;
repeated output-budget exhaustion calls for a larger initial ceiling, not an
intentional retry strategy.

# GitHub interaction preferences

- Never post or reply to GitHub PR/issue comments, resolve review threads,
  request reviews, assign reviewers, approve, merge, or otherwise perform
  social/review actions on Hayden's behalf unless Hayden explicitly asks for
  that exact action in the current request. Reviewing comments and changing
  code to address them does not authorize responding to or resolving those
  comments.
