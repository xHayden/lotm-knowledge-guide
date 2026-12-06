# Development principles

## The goal

Build a useful, spoiler-safe knowledge tracker that can complete a meaningful
chapter range and support the actual reader workflow:

1. encounter a term while reading;
2. search any chapter-visible name for it;
3. reach one coherent article;
4. understand what is known at the current chapter; and
5. inspect a chronological, evidenced learning history and useful connections.

Breadth and reader usefulness come before perfect extraction. A safe incomplete
article may show its validated ledger and a warning. A false merge or future
leak may not publish.

## Default problem-solving loop

1. **Checkpoint first.** Start from a known Git commit. Commit a validated
   structural change before a new destructive or long-running ingestion trial.
2. **Run enough corpus to learn something.** Prefer a meaningful bounded run,
   normally 10–30 chapters, over repeatedly perfecting a tiny fixture.
3. **Use the reader as the quality surface.** Let Hayden visually inspect the
   run before converting isolated symptoms into code changes.
4. **Audit the real reasoning path.** For the reported sample and neighboring
   failures, inspect exact source blocks, raw model candidates, complete private
   historian tool arguments/results, resolution receipts, validation verdicts,
   published names and claims, graph edges, identity components, snapshots, and
   final reader queries. Hashes and aggregate counts are not enough.
5. **Cluster symptoms.** Compare missing entries, duplicate or poor names,
   false and absent connections, wrong claim ownership, sparse articles, and
   search failures. Look for the earliest shared authority or data-flow error.
6. **Simplify before extending.** Remove inverted authority, duplicated logic,
   natural-language string repair, unnecessary state, and speculative
   invariants before adding a pass, parser, threshold, exception, or database.
   Each semantic decision should have one clearly named owner.
7. **Make the smallest structural correction.** Add regression coverage for
   the contract, not a named book example; validate types, schema, tests, and
   build; commit; then run again.

Blocking model operations retry up to three times after their initial attempt.
Retries reset invocation-local state, use a distinct deterministic seed when
the selected transport supports one, and emit content-free attempt telemetry
plus private failed-agent traces. Network/request failures, empty responses,
exhausted output budgets, and invalid generated structured output are
retryable. A malformed tool call receives one in-context argument-repair
opportunity before a whole-operation retry. Evidence, provenance,
spoiler, source, migration, and database-invariant failures are deterministic
and fail immediately, even when encountered while serving a model tool.
Keep durable diagnostic codes bounded, but never discard the private causal
trace: unwrap library and database adapters through their `cause` chain and
record the complete structured hierarchy in the private decision trail and
retain the compiler log. See [Private decision trail](./decision-trail.md)
for capture and backup guarantees and explicit gaps.
Every structured semantic chat operation receives its exact final JSON Schema
in the prompt as well as the structured transport contract. Keep every check
of generated decisions—cardinality, supplied handles, required tool coverage,
and generated protocol—inside that whole-operation boundary.
A whole retry must reset invocation-local tool state. Cache only after those
checks pass. Do not add a second protocol-repair call after the retry group or
silently convert exhausted invalid output into a semantic decision in an
authoritative stage. The one deliberate exception is the non-authoritative
per-referent resolver: when a single referent still exhausts its retries on a
retryable failure, degrade only that referent to an unresolved draft (logged,
uncached) rather than stopping the chapter, because the complete identity review
re-adjudicates that draft and one referent must not be able to wedge the corpus.
Handles are generated against a per-referent enum, so this path is for residual
transient failures, not routine wrong answers.
The initial output ceiling must fit the bounded contract, including any
reasoning tokens charged against a remote model's completion budget. A local
Ollama model can finish before the ceiling while a retry repays the prompt and
generation cost; repeated length failures on either transport are a
budget-sizing defect rather than a normal control-flow mechanism.

Semantic text chat selects one transport for a run: local Ollama/Gemma by
default or Vercel AI Gateway when explicitly configured. Vision and embeddings
remain local. The active provider, model, and Gateway reasoning policy
participate in cache identity and model provenance; credentials never do.
There is no compiler-level local/remote fallback. Remote mode necessarily
sends source excerpts, prompts, accumulated tool history, and tool results to
Vercel and its selected upstream provider. Gateway calls explicitly opt out of
prompt training; zero-data-retention is an external team policy and is not
silently assumed by the compiler.

This is deliberately “grug-brained”: make the data flow visible, keep the
contracts few, and prefer a system that completes and can be inspected over one
that is theoretically elaborate but never reaches a useful corpus.

One semantic owner does not require one large model call. When replay shows
competing tasks or an overloaded packet, that owner may use two or more
focused calls along explicit task, type, or source boundaries. Compare the
combined outcome, controls, retries, and total tokens before adopting the
split. Do not add a second acceptance authority or a universal extra pass
merely to split work. Production costs remain bounded even when offline Jev
testing is temporarily free.

## Authority map

| Decision | Owner |
|---|---|
| Chapter visibility | Source provenance and database query boundary |
| Prior-topic lookup | One mandatory, bounded Chapter N−1 candidate tool |
| Initial entity extension or creation | One pre-claim, mention-and-candidate-set-bound tool-using resolver |
| Final private Chapter N object partition | One complete semantic review over every original referent; focused model comparisons own equivalence, and the controller assembles only those explicit decisions |
| New fact support and ownership | One tool-bound component review plus exact Chapter N evidence |
| Relationship endpoints | One tool-bound edge-component review |
| Designation identity and kind | The complete pre-claim assignment review |
| Source-attested entity/designation acceptance | The same pre-claim identity owner; claim review cannot veto these mentions again |
| Article collapse | One resolved object, except an explicit later confirmed-identity event |
| Canonical heading | Pure chapter-gated hierarchy over source-attested designations; a joined persona never heads its person bearer's page |
| Article prose | Replaceable projection over the validated ledger |
| Extraction correction | Append-only retract/supersede adjudication |
| In-story uncertainty | Chapter-stamped epistemic relationship, never silent merge |

No projection or weaker generated pass may overturn reviewed ledger state.
Initial referent resolution is deliberately revisable while Chapter N remains
private. Inventory emits every source designation as an independent referent;
it has no authority to attach an alias, title, persona, short form, or later
name to another object. A compatibility alias is promoted to an independent
referent before resolution. The chapter identity owner reviews every original
referent through focused same-object comparisons against earlier reviewed
chapter objects and its own bounded prior candidates. Exact source remains
candidate evidence; an earlier model's broad interpretation must not replace
it. Read-ahead source and optional prior facts/neighbors remain available.
The source-local proposal is explicitly reviewed, not accepted as authority.
Later names can continue earlier descriptions and introduce a prior anchor
through that later referent's own candidate set. The controller assembles only
model-declared equivalence, preserves unresolved referents, and never decides
identity from prose. Full chapter completion is required before downstream
materialization; partial progress is private and auditable. The executable
contract and retries are documented in [Stage 4](./pipeline.md#4-complete-pre-claim-assignment-review).
Every published designation, including a new root, is classified before
claims are authored. Within an already-reviewed new-object component, trusted
code folds one non-generic kind over `unknown`/`other` and falls back to
`unknown` on conflict, so root direction has no classification authority.
Claim review may then reject unsupported facts and relationships but cannot
silently repartition objects, veto accepted mentions, or reclassify designations.
An approved mention remains useful even without a surviving fact; downstream
cleanup must not erase it based on a missing proper name or claim count.
Generated prose cannot rename an entity or
reassign a reference.

Candidate generation proposes work; one tool-bound semantic component review
owns its terminal acceptance, rejection, or deferral. Do not layer an
independent, tool-free second opinion over already accepted claims. The
reviewer must be able to inspect exact source, the resolved object's eligible
designations and facts, and prior facts or neighbors when needed. Resolved edge
endpoints are supplied in the manifest. Trusted code validates only exact
evidence, supplied IDs, provenance, visibility, response cardinality, tool
coverage, and database invariants. Required source-tool coverage is
controller-owned: an early model final receives the exact missing candidate
indexes in the same invocation before any whole-operation retry.

Deterministic mention, designation, and relationship detectors may create
diagnostic signals or proposal work. They never have semantic publication or
veto authority. A valid semantic `defer` leaves only the affected component
unpublished. A missing, duplicate, foreign, or contradictory disposition is
instead a protocol failure: repair it in-context, then retry the whole
operation three times, then stop the chapter. Never fabricate `defer` from a
failed protocol. Compact dispositions, rationales, and successful traces
belong in the database audit ledger; complete failed-agent traces go to the
private run log, and successful model artifacts remain content-addressed.

Normal mention continuity is first proposed per referent. A complete
chapter-level review then assigns every original referent
`existing | new | unresolved` before claim extraction. Only an affirmative
final `new` begins a private Chapter N object; `existing` binds the occurrence
to its target and stores a designation only when the identity owner admits
one; `unresolved` publishes nothing. Exact-name
equality, containment, proximity, kind, and retrieval score never decide that
assignment. Database IDs are allocated only after this reviewed partition and
claim review. There is no routine post-publication duplicate reconciler. An
explicit later identity revelation may publish a chapter-stamped
confirmed-identity event, while uncertainty remains a relationship between
separate entities.

Every admitted designation assigned `existing` by the complete identity review
extends the resolved object. Contextual references retain their entity binding
and exact source without becoming reusable names; unnamed real entities retain
model-approved qualified provisional labels. At reader boundary N, the latest eligible source-attested
primary `name` is the heading; if no primary name exists, the latest eligible
provisional or secondary designation is the fallback. In a joined component
that holds a person-kind member with such a primary name, persona
(`identity`-kind) names are secondary and never the heading. Aliases, titles, and
translations remain searchable but do not replace an established primary
name. This projection has no mutable preferred flag, book-specific identity
policy, token-length rule, or generated prose override.

## Research and perfection

Use research to choose between architectural options or address a repeated,
measured failure class. Time-box it. Research is not a substitute for examining
the actual model calls and corpus records, and it must not delay a useful run
while isolated examples accumulate.

Do not claim exhaustive extraction, perfect entity resolution, or complete
article quality. Prefer explicit terminal outcomes—published, incomplete,
unresolved, quarantined, failed—so the pipeline can continue and repair can
operate later.

## Visual-pass protocol

After a bounded run, report the boundary reached and obvious safety/health
failures, then pause broad semantic tuning for Hayden's visual pass. Record his
examples as an audit set. Do not patch each named example independently.
Trace several examples end to end, produce a shared-cause table, and propose
the simplest authority or contract change. A spoiler leak or destructive data
bug is the exception and should be stopped immediately.

## Completion test

A change is progress when it makes the next meaningful run simpler, safer, more
observable, or more reader-ready across a class of topics. Passing a narrow
fixture while adding state, passes, or exceptions is not sufficient evidence
of progress.
