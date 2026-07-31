# Chapter-safe historian retrieval

This report is spoiler-neutral. It describes how the private compiler may look
up earlier corpus knowledge while processing a chapter. It does not contain
story facts or examples derived from the source book.

## Decision summary

The current historian is **underused as retrieval and overused as pushed
context**. The target compiler is tool-first: prior corpus data enters model
work through scoped lookup tools, not through chapter-wide context injection.

The fix is not “allow more tool calls.” The compiler should:

1. keep the executor-owned Chapter N−1 boundary;
2. let the local-context resolver call exact eligible-name lookup first;
3. give the model only unresolved mentions and their local source window;
4. retrieve a small hybrid candidate set for each such mention;
5. expand facts or graph neighbors only when candidate identity remains
   ambiguous or a relationship is being adjudicated; and
6. pass only mention-specific receipts used by the current extraction window
   into its extraction prompt.

Whole-chapter prior-reference lists, prior article prose, and broad graph dumps
must not be repeated in every extraction phase.

The existing Chapter 1–30 run is retained only as a frozen comparison and a
test of long-running operability. It must not be mistaken for the target
architecture. Tool-first migration follows that run so another semantic
rewrite does not prevent the first representative baseline from completing.

## What the current corpus logs show

The local database was inspected on 2026-07-27. Chapters 2 through 4 contain:

| Stage | Tool | Calls | Results | Empty calls |
|---|---|---:|---:|---:|
| Chapter 2 extraction | `resolve_prior_name` | 28 | 28 | 0 |
| Chapter 2 extraction | `find_prior_person_name_fragment` | 12 | 1 | 11 |
| Chapter 2 reconciliation | `find_prior_identity_candidates` | 11 | 8 | 7 |
| Chapter 3 extraction | `resolve_prior_name` | 67 | 67 | 0 |
| Chapter 3 extraction | `find_prior_person_name_fragment` | 12 | 1 | 11 |
| Chapter 3 reconciliation | `find_prior_identity_candidates` | 10 | 4 | 6 |
| Chapter 4 extraction | `resolve_prior_name` | 55 | 65 | 0 |
| Chapter 4 extraction | `find_prior_person_name_fragment` | 12 | 0 | 12 |
| Chapter 4 reconciliation | `find_prior_identity_candidates` | 66 | 153 | 3 |

There were no recorded calls to `search_prior_knowledge`,
`get_prior_topic`, or `get_prior_connections`.

The extraction-stage counts do not demonstrate an effective tool-using agent.
They mostly come from orchestrator-issued exact-name scans and the fixed
12-item capitalization/name-fragment loop. The latter produced two results
from 36 calls. The model-enabled historian receives the entire chapter, but
the general search, topic, and connection tools did not contribute a recorded
lookup in this sample.

At the same time, the resolved references are sorted into one chapter-wide
list. Every entity, observation, relationship, recall, and coverage extraction
packet receives that entire list, even when most references occur in other
source windows. Later passes also add existing claims or relationships. The
source target alone may be 6,000 characters, before the system contract,
examples, context blocks, registry, prior references, existing claims, tool
definitions, or repair history.

This creates three misleading signals:

- a high invocation count can mean repeated deterministic scans, not useful
  agent retrieval;
- an unused tool registry can make the architecture appear retrieval-led while
  prompts still carry broad prior context; and
- a larger context window can hide prompt growth without showing whether the
  model used the relevant material.

## Research implications

### Tool-using language models and chatbots

Agent and chatbot research supports making retrieval an action rather than
placing all possible knowledge in the initial prompt.
[ReAct](https://arxiv.org/abs/2210.03629) interleaves model reasoning with
actions that query external knowledge sources, allowing observations to update
the next step. [Toolformer](https://arxiv.org/abs/2302.04761) shows that a model
can learn which API to call, when to call it, and how to incorporate the
result; it reports gains from tool use even relative to substantially larger
models. [Gorilla](https://arxiv.org/abs/2305.15334) highlights the complementary
need for retrieved API/tool descriptions and typed argument accuracy rather
than relying on model memory.

Conversational-search systems make the same separation between interpreting
the local interaction and retrieving external knowledge.
[ChatRetriever](https://aclanthology.org/2024.emnlp-main.71/) focuses on robust
dense retrieval from conversational context, while
[ProductAgent](https://aclanthology.org/2025.emnlp-industry.25/) uses
domain-specific tools and hybrid symbolic+dense retrieval in a closed
information-seeking loop.

For this compiler, those results establish a design invariant rather than a
license for an unconstrained agent:

- the model chooses among a small set of semantic lookup operations;
- tools, not model memory or a bulk prompt, provide prior corpus state;
- the executor owns chapter scope, authorization, limits, and result types;
- each result is compact enough to guide the next call or decision;
- exact source evidence remains mandatory for new claims; and
- failed, ambiguous, or unnecessary lookup may terminate without invention.

Upgrading the local model should improve query formulation, tool selection,
candidate adjudication, and multi-step relationship lookup without requiring a
new data-access architecture.

### Context and entity-linking evidence

Long-context capacity is not equivalent to reliable context use.
[Lost in the Middle](https://aclanthology.org/2024.tacl-1.9/) found that model
performance can change materially with the position of relevant information
inside long prompts. [The Distracting
Effect](https://aclanthology.org/2025.acl-long.892/) separately measures how
irrelevant retrieved passages can cause incorrect answers.

Entity linking is normally decomposed rather than solved by placing the whole
knowledge base in one prompt. Dense entity linking uses retrieval followed by
candidate reranking
([Wu et al.](https://aclanthology.org/2020.emnlp-main.519/)); hybrid lexical
and dense candidate generation can improve recall
([Hebert et al.](https://aclanthology.org/2022.wnut-1.8/)). More recent work
uses adaptive routing so expensive model reasoning is concentrated on hard
mentions rather than every candidate
([ARTER](https://aclanthology.org/2025.emnlp-industry.59/)).

For pgvector, exact nearest-neighbor search has perfect recall by default.
Approximate-index filtering occurs after index scanning and can return too few
filtered rows. The trusted historian path should therefore first construct the
eligible Chapter N−1 relation and rank exactly over it at this corpus size.
See the official [pgvector filtering
documentation](https://github.com/pgvector/pgvector#filtering).

Together, the agent, chatbot, long-context, and entity-linking work supports a
small retrieval-and-adjudication loop. It does not support blindly increasing
the number of tools, retrieved rows, agent turns, or prompt tokens.

## One boundary-owned lookup service

The compiler creates one immutable `HistorianScope` for Chapter N:

```text
book
boundary = N - 1
eligible semantic-state hash
embedding contract
tool schema fingerprint
```

The model never supplies or changes the book, boundary, visibility predicate,
embedding model, or table. Chapter 1 receives an empty scope. Every lexical,
vector, fact, and graph query runs against the same physically eligible prefix.

Full-book private analysis must use a separately named service and result type.
It cannot produce a receipt accepted by the prefix compiler.

## Lookup flow per source window

### 1. Exact lookup before broader search

For each exact source-attested designation selected by the local resolver:

- call the eligible preferred-name and alias tool;
- use the local passage to decide whether a unique result is continuity rather
  than a new instance with the same words;
- persist a mention-specific receipt with exact source offsets only after that
  decision; and
- leave zero or ambiguous matches unresolved or continue to hybrid search.

Exact lookup is cheap and audited, but its lexical result is not semantic
authority. Code must not guess continuity from capitalization, tokenize prose
into supposed nouns, or parse a few introduction words as proof that an entity
is new. The model uses the source window for that natural-language decision.

### 2. Retrieve candidates only for unresolved meaningful mentions

The resolver model receives:

- the exact unresolved mention;
- its containing sentence or paragraph plus a small adjacent window;
- any locally explicit kind hint;
- exact matches already resolved in that same window; and
- a `search_prior_entities` tool.

It does not receive all prior references found elsewhere in the chapter.

`search_prior_entities` performs candidate generation over eligible rows:

1. exact and normalized alias matches;
2. prefix-scoped PostgreSQL full-text or trigram matches;
3. prefix-scoped exact pgvector ranking for
   `mention + local context + optional kind`;
4. deterministic fusion and tie-breaking; and
5. grouping by stable entity before applying the limit.

The result is a shortlist, not an identity decision. The model must be allowed
to return `new`, `ambiguous`, `none`, or `abstain`.

### 3. Expand only the hard candidates

For at most the leading candidates, the model may call:

- `get_prior_entity_facts(entityRef, query?, predicates?, limit)` for compact
  typed, chapter-stamped claims;
- `get_prior_neighbors(entityRef, direction?, predicates?, otherHint?, limit)`
  for compact directed graph edges; and
- `find_prior_relation(subjectRef, predicateHint, objectRef)` to check whether
  an eligible edge already exists.

This expansion is justified when:

- two candidates share a designation;
- local role, possession, location, affiliation, or kinship context could
  distinguish them;
- a shortened designation needs continuity beyond a token match; or
- the current extraction window explicitly states a relationship involving a
  prior entity.

An eligible prior fact or edge is context for identity and deduplication. It is
never evidence for a new Chapter N claim. The new claim still requires an exact
source span in Chapter N.

### 4. Bind only used results into extraction

An accepted resolution becomes a local opaque ref such as `prior:3`, backed by
a durable receipt. Only refs whose exact mention span intersects the current
source window are passed into that window's extraction prompt.

The extractor receives no entity IDs, no unrelated chapter-wide reference
list, and no complete prior article. If a later window repeats the designation,
the content-addressed lookup can be reused while issuing a new span-bound
receipt.

## Tool contracts

The V2 registry should converge on the following contracts. Existing V1 names
may be adapted rather than duplicated; there should be one implementation of
each semantic operation.

| Tool | Purpose | Result |
|---|---|---|
| `resolve_exact_prior_name` | Eligible exact name/alias candidates called first by the local resolver | zero, one, or ambiguous stable refs |
| `search_prior_entities` | Hybrid candidate generation for one unresolved mention and local context | ranked compact candidate cards |
| `search_prior_mentions` | Answer “has this term or concept appeared before?” without requiring a known entity | eligible source-local fact/mention hits |
| `get_prior_entity_facts` | Expand only facts relevant to one candidate and optional query/predicate filter | typed fact refs, text cue, chapter |
| `get_prior_neighbors` | Inspect eligible directed relationships for identity or relation context | typed edges with direction, predicate, endpoint cue, chapter |
| `find_prior_relation` | Check an already resolved endpoint pair for a compatible prior relation | zero or bounded typed edge refs |

`get_prior_topic` is too page-shaped for compiler work: it returns editorial
prose and a chronology when the resolver needs compact typed facts.
`get_prior_connections` is too broad and slug-shaped. The V2 operations should
accept only stable opaque refs obtained from the current scope and should
filter edges before returning them. `search_prior_knowledge` should be split
into entity candidate search and prior mention/fact search because they have
different result types and acceptance rules.

## Initial budgets

Budgets are safeguards, not quality targets:

- at most four entity candidates per unresolved mention;
- at most one candidate search for a normalized
  `(mention, local-context-hash, kind)` key;
- at most two candidate expansions before `ambiguous` or `abstain`;
- at most eight relevant facts and twelve relevant edges per expansion;
- at most 4,000 serialized tool-result characters per source window;
- no article prose or raw evidence quotations in candidate cards; and
- no whole-chapter result carried into every extraction phase.

The exact numbers are starting caps. Change them only from measured
candidate-recall and distraction results, not from a single missed page.

## Receipts and cache keys

Every resolution attempt, including `new`, `ambiguous`, `none`, and `abstain`,
records:

- current run and work-item ID;
- book and immutable N−1 boundary;
- source document, block, exact mention offsets, and local-context hash;
- tool name, normalized argument hash, result hash, and cache status;
- every candidate shown to the adjudicator, including rejected alternatives;
- selected outcome, stable entity ref when selected, and reason code; and
- model, prompt, tool-schema, embedding, and eligible-state fingerprints.

Tool calls are cached by the complete scoped semantic key, not just query text.
Changing the eligible prefix or embedding contract creates a different cache
entry. A receipt from private full-book analysis is the wrong type and fails
closed if presented to the prefix compiler.

## Required telemetry before prompt changes

For every model request, record character and estimated token counts separately
for:

- system/protocol text;
- few-shot examples;
- target source;
- adjacent source context;
- current-window registry;
- prior-reference cards;
- existing claims and relationships;
- tool definitions;
- tool results;
- repair history; and
- generated output.

For every tool operation, record call count, zero-result count, candidate
count, serialized result size, latency, cache hit, and whether a returned item
was selected or cited by the downstream decision.

The aggregate report should include:

- exact-resolution rate;
- unresolved mentions per 1,000 source words;
- candidate recall@1 and recall@4 on a labeled sample;
- resolver precision, false-merge rate, false-new rate, and abstention rate;
- calls and tool-result characters per source window;
- prompt characters removed by scoped retrieval;
- zero-result and unused-result rates by tool;
- model latency and embedding latency; and
- outcomes by early, middle, and late corpus strata.

This distinguishes useful retrieval from busy-looking call volume.

## Breadth-first rollout

### Before the Chapter 1–30 baseline

- keep the existing semantic behavior frozen;
- enforce one compiler writer per book;
- run the current path to Chapter 30 as an explicitly legacy comparison; and
- inspect aggregate failures after completion.

Once that committed worker is running, V2 may be implemented and unit-tested in
the worktree because source edits cannot change its loaded code. Do not apply
the new migration, launch a competing writer, or interrupt the baseline for a
V2 trial. This preserves the operational comparison without leaving
development idle. The ordering does not reopen the tool-first decision.

### After the baseline

1. Label a stratified set of exact, ambiguous, shortened, new, and no-match
   mentions.
2. Implement the shared prefix-scoped lookup service and
   `search_prior_entities`.
3. Replace chapter-wide pushed references with window-local receipts.
4. Add `get_prior_entity_facts` and `get_prior_neighbors` only for ambiguous
   cases.
5. Add `search_prior_mentions` and `find_prior_relation` only if the baseline
   shows repeated term-continuity or relation-deduplication failures.
6. Compare the frozen push-all baseline with the retrieval variant on the same
   labeled sample and a 30-chapter uninterrupted run.
7. Adopt the change only if it improves candidate recall and false-merge
   safety while reducing irrelevant prompt payload or runtime.

### What remains out of scope

- a graph database;
- autonomous SQL;
- arbitrary chapter arguments;
- tools over future/private full-book state;
- universal noun parsing;
- a model call for every exact alias;
- retrieving an entire article to resolve one mention;
- increasing context or call budgets because a single page was weak; and
- distributed workers before one writer completes the representative run.
