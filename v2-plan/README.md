# V2 research plan: from a plausible demo to a publishable system

- Status: research proposal, not an approved architecture
- Evidence boundary: V1 at commit `b689925`, the Luna run through its failed
  Chapter 5 attempt, the follow-up local Ollama run through its failed Chapter
  4 attempt, stored model traces, typed reader audits, Fable's independent
  current-state/history review, and the current application code
- Date: 2026-07-31

## Executive conclusion

The project is not publishable yet. The main blocker is not the absence of one
feature or one better prompt. It is the absence of evidence that the semantic
compiler is accurate, affordable, recoverable, and spoiler-safe across the
shape of the full story.

V1 has several strong foundations worth preserving:

- immutable source evidence and chapter-stamped provenance;
- identity resolution before fact ownership;
- atomic chapter publication and a reader-visible boundary;
- one typed directional reader edge ledger combining two evidence-bearing
  stores;
- model-free image extraction;
- stored private tool traces and read-only audit commands.

The central measured architectural risk is that the same chapter is
interpreted several times into different representations. Independent
designation inventory, per-referent identity decisions, whole-chapter identity
review, separate fact and connection proposals, component-by-component review,
and per-article editorial generation all reconstruct overlapping semantic
state. This repetition is demonstrably the largest cost concentration. It is
not yet proven to cause most reader defects: the independent Fable review also
found several isolated projection, security, audit, and controller failures.

The combined evidence establishes four coupled product risks:

1. **Quality is not measured at the level readers care about.** A stage can
   satisfy its protocol while still producing a false identity, missing
   connection, backwards edge, noisy topic, weak article, or future-relevance
   leak.
2. **Identity work is both the largest cost center and the most dangerous
   error center.** V1 pays for a semantic decision per referent and then pays
   again for a chapter-wide semantic partition review.
3. **The reader product amplifies extraction noise.** Every admitted topic is
   discoverable as a peer and may receive expensive prose, even if it is an
   incidental object that no reader would seek.
4. **Failures are insufficiently self-repairing.** A model-visible contract
   error can abort a chapter after hundreds of successful calls, while whole
   retries repeat the same prompt without explaining what must change.

The leading V2 architecture hypothesis is not an approved rewrite. It changes
the unit and ownership of semantic work:

- consolidate V1's private handles into one source-local chapter workspace;
- let tool-bound agents reconcile ambiguous connected components in that
  workspace;
- freeze identities once, then review claims and directed edges in their
  shared context;
- atomically publish the canonical ledger, then build one chapter-stamped
  reader snapshot;
- derive articles, search, graph, categories, pathway pages, importance
  ranking, and future Q&A from that bundle.

This hypothesis should be built only if the ablations in this report support
it. First, the project needs a representative evaluation set and replay
harness. Otherwise V2 would be another plausible design judged on a few early
chapters.

## How to read this report

This report separates three kinds of statements:

- **Observed:** measured in one of the named runs, a typed audit, or current
  code.
- **Hypothesis:** a causal explanation that still needs an experiment.
- **Proposal:** a V2 design choice or provisional release target.

That distinction matters. Three completed early chapters cannot establish a
full-book cost curve or prove that a new identity design will be better.

## Reconciliation with the independent Fable review

The first pass and [Fable's independent review](./fable-review/README.md) were
previously preserved side by side but were not actually reconciled. Fable
first froze a current-state review, then used Git history to classify each
finding and correct its own overreaches. The follow-up Ollama failure happened
after both reports. This section is the consolidated decision layer; Fable's
appendices remain the detailed evidence record.

At commit `b689925`, no pipeline fix from either review has landed.

| Domain | Reconciled status | Consequence |
|---|---|---|
| Architecture | Narrowed; the redesign remains untested | Repeated semantic ownership is a measured cost concentration, not yet a proven cause of most reader defects. Preserve V1's reader scope, atomic publication, provenance, writer lock, identity chronology, and directional edge ledger. Treat the shared workspace as an ablation candidate. |
| Cost | Corroborated; full-book scaling remains untested | Both reviews agree on the Luna total and identity's dominant share. Dense-chapter transcript growth and uncapped cumulative editorial history are real growth mechanisms; savings from stage collapse, routing, importance gating, and later-book behavior still require measurement. |
| Identity | Mechanical failures corroborated; replacement design untested | Repair packet-bound references and actionable protocol feedback first. Preserve vague-description/name/alias chronology. Source-local clustering, graph-conditioned retrieval, occurrence-ranked headings, and versioned reconciliation require labeled comparisons before adoption. |
| Editorial | Corroborated and narrowed | Render-time name rewriting corrupts prose and style regexes misfire. Preserve evidence/spoiler gates and the grounding verifier, but do not let style failure erase the safe ledger view. A fact-only fallback is not evidence of a useful article. |
| Graph | Plumbing corroborated; semantic quality untested | The two-store directional ledger and canonical graph projection work structurally. Article connections can still drop uncertain identity edges and name-keyed links can collide. Human-labeled recall, endpoints, and direction remain necessary. |
| Security and spoilers | Concrete release blockers confirmed | The unauthenticated maintenance stream, blind boundary audit, redirect weakness, CSP, and HSTS posture require focused repair. Preserve centralized fail-closed reader scoping and signed reader state. |
| Observability and recovery | Corroborated and narrowed | Status masking, provider-misnamed errors, incomplete billing dimensions, and the absence of a scalable quality signal remain. Log truncation impairs diagnosis but is not total accounting loss. The Luna archive is evidence-only; the separate Ollama Chapter 3 backup is restore-tested but is not a substitute. |
| Rights | Facts corroborated; legal conclusion unresolved | The fan-archive source, EPUB images, verbatim excerpts, and Ko-fi surface require explicit rights review. Attribution alone does not establish a publishable posture, and neither engineering review supplies legal advice. |

The finding-level disposition is:

- **V1 repair:** F1 presentation-time prose corruption; the schema and repair
  portion of F2; F4's blind boundary audit; F5's editorial style gates; F7's
  article/graph connection divergence; F10's masked failure status; F14's
  name-keyed homonym collision; and F16's provider/error/accounting taxonomy.
- **Required before public release:** F3 maintenance-log exposure, F6 semantic
  evaluation, F8 rights posture, F11 provider-data governance, and F12 HTTP
  security gaps.
- **Experiment before changing policy or architecture:** F2's fail-closed
  exhaustion policy, F9's degraded-article lifecycle, F13's candidate
  retrieval policy, and the proposed shared-workspace redesign.
- **Retracted/no action:** F15. The exact-source-occurrence cleanup is emission
  deduplication, not a downstream semantic identity merge, and should remain.

Fable materially corrected the first-pass framing in four places. The Chapter
5 hard stop combines a real schema/feedback defect with a deliberate
fail-closed exhaustion policy; only the former is an obvious repair. The
two-pass identity design is recent and deliberate for correctness, so its cost
does not prove it should be removed. Run-level nonblocking article projection
already exists, although per-article style gates can still leave an important
entity without useful prose. Finally, the current boundary audit is not
trustworthy spoiler evidence until its raw-HTML/path-metadata comparison is
repaired.

Operationally: preserve replayable evidence, repair the isolated P0 defects,
build a labeled semantic evaluation set, and only then run architecture
ablations. No shared-workspace rewrite or long scale run should precede those
comparisons.

## What the Luna run actually established

The last `complete --to 5` run started at Chapter 2. Chapters 2, 3, and 4
reached the reader boundary; Chapter 5 failed during identity resolution.

| Boundary | All model requests | Logged input | Logged completion | Model time | Nominal Luna cost |
|---|---:|---:|---:|---:|---:|
| Chapter 2 | 299 | 1.436M | 68,095 | 14.5 min | $0.366 |
| Chapter 3 | 386 | 1.519M | 66,721 | 16.2 min | $0.380 |
| Chapter 4 | 518 | 2.610M | 93,145 | 23.0 min | $0.629 |
| Chapter 5, failed partial attempt | 153 | 0.962M | 18,479 | 4.6 min | $0.211 |

Whole-run totals:

- 1,356 requests: 1,083 Luna chat requests and 273 local embedding
  requests;
- 6.526M input tokens and 246,440 output tokens;
- about 58.4 minutes of summed model time;
- about $1.586 at the configured nominal price of `$0.20/M` input and
  `$1.20/M` output.

Although output tokens cost six times more per token, input represented about
81% of the nominal bill. The pipeline sent roughly 26 input tokens for every
output token.

The three completed chapters averaged about `$0.458` each. A naive linear
projection is roughly `$655` and 427 serial model-hours for 1,430 chapters.
Allocating the failed Chapter 5 attempt over the three successful chapters
raises that projection to roughly `$756`. If the Chapter 4 rate merely
plateaued, the cost would be about `$900`.

None of those is a defensible forecast. They are naive reference scenarios.
Accumulated histories, denser identity state, editorial fan-out, later retry
cost, and broad cache invalidation can raise them; cache behavior, batching,
model routing, and chapter variation can lower them.

The `$1.586` estimate prices Luna's 6.450M aggregate provider-reported
`prompt_tokens` at standard input price and its 246,440 `completion_tokens` at
standard output price; local embeddings are treated as `$0`. The current ledger
does not split ordinary input, cache reads, cache writes, visible output, and
hidden reasoning. Actual Gateway billing can therefore be lower or higher than
this nominal estimate.

`audit:usage` is a useful aggregation view, but its current full-book
projection is not a completion forecast. It divides by every attempted chapter
number, including the partial failed Chapter 5, and explicit global prices also
price the otherwise-free local embedding tokens. V2 accounting should project
per model and distinguish attempted, completed, and wasted work.

### Where the measured cost went

| Stage | Calls | Input | Nominal cost | Share of cost |
|---|---:|---:|---:|---:|
| Per-referent entity resolution | 258 | 3.296M | $0.693 | 43.7% |
| Whole-chapter identity review | 36 | 1.721M | $0.349 | 22.0% |
| Component review | 382 | 0.554M | $0.185 | 11.7% |
| Other extraction stages | — | — | $0.248 | 15.6% |
| Editorial planning, writing, and verification | 336 | — | $0.110 | 6.9% |

Identity resolution plus identity review consumed 76.9% of all input and
65.7% of nominal spend. Adding component review means the three semantic
decision/review layers consumed about 77% of the bill.

Editorial generation was relatively inexpensive in dollars at this tiny
boundary, but it consumed about 22% of model time. That stage also has an
unmeasured cumulative-history scaling risk.

### What the Chapter 4 audits say

The reader projection was structurally healthier than the failed run alone
suggests:

- 80 reader topics and no duplicate reader titles;
- 57 visible typed edges;
- no typed edge missing from the graph projection;
- 53 rendered graph edges after canonical/self-edge collapse;
- 80 canonical topic pages; 73 had validated editorial snapshots and the
  remainder used evidence-ledger fallback;
- 7 of 8 targeted canaries passed.

This is meaningful evidence that atomic publication, canonical routing, and
the common typed edge stores can work.

The separate model-free image pass also completed through the source boundary,
publishing 174 images from 142 chapters that contained usable images. That is
a good example of a feature that should remain deterministic and simply carry
its source chapter into the shared reader projection.

It is not evidence that the corpus is semantically complete:

- unresolved mention records grew from 8 in Chapter 1 to 10, 44, and 73 in
  Chapters 2–4;
- 13 of 80 reader topics were flagged as sparse generic objects, including
  entries such as a copper penny, an empty cartridge shell, and a communal
  bathroom;
- five typed designation candidates were missing from admission;
- the remaining canary failed the shortened/full-name continuity for Tingen
  City;
- graph plumbing parity does not prove that an edge exists, has the correct
  endpoints, or points in the correct direction.

The Klein/Zhou case illustrates the distinction. Search for either “Klein” or
“Zhou Mingrui” now routes to the same reader object, so the identity projection
is merged. But blanket presentation-time name replacement produced the
semantically broken sentence:

> Zhou Mingrui is a citizen ... who wonders whether he is now Zhou Mingrui.

Canonical IDs and links should converge. Historical prose should retain the
designation used in its evidence context.

## The Luna Chapter 5 failure

The terminal failure is a concrete model/controller contract defect, not a
reason to weaken identity integrity.

For referent `c2:entity:recall:entity:father`, the model returned
`candidate:42` on all four attempts. That handle was not in the referent's
allowed candidate set. The likely confusion was between two handle namespaces:
prior-corpus candidates used `candidate:*`, while current-chapter objects used
`current:*`. This explanation is plausible but not proven.

The trusted membership check correctly rejected the result. The defect is that
`packages/ingest/src/pipeline/identity-resolution.ts` exposes
`candidateHandle` as an arbitrary non-empty string and checks membership only
after generation. This conflicts with `docs/pipeline.md`, which says
packet-specific closed references must be represented as model-visible enums.

The same roughly 19.5K-token request was then repaid four times. Temperature
zero, the same prompt, and no specific repair feedback made repetition more
likely than recovery. The final diagnostic was also labeled as an Ollama schema
failure even though the provider was Luna.

The direct repair to benchmark is a per-referent discriminated schema or tool
contract generated from that referent's packet:

```text
existing(
  handle: enum(exactly_the_visible_handles),
  designation_kind: enum(valid_existing_kinds)
)
new(handle: null, designation_kind: null)
unresolved(handle: null, designation_kind: null)
```

An out-of-contract action should return a precise tool error inside the same
semantic session so the model can repair it before the required
whole-operation retry policy is applied. Classification of a new referent's
designation remains owned by the complete identity review; the scalar resolver
does not invent it. Whole retries remain appropriate after an unsuccessful
protocol repair and for transport, empty-response, output-budget, or
schema-generation failures. They should not repeat an invalid membership result
without giving the model the exact allowed set and error.

Encoding the packet's closed handle set and giving an actionable in-session
repair is a P0 correction even if the rest of V2 is rejected. Changing what
happens after all protocol attempts are exhausted is separate: history shows
that the hard stop is a recent, deliberate fail-closed policy. Quarantining one
unresolved referent so the chapter can continue may be worth testing, but it is
a policy experiment with completeness consequences, not an obvious bug fix.

## What the follow-up local Ollama run added

The local `complete --to 50` follow-up reached the reader boundary through
Chapter 3 and failed in Chapter 4. It belongs to the same broad family as the
Luna stop—model-generated protocol invalidity eventually stops a serial
chapter—but it is not the same defect.

| Property | Luna Chapter 5 | Ollama Chapter 4 |
|---|---|---|
| Earliest stage | Per-referent identity proposal | Source-local `entities_recall`, window 3, before identity review, claims, or graph work |
| Invalid output | Out-of-set `candidate:42` | An entity `kind` outside the enum; some attempts also returned foreign or missing gap IDs |
| Model-visible contract | Defective: the handle was only `string \| null`; the closed set existed in request data, not the JSON Schema | The exact kind enum, exact gap-ID enum, and required gap count were present in the response contract and Ollama format schema |
| Recovery behavior | Four whole attempts, one call each, without actionable feedback | Four whole attempts using seeds 42–45; each made an initial call plus two generic in-history repairs, for 12 calls on the terminal packet |
| Correct conclusion | Membership rejection was correct; the generation contract was underspecified | Strict rejection was correct; the model failed an already explicit structured contract |

The Ollama attempts did not fail for output length. They completed at roughly
3.3–3.6K output tokens and alternated among an invalid kind, invalid gap IDs,
and an incomplete gap-resolution array. More context or a larger output budget
is therefore not supported as the immediate remedy. The shared recovery defect
is that one field invalidates a large compound packet while the repair message
only says to match the schema; it does not include the failing path, rejected
value, allowed values, or remaining IDs.

This result narrows F2. A dynamic handle enum remains the correct Luna
experiment, but enum visibility alone is insufficient evidence for local
Gemma/Ollama reliability. Before implementation, freeze or reconstruct the
Chapter 4 window-3 request and run a 2×2 replay:

1. compound entity-plus-gap output versus separate bounded outputs;
2. generic repair versus one error-specific repair containing the exact path
   and allowed values.

Measure first-call and first-repair validity, semantic recall, evidence
validity, tokens, and latency. If feedback wins, the repair loop is the main
defect. If splitting wins, the contract has excessive compound load. If
neither wins, test a tool/grammar transport before changing semantic authority
or relaxing the enum.

The exact invalid `kind` value is unrecoverable: ordinary structured chat did
not retain the failed raw response, and failed extraction packets are not
cached. The preserved log contains paths, shapes, seeds, token counts, and
retry chronology, not the byte-exact request/response pair. Private raw failure
retention is therefore part of the replay-harness requirement.

## V1 state map and fracture points

The current high-level state flow is:

```mermaid
flowchart TD
    S[Chapter source + immutable evidence] --> I[Designation inventory and recall]
    I --> R[One semantic resolver call per referent]
    R --> P[Mutable whole-chapter partition review]
    P --> F[Freeze identity partition]
    F --> X[Post-freeze claim, relationship, detail, and recovery proposals]
    X --> C[Claim and edge components]
    C --> CR[One semantic review session per component/edge]
    CR --> TC[Trusted cleanup and invariant checks]
    TC --> PUB[Atomic ledger/search publication; corpus cursor C = N]
    PUB --> SP[Repairable per-entity snapshot projection]
    SP --> ED[Planner + writer + sentence verifiers]
    ED --> OK[Validated editorial snapshot]
    ED --> FB[Evidence-ledger fallback on projection failure]
    OK --> READY[Advance reader cursor R = N, with R <= C]
    FB --> READY
    READY --> SNAP[One Chapter N reader snapshot]
    SNAP --> HOME[Alphabetical all-topic home]
    SNAP --> SEARCH[Search]
    SNAP --> ARTICLE[Topic pages]
    SNAP --> GRAPH[Graph]

    R -. "all earlier current objects copied into later requests" .-> R
    P -. "accumulated tool transcript repaid each turn" .-> P
    CR -. "related edges reviewed separately" .-> CR
    PUB -. "cumulative histories replayed" .-> ED
    SNAP -. "connection projection follows more than one code path" .-> ARTICLE
```

The safety intent of the freeze and publication boundary is correct. The
fracture occurs earlier: identity, claims, edges, and prose are proposed as
separate arrays and repeatedly reconstructed by different agents. Review is
therefore routine semantic cleanup rather than a focused challenge stage.

In Chapters 2–4, component review rejected roughly 29–39% of proposed
candidates. That could mean healthy high-recall extraction, but at this rate
the reviewer is not an exceptional safety layer. It is a required second
semantic author, and every relationship is currently reviewed in isolation
from its surrounding graph.

## Architectural hypotheses keeping V1 from publication

| Hypothesis | Evidence and confidence | What would falsify it |
|---|---|---|
| Repeated semantic ownership is the dominant measured cost concentration and a possible source of inconsistency. | High confidence for cost; low-medium for causal quality. Identity plus component review is 77% of measured spend, but Fable traced several reader defects to isolated mechanical paths rather than the overall stage split. | Ablations showing whether the duplicated stages materially improve or harm human-scored quality relative to their cost. |
| Per-designation resolution may be an inefficient unit of work. | High confidence that candidate disclosure grows with earlier objects; unproven replacement quality. The current two-pass design is recent and deliberate for merge/split correctness. | A labeled study showing source-local clustering or a collapsed resolver is cheaper while preserving identity precision and recall. |
| More validators will not solve semantic quality. | High confidence. Protocol checks pass while reader-facing identity chronology, importance, completeness, and prose can still be wrong. | A validator with high recall and low false-positive rate for a clearly defined semantic error class. |
| The all-topic reader projection turns extraction recall into product noise. | High confidence. The home page intentionally surfaces every topic, and 16% of Chapter 4 topics were already generic/sparse flags. | Human ranking studies showing readers consistently value the long tail as prominently as major topics. |
| A shared graph-aware workspace will improve identity and edge review. | Medium confidence. The story supplies textual and relational evidence, while the Chapter 5 resolver performed candidate lookups but no fact or neighbor expansion. | A controlled comparison showing no quality or cost gain from source-local and graph-conditioned components. |
| Importance-gated editorial generation can lower cost without losing useful coverage. | Medium-high confidence. Every safe object can retain a deterministic ledger page, while full prose currently fans out to every changed subject. | Reader studies showing generated prose for incidental objects is necessary for usefulness. |
| One model configuration is not optimal for all stages. | Medium confidence. The workload ranges from bounded extraction to long-horizon identity and prose synthesis, and protocol behavior differs by model/context. | A benchmark showing one model dominates quality, latency, and cost across every stage. |

## Name and identity semantics should stay simple

The object rule remains sound:

> One story object stores all source-attested designations. Object identity,
> route identity, and introduction chapter remain stable. Every designation
> visible at Chapter N remains searchable and retains its exact evidence.

V2 should evaluate an objective, chapter-gated heading projection rather than
letting whichever designation was most recently re-emitted become the page
name. The proposed projection is:

1. Count distinct, non-overlapping source spans through Chapter N only after
   each span has been semantically assigned to the object. A span counts once
   even if overlapping detectors or extraction windows found it repeatedly.
2. Collapse spelling/case-equivalent rows into one normalized designation.
3. Select only within the highest eligible designation tier. A source-attested
   primary `name` outranks aliases/translations, which outrank titles, which
   outrank provisional descriptions. A frequent title or generic description
   therefore cannot replace an established name.
4. Within that tier, rank by cumulative resolved occurrence count. Break ties
   by first attestation/source position and normalized text, never row order or
   a random database UUID.
5. Pool counts across a confirmed identity component only from the chapter at
   which that identity becomes visible.

This can be deterministic only after the semantic mention-to-object decision.
A global substring count is objective surface frequency, not objective entity
frequency: homonyms, titles, and phrases such as “his elder brother” can refer
to different objects. Longest-match/non-overlap handling is also required so a
`Klein Moretti` span does not automatically count as a second standalone
`Klein` occurrence.

V1 cannot implement this faithfully from its current rows. `entity_names`
records designation attestations, not every occurrence, while
`mention_coverage_items` is a run-scoped diagnostic keyed by extraction
candidate IDs rather than durable entity/designation IDs. V2 therefore needs
an immutable resolved-designation-occurrence ledger, or an equivalently
auditable chapter aggregate, before changing the selector.

The exact product meaning of “canonical” must be fixed by the evaluation set.
Most-frequent primary name, most-familiar alias, and most-frequent designation
produce different answers for Klein/Zhou and Roselle/Roselle Gustav/Emperor
Roselle. The first V2 benchmark must record the expected heading at explicit
chapter boundaries for those cases. Until that choice passes the benchmark,
the active V1 rule remains latest visible primary `name`, then latest visible
designation.

The object is not recreated when it gains a better name. A designation event is
added to the same staged object. For example, a vague introduction such as “the
man with the top hat” and a later proper name should share one local cluster
when the source supports that reading. Klein Moretti, Zhou Mingrui, Klein,
Sherlock, Sherlock Moriarty, and The Fool can belong to one underlying identity
when the story has supplied the connection, while each designation retains:

- its exact source form;
- its current schema kind: `name`, `alias`, `title`, `translation`, or
  `provisional`;
- first supported chapter;
- visibility/reveal boundary;
- evidence references.

Two timelines must not be conflated:

1. **Story revelation:** the source establishes an alias or identity connection
   at a later chapter. Earlier reader boundaries must remain spoiler-safe.
2. **System correction:** V1 mistakenly created two objects and a later audit
   proves that evidence available at an earlier boundary already supported one
   object. This may repair projections only from that earliest supported
   boundary; later-source knowledge must never rewrite an earlier reader view.

V2 therefore needs a versioned reconciliation ledger, not more string
heuristics. Each authorized correction needs `recordedAt`, `buildVersion`,
`effectiveFromChapter`, the earliest supporting evidence, superseded object and
claim IDs, a reason, and the full dependency closure to replay. A read-only
audit may propose a finding, but only a reconciliation controller can validate
and append the correction. It should never be triggered by capitalization,
edit distance, or graph proximity alone.

This would explicitly supersede the current D-003 decision against a routine
post-publication duplicate reconciler. It should be accepted only with the
audit, authorization, effective-boundary, and deterministic-replay constraints
above.

Coreference, alias identity, designation kind, and reveal timing remain
semantic decisions for a tool-bound reviewer. Frequency has presentation
authority only after those decisions; it never decides identity.

A `title` such as Emperor Caesar remains attached to Roselle Gustav without
displacing a primary name merely because it appeared later or appeared often.
Once supported as one identity, Klein and Zhou Mingrui route through one stable
object. A heading crossover must not change that object's canonical ID, slug,
kind, introduction chapter, claim ownership, or graph endpoints. Navigation,
search results, article headings, graph labels, and links consume the same
heading projection, while historical claims and prose may retain the exact
chapter-visible designation used in their evidence. A heading crossover must
not trigger regex prose rewriting or paid article regeneration.

## Proposed V2 state model

```mermaid
flowchart TD
    S[Immutable chapter evidence] --> W[Private source-local chapter workspace]
    W --> M[Mention clusters + designation chronology]
    W --> Q[Source-local propositions on cluster handles]
    W --> D[Source-local relation mentions on ordered cluster handles]

    M --> RET[Candidate retrieval tools]
    Q --> RET
    D --> RET
    RET --> IR[Tool-bound semantic resolution for every local component]
    IR --> GATE[Challenge selection]
    GATE -->|"ambiguous, high-impact, or sampled"| REV[Independent component review]
    GATE -->|"not selected"| F[Freeze canonical assignments]
    REV --> F

    F --> GR[Create and review canonical claims/edges by source/graph component]
    Q --> GR
    D --> GR
    GR --> K[Private canonical knowledge ledger]
    K --> PUB[Atomic ledger/search publication; corpus cursor C = N]
    PUB --> PROJ[Projection attempts: importance, categories, snapshots, graph]
    PROJ --> SAFE[Validated projections or deterministic safe fallbacks]
    SAFE --> RC[Advance reader cursor R = N, with R <= C]
    RC --> B[Chapter/build-scoped ReaderKnowledgeSnapshot]

    B --> HOME[Ranked discovery]
    B --> SEARCH[Alias + evidence search]
    B --> ARTICLE[Topic pages]
    B --> GRAPH[Directional graph]
    B --> PATH[Future pathways and taxonomy]
    B --> QA[Future grounded story Q&A]

    AUD[Read-only audits + human findings] --> AUTH[Authorized reconciliation controller]
    AUTH --> REC[Append-only versioned correction]
    REC --> REPLAY[Deterministic replay of affected dependency closure]
    REPLAY -. "new/rebuilt workspace" .-> W
    REPLAY -. "new canonical build" .-> K
```

### 1. Private source-local chapter workspace

V1 already uses private referent/object handles, freezes identity before claim
ownership, and allocates durable database IDs during publication. V2 should
preserve those boundaries. The proposed change is to make the private unit a
source-local object/relationship workspace rather than independent designation
decisions followed by a second scalar partition.

Construct one bounded workspace containing:

- source-local mention clusters;
- every observed designation and its chronology;
- an assignment to a prior object, a staged new object, or unresolved;
- evidence-backed source-local propositions;
- ordered source-to-target relation mentions;
- complete tool traces and review status.

Pre-freeze propositions and relation mentions reference only local cluster
handles; they are context for identity, not accepted facts with canonical
owners. Identity reconciliation remaps those handles atomically. Only after
identity freeze may the controller create and review canonical claims and
directed edges.

This makes the common vague-description-to-name case an extension of a staged
cluster from the beginning rather than two independent referent decisions that
the whole-chapter reviewer must later repair.

The first prototype should not combine an entire chapter into one unconstrained
generation. Use bounded source windows, then reconcile their overlapping local
graphs. A larger prompt is not automatically a better prompt; it can increase
attention dilution, protocol errors, latency, and cost.

### 2. Controller authority and workspace state

The controller, not an agent's final message, applies validated workspace
events. Every tool patch must compare-and-set an expected workspace revision so
stale or concurrent actions cannot silently overwrite state.

The durable state machine should be explicit:

```text
open
  -> interpreted
  -> identity_reconciled
  -> identity_frozen
  -> claims_edges_reviewed
  -> publishable
  -> corpus_published (C = N)
  -> projections_attempted
  -> reader_ready (R = N)
```

Every state records `book`, `chapter`, `buildVersion`, `revision`, input
fingerprints, and the validated events that caused the transition. `failed`
records the terminal stage and complete diagnostic; `stale` prevents a build
from publishing after any dependency changes.

A semantic window agent authors the initial cluster and proposition state.
Deterministic code validates handles, evidence, and coverage. Heuristics may
flag components for an additional review, but they never become the unnamed
authority for unflagged identity decisions.

### 3. Fewer proposal stages, with staged review

The first V2 ablation should test one bounded source-window interpretation pass
that proposes local mention clusters, designations, source-local propositions,
and ordered relation mentions together. They become canonical claims and
directed edges only after identity freeze. Targeted recall or gleaning should
run only when a semantic reviewer or coverage audit identifies a concrete gap.

This is a hypothesis, not permission to remove recall coverage blindly. Run
each source window through a typed inspection and a focused semantic review,
then compare the combined result against V1's inventory, recall, observation,
relationship/detail, claim-recall, and targeted-gleaning passes. The combined
pass is accepted only if human-scored recall and evidence precision hold while
duplicate proposals and cleanup work fall.

### 4. Candidate retrieval is a tool, not authority

Candidate construction should combine:

- designation history;
- source-local co-reference cues;
- semantic claims;
- incoming and outgoing graph-neighbor signatures;
- current-chapter source proximity.

Retrieval should expose a compact default candidate set and tools to inspect or
expand it. It must never silently veto identity. Every action handle must be
schema-bound to the exact handles the agent can currently use.

Every local component still receives a semantic identity disposition from the
tool-bound resolver. Deterministic retrieval and heuristics prepare and
validate the packet; they do not author an unreviewed merge.

### 5. Review changed connected components

The primary semantic unit should be a local object/graph component, not an
isolated designation or edge. An independent challenge review should focus on:

- proposed new objects;
- ambiguous assignments;
- conflicting or hierarchical designations;
- low-margin retrieval decisions;
- disconnected or contradictory graph structures;
- high-impact changes to established identities.

The reviewer may split, combine, reassign, or defer a staged component. Random
samples of apparently easy cases should also be reviewed to estimate the
false-negative rate. “Only review flagged cases” is unsafe until that rate is
measured.

Claims and directional edges should then be reviewed with the subject's
incoming and outgoing neighborhood visible. This is more natural for detecting
wrong ownership, inverse direction, duplicate relationships, and a missing
connection than reviewing every edge in a separate conversation.

### 6. Make uncertainty explicit

Self-healing must not mean silent fuzzy merging or relaxed evidence rules.
Semantic uncertainty should have a first-class unresolved/deferred state.

A failed or suspicious component can be repaired by:

1. returning a precise tool/schema error inside the active session;
2. retrieving additional source, designation, fact, or neighbor context;
3. requesting an independent adjudication for that component;
4. leaving it unresolved when the evidence does not support a decision;
5. replaying only the affected downstream projection after a later correction.

An unresolved cluster cannot cross publication, and neither can any
proposition, relation mention, staged object, or projection that depends on it.
Deferral quarantines that complete dependency closure. This localizes repair
while preserving the atomic reader boundary; whether omission is acceptable
for a chapter remains an explicit semantic/release decision rather than an
automatic success.

### 7. Separate hard invariants, semantic review, and product preferences

| Stage | Deterministic hard invariants | Tool-bound semantic decisions | Soft signals |
|---|---|---|---|
| Evidence | Source ID exists; quote matches; chapter is in scope | Whether evidence supports the interpretation | Evidence density |
| Workspace | Handles are scoped and provenance-bearing; every declared mention record has exactly one cluster or explicit exclusion after overlapping windows reconcile; every designation has exact evidence, kind, and reveal chapter | Mention clustering, coreference, and initial propositions | Retrieval margin |
| Identity | Exactly one disposition per cluster: prior object, staged new object, or unresolved; no orphan staged object; candidate handles belong to the referent packet | Same-object decision, designation kind, hierarchy, and effective reveal boundary | Ambiguity/confidence |
| Claims/edges | Identity is frozen; canonical endpoints exist; ordered source→target endpoints are the sole direction truth; provenance is exact; nothing depends on an unresolved cluster | Claim ownership, predicate meaning, missing/inverse edge | Importance/novelty |
| Publication | No unresolved dependency closure crosses the boundary; referential integrity holds; one transaction publishes `(book, chapter, buildVersion)` and advances `C` sequentially | Whether a quarantined closure leaves acceptable chapter coverage | Editorial completeness |
| Reader projection | Every surface reads one `(book, chapter, buildVersion)` snapshot; `R` advances sequentially and never exceeds `C`; every projected edge group retains all raw provenance | Article synthesis and ranking | Style, lead quality, density |

Invalid evidence, invalid handles, spoiler-boundary violations, referential
integrity failures, overlapping or missing cluster disposition, unresolved
dependencies, and failed atomic publication remain hard stops.

Definition-first prose, summary style, topic importance, and similar editorial
preferences should not erase an otherwise safe evidence-ledger page. They
should influence ranking, warnings, or whether richer prose is regenerated.

## One shared reader projection

V2 should expose one immutable chapter/build-scoped
`ReaderKnowledgeSnapshot`, not independently assemble a bundle per object:

```text
ReaderKnowledgeSnapshot
  book, boundary, buildVersion
  canonicalization map
  objects by canonical ID
    stable object ID, slug, kind, and introduction chapter
    display name and deterministic selection receipt
    visible designation chronology
    resolved designation-occurrence counts through the boundary
    evidence-backed claims
    incoming/outgoing projected edge groups
    chapter-safe categories
    current-story importance
    evidence references
  raw evidence-bearing edge ledger
  boundary-scoped projected edge groups
  search/index metadata
  projection and fallback statuses
```

An entity page receives an object view from this snapshot. Every product
surface consumes the same snapshot, canonicalization map, and projected edge
groups.

### Graph and connections

Stable edge identity belongs to the immutable evidence-bearing relationship or
structured-detail record: raw object endpoints, predicate, evidence, and
first-visible chapter. Source→target endpoint order is the direction truth;
there must not be a second mutable direction flag that can disagree.

At each reader boundary, the snapshot canonicalizes those raw endpoints. If
several raw edges collapse to the same canonical source/predicate/target, it
creates a boundary-scoped projected edge group containing every supporting raw
edge ID. Inverse display language can be derived for a target page without
changing endpoint order.

The graph, both endpoints' connection lists, search, and every implemented
pathway or Q&A surface must use the same projected group and provenance. A
cross-surface audit should explain every omission, including:

- endpoint hidden at the boundary;
- identity canonicalization produced a self-edge;
- a duplicate canonical edge was collapsed;
- a graph pagination or filter limit excluded it.

The current full-graph 1,500-edge slice is already reported as truncated in the
repository and UI. It is a visible completeness/scalability limit that prevents
an “everything known” graph from being exhaustive. Pagination, filtering, and
explicit drop reasons are still required before scale.

Graph features can help with candidate retrieval and importance:

- recurrence across chapters;
- typed incoming/outgoing degree;
- paths to established major subjects;
- evidence density;
- material change in the current chapter.

They are signals, not hard merge or rank rules. Generic hubs and locations can
dominate naive centrality.

### Articles

Every visible object should always have a deterministic, evidence-ledger
fallback. Rich prose should be allocated by reader value:

- high-importance or materially changed topics receive synthesis;
- lower-value topics remain searchable and correct without eager prose;
- a recurring topic can be updated from its previous validated summary plus the
  current claim delta;
- one whole-article, tool-bound review should be benchmarked against the
  current per-sentence verifier.

Canonicalize object IDs and links, not every name string inside prose. When
identity chronology matters, retain the source-attested designation.

### Search and discovery

Search should index every visible designation, claim, and directional edge
under both relevant endpoints. Direct search may reach the safe long tail.
The home page should not present every admitted object as equally important.

### Pathways and custom pages

Pathway pages are the best first custom surface because they stress:

- hierarchy and sequence order;
- directional relationships;
- potion, ingredient, ability, and membership claims;
- progressive disclosure at a chapter boundary;
- cross-surface parity.

They should be projections over the same reader snapshot, not a second
pathway-specific extraction database.

### Story Q&A

Q&A should be built only after corpus trust improves. A story agent should use
chapter-scoped tools such as:

```text
search_topics
get_object_timeline
get_claims
get_neighbors(direction)
get_source
```

Answers should cite the exact evidence rows inspected and support an explicit
“not established by Chapter N” outcome. Tests must ensure that refusals,
retrieval counts, ranking, or latency do not reveal that an answer exists in a
future chapter. External wiki data must never be answer-time evidence.

Unlike the current reader surfaces, Q&A introduces online inference for every
uncached user request. Its launch plan needs a separate per-answer budget,
latency and availability target, rate limits, abuse controls, prompt-injection
tests, boundary-scoped cache isolation, provider-outage behavior, and a hard
spend ceiling. Q&A quality and operations are feature-specific launch gates;
they are not prerequisites for publishing the core encyclopedia without Q&A.

### Reader suggestions and corrections

A public AI-generated corpus needs a first-class way for readers to report a
problem or suggest an update. The submission must be attached to the reader's
exact `(book, chapter, buildVersion)` and, when possible, stable object, claim,
designation, or directed-edge IDs. Supported report classes should include:

- wrong or missing name/identity;
- duplicate or split topic;
- missing, wrong, or reversed connection;
- unsupported, missing, or outdated claim;
- article wording or usefulness;
- spoiler exposure; and
- image/source-attribution problems.

Reader input is never corpus or source authority and never edits a page
directly. It enters a private, rate-limited moderation queue with deduplication,
abuse controls, privacy limits, and explicit states such as `submitted`,
`triaged`, `needs_evidence`, `accepted`, `rejected`, and `released`. A report
may identify a diagnostic lead; a chapter-safe human or tool-bound review must
inspect the canonical source and existing ledger before accepting it.

An accepted correction appends the normal evidence-backed adjudication or
versioned identity-reconciliation event, rebuilds the affected dependency
closure, and records the report-to-correction audit link. It does not create a
second patch database or bypass provenance. Spoiler reports receive an urgent
private path, and future-chapter text entered by a reporter must never leak
into an earlier reader boundary, search index, public status page, or model
context used for that boundary.

V2 should expose a privacy-preserving status/receipt to the reporter and
measure duplicate rate, triage time, acceptance rate, fix latency, semantic
regressions, and moderation/model cost. Public voting or automatic promotion
is out of scope until the review and abuse model is proven.

## Importance and the external wiki

Importance-aware discovery is a publishability feature, not merely polish. It
reduces reader noise and can allocate expensive review and prose to the topics
that deserve it.

Two signals must remain separate, and their authority depends on product mode:

1. **`current_story_importance`** is derived only from evidence visible through
   Chapter N. It may affect reader-visible ranking.
2. **`external_coverage_prior`** is future-aware private metadata. The
   [Lord of Mysteries Wiki](https://lordofthemysteries.fandom.com/wiki/Lord_of_Mysteries_Wiki)
   can identify subjects and taxonomy areas that may deserve investigation.

The wiki is community-maintained, spoiler-heavy, and not official source
evidence. Its presence signal cannot directly boost strict spoiler-safe reader
ranking: doing so reveals that an apparently minor early subject matters later
even if no future fact is shown.

Wiki categories can be treated as taxonomy proposals after:

- separating Book One from sequel, adaptation, maintenance, cleanup, and
  conjectural categories;
- measuring page-to-object mapping error;
- independently supporting every reader-visible membership from the novel;
- attaching a first-visible chapter;
- reviewing terms, attribution, and data-use obligations.

The operating policies are:

- **Strict spoiler-safe mode:** wiki data may select offline evaluation cases
  and human audit samples. It cannot change extraction, identity, review,
  editorial generation, categories, or ranking for the reader build.
- **Explicit future-aware mode:** wiki data may allocate extraction/review
  effort or influence series-importance ranking, but the product must disclose
  that prominence itself can reveal later relevance.

Strict mode needs a counterfactual test: removing all later chapters and wiki
metadata must leave the compiled Chapter N reader snapshot unchanged.

A practical chapter-local ranking stage can combine graph and source-derived
features with a tool-bound semantic reviewer. Pairwise human judgments of
“which subject matters more to a reader at Chapter N?” should evaluate it.
Importance should be tiered, not treated as a brittle admission threshold:

- core;
- major;
- supporting;
- contextual;
- incidental.

Safe incidental objects may exist and be searched without dominating
discovery or editorial spend.

## Why cost is likely to increase as chapters progress

Later chapters are not generally longer. Parsing all 1,430 source chapters
found an overall mean near 11.2K characters; Chapters 2–5 were unusually long
at roughly 12.6K–15.0K. Most later 100-chapter bands were near
10.9K–11.6K. The scaling concern is accumulated semantic state, not increasing
raw chapter length.

Let:

- `R_n` be the number of referents in Chapter n;
- `C_n` be the number of claim/edge review components;
- `U_n` be the number of existing topics dirtied by Chapter n;
- `H_e(n)` be the cumulative visible history of entity e at Chapter n;
- `T_n` be the number of tool turns in chapter-level review.

The current architecture contains several growth mechanisms.

### 1. Current-chapter candidate exposure

Every later referent receives every distinct earlier current-chapter object.
The candidate material copied within one chapter trends like:

```text
1 + 2 + ... + R_n = O(R_n²)
```

Measured resolver input grew from 576K at 52 Chapter 2 referents to 1.060M at
73 Chapter 4 referents. Mean input per resolver request rose by about 34%, from
10.7K to 14.3K. In Chapter 4, individual resolver requests ranged from roughly
3.2K to 26.3K tokens as the registry accumulated.

This cost depends on referent density, so it will not rise monotonically with
chapter number. It is nevertheless a confirmed scaling defect for dense
chapters.

### 2. Accumulated identity-review transcripts

The whole-chapter manifest is linear in referents, but a multi-turn agent call
re-sends accumulated assistant and tool history. Its paid transmission can
approach:

```text
O(T_n × manifest_size)
```

With `P` similarly sized pages and one tool round per page, aggregate
transmission can be `O(P² × page_size)`. Chapter 4 identity review consumed
938K input across 17 requests, with one request reaching roughly 81K tokens.
More revisions make the tail much worse.

### 3. Growing prior ambiguity

Prior-corpus retrieval is bounded to a small candidate set, but the corpus from
which it must find those candidates grows. More aliases, personas, titles,
factions, callbacks, claims, and graph neighbors make a fixed top-k result
harder to discriminate. More context may be needed to make the same decision,
and top-k recall may decline.

### 4. Graph density and component count

Current component review is approximately proportional to `C_n`, with every
relationship reviewed separately. As scenes contain more established subjects
and the graph becomes denser, the same source and endpoint context is repeatedly
retrieved for neighboring edges.

### 5. Recurring-entity editorial history

An updated subject receives cumulative claims and designation history. For a
recurring protagonist:

```text
editorial input over the book ≈ Σ H_e(n)
```

If history grows on most appearances, repeated full-history regeneration trends
toward quadratic work in that entity's number of appearances.

As the graph grows, one chapter can also dirty more existing endpoints, so
`U_n` may increase even when chapter length does not.

### 6. Retry amplification

A whole retry repays the complete current prompt and tool history. Failures
after more turns or with larger prompts are therefore more expensive. Chapter
5 spent about `$0.211` without publishing a chapter; roughly 91% of that
partial cost was entity resolution.

### 7. Cache invalidation

Prompt, schema, model, request, and broad code fingerprints can invalidate
semantic artifacts. A small implementation change late in the book can force a
large cold replay. Raw provider artifacts should be keyed separately from
trusted validation and reader projection so a validation-code change does not
automatically regenerate unchanged semantic requests.

### 8. New feature multiplication

If importance, categories, pathway pages, Q&A, and article connections each
receive independent extraction calls, each feature multiplies the same corpus
cost. They must be projections over shared state.

The correct forecast is therefore not “every later chapter costs more.” Story
complexity varies. The hypothesis is that the mean, variance, and retry tail
will worsen with accumulated state unless these mechanisms change.

### Cost target

The acceptable budget is a product decision that has not been made. For scale:

- a `$50` full-book inference budget permits about `$0.035` per chapter;
- a `$100` budget permits about `$0.070` per chapter;
- the completed-run mean was `$0.458` per chapter.

Reaching a `$50–$100` budget would require roughly a 7–13× reduction before
allowing for failed work. This is a proposed decision range, not an agreed
requirement.

The project also needs a latency target. At the measured serial rate, even the
optimistic projection is hundreds of model-hours.

## Model limits and routing

Some remaining errors will always be “the model made the wrong semantic
decision.” Architecture cannot eliminate that. It can make those errors
observable, local, challengeable, and repairable.

Relevant limitations observed or expected here:

- a model can satisfy JSON shape while inventing an invalid opaque reference;
- namespace-heavy handles invite copying and binding errors;
- long mutable transcripts encourage state drift and self-approval;
- an agent that authored a partition is not an independent validator of it;
- optional retrieval tools may go unused even when their evidence would help;
- more context can dilute attention instead of improving the decision;
- low reasoning improves price and latency but may reduce ambiguity handling;
- local models may be fast enough for extraction yet less reliable at tool
  discipline, long-horizon identity, and nuanced editorial review;
- deterministic temperature does not make a semantic workflow reliably
  self-correcting.

V2 should benchmark models by role:

- `gemma4:26b-mlx` (the configured 27B-class local model) for bounded,
  high-throughput proposal work;
- Luna-low for tool-bound ambiguous components if it beats Gemma on audited
  quality per dollar;
- a stronger adjudicator only for disagreement, high-impact identity changes,
  or sampled quality control.

Routine constrained extraction may not need reasoning at all. Global
`reasoning=low` currently applies even to simple calls; V2 needs a recorded
per-operation model and reasoning policy with no silent fallback.

Every benchmark should report:

- semantic precision and recall;
- false identity merge/split rate;
- edge endpoint and direction accuracy;
- tool use and invalid-handle rate;
- tokens, actual provider cost, latency, and retries;
- disagreement with human adjudication.

The current ledger records aggregate provider-reported `prompt_tokens` and
`completion_tokens` but not their billing-dimension split. It should also
record request IDs, provider-reported cost, cache read/write tokens, reasoning
tokens, visible output, and actual model route. An earlier high-reasoning
Gateway export showed that cache writes and reasoning tokens can dominate
while the ordinary input/output view looks small. Nominal token math is not
sufficient invoice reconciliation.

## Missing features: blockers versus differentiators

| Direction | Publishability role | Dependency |
|---|---|---|
| Importance-aware discovery | Blocker: current product amplifies noise; also a cost-control mechanism | Shared ledger and chapter-safe ranking evaluation |
| Reader feedback/correction workflow | Blocker for a public AI-generated corpus | Stable reader IDs, chapter/build capture, versioned reconciliation, private moderation, and abuse/privacy controls |
| Wiki-backed coverage prior and taxonomy | Useful private research/input feature | Mapping, spoiler, category, terms, and counterfactual evaluation |
| Pathway/sequence pages | Best first V2 differentiator and architecture test | Directional shared snapshot |
| Story Q&A agent | High-value differentiator, unsafe before corpus trust | Citation tools, spoiler-negative tests, prompt-injection controls |
| Tighter LOTM visual integration | Differentiator | Chapter-gated symbolism and asset-rights review |
| Image chapter attribution without generated captions | Low-risk existing enhancement | Shared evidence metadata |

Importance is the feature that should move earliest because it improves both
the reader experience and compute allocation. Q&A, custom pathway interactions,
and theme work should not precede the trust substrate they would expose.

## Non-model publishability blockers

Semantic quality is necessary but not sufficient.

### Security and privacy

The maintenance stream route currently tails raw ingestion logs, while
middleware supplies crawler directives rather than authentication. Failure
traces can contain source excerpts and complete model tool arguments/results.
Before any public deployment, maintenance and audit routes must be local-only,
admin-authenticated, or compile-time disabled.

Remote model processing also sends source excerpts and accumulated tool history
through the Gateway and upstream provider. Data retention, access, secrets,
logging, and provider terms need an explicit review.

### Operations

Production needs:

- resumable worker orchestration;
- database backup and restore tests;
- migration rollout and rollback;
- model/provider outage behavior;
- cost ceilings and runaway protection;
- useful provider-neutral error diagnostics;
- incident observability without exposing source text;
- spoiler-safe browser/CDN caching when a reader decreases progress.

### Rights and attribution

Before publication, obtain an explicit review of the intended use of novel
text excerpts, EPUB images, names/branding assets, and wiki-derived data. This
report does not make a legal conclusion; source attribution alone is not a
technical substitute for a release review.

### Indexing

There is a present public-readiness contradiction: the README labels the
project experimental and not production-ready, while the application supplies
public indexing defaults, robots/sitemap routes, canonical/social metadata, and
a support page describing donations toward a “high-quality” full-novel run.
Crawler exposure, sitemaps, social promotion, donations framed around quality,
and public corpus-quality claims should remain disabled or clearly experimental
until the release gates below pass.

### Accessibility, responsiveness, and performance

A graph-heavy reading product needs non-model release gates:

- keyboard and screen-reader access to every graph relationship through an
  equivalent structured list;
- correct focus order, visible focus, landmarks, names, and status messages;
- reduced-motion behavior, sufficient contrast, and non-color-only direction
  cues;
- mobile layouts for search, topic pages, progress controls, connections, and
  pathway views;
- browser coverage for progress changes and deep links;
- measured budgets for page/search latency, bundle size, graph interaction,
  and memory at representative corpus sizes.

Phase 2 should establish numeric performance budgets and test environments.
Core accessibility should target WCAG 2.2 AA; any exception needs a documented
equivalent experience.

## Research program

### Phase 0 — make current evidence replayable

Deliverables:

- a frozen corpus of stored Chapter 1–5 requests, responses, tool traces, and
  typed reader projections;
- human annotations for the known Klein/Zhou, Benson/brother, Tingen,
  Roselle/Emperor Caesar, directional-edge, noisy-topic, and weak-article cases;
- a replay harness that can run new controllers and validators without paying
  for unchanged extraction;
- exact per-operation cost and latency accounting.

Stop condition: no further scale run until a candidate design can be compared
against V1 on the same evidence.

### Phase 1 — repair the model/controller boundary

Experiments:

1. Luna identity replay: dynamic handle enums and one error-specific
   in-context repair versus the current open string and whole retry.
2. Ollama extraction replay: compound entity-plus-gap output versus separated
   bounded outputs, crossed with generic versus error-specific repair.
3. One unambiguous handle namespace versus the current `candidate:*` and
   `current:*` split.
4. Provider-neutral failure taxonomy and private raw invalid-response
   retention.
5. Fault injection for invalid handle, invalid enum, missing exact-set member,
   unavailable tool, truncated output,
   empty response, transport failure, and interrupted worker.

Success means both terminal packets replay without weakening membership,
closed-set, or evidence invariants, and each fault follows its intended repair,
retry, quarantine, or stop path. The experiment must distinguish provider
constraint failure from controller-repair failure rather than classifying both
as generic schema invalidity.

### Phase 2 — build the evaluation set

Select annotated slices across:

- early vague-to-name introductions;
- aliases and ordinary shortened names;
- occurrence-ranked headings, crossover stability, and explicit
  Klein/Zhou/Roselle expected boundaries;
- personas and delayed identity revelations;
- relationship-dense scenes;
- pathway and organization hierarchy;
- middle- and late-book callbacks;
- misleadingly similar names;
- low-importance objects and one-scene characters.

Score independently:

- entity identity precision and recall;
- designation hierarchy and reveal timing;
- canonical-heading accuracy and stability from resolved occurrences;
- important-mention coverage;
- claim support and ownership;
- edge recall, endpoint precision, and direction;
- cross-surface parity;
- article usefulness and grounding;
- chapter-local importance ranking;
- spoiler leakage.

The release set must include early, middle, late, and reveal-heavy chapters.

### Phase 3 — run architecture ablations

Use identical stored source packets to compare:

1. current per-referent semantic draft plus global semantic review;
2. deterministic/retrieval draft plus one semantic reviewer;
3. source-local mention clustering plus focused ambiguous-component review;
4. local-model proposals with remote escalation only for ambiguity;
5. per-edge review versus connected-component batches of 4 and 8;
6. cumulative article regeneration versus prior-summary plus claim delta;
7. per-sentence verification versus one tool-bound whole-article review.

Measure quality, cost, latency, transcript size, invalid actions, reviewer
corrections, and human disagreement. Do not choose the simpler architecture
unless it preserves the high-value safety properties.

### Phase 4 — measure real scaling

Sample cold boundaries near Chapters 50, 100, 250, 500, 800, 1,100, and
1,400. A realistic Chapter N sample requires prior state: first build or restore
a validated prefix checkpoint through `N-1`, invalidate only Chapter N semantic
artifacts, and then measure the cold chapter against that fixed checkpoint.
Also create synthetic chapters at 25, 50, 75, 100, and 150 referents.

Investigate:

- candidate recall at 1, 4, and 8 as the corpus grows;
- prompt and transcript growth by stage;
- graph-conditioned retrieval versus name/embedding retrieval;
- article invalidation fan-out;
- component batch size;
- cache invalidation fan-out;
- cold versus warm provider billing;
- database/vector retrieval plans at increasing corpus size;
- graph projection beyond 1,500 edges.

Fit a causal cost model from referents, candidates, turns, components, dirty
articles, cumulative history, and retries. Do not fit cost to chapter number
alone.

### Phase 5 — prototype the shared ledger and reader snapshot

Implement the smallest vertical slice:

1. source-local staged objects and designations;
2. one durable resolved-designation-occurrence record and an auditable heading
   selection that cannot change the object's stable identity;
3. identity reconciliation for one ambiguous component;
4. one accepted claim and one directed edge;
5. atomic publication;
6. the same boundary-scoped edge group and provenance shown on both entity
   pages and the graph;
7. a ledger-backed article fallback;
8. a read-only audit explaining every projection decision, including heading
   candidate counts and tie-break reasons.

Run it first on individual known cases, then the annotated chapter slices, then
a cold 10-chapter run.

### Phase 6 — importance and feature surfaces

Collect pairwise human importance judgments at historical chapter boundaries.
Compare:

- source recurrence and narrative emphasis;
- graph features;
- tool-bound semantic ranking;
- combinations of those chapter-visible signals.

Separately measure whether the private wiki prior improves offline audit
sampling and taxonomy research. It must not affect a strict reader build.
Only an explicitly future-aware branch may test it as a compilation/ranking
signal, with the relevance-spoiler disclosure and counterfactual comparison.
Prototype the private reader-correction queue against the same stable IDs and
reconciliation ledger before public feedback is enabled. Then build pathway
pages, followed by Q&A, followed by richer theme integration.

## Provisional publishability gates

These are proposed gates for discussion, not claims that V1 already meets
them. Phase 2 must turn every qualitative gate into a numeric threshold,
sample size, confidence interval, and named evaluation set before any release
decision. Candidate starting points below are research targets, not yet
validated product requirements.

### Semantic

- zero observed critical false identity merges in the predefined release set,
  plus an agreed upper confidence bound on their unseen rate;
- zero observed future-information or future-relevance leaks in strict mode,
  plus adversarial coverage and an agreed upper confidence bound;
- 100% deterministic evidence-ID/quote validity for every published claim;
- a candidate target of at least 99% human-scored edge endpoint and direction
  precision, with the final threshold and confidence interval set in Phase 2;
- a candidate target of at least 95% recall for pre-labeled important names,
  aliases, relationships, pathways, and chapter changes;
- all accepted identity changes reproducible from stored evidence and tools.

### Reader quality

- top discovery results meet a Phase 2 human-ranking threshold at every tested
  boundary;
- 100% of labeled chapter-visible aliases route to the correct visible object;
- labeled canonical headings match the chosen formal-name/common-name policy
  at every evaluated boundary without changing stable object IDs or routes;
- high-importance topics meet a Phase 2 human article-usefulness threshold;
- lower-importance topics have a correct evidence-ledger fallback;
- whenever a connection is surfaced, every implemented surface resolves it to
  the same boundary-scoped edge group, endpoint order, predicate, chapter, and
  provenance. Inverse labels may differ by endpoint view.

### Reliability

- cold 10-, 30-, and 100-chapter gates complete without an unclassified or
  model-contract terminal failure;
- interruption and restart do not duplicate, skip, or partially publish a
  chapter;
- retry behavior passes fault injection at every model boundary;
- provider/model/prompt/schema changes pass the same regression set;
- a full run or statistically defensible staged release fits an
  owner-approved cost and latency budget.

### Spoiler safety

Adversarial tests cover:

- direct entity URLs;
- search aliases and snippets;
- ranking and category membership;
- graph expansion and direction labels;
- images and visual symbols;
- progress decreases and browser/CDN caches;
- Q&A answers, refusals, and retrieval behavior;
- wiki metadata removal.

### Production

- maintenance and audit surfaces are not publicly accessible;
- secrets, source excerpts, and tool traces cannot leak through logs or errors;
- backup, restore, migration, rollback, abuse, and outage procedures are
  tested;
- reader suggestions are chapter/build-scoped, privately moderated,
  provenance-preserving, and unable to mutate or leak into the corpus before
  acceptance;
- rights, attribution, provider-data, privacy, and retention reviews are
  complete;
- WCAG 2.2 AA checks, keyboard/screen-reader equivalence, responsive browser
  coverage, and the Phase 2 performance budgets pass;
- crawling and public promotion are enabled only after these gates.

## What an AI research/engineering agent should do next

In order:

1. Build the replay/evaluation harness from existing stored artifacts and
   reconstruct the missing Ollama Chapter 4 packet if possible. Persist raw
   invalid responses privately in future runs.
2. Repair the isolated reader/security P0s: presentation-time prose rewriting,
   maintenance-stream access, and the blind spoiler-boundary audit.
3. Run the Luna exact-handle and Ollama compound-output/error-feedback
   experiments with fault injection before choosing a retry-policy change.
4. Repair the confirmed shared-surface and lifecycle defects: editorial style
   gates, article/graph connection parity, status masking, and name-keyed
   homonym projection. Preserve evidence, spoiler, identity, and publication
   invariants.
5. Add provider-grade token, cache, reasoning, request-ID, route, and actual-cost
   accounting.
6. Create the human-labeled identity/edge/article/importance cases.
7. Run the identity and connected-component ablations before writing a shared
   workspace.
8. Measure cold later-chapter and synthetic-density scaling.
9. Implement one staged-ledger vertical slice only if the ablation supports it.
10. Define and test the shared reader snapshot across topic pages and graph.
11. Build and benchmark the resolved-designation-occurrence projection without
   coupling heading changes to stable object identity or prose regeneration.
12. Prototype the private reader correction/moderation workflow and accepted
    correction audit trail.
13. Prototype chapter-safe importance ranking and evaluate private wiki-based
    offline audit sampling.
14. Run cold 10-, 30-, and 100-chapter gates.
15. Only then build pathway pages, story Q&A, and deeper visual theming.

The agent should be rewarded for reducing uncertainty, not for producing the
largest diff. Every architectural change should name the hypothesis it tests,
the stored cases it must improve, the invariant it preserves, and the rollback
point.

## Evidence and reproduction map

| Item | Value / status |
|---|---|
| V1 commit inspected | `b689925e57dc` |
| Luna run command | `complete --to 5`, starting from the existing Chapter 1 boundary |
| Luna interval | `2026-07-31T02:01:32.434Z` to `2026-07-31T03:00:13.960Z` |
| Luna archive | `.data/run-archives/luna-20260731T030013Z-reader4/`; evidence-only because the database dump was misdirected and removed |
| Luna log SHA-256 at report time | `c0c9e6f625baf544f48c1dc731f7086bc42cc231d130a46cbf99094ea4622349`; preserved inside the archive's data-artifact tar |
| Luna chat model | `openai/gpt-5.6-luna`, configured at low reasoning |
| Ollama follow-up command | `complete --to 50`, starting cold from Chapter 1 |
| Ollama interval | `2026-07-31T04:22:46.348Z` to `2026-07-31T07:10:53.993Z` |
| Ollama chat model | local `gemma4:26b-mlx` |
| Ollama usage | 846 calls, 3.452M input tokens, 189,413 output tokens, and 7.675M ms summed model time |
| Ollama evidence | `.data/run-archives/ollama-20260731T132820Z-reader3/`; `application.dump` clean-restored and passed `audit:db -- --chapter 3 --details`; the terminal `ingest.log` is preserved there |
| Embeddings in both runs | local `qwen3-embedding:8b` |
| Independent review | [`v2-plan/fable-review/README.md`](./fable-review/README.md), with frozen findings, history classification, and measured appendices |
| Rejected-candidate definition | terminal component-review decision was not accepted; observed `63/176`, `68/175`, and `65/223` in Chapters 2–4 |
| Chapter 4 typed audits | executed against the local database during this review; outputs were not committed as a frozen artifact |
| Source-length statistics | produced by an ad hoc read-only EPUB parse during review; the script is not yet part of the replay harness |

The final two rows are reproducibility gaps, not hidden certainty. Phase 0
should persist the exact audit JSON, database/build identifier, command line,
and the source-length script before those observations are used as a release
baseline. The run log also does not serialize reasoning effort, so future runs
must record it rather than relying on launch configuration.

The principal local evidence for this report is:

- the two run-archive manifests and verified artifacts for the Luna and Ollama
  timelines, stage counts, token ledgers, retries, and terminal failures;
- the preserved Ollama `ingest.log` for the Chapter 4 schema paths, repair
  chronology, seeds, and per-call token/latency records;
- `v2-plan/fable-review/` for the independent current-state review, adversarial
  checks, and history classifications;
- `pnpm audit:usage` and `scripts/model-usage.mjs` for nominal usage
  aggregation;
- `pnpm audit:resolutions -- --chapter N --suspects --tools` for referent
  packets, candidate sets, decisions, and complete tool traces;
- `pnpm audit:db -- --chapter N --entity <slug> --details` for reader objects,
  designations, accepted identity changes, and connection projection;
- `pnpm audit:coverage`, `pnpm audit:topics`, `pnpm audit:articles`,
  `pnpm audit:canaries`, and `pnpm audit:search` for the Chapter 1–4 quality
  observations;
- `packages/ingest/src/pipeline/identity-resolution.ts` for candidate
  disclosure, response schema, and membership validation;
- `packages/ingest/src/pipeline/component-review.ts` for per-component review;
- `packages/ingest/src/pipeline/snapshots.ts` for cumulative article inputs and
  editorial fan-out;
- `packages/db/src/reader/repository.ts` for names, connection projection, and
  presentation-time identity rewriting;
- `src/pages/index.astro` for all-topic discovery;
- `src/pages/api/maintenance/stream.ts` and middleware for the maintenance-log
  exposure finding.

The Luna cost figures are reproducible from its archived log and Gateway
export; the current local log instead records the separate Ollama run. Neither
is an invoice. A production accounting study must preserve Gateway request IDs
and provider billing dimensions as well as local wall-clock and energy costs.

## Open investigations

- Why did Luna prefer global-looking out-of-set handles? The visible schema
  defect explains why this was fatal, not why the model chose that pattern.
- Can the exact Ollama Chapter 4 window-3 packet be reconstructed, and does
  error-specific repair or packet separation eliminate its invalid enum and
  exact-set output without reducing semantic recall?
- How reliably does each supported provider enforce the JSON Schema it was
  shown, and when is a tool/grammar transport needed instead of another
  generative repair?
- How often does whole-chapter review change per-referent identity decisions,
  and how often are those changes correct?
- Why are roughly one-third of candidate decisions rejected during component
  review?
- What is the false-negative rate among components that current diagnostics do
  not flag?
- How accurately do `gemma4:26b-mlx` and Luna-low resolve vague-to-name,
  persona, and graph-conditioned identity cases?
- Does graph-conditioned retrieval improve candidate recall without promoting
  generic hubs?
- How complete and directionally accurate is the graph against human labels?
- What is the true editorial invalidation fan-out for recurring entities later
  in the story?
- Which cache fingerprints cause unnecessary semantic regeneration?
- Does the historian's active-claim vector query retain its index plan at full
  corpus size?
- How do Gateway cache reads, cache writes, reasoning tokens, and routed model
  pricing reconcile with local accounting?
- What is the acceptable full-run dollar and wall-time budget?
- What proportion of safe long-tail topics should be searchable, indexed, or
  editorialized?
- What are the wiki page-to-object mapping error and category cleanup rates?
- Does any use of the wiki prior leak future relevance under counterfactual
  testing?
- Which symbols and assets are chapter-safe, and what are their publication
  rights?
- How should reader-reported corrections be reviewed without becoming corpus
  authority?
- Does “canonical heading” mean the most frequent primary name or the most
  familiar name/alias surface, and what are the expected Klein/Zhou and
  Roselle boundaries under that definition?
- What resolved-mention representation can produce auditable occurrence counts
  without making reader queries scan the cumulative novel?
- What feedback authentication, privacy, abuse, deduplication, service-level,
  and reporter-status policy is appropriate before suggestions are public?
- How do browser and CDN caches behave when a reader lowers their chapter
  boundary?
- Are raw maintenance logs or model traces reachable in any production build?

## Explicit anti-goals

V2 should not:

- add another heuristic auto-merge rule for a named failure;
- use edit distance, capitalization, graph proximity, or wiki identity as
  semantic authority;
- replace one enormous global prompt with a still larger one;
- let the model invent database IDs or opaque references;
- relax provenance, chapter-boundary, direction, or referential-integrity
  checks to make a run finish;
- make editorial style a corpus-availability invariant;
- build separate extraction pipelines for graph, articles, pathways, ranking,
  and Q&A;
- expose future-aware importance in strict spoiler-safe mode;
- treat a warm cached run as the cost of processing unseen chapters;
- launch another long paid run before replay and stage-level evaluation can
  falsify the proposed changes.

## Documentation policy for V2

This folder is the single research plan for V2. The existing
`docs/development-principles.md`, `docs/architecture.md`,
`docs/pipeline.md`, and `docs/decisions.md` continue to govern V1 until an
experiment changes a decision. `docs/pipeline.md` remains the sole executable
state/ownership/retry/publication map.

When a V2 decision is accepted:

1. update `docs/pipeline.md` in the same change whenever state, ownership,
   retries, or publication flow changes;
2. update `docs/architecture.md`, `docs/development-principles.md`, and
   `docs/decisions.md` only for the responsibilities they own;
3. reduce `docs/roadmap.md` to a short pointer or remove its duplicated
   importance, Q&A, theme, and pathway prose;
4. record the measured evidence and decision here;
5. delete or replace superseded prose instead of maintaining parallel
   explanations;
6. keep rejected hypotheses in a short decision table, not another narrative
   document.

The goal is fewer sources of truth, not a larger documentation tree.
