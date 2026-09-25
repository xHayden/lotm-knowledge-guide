# Compact identity decision history: validation status

`IDENTITY_REVIEW_COMPACT_DIFFERENCES` is a default-on packet change with a
byte-compatible `0` rollback arm. It changes only how earlier explicit
`different_objects` decisions are shown to the comparison owner. All current
candidate cards, exact source blocks, required comparisons, candidate IDs,
decision ordering, and contradiction checks remain in place. The complete
model-authored rationales are recorded in private operation metadata before
generation and in the completed private decision trace. No new retrieval tool
is needed for those rationales: the existing source and candidate tools provide
primary evidence, and contradiction feedback already quotes the retained
pair/rationale when a proposed join conflicts.

Read-only transformation of the exact serialized request packets in private
session `e16bb02e-6970-4d0b-92ce-6d1f2a8d1104` measured the following
model-user-packet sizes. All 771 recorded packets with earlier differences
round-tripped through JSON parsing/stringification without a byte change before
the transformation; these figures are packet bytes, not full transport requests
or token counts.

| Recorded packet | Pairs retained | Original bytes | Compact bytes | Reduction |
| --- | ---: | ---: | ---: | ---: |
| Chapter 2, r49 | 207 | 47,464 | 23,520 | 50.4% |
| Chapter 3, r69 | 331 | 69,838 | 30,441 | 56.4% |

Focused offline tests cover the rollback packet hash, unchanged candidate and
source bindings, full private rationale retention before failed calls, valid
continuations beside an earlier distinction, and rejection/feedback for joins
that contradict one, under both flag values. The ingest typecheck passes.

**Live semantic validation is pending.** Before this default-on change is used
for ingestion, replay the exact recorded Chapter 2/3 failures and nearby valid
controls with production request order, source and dependent earlier decisions,
tool definitions/results, prompt/schema, seed, and all layered default-on flags.
Run at least three repeats per case, score at entity level, and include the
standing joint gate. The offline packet and unit checks do not establish that
the production model makes equally good identity decisions after rationale removal.

Advisory code-quality review: the identity owner and its existing readiness
check retain sole decision authority; all source/candidate IDs and publication
paths are unchanged. No database migration, reader change, or extra model pass
is involved. The measured packet reduction is the relevant cost evidence;
full-run tokens, latency, retry rate, and semantic quality remain unmeasured.
