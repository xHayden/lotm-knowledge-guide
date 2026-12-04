# Research memo: semantic-operator systems, cascades, batching and caching (2026-12-04)

Extends `lit-memo.md`. Stage numbers: `token-budget-2026-12-04.md` (run e,
Ch 7). "(est.)" = my arithmetic. Sources checked on arXiv/docs pages; most 2026
items are preprints with self-reported numbers.

## 1. Top 3, ranked by impact ÷ effort

1. **Draft twice, think only on disagreement.** A cascade for component review.
2. **Order requests by shared prefix,** and cap how many calls carry the prefix
   in hosted runs.
3. **Shrink extraction output inside constrained JSON.** Use pointers and short
   keys, not a new notation.

## 2. Details

### Idea 1: Draft twice, think only on disagreement

**What it is.**

- Run the cheap batched review twice on the same claims, in two different
  orders, at the lowest reasoning setting that stays stable. This is the
  single-call arm already under test.
- Each item returns a verdict enum plus owner and endpoint handles.
- Code compares the two drafts by exact equality:
  - Items where they agree keep that verdict.
  - Items where they differ go to today's think-mode review: one component per
    prompt, over the cached chapter prefix.
- **Variant B** also escalates every agreed *reject*. A wrong reject is the
  costly error under "never drop a real claim".
- **Optional.** The draft *names* the owner from the referent list rather than
  confirming it (a hand-made Task Cascades surrogate).

**Evidence.**

- **Judged in Company** (arXiv 2610.40241, 29 Oct 2026; 2-author preprint).
  This is the closest setting to ours.
  - Models and setup: Qwen3 4B–32B, Gemma-4-E4B and Gemma-4-31B,
    Granite-3.3-8B, GLM-4 9B and 32B; greedy decoding; batches of 25.
  - Between random batch partitions, 11–22% of harm and grading decisions
    changed for the 4–9B models, and 6–15% for the 14–32B models.
  - AUROC moved only −0.033 to +0.010.
  - Voting over nine permutations still left 52–60% of the flips.
  - Items the model was unsure of flipped 14–38%; items it was sure of still
    flipped 6–21%.
  - The authors' advice is to grade ambiguous items one per prompt, with a
    cached prefix. They also caution that a disagreement is not proof of an
    error.
- **DART** (arXiv 2606.23181, EMNLP 2026 Findings).
  - Method: two no-think drafts. If they agree, answer; if not, think.
  - Result: 32–73% fewer thinking tokens, with accuracy held or improved in most
    settings.
  - Scope: models from 0.6B to 32B, but only on math and code.
- **Cortex AISQL** (arXiv 2511.07663, SIGMOD 2026 industry; vendor
  self-report): a Llama3.1-8B proxy before a Llama3.3-70B oracle was 2–6×
  faster at 90–95% of oracle quality.
- **Cascadeability** (arXiv 2611.23898, Nov 2026 preprint).
  - Setup: Qwen 3.6 27B and Gemma 4 12B as oracles, smaller models as proxies,
    no chain of thought.
  - The proxies overestimated their own confidence.
  - Thresholds needed recalibrating for each workload, against a labeled set of
    10% of the data.
  - This is the reason to route on agreement, which needs no labels and no
    logprobs, rather than on confidence.
- **Run-to-run variance** (arXiv 2610.13823, Oct 2026; 2-author preprint): at
  temperature 0, 0.07–10.2% of rows changed across five runs; a row's decision
  margin and reasoning length predicted whether it would change.

**Expected effect (est.).**

- Today, review takes 45.6 min and 67.5k output tokens.
- With escalated fraction *e*, review takes about 3 + 45.6·*e* min.
- At *e* ≈ 0.2, a rate suggested by the flip rates above, that is about 12 min.
- Variant B (*e* ≈ 0.45, since 34% of verdicts are rejects) takes about 24 min.
- Agreed items lose their think-mode check. That loss is exactly what the trial
  measures.

**Trial.**

- Add a second arm to the queued Ch 3/6 single-call replays. Keep the request
  bytes the same, with the claims in reversed or seeded-shuffle order.
- Measure:
  1. the exact-agreement rate between arms, which gives *e*;
  2. on agreed items, concordance with the recorded production verdicts, by
     class, with the disagreements hand-checked;
  3. on escalated items, how stable production's own verdicts are across 3
     runs;
  4. total output tokens and minutes.
- Zero-call side check: does recorded reasoning length predict flips in the
  existing 3× batteries?
- Controls: the Ch 1 bounded-review cases that flipped with request size must
  land in the escalation set, and clear-cut accepts must not.
- Pass when agreed-set concordance is at least production's own repeat
  self-agreement.

**Risks and rules.**

- Routing is exact equality on model-emitted enums and handles, which is
  mechanical. Every verdict still comes from a model.
- Two drafts from the same model share its biases. A stable wrong answer passes,
  as the 6–21% flips on "sure" items suggest.
- If repeats are byte-identical on this runtime, item order is the only source
  of variation, so the cascade may escalate too little.
- It needs a default-on flag, controls and the joint gate.

### Idea 2: Order requests by shared prefix

**What it is.**

- **(a) Reorder.** Sort a chapter's independent requests, in dependency order,
  so that calls sharing a static prefix run back to back. No request bytes
  change.
- **(b) Layout.** Put the static instructions and chapter first and the
  per-item part last. This is already planned for naming.

**Evidence.**

- **Liu et al.** (arXiv 2403.05821, MLSys 2025 poster). The setting is one call
  per table row, which matches our many short per-item calls.
  - Reordering requests, and the fields inside them, cut job completion time by
    up to 3.4× on Llama 3.
  - Under OpenAI/Anthropic cache pricing, it saved 32%.
  - The greedy algorithm (GGR) added a 1.8–3.0× gain over caching in the
    original order.
- **Silent and Costly** (arXiv 2610.34817, ICSE 2027).
  - Across 120 caching pull requests in 10 agent systems, caching was often
    misconfigured or miscounted, mostly without any visible error.
  - So check the ledger's cached-token counts against the provider's usage
    fields.
- **UDA-Bench** (arXiv 2510.27119).
  - Systems that sent only "relevant chunks" lost accuracy.
  - On short documents, chunking cost more tokens than sending the whole
    document.
  - So keep the whole chapter as the shared prefix.
- **Hosted arithmetic (est.).**
  - $10 / 1,430 = $0.0070 per chapter.
  - Chapter 7 made about 344 calls. With a ~3k-token cached prefix on each,
    prefix reads alone come to about $0.010 (≈1.0M tokens × $0.01/M), more than
    the whole chapter budget.
  - Hosted plans therefore need about 70 or fewer prefix-carrying calls per
    chapter. That favors idea 1's batching and folding naming into the windows.

**Expected effect (est.).**

- Naming: 365k prompt tokens with 0% reuse, 10.3 min.
- Reusing one 2,048-token checkpoint per call saves about 200k tokens, or about
  5 min per chapter.
- If naming gets folded into the windows, apply the same method to escalated
  review calls and digests.

**Trial (zero model calls).**

- Extend `prefix-share.mjs` into a simulator. For each call, count as reusable
  the prefix it shares with the preceding request, rounded down to a 2,048-token
  multiple.
- Compare three orderings:
  - the recorded order;
  - a regrouped order that respects dependencies;
  - the regrouped order plus layout (b).
- Control: the simulator must reproduce the runtime's measured cache counts for
  the recorded order.
- Then run one live A/B of (a). Layout (b) changes request bytes, so it needs
  the replay gate.

**Risks.**

- Dependent calls keep their order; key order is model input; checkpoint
  behavior may change between Ollama versions.

### Idea 3: Shrink extraction output inside constrained JSON

**What it is.** Keep schema-constrained JSON, but:

- replace copied quotes with block and span pointers;
- replace long keys with short or positional ones;
- avoid TOON-style notations.

**Evidence.** None of these studies is about fiction extraction.

- **TOON vs JSON** (arXiv 2603.03306; single author): plain JSON was most
  accurate; constrained JSON used fewest tokens but showed "significant
  degradation for some models"; TOON's prompt overhead cancelled its savings on
  short outputs.
- **Notation Matters** (arXiv 2605.29676; 2 authors; five open-weight models).
  - TRON: −27% tokens at up to −14 pp accuracy.
  - TOON: −18% tokens at about −9 pp, with parsing failures.
- **Are LLMs Ready for TOON?** (arXiv 2601.12014): structural correctness
  dropped when a model lacked native support for the format.

**Expected effect (est.).**

- Chapter 7 extraction produced about 58k output tokens: quotes were 19–26% and
  keys and syntax about 40%.
- Pointers plus half the syntax would save about 22–26k tokens. That is 6–7 min
  per chapter locally, or about $0.012 per chapter hosted.
- That hosted saving alone exceeds the per-chapter budget, so a hosted run
  requires this change.

**Trial.**

1. With zero model calls, re-serialize the recorded Ch 2–7 outputs into
   candidate schemas and count tokens with the production tokenizer.
2. Replay about 20 extraction requests, 3 runs each, under the smallest schema
   that keeps every field. Measure:
   - parse validity;
   - output tokens;
   - exact match on block, span, subject handle and predicate.
3. Control: the same replay with the current schema.

**Risks.**

- This is a contract change across extraction, review and publication.
- Small models may depend on descriptive keys.
- It cuts against prompt-lookup decoding (lit-memo idea 8).

## 3. How this bears on ideas already listed

- **Fusing extraction passes (lit-memo idea 4).**
  - MOAR (arXiv 2512.02289) is the DocETL optimizer. Of its 29 Pareto-optimal
    pipelines, only 4 used fusion or reordering.
  - Their savings came mostly from switching models (in 25 pipelines, never as
    the only change), clearer instructions (13), chunking (11) and compressing
    the input with code (9).
  - DocETL (PVLDB 2025) found that splitting legal extraction into 21 focused
    maps raised recall from 0.43 to 0.72, at higher cost.
  - So measure each pass's unique yield before fusing passes.
- **Hosted model choice.** The best model varied by workload in MOAR, and
  Palimpzest (UDA-Bench) mixed GPT-4.1 and nano by attribute difficulty. Pick
  per stage by replay.

## 4. Looked at, not useful, and why

- **Clustering, sampling and voting** (arXiv 2603.04799): code assigns labels
  through embedding clusters. That is code making the language judgment.
- **Semantic Bloom filters and pruning** (JEVDB, arXiv 2610.02046; FDJ, arXiv
  2512.05399): code rules out non-matches before any model sees them.
- **Logprob-threshold cascades:** LOTUS (2407.11418), BARGAIN (2509.02896,
  SIGMOD 2026, up to 86% cheaper), and DocETL resolve's new `cascade` option
  (`label_budget` 400; worth passing to the entity-resolution lane). They need a
  stronger oracle, labeled calibration and per-workload recalibration, and
  logprobs from the MLX runtime are unverified. Revisit only with a hosted
  oracle.
- **Automatically built Task Cascades** (2601.05536, SIGMOD 2026; 36% cheaper
  than model cascades). In the independent Cascadeability study they used
  2.9–12.3× the oracle's tokens and 8.9–93.1× its latency. Hand-design one
  surrogate instead.
- **Plan optimizers as tools** (DocETL/MOAR; Abacus, 2505.14661, PVLDB 2026,
  self-reported 10.8× cheaper than the next best). They search stateless
  operators using labeled data and paid agents. MOAR used gpt-5 as its rewrite
  agent; of four open-model agents tried, the two smaller ones failed. Use their
  findings, not the tools.
- **ZenDB** (2405.04674) and **Aryn Sycamore/Luna** (2409.00847, CIDR 2025):
  templated-PDF indexing, PDF parsing and query planning; nothing for narrative
  identity or token cost.
- **SemBench** (2511.01716) and **ELT-Bench** (2504.04808): benchmarks of other
  tasks. One lesson carries over: 21% of SemBench's text results changed quality
  between executions (2610.13823), so single-run comparisons are unreliable.
- **Formal cost–accuracy planning** ("When Plans Change Answers", 2610.08089,
  single author, simulation only; Stretto, 2602.04430). One idea worth taking:
  send escalations first to high fan-out decisions such as identity edges.
- **Batch-size studies on frontier APIs** (2604.03684; SEMA-SQL, 2604.23477):
  they report aggregate accuracy only, which Judged in Company shows hides
  decision flips. Don't size batches from them.

## Sources

Every arXiv ID above resolves at `https://arxiv.org/abs/<id>` (for example
https://arxiv.org/abs/2610.40241). Other pages:

- DocETL resolve `cascade` docs: https://ucbepic.github.io/docetl/operators/resolve/
- Liu et al. MLSys 2025 poster: https://mlsys.org/virtual/2025/poster/3261
- DocETL in PVLDB 18(9): https://doi.org/10.14778/3746405.3746426
- Abacus in PVLDB 19(5): https://www.vldb.org/pvldb/vol19/p1060-russo.pdf
