# Research memo: cheap, reliable claim verification (2026-12-04)

This memo extends `lit-memo.md` and does not repeat it. That memo already
covers batching (BatchER, BatchPrompt, MTI Bench), no-think priors, FastFact
logprob routing, cascades, self-verification limits, and permutation and
name-swap tests. Everything below is newer evidence, or evidence that changes
one of those recommendations. Numbers marked *(mine)* are my own arithmetic
from `token-budget-2026-12-04.md`, not measurements.

## Top 3 trialable ideas (expected impact ÷ effort)

### 1. One cached chapter prefix, one claim per request, one label token per answer

**What it is.** A refinement of the planned single-call trial, in four parts:

- **Shared prefix.** Every review request starts with the same bytes:
  instructions plus chapter source. No per-component source.
- **Tail.** Exactly one claim: readerText, quote and block id, and the
  component's endpoint cards.
- **Answers.** Typed questions, each answered by one constrained label token:
  supported (y/n), owner (a letter for one of the cards, or "none"), and
  endpoints (y/n). No rationale field and no reasoning.
- **Signal.** Read `top_logprobs` at each label position.

Do not put several claims in one request.

**Evidence.**

- **Judged in Company** (arXiv 2610.40241, Oct 2026; two authors, TUM;
  preprint; https://arxiv.org/abs/2610.40241).
  - Setting: 2,000 items × 3 graded tasks; nine open 4–32B models, including
    Gemma-4-E4B and Gemma-4-31B.
  - Five items per prompt changed **9–16%** of individual decisions compared
    with grading each item alone. Fifty items per prompt changed **12–23%**.
  - Aggregate AUROC moved only −0.033 to +0.010, so accuracy-only validation
    would not see the change.
  - Gemma-4 was among the most batch-sensitive. A new random partition changed
    13% of its harm decisions.
  - Confident items still flipped 6–21%.
  - Renaming JSON keys flipped only 0.3–3% of single-item decisions.
  - The authors' cost model: when cache reads are nearly free (self-hosted),
    isolating items with a cached prefix costs about the same as batching.
  - This weakens lit-memo idea 1 (batches of ~20) for the local path.
- **Decido-1** (Hugging Face card, ~late Nov 2026; self-reported; the GitHub
  link returns 404; https://huggingface.co/decido-ai/decido-1-26b-a4b).
  - A LoRA on Gemma-4-26B-A4B, the same size class as ours.
  - It reads the document once, then answers each typed question from the
    cache using next-token probabilities over single-token labels.
  - Speed: 1.1 s on M4 Pro Metal for a 1k-token document with 5 questions.
  - The LLM-AggreFact leaderboard (https://llm-aggrefact.github.io/) lists it
    at **78.5**. For comparison: Bespoke-MiniCheck-7B 77.4, GPT-4o 75.9,
    Jev 1.13.0 78.7.
  - Caveat: it was trained on the train splits of the benchmarks it reports.
    Its own mean falls from 85.4 to 82.0 without them. It has no fiction
    evaluation.
  - Use it as proof that this answer format works at this model size, not as
    proof of accuracy on our task.

**Expected effect.**

- **Decode.** About 1–3 tokens per verdict, against 600–1,200 today. That is
  most of component review's ~67k output tokens per chapter.
- **Local time *(mine)*.**
  - Assume ~150 questions per chapter.
  - Each request re-prefills its tail plus whatever lies past the last
    2,048-token checkpoint. That is ~1–4 s per question, or ~3–9 min per
    chapter, against 45.6 min.
  - Send review requests consecutively so the checkpoint survives.
- **Hosted caveat *(mine)*.**
  - Isolation re-reads the prefix every time: 150 × ~4.5k tokens at Luna's
    cached price is ≈ $0.007 per chapter. That is the entire $10 envelope.
  - Hosted runs should therefore batch the confidently unambiguous items
    (the paper's rule: batching wins once c_cache > 1/k) and isolate only
    uncertain items (idea 2).

**Cheap offline trial.** Use recorded components from two dev chapters and one
held-out chapter.

- **Arms.**
  - Control: the recorded reasoning verdicts.
  - (B) Isolated single-label requests.
  - (C) The planned per-component constrained call.
  - Optional (D): Decido-1 behind its Jev-compatible local server, if the
    existing Jev client can reach it.
- **Labels.** Hand-label 150–250 candidates, stratified by accept,
  wrong-owner reject, support reject, and defer.
- **Measure.**
  - Per-facet accuracy, plus agreement with the control.
  - Output tokens and wall time per chapter.
  - Flips across ≥3 replays and across card-order permutations.
  - For C against B: how often verdicts change with component companions.

**Risks and rules.**

- The verdict is the model's. Code reads only label tokens and logprobs.
- Removing reasoning may hurt ownership, because ownership often needs
  coreference. Idea 2 is the guard.
- Option letters carry position bias. Decido itself reports 4.8% flips under
  option reordering. Keep the permutation control.

### 2. No-think first; escalate only low-margin items to the existing reasoning reviewer

**What it is.** Use idea 1's label-probability margin as a routing signal.

- Above a calibrated threshold, the no-think verdict stands.
- Below it, the unchanged reasoning reviewer decides.
- Calibrate first against agreement with the current reviewer. Recorded runs
  supply that for free. Then check against the hand labels.

**Evidence.**

- **Thinking helps small models on grounded checks, unevenly**
  (arXiv 2601.09734, Dec 2025; preprint; https://arxiv.org/abs/2601.09734).
  - Context-grounded hallucination detection, macro-F1: Qwen3-4B 64.9 → 76.7
    with reasoning; Qwen3-32B 74.1 → 81.7. Runtime was ~1.8×.
  - Gains were concentrated in numeric and multi-hop sets: FinanceBench +26
    and DROP +24 on the 4B model.
  - On HaluEval, the gain was +1.5 for 4B and −3.3 for 32B.
  - So do not drop reasoning everywhere. Route it.
- **CoT helps mainly on math, logic and symbolic tasks** (Sprague et al.,
  ICLR 2025, https://arxiv.org/abs/2409.12183).
- **Trust or Escalate** (Jung et al., ICLR 2025, https://arxiv.org/abs/2407.18370).
  - Raw predictive probabilities were overconfident: ECE 0.217 for
    GPT-4-turbo and 0.374 for Mistral-7B.
  - Thresholds were set by fixed-sequence testing on 392–500 calibration
    items.
  - The Mistral-7B → GPT-3.5 → GPT-4 cascade reached 80.2% human agreement at
    77.6% coverage, for 21.5% of the GPT-4-only cost. The weaker cascade cost
    12.6%.
- **RACER** (arXiv 2605.10805, May 2026; preprint). Routing between the
  thinking and non-thinking modes of the same Qwen3 judge matched or beat
  all-reasoning accuracy at about half the cost. Caveats: pairwise judging,
  and the router is learned rather than logprob-based.
- **SLMJury** (arXiv 2606.07810; preprint).
  - In reasoning-budget sweeps, most judges scored worst at 64–256 tokens and
    plateaued by 512.
  - Thinking mode moved accuracy by at most 2.5 points, except for the
    smallest model.
  - Implication: if escalations keep reasoning, a ~512-token cap is
    defensible; a short cap is the worst setting.

**Expected effect.** If 70–85% of items clear the threshold, reasoning decode
falls by that share. Review drops to roughly 5–15 min per chapter locally
*(mine)*, and escalated items keep today's quality.

**Trial.**

1. From arm B's logs, plot reliability against reviewer decisions and against
   hand labels.
2. Choose the threshold on the dev chapters, for example ≥97% agreement on the
   confident set and zero confident accepts among hand-labeled wrong-owner
   claims.
3. Test on the held-out chapter.
4. Report the escalation rate and the residual disagreements by facet.

**Testing bonus.** The same margins can replace part of the repeat-run rule.

- Greedy flips concentrate where the top two tokens nearly tie (Yuan et al.,
  NeurIPS 2025, https://arxiv.org/abs/2506.09501).
- Temperature-0 drift comes from kernels that are not batch-invariant,
  including KV-cache and chunked-prefill layout (Thinking Machines, Sep 2025,
  https://thinkingmachines.ai/blog/defeating-nondeterminism-in-llm-inference/).
  - Their test: 80 distinct completions out of 1,000 at temperature 0.
  - With batch-invariant kernels: 1 distinct completion.
- My hypothesis, untested: local flips on byte-identical requests track
  warm versus cold prefix state.
  - Test: replay known flippers 8 times cold and 8 times warm.
  - If confirmed, replays should fix cache state, and the logprob margin
    becomes the marginality measure.

**Risks.**

- A confident no-think reject is still a model judgment, so it is permitted.
  It stays reversible through the ledger.
- Calibration is specific to the prompt, model and runtime. Refit it after any
  change.
- Check that the Ollama MLX runner returns logprobs.
  - The native API has done so since 0.12.11 (per LiteLLM issue #54977).
  - It reports only the top-K tokens (ollama #18579). That is fine for 2–5
    labels.
  - The MLX runner is unverified.
- Some hosted providers expose no logprobs.

### 3. Ask ownership blind: "which entity is this about?", not "is this about X?"

**What it is.** This targets the owner facet, which accounts for 60–70% of
rejects.

1. Show the claim, its quote and block, and the candidate cards plus a "none
   of these" option. Do not show the extractor's subject assignment.
2. The model picks one.
3. Code compares the picked handle with the extractor's handle by exact
   equality.
4. A mismatch routes the claim to the reviewer, carrying the picked owner as
   context.

**Evidence.**

- **Same-model verification is weaker** (Lu et al., ICLR 2026 workshop,
  https://arxiv.org/abs/2512.02304; 37 models, 9 benchmarks). Verification
  across model families beat self-verification and same-family verification.
  Its benefit shrank as solver and verifier grew more similar. Our reviewer is
  the extractor's own model.
- **Generating beats choosing among options** (Chandak et al. 2025,
  https://arxiv.org/abs/2507.02856). Answering without seeing the options, then
  matching, beat multiple-choice evaluation. Small matchers reached
  near-human agreement. This is an analogy, not our task.
- **Yes/no bias is model-dependent and often leans "no"** (Braun, Findings of
  EMNLP 2025, https://arxiv.org/abs/2509.08480; arXiv 2607.27405, 29 models).
  A choice question avoids that prior.
- I found no paper that measures subject-binding verification in fiction.

**Expected effect.** One label token per claim. A disagreement is a strong,
mechanical routing signal, and the picked owner gives the existing owner stage
something to act on.

**Trial.**

- **Cases.** Recorded wrong-owner rejections, plus an equal number of accepted
  controls. Include same-name, persona and unnamed-referent cases.
- **Arms.** Blind choice against the current "is it about X" framing. Both
  run without reasoning and answer with a single label.
- **Repeats.** Each case 3 times, with permuted card order.
- **Score.** Detection of known wrong owners, and false alarms on controls.
  Score at entity level, per AGENTS.md.

**Risks.**

- Option-order bias.
- The true owner may be missing from the cards. "None" must route, not
  reject.
- Do not mask names in readerText. That would make code decide which phrase is
  a designation.

## Looked at; not useful now

- **Small trained checkers.**
  - Models and LLM-AggreFact scores:
    - MiniCheck-Flan-T5-L (0.8B): 75.0.
    - FactCG-DeBERTa-L (0.4B): 75.6.
    - Bespoke-MiniCheck-7B: 77.4 (CC BY-NC).
    - ThinknCheck (1B; arXiv 2604.01652): 78.1, but 57.5 without its trained
      reasoning.
  - Why not now:
    - They check a sentence against a document, with no entity cards, so they
      cannot separate homonyms or personas.
    - They were benchmarked on news, dialogue and RAG, not fiction.
    - Ownership, the dominant failure here, is outside what they check.
  - Possible later use: pre-screening the support facet only.
- **GauntletScore** (arXiv 2611.22027). Three readers from different providers
  reach 79.5 on LLM-AggreFact. That roughly triples cost.
- **Distilling the pipeline's own decisions** (online cascade learning, Nie et
  al., ICML 2024, https://proceedings.mlr.press/v235/nie24a.html). It matched
  the LLM's accuracy at up to 90% lower cost on 4 benchmarks. Revisit once
  idea 2's calibration set exists. Reviewer verdicts are not gold, and the
  training-approval gates apply.
- **Single-call long-form verification** (VeriFastScore). It needed
  fine-tuning; few-shot prompting failed.
- **Reasoning reuse** (thought templates, QReason). Built for multi-hop and
  math work. Our equivalent is the shared prefix.
- **Format and constraint taxes** (arXiv 2604.03616; arXiv 2605.26128, single
  author). They hit reasoning tasks and sub-3B models. Classification-shaped
  answers are the least affected case (Tam et al. 2024; arXiv 2610.35328).
  Only implication: label first, no rationale field.
- **Inverse scaling in test-time compute** (TMLR 2025). Supports capping
  reasoning, not removing it.

## Caveats

- Most 2026 items are preprints. Decido-1's numbers are self-reported by an
  organization I could not identify.
- None of the cited work uses fiction, and none measures subject binding.
- Every arm above still needs AGENTS.md's replay with controls and ≥3 runs.
