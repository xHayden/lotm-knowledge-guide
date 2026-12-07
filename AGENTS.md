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
rebuilds wipe the audit rows it was built from) and converge it first. Its
fixture carries source excerpts, so it lives in the private, git-ignored
`.data/replay-fixtures/` directory, never in the tree. That gate replays
per-referent resolver requests, so it covers only the windows-off arm; for
`IDENTITY_BATCHED_WINDOWS=1` the standing gate is `.replay-batched-gate.mjs`
(windows and heading-collision requests; see "Batched joint gate" in the
pipeline map for its coverage gaps).

The combined gate uses the production request builder, including response-enum
ordering before display-card sorting. Include the private item-continuity
fixtures with `--cases .data/jev-audit/item-continuity-cases.json` when running
the gate from the repository root (adjust the path if running through a package
directory). See `docs/pipeline-remediation.md` for the complete command and
remaining diagnostic cases. Never treat a three-field replay parser as validation
of the item resolver's five-field contract.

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
reader projection. Under the batched identity arm the resolver rows are
placeholders; read that command's per-chapter `batchedIdentity` instead
(per-referent window, meaning, decision, comparison rows, uncompared prior
cards, and three mechanical routing flags that judge nothing). With `--details`, the chapter report also includes the
latest stored private chapter referent assignments and complete tool trace.
Selected-entity details also expose the original stored identity's occurrence
and nonidentity history, separately from the reader's canonical page ID.
Follow its coverage/provenance gaps and the [audit route](./docs/pipeline.md#audit-route);
this is not a complete claim-remapping inventory or semantic certificate.
`audit:db -- --chapter N --claims [--status S1,S2] [--entity <slug>]` lists the
chapter's stored claims and component-review decisions with owner, predicate,
status, decision/rationale and block IDs (no source text); it joins a claim to
a decision only on a unique exact evidence span and kind. `audit:trail --
--proposals --session ID --chapter N` lists recorded extraction proposals,
recall-gap dispositions and each observation's `entityRef` binding. Sections a
pre-migration-40 run database lacks read as "not present in this schema".
The source-aware component review owns claim support and ownership, with its
subject card beside the evidence. There is no later fragment-only verifier or
lexical repair veto; follow the component decisions and complete source-tool
trace. Jev remains an independent read-only diagnostic, not a second
publication authority.
For new default-on runs, accepted entity/designation mentions belong to the
identity review, not the downstream fact review. Its handoff IDs are recorded
as `identityOwnedCandidateIds` in the private semantic-validation trail. An
absent second claim-review verdict for those IDs is intentional; follow the
original identity decisions and exact evidence instead.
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

# Jev audit harness

New executions retain a default-on private decision trail for future Jev
audits. Use `pnpm audit:trail -- --chapter N --out .data/audit-bundles/NAME`
and `--verify .data/audit-bundles/NAME` to export and inspect it without model
calls. `--request UUID` with `--verify` reconstructs exact ordered request
bytes into a new private `--out` directory; it never sends them. Read
[Private decision trail](./docs/decision-trail.md) for cache-origin links,
incremental failure records, backup requirements and explicit coverage gaps.
Preserve `.data/model-audit/` alongside DB backups. `MODEL_AUDIT=0` disables
observation only. Missing legacy origins and unfinished records are not clean
audits; request reconstruction is not a claim of deterministic model output
or safe automatic replay of stateful tools.

Jev is TypeSafe AI's structured evaluation model, accessed through Vercel AI
Gateway as `typesafe-ai/jev` using AI SDK `experimental_evaluate`. It evaluates
shared evidence against typed choice/boolean/score questions and returns
answers and probabilities; it does not generate explanatory prose. See
[the Jev guide](https://www.langchain.com/blog/building-a-harness-with-jev)
and [our audit workflow](./docs/jev-audit.md).

**Cost, December 2026:** Jev is no longer free, and Gateway chat models
(Luna) were always billed. Paid Jev and Gateway runs are optional diagnostics.
Before one, estimate its cost from measured receipts
(`node scripts/model-spend-ledger.mjs`) and get Hayden's approval. Prefer local
models for offline validation. `.env.local` selects local models; a Gateway
run needs an explicit, approved override. Earlier approvals for broad or
repeated Jev use were tied to promotional pricing and have lapsed.

Use `pnpm audit:jev` for read-only historical failure classification. Categories
cover object-instance conflation, role-holder capture, impersonation/persona
conflation, missing connections, prose reference corruption, designation
fragmentation, and formula/potion/Sequence conflation. An independent
`unclassified_problem` question routes other defects for expert review.
No classification or probability can publish, merge, retract, rename, repair,
or otherwise change corpus state.

Start with `pnpm audit:jev -- --controls`. Use `--reported --query formula`
for Hayden's September 2026 examples, `--sample N` for discovery, and
`--source-chapter N` for source-first omission checks. Follow leads with
`--inspect-only --trace-chapter N`, retaining
complete private traces. A full trace export and its smaller model packet have
different coverage: only the supplied packet was inspected by Jev.

When a Jev audit is approved, each packet runs at least three times. Preserve disagreements, abstentions,
probabilities, exact requests, provider metadata, usage, and errors in ignored
`.data/jev-audit/` directories. They contain copyrighted source and private
model traces: never commit or expose them through the reader. Validate source
spans and IDs mechanically; semantic judgment remains the model's job.
Inspect positives AND negatives: measured failures include stable false
positives, false negatives, and contradictory independent answers even after
simple controls pass. Unanimity measures stability, not accuracy.
For a narrow identity comparison, explicitly bind both endpoints in the
question using their supplied occurrence/block and candidate designations;
do not rely on a generic reference to "the candidate" in a large state packet.
Validate the wording against both false-merge and valid-continuation controls.
This changes what Jev is shown, never turns name strings into identity rules.
See the endpoint-binding experiment in the audit workflow for measured limits.
Audit naming admission separately from reader identification: a legitimate
personal-name alias can still erase a needed qualified heading. Include
non-person names, homonyms, and an initially unnamed entity that receives a
name later in the same chapter. A correct contextual-only verdict must not
remove that entity or make its first occurrence supply an unnecessary alias.

Report earliest *observed* chapter/stage separately from a proven origin.
Story chronology, ingestion timestamps, Git history, and historical rebuilds
are different axes; missing pre-rebuild traces cannot be reconstructed by
assertion. Audit replays are not production-model replays and cannot replace
the standing joint gate. Jev is observational for now; replacing an
authoritative component requires separate implementation and the production
failure/control replay requirements above. Read actual Gateway cost metadata
rather than assuming promotional pricing lasts.

Broad Jev use was approved only for the September 2026 promotional audit; that
approval has lapsed. With external data-sharing scope and a cost estimate
approved, `--all-entities --source-range START:END` audits a full prefix.
`--cases FILE` runs bounded decision experiments with expected labels excluded
from model state. Keep provider confidence separate from choice probability
and from source epistemic status. Calibrate by task and held-out examples;
high confidence in needing inspection is useful, not a reason to force an
identity decision. Candidate pipeline roles include context/tool routing,
identity proposals, atomic ownership/support decisions, and span/recipe
verification. Replace a validated bounded owner rather than adding a second
authority. See [measured findings](./docs/jev-audit-findings-2026-09-19.md).

Hayden's production target is approximately **$10 for a full run**, not $10
per chapter or audit slice. Budget against non-promotional prices and measured
usage, including retries and repairs; do not treat today's zero charge as the
future cost. Use one normal production evaluation, shared context for related
bounded questions, change-local work, and targeted evidence retrieval. The
three/ten-repeat batteries are offline validation, not a mandatory production
multiplier. Preserve the existing transport retry contract. Confidence may
route inspection after task-specific calibration; it must not force a merge,
silently discard knowledge, or bypass review when the budget is exhausted.
Benchmark total projected cost and quality on a meaningful chapter range
before claiming the full-run target is met.

The production `JEV_CLAIM_SHADOW` pilot is explicitly opt-in and observational:
it evaluates support, ownership and structure inside component review, saves
typed suggested repair routes, and never changes acceptance or identity. See
the current pipeline map for prefix consent, traffic caps, caching and retry
behavior. Offline validation may lift its traffic cap only with an explicit
audit-only override and an approved cost estimate; production stays bounded
single-pass work. This is not yet an automated repair
loop or proof of the $10 full-run budget.

For a future production flag-and-repair loop, route findings to the existing
owning stage and invalidate decisions dependent on changed evidence or identity
partitions. A Jev flag is not itself a repair; confidence is not permission to
publish. Include existing remote article generation in the full-run budget.
Keep model capability tests, production-parser compatibility checks, and exact
production/controller replays distinct when considering a local-model switch.
Exclude diagnostic case names and correctness/counterfactual labels from
blinded evaluation state, not just the explicit expected-answer field. Use
shared question wording for failure/control pairs. Preserve unsuccessful arms:
measured Jev role-resolution controls can change from correct to false splits
under neutral question wording, so broad identity authority is not validated.

# Training-data curation and local benchmarking

Use `pnpm audit:trail -- --verify BUNDLE --training-inventory --out
.data/training-audits/NAME` to inventory recorded chat candidates without
model or corpus writes. See [training-data audit](./docs/training-data-audit.md).
Keep exact requests, raw responses, operation/controller outcomes, semantic
judgments, and training approval distinct. A successful operation, valid JSON,
published claim, or unanimous Jev answer is not a gold training label.
Jev may classify, select, and evaluate candidates; a generative local teacher
produces proposed corrections. Retain the original and corrected response,
source/request hashes, teacher model digest, and independent review lineage.
Following Hayden's September 21 approval, local `gemma4:31b-mlx` is the text
generation default for pipeline work and offline teachers, not only identity
review. Hayden also approved local 31B for chapter recaps and entity digests;
their shared writer selector includes boundary, lazy, backfill and ask-tool
recap paths. `READER_LOCAL_WRITER=0` explicitly restores the former Gateway
writer, not an automatic fallback. The interactive ask agent and Jev remain
separate. Existing stored prose is not rewritten by a model-setting change.
The local digest writer disables thinking after its recorded failure/control
replay (`READER_DIGEST_LOCAL_NO_THINK=0` restores `low`). Do not apply that
setting to recaps or other stages by analogy; the recap comparison had mixed
results and was not adopted. See the 31B validation record for both arms.
Vision and embeddings retain their separate models. Selecting 31B is
not a completed semantic gate: retain recorded failures and controls, validate
the combined configuration before restarting ingestion, and keep generated
training candidates separate from approved targets. Set
`OLLAMA_EXTRACTION_MODEL=gemma4:26b-mlx` for historical 26B rollback replays;
never silently replay a different model under the old label.
The September 19 writer approval covered one
completed batch of 24 Gateway generations, not recurring remote tests or
teacher generation. Existing approved Jev audits remain separate. See
[curation replay findings](./docs/training-data-curation.md) for the bounded
pilot, rejected changes, and remaining training-approval gates.
Never train on a failed assistant action as a positive target; it can remain
context for a separately verified recovery action.

Keep provider metadata and auxiliary/encrypted reasoning out of portable targets
and blinded judging packets; preserve the originals in the private wire archive.
An API receipt may omit malformed native output discarded by the model server.
Retain a scoped, correlated parser-failure artifact when available, and otherwise
record that gap rather than treating the empty response as an intentional answer.

Reserve benchmark and joint-gate cases against training. Related trajectories,
retries, overlapping source, entities, and counterfactuals must not cross
train/test splits. Teach evidence-conditioned behavior, not later book facts;
chapter-gated prompts cannot prevent spoilers memorized during fine-tuning.
Verify applicable model/data/provider training rights before an actual run or
export. Keep all source-bearing examples and teacher outputs private.

Benchmark raw JSON compliance separately from the existing production parser,
semantic accuracy, and native-tool/controller success. Record exact weights,
quantization, runtime, sampling, context, cache state, failed attempts, and
end-to-end latency. A warm prefix can survive a timed-out prefill: that later
completion is not a cold result. Do not infer a runtime-only speedup when the
weights or quantization also changed. Offline teachers and benchmarks do not
change the production model, stage authority, or production spending policy.

# Validation and checkpoints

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
