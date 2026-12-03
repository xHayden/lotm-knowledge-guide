# Training-data audit and local-model benchmarks

This is an offline research and curation workflow, not a new ingestion stage.
The [pipeline map](./pipeline.md) remains unchanged. No training, publication,
identity repair, model replacement, or automatic gold-label approval is enabled.

The practical conclusion is to curate task-level corrections, not train on the
entire history. Qwen3.6 is a promising fast candidate and Gemma 31B a promising
bounded teacher, but changing models alone does not repair lossy identity
cards, contradictory contracts or oversized decision states. Jev is useful for
finding and organizing those cases, with observed false positives that require
independent review. The work below produces an auditable candidate inventory
and teacher proposals, not an approved training dataset.

## What we can collect

The preserved Chapter 290 corpus snapshot contains 1,394 entities, 3,811 names,
19,624 records, 15,579 evidence rows, and 22,914 source blocks. The historical
Jev audit covers 10,692 parent packets, including 1,868 explicitly paged parents.
Its 804.6M successful input tokens are repeated evaluation traffic, not 804.6M
tokens of unique or verified training examples. Historical classifications are
diagnostic leads, and legacy missing production requests are not recoverable
by treating Jev packets as original requests.

The fresh Chapters 1–3 decision bundles are integrity-verified, with recorded
coverage. They contain 610 transport requests and 529 chat request candidates:

| Chapter | Chat requests | Exact distinct request states | Mechanically flagged responses |
| --- | ---: | ---: | ---: |
| 1 | 254 | 247 | 5 |
| 2 | 183 | 183 | 3 |
| 3 | 92 | 65 | 14 |

These counts include intermediate retrieval calls, retries, empty outputs,
responses from failed operations, and writing work. The initial triager did not
recognize 35 stored chat-completion responses: 33 entity digests and two chapter
recaps. The inventory now recognizes that representation as well as Ollama,
retains both providers' output-format/tool-selection contracts in state hashes,
and does not silently select among multiple response choices. No unsupported
chat representation remains in these three bundles. All candidates remain
unapproved.

The typed command extends the existing decision-trail reader:

```sh
pnpm audit:trail -- --verify .data/audit-bundles/ch7 \
  --training-inventory --out .data/training-audits/ch7
```

It verifies the bundle, retains hashes and operation ancestry, groups exact
model-visible states independently of model/sampling metadata, and writes only
a new private directory. Exact grouping does not detect paraphrases or prove
split independence. It groups ordered task payloads, not equal effective inputs
across runtime chat templates or context limits; original wire hashes remain
separate. Tool-call presence is not tool-schema validation.

## Jev screening, September 19

The first curation pass assessed 350 complete request/response packets through
eight shared questions, each repeated three times. It excluded 131 packets
over the provider envelope, 12 exact state/response duplicates, 35 unsupported
response representations, and one incomplete response. Nothing was truncated
to make the large packets appear audited. Two exhausted service-error packets
completed in a separate retry run.

| Question | Stable results | Unstable |
| --- | --- | ---: |
| Next-response correctness | 250 supported; 89 defect leads | 11 |
| Suggested curation route | 172 positive-review candidates; 95 correction-review candidates; 69 protocol-only candidates | 14 |
| Input design | 316 adequate; 15 identity-representation leads; 6 missing-context leads; 5 overloaded-context leads | 8 |
| Additional problem class | 33 leads; 309 not shown | 8 |

Questions are independent; those rows are not an additive defect inventory.
This selected, size-limited, three-chapter sample is not a pipeline error-rate
estimate. Eight standing controls and six additional curation controls passed
their expected judgments unanimously. Controls do not validate the precision
of the 89 real-corpus leads or calibrate a universal confidence threshold.

The additional blinded digest/recap pass covered all 35 previously unsupported
responses, again three times each: 15 supported, 12 defect leads and eight
unstable correctness judgments. Combined with the initial pass, 385 distinct
responses received complete-packet screening; 131 oversized packets, 12 exact
duplicates and one incomplete response remain outside that semantic sample.
The metadata-bearing digest pilot is preserved but excluded from these quality
counts. Blinding also removes irrelevant auxiliary reasoning, so differences
between those screens do not isolate a provider-name bias.

The separate pre-existing 20-case blinded decision benchmark is harder: Jev
matched all expected labels unanimously on 18 cases across ten repetitions.
Its two misses involved distinguishing a role bearer and recognizing a named
person in recollected dialogue. Those expectations also warrant expert review;
an abstention is not equivalent to a wrong merge. Keep those failures visible
rather than citing only the easier passing controls.

An inspected example rejects a sibling `lives_with` edge because its reader
sentence names both siblings while its object targets one sibling. The adjacent
brother edge is accepted against the same source. This is a useful
failure/control pair for entailment and atomic-edge wording, not grounds to
teach unconditional acceptance of group statements. Separately, a Jev flag
against a celestial object's `other` classification is a debatable ontology
boundary, not an automatically correct replacement label.

Another inventory response cites a context-only block despite an explicit
target-only rule. That raw output is useful for protocol/provenance training
only after tracing the downstream structural filtering: successful generation
is not proof that every emitted candidate survived or should survive.

An especially important Chapter 2 pair is the observation request behind
packet `32a1f4ab7e1a02b96ca8` and its component review
`2f606c02575a8141857d`. The frozen registry contains a person with the names
Klein, Zhou Mingrui, Klein Moretti and history graduate, but no gas-lamp entry.
The extractor places lamp properties on that person. The review manifest
shows only the heading history graduate, not those established names. The
reviewer accepts some lamp-property candidates yet rejects some legitimate
Klein-named facts on identity grounds. This establishes defects in those
intermediate artifacts, not their eventual publication after later gates.
Raw responses also include misspelled rationale keys; successful normalization
cannot make that raw response a correct schema-training target.

The stored Chapter 2 digest request (`35ca064a7ad85da6251d`) also contains the
gas-lamp property in the person's facts and details. Thus the defect reached
the later digest input, not merely an abandoned extraction response. This is
still not a visual reader-page acceptance check.

The digest extension exposed a different contract problem: the writer requests
a 300–600-word portrait even when the entire input contains one fact about a
mirror or pen. Stored outputs respond with filler about what is not recorded,
despite a no-meta-commentary instruction, or fall short of the requested word
range. Those are not interchangeable with fabricated factual claims. Training
on that contract would teach padding or contract conflict. A concise,
evidence-proportional target is a better hypothesis to validate.

## Building useful examples

1. Freeze the exact decision state, source boundary, tool schemas and observed
   results before proposing a label. Preserve original wire bytes separately
   from any teaching-oriented projection.
2. Have a local teacher produce an alternative response without showing it
   Jev's desired verdict or the original expected answer. Merely changing a
   model does not establish that its correction is better.
3. Validate mechanical source quotes, IDs and protocol using the applicable
   production contract. Evaluate meaning independently with Jev and expert
   review. Keep disagreements, abstentions and failed alternatives.
4. Approve training targets explicitly, with label origin and evidence.
   `review_positive` is a queue recommendation, not approval. Preference pairs
   require two responses to the same usable state and verified preference;
   success from an unrelated later state is not a valid chosen response.
5. Train only the verified assistant target. Failed actions and tool feedback
   may be recovery context, never positive targets. The trainer must mask
   source, tools, demonstrations and rejected actions appropriately.
   Exclude provider metadata, encrypted continuation state and auxiliary
   reasoning from portable targets and blinded judges. Preserve them only in
   the original private wire archive. The first digest screen included those
fields and is superseded by a separately recorded blinded screen.
6. Keep related source windows, entities, retries, repairs and counterfactuals
   in one split. Reserve all standing regression/benchmark fixtures. Include
   other stories or independently authored situations to measure learning of
   the method rather than memorization of LOTM's future facts.

Start with supervised fine-tuning only after a small model demonstrates an
actual task gap and the training/export/serving path works for its architecture.
Do not start reinforcement learning with Jev as the sole reward. More Jev votes
cannot manufacture an independent gold standard.

Treat this as task distillation, not pretraining a new foundation model. First
curate a modest, balanced set of accepted actions, justified abstentions,
evidence requests and corrected failures. Evaluate a small supervised adapter
against its unchanged base on reserved tasks before scaling collection. The
training framework's supported architectures, quantization and export route
must be checked against the exact checkpoint; MLX inference support alone does
not establish LoRA or Ollama adapter compatibility. See the primary
[MLX-LM fine-tuning documentation](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/LORA.md).

A future-chapter fact can leak through trained weights even if retrieval is
chapter-gated. Reserve independent narratives and counterfactual source-bound
tests, not merely random rows or a few chapters whose future was in training.
Maintain source-rights and model-license metadata separately from audit consent;
this experiment neither trains nor distributes source-bearing datasets or
adapters.

## Jev in training versus production

During curation, use repeated independent questions for evidence sufficiency,
ownership, entailment, uncertainty and protocol, with generation by a separate
teacher. Keep the source packet, question version, answer probabilities,
provider confidence, disagreements and usage receipts. Jev is the classifier,
not the author of a corrected response. Its confidence is not yet a calibrated
probability that the whole pipeline decision is correct.

Production should use a bounded source-plus-decision packet, an explicitly
budgeted escalation path and periodic sampled audits. Calibrate routing on
reserved expert-labeled positives and failures before setting a threshold.
Record false accepts, false rejects and abstention rates per task, together
with total cost including retries and repairs. The free-price research pass
does not establish the eventual $10 corpus budget: use the planned chapter
count and then-current pricing to allocate that budget, with retry headroom.
Do not turn three repetitions of every historical request into a production
requirement or introduce a second semantic authority.

## Pipeline changes worth testing, not yet adopted

- **Smaller complete decision states.** Full chapter review duplicates source
  and candidate cards across referents. Preserve a complete identity owner,
  but test shared evidence and focused component decisions. Earlier compact
  prompt experiments did not establish a semantic fix; replay controls remain
  mandatory. A short packet must not hide necessary cross-component evidence.
- **Consistent edge entailment and wording.** Use sibling/group examples with
  legitimate and illegitimate pairwise implications. If supported knowledge
  needs narrower wording, route that correction to the existing owner rather
  than teaching rejection of the entire relationship or adding a second owner.
- **Carry frozen identity into claim review.** The claim registry already
  knows an object's designations, but review cards can discard them and retain
  only a poor display heading. Test supplying the established names explicitly
  while preserving the partition's authority. Pair this with wrong-owner
  controls: knowing a person's aliases must not authorize publishing a lamp's
  properties on that person. Upstream missing referents need inventory work,
  not a forced assignment to an available owner.
- **Explicit uncertainty and information requests.** Include correctly
  unresolved cases and the next evidence-gathering action. Do not train a
  teacher's plausible guess as the target merely because it is more decisive.
- **Source-role provenance.** Source packets include narrative, commentary,
  footnotes and imported site furniture. Preserve structural import provenance
  and audit which passages belong to the extraction task; do not silently
  strip language or omit real facts with a lexical filter.
- **Teacher-facing ontology clarity.** Disputed label boundaries need an
  explicit contract and controls before they become training corrections.
  Adding examples without settling that contract teaches contradictory labels.
- **Expose conditional protocol rules on the first request.** The recorded
  kind-review prompt requires citations for changed kinds and exposes optional
  evidence in JSON Schema, while the current mechanical contract explicitly
  forbids citations for unchanged kinds. The omit-evidence instruction appears
  in repair feedback. Make the initial task contract explicit before collecting
  targets for that contract; distinguish historical request fidelity from
  suitability for today's controller. Validate changed and unchanged controls.
- **Evidence-proportional writing.** Do not require a lengthy portrait for an
  object with one known property. Validate shorter grounded outputs against
  richer-subject controls; distinguish useful brevity from an omitted fact.
- **Training lineage outside publication.** The current private trail already
  captures raw and normalized work. Keep human/teacher/Jev curation and split
  decisions in a separate private manifest. No training label may mutate the
  corpus or silently inherit publication authority.

## Benchmark interpretation

The local battery uses 20 reserved bounded cases with three repetitions per
model, plus a recorded long native-tool continuation. It does not execute
stateful tools or certify a complete chapter review. Raw JSON compliance is
scored separately from `parseStructuredContent`, the existing production
parser. Markdown fences that the production parser accepts must not be
misreported as a semantic model failure.

First-occurrence and warm-repeat latency are separate. Timed-out prompt
processing can leave reusable cache state: a later completion is not a cold
benchmark. The long probes have a four-minute diagnostic timeout, not the
production operation's time budget. No-thinking results are not a comparison
of each model's best reasoning configuration.

### Ollama bounded-task results

Measured on this 64 GiB M4 Max (40 GPU cores), Ollama server 0.32.13, with the
installed `-mlx` checkpoints. Ollama reports NVFP4 for both Qwens and Gemma 26B;
its tag metadata leaves quantization blank for Gemma 31B and 12B, so those
must not be treated as a verified equal-quantization comparison. Each model saw the same 20 reserved cases
three times, with thinking off. "Matched" means agreement with the frozen
benchmark expectations, not independently measured production accuracy.

| Model | Production-parser valid / 60 | Matched / 60 | Unanimous cases / 20 | Median first occurrence | Median warm repeat |
| --- | ---: | ---: | ---: | ---: | ---: |
| Qwen3.6 35B-A3B | 60 | 56 | 18 | 0.74 s | 0.16 s |
| Gemma4 31B | 60 | 60 | 20 | 6.68 s | 0.44 s |
| Gemma4 12B | 38 | 35 | 10 | 3.85 s | 0.36 s |
| Qwen3.8 27B | 60 | 51 | 17 | 7.14 s | 0.27 s |
| Gemma4 26B | 60 | 54 | 18 | 1.32 s | 0.19 s |

All Qwen responses were strict JSON. Gemma 31B, 12B and 26B had respectively
3, 0 and 0 strict-JSON responses; production parsing accepts their Markdown
fences, explaining the difference. This is not a reason to substitute a more
permissive benchmark contract for the actual production parser.

Aggregate short-answer decode rates were approximately 103, 27, 72, 30 and
71 tokens/s in the table's order. Most answers contain only about 10–20 tokens;
these microbenchmark rates are not long-form generation throughput. First
occurrences may share earlier prefixes and the first case includes model load.
CPU tests, audit I/O and dependency setup overlapped portions of the run, while
local GPU model tests were serialized. This is a practical workstation
comparison, not an isolated hardware performance certification.

Qwen3.6 is the most promising fast alternative in this limited battery; Gemma
31B is a promising bounded-task teacher. The October 1
[local model speed trial](./local-model-speed-trial-2026-10-01.md) supersedes
the fast-alternative reading: both Qwen3.6 builds fail the standing resolver
gate and cannot complete the Chapter 7 controller. Neither is yet validated as a complete
pipeline replacement. Qwen3.8 on the tested Ollama configuration did not improve
these short judgments or first-occurrence latency over the current Gemma 26B.

### Recorded long native-tool continuation

The same recorded approximately 58k-token request was sent three times per
model, changing only the model field. No proposed tools were executed.

| Model | Observed next responses |
| --- | --- |
| Qwen3.6 35B-A3B | Three `accept_identity_partition` calls; 66.5 s first, about 2 s warm. It leaves the draft's unresolved referents unresolved, so this is not proof of repair. |
| Gemma4 31B | Two 240 s timeouts, then a 180.6 s revision duplicating `r2` across new and prior groups—violating the controller's uniqueness contract. |
| Gemma4 12B | Three acceptance calls; 234.7 s first, about 1 s warm. Acceptance alone does not establish a correct partition. |
| Qwen3.8 27B | All three exceeded the diagnostic 240 s timeout. |
| Gemma4 26B | Three empty API messages despite 219 generated tokens each; 106.8 s first, 7.3 and 6.6 s warm. Correlated server logs confirm malformed native tool calls were discarded by the parser. |

The 31B revision was inspected against the production contract, not executed
through the controller. Reused partial prompt caches after timeouts make those
timings unsuitable for cold-prefill comparisons. The Gemma 26B failure excerpt
is preserved alongside the benchmark: transport-level raw receipts alone do
not contain a model output that the server discarded before returning HTTP.
Future tool-training collection should retain a scoped, correlated pre-parser
failure artifact where available and otherwise record that missing coverage.
Do not interpret every empty API response as a model choosing to say nothing.

### oMLX configuration comparison

oMLX is installed in `.data/omlx-benchmark-venv`, using its official 0.6.4
prebuilt wheel. The source build failed because Xcode's separately installed
Metal compiler payload is absent. The wheel's five native extensions imported
successfully. Cached oQ4e Qwen weights allow a runtime experiment without a new
model download. They differ from Ollama's NVFP4 weights, so this is a
configuration comparison, not an engine-only ablation. Production configuration
and the stopped ingestion run remain untouched.

The isolated environment also includes oMLX's pinned grammar dependencies
(`xgrammar==0.2.3`, `apache-tvm-ffi==0.1.11`), which imported successfully. A
missing grammar package must not be mistaken for a model's inability to produce
structured output. Exact runtime versions and settings accompany the private
results. These are diagnostic scripts, not a new production model provider.

An important compatibility finding in the installed oMLX 0.6.4 source:
grammar-constrained decoding is explicitly ineligible for its native MTP path
(`omlx/patches/mlx_lm_mtp/batch_generator.py`, `_has_grammar_processors`). The
model's Lightning MTP backend loads, but the bounded JSON-schema requests use
ordinary decoding. Do not apply an unconstrained MTP benchmark's speedup to
those pipeline calls. Also, logs show that prompts below the hybrid model's
4,096-token cache boundary do not get a reusable snapshot in this configuration;
repeating those short prompts does not give the Ollama-style warm-prefix gain.

The oMLX bounded run produced 60/60 strict-JSON answers, 51/60 expected matches
and 17/20 unanimous cases. Median first occurrence was 6.83 s; median repeat
was 6.42 s. The 60 calls took 532.3 s in total, versus 188.0 s for the tested
Ollama Qwen3.8 configuration. This does not establish that oMLX is generally
slower: it isolates a poor fit between these short repeated tasks and this
runtime/quantization/cache configuration, with MTP unavailable on the
grammar-constrained requests.

All three long oMLX requests exceeded the same 240 s diagnostic ceiling during
prefill, at 32,768–36,864 of 58,399 tokens. There was no answer to score, so this
does not measure semantic quality or MTP decode throughput. The temporary
server shut down normally after its in-flight prefill stopped; it exceeded the
script's initial 15-second shutdown grace period, and a separate receipt
confirms its later exit. A launcher file that this server unexpectedly created
under the existing `~/.omlx/bin` was verified by content and creation time and
moved recoverably into the private benchmark directory. Existing oMLX settings
and directories were left untouched. The isolated environment and results are
retained for reuse; no benchmark server remains running.

## Teacher-response pilot

Two Qwen models each generated three alternatives for six real recorded states
(36 next responses), without seeing the original expected label or Jev verdict.
The original request changed only in its model field. All 36 generations
completed. Jev's repeated screening labeled 12 supported, 23 defective and one
unstable; those are not teacher-accuracy scores or approved corrections.

Inspection demonstrates why. Qwen3.8's changed moon category omitted required
change evidence, whereas its unchanged person category correctly omitted
optional evidence and satisfied the current pure kind contract. Jev nevertheless
rejected or wavered on the latter. Qwen3.6 supplied evidence for the unchanged
category, which Jev liked but the current controller forbids. Its moon answer
has exact citations but asserts a disputed ontology boundary. Nine proposals
are well-shaped calls to supplied tools, not final corrected decisions. Three
claim-review final responses lack a separately supplied wire schema and require
their actual controller contract for complete validation.

The private mechanical review therefore records wire-schema checks, exact
citations and the current kind-change rule separately from Jev. It does not
execute tools, certify historical controller success or establish entailment.
Teacher labels must name their target contract version; a response can match
a historical prompt while being unsuitable for today's training target.

Gemma 31B then generated 18 alternatives for those same six states, again
three times each. It consistently accepted both sibling edges, correcting the
original sister rejection while preserving the brother control on inspection.
It supplied an exact citation for the changed moon category, but also supplied
forbidden citations for the unchanged person category. All twelve responses
with a separate wire schema parsed; the six edge responses had their schema
embedded in the prompt and were inspected, not controller-executed. This is a
useful teacher candidate, not an automatically trusted labeler.

Jev called six of those 18 supported, nine defective and three unstable. Its
supported set includes all three unchanged-kind responses that today's
mechanical contract rejects. It also rejected or wavered on the supported
sibling edges. Thus neither a larger teacher nor unanimous Jev agreement
replaces contract validation and independent semantic review. Across the
three teachers, 54 alternatives are preserved, with model digests checked
against the pre-benchmark manifest and original request/response lineage.

This investigation made 1,467 successful Jev calls: 9,321,637 input and 571,313
output tokens. Successful receipts report $0 actual cost and approximately
$0.392 market cost. These totals include controls, retries, teacher screening
and the superseded digest pilot. An additional 227 failed attempts are retained;
missing usage on failures is unknown, not assumed free. These are new-call
totals, separate from the historical 804.6M-input-token audit.

## Recommended next implementation

First replay fixes to identity-card information loss and the conditional
citation contract, with their nearest controls and the combined default-on
gate. Separately replay evidence-proportional writing against sparse and rich
subjects. Those changes address the state or instructions the learner would
otherwise inherit; none is implemented by this observational audit.

Then curate a small, balanced source-grounded SFT pilot from corrected states,
including valid abstentions, retrieval actions and tool-error recoveries.
Generate alternatives with the bounded teacher, validate the target controller
contract, and review Jev disagreements explicitly. Preserve the complete
unaltered production request separately; a changed teaching projection needs
its own version and may not be paired with an answer to a different state.
Keep existing benchmark cases out of training and evaluate transfer to
independent narratives before scaling. Compare the unmodified fast candidate
before attributing any gain to fine-tuning. A production model switch still
requires the full replay/control gate and meaningful chapter validation.

The worker remains stopped at the Chapter 3 output-budget failure; reader and
publication are still through Chapter 2. No training job or ingestion restart
was performed, and production model/authority/budget settings were not changed.

## Private evidence

- `corpus-initial.json` and `complete-prefix-final-summary.json` in `.data/jev-audit/`.
- `.data/training-audits/ch{1,2,3}-20260919-final/inventory.json` (earlier inventories retained).
- `.data/jev-audit/training-data-cases-1789855926005/`: packets, exclusions and lineage.
- `.data/jev-audit/training-data-review-20260919/` and `training-data-review-retry-20260919/`.
- `.data/jev-audit/training-controls-20260919/` and `training-curation-calibration-20260919/`.
- `.data/jev-audit/training-digest-cases-blind-20260919/` and `training-digest-review-blind-20260919/` (supersede the metadata-bearing digest pilot for quality conclusions).
- `.data/jev-audit/training-benchmark-1789855676433/`: exact requests, raw responses and timing.
- `.data/jev-audit/training-teachers-1789856377980/`: proposed alternative responses, not approved targets.
- `.data/jev-audit/training-teacher-review-20260919/`: Qwen teacher screening.
- `.data/jev-audit/training-teacher-gemma31-1789860012313/` and `training-teacher-gemma31-review-20260919/`: larger-teacher generation and screening. The earlier `training-teacher-gemma31-1789858751917/` contains only an aborted wait manifest; no inference ran there.
- `.data/jev-audit/omlx-training-1789856543981/`: isolated runtime settings and benchmark artifacts.

## Advisory code-quality review

Scope/ownership: observational inventory only; no new semantic or publication
authority. Privacy: existing private-path and exclusive-output behavior reused;
source-bearing data stays ignored. Mechanical checks: bundle integrity,
operation ancestry, empty/failed/unsupported responses and ordered-state hashes.
Accepted limits: non-streaming Ollama/single-choice chat-completion triage, no semantic approval,
no automated split assignment, and no tool-controller execution. Reader/UI,
database migrations, publication rollback and the joint semantic gate are N/A
because the production request/decision paths are unchanged. The stopped run
must still pass its required repair/control gate before any restart.

Validation: the full repository suite passed after the transport extension
(80 test files, 963 tests, three skipped), as did the ingestion typecheck and
six focused inventory tests. The CLI also rejected an attempted output path
inside the live audit archive without creating that output.
