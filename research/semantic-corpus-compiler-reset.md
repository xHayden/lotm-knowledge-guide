# Semantic corpus compiler reset

**Date:** 2026-07-27  
**Status:** architecture postmortem and replacement direction  
**Scope:** extraction, identity resolution, topic admission, editorial
projection, evaluation, and ingestion operations

This report is intentionally spoiler-neutral. It discusses pipeline behavior
and reader tasks without recording story knowledge.

## Executive verdict

The project has been hill climbing.

There has been real engineering work and several sound safety improvements, but
reader value has not been measured independently and has not advanced in
proportion to the code churn. The recent loop optimized prompts, regular
expressions, thresholds, and regression tests against the same first few
chapters that exposed each failure. That made individual examples pass while
increasing the number of interacting semantic authorities.

The central architectural mistake is not “too much deterministic code” or
“too little LLM.” It is an incorrect authority boundary:

> Trusted code currently interprets English after the model and can create,
> merge, delete, classify, rewrite, or publish semantic knowledge.

The model is therefore not the sole semantic authority even though prompts are
treated as if it were. At the same time, it is reused as generator, recall
pass, resolver, writer, and judge, so the probabilistic stages are not
independent evidence and likely share systematic errors. The result is a system
where a prompt can improve
while the published article does not, and where fixing one source construction
creates a new failure in identity, provenance, or article compilation.

The replacement is a **semantic corpus compiler**:

```text
immutable source
  → source-local semantic harvest
  → durable candidate and evidence ledger
  → private corpus-level schema and identity hypotheses
  → source-grounded repair and adjudication
  → sequential chapter-prefix compiler
  → explicit topic/article projection
  → spoiler noninterference and reader-task evaluation
```

An evaluated semantic component owns open-language interpretation; the first V2
baseline is model-led, but a trained IE/coreference component or reviewed
adjudication may outperform it for a measured task. Deterministic code owns
source fidelity, provenance, temporal authorization, schema integrity,
transactions, and publication safety. Unvalidated surface-language heuristics
do not assert reader-visible semantics. No ledgered semantic candidate is
silently deleted, and no intermediate stage is an irreversible gate.

## What was examined

This conclusion comes from four independent views of the repository:

1. commit history and file growth;
2. the live extraction, reconciliation, snapshot, and reader pipeline;
3. corpus logs and persisted run state;
4. current primary research on knowledge-graph construction, narrative
   coreference, salience, factual refinement, LLM judging, and temporal search.

The findings agree with the repository's earlier
[corpus-scale extraction report](./corpus-scale-knowledge-extraction.md). That
report already made private full-corpus harvest, representative gold fixtures,
post-hoc canonicalization, and prefix publication the first-class design. The
implementation instead invested in bounded gleaning and chapter-local compiler
repairs before those foundations existed.

## Activity was high; measured reader progress was low

Between commits `b98ab86` and `7b4829b`, roughly eight hours:

- 40 commits changed 47 files;
- excluding generated migration snapshots, about 5,510 lines were inserted and
  272 deleted;
- 46 tests and about 1,608 test lines were added;
- no reader page, component, or stylesheet changed;
- `packages/ingest/src/pipeline/extract.ts` grew from 2,352 to 3,055 lines
  during this interval; it had been about 1,900 lines at the earlier
  `ba7d4d0` simplification checkpoint;
- `packages/ingest/src/pipeline/snapshots.ts` grew to 3,318 lines, 764 lines
  larger than immediately after the commit named “simplify editorial
  compiler.”

Some of those changes are legitimate correctness work. The problem is the
absence of an external scorecard:

- no held-out mention or fact annotations;
- no measured entity-linking candidate recall;
- no false-merge rate;
- no page-admission usefulness labels;
- no search recall set;
- no cross-run stability result;
- no completed Chapter 1–30 audit.

The process also overindexed on perfect local analysis. We repeatedly stopped
the corpus at the first imperfect entity, sentence, relationship, or article,
then tried to make that case provably correct before allowing the run to
continue. That is the wrong order for a one-time corpus build. We first needed
a broad, quality baseline that completed enough chapters to expose the actual
error distribution. Precision, recall, article usefulness, and spoiler safety
could then be improved against that representative run. Pursuing local
perfection before obtaining the baseline kept the system on four heavily tuned
chapters and made every new observation look like a release blocker.

The only reader audit covers Chapter 3. The working database reached raw
publication through Chapter 4 while the reader-ready boundary remained at
Chapter 3. The requested Chapter-30 work never produced a 30-chapter
evaluation. It repeatedly entered the Chapter 4 editorial queue, and the
durable state examined on 2026-07-27 ended with two distinct article inputs
failing
`SNAPSHOT_EDITORIAL_GROUNDING_FAILED:SPARSE_CONTEXT_OMITTED`.
Consequently, commit volume, test volume, accepted-candidate counts, passing
canaries, and the number of apparent snapshot jobs cannot be used as evidence
that the core reader story improved.

## The causal loop

The recent behavior is not a collection of unrelated bugs. It is one feedback
loop.

### 1. Entity discovery is an irreversible gate

The current pipeline runs entity inventory first and freezes a dense chapter
registry. Observations, relationships, details, claim recall, and relationship
recall may refer only to that registry.

If inventory misses a referent:

- the mention ledger may retain a noisy unresolved surface span, but no later
  claim can attach semantic knowledge to that missing referent;
- no relation pass can create or repair the missing endpoint;
- no downstream validator can see the omitted knowledge;
- the only available repair is another inventory pass or deterministic entity
  injection.

This converts one probabilistic miss into guaranteed loss in every later stage.

### 2. Each miss added another non-independent pass

The chapter pipeline accumulated:

1. primary entity inventory;
2. entity recall;
3. observations;
4. relationships and details;
5. whole-window claim recall;
6. relationship-only recall;
7. optional mention-gap gleaning;
8. batched semantic validation.

These passes use the same local model, the same chapter text, overlapping
instructions, and the same frozen registry. “Independently prompted” is not
independent evidence. The passes are likely to share systematic errors, repeat
the same omission, and duplicate the same success.

The follow-on patches show the coupling:

- a new recall pass duplicated supported relationships;
- same-chapter semantic deduplication was added;
- broader inventory recreated prior entities;
- deterministic prior-identity reuse was added;
- added identity edges reused the same evidence and hit a uniqueness failure;
- evidence-span reuse was then added;
- the changed Chapter 4 designation and reconciliation inputs were followed by
  sparse-context failures in the canonical article compiler.

More passes increased activity and failure surface without creating a measured
recall guarantee.

### 3. Deterministic English heuristics became semantic authorities

Natural-language heuristics are spread across extraction, reconciliation,
publication, and presentation:

- `packages/ingest/src/pipeline/designations.ts` parses hand-written title,
  suffix, possessive, and sentence-frame constructions and injects entity
  candidates.
- `packages/ingest/src/pipeline/coverage.ts` uses capitalization, function-word
  lists, token overlap, and designation fragments to define its coverage
  scaffold.
- `packages/editorial/src/index.ts` admits nearly every non-person noun as
  lookup-worthy while using capitalization to reject some person phrases.
- `filterPriorReferenceAlignment` in `extract.ts` deletes claims when generated
  reader prose does not literally contain the prior canonical name.
- orphan pruning uses name occurrence and English placeholders to decide
  whether an entity survives.
- `packages/ingest/src/pipeline/relationships.ts` reconstructs kinship from a
  small grammar over generated prose, after semantic validation.
- reconciliation uses token overlap, containment, rename cues, embedding
  thresholds, co-mentions, and fixed caps to decide which identity pairs the
  model may adjudicate.
- snapshot compilation uses token containment, stemming, quotation detection,
  grammatical subject parsing, and sentence templates for semantic
  deduplication, stability, orientation, and fallback publication.
- reader article and connection code still interprets English predicates and
  sentences to choose sections and link importance.

Candidate generation by lexical or regex methods is reasonable. Unvalidated
surface-language rules must not publish, merge, delete, close semantic
coverage, or determine article existence. Deterministic schema mechanics may
materialize an already accepted predicate's declared inverse or symmetry when
they preserve the same provenance and visibility; they may not infer
open-world or transitive meaning by default.

### 4. Generated prose is hidden control flow

Structured references are sometimes validated through the model's generated
`readerText`. A supported claim can be dropped because its paraphrase uses a
pronoun, alternate name, shortened name, or contextual phrasing rather than
the preferred label.

This reverses the correct dependency:

```text
current:
structured claim → generated sentence → infer whether structured claim is valid

required:
evidence + structured claim → validate structure
structured claim → later generate reader sentence
```

The logs contain many deleted candidates about people, places, prices,
physical details, actions, and relationships at the
`prior_reference_alignment` gate. Those records were removed before the
semantic validator, so an improved validator could never recover them.

Conversely, kinship edges synthesized from reader prose are added after
validation. The validator therefore sees neither some valid rejected facts nor
some published derived facts.

The audited ledger makes the metric problem visible. Through the then-persisted
Chapter 4 state, the capitalization scaffold contained 1,213 mention-like
spans: 545 marked covered, 459 automatically excluded, and 209 unresolved.
Of the exclusions, 395 were categorized as sentence-initial and 64 as
closed-class. Those numbers do not describe meaningful-source recall; they
describe decisions over a regex scaffold. Separately, the Chapter 5 log alone
lists 14 candidate facts removed by prior-reference alignment before semantic
validation. Several concern grounded descriptions, actions, or structured
details rather than malformed references.

### 5. Extraction and page admission are conflated

A grounded mention, a durable fact, and a useful wiki page are different
things. The current system lacks a persisted, authoritative chapter-stamped
decision such as:

```text
topic
alias
claim_only
event_context
incidental
source_noise
unresolved
defer
```

As a result:

- a generic noun can become a thin article;
- a useful fact can disappear because its subject does not deserve a page;
- repeated mentions can become repetitive pages instead of facts under a
  broader concept;
- improving mention recall can worsen the index by creating more hollow
  topics.

The topic-admission audit diagnoses this, but an audit is not an operational
admission boundary.

### 6. “Fail closed” conflated safety with quality

Failing closed is correct for:

- unknown source chapter;
- invalid evidence offsets or hash;
- future dependencies;
- unauthorized historian scope;
- malformed identifiers and foreign keys;
- incomplete publication transactions.

It is not a recall strategy. Silently dropping an uncertain but grounded
semantic candidate avoids a false positive, but it also destroys potentially
useful knowledge and makes the omission invisible.

The semantic alternatives should be `repair`, `unresolved`, `abstain`,
`quarantine`, or `human_review`, all with exact reasons. Safety gates decide
whether data may publish. They do not decide whether the underlying source
knowledge existed.

### 7. Harvest is coupled to editorial publication

The current completion command repairs reader snapshots before advancing later
chapters. One weak article at an early boundary can prevent harvesting later
chapters.

That directly contradicts the intended three-plane compiler:

- full-corpus source-local harvest should be private, independently resumable,
  and parallelizable only when runtime justifies it;
- corpus reconciliation should be private and rerunnable;
- sequential prefix publication should be the only stage blocked by an
  editorial failure.

The present coupling keeps the project optimizing the first failing article
instead of learning from the corpus.

### 8. Operational state is not expressive enough

The Chapter-30 run and code inspection expose several operational gaps:

- status reports a configured global target rather than a durable,
  phase-specific account of the invocation's actual work;
- foreground and background workers could overlap because process exclusivity
  is not enforced by a database build lease;
- a process can die before in-memory protocol work becomes durable;
- the progress log compresses several different claim protocols into the same
  visible phase;
- rejected semantic payloads and structured reasons are not retained
  comprehensively.

“The worker is running” and “the build is complete” need to be database facts,
not inferences from a PID file or final log line.

#### Confirmed Chapter 4 concurrency incident

The durable Chapter 4 snapshot history makes the operational failure
measurable:

- 53 snapshot-stage run rows were written for 31 distinct input hashes;
- 22 input hashes were executed twice, accounting for exactly 22 excess runs;
- the duplicate runs for the same hashes overlap in wall-clock time, so these
  were concurrent executions rather than ordinary sequential retries;
- 49 runs succeeded and four failed; the four failures were two distinct
  article inputs, each executed twice; and
- one active run was relabeled
  `SNAPSHOT_PREVIOUS_RUN_INTERRUPTED` by another invocation, then later wrote a
  successful terminal state.

The code explains the evidence. At the start of every chapter,
`backfillPublishedSnapshots` marks every `running` snapshot row for that book
and chapter as failed. It does not check an owner, heartbeat, expiry, or fencing
token. Each invocation then reads the existing artifact hashes into memory,
constructs its own pending list, and inserts one run row immediately before
processing an item. It does not reserve the input before the model call. Two
workers that overlap can therefore select and execute the same content-addressed
inputs, while each mistakes the other's live row for an interrupted run.

The normal Chapter 4 fan-out is itself larger than the number of newly
introduced topics. The selector includes subjects and objects of current
relationships, topics with current claims, and previously known names found in
current reader text. It canonicalizes those candidates into cumulative pages.
An item can require an article snapshot, a presentation, or both, but all three
cases are logged as `stage: "snapshot"`. Roughly 31 distinct cumulative page
inputs is therefore plausible for this state; 53 executions is not. The log
does not mean that 53 new entities or 53 independent summaries were created.

A database reset and single-worker retry would remove the concurrent
duplication for that attempt. It would not change the legitimate cumulative
fan-out, decouple harvest from editorial publication, or resolve the two
content-addressed editorial failures. Retaining the cache can replay the same
failed verdict; deleting it merely rerolls the model and discards useful
incident evidence. Resetting is not a recovery protocol.

#### Structural operational remedy

This incident confirms rather than changes the proposed compiler reset. The
non-brittle bootstrap is deliberately smaller than a distributed scheduler:

1. Hold one PostgreSQL session advisory lock for `(book, phase)` for the whole
   invocation. A second CLI refuses to start. PostgreSQL releases the lock if
   the process or connection dies.
2. Materialize all expected work items before model calls. Give each a unique
   semantic idempotency key such as
   `(book, phase, boundary, scope, source_state_hash, compiler_fingerprint)`;
   do not include a per-process invocation ID in that uniqueness boundary.
3. Process those items with one writer. On restart under a newly acquired lock,
   resume terminal results and explicitly requeue only items left by the prior
   invocation. Never mass-fail every `running` row while another writer may
   exist.
4. Run slow model work outside a database transaction. Stage immutable results,
   then use a short publication transaction that revalidates the input
   manifest, idempotency key, and complete dependency set. A
   [transaction-level advisory lock](https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS)
   may serialize this final `(book, projection, chapter)` activation; it is not
   a substitute for the invocation lock.
5. Keep `harvest`, `compile-private`, `publish-prefix`, and
   `build-projections` as separate queues and boundaries. An editorial failure
   becomes a terminal quarantined projection item and release-report entry; it
   cannot stop source-local harvesting of later chapters.
6. Report distinct stages and durable counts: expected, pending, running,
   terminal, quarantined, reused, and activated. Presentation-only work must not
   masquerade as a generated article snapshot.

This design prevents the observed duplicate ownership and survives process
death without making parallel execution a prerequisite. If measurement later
justifies multiple workers, replace the single-writer claim with
[`FOR UPDATE SKIP LOCKED`](https://www.postgresql.org/docs/current/sql-select.html),
heartbeat leases, and monotonic fencing tokens. Do not build those mechanisms
before the baseline needs them.

## Claims that were directionally right but materially misleading

| Claim | What was true | What was misleading |
|---|---|---|
| “Strict coverage” | Required protocol rows and selected detected gaps can be checked | It does not measure recall against source truth and ordinary undetected or excluded mentions remain invisible |
| “Independent recall” | A separately prompted pass runs | The same model, evidence, registry, and similar objective are not independent and likely share systematic errors |
| “Artifact recall is a corpus invariant” | One named regression case is protected | A hard-coded canary is not artifact-class recall |
| “Typed designations are only candidates” | They still pass later gates | They have semantic authority because they create registry entities and become part of strict coverage |
| “Referent discovery is separate from topic admission” | The distinction exists in research and audits | No authoritative persisted topic-admission stage exists in the live pipeline |
| “Surface variation does not determine knowledge” | Some final prose checks were removed | Token overlap, stemming, containment, subject parsing, and generated-name alignment still delete or merge facts |
| “All candidates were accepted” | Emitted records passed a particular stage | Candidate counts include repeated pass output and say nothing about facts that were never proposed |
| “The semantic validator protects publication” | It evaluates surviving candidates | Earlier heuristics delete records before it, and some derived relationships are added after it |
| “Atomic chapter publication” | The reader boundary advances only after article checks | Raw claim publication, identity reconciliation, snapshot compilation, and reader activation are separate failure surfaces |
| “The Chapter-30 run demonstrates broader progress” | One logged invocation reported 22 of 23 selected Chapter 4 items before failing | Concurrent invocations duplicated work, the durable boundary remained at Chapter 3, and no completed 30-chapter evaluation exists |
| “Research-backed gleaning” | Bounded repeated extraction exists in prior systems | GraphRAG gleaning does not prove exhaustive narrative extraction, and the repository skipped its own higher-priority labeled corpus pilot |

The most damaging metric substitution was:

```text
coverage of what this implementation noticed
```

being reported as:

```text
coverage of what the chapter contains
```

Only an independently constructed reference set—primarily adjudicated source
windows for this project—can support an empirical recall claim. It estimates
recall over its strata; it does not prove exhaustive full-corpus coverage.

## What current research supports

The literature does not support replacing every regex with one unconstrained
LLM call, nor does it establish one universally best pass ordering. It offers
several viable joint and staged decompositions. The compiler below is this
project's evidence-preserving hypothesis and must be tested by ablation.

### Open extraction before canonicalization

[Extract, Define, Canonicalize (EDC)](https://aclanthology.org/2024.emnlp-main.548/)
separates open extraction, schema definition, and post-hoc canonicalization.
That motivates testing a design which preserves raw names, types, predicates,
and evidence before mapping them into a later ontology.

It is not the only supported decomposition.
[REXEL](https://aclanthology.org/2024.naacl-industry.11/) reports value from a
joint trained document-level architecture covering mention detection, typing,
entity linking, coreference, and relation extraction. The project should
compare joint and staged semantic components while ensuring that neither makes
an imperfect intermediate prediction irreversible.

### Local discovery and distant narrative identity are different tasks

[BOOKCOREF](https://aclanthology.org/2025.acl-long.1197/) shows that current
coreference systems degrade at full-book scale and that book-scale evaluation
changes measured performance substantially. [LlmLink](https://aclanthology.org/2025.coling-main.751/)
uses specialized local NER and distant coreference roles with compact memory
exchange for character-focused long narratives. Together, they motivate
evaluating source-local discovery plus retrieved long-range identity context;
they do not establish that decomposition as universally best.

### Context should be preserved before graph consolidation

[SocraticKG](https://aclanthology.org/2026.findings-acl.1951/) reports that a
grounded QA intermediate can improve factual coverage and relational cohesion
before triple extraction on its evaluated benchmark. Its 5W1H scaffold uses
`who`, `what`, `when`, `where`, `why`, and `how`. This motivates testing a
grounded contextual intermediate for the observed quote-only and context-free
records; `whose` is a project-specific adaptation for ownership and
attribution, not a reported paper result.

[ATOM](https://aclanthology.org/2026.findings-eacl.49/) reports better
exhaustivity and cross-run stability by first splitting documents into
self-contained atomic facts, then merging those facts in parallel on its
evaluated temporal-KG datasets and baselines. It also separates observation
time from valid time. This project's safety design maps source position to
`observed_chapter`: the parser alone assigns it, while a model may describe
story time but may never choose reader visibility.

### Partial errors should be repaired, not only deleted

[GraphRefine](https://aclanthology.org/2026.acl-long.1353/) identifies factual
inconsistencies in generative graph extraction and improves quality through
delete, edit, and rewrite operations rather than deletion-only filtering. It
does not evaluate this project's entity-linking gates. It motivates testing
source-grounded relinking, splitting, rewriting, unresolved preservation, and
quarantine before terminal rejection; some unsupported candidates should still
be rejected.

### Salience is graded and must be calibrated

[GUM-SAGE](https://aclanthology.org/2025.findings-acl.24/) derives graded
entity salience from multiple human summaries and outperforms the compared
direct LLM techniques. “Let the model decide what is important” is therefore
not a sufficient page-admission design. Wiki page usefulness is not the same
task as entity salience; calibrating a semantic admission component against
project-specific reader-usefulness labels is our product inference.

### LLM judging is a quality signal, not a release oracle

[Rating Roulette](https://aclanthology.org/2025.findings-emnlp.1361/) finds
low intra-rater reliability across repeated LLM judgments for the evaluated NLG
tasks. From that and the shared-model design, we infer that a separate call to
the same local model cannot count as independent proof of extraction quality.
It can triage, explain, or propose repairs. An independently constructed,
dual-reviewed/adjudicated reference set plus deterministic safety tests is the
primary release gate.

### Examples should come from a dataset, not a patch queue

[ALLabel](https://aclanthology.org/2025.emnlp-main.1278/) reports that selecting
informative, representative annotations and retrieving them as demonstrations
can outperform baselines under the same annotation budget in its entity
recognition domains. [Contrastive ICL](https://aclanthology.org/2024.findings-emnlp.590/)
reports gains from pairing relevant positive examples with hard negative
examples and their reasoning on its information-extraction benchmarks. These
results motivate evaluating retrieved positive and hard-negative examples here;
they do not guarantee equivalent fiction-domain gains.

As a project reproducibility policy, production examples become a reviewed,
versioned dataset. The prompt should retrieve examples for the current error
family—page versus claim-only, alias versus new entity, explicit versus
inferred relation, none-of-candidates, or abstention. Appending the latest
failure to a global prompt would repeat the same hill-climbing loop in a
different form.

### GraphRAG is not the authoritative architecture

GraphRAG is useful for private community analysis and global query-focused
summarization, not as a temporal truth store or proof of exhaustive extraction.
As an engineering decision, PostgreSQL can remain the canonical relational
claim/edge, full-text, vector, and projection store. A separate graph database
is not currently required for weighted wiki links or hierarchies; those can be
chapter-safe projections over typed edge tables and should be reconsidered only
if measured workloads justify it.

### Search safety remains deterministic

pgvector documents exact versus approximate recall tradeoffs, filtered
approximate-search caveats, and comparison against exact search. Our
conservative noninterference inference is to use exact vector ranking over a
physically eligible chapter prefix with deterministic tie-breaking at this
corpus size. Future vectors must not affect early result existence or order.
See the
[official pgvector documentation](https://github.com/pgvector/pgvector).

## Replacement architecture

### Plane 1: immutable source and source-local harvest

Process the complete book in bounded windows without publishing reader topics.
Each window produces durable typed hypotheses:

```text
source_mention
  id
  source_block_id
  exact_start
  exact_end
  exact_text_hash
  surface_text
  proposed_kind
  disposition

source_referent
  id
  window_id
  local_label
  type_hypotheses[]

raw_fact
  id
  local_subject
  raw_predicate
  local_object_or_value
  epistemic_status
  evidence_span_ids[]
  contextual_frame

raw_relation
  id
  local_subject
  raw_predicate
  local_object
  evidence_span_ids[]

semantic_support_decision
  candidate_id
  supported | partially_supported | unsupported | ambiguous
  adjudicator_version
  rationale
  evidence_span_ids[]

semantic_disposition
  topic_candidate | alias_candidate | claim_only | event_context
  | incidental | source_noise | unresolved
```

Requirements:

- preserve every candidate emitted under the versioned extraction protocol
  once it enters the ledger, with a terminal acceptance, rejection, repair,
  unresolved, or abstention reason; unconstrained model traces may follow a
  separate retention policy;
- an unresolved endpoint is valid intermediate state;
- relation extraction may request missing-referent repair;
- no source-local record contains or chooses a persistent reader entity ID;
- no model chooses its chapter;
- exact span and hash validation proves citation existence, not entailment;
  semantic support is an explicit adjudicated decision;
- no page-admission decision is required to retain a grounded fact.

Use one model-led mention/referent pass and one atomic fact/relation pass as the
first baseline. Compare it with a joint semantic component as well as targeted
repair for measured disagreements or ledger gaps. Do not assume either staging
or more universal passes improves recall without an ablation.

### Plane 2: private corpus compilation

The private compiler may inspect the full corpus to:

- cluster raw entity types and predicates;
- generate sparse and dense identity candidates;
- maintain compact entity memories;
- adjudicate `same`, `distinct`, `related`, or `insufficient`;
- detect contradictions and unresolved high-value clusters;
- prioritize source-grounded repair;
- estimate graded salience and potential article roles.

Every private conclusion retains:

- candidate generators and scores;
- model and prompt digest;
- evidence cards shown to the resolver;
- the complete dependency set for every candidate profile, negative
  alternative, retrieved memory, ontology mapping, community/salience feature,
  and prior projection shown to a semantic component;
- decision, rationale, and abstention;
- ontology or resolver version;
- all source dependencies.

Global identity is a hypothesis graph, not a mutable merge. False merges are
more damaging than temporary duplicates, so `insufficient` is a successful
outcome.

### Plane 3: sequential chapter-prefix compilation

For reader boundary `R`, compile only from source evidence and identity edges
whose complete dependencies are visible by `R`.

```text
eligible evidence at R
  → eligible identity component at R
  → eligible names and claims at R
  → topic-admission decision at R
  → article and search projections at R
```

The full-corpus compiler may know that two source-local records are probably
the same. The reader projection may use that equivalence only from the first
chapter where visible evidence supports it. A future alias cannot rewrite an
earlier title, link, route, search document, graph degree, or article.

Filtering a future-informed verdict by the evidence it chose to cite is not
sufficient. Every input shown to an identity resolver, schema canonicalizer,
support adjudicator, salience component, or article planner is a dependency.
Prefix decisions must either:

1. be recomputed as pure prefix-scoped jobs whose candidate construction and
   context are restricted to dependencies at or before `R`; or
2. carry a mechanically assembled proof object showing that every input shown
   to the semantic component is eligible at `R`.

The prefix compiler never trusts a model-authored list of what influenced it.
Private full-corpus hypothesis IDs and future-derived ontology labels are not
candidate seeds for a prefix job. Predicate/type canonicalization is gated by
the same rule as identity; a future-learned schema term cannot change an early
reader section, label, link weight, or search document.

The existing curated source-name policies for the main character and the
author's dominant historical name remain explicit, narrow presentation policy.
They must not become templates for general string matching.

### Plane 4: article projection

Article writing begins from eligible atomic facts, never raw quotations:

```text
eligible facts
  → semantic fact groups
  → article plan
  → Wikipedia-style overview and sections
  → chronological “what we learned” entries
  → sentence-level evidence dropdowns
```

Topic admission is explicit and recomputable:

```text
admit_page
defer_page
alias_to_existing
claim_on_parent_topic
event_context_only
reject_source_noise
needs_review
```

The first admission baseline uses model judgment with retrieved positive and
negative demonstrations, but it is calibrated against independently
adjudicated reader-usefulness labels and compared with simpler or trained
alternatives. Facts survive independently of page admission. This lets
repeated small denominations enrich a useful currency page without creating
repetitive denomination-occurrence pages.

Reader-visible graph weights are also projections. Rank links by:

- explicit relation type and direction;
- number and quality of eligible supporting facts;
- recency and persistence where appropriate;
- entity salience at the active prefix;
- hierarchy or containment semantics;
- editorial relevance to the current article.

The weighting formula and any semantic relevance proposal are product
hypotheses to calibrate and ablate against reader tasks. Co-occurrence can
generate candidates but cannot establish a relationship. A declared inverse or
symmetric form of an accepted typed edge may be materialized mechanically with
the same provenance and visibility.

## Responsibility boundary

| Deterministic authority | Evaluated semantic authority |
|---|---|
| Parse EPUB structure, chapter, blocks, and images | Discover meaningful mentions and source-local referents |
| Assign exact source offsets and content hashes | Interpret types, artifacts, concepts, events, and relationships |
| Validate that cited evidence exists exactly and uniquely | Adjudicate whether the evidence semantically supports each hypothesis |
| Enforce schemas, enums, IDs, foreign keys, and receipts | Produce atomic fact and relation hypotheses |
| Fix prefix historian scope at Chapter N−1 | Resolve aliases/coreference from retrieved eligible context |
| Preserve every ledgered candidate and terminal disposition | Return `existing`, `new`, `ambiguous`, `none`, or `abstain` |
| Generate lexical/vector/regex candidate lists | Adjudicate identity candidates with reasons |
| Enforce dependency-derived visibility | Classify semantic disposition and article role |
| Enforce transactions, idempotency, leases, and activation | Group facts, plan articles, and write grounded prose |
| Exact structural and content-ID deduplication | Semantic deduplication and consolidation |
| Prefix filtering before search/ranking/graph expansion | Editorial relevance and weighted-link proposals |
| Noninterference and evidence-integrity tests | Repair proposals for uncertain or inconsistent records |

The first V2 semantic baseline uses the local model. A trained IE/coreference
component or reviewed adjudication may own a measured task when evaluation
shows it performs better.

Unvalidated surface-language heuristics may propose work. They may not:

- publish an entity or claim;
- merge identities;
- silently delete a ledgered semantic record;
- close semantic coverage;
- infer an open-language relation;
- decide page admission;
- rewrite a claim's meaning.

Deterministic code may reject publication for invalid schema, evidence,
reference, dependency, or chapter safety while retaining the proposal and
reason. It may materialize only explicitly declared, provenance-preserving
schema derivations such as the inverse of an accepted symmetric or inverse
relation.

## Model tools

The chapter-safe model should receive small, purpose-specific tools:

```text
resolve_exact_prior_name(mention)
search_prior_entities(mention, local_context, proposed_kind)
get_prior_identity_card(candidate)
get_prior_neighbors(candidate, relation_hints)
```

The executor, not the model, fixes every tool at Chapter N−1. The model cannot
supply or lower a chapter. Candidate resolution always supports:

```text
existing
new
ambiguous
none_of_candidates
abstain
```

Tool results are context, not evidence for a new fact. Publication still
requires current source evidence and a semantic-support decision. Every
resolution stores a receipt binding the exact mention, candidate set, complete
shown-context dependencies, boundary, tool input/output hash, and semantic
decision. Prior article prose is excluded from extraction and identity tools;
an article projector may use an eligible prior projection only for style
continuity, never as evidence.

## Breadth-first bootstrap policy

The target architecture above is a direction, not a prerequisite checklist for
the next run. The immediate problem is inability to traverse a representative
corpus without stopping to perfect the first bad output. Implementation order
therefore follows a deliberately simple rule:

```text
make the whole path finish
  → observe the error distribution
  → fix the largest structural class
  → measure again
```

The first baseline should use one worker, one source-local semantic extraction
pass, one bounded schema repair, one projection attempt, and no universal
gleaning or same-model quality-judge loop. Preserve the raw response, parsed
candidate, exact evidence, and terminal disposition in a small typed envelope.
Do not design the final ontology, resolver, distributed scheduler, or article
policy before this path has completed Chapter 1–30.

Work completion and content acceptance are separate:

| Outcome | Run behavior |
|---|---|
| Source parse/hash corruption, database invariant failure, lost job ownership, or possible future-data leakage | Stop the affected phase; this is a structural or safety failure |
| Unsupported generated prose | Quarantine that prose and continue; it must never become reader-visible |
| Invalid model payload after one bounded repair | Preserve the response, mark the item terminal-invalid, and continue |
| Unresolved identity, predicate, or topic admission | Preserve `unresolved` or `abstain` and continue |
| Weak lead, repetition, missing sparse context, or poor page organization | Record an editorial-quality failure and continue; do not block harvest or the entire chapter |
| Optional presentation, image title, or caption failure | Omit or reuse the last eligible safe artifact and continue |

A chapter or build is operationally complete when every expected work item has
a durable terminal state, not when every item succeeded. Reader activation is
stricter: every artifact actually exposed to the reader must pass evidence,
dependency, chapter, and noninterference gates. A quarantined optional article
projection may make one page incomplete, but it cannot expose a spoiler and
must not prevent safe claims or other pages at that chapter from becoming
available.

For the one-time baseline, deliberate concurrency is unnecessary. Acquire one
database session advisory lock per book and refuse every overlapping mutating
compiler command for that book.
Make work items durable before calls and resume terminal/pending state after a
crash. Add expiring leases, fencing, sharding, or multi-worker claiming only
after measured runtime shows that a single worker is insufficient. This is
smaller and directly prevents the overlap observed in the Chapter 4 incident.

Run discipline is equally important:

- freeze code and prompts for the duration of a baseline run;
- do not stop to inspect or repair individual pages while it is running;
- complete Chapter 1–30 through extraction, private compilation, projection,
  and reader-safety audit;
- then run source-local harvest across all 1,430 chapters before adding
  quality-oriented passes;
- review failures by frequency, reader impact, and pipeline stage, not by which
  example was noticed first; and
- accept a change only for a repeated error class, a measured aggregate
  improvement, or a genuine spoiler/source-integrity defect.

The Chapter 1–30 baseline is diagnostic content, not a trusted release. Its
purpose is to establish that the complete path is traversable and to produce
the denominator needed for better decisions.

## Evaluation after the broad baseline, before further prompt tuning

After the uninterrupted baseline completes, create a labeled product sample and
a separate corpus-scale reference set rather than adding examples after each
failure.

### Sampling

Use Chapter 1–30 as the initial contiguous product pilot. Chapters 1–4 have
already been tuned against and belong in training/development, never the blind
holdout. Stratify the remaining pilot windows by:

- chapter and window length;
- dialogue versus narration density;
- named-term and pronoun density;
- artifacts, places, organizations, ordinary concepts, and events;
- aliases, renames, and ambiguous same-name cases;
- sparse versus information-dense passages;
- chapters with and without image placements.

The release benchmark also needs private, spoiler-contained windows sampled
from early, middle, and late full-book strata. Include long-range alias and
coreference chains, evolving names/types, predicate drift, and identity
families that cross many chapters. Split by chapter/window clusters and
identity families, not random spans, so near-duplicate evidence cannot leak
between train and test.

Label training/development data and keep a dual-reviewed/adjudicated blind
holdout. Active selection can focus effort on disagreements and high-impact
uncertainty, but the final test sets stay frozen. Private later-book
annotations never enter reader-visible documentation or fixtures.

### Independent metrics

1. meaningful mention and referent precision/recall;
2. exact evidence validity;
3. semantic support/entailment accuracy, separate from span validity;
4. atomic fact precision and recall;
5. relationship precision/recall, including multiple relations per pair;
6. identity-candidate recall at `K`;
7. resolver precision, recall, abstention, and false-merge rate;
8. alias/coreference cluster quality;
9. raw-to-canonical predicate mapping quality;
10. semantic-disposition accuracy;
11. page-admission precision/recall against reader usefulness;
12. article orientation, factual coverage, redundancy, and attribution;
13. search recall@K and no-result precision at multiple chapter boundaries;
14. cross-run stability;
15. prefix/full-database spoiler noninterference on every observable surface.

Candidate count, accepted count, protocol completion, and article-validator
pass rate remain operational metrics. They are not semantic quality metrics.

### Required ablations

Compare on the same frozen set:

1. one source-local semantic pass;
2. joint versus staged mention/fact/relation extraction;
3. plus retrieved demonstrations;
4. plus prior-identity tools;
5. plus targeted repair;
6. plus corpus-level canonicalization;
7. plus article admission and projection.

Report accuracy, information retention, runtime, model tokens, false merges,
and spoiler safety for every variant. A pass stays only if it adds measured
value.

## Operational reset

### Stop doing

- Do not add another English suffix, noun, quotation, kinship, possession, or
  sentence-frame rule to fix a story example.
- Do not add another universal LLM pass without an ablation.
- Do not call a hard-coded canary a corpus invariant.
- Do not report coverage without a labeled denominator.
- Do not use generated reader prose to validate structured knowledge.
- Do not block full-corpus harvest on an early article projection.
- Do not treat the same model as an independent release judge.
- Do not require every local article to be editorially perfect before producing
  a broad diagnostic corpus run.
- Do not run the current Chapter-1–4 loop again as evidence of architecture
  progress.

### Keep

- deterministic EPUB parsing and source hashes;
- exact source spans and provenance;
- chapter-stamped immutable claims and system-time correction history;
- dependency-derived visibility;
- fixed N−1 historian scope and receipts for prefix-safe resolution and
  publication; private source-local harvest and corpus analysis are separate;
- PostgreSQL/Supabase, full text, pgvector, and exact eligible-prefix search;
- cookie-scoped reader progress beginning at Chapter 1;
- precomputed sparse article projections;
- curated, explicit presentation-name policy;
- reader-boundary noninterference tests.

### Demote or retire from semantic authority

- `designations.ts`: retain only as an additive audit/candidate signal;
- capitalization and closed-class coverage parsing: diagnostic only;
- generated-text prior-reference alignment: remove as a rejection gate;
- orphan-by-name pruning: replace with explicit semantic disposition;
- prose-derived kinship and place inversion: retire the English parsers;
  preserve only schema-declared inverse/symmetric materialization over already
  accepted typed relations;
- material/color modifier identity merging: replace with resolver decisions;
- token/stem/containment semantic deduplication: replace with fact IDs and
  model-adjudicated consolidation;
- same-name read-time merging: require eligible identity evidence;
- deterministic article fallback that interprets English: replace with a
  grounded article plan or a clearly incomplete projection. Exact rendering
  from explicitly typed accepted predicates may remain as a nonsemantic
  fallback.

## Migration plan

Do not rewrite the existing reader pipeline in place. Freeze it with a git
reference and exported artifacts/metrics, then build the compiler beside it as
a temporary evaluation harness. V2 must not inherit V1 semantic authority, and
side-by-side operation is not a permanent internal versioning scheme.

### Milestone 0: freeze and measure V1

- stop semantic patches;
- tag or otherwise record the current commit and content state;
- fix status reporting enough to identify real process, target, phase, and
  durable work state;
- export current Chapter 1–4 reader outputs and pipeline decisions as a
  baseline, not as gold.

### Milestone 1: durable V2 source-local ledger

- add the minimum typed build manifest, work-item, source-local candidate,
  exact-evidence, and terminal-disposition records;
- preserve raw responses and every parsed candidate without requiring the final
  ontology or resolver schema;
- make all work items durable before model calls and idempotent across process
  restarts;
- enforce one writer per book with a database session advisory lock;
- separate `harvest`, `compile-private`, `publish-prefix`, and
  `build-projections` commands; and
- make per-item invalid, unresolved, abstained, and quarantined outcomes
  terminal so they do not stop unrelated work.

Acceptance: a second writer is refused, a killed worker resumes without silent
work loss or a database reset, logs reconcile to the durable manifest, and
harvesting Chapter 30 cannot be blocked by a Chapter 4 article.

### Milestone 2: uninterrupted broad baseline

- freeze implementation for the duration of the run;
- complete Chapter 1–30 through every private phase and the reader-safety audit
  without manual page repair;
- emit one manifest of succeeded, unresolved, invalid, quarantined, reused, and
  publishable work by actual stage;
- inspect a stratified reader sample and aggregate failures only after the run;
  and
- once the 30-chapter path is repeatable, run the same source-local harvest
  across all 1,430 chapters before adding optional semantic passes.

Acceptance: every expected item is terminal, no editorial item blocks later
harvest, repeated execution reuses durable results, and no future dependency is
reader-observable.

### Milestone 3: measure before tuning

- label a Chapter 1–30 product sample, keeping already tuned Chapter 1–4
  examples out of blind holdout;
- add small private early/middle/late full-book strata split by chapter clusters
  and identity families;
- implement the smallest metric report needed to rank observed failure classes;
- compare the one-pass baseline against only the next proposed semantic pass;
  and
- retain a pass only when aggregate usefulness, retention, or identity quality
  improves enough to justify its runtime and complexity.

Acceptance: proposed quality work has a labeled denominator and reports its
aggregate delta, cost, and spoiler-safety result.

### Milestone 4: targeted private corpus compiler

- compile the open predicate/type catalog;
- add sparse+dense identity blocking;
- add retrieval-assisted identity adjudication with `none` and `abstain`;
- add source-grounded repair queues only for measured gaps; and
- add leased multi-worker shards and fencing only if the single-worker full
  harvest is operationally inadequate.

Acceptance: the full source manifest is terminal, raw information is retained,
and identity false merges and candidate recall are measured separately.

### Milestone 5: prefix and article compiler

- compile identity components from eligible evidence at each prefix;
- implement explicit chapter-stamped topic admission;
- group eligible facts and precompute article snapshots;
- project weighted links and hierarchies from eligible typed edges;
- retain chronological learning logs and evidence dropdowns.

Acceptance: the held-out reader tasks improve, and prefix-only versus
full-corpus outputs are identical at the same boundary.

### Milestone 6: side-by-side cutover

- compare V1 and V2 articles/search on the frozen reader-task set;
- review a stratified sample of V2 accepted, rejected, repaired, unresolved,
  and abstained records;
- activate one content release only after semantic and spoiler gates pass;
- remove V1 semantic heuristics after cutover rather than maintaining two
  permanent systems.

## Definition of real progress

Progress is no longer “a reported example now passes.”

It is:

- Chapter 1–30 traverses the complete path without manual intervention;
- all 1,430 chapters reach a source-local terminal harvest state;
- higher held-out referent and fact recall without unacceptable precision loss;
- fewer false identity merges;
- better article usefulness and less repetition;
- correct weighted connections and hierarchies;
- stable output across repeated runs;
- resumable full-corpus throughput;
- zero reader-observable future leakage;
- less semantic code in trusted deterministic paths.

The next meaningful implementation result is not another Chapter 4 rebuild or
a complete distributed compiler. It is the smallest durable source-local
ledger and single-worker path that finishes Chapter 1–30, followed by a
full-book harvest. Evaluation and hardening follow that baseline rather than
preceding it.

## Research caveats

- Most graph-construction papers evaluate news, scientific, legal, or QA
  corpora rather than serialized fiction.
- Several reported systems use larger or proprietary models; their scores are
  not expected from a local 26B model without measurement.
- Narrative coreference research is more directly relevant, but it still
  focuses heavily on people rather than artifacts, concepts, organizations,
  and evolving world knowledge.
- GraphRAG's strongest evidence concerns global summarization, not chapter-safe
  encyclopedia construction.
- New 2026 results support the architecture direction, not exact implementation
  choices or release thresholds.

These caveats strengthen the case for a labeled project-specific pilot. They do
not justify returning to hand-written English parsers.
