# Local 31B generation configuration and validation

## Approved scope

Hayden first approved an identity-only trial, then explicitly approved using
31B moving forward to collect better data. The configured local semantic-text
model is now `gemma4:31b-mlx` across pipeline stages and offline teachers.
This uses the existing single-model setting, not a new router or fallback.
The [pipeline map](./pipeline.md#model-transport-boundary) owns that contract.
The model-selection and replay work changed no corpus records. The subsequent
September 22 experimental restart authorization is recorded below.

Both `config/runtime-defaults.json` and the local environment select 31B;
`.env.example` matches. The installed model digest is
`637cc0ff15709212de4aa694be67e3af5e80533ca538c86ad69c53c511e40840`.
The local server advertises completion, tools and thinking for this model,
not vision. Vision retains `gemma4:26b-mlx`, and embeddings retain
`qwen3-embedding:8b` with 1,024 dimensions. Hayden subsequently approved
switching the separate recap/digest writer to local 31B as well. The shared
writer selector now covers boundary, lazy, backfill and ask-tool recap paths;
the interactive ask agent and Jev remain unchanged. Source-sharing consent
and Jev authority are unchanged; there is no renewed remote writer test batch.

Rollback or an exact historical 26B replay explicitly sets
`OLLAMA_EXTRACTION_MODEL=gemma4:26b-mlx`. The standing resolver gate previously
hard-coded 26B and now reads the same configured local model and endpoint as
ingestion. Raw archived requests remain authoritative about which model was
actually evaluated. Existing model-aware cache and provenance keys already
isolate the two configurations; no new cache, schema or migration is needed.

## Evidence boundary

The earlier [identity experiments](./identity-review-split-experiment-2026-09-20.md)
include three completed hybrid 31B Chapter 7 replays that correct both naming
continuations. Their first 25 responses were fixed 26B history, not fresh 31B
work. Those checks are promising evidence, not a clean complete-chapter
benchmark or all-stage acceptance. The archived teacher runs also predate the
subsequent [potion-kind prompt fix](./potion-kind-scope-replay-2026-09-21.md).

New validation uses the actual configured model, current combined prompts,
source-reviewed failures and controls. Expected labels stay outside model
requests. All generated audit candidates remain private and reserved against
training; successful JSON, a completed operation, repeated agreement, and
Jev confidence do not turn them into approved training targets. See
[training-data curation](./training-data-curation.md).

## Current checks

- Configuration tests: 4/4, including explicit old-model override and unchanged
  vision/embedding settings.
- Ingestion typecheck and production build pass.
- Initial model-selection unit suite: 1,047 passed, zero failed, one skipped. Private JSON:
  `.data/jev-audit/local-31b-full-tests-20260921.json`.
- Kind controller: **63/63**, all 21 cases unanimous over three repetitions.
  This includes all 18 standing cases, the exact recorded formula-context
  failure and two explicitly counterfactual prior-kind controls. All 27
  requests from the smaller prior battery match their validated 26B wires
  with only the model changed. Every evaluation completed in one call. Model
  digest verified before and after. Complete ordered requests, raw responses,
  results, fixtures and harness are in private
  `.data/jev-audit/local-31b-kind-o9fqpN`. Summed operation time is 327.7 seconds,
  including warmed repetitions; this is not a cold throughput comparison.
- Resolver first-response gate: **16/17 blocking cases converge**, plus the
  existing nonblocking diagnostic passes; all three repeats agree at entity
  level. The one remaining failure is the frozen b84 binding discussed below.
  Across all 18 cases this is 51/54 successful evaluations, not a production
  accuracy estimate. Three exact archived responses plus 51 live requests
  make up this completed Node run. Its exit code is 1, correctly reflecting
  the unconverged gate; full identity/controller validation remains separate.

### Resolver audit correction and runtime limit

The first run, `local-31b-resolver-S5T61I`, completed the Chapter 42 b80 case
three times. 31B selected `current:43`, an already-audited chain to the correct
Leonard entity. The standing grader only listed those equivalent handles for
the neighboring b84 case and incorrectly reported three failures for b80.
The two frozen cases contain byte-identical candidate cards for all six
documented chains, with the same expected prior root. The proof is retained
in `leonard-root-score-proof-xP3lnr`. The grader now applies those existing
entity-level mappings to both cases; no expected entity or model input changes.
The wrong Klee and conjoined-name candidates remain excluded.

That Bun 1.2.22 run then timed out after 254 seconds on its first b84 request,
before a response was available. The initial b80 request spent 222.0 of its
223.3 server seconds evaluating 26,825 input tokens; warm repeats took about
one second. These are not interchangeable throughput measurements. The
original wrapper's `completion.json` says exit code 0 because its `finally`
ran before an uncaught exception set the process exit status; the actual
process failed with `TimeoutError` and the full gate did **not** complete.
The original files are retained. The wrapper now records exceptional
completion as failed and preserves error name/message/cause as well as stack.

The continuation uses Node 22.16, the ingestion runtime, with the existing
production chat's 15-minute whole-request ceiling on the audit call. This
changes no production transport deadline. Bun also has a separate socket idle
timer; do not confuse an idle timeout with the operation's explicit deadline
([Bun fetch timeout reference](https://bun.com/reference/globals/BunFetchRequestInit/timeout)).
`local-31b-resolver-PwX7q6` reuses the first three completed responses only
after verifying exact request bytes; the corrected grader returns 3/3 at
entity level. Its remaining requests are live. They may benefit from the
failed request's partial prefill and are not a new cold benchmark. Frozen
expected labels are unchanged and this is not three additional generations
of the first case.

The b84 continuation selects `current:62` in all three live responses. Unlike
the first scorer defect, this candidate's frozen historical chain really does
point to Klee. Its source occurrence can denote Leonard while its historical
filing destination is wrong. The independent b80 replay proposes a corrected
chain, but that correction is not part of b84's frozen prefix. Do not silently
accept the old binding or pretend this gate is a sequentially rebuilt chapter.
The b84 gate remains failed under its declared historical bindings; the effect
of a corrected prefix requires a separate production-controller test.

Jev separately evaluated source-occurrence identity and historical destination
on the two cases: two packets, three repetitions, four questions across the
pair. All twelve answers agree with held-out labels: both selected source
occurrences denote Leonard, but the b84 stored destination does not. Artifacts:
`local-31b-binding-cases-zqqOhQ` and `local-31b-binding-audit-20260921`.
That first packet wording called a separate replay's result a "correction",
which was an avoidable correctness cue. A neutral repeat removes that wording
without changing source, bindings, questions, or expected labels:
`local-31b-binding-cases-wDTLcr` and
`local-31b-binding-neutral-audit-20260921`. All twelve answers still match;
retain the first batch as a wording-limited diagnostic, not a blinded control.
This is read-only diagnosis, not a publication gate or validated training set.
Confidence remains separate (the supported b80 destination has relatively low
confidence despite being correct). Training review must distinguish a source
interpretation mistake from inherited binding contamination instead of
labeling every failed trajectory step as a bad language-model answer.

No new model selection is a claim of higher quality on every task. Before the
September 22 experimental-run authorization below, the broader comparison
owner remained unaccepted for ingestion pending its combined semantic gate.
Existing mixed prior identities are not automatically repaired
by changing weights. A backed-up fresh run and Hayden's reader pass remain
necessary before a reader-quality or full-corpus cost claim.

### Binding follow-up and fresh controller trial

Five mechanical tests now exercise `resolveInventoryEntities` itself with
explicit model decisions: a same-window chain to either supplied prior root,
a resolved chain across a chunk boundary, an unresolved predecessor, and a
model-selected new homonym. The returned review assignments and recorded audit
destinations follow the newly selected root. The wrong-root control also stays
wrong: code does not repair identity from a name. Across chunk boundaries,
resolved entries sharing a reference combine into one candidate, so old
candidate handles cannot simply be reused. The focused resolver suites pass
37/37 and ingestion typechecking passes.

This supports the explanation for the Leonard continuation but is **not** an
exact sequential Chapter 42 model replay. It does not change the standing
gate's frozen gold, waive that gate, or prove that all rebuilt earlier choices
and candidate packets remain the same. No production behavior changed.

A bounded fresh Chapter 7 identity-and-kind controller trial started at
2026-09-21 23:02 UTC. It uses the configured 31B from its first response, the
current combined comparison owner, frozen historical source/drafts/candidates
and prior tools, and the existing v14 entity-level controls. Up to three fresh
repeats run sequentially; controller failure or a failed blocking semantic
check stops the trial. There is no archived response prefix or transport
prompt patch, and no cache, publication, ingestion, or training-target write.
This is not fresh inventory extraction or a rebuilt Chapter 1–7 history.

Private job metadata and eventual completion status:
`fresh-31b-controller-job-jEpNm1`; ordered requests, complete responses and
controller results: `focused-identity-production-fresh-31b-55Vz84`, both under
`.data/jev-audit/`. The job preserves a source snapshot, before/after model
digest checks, and a real exit status. The harness now also records transport
exceptions with their nested causes. At launch, no completed repeat is claimed;
inspect the job's completion and per-repeat results before acceptance.
The 0–50 ingestion run remains stopped.

Advisory review: this follow-up adds contract tests and private read-only
diagnostics, not another semantic owner or production fallback. Production
schema, prompts, retries, publication, database migration, UI and destructive
recovery changes are N/A. Historical-prefix limits and incomplete controller
coverage remain explicit accepted risks, not passing results.

## Advisory engineering review

### September 22 experimental restart

The fresh Chapter 7 identity-and-kind trial completed **three repeats, 9/9
identity checks each (27/27)**. They used 64, 62 and 64 model calls, taking
39.6, 43.5 and 46.8 minutes. The job finished at 2026-09-22 01:11:54 UTC with
exit code zero and the expected 31B digest. This is not whole-book accuracy.

After explicit discussion of the Chapter 42 frozen-binding failure and the
missing exact sequential replay, Hayden instructed a fresh start. The target
remains Chapter 50. This authorizes **one backed-up experimental run despite
that validation gap**; the standing gate remains 16/17, not relabeled as
passing, and the ordinary gate policy is unchanged. The comparison owner is
checkpointed exactly as tested; 21 snapshotted package/config files match.
Earlier broader semantic limitations remain in the experiment report.

Restart checks: **1,075 unit tests passed, zero failed, one skipped**;
ingestion typechecking and production build pass. The stopped corpus contains
published Chapter 1–7 and the failed Chapter 8 attempt. Its 39 application
tables were dumped and restored into an isolated local database; all counts
and the typed Chapter 7 detailed audit match. Private recovery directory:
`.data/run-archives/pre-restart-20260922-Cz7Ojw`. It preserves the source,
model/cache/log/audit archives, verification, code and explicit authorization.
Read its reset receipt and live worker status for completion; authorization
alone does not mean the reset or launch occurred.

Restart advisory review: scoped reset under the compiler lock only after
verified recovery; accounts, administrator/correction records, migrations and
Supabase infrastructure retained; private original trails retained; caches
moved aside rather than deleted. No new production prompt, semantic rule,
retry, schema, UI or paid writer fallback is introduced. Audit capture remains
default-on. The accepted gate exception is specific to this experiment;
reader review, broader accuracy and full-run cost remain unproven.

### Model configuration review

One existing setting owns the local text-model selection. Configuration,
rollback, cache/provenance separation and the test harness's actual model
selection were checked. No prompts, semantic rules, generation ceilings,
retries, remote policies, database records or publication flow changed in this
configuration patch. Migrations, destructive recovery, UI and GitHub actions
are N/A. Accepted risks are slower local work, model-specific regressions and
incomplete semantic coverage; replay results must report those rather than
quietly changing gold or reverting to 26B mid-operation.

### Subsequently approved local recap/digest writer

The old boundary stage, app and recap backfill each pinned Gateway. They now
share `readerContentModelConfig`; app and backfill reuse the same environment
assembly. Local generation does not require a Gateway key and does not pass
Gateway credentials or database settings to the model. `READER_LOCAL_WRITER=0`
restores the previous explicit remote writer and missing-key gate. The ask
agent's own model remains remote, but its recap-generation tool uses the local
writer. There is no automatic paid fallback.

Two stored-prose metadata sites incorrectly preferred any configured Gateway
model even if the active provider was local (and could label Gateway's default
as the local model). Both now use the transport's existing `chatModelIdentity`.
Historical rows are neither relabeled nor regenerated. Prompt/schema, source
selection, evidence-length policy, writer output ceilings, retry boundaries,
concurrency and fail-soft publication behavior stay unchanged. No migrations,
source mutation, reader UI redesign or identity authority are involved.

The focused routing/provenance suite has 25 passing tests: no-key local paths,
explicit remote rollback, local model overrides, correct stored model labels,
publication gating, stage disabling, failure without remote fallback, and
independent ask-model selection, plus the local digest thinking rollback.
Three app-configuration tests run in Node to
exercise the actual backfill environment branch rather than Vite's static
environment snapshot. Typechecks pass for ingestion and reader generation;
Astro check has zero errors and three pre-existing hints.

Final full unit suite: **1,070 passed, zero failed, one skipped**, recorded in
`.data/jev-audit/local-31b-final-tests-20260921.json`. Ingestion and reader-gen
typechecks and the production build pass after the digest-only policy change.

Two read-only local writer arms completed: four previously audited digest
inputs and two complete chapter-recap inputs, three repeats each. Ordered
source, current prompt/schema and schema key order were checked against
archived wires before sending; production local transport, structured parser,
retries and the existing 180-second writer timeout were exercised. All 18
operations in each arm eventually completed, but first-call outcomes differ:

| Stage / thinking arm | Completed | One-call completions | Total calls | Summed operation time |
| --- | --- | --- | --- | --- |
| Digest / original `low` | 12/12 | 5/12 | 21 | 736.2 s |
| Digest / `false` | 12/12 | 12/12 | 12 | 72.8 s |
| Recap / original `low` | 6/6 | 5/6 | 7 | 460.6 s |
| Recap / `false` | 6/6 | 3/6 | 9 | 164.3 s |

The second arm asserted **exact first-request byte equality with only `think`
changed**, including model, source order, prompts, schemas, key order, seed
and output ceilings. Raw requests, responses, failed first answers, repairs,
whole-operation retries and before/after model digests remain in
`local-31b-writers-vnsIiE` (`low`) and `local-31b-writers-fYbC8R` (`false`).
Times include warmed repeats and repairs; this is not a cold throughput
benchmark. No GPU model tests ran concurrently with these writer arms.

Adopted **only for local entity digests**: `READER_DIGEST_LOCAL_NO_THINK=1`,
with `0` restoring the exact prior `low` policy. Gateway digests are unchanged.
No prompt, parser, token ceiling or retry was added. Unit coverage checks the
actual generator's options and stored provenance. The recap arm was not
adopted: all three Chapter 2 trials needed a repair where the original arm
needed none, and semantic results remained mixed. Faster generation alone is
not sufficient reason to change that stage. All recaps still use local 31B
under the approved provider switch, with their original thinking policy.

Blinded Jev reviewed each unique final-output packet three times, retaining
lineage for all generated repeats: 19 packets including four controls for
`low`, 15 for `false`. The four faithfulness controls (supported sparse prose
and deliberately unsupported properties) matched all 12 expected answers in
each batch. The no-thinking digests retain the supported sparse properties
and ritual quantities, order and qualified effect; all three richer character
outputs still receive unsupported-content flags. All final generated outputs
in both batches were judged adequate in coverage and free of padding, but
recap faithfulness includes failures and disagreement. These are diagnostic
judgments, not independently verified accuracy labels or approved targets.

Direct inspection also finds risks beyond JSON: synthesis can attach language
learning to university studies without that link in the supplied ledger.
Some recaps in **both** arms frame Chapter 2 as another awakening although its
supplied opening continues an already-awake character's reaction. Existing
ledger contamination is separate: repeating its uncertain ritual purpose or
mixed character identity is not evidence the writer independently verified
the source. Retain these as curation/audit leads; none of the replay outputs
is approved for training. No generated prose was published.

Complete Jev packets and results are `local-writer-jev-cases-0s9XmE` /
`local-writer-jev-low-complete-20260921` and `local-writer-jev-cases-8r1ylQ` /
`local-writer-jev-off-complete-20260921`. An earlier seven-output partial probe
is retained as `local-writer-jev-cases-WnazpK` /
`local-writer-jev-low-partial-20260921`, explicitly incomplete. Its generated
lineage reused the `id` key for the original case rather than the packet;
the complete manifests distinguish `packetId` and source `id` and supply the
correct exact-state correlation, without changing old requests or judgments.
Across all three writer Jev batches: 132 successful evaluations, 484,938 input
tokens, 22,305 output tokens, $0 reported actual charges and $0.020367396
reported market cost. These repeated offline audits are not production work.

Advisory review: one shared provider selection replaces three remote-only
assemblies, existing chat identity owns provenance, and the rollback is
explicit. The digest-only generation policy is an evidence-backed exception
to leaving all writer sampling settings unchanged; it has its own default-on
rollback, with no story-specific rule or additional semantic authority.
Accepted risks are local throughput/contention and cold recap
latency, not a claimed speedup. Existing caches intentionally retain prior
prose; the switch applies to new/stale work. Migrations, destructive recovery,
UI changes and GitHub actions are N/A. Full ingestion remains stopped pending
the separate identity/controller validation.
