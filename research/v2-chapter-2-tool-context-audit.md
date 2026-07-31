# V2 Chapter 2 tool and context audit

Date: 2026-07-27

This audit covers the first tool-first clean run through Chapter 2. The run
completed extraction and reconciliation, then stopped because one optional
article projection failed `DEFINITION_NOT_FIRST`. The stop condition was a
pipeline-control defect, not an extraction, historian, or database failure.

## Tool use

The run recorded 23 historian calls:

| Origin | Tool | Calls | Returned rows |
|---|---|---:|---:|
| model | exact-name lookup | 7 | 4 |
| model | hybrid entity search | 2 | 2 |
| model | fact expansion | 1 | 0 |
| orchestrator | hybrid identity-candidate search | 13 | 27 |

The local resolver produced 12 exact-span receipts covering 12 source blocks.
Four exact-name invocations supplied those receipts. Hybrid model searches
produced no receipt, which is a valid abstention rather than evidence of
failure. Reconciliation reduced its broader search output to eight candidate
identity pairs and accepted three.

There were no failed historian windows. The repeated-call guard activated
twice and forced a final structured response instead of allowing an identical
fixed-boundary lookup loop.

## Correctness finding

Tool use was active, bounded, and auditable, but it was not yet fully
identity-consistent. Reader presentation already canonicalized the two
evidence-linked main-character designations to the Klein topic, while historian
exact lookup returned their raw entity IDs separately. A generated-name
containment gate then removed three claims, including a valid sibling
relationship, because it treated preferred-name wording as provenance.

The corrective design is shared rather than page-specific:

- all historian tools now canonicalize through the eligible reader identity
  index before exposing an opaque ref;
- fact expansion includes all eligible members of the canonical component;
- neighbor expansion canonicalizes both endpoints;
- exact lookup reports the matched designation separately from the canonical
  topic name; and
- prior-reference alignment compares the claim evidence block with the durable
  receipt block instead of parsing generated prose.

## Prompt composition

The original telemetry falsely counted the entire 11,297-character
demonstration registry in every phase. Actual extraction requests included only
one phase-specific demonstration:

| Demonstration | Characters |
|---|---:|
| entity and alias | 553 |
| observations | 1,033 |
| relationships and details | 1,137 |
| claim recall | 2,472 |
| relationship recall | 2,237 |
| targeted gleaning | 3,743 |

The shared extraction guide is 914 characters. The series primer is 1,909
characters and the extraction protocol is 295 characters. The largest observed
request packet was 22,843 characters; after substituting the actual prompt
components, the largest total request was approximately 33,200 characters.
This is not context-window saturation for the configured model.

Prior references were correctly local:

- the largest logged prior-reference component was 893 characters;
- the current-chapter registry peaked at 1,233 characters; and
- unrelated chapter-wide references were not injected into each phase.

Tool results were also compact: model-originated search returned 534 characters
in total in this run. The agent history can still grow with unique tool calls,
but repeated identical calls now force finalization and each expansion tool has
a bounded result schema.

## Simplification applied

Cache identity and prompt telemetry now include only the exact system prompt and
phase demonstration actually sent to the model. Validation records only its
validator prompt and schemas. This does not change model behavior; it removes
misleading measurements and prevents an unrelated demonstration edit from
invalidating every extraction phase.

## Current assessment

The tool-first direction is working: calls are made from local context, results
are chapter-scoped, exact receipts are durable, hybrid retrieval supplies
reconciliation candidates, and no whole-corpus prose is pushed into the model.
The first run was not reader-ready because of identity canonicalization and
pipeline-control defects found above. Both are shared-layer issues with targeted
fixes. Context volume is currently secondary to semantic coverage and should
not be reduced further until the corrected Chapter 1–8 run provides comparable
quality results.
