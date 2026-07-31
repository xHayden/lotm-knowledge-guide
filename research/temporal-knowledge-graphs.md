# Chapter-temporal knowledge graphs for spoiler-safe serialized fiction

## Scope

This report studies temporal and provenance models that can support a
chapter-bounded knowledge system for serialized fiction. It deliberately
contains no plot research, story facts, character lists, setting facts, or
other series-specific content.

The central requirement is stronger than hiding text whose chapter number is
too high. At reader boundary `R`, the complete observable application should
behave as though chapters after `R` had never been ingested. That includes
topic existence, names and aliases, search results, result counts, graph shape,
image metadata, summaries, URLs, errors, and cached projections.

## Executive synthesis

The most useful research traditions are complementary:

1. **Temporal databases** distinguish when something applies in the modeled
   world from when the database recorded it. Jensen and Snodgrass call these
   valid time and transaction time; a model carrying both is bitemporal
   ([overview](https://www.cs.arizona.edu/~rts/pubs/EDC.pdf),
   [semantics paper](https://archive.nyu.edu/jspui/handle/2451/14356?mode=full)).
2. **Provenance models** treat a derived record as the output of an activity
   that used source entities. W3C PROV provides `wasDerivedFrom`,
   `hadPrimarySource`, `wasGeneratedBy`, revision, specialization, and
   invalidation concepts
   ([W3C PROV-O Recommendation](https://www.w3.org/TR/prov-o/)).
3. **Claim-centric knowledge graphs** separate an assertion from its evidence
   and publication metadata. Wikibase statements contain a claim and
   references; nanopublications separate assertion, assertion provenance, and
   publication information
   ([Wikibase data model](https://www.mediawiki.org/wiki/Wikibase/DataModel),
   [Nanopublication Guidelines](https://nanopub.net/guidelines/working_draft/)).
4. **Information-flow security** labels data and constrains which directions
   information may flow. Denning formalized security classes as a lattice
   ([paper and DOI](https://doi.org/10.1145/360051.360056)); later
   noninterference work frames confidentiality as preventing secret inputs from
   affecting an observer's outputs
   ([Sabelfeld and Myers survey](https://plsyssec.github.io/cse291p-winter26/papers/sm-jsac03.pdf)).
5. **Event sourcing** keeps changes as an append-only history from which an
   earlier projection can be rebuilt. It is useful here for extraction and
   curation history, but it does not replace chapter labels or provenance
   ([Fowler](https://www.martinfowler.com/eaaDev/EventSourcing.html)).

For this application, the recommended synthesis is:

- Store **atomic, evidence-backed claims**, not a mutable final truth graph.
- Give every reader-observable atom a **reveal chapter**, assigned
  deterministically from source provenance.
- Keep **story/reveal time**, optional **diegetic time**, and **database
  record time** separate.
- Represent later corrections in the story as later claims; represent
  extraction corrections as new system-time versions or adjudication events.
- Treat identity equivalence, aliases, classifications, and even display names
  as chapter-scoped claims.
- Compute the label of every derivative as the **maximum chapter of every
  dependency**.
- Define and test spoiler safety as **chapter noninterference**, not merely as
  the presence of `WHERE visible_from_chapter <= R`.
- Avoid a shared approximate vector index for strict chapter-safe retrieval:
  pgvector documents that vectors excluded by a filter can still affect recall
  and speed in shared approximate indexes
  ([pgvector filtering and multitenancy notes](https://github.com/pgvector/pgvector#filtering)).

## 1. The temporal model needs three different clocks

### 1.1 Reveal time is the access-control clock

`reveal_from_chapter` means:

> The earliest canonical chapter after which this exact information unit may
> affect a reader-visible output.

This is not necessarily the time when an event occurs inside the fictional
world. It is when the text makes an assertion available to a reader. This
chapter ordinal is the security label and the primary `AS OF` dimension for
the product.

The chapter domain is a simple total-order lattice:

```text
Chapter 0 < Chapter 1 < Chapter 2 < ... < Chapter N
```

A reader at chapter `R` has clearance `R`; an information unit labeled `C` may
flow to that reader only when `C <= R`. This is a direct application of the
information-flow lattice idea introduced by Denning
([paper](https://courses.cs.duke.edu/spring15/cps210/readings/ifc-denning76.pdf)).

### 1.2 Diegetic time is descriptive, not authoritative

The text may describe events in an order different from the order in which a
reader learns about them. It may also leave dates vague or disputed. Temporal
database literature explicitly recognizes temporally indeterminate
information—cases where the exact time is not known
([Jensen and Snodgrass](https://www.cs.arizona.edu/~rts/pubs/EDC.pdf)).

If useful, model diegetic time independently:

```text
diegetic_time_kind:
  unknown | relative | interval | point | before | after

diegetic_time_value:
  nullable structured value
```

Never derive `reveal_from_chapter` from diegetic chronology. An event described
as ancient can still be newly revealed in a late chapter.

### 1.3 Record time preserves extraction and curation history

Transaction time is when a fact is stored or superseded in the database, while
valid time is when it applies in the modeled reality; carrying both enables
historical and rollback questions
([Snodgrass overview](https://www.cs.arizona.edu/~rts/pubs/EDC.pdf)).

The closest application-specific mapping is:

| Research term | This system |
|---|---|
| Valid/application time | Reader reveal chapter |
| Transaction/system time | When an extraction/curation version was recorded |
| User-defined time | Optional diegetic chronology |

This is an analogy, not a claim that reveal chapter is ordinary real-world
valid time. Naming it `reveal_from_chapter` or `known_from_chapter`, rather than
just `valid_from`, keeps the semantics explicit.

Recommended columns for a versioned claim:

```text
claim_id
logical_claim_key
reveal_from_chapter
recorded_from_timestamp
recorded_to_timestamp nullable
supersedes_claim_id nullable
adjudication_status
```

Two very different corrections then remain distinguishable:

- **Narrative correction:** the story later disputes an earlier belief. Keep
  the earlier claim visible in its chronological context and add a later
  chapter claim with its own epistemic status.
- **Pipeline correction:** an extractor or curator discovers that a database
  row was wrong or unsupported. Close its system-time version and add a
  replacement or retraction. Do not rewrite its provenance or silently erase
  the audit history.

W3C PROV's generation, revision, specialization, and invalidation vocabulary is
a useful conceptual guide for these transitions
([PROV-O expanded terms](https://www.w3.org/TR/prov-o/#expanded-terms)).

## 2. Model assertions and evidence, not omniscient facts

### 2.1 An LLM extraction is a candidate claim

The model output should never become a “fact” merely because it is valid JSON.
It is a candidate produced by an extraction activity. Publication requires:

- an immutable source document and content hash;
- a precise source span or block locator;
- deterministic canonical chapter resolution;
- schema validation;
- evidence support validation;
- chapter-label derivation outside the model;
- an accepted adjudication event.

This maps naturally to W3C PROV:

```text
source span          -> prov:Entity
extraction run       -> prov:Activity
candidate claim      -> prov:Entity generated by the activity
prompt/model version -> entities used by / associated with the activity
```

PROV-O explicitly supports derivation chains, primary sources, activities, and
agents ([W3C Recommendation](https://www.w3.org/TR/prov-o/)). The repository
does not need RDF to benefit from those semantics; normalized PostgreSQL tables
can preserve the same links.

### 2.2 Keep claims atomic

Nanopublications are intentionally small units that attach provenance to an
assertion rather than only to an entire document
([guidelines](https://nanopub.net/guidelines/working_draft/)). Wikibase likewise
models a statement as a claim plus references
([data model](https://www.mediawiki.org/wiki/Wikibase/DataModel)).

The practical implication is that each independently revealable detail must be
its own row. A summary object, recipe, organization description, event record,
or image annotation must not contain a JSON blob whose fields were learned in
different chapters. Compound reader views should be projections over atomic
rows.

Atomicity is both a provenance feature and a security feature: the system can
assign one defensible reveal label to each unit.

### 2.3 Preserve epistemic stance

Suggested content-level states include:

```text
observed
stated_by_source
rumored
inferred_by_character
inferred_by_narrator
uncertain
disputed
confirmed
```

These describe what the text presents. Keep them separate from pipeline states:

```text
candidate
validated
published
rejected
retracted_by_curation
```

Attribution should be first-class when a claim comes from an in-world speaker,
document, or group. The UI may paraphrase this as “reported,” “believed,” or
“observed” rather than flattening all statements into truth.

Wikibase's claim/reference split and its qualifier/rank model demonstrate why
statement metadata belongs with each assertion, not only with an entity
([Wikidata data model](https://www.wikidata.org/wiki/Help%3AData_model)).

### 2.4 Absence is unknown, not false

Before chapter `R`, a relationship that has not been observed is simply absent
from the reader's knowledge state. The system must not automatically generate
negative claims from missing rows. OWL's open-world treatment is a useful
mental model: without an explicit identity or difference assertion, either may
still be possible
([W3C OWL reference](https://www.w3.org/TR/owl-ref/#IndividualIdentity)).

This prevents the tracker from turning incomplete extraction into false
certainty.

## 3. Entity identity must also be temporal

### 3.1 Separate internal handles from reader-visible identity

Use opaque stable entity IDs internally, but store these separately:

- mention/reference;
- display name;
- spelling variant;
- title;
- alias;
- classification;
- identity-equivalence claim.

Each needs its own source provenance and reveal chapter. A stable internal ID is
not permission to expose a later preferred label at an earlier boundary.

### 3.2 Do not destructively merge identities

`owl:sameAs` means full identity and supports replacement through equality; it
is reflexive, symmetric, and transitive
([OWL 2 profiles](https://www.w3.org/TR/owl2-profiles/#Reasoning_in_OWL_2_RL_and_RDF_Graphs_using_Rules)).
Research has also documented how `sameAs` is frequently overused in linked
data ([Halpin et al.](https://dspace.rpi.edu/items/9b1c4b6d-dacc-4c25-a040-da68c3d9b1c2)).

For serialized mystery fiction, a destructive merge is especially unsafe:

- the equivalence itself may be learned later;
- merging can make a later alias searchable in an earlier view;
- graph traversal can acquire later edges through the merged node;
- a regenerated early summary can adopt later identity knowledge.

Store an identity link as an ordinary chapter-scoped claim. Build an as-of
equivalence projection using only identity claims with
`reveal_from_chapter <= R`. Do not run a global union-find and then reuse its
final components for all reader boundaries.

### 3.3 Distinguish “possibly the same” from “same”

Useful resolution states are:

```text
unresolved
possible_match
probable_match
explicitly_identified
explicitly_distinct
```

Only the strongest evidence-backed state should drive canonical equivalence.
Weaker matches can assist private review but must not merge reader-visible
histories.

## 4. Label propagation is a join, never a guess

For every derived artifact `d` produced from dependencies `inputs(d)`:

```text
reveal(d) = max(reveal(x) for x in inputs(d))
```

This is the join operation in the chapter security lattice. It should be a
database/orchestrator computation, not an LLM field.

Examples:

- a relationship label is at least the labels of its evidence, predicate
  interpretation, and both reader-visible endpoint names;
- a snapshot label is at least the newest claim included in it;
- a search document label is at least the newest atom embedded in its text;
- an image caption label is at least the image placement, contextual evidence,
  and every named association;
- a cached graph neighborhood label is at least every node label and edge label;
- a redirect from one slug to another is at least the identity evidence that
  justified the redirect.

If any dependency has an unknown chapter, the join is unknown and publication
must fail closed.

The current repository's `visible_from_chapter >= origin_chapter` checks are a
good local invariant, but a multi-input derivative also needs the stronger
maximum-dependency rule. A single `source_document_id` cannot by itself prove
that a synthesized snapshot or caption did not use later inputs.

Recommended provenance support:

```text
artifact_dependencies(
  derived_artifact_id,
  input_artifact_id,
  input_reveal_chapter,
  input_hash
)
```

A deferred database constraint or publish procedure can assert that the stored
derived label is at least the maximum recorded dependency label.

## 5. Spoiler safety as chapter noninterference

### 5.1 Strong property

Information-flow research distinguishes access control from end-to-end
confidentiality: controlling access to a container does not ensure that the
program's outputs are independent of secret inputs
([Sabelfeld and Myers](https://plsyssec.github.io/cse291p-winter26/papers/sm-jsac03.pdf)).

Adapt that idea as the project's security oracle:

> For any reader chapter `R`, take two database states identical through `R`
> but arbitrarily different after `R`. Every reader-observable response at
> boundary `R` must be identical, excluding explicitly accepted nondeterminism
> such as a request ID.

This is stronger and more testable than “future rows are absent.”

### 5.2 Observables covered by the property

Compare:

- HTTP status, headers, body, and structured metadata;
- topic pages and direct-slug behavior;
- autocomplete and spelling suggestions;
- full-text and semantic search ordering;
- total counts, pagination, empty states, and facet counts;
- graph nodes, edges, degree, layout seeds, and truncation indicators;
- image URLs, dimensions, captions, credits, and entity associations;
- breadcrumbs, related topics, recent topics, and sitemap-like routes;
- server-rendered data and hydrated browser payloads;
- cache keys and cached bodies;
- routine logs or maintenance screens accessible at that boundary.

Timing can also be a channel, although a local reading tool may choose a
practical rather than constant-time threat model. At minimum, normalize
response shapes for a nonexistent slug and a future slug. OWASP documents how
different messages, codes, visuals, and delays can reveal hidden resource
existence
([Internal State Disclosure](https://owasp.org/www-project-top-10-for-business-logic-abuse/docs/the-top-10/internal-state-disclosure.html)).

### 5.3 Differential test construction

For fixtures, create:

```text
DB_A = chapters 1..R only
DB_B = the same chapters 1..R plus arbitrary chapters R+1..end
```

Run an identical corpus of reader requests against both. Normalize only known
non-content values, then byte-compare responses. Include queries that exactly
name a future topic, partially match it, are semantically similar to it, and are
random nonsense.

This catches future-existence leakage in aggregation and ranking that ordinary
row-presence tests miss.

## 6. Retrieval and vector search

### 6.1 Filter before every observable computation

The reveal predicate must be inside the trusted query boundary before:

- text matching;
- vector ranking;
- reciprocal-rank fusion;
- deduplication;
- grouping;
- counts;
- graph expansion;
- snippet selection.

Post-filtering in Astro is unsafe because rank positions, counts, and snippets
may already have been influenced by future rows.

### 6.2 Shared HNSW is not strictly chapter-noninterfering

The current schema has one partial HNSW index over all published search
documents. This deserves a design change.

pgvector explains that with approximate indexes, filtering is applied after
the index scan; it also explicitly warns that sharing an approximate index
between tenants lets one tenant's vectors affect another tenant's recall and
speed
([official README](https://github.com/pgvector/pgvector#filtering)).

Chapter boundaries are analogous to nested tenants. Even when future rows are
removed by the SQL filter, future vectors can affect HNSW traversal and
therefore which eligible candidates are visited. That can make an earlier
search result change after later chapters are indexed. It may not directly
return future text, but it violates the stronger “as if future chapters did not
exist” property and can create an inference signal.

Recommended order of preference for this corpus:

1. **Use exact vector ranking over the eligible rows** for reader and historian
   queries. A single-book local corpus is likely small enough; benchmark before
   optimizing.
2. If exact search becomes too slow, use **physically isolated temporal
   partitions or immutable cumulative indexes** whose contents cannot include
   rows beyond the requested boundary. Avoid buckets whose final partial bucket
   includes chapters greater than `R`.
3. Treat a global HNSW index as an **admin/full-corpus optimization only**, not
   as the reader-safe path.

`hnsw.iterative_scan` improves filtered recall but does not establish
noninterference, because the shared graph still contains future vectors.

### 6.3 Version retrieval projections

Every search row should identify:

- exact reader-safe text hash;
- embedding model digest;
- embedding dimensions and task instruction;
- source claim IDs;
- reveal-label join result;
- projection version.

Changing an embedding model creates a new projection. Activate a complete
projection atomically; never mix model spaces or expose a half-embedded
chapter.

## 7. Event sourcing and correction semantics

Fowler's event-sourcing description emphasizes complete rebuilds, temporal
queries, and replay when earlier processing was incorrect
([Event Sourcing](https://www.martinfowler.com/eaaDev/EventSourcing.html)).
This is valuable for:

- parsed-source import events;
- extraction candidates;
- validation decisions;
- publication decisions;
- retractions and replacements;
- model/prompt version changes;
- projection rebuilds.

However, do not force every relational object into a generic event payload.
Keep typed atomic claim tables as the durable domain record and use append-only
adjudication/version events where history matters.

The current “published rows cannot update or delete” guard protects history,
but it needs a paired correction mechanism. Otherwise a bad published
extraction is permanent in the current projection. Add an append-only
adjudication table such as:

```text
claim_adjudications(
  id,
  claim_id,
  action,               -- publish | retract | supersede
  replacement_claim_id,
  reason_code,
  recorded_at,
  run_or_curator_id
)
```

Reader projections select claims whose latest eligible system-time
adjudication is active. Audit projections can reconstruct what the database
believed at an earlier system time.

Do not confuse a curation retraction with an in-story contradiction. The former
removes an unsupported extraction from the current database belief; the latter
is itself reader-visible knowledge learned chronologically.

## 8. PostgreSQL enforcement boundary

PostgreSQL row security can suppress rows for which a policy expression is not
true, and ordinarily evaluates policy filters before user query conditions
([PostgreSQL `CREATE POLICY`](https://www.postgresql.org/docs/current/sql-createpolicy.html)).
It is useful as defense in depth, but several documented caveats matter:

- table owners normally bypass RLS;
- superusers and `BYPASSRLS` roles always bypass it;
- referential-integrity checks bypass RLS and can create covert channels;
- leaky functions and policy races need care
  ([PostgreSQL row-security documentation](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)).

Recommended database boundary:

1. The Astro reader connection uses a dedicated `NOLOGIN`/runtime role that is
   not a table owner, superuser, or `BYPASSRLS`.
2. Revoke direct table access to `source` and `knowledge`.
3. Grant only `EXECUTE` on narrow chapter-scoped functions or access to
   security-barrier reader views.
4. Pass one server-validated, branded reader scope into repository methods.
5. Keep ingestion on a separate privileged connection and code path.
6. If RLS is added, use `FORCE ROW LEVEL SECURITY` where appropriate and test
   under the actual runtime role, not the migration owner.
7. The reader role is read-only. This removes insert/update constraint errors
   as an oracle for the existence of hidden names or IDs.

Application-level branded scope types are valuable, but they should make unsafe
queries hard rather than being the sole control. Database functions and
privileges protect against a missed predicate in a future call site.

## 9. Implications for the current repository

### Already aligned with the research

The existing architecture has several strong choices:

- canonical chapters come from deterministic source structure, not the model;
- model output cannot choose visibility metadata;
- observations and structured details are atomic and chapter-stamped;
- aliases live separately from stable internal entities;
- later identity knowledge is intended not to rewrite earlier snapshots;
- future and nonexistent slugs share a reader-facing path;
- reader queries use a branded `ReaderScope`;
- historian tools close over `N-1` and cannot request another chapter;
- private source, evidence, and future data are withheld from browser code;
- chapter publication is planned as an atomic transaction.

### High-priority changes

1. **Replace reader/historian HNSW with exact eligible-row vector search**, or
   prove physical index isolation by chapter. The global HNSW index is the most
   subtle future-dependent behavior found in this review.
2. **Add a derivation/dependency table and maximum-label enforcement** for
   snapshots, search documents, captions, redirects, and other multi-input
   artifacts.
3. **Add append-only retraction/supersession semantics.** Immutable published
   rows without a current-belief correction layer are auditable but not safely
   maintainable.
4. **Make identity projection explicitly as-of.** Never cache or materialize a
   final full-book entity merge for earlier boundaries.
5. **Add differential noninterference tests** using two databases that differ
   only after the tested chapter.
6. **Create a least-privilege runtime database role** before the browser-facing
   app is considered complete. Do not connect reader requests with the service
   role or schema owner.

### Medium-priority checks

- Verify that `firstKnownChapter` is computed as the minimum eligible name or
  mention chapter, not the chapter of the currently preferred display name.
- Ensure a later preferred name cannot replace an earlier display name in a
  snapshot unless that preference change is itself chapter-scoped.
- Make graph truncation counts count only eligible edges and endpoints.
- Ensure image binary access and thumbnails use the same annotation boundary as
  metadata.
- Include redirect tables, slug aliases, autocomplete dictionaries, static
  route manifests, and generated sitemaps in spoiler-gating tests.
- Keep full-book ingestion diagnostics content-free by default. Hashes and
  counts are safer than names, chapter titles, captions, or model outputs.
- Bind every extraction run to the exact edition/document content hash. A
  changed source edition should create new source entities or revisions rather
  than rewriting referenced source rows.

## 10. Model historian tools

Tool-assisted extraction is compatible with this model if the tool layer is
treated as another reader at boundary `N-1`.

Required properties:

- scope is captured by the executor, not supplied by model arguments;
- all four historian tools use the same trusted as-of query layer as the UI;
- tool output is an eligible projection, never raw internal entity rows;
- a future exact name and an unknown name return indistinguishable results;
- prior-tool output is context for resolution, not source evidence for a new
  chapter claim;
- new claims still cite Chapter `N` evidence;
- tool cache keys include book/edition, boundary, projection version, tool,
  normalized arguments, embedding version, and result hash;
- tool logs contain hashes and counts, not future content;
- vector historian search uses the exact/isolation recommendation above.

The extraction prompt should also distinguish:

```text
source evidence   = may justify a new claim
historian context = may resolve a reference or detect tension
model memory      = never evidence
```

If historian retrieval is unavailable or ambiguous, the model should create an
unresolved reference or quarantine the candidate rather than force an identity
merge.

## 11. Failure-mode catalog

| Failure | Why it leaks or corrupts history | Control |
|---|---|---|
| Model emits chapter metadata | It can backdate pretrained/future knowledge | Orchestrator assigns labels from deterministic source |
| One JSON summary contains mixed-chapter details | One label cannot safely describe every field | Atomic claims plus derived maximum label |
| Global entity merge | Later identity propagates names and edges backward | Chapter-scoped identity claims and as-of projection |
| Future alias stored as canonical entity name | Search/autocomplete reveals the alias early | Names are separate reveal-labeled rows |
| Shared HNSW over the full book | Future vectors can affect earlier recall/speed | Exact eligible-row search or physical temporal isolation |
| Filter after ranking/counting | Rank, totals, and snippets already encode future rows | Predicate inside trusted query before computation |
| “Locked topic” response | Confirms a future topic exists | Same response as a nonexistent topic |
| Snapshot regenerated in place | Later knowledge silently changes early pages | Immutable chapter snapshots and versioned projections |
| No retraction mechanism | A bad extraction is permanently reader-visible | Append-only adjudication with system-time current view |
| Story contradiction overwrites old claim | Destroys what a reader knew earlier | Add a later epistemic claim; preserve chronology |
| Curation correction shown as story event | Confuses pipeline history with narrative knowledge | Separate record-time adjudication from reveal-time claims |
| Missing evidence chapter defaults to 1 | Worst-case backdating | Unknown origin always quarantines |
| Image gets chapter from package order/front matter | Placement may precede safe narrative context | Canonical chapter evidence plus quarantine |
| Caption names a visually unknown subject using model memory | Vision output leaks later identity | Literal description separate from contextual identification |
| Cache omits reader chapter or projection version | Response crosses chapter boundaries | Private/no-store reader responses and complete cache keys |
| App connects as schema owner/service role | One missed predicate exposes everything | Least-privilege reader role and narrow functions |
| RLS assumed to cover every channel | Owners, constraints, functions, and races have caveats | RLS as defense in depth plus read-only RPC boundary |
| “No row” interpreted as false | Incomplete extraction becomes false certainty | Open-world unknown state |

## 12. Acceptance properties

Before full ingestion is considered trustworthy:

1. Every published atom has source evidence, deterministic origin, and a reveal
   label not supplied by the model.
2. Every derivative has a complete dependency set and label equal to or later
   than the maximum input label.
3. Every published claim can be retracted or superseded without deleting audit
   history.
4. Every identity equivalence can be reconstructed as of a reader chapter.
5. Reader and historian semantic retrieval is independent of vectors after the
   boundary.
6. A future slug and a random slug have the same status and response shape.
7. Two database states differing only after `R` produce identical normalized
   reader outputs at `R`.
8. Runtime database credentials cannot directly read source or knowledge
   tables.
9. Full-book ingestion can advance independently of every browser's progress;
   a new browser still begins at Chapter 1.

## Selected references

- Dorothy E. Denning, “A Lattice Model of Secure Information Flow,”
  *Communications of the ACM* 19(5), 1976.
  [DOI](https://doi.org/10.1145/360051.360056)
- Christian S. Jensen and Richard T. Snodgrass, “Temporal Databases.”
  [PDF](https://www.cs.arizona.edu/~rts/pubs/EDC.pdf)
- James Clifford and Tomas Isakowitz, “On the Semantics of Transaction Time
  and Valid Time in Bitemporal Databases.”
  [Archive record](https://archive.nyu.edu/jspui/handle/2451/14356?mode=full)
- W3C, “PROV-O: The PROV Ontology.”
  [Recommendation](https://www.w3.org/TR/prov-o/)
- W3C, “OWL Web Ontology Language Reference.”
  [Recommendation](https://www.w3.org/TR/owl-ref/)
- Andrei Sabelfeld and Andrew C. Myers, “Language-Based Information-Flow
  Security,” *IEEE Journal on Selected Areas in Communications* 21(1), 2003.
  [PDF](https://plsyssec.github.io/cse291p-winter26/papers/sm-jsac03.pdf)
- Harry Halpin, Patrick J. Hayes, James P. McCusker, Deborah L. McGuinness, and
  Henry S. Thompson, “When `owl:sameAs` Isn't the Same: An Analysis of Identity
  in Linked Data.”
  [Repository record](https://dspace.rpi.edu/items/9b1c4b6d-dacc-4c25-a040-da68c3d9b1c2)
- Wikibase, “Data Model.”
  [Documentation](https://www.mediawiki.org/wiki/Wikibase/DataModel)
- Nanopublications community, “Nanopublication Guidelines.”
  [Specification](https://nanopub.net/guidelines/working_draft/)
- Martin Fowler, “Event Sourcing.”
  [Article](https://www.martinfowler.com/eaaDev/EventSourcing.html)
- PostgreSQL Global Development Group, “Row Security Policies.”
  [Documentation](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)
- pgvector contributors, “pgvector.”
  [Official repository and documentation](https://github.com/pgvector/pgvector)
