# Book-scale extraction and identity: new evidence and trials (2026-12-04)

Lane: incremental extraction, book-length coreference and alias resolution,
LLM ER batching, narrative memory, pointer citations, spoiler-gated KBs.
This memo builds on `lit-memo.md` and `research/` and does not repeat them.
Covered there: BOOKCOREF, MEI, IdentifyMe, LLM-CER, ComEM, BatchER, Gruenheid,
Graphiti, iText2KG/ATOM, MeReader, Kindle.

Two facts from our own docs shape the ranking:

- **Blocks are already sentence-sized.** 108,831 blocks over 15.8M
  characters is ~145 characters per block (my arithmetic). A block ID is
  about as fine as LongCite's sentence citations.
- **Identity recall is lost to omission, not retrieval.** The right prior was
  shown every time. 44/104 (Ch 2) and 32/144 (Ch 3) decisions had candidates
  but an empty `cmp`. Fifteen of 21 within-chapter pair omissions fell inside
  one window. The protagonist persona split is 64 of run d's 85 missed pairs,
  and that is a policy question. I found no literature on it (see the end).

## Top 3, ranked by expected impact ÷ effort

### 1. Evidence as pointers: block IDs for claims, "text + occurrence" for mentions, never character offsets

**What.** A claim cites `b12` or `b12–b13` and carries no `evidenceQuote`;
code renders the block text for review and publication. A name or
designation mention keeps its short text and adds an occurrence number
(`{"t":"Melissa","b":"b31","o":2}`), so code can resolve it to one exact
span. Code checks resolution exactly as it checks quotes today.

**Evidence.**

- *Strategies for Span Labeling with LLMs* (Semin, Dušek, Kasner; arXiv
  2601.16946, Jan 2026 / v2 Jul 2026; preprint, three authors,
  https://arxiv.org/abs/2601.16946).
  - Setup: four open models including **Gemma-4-31B-IT**, reasoning off.
  - Raw character offsets were the worst format on every task. Gemma NER
    hard F1: Index 53.1 vs Match 87.4, Match+occurrence 88.2, Tag 88.9.
  - On repeated spans (the synthetic CPL task), plain Match fell to 51.1.
    Adding an occurrence index raised it to 94.7.
  - Offsets worked much better when they were printed into the input.
    That is our case: block IDs are already in the prompt.
- *LongCite* (arXiv 2409.02897, 2024; https://arxiv.org/abs/2409.02897).
  - The context is numbered `<Ci>`, and the model cites `[k]` or `[a-b]`.
  - Prompted small open models did poorly on long-context QA: citation F1
    was 19.7 for Llama-3.1-8B and 40.4 for 70B, vs 65.6 for GPT-4o. The
    authors say open models often broke the citation format.
  - Our case is far easier: one ~3k-token chapter with visible block IDs.
- *SelfCite* (ICML 2025, https://arxiv.org/abs/2502.09604). Picking the
  longest citation raised recall but cut citation precision from 77.9 to 73.6
  and nearly doubled citation length (83.5 → 139.8 tokens). Coarser evidence
  has a real precision cost.
- *Show Your Work* (medRxiv preprint, Mar 2026, six authors, classification
  rather than extraction,
  https://www.medrxiv.org/content/10.64898/2026.03.03.26346690v1.full).
  - With frontier models, only 83.3–91.2% of required verbatim quotes passed
    a substring check.
  - The requirement itself lowered coverage, e.g. Gemini 3 Flash from 98.3%
    to 92.8%.
  - Character offsets are listed only as future work.

**Expected effect (my estimates).**

- **Speed and cost.** `evidenceQuote` is 19–26% of extraction output, about
  11–15k tokens per chapter in Ch 7. Pointers could save roughly 10–12k decode
  tokens: about 3 of extraction's 21 minutes locally, and ~$8 per book at
  Luna's output price.
- **Quality.** It removes a whole failure class: a quote that is not
  verbatim, or a one-word quote that occurs twice in its block. The Ch 3
  Melissa drop came from `hasUniqueExactEvidence`, and today
  first-occurrence selection guesses which occurrence was meant. With an
  occurrence number, the model makes that choice and code only resolves it.
- This refines the token-budget doc's `{block, start, end}` proposal. Do not
  ask the model for character offsets.

**Cheap offline trial.**

1. Reconstruct recorded extraction requests for 3 dev chapters and 2
   held-out chapters (`audit:trail --verify --request`).
2. Run two arms:
   - **A:** production contract, unchanged.
   - **B:** the same prompts with the pointer contract.
3. Run each 3×, or with the permutation control.
4. Measure:
   - output tokens and decode seconds per pass;
   - pointer resolution rate, including after one row-coordinate repair turn;
   - accepted-claim count and blocks covered after the existing component
     review;
   - wrong-owner rejects.
5. Named controls: the Ch 3 Melissa case and the recorded subject-binding
   fixtures.
6. Pass bar: ≥15% fewer extraction output tokens, no loss in accepted claims
   or block coverage, no new wrong-owner rejects, and zero unresolved
   pointers silently dropped.

**Risks and rule conflicts.**

- Whole-block evidence is coarser than a quote. Following SelfCite, check
  whether review starts accepting claims that only part of the block
  supports.
- The contract changes across extraction, review and publication. Gate it
  with a default-on flag whose `0` restores quotes.
- No rule conflict: resolving a pointer is exact string and position work.
  Support and ownership stay with the model.

### 2. Mark each referent inline in the identity window's source text

**What.** In the window request's source blocks, wrap each referent's span
in a handle tag, for example `<r23>Benson</r23>`, following BioELX's `<tgt>`,
or put the tag after the headword, CRAC-style. Keep the referent inventory
unchanged. This is presentation only: no new field, rule or pass.

**Evidence.**

- *BioELX* (Wang, Dima, Zhong, Staab; arXiv 2605.27380 v4, Nov 2026;
  preprint; biomedical, cross-lingual entity linking,
  https://arxiv.org/abs/2605.27380).
  - Marking the target mention inline raised R@1 for general LLM rerankers:
    Llama-3.1-8B from 26.4 to 44.9, Qwen3-8B from 41.2 to 77.9.
  - Caveat from the authors: general models often gave ties.
  - Every marker style beat no marker (e.g. 62.7 → 67.6 with `<tgt>`).
  - The stated cause is a model drifting to other salient words in the
    context.
- *LELA* (arXiv 2601.05192, https://arxiv.org/abs/2601.05192) reports the
  same failure in its error analysis: the selector attends to the wrong
  mention.
- *CRAC 2026 LLM track* (Bourgois, Seminck, Poibeau; arXiv 2605.16984,
  https://arxiv.org/abs/2605.16984).
  - It uses inline tags after the headword and renumbers entity IDs by first
    appearance.
  - On a 1B proxy, the headword format added +2.96 CoNLL F1 and renumbering
    +0.40. Both arms were fine-tuned, not prompted.

**Expected effect.**

- **Uncertain, and possibly small.** BioELX's baseline left the mention
  unmarked, while our model already gets each referent's quote and block ID.
- **Where a gain could come from:** co-location. Today the model must join
  `r23` in the inventory to a block far away in the prompt. Inline handles
  show which mentions sit next to each other, and same-window pairs are the
  dominant omission (15/21).
- **Cost:** near zero. The markers sit in the shared prefix and stay
  cacheable across a chapter's windows.

**Cheap offline trial.**

1. Rebuild the recorded window requests for the frozen Ch 1–21 evaluation set
   and run d/e Ch 1–8, with markers as the only change.
2. Run 3× each, or with the permutation control.
3. Measure:
   - the empty-`cmp`-with-candidates rate;
   - within-window pair omissions;
   - pairwise F1 against the Luna reference;
   - output tokens.
4. Controls that must not flip:
   - Klein vs Benson, and "Klein and Benson";
   - Original Klein vs Klein at Ch 10;
   - Church of Evernight vs Evernight Goddess.
5. Then run the joint gate.

**Risks.**

- v2's inline candidate names cut precision to 0.82 on gemma 26B. Any
  presentation change can buy recall with false joins, so watch the controls.
- Use marked text only in identity requests, never where verbatim quotes are
  copied.

### 3. Split "capability vs presentation" on identity recall before any more prompt work; if capability, fine-tune spoiler-safely on public literary coreference data

**What.**

- **First, a cheap gate.** Replay the identical recorded window requests on a
  stronger hosted model.
  - If hosted recall is far higher, the gap is model capability, and more
    prompt variants will not close it.
  - If hosted recall is similar, the contract or presentation is at fault.
- **Only if capability is the problem:** QLoRA-tune the local model on public
  literary coreference data (LitBank, FantasyCoref, BOOKCOREF silver).
  - That data is other books, so the model cannot memorize later
    *Lord of the Mysteries* facts.
  - Fine-tuning on our own book carries exactly that spoiler risk, which
    AGENTS.md flags.

**Evidence.**

- The CRAC 2026 system above fine-tuned Gemma-3-27B with QLoRA (4-bit, r64)
  and beat the strong CorPipe ensemble on the long literary dev sets:
  - LitBank 85.21 vs 83.25;
  - FantasyCoref 84.54 vs 82.77.
- The 2025 and 2026 shared-task findings say traditional systems still lead
  overall. Three of the four LLM systems in 2026 were fine-tuned
  (https://arxiv.org/abs/2605.21369;
  https://aclanthology.org/2025.crac-1.9/).
- IdentifyMe (covered): prompted open models under 10B are 20–30 points behind
  GPT-4o.

Taken together, prompting a mid-size open model is the weak configuration,
and task tuning is what closed the gap on literary text.

**Expected effect.** Potentially the largest recall lever, but at high effort.

**Cheap trial.**

- Run the hosted replay on ~40 recorded windows (Ch 1–8 plus held-out
  chapters), with the same controls and scoring as idea 2.
- Cost is well under $1 at Luna prices. It still needs Hayden's approval
  under AGENTS.md.

**Risks and conflicts.**

- Fine-tuning ties quality to one set of weights, which works against
  "model-agnostic".
- Within-document coreference is not cross-chapter card linking.
- Dataset licences and MLX LoRA support for the MoE are unverified.
- Benchmark and joint-gate cases must stay out of training.

## Extends earlier memo items (newer or stronger evidence only)

- **Idea 6 (consolidation).** Alper (arXiv 2605.25814, May 2026, preprint,
  structured records, GPT-5-mini) beat LLM-CER by 5–11 FP at equal budget.
  - Its LLM step is "choose one of the top 3 cluster representatives or
    none".
  - That query shape fits our rules. Its threshold-based label propagation
    does not, because it decides joins in code.
- **Card compactness (v8).** Replacing prior text with entity representations
  cost only 0.6 CoNLL F1 at 1.8× compression (Grenander et al., arXiv
  2510.14504, OntoNotes). This supports keeping cards small.

## Looked at, not useful for us

- **New incremental KG systems.** DIAL-KG (DASFAA 2026), SNAP-KG (ISWC 2026),
  EvolvingWorld, DREAM, Remember Me (Dec 2026) and CoSER's roster prompt
  either resolve identity by embedding thresholds or prompt wording, or
  report no measure of identity accuracy.
- **LINK-KG (ICKG 2025)** resolves coreference before extraction and reports
  45% less duplication than GraphRAG. The evidence is weak: 16 legal opinions,
  expert-judged, self-reported, no ground truth. Its Stage 3 also rewrites the
  source text, which conflicts with verbatim evidence.
- **xCoRe (EMNLP 2025).** Within-context clusters are merged across contexts.
  This is our shape, but it is a trained encoder with no LLM lesson.
- **Easy-first plus global proper-name propagation** (French full novels,
  CRAC 2025): +1.7 CoNLL F1. The gain comes from code merging equal proper
  names, which our rules forbid.
- **Transitivity repair** (TransClean, inconsistency-driven sampling). It
  fixes false positives. Our precision is about 1.0 and our losses are
  omissions.
- **Error propagation with noisy LLM oracles** (arXiv 2610.25739, theory, two
  authors). It finds pivot-first comparison orders optimal. Our card-based
  linking is already pivot-like.
- **ComoRAG (AAAI 2026) and memory-card systems** (TraceMem). These are
  query-time QA memory, not ingestion.
- **WHODUNIT** (single-author preprint). Accuracy drops under name swaps, with
  no numbers on the page. That is weaker support for the memo's name-swap
  test.
- **Personas and impersonation.** Conan (ACL Findings 2024) documents LLM
  character duplication in detective stories. Nothing published resolves
  disguises or personas.
- **Spoiler-aware or time-gated KBs.** I found nothing newer than MeReader,
  which gives no leakage numbers.
