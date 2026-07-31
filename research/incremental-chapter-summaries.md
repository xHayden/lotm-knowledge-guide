# Incremental chapter-bounded summaries and materialized as-of views

> **Status after ADR-065:** Sparse change-point storage and dependency-gated
> selection remain the target. The complete schema, parallel job protocol,
> hierarchical summaries, and all-article acceptance criteria are design
> options, not prerequisites for the breadth-first baseline. Bootstrap with one
> database-locked writer and terminal per-item quarantine; add leases or richer
> projections only after measured need.

## Scope

This report investigates how to precompute reader-safe “known as of Chapter N”
summaries without storing or regenerating a complete entity × chapter matrix.
It covers incremental view maintenance, event-sourced snapshots, hierarchical
summarization, invalidation, temporal noninterference, and storage tradeoffs.
It contains no series-specific plot, character, setting, or lore research.

## Executive recommendation

For this repository:

1. Keep the immutable, adjudicated claim ledger as the source of truth.
2. Materialize an entity summary only at a **change point**: a chapter in which
   that entity gained, lost, or changed an active reader-visible claim.
3. Resolve an arbitrary reader boundary with:

   ```sql
   WHERE entity_id = $entity
     AND as_of_chapter <= $reader_chapter
   ORDER BY as_of_chapter DESC
   LIMIT 1
   ```

4. Build each snapshot from the complete active claim set at that boundary, not
   from prior summary prose as factual input. A previous summary may be a style
   scaffold only, and every retained proposition must cite a still-active
   claim.
5. Record a canonical input manifest, all claim dependencies, model/prompt
   versions, and the resulting content hash.
6. Treat summary generation like an incremental build: dependency hashes
   identify reusable outputs, and reverse dependencies identify exactly what a
   correction invalidates.
7. Rebuild a changed projection version side-by-side, validate it, then switch
   one active-version pointer atomically.
8. Use a balanced hierarchy only for large global or high-degree scopes. A
   recursive summary tree reduces recomputation, but summary-of-summary chains
   can amplify hallucinations unless every level is grounded back to source
   claims.
9. Do not use PostgreSQL's native materialized-view refresh for the primary
   snapshot pipeline: PostgreSQL replaces the complete materialized view on
   refresh. Use ordinary typed projection tables maintained by the ingestion
   worker instead
   ([PostgreSQL documentation](https://www.postgresql.org/docs/current/sql-refreshmaterializedview.html)).
10. Test the entire projection system with temporal noninterference: adding or
    changing data after Chapter R must not alter any normalized reader output
    at R.

The existing `knowledge.entity_snapshots` change-point design is directionally
correct. The most valuable near-term additions are a projection-version table,
a reverse index on artifact dependencies, a canonical all-eligible-input hash,
and explicit tests for rebuilding historical boundaries after retraction.

## 1. Why sparse change-point materialization is the right default

Let:

- `E` be the number of entities;
- `C` be the number of canonical chapters;
- `S` be average stored summary bytes, excluding indexes and row overhead;
- `m_e` be the number of chapters in which entity `e` changes;
- `K = Σ m_e` be total entity change points.

A dense entity × chapter design stores approximately:

```text
dense payload ≈ E × C × S
```

A change-point design stores:

```text
sparse payload ≈ K × S
```

Because an entity usually does not change in most chapters, `K` should be far
smaller than `E × C`. As an illustrative scale calculation, 5,000 entities ×
1,430 chapters × 2 KiB is about 14.3 GB of summary text before indexes and row
overhead. Fifty thousand change-point snapshots at 2 KiB are about 100 MB.
These are examples, not corpus measurements.

The sparse design also avoids dense model work:

```text
dense generation calls  = O(E × C)
change-point calls       = O(K)
```

No dense pointer table is required. A descending index on
`(book_id, entity_id, projection_version_id, as_of_chapter)` makes the latest
eligible change point directly queryable.

This is the same reason event-sourced systems use snapshots selectively rather
than replacing the event stream. Microsoft's current Event Sourcing guidance
describes snapshots as an optimization and recommends balancing snapshot
storage against replay time
([Azure Architecture Center](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing)).

## 2. Source of truth versus read projection

### 2.1 The claim ledger remains authoritative

The summary is a replaceable read model, not the knowledge record. The
authoritative layer consists of:

- immutable source documents and exact evidence spans;
- atomic claims and relationships;
- reveal chapters assigned from deterministic provenance;
- append-only publication, retraction, and supersession adjudications.

Event sourcing preserves actions as a sequence from which earlier states and
new read models can be reconstructed
([Fowler](https://www.martinfowler.com/eaaDev/EventSourcing.html)). Microsoft
similarly describes materialized read views as projections rebuilt from an
append-only event record
([Azure Event Sourcing](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing)).

The repository need not turn every table into a generic event store. Typed
claim tables plus append-only adjudications already contain the important
semantics.

### 2.2 A snapshot has two time axes

A summary snapshot needs:

- **reader time:** `as_of_chapter`, the chapter-bounded knowledge state it
  summarizes;
- **system time:** when this particular projection version was recorded and
  when it ceased to be the active system belief.

Temporal database research distinguishes valid time from transaction time and
calls a model with both bitemporal
([Jensen and Snodgrass](https://www.cs.arizona.edu/~rts/pubs/EDC.pdf),
[Clifford and Isakowitz](https://archive.nyu.edu/jspui/handle/2451/14356?mode=full)).
Reveal chapter is application-specific rather than ordinary real-world valid
time, but the two-axis discipline is directly useful.

A story-level correction and a pipeline correction must remain separate:

- A later story claim changes what a reader knows at a later chapter and
  creates a later change-point snapshot.
- A pipeline retraction changes the database's current interpretation of an
  earlier boundary. It creates a new system-time projection for the same
  `as_of_chapter` without deleting the old audit version.

## 3. Recommended projection schema

The following is a relational design sketch, not a required literal migration.
Names are chosen to clarify semantics.

```sql
create table knowledge.summary_projection_versions (
  id uuid primary key,
  book_id uuid not null,
  projection_kind text not null,       -- entity_article_v1
  schema_version text not null,
  model_version_id uuid not null,
  prompt_version_id uuid not null,
  generator_code_hash text not null,
  validator_code_hash text not null,
  status text not null,                -- building | validated | active | retired | failed
  built_through_chapter integer not null,
  created_at timestamptz not null,
  activated_at timestamptz,
  unique (book_id, projection_kind, id)
);

create table knowledge.active_summary_projections (
  book_id uuid not null,
  projection_kind text not null,
  projection_version_id uuid not null,
  primary key (book_id, projection_kind)
);

create table knowledge.entity_summary_snapshots (
  id uuid primary key,
  book_id uuid not null,
  entity_id uuid not null,
  projection_version_id uuid not null,
  as_of_chapter integer not null,
  source_state_hash text not null,
  summary text not null,
  content_hash text not null,
  generation_run_id uuid not null,
  recorded_at timestamptz not null,
  unique (
    entity_id,
    projection_version_id,
    as_of_chapter,
    source_state_hash
  )
);

create index entity_summary_as_of_idx
  on knowledge.entity_summary_snapshots (
    book_id,
    entity_id,
    projection_version_id,
    as_of_chapter desc
  );
```

Normalize the reader-facing components when they need separate citations:

```sql
create table knowledge.entity_summary_points (
  id uuid primary key,
  snapshot_id uuid not null references knowledge.entity_summary_snapshots(id),
  point_kind text not null,             -- lead | key_point | chapter_update
  ordinal integer not null,
  text text not null,
  unique (snapshot_id, point_kind, ordinal)
);

create table knowledge.summary_point_observation_inputs (
  point_id uuid not null references knowledge.entity_summary_points(id),
  observation_id uuid not null references knowledge.observations(id),
  input_hash text not null,
  input_reveal_chapter integer not null,
  primary key (point_id, observation_id)
);

create table knowledge.summary_point_relationship_inputs (
  point_id uuid not null references knowledge.entity_summary_points(id),
  relationship_id uuid not null
    references knowledge.relationship_observations(id),
  input_hash text not null,
  input_reveal_chapter integer not null,
  primary key (point_id, relationship_id)
);

create table knowledge.summary_point_structured_inputs (
  point_id uuid not null references knowledge.entity_summary_points(id),
  structured_observation_id uuid not null
    references knowledge.structured_observations(id),
  input_hash text not null,
  input_reveal_chapter integer not null,
  primary key (point_id, structured_observation_id)
);
```

Explicit typed foreign keys are more verbose than a polymorphic
`(input_kind, input_id)` pair, but the database can prove that referenced inputs
exist. A shared artifact registry is another sound option if all derived and
source artifacts receive a common artifact ID.

If the current polymorphic `knowledge.artifact_dependencies` table remains, add
at least:

```sql
create index artifact_dependencies_input_idx
  on knowledge.artifact_dependencies (input_kind, input_id);
```

Without the reverse index, determining everything invalidated by a retracted
claim requires scanning the dependency table.

## 4. Canonical input manifests

### 4.1 Hash all eligible inputs, not only selected citations

Each build should create a sorted, canonical manifest:

```json
{
  "bookEditionHash": "...",
  "entityId": "...",
  "asOfChapter": 240,
  "projectionSchemaVersion": "entity-article-v3",
  "modelDigest": "...",
  "promptHash": "...",
  "validatorHash": "...",
  "activeClaims": [
    {
      "kind": "observation",
      "id": "...",
      "contentHash": "...",
      "revealChapter": 18,
      "latestAdjudicationHash": "..."
    }
  ]
}
```

Sort by a stable tuple such as `(kind, reveal_chapter, id)`, serialize
canonically, then compute:

```text
source_state_hash = SHA-256(canonical_manifest)
```

The manifest includes **all active eligible claims available to generation**.
The output's cited subset is a separate relation. Hashing only cited IDs and
the output cannot establish that two generations saw the same source state,
and it cannot detect a changed eligible claim that the previous output omitted.

This resembles incremental build systems. Bazel records actions and declared
input/output artifacts in an action graph; its action key supports
deterministic cache reuse and invalidation
([Bazel glossary](https://bazel.build/reference/glossary)).

### 4.2 Content-addressed generation key

The reusable build key is:

```text
generation_key = hash(
  source_state_hash,
  projection schema,
  model digest and decoding configuration,
  prompt hash,
  validator hash,
  generator code hash,
  locale
)
```

If the key exists with a validated output, reuse it. If only the output prose
hash matches but the input key differs, do not assume equivalence.

## 5. Incremental publication algorithm

### 5.1 Normal sequential chapter append

```text
function buildChapterSummaries(chapter N):
    assert N is the next publishable chapter

    affectedEntities =
        entities referenced by active accepted claims revealed at N
        ∪ entities affected by identity/adjudication changes effective at N

    for entity in stableSort(affectedEntities):
        claims = all active reader claims for entity with reveal <= N
        manifest = canonicalManifest(entity, N, claims, versions)
        key = hash(manifest)

        if validatedCacheContains(key):
            stage cached snapshot
            continue

        candidate = generate(entity, claims, optionalPriorStyleScaffold)
        assert every output point cites one or more claim IDs
        assert every cited claim occurs in manifest
        assert max(cited reveal chapters) <= N
        assert each proposition is entailed by its cited claims
        assert candidate contains no uncited named entity or relation
        stage candidate, point rows, and dependency rows

    validate staged set:
        every affected entity has either a valid snapshot
        or an explicit fail-closed reason

    in one short database transaction:
        insert staged snapshot artifacts idempotently
        append publish adjudications
        mark chapter summary stage complete
        advance the projection/published boundary
```

Do not hold a database transaction open while the model runs. Generation can
take minutes. Stage immutable candidates first, then use a short commit
transaction. PostgreSQL transactions are atomic from other transactions'
perspective—complete or not visible at all
([PostgreSQL transaction documentation](https://www.postgresql.org/docs/current/tutorial-transactions.html)).

Use a transaction-level advisory lock keyed by
`(book, projection_kind, chapter)` to prevent duplicate concurrent publishers.
PostgreSQL documents transaction-level advisory locks as automatically released
at transaction end
([explicit locking](https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS)).

### 5.2 Reader query

```sql
select snapshot.*
from knowledge.entity_summary_snapshots snapshot
join knowledge.active_summary_projections active
  on active.book_id = snapshot.book_id
 and active.projection_version_id = snapshot.projection_version_id
where snapshot.book_id = $1
  and snapshot.entity_id = $2
  and snapshot.as_of_chapter <= $3
order by snapshot.as_of_chapter desc
limit 1;
```

All snapshot points and citations then load by `snapshot_id`. No future
snapshot participates in ranking, counting, or fallback selection.

### 5.3 Detecting a change point

An entity needs a new snapshot at N when any reader-visible input changes:

- a claim or relationship becomes visible at N;
- a name/classification/identity claim becomes visible at N;
- an active claim becomes retracted or superseded in current system time;
- the projection schema, prompt, model, or validator version changes;
- an upstream summary node on which it explicitly depends changes.

Do not infer “changed” from output text equality. The source-state hash decides
whether the input state changed. Equal output text may be reused as content,
but the new snapshot still needs the correct manifest and system-time lineage.

## 6. Correction and invalidation

### 6.1 Reverse dependency traversal

When claim `q` is retracted or superseded:

```text
queue = [q]
invalidated = {}

while queue not empty:
    input = queue.pop()
    for artifact in reverseDependencies(input):
        if artifact not in invalidated:
            invalidated.add(artifact)
            queue.push(artifact)
```

For each invalidated summary, enqueue a rebuild at that summary's original
`as_of_chapter`, using the current adjudicated claim state restricted to that
reader boundary.

If snapshot A used prior summary B as a factual dependency, invalidation can
cascade across every later rolling snapshot. This is one reason to ground each
entity snapshot directly in the active claim set instead of treating prior
prose as evidence.

### 6.2 Side-by-side projection rebuild

For a model, prompt, schema, or generation-code change:

1. Insert a new `summary_projection_versions` row in `building`.
2. Rebuild change points into the new version without touching the active one.
3. Run grounding, coverage, noninterference, and sample editorial audits.
4. Mark the new version `validated`.
5. In one transaction, change `active_summary_projections` to the new ID.
6. Mark the old version `retired` but retain it for audit or garbage-collect it
   later under an explicit policy.

This is a read-model rebuild, not a rewrite of the claim ledger. Event-sourcing
guidance highlights the ability to regenerate materialized views from history
and warns that event and projection schema evolution requires an explicit
strategy
([Azure Event Sourcing](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing)).

### 6.3 Early historical correction cost

There is an unavoidable dependency question:

- Dense prefix summaries make reads trivial, but changing Chapter J can
  invalidate every stored prefix J…C.
- A balanced hierarchy changes only O(log C) nodes, but exact prefix rendering
  must compose several nodes.
- Change-point entity summaries invalidate only later summaries of affected
  entities, not every entity.

The dependency graph makes this cost explicit and prevents both excessive full
rebuilds and stale hidden dependencies.

## 7. Incremental view maintenance lessons

Classical incremental view maintenance computes output deltas from input
deltas instead of reevaluating the full query. Gupta, Mumick, and Subrahmanian
present algorithms for insertions, deletions, updates, aggregation, and
recursive views
([ACM paper](https://doi.org/10.1145/170036.170066)). DBToaster recursively
materializes higher-order deltas to reduce maintenance cost
([paper](https://arxiv.org/abs/1207.0137)). Differential Dataflow generalizes
differences across partially ordered versions and aims for work proportional
to the change rather than the full input
([Microsoft Research paper](https://www.microsoft.com/en-us/research/wp-content/uploads/2013/01/differentialdataflow.pdf)).

The practical translation is:

```text
base delta at Chapter N
  -> affected entity IDs
  -> changed claim manifests
  -> changed summary snapshots
  -> changed search documents
  -> changed embeddings
```

Only the affected keys flow through the pipeline.

However, an LLM summary is not a relationally composable aggregate like
`SUM`. There is no algebraically exact “subtract sentence, add sentence” update
operation. Therefore:

- use IVM to identify affected entities and artifacts;
- rebuild each affected summary from its complete eligible claim set;
- do not patch prose with string deltas;
- cache by complete input hash.

PostgreSQL materialized views persist query results, but
`REFRESH MATERIALIZED VIEW` replaces the complete contents
([official materialized-view docs](https://www.postgresql.org/docs/current/rules-materializedviews.html),
[refresh command](https://www.postgresql.org/docs/current/sql-refreshmaterializedview.html)).
Typed projection tables maintained by the worker provide the required
per-entity incrementality.

## 8. Hierarchical and recursive summarization

### 8.1 What the literature supports

SUMM^N splits long inputs and repeatedly creates coarse summaries before a
final summary, allowing fixed model input size across long documents
([ACL 2022 paper](https://aclanthology.org/2022.acl-long.112.pdf)). RAPTOR
recursively embeds, clusters, and summarizes text into a multi-level tree for
retrieval
([ICLR 2024 paper](https://arxiv.org/abs/2401.18059)).

But recursive abstraction has a safety cost. Ou and Lapata report that
hierarchical merging can amplify hallucinations and find that grounding higher
levels with relevant source context improves faithfulness
([2025 paper](https://arxiv.org/abs/2502.00977)).

For a spoiler-critical system, a summary node must never rely only on child
prose. It also needs the union of cited source claim IDs, and validation must
ground output propositions against those source claims.

### 8.2 Fixed interval summary tree

For a global, category, or unusually large entity scope, construct fixed
chapter intervals:

```text
level 0: [1], [2], [3], [4], ...
level 1: [1..2], [3..4], ...
level 2: [1..4], [5..8], ...
...
```

Node schema:

```sql
create table knowledge.summary_nodes (
  id uuid primary key,
  book_id uuid not null,
  scope_kind text not null,        -- global | category | entity
  scope_id uuid,
  projection_version_id uuid not null,
  start_chapter integer not null,
  end_chapter integer not null,
  level integer not null,
  input_manifest_hash text not null,
  summary text not null,
  content_hash text not null,
  unique (
    scope_kind,
    scope_id,
    projection_version_id,
    start_chapter,
    end_chapter,
    input_manifest_hash
  )
);

create table knowledge.summary_node_children (
  parent_node_id uuid not null references knowledge.summary_nodes(id),
  child_node_id uuid not null references knowledge.summary_nodes(id),
  ordinal integer not null,
  primary key (parent_node_id, child_node_id)
);
```

Changing one leaf recomputes at most one ancestor per level: O(log C) tree
nodes. A complete binary tree has fewer than `2C` nodes.

### 8.3 Arbitrary prefix query

Any prefix `[1, R]` has a canonical decomposition into O(log C) disjoint tree
nodes. For example:

```text
prefixCover(R):
    cover = []
    right = R
    while right > 0:
        width = largestPowerOfTwoEndingAt(right)
        cover.prepend(node[right - width + 1, right])
        right -= width
    return cover
```

Options for serving that cover:

- present its structured, chronological sections directly;
- retrieve source claims through those nodes and construct a deterministic
  reader page;
- generate and cache a final prefix summary for frequently used boundaries.

Caching final prose for every prefix restores O(C) prefix artifacts and makes
an early correction invalidate a suffix. For this corpus, reserve prefix
summary caches for global views with demonstrated demand. Entity pages should
normally use change-point snapshots.

### 8.4 Sparse entity tree

For an entity with change chapters `[c1, c2, …, cm]`, build a tree over those
`m` change events rather than over all `C` chapters. The end chapter of every
node remains explicit, so the reader boundary can only choose nodes ending at
or before R.

Most entities should not need a tree at all. Direct regeneration from a modest
claim set is easier to validate and less prone to abstraction drift.

## 9. Summary quality and anti-drift rules

### 9.1 Previous prose is not evidence

A rolling pattern like:

```text
new_summary = LLM(previous_summary + new_claims)
```

is cheap but dangerous:

- unsupported wording can persist indefinitely;
- omissions become hard to recover;
- uncertainty can strengthen across paraphrases;
- an early correction invalidates the entire later chain;
- dependency recording becomes incomplete if only new claims are cited.

Recommended:

```text
new_summary = LLM(all_active_claims_at_R, previous_summary_as_style_only)
```

Then enforce:

- every factual proposition cites active claim IDs;
- previous-summary language may survive only when independently supported by
  current active claims;
- all cited claims have `reveal_chapter <= R`;
- output uncertainty cannot be stronger than evidence;
- named entities must resolve through names eligible at R.

### 9.2 Separate coverage from prose quality

Use two products:

1. A deterministic structured state: classifications, important active points,
   unresolved tensions, and chapter-local changes, each with claim IDs.
2. An editorial prose rendering derived from that state.

The structured layer can be compared, diffed, and validated deterministically.
The prose layer can be rebuilt without changing knowledge semantics.

### 9.3 Periodic grounded rebuild audit

Even when generation already uses all active claims, periodically perform a
clean rebuild that ignores prior summary prose and compare:

- cited claim coverage;
- epistemic status preservation;
- named-entity set;
- key-point set;
- semantic/prose divergence.

Large divergence sends the snapshot to review; it does not automatically
replace the active projection.

## 10. Temporal noninterference tests

Information-flow security frames confidentiality as preventing secret inputs
from affecting an observer's outputs, not merely denying direct reads
([Sabelfeld and Myers](https://plsyssec.github.io/cse291p-winter26/papers/sm-jsac03.pdf)).
For summaries, use this differential property:

> If two database states are identical through Chapter R but differ after R,
> every normalized summary artifact and reader response at R must be identical.

### 10.1 Build-level tests

For synthetic spoiler-neutral fixtures:

1. Build projection A from chapters `1..R`.
2. Build projection B from the same prefix plus arbitrary later claims,
   aliases, identities, images, and relationships.
3. Compare the canonical input manifest and output hashes for every summary
   selectable at R.
4. They must match.

Also test:

- adding Chapter `R+1` does not modify any previously published snapshot row;
- a summary job at R rejects a dependency labeled `R+1`;
- a preferred later alias cannot enter a summary at R;
- a future identity merge cannot change the entity component used at R;
- a later retraction rebuilds the current system-time projection at the
  affected historical boundary without mutating the audit version;
- a failed or partial projection build cannot become active;
- changing the prompt/model builds a parallel version and leaves current
  readers unchanged until activation.

### 10.2 Response-level tests

Compare full normalized responses:

- HTML/JSON body;
- status and headers;
- summary and key points;
- “what changed” entries;
- cited evidence counts;
- related-topic links;
- search snippets sourced from summaries;
- graph/card text derived from summaries;
- empty and insufficient-context states.

A future topic and a nonexistent topic must remain indistinguishable at the
reader boundary.

### 10.3 Metamorphic tests

Useful properties:

```text
Past stability:
  publish future chapter F > R
  => hash(readerProjection(R)) unchanged

Boundary monotonicity:
  inputs(summary at R) ⊆ claims visible at R

Dependency join:
  max(input reveal chapters) <= summary.as_of_chapter

Rebuild determinism:
  same canonical input key
  => same validated deterministic structured state

Atomic activation:
  reader sees either old complete projection or new complete projection,
  never a mixture
```

LLM prose may not be byte-deterministic across hardware/runtime versions. Pin
the model digest and decoding parameters; compare structured state and
citations as the hard invariant, then store and reuse validated prose by its
generation key.

## 11. Operational workflow

Recommended automated commands:

```text
pnpm summaries:build --from 1 --through published
pnpm summaries:resume
pnpm summaries:rebuild --entity <opaque-id>
pnpm summaries:rebuild-invalidated
pnpm summaries:audit --chapter 1
pnpm summaries:audit --chapter 300
pnpm summaries:noninterference
pnpm summaries:activate --projection <opaque-id>
pnpm summaries:doctor
```

Each command should print only boundaries, opaque IDs, hashes, counts,
durations, and diagnostic codes. It should not print future names, source text,
summary prose, or captions.

Suggested job states:

```text
pending -> claimed -> generating -> validating -> staged -> published
                                  \-> quarantined
          \-> retryable_failed
```

Idempotency key:

```text
(projection_version_id, scope_kind, scope_id, as_of_chapter, source_state_hash)
```

The worker can claim independent jobs with row locks. PostgreSQL notes that
`SKIP LOCKED` is suitable for queue-like consumers, although it gives an
inconsistent general-purpose view
([`SELECT` documentation](https://www.postgresql.org/docs/current/sql-select.html)).
That is acceptable for work claiming because the final publish transaction
revalidates the input manifest.

## 12. Concrete assessment of this repository

### Strong existing choices

Current code and architecture already:

- generate `knowledge.entity_snapshots` only for chapters where an entity
  changes;
- select the latest snapshot at or below the reader boundary;
- retain cumulative lead, key points, and chapter-local updates separately;
- store claim IDs for summary/update content;
- use immutable snapshots and append-only adjudications;
- record artifact dependencies and enforce maximum dependency visibility;
- provide full eligible claims to the snapshot generator;
- run a grounding/editorial verifier;
- publish snapshot rows transactionally.

These choices align with sparse event-sourced read projections.

### Recommended adjustments

1. **Add a projection-version aggregate.** Individual model and prompt IDs are
   present, but an explicit version should bind schema, generator code,
   validator code, model configuration, and activation status.
2. **Hash the complete eligible active input manifest.** The snapshot's
   `inputHash` currently centers on selected citations and output. Store a
   separate `sourceStateHash` over every eligible active claim and its latest
   adjudication.
3. **Index dependencies in reverse.** Add
   `(input_kind, input_id)` to `artifact_dependencies`.
4. **Make dependency referential integrity enforceable.** Replace polymorphic
   input IDs with typed association tables or introduce a common artifact
   registry.
5. **Declare the prior summary non-evidentiary.** The current prompt includes
   `previousSummary`. Either record the previous snapshot as a dependency or,
   preferably, allow it only as a style/continuity hint and require every
   retained proposition to cite current active claims.
6. **Build replacement versions side-by-side.** A refresh must not delete or
   mutate current snapshots before a complete new projection passes audits.
7. **Add historical correction rebuilds.** A retraction should enqueue every
   dependent snapshot/search document through reverse dependency traversal,
   including snapshots at old reader boundaries.
8. **Normalize point-level citations if editorial inspection grows.**
   `summaryClaimIds` plus JSON chapter updates work, but typed
   `summary_points` and input joins provide stronger database validation.
9. **Keep native PostgreSQL materialized views out of the LLM projection
   path.** Ordinary typed tables give per-key incremental control; native
   refresh is full replacement.
10. **Add dual-database noninterference tests.** One fixture contains only a
    prefix; the other contains the same prefix plus future data. Historical
    summary and response hashes must match.

## 13. Decision table

| Strategy | Storage | Append cost | Early correction cost | Read cost | Main risk | Recommendation |
|---|---:|---:|---:|---:|---|---|
| Dense entity × chapter summaries | `O(E×C×S)` | Very high | Large suffix | `O(1)` | Waste and mass invalidation | Reject |
| Dense entity × chapter snapshot pointers | `O(E×C)` | High | Large suffix | `O(1)` | Needless rows | Reject initially |
| Change-point entity snapshots | `O(K×S)` | Affected entities | Later snapshots of affected entities | Indexed latest lookup | Rolling drift if prior prose is evidence | Default |
| Replay claims on every read | Minimal | Minimal | Minimal | Potentially expensive/model unavailable | Slow, nondeterministic UI | Audit/fallback only |
| Fixed chapter summary tree | `<2C` nodes per scope | `O(log C)` | `O(log C)` nodes | `O(log C)` cover | Recursive hallucination | Global/large scopes only |
| Sparse change-event tree per entity | `O(m_e)` | `O(log m_e)` | `O(log m_e)` nodes | Cover/merge needed | Complexity | Only for high-degree entities |
| Native PostgreSQL materialized view | Query-result size | Full refresh | Full refresh | Fast | No per-entity LLM IVM | Not primary pipeline |
| Typed worker-maintained projection tables | `O(K×S)` | Delta keys | Dependency-directed | Fast | More application logic | Recommended |

## 14. Acceptance criteria

The summary materialization system is ready for full-book ingestion when:

1. Entity snapshot count is proportional to entity change points, not all
   entity/chapter pairs.
2. Every snapshot has a complete canonical active-input manifest and hash.
3. Every reader-visible sentence or point has source-claim dependencies.
4. No dependency's reveal chapter exceeds the snapshot boundary.
5. Prior generated prose cannot serve as uncited factual evidence.
6. A retracted input reaches every dependent artifact through indexed reverse
   traversal.
7. Projection replacements build and validate before one atomic activation.
8. Replaying the ledger can rebuild every active snapshot.
9. Prefix-only and full-future databases produce identical historical
   projection hashes and reader responses at the same boundary.
10. New browsers and user progress remain independent of the fully ingested
    corpus and summary projection boundary.

## Primary and official sources

- Ashish Gupta, Inderpal Singh Mumick, and V. S. Subrahmanian, “Maintaining
  Views Incrementally,” *ACM SIGMOD Record*, 1993.
  [DOI](https://doi.org/10.1145/170036.170066)
- Yanif Ahmad, Oliver Kennedy, Christoph Koch, and Milos Nikolic, “DBToaster:
  Higher-order Delta Processing for Dynamic, Frequently Fresh Views.”
  [Paper](https://arxiv.org/abs/1207.0137)
- Frank McSherry, Derek G. Murray, Rebecca Isaacs, and Michael Isard,
  “Differential Dataflow.”
  [Microsoft Research PDF](https://www.microsoft.com/en-us/research/wp-content/uploads/2013/01/differentialdataflow.pdf)
- PostgreSQL Global Development Group, “Materialized Views” and “REFRESH
  MATERIALIZED VIEW.”
  [Concepts](https://www.postgresql.org/docs/current/rules-materializedviews.html),
  [command](https://www.postgresql.org/docs/current/sql-refreshmaterializedview.html)
- Microsoft Azure Architecture Center, “Event Sourcing Pattern.”
  [Official guidance](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing)
- Martin Fowler, “Event Sourcing.”
  [Article](https://www.martinfowler.com/eaaDev/EventSourcing.html)
- Christian S. Jensen and Richard T. Snodgrass, “Temporal Databases.”
  [PDF](https://www.cs.arizona.edu/~rts/pubs/EDC.pdf)
- Yusen Zhang et al., “SUMM^N: A Multi-Stage Summarization Framework for Long
  Input Dialogues and Documents,” ACL 2022.
  [ACL Anthology PDF](https://aclanthology.org/2022.acl-long.112.pdf)
- Parth Sarthi et al., “RAPTOR: Recursive Abstractive Processing for
  Tree-Organized Retrieval,” ICLR 2024.
  [Paper](https://arxiv.org/abs/2401.18059)
- Litu Ou and Mirella Lapata, “Context-Aware Hierarchical Merging for Long
  Document Summarization.”
  [Paper](https://arxiv.org/abs/2502.00977)
- Bazel, “Glossary.”
  [Official documentation](https://bazel.build/reference/glossary)
- Andrei Sabelfeld and Andrew C. Myers, “Language-Based Information-Flow
  Security,” *IEEE Journal on Selected Areas in Communications*, 2003.
  [PDF](https://plsyssec.github.io/cse291p-winter26/papers/sm-jsac03.pdf)
