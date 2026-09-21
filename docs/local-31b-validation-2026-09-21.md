# Local 31B generation configuration and validation

## Approved scope

Hayden first approved an identity-only trial, then explicitly approved using
31B moving forward to collect better data. The configured local semantic-text
model is now `gemma4:31b-mlx` across pipeline stages and offline teachers.
This uses the existing single-model setting, not a new router or fallback.
The [pipeline map](./pipeline.md#model-transport-boundary) owns that contract.
Ingestion has not been restarted and no corpus record has changed.

Both `config/runtime-defaults.json` and the local environment select 31B;
`.env.example` matches. The installed model digest is
`637cc0ff15709212de4aa694be67e3af5e80533ca538c86ad69c53c511e40840`.
The local server advertises completion, tools and thinking for this model,
not vision. Vision retains `gemma4:26b-mlx`, and embeddings retain
`qwen3-embedding:8b` with 1,024 dimensions. Gateway configuration, source
sharing consent, Jev authority and remote writer authorization are unchanged.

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
- Full unit suite: 1,047 passed, zero failed, one skipped. Private JSON:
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
- The live resolver gate is being evaluated; full identity/controller
  validation remains separate from these focused checks.

No new model selection is a claim of higher quality on every task. The broader
comparison owner remains unaccepted for ingestion until its combined semantic
gate passes. Existing mixed prior identities are not automatically repaired
by changing weights. A backed-up fresh run and Hayden's reader pass remain
necessary before a reader-quality or full-corpus cost claim.

## Advisory engineering review

One existing setting owns the local text-model selection. Configuration,
rollback, cache/provenance separation and the test harness's actual model
selection were checked. No prompts, semantic rules, generation ceilings,
retries, remote policies, database records or publication flow changed in this
configuration patch. Migrations, destructive recovery, UI and GitHub actions
are N/A. Accepted risks are slower local work, model-specific regressions and
incomplete semantic coverage; replay results must report those rather than
quietly changing gold or reverting to 26B mid-operation.
