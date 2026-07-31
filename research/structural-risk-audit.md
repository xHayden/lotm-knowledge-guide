# Structural risk audit of the current corpus compiler

Audit date: 2026-07-26  
Scope: spoiler-neutral architecture and observed pipeline behavior.

> **Status after ADR-064/065:** The observed stage-contract failures remain
> useful evidence. The “repairs before Chapter 30” section is historical and no
> longer defines execution order. Do not implement a complete planner,
> verifier, coverage system, or scheduler before the minimum single-worker
> pipeline finishes Chapter 1–30 and exposes aggregate failures.

## Why this audit exists

The Chapter 1 smoke test produced a rich, validated claim set for an important
subject but a weak article lead that selected transient physical details over
available background, location, family, and education. More prompt emphasis did
not prevent the failure.

That is evidence of a stage-contract problem: the same model call currently
selects content and realizes prose, while the verifier checks factual support
against only the selected claims. A summary can therefore be grounded yet
unhelpful. Similar local patches elsewhere may be hiding missing compiler
artifacts.

## Research-backed principles

Entity-centric summarization research treats content selection as its own task.
SENECA uses an entity-aware content-selection stage before abstraction
([Sharma et al., EMNLP 2019](https://aclanthology.org/D19-1323/)), while later
entity-centric work explicitly recasts the problem as sentence selection
([Hofmann-Coyle et al., AACL 2022](https://aclanthology.org/2022.aacl-short.40/)).
GUMsley reports that zero-shot LLM summarizers perform poorly at capturing
salient entities and that supplying salient entities improves summaries
([Lin and Zeldes, EACL 2024](https://aclanthology.org/2024.eacl-long.158/)).

The broader extraction research points in the same direction:

- EDC separates extraction, schema definition, and canonicalization
  ([EMNLP 2024](https://aclanthology.org/2024.emnlp-main.548/)).
- KGGen extracts entities before relations and reconciles later
  ([NeurIPS 2025](https://arxiv.org/abs/2502.09956)).
- GraphRAG evaluates comprehensiveness separately from correctness and exposes
  bounded gleaning rather than assuming one pass is complete
  ([methods](https://microsoft.github.io/graphrag/index/methods/),
  [configuration](https://microsoft.github.io/graphrag/config/yaml/)).

The system should therefore expose intermediate decisions as typed, inspectable
artifacts instead of asking one fluent response to perform several jobs.

## Risk register

| Area | Current contract | Structural risk | Direction |
|---|---|---|---|
| Source coverage | Two entity passes plus claim passes | More output is mistaken for measured recall | Durable work/mention ledger; gap-directed gleaning |
| Work durability | Coverage rows persist after successful extraction | An interrupted phase has no terminal work item | Create/update work rows around each call |
| Mention scaffold | Capitalized-span heuristic | Misses lower-case terms and produces dialogue noise | Treat as one candidate generator; add repeated-term and labeled recall evaluation |
| Entity registry | Temporary refs are discovered per source window | Earlier evidence cannot use a later-window entity | Inventory the full chapter, freeze registry, then extract claims |
| Entity resolution | Exact names plus pre-publication shortened-person coreference and later pair adjudication | Canonicalization and identity can be conflated; false merge cost is high | Evidence edges form components; policy only names an existing component |
| Predicates/types | Open predicates plus a small controlled detail enum | Drift and near-duplicate relations accumulate | Post-hoc schema compilation and versioned mappings |
| Semantic validation | Evidence-only support verdict | High precision can coexist with low recall and rubber-stamping | Calibrated labeled set; report precision, recall, abstention, and verdict distribution |
| Article generation | One call selects facts and writes prose | Grounded but low-salience leads; positional/importance bias | Typed content plan, then realization |
| Article verification | Atomic lead sentences plus deterministic updates | Whole-lead verdicts hide which proposition failed; a second judge can oscillate between equally valid rankings | Verify each sentence only against its own citations; never retry a cached verdict |
| Article shape policy | Publication, exact fallback, and corpus audit assemble overlapping gates independently | One path can accept prose another rejects; changing a threshold can invalidate immutable snapshots only at audit time | One pure typed shape verdict shared by all three paths; keep provenance/core checks path-specific |
| Importance | Narrative `critical/notable/context` feeds lead ordering | Dramatic events outrank stable encyclopedia identity | Separate narrative importance from editorial salience |
| Search/graph | Derived from published rows | Bad identity or projections propagate widely | Dependency-complete rebuilds and prefix audits |
| Spoiler safety | Chapter stamps and prefix filtering | Global reconciliation could leak later equivalence | Private hypotheses; dependency-max visibility; paired-prefix noninterference |
| Caching | Content-addressed model and compiler inputs | Broad code fingerprints cause needless work; hashing only the caller misses changes in imported policy | Cache raw, parsed, validated, and published artifacts separately; automatically hash transitive policy modules used by a projection |
| Operations | Resumable chapter worker | Process exit can be confused with completion | Manifest terminal-state audit and release report |
| Projection traversal | Chapter N invokes a Chapter 1…N snapshot backfill; repair repeats it per topic | Quadratic prefix scans and deterministic replay mistaken for progress | One-boundary append; explicit historical range; one batched targeted traversal |

### Entity discovery and reader-topic admission are currently conflated

The Chapter 1–3 audit exposes a bidirectional failure that cannot be repaired
by making one entity prompt more permissive:

- a source-explicit named document can disappear when both stochastic entity
  passes omit it; and
- an ordinary lower-case scene noun can become a searchable article because
  any accepted non-person designation currently passes the trusted
  `isLookupWorthyEntityDesignation` gate.

`Quintessential Divination and Arcane Arts of the Qin and Han Dynasty` is the
positive example. Its source grammar is unusually strong: the exact
designation occurs in `a thread-bound book titled ‘…’`. Trusted code can
recognize that as a *document candidate* without inventing either the name or
kind, yet the current deterministic mention scaffold splits the long title
into shorter capitalized spans and gives neither span entity-recovery
authority. The two model inventory passes therefore remain the only entity
recall mechanism. The executable corpus canary proves this title after
publication, but it does not make the class complete.

`cathedral` is the negative example. It is admitted as a `place` from one
transient bell observation even though the source supplies no name,
distinguishing identity, or persistent role. The current trusted designation
gate rejects lower-case anonymous *person* roles but returns true for every
non-person kind. This is not the inverse of the document miss; both come from
one missing boundary.

The sustainable boundary is:

1. **referent discovery** records exact, source-located candidates and their
   claims, including high-precision grammar-derived candidates such as
   `book titled ‘X’`;
2. **identity resolution** decides whether a candidate is new, prior, or
   ambiguous without using reader usefulness as identity evidence; and
3. **reader-topic admission** decides whether the chapter-safe referent has
   enough designation and durable context to support an encyclopedia page.

This separation is consistent with current extraction and salience research.
Two-stage few-shot NER has reported gains from separating candidate-span
detection from entity-type classification
([Shao et al., CCL 2024](https://aclanthology.org/2024.ccl-1.30/)).
That is not itself a reader-admission policy, but it argues against asking one
free-form generation to discover boundaries, assign ontology, and decide
usefulness simultaneously. For the last decision, GUM-SAGE treats entity
salience as graded rather than equivalent to mention detection and reports
that its human-summary-derived measure outperforms tested LLM approaches
([Lin and Zeldes, ACL Findings 2025](https://aclanthology.org/2025.findings-acl.24/)).
The practical implication here is to retain discovery recall while evaluating
article-worthiness as a separately labeled projection.

Named documents and explicitly designated terms should not depend solely on
open-ended model recall. Conversely, an entity row or a model-assigned kind
must not automatically authorize a search result. A private referent may
accumulate evidence until it becomes article-worthy, and its earlier claims
remain available to compile the first safe article at the later admission
boundary.

Do not implement this as a corpus noun blacklist or a universal capitalization
rule. The Chapter 30 evaluation should label:

- explicit designation cue and source span;
- proper name versus descriptive designation;
- durable/persistent versus transient referent;
- direct claims, distinct known chapters, and graph degree;
- whether an encyclopedia page is useful at its first eligible boundary; and
- whether rejection would orphan useful facts that belong on another topic.

All measurements are made at the candidate or topic's own chapter-safe
boundary. A name discovered later is not evidence that the earlier candidate
was recovered, and later context cannot retroactively make a hollow first
article useful.

The first trusted recovery parser is intentionally narrow and typed. A mapped
kind noun followed by `titled`, `called`, or `named` and an exact quoted span
can propose a source-backed candidate. The Chapter 4 sample added a second
measured high-precision form: a proper designation ending in a small mapped
polity/place/document kind suffix. Both still go through ordinary evidence,
semantic-topic, claim-use, identity, and publication gates. The mention ledger
requires an accepted entity or alias—not prose containing the same words—to
close either candidate. Broader quotation or capitalized-phrase heuristics
remain census signals until labeled precision supports promotion.

## Highest-leverage repairs before Chapter 30

### 1. Finish coverage as a real build manifest

The new ledger is a foundation, not completion. It must eventually record
running and failed work as well as successful output, and the deterministic
scaffold must remain only one candidate generator. For the pilot, it is already
valuable if every expected protocol is present and recurring unresolved terms
are visible.

### 2. Separate article planning from prose realization

Create a typed editorial plan over the complete eligible claim set:

```text
claim index
stable-or-episodic editorial class
lead / chronology-only / redundant disposition
priority
```

The planner must account for eligible claims or explicit clusters, select a
small orientation set, and place identity/definition/role/location/background/
family/education/affiliation/ownership/use before transient state or isolated
events. A plan verifier compares the selection with **all** eligible claims.
Only then does the writer receive the selected claims. A grounding verifier
checks the prose only against those selected claims.

This separates two independent questions:

1. Did we choose the right facts?
2. Did we state the chosen facts faithfully?

Narrative importance remains useful for chronology and alerts, but it must not
be the primary encyclopedia-lead score.

The Chapter 1 implementation audit added four concrete constraints:

- expose only dense local claim indexes to the model and keep the source-index
  map in trusted code;
- treat bounded editorial selection as a multiple-valid-answer problem rather
  than asking a verifier to reproduce a single subjective optimum;
- replace rejected plan slots in place and cap verifier-guided refinement with
  cycle detection; and
- verify the cumulative lead independently from chapter updates.

These are not prompt tweaks. They remove positional ambiguity, verifier
oscillation, accidental lead reordering, and cross-artifact verdict
contamination from the stage contracts.

### 3. Calibrate validation rather than celebrating 100% acceptance

The pilot's perfect semantic acceptance rate is a diagnostic, not proof. Build
a small labeled fixture with supported, partially supported, compound,
misresolved, and epistemically overstated candidates. Report confusion and
abstention separately. Coverage recall is evaluated against labeled mentions
and facts, not inferred from accepted output count.

### 4. Defer corpus-wide merge authority

The 30-chapter pilot can produce pair candidates and audit duplicates, but it
should not make a full-corpus identity resolver authoritative before reversible
hypotheses and paired-boundary tests exist. Exact chapter-supported identity
edges remain the safe publication mechanism.

### 5. Make projection work proportional to changed boundaries

Normal sequential ingestion is incremental view maintenance: after publishing
Chapter N, only the Chapter-N change point is eligible to be compiled. It must
not call the historical Chapter 1…N rebuild path. Historical rebuild remains a
separate, explicit range operation for compiler or adjudication changes.

Likewise, a content-addressed failure is terminal for that exact input.
Repeating the same model, prompt, schema, evidence packet, and cache key is not
repair. Targeted rebuilds batch topic filters into one boundary traversal and
are useful only after compiler inputs have changed. This reduces both ordinary
append work and M-topic repair from repeated prefix scans to work proportional
to the requested change points.

### 6. Compile article-shape policy once

The prose predicates themselves are shared, but three callers currently
compose them differently:

- model-written snapshot publication;
- deterministic exact-fallback publication; and
- the as-of-boundary corpus audit.

This already produced temporal drift when a later page claim count changed the
audit verdict on an older snapshot. The remaining duplication can recreate the
same class: one path checks internal citation markers while another does not;
one checks episode-first shape while another omits it; minimum-length and
subject-name inputs are assembled separately.

Introduce one pure typed result:

```text
validateEditorialSummaryShape({
  text,
  subject,
  subjectKind,
  chapterBoundClaims,
  visibleNames,
  requiredContextNames
}) -> failure codes
```

Publication, fallback, and audit must call that function with the same
snapshot-bound inputs. Core-plan coverage, citation ownership, exact-fallback
reconstruction, and model grounding remain separate because they are
path-specific provenance checks. The shared function should not absorb those
responsibilities.

Do this as one refactor after the Chapter 30 sample, followed by a uniform
snapshot rebuild. Editing one branch during an active sequential run would
recreate the mixed-policy state the refactor is intended to prevent.

## Git checkpoints

Use local commits at coherent compiler boundaries:

1. coverage manifest and inventory-before-claims;
2. editorial planning/realization separation;
3. clean Chapter 1 gate;
4. Chapter 30 pilot plus audit report.

Each checkpoint requires typechecking, relevant unit tests, schema checks, and
an inspectable migration when applicable. Commits preserve recoverable design
states; they do not replace the typed artifact and provenance history inside
the corpus compiler.
