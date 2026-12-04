# Token budget per chapter (December 4, 2026)

Speed (local) and cost (hosted) are the same number: tokens per chapter.
This note records what the pipeline spends, the envelope the two targets
allow, and what that implies for the design. The measurements are from
closed-loop run e (`batched-20261204e`, inkling-2-mini on Ollama MLX,
Chapters 1–8).

## The book

1,430 chapters, 108,831 source blocks, 15.8M characters. That is roughly
4M tokens, or about 2.8k tokens (11k characters) per chapter. Chapters 1–8
are 9–15k characters each.

## What run e spends

Per chapter, excluding embeddings (Ch 1 was partly cache replays; the
Ch 8 total includes a failed attempt):

| Chapter | Input tokens | Output tokens | Of which component review | Model minutes |
|---|---|---|---|---|
| 2 | 2.20M | 132k | 44k | 81 |
| 3 | 3.06M | 198k | 73k | 114 |
| 4 | 3.62M | 165k | 53k | 118 |
| 5 | 2.38M | 143k | 42k | 85 |
| 6 | 2.30M | 149k | 72k | 88 |
| 7 | 2.04M | 142k | 68k | 87 |

That is about 700 times the chapter's own length in input and 45 times
in output.

Chapter 7, by operation (prefill and decode split from the raw Ollama
responses; output by field from the response bodies):

| Operation | Calls | Minutes | Output tokens | Where the output goes |
|---|---|---|---|---|
| component_review | 136 | 45.6 | 67.5k | 83% reasoning (225k chars), rationale |
| extraction (6 passes × 3 windows) | 18 | 21.1 | ~58k | evidenceQuote 19–26%, readerText 19–25%, JSON keys/syntax ~40% |
| identity_batched_window | 6 | 5.8 | 11.6k | meanings (`m`, `hm`) ~35% |
| identity naming (admission + heading) | 98 | 10.3 | 2.6k | prefill-bound: 365k prompt tokens, 0% reused |
| entity_digest / recap / editorial | 86 | 14.6 | 12k | prose |

Component review anatomy (Ch 7, 59 reviews, 2.3 calls each): the forced
`get_component_source` turn costs ~10 minutes of prefill, but most of that
prompt is reused by the next turn, so removing the turn alone saves only
~2.5 minutes. The cost is decode: ~600–1,200 reasoning tokens per decision
call (inkling must run with `think:low`; under `think:false` it reasons in a
discarded channel and can loop). 56% of reviews hold one candidate, because
every relationship is its own component.

## The envelope

**Hosted, $10 for the whole book** (≈ $0.007 per chapter). At Luna list
prices ($0.10 in, $0.50 out, $0.01 cached input per million tokens):

- Run e's volume costs ~$0.30 per chapter, ~$420 for the book. Output
  alone is ~$0.075 per chapter, ~$105 for the book.
- Reading the whole book once uncached costs ~$0.40. Writing structured
  output equal to the book's length costs ~$2.
- So a design that fits: each chapter read a handful of times uncached
  (prior context included), everything else served from a cached prefix,
  and total output around 1–1.5× the chapter's length, reasoning included.
  That is roughly 30–40× less output than today.
- DeepSeek v4.1 flash ($1.20 per million output) cannot fit at that output
  volume; Luna-class pricing is required.

**Local, 200× faster** means ~30 seconds per chapter. Inkling decodes ~65
tokens/s and prefills ~600 tokens/s, so 30 seconds is ~2k output tokens or
~18k uncached input tokens. That is not reachable with any design that
writes the knowledge out as text on this model. Realistic local ceilings:
~3–5× from call-graph changes now, ~20–50× from a chapter-prefix,
pointer-output design.

## What this implies

1. **Output tokens per chapter is the metric to optimize.** Report it with
   every A/B next to quality.
2. **No per-item reasoning.** Per-decision reasoning is the single largest
   output item (component review, ~37% of all output). Decisions that need
   reasoning should be batched so the reasoning is shared, or replaced with
   constrained single-call answers (`COMPONENT_REVIEW_SINGLE_CALL`, under
   test).
3. **One chapter prefix, many short questions.** Every per-chapter stage
   should send [constant instructions + chapter source] first and the
   task-specific part last, so the prefix is prefilled once locally and
   billed at the cached rate hosted. Naming (98 calls, 0% reuse) and
   component review (1.1M prompt tokens) are the largest prefill sinks.
   The Ollama MLX runtime reuses prefixes from 2,048-token checkpoints, and
   only when consecutive requests share them, so interleaving operations
   with different prompts defeats it.
4. **Pointers, not copies.** Evidence quotes copy source text back
   (~20–26% of extraction output), and JSON keys and syntax are ~40% more.
   Block IDs with short spans, and compact positional formats, cut extraction
   output without losing the mechanical span check.
5. **Read once.** Six extraction passes over three windows re-read the
   chapter 18 times; the recall pass's candidates are 41% exact duplicates.
   Fewer, broader passes over a shared prefix are the structural
   alternative.

## Status of the levers (December 4)

| Lever | State |
|---|---|
| Collapse exact duplicate claims before review | `CLAIM_DEDUPE_BEFORE_REVIEW`, default on (phase3 branch) |
| Bounded identity window request | `IDENTITY_BATCHED_REQUEST=decided` on Gateway models; inkling test queued |
| Reader prose after ingestion | existing `READER_BOUNDARY_CONTENT=0` plus backfill |
| Single-call component review | `COMPONENT_REVIEW_SINGLE_CALL=1` / `chapter`, replay queued on dev Ch 6 and 3 |
| Chapter-prefix layout for naming | not started |
| Evidence pointers / compact extraction output | not started (contract change across extraction, review and publication) |
