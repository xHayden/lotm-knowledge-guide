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
- Model-call memo observations (see the
  [pipeline map](./pipeline.md#model-call-memo-staged-rollout)). A request
  record made inside a memo scope carries `memo` metadata: mode, namespace,
  chapter scope, slot, key, `hit`/`miss` (or `runtime_unavailable`), whether
  it was `served`, `refused: "settings_unknown"` for a hit that could not be
  served, the source namespace and session of a hit, and the enclosing old
  stage-cache key. A served hit is recorded as a request and a complete HTTP
  200 response whose raw bytes are the stored answer; spend and training
  inventories exclude it. `model_call_memo_scope` (inside the chapter context)
  and `model_call_memo_runtime` record the namespace and each chapter's probed
  Ollama identity: version, model digests, server executable, settings and
  their source, and an `ignoredListener` that is not an Ollama server. A
  runtime record with a `status` marks a probe that was `unavailable`, a first
  wait that hit its `timeout`, or a reading `superseded` by a later transport
  failure. `model_call_memo` records `old_cache_hit`, `would_hit_compared`
  (with `identicalAnswer`, comparing content, tool calls and finish reason,
  including assembled SSE streams), `failure_recorded`, `unframed_not_stored`,
  `served_then_rejected`, `served_in_failed_attempt`, `scope_invalidated` and
  `not_stored_after_invalidation`.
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
pnpm audit:trail -- --proposals --session UUID_OR_PREFIX --chapter 7
```

`--proposals` prints one chapter's recorded extraction proposals from the
archive: entity inventory/recall passes, gap dispositions and each proposed
claim's owner binding, with evidence quotes replaced by hashes (see the
[audit route](./pipeline.md#audit-route)).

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

## Sealed packs

Loose files cost an inode and at least one 4 KiB allocation each. Run f's first
session (Chapters 1–8) held 54,220 files: 284 MB of content in 479 MB of disk.
At that rate 1,430 chapters need 71–80 GB and about 9 million files. After a
chapter commits, the ingest process therefore seals its own records of that
chapter into a pack:

```text
packs/catalog.sqlite                             derived routing table, rebuildable
packs/loose-refs.sqlite                          derived index of the blobs loose files reference, rebuildable
packs/archive.lock                               the archive-wide lock (an empty SQLite file)
packs/<session>/chapter-NNNN.<part>.trailpack    one session-chapter
packs/<session>/session.<part>.trailpack         session.json, chapterless records, partial captures
```

A pack is a self-describing SQLite file (`lotm-trail-pack-v1`). It holds 1 MiB
zstd level-3 blocks with frame checksums, and an index from a compact object key
to block, offset, size, SHA-256, file mode and millisecond mtime. The key is a
blob hash, a record or partial-capture UUID, the manifest marker, or the
verbatim path. Each record is stored next to the blobs it links mechanically:
its payload, a response's raw bytes, and the manifest's code references. A blob
that several sessions or chapters share stays in the pack that sealed it first.
Its loose copy is removed only once no loose file of any session references it
(see [loose sessions stay loose-readable](#loose-sessions-stay-loose-readable)).

**Reading.** `openTrailStore(directory)` in `@lotm/llm/trail-store` is the only
reader of trail objects. It is plain ESM, so `node` scripts import it too. It
serves export, verify, request reconstruction, the training inventory,
identity replay, the spend ledger and the `.replay-component-*` scripts. It
reads the loose file first, then any pack the catalog routes to. Packed bytes
are returned only when their SHA-256 matches the index; otherwise it throws
`TRAIL_PACK_OBJECT_CORRUPT`. The pack files, not the catalog, are the
authority: a pack the catalog does not list (a lost catalog, one restored from
an older backup, or one still being rebuilt) is probed directly, so packed
data is never silently missing, only slower to find. A catalog replaced on
disk is reopened. A catalog that will not open or query (for example a hot
journal left by a writer killed mid-transaction, which a read-only connection
cannot roll back) is bypassed: the reader probes every pack file directly
until the catalog changes on disk, and the next seal, pack, unpack or reindex
repairs it.

A pack that cannot be read makes a miss an error, `TRAIL_PACK_UNREADABLE`,
because the reader cannot rule out that it holds the object. The scope of that
rule follows where an object can be sealed. A session's manifest, records and
partial captures are sealed only into that session's own packs, so a miss on
one of those paths fails only for an unreadable pack of the same session. Blobs
are content-addressed and shared: the first seal keeps a blob in whichever
session's pack it reached first, and later loose copies are removed against
that pack. Any unreadable pack might therefore hold any blob, so a blob miss
fails while any pack is unreadable. `--list` reports a session it cannot read
as `{ id, unreadable }`, and an export records it as the gap
`session_unreadable:<id>` with `coverage: incomplete`; other sessions list and
export normally. `readTrailBlob(hash, directory)` follows the model-call memo's
`readAuditBlob` contract: verified bytes or null, never an error. A tool that
opens `sessions/` or `blobs/` directly, including one at an older commit, reads
every loose session completely but sees nothing of a packed one: unpack that
session first, or move the tool to the accessor.

**The model-call memo seam.** The memo names response blobs by hash and
reads them with `readAuditBlob(hash, directory)` in `audit.ts`, which returns
`readTrailBlob(hash, directory)`. Those blobs are the same content-addressed
bytes as trail `response.raw` blobs, so a seal packs them and removes the loose
copy, and a sealed chapter's memo answers are still served from the pack. Memo
blobs that no trail record references (written with `MODEL_AUDIT=0`) are never
packed and stay loose.

**Write order.** The packer writes a temporary file, fsyncs it, renames it,
fsyncs the directory and registers the pack in the catalog. A fresh reader then
re-reads every object and compares its SHA-256 with the loose file as it is on
disk. Only then are loose files removed. A failed check removes nothing. The
new pack is retired only while every object it holds is still loose with the
bytes it was written from; if a loose copy has vanished or changed, the pack
may be the last copy, so it stays registered and a rerun converges. A write
error removes its temporary file. An interruption at any step leaves each
object loose, packed, or both.

### Loose sessions stay loose-readable

Blobs are shared across sessions, and tools at older commits read `blobs/` and
`sessions/` directly. A pack therefore removes the loose copy of a blob only
while no loose file of any session references it: no record's payload, no
response payload's raw body, no manifest's code file. The files of the unit
being sealed leave with it and do not count. A blob that is still referenced is
packed anyway, but its loose copy stays (`keptShared` and `keptSharedBytes` in
the report, counted when the pack ends). The pack that later seals its last
loose referrer removes it.

**The loose-reference index.** The packer answers that question from
`packs/loose-refs.sqlite`, a derived index of the links of every loose record
and manifest. It refreshes the index before any removal. A record file never
changes once written, so each is read once, by name, and a session folder whose
inode, size and nanosecond mtime match its last complete scan is not listed
again. The writer is unchanged: indexing happens only inside pack and seal,
under the archive lock. Deleting the index is safe; the next pack rebuilds it,
committing every 500 files, so a killed or budget-limited build resumes where
it stopped. It takes about 290 bytes per loose record file. Rows of packed
sessions are deleted and their pages returned to the filesystem. A pack whose
refresh is incomplete removes nothing and fails with `TRAIL_INDEX_INCOMPLETE`.
The CLI's refresh is unbounded. The in-process seal gets 30 s per chapter: until
a cold index is complete it is skipped with `MODEL_AUDIT_PACK_SKIPPED:
TRAIL_INDEX_INCOMPLETE`, and a later seal includes the skipped chapters. `pnpm audit:trail -- --index` builds the index ahead of a
run. A response payload the reader cannot rule out (an unreadable pack) stops
the refresh: an index that might miss a link authorizes nothing.

**Removal order and the re-check.** A unit's session files (records, manifest,
partial captures) are removed first and their folders fsynced, then its blobs,
so no loose file ever points at a removed blob, even mid-pack. The blobs are
recorded as pending in the index before either step. Writers take no lock, and
a writer that finds a blob loose does not write it again, so one that checked a
blob just before a pack removed it can record a reference to it afterwards.
After its removals the pack waits one second (`TRAIL_PACK_RECHECK_MS`),
refreshes the index, and writes back every removed blob that a loose file now
references, from the pack and with the mode and mtime it recorded
(`recheckRestored`). Only then is the pending list cleared. A pack interrupted
earlier leaves the list for the next pack of any session, which removes the
pending blobs that are still unreferenced and re-checks them. The remaining
window is a writer that checks a blob and then stalls for longer than the pause
before writing its record. The accessor still reads that blob from its pack.
Once that writer has exited, `--unpack` of its session makes the blob loose
again; this works on a session that has no packs.

**One archive lock.** Blob dedupe and pack retirement act on objects that
several sessions share. Under per-session locks, a pack of one session could
remove the loose copy of a shared blob while another session's operation was
about to retire the only pack holding it. Pack, unpack, `--reindex` and the
in-process seal therefore all hold `packs/archive.lock`, an exclusive SQLite
transaction on an empty file. That is an OS file lock: the kernel releases it
when its holder exits, even after `SIGKILL`, so there is no stale lock to
detect or steal and no race between two takers. Nothing else may open that
file, because closing any other descriptor of it would drop a POSIX lock. The
holder keeps its connection referenced until it releases the lock, so garbage
collection cannot close it early. The lock never waits. A CLI command that finds it held fails with
`TRAIL_PACK_BUSY`; rerun it later.

**Catalog reconciliation.** Under the lock, every operation first sweeps dead
temporaries and makes the catalog describe exactly the pack files on disk. A
missing, unreadable or older-format catalog is rebuilt from every pack in a
private file and renamed into place, so readers never see a partial one. An
existing catalog gains each pack it does not list, re-registers a pack whose
size or mtime differs from its row (a file replaced under a listed name), and
drops rows whose file is gone. A lost catalog, or one restored from an older
backup, is thus repaired by the next seal, pack, unpack or reindex before
anything relies on it. Unreadable packs are reported in `unreadablePacks`, never
removed.

**Liveness.** New sessions record `writer: {pid, host}` in `session.json`; the
host is a hash, not a name. A process fixes its identity at first use, so a
host renamed mid-run (macOS renames hosts when the network changes) still
recognizes its own session. The in-process seal packs only its own session.
The CLI packs another session only after that writer has exited on this host.
It refuses a running writer, another host, and a legacy session without
`writer`. One exception is `--writer-pid-file`, naming that run's pid file: the
pid must be dead, the session must start within the pid file's window, and no
session file may have changed for ten minutes. The other is
`--writer-same-host`: the operator asserts that a session recorded under
another host hash was written on this machine under an earlier hostname. The
recorded pid must still be dead, and the pack's evidence records the
assertion. Use it only for a session this machine wrote. An unknown state is
never treated as finished.

```sh
pnpm audit:trail -- --pack SESSION [--chapter N] [--writer-pid-file FILE] [--writer-same-host] [--trail DIR]
pnpm audit:trail -- --unpack SESSION [--chapter N] [--trail DIR]
pnpm audit:trail -- --reindex [--trail DIR]
pnpm audit:trail -- --index [--trail DIR]
```

`--trail DIR` selects another archive or a copy; `--list`, export and the
commands above default to `.data/model-audit/`. The automatic seal runs only
with `TRAIL_PACK=1`; unset or `0` leaves every file loose and reading unchanged. A failed seal prints
`MODEL_AUDIT_PACK_FAILED: CODE; the trail remains readable` and never fails a
committed chapter. While a CLI pack, unpack or reindex holds the archive lock,
the seal neither waits nor fails: it prints `MODEL_AUDIT_PACK_SKIPPED:
TRAIL_PACK_BUSY` and the next chapter's seal includes the skipped chapters.
Each sealed chapter adds one `{"stage":"trail_pack",…}` line to the ingest
log. The previous process's session is not sealed automatically; seal it with
`--pack SESSION` once it has exited. `--reindex` rebuilds the catalog from
every pack, reports unreadable packs, leaves them in place and exits non-zero
when there are any. Packing needs Node 22.15 or later, the first release
with zstd in `node:zlib`.

**Unpacking.** `--unpack` restores every object of the session's packs
exactly (bytes, file mode and millisecond mtime) and verifies each by SHA-256
before it retires the pack and its catalog rows. It then makes loose again
every blob that the session's loose files reference and another session's
pack holds, with the mode and mtime that pack recorded (`sharedRestored`). An
unpacked session therefore reads completely as loose files, for a tool at any
commit. A referenced blob that no pack holds is listed in `missingBlobs`, never
invented. Unpacking a session that has no packs repairs it the same way, for
blobs that a pack made before this rule removed. It refuses a session whose
writer is running.

**Backups.** Back up all of `.data/model-audit/`, including `packs/`. Packs are
immutable after their rename. Back up when no ingest process and no pack or
unpack command is running, or take a filesystem snapshot. Otherwise copy
`blobs/` and `sessions/` before `packs/`: a pack is registered before its
loose files are removed, so this order captures each object at least once.
The catalog is derived. Readers probe packs it does not list, and the next
seal, pack or unpack repairs it; `--reindex --trail DIR` rebuilds it at once
on a restored copy. The loose-reference index is derived too: a restored copy
has new inodes, so the next pack rescans every session folder and re-reads only
record files it has not seen. Without this code, packs remain readable with the `sqlite3`
and `zstd` command-line tools, because each block is a standard zstd frame.

**Measured on a copy** of run f's session `c83f3ff1` (Chapters 1–8). The 54,220
files (284.4 MB of content, 479 MB allocated) became 10 files (34.7 MB of
content, 38.2 MB allocated), 12.6 times smaller on disk. That is 29.7 MB of
compressed blocks, 4.1 MB of pack indexes and a 0.86 MB catalog. Sealing one
chapter from the CLI took 5–23 s, mostly unlinking 2,600–11,800 files. Run f
chapters took 31–145 minutes, so the awaited in-process seal adds about
0.1–0.3%. Packing the whole finished session at once took 53 s. Unpacking the
whole session restored all 54,220 files in 6.0 minutes, and their paths, sizes,
modes, millisecond mtimes and SHA-256 digests matched the original copy.
Chapter 6 exports from the loose and the packed copy matched: identical blob
sets, identical manifests apart from `createdAt`, byte-identical `--verify`
output, identical `--request` bodies and metadata, and byte-identical training
inventories. The spend ledger's JSON and CSV were identical too. The projection
for 1,430 chapters is 5.6–6.4 GB, above the 5 GB goal. The remaining lever is
offline recompression of finished packs (larger blocks, a higher level); it is
not built.

**Measured: what keeping shared blobs costs.** A second copy held run f's
session `c83f3ff1` with run e's `97de405f` and `49f1242d` (132,613 files, 887
MiB allocated). Run f shares 4,289 blobs with the first and 1,349 with the
second. Under the earlier rule, packing run f freed 410 MiB, and a plain-file
reader then failed on 4,289 of the 62,707 paths it reads for `97de405f` and on
1,349 of 9,661 for `49f1242d`. Under this rule the same pack freed 352 MiB and
both sessions read completely. The 58 MiB difference, 14% of the savings, is
5,048 shared blobs kept loose (48 MiB allocated) and the 10 MB index of the two
remaining sessions. Both packs held the same 33.8 MB. The cold index build read
61,397 files in 10–15 s, and the re-check pause adds one second. Packing
`97de405f` next kept the 1,353 blobs that `49f1242d` still needs (18 MiB).
Packing `49f1242d` released them. With all three packed, both rules leave the
same 65.4 MiB of packs, and the index has shrunk to 28 KB. At about 290 bytes
per record file, today's 554,606 loose records need an index of about 160 MB
and a cold build of 1.5–2 minutes.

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

Trail records are never cache authority. The model-call memo shares the
content-addressed blob store: its own index in `.data/model-call-memo/` decides
what may be served, and it names response blobs by hash. It reads and writes
them only through `readAuditBlob`/`writeAuditBlob`; the reader finds loose
and packed blobs alike. Pruning must keep blobs the memo index references; a
missing or corrupt blob is a memo miss, not an error. The memo
writes those blobs even when `MODEL_AUDIT=0`.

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

Back up `.data/model-audit/`, `.data/model-call-memo/`, relevant private Jev
artifacts, and rotated logs alongside the database. A database-only backup is not a decision-trail backup.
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
