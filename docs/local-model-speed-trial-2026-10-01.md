# Local model speed trial

Hayden asked for faster local text models because the configured
`gemma4:31b-mlx` is too slow for useful chapter ranges. This records an offline
comparison on September 30 – October 1. No production configuration, prompt,
corpus row, cache, or [pipeline map](./pipeline.md) behavior changed, and no
candidate is approved. Benchmark and gate cases remain reserved against
training.

**Outcome:** no tested model can replace 31B as-is. `gemma4:26b-mlx` is about
6× faster on the identity controller and passes the standing resolver gate,
but it re-mints an established entity in identity review in most repeats.
Both Qwen3.6 builds fail the resolver gate and cannot complete the Chapter 7
controller.

## Where 31B time goes

The last local 31B ingestion (September 22, Chapters 1–4 plus part of 5,
model-audit session `f229b933`) recorded 21.9 model-hours, about 5 hours per
chapter; Chapter 4 alone took 8 hours.

| Operation | Calls | Hours | Share | Mean input tokens | Seconds per call |
| --- | ---: | ---: | ---: | ---: | ---: |
| `entity_resolution` | 263 | 9.89 | 45% | ~14,400 | 135 |
| `identity_review` | 330 | 7.20 | 33% | ~7,800 | 79 |
| `component_review` | 333 | 0.75 | 3% | ~2,000 | 8 |
| `component_kind_review` | 114 | 0.69 | 3% | ~2,400 | 22 |
| all other operations | — | 3.4 | 16% | — | — |

The two dominant operations produce only about 26 and 290 output tokens per
call; their effective input rate is about 100 tokens/s. They are bound by
prompt processing (prefill), not generation. The subsequent Gateway
`openai/gpt-6-luna` runs (Chapters 1–19, sessions `37cd494f` and `cb68fa15`)
show the same operation mix at about 22 model-minutes per chapter, with
`identity_review` alone sending ~5M input tokens per chapter.

Input size and prefill throughput are therefore the levers. A sparse
mixture-of-experts model prefilled the recorded ~58k-token identity turn at
650–920 tokens/s here, versus ~100 tokens/s for 31B on production calls.

## Candidates

Measured on the 64 GiB M4 Max, Ollama server 0.32.13, serialized, with an
`/api/ps` monitor. Contended rows were discarded (see Limits).

| Tag | Format / quantization | Engine | Digest prefix |
| --- | --- | --- | --- |
| `gemma4:31b-mlx` (configured) | safetensors, unlabeled | MLX | `637cc0ff1570` |
| `gemma4:26b-mlx` | safetensors NVFP4 | MLX | `c8656f50f0a6` |
| `gemma4:26b-mxfp8` | safetensors MXFP8 | MLX | `aee6e7cf8945` |
| `qwen3.6:35b-mlx` | safetensors NVFP4 | MLX | `1b50c6fdc2d4` |
| `qwen3.6:35b-a3b-mxfp8` | safetensors MXFP8 | MLX | `9e9c1b51dd90` |
| `qwen3.6:35b-a3b-q8_0` | GGUF Q8_0 | llama.cpp | `0218f872e86b` |

Ollama `-q8_0`/`-q4_` tags are GGUF and cannot run on the MLX engine; the
8-bit MLX Qwen is `-mxfp8`. MXFP8 versus Q8_0 changes weights and engine
together, so it is not an engine-only ablation. The dense local alternatives
(`qwen3.6:27b`, `qwen3.8:27b`, `muse-glimmer:30b`) were not tested because
dense models do not address the prefill bottleneck.

## Results

### Bounded microbenchmark

The [September 19 battery](./training-data-audit.md#benchmark-interpretation)
was rerun with byte-identical requests except the model field: 20 reserved
cases × 3, temperature 0, thinking off, scored with the production parser.
"Matched" means agreement with frozen expectations, not production accuracy.

| Model | Parser-valid /60 | Matched /60 | Unanimous /20 | First-call median | Warm median | Decode tok/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Qwen3.6 MXFP8 | 56 | 51 | 15 | 0.80 s | 0.16 s | 116 |
| Gemma4 26B NVFP4 | 60 | 53 | 17 | 0.89 s | 0.16 s | 85 |
| Qwen3.6 Q8_0 (GGUF) | 60 | 51 | 17 | 1.48 s | 0.42 s | 61 |
| *Qwen3.6 NVFP4, Sept 19* | 60 | 56 | 18 | 0.74 s | 0.16 s | 103 |

Across two clean runs, 7 of 120 Qwen MXFP8 responses echoed the JSON schema's
own keys; five also contained the expected answer and two contained none. The
schema was therefore not enforced during decoding on those calls. On the
recorded long identity turn, both MLX Qwens accept the draft with `{}`; Gemma
26B's native tool calls are discarded by Ollama's Gemma parser on 2 of 3
repeats (server-log `gemma4 tool call parsing failed`); the GGUF Q8_0 times out
cold at 240 s. These short tasks do not discriminate the candidates well; the
two gates below do.

### Standing resolver gate

`.replay-joint-gate.mjs run --cases …/item-continuity-cases.json`, production
request builder, 17 blocking cases × 3, scored at entity level:

| Model | Result | Non-converged blocking cases | Wall time |
| --- | --- | --- | ---: |
| `gemma4:26b-mlx` | **PASS 17/17** | — (non-blocking Ch26 diagnostic fails, as historically) | 352 s |
| `gemma4:26b-mxfp8` | FAIL 15/17 | `klein-bridge` requests a tool 3/3 (inconclusive); `item-7` unresolved 2/3 | 339 s |
| `qwen3.6:35b-a3b-mxfp8` | FAIL 15/17 | `beyonder` merged into Klein 3/3; `hanged-man` unresolved 3/3 | 309 s |
| `qwen3.6:35b-mlx` | FAIL 14/17 | `rochelle`, `hanged-man`, `item-4` minted as new 3/3 | 318 s |
| *`gemma4:31b-mlx`, Sept 21* | *16/17* | *frozen `b84` binding* | — |

### Chapter 7 identity-and-kind controller

The September 21 [fresh controller trial](./local-31b-validation-2026-09-21.md#binding-follow-up-and-fresh-controller-trial)
inputs (frozen source, drafts, candidates and recorded prior tools; v14
controls; nine checks per repeat) through today's production controller:

| Model | Checks | Minutes per repeat | Calls per repeat | Failures |
| --- | ---: | ---: | ---: | --- |
| `gemma4:31b-mlx` (today, 1 control repeat) | **9/9** | 36.5 | 100 | — |
| `gemma4:26b-mlx` | 24/27 | 6.0–6.4 | 104–105 | Spectator re-minted ×2; Hanged Man split ×1 |
| `gemma4:26b-mxfp8` | 25/27 | 7.5–7.7 | 107–108 | Spectator re-minted ×2 |
| `qwen3.6:35b-a3b-mxfp8` | did not complete | 11.7 | 111 | `COMPONENT_KIND_REVIEW_EVIDENCE_NOT_EXACT` |
| `qwen3.6:35b-mlx` | did not complete | 7.5 | 96 | `COMPONENT_KIND_REVIEW_EVIDENCE_NOT_EXACT` |
| *`gemma4:31b-mlx`, Sept 21 code* | *27/27* | *39.6–46.8* | *62–64* | — |

- **Spectator.** The Chapter 7 formula reference to the established Spectator
  potion (`r28`, block b80) is filed as a new entity instead of the prior
  potion in 4 of 6 Gemma 26B repeats. Two earlier, harness-interrupted 26B
  attempts each completed one repeat with the same Spectator or Hanged Man
  failure. This is the potion/formula conflation and designation
  fragmentation family the gates exist to block.
- **Hanged Man.** One 26B repeat files `r21` as new instead of continuing
  the Alger chain required by the v14 expectations.
- **Qwen evidence.** Both Qwens convert the source's typographic quotation
  marks to ASCII quotes in kind-review citations, including after the
  production repair turn. The deterministic exact-span check correctly rejects
  this, so the chapter stops. Neither Qwen was faster in this controller.
- **Attribution.** 31B passes both failing checks on the same current code,
  so the Gemma failures are model behavior, not code drift. The rise from
  ~64 to ~100 calls per repeat appears for 31B too and comes from controller
  changes since September 21.

## Recommendation

Keep 31B as the identity and kind reviewer. Do not switch wholesale to any
tested model.

- **Largest validated speedup:** route only `entity_resolution` (45% of 31B
  time) to `gemma4:26b-mlx`, which passes the resolver gate better than 31B.
  Projected from the September 22 stage mix, roughly 40% less model time per
  chapter — a projection, not a measurement. It needs a per-operation model
  setting behind a default-on flag whose `0` restores 31B everywhere, plus a
  chapter-range run: neither gate tests 26B resolver drafts feeding 31B review.
- **Larger, uncertain speedup:** a full 26B switch (~6× faster) only after
  its re-minting failure is fixed through what the model is shown and it
  passes the Chapter 7 trial unanimously. 26B was previously replaced by 31B
  for identity quality.
- **Model-independent:** reduce input size and improve prefix-cache reuse;
  see the [prompt-size plan](./prompt-size-reduction-plan-2026-10-02.md).

## Limits

- The 31B current-code control is one repeat, not three. Candidate results
  are three repeats each; temperature-0 same-seed repeats are not independent
  samples.
- The Chapter 7 trial starts from frozen resolver drafts; it does not test
  extraction or resolution. The gate tests first resolver responses only and
  cannot serve tool requests.
- The first benchmark run was contaminated when another session loaded 31B
  mid-run (decode fell to ~5 tok/s); only its uncontended Qwen arm was kept
  for comparison. All reported gate and controller runs had no foreign text
  model loaded. The 38 GB Qwen plus 31B do not fit comfortably in 64 GiB.
- The local environment file still selects `LLM_CHAT_PROVIDER=vercel-ai-gateway`
  with `openai/gpt-6-luna` from the bounded September 22 run. These tests
  overrode it per process; the next ingestion uses Luna unless it is changed.
- Harness adjustments, all offline: the Chapter 7 harness copy
  (`replay-focused-identity-20261001.mjs`) adds a
  `reviewedIdentityContextForCandidate` stub returning `null`, mirroring
  `Historian` for candidate sets without persisted reviewed context, which the
  September 21 fixture predates. Unrecorded prior lookups are served
  read-only from the restored September 21 corpus `lotm_restore_1790040765674`;
  the live database holds a different book ID and cannot serve them.

## Private evidence

All under ignored `.data/jev-audit/`; they contain copyrighted source and
private traces.

- `training-benchmark-qwen36-8bit-1790893924623/` (clean) and
  `-1790858224116/` (contended): bounded/long requests, raw responses,
  digests, per-call contention, parser rescoring. Harness:
  `training-benchmark-qwen36-8bit-20261001.mjs`; scorer:
  `summarize-training-benchmark-qwen36-8bit.mjs`.
- `model-speed-trial-20261001/`: gate logs, Chapter 7 runner logs, `/api/ps`
  monitors and runner scripts. Gate requests are also in the model audit
  under command `joint-resolver-gate`.
- `focused-identity-production-fresh-{gemma4-26b-mlx-lWcK6B,gemma4-26b-mxfp8-ia5BOK,qwen3.6-35b-a3b-mxfp8-uiq7tA,qwen3.6-35b-mlx-r76c3P,gemma4-31b-mlx-ET8MzO}/`:
  Chapter 7 requests, results and controller logs. Interrupted earlier
  attempts: `…-gemma4-26b-mlx-EUmpZq`, `…-8Khknr`, `…-gemma4-26b-mxfp8-uxcCJb`.

## Advisory review

Offline measurement only. Production code, prompts, schemas, retries,
publication, migrations and UI are N/A. The only code-like changes are private
harness copies outside the repository; the original harnesses are unchanged.
Accepted risks: one-repeat 31B control, projected (not measured) hybrid
savings, and fixture inputs that predate current persisted identity context.
