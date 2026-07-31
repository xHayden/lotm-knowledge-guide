# Trusted provenance and atomic prose realization

> **Status after ADR-065:** Preassigned provenance remains a release-safety
> requirement for prose that is actually shown. The fuller planning and
> realization design is not bootstrap work. The first broad run may quarantine
> unsupported or weak prose and continue; evaluate this architecture only
> against the completed baseline.

## Question

Should the article writer generate a polished multi-claim lead and decide which
claims each sentence cites, or should trusted orchestration assign provenance
before asking the model to realize prose?

This matters more than JSON reliability. A syntactically valid citation can
still be attached after the model wrote from memory or can over-cite evidence
that the sentence does not actually express. In this application, either error
can make the reader-facing article misleading and can hide a coverage gap.

## Relevant research

- **FActScore** evaluates long-form text by decomposing it into atomic facts and
  checking each fact against a knowledge source. It also calls out the separate
  recall problem: a response can contain only supported facts while omitting
  important ones. This supports separate precision and planned-coverage gates
  rather than one whole-summary judgment.
  <https://arxiv.org/abs/2305.14251>
- **SAFE** likewise decomposes long-form answers into individual facts before
  evaluating support. The useful pattern here is the unit of evaluation, not
  its open-web search step.
  <https://arxiv.org/abs/2403.18802>
- **Attribute First, then Generate** reports that assigning concise local
  attributions before generation improves attribution accuracy while
  maintaining generation quality. The project has a stronger source boundary
  than open-domain RAG: its attributions can be admitted chapter-scoped claim
  IDs rather than retrieved paragraphs.
  <https://research.google/pubs/attribute-first-then-generate-locally-attributable-grounded-text-generation/>
- **On the Capacity of Citation Generation by Large Language Models** treats
  citation generation as a distinct capability and reports gains from a
  generate-then-refine citation stage. This is evidence against assuming that a
  good prose writer will also emit reliable source indexes.
  <https://arxiv.org/abs/2410.11217>
- **Correctness is not Faithfulness in RAG Attributions** distinguishes a
  citation that happens to support a statement from evidence the generator
  actually used. It reports substantial post-rationalized attribution. For
  this project, letting the model choose citations after composing prose creates
  the same avoidable ambiguity.
  <https://arxiv.org/abs/2412.18004>

## Failure observed in the pilot

The Chapter 1 writer was asked for:

```json
{"sentences":[{"text":"...","claimIndexes":[0]}]}
```

Gemma repeatedly returned a prose string under `cumulativeSummary`. A
single-claim page can recover that association unambiguously and still verify
the sentence. A multi-claim page cannot: attaching all planned claims would
overstate coverage, while guessing a subset would make trusted code reproduce
the model's attribution problem.

The current verifier also checks whether a sentence is supported by its cited
evidence, but support alone does not prove that every cited claim is expressed.
Consequently, using the citation union as the core-plan coverage test is too
weak even when the response schema is valid.

## Architectural consequence

Use **plan → attributed atomic units → prose realization → verification**:

1. Trusted code compiles the bounded article plan from admitted claims.
2. Each selected claim is assigned to an indexed prose unit before generation.
   Trusted code may pair two adjacent stable claims so closely related context
   can be synthesized without repetitive sentences; episodic claims remain
   atomic.
3. The model returns exactly one natural-language sentence for each unit. It
   does not choose claim IDs or citations.
4. Trusted code checks exact unit cardinality and index uniqueness, then joins
   each sentence to the claim already owned by that unit.
5. The grounding verifier evaluates each sentence only against that unit's
   claim set and requires every assigned claim to be materially expressed.
6. Core coverage is structural: every compiled core unit must survive. It is
   no longer inferred from model-generated citation arrays.
7. Chapter updates and evidence dropdowns continue to use the original admitted
   claim and evidence span.

Small compiler-owned units preserve local attribution while allowing enough
cross-claim compression for a Wikipedia-like lead. Pairing is deliberately
bounded at two stable claims; broader synthesis would make omission harder to
detect. Deduplication and the bounded planner should remove redundant claims
before realization.

## Topic relevance is separate from factual support

The first rendered-reader audit showed why a supported sentence can still be a
poor encyclopedia lead: an inverse fact can mention the page subject while
mainly characterizing a different entity. Current research argues against
asking the grounding verifier to make that editorial decision:

- **GUMsley** defines entity salience from human summaries, finds that
  zero-shot LLM prompting performs poorly at selecting salient entities, and
  reports that explicitly predicting or supplying salient entities improves
  summary quality and reduces entity hallucination
  ([Lin and Zeldes, EACL 2024](https://aclanthology.org/2024.eacl-long.158/)).
- **PlanGTG** finds only incremental gains from prompting open models on
  graph-to-text generation and identifies planning over larger triple sets as
  a particular weakness. Its supervision separates graph reordering from
  attribution
  ([He et al., NAACL 2025](https://aclanthology.org/2025.naacl-long.513/)).
- **Event-Keyed Summarization** reports that either ordinary summarization or
  structure-to-text alone is inferior to generating a contextualized summary
  around a supplied target-event structure
  ([Gantt et al., EMNLP Findings 2024](https://aclanthology.org/2024.findings-emnlp.431/)).
- **Instruction-guided content selection** treats source-span selection as its
  own instruction-conditioned task rather than a side effect of generation
  ([Amar et al., TACL 2025](https://aclanthology.org/2025.tacl-1.74/)).

The corresponding architecture should keep two independent questions:

1. **Support:** Does this sentence follow from its assigned evidence and
   materially express every assigned fact?
2. **Aboutness:** Does the selected fact directly characterize the target
   entity under the requested article role?

Support remains a sentence-local entailment check. Aboutness belongs before
generation, at the typed claim/graph-plan boundary. A candidate can be:

```text
direct subject fact
typed invertible relation
source-attributed contextual fact
chronology-only fact
```

The target page is the control signal. A direct fact or a typed inverse edge
can orient the lead. A source-attributed contextual fact may explain why a
sparse page is known, but it should not consume bounded lead space merely
because it contains the target name. This is closer to graph reordering and
target-conditioned selection than to another free-form “usefulness” judge.

No new relevance classifier should become a publication dependency until a
labeled Chapter 1–30 sample shows it improves sparse pages without suppressing
valid artifacts. If learned, the facet is computed once per claim, stored with
its policy fingerprint, and evaluated independently from prose realization.

## Factuality should stay atomic and attribution should stay local

Newer results reinforce the existing unit boundary:

- **FENICE** extracts atomic claims from summaries and aligns them to source
  information with NLI for an interpretable factuality judgment
  ([Scirè et al., ACL Findings 2024](https://aclanthology.org/2024.findings-acl.841/)).
- **FactReasoner** decomposes long-form output into atomic units, retrieves
  relevant context for each unit, and models entailment and contradiction
  between the unit and that context
  ([Marinescu et al., EMNLP Findings 2025](https://aclanthology.org/2025.findings-emnlp.785/)).
- **SUnsET** reports that variable-length evidence spans can be more relevant
  and consistent than fixed sentence/paragraph/document citation granularity
  for long-context query-focused summaries
  ([Wright et al., EMNLP 2025](https://aclanthology.org/2025.emnlp-main.95/)).

These findings support the current exact source-span ledger and sentence-local
claim assignment. They do not support widening the verifier packet to an
entire page or letting a writer select citations after prose generation.

## Rejected alternatives

- **Accept arbitrary summary envelopes.** Fixes transport symptoms but not
  attribution or coverage.
- **Attach every planned claim to an uncited lead.** A support verifier may
  accept a sentence entailed by only one of them, falsely marking all core facts
  covered.
- **Ask a second model to add citations post hoc.** Better than unverified
  citations, but still delegates a deterministic provenance relationship that
  the compiler already knows.
- **Keep retrying the same multi-claim prompt.** Adds latency and variance
  without changing the contract that failed.

## Pilot acceptance checks

- Exact one-to-one unit output or fail closed.
- No unknown, duplicate, or missing unit index.
- Every sentence grounded against only its assigned claim set, with every
  assigned claim expressed.
- Every core unit present in the final lead.
- Combined lead at most 900 characters and no more than six planned units.
- Definition-first and required contextual-name gates still pass.
- No internal citation markers appear in reader prose.
- Compare Chapter 1–3 article usefulness, relationship context, and chronology
  against the prior projection before allowing the 30-chapter run to continue.
