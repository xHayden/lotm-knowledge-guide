# Research: spoiler-safe retrieval, search, and media provenance

_Research date: 2026-07-26_

## Scope

This note studies architecture for a chapter-gated fiction knowledge system. It
contains no story facts, topic names, plot details, or series research.

The safety objective is stronger than ordinary authorization:

> For a reader at Chapter N, adding, removing, or changing any data derived
> only from chapters after N must not change anything the reader can observe.

The observable surface includes response content, result order, counts, empty
states, suggestions, graph shapes, image availability, status codes, headers,
cache behavior, and routine errors. Timing is discussed separately because
strict timing noninterference is substantially harder.

## Executive findings

1. **Use exact semantic search over a physically materialized eligible set as
   the initial reader path.** pgvector documents that filters on approximate
   indexes are applied after the index scan. A normal `WHERE chapter <= N`
   therefore does not mean HNSW traverses only eligible rows.
2. **Treat the chapter boundary as an information-flow label, not a UI
   preference.** Every retrieval branch must accept one server-created scope,
   and filtering must happen before matching, ranking, fusion, grouping,
   traversal, counting, caption selection, or binary delivery.
3. **Hybrid retrieval is appropriate after isolation.** PostgreSQL full-text
   search plus semantic search, fused with reciprocal rank fusion (RRF), is a
   sound baseline when each candidate list was independently constructed from
   the same eligible set.
4. **Store immutable knowledge events, not retroactively corrected state.**
   Temporal QA research consistently treats time constraints as part of
   retrieval and reranking. Here the relevant “time” is reader knowledge
   chapter, which must remain explicit on every fact, name, relationship, and
   caption.
5. **An image blob and an image occurrence are different records.** Exact
   byte-level deduplication belongs on the asset. Visibility and captions
   belong on chapter-stamped placements/annotations. A later caption must never
   update an earlier occurrence merely because both reference identical bytes.
6. **Signed cookies need cache isolation.** HMAC protects the integrity of the
   reader chapter but does not make it confidential. Every reader-dependent
   HTML, JSON, redirect, error, and media response should be dynamically
   rendered and use `Cache-Control: private, no-store`.
7. **Test noninterference with paired corpora.** The strongest practical oracle
   is to compare the complete reader-visible output from (A) a database
   containing only Chapters 1..N and (B) the fully ingested database, while
   holding the reader at N.

## 1. Retrieval isolation before ranking

### What pgvector actually does

pgvector supports exact nearest-neighbor search and approximate HNSW/IVFFlat
indexes. Its documentation states that exact search has perfect recall, while
approximate search trades recall for performance. Crucially, with approximate
indexes, additional filters are applied **after** the index scan. Filtered
queries can therefore return fewer rows; iterative scans search more of the
index until enough filtered rows are found or a configured limit is reached.
The project suggests regular indexes on filter columns, partial indexes for a
few filter values, or partitioning for many values.

Source: [pgvector README: exact/approximate search, filtering, and iterative
scans](https://github.com/pgvector/pgvector#querying)

This creates two separate concerns:

- **Recall:** at Chapter N, the nearest HNSW candidates might mostly be future
  rows and then be discarded, producing too few visible results.
- **Noninterference:** HNSW graph construction and traversal include future
  vectors. Even if future rows are removed by the SQL filter before returning,
  adding those rows can change which eligible nodes are visited and their
  order. This is an architectural inference from HNSW’s approximate behavior
  and pgvector’s documented post-scan filtering.

The existing shape:

```sql
select ...
from knowledge.search_documents
where visible_from_chapter <= $reader_chapter
order by embedding <=> $query
limit $k;
```

is logically filtered, but it does **not** guarantee that approximate candidate
generation is restricted to the eligible prefix.

### Recommended safe baseline

Force the eligible rows to be computed separately, then run exact distance
ranking over that materialized result:

```sql
with eligible as materialized (
  select id, entity_id, body, visible_from_chapter, embedding
  from knowledge.search_documents
  where book_id = $book_id
    and publication_state = 'published'
    and visible_from_chapter <= $reader_chapter
    and embedding is not null
)
select
  id,
  entity_id,
  body,
  visible_from_chapter,
  embedding <=> $query_embedding as distance
from eligible
order by distance asc, visible_from_chapter asc, id asc
limit $candidate_limit;
```

PostgreSQL documents that `MATERIALIZED` forces separate calculation of a CTE
instead of folding it into the parent query. That optimization fence is what
prevents the vector index on the base table from becoming the candidate
generator.

Source: [PostgreSQL `WITH` query materialization
semantics](https://www.postgresql.org/docs/current/queries-with.html#QUERIES-WITH-CTE-MATERIALIZATION)

Architectural consequences:

- Exact, materialized search should be the default until corpus benchmarks
  prove it too slow.
- Keep the HNSW index for experiments, ingestion/admin tools, or a future
  implementation that has a demonstrated isolation boundary; do not assume its
  mere presence is safe for reader search.
- Add an `EXPLAIN (ANALYZE, BUFFERS)` regression check showing the reader query
  ranks the materialized eligible relation rather than performing an HNSW scan
  on the full table.
- Always add deterministic tie-breakers after distance. Exact equality and
  floating-point near-ties otherwise make response comparisons unstable.

At the likely scale of one novel, exact search may be entirely adequate.
Measure p50/p95 latency and memory before introducing a more complex index
layout.

### If exact search later becomes too slow

Evaluate alternatives in this order:

1. Reduce only the indexed vector representation (while preserving the
   configured embedding version) and rerank a safe set exactly.
2. Lexically preselect an eligible candidate set, then calculate semantic
   distance exactly over it. This improves performance but can reduce semantic
   recall, so measure it.
3. Partition by chapter ranges and prove through query plans and paired-corpus
   tests that future partitions are pruned. PostgreSQL can prune partitions at
   plan or execution time, but warns that excessive partition counts increase
   planning time and memory. A partition-per-chapter design is therefore not
   the first choice.
4. Build immutable prefix indexes/checkpoints if operational evidence warrants
   the storage and migration complexity.

Source: [PostgreSQL partition pruning and partition-count
caveats](https://www.postgresql.org/docs/current/ddl-partitioning.html#DDL-PARTITION-PRUNING)

Enabling pgvector iterative scans can improve filtered recall, but it does not
establish physical isolation from future vectors and is not, by itself, a
spoiler-safety fix.

## 2. Hybrid full-text and semantic search

PostgreSQL provides `tsvector`, `tsquery`, `websearch_to_tsquery`, `ts_rank`,
and `ts_rank_cd`. `websearch_to_tsquery` is forgiving of user input and supports
quoted phrases, `OR`, and negation-like syntax. Weighted title/body vectors are
a good fit for names, aliases, and explanatory prose.

Sources:

- [PostgreSQL text search functions and
  operators](https://www.postgresql.org/docs/current/functions-textsearch.html)
- [PostgreSQL text-search types](https://www.postgresql.org/docs/current/datatype-textsearch.html)

pgvector’s own documentation recommends combining vector search with
PostgreSQL full-text search and names RRF or a cross-encoder as fusion options.
The original RRF work presents a simple unsupervised score:

```text
score(document) = Σ 1 / (k + rank_in_retriever)
```

Sources:

- [pgvector hybrid-search
  guidance](https://github.com/pgvector/pgvector#hybrid-search)
- [Cormack, Clarke, and Büttcher, “Reciprocal Rank Fusion…”,
  SIGIR 2009](https://cormack.uwaterloo.ca/cormacksigir09-rrf.pdf)

Recommended query sequence:

1. Construct one immutable `ReaderScope { bookId, chapter }` on the server.
2. Build the eligible full-text candidate list from only published rows at or
   before the scope.
3. Build the eligible exact semantic candidate list from the same prefix.
4. Apply stable ordering within each list.
5. Fuse only those safe ranks.
6. Resolve and deduplicate using names visible at the same boundary.
7. Select excerpts only from eligible documents.
8. Count facets/categories only over eligible documents.

Important details:

- Candidate overfetch size is not a security boundary. Both overfetched lists
  must already be safe.
- RRF should operate on stable document IDs, followed by entity deduplication.
  If deduplicating first, define and test how one entity’s multiple observations
  contribute to rank.
- Store the excerpt’s own document/chapter alongside it. Do not combine the
  minimum chapter from one document with text selected from another.
- Make rank ties deterministic with chapter, document kind, and opaque ID.
- Avoid query spelling corrections, “did you mean,” global popular topics, and
  autocomplete dictionaries built from the whole corpus. These are independent
  future-topic leak channels.
- A query matching only a future term should have the same empty response
  shape as a query matching no term.

### Instruction-aware embedding contract

Qwen's official Qwen3-Embedding usage requires a one-sentence task instruction
on retrieval queries and explicitly says retrieval documents do not need that
instruction. The local contract should therefore be asymmetric:

```text
query:    Instruct: {versioned reader-retrieval task}
          Query: {reader text}
document: {chapter-safe title and article passage}
```

Source: [Qwen3-Embedding official model
card](https://huggingface.co/Qwen/Qwen3-Embedding-8B#vllm-usage)

The task text, model digest, dimensions, document format, and query format form
one versioned retrieval contract. At 1,024 dimensions the 8B model uses its
documented Matryoshka representation support; changing dimensions still
requires a measured, atomic projection replacement. Do not prepend the query
instruction to documents: that would diverge from the model's documented
retrieval usage and make existing vectors incompatible for no reader benefit.

Operational calibration on the real, chapter-gated corpus should retain named
fixtures covering exact names, aliases, paraphrases, compound concepts, and
junk-noun resistance. Distance ceilings are corpus/model-specific; derive them
from those fixtures, exclude redundant name vectors when lexical name search
already owns that path, and keep exact visible-name boosts deterministic.

## 3. Temporal retrieval and model context

Temporal knowledge-graph and QA work models facts with explicit temporal
anchors and finds that retrieving and reranking for both semantic and temporal
relevance improves time-sensitive answers. TimeR4, for example, uses a
retrieve-rewrite-retrieve-rerank pipeline to make time constraints explicit
before reranking. Temporal QA research also warns that failing to retrieve one
required temporal fact can block an otherwise correct answer.

Sources:

- [TimeR4: time-aware retrieve/rewrite/retrieve/rerank, EMNLP
  2024](https://aclanthology.org/2024.emnlp-main.394/)
- [Improving Time Sensitivity for QA over Temporal Knowledge Graphs, ACL
  2022](https://aclanthology.org/2022.acl-long.552/)
- [Targeted temporal fact extraction for KBQA, EMNLP
  2023](https://aclanthology.org/2023.emnlp-main.287/)

For this project, calendar time is not the primary axis. The key temporal label
is the chapter in which information becomes knowable. Keep these concepts
separate:

- `source_chapter`: canonical chapter that supplies evidence.
- `visible_from_chapter`: earliest reader boundary at which this exact row is
  safe.
- `sequence_in_chapter`: source ordering within the chapter.
- `ingested_at` / extraction-run time: operational provenance only, never used
  as reader time.

Do not infer a historical validity interval by rewriting old facts when a later
chapter corrects or disputes them. Instead, append a later observation with its
own epistemic status. A page at Chapter N reconstructs the reader’s state from
the prefix; a page at N+M includes the correction without changing the N view.

### Historian tools for extraction

Tool-using extraction can safely query prior knowledge if the executor, not the
model, owns the boundary:

- While extracting Chapter N, create a fixed scope of N−1.
- Tool schemas must not contain a chapter parameter.
- Apply the N−1 filter before matching, ranking, graph traversal, grouping, or
  counting.
- Use the exact semantic retrieval path described above for historian search.
- Return only published reader-safe projections, never source text, candidate
  rows, internal aliases, future classifications, or quarantined captions.
- Bound calls, result sizes, graph degree, and payload bytes.
- Tool results may resolve identity or surface contradictions but cannot serve
  as evidence for a new Chapter N claim. New claims require a locator in the
  current chapter.
- Cache tool results by book, fixed boundary, tool name, normalized-argument
  hash, model/prompt version, and published-ledger digest.

RAG systems have demonstrated leakage from private retrieval databases, so the
retriever and generator must both be treated as part of the security boundary,
not as a harmless context layer.

Source: [Zeng et al., “The Good and The Bad: Exploring Privacy Issues in RAG,”
2024](https://arxiv.org/abs/2402.16893)

## 4. Database and API defense in depth

PostgreSQL row-level security (RLS) evaluates policy expressions per row before
ordinary user conditions, except that the optimizer may move `leakproof`
functions ahead of the policy. Table owners normally bypass RLS unless
`FORCE ROW LEVEL SECURITY` is enabled; superusers and `BYPASSRLS` roles always
bypass it.

Sources:

- [PostgreSQL row-security
  policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)
- [Supabase RLS documentation and service-role
  bypass](https://supabase.com/docs/guides/database/postgres/row-level-security)

Supabase also notes that views use creator permissions by default and should be
created with `security_invoker = true` when underlying RLS must apply. Its API
security guide recommends combining explicit grants and RLS and reviewing every
`SECURITY DEFINER` function because RLS does not apply to functions themselves.

Sources:

- [Supabase view security](https://supabase.com/docs/guides/database/tables#view-security)
- [Supabase Data API security: grants, RLS, and
  functions](https://supabase.com/docs/guides/api/securing-your-api)

Recommended project posture:

- The browser has no database key and no Storage key.
- Ingestion alone uses a service/bypass credential.
- Reader requests use a dedicated least-privilege database role that owns no
  knowledge tables and lacks `BYPASSRLS`.
- Revoke direct access to private schemas; grant only narrowly scoped reader
  functions/views.
- If using views, explicitly set `security_invoker = true`.
- If using `SECURITY DEFINER` functions, fix `search_path`, schema-qualify every
  object, revoke default `PUBLIC` execute permission, validate every scalar
  input, and return a fixed safe projection.
- Pass one typed, server-created reader scope through the repository. Do not
  accept unrelated chapter numbers in individual helpers.
- Keep origin/visibility checks and immutability triggers even when application
  code already validates them.

RLS is useful defense in depth, but an Astro server using the Supabase service
role would bypass it. In that configuration, the gated SQL/repository functions
and their tests are the active safety boundary.

### Reader-facing indistinguishability

Direct lookup of a future slug and an invented slug should be identical in:

- HTTP status and redirect behavior
- response template and approximate size
- page title and metadata
- breadcrumbs and navigation
- error code/message
- analytics/log severity visible to the reader

Do not expose a “locked topic,” introduction chapter, hidden result count, or
different search suggestion. Those all reveal existence.

## 5. Signed-cookie state and cache isolation

HTTP cookies have weak integrity by themselves and act as ambient authority.
HMAC is a standard keyed message-authentication construction for verifying data
integrity. Therefore a compact reader-state cookie can contain the chapter,
reader UUID, theme, and version, followed by an HMAC-SHA-256 signature. Invalid
signatures, invalid versions, malformed data, or out-of-range chapters should
resolve to Chapter 1.

Sources:

- [RFC 6265 cookie security
  considerations](https://www.rfc-editor.org/rfc/rfc6265.html#section-8)
- [RFC 2104: HMAC](https://datatracker.ietf.org/doc/html/rfc2104)
- [OWASP cookie attributes and `__Host-`
  prefix](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html#cookies)

Recommended cookie:

```text
__Host-reader-state=<payload>.<hmac>;
Path=/;
HttpOnly;
Secure;              # production HTTPS
SameSite=Lax;
```

The signature protects integrity, not confidentiality. That is acceptable for
chapter progress, but no secret or future-derived data belongs in the payload.
Use constant-time signature comparison and rotate secrets deliberately with a
versioned key identifier if needed.

RFC 9111 says `no-store` prevents caches from storing any part of a response.
It also notes that `Set-Cookie` alone does not inhibit caching. Although
`Vary: Cookie` can extend the cache key, it is easy to misconfigure and retains
stale variants after a reader lowers progress. Use:

```text
Cache-Control: private, no-store
```

on every reader-dependent HTML, JSON, redirect, error, search, suggestion,
graph, and media response. Static CSS/font/UI assets that contain no book data
may remain cacheable.

Sources:

- [RFC 9111: `no-store`, cache keys, and
  `Vary`](https://www.rfc-editor.org/rfc/rfc9111.html)
- [Astro on-demand rendering for cookie-dependent
  pages](https://docs.astro.build/en/guides/on-demand-rendering/)

All chapter-sensitive Astro pages/endpoints must use server rendering. Never
pre-render a knowledge route from the fully ingested database.

## 6. Media extraction, deduplication, and provenance

### Follow EPUB semantics

EPUB 3.3 defines a package manifest of publication resources and a spine that
sets the default reading order. Images can be referenced by content documents
and the same resource can occur in multiple places. Extraction should therefore
walk the OPF manifest and spine, then record each XHTML/SVG reference rather
than treating archive paths or filenames as chronology.

Source: [W3C EPUB 3.3](https://www.w3.org/TR/epub-33/)

### Separate assets, placements, and annotations

Use three levels:

1. **Asset:** exact original bytes, SHA-256, MIME type, dimensions, private
   storage key, and optional derivative relationships.
2. **Placement:** source document, canonical chapter (nullable), DOM/source
   locator, order within document, surrounding block locators, original
   `alt`/title/credit text, and extraction status.
3. **Annotation:** a chapter-stamped literal description, contextual caption,
   safe entity links, model/prompt version, evidence locators, review state,
   and publication state.

This follows the general provenance distinction between content binding and
assertions about an asset. C2PA, for example, distinguishes cryptographic hard
bindings to exact content from softer bindings useful for renditions and
derivatives.

Source: [C2PA 2.3: provenance and content
bindings](https://spec.c2pa.org/specifications/specifications/2.3/specs/C2PA_Specification.html#_binding_to_content)

Architectural rules:

- Deduplicate exact original bytes by SHA-256.
- Retain every source path and every placement even when bytes are identical.
- Do not put one mutable `visible_from_chapter` or caption on the asset row.
- A placement with no unambiguous canonical chapter remains quarantined.
- Front matter, covers, credits, navigation documents, and back matter remain
  quarantined by default; archive order before the first chapter is not proof of
  Chapter 1 safety.
- If identical bytes appear at Chapters N and M, create separate annotations.
  The Chapter N caption is frozen from Chapter N evidence; the later context
  cannot enrich it.
- Perceptual hashes may cluster visually similar images for review, but must
  never merge source identity, copy captions, or propagate visibility. A false
  perceptual match would be a direct provenance and spoiler bug.
- Generated thumbnails are derivatives linked to the exact source asset.
  Store their generator version and hash. Do not silently replace originals.
- Treat EXIF/XMP, filenames, embedded text, SVG metadata, and credits as private
  source data. They can contain names or descriptions unsafe for the placement.

### Ground captions conservatively

Image-captioning research shows that models hallucinate objects and can be
driven by language priors; ordinary similarity metrics do not reliably detect
this. More recent open-vocabulary work evaluates whether caption objects can be
grounded in reference captions or detections.

Sources:

- [Rohrbach et al., “Object Hallucination in Image Captioning,” EMNLP
  2018](https://aclanthology.org/D18-1437/)
- [Petryk et al., “ALOHa: A New Measure for Hallucination in Captioning,” NAACL
  2024](https://aclanthology.org/2024.naacl-short.30/)

Use two outputs:

- `literal_description`: generated from the image, restricted to directly
  visible attributes, with no proper-name identification unless the name is
  visibly printed and safe.
- `context_caption`: generated from the image, local source blocks in the
  current chapter, and historian knowledge through N−1.

Validation requirements:

- Every proper name must resolve through a name visible at the annotation’s
  chapter.
- Every narrative claim must be supported by the current placement context, not
  model recognition or pretrained series knowledge.
- The vision model must not set or suggest visibility metadata.
- A second pass should extract groundable objects/claims and check them against
  the image and allowed text; uncertainty causes quarantine, not a best guess.
- Preserve original author-provided alt/credit separately from model output.
- Decorative images can have an empty accessible alt while still retaining a
  private technical record. W3C EPUB accessibility guidance distinguishes
  informational from presentational imagery.

Source: [W3C EPUB Accessibility Techniques
1.1](https://www.w3.org/TR/epub-a11y-tech-11/)

### Gated binary delivery

The private Storage bucket is necessary but not sufficient:

- Browser-visible image IDs should refer to a published annotation/placement,
  not a raw asset hash or storage path.
- Astro resolves the annotation at the signed reader scope before opening the
  blob.
- Originals and thumbnails both use the same gate.
- Return `404` for future, quarantined, rejected, and nonexistent annotation
  IDs.
- Return `Cache-Control: private, no-store`.
- Avoid long-lived signed Storage URLs. They remain usable after progress is
  lowered and disclose a stable private locator. Prefer an Astro streaming
  endpoint that validates the cookie on every request.
- Gallery counts, pagination totals, dominant colors, blur hashes, dimensions,
  captions, entity links, and adjacent-image navigation all require the same
  prefilter.

## 7. Noninterference and test strategy

Noninterference is the information-flow property that changing high-security
inputs must not change low-security outputs. Property-based testing has been
used effectively to generate and shrink counterexamples to noninterference
violations.

Sources:

- [Gray, “Toward a Mathematical Foundation for Information Flow Security,”
  1992](https://doi.org/10.3233/JCS-1992-13-405)
- [Hritcu et al., “Testing Noninterference, Quickly,”
  2014](https://arxiv.org/abs/1409.0393)

Map the model as follows:

- **Low inputs:** reader chapter N, reader-safe query, visible slug, pagination,
  display preferences.
- **High inputs:** every row, alias, vector, relationship, caption, image,
  diagnostic, and model result originating after N.
- **Low outputs:** all bytes and behavior observable through reader routes.

### Paired-corpus oracle

For generated boundary N and request R:

1. Build database A with only published data through N.
2. Build database B with the full corpus through the final chapter.
3. Use identical reader cookies fixed at N.
4. Run R against both.
5. Normalize only explicit nondeterminism such as request IDs.
6. Assert identical status, headers, response body, ordering, counts, and media
   bytes.

This is especially important for semantic search because it detects visible
rank changes caused by future nodes in an approximate index.

Generate requests across:

- exact and fuzzy-looking search terms
- names first introduced at N, N+1, and much later
- invented names with similar morphology
- direct topic URLs
- pagination boundaries
- graph roots, depths, and high-degree nodes
- image annotation IDs and guessed IDs
- autocomplete/suggestion endpoints
- RSS/sitemap/Open Graph/JSON-LD routes
- malformed cookies and query parameters
- maintenance/error routes accidentally reachable by the reader

### Canary future data

Insert future-only canaries with high-entropy unique strings into every
reader-relevant field: names, aliases, observations, embeddings, captions,
credits, filenames, metadata, and errors. At earlier boundaries:

- search for each canary returns the same response as a random miss;
- no response body/header/log intended for the reader contains it;
- no count, facet, graph degree, or pagination total changes;
- direct URLs return the same shape as random IDs.

### Progress and cache tests

- Alternate requests from Browser A at N and Browser B at M through the same
  server/cache layer; neither may receive the other’s response.
- Raise A to M, then lower A to N and assert later content disappears
  immediately, including from image URLs and back/forward navigation.
- Verify all reader-dependent routes send `private, no-store`.
- Verify invalid/tampered cookies resolve to Chapter 1 without reflecting the
  invalid payload.
- Verify reader routes are not present in static build artifacts.

### Database invariant tests

- Reject `visible_from_chapter < source_chapter`.
- Reject publication without a canonical source chapter.
- Reject mutation/deletion of published historical observations.
- Reject an image publication without a safe placement and nonempty validated
  caption.
- Reject reader-visible entity links whose safe name is not visible at that
  annotation chapter.
- Verify a correction adds a later observation rather than changing an earlier
  snapshot.
- Verify each reader repository function requires the branded scope type.

### Timing

Strict timing noninterference would require equalizing database, rendering, and
network behavior between misses and future-only matches. That is likely
unnecessary for a single-user local application, but avoid obvious differences:

- use the same lookup path for unknown and future slugs;
- do not perform extra model calls for future matches;
- cap work and payload size;
- return a common error template;
- do not disclose detailed server timings.

If the application becomes remotely multi-tenant, reassess timing, rate limits,
query-abuse resistance, and access-control-specific threat models.

## 8. Concrete architecture changes suggested by this research

### P0 — before full reader search ships

- Replace HNSW-backed reader semantic retrieval with a
  `WITH eligible AS MATERIALIZED (...)` exact search.
- Add deterministic rank tie-breakers.
- Add paired-corpus noninterference tests for search, direct lookup, graph, and
  images.
- Route every book image through a cookie-validating Astro endpoint; do not
  expose Storage URLs.
- Ensure asset visibility/captioning is placement/annotation scoped, not stored
  as one mutable property on deduplicated bytes.
- Apply `private, no-store` centrally in Astro middleware to all reader-data
  responses, then test every route.

### P1 — before automated full-book publication

- Add a dedicated reader database role and audit grants, owners, view
  `security_invoker` settings, and any `SECURITY DEFINER` functions.
- Add canary future rows to the integration test fixture.
- Add caption grounding validation and quarantine on any unsupported proper
  name or contextual claim.
- Record original asset hash, placement locator, derivative hash/generator,
  model version, prompt version, and allowed-context digest.
- Add safe autocomplete or omit autocomplete initially.

### P2 — after correctness and baseline benchmarks

- Measure exact vector-search p50/p95 against the fully ingested corpus.
- Compare hybrid retrieval quality at representative chapter boundaries using
  a manually reviewed, spoiler-safe query set.
- Only if exact search is inadequate, prototype prefix-isolated indexing and
  require it to pass the same paired-corpus oracle before activation.
- Consider automated perceptual-similarity clusters only as private review
  aids, never as publication or deduplication authority.

## Bottom line

The project’s immutable chapter-stamped event model is directionally strong.
The most important adjustment is to distinguish SQL’s logical chapter filter
from pgvector HNSW’s physical candidate generation. For the reader-facing path,
exact ranking over a materialized eligible prefix is the simplest design that
matches the stated spoiler guarantee.

For media, the safe unit is not “an image”; it is “this exact image placement
and this exact caption as knowable at Chapter N.” Content-addressed storage can
deduplicate bytes without deduplicating chronology.
