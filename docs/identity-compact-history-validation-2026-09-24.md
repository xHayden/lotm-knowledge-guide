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
that contradict one, under both flag values. Combined ingest and LLM focused
tests passed (45/45 and 58/58), as did both package typechecks.

## Bounded production-model replay

One approved, read-only A/B batch used the production-configured Luna Gateway
model on eight recorded Chapter 2/3 failure shapes and four source-backed
controls, three repeats per case and arm. The old arm set all three flags to
`0`; the new arm enabled compact differences, the content-final turn reserve,
and pre-window historian fact search together. All 787 archived Chapter 2/3
request wires replayed byte-for-byte under the rollback configuration offline.
For each target, the production builder's first ordered wire was checked
against the archived wire (or its exact compact transform) before any live
request. Complete source, assignments, candidate bindings, and dependent
accepted earlier decisions were frozen. The pre-target prefix was reconstructed
from archived accepted decisions, **not** regenerated through its original
failed lookup trajectories. Archived historian results served that prefix.
For old-arm target queries, an exact archived result was reused where present;
otherwise a scoped, read-only Chapter N−1 result was captured. New-arm target
prior queries always exercised the new historian path through the same scoped
read-only boundary, retaining complete results and retrieval traces. This
validates target controllers in a frozen dependent state, not a fresh
end-to-end chapter run.

| Target-only measure, 36 repeats per arm | All flags `0` | All three flags on |
| --- | ---: | ---: |
| Strict entity decisions passing | 36 | 36 |
| Actual Gateway requests | 242 | 209 |
| Raw prompt / completion tokens | 2,918,804 / 21,561 | 1,673,131 / 20,984 |
| Gateway-reported cost | $0.069167405 | $0.049277055 |
| Lookup / non-tool turns | 204 / 38 | 170 / 39 |
| Whole-operation retries / terminal failures | 0 / 0 | 0 / 0 |

All 451 raw responses included cost metadata. The strict scorer requires
**every** positive comparison to reach the expected frozen entity/component;
an expected join plus an unrelated join fails. New-object cases require no
positive comparison. The scorer's synthetic checks cover wrong entities,
extra joins, alternate handles for the same prior entity, and new-object
violations. Its archived result hash is
`cb774b50cf9c94828f7e1012c52571ef83c9415c75352db59f2c2f7370070400`.
The same rescore output was byte-identical from the temporary and stable
private archives.

The joint arm saved 33 requests and 1,245,673 raw prompt tokens in this fixed
batch, but the effect was mixed by case. Chapter 3 Sunday-school r27 rose
from 11 to 29 requests: lookup turns rose from 8 to 23 and non-tool turns from
3 to 6; the new arm had two required-work feedback turns and one schema repair.
Across all targets, the new turn reserve actually forced closure twice at the
turn ceiling, with no repeated-call closure; the old arm forced neither.
Neither arm needed a target whole-operation retry. Fixed-order prompt caching
contributed heavily to both reported charges; this batch does not project a
full-book cost, and the combined result cannot isolate which of the three
flags caused a change. Earlier exhausted cases passing in both arms is
consistent with measured temp-0 nondeterminism, not proof of a unilateral fix.

**Still pending before ingestion:** the standing full joint gate. A meaningful
chapter-range semantic/cost run and Hayden's reader pass are then needed before
full-book readiness claims. The frozen prefix contains
pre-existing original-Klein/current-Zhou conflation (notably Chapter 2 r5 and
Chapter 3 r1/r50); the target-only positive control was scored on its target
decision, not as a certificate of that prefix. Prior-candidate recall outside
the tested bound is separate. The complete private replay archive is at
`.data/identity-scale-validation-20260924/`; it contains copyrighted source
and model traces and must remain ignored and non-public.

Advisory code-quality review: the existing identity owner/readiness check
retains sole semantic authority; stable handles, source boundaries, private
failed responses, rollback keys, and publication paths were checked. No
database migration, write, reader change, or extra model pass was made here
(database/publication and reader-visual checklist items N/A for this isolated
validation). Accepted risks are the incomplete full-range cost/quality gate,
the unmeasured full-corpus query cost and configured PostgreSQL `und-x-icu`
collation dependency of historian pre-window search, and the contaminated
archived prefix described above. The bounded replay alone does not authorize
a restart.

## Fresh 0–20 experiment decision

Hayden subsequently chose **“Start 0–20 with the known gate gap”** for one
backed-up experimental run using the combined default-on flags and the existing
Luna Gateway configuration. The standing legacy joint gate still includes a
Chapter 206 case and missing historical tool continuations; the 72 target
operations above are a distinct bounded controller battery, not a replacement
or a passing verdict for that gate. This is an explicit exception for this one
fresh 0–20 experiment, not a change to the normal validation policy or a claim
of 1,000-chapter readiness. Preserve and restore-verify the current database,
source, caches, logs, model trail, and private audit fixtures before any reset.
Use `MODEL_AUDIT=1`, `READER_LOCAL_WRITER=0`, and the three new flags enabled;
retain exact code/config, reset, and launch receipts. The reader pass and
meaningful-range quality/cost assessment remain open. Authorization alone
does not assert that a reset or launch has occurred.
