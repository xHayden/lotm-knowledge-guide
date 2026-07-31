# Editorial simplification after the Chapter 1 gate

Audit date: 2026-07-26  
Scope: cumulative entity leads and chapter updates.

> **Status after ADR-065:** This is a V1 editorial failure analysis, not a gate
> for the next corpus run. Its article improvements may be evaluated after the
> broad baseline; a weak or rejected optional article is now quarantined and
> recorded rather than allowed to block unrelated harvest or an entire safe
> chapter.

## Measured failure

The clean Chapter 1 compiler run separated extraction quality from article
reliability:

- 2/2 inventory windows completed;
- 2/2 claim windows completed;
- 37/37 evidence-backed candidates passed semantic validation;
- 10 canonical topics entered article generation;
- only 3/10 articles published on the first pass; and
- every automatic retry of the seven failures failed again.

Observed terminal classes included plan rejection, plan cycles, invalid
structured JSON, and generic generation failure. The chapter reader boundary
correctly remained closed.

This is evidence against the orchestration design, not evidence that the source
claims are missing. Adding more retries or verifier exceptions would optimize
for symptoms while retaining the failing abstraction.

## What the research implies

Entity-centric summarization supports separating selection from realization,
but it does not imply that several generative agents should negotiate one
selection:

- SENECA selects entity-relevant content before abstraction
  ([Sharma et al., EMNLP 2019](https://aclanthology.org/D19-1323/)).
- Entity-centric extractive summarization can be formulated directly as
  target-conditioned sentence selection, preserving a factual source path
  ([Hofmann-Coyle et al., AACL 2022](https://aclanthology.org/2022.aacl-short.40/)).
- Explicit summary-worthy entity classification improves entity-level
  factuality
  ([Nan et al., EACL 2021](https://aclanthology.org/2021.eacl-main.235/)).

The verifier loop conflicts with current judge-reliability evidence:

- LLM judges exhibit task-dependent position bias, especially when alternatives
  have similar quality
  ([Shi et al., 2024](https://arxiv.org/abs/2406.07791)).
- A 2025 consistency study reports substantial local and transitive
  inconsistency even for frontier judges and identifies situational preference
  as a cause
  ([Feng et al., 2025](https://arxiv.org/abs/2512.16041)).

The Chapter 1 trace reproduced that failure mode directly: the plan verifier
alternated between two valid location-orientation claims and later formed
cycles. A subjective judge is therefore unsuitable as a publication authority
for salience.

Factuality evaluation should remain narrow and claim-aligned:

- FENICE decomposes summaries into atomic facts and aligns those facts with
  source information for interpretable factuality evaluation
  ([Scirè et al., ACL Findings 2024](https://aclanthology.org/2024.findings-acl.841/)).
- Long-document factuality metrics remain unstable under meaning-preserving
  paraphrases and dense claim contexts
  ([Mujahid et al., ACL 2026](https://aclanthology.org/2026.acl-long.1472/)).

This argues for sentence/claim-local evidence checks and calibrated audits, not
one broad quality verdict over a plan, a lead, and several chronology entries.

The first implementation used a bounded batch of isolated evidence packets and
indexed verdicts. The local pilot showed that one malformed batch could discard
an otherwise valid multi-sentence lead. The production contract therefore uses
one cached boolean verdict per already-small compiler-owned unit. This costs
additional one-time ingest calls but removes batch cardinality and index
generation from the verifier.

## Simplified architecture

The next implementation baseline is:

```text
eligible atomic claims
  -> one selector/advisor response
  -> deterministic bounded plan compiler
  -> one lead writer
  -> narrow claim-grounding check
  -> publication

current-chapter atomic claims
  -> deterministic natural-language chronology entries
  -> exact reconstruction check
  -> publication
```

Rules:

1. The selector is advisory. Typed parsing, local-index bounds,
   deduplication, stable-first ordering, and the six-claim budget are trusted
   code. Omitted deterministic baseline candidates may be appended as
   supporting context, but they are not promoted into new core obligations.
   One exception is objective: when an eligible claim explicitly defines the
   subject, trusted code moves that definition into the first core slot.
2. There is no generative plan judge and no plan-repair loop.
3. If selector output is absent or malformed, a deterministic selector ranks
   definitions and relationships before other claims and episodic details.
4. The lead writer sees only the compiled evidence set. Trusted code assigns
   each claim to an indexed prose unit before generation, pairing at most two
   adjacent stable claims, and rejects a draft with any missing, duplicate, or
   unknown unit; the writer does not choose citations.
5. One narrow verifier checks only whether story-specific lead propositions
   follow from those citations. The chapter-eligible subject name and coarse
   type may supply tautological orientation, never a story fact. The verifier
   does not judge usefulness, salience, style, or content selection.
   Exact boolean wire equivalents such as `"supported"` are normalized into
   the typed verdict; explanatory prose and all other strings remain invalid.
   The verifier packet uses explicit top-level `proposition` and `evidence`
   fields rather than nesting the lead under article metadata.
6. Chapter updates are derived from validated reader claims. Because their text
   is reconstructed exactly from those claims, another model verdict adds
   failure surface without adding safety.
7. Any future learned editorial facet is computed once per atomic claim and
   evaluated on a labeled fixture before it becomes a compiler input. It is not
   inferred repeatedly by article-level judge loops.

## Evaluation gate

The simplified baseline is accepted only if:

- all ten clean Chapter 1 topics publish;
- every lead has at least one eligible claim ID;
- every chronology item has one to three current-chapter claim IDs;
- the strict article and coverage audits pass;
- the main-subject lead retains stable identity/background coverage; and
- repeated execution is idempotent.

Only after that gate should the same database continue through Chapter 30.

## Chapter 1 refinement

The first simplified rebuild exposed one more judge failure. The lead writer
produced a cohesive seven-claim Klein Moretti summary, but a broad
`useful=false` verdict discarded it and substituted a grounded two-claim
fallback. The two subjective decisions were removed:

- trusted code now requires every selected core claim to be represented and
  cited; and
- the model verifier returns only factual support against the selected
  evidence.

After that change the seven-claim lead published and the strict article audit
remained 10/10. This is the intended division of authority: the compiler owns
coverage, deterministic prose checks own shape, and the model verifier owns
only semantic grounding.

## Chapter 3 refinement: atomic factuality units

The next clean-prefix run showed that the remaining whole-lead grounding check
was still too broad. It returned `supported=false` for evidence-cited leads for
Klein Moretti and Benson, as well as for an anonymous-role page that should
never have reached the editorial layer. Repair replayed the same
content-addressed verdict and could not advance the boundary.

This is the failure shape anticipated by FENICE's atomic-fact decomposition and
alignment design: a pooled evidence set and multi-proposition output provide no
local indication of which proposition failed. The revised contract therefore
uses compiler-attributed atomic units. The writer realizes one sentence per
unit, and each sentence is verified against only its preassigned claim set,
including coverage of every assigned claim.
Unsupported output does not trigger another writer/judge negotiation; trusted
exact-claim prose is the only fallback. This later attribution refinement is
detailed in `trusted-provenance-and-atomic-prose-realization.md`.

### Quotation-bearing claims and deterministic fallback

A later clean Chapter 1 run exposed a boundary between article selection and
chronological knowledge. The Hermes language had a stable orientation fact and
a direct notebook inscription. The attributed-unit writer returned the wrong
cardinality; exact fallback composition then reproduced the inscription and
correctly failed the lead's direct-quotation gate.

The sustainable response is projection-scoped, not a retry or a generated
fallback. When at least one quote-free orientation claim exists, direct quoted
story content is ineligible for the cumulative lead plan but remains fully
visible in the chapter ledger and evidence dropdown. The same trusted
eligibility predicate feeds model planning and fallback composition, so the two
paths cannot disagree about required core coverage. Quotation punctuation
around the page's own attested designation may be removed exactly; dialogue,
inscriptions, and incantations are never deterministically paraphrased.

The first repair then surfaced two legacy subjective gates. The useful sentence
about Hermes language was rejected solely because its wording closely matched
its validated evidence, while a complete 55-character Awwa County orientation
was rejected because pages with more than one claim had an arbitrary
60-character minimum. Neither condition measures grounding or usefulness.
Lead audits now retain direct-quotation, citation, subject, context, and
definition checks, but remove lexical-distance scoring and use one 30-character
fragment floor regardless of claim count.

### Fact preservation across planning and fallback

A subsequent main-character rebuild isolated a different lexical failure. The
planner selected distinct stable facts about education, residence, family, and
background, while exact fallback discarded some of them because their
sentences began with the same subject and had moderate token overlap. The
result was internally contradictory: the compiler required the facts as core,
then the fallback's surface-style heuristic erased one and failed core
coverage.

This is not a model retry problem. Fact selection and prose realization need
separate contracts:

- proposition overlap and subsumption decide whether two validated claims are
  the same knowledge;
- the editorial planner ranks the retained propositions;
- the writer controls natural sentence combination and pronouns; and
- fallback may be stylistically plain, but it cannot remove a distinct fact to
  make sentence frames look less repetitive.

The advisory plan is now compacted at the proposition boundary before final
core enforcement, and deterministic fallback uses that same claim-identity
policy. Sentence attribution plus narrow grounding catches a writer that
repeats a different unit instead of expressing its assigned facts. Final-prose
token overlap is therefore not a second fact-identity system or a publication
gate. This keeps coverage monotonic: presentation cleanup cannot make already
validated knowledge disappear or hold a later chapter behind the reader
boundary.

The Chapter 2 artifact audit exposed the same category of error in another
shape. The book's thread binding and vertical script were separate validated
properties, but its unusually long title dominated whole-sentence token
similarity and collapsed the script detail from the chapter update.
Proposition comparison now removes the shared grammatical subject before
measuring the remaining fact. Long names therefore contribute identity and
link context without voting two different properties into equivalence.

The uniform rebuild then exposed why retaining a separate prose-overlap gate
would recreate the same bug. A City of Tingen lead expressed three distinct
relations—origin, citizenship, and residence—but repeated both entity names.
Token subsumption labeled the grounded sentences repetitive even though their
assigned propositions differed. The lexical gate was removed rather than
patched with more place-specific vocabulary. Duplicate facts are a claim-plan
invariant; prose style may never delete knowledge or block publication.

### Sparse inverse pages need explicit orientation

Chapter 3 showed that attribution alone is insufficient when a page exists
through an inverse or contextual claim. Backlund University and Tingen
University were introduced through facts owned by Klein Moretti. The internal
claim form deliberately prefixed those facts with the canonical source topic,
but deterministic prose normalization discarded the prefix and left only the
shortened `Klein`. The sparse-context gate then failed for the right reason:
the resulting lead no longer preserved the full navigation context.

Tingen Technical School exposed the complementary planning problem. A full
student relationship and a shortened `Technical School` relationship were
both valid, but an advisory rank could make the shortened one the only core
orientation. This is not solved by weakening subject-name checks. The compiler
now owns one additional plan invariant: when any stable claim explicitly names
the page subject, that claim precedes advisory selections and is core. Exact
fallback also retains a contextual source's canonical name when its reader
proposition begins with the matching shortened first token.

This keeps the division of authority narrow. Extraction owns facts and
references; the compiler owns which validated fact orients a page; the writer
owns natural realization; and the grounding verifier checks only whether that
realization expresses its assigned facts. No stage is asked to reconstruct
missing context from general series knowledge.

The remaining Tingen Technical School failure was not a planning defect. Its
best orientation fact contained the possessive `School’s`, and the shared
quotation detector classified every closing curly single mark as quoted story
content. That made an ordinary English apostrophe silently remove the fact
from lead eligibility. The detector now treats an opening curly single mark as
evidence of a quotation, while a closing mark by itself remains an apostrophe;
double quotation marks are unchanged. This is deliberately a lexical boundary
fix rather than a school-specific exception, because the same punctuation
occurs in possessives and contractions across the corpus.

The subsequent Chapter 3 corpus audit exposed a temporal version of the same
ownership mistake. An immutable Chapter 1 Awwa County lead was judged using
the Chapter 3 page's larger claim count, so a surface heuristic changed its
verdict even though the selected snapshot had not changed. Summary audits now
derive editorial context from the snapshot boundary; current claims continue
to govern chronology and evidence completeness.

Awwa County also demonstrated why claim atomicity matters most for inverse
pages. The writer received two Klein-owned contextual facts in one prose unit
and synthesized an unsupported geographic hierarchy. Contextual claims now
carry their source attribution even when they originate as incoming graph
edges, and remain separate realization units. A deterministic grounding rule
rejects a direct location or containment assertion unless an assigned claim
states that subject-location relation directly; the verifier prompt includes
the corresponding citizenship-list counterexample. This preserves
sentence-local attribution: inverse wording may orient the page, but two
inverse facts cannot silently become a third relationship merely because they
share a sentence.

Failing closed still needs to produce a useful article rather than a
source-owned claim dump. The exact fallback therefore recognizes only two
lossless contextual place grammars: `X is from Y` renders as `Y is X’s place
of origin`, while a citizenship statement that explicitly names `Y` renders
as `Y is included in X’s stated citizenship`. Neither rule orders the listed
places or asserts containment. Any other inverse form remains exact and
source-attributed until a typed inverse renderer exists.

This change is intentionally paired with upstream fixes. Editorial grounding
must not compensate for a duplicate protagonist entity or a non-lookup-worthy
anonymous role. Those are resolver and topic-admission defects, respectively.
