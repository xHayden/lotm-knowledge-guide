# Literature memo: fewer calls, identity at book scale, testing (2026-12-04)

This memo builds on `research/` and does not repeat it. Already covered there:
BOOKCOREF, LlmLink, KGGen, EDC, ATOM, GraphRAG/gleaning, uncertainty-reduction
ER, entity serialization, Rating Roulette, and README §4's "validator batches of
10–30 candidates with only the cited evidence". Stage timings below come from
run d, Chapter 3 (`docs/identity-batched-windows-design-2026-12-02.md`,
Throughput section).

## 0. The arithmetic that bounds every option

Run d, Chapter 3: about 2.2M prefill tokens (56.5 min at ~650 tok/s) and about
254k decode tokens (65.1 min at ~65 tok/s). Those token counts are my
conversions from the measured minutes. A chapter is ~12.5k characters, about
3k tokens. So the pipeline prefills ~700× the chapter and generates ~80× it.
About 65k decode tokens (26%) were four runaway extraction attempts, which
6edc5b0 now splits.

- **A 200× target means ~36 s per chapter.** At 65 tok/s, 36 s is ~2,300
  output tokens. One compact record per claim (~150–300 claims × ~25 tokens)
  is already 4k–8k tokens, or 1–2 minutes of decode. On this machine, a
  pipeline that emits claims has a floor of roughly **5–7 min per chapter**:
  ~10–15k output tokens plus ~60–100k prefill. That is about 20–25× faster
  than today. Getting past it needs a faster runtime or hardware, or hosted
  parallelism for the stages that don't depend on earlier chapters (inference,
  not measured).
- **The $10 full-run target points the same way.** $10 / 1,430 chapters is
  ~$0.007 per chapter. Even at a hypothetical $0.05/M input and $0.20/M
  output, today's volume costs ~$0.16 per chapter (~$230 per run). Any hosted
  plan also needs 10–50× fewer tokens.
- **Decode is half the wall time and costs ~10× more per token than
  prefill.** Count output tokens per stage, not just calls.

A realistic near-term goal is about 15 min per chapter (~8×). That runs 1,430
chapters in about 15 days. Ideas 1–5 below get most of the way there.

## Ranked ideas (expected impact ÷ effort)

### 1. Batch component review: one call per ~20 claims, with each claim's cited block in the prompt and a compact no-think verdict

- **What.** Replace one agent invocation per component with source-ordered
  batches of ~15–25 claims. The batches share a byte-stable prefix: the
  chapter source and the frozen endpoint cards. Each claim carries its exact
  quote and block id, so the model makes no per-candidate source tool turn.
  Output is `[index, accept|reject|defer, ≤12-word reason]`. Keep the
  prior-facts tool only for claims that need it.
- **Evidence (measured).**
  - BatchER (ICDE 2024, https://arxiv.org/abs/2312.03987): batches of 8 cut
    API cost 4.3–7× on 8 entity-matching datasets with comparable F1.
    Diversity-based batching beat similarity-based batching, for example
    F1 80.7 vs 76.4 on Walmart-Amazon. Similar items in one batch drew
    similar answers.
  - BatchPrompt (ICLR 2024, https://arxiv.org/abs/2309.00384): batch size 32
    used 9–16% of the calls and 18–31% of the tokens. Accuracy moved −0.4 to
    +1.2 points (BoolQ 90.6→90.9, QQP 87.2→88.4, RTE 91.5→91.1), but only with
    permutation voting. Without it, accuracy depended on an item's position in
    the batch.
  - Batch Prompting (EMNLP 2023 Industry, https://arxiv.org/abs/2301.08721):
    up to 5× cheaper at batch size 6; accuracy falls as the batch grows,
    faster for long inputs.
  - MTI Bench (ACL 2024, https://aclanthology.org/2024.acl-long.304/):
    combining tasks in one call helped strong models (+7–12%) but not weak
    ones. This is the main risk for a 5B-active MoE.
  - DEER (https://arxiv.org/abs/2512.17776) chose 20 claims per verification
    call. Weaker evidence: one benchmark's configuration choice.
  - Practice: Graphiti's `nodes` prompt resolves all extracted entities in one
    call
    (https://github.com/getzep/graphiti/blob/main/graphiti_core/prompts/dedupe_nodes.py).
- **Stage and expected gain.** Component review: 39.8 min, the largest stage.
  Estimate ~4–8 min. ~300 verdicts × ~30 tokens is ~2.5 min of decode, and a
  cached prefix covers the source. This is README §4 with a measured cost
  attached. The identity-window controller pattern carries over: a coverage
  check and one row-coordinate feedback turn.
- **Risks.**
  - Position and contagion effects: order batches by source, not by subject.
    Run a permutation control (idea 7).
  - Your Ch 1 bounded-review replay showed that request size changes how
    strictly the contract is applied. Small batches applied it more strictly
    (8 rejections the 63-candidate request accepted). Calibrate batch size
    against that replay.

### 2. Fold naming admission into the identity windows and batch heading calls per chapter

- **What.** The window design already plans to replace admission with its own
  designation output. Do it. Then send all of a chapter's new-entity headings
  in one or two calls over the shared source prefix.
- **Evidence.** The batching results in idea 1. Your own trace: naming is
  16.5 of 17.9 min prefill with 0% cache reuse. Each call re-sends ~4k tokens
  that differ only in a short tail. That is exactly the shape the 2,048-token
  checkpoint cache can't reuse.
- **Stage and expected gain.** Naming: 17.9 → ~1–2 min. Effort is low and
  mostly removes code.
- **Risk.** Heading quality on homonyms. Validate against the existing naming
  replays.

### 3. Budget decode tokens: no-think on judgment stages, compact outputs, and check two anomalies

- **What.**
  - Use `think:false` wherever a stage is classification-shaped and
    well-specified. Where inkling forces hidden reasoning, cap it with a short
    budget.
  - Reference evidence by `{block, start, end}` or a short anchor, not a
    re-quoted sentence.
  - Drop free-text rationales the controller never reads.
- **Evidence.**
  - Measured, other tasks: thinking did not raise F1 on prompt-attack
    classification (https://arxiv.org/abs/2603.25176). It lowered F1 on legal
    clause extraction for Qwen3 4–14B (https://arxiv.org/abs/2508.03080).
    Small models lost accuracy from truncated thinking
    (https://arxiv.org/abs/2605.05573).
  - Concise CoT cut response length 48.7% with negligible loss, except
    GPT-3.5 on math (−27.7%) (https://arxiv.org/abs/2401.05618).
  - None of these is fiction identity work. Treat them as priors, not proof.
- **Two anomalies in your own numbers (my estimates).**
  1. Identity windows decoded ~36k tokens for 78 referents. That is ~460
     tokens per referent against the designed ~60.
  2. Entity digests took 10.0 min wall but only 5.1 min prefill+decode. Check
     for model swaps or load time.
- **Expected gain.** Cuts across review, identity and extraction. Likely 10–25
  min per chapter once combined with ideas 1 and 4.
- **Tension with idea 8.** Compact, reference-based outputs shrink the gain
  from prompt-lookup decoding. Choose one direction.

### 4. Ask "do we need this pass?" for extraction, from recorded traces (no model calls)

- **What.** For each of the 5 extraction passes on frozen chapters, count the
  unique records that survive review and publication and that no other pass
  produced. Drop passes with near-zero unique yield. Re-measure on one unseen
  chapter.
- **Evidence (weak and mixed).**
  - GraphRAG: 600-token chunks gave almost 2× the entity references of
    2,400-token chunks, and gleaning recovers part of that gap
    (https://arxiv.org/abs/2404.16130). Your chapters are already small,
    ~3k tokens in 3 windows.
  - DynamicNER: precision exceeded recall for every model, and unioning
    repeated extractions raised recall (https://arxiv.org/abs/2409.11022).
  - Turning gleaning off left downstream QA statistically unchanged
    (https://arxiv.org/abs/2601.00821).
  - FastFact (EMNLP 2025 Findings,
    https://aclanthology.org/2025.findings-emnlp.1295/) calls separate claim
    "checks and revisions" redundant with modern extractors. Chunk-level
    extraction matched human claim counts better than sentence-level.
  - LangExtract's widely quoted recall of ~85/93/96% for 1/2/3 passes is
    labeled an estimate. Do not use it.
- **Stage and expected gain.** Extraction: 37.9 min, ~22 without the runaway.
  Dropping two or three passes likely gives ~10–15 min. Effort: an audit
  script over existing traces.
- **Risk.** Recall loss on rare entity types. Keep passes whose unique yield
  is concentrated in kinds the reader needs.

### 5. Measure whether component review changes outcomes; if rarely, route only uncertain claims to review

- **What.** On frozen chapters, measure:
  - the review's reject/defer rate;
  - how many rejects are correct (a small hand-checked set);
  - how many are contract-scope rejects, like the Ch 1 "right hand" case.

  If review rarely changes outcomes, have extraction emit a support label and
  read its token logprob (Ollama ≥0.12.11 returns `logprobs`; the MLX runner
  is unverified). Review only low-confidence or high-stakes claims, such as
  identity edges. Under AGENTS.md this is allowed routing: a calibrated signal
  decides only where a model looks next.
- **Evidence.**
  - FastFact: pre-verification by the extractor plus a calibrated logprob
    threshold sends only uncertain claims to the verifier. Calls fall from
    N+M to N/w+pM, and it reports the best human alignment among baselines.
  - Kamoi et al. (TACL 2024, https://aclanthology.org/2024.tacl-1.78/):
    self-correction works when there is reliable external feedback, and
    prompted self-feedback mostly doesn't.
  - Stechly et al. (ICLR 2025, https://arxiv.org/abs/2402.08115):
    self-verification often made results worse.
  - DISC (https://arxiv.org/abs/2606.21724): CoVe and Self-Refine lowered
    precision, recall and F1 on GPT-4o.
  - Counter-evidence: self-verification with provenance improved clinical
    extraction (https://arxiv.org/abs/2306.00024).
  - Your review does see the source, so it is not purely intrinsic. It is
    still the same model judging the same evidence a second time.
  - Cascades: UCCI saved 31% on entity extraction
    (https://arxiv.org/abs/2605.18796). Savings fall off quickly as the
    escalation rate rises (https://arxiv.org/html/2610.23249v1).
- **Expected gain.** If review is mostly a no-op, the stage shrinks to a
  fraction. The bigger gain is design: one fewer stage to reason about.
- **Risk.** Logprob calibration is task-specific and needs held-out labels.
  Confidence must never publish or reject on its own.

### 6. Fix recall (0.6) with periodic consolidation of prior duplicates, not more per-mention conservatism

- **What.** Every K chapters, block prior entities (exact names, designations,
  embedding neighbours, co-occurrence). Then ask the model to partition small
  sets of ~6–10 entity cards into "same / different / insufficient". Write
  only reviewed, chapter-stamped `same_identity` proposals into the existing
  adjudication path. This is the missing consumer for `priorDuplicates`.
  Before this, check for each false split whether the right prior was in the
  window's candidate set. If retrieval misses dominate, fix what the model is
  shown, for example always showing the most frequent recurring entities, as
  in MEI.
- **Evidence.**
  - Incremental record linkage (VLDB 2014, https://doi.org/10.14778/2732939.2732943):
    incremental linkage drifts from batch quality unless clusters touching new
    data are revisited (merge, split and move). The revisiting algorithms ran
    far faster than batch linkage with similar quality.
  - LLM-CER (PACMMOD 2025, https://arxiv.org/abs/2506.02509): LLM clustering
    of record sets cut API calls 12–108× against pairwise matching. Accuracy
    held for sets of 4–9 and "markedly" declined past 9–10 records. Placing
    same-entity records next to each other helped.
  - ComEM (COLING 2025, https://aclanthology.org/2025.coling-main.8/):
    choosing among candidates is the most cost-effective strategy, and
    interactions between records are essential.
  - BOOKCOREF (https://aclanthology.org/2025.acl-long.1197/): the incremental
    Longdoc cache was most robust on full books. The authors chose precision
    first because false positives propagate. LLM filtering added +5.2
    precision.
  - Hierarchical merging leaks recall when chunk-level clusters drop
    singletons (https://aclanthology.org/2024.latechclfl-1.2/).
  - MEI (EMNLP 2024, https://aclanthology.org/2024.emnlp-main.652/):
    classifying mentions against given major entities generalizes better than
    open coreference.
  - Your data: the reviewed-duplicate union raised Ch 1–4 F1 from 0.718 to
    0.766 at P 0.99.
- **Stage and expected gain.** Identity quality: likely the largest reader-
  visible gain per call. Cost: ~1 call per ~8 cards every K chapters.
- **Risk.** False merges in persona and transmigration cases. Edges stay
  reversible and chapter-gated, and Hayden's persona page policy is
  unresolved.

### 7. Metamorphic tests in place of (most) repeat runs

- **Permutation as a marginality detector.** Re-run a frozen request with
  candidate, window or batch order permuted and map answers back. Decisions
  that flip are marginal. On runtimes where repeats are byte-identical (you
  measured this for inkling), three same-seed repeats measure nothing, and
  permutation recovers the signal.
  - Evidence: option reordering moved accuracy 13–85% on MCQ benchmarks
    (https://aclanthology.org/2024.findings-naacl.130/).
  - Selection bias is mainly token-prior bias
    (https://arxiv.org/abs/2309.03882).
  - BatchPrompt documents position effects within a batch.
- **Name-swap invariance.** Consistently rename proper names in a sample
  chapter and its prior cards to fresh strings. Identity decisions should be
  isomorphic. Popular books are memorized: fantasy and SF are 12 of GPT-4's 20
  most-memorized copyrighted titles, and memorization tracks web presence
  (https://aclanthology.org/2023.emnlp-main.453/). LOTM is very
  popular, so a decision that changes under renaming is using book memory.
  That is a spoiler and validity risk that chapter gating can't catch.
- **Batch independence.** A referent's decision should not change with its
  window companions. Sample-compare batched against single decisions.
- **Also relevant.** CheckList's invariance and directional tests
  (https://aclanthology.org/2020.acl-main.442/). For Jev specifically,
  JevBench (https://arxiv.org/abs/2611.31533) found batch independence
  mostly held but complement additivity failed broadly. It is a single-author
  preprint.
- **Effort.** Low, because harnesses already rebuild exact requests. These
  tests also validate ideas 1–2.

### 8. Prompt-lookup (n-gram) speculative decoding (runtime only, conditional)

- **What.** The runtime drafts tokens by copying from the prompt. Under greedy
  decoding the output is unchanged, so it is model-agnostic.
- **Evidence.**
  - The author reports ~2.4× on summarization and context QA and 2–4× on
    input-grounded tasks (https://github.com/apoorvumang/prompt-lookup-decoding).
  - n-gram drafting beats EAGLE when input/output overlap is high
    (https://arxiv.org/abs/2601.11580).
  - 12× on grammar correction (https://arxiv.org/abs/2612.01605), where the
    output is mostly a copy.
- **Status.** Supported in vLLM, transformers and llama.cpp. Not in MLX:
  mlx-lm#851 is open
  (https://github.com/ml-explore/mlx-swift-lm/issues/425). Ollama: not known
  to support it; verify.
- **Expected gain.** ~1.3–2× on extraction and review decode only if outputs
  keep copying quotes.
- **Risks.**
  - Changing runtime invalidates byte-identity assumptions and the joint gate.
  - Interaction with grammar-constrained decoding is unknown.
- Rank it below ideas 1–5 unless a runtime change is happening anyway.

### 9. Question requirements (cheap discussions, not code)

- **Regenerate digests and articles less often.** For low-salience entities,
  regenerate at material change or every K chapters. The reader still sees
  the latest snapshot at or before chapter N, so it stays spoiler-safe, only
  staler. Digests and editorial are ~15 min per chapter. Rebuilding from
  claims is right: LLM-rewritten memory degraded with continued
  consolidation, and keeping raw episodes doubled accuracy in the authors'
  stream setting (https://arxiv.org/abs/2605.12978; agentic ARC tasks, a far
  domain).
- **Identity-card history.** The ≤20-word `m` history fed back into cards is
  a small loop of rewritten memory. Watch it for drift.
- **Fine-tuning a small matcher is supported.**
  - AnyMatch, a fine-tuned small model, came within 4.4% F1 of GPT-4 at
    3,899× lower cost (https://arxiv.org/abs/2409.04073).
  - Follow-up work found fine-tuned small models on par with prompted LLMs,
    with mixed cross-domain transfer.
  - IdentifyMe shows sub-10B open models 20–30 points behind GPT-4o (81.9%)
    on hard long-narrative mention resolution
    (https://arxiv.org/abs/2411.07466). Prompting alone won't close that gap.

## What the field does that you should not copy

- **Incremental KG systems resolve identity cheaply and deterministically.**
  - LightRAG merges entities by exact or normalized name
    (https://github.com/HKUDS/LightRAG/issues/1323). Its issue thread notes
    that one wrong merge cascades.
  - iText2KG and ATOM merge at embedding cosine ≥0.7–0.8
    (https://arxiv.org/abs/2409.03284).
  - Graphiti/Zep (https://arxiv.org/abs/2501.13956) retrieves candidates by
    hybrid search and asks an LLM to deduplicate per entity. Its bi-temporal
    edges (valid time vs transaction time) match `temporal-knowledge-graphs.md`.
  - None of them handles personas, transmigration or homonyms, and none
    reports identity accuracy. On identity, the project is ahead of GraphRAG
    and its successors. Use them only for cost patterns.
- **Bigger extraction chunks** to save calls: GraphRAG measured the recall
  loss.
- **Parallel slots**: measured at 1.03×. Closed.

## Prior art: reading-progress-aware companions

- **Kindle "Ask this Book"** (Dec 2025, US iOS;
  https://www.macrumors.com/2025/12/15/kindle-app-ios-gains-in-book-ai-chatbot/)
  answers questions up to the reader's position, with an opt-in whole-book
  mode. Kindle Recaps' "Story So Far" does the same for summaries. Both
  generate at query time. Neither publishes a precomputed per-entity wiki,
  and neither discloses its methods or evaluation.
- **Coppermind** has no per-reader spoiler mode, only spoiler tags and a
  date-based "Time Machine" (https://coppermind.net/wiki/Help:Spoilers). This
  is closest to your chapter snapshots, but keyed to edit date.
- **MeReader** (https://arxiv.org/abs/2611.18513) does progress-aware RAG on
  device. Its abstract claims no leakage but gives no leakage numbers.
- **Several GitHub "spoiler-free companions"** filter retrieval by chapter.
- I found no published system that does progress-aware identity, where an
  alias or persona reveal stays hidden until its chapter. Your differential
  noninterference test is stronger than anything published.

## Evidence-quality caveats

- Most batching and ER numbers come from product and citation records, QA, or
  NLI with GPT-3.5/4-class models, not fiction with a 5B-active local MoE. MTI
  Bench suggests weaker models gain less from batching.
- Many 2026 items cited here are arXiv preprints: DISC, UCCI, JevBench,
  MeReader, the memory-consolidation paper and the PLD-for-grammar paper.
  Treat them as leads.
- Figures attributed to Gruenheid et al. come from the paper's abstract and
  text. I did not reproduce their tables.
- Every model-facing change above still needs AGENTS.md's replay and controls.
  Batching especially, since position effects are documented.
