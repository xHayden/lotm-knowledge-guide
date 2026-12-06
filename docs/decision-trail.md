# Private decision trail

New executions record a private, default-on decision trail in
`.data/model-audit/`. `MODEL_AUDIT=0` disables it without changing model
requests, semantic decisions, retry policy, or publication authority. Tests
disable it by default; archive tests explicitly opt in with isolated directories.

The owner is `@lotm/llm/audit`: asynchronous scope carries book/chapter/run and
parent operation IDs through concurrent work. Immutable records point to
SHA-256-addressed blobs. Each completed record is written through a private
temporary file, fsynced, and renamed before returning. Repeated content is
stored once. This is observation, not another semantic review or database.

## What is recorded

- Actual serialized request bodies **before** dispatch, preserving JSON key
  order, prompts, schemas, demonstrations, tool definitions, history, model
  parameters and seed where the provider supports one. No re-stringification
  is required to reconstruct a request. Ollama chat/vision/embeddings, Gateway
  chat, and both Jev evaluation adapters share this capture boundary.
- Raw provider response bytes, including malformed JSON, HTTP error bodies,
  SSE streams, usage/provider metadata in responses, and partial streams.
  Response receipt and successful parsing/acceptance are separate events.
- Whole-operation retry attempts, structured errors with nested causes,
  successful normalized outputs, and incremental agent tool/controller events.
  Typed output failures retain the original schema issues in the private cause
  chain (including field paths and allowed enum values); their operational
  diagnostic codes remain structural and unchanged.
- Cache inputs and outputs. A sidecar binds a cached file's content hash to its
  generating operation. A warm run references that original operation; a legacy
  cache without a sidecar explicitly has **unknown generation provenance**.
- Incremental completed coverage work, pre/post component-review values,
  structural cleanup snapshots and diagnostics, and the
  publication plan's candidate → claim/entity/evidence mappings. A separate
  event follows transaction commit; a plan alone is not proof of publication.
- Chapter source blocks, the site-chrome blocks import dropped
  (`source_site_chrome`; see [Source import](./pipeline.md#1-source-import)),
  stored provenance version IDs, safe configuration
  knobs, and process-start implementation files (including dirty/untracked
  source), Git revision, lockfile and Node version. Article digest/recap
  generation also carries chapter/subject scope and an operation outcome.

Coverage work is journaled when created, even if the later chapter-level
database flush never happens. Database work-item timestamps still describe
that flush; journal timestamps describe actual observation times. Neither is
story chronology. Existing compiler logs are rotated instead of overwritten;
the live maintenance tail remains `.data/logs/ingest.log`.

## Export and verify

These commands do not call models or change corpus state:

```sh
pnpm audit:trail -- --list
pnpm audit:trail -- --chapter 7 --out .data/audit-bundles/ch7
pnpm audit:trail -- --chapter 7 --with-corpus --out .data/audit-bundles/ch7-with-db
pnpm audit:trail -- --verify .data/audit-bundles/ch7
pnpm audit:trail -- --verify .data/audit-bundles/ch7 --request REQUEST_UUID --out .data/replay/request-1
pnpm audit:trail -- --verify .data/audit-bundles/ch7 --training-inventory --out .data/training-audits/ch7
```

Exports never overwrite an existing destination. Optional `--session UUID`
and `--book SLUG_OR_ID` select records. Cache-origin operations and ancestor
metadata are included across sessions; they can legitimately refer to earlier
chapters. Export is private forensic material, **not a spoiler-filtered reader
projection**. `--with-corpus` adds the existing read-only Jev corpus and chapter
trace snapshots; its chapter must be within the published reader boundary and
`--book`, if supplied, must be the book slug. Those snapshots are captured at
export time, not claimed to be the original model's database view.

The bundle includes all referenced available blobs and implementation files.
Verification and request reconstruction use only the bundle: no original
database, caches, archive, Git checkout, or network. Reconstruction writes the
unchanged `body.json` and safe endpoint/method/hash metadata. It deliberately
does **not** execute a tool or send a request; credentials must be provided by
an explicitly authorized replay harness. Jev can inspect selected records or
reconstructed packets using the existing private audit workflow.

`--training-inventory` writes an observational `inventory.json`: ordered request
and response hashes, operation ancestry/outcome, chapter/run lineage, exact
repeated-state groups, available token counts, and response representations.
It makes no model or database calls. Every row remains `unreviewed`,
`not_approved`, and `unassigned` for train/test purposes. It does not validate
tool arguments, assign semantic labels, or export an SFT dataset. In this first
version, response triage supports non-streaming Ollama chat and single-choice
chat-completion responses; other transports remain explicit coverage gaps,
not presumed model failures. See the
[training-data audit](./training-data-audit.md) for curation and benchmarking.

Verification reports integrity separately from coverage. Missing cache
origins, missing blobs, incomplete responses, and unfinished operations are
explicit gaps, never evidence that a model found no defect. An unfinished
operation may still be running; absence alone does not prove a crash. A failed
operation with its complete trace is auditable, not an audit failure.

## Limits and operations

This is exact **request reconstruction**, not a guarantee of identical model
output or hermetic re-execution of database-backed/stateful tools. Model tags
do not pin weights, historical database views can change, and same-seed
generation can vary. Tool results already observed are retained; rerunning a
historical state-mutating controller needs its own isolated replay harness.
Stored code is a process-start snapshot, not a vendored runtime or container.

Source-block capture is not lossless EPUB-structure capture. The current parser
flattens inline markup and does not retain footnote-reference links. A Chapter 6
audit found the explicit `noteref` link from `Jotun1` to the separate
`Language of Giants.` note missing from model input. Keep the original EPUB
alongside its recorded source hash when backing up; the captured text alone
cannot reconstruct that link. This is an input-coverage gap even when every
model request and source-block hash verifies.

Old missing traces cannot be recovered. Existing caches are not invalidated
merely to fabricate provenance, and a legacy warm hit remains explicitly
incomplete. Instrumented source files can change existing source-fingerprint
cache keys, so some stages will be cold after this code update. No historical
corpus rewrite or cache deletion is part of this change.

Capture failures are fail-soft: they emit `MODEL_AUDIT_WRITE_FAILED` and, when
storage permits, a persistent `capture-incomplete` marker. They must not retry
paid work or roll back a committed chapter. Exports from an archive with that
marker report incomplete coverage. If storage is entirely unavailable, only
the external compiler log can retain the warning. Do not call such a run
fully audited. A hard process kill can leave a request without an outcome or
a `.response.partial` file, which export preserves as incomplete.

Directories are private (0700), files 0600, and `.data/` is ignored by Git.
Authorization headers, URL queries/credentials, and environment files are not
archived. Configuration is allowlisted; diagnostic credential fields and
known environment secrets are redacted. Source, model output, code snapshots,
and complete tool payloads remain sensitive: do not expose these through
reader routes or upload a full bundle just because a smaller Jev packet was
approved.

Back up `.data/model-audit/`, relevant private Jev artifacts, and rotated logs
alongside the database. A database-only backup is not a decision-trail backup.
There is no automatic pruning or remote backup. This adds disk writes/storage,
not production model calls or token multipliers. Measure full-run disk growth
before choosing retention; do not silently truncate evidence to save space.

## Advisory review for this change

- Ownership: one observational writer; no new semantic authority, schema
  migration, destructive operation, provider fallback, or historical repair.
- Failure boundaries: initial request, malformed response, HTTP/network
  failures, retries, cache reuse, interruption, and storage failure are tested.
- Privacy: private-only exports, no credentials in transport metadata, no
  public route added. Reader UI/layout checks are N/A.
- Accepted limits: fail-soft observation, mutable provider weights, absence of
  legacy traces, export-time DB snapshots, and no automatic archive backup.
- Cost: no extra generation; storage/per-record fsync overhead is intentional.
  A full-corpus storage/latency benchmark remains outstanding.

Validation on September 19, 2026 included a standalone export/reconstruction
with the source archive and cache unavailable; byte-identical capture-on/off
Ollama and Gateway requests; interrupted streams, failed retries, legacy/stale
cache origins, concurrent chapters and unavailable storage. The live Jev
control run passed all eight controls across three repeats: its exported
transport trail retained 24 HTTP 200 responses and six HTTP 503 retry responses,
all with reconstructable request bodies. The earlier sandbox-DNS failure run
was retained separately. A real read-only Chapter 1 DB export correctly
reported missing historical request records. No ingestion or corpus repair
was performed for this validation; the joint semantic gate was not rerun
because no prompt/schema/order/tool/seed contract changed.
