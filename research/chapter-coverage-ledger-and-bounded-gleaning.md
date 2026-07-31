# Chapter coverage before claim extraction

Research date: 2026-07-26  
Scope: spoiler-neutral extraction architecture.

> **Status after ADR-064/065:** This records the V1 coverage experiment and is
> not the bootstrap implementation sequence. The frozen chapter registry,
> strict coverage closure, universal recall passes, and targeted gleaning
> cannot claim source recall and must not be built or tuned before the broad
> one-pass baseline finishes. Keep durable pre-call work records and explicit
> terminal dispositions; treat the remaining mechanisms as candidates for
> later measured ablation.

## Decision

The chapter compiler should not treat a fluent graph response as evidence that
the source was comprehensively examined. It needs an explicit coverage layer:

```text
source census
  -> deterministic mention/evidence scaffold
  -> complete temporary chapter entity registry
  -> claim-family extraction
  -> exact validation
  -> coverage reconciliation
  -> bounded, gap-directed gleaning
  -> chapter-prefix publication
```

This is an architectural change, not a prompt patch. A repeated extraction pass
can improve recall, but it cannot tell trusted code what was missed, whether a
candidate was deliberately excluded, or whether a protocol silently failed.

## Evidence from adjacent work

### Separate local extraction from later compilation

The EDC framework separates open extraction, schema definition, and
canonicalization. Its central scaling result is relevant here: asking a local
extractor to use the final corpus ontology at the same time that it discovers
facts couples too many uncertain operations. This project should likewise keep
source-local evidence and names before schema and identity reconciliation
([EDC, EMNLP 2024](https://aclanthology.org/2024.emnlp-main.548/)).

KGGen independently extracts entities before relations, then aggregates and
clusters the resulting graph. This supports fixing a chapter-local registry
before relation and observation extraction rather than letting each source
window invent an incompatible registry
([KGGen, NeurIPS 2025](https://arxiv.org/abs/2502.09956)).

### Preserve the source hierarchy and expand deliberately

Tree-KG first constructs an explicit hierarchy from source structure and then
applies bounded expansion operators. The EPUB already supplies the trustworthy
hierarchy here—book, chapter, block, placement—so model-inferred story
structure should not replace it
([Tree-KG, ACL 2025](https://aclanthology.org/2025.acl-long.907/)).

### Make repeated extraction bounded and measurable

Microsoft GraphRAG exposes a finite `max_gleanings` setting and represents
documents, text units, entities, relationships, and optional time-bound claims
as separate indexing products
([configuration](https://microsoft.github.io/graphrag/config/yaml/),
[dataflow](https://microsoft.github.io/graphrag/index/default_dataflow/)).
Its standard pipeline is useful evidence for staged indexing, but an
unrestricted “find more” loop is not safe enough for chapter-gated publication.
Each additional pass here must receive typed unresolved work and return exact
current-chapter spans.

## Required artifact: the coverage ledger

For every source window, persist one work item for each required protocol:

- entity inventory;
- independent entity recall;
- inventory merge;
- observations;
- relationships and structured details;
- independent whole-window atomic claim recall;
- independent relationship-only recall against existing typed edges;
- semantic verification;
- later, targeted mention-gap gleaning.

Each work item records its source/input hash, terminal state, cache status,
candidate count, accepted count, and diagnostic code. A process exit is not
chapter completion; every expected work item needs a terminal state.

For every mention candidate, retain:

- exact block and code-point offsets;
- exact-text hash;
- detector (`deterministic`, `model`, or later `corpus`);
- disposition (`covered`, `excluded`, `unresolved`, or `quarantined`);
- a machine-readable reason;
- the accepted local reference or claim IDs when applicable.

The deterministic scaffold is intentionally recall-oriented and noisy. It may
identify capitalized spans, repeated terms, quotations, document-like titles,
and image placements. It does not create reader entities. False positives are
explicit exclusions; false negatives are measured against a small labeled
evaluation set and corpus-level repeated-term audits.

## Temporary chapter registry

All entity-inventory windows run before any claim-family window. Trusted code
then:

1. validates exact evidence;
2. merges only exact, evidence-valid rediscoveries;
3. retains conflicting specific kinds as `unknown`;
4. resolves eligible prior mentions through Chapter N-1 receipts;
5. freezes the complete temporary Chapter N registry.

Observation and relationship windows receive that fixed registry. This fixes
the failure mode where a persistent object is discovered in a later window but
earlier, richer evidence cannot refer to it. The registry is still private and
is published only if the whole chapter transaction succeeds.

## Coverage reconciliation and gleaning

After validation, trusted code joins accepted names and evidence spans back to
the scaffold. Remaining work is classified rather than silently discarded:

```text
unresolved_lookup_candidate
unsupported_model_candidate
ambiguous_identity
ordinary_language
duplicate_span
already_represented
protocol_failure
requires_review
```

Claim completeness and mention coverage are separate. One bounded
whole-window recall pass compares every target sentence with the primary typed
claims and proposes only missing source-grounded atoms. This catches distinct
propositions about an already recognized topic. A relationship-only recall pass
then checks explicit registry-to-registry edges because a prose observation
does not satisfy graph coverage. After those passes, only
high-value unresolved mention items enter targeted gleaning. The targeted
request asks which listed span or shortened designation is still missing a
supported claim; it does not ask for another unrestricted graph. Stop when:

- the configured pass cap is reached;
- a pass produces no newly accepted source-backed atoms;
- accepted atoms per model token falls below the configured threshold; or
- all remaining items have explicit terminal dispositions.

## Evaluation before the full build

The 30-chapter pilot should report at least:

- expected and completed protocol work items;
- deterministic and model mention candidates;
- covered, excluded, unresolved, and quarantined mentions;
- accepted entities and atomic claims per chapter/window;
- exact-evidence rejection rate;
- unresolved prior-reference rate;
- duplicate-component and relationship consistency audits;
- article usefulness samples;
- paired prefix/full-corpus spoiler noninterference.

The pilot is successful when it exposes measurable failure categories and
systemic repair queues. A larger graph or a lower rejection count alone is not
success.

## Implementation sequence

1. **Implemented:** persist protocol work items and deterministic mention
   coverage.
2. **Implemented:** inventory before claims using a frozen dense chapter
   registry.
3. **Implemented:** report unresolved work and fail strict audits on incomplete
   required protocol work.
4. **Implemented:** typed, single-pass gap adjudication with
   `claim_proposed`/`no_material_claim`.
5. **Implemented:** one independent bounded claim-recall pass for every source
   window, regardless of whether its names are already covered.
6. **Implemented:** one independent relationship-only recall pass for every
   source window, comparing source assertions with existing typed edges.
7. **Implemented:** targeted source-grounded gleaning for required shortened
   designations and best-effort recognized entity occurrences.
8. **In progress:** calibrate on the Chapter 1–30 run before the one-time corpus
   harvest.

This sequence avoids both extremes: continuing page-specific hill climbing and
attempting a large autonomous corpus agent before its coverage contract exists.

## Chapter 2 canary: artifact recall

The regression fixture is *Quintessential Divination and Arcane Arts of the Qin
and Han Dynasty*. The pre-gleaning pipeline retained only that the document used
vertical script. The canary now requires:

- the full title as one document entity;
- Klein Moretti's chapter-safe acquisition/ownership connection;
- the luck enhancement ritual's `is_described_in` edge;
- the thread-bound/old-bookstore context when supported by exact evidence;
- a Wikipedia-style lead, Chapter 2 update, collapsed quotations, and links to
  Klein and the ritual;
- zero required targeted gaps in the strict coverage audit.

This fixture demonstrated two separate requirements: entity recall and claim
recall must be measured independently, and a fluent claim is not acceptable
when its displayed evidence quote omits the asserted action.

The fixture is now executable through `pnpm audit:canaries -- --to 2 --strict`.
`pnpm rebuild` runs it automatically after the strict coverage audit. It checks
the single document topic, thread-bound and vertical-script facts, acquisition
edge, explicit ritual edge, and nonempty evidence independently. A prose claim
that happens to mention the ritual cannot satisfy the graph-edge check. Each
required edge must occur exactly once, so adding recall stages cannot silently
turn one fact into duplicate reader connections.

Recall multiplicity and claim identity are different concerns. The extractor
keeps pass-specific candidate IDs as provenance through deterministic and
semantic validation, then applies one trusted same-chapter identity boundary
before publication. Relationships are identical only when resolved endpoints,
normalized predicate and reader proposition, and epistemic state agree.
Observations and structured details use the equivalent subject/value identity.
This preserves genuinely different predicates and uncertainty while preventing
primary, whole-window recall, relationship recall, and targeted gleaning from
publishing the same supported fact several times.

The same fixture exposed a distinct identity-boundary failure: Chapter 2 could
rediscover exact prior names as new entities even though the historian had
already issued block-local resolution receipts. Post-publication
reconciliation could hide some of those rows, but it made graph edges,
connections, and search depend on a repair stage. The executable canary now
requires one raw topic each for the prior exact names `Klein Moretti`,
`Zhou Mingrui`, `Khoy University`, and `Loen Kingdom`, and requires the
source-attested shorter designations `Klein` and `Tingen City` to reuse
`Klein Moretti` and `City of Tingen`.

The extraction compiler now remaps a proposed new entity only when one unique
historian receipt is attested in the same source block and the proposed
designation equals either the receipt's current mention or known name.
Ambiguous receipts, matches from another block, and unreceipted lexical
similarity cannot merge anything. This moves a proven continuity fact to the
earliest safe boundary instead of creating duplicate topics and asking a later
model to repair them.

The first receipt-reuse test still failed because claims-only ingestion had no
historian scope until reader article snapshots existed. That coupling inverted
the dependency graph: validated source claims and their search projections are
inputs to identity resolution, while reader snapshots are downstream editorial
artifacts. Historian scope is now built from `published_through_chapter` and
requested at exactly N−1. `reader_through_chapter` remains the public-route
gate, but delaying article generation can no longer make later extraction
forget already published knowledge.

Receipt-aware extraction also changed the purchase example's prompt packet.
The first relationship-recall response asserted the correct edge but invented
the transition “So he bought it” inside its citation; a second response cited
the right source wording from an overlap-only block. Both were rejected. The
relationship demonstration now covers this failure directly: an existing
observation may state purchase while citing only discovery, and the edge pass
must recover the full contiguous target-block span containing the later
pronoun action. A separate deterministic repair may project one unique
case-only mismatch to the exact source slice, but cannot add, remove, or
paraphrase words. The final clean run retained one purchase edge with the full
two-sentence evidence and rejected the overlap candidate.
