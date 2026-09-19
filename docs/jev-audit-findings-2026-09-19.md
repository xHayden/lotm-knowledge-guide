# Jev audit: failure origins and pipeline design

Audit date: 2026-09-19. Code baseline: `489c81b`. Surviving corpus boundary:
Chapter 290. This is an observational investigation, not a repair or ingestion
run. Exact source, traces, ordered requests, responses, and costs are private
under `.data/jev-audit/`; no corpus rows were changed.

## Findings first

The examples do not share one bad extraction prompt. Recurring losses
connect them: source-local reference becomes globally reusable identity;
correct inventory candidates disappear at a mechanical handoff;
designation/endpoint context is discarded between stages; and reader string
replacement makes new semantic decisions after the ledger has been reviewed.
There are also genuine model review failures: the Ch62 reviewer saw adequate
source and still rationalized wrong endpoints. A model switch cannot repair
the mechanical losses, and better structure does not eliminate model error.

| Reported family | Earliest inspected transition | Diagnosis and certainty |
| --- | --- | --- |
| Revolvers | Ch45, block b60 | **Confirmed:** Dunn's gun joins the entity already carrying Klein's gun. Ch20→23 is a legitimate transfer/continuation and must remain joined. |
| Dunn / Nighthawk | Ch206 stores bare Nighthawk on Dunn; Ch285 b58 and b96 reuse it for other people | **Confirmed capture:** a valid local role attestation becomes persistent identity evidence for a different bearer. Ch140's longer title is an earlier precursor, not itself proof of corruption. |
| Qilangos / Gramir | Ch188 identity assignments, then claims about the original baron | **Confirmed ownership conflation:** the actor using the disguise is Qilangos, but the original man's historical habits are not Qilangos's. Not every scene-local Baron mention is a wrong reference. |
| Fors / doctor | Correct Ch107 fact; rendering changes at boundary Ch117, absent at Ch116 | **Confirmed projection corruption:** doctor becomes Daxter when that title enters the linkable designation set; by Ch290 it renders as Daxter Guderian. Stored prose need not be wrong. |
| Missing connections | Ch107 source windows and rejected edge components | **Mixed:** genuine recall/endpoint leads coexist with false alarms about already-recorded earlier edges. Graph parity does not measure extraction completeness. |
| Elvish / Elfish / ancient Elvish | Separate histories beginning Ch6, Ch51, Ch152 | **Unresolved equivalence:** spelling and overlapping language lists do not establish that all three are the same variant. No merge recommended from this evidence. |
| Formula / potion / Sequence | Seer formula attached to potion by Ch31; Bard recipe structure in Ch144 and later projections | **Confirmed representational risk and recipe loss:** flat ingredient rows cannot express two required groups of alternatives. Whether related concepts should share a reader page is separate from whether their claims have distinguishable subjects. |

These are earliest **inspected** transitions in this surviving build, not a
claim to have recovered every previous rebuild or the earliest possible defect.
Chapter time, ingestion time, and Git introduction time are different axes.

## Evidence anchors

### Physical object identity

Gun entity: `11e23040-64d8-479f-b45a-05e57259c3db`.
Ch45 b7 has Klein holster his gun; b60 has Dunn draw his own distinctive gun.
Resolver decision `f3036e7a-eed5-4181-a3b3-845072e5fcf6` continues `current:6`
instead of distinguishing that second possession. Published observation
`fc1ec5a2-e704-4ab7-9272-78d65fa3ec12` and relationship
`e204b98c-df6b-4e94-a28a-a10d425ccf40` put Dunn's gun on that same entity.

Jev's broad Ch45 history classification missed this three times; its direct
two-object decision distinguished them in all ten repeats. Conversely, the
broad scan incorrectly flagged legitimate earlier gun continuity. Inspecting
negative classifications is essential: repetition alone does not cure an
under-specified question or missing continuity evidence.

### Shared roles

Dunn entity: `7e6b94e6-340d-48ef-a4de-d90c3a861d50`.
The Ch206 self-introduction is a legitimate local identification. The Ch285
resolver decision `cfe06eae-a8fb-4b6e-81c2-1a45d65c7ff1` selects Dunn for the
Nighthawk accompanying Cesimir; decision
`34d4dbb0-e65e-4a94-aaac-7f1d1d4ded65` continues another such mention through
the first. The selected prior card combines an exact Nighthawk match with
338 accumulated claim records and a primary-name classification. The final
identity trace preserves the bad assignment.

With just the recorded card and current source, Jev consistently asks for
inspection rather than extension. Under the original guided question, adding
the role attestation and funeral context consistently distinguishes the bearer,
and the explicit Ch206 self-introduction passes its continuation control.
**Later neutral/blinded questions do not preserve those results.** See the
blinded validation below; identity authority is not ready to move to Jev.

### Actor versus impersonated person

Qilangos entity: `77599c31-9642-4f17-8579-e1245faf167d`.
Ch188 introduces the unconscious original person and Qilangos's impersonation.
The Baron and Baron Gramir assignments
`9be6439d-e5aa-4730-8c41-3c829891c645` and
`97d1da2f-c123-47a5-b417-20ffedfd19e2` join the Qilangos component. The original
person is left unresolved. Consequently a frozen object can carry the current
actor's scene actions and the original man's past habits without a usable
subject distinction. A downstream claim reviewer cannot restore that missing
identity by rejecting a sentence.

Jev identifies the original baron as the owner of the historical cologne habit
and chooses separate people plus an impersonation relation in all ten repeats.
That verifies the proposed distinction, not an implemented partition repair.

### Reader corruption after correct extraction

Fors entity: `65a7bd05-d204-4c4f-a8f6-ef42713a2ad7`.
Observation `c1c278b4-de9e-4cf0-89b2-bd8e5d134005` correctly records the former
profession. Daxter's Doctor designation
`b4b21ecb-6d6b-4ae1-9b78-c188ad5d62eb` appears in Ch117. Reproducing the
production article/linker inputs at boundaries 116 and 117 isolates the
transition; the Ch290 reproduction matches the reported symptom.

`buildProseSegments` in `src/lib/prose-links.ts` binds a case-insensitive name
match to a topic and replaces it with that topic's current heading.
`src/pages/e/[slug].astro` supplies aliases/titles as linkable strings. No
model has bound this particular occurrence of doctor to Daxter. The semantic
mistake happens inside an ostensibly presentational swap. Git introduction:
`708f081a0147c9ed5eb5e06e8844d8f9f7489982`.

Additional observed replacements include a generic Sequence reference becoming
Faceless and Apprentice wording acquiring a different pathway's heading.
These are more instances of reference corruption, not a newly proven category.
The existing `READER_CANONICAL_MENTIONS=0` opt-out preserves the original display
text, but it does not by itself make lexically inferred hyperlinks correct.
No flag was changed in this audit.

### Connections and recipe structure

The Ch290 typed graph audit reported 2,431 stored typed edges, 2,103 visible
typed edges, 1,831 graph edges, and **zero visible typed edges missing from the
graph**. These numbers describe storage/projection parity, not semantic recall.

An initial Jev missing-edge lead about Annie was false: relationship
`a28900a6-69e1-4e4d-a630-4460314c343b` already records Audrey's maidservant in
Ch41. Source packets now retrieve earlier connections between possible named
endpoints. A direct existing-edge control passes ten repeats. Broader source
classification can still produce marginal false positives on those excerpts.

The Ch107 private component trace also records rejected friendship/affiliation
proposals with ambiguous or wrong frozen endpoints. A proposed former-doctor
relation has an unrelated person as its object. Rejecting that edge is correct;
it does not recover the intended connection. The unnamed jailed partner is
another source-first lead requiring inventory/endpoint inspection, not an
automatic new-entity assertion.

For the Bard formula, Ch144 b48 describes two required ingredient groups, each
containing alternatives. `structured_observations` supports position, amount,
unit, and one related endpoint, but no conjunction/alternative group structure.
Later prose can flatten this into a combined list or an any-one requirement.
Jev selects the two-group representation in all ten repeats. A model-authored
recipe expression, or faithful unflattened prose until that exists, preserves
this distinction; a natural-language ingredient parser would not.

## Pipeline design audit

These conclusions distinguish observed causes from risks needing replay.
They build on the earlier stage-contract and calibration diagnoses in
[the structural-risk audit](../research/structural-risk-audit.md) and
[extraction research](../research/llm-extraction-and-tooling.md); historical
implementation suggestions in those files are not current authority.

| Priority | Existing design | Why it matters | Smallest direction to validate |
| --- | --- | --- | --- |
| 1 | Lexical link matches can rewrite stored prose | Directly reproduces Fors; new semantic authority after review | Preserve original text unless a model/source-bound span identifies its referent. Jev can judge proposed span bindings or replacements. Do not special-case doctor. |
| 2 | Local roles/personas become reusable global designations | Valid Dunn attestation later captures another holder | Carry attestation context with matched designations; distinguish bearer, role, and occurrence. Existing identity owner decides, with context inspection when needed. |
| 3 | Candidate display leads with the matched designation; its name kind may describe another heading | `historian.ts` and `identity-resolution.ts` can show a convincing label while obscuring who bears it | Show bearer identity separately from matched text and its own source/kind. Test role/homonym controls and legitimate renamed continuations together. |
| 4 | Accumulated claim count is described as evidence of an established topic | A polluted established entity gains an advantage over a distinct sparse one | Keep count as retrieval context, not identity assurance. Validate an attestation/continuity-focused card against exact production requests. |
| 5 | Rich designation records collapse to strings at the claim registry | `buildChapterObjectRegistry` drops per-designation source, kind, and evidence; component endpoint summaries are mostly heading/kind | Preserve the minimum source-local designation bindings needed for ownership. Fix the original bearer in identity review before claims freeze. |
| 6 | Claim rejection cannot repair absent or wrongly partitioned endpoints | Correct rejection still leaves missing connections | Route a typed diagnostic back to the owning private stage; do not silently rebind accepted claims downstream or add an independent identity authority. |
| 7 | Recipe rows flatten relational structure | Ingredient membership alone loses AND/OR meaning | Separate recipe/product/rank decisions and preserve model-emitted ingredient-group structure; verify both structured and rendered forms. |
| 8 | Predicate regex demotion has semantic effect | `matrixFusedPredicatePattern` can decide an edge is wrong from predicate wording; retaining prose is not retaining its graph connection | Route these candidates to the existing semantic edge owner; distinguish wrong endpoints, episodic events, and durable embedded relations. No measured blanket over-demotion rate established here. |
| 9 | A later grounding gate revises/clamps accepted claims | `ingest.ts` calls `applyClaimGroundingGate` after extraction/component review; this is absent from the simplified state diagram | Reconcile documented and actual ownership before another judge is inserted. Prefer one terminal semantic owner, with Jev as a bounded implementation candidate. |
| 10 | Independently generated temporary refs share a namespace | Both Ch62 inventory passes correctly emit Lanevus; duplicate-ref filtering drops both valid candidates before the 39-referent review | Namespace invocation-local handles and their references before combining packets. Preserve both designations for semantic identity review; do not pick a winner by name similarity. |
| 11 | Thin extracted material is asked to fill a long digest | `entity-digest-core.ts` requires 400 characters and requests 300–600 words regardless of available facts | Permit a short truthful entry; do not fill missing extraction with categorical claims that the source has no information. Verify source coverage separately from prose grounding. |
| 12 | Normalization and heading selection still make lexical semantic judgments | `normalizeWireOutput` overrides name kinds and entity kinds; `selectReaderDesignation` excludes regex-detected descriptions before recency | Move semantic decisions to their existing model owner. First replay actual affected rows and controls; do not blanket-remove safeguards without testing. |
| 13 | The standing combined gate no longer includes every default-on prompt flag | `.replay-joint-gate.mjs` selects the concept prompt, while production also selects `RESOLVER_CONJUNCTION_GUARD` | Derive request assembly from one owner. A passing stale gate is not validation of the deployed combination. |

The grounding gate also checks a proposed revision using a designation
whitelist. A detector-clean revision is not necessarily an entailed revision.
It can publish the original rejected statement with confidence capped at 0.4;
ordinary accepted candidates receive 1. The inspected reader/article code
does not use that numeric field to resolve the semantic defect. Existing
source epistemic status is a different concept and must not be overwritten
with pipeline confidence.

No authoritative prompt, identity rule, edge policy, or prose behavior was
changed. Proposed model-facing corrections still require byte-accurate local
production replay, at least three unanimous repeats, neighboring controls,
entity-level scoring, and the combined standing joint gate.

## Newly discovered failure classes

The full-prefix pass's `unclassified_problem` leads found defects outside the
seven initial categories. Follow-up questions distinguish these subtypes;
they do not retroactively change the original run's question contract.

- **Wrong claim subject despite correct wording.** Ch62 relationship
  `3598c0e9-03ff-40b9-b45f-d8d98b9d3ed4` describes Lanevus's mine but is stored
  under Hanass Vincent. Relationship `f12a889f-5005-492f-83e2-f4569130c3d2`
  compounds this with the wrong company endpoint. The complete trace has
  `referent_proposed` dispositions for Lanevus but no Lanevus among the 39
  inspected referents. Some affected components reject the wrong subject,
  while `component:0051604605242359` accepts the mine claim and
  `component:8d07fe0649dbc6cc` accepts the company claim. This is upstream
  inventory/registry absence plus inconsistent endpoint verification, not a
  claim that Hanass acquired a valid Lanevus alias. **Origin now established:**
  hash-matched cached primary and recall outputs both contain the person.
  `namespaceSplitCandidates` separates candidate IDs but leaves both
  `new:lanevus` refs intact. Their different source designations evade exact
  emission deduplication; `filterDeterministicallySupported` then rejects both
  valid candidates because that ref occurs twice. Replaying the production
  helpers gives 2→0 candidates; changing only the temporary ref namespace
  gives 2→2. This is an isolated mechanical reproduction, not a full chapter
  replay. Private provenance: `lanevus-origin-cache-matches.json` and
  `lanevus-drop-reproduction.json`. The earlier inventory-omission diagnosis
  was incomplete: the model noticed Lanevus correctly.
  The company review also explicitly reasons that its manifest supplies the
  company name missing from the source. That is a genuine model support/
  endpoint error on top of the structural loss, not merely missing context.
- **Quantity attached to the wrong condition.** Ch43 structured detail
  `c15778ac-a577-416f-90fe-f5dc5d90c9cf` says outside-city travel costs four
  pence per kilometer; its exact source distinguishes four inside and eight
  outside. It is additionally filed under Elliott. This is not just a formula
  problem: values, units, and qualifiers must be checked together.
- **Extraction gaps amplified into claims of ignorance.** The Ch20 William
  Augustus VI digest says the available material does not identify his office,
  while its own source paragraph identifies a former king and family relation.
  The extracted subset retained mainly the banknote portrait. A statement
  narrowly about missing database rows can be true, but turning it into a
  reader-facing description of what the source establishes is misleading.
  Conservative Party and Mr. Wayne provide related thin-digest leads.

**Fixture correction:** the fare-preservation control in
`discovery-decisions-verified` corrected the prose to eight but accidentally
left the structured amount at four. Its apparent success is withdrawn; Jev
missed that inconsistency, while both local models caught it. The original
`discovery-decisions` run had a different fixture-construction error and also
remains excluded. No original requests/results were overwritten.

`discovery-cases-v2.json` repairs both representations in the valid control
and separately retains the contradictory-fields case. An explicit question
checks both prose and structured values. `discovery-v2-field-consistency`
tests eight decisions ten times: **8/8 unanimous, 80/80 answers**. This includes
wrong ownership, correct ownership, absent/present candidate bindings, wrong
fare, correct fare, contradictory fields, and source-versus-extraction absence.
The corrected question catches the contradictory fields in all ten repeats.
This is task-specific evidence, not held-out calibration or automatic repair.

`discovery-inventory-binding` then tested the missing Lanevus binding and the
legitimate Mr. Vincent→Hanass continuation ten times each: both were unanimous,
with provider confidence 0.98–0.99. This makes coverage-to-candidate binding a
concrete early pipeline experiment. The existing `unaccountedReferentProposals`
comments document why an earlier lexical enforcement attempt lost valid
candidates; do not reinstate that failed deterministic semantic test. Current
recall audit payloads also set `unresolvedGapIds: []`, which must not be read as
proof of recall completeness.

## Jev decision experiments and confidence

The guide's useful architectural point is to give Jev shared state and typed
decisions, not ask it to generate an explanation. Choice probabilities and
provider confidence are separate outputs.
[LangChain guide](https://www.langchain.com/blog/building-a-harness-with-jev).

Private fixture: `.data/jev-audit/design-cases.json`.
Run: `design-decisions-ten-repeat`. Twelve source/control cases, thirteen
decisions, ten repeats: **13/13 decisions unanimously match reviewed
expectations (130/130 individual decisions)**. Expected labels are not in
model state. These hand-selected cases are not a held-out accuracy benchmark.

| Bounded decision | Ten-repeat result | Provider confidence range |
| --- | --- | --- |
| Two guns, Ch45 | Distinct | 0.36–0.56 |
| Welch→Klein gun continuity | Same | 0.84–0.93 |
| Nighthawk with only the candidate card | Inspect | 0.86–0.93 |
| Nighthawk with attestation/funeral context | Distinct bearer | 0.50–0.59 |
| Explicit Dunn self-introduction | Extend Dunn | 0.72–0.84 |
| Original baron's habit / impersonation partition | Original bearer / separate people | 0.99–1.00 / 1.00 |
| Fors corrupted rendering | Meaning changed | 0.67–0.90 |
| Fors original-text counterfactual | Meaning preserved | 0.63–0.77 |
| Proper-name expansion control | Meaning preserved | 0.64–0.79 |
| Bard ingredient structure | Two alternative groups | 0.81–0.93 |
| Merge all three language variants | Unresolved | 0.56–0.74 |
| Earlier Annie connection | Already recorded | 0.81–0.88 |

For contrast, the incorrect broad Ch45 gun verdict had confidence 0.58–0.60,
higher than the correct narrower gun verdict. No universal confidence cutoff
is justified by these measurements. High confidence in `inspect` is a useful
positive routing result, not a failed answer.

The 120 calls in this battery used 173,730 reported tokens, with median
successful-call latency 218 ms and p95 313 ms; Gateway reported actual cost
zero. Provider metadata, not a projected price, supplies that cost. Vercel
currently lists Jev free through its September 25 promotion, with a 32K
context window. [Gateway model reference](https://vercel.com/ai-gateway/models/jev).

### Blinded validation changes the confidence assessment

The first case IDs described diagnoses, and some question wording pointed to
the relevant interpretation. Expected fields were excluded, but that alone
does not make an evaluation blind. `blind-cases.json` uses opaque IDs, removes
counterfactual labels from state, and standardizes wording across paired
controls. This changes both metadata and question wording; it is not an
isolated measurement of label leakage.

The same 20 cases contain 21 decisions. Jev matches expectations on **19/21
decisions unanimously (190/210 answers)**. Both exceptions concern Nighthawk:
the evidence-rich different-bearer case selects `inspect` ten times, while the
legitimate self-introduction selects `inspect` eight times and incorrectly
selects `distinct` twice. Thus this is not merely harmless abstention.
All eight ownership, inventory-binding, quantity/condition, inconsistent-field,
and source-versus-extraction decisions pass ten repeats in this experiment.

Two further three-case tests add an exact source target and then clarify that
the question concerns the person denoted in the utterance, not whether the
membership class equals a person. Neither repairs the problem: both arms
incorrectly split the legitimate self-introduction in 10/10 repeats and retain
`inspect` for the evidence-rich different bearer. Provider confidence on the
wrong split ranges 0.29–0.45 in the anchored arm and 0.43–0.59 after the shared
clarification. These overlap confidence ranges on correct decisions elsewhere;
there is no justified global threshold that repairs the issue.

Preserved runs: `blind-decision-controls`, `blind-targeted-controls`, and
`blind-reference-controls`. Their nonzero exits are failed expectations, not
transport outages. Do not erase them or tune until this tiny fixture appears
perfect. The practical conclusion is **pilot Jev for claim/endpoint/prose
flags, with retrieval/repair routing; retain the existing identity owner**.
Broad merge/split authority requires a stronger, held-out, production-interface
evaluation. The earlier 13/13 guided result remains an experiment, not a
general identity accuracy claim.

### Real pipeline roles to pursue

Production constraint, added by Hayden during this audit: approximately **$10
for a full run**. The broad, repeated historical audit is an offline research
expense, not the proposed production workload. Production should evaluate
chapter-local changes once, batch related questions over shared evidence,
retrieve additional context selectively, and reserve spending for repairs and
transport retries. Repeated evaluation remains an offline release gate. Use
measured non-promotional prices for projections; the current zero charge is
not a production budget estimate. No full-run cost guarantee is established
yet, and the budget must never turn unresolved work into automatic acceptance
or silent deletion.

1. **Context sufficiency and tool routing:** decide whether the proposed
   identity needs prior attestation, ownership history, or more source. This
   immediately uses confidence without granting merge authority.
2. **Bounded proposal decisions:** research-only same/different/unresolved
   for supplied candidates, with physical continuity and role/persona controls.
   The blinded role controls currently fail. Keep the existing final identity
   review as the sole acceptance owner; do not enable Jev merge/split authority.
3. **Atomic ownership/support decisions:** Jev can replace a bounded decision
   inside component review once evaluated against rejected as well as accepted
   claims. Do not append another independent acceptance gate.
4. **Reference and recipe verification:** evaluate supplied bindings or
   structured alternatives; the generative model still authors prose and
   proposes open-ended structures.
5. **Audit prioritization and discovery:** confidence, disagreement, unknown
   categories, and high-confidence counterexamples select expert inspection.
   Keep random negatives/source-only windows so the review queue does not
   become self-confirming.

Calibrate each task separately on held-out chapters/entities. Preserve the
probability distribution, provider confidence, abstention, request hash,
evidence coverage, and eventual expert label. Measure false merges, missed
edges, false alarms, and abstentions separately; repeated calls on one packet
are not independent labeled examples. Once a bounded component passes that
evaluation and the production replay gate, replace its existing owner behind
the project's reversible flag convention rather than layering authorities.

## Local model comparison: Gemma versus Qwen 3.8 + MTP

The machine is an Apple M4 Max with 64 GiB memory, running Ollama 0.32.13.
Both `gemma4:26b-mlx` and `qwen3.8:27b-mlx` were already installed as NVFP4
models (approximately 17.6 GB and 18.2 GB). Runtime logs show speculative
decoding active for both; this comparison did not install a model, change a
server setting, or switch the compiler. Model digests are retained in private
comparison manifests. Gemma already has the relevant MLX/MTP acceleration;
Qwen is not adding MTP to an unaccelerated baseline.
[Ollama MLX/MTP documentation](https://ollama.com/blog/faster-gemma-4-mlx-mtp),
[Qwen distribution tags](https://ollama.com/library/qwen3.8/tags).

Same source/control states, typed choices, expected answers excluded, three
repeats per local case. These are bounded decision experiments, **not original
production-request replays or held-out model accuracy**:

| Configuration | Original 13 source/control decisions, three repeats |
| --- | --- |
| Gemma, current-style no-thinking/temp-0/seed-42 | 39/39 expected answers; all 13 unanimous |
| Qwen, same no-thinking/temp-0/seed-42 | 31/39 expected answers; 10/13 unanimous |
| Qwen, thinking enabled and vendor-recommended thinking sampling | 39/39 expected answers; all 13 unanimous |

The eight no-thinking Qwen deviations are **additional abstentions**, not false
merges: it requests more evidence for the two guns, the context-rich Nighthawk
case, and two of three legitimate Dunn continuations. Thinking resolves those
cases on this fixture. That arm changes sampling as well as thinking, so it
does not isolate which setting causes the improvement. Qwen's official card
recommends different settings from the current adapter's fixed temperature 0,
and supports thinking/retained reasoning for agentic use. Our adapter does not
currently retain returned thinking in tool history. A model-name-only swap
therefore is not a complete test of the recommended Qwen setup.
[Official Qwen model card](https://huggingface.co/Qwen/Qwen3.8-27B).

The later **blinded 21-decision battery** is less favorable: Gemma matches
20/21 decisions unanimously (60/63 answers), missing the prose/structured-field
contradiction; no-thinking Qwen matches 17/21 (51/63), with nine abstentions and
three incorrect acceptances of the wrong fare condition. Jev catches both
quantity cases in its blinded run, while Gemma handles the role controls that
Jev misses. These differing error patterns support bounded independent review,
not a universal ranking of models. Thinking Qwen has not been rerun on this
blinded battery, so its guided score cannot stand in for that missing test.

**Parser correction matters.** The thinking arm's simple initial JSON parser
reported many failures. Rescoring all original immutable responses with
production `parseStructuredContent` yields zero protocol failures and the
39/39 semantic result above. Twenty-one of its 36 responses required recovery
beyond the probe's simple parse/fence handling. These are not 21 semantic
mistakes; equally, the tolerant production recovery must be exercised before
declaring a different serving configuration compatible.

The bounded thinking run took about 855 seconds for 36 calls. For comparison,
the corresponding no-thinking runs totaled about 89 seconds for Qwen and 14
seconds for Gemma. These are observed diagnostic totals with warm repeated
prompts and prior cache history, **not controlled cold throughput benchmarks**.
They do not justify a claim that the proposed switch speeds up this pipeline.

For larger-prompt testing, the private `compare-joint.mjs` wrapper uses frozen
earlier regression fixtures with the current conjunction prompt and production
parser, preserving raw ordered requests/responses. It does not overwrite the
standing gate or its fixture. Its first Qwen request contained 27,022 prompt
tokens: 177 seconds total, about 168 seconds in prompt evaluation; byte-identical
warm repeats took under one second. The first response requested a legitimate
evidence tool, while the next two chose the expected entity directly. Tool
requests are not wrong decisions: this first-response harness cannot score
their eventual result without executing the tool loop.

The large Qwen pilot was intentionally stopped after two complete three-repeat
cases (six responses: two correct direct selections and four evidence-tool
requests). Its in-flight third case is unscored. Four smaller frozen controls
(Hanged Man, Melissa, Klein's legitimate identity bridge, and an explicit
homonym) then passed 3/3 each. This is **not a completed ten-case joint gate**,
and no release-gate pass or full-controller comparison is asserted.
Gemma subsequently passes those same six selected cases in all three repeats
(18/18 direct, entity-level selections); its first requests for the two large
packets take about 25 and 27 seconds, versus Qwen's 177 and 191 seconds. This
small serving comparison does not establish general model speed, but it gives
no evidence for a faster drop-in Qwen pipeline on this hardware and request
shape. The remaining four original joint-gate cases were not part of this
bounded comparison.

Recommendation: keep Qwen as a serious candidate for generation or difficult
repair, but **do not globally switch yet**. Gemma already solves the compact
versions of these failures, and MTP does not address the dominant repeated
prompt cost. A rollout decision needs actual extraction outputs, final
tool-loop outcomes, completeness, cold/warm latency, and controls on held-out
chapters, with the exact deployed prompt combination. Jev's value is a fast,
bounded judgment implementation and independent error signal—not proof that
the present generative model is incapable of the task.

## Proposed flag-and-repair architecture (partially implemented)

The evidence supports redesign, but not an additional catch-all critic after
every existing critic. Retain source evidence, private chapter publication,
the append-only ledger, chapter gating, and one final owner for each decision.
Reduce repeated context and accidental semantic decisions between those owners.

1. **Lossless source-local proposals.** Generative inventory emits mentions,
   claims, and evidence with invocation-scoped handles. Mechanical assembly
   preserves every valid proposal or records an explicit protocol failure;
   it never silently resolves a collision by deleting both. Source-coverage
   questions operate on the assembled inventory, not a pass's self-report.
2. **Context-bearing identity.** Represent the bearer, matching designation,
   and designation's source occurrence separately. Prior matches provide
   attestation/continuity evidence, not a bag of globally interchangeable
   aliases. A source-local role or disguise can refer to a person without
   becoming a universal identity rule. Distinct recipe/product/rank subjects
   may still share useful reader navigation without being merged.
3. **Bounded decisions inside the existing owner.** Jev can evaluate identity
   proposals and atomic support/ownership/quantity/structure questions over
   shared evidence. The owning controller supplies candidate handles and
   interprets explicit outcomes: supported, contradicted, insufficient context,
   or unresolved/new problem. Jev does not author replacement prose or invent
   an absent candidate. It should replace a validated bounded decision, not
   create another independent acceptance authority.
4. **Repair dependencies, not symptoms.** Missing evidence requests scoped
   retrieval. Wrong wording/amount returns to the claim proposer. An absent
   or conflated endpoint returns to private inventory/identity review; its
   dependent claims and decisions become stale and must be regenerated against
   the new partition. Unaffected records remain intact. Proposal/review hashes
   must include the precise source, partition, and question version so a repair
   cannot reuse a formerly valid verdict. Start with one bounded correction
   cycle in the pilot; unresolved outcomes remain inspectable, not silently
   accepted or deleted. This semantic cycle is separate from transport retries.
5. **Meaning-preserving reader output.** Use model/source-bound references,
   never global string substitution as identity. Verify proposed bindings and
   substantial generated prose against accepted facts. A truthful short ledger
   is preferable to a forced-length article inventing claims of ignorance.
   Evidence absence, pipeline uncertainty, and in-story uncertainty remain
   distinct. Existing published corrections use reversible adjudications and
   verified regeneration/dependency handling, not destructive corpus edits.

For open-ended omissions, checking proposed claims alone is insufficient.
Retain source-first coverage work, random negative inspection, and an unknown
defect channel. Jev selecting `insufficient_context` should fetch evidence or
leave work unresolved; it is not a vote for a new entity or an automatic merge.
Useful metrics are false merges, false splits, missing real entities/edges,
accepted unsupported claims, repair success, new regressions, abstentions,
latency, and total billed tokens. A single blended confidence score conceals
these different costs.

Independent pairwise identity answers can conflict. Do not turn Jev's
same/different votes into automatic transitive merges; the existing semantic
partition owner must resolve the affected component with all relevant evidence.
Mechanical code may check supplied-handle coverage, not decide that a connected
set of positive votes is one real entity.

Preventing new errors and repairing the published Ch290 corpus are separate
deliverables. A historical false merge can contaminate later designations,
claims, and generated articles. Preview that downstream impact and preserve
the original ledger before any adjudicated correction or branch replay; do not
delete an alias and assume all inherited knowledge is repaired. The private
audit and counterfactuals have changed no published row.

Implementation order: first isolate the observed handoff and renderer losses;
then pilot source-bound Jev support/endpoint decisions in shadow mode within
component review; then test context-bearing identity and private repair
dependencies. Before granting authority, replay the recorded requests and
neighboring controls three times, run the actual combined configuration gate,
and evaluate held-out chapters/entities over a meaningful 10–30-chapter range.
Include both early and late prefixes because identity context grows. Checkpoint
the validated change before ingestion, keep the default-on rollback flag, and
leave the reader pass to Hayden. No production Jev repair loop is present yet.

## Implementation and validation

The approved first implementation slice now exists in code. No new ingestion,
published-ledger correction, model switch, or environmental opt-in was made.
See the [pipeline map](./pipeline.md) for executable defaults and rollback flags.

- Inventory assembly scopes source-local handles across passes/splits and
  remaps their exact references. The actual cached Ch62 primary/recall records
  go from **2→0 on the legacy arm to 2→2 on the new arm**. This proves the
  mechanical loss is repaired, not that a fresh full chapter is correct.
- Reader prose is preserved exactly and does not infer hyperlinks from global
  designation matches. Explicit structured connections remain navigable.
  Tests preserve the legitimate-name control as text too; no lexical whitelist
  claims to know which mentions denote a person.
- Identity/component review defaults to stopping after initial plus three
  retryable whole-operation attempts. The prior fallback could cache an
  unreviewed resolver draft or fabricated accept-all decision. It remains only
  in the explicit rollback arm, with separate cache identity. Trusted failures
  are not retried; timeout behavior is tested at the owner boundary.
- Jev checks are opt-in **shadow observations**, with typed review-route
  suggestions, private request/response lineage, exact content caching,
  production traffic caps and no change to identity/acceptance/confidence.
  They do not execute repairs or certify missing-claim coverage.

The standing joint gate was stale: its combined arm lacked production's
default conjunction clause and used a simpler response parser. It now uses
the current prompt and production parser and exits nonzero on a blocking
failure. All **9 blocking cases passed 3/3**. The already-designated
non-blocking Ch26 Klein/priest case failed 3/3 and is preserved as a known
residual. This is the frozen regression gate, not a current-corpus regeneration.
Private requests/results: `.data/jev-audit/implementation-joint/`.

Five recorded-failure/control packets through the actual Jev shadow adapter
passed their selected ownership/quantity assertions **15/15**. Expected labels
and diagnostic IDs were outside model state. The exact Ch62 source tool result
was retained; the fare controls supply only the cited quote, so their ownership
answers are not scored as if full context were available. Independent answers
still conflict: the model can choose `no_change` while another answer says
`insufficient`, and it sometimes labels an ownership error as structural
distortion. These results do not validate automatic route execution.
Artifacts: `.data/jev-audit/implementation-replay-final/`.

The production cap did **not** limit offline validation. A separate repeated
audit inspected **1,583 claims across Chapters 43–62 and 271–290**, three
times each, with an audit-only budget override. It used published fields,
chapter-visible heading reconstruction, verified source quotes and adjacent
blocks—not the original private reviewer manifests/prior tool calls. Thus it
is a broad retrospective comparison, not exact original-controller replay or
a labeled accuracy benchmark.

The initial eight-claim batching experiment completed 666 packets / 4,749 claim
evaluations after 105 failed attempts. It produced 236 stable defect leads,
but also **511 `no_change` routes inconsistent with its other answers**.
Manual inspection found stable wrong-ownership flags on a supported Ch271
Klein/Spirit Vision claim and a context-insufficient Ch45 Frye description.
Isolating those SAME supplied claims/evidence corrected both ownership
judgments **3/3**. Consequently production uses one claim per packet, sharing
source across that claim's questions rather than batching unrelated claims.
The exact role of index position versus neighboring content is not isolated;
this validates the packet-isolation remedy for these cases, not a universal
explanation of Jev's mistakes.

The broad run also exercised Gateway-wrapped 503 errors and SDK-generated
answer/probability validation failures. Both now receive bounded retries;
available invalid answer payloads remain private, and unavailable token/cost
metadata remains explicitly unknown. Initial failures were retained and only
failed packets retried, reusing successful cache entries. Source/check/storage
failures never become automatic model retries.

Initial batched-run successful-call metering: 6,636,015 input / 962,799 output
tokens, **$0 charged**, **$0.2787 reported market cost**. Failed attempts with
unavailable usage are additional unknowns. Its cold, no-retry simulation of
the 128 KB production cap covered only 743/1,583 claims (46.9%); a bounded
shadow pilot is not a full completeness check. Neither promotional prices nor
this traffic cap proves the $10 full-run target. Existing remote prose remains
the larger known cost issue. The isolated-packet follow-up and its measured
cost are retained separately under `.data/jev-audit/shadow-range-isolated/`;
the original experiment is under `shadow-range-validation/`.

The follow-up completed **4,749 isolated packets**, with **145 failed attempts**
and no unresolved packets: 8,047,155 input / 978,126 output tokens, **$0 charged**,
**$0.3380 reported market cost** for successful calls. This is about 21% more
input than batching, not an order-of-magnitude token increase. A crude
one-pass/1,430-chapter extrapolation is about **$4.03 for this Jev workload
alone**, before unknown failed-call cost or existing remote prose; it is not
a full-run forecast or price guarantee. The cap simulation covered
793/1,583 claims (50.1%), so it still cannot be called complete checking.

Isolation is not a blanket quality fix. The Ch271 Klein control passed another
3/3 (6/6 across both isolated runs), and the original Lanevus/fare failures
were still detected 3/3. **Frye did not remain unanimous**: the broad isolated
replay returned wrong/supported/insufficient across its three runs after the
targeted run had returned insufficient 3/3. Preserve this marginal case instead
of claiming the first successful battery settled it. The broad isolated run
also had 657 `no_change` routes contradicting other answers; it produced 244
stable defect leads, not 244 proven defects. There is no gold-label basis for
claiming a global accuracy improvement. No automatic confidence threshold,
repair execution, or identity authority follows from these numbers.

Advisory code-quality review: ownership, failure/retry isolation, secret-free
logs, private artifacts, cache round-trips, input immutability, source scopes,
partial/budget/skipped outcomes, rollback arms, and reader text preservation
have focused tests. Migrations, deletion/backup/restore, public UI layout and
GitHub actions are N/A. Accepted risks: shadow results are uncalibrated; the
traffic budget is per invocation rather than cumulative dollars; SDK rejection
can hide usage; pre-existing lexical normalization, inventory degradation,
grounding confidence-clamping and historical identity contamination remain.
No published knowledge was removed. Hayden's visual reader pass and a
meaningful isolated ingestion pilot remain ahead of automatic repair authority.
Final verification: **871 tests passed, 3 skipped**; ingest typecheck passed;
Astro check had zero errors/warnings and two existing unused-variable hints;
production build and `git diff --check` passed. The five selected narrow-control
requests are byte-identical under the final isolated-packet builder (15 scored
assertions passed); the broader residuals above remain part of the evidence.

## Production cost and latency reconsiderations

The later `logs/rebuild-v3-20260825-resume189.log` is more representative of the
surviving corpus than the default `.data/logs/ingest.log`, which ends at Ch50.
`pnpm audit:usage -- --log logs/rebuild-v3-20260825-resume189.log --chapters 1430`
reports 29,299 calls, 172.97M input and 6.43M output tokens. It contains 102
chapter labels (190–291, last chapter partial) and 1,642 chapterless calls, so
its linear projection is a diagnostic scale estimate, not a full-run forecast.

| Stage | Calls | Input tokens | Output tokens |
| --- | ---: | ---: | ---: |
| Per-referent identity proposals | 5,076 | 74,294,451 | 90,032 |
| Complete identity review | 1,162 | 46,305,373 | 534,205 |
| Component review | 8,237 | 14,355,690 | 1,224,396 |
| Component-kind review | 2,153 | 4,807,538 | 163,749 |
| Entity digests | 1,554 | 3,651,268 | 945,254 |

The two identity stages consume **69.7% of input tokens**. A proposal averages
14,636 input tokens for only 18 output tokens. MTP accelerates generation; it
does not eliminate repeatedly ingesting those contexts. Optimize evidence
selection, shared-state batching, and ownership before extrapolating headline
decoding speeds. Warm byte-identical local repeats also reuse prompt state;
they cannot be reported as cold production throughput.

The $10 target applies to the **entire 1,430-chapter run**, about $0.007/chapter,
including remote prose, Jev, failed requests with charges, and repairs. The
full audit's observed market receipts correspond to $0.042/M input tokens;
at that same effective rate, $10 buys about 238M input tokens before other
services, or 190M with a 20% reserve. This is receipt-based budget arithmetic,
not a promise of next week's price. Shared-context chapter-local decisions
are plausible within it; three/ten-repeat history rescans are not the proposed
production design.

**Existing prose spending also needs reconsideration.** The later log contains
1,554 remotely generated digests and 88 recaps. At checked-in pricing, those
calls alone total about $1.96; a crude 102→1,430 extrapolation is $27.43 before
Jev. Chapterless attribution, warm caches, changing topic counts, and the
partial endpoint make that extrapolation uncertain, but it rules out claiming
the $10 target simply because Jev decisions are cheap. Consider local prose
generation or chapter-boundary, demand-driven generation with a truthful
ledger fallback, and measure complete reader workload rather than pricing
only extraction. Do not assume later-chapter cost stays flat.

## Audit runs and remaining scope

The initial reported/formula/discovery pass completed 463 packets with three
successful evaluations each across `reader-scan-v2` and its retry run.
Two independent eight-case synthetic control batteries passed their focal
labels. Follow-up traces/projections, source-context checks, and the ten-repeat
decision battery are separate experiments, not interchangeable votes.

The approved full-prefix run has completed all planned work across 1,394
stored entities and source windows in Chapters 1–290: **10,692 parent packets**,
of which 8,824 completed intact and 1,868 completed through 5,328 partial-context
sibling pages. Every completed packet/page has three successful evaluations;
no parent or sibling remains unprocessed. This covers the packet plan, not
every possible combination of source context or every historical rebuild.
All original parent evidence is retained; siblings do not provide joint
context and cannot establish a global absence.

Whole-packet stable leads: object conflation 21; role capture 6; persona
conflation 1; missing connections 240; prose reference corruption 4;
fragmentation 147; formula/potion/Sequence issues 54; unclassified issues 17.
These are overlapping packet classifications, **not verified defect counts**.
Partial-page leads are reported separately in the private final summary;
their missing-connection answers cannot certify absence.

Across the five full-prefix/recovery runs, receipts record 43,146 successful
calls and 19,708 failed attempts, including oversized-request failures and
service errors. Returned successes consumed 804,646,474 input tokens and
22,329,608 output tokens. Gateway reported **$0 actual cost and $33.7952 market
cost**. Failed requests without usage are not assumed free or counted as
measured tokens. This historical multi-repeat audit is not a production-cost
estimate. Full accounting: `.data/jev-audit/complete-prefix-final-summary.json`.

Private outputs remain diagnostic leads. A category in a source packet is not
automatically a finding against every entity mentioned in that packet. A
single selected witness does not prove every independent category answer.
Unknown-category leads require inspecting source and stages before adding a
new taxonomy entry. Absence of a stable unknown-category flag does not prove
there are no unclassified failures.
