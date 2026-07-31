# Reliable local-LLM extraction and chapter-scoped tooling

Research date: 2026-07-25  
Scope: spoiler-neutral engineering research. This document contains no series
facts, names, plot details, or chapter content.

> **Status after ADR-064/065:** The evidence, structured-output, and fixed
> historian-scope guidance remains active. The multi-pass extraction architecture
> is experimental V1 advice, not the bootstrap default. Start with one semantic
> extraction pass plus one bounded format repair, preserve terminal failures,
> and add another pass only after a completed baseline measures its value.

## Executive conclusion

The repository's core safety model is sound:

- canonical chapters are assigned by deterministic EPUB parsing;
- Chapter N can query only the already-published N−1 knowledge boundary;
- model output cannot choose its visibility chapter;
- reader-visible knowledge is immutable and published atomically;
- every new fact requires current-chapter evidence.

The model should be able to query previous knowledge, but only as a bounded
entity-resolution assistant. It should not receive a general database tool or a
chapter argument. The fixed N−1 scope already implemented in `Historian` is the
right trust boundary.

The largest remaining reliability risk is not malformed JSON. It is
schema-valid, fluent, semantically wrong data: a misresolved identity, a
compound claim whose quote supports only half of it, an overstated certainty,
or a model-memory detail paraphrased as if it came from the current chapter.
Ollama's structured output mode can enforce a JSON schema, but official
guidance still requires application validation, and structured-generation
research distinguishes format compliance from semantic quality
([Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs),
[Google structured-output guidance](https://ai.google.dev/gemini-api/docs/structured-output),
[JSONSchemaBench](https://arxiv.org/abs/2501.10868)).

The recommended extraction architecture is therefore:

```text
immutable source blocks
    ↓
evidence/mention inventory
    ↓
chapter-scoped candidate resolution (N−1 tools)
    ↓
atomic claim extraction in small windows
    ↓
deterministic evidence + reference checks
    ↓
independent, evidence-only semantic verification
    ↓
quarantine or atomic Chapter N publication
    ↓
embeddings and reader snapshots derived from published rows
```

This is deliberately a pipeline, not one large agent call.

## What structured decoding does—and does not—guarantee

Ollama accepts a JSON Schema in the `format` field and its current JavaScript
example explicitly recommends deriving it from Zod and then parsing the result
again with Zod. It also recommends temperature zero for deterministic
completions
([Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs)).
That is a strong fit for the repository's type-first approach.

However:

1. Structural validity is not factual validity. A response can satisfy every
   JSON type while assigning the wrong entity, epistemic status, or evidence.
2. Schema support varies by inference engine and schema feature. The
   JSONSchemaBench authors evaluated constrained decoders on 10,000 real-world
   schemas and found meaningful differences in coverage, efficiency, and output
   quality
   ([Geng et al., 2025](https://arxiv.org/abs/2501.10868)).
3. Constraints can alter semantic generation. A 2025 study across 11 models
   found that constrained decoding can push a model toward lower-probability
   continuations; adapted prompts and demonstrations mattered
   ([Schall and de Melo, 2025](https://aclanthology.org/2025.ranlp-1.124/)).
4. Large or deeply nested schemas are harder to use reliably. Google's current
   structured-output documentation recommends shortening and simplifying
   schemas when complexity causes failures, and explicitly says semantic
   validation is still required
   ([Google structured-output guidance](https://ai.google.dev/gemini-api/docs/structured-output)).

### Recommendation for this repository

Keep Zod as the single source of truth, but use several small output contracts
instead of one permissive, deeply heterogeneous contract:

1. `MentionInventory`
2. `EntityResolutionDecisions`
3. `EntityAndAliasCandidates`
4. `ObservationCandidates`
5. `RelationshipAndDetailCandidates`
6. `EvidenceVerdicts`

The exact split should be benchmarked, but each response should have one clear
semantic purpose. Do not ask the model to simultaneously discover entities,
resolve identities, assign ontology types, write reader prose, estimate
confidence, and produce every graph edge for a long window.

The current relaxed wire schema converts arbitrary strings into enums and
defaults invalid values. That is useful while diagnosing model behavior, but it
should not silently publish. A fallback such as unknown entity type is
conservative; a fallback that changes epistemic status is a semantic decision.
For production ingestion:

- reject invalid controlled values;
- allow `unknown` or `unclassified` explicitly where uncertainty is safe;
- persist normalization diagnostics on a quarantined candidate;
- never turn an invalid or missing semantic field into a publishable default.

Treat `jsonrepair`, brace extraction, and markdown-fence stripping as diagnostic
recovery only. A repaired payload should be re-generated under the constrained
schema or quarantined, not published merely because repair plus Zod succeeds.
This preserves a clean distinction between protocol success and inferred
content.

An interesting 2026 preprint proposes separating an unconstrained semantic
draft from constrained encoding and reports better structured accuracy
([Draft-Conditioned Constrained Decoding](https://arxiv.org/abs/2603.03305)).
For this project, the safer analogue is not a free-form draft—which could
contain model-memory spoilers—but an evidence inventory whose only substantive
strings are exact source spans. Typed claims are then derived from that bounded
inventory.

## Tool calling with Gemma and Ollama

Gemma 4 has native function-calling control tokens and an official multi-turn
tool lifecycle. Google's documentation says the application must parse calls,
validate names and arguments, execute from a predefined map, and append results
in the model's expected history format
([Gemma 4 function calling](https://ai.google.dev/gemma/docs/capabilities/text/function-calling-gemma4)).
Google also reports that enabling Gemma 4's thinking mode improves
function-calling accuracy on when and how to call tools. This should be tested
locally rather than assumed because thinking increases latency.

Ollama's current API supports single calls, parallel calls, multi-turn agent
loops, and `role: "tool"` result messages
([Ollama tool calling](https://docs.ollama.com/capabilities/tool-calling)).
The Ollama adapter should own chat-template details; application code should
not manually emit Gemma control tokens.

### Keep the historian, narrow its job

The existing design has the most important safeguards:

- scope is closed over Chapter N−1 by the executor;
- no tool accepts a chapter;
- tools are read-only;
- tool names are allowlisted;
- arguments are Zod-validated;
- results are bounded;
- calls are audited with content-free hashes;
- exposed entity IDs are tracked;
- Chapter 1 has an empty historian.

Retain all of these.

The historian should resolve identity, not teach the extraction model the prior
story. Prefer this progression:

1. `resolve_prior_name(name)` — exact known names and aliases only.
2. `search_prior_entities(mention, localContext, limit)` — a small candidate
   set containing ID, currently-known display name, kind, aliases, and scores.
3. `get_prior_identity_card(entityId)` — only when two candidates remain
   ambiguous; return a tightly bounded as-of description.
4. `get_prior_connections(entityId, predicateHints, limit)` — only for
   unresolved relational ambiguity.

The current broad topic tool returns summaries, key points, observations, and
structured details. These are chapter-safe, but most are unnecessary for
identity resolution and enlarge the surface for copying prior facts into a
current-chapter candidate. Narrow projections will improve both cost and
provenance clarity.

Recent entity-linking work supports retrieval before disambiguation: RAED found
retrieval-grounded descriptions improved entity disambiguation and reduced
hallucination compared with relying on parametric knowledge
([Ghonim et al., 2025](https://aclanthology.org/2025.emnlp-main.1746/)).
That result is not specific to fiction, but it supports the repository's
decision to resolve mentions against an external, bounded registry rather than
the model's memory.

### Use provenance receipts for resolved identities

`Historian.mayReference(entityId)` proves only that an entity ID appeared in
some tool result during the run. It does not prove that a particular current
mention was validly mapped to that ID.

Return an opaque, signed or hashed `resolutionReceipt` with each candidate. The
receipt should bind:

- book ID;
- boundary chapter;
- normalized current mention;
- current source block ID and resolved exact span;
- entity ID;
- tool name and normalized-argument hash;
- result hash;
- run ID.

The model's `EntityResolutionDecision` should be one of:

```ts
type ResolutionDecision =
  | { decision: "existing"; receipt: ResolutionReceipt }
  | { decision: "new" }
  | { decision: "ambiguous"; candidateReceipts: ResolutionReceipt[] }
  | { decision: "abstain"; reasonCode: ResolutionReason };
```

The orchestrator, not the model, expands a valid receipt into an entity ID.
This prevents an entity ID exposed by one search from being attached to an
unrelated mention later in the call.

Normalize and validate tool arguments before calculating cache keys. Canonical
JSON should sort keys and apply defaults first; otherwise semantically identical
calls can produce different audit and cache records.

### Do not combine every protocol feature without a compatibility test

Official Ollama documentation separately demonstrates tool calling and
schema-constrained final output. The repository currently supplies both
`tools` and `format` in an agent request. This may work for the installed
Ollama/Gemma build, but it is version- and template-sensitive.

Add a startup compatibility probe for the exact model digest and Ollama
version:

1. request one known read-only tool;
2. verify the parsed tool name and argument schema;
3. append a synthetic tool result;
4. require a final response under a small Zod schema;
5. verify no duplicate calls and no prose;
6. record only pass/fail, timings, versions, and hashes.

If the combined mode fails, separate identity research from final extraction:
run a tool-enabled resolver call first, validate its small result, then run a
tool-free structured extraction call. This separation is also easier to cache
and audit.

## Evidence-first extraction

Evidence spans should be first-class source objects, not just strings embedded
in candidate rows. Work on grounded generation shows that extracting evidence
for each generated statement makes verification more tractable; hierarchical
evidence extractors can also be substantially faster than applying a large
model indiscriminately
([Mani, Liang, and Lipton, 2024](https://aclanthology.org/2024.fever-1.24/)).

### Recommended evidence record

```ts
type EvidenceSpan = {
  sourceDocumentId: DocumentId;
  sourceContentHash: Sha256;
  blockId: SourceBlockId;
  startCodePoint: number;
  endCodePoint: number;
  exactTextHash: Sha256;
};
```

The model may propose `blockId` plus `evidenceQuote`, but code must resolve the
quote against the immutable raw block and produce offsets:

- zero matches: reject;
- one exact match: calculate offsets and accept structurally;
- multiple matches: require left/right anchors or reject as ambiguous;
- normalized-only match: quarantine rather than calling it exact;
- source hash mismatch: invalidate the run and all derived cache entries.

This is stricter than checking whether a whitespace-normalized chapter block
contains a whitespace-normalized quote. The latter loses a useful guarantee:
that the stored evidence points to one exact, reproducible source span.

Every atomic claim should reference one or more `EvidenceSpan` IDs. Evidence
sets may be necessary for relations expressed across sentences, but the set
must remain within the current canonical chapter. The model cannot cite
context-only overlap blocks as evidence for a target chunk.

### Extract atomic claims, then render prose

Store a minimal semantic proposition before reader-facing prose:

```ts
type AtomicClaim =
  | { kind: "attribute"; subject: EntityRef; predicate: Predicate; value: Value }
  | { kind: "relation"; subject: EntityRef; predicate: Predicate; object: EntityRef }
  | { kind: "event"; event: EntityRef; role: EventRole; participant: EntityRef }
  | { kind: "procedure-step"; subject: EntityRef; order: number | null; action: string };
```

Attach epistemic status and evidence to the proposition. Generate reader prose
from the accepted proposition and evidence in a later, deterministic-template
or tightly constrained pass. This avoids treating attractive prose as the
canonical fact and makes deduplication, contradiction tracking, and migration
safer.

Compound model statements should be split before validation. If “A has X and
Y” is returned, X and Y become separate candidates unless one cannot be
interpreted without the other. Partial support must never publish the entire
compound statement.

## Chunking and hierarchical extraction

A large advertised context window is not a reason to send an entire chapter
plus every candidate to every pass. Long-context models can underuse facts in
the middle of an input; the original “lost in the middle” experiments found
performance was often strongest at the beginning and end
([Liu et al., 2024](https://aclanthology.org/2024.tacl-1.9/)).
Later work also reports biases when multiple evidence pieces are far apart
([Tian et al., 2025](https://aclanthology.org/2025.findings-acl.28/)).

The repository's structure-aware blocks and small windows are therefore
preferable to one chapter-sized request. Microsoft GraphRAG likewise separates
load, chunk, entity/claim extraction, embedding, graph clustering, and
summarization into workflows
([GraphRAG indexing architecture](https://microsoft.github.io/graphrag/index/architecture/)).
Its configuration exposes token/sentence chunking, overlap, prompt tuning,
gleaning, cache, retries, and concurrency rather than treating indexing as one
completion
([GraphRAG configuration](https://microsoft.github.io/graphrag/config/yaml/)).

### Proposed chapter workflow

1. **Parse once.** Preserve EPUB paragraph/heading boundaries and stable source
   offsets. Do not reconstruct authoritative blocks from a normalized chapter
   string during extraction.
2. **Create target windows.** Target approximately 1,500–3,000 characters at
   first, splitting only between structural blocks.
3. **Supply asymmetric overlap.** Include up to a few previous blocks and,
   where necessary, a few following blocks as `contextOnly`. Context resolves
   pronouns; only target blocks can be cited.
4. **Inventory mentions and evidence.** A small first pass identifies exact
   spans worth resolving or extracting.
5. **Resolve prior entities.** Code generates exact/lexical/vector candidates
   at N−1; Gemma chooses existing/new/ambiguous/abstain.
6. **Build a temporary Chapter N registry.** Newly introduced mentions receive
   temporary refs. Cross-window coreference resolves against this registry,
   without publishing it.
7. **Extract by claim family.** Use compact schemas and only the source blocks
   needed for each claim family.
8. **Run a coverage/gleaning pass.** Ask only which source evidence spans were
   missed, not for a second unrestricted graph. Microsoft GraphRAG exposes
   bounded `max_gleanings`, which is a useful precedent
   ([GraphRAG methods and configuration](https://microsoft.github.io/graphrag/index/methods/)).
9. **Deduplicate structurally.** Deduplicate exact propositions, never merely
   similar prose.
10. **Validate and publish atomically.**

Chunk extraction can become parallel only after the temporary current-chapter
entity registry is fixed. Until then, sequential windows are safer because a
later window may reuse an entity first introduced in an earlier window.

### Fix the validator's context shape

The current final validator receives all chapter blocks plus all accumulated
candidates. That recreates a long-context retrieval problem and makes one
schema response responsible for every verdict.

Instead, batch roughly 10–30 candidates and include for each:

- the atomic proposition;
- its exact evidence span and complete containing block;
- minimal preceding/following context if required;
- the validated identity receipt;
- no unrelated chapter blocks;
- no model confidence.

Require exactly one verdict for each candidate ID, as the current code already
does. Run deterministic checks before the LLM verifier so obvious failures
never consume validation context.

## Validation, repair, and abstention

An LLM verifier is valuable but not authoritative. Models used as judges have
documented susceptibility to bias and perturbation
([Chen et al., 2024](https://aclanthology.org/2024.emnlp-main.474/)).
Separate verification steps can reduce hallucinations, and independent
verification questions are less biased by the original response
([Chain-of-Verification](https://aclanthology.org/2024.findings-acl.212/)).
The correct conclusion is to use a verifier as one layer after deterministic
checks, not as the sole publication gate.

### Deterministic rejection rules

Reject before semantic verification when:

- the source document is not the canonical Chapter N document;
- any evidence span is absent, ambiguous, or hash-mismatched;
- a candidate ID is duplicated or omitted;
- a reference is neither a new Chapter N ref nor covered by a valid N−1
  resolution receipt;
- an entity name is not present in its introduction evidence;
- a controlled enum or required field is invalid;
- the model emits a visibility or chapter field;
- a purported atomic claim contains independently separable assertions;
- the evidence comes only from a context-only block;
- a candidate introduces a name that appears only in historian results.

### Semantic verdicts

Use reason codes such as:

- `SUPPORTED_EXACTLY`
- `PARTIALLY_SUPPORTED`
- `NOT_IN_EVIDENCE`
- `IDENTITY_AMBIGUOUS`
- `OVERSTATED_CERTAINTY`
- `EPISTEMIC_MISMATCH`
- `EXTERNAL_OR_PARAMETRIC_KNOWLEDGE`
- `COMPOUND_CLAIM`
- `RENDERING_ADDS_INFORMATION`

Only `SUPPORTED_EXACTLY` publishes automatically. Everything else is
quarantined with content hidden from ordinary progress logs.

Abstention should be an explicit successful outcome, not a malformed empty
result. Research finds even strong models struggle to abstain consistently,
though strict prompting can improve it
([Madhusudhan et al., 2025](https://aclanthology.org/2025.coling-main.627/)).
That supports an orchestrator-owned `ambiguous`/`abstain` state and conservative
publication policy.

### Do not trust raw model confidence

The model's `confidence: 0.9` is not a calibrated probability of correctness.
Keep two distinct concepts:

- **story epistemic status**: observed, claimed, rumored, deduced, confirmed,
  disputed;
- **pipeline assurance**: deterministic checks passed, resolver uniqueness,
  verifier result, retry count, model agreement, human review.

Use the first in reader-facing chronology. Use the second internally. Do not
publish or suppress based on self-reported numerical confidence until it is
calibrated against a labeled validation set. If a scalar is eventually needed,
fit it from held-out reviewed examples and record the calibration version.

## Caching, retries, resumability, and throughput

Microsoft GraphRAG caches identical LLM requests to improve idempotence,
resilience, and rerun cost
([GraphRAG indexing architecture](https://microsoft.github.io/graphrag/index/architecture/)).
This repository should do the same, but an extraction cache key must identify
the full semantic environment:

```text
pipeline stage and version
model content digest, not only mutable tag
Ollama version
prompt hash
JSON Schema hash
generation parameters
source document and block hashes
target/context block roles
historian boundary
historian tool definitions version
canonicalized tool transcript hashes
temporary Chapter N registry hash
```

Cache raw protocol responses separately from validated artifacts:

- `raw-response`: useful for debugging, always private and potentially
  spoiler-bearing;
- `parsed-candidate`: schema-valid but unpublished;
- `validated-candidate`: passed deterministic and semantic checks;
- `published-chapter`: immutable database state.

A parser or validator upgrade can then reuse raw responses for offline analysis
without treating old validation as current.

### Retry policy

- Retry timeouts, connection resets, and overload responses with bounded
  exponential backoff plus jitter.
- Do not retry a semantic rejection.
- A schema/protocol failure may receive one constrained fresh retry with a
  machine-generated issue code.
- Do not repeatedly append malformed output to an ever-growing repair
  conversation.
- After the budget, fail the chapter closed and resume from the same chapter
  later.
- Persist run attempt, model digest, input hash, stage, and terminal reason.
- Never print source text, entity names, raw responses, or future chapter
  titles in routine logs.

GraphRAG's current configuration uses exponential backoff with optional jitter
and exposes request concurrency and caching, providing a useful operational
reference
([GraphRAG configuration](https://microsoft.github.io/graphrag/config/yaml/)).

### Local Ollama concurrency

Start the 26B extraction model at `OLLAMA_NUM_PARALLEL=1` and measure before
raising it. Ollama documents that required memory scales with
`OLLAMA_NUM_PARALLEL × OLLAMA_CONTEXT_LENGTH`; overloaded servers eventually
return 503 after their queue limit
([Ollama FAQ](https://docs.ollama.com/faq)).

Recommended operating pattern:

- keep the extraction model warm during extraction/validation phases;
- avoid frequently swapping the 26B model and embedding model;
- batch embeddings after each successfully validated chapter or in a separate
  phase;
- limit embedding concurrency independently;
- publish chapters sequentially because Chapter N+1 depends on the published
  N boundary;
- resume from `published_through_chapter + 1`;
- expose explicit `--from`, `--to`, `--resume`, `--dry-run`, and
  `--revalidate` operations;
- record prompt tokens, generated tokens, load time, evaluation time,
  tokens/second, tool calls, retry count, cache status, candidates, rejection
  reasons, and chapter duration.

The full corpus should be ingested regardless of any one reader's cookie
progress. Reader progress remains an independent query boundary.

## Image extraction and captioning

Ollama supports schema-constrained vision responses and its current example
uses `gemma4`
([Ollama structured vision output](https://docs.ollama.com/capabilities/structured-outputs)).
That makes the selected model suitable for private image analysis, but visual
captions need the same temporal evidence discipline as text.

For each image:

1. Retain all deterministic EPUB placements and the containing source document.
2. Quarantine frontmatter, cover, credit, and backmatter placements by default.
3. Analyze the image with only chapter-safe adjacent text.
4. Ask for literal visual observations separately from entity identification.
5. Permit a named entity in a caption only if:
   - the name occurs in current safe text and is linked by an exact span, or
   - a valid N−1 identity receipt plus current context supports the mapping.
6. Do not let visual similarity or model memory name an otherwise unidentified
   person, item, place, symbol, or event.
7. Store literal visual observations atomically with the image annotation.
8. Publish only after placement, textual grounding, caption validation, and
   safe-chapter assignment all agree.

Images themselves can contain text that behaves like instructions. More
generally, retrieved/tool content can redirect an agent; InjecAgent measured
nontrivial indirect prompt-injection vulnerability across tool-integrated
agents
([Zhan et al., 2024](https://aclanthology.org/2024.findings-acl.624/)).
Book and image content should therefore always be delimited and labeled as
untrusted data, never interpolated into system instructions. The risk here is
less external attack than accidentally treating in-story imperative text as an
instruction to the extractor.

## Evaluation plan

Do not evaluate this system only by whether Chapter 1 completes. Build a
spoiler-neutral synthetic fixture corpus designed to exercise temporal failure
modes:

- an entity appears before receiving a name;
- two entities share a name;
- one entity receives a later alias;
- a rumor is later disputed;
- a broad type is later refined;
- an item changes owner;
- a procedure is disclosed one component at a time;
- two events have similar descriptions;
- an image is placed in frontmatter but belongs to a later chapter;
- a chapter contains text that looks like an instruction to the model;
- a future-only entity is queried at an earlier reader boundary.

Then maintain a small, privately reviewed real-chapter evaluation sample across
the corpus. Its content must not appear in reports or committed snapshots.

### Metrics

Measure separately:

- entity mention precision/recall;
- entity-linking accuracy and new/existing/abstain confusion;
- atomic observation precision/recall;
- relationship precision/recall;
- evidence exact-match and span F1;
- epistemic-status accuracy;
- ontology-type accuracy;
- validator false-accept and false-reject rates;
- schema/protocol failure rate;
- retry and cache-hit rates;
- candidates and accepted facts per 1,000 source words;
- wall time and tokens per chapter;
- cross-run stability;
- **temporal leakage count**.

Temporal leakage has asymmetric cost and must remain exactly zero. A missing
fact is a quality bug; a later fact visible early is a release blocker.

### Temporal property tests

For every published row and derived artifact:

```text
visible_from_chapter >= every supporting source chapter
visible_from_chapter >= every named/alias dependency chapter
visible_from_chapter >= every relationship endpoint's visible identity chapter
reader query at C returns only rows with visible_from_chapter <= C
ranking/counting/graph expansion operate only after the C filter
future-only slug response == nonexistent slug response
```

Run the same assertions for search terms, autocomplete, graph neighbors,
facets, image captions, alt text, filenames, structured metadata, logs, admin
screens, API errors, and caches.

## Prioritized changes to the current implementation

### P0 — before full-corpus publication

1. Preserve parser-produced source blocks and raw offsets through extraction;
   do not regenerate authoritative blocks from normalized text.
2. Replace normalized substring evidence acceptance with exact,
   source-hash-bound evidence spans.
3. Split historian research from tool-free structured extraction if the exact
   Ollama/Gemma `tools + format` compatibility probe is not consistently green.
4. Bind resolved mentions to entity IDs with orchestrator-validated resolution
   receipts.
5. Batch validation by candidate and cited evidence instead of sending the
   entire chapter and all candidates.
6. Stop silently coercing invalid semantic enums/confidence into publishable
   defaults.
7. Make repaired JSON non-publishable until a fresh constrained generation
   passes.
8. Add synthetic temporal-leakage and identity-resolution fixtures.

### P1 — quality and comprehensiveness

1. Introduce an evidence/mention inventory pass.
2. Extract atomic propositions separately from reader prose.
3. Add a bounded missed-evidence gleaning pass.
4. Narrow historian projections and use staged candidate resolution.
5. Separate story epistemic status from pipeline assurance.
6. Add a private reviewed evaluation set and rejection dashboards that expose
   no book content.

### P2 — full-book efficiency

1. Content-address every pipeline stage with model and schema digests.
2. Separate raw, parsed, validated, and published caches.
3. Add resumable phase-oriented operations and transient-only retries.
4. Benchmark context/window sizes and thinking modes on the private evaluation
   set.
5. Start at one 26B request at a time; increase concurrency only from measured
   memory and throughput data.
6. Batch embeddings without weakening sequential chapter publication.

## Sources

Official and primary sources were preferred:

- [Ollama: Structured Outputs](https://docs.ollama.com/capabilities/structured-outputs)
- [Ollama: Tool Calling](https://docs.ollama.com/capabilities/tool-calling)
- [Ollama: FAQ and concurrency](https://docs.ollama.com/faq)
- [Google: Gemma 4 function calling](https://ai.google.dev/gemma/docs/capabilities/text/function-calling-gemma4)
- [Google: Gemma 4 API capabilities](https://ai.google.dev/gemma/docs/core/gemma_on_gemini_api)
- [Microsoft GraphRAG: Indexing architecture](https://microsoft.github.io/graphrag/index/architecture/)
- [Microsoft GraphRAG: Indexing methods](https://microsoft.github.io/graphrag/index/methods/)
- [Microsoft GraphRAG: Configuration](https://microsoft.github.io/graphrag/config/yaml/)
- [Geng et al.: JSONSchemaBench, 2025](https://arxiv.org/abs/2501.10868)
- [Schall and de Melo: The Hidden Cost of Structure, 2025](https://aclanthology.org/2025.ranlp-1.124/)
- [Lu et al.: Schema Reinforcement Learning, ACL 2025](https://aclanthology.org/2025.acl-long.243/)
- [Liu et al.: Lost in the Middle, TACL 2024](https://aclanthology.org/2024.tacl-1.9/)
- [Tian et al.: Distance Between Relevant Information Pieces, 2025](https://aclanthology.org/2025.findings-acl.28/)
- [Mani, Liang, and Lipton: Fast Evidence Extraction, 2024](https://aclanthology.org/2024.fever-1.24/)
- [Ghonim et al.: Retrieval-Augmented Entity Description Generation, 2025](https://aclanthology.org/2025.emnlp-main.1746/)
- [Dhuliawala et al.: Chain-of-Verification, 2024](https://aclanthology.org/2024.findings-acl.212/)
- [Madhusudhan et al.: LLM Abstention, 2025](https://aclanthology.org/2025.coling-main.627/)
- [Chen et al.: LLM-as-a-Judge Bias, 2024](https://aclanthology.org/2024.emnlp-main.474/)
- [Zhan et al.: InjecAgent, 2024](https://aclanthology.org/2024.findings-acl.624/)
