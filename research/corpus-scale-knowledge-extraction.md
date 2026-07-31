# Corpus-scale knowledge extraction without chapter-by-chapter hill climbing

Research date: 2026-07-26  
Scope: spoiler-neutral engineering research. This report contains no series
facts, names, plot details, or chapter-derived examples.

> **Status after ADR-064/065:** The corpus/private-prefix separation remains
> authoritative. The phase ordering and parallel-first implementation details
> below are not the immediate work plan. Bootstrap one durable single-worker
> Chapter 1–30 path, then complete the 1,430-chapter source-local harvest;
> introduce ontology compilation, repair queues, and parallelism only in
> response to the measured baseline.

## Executive conclusion

The full book should be processed as a corpus, not as 1,430 unrelated chapter
prompts. The right architecture is a **corpus compiler** with two different
products:

1. a private, full-corpus compilation workspace used to improve coverage,
   vocabulary, duplicate detection, and quality; and
2. an immutable reader knowledge stream compiled in chapter order from
   chapter-stamped evidence.

This permits global reconciliation without granting global conclusions an
earlier reveal chapter. Chapter is the security label on source evidence and
dependencies; it does not have to be the unit of every expensive analysis.

The most important rule is:

> Full-corpus analysis may propose that two records refer to the same thing,
> but it may not make that equivalence reader-visible before evidence for the
> equivalence is itself reader-visible.

A private resolver can therefore know that two mentions are probably the same
referent while the Chapter `R` reader projection still presents them as
unresolved or distinct. Global reconciliation must never destructively merge
their observations before compiling an eligible prefix.

The recommended system combines:

- GraphRAG's staged indexing and community analysis, without adopting its
  graph as the authoritative reader model;
- EDC's extract-define-canonicalize separation for a versioned ontology;
- KGGen-style corpus-level entity and relation reconciliation;
- source-grounded refinement and bounded gleaning;
- exact evidence contracts and append-only correction history;
- coverage, resolution, and spoiler-safety evaluations at several chapter
  checkpoints.

The outcome is not a single final “truth graph.” It is a reproducible build
whose outputs can be regenerated at any reader boundary.

## Why naive sequential extraction plateaus

A strictly sequential extractor that sees Chapter `N` and a small Chapter
`N−1` historian is safe, but it tends to hill-climb:

- early extraction mistakes become the vocabulary used by later calls;
- a locally reasonable alias decision can fragment a corpus-wide entity;
- predicates drift into near-duplicates;
- low-frequency terms are missed because no individual prompt sees their
  corpus significance;
- one-pass extraction has no reliable inventory of what it failed to extract;
- later context cannot improve private normalization without appearing to
  rewrite earlier knowledge;
- long-lived relationships are difficult to audit across hundreds of isolated
  calls.

The solution is not to put the whole book in a prompt. It is to separate
source-local evidence collection from corpus-level compilation.

Microsoft GraphRAG makes a similar architectural separation. Its default
indexer constructs text units, extracts local entity/relationship subgraphs,
merges and summarizes graph records, detects hierarchical communities, creates
community reports, and embeds the resulting tables
([default dataflow](https://microsoft.github.io/graphrag/index/default_dataflow/)).
Its research uses those precomputed community summaries for map-reduce answers
to global questions that ordinary vector retrieval handles poorly
([GraphRAG paper](https://www.microsoft.com/en-us/research/publication/from-local-to-global-a-graph-rag-approach-to-query-focused-summarization/)).

That validates staged corpus processing, but not every GraphRAG implementation
choice for this application. The default dataflow merges entities sharing the
same title and type and summarizes descriptions. Such a merge can collapse
chapter-scoped identity ambiguity, and a summary can silently combine facts
from different reveal chapters. GraphRAG itself supports bringing a
user-supplied graph and running only selected downstream workflows
([Bring Your Own Graph](https://microsoft.github.io/graphrag/index/byog/)).
If used here, it should be a private analysis backend over exported data, not
the system of record.

## Three artifact layers

Keeping three layers explicit prevents useful global processing from weakening
the spoiler boundary.

### 1. Source truth

These records are local, immutable, and directly attributable:

- source documents, chapters, blocks, and image placements;
- exact mention spans;
- exact evidence spans;
- source-local entity references;
- atomic candidate claims;
- original predicates and values;
- extraction and validation run metadata.

Their reveal chapter comes only from the deterministic source parser. A model
does not assign or lower it.

### 2. Private compilation workspace

These records may use the complete corpus:

- duplicate candidates and blocking scores;
- canonical predicate candidates;
- ontology proposals and versions;
- hidden referent hypotheses;
- contradiction and ambiguity sets;
- graph communities;
- coverage gaps;
- refinement candidates;
- quality and uncertainty queues.

They are optimization and review artifacts, not reader facts. A hidden
referent hypothesis may connect later and earlier mentions for compilation,
but every use of it must retain the underlying dependency chapters.

### 3. Reader-safe compiled artifacts

These are built for a fixed boundary `R` from eligible source truth:

- visible entities, names, aliases, classifications, and equivalences;
- chronological claims and relationships;
- topic pages and summaries;
- search documents and embeddings;
- graph projections;
- image captions and topic links;
- counts, suggestions, redirects, and navigation.

Every derivative has an explicit dependency set:

```text
visible_from(artifact) =
  max(visible_from(dependency_1), ..., visible_from(dependency_n))
```

If a private global decision depends on future evidence, it cannot be used in a
reader artifact at an earlier boundary. The compiler must instead use the best
equivalence and ontology version justified by the eligible prefix.

## Recommended corpus compiler

The following pipeline is intentionally more like a database compiler than an
autonomous agent. Each stage has a typed input, typed output, content-addressed
cache key, and explicit validation gate.

| Stage | Scope | Main output | Parallelism | Spoiler rule |
|---|---|---|---|---|
| 0. Source census | Whole corpus, deterministic | Stable chapter/block/image-placement IDs and content hashes | By document | Parser alone assigns chapters |
| 1. Coverage scaffold | Whole corpus structure | Windows, term candidates, image placements, per-chapter work ledger | By chapter | Structure may not create facts |
| 2. Evidence harvest | One bounded window | Exact mentions, quotations, local references, evidence questions | By window | All substantive output must resolve to current-window spans |
| 3. Atomic open extraction | One bounded window | Source-local entities and atomic raw claims | By window | No global entity IDs and no model-chosen visibility |
| 4. Deterministic validation | One candidate | Span, type, atomicity, enum, and reference checks | By candidate | Unsupported or ambiguous candidates quarantine |
| 5. Schema compilation | Whole private corpus | Versioned entity-type and predicate catalog | By cluster, then reduce | Canonicalization never changes source evidence |
| 6. Entity blocking | Whole private corpus | Small candidate-pair graph | By entity shard | Similarity proposes pairs only |
| 7. Reconciliation | Candidate blocks | `same`, `distinct`, `related`, or `insufficient` decisions | By block | Global equivalence remains private until chapter evidence supports it |
| 8. Refinement and gleaning | Corpus plus source | Revisions, splits, missing supported claims, contradiction sets | By priority queue | Every addition needs a new exact source span |
| 9. Prefix compilation | Chapters in order | Immutable published claims and chapter-scoped identity events | Sequential commit | Chapter `N` may publish only from evidence at or before `N` |
| 10. Editorial projection | Fixed prefix | Pages, timelines, captions, search rows, embeddings | By topic/checkpoint | Dependencies determine visibility |
| 11. Community analysis | Private graph or fixed prefix | Coverage audits, navigation proposals, QA context | By community | Community prose is non-authoritative |
| 12. Safety and quality audit | Full build plus fixtures | Evaluation report and release gate | By test shard | Paired prefix/full-corpus outputs must be identical |

### Stage 0: deterministic source census

Before any LLM call, produce a complete source manifest:

```text
edition_id
source_document_id
source_content_hash
chapter_ordinal
block_id
block_order
block_text
start/end offsets
image_asset_hash
image_placement_id
```

This census is the build graph. Any changed source hash invalidates only the
downstream nodes that depend on it. Images are attached to placements, not
merely deduplicated assets, because placement determines chapter visibility.

### Stage 1: coverage scaffold

Use the book's explicit document hierarchy and deterministic text windows to
construct a work ledger before extraction. Tree-KG reports benefits from first
forming a document hierarchy and then expanding it iteratively
([Tree-KG](https://aclanthology.org/2025.acl-long.907/)). Here the hierarchy
should come from the EPUB and parser, not from model-inferred story structure.

The scaffold should include:

- every source block and window;
- deterministic proper-noun and repeated-term candidates;
- all image placements;
- extraction status by protocol;
- evidence spans already claimed;
- unresolved mentions and orphan evidence;
- retry and quarantine states.

This makes “comprehensive” measurable. A chapter is complete only when all
expected protocols ran and all unresolved work is explicitly categorized.

### Stages 2–4: harvest first, interpret second

Run local windows independently to collect exact evidence before deciding
global identity or canonical schema. Use separate calls for:

1. mention and evidence inventory;
2. source-local entity extraction;
3. atomic relations, attributes, events, and structured details;
4. epistemic framing;
5. image placement description grounded in adjacent text.

A useful source-local reference is opaque, such as `window_entity_03`. It is
later connected to a canonical entity through a resolution record. The
extraction model must not invent persistent entity IDs.

Two-step extraction—entities first, then relations—is also used by KGGen. Its
authors report that this produced more consistent extraction than asking for
both at once, before they aggregate and reconcile the corpus graph
([KGGen paper](https://proceedings.neurips.cc/paper_files/paper/2025/file/2b368455e832d2b1a60bcad8c4c6481f-Paper-Conference.pdf),
[reference implementation](https://github.com/stair-lab/kg-gen)).

Every candidate then passes deterministic checks:

- exact evidence text exists uniquely at the claimed offsets;
- source content hash still matches;
- subject and object references were declared in the same protocol or supplied
  by a valid resolver receipt;
- the claim contains one independently verifiable assertion;
- controlled values satisfy the schema;
- derived visibility equals the maximum source dependency;
- no prose field introduces unsupported names or descriptions.

### Stage 5: extract, define, then canonicalize the schema

Do not place a huge final ontology in every extraction prompt. The EDC
framework separates open extraction, schema definition, and post-hoc
canonicalization; it retrieves only relevant schema elements when a predefined
schema is too large for the prompt
([EDC](https://aclanthology.org/2024.emnlp-main.548/)).

Adapt that approach as follows:

1. preserve every raw predicate and type proposal with its evidence;
2. cluster related raw predicates using lexical and embedding candidates;
3. define a small, versioned closed-world catalog;
4. adjudicate mappings from raw predicates to catalog predicates;
5. retrieve only the relevant catalog subset for later repair and incremental
   extraction;
6. permit a catalog extension only when attested evidence cannot fit an
   existing definition.

Recent work on executable schema contracts similarly argues for a versioned,
closed-world field catalog, deterministic structural inference, and explicit
provenance from graph elements to source records
([Executable Schema Contracts](https://arxiv.org/abs/2606.05415)).

Canonicalization is a projection, not data destruction. Keep:

```text
raw_predicate
canonical_predicate_id
mapping_version
mapping_evidence
mapping_status
```

The reader can benefit from consistent grouping while an audit can always
recover what the source-local extractor actually proposed.

### Stages 6–7: block globally, reconcile conservatively

Comparing every mention or entity with every other one is quadratic. Entity
resolution systems therefore use blocking to retrieve a small candidate set.
Universal Dense Blocking combines dense retrieval with complementary sparse
signals for this purpose
([paper](https://arxiv.org/abs/2404.14831)).

Use the union of several candidate generators:

- exact normalized names and source-local aliases;
- character trigrams and BM25;
- embedding nearest neighbors;
- compatible or unknown entity types;
- co-occurrence and chapter-distance features;
- graph-neighborhood signatures;
- explicit current-prefix historian candidates.

Sparse and dense lists should complement each other; neither score is a merge
decision. For each pair, a resolver returns one of:

```text
same
distinct
related_but_not_same
insufficient_evidence
```

Include compact evidence cards and graph neighborhoods, not full narrative
summaries. Entity serialization materially affects model matching; a NAACL
2025 study found that semantically structured random-walk serializations
improved entity-matching performance for the open models it tested
([entity serialization study](https://aclanthology.org/2025.findings-naacl.437/)).
The repository should benchmark a plain evidence card against a small,
deterministically serialized neighborhood.

KGGen's resolution stage embeds items, clusters them, retrieves a short
lexical/semantic candidate list, asks an LLM to identify exact duplicates and
select a representative, and repeats for entities and relations
([KGGen paper](https://proceedings.neurips.cc/paper_files/paper/2025/file/2b368455e832d2b1a60bcad8c4c6481f-Paper-Conference.pdf)).
That is a useful efficiency pattern, with one critical modification:

> Never union reader entities merely because the private full-corpus resolver
> says they are the same.

Store pair decisions and a private `referent_hypothesis` graph. To compile
Chapter `R`, admit only identity edges whose evidence dependencies are all
visible by `R`. Recompute connected components inside that eligible subgraph.
This prevents a late alias or reveal from aggregating early observations under
a reader-visible identity.

Uncertainty-aware entity resolution research also treats resolution as an
iterative partitioning problem and selects pair questions expected to reduce
the most uncertainty
([LLM entity resolution](https://arxiv.org/abs/2401.03426)). A practical
priority score is:

```text
priority =
  expected_reader_value
  × resolution_uncertainty
  × downstream_degree
  ÷ estimated_cost
```

Contradictions, incompatible types, and conflicting source-local evidence
should block automatic union. `Insufficient` is a successful, safe result.

### Stage 8: targeted refinement and bounded gleaning

GraphRAG exposes `max_gleanings` for repeated entity/relationship and claim
extraction
([configuration](https://microsoft.github.io/graphrag/config/yaml/)).
Repeatedly asking “what did you miss?” is too unconstrained for this project.
Glean against the coverage ledger instead.

Create targeted queues for:

- repeated terms with no entity candidate;
- evidence spans not represented by any accepted candidate;
- entities with many unresolved aliases;
- high-degree unresolved pairs;
- predicate clusters with a long uncanonicalized tail;
- claims that combine more than one assertion;
- contradictions without preserved epistemic framing;
- image placements without an evidence-grounded caption;
- topic timelines with suspicious chapter gaps.

Each gleaning result must cite a previously unused or deliberately
reconsidered exact span. Stop when one of these occurs:

- the configured pass cap is reached;
- no new valid evidence-backed candidates are found;
- marginal accepted candidates per model token falls below a measured
  threshold;
- remaining items are explicitly unresolved or require review.

GraphRefine argues that deletion-only cleanup loses partially correct
information and instead selects delete, edit, or rewrite operations for
source-grounded triples
([GraphRefine](https://aclanthology.org/2026.acl-long.1353/)). The equivalent
safe behavior here is append-only:

- split a compound candidate into supported atoms;
- add a proposed revision with its own evidence;
- supersede or retract a bad pipeline record through adjudication history;
- preserve later narrative contradictions as later claims.

Never mutate an already published historical claim in place.

### Stages 9–10: compile reader history sequentially

Only the publication compiler needs a sequential chapter loop. It consumes
already harvested and reconciled candidates and emits:

- chapter-scoped entity births;
- names, aliases, descriptions, classifications, and identity events;
- atomic observations and relationships;
- chronological topic-page sections;
- image placement captions and links;
- search documents and embeddings.

At Chapter `N`, prior knowledge is the accepted reader state at `N−1`, not the
private full-corpus graph. The compiler may use private candidate blocks to
save work, but any chosen identity mapping needs a valid prefix-scoped
resolution receipt and eligible evidence dependencies.

Editorial prose is a derivative. A paragraph combining claims from Chapters
`4`, `9`, and `15` has visibility `15`, even if its first sentence discusses
an earlier observation. For maximum reuse and safety, generate:

- small claim-group summaries with explicit dependency IDs;
- chronological sections rather than one mutable biography;
- chapter-checkpoint page snapshots only from physically eligible inputs.

### Stage 11: use graph communities for audits, not truth

GraphRAG's strongest idea for this project is community analysis. Its global
search decomposes a question across community reports and reduces the partial
answers, improving comprehensiveness and diversity on the authors' global
sensemaking benchmark
([paper](https://www.microsoft.com/en-us/research/publication/from-local-to-global-a-graph-rag-approach-to-query-focused-summarization/)).

Useful private applications include:

- identifying unusually isolated entities or communities;
- checking whether important evidence has no path to a topic;
- proposing navigation and related-topic sections;
- sampling communities for coverage review;
- comparing community structure across extraction versions;
- answering administrative corpus-quality questions.

Community summaries are lossy, model-generated syntheses. They must not be
accepted as evidence, become canonical claims, or be embedded into an earlier
reader search index without dependency expansion. If reader-visible community
navigation is desired, build it independently for each configured prefix
checkpoint from that prefix's eligible graph.

GraphRAG estimates entity-graph extraction at roughly 75% of standard indexing
cost and offers a cheaper but noisier NLP-based fast path
([indexing methods](https://microsoft.github.io/graphrag/index/methods/)).
Because this is a one-time high-quality local build, prefer the typed native
extractor for authoritative candidates. Optionally export the private graph or
a fixed eligible prefix through GraphRAG's BYOG workflows for experiments.

## Evidence and assurance contract

Every source-local candidate should carry enough data to reproduce, validate,
and invalidate it:

```text
candidate_claim_id
edition_id
source_document_id
source_content_hash
chapter_ordinal
source_block_id
start_code_point
end_code_point
exact_text_hash
subject_local_reference
raw_predicate
object_local_reference_or_value
epistemic_status
derivation_kind
extractor_model_digest
prompt_digest
schema_version
ingestion_run_id
validator_outcomes[]
```

Every compiled artifact additionally carries:

```text
artifact_id
dependency_ids[]
visible_from_chapter
compiler_version
ontology_mapping_version
resolution_receipt_ids[]
recorded_at
supersedes_or_retracts nullable
```

Model confidence is not publication authority. Internal assurance should be a
set of discrete facts:

- exact span resolution passed;
- source hash matched;
- atomicity passed;
- subject/object resolution state is known;
- schema mapping is valid;
- independent semantic verifier accepted, rejected, or abstained;
- contradictions were preserved rather than erased;
- all derivative dependencies were expanded;
- paired-corpus noninterference passed.

Evidence-grounded verification matters. A 2026 FEVER study over 108,675
FACTKG claims found that supplying and semantically selecting graph evidence
improved the tested LLMs' fact-verification performance relative to
claim-only verification
([Evidence Grounding versus Memorization](https://aclanthology.org/2026.fever-1.3/)).
Validators here should receive a small packet of exact source evidence, not
general book context or a community summary.

An entity-centric graph judge can be a useful additional filter; GraphJudge
reports improvements from entity-centric filtering and a learned LLM graph
judge across its benchmarks
([GraphJudge](https://aclanthology.org/2025.emnlp-main.554/)).
It remains a probabilistic quality signal. It cannot override missing evidence,
an invalid chapter dependency, or a deterministic safety failure.

## One-time high-quality batch plan

The complete corpus can be ingested while the default reader boundary remains
Chapter 1. Reader progress and ingestion completeness are independent.

### Phase A: calibrate on a representative private pilot

Select a spoiler-neutral stratified sample by measurable document properties:

- early, middle, and late ordinal ranges;
- short and long chapters;
- low and high named-term density;
- dialogue-heavy and narration-heavy windows;
- chapters with and without images;
- windows with many repeated aliases or relationships.

Hand-label exact mentions, atomic claims, epistemic framing, and
source-local identity pairs for a small gold set. Tune prompts, window sizes,
schemas, and validator packets on the training part; keep a blind evaluation
part.

### Phase B: harvest the entire source in parallel

Run Stages 0–4 across every window. Cache each call by:

```text
source_hash
+ window_coordinates
+ protocol_version
+ schema_version
+ model_digest
+ generation_parameters
```

Failures enter durable retry or quarantine queues. A run is not “done” merely
because the job process exited; every manifest item needs a terminal state.

### Phase C: compile the corpus vocabulary

Cluster and adjudicate:

- entity type proposals;
- relation predicates;
- structured detail families;
- epistemic labels;
- duplicate entity candidates.

Freeze an initial ontology and reconciliation version, then rerun only mappings
and affected downstream artifacts—not source extraction—when those versions
change.

### Phase D: refine by expected value

Run capped gleaning and source-grounded refinement against measurable gaps.
Prioritize candidate pairs and missing-evidence queues by uncertainty,
downstream impact, and cost. Review a stratified sample of accepted,
rejected, and abstained outputs.

### Phase E: compile and audit every chapter prefix

Sequentially commit the immutable reader stream. Generate full projections for
configured checkpoints—initially every chapter if affordable, otherwise every
chapter's claims plus page/search snapshots on demand.

At sampled boundaries `R`, compare:

1. a database built with only Chapters `1..R`; and
2. the complete database viewed at reader boundary `R`.

All normalized reader-observable outputs must match. A zero-row future topic
must be indistinguishable from a topic never ingested.

### Phase F: freeze a reproducible release

Record:

- source and asset manifest digests;
- model and embedding digests;
- prompt, schema, ontology, and resolver versions;
- accepted/rejected/quarantined counts;
- evaluation metrics and sampled adjudications;
- migration and application versions.

The expensive model build becomes a reproducible content release. Routine app
startup, migrations, projection refreshes, and health checks should be scripted
separately from the batch compiler.

## Evaluation matrix

No single “graph accuracy” number is sufficient. Evaluate each contract at the
stage where it can fail.

| Area | Metric or test | Unit | Release expectation |
|---|---|---|---|
| Source fidelity | Parsed block order/text/hash agrees with EPUB fixtures | Block | Deterministic; any mismatch blocks build |
| Evidence validity | Exact span resolves uniquely under the stored source hash | Candidate | 100% for published candidates |
| Mention coverage | Precision/recall against labeled mention spans | Window and entity family | Report by frequency and chapter strata |
| Atomic claim precision | Human-supported accepted claims / sampled accepted claims | Claim | High precision; report confidence interval |
| Information retention | Gold facts recoverable from the graph without source rereading | Chapter and corpus sample | Compare extraction versions |
| Epistemic fidelity | Correct observed/claimed/rumored/deduced/disputed framing | Claim | Separate from factual support |
| Blocking recall | True match has at least one candidate in top `K` | Mention/entity | Tune sparse+dense union before judging resolver |
| Resolution precision/recall | Pair and cluster scores on labeled identities | Pair and component | Weight false merges more heavily than missed merges |
| Temporal identity safety | Future-only equivalence changes an earlier visible entity/page | Adversarial fixture | Zero changes |
| Predicate consistency | Canonical mapping pair F1 plus unmapped-tail rate | Raw predicate | Report per ontology version |
| Contradiction preservation | Conflicting supported claims remain distinct and chronological | Fixture/claim set | No silent overwrite |
| Refinement utility | Valid new or repaired atoms per model token and per reviewed item | Gleaning pass | Must decline predictably; stop by policy |
| Provenance completeness | Every artifact dependency expands to source spans | Artifact | 100% for published artifacts |
| Editorial groundedness | Every sentence/field is entailed by listed eligible dependencies | Page section/caption | Unsupported output blocks publication |
| Retrieval quality | Recall@K, nDCG, exact alias recall, and no-result precision | Query at boundary `R` | Evaluate at multiple prefix lengths |
| Spoiler noninterference | Prefix-only DB equals full DB at boundary `R` | Response, ordering, counts, caches | Exact normalized equality |
| Image safety | Placement, caption, topic links, and metadata are all eligible | Image result | Zero future placements or annotations |
| Reproducibility | Same inputs/version produce identical accepted semantic records | Build shard | Differences require recorded cause |
| Incremental invalidation | Source/prompt/schema change rebuilds only dependent nodes | Build graph | Verified with mutation tests |
| Operational completeness | Manifest items in accepted/rejected/quarantined terminal states | Run | 100%; no silently abandoned tasks |

KGGen's MINE evaluation provides two useful patterns: test whether manually
verified source facts remain recoverable from the graph, and test downstream
question answering over a corpus-scale graph. On the authors' benchmark,
their staged extraction and iterative resolution outperformed the compared
GraphRAG and OpenIE configurations in information retention
([KGGen abstract](https://proceedings.neurips.cc/paper_files/paper/2025/hash/2b368455e832d2b1a60bcad8c4c6481f-Abstract-Conference.html)).
Those reported numbers are not portable targets, but the evaluation structure
is valuable.

SocraticKG likewise frames graph construction around coverage and relational
fragmentation, using grounded question-answer intermediates and 5W1H expansion
before triples
([SocraticKG](https://aclanthology.org/2026.findings-acl.1951/)). For this
repository, use an **evidence-question ledger** only to locate supported gaps:
every answer must resolve to a source span in the current window. Do not let
the model invent open questions and answer them from memory.

### Required adversarial fixtures

Include hand-authored synthetic text, not series content, covering:

- a late alias that would merge two early records;
- two similar names that remain distinct;
- a classification that becomes more specific later;
- an early claim later contradicted;
- a compound sentence with only one supported subclaim;
- repeated image bytes placed in different chapters;
- a future-only topic queried at an early boundary;
- equal vector scores where a future vector could change ordering;
- an ontology term introduced late but applicable to earlier raw predicates;
- a source hash change that invalidates exact offsets.

These fixtures should run in CI without requiring the private book corpus.

### Ablation plan

Measure the value and risk of each expensive pass rather than assuming that
more LLM calls are better:

| Build variant | What it isolates |
|---|---|
| Source-local one-pass baseline | Current precision, recall, cost, and fragmentation |
| + evidence inventory | Whether harvest-before-interpret improves recall and grounding |
| + capped coverage gleaning | Marginal recall per token and hallucination change |
| + schema canonicalization | Predicate consistency and mapping errors |
| + sparse+dense blocking | Candidate recall and pair-comparison cost |
| + LLM reconciliation | Entity fragmentation reduction and false-merge risk |
| + source-grounded refinement | Compound-claim repair and information retention |
| + community audit | Coverage discoveries that local queues did not find |

Always report spoiler noninterference and false-merge counts beside quality
improvements. A higher retrieval score is not an improvement if it crosses the
reader boundary.

## Concrete recommendations for this repository

1. **Name the subsystem `corpus compiler`.** Keep extraction, private
   reconciliation, and reader publication as visibly separate packages and
   database schemas.
2. **Allow full-book batch processing now.** The default browser reader state
   can remain Chapter 1 because ingestion state is not reader clearance.
3. **Keep source-local references through extraction.** Do not expose raw
   persistent entity IDs to the model.
4. **Add private hypothesis tables.** Candidate equivalence, predicate mapping,
   contradiction, and community tables must not be queried by reader routes.
5. **Compile identity per prefix.** A global entity cluster is an administrative
   hypothesis; visible entity components use only eligible equivalence edges.
6. **Adopt a versioned ontology compiler.** Preserve raw predicates and map
   them post-hoc using an EDC-style retrieved schema subset.
7. **Make gleaning ledger-driven and capped.** Require exact evidence, measure
   marginal yield, and treat abstention as a terminal result.
8. **Use validators on evidence packets.** Never verify against full-book
   summaries or model memory.
9. **Store complete dependency closures.** Search rows, prose, captions,
   redirects, communities, and caches all inherit the maximum chapter label.
10. **Keep GraphRAG optional and downstream.** Export a private graph or fixed
    eligible prefix through BYOG for community experiments; do not let
    GraphRAG write authoritative claims or identity merges.
11. **Build gold fixtures before the full run.** Measure blocking separately
    from reconciliation and precision separately from information retention.
12. **Automate the ordinary operations.** One command should start local
    services, migrate the typed schema, verify model availability, resume the
    manifest, and display pipeline health; a separate explicit command should
    compile and publish a content release.

## Proposed typed package boundaries

The exact names can change, but keeping these contracts separate will make the
implementation and migrations easier to reason about:

```text
packages/source-manifest
  SourceDocument, SourceBlock, ImagePlacement

packages/extraction-protocols
  MentionInventory, RawEntity, RawClaim, EvidenceLocator

packages/corpus-schema
  EntityTypeDefinition, PredicateDefinition, RawPredicateMapping

packages/reconciliation
  CandidatePair, ResolutionDecision, ReferentHypothesis

packages/refinement
  CoverageItem, RefinementProposal, ValidatorVerdict

packages/prefix-compiler
  IdentityEvent, PublishedClaim, DependencyClosure, PublicationReceipt

packages/editorial-projections
  TopicSection, SearchDocument, ImageAnnotation, GraphProjection

packages/evaluation
  GoldFixture, MetricResult, NoninterferenceComparison, ReleaseGate
```

Database migrations should be generated from the type-first schema and applied
automatically by the local development and batch commands. Generated migrations
still need deterministic review in version control; “automated” should mean no
handwritten schema drift, not unreviewed production mutation.

## What not to do

- Do not ask one model call to extract, resolve, canonicalize, summarize, and
  publish a chapter.
- Do not merge full-corpus entities destructively.
- Do not backfill early entity pages with later canonical names or types.
- Do not treat community summaries as evidence.
- Do not use numerical model confidence as a visibility or publication gate.
- Do not let a validator inspect more of the book than the evidence contract
  requires.
- Do not re-extract the whole corpus when only an ontology mapping changes.
- Do not measure only triple validity; also measure retained information,
  entity fragmentation, temporal safety, and retrieval behavior.
- Do not hide future rows only at rendering time. They must be absent from
  every eligible projection, search candidate set, count, cache, and error
  branch.

## Primary and official sources

- Microsoft Research,
  [From Local to Global: A Graph RAG Approach to Query-Focused Summarization](https://www.microsoft.com/en-us/research/publication/from-local-to-global-a-graph-rag-approach-to-query-focused-summarization/)
- Microsoft GraphRAG,
  [default indexing dataflow](https://microsoft.github.io/graphrag/index/default_dataflow/),
  [indexing methods](https://microsoft.github.io/graphrag/index/methods/),
  [configuration](https://microsoft.github.io/graphrag/config/yaml/), and
  [Bring Your Own Graph](https://microsoft.github.io/graphrag/index/byog/)
- Zhang et al.,
  [EDC: Extract, Define, Canonicalize](https://aclanthology.org/2024.emnlp-main.548/)
- Mo et al.,
  [KGGen: Extracting Knowledge Graphs from Plain Text with Language Models](https://proceedings.neurips.cc/paper_files/paper/2025/hash/2b368455e832d2b1a60bcad8c4c6481f-Abstract-Conference.html)
- Ozaki et al.,
  [Universal Dense Blocking for Entity Resolution](https://arxiv.org/abs/2404.14831)
- Liu et al.,
  [Entity Resolution with LLMs Using Uncertainty Reduction](https://arxiv.org/abs/2401.03426)
- Ye et al.,
  [How to Talk to Language Models for Entity Matching](https://aclanthology.org/2025.findings-naacl.437/)
- Dey et al.,
  [Tree-KG](https://aclanthology.org/2025.acl-long.907/)
- Liang et al.,
  [SocraticKG](https://aclanthology.org/2026.findings-acl.1951/)
- Chen et al.,
  [GraphRefine](https://aclanthology.org/2026.acl-long.1353/)
- Zhang et al.,
  [GraphJudge](https://aclanthology.org/2025.emnlp-main.554/)
- Jasim et al.,
  [Evidence Grounding versus Memorization in Knowledge Graph Fact Verification](https://aclanthology.org/2026.fever-1.3/)
- Moxon,
  [Executable Schema Contracts for Knowledge-Graph Extraction](https://arxiv.org/abs/2606.05415)
