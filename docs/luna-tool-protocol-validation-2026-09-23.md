# Chapter 9 tool-protocol repair

The approved Luna zero–20 experiment published Chapters 1–8, then stopped in
Chapter 9's focused identity owner at referent `r8`. This change resumes that
experiment; it does not reset published chapters or approve training data.

## Diagnosis and scope

Both identity lookup tools advertised every `cN` candidate, but their handlers
accepted different subsets: current-chapter objects versus prior-corpus
anchors. The failed response requested `inspect_candidate` for three prior-only
handles. The shared agent consumed its one argument-repair allowance on the
first invalid call, then threw on the second call in the **same response**,
before the model received any error feedback. All four whole-operation attempts
failed. The generic `OLLAMA_TOOL_ARGUMENTS_SCHEMA_INVALID` label did not mean
Ollama was serving these calls: archived requests name `openai/gpt-6-luna`.

The fix makes advertised candidate enums match existing handler capabilities
and gives one assistant batch its correlated error results before consuming
the single corrective model turn. There is no extra identity reviewer,
semantic override, new whole-operation retry, or provider/reasoning change.
See [current pipeline](./pipeline.md) for ownership and rollback flags.
The [OpenAI function-calling contract](https://developers.openai.com/api/docs/guides/function-calling#handling-function-calls)
informed preservation of per-call result correlation for multi-call responses.

## Evidence and validation

The typed `audit:trail` Chapter 9 bundle verified all 1,417 selected records,
with no integrity/coverage gaps. It includes source, original implementation,
ordered wire requests, responses, and candidate bindings. The frozen fixture
was reconstructed from the original review cache input and typed resolution
audit; manifests and draft decisions were checked against their originals.

The real production comparison controller reproduced the original terminal
failure with **all 25 requests byte-identical**, no live model calls. Live
tests use the original controller prefix and one live target, not a new whole
chapter. At the next referent an intentional audit stop prevents further paid
generation. The resulting network-wrapper diagnostic is not a target failure;
target success requires its durable successful comparison span.

The joint arm permits only the narrower tool enums and their mechanically
derived enum-error diagnostic in the historical prefix. An initial replay
correctly stopped on that diagnostic difference; it is retained, not counted
as a live failure or passing replay. New prior-tool queries use original
candidate membership and a separately recorded, read-only Chapter 8 historian.
They are not labeled historical tool outputs. Model, source, packet/key order,
prompts, demonstrations, limits and reasoning (`none`) otherwise stay unchanged.

Every case ran three times. Identity controls are scored by entity, not
candidate handle; new/unresolved disposition also matters when no existing
object is selected.

| Trial | Result |
| --- | --- |
| Live original `r8` | 3/3 protocol completion; original failure is not inevitable |
| Joint fix, live `r8` | 3/3 protocol completion |
| Exact original bad batch, live correction with batch repair only | 3/3 recovery, no target whole-operation retry |
| Prior person continuation (`r0`) | 3/3 same entity preserved |
| Current marks continuation (`r3`) | 3/3 same entity preserved |
| Distinct murmurings (`r6`) | 3/3 new object preserved |
| Prior ritual continuation (`r7`) | 3/3 same entity preserved |

All four controls use both fixes together. Frozen bad-response reproduction
proves the original protocol defect; these small live samples do not estimate
its natural incidence or establish a statistically measured improvement rate.

Private evidence locations (ignored by Git):

- `.data/audit-bundles/luna-ch9-tool-protocol`
- `.data/luna-ch9-protocol-5dw5pN` — frozen source/candidates/tool results
- `.data/luna-protocol-recorded-VoyT5i` — exact failure reproduction
- `.data/luna-protocol-legacy-HSmbe6` — live original arm
- `.data/luna-protocol-joint-rhIjLK` — first two passing controls and explicit prefix mismatch
- `.data/luna-protocol-joint-C74YQy` — joint fix and remaining controls
- `.data/luna-protocol-repair-forced-vFcBYY` — original bad batch, live recovery

### Limits

“Gray world” remains semantically marginal: original and corrected arms vary
between continuing the existing space and leaving the mention unresolved.
Protocol completion is not a unanimous identity-quality pass. No new semantic
remedy or gold-label change is justified by this protocol experiment.

The separate historical resolver gate remains **8/17**, with the previously
documented unavailable-lookup gap and Hayden's explicit experiment exception.
It is not relabeled as passing. This joint battery covers the changed identity
tool scopes and shared batch repair; it does not replace the historical gate.
See [Luna preflight and authorization](./luna-validation-2026-09-22.md).
All these regression trajectories remain evaluation data, not approved targets
for training. Reader review and later independent semantic auditing remain due.

## Advisory review

The existing identity and transport owners retain authority. Candidate enums
are mechanical capability boundaries, not language judgments. Successful and
failed traces remain private; deterministic historian/evidence failures still
stop immediately. Tool-agent caches and extraction provenance record the batch
flag; comparison caches also record the scope flag. Both default on and have
independent `0` rollback arms. Published Chapters 1–8 are not rebuilt.

Tests cover current-only, prior-only and dual-scope candidates; invalid handles;
mixed valid/invalid JSON and schema batches; duplicate invalid calls; correction
on the next response; repeated errors; trusted failures; default and rollback
behavior. The full suite passed 1,082 tests (three skipped); after adding the
default-arm test and cache provenance, all 131 affected tests and both LLM and
ingest typechecks passed. Diff checks pass.

UI, schema migrations, destructive resets, new concurrency, performance
optimization and training export are N/A. Accepted risks are model semantic
variation, the historical gate limitation above, and no whole-chapter replay
in this bounded repair battery. The real continuation remains an experiment.
