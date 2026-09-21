# Established-potion kind scope replay

## Decision

Adopt the narrow prompt clarification described in the
[component-kind stage](./pipeline.md#component-kind-review-component_kind_review-default-on).
The existing typed `priorOrInitialKind=potion` selects relevant context; the
model still decides whether source establishes a changed kind. No extra model
call, semantic parser, validator, output field, retry or acceptance authority
is added. `COMPONENT_KIND_POTION_SCOPE=0` restores every previous prompt byte.
The selected prompt participates in cache identity and source fingerprints.

This is independent of the unaccepted comparison-based identity owner. It
does not repair published kind assignments or certify a fresh ingestion run.

## Recorded failure and controls

The Chapter 7 replay accepted prior component `p23`, review referent `r28`,
with kind `potion`. Its source mentions the potion's formula, but does not
establish a Sequence rank in the supplied window. The old kind prompt changed
it to `sequence` in three exact-request repetitions. The 31B offline teacher
made the same error; larger-model identity results did not certify its kinds.

The frozen request is under private audit directory
`focused-identity-production-coreference-context-fX7Gtb`, file
`chapter-7-0-request-62.json`. The replay reconstructs the accepted partition
from its original fixture, candidate mapping and recorded identity decisions,
then asserts the original wire bytes, including key order, prompt, schema,
model, seed and generation options. Cache operations are memory-only; corpus,
receipts and publication are not called. Model: `gemma4:26b-mlx`, temperature
0, seed 42, output ceiling 8,192.

The first broadly inserted instruction fixed this failure but changed the
legitimate person control to `unknown` in all three repetitions. That arm was
rejected. Only the already-typed potion context receives the adopted clause;
all other kind prompts are unchanged. This is not source-word routing or an
instruction to preserve every potion unconditionally.

The battery contains the recorded failure, six standing controls (physical
item, formula, two ranks, person and language), and two explicitly
counterfactual controls that set the accepted prior kind to potion while
retaining the standing explicit rank/recipe source. Both legitimate changes
remain possible. Expected labels are not included in model requests.

| Live actual-controller arm | Result |
| --- | --- |
| Previous prompt | 24/27; only the recorded failure fails, 3/3 |
| Typed-context prototype | 27/27 |
| Implemented default-on flag | 27/27 |

Every case runs three times. Each evaluation completed in one call. The
implemented A/B run repeats all 54 old/new requests and checks each against
its corresponding prototype wire before sending it. The target rollback
also matches the original recorded request exactly. These are kind-stage
checks, not complete chapter or identity-review acceptance.

Private artifacts under `.data/jev-audit/`:

- `potion-kind-scope-I6s6k5`: initial response-only probe. Its first scorer
  incorrectly rejected evidence on unchanged kinds. The original report is
  retained; `initial-production-rescore.json` in each controller run applies
  the actual default-on keep-evidence validator (old 0/3, new 3/3).
- `potion-kind-controller-kz33RL`: rejected broad instruction, including the
  person regression.
- `potion-kind-controller-vnNrfc`: typed-context prototype, ordered base and
  effective requests, raw responses, complete results and harness snapshot.
- `potion-kind-controller-jS7a80`: implemented flag, same artifacts and
  byte-equivalence assertions; old 24/27, default-on 27/27.

Reproduce using the retained private fixtures, with no ingestion worker.
Pin the historical 26B model explicitly now that the local default is 31B:

```sh
OLLAMA_EXTRACTION_MODEL=gemma4:26b-mlx SCOPE_KNOWN_POTIONS_ONLY=1 PRODUCTION_SCOPE=1 bun .data/jev-audit/replay-potion-kind-scope-20260921.mjs
OLLAMA_EXTRACTION_MODEL=gemma4:26b-mlx bun .replay-component-kind.mjs --runs 3
```

## Jev cross-check

All 27 bounded Jev evaluations completed through AI Gateway with the existing
no-training policy; none had publication authority. The initial nine lacked
the project's custom ontology (especially its Sequence-potion naming rule),
so their disagreement is not a clean classifier failure measurement.
Artifacts: `potion-kind-audit-cases-aCUiKO` and
`potion-kind-scope-audit-20260921`.

A second A/B adds the verbatim old/new production ontology excerpt to the
same three packets, with unchanged held-out labels: 18 evaluations in
`potion-kind-policy-audit-20260921`, cases `potion-kind-policy-cases-8YCZz3`.
The original-policy target remains unstable; the scoped policy gets it right
3/3. Both policies retain the legitimate recipe change 3/3. However, the
scoped policy makes Jev incorrectly preserve potion on the explicit rank
control 3/3, while the old policy answers that control correctly 3/3. The
local production model preserves that control in both tested arms.

Thus this is a validated **local-model** prompt fix, not a model-independent
remedy or a reason to replace kind review with Jev. Jev does not unanimously
verify the battery; its confidence and agreement are not an acceptance gate.
Any future Jev kind owner needs its own combined replay and controls. The
CLI's nonzero exits reflect held-out expectation failures, not request errors.

## Engineering checks and limits

The standing 18-case kind gate passed three repetitions (54/54). Focused
prompt/controller tests passed 7/7; they cover every enum, exact rollback,
unchanged user/schema payloads, cache reuse and old/new cache separation.
The full suite passed 1,046 tests, zero failed, one skipped; JSON is retained
as `potion-kind-full-tests-20260921.json`. Ingestion typecheck, production
build and `git diff --check` passed.

Advisory review: ownership, scoped typed inputs, provenance, cache identity,
private evidence, adjacent controls and rollback checked. Only prompt context
changes; retry lifecycle, concurrency, database mutations, migration, backups,
reader UI and GitHub actions are N/A. Performance is not the goal: this adds
one short instruction only for eligible potions, with no extra calls. Accepted
risks: the prior kind itself can be wrong, a different source may still cause
a model error, and separate formula/potion/rank objects can remain missing or
mispartitioned upstream. No result here measures whole-corpus accuracy.

The worker remains stopped at published/reader Chapter 7 with failed Chapter
8. The broader identity gate and a new bounded run remain necessary before a
reader-quality claim; Hayden's visual pass remains the next reader check.
