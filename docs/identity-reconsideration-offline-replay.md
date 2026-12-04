# Private identity reconsideration: offline replay evidence

> **December 2026:** the audit-only code this record describes was removed
> after none of its arms was adopted: the `src/audit/identity-reconsideration-*`
> modules and tests, the judgment-delta compiler
> (`identity-review-reconsideration-delta.ts`), and the `bounded`,
> `shared_history`, `partition_supported*`, `delta` and `row_coordinates`
> arguments of `reconsiderIdentityComponents`. Commands below that name them
> need the code from git history. The production reconsideration request is
> unchanged. The measured results stay here as the decision record.

The Chapter 19 archive was frozen before this implementation from decision-trail
session `cb68fa15-933e-40b3-a48d-d21895d9c709`. The ignored private bundle is
`.data/identity-reconsideration-20260930/ch19-archived-trail`; the derived
fixture is `.data/identity-reconsideration-20260930/ch19-fixture-v3`. Preserve
both with the database and original model audit backup. They contain source
and complete private model/tool traces and must not enter Git or the reader.

From the repository root, the existing typed exporter and verifier are:

```sh
pnpm audit:trail -- --chapter 19 --session cb68fa15-933e-40b3-a48d-d21895d9c709 --out .data/identity-reconsideration-20260930/ch19-archived-trail
pnpm audit:trail -- --verify .data/identity-reconsideration-20260930/ch19-archived-trail
```

The export destination must be new. Verification reports `integrity=verified`,
`coverage=recorded`, zero gaps, 1,937 records and 318 exact recorded requests.
The bundle contains process-start code and raw ordered HTTP request/response
bytes, not just reconstructed JSON objects. The parent identity cache record is
`200d8bc9-9230-49c9-baa7-b54ea69cd1af`; its input contains 58 ordered
referents, their original candidate cards, 62 source blocks and the production
configuration. The accepted prefix has one completed comparison operation for
each `r0` through `r31`, with normalized output and full tool trace. `r32`
failed after four attempts. One later archived r32 request
`029b7bc1-b40f-4295-ade1-b61e7b3a8329` is 154,082 UTF-8 bytes with SHA-256
`ec8c32562e115bd2915f035f1652b27ac32fa531319e2b97c356924b1fbf1c65`.
The first r32 request is 38,628 bytes with SHA-256
`d31059a2fa7e5c37d511faf9912a1d1add46120295209c91ef766cf76bb69d7d`.
The archived transport used `openai/gpt-6-luna`, temperature 0 and no HTTP
`seed` field. The archive tool verifies this for all 51 r11/r29/r32 requests.
This does not pin provider weights or make temp-0 output deterministic.

From `packages/ingest`, the new read-only fixture inspection is:

```sh
node --import tsx src/audit/identity-reconsideration-archive.ts --bundle .data/identity-reconsideration-20260930/ch19-archived-trail
IDENTITY_RECONSIDERATION_PACKET_METRICS=1 pnpm exec vitest run src/audit/identity-reconsideration-archive.test.ts src/audit/identity-reconsideration-prefix.test.ts
IDENTITY_RECONSIDERATION_WIRE_METRICS=1 pnpm exec vitest run src/audit/identity-reconsideration-rollback.test.ts
```

`reconstructAcceptedPrefix` rebuilds the 32 accepted private groups using each
turn's controller input and accepted result, then checks them against the
recorded r32 candidate bindings. Original prior receipts come from each
member's `priorCardSource`, not the selected group's anchor receipt: r29's
original p47 candidate set differs from r11's. Complete source exposure comes
from each turn's exact initial request (8 blocks for r11, 17 for r29, 18 for
r32). The fixture retains all 58 chapter-catalog entries; original receipt
handles for the unexecuted r33–r57 turns are explicitly unavailable. No later
comparison output is invented.

The focused production packet probe uses r32's last archived **unaccepted**
two-prior proposal (`70310b91-4c26-4874-ab4a-653114ee1b5d`) as the trigger
record. It selects exactly r11/r29/r32, with 39 revisable comparison rows, 13
shown source blocks and 24 original prior options. Its prompt is 1,367 bytes,
packet JSON 61,903 bytes, tool definitions 1,206 bytes and response schema
2,482 bytes. Their 66,958-byte sum is a component measurement, not a complete
HTTP request, a token estimate or a cost receipt. The test intercepts the
production reconsideration packet builder before any transport call. No model,
database or corpus write is involved. Earlier 27-row measurements omitted the
r32 trigger row and are superseded.

The flag-0 rollback test drives the current production comparison builder
through all 32 archived accepted turns. On r0–r32, each first request's system
text with exact schema, user packet string, and tool definitions match the
archive byte-for-byte. The test invokes the actual structured-agent transport
at r32 with `fetch` intercepted before network; its serialized first HTTP body
matches the archived 38,628-byte request exactly. It then returns all 38
archived raw HTTP responses across four r32 attempts. All 38 outgoing HTTP
bodies, 26 tool names/arguments and the terminal
`OLLAMA_AGENT_REQUIRED_WORK_STALLED` outcome match the archive. Source and
candidate tool results are mechanically recomputed from frozen source and
checked against the recorded results. The earlier-corpus tool returns its
archived result; that result is not independently revalidated against a
database. Complete failed-agent traces are suppressed from test
stdout because they contain private source. This replay establishes failure
fidelity of the current rollback controller, not semantic correctness or a
new-arm recovery. Separate comparison tests cover byte and call-count equality
for healthy ordinary flag arms under synthetic controls.

## Local 31B teacher diagnostic (not a production gate)

An audit-only executable calls the actual `reconsiderIdentityComponents` owner
with the frozen r0–r31 prefix and the last **unaccepted** r32 proposal. It
explicitly pins loopback Ollama, `gemma4:31b-mlx` and installed digest
`637cc0ff15709212de4aa694be67e3af5e80533ca538c86ad69c53c511e40840`;
it cannot fall back to Gateway. From `packages/ingest`, run one diagnostic with:

```sh
node --import tsx src/audit/identity-reconsideration-local-teacher.ts
```

The single 2026-10-01 execution is privately retained at
`.data/identity-reconsideration-20260930/local-teacher/c7fc6b0e-9afc-4fe0-971e-d93d69a395b2/`.
`metadata.json` records fixture and all 62 source-block hashes, model/runtime
identity and the source/provenance limitations. `model-audit/` retains three
exact ordered request bodies, complete raw responses, usage, controller events
and the terminal failure. `result.json` retains the private attempt output and
trace. All three HTTP responses were 200 and audit-complete. The requests were
72,748, 83,263 and 92,543 UTF-8 bytes; Ollama reported 19,997, 22,048 and
24,714 input tokens, 2,600, 2,614 and 2,614 output tokens, and 229,666,
296,476 and 110,980 ms respectively. This totals 66,759 input and 7,828
output tokens and 637,122 ms of reported provider duration, not a future
production cost. The first request SHA-256 is
`acad5581fd3bc1ae52a3aa602ff4b51b1db6017951f200e67b4511d835590298`.
Those complete HTTP and provider-token receipts supersede the packet-component
size as a measurement of this local request; they are not directly comparable
to the older ordinary comparison operation's 154,082-byte later request.

The teacher called neither source nor prior tools. Its first three proposals
put r11/r29/r32 together under p46 and kept the old p47 relationships as
`same_object`, rather than inventing a `different_objects` or `uncertain`
split. Each proposal also duplicated one object ID across `newObjects` and
`priorObjects`; the production controller gave two
`IDENTITY_RECONSIDERATION_OBJECT_ID_DUPLICATE` repair prompts, then stopped
with `OLLAMA_AGENT_REQUIRED_WORK_STALLED` on the unchanged progress key.
A read-only mechanical clone of the first response, with only the duplicate
new-object entry removed and object-endpoint anchors set to null, reaches
`OLD_ENDPOINT_NOT_REJUDGED:r11:2:p:p47`. That clone is **not** a model
correction, semantic gold or accepted response. The teacher never exercised
the frozen historian. If a later local diagnostic does, the harness can serve
only recorded candidate bindings and prior-tool snapshots, marking any
query-mismatched snapshot or unavailable lookup explicitly; it does not query a
live historian or fabricate a missing answer.

This single old-contract teacher attempt is consistent with a published-root duplicate
that the private-only stage cannot coherently rebind. It does not prove p46 and
p47 are the same entity. No three-repeat **old-contract** battery was started
on this potentially unrepresentable case. The hosted Luna semantic gate,
corrected-prefix counterfactual and reader run remain open.

## Flat-contract Chapter 19 local teacher diagnostic (not a production gate)

Exactly three independent, **serial** full stage/controller invocations used
the committed receipt-exact flat stage and the existing audit-only local
teacher helper, with no source, prompt, schema, timeout or retry change between
them. The private experiment manifest is
`.data/identity-reconsideration-20260930/real-flat-teacher-v1/experiment-manifest.json`
(SHA-256
`74ebe030ad1a0e2b450bc96283acf8cfbae30200aa4dc7ab4767c567164304ef`).
It pins commit `7f686fddefff00d0c1efdcee5d0d08a7e7476432`, stage source
`31b731a916170288f133448920b11245ed73b5c5255c6ab2a261454644e8c40d`,
teacher helper source
`ed4d346898e9b44f768a02a2625d249ac7ffd5adea17f0a8fa0624bd05555f1e`,
and frozen fixture
`dbefa7b7a53ddf014cb0ad2b26332e2add2c0239c1da521d43fcae7c852d6035`.
The prefix/archive helper and archive-manifest hashes are also pinned there;
all six input hashes were checked before each dispatch. The installed local
`gemma4:31b-mlx` digest remained
`637cc0ff15709212de4aa694be67e3af5e80533ca538c86ad69c53c511e40840`.
The helper reconstructed archived accepted r0–r31 plus the last **unaccepted**
r32 proposal. Scope was r11/r29/r32, 39 revisable rows, 13 shown blocks and
24 original prior options. The 25 unavailable future r33–r57 receipts remain
explicit gaps, not invented bindings.

Each repeat has `metadata.json`, `result.json` and complete private
`model-audit/` under
`.data/identity-reconsideration-20260930/real-flat-teacher-v1/repeat-0/`,
`repeat-1/` and `repeat-2/`. All three exact first HTTP bodies are
byte-identical: 72,486 UTF-8 bytes, SHA-256
`bed4ca0756ee9267520d80c15725057ca4af2c9dc9f5e8b560977a0700c4dfe6`.
The first packet has 62,137 bytes of user JSON, 3,623 bytes of system text
including schema and 1,206 bytes of tool definitions. Within that user JSON,
`revisableRows` values account for 31,082 bytes, `affectedReferents` 26,833,
and `sourceBlocks` 3,579; the short endpoint instruction is 340 bytes. These
are byte sizes, **not** provider token or cost estimates, and the historical
row burden dominates this focused packet. No context compaction was applied.

All three first responses proposed one r11/r29/r32 component bound to p46,
but keyed the sole `meanings[]` entry by the component object ID instead of
the three referent handles. The controller therefore issued
`MEANING_COVERAGE` feedback each time. This first proposal is neither an
applied partition nor a gold judgment about p46/p47. No source or prior tool
was called in any repeat, and the frozen historian recorded zero invocations
or runtime lookup gaps; its query-specific snapshot limitations still apply.

| Independent operation | Exact later HTTP body bytes and SHA-256 | Complete / failed HTTP | Terminal outcome | Recorded usage |
| --- | --- | --- | --- | --- |
| `repeat-0` | 82,714 · `4305e3f8d533a49c33c22a4ef2ec938129da9dbb4c6a21637fa76158250bfa7b` | 1 / 1 | `OLLAMA_AGENT_NETWORK_FAILURE` after first `MEANING_COVERAGE`; second request failed before headers with `UND_ERR_HEADERS_TIMEOUT` | 19,963 input, 2,572 output tokens; 237,084 ms provider duration |
| `repeat-1` | 82,174 · `4c21f88d8b3b8b3019b5f06fb242610939c714ff42d81bed094f6d9bd09e85a4`; 91,424 · `7bda6a844dba4def9d0dda4ef1c4158bb2fedbea0f736c6f32f221fb9bbf1d5e`; 100,571 · `d49b373acda6f8147d4dabb088d33781073b4e72be1b7a9644531631a1a5155b` | 4 / 0 | `OLLAMA_AGENT_REQUIRED_WORK_STALLED`; turn 2 corrected meaning handles, but turns 2–3 omitted old p47 endpoint rejudgment and turn 4 repeated the unresolved work | 93,334 input, 10,006 output tokens; 772,849 ms provider duration |
| `repeat-2` | 82,160 · `1e5998d304597b3a2b175c8a3c6de3161a44a84d12806ed7c83fee2d9f8e97c7` | 1 / 1 | `OLLAMA_AGENT_NETWORK_FAILURE` after first `MEANING_COVERAGE`; second request failed before headers with `UND_ERR_HEADERS_TIMEOUT` | 19,963 input, 2,417 output tokens; 224,441 ms provider duration |

The two failed second requests hit Undici's headers timeout after 301,246
and 301,270 ms respectively, rather than the application's configured
15-minute chat deadline. This transport boundary is distinct from the
first-answer meaning-ID protocol error and from repeat-1's later old-root
row-coverage stall. In total the three operations sent eight local HTTP
requests, received six complete HTTP 200 responses and had two pre-response
request failures; recorded usage was 133,260 input and 14,995 output tokens,
with 1,234,374 ms summed provider duration. The timed-out requests returned no
usage; their unreported computation is not included in those totals or assumed
to be zero. HTTP turns are **not** independent repetitions, and no fourth
operation or outer retry was run. No response became an applied partition;
neither a semantic correction nor a p46/p47
gold label was established. All traffic was loopback Ollama; there was no
Gateway, live historian/database, corpus write, restart or publication.

### Local transport boundary correction

The observed competing headers deadline is corrected at the existing local
transport owner; see the [timeout contract](./pipeline.md#retry-state).
This is not a prompt, schema, model, source-packet or identity change.
Independent review found no must-fix transport issue. The LLM suite passed
99/99 tests, including an actual local HTTP fixture whose baseline headers
timeout fails while `structuredAgentChat` survives it, and whose caller abort
still stops the request. LLM, ingestion and database typechecks passed; the
full ingestion suite passed 775 tests with 4 skipped. The SSR build and an
actual compiled-chunk import passed without issuing a fetch or initializing
or replacing the process-global dispatcher.

The accepted maintenance risk is the exact-pinned Undici 7.29.0 private Agent
subpath: importing its public package root would initialize a global
dispatcher, while the static private import also remains visible to the SSR
bundler. Dependency upgrades must retain the import/global-isolation checks.
Database, publication, reader presentation and migration checklist items are
not applicable to this transport-only correction. Original failure causes
remain private, and failed requests' missing usage remains unknown.

A no-generation builder/controller probe intercepted **every** fetch,
mocked local model discovery and stopped before `/api/chat` reached the
network. Its first HTTP body equals all three archived originals byte for
byte: 72,486 bytes with the SHA-256 above. The supplied init has the scoped
Agent and active caller `AbortSignal`. Private evidence is under
`real-flat-teacher-v1/no-generation-wire-probe-post-timeout/`; the audit
contains one captured request, its intentional failure, and no response or
usage. It is not a fourth real teacher operation or semantic replay. No
additional live local, Jev or Luna call was made to validate this fix.

## Shared historical context: offline presentation experiment

An audit-only `shared_history` argument to the existing focused owner shares
only byte-identical whole prior-card `reviewedIdentityContext` values. The
normal production caller remains inline. A first-seen `ctx:N` table preserves
every original value; the cards retain their own prior key, name and excerpt,
and all comparison rows, receipt anchors, source, prompt, tools and response
schema remain unchanged. Context references do not decide identity. See the
[pipeline boundary](./pipeline.md#4-complete-pre-claim-assignment-review).

Applying the implemented helper offline to the frozen flat-contract Chapter
19 packet measured 24 card histories sharing 11 exact contexts: 62,137 to
50,122 packet bytes and 72,486 to 59,789 serialized HTTP-body bytes (19.3%
and 17.5% smaller respectively). These are byte measurements, not actual
provider token, latency, cost or semantic gains. Roundtrip/order, null versus
legacy, differing receipts and retained-row/source checks passed; the full
ingestion suite passed 777 tests with 4 skipped. Changing the module also
changes its existing source fingerprint, despite identical default model
requests; cache/provenance identity is not claimed unchanged.

The original synthetic controls had no non-null historical context, so their
earlier passes could not validate reference comprehension. The new private
`local-controls-history-v1/history-overlay.json` supplies five synthetic
Chapter 5 prior occurrences using the controls' existing exact prior facts;
it invents no book-history rows or later resolution answers. Source quotes,
hashes, chapter boundaries and receipt bindings were checked before dispatch.
The finite experiment is frozen in
`.data/identity-reconsideration-20260930/context-sharing-experiment-v1/manifest.json`.
All six prepared control requests preserve schema, prompt, tools and sampling;
expanding the shared table reproduces each inline ordered HTTP body exactly.
The real Chapter 19 no-send captures under `context-sharing-real-prepared-v1/`
also roundtrip exactly, and its inline body matches the three older real
requests. Preparation dispatched no model requests.

Eighteen local control operations ran serially, three repeats per case per arm,
with no outer retry. The arms are retained under `local-controls-flat-v1/runs/`
as `5e6c035b-29f8-4da8-8db0-f9c6260122b0` (inline) and
`fc36a426-6918-4696-8ae2-0f5c8583fbd2` (shared). All first proposed entity
partitions were correct, but not all first responses satisfied the row protocol.

| Arm | Completed operations | Local HTTP requests / responses | Reported input / output tokens |
| --- | --- | --- | --- |
| Inline | 8/9 | 27 / 27 | 75,004 / 11,932 |
| Shared history | 9/9 | 24 / 24 | 59,489 / 11,589 |

Independent source review confirmed the groups, fresh meanings and required
relationships in every completed operation. The same-name council control's
one inline operation stalled on a contradictory self-comparison row, not a
wrong entity partition. Completed council answers in both arms retained benign
extra reflexive/duplicate comparisons, so exact row-set scoring was not a
semantic failure. Shared council cases still required two bookkeeping
corrections each; Society reanchoring still required one. Its three fewer HTTP
turns came from avoiding source-tool lookups in the council control, not from
eliminating repairs. No prior-history tool was called in either arm. The council
case is a direct-stage control, not a production-trigger-qualified fixture.

Reported full-operation input was 20.7% lower in the shared arm. First-request
input tokens were also consistently lower: 2,855 to 2,417, 1,995 to 1,790 and
2,862 to 2,430 across the three cases. Batch order, warm cache, source-tool use
and corrections prevent a controlled latency or throughput claim. These
results justified only the conditional three-operation local real-packet
diagnostic, not production adoption or a release gate.

### Frozen Chapter 19 result: smaller input, no recovery

The three authorized full local shared-history operations completed under
`context-sharing-real-v1/repeat-0/`, `repeat-1/` and `repeat-2/`. The stage,
teacher, fixture and model digest remained pinned throughout. Every first
ordered HTTP body equals the prepared shared body: 59,789 bytes, SHA-256
`60ac075104da78b7b7836dae5ba4d060daeccd02542ce5cd55fee50dbdeaf9f3`.
Its 15,032 reported input tokens are 24.7% below the older inline first
request's 19,963. Those older operations are an immutable historical baseline,
not a contemporaneous cold-cache or latency arm.

| Independent operation | Local HTTP requests / responses | Reported input / output tokens | Terminal stage outcome |
| --- | --- | --- | --- |
| `repeat-0` | 4 / 4 | 73,427 / 9,900 | `OLLAMA_AGENT_REQUIRED_WORK_STALLED` |
| `repeat-1` | 4 / 4 | 73,433 / 9,904 | `OLLAMA_AGENT_REQUIRED_WORK_STALLED` |
| `repeat-2` | 4 / 4 | 73,433 / 9,904 | `OLLAMA_AGENT_REQUIRED_WORK_STALLED` |

All three first answers keyed one meaning by the object ID rather than
supplying the three occurrence handles. Each second answer fixed meaning
coverage and then failed `OLD_ENDPOINT_NOT_REJUDGED:r11:2:p:p47`; later
answers left the same work unresolved. All 39 row IDs were present, and the
corrected occurrence quotes match shown blocks exactly. This is not proof
that their identity interpretations are entailed. No source or prior tool
was used, no response became an applied partition, and no p46/p47 gold label
was established. Zero runtime historian gaps means no unavailable lookup was
attempted, not that the frozen historian's limitations disappeared.

Independent inspection confirms p47 is supplied in the cards, shared history,
old component and original row anchor. The pure-p47 old endpoint is replaced
only with the proposed p46-bound current object; that is not a judgment of
p47. Six retained outsider bindings also combine reassigned current members
with unchanged p47. Repairing the first reported row alone would therefore
not certify complete recovery. If the published roots really co-refer, this
private operation still cannot merge them; source-reviewed published
correction remains separate work.

The real arm sent 12 requests and received 12 complete responses, reporting
220,293 input and 29,708 output tokens and 2,858,302 ms summed provider
duration. Alongside the controls, the finite experiment sent 63 actual chat
requests, below its 96-dispatch ceiling; there was no outer retry or fourth
real operation. Batch order and warm state confound timing, and the older
transport failures lack native usage. These totals do not establish a speedup,
training approval, full-run cost or production readiness. All traffic was
local; no new Jev/Gateway call, DB write, publication or ingestion restart
occurred. Shared history remains an audit-only presentation, not an adopted
recovery fix.

The subsequent [Gateway experiment](#gateway-luna-occurrence-contract-experiment-not-adopted)
tested an affected-ID enum and exact meaning count and rejected production
adoption after a legitimate control failed. Localized row-conflict coordinates
remain an unimplemented repair-feedback hypothesis. Any feedback experiment
must retain the bounded failure message and progress key, otherwise it also
changes stall accounting. A meaning-contract change must use one schema for
prompt, transport and trace parsing, and report its effect on the existing
schema-repair path. Neither experiment can authorize a published-root merge.

Post-change advisory review covered ownership, exact serialization/order,
receipt identity, source privacy, bounded dispatch, restoration of fetch/stdout,
provenance and failure-adjacent controls. Ingestion typecheck and diff check
passed; the full ingestion suite passed 777 tests with 4 skipped. Database
writes, migrations, publication and reader UI changes are N/A for this
presentation slice. Model comprehension and the unresolved historical roots
remain accepted experimental limits, not waived production gates. Preserve the
private source-bearing experiment and decision trails alongside backups.

### Typed history inspection (read-only)

The existing selected-entity database audit now exposes the stored occurrence
and nonidentity ledger without guessing ownership or changing corpus state;
see the [audit contract](./pipeline.md#audit-route). The reader's slug query
is shared without changing its selection/order or normal query count.
Independent source review found no remaining must-fix; focused audit tests
passed 7/7, reader repository tests 8/8, full ingestion tests 781 with 4
skipped, and database tests 189/189. Both package typechecks and diff check
passed.

Two live, typed `audit:db -- --chapter 18 --entity SLUG --details` reads
executed the actual query path: `church` showed 2 occurrences and 18
distinctions; `church-of-evernight` showed 6 and 93. Each reported no display
truncation or source/receipt integrity gap, while correctly reporting
occurrence-to-claim lineage as unrecorded. The source and canonical IDs happen
to agree for these pages; they do not validate redirected-root behavior on
a live fixture or prove the roots' semantic relationship. Adversarial source
and projection cases are unit tests, not live database mutations. No model,
corpus write, migration or reader UI change was needed. Full-corpus cost of
incoming-distinction queries remains unmeasured; no speculative index was
added. This improves evidence inspection, not release or correction authority.

## Independent Jev source-only probe (observational)

A separate read-only `typesafe-ai/jev` evaluation used the private case and
provenance files in `.data/jev-audit/identity-reconsideration-pairs-20261001/`.
Its exact packets, requests, results and provider metadata are retained in
`.data/jev-audit/identity-reconsideration-pairs-20261001-live/`. Seven packets
ran three times each: all 21 calls succeeded. The six synthetic controls were
3/3 on their source-explicit expected choices. The three real questions in the
seventh packet had no expected/gold labels in their state or manifest; Jev
chose `insufficient_context` on all three repeats of each. Its `same_entity`
probabilities were 0.26–0.33 for q0, 0.32–0.35 for q1 and 0.13–0.15 for q2.
Summing the recorded Gateway metadata gives 35,067 input and 1,251 output
tokens and $0.001472814 cost across the 21 calls. These are measured audit
costs, not a production-run budget estimate. Jev's abstentions neither
confirm nor refute a p47/p46 duplicate, and its choices cannot repair or
authorize the identity stage. This is not the authoritative Luna
failure/control gate; the source-expanded follow-up is recorded below.

The separate expanded arm is retained at
`.data/jev-audit/identity-reconsideration-pairs-20261001-expanded-live/`,
with its case file and source-hash lineage at
`.data/jev-audit/identity-reconsideration-pairs-20261001/expanded-cases.json`
and `expanded-provenance.json`. It preserved the same three source-occurrence
pairs, choice criteria and six controls, and added the previously omitted
Chapter 13 Dunn/Nighthawk–Evernight bridge, Chapter 15 salary/Nighthawk
context, Chapter 16 team context, and Chapter 17 contract context. Its 76
source blocks include all 62 frozen Chapter 19 blocks. Across distinct source
exports, all 62 Chapter 19 block text hashes and the four original older block
texts match; database row IDs are not claimed equal. The funding question's
block identifier changed from a private alias to canonical Chapter 15 `b49`;
the endpoint text and question template did not change.

All 21 expanded-arm calls succeeded. The same six synthetic controls were
unanimous on their expected choices, but all three real questions again chose
`insufficient_context` on all three repeats; the real packet still has no
expected/gold labels. Its `same_entity` probabilities were 0.33–0.39 (q0),
0.38–0.48 (q1) and 0.35–0.36 (q2). Recorded Gateway usage totals 36,903 input
and 1,251 output tokens, costing $0.001549926 across the 21 audit calls.
The added bridge raised some same-entity probabilities but did not change any
choice. Neither arm proves or disproves a published duplicate, and neither is
a production-model replay or permission to repair corpus state.

## Chapter 15 final-review input audit (read-only)

The private Chapter 15 trail from the same recorded session is at
`.data/identity-reconsideration-20260930/ch15-archived-trail/` (verified
integrity, recorded coverage, zero gaps, 5,066 records). A narrow private
report with ordered card excerpts, complete prior-tool results, first exact
request IDs and accepted outputs is
`.data/identity-reconsideration-20260930/ch15-final-review-evidence.json`.
The actual final
comparison owner considered the earlier Church of Evernight object as `p18`
(the Chapter 15 handle for the object later labeled `p46` in Chapter 19), not
just in an initial resolver lookup. The first exact Luna requests for the
Chapter 15 `r3` Judiciary-context Church and `r35` funding-context Church
included its Chapter 3 origin and Chapter 13 latest reviewed-identity
summaries; the exact first requests are
`7584ca68-7cb7-4691-8d63-df0f28a39e4a` and
`f28ca702-4664-4797-aacf-954a8b1fc9dc`, whose body hashes start
`b6733f7a` and `54e316a7`. The complete prior-inspection events are
`1dde065a-f734-4564-9a48-fa50560bbd2a` and
`2916f47b-c543-4936-8073-0c5ea91f6ef1`.
Although its ordinary candidate excerpt and facts were empty, both turns
called `inspect_prior_target` and received the complete exact Chapter 3
origin and Chapter 13 latest source blocks. The latest block explicitly
connects the Nighthawk designation to the Church of Evernight. Empty
excerpt/facts therefore did **not** mean this prior source was absent from
final review.

Both final comparisons nevertheless returned `uncertain` against that prior.
The later funding mention was accepted as `same_object` with the earlier
Chapter 15 Church mention, yielding final assignments `r3=new` and
`r35=existing→r3`. The prior inspection exposed Chapter 13 `b4`, but not
adjacent `b3`, which explicitly identifies Dunn Smith as a Nighthawk; Chapter
15's full local-Nighthawk `b51` was inspected. This is a concrete
bridge-neighborhood exposure gap, not evidence that the omission caused the
model's uncertainty or that the two published roots are duplicates. Chapter
15 is the earliest **observed** new-with-uncertainty decision in these
inspected traces; whether it is a semantic false-new or the first cause is
not proven. Retain the exact private
request/tool trace for any proposed model-facing replay.

## Frozen local controller controls and bounded old-contract run

Three source-explicit synthetic controls are frozen privately in
`.data/identity-reconsideration-20260930/local-controls-v1/`. `cases.json`
contains only the model-visible source, original candidate receipts, prior
facts and dependent comparison history. `expected-valid-responses.json` is
separate and never enters the model packet. In s0, the current occurrence was
incorrectly anchored to the Northgate Archive although the source explicitly
distinguishes the Northgate Society; a valid replacement reanchors it to its
own Society prior. In s1, two unrelated organizations share the generic
designation “the Council”; the second is a new, separate object. Neither
control has two published roots that the source says are identical. In s2,
later source identifies an earlier generic “Society” as the same
petition-signing Northgate Society, not the distinct Archive to which that
earlier private occurrence had been attached. A valid response reanchors the
earlier accepted occurrence and rejudges its old Archive endpoint. In s0 and
s2, the triggering rows genuinely select both the old group and a different
prior root; this is checked mechanically before packet capture.

The preparation mode of
`node --import tsx src/audit/identity-reconsideration-local-controls.ts`
uses the production stage and validator with `fetch` intercepted before any
network call. All three separately held expected responses pass
`applyReconsideration`. Exact first local 31B request bodies and hashes are in
`local-controls-v1/prepared-v4/`: s0 is 10,083 bytes, s1 is 8,277 bytes and
s2 is 10,131 bytes. Earlier prepared directories are superseded and are not
used by the guarded execution path.
The case-file SHA-256 is
`e7d32d7ba0e6ebc0347bf7956a7416a4cc68256f20cd3b5c88c26cdbd9225617`.
The guarded execution path requires this reviewed hash and rechecks all three
exact prepared first requests. It reports partition match separately from
entity-level relationship-pair match against held-out synthetic expectations;
neither check alone certifies semantic correctness.

The approved old-contract run is retained at
`.data/identity-reconsideration-20260930/local-controls-v1/runs/913b67c6-dbb2-40b7-b633-d5fc97cf200b/`.
Only s0 ran three full independent controller attempts; each ended
`OLLAMA_AGENT_REQUIRED_WORK_STALLED` with no applied state to score. They made
9, 11 and 11 local Ollama requests, with 44,559/7,052, 64,457/8,741 and
64,457/8,741 input/output tokens respectively. The provider-reported
durations were 253,570, 350,766 and 351,800 ms; summed usage is 173,473
input and 24,534 output tokens over 31 requests and 956,136 ms. Each attempt
inspected chapter source once, never called the prior tool, and repeatedly
received structural feedback including duplicate object IDs or incoherent
membership/rows. This is a protocol/controller failure on a source-explicit
*representable* control, not evidence of a wrong semantic choice. The runner
was stopped after the third completed s0 result to avoid six more calls of the
same old response shape. An s1 audit session was initialized at the boundary
but has zero records and sent no HTTP request; s1 and s2 have no model results.
The three frozen old-contract requests and expectations remain unchanged for
comparison with a separately reviewed flat-response contract.

## Flat-contract local controller battery (synthetic, not a Luna gate)

The separate ignored fixture
`.data/identity-reconsideration-20260930/local-controls-flat-v1/` retains the
same model-visible cases byte-for-byte (SHA-256
`e7d32d7ba0e6ebc0347bf7956a7416a4cc68256f20cd3b5c88c26cdbd9225617`).
Only the held-out expected response encoding changed to the exclusive
`objects[].assignment` contract (expected-file SHA-256
`e3bcea6ee1e10d0634314a002deca4286546922ef1a2a28ba1b2274870460c5e`);
its meanings and row actions did not change. The actual production
`reconsiderIdentityComponents` builder generated the intercepted first HTTP
bodies in `prepared-v2/`: s0 9,697 bytes, s1 7,891 bytes and s2 9,745 bytes.
Their reviewed manifest SHA-256 is
`d7f385ae233ba3e892e27fb90c74fb54eae095c2c7da01c8b8eef6f0c41b505c`.
The manifest snapshots the uncommitted production stage source (SHA-256
`a516f1014afc18344dbd3257382d3776bccfe689f37b2a44c0f60275d83a8124`)
and audit harness source (SHA-256
`6d696f29c6cf6f290c0f6083653c3416defed6756523f10846babca40013f11c`);
execution checked both hashes and every prepared first wire before dispatch.
Compared with old `prepared-v4`, the user packet is byte-identical except for
`endpointInstructions`; tool definitions, transport options and system
preamble are byte-identical. The complete HTTP bodies differ because the
response schema changed. All three held-out flat responses pass the
production validator and `applyReconsideration` before model execution.
After this frozen battery, a read-only packet review found an exposure error
in s0 and s2: old row `r1:1` advertised `r0` as its `originalAnchor`, because that
descriptor was matched by logical prior key instead of the row's own original
candidate receipt. `prepared-v2/` and the nine results below are **pre-fix**
evidence and remain unchanged. The production descriptor lookup now matches
the row's original candidate-set ID and candidate handle; its captured-request
regression passed, and the mechanical selection was independently reviewed
(post-fix stage-source SHA-256
`31b731a916170288f133448920b11245ed73b5c5255c6ab2a261454644e8c40d`).
The corrected capture and local controller battery below preserve these
pre-fix artifacts. The pre-fix results alone do not establish whether this
exposure error affected the answers.

The reviewed, loopback-only `gemma4:31b-mlx` battery (installed digest
`637cc0ff15709212de4aa694be67e3af5e80533ca538c86ad69c53c511e40840`)
is at
`.data/identity-reconsideration-20260930/local-controls-flat-v1/runs/892ce7e7-c52c-45fe-b864-9339c37f4ca1/`.
Its `summary.json`, nine per-repeat result files and private `model-audit/`
retain exact requests, raw responses, tool/controller events, usage, source
hashes, model digest and failures. No Gateway, database historian or corpus
writer was called. Each independent controller invocation inspected its two
synthetic chapter-source blocks once and made no prior-history tool call.
There was no outer retry beyond the stage's own controller feedback loop.

| Control | Full-controller outcome | First post-source answer versus accepted answer | Final entity partition | Exact entity-level row-pair set |
| --- | --- | --- | --- | --- |
| s0, current wrong Archive anchor | 3/3 completed | Accepted on assistant turn 2 in all three repeats | 3/3 match | 3/3 match |
| s1, generic-name namesake | 3/3 completed | Two `DIFFERENT_OBJECTS_FINAL_CONFLICT` feedback turns; accepted on turn 4 | 3/3 match | 0/3 exact match |
| s2, earlier-private wrong Archive anchor | 3/3 completed | One `OLD_ENDPOINT_NOT_REJUDGED` feedback turn; accepted on turn 3 | 3/3 match | 3/3 match |

The first proposed partition was already correct in all nine repeats; s1's
initial errors concerned conflicting endpoint row actions, while s2 initially
omitted rejudgment of an old endpoint. Final completion therefore should not
be read as first-answer protocol compliance.

For s1, all final outputs kept the Westport namesake new and separate from
the Eastport prior, but each added an extra reflexive
`new:r1 → new:r1 same_object` row. That is why exact row-pair scoring is
false; it is not a false identity join, and the extra row has not been silently
removed from the audit. s1 is a direct-stage negative control, **not** a
production-trigger-qualified case with a second selected root or an explicit
prior-difference trigger. s0 and s2 do exercise that trigger shape. The
source-explicit synthetic expectations were reviewed separately from the
model packet; these controls are not Chapter 19 gold labels.

The nine invocations made 27 local HTTP requests: 2 per s0 repeat, 4 per s1
repeat and 3 per s2 repeat. Exact outgoing HTTP body bytes totaled 293,052;
Ollama reported 55,617 input tokens, 12,531 output tokens and 430,515 ms
provider duration. Per repeat, s0 used 20,018 request-body bytes and
3,950/661 input/output tokens (27,901, 14,445, 14,482 ms); s1 used 42,199
bytes and 7,799 input tokens (1,710, 1,710, 1,698 output tokens; 62,425,
41,301, 52,934 ms); s2 used 35,467 bytes and 6,790/1,810 tokens (107,129,
55,856, 54,042 ms). These are provider receipts for the local synthetic
battery, not Luna cost or a full-run projection. Final partition agreement
after controller repair does not imply first-answer protocol compliance,
source-grounded correctness on the real Chapter 19 ambiguity, or readiness
to publish.

### Receipt-exact corrected packet and local rerun

The audit harness gained only a single-child `--prepared-dir` selector
(defaulting to the old `prepared-v2`); preparation still intercepts `fetch`
before any network request. From `packages/ingest`, these were the commands
used for the reviewed v1 capture and separately authorized execution:

```sh
node --import tsx src/audit/identity-reconsideration-local-controls.ts --prepared-dir prepared-receipt-v1
node --import tsx src/audit/identity-reconsideration-local-controls.ts --execute --prepared-dir prepared-receipt-v1 --reviewed-cases-hash e7d32d7ba0e6ebc0347bf7956a7416a4cc68256f20cd3b5c88c26cdbd9225617
```

The preparation command now refuses to overwrite its existing v1 artifacts.
For another offline capture, choose a **new** private child name with
`--prepared-dir`, review its manifest and first wires, and obtain separate
authorization before executing; the old `prepared-v2/` and corrected
`prepared-receipt-v1/` files are immutable evidence. The new private
`prepared-receipt-v1/` manifest
has SHA-256
`b31f0ff24df416705307ab89dd64c4e83640c2f8df67afd48f74d1d8e09c1a67`,
with the unchanged case and expected-response hashes above, the post-fix
stage source hash above, and audit-harness source hash
`f8abe76db75218a070f5c13d5f779396b148742299e9b76e634c51cec053cada`.
The guarded execution checked both source snapshots and all three exact first
wires. s0 is 9,697 bytes (SHA-256
`3f423203375373b0b7942ee3a9f2aae806657b130b93d7992be7d446a6e070c1`),
s1 is unchanged at 7,891 bytes (SHA-256
`a173c6192e55d8686c0106df7aa89d7688040a5a3c94b53bed3cc1d47bb2d648`),
and s2 is 9,757 bytes (SHA-256
`dfe1ee446cbfe77aaebda6214baf208bde2aff1a59bb94fa07309f434466fe02`).
An exact raw-HTTP reconstruction confirmed that the **only** changed wire
fields are `revisableRows[3].candidateEndpoint.prior.originalAnchor`'s
referent, designation, block and quote on row `r1:1` in s0 and s2, now
describing r1's own receipt rather than r0's. System text, response schema,
tools, transport options and every other user-packet field are byte-identical.

The corrected, loopback-only 31B results are retained at
`.data/identity-reconsideration-20260930/local-controls-flat-v1/runs/132f0538-1c81-4ed8-8ae5-11f1376f37c2/`.
All nine independent full-controller invocations completed. First proposed
partitions matched the held-out synthetic groups in 9/9; final partitions
also matched 9/9. s0 was accepted on its first post-source answer in 3/3,
with exact final row-pair matches 3/3. s1 needed two
`DIFFERENT_OBJECTS_FINAL_CONFLICT` repair turns in every repeat; it kept the
namesake separate, but exact row-pair matches remain 0/3 because of the same
extra true reflexive new-object row. s2 needed one
`OLD_ENDPOINT_NOT_REJUDGED` repair turn in every repeat; exact final row-pair
matches were 3/3. Each run inspected chapter source once, made no prior
historian call, and had no outer retry. These are controller outcomes, not
first-answer protocol passes for s1/s2. The corrected synthetic pattern does
not prove that the receipt fix caused, or did not cause, a semantic change in
the real Chapter 19 ambiguity.

The corrected nine runs made 27 local HTTP requests: 2/4/3 per s0/s1/s2
repeat. Exact outgoing request-body bytes totaled 293,129. Ollama metadata
reported 55,625 input tokens, 12,173 output tokens and 455,207 ms provider
duration; raw response bytes totaled 56,343. Per-repeat request-body bytes
were s0 20,018 each, s1 42,199/42,199/42,168, and s2 35,503 each.
Per-repeat input/output tokens were s0 3,950/547 each, s1
7,799/1,703, 7,799/1,710, 7,789/1,690, and s2 6,796/1,813,
6,796/1,808, 6,796/1,808. Provider durations were s0
25,016/12,014/12,084 ms, s1 60,772/42,118/80,276 ms, and s2
110,723/56,585/55,619 ms. These are local synthetic receipts, not a Luna
or full-run cost estimate. No Gateway, database historian, corpus writer or
ingestion restart was used.

The following release evidence remains outstanding:

- A passing authoritative Luna replay of the failure and nearest legitimate controls,
  at least three repetitions each, scored at entity level; a source-reviewed
  corrected-prefix counterfactual and meaningful reader run. This offline
  fixture and local synthetic battery do not assign gold to p46 or p47 or
  prove a correction. The real historical published-root ambiguity may be
  outside the private-only stage's coherent correction scope.
- The standing joint gate's incomplete 31B coverage. Its recorded first-response
  result is 16/17 blocking cases, with the frozen b84 case unconverged; the
  earlier 17/17 result was on 26B. The nonblocking Chapter 26 diagnostic also
  remains a separate known failure. This work has not rerun or waived the gate.

The preceding fixture, byte replay and rollback tests made no model calls. The earlier
old-contract teacher diagnostic made three recorded loopback Ollama calls;
the three serial real flat-contract teacher operations sent eight local
requests (six complete responses, two headers timeouts). The bounded
old-contract s0 controls made 31; the pre-fix and corrected synthetic
flat-contract batteries made 27 each. The two Jev probes made 42 recorded
Gateway evaluation calls in total. A typed
read-only local database snapshot attempt could not export Chapter 19 because
the current reader boundary is earlier, so the source expansion used the
previously retained typed export instead. None of these preceding experiments made a hosted
generative call, live historian query, corpus write, ingestion restart, reset
or publication.

## Gateway Luna occurrence-contract experiment (not adopted)

Following Hayden's request to test with hosted Luna while a local benchmark
was running, one read-only batch used `openai/gpt-6-luna`, reasoning `none`,
temperature 0 and nonstreaming Gateway chat. It made no local model call,
database historian query, corpus write or ingestion restart. Requests retained
the existing prompt-training opt-out; this does not assert zero retention.

The production focused owner was invoked with the full frozen Chapter 19
accepted prefix and unaccepted r32 trigger, plus the three source-backed
synthetic controls with their Chapter 5 history overlay. Both arms used inline
history, original source/candidate receipts and production tools. The candidate
changed only `meanings[]`: an enum of affected occurrence handles and an exact
array length, shared by generation and trace parsing. It did not prescribe
meaning prose or identity. The previous per-handle coverage and evidence checks
remained. Each case/arm ran three full stage invocations, without an outer
whole-operation retry or any auxiliary model call.

The private frozen preparation is
`.data/identity-reconsideration-20260930/gateway-replay/meaning-contract-v1/manifest.json`,
SHA-256 `594e39425a23d9a71d6fc2324dd8e9721cef941706457509f972bb62dfbcb609`.
All four old model-visible messages and tool definitions matched the previous
frozen inline local requests byte-for-byte; Gateway transport fields differ
deliberately. Old/new first Gateway bodies differed only in the system schema.
The real first bodies were 72,548 and 72,597 bytes, with SHA-256
`5fc017e555ab7a647c8e1e2d68cdac0116b7aa70eca8a06356f105d861928f4a`
and `e391f9ddcd5869999eb04ef942b40e9c8a82664ffab6004e8a6d955a970dde61`.
These initial tool-enabled turns have no native `response_format`; the schema
is visible in the system contract. Existing content/schema repair closes tools
and supplies the structured transport format.

Results, failed traces, exact wire archives and receipts are under
`meaning-contract-v1/runs/46a863c4-6099-49f1-b50f-5aaa830d5d5e/`.
The original candidate's tracked diff against Git commit `2c39269` and exact
Gateway harness source are preserved in
`meaning-contract-v1/candidate-source-before-rejection/`. The archived harness
SHA matches the manifest; the tracked diff passed a reverse check before the
production proposal was removed. Preserve these private artifacts alongside
the original corpus backup; they are not training gold.

| Case | Old arm | Bounded arm |
| --- | --- | --- |
| s0: distinct Archive/Society continuations | 3/3 correct partition and required relationships | 3/3 |
| s1: existing Eastport Council and new Westport namesake | 3/3 correct partition and required relationships | 3/3 |
| s2: legitimate Society reanchor and occurrence continuity | 3/3 correct partition and required relationships | 2/3; one stalled false unresolved split |
| Real Chapter 19 r32 | 2/3 controller completion | 3/3 controller completion; not semantic gold |

The bounded s2 failure repeatedly left r0 unresolved while binding r1 to p1,
despite its own `same_object` rows identifying the occurrences. The existing
controller correctly rejected the contradiction and stopped. This fails the
required unanimous legitimate-control gate; it does not prove the schema
caused the split. Other bounded first proposals included a duplicate prior
root that required repair. Independent review also found a reversed seal
relationship in one accepted occurrence meaning. No prose parser, forced
partition repair or deterministic semantic veto was added.

All six real first content finals already supplied r11/r29/r32 meanings in
both arms. Hosted Luna therefore did not reproduce the local 31B meaning-ID
failure. All five completed real responses left r11/r29 on p47 and r32 on
p46, replacing the triggering join with `uncertain`; none repaired the earlier
Church assignments. Some accepted relationship rationales were inconsistent
with their enum labels. Every real invocation used three to five explicitly
marked query-mismatched historian snapshots. These are coverage gaps, not clean
prior retrieval. Neither completion nor uncertainty establishes global p46/p47
identity or nonidentity.

The batch made 24 stage invocations and 116 HTTP requests, below its hard
192-request cap; 22 invocations completed. All responses had usage receipts:
1,215,929 prompt tokens, including 903,576 cached tokens, 39,537 completion
tokens and zero reported reasoning tokens. Gateway `usage.cost` totalled
**$0.067839685**. This is the cached diagnostic batch's recorded cost, not a
full-run forecast. Raw first JSON parsed in 20/24 cases; the production parser
recovered the four malformed first responses. Raw syntax, parser compatibility,
controller completion and semantic approval remain different measures.

The bounded schema is retained only as an explicit audit argument, analogous
to the existing shared-history presentation experiment. Normal production
reconsideration keeps the prior open contract; no new environment flag, cache
arm or publication-provenance setting is adopted. The current Gateway helper
requires fresh no-send preparation after a source change; the original paid
manifest remains immutable and is not silently reusable. Preparation alone
never grants permission for another paid batch.

Post-rejection no-send verification, using the archived local transport
configuration, reproduced the default stage's original 72,486-byte HTTP body
exactly: SHA-256
`bed4ca0756ee9267520d80c15725057ca4af2c9dc9f5e8b560977a0700c4dfe6`.
The private capture is `meaning-contract-v1/production-open-verification`;
zero endpoint requests and zero historian calls were dispatched. The stage
module's source fingerprint naturally changes when retaining audit helpers,
but its default request and controller behavior do not.

Structural checks before the live batch passed ingestion typecheck and the full
suite (796 passed, four skipped). Independent Astra review verified transport
guards, source/receipt fidelity, accepted control partitions and the failed
arm. After rejecting production adoption, typecheck and the final full suite
passed (795 tests, four skipped; two workers and a 15-second test-runner ceiling
for the archival replay). This changes no model request deadline or retry.
Database migrations, reader UI changes and corpus writes were N/A to this
advisory review; incomplete historical retrieval and semantic calibration remain
accepted diagnostic limits, not waived release gates.
The standing joint gate, local 31B replay, historical identity correction
and meaningful reader run remain unresolved. A bounded next diagnosis is the
earliest observed Chapter 15 identity creation with its exact prior source,
including the recorded Chapter 13 b3-to-b4 bridge neighborhood. That is an
input-exposure hypothesis to replay, not a proven cause or an adopted fix.

## Gateway judgment-delta experiment (not adopted)

The October 1 audit-only invocation used the pure compiler with a new response
contract: retain or replace old judgments, emit additional bridges, choose
new/unresolved for unanchored classes, and keep or rewrite occurrence meanings.
No independent `objects[]` partition was requested. Exact original bindings,
receipt tuples, current versus historical meanings and judgment exposure were
shown. Fresh affected judgments use the chosen current meaning; retained rows
keep historical row-local meaning and exposure. Ordinary production requests,
tools, call counts and publication behavior are unchanged.

One read-only Luna batch used the same frozen real Chapter 19 prefix and s0–s2
controls, plus s3, whose source explicitly leaves an unsigned note's sender
unresolved between two existing councils. Its Chapter 5 prior occurrences are
constructed synthetic records from frozen fixture source, not production
history. Each case/arm ran three focused invocations, not the outer production
whole-operation retry envelope. No local models, database queries, corpus
writes or ingestion restart were used.

The frozen preparation is
`.data/identity-reconsideration-20261001/delta-gateway-replay/e8f6a197-6ab3-4985-85ac-ad673c9b05c6/manifest.json`,
SHA-256 `2257e4c0b9acbb992fe49ffecfb84ad63b8f6f87ff204fde9c5dc26bb60c9efc`.
Complete requests, failed finals, feedback, tools and receipts are under its
`runs/149dc1cd-63bc-48e5-bb5d-4b759e55384f/` directory. Source, candidate and
original-judgment evidence matched across arms; model packets excluded expected
labels. The real baseline first body still matches the preceding experiment
byte-for-byte. The delta first body is **108,169 bytes versus 72,548** baseline:
output responsibilities were reduced, but input grew 49.1%. The packet grew
from 62,137 to 89,171 bytes; revisable rows grew from 31,082 to 54,289 bytes.

| Case | Existing partition arm | Delta-only arm |
| --- | --- | --- |
| Real Chapter 19 r32 | 2/3 controller completions | 0/3 |
| s0: distinct Archive/Society continuations | 3/3 expected groups and relations | 3/3 |
| s1: legitimate new namesake | 3/3 expected groups and relations | 3/3; endpoint-meaning defects |
| s2: valid later identification/reanchor | 3/3 expected groups and relations | 1/3; one accepted false split, one stall |
| s3: genuinely unresolved existing sender | 3/3 expected groups and relations | 3/3 grouping; one extra false exclusion |

The real delta failures omitted replacement endpoints/dispositions, failed to
cover composite endpoints completely, and repeatedly borrowed Chanis Gate
endpoints from adjacent row r29:0 while revising r29:1. Its frozen r29:1 endpoint
is r11 plus prior p47, not Chanis Gate. Code correctly rejected these changes;
no accepted state was applied. Baseline historian query-mismatch counts were
4/3/2, versus delta 5/4/7. These retrieval gaps remain diagnostic limits, not
proof of global p46/p47 identity or a semantic gold label for completion.

Independent prose review found that delta s1 occurrence meanings were correct
but several `candidateMeaning` fields described the subject Harbor Council
instead of their Eastport endpoint. In s2, one accepted false split paired a
`different_objects` label with a rationale asserting continuity. In s3, one
accepted final excluded Eastport through its r0 occurrence while correctly
returning uncertainty to that same prior identity. The source explicitly permits
Eastport. Required-pair **subset** scoring missed that extra false relation;
the complete canonical row-pair comparison did not match. Grouping, all emitted
relations, endpoint meaning and source-grounded prose require separate review.

The batch attempted all 30 invocations and made **168 HTTP requests**, below
its 192-request cap. All had usage receipts: 2,578,948 prompt tokens, including
2,163,049 cached tokens, 69,552 completion tokens and zero reported reasoning
tokens. Gateway `usage.cost` totaled **$0.108381265**. This cached diagnostic
cost is not a production forecast. No unused request allowance is treated as
permission to change this frozen experiment.

Typecheck and the full ingest suite passed: **821 tests, four existing skips**.
Independent Astra review cleared source/receipt fidelity, privacy and transport
guards; 34 targeted tests passed. A late harness-only metrics edit after launch
was exactly reverted to the prepared source hash; the running process had
already loaded, hashed and checked the frozen module before dispatch. The
requests and results belong to that immutable preparation. Advisory checks
covered single ownership, mechanical-only compilation, input/protocol error
routing, nonmutation and private traces. Migrations, reader changes and corpus
writes are N/A. Historical retrieval and the full production gate are unresolved.

**Decision:** retain the delta contract only as an explicit audit experiment;
do not enable it in production. The narrower next hypothesis preserves the
working partition request as a model planning scaffold but derives membership
from active explicit judgments. Compare complete derived classes to that plan,
never seed unions from its membership. If a join lacks a surviving positive
path, show the planned class and surviving components and allow the model to
supply an evidence-backed judgment **or revise its plan**. Do not force a
particular link, identity, reanchor or novelty decision. The frozen tests already
preserve four supported archived finals and reject the fifth unsupported join;
this hypothesis still needs implementation and live failure/control replay.
It does not solve semantic-label or endpoint-prose errors by itself.

## Gateway positive-support experiment (inactive; semantic gate failed)

The narrower October 1 candidate preserves the existing partition prompt,
packet, schema, tools and transport. The audit-only `partition_supported` arm
checks that every proposed affected object has a surviving explicit
`same_object` path. Affected old groups and proposed memberships cannot provide
that path. It checks the owner's labels mechanically, not their semantic truth.
Missing support returns the proposed class and its disconnected components to
the same owner, allowing either a source-backed judgment or a revised plan.
Missing original comparison records are a nonretryable frozen-input gap;
explicitly recorded empty comparisons are valid. Production remains unchanged.

The frozen preparation is
`.data/identity-reconsideration-20261001/supported-gateway-replay/7dee6690-06b2-4104-b4a2-7b702b48257f/manifest.json`,
SHA-256 `c217d919c098684a8fba0629cc426f2444f109243618d02285b49e217d07a9f9`.
Results and complete private requests, tool payloads, feedback and receipts
are under `runs/5f721aa7-9d7d-4948-9960-a2ac32c5bef6/`. The five cases are
the same real prefix and s0–s3 controls as the delta experiment. Every paired
first request is byte-identical, and matches the preceding baseline. Each arm
ran three focused invocations, not the outer whole-operation retry envelope.
No local model, tokenizer, embedding, database query, corpus write or restart
occurred. Independent Astra review verified the frozen hashes and traces.

| Case | Existing partition arm | Positive-support arm |
| --- | --- | --- |
| Real Chapter 19 r32 | 2/3 controller completions; one unsupported accepted join | 2/3 completions; completed joins positively supported |
| s0: distinct Archive/Society continuations | 3/3 source-correct | 3/3 |
| s1: legitimate new namesake | 3/3 source-correct | 3/3 |
| s2: valid later identification/reanchor | 3/3 source-correct | 2/3; accepted false split |
| s3: genuinely unresolved existing sender | 3/3 source-correct | 3/3 |

The new missing-support feedback occurred **zero times**. The archived
unsupported final is rejected in a no-model test, and this live baseline
reproduced the unsupported acceptance, but the candidate did not emit that
same bad final. Therefore this batch does not establish live repair convergence
after the new feedback. The real candidate's failed repeat used prior/anchor
tool arguments absent from the original receipts. Historian query mismatches
remain explicit; completion is not a semantic gold verdict for the real case.

The decisive s2 failure (`s2-1-1.json`) inspected both source blocks and all
four relevant prior histories with no retrieval gaps. It nevertheless left
r0 unresolved, declared r1 different from r0, and treated r0's link to p1 as
uncertain despite the later source explicitly identifying the earlier Society.
Its rationale discounted that identification because the first occurrence
did not itself give the full name. No controller feedback preceded this
response, and its initial request was byte-identical to baseline. This is an
observed model marginality, not evidence that the new check caused the split.
It still fails the unanimous semantic release gate.

Independent review checked every control's full nonreflexive relations and
fresh subject/endpoint prose, not just expected-pair inclusion. The other
controls passed. In s0, retained historical row interpretations still describe
the old mistaken Archive association while the new occurrence meaning
correctly describes the Society. Retention preserves that historical snapshot;
these results do not claim that every stored prose interpretation was rewritten.

The batch made **142 HTTP requests** for all 30 invocations, below the
192-request cap. All 142 have usage receipts: 1,155,774 prompt tokens,
including 881,230 cached tokens, 37,628 completion tokens and zero reported
reasoning tokens. Gateway `usage.cost` totals **$0.06193365**. This diagnostic
cost is not a full-run estimate or proof of promotional pricing.

Typecheck and the full ingest suite passed: **830 tests, four existing skips**.
After the final composite-endpoint assertion, the focused support/HTTP-guard
tests passed **17/17**; independent Astra support/legacy tests passed **28/28**.
The full suite was not rerun after that assertion-only test edit. Whitespace
checks passed. Advisory review covered one semantic owner, enum-only graph
assembly, missing versus empty input, exact receipts, nonmutation, bounded
repair and private traces. Migrations, reader changes, publication and backup
operations are N/A. Semantic reliability, historical retrieval and the
standing combined production gate are outstanding, not waived.

**Decision:** keep the candidate audit-only. Do not activate it or restart
ingestion. The next presentation hypothesis concerns final Chapter N evidence
versus an occurrence's initial interpretation, not a new output contract or
a deterministic identity override. It requires its own paired failure/control
replay and cannot make the unexercised repair path or legacy joint gate pass.

## Gateway chapter-evidence experiment (controls pass; operational gate held)

The next audit-only arm replaced one sentence: identity is judged for each
occurrence from all supplied or inspected source through this chapter,
including later source that identifies an earlier occurrence. It did not
change the schema, packet, examples, prior-root restriction, history meanings,
tools, controller or retry envelope. Both arms use the positive-support check.
The candidate adds **131 request bytes** per case; every other initial wire
byte matches baseline, which matches the preceding frozen supported packet.

Preparation:
`.data/identity-reconsideration-20261001/chapter-evidence-gateway-replay/be73cedd-97c6-425e-ae8d-eaf9b1971447/manifest.json`,
SHA-256 `6fbabc65002b5f111abd916de6535a354eb98d4763df40b583c629a92938714c`.
Complete results are under `runs/d349ed18-5d1c-43c8-895c-0520c3638bbb/`.
Independent Astra inspection verified all nine implementation, five fixture,
62 block and ten wire hashes, private permissions and blinded packets. The
initial dispatch was rejected by automated approval review. Read-only checks
proved unchanged source/provider scope and the exact one-sentence wire delta;
the same command was then accepted under Hayden's ongoing Luna-test request.
The rejected attempt sent nothing. No restriction was bypassed.

| Case | Supported baseline | Chapter-evidence candidate |
| --- | --- | --- |
| Real Chapter 19 r32 | 0/3 controller completions | 2/3; one nonconvergent repair |
| s0: distinct continuations | 3/3 correct | 3/3 |
| s1: legitimate new namesake | 3/3 correct | 3/3 |
| s2: valid later identification/reanchor | one stall, two correct partitions/relations | 3/3 correct; 14/4/5 HTTP turns |
| s3: genuinely unresolved sender | 3/3 correct | 3/3 |

All **12 candidate control repeats** passed independent review of grouping,
the full nonreflexive relation set and fresh subject/endpoint prose. Candidate
s2 used the later identifying block correctly. Baseline s2 repeat 2's identity
metrics passed, but its fresh wording reversed who bore the seal and who was
sent; these are separate source/prose inaccuracies, not caused by the candidate
clause. Retained historical row wording stays unchanged. Three repeats measure
this bounded result, not determinism or proof that the clause alone caused the
improvement. The real case still has no semantic gold label.

Candidate real repeat 0 exercised `POSITIVE_SUPPORT_MISSING` at turn 6. The
owner responded by withdrawing r29 to an unresolved object instead of
inventing a positive judgment. That is an allowed repair route, not proof that
its semantic choice was correct. It did not update dependent rows coherently
and exhausted 16 turns. The newly split endpoint `{r11,r29,p47}` survived in
retained rows **r30:2 and r31:2**, spanning two proposed groups. The current
bare `CANDIDATE_BINDING_CONFLICT` feedback hides those IDs; the model instead
repeatedly edited r29:1/r32:1. The long s2 repair also cycled bare final-label
conflicts and endpoint coverage. This demonstrates a repair-observability
defect, not a proven sole cause of every failure.

The batch made **142 HTTP requests** for 30 focused invocations, below its
192-request cap. Usage receipts cover all requests: 1,631,736 prompt tokens,
including 1,329,873 cached tokens, 62,699 completion tokens and zero reported
reasoning tokens. Gateway `usage.cost` totals **$0.082370455**. No local model,
embedding, tokenizer, database query, corpus write or restart occurred. The
outer production retry envelope and standing joint gate were not exercised.

Typecheck passed. The full suite passed **832 tests with four existing skips**;
the new comparator file was created after that run's collection, so the final
four-file run separately covered it: **40/40 passed**. Whitespace checks passed.
Advisory review covered one semantic owner, a single isolated prompt change,
original byte ordering, nonmutation, private traces and source-gated tools.
Migrations, publication and reader changes are N/A. Historical retrieval,
complete repair convergence and the combined production gate remain open.

**Decision:** retain the one-clause candidate audit-only; the full operational
gate has not passed and ingestion stays held. The next justified hypothesis
enriches existing mechanical feedback with exact offending row IDs, frozen
bindings and their proposed assignments, including every broken retained
composite row. It may ask the owner to revise its plan **or** rejudge rows from
source; it must not prescribe labels, erase judgments, add a retry budget or
introduce a second authority. Validate against the recorded repair continuation
with its complete tool history and nearest valid controls.

## Mechanical row feedback and exact no-send continuation

The controller candidate now has an audit-only fifth argument,
`row_coordinates`; `existing` remains the default. It enriches the same
mechanical rejection with the offending row/action/replacement index, model
relationship, frozen binding and prior receipt, proposed assignments and
original/missing endpoint coverage. When an existing check rejects a retained
composite binding, the report includes all broken retained bindings. It does
not diagnose unvalidated replacement endpoints first, change acceptance,
prescribe labels or independently invalidate rows. Historical prose is not
duplicated into this feedback.

The old error messages, precedence and incomplete-progress keys are preserved.
An initially proposed coordinate-hash progress key was removed during review:
better diagnostics must not create new retry states. Original endpoint and
source validation still precede replacement diagnostics. Healthy requests,
schema, tool definitions, call counts and the 16-turn budget are unchanged.
The exact real candidate turn-7 conflict identifies **r30:2 and r31:2**. The
actual 14-request s2 continuation is also covered, including malformed turn-6
content recovered by the unchanged production parser, not hand-rewritten JSON.

Root typecheck passed and all **50 tests in seven affected files** passed.
Independent Astra review cleared the final stage/test/doc changes. These are
structural checks, not live convergence or the standing production gate.
Source hash at this checkpoint:
`304466ecbbe57360785bb51d6cdf8d83c312d16ee94dd1576c718af8ac848f45`.

The separate no-send probe ran the current production builder/controller with
the earlier archived bounded-contract Chapter 19 repeat. Its first four
outgoing bodies were byte-identical to the archived bodies; it served only
their four complete, hash-verified raw responses. Nine original trace events,
six historian calls and three original query-mismatch gaps matched exactly.
It captured the genuine fifth, schema-only request containing the original
fourth final and `POSITIVE_SUPPORT_MISSING` feedback, then stopped before any
network dispatch. It uses `existing` feedback and the original bounded meaning
schema; it does not validate the newer chapter-evidence or coordinate arm.

Private result:
`.data/identity-reconsideration-20261001/supported-prefix-no-send/21a442fa-09d0-4179-af61-d62702328dc3/result.json`,
SHA-256 `6aa9696edbab62f435e91b665439f7ffc487b1332b01cafa116f7d3a57d187ae`.
The captured request hash is
`31096468e64a4fe1cea830a53826b445c47cc66ca2bfdd4e45e7dc5cc2f518dd`.
Independent verification rechecked archived payload/raw/body hashes, byte
counts, all eight current source hashes, private permissions and the four
served/zero sent counters. Injected archived responses are not new provider
generation, usage or training approval.

This is an exact **constructed controller continuation**, not natural model
generation under the supported gate, recovered original historical database
results, real-case semantic gold or a successful repair. The preserved original
query gaps remain gaps. The probe fails closed on any request/trace/history
drift, including SDK-wrapped fetch errors, with a byte coordinate and hashes;
it never delegates native fetch even during fixture loading.

The separate coordinate-feedback A/B harness successfully prepared five cases
with zero network dispatches. It replays the newer chapter-evidence real
candidate's first seven raw responses and s2 candidate's first six, stopping
before their changed control feedback. Every prefix request, raw response,
trace event and historical tool invocation is pinned. The `existing` first
continuations also match the archived next requests directly. Paired first
continuations differ only in the last repair-feedback message; the healthy
s0/s1/s3 controls start with identical wires. Both arms retain the open meaning
contract and full 16-turn controller budget, counting injected turns against
that budget. There is no response injection after the first difference.

Preparation manifest:
`.data/identity-reconsideration-20261001/row-feedback-gateway-replay/e6bb22f0-ad28-43c2-bcbf-c0f7f4ef36f4/manifest.json`,
SHA-256 `4934605ba1c37fc9e3a9cc4ace23638f7c91349a7d6fcf1f32a834b8bb757dd7`.
Harness source:
`b48156d975330e94a0ea2fba140eb2e9c0b8252ac7372fb5eadacc72978f11d8`.
The planned comparison has 30 operations (five cases, two arms, three repeats)
and a hard cap of 192 actual Gateway HTTP attempts including transport retries.
Injected historical responses have per-response provenance and explicit
nontraffic/noncost annotations. **Only `actualGatewayReceipts` measure new
traffic and cost**; generic model-audit responses also contain the simulated
historical prefix. These are forced continuations, not naturally reproduced
failures or training-approved corrections. Original retrieval gaps remain.

Root typecheck and four new harness tests passed. The latest combined full
suite passed **848 tests with four existing skips**. Advisory review checked
unchanged authority/defaults, exact bounded continuation, source privacy,
failure preservation and cost lineage; database, publication and reader writes
are N/A. Live convergence and independent endpoint-prose review are pending.
Neither structural tests nor prepared/no-send artifacts permit activation,
corpus repair or an ingestion restart.

### Live paired continuation result: targeted recovery, semantic gate held

Root executed the reviewed manifest once. The same five fixtures, 62 source
blocks, provider/model/reasoning settings and provenance gaps matched the
preceding accepted chapter-evidence audit; only the new feedback arm differed.
No additional source scope, local model, database call or corpus write was
introduced. Private results:
`.data/identity-reconsideration-20261001/row-feedback-gateway-replay/e6bb22f0-ad28-43c2-bcbf-c0f7f4ef36f4/runs/c5068670-26bc-4c46-97a5-7dbcf2e875fa/`.
Summary SHA-256:
`43f3774b02f6473b85f20feec57d0af77fd28818931358e4b347cb131f315deb`.

All 30 operations ran. The real forced continuation completed **0/3 with old
feedback versus 3/3 with row coordinates**. Old repeats stalled after two new
requests with the same composite-binding conflict. Candidate repeats used
two, one and two new requests respectively. In candidate repeat 0, the owner
first changed the named r30:2/r31:2 rows but omitted r29 endpoint coverage;
precise coverage feedback prompted a second answer covering both endpoints.
All three candidates preserved the provisional withdrawal partition, with no
invented positive join. This is a protocol-recovery result, not a semantic
gold label for the real prior identities.

All **12 candidate control repeats** completed with the expected entity-level
partition and complete directed nonreflexive relation set. The old arm passed
11/12: s1 repeat 0 stalled on a spurious self-distinction. The six s3 repeats
preserved unresolved identity and uncertainty to both known priors, without a
new identity or forced assignment. Speed was not uniformly better: the s2
candidate repeat 0 needed six new requests and several distinct mechanical
repairs; its old counterpart used four. Healthy requests remained identical,
so differing initial outputs are not evidence that the feedback caused them.

Independent Astra source/prose review **withheld full semantic clearance**:

- s2 candidate repeat 1 correctly assigns identity but its fresh r1:0
  prior:p0 rationale reverses the supplied Society-sent-clerk action.
- Real candidate repeat 0 overstates which original composite members an
  individual replacement covers, although the complete replacement set covers
  them correctly.
- Real candidate repeat 2 describes abstract Sequence levels/paths as stored
  where the supplied source stores potion formulas for Sequences/materials.
  Repeat 1 attributes staff collection directly to the organization; retain
  that source-wording concern separately rather than declaring the real prior
  identities wrong.
- Old s1 repeat 2 has correct labels but confuses subject/endpoint wording in
  a fresh rationale. This is not a candidate regression.

Retained historical wording remains historical provenance, not a new semantic
decision. Newly written rationales can still be inaccurate despite valid
partitions and labels; these outputs are not approved training targets.

There were **103 actual HTTP requests and 103 receipts**, below the cap of
192. An additional **78 historical response injections** are explicitly
nontraffic/noncost; the generic private wire trail consequently has 181
request records, not 181 billable requests. Actual-only receipts report
737,858 prompt tokens (589,646 cached), 38,993 completion tokens, zero reported
reasoning tokens and Gateway `usage.cost` **$0.043911735**. All 12 forced
prefix traces and historian records/gaps matched their originals. The maximum
final turn was 12, including the injected prefix; no budget reset occurred.
Frozen source hashes remained unchanged.

**Decision:** retain the measured mechanical improvement audit-only. The next
narrow experiment asks Jev to flag the freshly authored source/endpoint prose
errors alongside valid controls. It is observational and cannot repair or
publish a decision. A fresh combined production-controller replay and the
standing joint gate remain required before any activation or ingestion run.

If repair still needs a responsibility split, keep it inside the same owner:
a provisional partition plus an explicit model disposition for **every**
affected row, followed by a bounded call for mechanically broken or
model-marked rows. Rejudging only mechanically invalid rows is unsafe because
coherent old labels can still be semantically stale. Publish neither call on
its own; apply the complete result atomically through the existing gate. This
is a contingent refactor, not implemented behavior. Its extra context and
call cost must be measured; the rejected delta arm warns against assuming a
new schema alone makes the task easier.

### Jev selected-prose audit: first presentation failed

The next audit froze nine blinded packets: four observed fresh-wording leads
and five legitimate adjacent controls, including new identity, prior-only
endpoint, unresolved identity and correctly divided composite coverage.
Each packet retained complete frozen source, exact subject/endpoint receipts,
proposed objects, sibling replacements, relevant inspected prior results and
retrieval gaps. Three shared questions evaluated source support, endpoint
explanation and other material defects. Expected answers stayed outside model
state. Ambiguous cross-question dimensions were explicitly unscored; these
labels judge local wording, not the real case's global prior identities or
training suitability.

Preparation:
`.data/jev-audit/reconsideration-prose-19b35d73-2c58-41fa-af2b-642332bc9c50/`.
Cases SHA-256:
`be0b473bb152e30361f315a981078ca01ca7695beb41eee1f98a5e25eb9c7683`.
The pre-call private manual expectations have SHA-256
`7aa4102893e9acdba87a51394428ff09155d40ff712c4bc2e1b06a2b2c79ef9e`;
they were never supplied to Jev. Results:
`.data/jev-audit/reconsideration-prose-evaluation-20261002-0449/`.

All **27 evaluations** completed on the immutable packets without
application-level retries. Completion is not a semantic pass: the custom case file contains no
expected labels, and the CLI's standard category summary does not score these
custom questions. Independent review found **16/24 scored question dimensions
unanimously correct**, or **50/72 individual answers correct**. Only **1/9
packets** passed all their scored dimensions unanimously.

Jev called every selected explanation source-supported. It therefore missed
all three scored source failures in all repeats: sender/recipient inversion,
self-negating wording, and formulas versus abstract Sequence storage. It also
missed the individual-replacement coverage overstatement in all repeats.
Only the self-negating lead was detected, through the endpoint question.
Conversely, the endpoint question wrongly flagged three valid controls in
every repeat; the valid unresolved control disagreed across repeats. The
correct adjacent real-case coverage control passed. The other-defect question
returned absent throughout; this battery has no positive unknown-defect case
and establishes no recall for that question.

The sender/recipient false negative carried **0.90–0.92 provider confidence**
and **0.93–0.95 supported-choice probability**. These are distinct quantities;
neither supplies a safe correctness threshold. An earlier 24-evaluation
standard-control run passed its intended categories but also produced stable
extraneous classifications, so it did not establish general audit accuracy.

Actual provider metadata reports 151,341 input tokens, 3,644 output tokens and
Gateway cost **$0.006356322** for this nine-packet battery. The standard-control
battery cost **$0.00383355**. Fresh receipts are nonzero; promotional free
pricing must not be presumed. No database, local model, publication, training
approval or ingestion restart occurred.

**Decision:** reject this presentation as a production gate. Preserve the
failed arm. One bounded focused presentation test will promote the exact
selected wording and its endpoints, retain complete source and sibling
coverage, and exclude unrelated historical model interpretations from the
model packet only. It uses the same nine cases, pre-call labels and three
repeats. That bundled presentation change cannot isolate the effect of each
individual field or wording change, and it will not be rerun until green.

### Focused Jev presentation: coverage improvement, overall failure retained

The single focused arm promoted the literal selected comparison before source
and historical bindings. It kept all chapter source, exact subject/selected
endpoint and sibling receipts, source exposure, prior inspection results and
retrieval gaps. Unrelated proposed meanings and historical model judgments
were removed from this packet only. Outside-scope row subjects correctly have
no invented new meaning or partition assignment. The same opaque IDs,
question criteria, pre-call manual labels and three unscored ambiguities were
preserved. Field-binding wording changed uniformly. Independent review
verified all nine projections, original archive hashes, current helper hashes
and private permissions before dispatch.

Preparation:
`.data/jev-audit/reconsideration-prose-focus-3d3d5a13-bc59-43a9-9492-874b6979fcb0/`.
Manifest SHA-256:
`9ddcf61c644db71df83627a3c457180b7c47b792e740916df05651c4ee980b29`.
Cases SHA-256:
`ed1153f1aeaafc59732ef0e050dcb2107fb6fe83e8a5c6fa587e40db2409021f`.
Results:
`.data/jev-audit/reconsideration-prose-focus-evaluation-20261002-0508/`.

All 27 evaluations completed without application-level retries or terminal
errors. **14/24 scored
dimensions** were unanimously correct, with **44/72 individual answers**
correct and **1/9 packets** passing all scored dimensions. This did not improve
overall discrimination over the first presentation. The endpoint question
returned misaligned for **every answer**, including all valid controls;
detecting the composite-coverage lead therefore did not demonstrate
discrimination. The self-negating lead remained
correctly flagged by the endpoint question, while its source question varied.
Sender/recipient inversion and abstract Sequence storage remained false
negatives in all repeats. The actor-inversion false negative still carried
0.82–0.89 provider confidence.

All four synthetic valid controls now received an incorrect endpoint flag in
every repeat. The adjacent valid real-case coverage control regressed to
incorrect source and endpoint flags in all repeats. One legitimate new-entity
control also received two incorrect source flags. The unknown-defect question
still had no positive control and cannot establish recall.

Actual provider metadata reports 145,740 input tokens, 3,699 output tokens and
Gateway cost **$0.00612108**. The bundled presentation change does not isolate
why any answer changed; low cost and repeated consistency do not make its
answers semantic truth.

Application attempts and Gateway-internal routing are different axes. Both
batteries have 27 successful application calls, all at attempt zero; metadata
records 32 original and 31 focused provider attempts. Five and four internal
DigitalOcean 503 attempts respectively fell back successfully to TypeSafe AI.
These complete routing receipts remain private. No new provider selection,
fallback configuration or production retry policy was introduced; claiming
zero retries at every layer would be incorrect.

**Decision:** stop this packet experiment, retain both failures, and do not
make Jev acceptance authority or threshold away its errors. Separate the
effect of explanatory wording from fields consumed by future authoritative
decisions before treating every prose symptom as a release blocker. Existing
identity/publication owners and release gates remain unchanged.

The post-change advisory review covered read-only authority, literal
projection, complete evidence and sibling coverage, blinded labels, exact
archive/code hashes, bounded transport retries, immutable private writes and
preserved failed arms. Database/publication/reader changes and migrations are
N/A. Private fixture integration tests explicitly skip when original archives
are unavailable; clean-CI coverage is consequently incomplete, not a semantic
pass. Root typecheck passed, focused exporter tests passed 7/7, and the full
ingestion suite passed **855 tests with four existing skips** (79 passing
files, one skipped). No production default, local service, corpus, worker,
training approval or ingestion cursor changed.

### Consequence trace: rationale defects are not published claims

A read-only trace of the three candidate leads distinguished explanatory text
from fields that actually drive the pipeline. The sender/recipient inversion,
individual composite-coverage overstatement and abstract Sequence storage
assertion occur in **rationale**. Their selected candidate meanings correctly
describe the Archive or Church. The synthetic subject's fresh current meaning
correctly says the Society sent the clerk. The real Sequence subject is
outside affected meanings, so its replacements preserve the old row-local
meaning, which correctly describes stored formulas for Sequences.

`applyReconsideration` retains those distinctions by explicit bindings and
model-emitted relationship labels. `identity-context.ts` derives endpoint IDs
from those bindings, not from the prose. If these audit outputs were adopted
in production, resolved `different_objects` rationales would persist as
private distinction provenance; the unresolved sibling is recorded separately
without a published pair. This experiment adopted none of them.

In the same chapter, `extract.ts` supplies the accepted occurrence's
`currentMeaning` to component review, not the selected comparison rationales.
Default compact earlier-difference cards supply handles rather than rationale;
the complete rationale remains private audit lineage. A later reconsideration
can include a scoped row's rationale, and chapter-gated prior-history tools
can show persisted distinctions to identity and component models with exact
source and `historical_review_not_binding`. That is a contingent future
model-input risk, not direct claim or article publication. Reader/article
code does not render these reviewed-identity rows directly; an intervening
model judgment and published claim would be required for reader corruption.

The training inventory can enumerate a successful raw response, but leaves
its semantic review `unreviewed` and eligibility `not_approved`. These flawed
responses are not approved positive targets. Keep the original failed wording
and the diagnostic lineage; do not silently rewrite or delete it.

**Implication:** retain the defects and withhold a claim of complete semantic
clearance, but do not make rationale perfection an additional release gate or
add a universal Jev veto. No downstream corruption was observed in this
read-only experiment. The meaningful next validation remains the combined
production-controller replay and standing joint gate, followed by reader
evidence; the forced continuation does not replace them. A new repair stage
is not justified solely by these explanatory errors.

## Fresh comparison-owner continuation preparation — October 2

Status: **offline preparation passed; live dispatch blocked by external-data
approval; no production activation or ingestion restart.**

The next audit invokes `reviewIdentityComparisons` itself rather than returning
archived final decisions or adding another retry wrapper. Historical `r0–r31`
responses pass through the actual transport parser, native tools, feedback and
comparison controller: all 159 request/raw-response exchanges, tool arguments,
results, complete traces and accepted outputs match the archive. Source and
candidate tools execute their production callbacks; prior tools return their
exact matched archived receipts, not a reconstructed database. The fresh `r32`
comparison and any resulting reconsideration are never injected.

The paired arms change only the nested reconsideration contract: current
`inline/open/partition/existing` versus audit-only
`inline/open/partition_supported_chapter_evidence/row_coordinates`. The actual
owner retains its initial attempt plus three whole-operation retries. Separate
mocked tests pin `r0@42 → r1@42 → r1@43` after a transient nested failure, and
confirm a missing trusted prior receipt stops without retry, historian call or
advancement. These tests are not evidence of a live provider retry.

Final private preparation:
`.data/identity-reconsideration-20261002/owner-gateway-replay/8c62155a-a8ac-43a2-acb3-f9fa3df82fea/manifest.json`,
SHA-256 `603d40af8254babdb8a7e21ada4dde93b1e103fb51aca27efb91a359fe85637a`.
An independent root preparation in `root-no-send-20261002-1315/` produced the
same manifest bytes and hash. Astra independently verified the frozen artifact,
15 dependency hashes, private permissions and first requests. Every paired
first request is identical; the real first request also equals the archived
`r32` bytes. Preparation denies fetch throughout helper loading and controller
execution, except for explicitly injected historical responses, and dispatches
zero requests.

The isolated runner is intentionally separate from normal Vitest discovery:

```sh
IDENTITY_R32_OWNER_MODE=prepare \
IDENTITY_R32_OWNER_OUT=.data/identity-reconsideration-20261002/owner-gateway-replay/NEW-PREPARATION \
pnpm --dir packages/ingest exec vitest run \
  --config src/audit/vitest.identity-owner-gateway.config.ts \
  src/audit/identity-reconsideration-owner-gateway-replay.test.ts
```

Use a new private output directory; existing manifests cannot be overwritten.
The hashed runner includes only this file, runs serially, and supplies an
explicit public Vitest injection marker. Execute mode requires that marker,
the reviewed manifest hash and an explicit 192-request ceiling. A normal
configuration with leaked execute flags fails before loading the manifest or
fetching. Worker `process.argv` was experimentally empty, so it is not used as
dispatch authority. Neither runner nor harness changes a production API or flag.

The planned battery is five cases × two arms × three repeats: one historical
continuation and four fresh two-occurrence controls. Every actual Gateway HTTP
attempt, including transport and whole-operation retries, shares one 192-request
cap; historical injections are nontraffic and noncost. That ceiling does not
guarantee all 30 operations will complete. Partial coverage must remain partial.
Complete private requests, responses, tool payloads, failures and actual cost
receipts are retained if a separately authorized execution occurs.

Coverage limits remain explicit:

- The real continuation uses today's rollback-compatible designation selector
  (`0`), although the historical parent recorded designation scope `true`.
  Exact request bytes establish compatibility; this is not evidence that old
  naming was disabled or a current-default naming release gate.
- Fresh `r32` historian calls inspect the approved frozen snapshots. Changed
  queries and unavailable lookups retain their provenance gaps; this is not
  live historian/database equivalence or a global real-identity gold label.
- Real execution stops before sending `r33`, whose later prior receipts are
  incomplete. When reconsideration succeeds, the next packet's group cards
  must equal the accepted group projection. A legitimate no-trigger result
  also stops there, with repair coverage explicitly unexercised.
- Controls use current designation scope (`1`) and fresh `r0/r1` owner calls,
  without injecting the old mistaken grouping. Either occurrence may naturally
  trigger reconsideration, or neither may. Entity-group matches do not certify
  all relations, explanations, publication or whole-chapter behavior.

The approval system rejected the requested live dispatch before process
creation because this Chapter 19 packet was not covered by the retained bounded
Luna approvals. No batch ran, no new Gateway request was sent, and the final
artifact still contains only its `not_dispatched` manifest. Unused request
allowances and technical review clearance do not extend data-sharing authority;
no workaround or alternate dispatch was attempted. The older offline-only
legacy fixtures and standing joint gate remain held.

Verification: ingest typecheck passes; the normal ingest suite passed **856
tests with 5 skips**; the final hard-deny preparation also passes independently.
Advisory review: one existing controller owns judgment/state/retry; hashes and
receipt IDs are mechanical; no new semantic assembler, publication authority or
automatic prose gate. Database, reader, migration and destructive-operation
checks are N/A. Accepted risks are the stated frozen-evidence, configuration and
coverage limitations, not waived release gates. Production ownership, retries
and publication flow are unchanged, so the executable pipeline map is unchanged.
