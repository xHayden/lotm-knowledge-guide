# Research synthesis

This folder collects spoiler-neutral research used to design the knowledge
tracker. It deliberately contains no *Lord of the Mysteries* plot summary,
character knowledge, future terminology, or chapter-derived examples.

## Research questions

1. How should knowledge that changes, contradicts itself, or becomes more
   specific over time be represented without rewriting an earlier reader state?
2. How can a local multimodal model extract comprehensive, evidence-grounded
   records while remaining unable to backdate remembered future knowledge?
3. How must full-text, vector, graph, and image retrieval apply a chapter
   boundary so future existence cannot affect results?
4. Which automated checks can demonstrate noninterference between a complete
   private corpus and an earlier reader boundary?
5. How can full-corpus reconciliation improve coverage without making global
   identity conclusions visible before their evidence?
6. How should source-attested names, stable internal subjects, reader labels,
   disambiguators, and routes evolve independently?
7. How can reader summaries be precomputed at sparse change points, invalidated
   precisely, and rebuilt reproducibly?
8. When should chapter extraction retrieve prior entities, facts, and graph
   neighbors instead of pushing broad prior context into every prompt?

## Reports

- [Semantic corpus compiler reset](./semantic-corpus-compiler-reset.md)
- [Chapter-safe historian retrieval](./chapter-safe-historian-retrieval.md)
- [Temporal knowledge graphs](./temporal-knowledge-graphs.md)
- [LLM extraction and tooling](./llm-extraction-and-tooling.md)
- [Retrieval, search, and media](./retrieval-search-and-media.md)
- [Corpus-scale knowledge extraction](./corpus-scale-knowledge-extraction.md)
- [Chapter coverage ledger and bounded gleaning](./chapter-coverage-ledger-and-bounded-gleaning.md)
- [Structural risk audit](./structural-risk-audit.md)
- [Editorial simplification after the Chapter 1 gate](./editorial-simplification-after-chapter-1.md)
- [Trusted provenance and atomic prose realization](./trusted-provenance-and-atomic-prose-realization.md)
- [Evolving entity names and resolution](./evolving-entity-names-and-resolution.md)
- [Incremental chapter summaries](./incremental-chapter-summaries.md)

## Synthesis

> **Architecture reset, 2026-07-27:** The
> [semantic corpus compiler reset](./semantic-corpus-compiler-reset.md)
> supersedes any implication below that a capitalization scaffold, typed
> designation parser, bounded recall pass, semantic acceptance rate, or
> article audit measures source recall. Those mechanisms are experimental V1
> diagnostics. Unvalidated surface-language heuristics may propose candidates,
> but they may not assert reader-visible semantics. The initial V2 baseline is
> model-led, but trained IE/coreference components and adjudicated decisions
> remain eligible when measured. ADR-065 sets the implementation order: the
> next gate is the minimum durable single-worker path completing Chapter 1–30,
> followed by full-book source-local harvest. Labeling, optional passes,
> distributed scheduling, and quality hardening follow the broad baseline.
> Historian V2 follows the measured
> [chapter-safe retrieval plan](./chapter-safe-historian-retrieval.md):
> tool-first, window-local candidate retrieval replaces chapter-wide pushed
> context. The frozen Chapter 1–30 run happens first only as a long-running V1
> comparison; it does not make push-all context an eligible V2 architecture.

Reports written before the reset remain useful research evidence, not current
implementation checklists. Where they recommend a frozen chapter registry,
strict coverage closure, universal recall/gleaning passes, all-article
publication blocking, parallel-first harvesting, or pre-baseline compiler
hardening, ADR-064 and ADR-065 take precedence.

The reports independently support the existing foundations:

- canonical chapter assignment belongs to the deterministic EPUB parser;
- reader knowledge is an append-only sequence of atomic, chapter-stamped
  claims rather than one mutable “truth” record;
- names, aliases, classifications, relationships, summaries, images, and
  search projections all need their own temporal provenance;
- Chapter N extraction may consult only published N−1 knowledge through an
  executor-owned scope;
- model memory and historian results are context, never evidence for a new
  Chapter N claim;
- full-corpus ingestion and per-browser reader progress are independent.

They also identify several changes required before full-corpus publication.

### 1. Define safety as differential noninterference

The operative property is:

> At reader boundary R, changing any data derived solely from chapters after R
> must not change any reader-observable output.

This includes content, ordering, counts, graph degree, pagination, suggestions,
status codes, metadata, image availability, error shape, and caches. It is
stronger than checking that returned rows have
`visible_from_chapter <= reader_chapter`.

The primary test oracle will compare:

- a database containing only Chapters 1..R; and
- a full-corpus database held at reader boundary R.

Normalized responses must be identical. This follows information-flow
noninterference research and the property-based testing approach described in
[the temporal report](./temporal-knowledge-graphs.md) and
[the retrieval report](./retrieval-search-and-media.md).

### 2. Use exact vector ranking over a physically eligible prefix

The current global HNSW index is not suitable as the trusted reader or
historian path. pgvector documents that filters on approximate searches are
applied after index scanning; future vectors can therefore affect which
eligible nodes are visited, result recall, ordering, or timing.

The safe initial design is:

1. materialize published search rows at or before the fixed reader boundary;
2. calculate vector distance exactly over that relation;
3. apply deterministic tie-breakers;
4. fuse it with an independently prefix-filtered full-text list.

The embedding contract is also asymmetric and versioned. Qwen3-Embedding's
official usage applies a one-sentence task instruction to queries but not to
documents. Representative chapter-safe fixtures then calibrate a conservative
distance ceiling, with precise visible-name/alias matching kept out of the
semantic branch. This recovers relationship paraphrases and compound concepts
without letting generic name vectors dominate results.

At this project’s scale, exact search is likely sufficient. HNSW can remain an
admin/full-corpus experiment until a physically isolated prefix-index design
passes paired-corpus tests. See the [pgvector filtering
documentation](https://github.com/pgvector/pgvector#filtering) and
[PostgreSQL CTE materialization
semantics](https://www.postgresql.org/docs/current/queries-with.html#QUERIES-WITH-CTE-MATERIALIZATION).

### 3. Make source spans and dependency joins first-class

Authoritative source blocks must be persisted directly from the EPUB parser
with stable order, exact text, offsets, and source-content hashes. Extraction
must not recreate authoritative blocks later by splitting normalized chapter
text.

Each accepted evidence proposal resolves to an exact, unique span:

```text
source_document_id
source_content_hash
source_block_id
start_code_point
end_code_point
exact_text_hash
```

Zero matches, multiple matches without anchors, normalized-only matches, or a
source hash change cause quarantine.

Every derived artifact also needs explicit dependencies. Its earliest safe
chapter is the maximum chapter of every dependency:

```text
visible(derived) = max(visible(input_1), ..., visible(input_n))
```

This applies to snapshots, search documents, graph projections, aliases,
redirects, captions, image/entity links, and cached summaries. A single origin
document is insufficient proof for a multi-input derivative.

### 4. Preserve source-local semantic hypotheses before canonicalization

One large schema should not discover mentions, resolve identity, classify
entities, write prose, extract every claim family, and validate everything.
Structured decoding enforces format, not factual correctness, and large schemas
are less reliable across engines.

The target pipeline is:

```text
persisted source blocks
  → model-led source-local mention/referent inventory
  → source-local atomic facts, relationships, and unresolved endpoints
  → deterministic exact-evidence and schema validation
  → private corpus-level schema and identity hypotheses
  → source-grounded repair or explicit abstention
  → chapter-prefix identity and topic-admission compilation
  → article/search/graph projections
  → dependency calculation and atomic activation
```

Referent discovery, fact retention, identity resolution, and reader-topic
admission are separate decisions. Regex, lexical, vector, and graph methods may
add candidates to an audit or resolver queue; they do not have semantic
authority merely by parsing surface language. Explicit schema mechanics may
materialize provenance-preserving inverses of already accepted typed edges. A
grounded generic referent or fact may remain `claim_only`, `event_context`,
`incidental`, or `unresolved` without being discarded or becoming an article.
See the [semantic compiler
reset](./semantic-corpus-compiler-reset.md) and
[structural-risk audit](./structural-risk-audit.md).

The reports recommend roughly 1,500–3,000-character structural windows,
asymmetric context-only overlap, and validator batches of approximately 10–30
candidates containing only cited evidence and minimal local context. This
avoids recreating a long-context retrieval problem in the validator. See
[Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs),
[JSONSchemaBench](https://arxiv.org/abs/2501.10868), and
[Lost in the Middle](https://aclanthology.org/2024.tacl-1.9/).

### 5. Bind historian resolutions with receipts

The fixed N−1 historian remains, but its output should be narrower and
mention-specific. A model must not reuse an entity ID merely because that ID
appeared somewhere in a prior search result.

The orchestrator will issue an opaque resolution receipt binding:

- book and edition;
- N−1 boundary;
- exact current mention span and block;
- resolved entity ID;
- tool and normalized-argument hash;
- result hash and ingestion run.

The implementation also retains normalized argument and result JSON inside the
private ingestion audit table. Hash-only operational logs are useful for
correlation but insufficient for auditing whether a model chose the right
tool, query, candidate, and relational expansion. Reader roles have no access
to either payload.

The model returns the receipt, not an arbitrary entity ID. The orchestrator
expands a valid receipt. Ambiguous, unmatched, or unverified mentions remain
new/unresolved or are quarantined.

The broad `get_prior_topic` projection should be narrowed to identity cards and
small candidate sets. This reduces the chance that prior facts are copied into
new Chapter N claims.

### 6. Distinguish story uncertainty from pipeline assurance

Reader chronology needs the story’s epistemic stance—observed, claimed,
rumored, deduced, confirmed, or disputed. Model self-reported numerical
confidence is not calibrated assurance and must not decide publication.

Pipeline assurance is internal and consists of discrete evidence:

- exact span resolved;
- identity receipt valid;
- controlled values valid;
- atomicity check passed;
- semantic verifier verdict;
- retry/repair state;
- optional human adjudication.

Invalid semantic enums are quarantined. Only explicitly safe representation
normalization is allowed; for example, a numeric quantity may be serialized as
text, while `fact → observed` is an impermissible semantic guess. Unknown
entity classification may degrade to the explicit `unknown` kind because that
does not assert a more specific fact.

JSON syntax repair is diagnostic. Repaired output cannot publish until a fresh
constrained generation passes the schema.

### 7. Add a system-time correction layer

Story corrections and extraction corrections are different:

- a later narrative contradiction is another chapter-stamped reader claim;
- a bad extraction is retracted or superseded in append-only system history.

Immutable published rows therefore need a paired adjudication ledger with
publish/retract/supersede actions. Reader projections select the current active
system version while retaining the audit history. This draws on bitemporal
database concepts, [W3C PROV](https://www.w3.org/TR/prov-o/), and event sourcing.

### 8. Treat images as placement-scoped knowledge

Content-addressed assets deduplicate exact bytes, but chronology belongs to an
occurrence and its annotation:

```text
asset bytes → source placement → chapter-stamped annotation
```

Identical bytes at two chapters may require two frozen captions. A caption has:

- a literal visual description grounded only in visible pixels; and
- a contextual caption grounded in the safe placement text and N−1 identity
  receipts.

Proper names require textual/receipt grounding. Perceptual similarity may help
private review but may never merge provenance, captions, or visibility. Every
binary is streamed through a cookie-gated Astro route; no reusable Storage URL
is exposed.

### 9. Use a least-privilege reader database role

Ingestion keeps its privileged connection. Astro reader requests should use a
dedicated read-only, non-owner, non-`BYPASSRLS` role with access only to narrow
reader functions or security-invoker views. Direct access to `source` and
`knowledge` remains revoked. RLS may be defense in depth, but service-role or
owner connections bypass it.

Every cookie-dependent HTML, JSON, redirect, error, graph, search, and media
response uses `Cache-Control: private, no-store`. The signed cookie protects
integrity rather than confidentiality.

### 10. Compile the corpus globally, publish each prefix locally

The book should not be treated as 1,430 unrelated extraction prompts. The
target architecture is a typed corpus compiler with three artifact layers:

1. immutable source-local evidence and raw claims;
2. private full-corpus hypotheses for schema canonicalization, duplicate
   blocking, referent reconciliation, contradiction sets, coverage, and
   community analysis; and
3. reader-safe projections compiled from the eligible chapter prefix.

Global processing is allowed to improve private coverage and normalization. It
is not allowed to backdate an identity, name, classification, or relationship.
A private resolver may hypothesize that two records refer to the same subject,
but the Chapter R projection must recompute identity, schema, support, salience,
and admission using only prefix-eligible candidate construction and context.
Every positive and negative candidate profile, retrieved memory, ontology
mapping, community/salience feature, and prior projection shown to a semantic
component is a dependency. Filtering a future-informed verdict by its cited
evidence is insufficient.

The full proposed phase graph, quality queues, ablations, and evaluation matrix
are in the [corpus-scale extraction
report](./corpus-scale-knowledge-extraction.md). GraphRAG-style community
analysis may be useful downstream for private audits, but PostgreSQL remains
the authoritative graph and claim store.

### 11. Separate source designations from reader presentation

An internal entity UUID, a source-attested name, the title displayed to a
reader, a disambiguator, and a route are different things. Source names remain
immutable chapter-stamped evidence. The reader presentation is a separate,
chapter-stamped projection derived from the eligible names and claims.

Labels are not unique, and exact normalized text is only a blocking signal.
Candidate generation should combine exact, lexical, semantic, and eligible
graph context, then use a context-aware resolver that may return `new` or
`unresolved`. A false merge is more dangerous than temporary fragmentation.
Later narrative equivalence remains a chapter-stamped relationship and never
authorizes a global historical redirect.

The current repository now has chapter-versioned entity presentation records
for a reader-safe title and short description. The broader designation,
label-event, collision-safe route, resolution-profile, and contextual
candidate-reranking design remains future work; see [evolving entity names and
resolution](./evolving-entity-names-and-resolution.md).

### 12. Precompute sparse change-point projections

Reader requests must not call the language model. Entity articles are built
offline only when their eligible source state changes, and an arbitrary
boundary selects the latest snapshot at or below that chapter. This stores
O(change points) snapshots instead of an entity × chapter matrix.

Each snapshot is rebuilt from the complete active eligible claim set. Prior
summary prose may guide continuity of style, but it is not evidence and cannot
retain a proposition without a current claim dependency. A canonical
`source_state_hash` covers all eligible semantic inputs, while explicit
artifact dependencies record the cited subset and enable reverse invalidation.
Projection replacements should eventually build side-by-side and activate
atomically.

The repository already creates sparse snapshots, selects the latest eligible
one, stores complete semantic source-state hashes, and indexes artifact
dependencies in the reverse direction. Explicit projection-version
activation, dependency-directed historical rebuild jobs, and typed point-level
citations remain planned. See [incremental chapter
summaries](./incremental-chapter-summaries.md).

## Implementation status and priorities

### Implemented foundation

- deterministic EPUB structure, source blocks, content hashes, and exact
  evidence spans;
- immutable chapter-stamped claims, relationship observations, structured
  details, adjudications, and dependency-label checks;
- fixed N−1 historian tools with mention-specific resolution receipts;
- experimental V1 chapter-local extraction protocols, bounded retries,
  evidence-only verification, and content-addressed caches; these are not yet
  validated for source recall or reader usefulness;
- exact eligible-prefix reader/historian vector ranking;
- sparse, precomputed entity snapshots and chapter updates;
- chapter-versioned reader presentations, complete semantic source-state
  hashes, and a reverse artifact-dependency index;
- PostgreSQL as the canonical temporal graph, projection store, full-text
  index, and pgvector database;
- automated local setup, migrations, rebuilds, resumable ingestion, article
  repair, and boundary/search audits.

### P0 — before a trusted full-corpus release

Before this release-quality list, complete the ADR-065 bootstrap: one
database-locked writer, the minimum typed source-local ledger, a no-manual-fix
Chapter 1–30 end-to-end run, and then a full 1,430-chapter source-local harvest.
Invalid, unresolved, abstained, and quarantined items are terminal outcomes;
they are measured after the run rather than repaired one at a time. Only source
integrity, durable-state failure, lost ownership, or possible spoiler leakage
stops the affected phase. One orchestration command runs or resumes the phases
and emits the durable terminal-state manifest.

1. Freeze semantic V1 patching and, after the broad baseline, label a
   Chapter 1–30 product sample plus small private early/middle/late full-book
   held-out strata. Keep the already tuned Chapter 1–4 examples out of blind
   evaluation.
2. Expand the minimum durable source-local candidate/evidence ledger, preserving
   accepted, rejected, repaired, unresolved, and abstained hypotheses.
3. Separate full-book source-local harvest from private schema/entity
   reconciliation, sequential prefix publication, and editorial projections.
4. Demote unvalidated surface-English heuristics to additive
   candidate-generation or diagnostic authority; retain deterministic
   evidence/schema/safety checks and declared provenance-preserving schema
   derivations.
5. Make names, label selections, disambiguators, routes, and resolver profiles
   fully chapter-versioned; do not rely on a mutable preferred-name flag.
6. Add sparse+dense candidate blocking, contextual resolution attempts, and
   private referent hypotheses without destructive merges.
7. Add one temporary candidate-release activation path and
   dependency-directed rebuild jobs. The application always uses the active
   latest release; there is no manually selected family of internal versions.
8. Expand paired-corpus noninterference tests across presentations, summaries,
   routes, metadata, graph labels, images, and caches.
9. Run the corpus-scale precision, retention, blocking, resolution, provenance,
   and spoiler-safety evaluation matrix before activation.

### P1 — operational and quality work

1. Add ledger-driven, source-grounded refinement queues only where the frozen
   evaluation shows measurable gaps.
2. Create and test a least-privilege reader database role.
3. Gate every image annotation and binary through placement-scoped reader
   authorization.
4. Benchmark exact vector-search latency and local-model throughput over the
   complete corpus.

### P2 — measured extensions only

1. Export private or fixed-prefix graphs for optional community-analysis
   experiments; never let those summaries become evidence.
2. Add hierarchical summaries only for measured global or unusually
   high-degree scopes, with every level grounded back to source claims.
3. Consider a disposable graph projection or prefix-isolated approximate vector
   index only if PostgreSQL's measured reader workloads require one and the
   candidate passes the same noninterference oracle.

## Decision

Continue full-book private ingestion and automated projection work, but do not
treat globally reconciled identities or GraphRAG-style summaries as
reader-publishable knowledge. The release boundary advances only through the
prefix compiler, and only after the precomputed projection for that boundary
passes provenance, editorial, and differential noninterference gates.
