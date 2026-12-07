# Known gaps and follow-ups

Engineering debts that are real, understood, and deliberately not fixed yet —
distinct from [the roadmap](./roadmap.md), which holds deferred *product*
directions. Each entry names what is wrong, why it was left, and what "done"
means, so none of it survives only in a review transcript.

Delete an entry when it ships. An entry that cannot state its "done" condition
does not belong here.

## Corpus defects the URL layer only papers over

**Two different entities are both named "Klein".** One carries the real
Klein/Zhou Mingrui identity with hundreds of observations; the other has a
single observation. They are not merged, so one of them takes `/e/klein-2`.
The projection ranks homonyms by recorded substance AS OF the designation's own
chapter (December 5: a whole-corpus count let later chapters decide the bare URL,
which leaked which homonym matters later and moved URLs as chapters were
ingested). So when a duplicate is better attested in the chapter both names
first appear, it now keeps the bare URL for good (run f: the chapter-1
"Klein Moretti" duplicate). The duplicate is a resolver defect, not a naming
problem, and the ladder is hiding it.

*Done when:* identity resolution merges or explains the pair. The URL behavior
needs no change either way.

## Search's semantic lane and memorized knowledge

**The embedding model may know the book.** Search fuses a lexical lane and a
semantic lane over chapter-gated documents. The documents cannot leak, but the
query embedding comes from a model that may have read later chapters, so a
future alias could rank its bearer's visible pages first. The former defence
returned an empty list for future-only names; that empty list was itself an
oracle for which names exist later (removed December 5).

**Measured December 6 at Chapter 8 (run g clone): no bias detected, low
power.** A preregistered test embedded 163 queries with the production
embedder and ran them through the reader's search path. The verdict was
`NO_DETECTED_BIAS`:
- Future personal names of the protagonist against 24 shape-matched invented
  names: p = 0.12, with only 3 such names visible at Chapter 8.
- Future epithets against one-word synonym swaps, which isolates exact-phrase
  memory: p = 0.37.
- On the search page, none of the 3 future names showed the protagonist among
  the 15 results, the same as for the invented names. Epithets do rank their
  referent, but no better than paraphrases with the same meaning. That is
  ordinary semantics, not memory.

With 3 names, only near-complete separation was detectable.

That measurement predates the entity cut (`READER_SEARCH_ENTITY_CANDIDATES`,
December 6, 2026). Each lane now offers an entity once, at its nearest
document, instead of up to 60 documents of one entity, so the search path it
measured has changed. A re-run must use the current lanes and record the flag.

*Done when:* the same preregistered test, re-run at a later boundary where
many more future aliases exist (the private fixture
`semantic-lane-bias-20261206` is reusable), still shows no bias. Otherwise,
the lane is replaced by one that cannot carry it.

## Reader ranking and index visibility

**Provisional pages with many facts stay hidden.** The index hides a
provisional heading with fewer than three page edges whatever its facts. At
Chapter 8 of run f, 8 of 222 hidden provisional pages have five or more own
observations, including the 31-fact "Circus fortune-teller". Rescuing them
needs a counted signal (own facts) and a threshold, and a threshold needs
evidence. It was not added with the D7 capitalization fix.

*Done when:* the hide rule takes own facts into account through a measured
rule and the change is checked by a reader render diff.

**The latest designation names a merged page between two people.**
`selectReaderDesignation` sorts by latest source. Personas no longer take a
joined page's heading (`READER_PERSONA_HEADING`, December 6), but between two
person-kind members the newest primary name still wins. If the protagonist's
Zhou Mingrui and Klein Moretti entities are joined, the heading follows
whichever name row is newest, not the name readers know him by. The window
prior cards do not use this heading: Chapters 6–8 of run f freeze to
byte-identical window inputs with the persona flag on and off. The snapshot
writer does see it as the page name.

*Done when:* the heading between person-kind members is chosen by a counted
rule (for example, occurrence count up to the reader's chapter) that a render
diff shows to be stable once the protagonist's entities are joined.

**Some pages are known only through a name match.** At Chapter 8 of run f, 47
listed pages have neither an own fact nor a typed connection, so
`READER_CONNECTION_RECORD` gives them no timeline and no lead. Their only record
is a Context row: another topic's claim whose text contains the page's name.
Most are named in a list ("seven orthodox gods") or in a sentence about someone
else. Extraction stores that knowledge on the list's owner and proposes no
membership edge to each member, so nothing reviewed links the page to it. The
Context match is lexical and finds false mentions for generic headings ("Lord",
"People", "Captain"). About twelve of the 83 empty pages are twins or fragments
whose knowledge sits on another object: the "Tarot Club" organization beside
"gathering" and the renamed "Audrey and Alger" pair, "Sauron" beside "Sauron
family", and "George III" beside "King George III".

*Done when:* Context binds by reviewed occurrence instead of a name match (the
`contextMentionPredicate` inputs already allow this), or a replayed extraction
change proposes member edges for list mentions with its controls unchanged.

**A semantic search reads every candidate's article.** Since the entity cut
(`READER_SEARCH_ENTITY_CANDIDATES`, December 6, 2026), the semantic lane offers
the whole candidate limit of distinct entities. Search reads each fused
candidate's page before the name-match boost and the final cut, and a page
without a summary is read through `getEntityPage`.

Measured on a run-g clone at Chapters 4 and 8, using 50 stored embeddings as
queries with a query text that matches nothing lexically, each run twice, over
4 connections as in the app:

| Measurement | Document cut | Entity cut |
| --- | --- | --- |
| Lane statement, p50 (limit 60) | 6.3 ms | 7.9 ms |
| Whole search, p50 / p90, limit 15 | 45 / 89 ms | 120 / 226 ms |
| Whole search, p50 / p90, ask limit 8 | 31 / 68 ms | 97 / 128 ms |
| Entities offered by the lane, median, limit 15 | 14 | 60 |
| Entities offered by the lane, median, limit 8 | 8 | 32 |

The reader crawl measures only the lexical lane, which seldom reaches that many
entities. The boost (up to 2) outweighs any fused score (about 0.04), so a
candidate can be skipped only once its names are known.

*Done when:* search computes every candidate's names in its batched statements
and reads articles only for candidates that can still enter the result list,
with a differential test against reading every candidate. Alternatively, a
measured decision accepts the cost.

## Window candidates are selected by wording only (found December 7)

- **The gap.** The batched identity window offers a referent only
  candidates that share its wording. The meaning the model writes for the
  referent is never used to select candidates. In run g, between 6 and 38
  referents per chapter were decided with no comparison row, and several
  duplicate pages trace to pairs that were never offered.
- **Sized against the corrected reference, runs g / f, Chapters 1–8:**
  - never offered: 5 / 10;
  - offered and judged different, uncertain or left without a row: 9 / 13.

  The reference aligns only 43% of referents, so both counts are a floor.
  The judgment gap is the larger one where the reference can see.
- **Screened rule.** The best lexical rule re-asks a new component about
  in-chapter handles whose exact name occurs in its meaning.
  - It reaches 2 of 5 (g) and 4 of 10 (f) never-offered cases.
  - It adds about 8% more comparison rows.
  - Only 4–9% of the labelled pairs it adds are the same entity. The removed
    meaning-reference router selected at about 22% and still failed on false
    merges.
- **Not built.** A preregistered "second look" arm is specified in the
  private screen report (`meaning-routing`).
- *Revisit when* run h's audit (the batched view of `audit:resolutions`)
  shows how the zero-row count grows over 20 chapters, or when a
  meaning-embedding test (about 900 embedding calls) can be run.

## inkling re-answers the relationships demonstration (found December 7)

- **The defect.** The `relationships_details` request is laid out as:
  system, a demonstration user turn, a demonstration assistant turn, then
  the real packet. inkling sometimes re-answers the demonstration instead
  of the packet. It emits the demonstration's rows, with the demo's
  `demo-*` block ids, bound onto real chapter objects.
- **Why it costs recall.**
  - Production evidence validation drops every such row, because the block
    is not in the chunk (`extract.ts` `filterDeterministicallySupported`).
    So nothing false is published.
  - But the whole chunk's relationships and details are lost, and an
    identical retry would answer identically.
- **Measured.**
  - inkling: 5 full echoes in 54 `relationships_details` responses across
    runs f and g. For example, run f Chapter 4 lost blocks 1–79. Archive-wide,
    15 of 112 inkling responses cite demo blocks.
  - Other models: 0 for Luna, gemma4 26B and gemma4 31B.
  - The observations phase: 0 for inkling.
- **Bearing on the default-model decision.** Run h (inkling) will carry this
  loss.
- **Next.** The experiment is a default-off arm that places the
  demonstration as a labelled example in the system prompt. It replays the
  recorded echo requests, with non-echo controls.
- *Done when:* an arm passes its replay and the joint gate, or the default
  model is one that does not echo.

## Reader readiness crawl findings (run g, December 7)

A read-only crawl of the reader on a clone of run g, Chapters 1–8, made
5,375 requests. It found no errors and no broken links. All 1,768 requests
for pages not yet visible returned 404, and the crawl found no
chapter-gating leaks. It did find three issues:

- **Search defects.**
  - A page known only through its connections drops out of search.
  - One entity's documents can crowd a namesake out of the 60-document
    candidate cap.

  Both were fixed in the merge of `fix/reader-search-pages`, December 7.
  A run g crawl with the fix found every listed heading's own page in its
  search results (745 of 745). Both flags at `0` reproduced the old
  results.
- **Closed-loop runs have no stored digests.** These runs use
  `READER_BOUNDARY_CONTENT=0`. With the reader's defaults, a visual pass
  then starts a lazy local 31B digest generation on each first article view.
  That loads the GPU and writes digest rows into the run database.
  - Serve such a pass with `READER_ENTITY_DIGEST=0`, or backfill digests
    first as a queued job.
  - *Done when:* the visual-pass launch recipe sets this explicitly.
- **The index grows faster than entity pages.**
  - From Chapter 1 to 8, the index's server time grew 5.8–7.4× (17 → 167
    listed pages).
  - Entity pages grew 1.4–2.0×; the slowest takes about 42 ms.
  - Render-on-publish does not target the index.
  - *Re-measure on run h's 20 chapters.* The crawl is chained after run h's
    scoring.

## Reader wording-rule residue (found December 7)

`READER_FACT_DEDUPE_MECHANICAL` confined the article's 72% shared-words rule
to facts whose evidence spans overlap (pipeline map, Stage 9). Three uses of
a wording rule remain. Each is a code-made language judgment.

- **Summary lead against section facts.** A fact is left out of the
  article's sections when 72% of its words occur anywhere in the summary.
  Run g, Chapter 8: 346 kept facts match their page's lead this way, 38 with
  equal wording. A sample of twelve pages read as restatements of the
  summary, which is written from those facts. Replacing the rule with equal
  wording put 227 more facts into sections on 125 pages, nearly all
  repeating the lead, and pushed other facts past the section limits, so it
  was not adopted. The mechanical replacement is the summary's own cited
  claim ids, which the page does not load.
- **Overlapping evidence.** Among facts that cite overlapping spans, the
  wording rule still chooses which are restatements, and the article keeps
  the earliest wording. In a seeded sample of 45 of the 295 such drops on
  run g, none was a different fact (95% interval 0–8%), and about a quarter
  carried a detail that the kept wording lacks.
- **Snapshot claims at ingestion.** `deduplicateEditorialClaims`
  (snapshots.ts) has its own 72% rule, within one chapter and status. It
  decides which claims the editorial model sees, and so what the timeline of
  a page with a snapshot can cite. On run g it removes 450 of 2,933 page
  claims; of the 160 own facts among them, 155 overlap a kept fact's span
  and 5 do not. The other 290 (relationships and Context claims) were not
  classified. It is model-facing, so changing it needs the recorded
  failure/control replay.

**Done when** each remaining use either compares model-declared values
(cited claim ids, a reviewed restatement verdict) or is removed, with the
before/after page measurement recorded.

## Ask agent and stored chats

**Digest status never reaches the agent.** `read_article` re-derives "where is
X now" from raw facts while `reader.entity_digests` holds exactly that answer,
cached and spoiler-safe. Deliberately deferred: a read-if-exists lookup is
cheap, but generating inside a tool call would put a 5–20s blocking call inside
the 90s ask budget.

*Done when:* `read_article` includes the cached digest status for
(entity, last milestone ≤ scope) — strictly read-if-exists, never generating.

**Recaps have no reader-facing surface.** Only the agent reads them, so recap
quality has no human eyeballs. The progress page is the natural, guaranteed
spoiler-safe home (the recap of the chapter you just marked read).

*Done when:* progress.astro renders the cached recap for `scope.chapter`,
labeled AI-written, cached-only — never generating on this path.

**The article lead has no citations.** `entity_snapshots.summary_claim_ids` is
populated on 100% of snapshots and surfaced nowhere; the lead is the most
prominent prose on every article and the only prose without receipts, while the
chapter timeline already resolves citations through `claimsById`.

*Done when:* the lead hangs `Citation` markers off `summaryClaimIds` resolved
through the existing map.

## Naming reuses another object's name

**A naming call can give an object a heading that already belongs to another
object.** Run e's Chapter 3 Melissa twins and both runs' Chapter 8 "Annie"
twin come from the identity window leaving a descriptor ("his sister", "Audrey's
maidservant") unjoined, after which naming called it by the person's name.
The same shape names a dog's breed "Susie" and renames a pair "Tarot Club".
`buildObjectNamingRequest` shows only peers that share member wording, so the
call naming "younger sister" never sees that "Melissa" already heads another
object. The heading-collision router (`exp/heading-collision`) routes
equal-heading pairs back to the identity model afterwards, but does not stop
the naming call. Private replay cases (failures and controls) are in
`.data/replay-fixtures/naming-twins-20261206/`.

*Done when:* a replay over those cases shows the twins joined or distinctly
named, with the controls unchanged.

**Two components that both continue earlier entities can share a heading,
and no router asks about them.** In runs f and g, Chapter 6 headed an
address entity ("Sir") "Zhou Mingrui", and Chapter 7's Zhou Mingrui mentions
then joined it. The reader's protagonist page is still split ("Sir" 24
mentions, "Klein" 11). The heading-collision review (default on in the
batched arm since `e9ad0c6`) only pairs a new component with a prior or with
another component of the chapter. Two prior-continuing components are out of
its reach, and the protagonist page policy is not stated in any identity
prompt. See the page-policy experiment (`exp/page-policy`).

*Done when:* a replay of Chapters 6-7 shows one protagonist page, or the
pairing is routed to a model judgment, with the persona-disclosure controls
unchanged.

## Dead channels (flagged, not fixed)

**`entity_snapshots.key_points` is never written.** Both editorial builders
hardcode `keyPoints: []`; 0 of 153 snapshots carry one, yet the schema,
contract, and "In brief" markup all exist. The new features deliberately do not
consume it (see the contract comment). Populating it is an editorial feature to
design, not a rendering fix.

**`entity_presentations.short_description` is dead on both ends.** No gate
nulls it: no model was ever asked for it (diagnosed December 6). Presentations
returned at the heading directive (`selectReaderPresentationDirective`)
before the model writer, its citation gate and its verifier. Since V1 that
helper delegates to `selectReaderDesignation`, which returns a name for any
non-empty chapter-gated list. The snapshot builder's names are always
chapter-gated, and an input with no name cannot publish
(`SNAPSHOT_PRESENTATION_NAME_MISSING`). The writer was therefore unreachable.

Evidence from run g (Chapters 1-8, a clone of its database):

- All 208 presentations have the directive's shape: one source name, its
  verbatim text as title, `attested`, no claim IDs, no description. In 126 of
  them the title starts lowercase. The code fallback would have capitalized it
  and stored `normalized`, and no row is `normalized`.
- The whole private trail (702 sessions since September 19, 509,094 blobs)
  has no writer or verifier request, response or cache entry. None of the
  3,893 snapshot-cache artifacts is a writer output.

`agent/remove-presentation-writer` removed the unreachable writer, verifier,
prompts, demonstration and their tests. Presentations are now built by
`buildEntityPresentation`, with no model call. The column and its reader load
(`ReaderTopic.description`) stay, so the field is dormant rather than gone.
Every row holds the heading designation with no claims and no description,
and the reader ignores the presentation title.

*If descriptions are ever wanted:* the held branch `agent/short-description`
(28452de, not merged) adds a default-off, description-only writer and
verifier (`PRESENTATION_DESCRIPTION_WRITER`). Its copy of this register
holds the replay plan: targets, controls, review and cost. It was not merged
because it adds a model call that publishes prose, and nobody has asked for
descriptions. After its replay passes, render the field in search results,
suggest and the ask agent's `search_guide` payload.

## Accounts

**Every request carrying a Supabase cookie makes an auth-server round trip.**
Measured 2026-08-17 against local GoTrue, isolated from middleware's other
work: getUser p50 18.3ms, p95 23.0ms over 20 calls. Negligible locally; worth
re-measuring against a deployed auth server before calling it a problem. The
fix, if ever needed, is a short-lived verification cache keyed on the token —
never a switch to trusting decoded claims.

## Decision-trail packs (December 6)

`agent/trail-packs` seals each committed chapter's trail objects into a
verified pack (see [sealed packs](./decision-trail.md#sealed-packs)).

**The 5 GB goal is met on the measured chapters (December 6).** Sealed packs
projected to 5.6–6.4 GB for 1,430 chapters. `agent/trail-recompress` adds
`--recompress SESSION [--chapter N]`, which rewrites finished packs with 4 MiB
zstd-19 blocks through the same verify-before-replace path (see
[recompressing finished packs](./decision-trail.md#recompressing-finished-packs)).
On copies of runs f and g (Chapters 1–8) the packs shrank 27–28% and the
full-run projection fell from 6.0–6.3 GB to 4.4–4.6 GB. All nine run f bundles
gave byte-identical `--verify` output before and after. Two limits remain.
The projection rests on Chapters 1–8, the only chapters the current pipeline's
full runs have covered: a book whose chapters resemble the September runs' Chapters 4–20
(an older pipeline, a third more objects per chapter) would project to 5.3–5.6
GB, because the per-object index, about 22% of those packs, is stored
uncompressed.
And recompression is a manual step after a run; the seal still writes level 3.
It could write level 19 itself, at about 3 s of CPU per chapter at the
December mean, but that is not measured in a run. *Done when:* a projection
from the current pipeline's packs beyond Chapter 8, after `--recompress`, is at
most 5 GB, or a decision to rely on the Chapters 1–8 basis is recorded here.

**Private tools still read loose files.** Nineteen private scripts under
`.data/` open `blobs/` or `sessions/` directly; eighteen date from December
5–6. (The batched joint gate's former `gate.mjs` is replaced by
`.replay-batched-gate.mjs`, which reads through `openTrailStore`.) They are
`.data/closed-loop-runs/tools/window-repairs.mjs`; `replay.mjs` in the
`naming-continuation`, `naming-shape`, `recall-copies`, `persona-join` and
`compact-extraction` December 6 fixtures; `offline-fetch.mjs`, `dry.mjs`,
`predict.mjs`, `score.mjs` and `build-cases.py` in `cr-shape-20261206`, with
its `luna-screen-20261206` scripts `score-strip.mjs` and
`variant-projection.mjs`; `luna-naming.mjs`, `luna-recall.mjs`, the two
`meaning-idcomp` replays and `candidate-dedup-20261206/scripts/load.py`; and
the October `prompt-composition-analyze.py`. Most target the finished run
sessions `c83f3ff1` (run f) and `97de405f`/`e9e9866d` (run e), so a CLI pack
of those sessions breaks them. The three Python scripts cannot import the ESM
accessor. Outside `.data/`, `v3` has no trail store at all: on that branch
`pnpm audit:trail`, `scripts/model-spend-ledger.mjs` and
`.replay-component-bound.mjs` read loose files, and 47 of 51 worktrees are at
commits without `trail-store.mjs`. An old checkout does not fail on a sealed
chapter; it lists fewer records. Since `agent/trail-packs-3` a pack keeps loose
every blob a loose session references, so these tools still read every session
that is loose, and `--unpack` makes a sealed session fully loose-readable
again. A tool needs the accessor only once it is pointed at a sealed run.
*Done when:* each tool that reads a sealed run goes through `openTrailStore`
or `readTrailBlob`.

**Turning packing on by default (analysis, December 6; route (b) built).**
Measured read-only on the live archive, which has never been packed: 584
sessions, 554,606 records and 488,925 blobs in 9.3 GB allocated. Records
average 460 bytes but take 4 KiB each, 2.3 GB in all; blobs hold 5.6 GB of
content in 7.0 GB. The three December runs (Chapters 1–8) grew 10–81 MB per
chapter in records and payload blobs, about 45 MB on average. Run f's whole
session, response bodies included, was 60 MB and about 6,800 files per
chapter. September runs over Chapters 4–20 grew 20–214 MB per chapter, 70–105
MB on average per run, with no consistent trend by chapter. At the December
rate a full book is 64–86 GB loose and about 10 million files; packed (12.6
times smaller on run f) it is 5–7 GB. The volume has about 220 GB free, so a
loose run fits; the costs are the file count and backup time (`du` over
today's archive takes two minutes).

The automatic seal packs only the new run's own chapters, so it hurts other
tools in two ways. They cannot read the new run's sealed chapters. And the seal
removes the loose copy of every blob it shares with sessions that are still
loose. Byte-identical requests in replays and A/B reruns, and code files, are
the shared blobs. Today 19,806 blobs (305 MB, 4% of blob storage) are
referenced by more than one session. Sharing concentrates in replayed
chapters. In the December runs it is 15–68% of payload-blob storage in Chapter
1 and 16–45% in Chapter 8, mostly with replay sessions, and 10–25% in the
other chapters, mostly with the other December runs. In the September runs'
later chapters it is 1–5%.

- **(a) Migrate every reader.** The twenty scripts above are mechanical edits
  (`readTrailBlob`, `readSessionRecords`), about half a day with offline
  checks that each gives the same output on a loose and a packed copy. The
  Python scripts would read an `audit:trail` export bundle instead. `v3` needs
  the trail store. This route saves everything, about 58–79 GB at book
  scale. It cannot reach frozen harnesses or the 47 worktrees at older
  commits, and every new ad hoc script has to follow the same rule. An old
  checkout gives no error; it just sees fewer records.
- **(b) Seal invariant: remove a loose blob only while no loose session
  references it.** This needs four parts. First, a reference index of loose
  records. A cold scan read 554,606 records in 68–87 s, and response payloads
  must also be read for raw hashes; records never change, so an index cached
  in the catalog lets each seal read only new records. Second, a re-check
  after removal. Writers at every current commit dedupe with `existsSync` and
  take no lock, so a record written during the seal can reference a blob just
  removed. The re-check restores such blobs from the pack; the remaining
  window is between a writer's dedupe check and its record write. Third,
  `--unpack` must restore the blobs a session shares with other packs.
  Fourth, tests. That is about one day. Every loose session then stays
  readable by a tool at any commit. The cost is that shared blobs stay loose:
  about 1–2 GB at book scale at 2–3% sharing, typical of the September runs'
  later chapters. If every chapter were shared as much as the December runs'
  Chapters 1–8 overall (14–22%) and earlier runs stayed loose, it would be
  9–14 GB.

*Recommendation:* (b) is the condition for turning packing on by default,
because it is the only route that protects code nobody can edit. Migrate the
(a) scripts only when they are pointed at a sealed run.

*Status: (b) is built* (`agent/trail-packs-3`; see
[loose sessions stay loose-readable](./decision-trail.md#loose-sessions-stay-loose-readable)),
with tests against a lockless writer and a complete `--unpack`. On a copy of
runs f and e, packing run f under the earlier rule left 4,289 and 1,349
referenced paths of two loose sessions unreadable to a plain-file reader. Now
none are, at a cost of 58 MiB (14%) of the 410 MiB that pack freed: 5,048
shared blobs kept loose and a 10 MB index. Packing the last referrer returns
the space.
Packing stays opt-in. Before flipping the default, build the index on the
archive with `pnpm audit:trail -- --index` while no pack runs. A cold build
over today's 554,606 records should take 1.5–2 minutes, more than a seal's
30 s budget, so without it the first few seals are skipped. Decide the `v3`
trail-store question separately. Do not CLI-pack runs e (`97de405f`,
`e9e9866d`) or f (`c83f3ff1`) while fixtures read them loose: packing a
session itself still hides it from tools that read loose files. *Done when:*
the default is flipped, or a decision to keep it opt-in is recorded here.

## Pre-existing, not introduced here

**Migration `20260726035210_backfill_claim_publications` has no snapshot.** A
hand-written July data migration.
`drizzle-kit check` passes, the journal is strictly increasing, and the
snapshot chain is intact; a future `drizzle-kit` operation that walks every
snapshot may complain.

**Extraction drops both candidates that share a model-written
`candidateId`.** `candidateHasUniqueId` (extract.ts) requires a count of 1, so
two different claims the model happened to give one ID are both discarded.
Run e Chapters 1–7: 4 candidates, all in Chapter 6's targeted_gleaning (two
pairs with different content). `exp/extract-code-ids` removes the class by
assigning IDs in code; it is not yet replayed against the model.

**Naming packets carry database identifiers.** About 26% of the characters in
naming admission/heading packets are UUIDs and hex hashes, mostly inside
`otherPriorObjects` and their `reviewedIdentityContext`, and each packet is
sent twice (admission, then heading). The identity windows refuse such
identifiers (`opaqueIdentifiersIn`); naming does not. Removing them changes
what the model sees, so it needs a naming replay (see `exp/naming-batched`'s
harness).

**postgres.js 3.4.9 carries a local patch, and 3.x gets no further fixes.**
`patches/postgres@3.4.9.patch` stops a transaction from sending anything once
its connection has closed (see Recently closed). Upstream fixed this, with
other closed-connection defects (#1358), only in the 4.x rewrite; the
maintainer says 3.x gets no further fixes, and 3.4.10 does not include it.
4.2.0 avoids the crash (3 of 3) and passes the db and ingest suites and the
compiler-lock live suite (December 6), but it is not a drop-in:
- `client.db.test.ts` fails 2 of its 7 earlier cases. After
  `DATABASE_CONNECT_UNANSWERED`, the next query fails the same way once the
  endpoint answers again. A query whose endpoint stops answering fails with
  `CONNECTION_CLOSED` instead of `DATABASE_ENDPOINT_UNRESPONSIVE`.
- The settings `createDatabase` passes no longer typecheck against 4.x's
  `Options`, and `sql.array()`, used twice in `audit/identity-batched-cli.ts`,
  is removed.
- By its release notes, the server now decides parameter types
  (`infer: false`), which changes how a `Date` is written to and read from a
  `timestamp` column outside UTC. Not measured here.

Two 3.4.9 defects remain, both contained: a reserved connection (`reserve()`)
still writes to a closed socket if its caller sends after the close (only the
writer lock reserves one, and it sends nothing more to a lost session), and
`end()` still never settles after a close (`createDatabase` bounds it, then
destroys the connections it leaves half-closed).

*Done when:* the pipeline runs on postgres.js 4.x with `poolSockets` reworked
or replaced by 4.x's own bounds, both live proxy suites pass, and the patch
is removed.

**The GPU job runner's stall window rests on one day of jobs, and a stall only
warns by default.** The runner reports a job with no log growth, job CPU or
model-server CPU for 120 minutes (see the [pipeline map](./pipeline.md#gpu-job-runner)).
The window comes from the December 6 logs of 21 jobs and 7 closed-loop ingests.
Unless a manifest sets `"stall": {"action": "kill"}`, an unattended queue still
waits behind a stalled job.

*Done when:* runner notes from at least a week of queue use show no `stalled`
warning on a job that was working, and a recorded decision sets the default
action (for example, kill for idempotent jobs).

## Default-off arms kept by the December 6 flag sweep

The sweep (`agent/flag-sweep-2`) found one removable flag,
`IDENTITY_NAMING_CHAPTER_PREFIX` (rejected December 5). Its removal is held
on that branch until the pending naming batteries (table, shape,
continuation) are decided, because their branches add flags beside it and
would conflict. The default naming request bytes are pinned by a test
on phase3. One other default-off arm stays until a decision it depends on is
made. (`COMPONENT_REVIEW_SINGLE_CALL` was held for the review prefix agent and
removed once that agent was not adopted.)

**`IDENTITY_BATCHED_REQUEST=compact`.** Sparse `cmp` rows on top of `decided`.
No evaluation is recorded anywhere, so it is neither rejected nor adopted. The
sparse-cmp prompt rewrite is shared with the offline `identity-batched-cli`
arms.

**Evidence found December 6.** An unwritten December 4 Luna run (four arms,
11 dev chapters, 2 repeats; `.data/identity-batched-eval/ch1-21-20261203/runs/`)
scored compact below decided. F1 was 0.838 against 0.856 and recall 0.780
against 0.801. Compact was lower in 8 of 11 chapters (sign test p ≈ 0.055),
and its empty comparison lists rose from 12.9% to 21.8%. Luna's repeat noise
reaches 0.09 F1, so the evidence of harm is weak.

On inkling's recorded runs f and g, optional `different` rows are 30.5% of
first-attempt window output. Compact would save about 25–50 book GPU-h (1–2.4%).
But 28% of decisions with a `same` row (137 of 488 per run) rest only on
optional rows, which compact puts at risk. Fewer stored `different` rows would
also mean fewer later prior distinctions, and more pairs sent to the
heading-collision review.

A preregistered inkling screen is prepared but not queued (private
`RULE-compact.md`, manifest `compact-screen.json`, about 2 GPU-h). It
waits on R1 (`exp/window-person-anchors`). R1's new anchor rows are optional
and mostly `different`, exactly what compact suppresses. If R1 heads for the
default, write a joint R1+compact rule instead.

*Done when:* it is replayed and decided, or the production value is removed
as abandoned (the offline CLI arm can stay).

## Per-chapter work that grows with the corpus (assessed December 6)

`agent/pipeline-perf` fixed the slug projection and the snapshot mention
schedule without changing outputs. These items were assessed but not changed,
because no exactly equivalent form exists or the change needs a schema
migration or a replay gate. The never-snapshotted page rebuilds were fixed
later; see "Recently closed".

**The identity occurrence ledger keeps its old per-row source columns.**
`agent/source-sets` moved the complete-source lists to the content-addressed
`reviewed_identity_source_sets` table (see the
[December 6 entry](./project-history.md#december-6-content-addressed-identity-source-lists-agentsource-sets)).
`shown_complete_current_sources` and `inspected_complete_current_sources`
stay, nullable, because `IDENTITY_SOURCE_SETS=0` still writes them and
readers fall back to them. A migrated database holds the cleared copies as
dead TOAST until VACUUM, and its heap until a rewrite. Revised distinction
rows still carry their own lists in `candidate_binding.judgmentContext`
(none in run f; 17 of 6,704 in the legacy database).
*Done when:* Hayden retires the `0` arm. Then one migration drops both
columns, the flag and the reader fallback, and the operator runs
`VACUUM FULL knowledge.reviewed_identity_occurrences` in a quiet window.

**The semantic lanes still score every eligible document.** An exact
nearest-neighbour search must, so both lanes stay O(corpus). The historian
probe's cost per document fell 3–6× with `SEMANTIC_PROBE_RANK_FIRST` (see the
[December 6 entry](./project-history.md#december-6-the-vector-probe-at-full-book-scale-agentvector-scale)).
At run f's density (210 eligible documents per chapter, about 300,000 by
Chapter 1,430), the probe measured 0.4–0.8 s on a synthetic 306,000-document
corpus, against 1.9–3.5 s before, on a busy machine. That projects to about
0.6% of book time, against about 2.9%. Two exact levers remain, both
untried in production:
- *Inline embeddings.* `ALTER COLUMN embedding SET STORAGE MAIN` keeps each
  4 KB vector in the heap instead of TOAST. On 92,000 copied rows the scan
  took half the time, with identical rows. Existing rows move only with a
  rewrite such as `VACUUM FULL`, and the heap grows about 18×, so every
  other scan of the table reads more.
- *A certified halfvec prefilter.* A stored `halfvec` copy, scanned first,
  with the exact `<=>` re-ranking every document within twice a proven
  rounding bound of the 200th. Offline on the legacy corpus, the worst
  rounding error was 5.5e-5; with a 2e-3 margin the re-rank needed 223–252
  documents. It needs a second column, the same storage change, and SQL for
  the bound.

Rejected: HNSW with `hnsw.iterative_scan = strict_order` differed from the
exact scan on 24 of 849 recorded probes even at `ef_search = 1000` (762 at
the default 40), and has no per-query certificate. A sign-bit prefilter must
keep up to 41% of the corpus to contain the exact window, with no bound.
Deduplicating probe texts saves nothing: the historian's result cache
already does, and no chapter repeated a text.
The reader's lane (`searchReaderSemanticLane`) now keeps a bounded,
certified prefix too (`READER_SEMANTIC_PREFIX`, see the
[December 6 entry](./project-history.md#december-6-the-readers-semantic-lane-from-a-certified-prefix-agentreader-lane-prefix)).
Both prefixes compute distance as `cosine_distance(...)`, which no vector
index can order by, so an index cannot shorten a prefix the certificate
accepts.
*Done when:* a long run measures the probe's share of book time. Adopt inline
storage if that share exceeds 1%.

**The retrieval total orders are not gated for a closed loop.**
`RETRIEVAL_TOTAL_ORDER` (the vector lane) and `RETRIEVAL_LEXICAL_TOTAL_ORDER`
(the two lexical name lanes) default on, and both decide which tied rows
become identity cards. On run f the vector order changed no candidate list.
The lexical order changes 74 of 850, and 116 recorded requests render one of
them directly: 38 of the 62 window requests and 39 heading and 39 admission
naming requests. The first is in Chapter 3; in a closed loop, any of the
12,325 of the run's 14,983 requests from there on can differ through model
outputs. No model saw either order.
*Done when:* the standing joint gates (`.replay-joint-gate.mjs` and, for
`IDENTITY_BATCHED_WINDOWS=1`, `.replay-batched-gate.mjs`) pass with both
flags on, and a closed-loop replay over a meaningful chapter range shows no
identity regression against the `0` arms. A later run can tie where run f
did not.

**Reader reads that still grow with the corpus (after `agent/reader-perf`).**
That branch kept every rendered byte the same and removed the worst growth:
the per-name Context regexes, the per-result article loads in search, and the
adjudication sort. The following still grow:
- *Search pages without a summary.* Search loads such a page through the
  whole `getEntityPage` (about 30 statements), because its result line is the
  page's first fact, relation or Context row. At run f Chapter 8, 226 of
  418 pages have no summary. Each of the two timed queries loaded about five
  of them: 170 statements, against 20 when none is loaded.
- *The semantic lane.* It scores and sorts every eligible document, about
  1 s per search at 306,000 documents (see the semantic-lanes entry above).
- *Article loads.* `getEntityPage` still reads every own fact, each with a
  correlated source-paragraph count.
- *Context matches.* The trigram index finds a name's rows, but a frequent
  name, such as the protagonist's, still matches a share of the corpus.
- *Duplicate facts.* The filter compares only facts that share a required
  token, but facts that all share rare tokens still compare pairwise.

The lexical Context channel may become the fallback arm
(`READER_BOUND_CONTEXT_ONLY`, `fix/bound-context`). Its trigram indexes then
serve only that arm and can be dropped.
*Done when:* growth here is measured at a real later chapter, not the
synthetic copies, and the largest term is fixed with the same byte proof.

**Window `priorDistinctions` fill toward a chapter-bounded ceiling.** The
December 6 GPU-time ledger called them the one uncapped superlinear term.
They are bounded, but the bound is loose. The historian reads distinctions
only within one referent's candidate set of at most 8, so a window shows only
pairs that some chapter referent retrieved together. Runs f and g, Chapters
2–8, per window:
- Priors shown: 21 at Chapter 2, 48–51 at Chapter 8 (largest 83).
- Rows the current rule could show (the ceiling): 150–160, then 380–430. That
  is about 6.5–8.5 per shown prior, linear rather than quadratic.
- Rows shown: 5–6, then 38–45 (largest 85), 9–12% of the ceiling at
  Chapter 8.
- A row costs 14 tokens and a prior card 191. Rows are under 3% of a window
  prompt.

The legacy Chapters 1–21 freeze (per-referent pipeline, its distinctions
restricted to co-retrieved pairs) reaches 81 priors and 527 ceiling rows per
window by Chapter 21, with 143 shown (largest 183). At full candidate
diversity, about 165 priors per window, the ceiling is about 1,100–1,400
rows. Each 1k tokens of rows per window costs about 3–4 book GPU-h, counting
first attempts only (repairs restore the prompt from the prefix cache). The
term is about 2 GPU-h per book today, 2–21 at 10–30% fill, and 22–71 if every
co-retrieved pair is distinguished. In that worst case it also takes up to
about 20k tokens of the window's 131,072-token context.

There is no offline evidence that the model uses the rows. In runs f and g:
- No decision or duplicate reason cites them (0 of 1,826 decisions, 0 of 14
  `priorDuplicates`).
- When a referent joins one prior, it marks the other `uncertain` in 5.7% of
  distinguished pairs and 4.1% of undistinguished ones.
- 6 of the 19 invalid attempts that joined two priors joined a pair the
  window had just shown as distinguished. The controller repaired them, not
  the rows.
- 3 of the 14 duplicate signals named a distinguished pair, a reconsideration
  the prompt allows.

Only an ablation replay could measure their effect. The measurement scripts
and per-window counts are in the ignored
`.data/identity-batched-eval/distinction-cap-proof-20261206/`.

`IDENTITY_WINDOW_DISTINCTION_CAP` (`exp/window-distinction-bound`, default
off) caps the rows at 128. No recorded Chapter 1–8 request changes (see the
pipeline map). In the legacy freeze the cap would bind in 15 of the 29
windows of Chapters 13–21 and in none earlier.

*Done when:* a run or a historian-read freeze has windows over the cap. Then
the capped arm is replayed on those windows against recorded failures and
controls: namesake priors, and the protagonist and former-owner pair that
motivated the rows in September. Each case runs three times and is scored at
entity level, and the batched joint gate follows. Make the cap the default
only if no control flips. If an ablation shows the rows change no decision,
remove them instead.

**The snapshot gate's skipped candidates are not logged.** Each boundary's
`snapshot_candidates` line counts the pages the gate skipped, and lists only
the retractions it decided without a build (`gatedRetractions`). Listing
every skipped candidate would grow with the recovery set (tens of thousands
of IDs per line late in the book). The decision can be reproduced: on a
clone in the boundary's state, `collectSnapshotBoundaryInputs` only reads and
returns every candidate's outcome with its `gated` flag. No audit command
wraps that yet.

*Done when:* an audit needs a skipped candidate's decision. Then add a
read-only `pnpm audit:*` option that runs the boundary's collection on a
clone, rather than logging every ID during the run.

**The reader identity index binds every identity-graph endpoint at once.**
`resolveReaderIdentityIndex` reads the designations of its seeds and of
every entity on a confirmed identity edge or a reviewed duplicate in the
book, in one statement. The page reads now pass at most 5,000 seeds per
call, but the identity-graph part does not shrink with the batch. That
statement reaches Postgres's 65,535 bind parameters only when the book's
identity graph has about 60,000 entities.

*Done when:* a run's identity graph approaches that size. Then read the
designations in batches as well; components do not depend on the batch.

## Model-call memo adoption

**Two caching layers answer model work until the memo is adopted.** The
request-bytes memo (`@lotm/llm/memo`, December 6) runs in `shadow` by default.
The older stage caches still answer first. They over-key: a comment edit in a
fingerprinted module, including `packages/llm/src/index.ts`, makes them cold.
They also under-key: the Ollama tag, not its weights digest, and no tool
definitions or tool results. Identity review keys on a candidate-set ID minted
per Historian call. Do not delete anything below until the memo serves by
default.

What can then be deleted (line numbers at `agent/request-memo`; verify first):

- `packages/ingest/src/lib/cache.ts` (whole file, including the memo's own
  shadow hooks and the decoder-flag fold) and the stage-cache key blocks at
  its 8 call sites: `extract.ts:213`, `identity-resolution.ts:922`,
  `identity-review.ts:1180`, `component-review.ts:1008`,
  `component-kind-review.ts:384`, `identity-review-naming.ts:143`,
  `snapshots.ts:1315` and `identity-heading-collision.ts:284` (added December
  5). Keep the Jev shadow pilot's cache (`jev-claim-shadow.ts:175`): Jev is
  outside the memo. The Jev cache then needs a small replacement for
  `cachedJsonArtifact`. Delete `@lotm/llm/structured-decoder` too unless the
  decoder has started reading its flags from it.
- The cache-only fingerprints feeding those keys:
  `extract.ts:153-165`, `identity-resolution.ts:43-44`,
  `identity-review.ts:1125-1156`, `component-review.ts:1028`,
  `component-kind-review.ts:507` and `snapshots.ts:77, 2459`. Then
  `moduleSourceFingerprint`/`compositeModuleSourceFingerprint` in
  `lib/hash.ts:14-65`, if nothing else uses them. The 9 fingerprints in
  `ingest.ts` (`ensureModelConfiguration`, about lines 508-540) are model
  provenance, not cache keys: keep them unless provenance is redesigned.
- `chatModelIdentity(...).cacheTag` (`packages/llm/src/index.ts:56, 80`) and its
  8 uses in those key blocks.
- The caveat comments that exist only because of over-keying:
  `component-review.ts:356-364` and its siblings in the other review modules.
- Tests of the old keys: `component-review-cache.test.ts` (228 lines),
  `component-kind-review-fingerprint.test.ts` (20), `lib/cache.test.ts`, and
  `identity-review-cache-mock.ts` (15) with its 3 imports. Cache-hit
  assertions inside other stage tests need review, not deletion.
- The 8 directories `.data/ingest-cache`, `.data/identity-resolution-cache`,
  `.data/identity-review-cache`, `.data/identity-naming-cache`,
  `.data/component-review-cache`, `.data/component-kind-review-cache`,
  `.data/snapshot-cache` and `.data/identity-heading-collision-cache`. The
  last is live, not orphaned: `identity-heading-collision.ts` reads it, and
  kt-phase3 held 6 entries on December 6. `uv-benchmark-cache` is an orphaned
  leftover that no code reads. Archive before deleting: trail cache-origin
  records point into them.

Two losses to accept or replace first. The memo is per chapter, so an
editorial request that repeats byte-for-byte in a later chapter goes live again
(6–10 such old-cache hits in each of runs e, f and g over Chapters 1–8). Old
caches also served 253–318 cross-lineage hits per run, all identity naming
(admission and heading) and editorial. Those requests carry row or plan IDs
that a rebuild re-mints, so a byte-keyed memo with `MODEL_CALL_MEMO_INHERIT`
would still miss them. It would hit embeddings and some extraction instead.
Recovering those hits needs stable IDs in requests, not a looser key.

*Done when:* the GPU A/A kill test in the
[pipeline map](./pipeline.md#model-call-memo-staged-rollout) passes. A shadow
range of at least 8 chapters must also show that every same-lineage old-cache
hit is a memo would-hit. Then the default flips to `1` and the list above is
deleted in one change.

## Same-name pages borrow each other's facts (found December 6)

A page's writer and its Context section draw on lexical same-name rows. A
page split from its twin therefore borrows the twin's facts. Where the two
are one referent, the borrowed text is right and hides the split. Where they
are homonyms, the text is wrong: run f Chapter 8's institution page "The
Cabinet" carried a furniture summary through zero-snapshot recovery. The
bound-only arm (`fix/bound-context`, see project history, December 6) removes
the borrowing. It fixed the one observed wrong-referent case but thinned or
emptied about ten twin pages, Klein Moretti Chapter 1 and the Fool among
them, and cut Context rows from 1,049 to 424.

*Done when:* twin splits are rare enough that the bound-only arm's v2 replay
loses no reader-visible summary content on a same-referent page, measured on
the latest closed-loop run. Alternatively, a model-owned ownership judgment
replaces the same-name borrowing. In either case, the arm needs a reader pass
before it becomes the default.

## gemma4 temperature-0 flips may come from adaptive speculative depth (hypothesis, December 6)

Byte flips on byte-identical gemma4 requests may come from Ollama's
speculative-depth controller. These are the 26B joint-gate flips behind the
three-repeat rule and the recorded 31B flips of September 21. Its draft depth follows measured wall-clock cost and acceptance
carried across requests. gemma4:31b-mlx verifies up to 22 rows without the
row-stable kernel inkling uses for 8 or fewer. See the project history,
December 6, "speculative decoding is already on".

*Done when:* a small GPU check settles it. Send the same marginal gemma4
requests repeatedly to the default model and to a variant created without its
drafter (same weights), in mixed order, and compare flip rates. If the
no-draft variant never flips, drafting is the cause on that model. On
inkling, varying draft state left output bytes identical in 40 of 40 cold
and warm pairs (PR #20056 check, once Ollama's random tool-call `id` is
excluded from the comparison). The memo study's 57 of 114 cross-lineage
mismatch was the same artifact: 114 of 114 and 16 of 16 match with the id
excluded. The three-repeat rule stays: it is the working agreement's rule,
gemma4's flips are real, and a runtime change still moves inkling's answers
(the PR #20056 build differed from stock on 14 of 40). The prepared check is
`gemma4-flip-cause-20261206` (about 65 GPU-minutes); it needs a no-draft
manifest installed beside the default model, with no weight copy. Record the
result in the model-default decision.

## Recently closed (context for the next reader)

- **A transaction whose connection was closed under it ended the process
  (closed December 6, `agent/pg-tx-crash`).** When the server or Docker's
  forwarder closed a connection during a transaction (a container stop, kill
  or restart), postgres.js 3.4.9 rejected the transaction with
  `CONNECTION_CLOSED`. `sql.begin` then sent its `rollback` on the same
  connection, whose socket the close had already set to null. The write runs
  from `setImmediate`, so `nextWrite` (`src/connection.js:255`) threw
  `TypeError: Cannot read properties of null (reading 'write')` outside any
  promise, and nothing in our code could catch it. The process exited 1 before
  the chapter recorded its failure and before the model-usage report. Nothing
  was committed.
  - **A second defect on the same path.** A callback still running when the
    connection closed, between statements, went on sending through it. If a
    queued query had made the pool reconnect that connection, the statement
    ran on the new session outside the transaction and was committed: part of
    a transaction kept. Through the proxy the stray statement succeeded in 4
    of 4 runs; the one run that counted rows found it committed.
  - **Fix.** A pnpm patch, `patches/postgres@3.4.9.patch` (ESM and CommonJS
    builds alike). Once a transaction's connection closes, every statement
    from that transaction, the rollback included, is rejected with the close
    error and none is sent. The server rolls back what was not committed,
    but a transaction whose connection closes after its `COMMIT` was sent
    may have committed, and the error cannot tell which (an earlier version of
    this entry said the server had always rolled it back). Upstream
    fixed this only in 4.x (#1248; its 3.x guard PRs were closed unmerged).
    See the open entry on postgres.js 4.x for what an upgrade costs.
  - **Why not guard `nextWrite`** (upstream PR #1168). The skipped rollback
    stays in the connection's queue of sent queries and its bytes stay in the
    write buffer. After a reconnect they would go out before the startup
    message, and the rollback would take the next query's answer.
  - **Tests.** `client.db.test.ts` has two new live cases: a cut during a
    statement (a clean `CONNECTION_CLOSED`, nothing escapes to the process,
    the pool answers again, nothing committed), and a cut between statements
    while a queued query reconnects (the callback's next statement is
    rejected, the queued query answers, nothing committed). 9 of 9 passed in
    3 of 3 runs. On unpatched 3.4.9 both new cases fail and the other seven
    pass, 3 of 3. The db and ingest suites, the compiler-lock live suite, the
    transactional live suites on a migrated scratch database, and the db,
    ingest and Astro typechecks pass as before.
  - **Failure path.** A script in the chapter loop's shape (the transaction is
    cut, `catch` writes the run's failure row and rethrows, `finally` writes a
    report) exits 1 with `INGEST_CHAPTER_FAILED:CONNECTION_CLOSED`, its failure
    row and its report, 3 of 3. Unpatched it exits 1 on the `TypeError`, with
    the row still `running` and no report. `cli.ts complete` itself was not
    run this way: its transactions come after model calls.

- **A database outage could leave a run waiting forever (closed December 6,
  `agent/db-hang`).** This replaces the pre-existing entry on postgres.js and
  endpoints that close connections unanswered. Every pipeline pool comes from
  `createDatabase`, and postgres.js 3.4.9 left three waits open there:
  - **`end()` never settled once a connection had closed under a query.**
    Every stage ends its pool in `finally`, so a database restart during any
    query stopped the process in its own failure path. The writer lock's idle
    session then kept it running with nothing reported. This was the most
    likely stall: any container stop, kill or restart during a query causes
    it.
  - **An endpoint that closes connections unanswered made a waiting query
    reconnect forever,** about 600 times a second.
  - **A query whose endpoint stopped answering waited as long as the endpoint
    did.**

  The pool now bounds each one (see the [pipeline
  map](./pipeline.md#restart-boundaries)). Nothing is retried, so a write is
  never sent twice.
  - **Observed forwarder.** The database is reached through OrbStack, observed
    with a throwaway `postgres:17` container on its own port:
    - a stopped container refuses connections;
    - while Postgres stops or starts in a running container, the forwarder
      accepts and closes cleanly (under 0.1 s per restart here);
    - starting Postgres answers `57P03`;
    - a paused container accepts and never answers. A query already in
      flight then waits out the whole pause (90 s, then it completed), and a
      new connection fails at `connect_timeout`.
  - **Through a proxy, before the change.**
    - Refused connections fail at once.
    - Closed-unanswered connections leave a new query, a `reserve()` and a
      query on an idle pool waiting past 45 s, after about 27,000
      connections; they completed when the proxy served again.
    - A black-holed query or transaction is still waiting at 60 s.
    - A query whose connection closed under it is rejected, but `end()` then
      never settles.
    - A transaction whose connection was closed under it crashed the process
      (closed above, `agent/pg-tx-crash`).
  - **After the change.**
    - Closed-unanswered connections fail at 30.0 s (`DATABASE_CONNECT_UNANSWERED`).
    - A black-holed query fails at 150 s (`DATABASE_ENDPOINT_UNRESPONSIVE`),
      and so does a query on a paused container.
    - A transaction black-holed before its `COMMIT` is sent is rejected and
      commits nothing. One whose `COMMIT` was already sent may have
      committed; the error cannot tell which.
    - `end()` settles in 30 s.
    - An idle pooled connection that is cut recovers on its next query, as
      before.
  - **Tests.** `client.db.test.ts` (opt-in, `DATABASE_CLIENT_TEST_DATABASE`)
    runs the four bounds and three controls through the proxy: a shorter run
    of unanswered connections, a 4.5-second statement and an idle reserved
    connection, all on an endpoint that still answers. Seven of seven passed
    in 3 of 3 runs. On the previous `client.ts` the four bound cases time out
    and the three controls pass. The compiler-lock live suite passes 7 of 7
    on the new pool.
  - **End to end.** `cli.ts complete` ran on a migrated scratch database
    through the proxy, with its first query held by a table lock and the
    fault injected while it waited. Before the change, the process never
    exited in any of three shapes:
    - a drop with the database back after 3 s (killed at 120 s, after
      `relocked`);
    - closed-unanswered connections (killed at 90 s);
    - a black hole (killed at 200 s).

    After it, the process exits 1: at 32 s for the drop, 43 s for the
    closed-unanswered connections, and 182 s for the black hole.
  - **Not covered.** A connection the forwarder alone has lost, while the
    endpoint still answers, is not detected; it was not observed. A query on
    it waits until that connection closes: the one unbounded wait.
  - **Review fixes (December 6, `fix/writer-lock-identity`).** `end()` now
    destroys every connection still open once its timeout passes:
    postgres.js only half-closes them, and one whose peer never closed kept a
    finished process alive (`client.test.ts`). The endpoint check now waits
    one turn of the event loop before it reports no answer, because Node runs
    an overdue timer before it reads sockets: a process stalled past the
    check's timeout ended a healthy statement with
    `DATABASE_ENDPOINT_UNRESPONSIVE` (live case in `client.db.test.ts`;
    fails on the previous code). A stall that begins before the check's
    request is sent can still fail it. Another live case pins the contract
    above: a lost `COMMIT` reply is reported as `CONNECTION_CLOSED` although
    the row committed.

- **The writer lock was not taken again after its session dropped (closed
  December 6, `agent/writer-lock`).** Run g's lock session very likely dropped
  when the host hibernated on December 5 (the database is reached through
  Docker's port forwarder). The run then logged `session_lost` and finished,
  with no lock keeping a second compiler out. Now the compiler tries the lock
  again at once on a new connection, with a try-lock that never waits. If
  another session holds it, the process exits 1 with
  `COMPILER_WRITER_LOCK_LOST` before it sends anything more. While only the
  compiler's own sessions hold it, or the database cannot be reached, it
  keeps trying with no deadline. See the [pipeline map](./pipeline.md#restart-boundaries)
  for the backoff, the log lines, the server's keep-alive settings and the
  remaining window.
  - **Why the process ends.** Throwing would leave the task's in-flight work
    running, and a check in the chapter loop would let writes go on until it
    is reached. Every point of a run is already a restart boundary, as for a
    kill.
  - **Why only another holder stops it.** A first version gave up after 30
    seconds. A lost session the server still holds keeps everyone else out,
    and it can last over 2 hours; an unreachable database fails the rest of
    the run anyway. Stopping in either case protected nothing and could end a
    long run after a hibernation wake.
  - **Tests.** `compiler-lock.db.test.ts` (opt-in,
    `COMPILER_LOCK_TEST_DATABASE`) has six live cases:
    - `pg_terminate_backend` ends the lock's session: a new session takes the
      lock and a second writer is still refused;
    - a waiting session takes the lock first: the child exits 1 with nothing
      after the stop;
    - a proxy closes only the client's side for 31 seconds: the lost session
      still holds the lock and refuses a second writer, one waiting line is
      logged, and the lock is taken again once that session ends;
    - the proxy refuses new connections for 3 seconds: no exit, then
      re-locked;
    - the proxy accepts new connections and closes them cleanly for 11
      seconds: the first attempt is abandoned at its 10-second limit, then
      re-locked;
    - the session survives (control).

    Unit tests with fake timers cover 10 minutes of waiting in each reason, a
    change of reason, another session taking the lock during the wait, an
    attempt that never settles, and a task that finishes during a wait or an
    attempt.
  - **Results.** 6 of 6 runs of both files passed (19 tests). On the first
    version's code (`ccb65f0`) 11 cases fail. Seven fail on behavior: the
    31-second hold exits 1 with `COMPILER_WRITER_LOCK_LOST`, and the six
    fake-timer cases see an exit, a hang or a late finish. The live
    unreachable and silent-close cases and the two unit re-lock cases fail
    only on log lines or fields it did not write.
  - **Review fixes (December 6, `fix/writer-lock-identity`).** The first
    version told the lost session from another writer by server process id.
    An attempt abandoned at its 10-second limit after the server had granted
    it the lock then read as another writer, and stopped a lone compiler. And
    another writer given the lost session's process id (reused after a server
    restart) read as the lost session, so the compiler waited instead of
    stopping. Every lock session now carries an `application_name` unique to
    its compiler, and holders are told apart by it in `pg_stat_activity`.
    The final unlock had no bound, so a hung lock session kept a finished
    command waiting forever. It now has the attempt's 10-second limit; its
    failure is logged as `unlock_failed`, the task's own result or error
    stands (an unlock failure used to replace it), and every pool is still
    ended. Two new live cases (an attempt stalled after its try-lock; a lock
    session whose close is never relayed) fail on the previous code, by exit
    1 and by the 120-second timeout. Five new unit cases cover both identity
    errors, the unlock's bound and result, and a holder that ends between
    the two reads.
  - **Not covered.** If the final `end()` runs while a lock connection waits
    for its reconnect timer, postgres.js 3.4.9 can still reconnect it, and a
    database that answers on exactly that attempt leaves an idle connection
    that keeps the process alive (reasoned, not observed; left as is).

- **The opt-in identity-context SQL suite used a stale scratch database
  (closed December 6, `agent/writer-lock`).** `identity-context-data.test.ts`
  hard-coded `lotm_identity_context_scratch_20260925_sol1`, which predates the
  December 6 source-sets migration, so 2 of its 3 tests failed on
  `shown_sources_hash`. Like the other opt-in suites, it now takes the scratch
  database's name from an environment variable,
  `IDENTITY_CONTEXT_TEST_DATABASE` (this replaces `IDENTITY_CONTEXT_DB_TEST=1`).
  All 3 tests pass on a freshly migrated scratch database. The suite builds
  its configuration with `getConfig()`, so run it with `.env.local` loaded.

- **Never-snapshotted pages were built at every chapter (closed December 6,
  `agent/snapshot-recovery-gate`).** The zero-snapshot recovery set put every
  entity without a published snapshot among each boundary's candidates, and
  each got a full `getEntityPage` build; at run f's Chapter 8, 176 of the 177
  candidates there only for that reason ended in a no-op. Default-on
  `SNAPSHOT_OWNABLE_GATE` now reads every candidate's head and claim rows in
  a fixed number of statements per batch of pages, with `getEntityPage`'s
  own steps (`resolveReaderPageHeads`, `loadReaderPageClaimMaterial`), and
  builds only pages that `pageMaySelectBoundaryClaims` allows to select a
  claim. The
  previous chapter's summary comes from `getEntityPageSummary`. See the
  [pipeline map](./pipeline.md#9-reader-projections).
  - **Exact.** The gate asks the boundary's own ownability question of every
    claim before deduplication, which only removes claims. Order-dependent
    inputs (a Context cut inside a tie, identity edges in meta prose) go to
    the full build. On clones of runs f and g, Chapters 1–8, every
    candidate's outcome, the inputs and the retractions were identical with
    the gate on and off: 2,648 decisions on clones rewound to each
    boundary's own candidates and 2,639 in the final state. All 13,078 page
    and chapter pairs rendered byte-identically, and the summary entry point
    matched every page.
  - **Speed** (median of 3, ms; rewound clones, base → gate):

    | Chapter | Run g | Run f | Page builds (g, f) |
    | --- | --- | --- | --- |
    | 2 | 1,329 → 635 | 1,342 → 649 | 75 → 26, 76 → 27 |
    | 4 | 3,346 → 1,475 | 4,488 → 1,739 | 188 → 53, 195 → 55 |
    | 6 | 4,737 → 1,601 | 5,573 → 1,371 | 192 → 21, 200 → 21 |
    | 8 | 7,094 → 2,380 | 8,662 → 2,482 | 278 → 51, 292 → 58 |

    Log-log fits over Chapters 2–8: c^1.18–1.30 before, c^0.85–0.90 after.
    The gate's own reads take 30–100 ms per chapter (heads 11–38 ms,
    material 20–65 ms). What remains is mostly the pages that publish.
    GPU jobs were running (load average 7–10), so read the times as
    ratios; the base pass here (7–9 s at Chapter 8) is below the 20–26 s
    this entry first cited from a production run.
  - **What still grows.** The batched reads visit every recovery candidate:
    about 0.35 ms each at Chapter 8, against 26–30 ms per full build. Over a
    run that is still quadratic, at about an eightieth of the former cost
    per candidate. Removing it needs the behaviour change the entry offered
    as an alternative (retry a never-snapshotted entity only when something
    touching it changed), which still needs Hayden's approval and a run
    comparison.

- **Decoder flags are now in the stage-cache identity (closed December 6,
  `agent/decoder-cache-keys`).** `cachedJsonArtifact` appends every
  `STRUCTURED_REJECT_*` flag set to `0` to the key's
  `structuredOutputProtocolVersion`. With the flags at their default nothing
  is appended (see the
  [pipeline map](./pipeline.md#structured-model-contract)).
  - **Which layers had the bug.** All 8 stage caches built on
    `cachedJsonArtifact`. They store the decoded, validated answer, and a hit
    gets only a schema check, never a second decode. Before the fix, a test
    showed the `STRUCTURED_REJECT_MULTIPLE_VALUES=0` arm served the flags-on
    entry as a hit.
  - **Which did not.** The model-call memo stores response bytes and parses
    them again under the current arm (`memo.ts:8-10, 1029-1036`). The Jev
    shadow cache does not use this decoder. Recaps and digests are database
    rows not keyed on any model setting.
  - **Default arm unchanged.** `lib/cache.test.ts` pins a default-arm key's
    bytes. A read-only replay of 6,999 distinct keys recorded in the three
    largest trail sessions of December 4–5 recomputes every one identically,
    and all 6,999 change under `MULTIPLE_VALUES=0`. 6,998 of their entries
    were on disk in kt-phase3.
  - **Why the fold is in `lib/cache.ts`.** Editing `index.ts` or the stage
    modules would change their source fingerprints and make those caches cold.
    So the flag list lives in `@lotm/llm/structured-decoder`, and the decoder
    still reads the environment itself. A test pins the list to the flags
    `index.ts` reads, and checks that each listed flag changes a decode.
  - **No flag.** The default arm is byte-identical, and `0` would only restore
    the bug.
  - **Tests bite.** Seven hand mutants were killed. They removed the fold,
    folded in the default arm, folded keys without a protocol version, read
    the arm as `!== "1"`, dropped a flag from the list, changed the decoder's
    own predicate, and added an unlisted decoder flag.

- **The lexical name lanes had no total order (closed December 6,
  `agent/lexical-total-order`).** Both lanes of `search_prior_entities` now
  end in `entity_names.id` behind default-on `RETRIEVAL_LEXICAL_TOTAL_ORDER`
  (see the [pipeline map](./pipeline.md#3-per-referent-identity-proposal)).
  The six recorded lists that run f's own code did not reproduce were not
  caused by the dump and restore. A file-level copy of run f's database
  (`createdb -T`) gives the same six, and a dump/restore changed no list in
  either arm, so the tie order moved during the run itself. Its closed-loop
  gate is the open entry above.

- **Clean sequences of different answers (closed December 6, no change).**
  The exact sequence decoder would join `{"items":[a]}` and `{"items":[b]}`
  into one answer, which is wrong if the second is a correction. Across the
  whole recorded trail (48,894 text answers, six models, September 19 to
  December 6), it never joined two different values. Only one answer reached
  it: a Luna window answer holding two identical copies, which
  `STRUCTURED_REJECT_REPEATED_FRAGMENTS` now refuses. Its operation succeeded
  after repair with a different, exact answer. No guard was added for a shape
  never seen.
  - **Re-check after a meaningful run:** the read-only scan (about 2.5
    minutes) is kept privately as
    `.data/analysis-tools-20261206/seqjoin/scan.mts`.
    Reopen if it finds a distinct-value sequence.
  - **Rule if reopened:** default-on `STRUCTURED_REJECT_CONFLICTING_SEQUENCE`.
    Refuse as `JSON_INVALID` when the root came from the sequence decoder and
    two of its object values share a top-level property with different
    values. Keep it off the root-array path, whose real fragment fixtures
    share keys.

- **Multi-value answers that are not a clean sequence** (found December 6)
  no longer reach jsonrepair. These are copies separated only by spaces,
  copies in separate fences, or prose between copies. With default-on
  `STRUCTURED_REJECT_MULTIPLE_VALUES`, an answer holding two or more complete
  top-level JSON values outside a newline- or comma-separated sequence is
  refused as `OLLAMA_STRUCTURED_JSON_INVALID`. `0` restores jsonrepair.
  - **Why refuse rather than decode.** Deciding which value a fenced or
    prose-separated answer meant, or whether two values are fragments,
    repeats or a correction, is a language judgment.
  - **Callers.** Every caller already handles that code like a schema
    failure: the same repair turn and the same three retries. Only a
    content-final agent's repair text differs: it names the code instead of
    listing schema issues. See the
    [pipeline map](./pipeline.md#structured-model-contract).
  - **Tests.** A property in `parse-structured.property.test.ts` covers all
    three shapes. With the flag off, about 1,150 of 33,300 generated inputs
    per shape (bracket-biased strings) merged into one wrong object. With it
    on, none did. Removing the guard fails the property and its regression.
  - **Recorded trail to December 6.** It held 48,894 text answers. The
    pre-change decoder and flag `0` agree on all of them. Flag `1` changes 2:
    both are among the 18 multi-value answers and were refused either way.
    Their code changes from `SCHEMA_INVALID` to `JSON_INVALID`. None held the
    trigger.
  - **Narrowed after review (December 6).** The first version also scanned
    the first-to-last-brace slice and counted scalar arrays. It refused single
    answers jsonrepair used to fix: a bare root array with one fixable
    element, prose citing `[1]` and `[2]` before one fixable object, and an
    object closed early by a stray quote. It now counts only objects, or
    arrays holding an object, in the whole answer text. Regression tests pin
    all three shapes and a property checks a single answer amid citations
    against `0`. The narrowed refusal set is a subset of the first version's,
    so the trail result above still bounds it.

- The model-call memo reads sealed blobs: `readAuditBlob` returns
  `readTrailBlob(hash, directory)`, and a memo test serves an answer whose
  response blob exists only inside a pack.

- Ranking and index visibility no longer read the earliest 1,500 ledger rows:
  `getVisibleReaderEdgeEndpointCounts` counts every visible edge per endpoint
  pair, and the truncation branch in `classifyArticleVisibility` is deleted.
  Run e's Chapter 4 and 8 page dumps are byte-identical before and after.

- Slug projection now runs inside ingestion (`projectReaderSlugBoundary` in
  pipeline/repair.ts, covering both `complete` loops and `baseline`), is
  documented in pipeline.md §9, and shares one implementation with
  `pnpm project:slugs`.
- Magic-link sign-in now lands on the page the reader was headed to, carried
  by the signed `lotm-auth-next` cookie (sameSite lax — a magic-link click is
  a cross-site top-level navigation, so strict would never be sent).
- The chat ownership boundary and the two-question resume race are pinned by
  `src/lib/chats.db.test.ts`. It is opt-in (`CHATS_TEST_DATABASE_URL`, a
  migrated local scratch database) through the shared guard
  (`@lotm/db/test-support/live-database`), which refuses the live and run
  databases before any write. Its rows are committed and then deleted, not
  rolled back; the file header says why. Its race case now opens both
  sessions first: before that, it still passed 5 of 5 runs with the row lock
  removed. `mention-patterns.property.test.ts` runs its Postgres check only
  under `RETRIEVAL_ORDER_TEST_DATABASE`. No always-on suite connects to a
  database now.
- Timestamp column helpers are shared (`packages/db/src/schema/helpers.ts`).

## Architecture research leads not yet started (December 6)

- **Duplicate alias rows reach the editorial model (E1, December 6).**
  `identity-review-naming.ts` writes one `:reviewed-designation` alias per
  reusable member whose text differs from the heading, and the snapshot
  builder passes `page.aliases` to the editorial input with the duplicates
  (20 entries where 8 are distinct, in one case). Removing exact-text repeats
  is a mechanical step, but it changes editorial request bytes, so it needs
  the editorial replay. The reader already deduplicates for display.
- **`mustCompare` per component (E1, December 6).** About half of the window
  output for referents repeating a known string is forced rows against earlier
  referents already joined into one entity. One handle per component of the
  model's own earlier `same` rows could save up to about 22 book GPU-hours. A
  preregistered rule is in the private E1 report. Low priority.

- **Packing small component reviews (C4, December 6, deferred).** This
  packs up to 4 components of at most 3 candidates each into one review
  request. A no-GPU screen of run f gives:
  - **Stock runtime:** about 73 book GPU-hours (59–85).
  - **With message-boundary restore points:** about 30 GPU-hours, which is
    below the 40-hour bar.

  Most of the saving works around the 2,048-token restore rule. Prefix
  reordering alone reaches about 14 GPU-hours at most.

  **Why it is deferred:**
  - 60% of components would move to the keyed contract.
  - At k = 4, 113 of 116 packs mix subjects. That is the cross-subject
    shape on which the card strip failed its ownership parity.

  *Revisit when* the runtime stays on stock and naming-into-window has
  landed. Gate it with the strip arm's parity limits plus a cross-member
  ownership set.

- **Targeted gleaning's fixed per-request cost (G1, December 6).** A gap
  router does not work (see the project history). Three levers remain, each
  model-facing and needing the replay protocol:
  - Scope `existingClaims` to the gap blocks: about 13 book GPU-hours.
  - Fold gleaning into claim recall (G3): about 39 book GPU-hours, but recall
    has no gap contract and the gap list is computed after it.
  - The claims-first answer order settles half the requests as "no claim"
    before any gap is judged, and that choice flips between runs in 10 of 23
    windows. This is a coverage-stability question as much as a cost one.

- **Ollama 0.40.22.** Release notes claim decode +7–13% and prefill +3%.
  - Exactness risks: router drift, a 4-bit vocabulary head on
    unconstrained turns, and an upstream report that inkling's prompt cache
    is not reused on 0.40.21.
  - Adopt only after a recorded-corpus replay is 100% byte-identical on
    repeat and keeps cache reuse.
  - **Checked December 6.**
    - 0.40.22 exists only as `v0.40.22-rc0`. The claimed speedups are
      upstream PR #20127, which only that pre-release contains; it is also
      the source of the router-drift and 4-bit-head risks.
    - The newest stable release, 0.40.21, mainly brings an MLX update. Its
      batched-verification speedup is for M5-class GPUs only.
    - Upstream issue #20209, reported on 0.40.21, says inkling's prompt cache
      is never reused between turns.
    - A 40-case byte-identity, cache-reuse and model-time check of 0.40.21
      against stock is queued at the lowest priority
      (`ollama-release-v0.40.21-inkling`). Its gates are preregistered in the
      private harness directory.
    - The matching gemma4 job is withdrawn unless inkling passes.
    - *Done when:* that job's verdict is recorded. Repeat the check for
      0.40.22 once it is stable.
- **Message-boundary restore points.** These are in upstream Ollama PR
  #20056, which is open. Offline replay of the recorded request order
  predicts 19–26% fewer uncached prefill tokens, and 36% on component
  review.
  - Wait for upstream rather than carry a fork, unless a cold-against-cached
    byte-identity check passes on 40 of 40 sampled requests and model time
    falls at least 5%.
- **Render page versions on publish.** Key them by (entity, from-chapter),
  store them in regenerable `reader.*` tables, and re-render from the
  affected chapter onward when a retraction, reviewed duplicate or digest
  changes. This removes read-time scaling and the snapshot rebuild of
  never-snapshotted pages.
- **launchd job runner.** Built as `scripts/gpu-jobs.mjs` (see the pipeline
  map). The plist is an example only; it is not installed.
- **Message-boundary restore points, rechecked (December 6).**
  - An audit of run f's requests found that prompts under 2,048 tokens never
    reuse a cached prefix. Naming and editorial calls had 0 cached tokens.
  - In v0.40.19 the 2,048-token prefill chunk and the 8,192-token snapshot
    interval are hard-coded in `mlxrunner`. No option, env var or model
    parameter changes them, so there is no no-fork route.
  - A private build of the PR on v0.40.19 passes the Go tests. A prefix-cache
    simulator reproduces 99.3% of recorded cached counts exactly. It predicts
    11.2% fewer uncached prefill tokens and 5.8% less model time, about 119
    GPU-hours per book (3.5–6.2% depending on snapshot memory).
    - Component review falls 15% and editorial 36–70%.
    - Naming is unchanged: a variable part of its system message breaks the
      match. Moving it would add about 31 GPU-hours, but only with the PR.
  - The earlier 19–26% estimate assumed a second turn resumes where the first
    ended. The PR never snapshots there.
  - The PR conflicts with every later release, and it splits prefill at message
    boundaries even when cold. Since inkling's results depend on batch width,
    adopting it means re-baselining every replay gate.
  - **GPU check, December 6.** With the tool-call `id` excluded from answer
    identity, both gates pass: cold equals warm on 40 of 40, and book model
    time falls 5.3%, about 108 GPU-hours. Patched cold differs from stock
    cold on 14 of 40, so adoption still means re-baselining every gate and
    carrying a private build.
    *Done when:* after run h, choose between forking and waiting for
    upstream. The history entry has the details.

## Opaque values in model requests (audited December 6)

An audit of every chat request in run f, Chapters 1–8, found opaque IDs and
hashes are 22% of uncached prompt tokens, about 245 GPU-hours per book. No
output in that sample reproduced an opaque value. Naming (142 GPU-hours) and
component review (89) are covered by the naming-shape and cr-shape branches.
All of their fields come from one card projection in `identity-context.ts`.

Remaining, smaller targets:
- **Editorial planner and writer, about 14.5 GPU-hours.** `claims[].id` and
  `entityId` can go, because both stages answer by index.
  - `currentClaimIds[]` carries a current-chapter signal. It needs a
    per-claim flag or an index list, and a replay.
- **`gapId`, about 9.5 GPU-hours, mostly decode.** A composite
  `referent-gap:bN:start:end` value the model echoes as an enum. Code could map
  a short `gN` handle back to it. This changes the output enum and the
  demonstrations, so it needs a replay.
- **Plain JSON key names, about 232 GPU-hours.** Repeated keys on every card
  (naming 90, component review 74). A header-once table layout would remove
  most of them. It is model-facing and untested.
- **Identity review with batched windows off, about 830 GPU-hours (proxy).**
  This is another reason to make `IDENTITY_BATCHED_WINDOWS` the default once
  the batched joint gate (`.replay-batched-gate.mjs`) passes and its coverage
  gaps are closed.
- **Replay controls.** Different objects share an opaque value in 316 of 459
  naming requests. Any strip must use them as controls, because removing a
  value can also remove a false equality cue.

## Gateway structured output is not strict (found December 6)

- **The gap.** The Gateway transport sends `response_format` as json_schema
  without `strict` (`packages/llm/src/index.ts:1036-1044`). So a Gateway
  model can ignore item counts and enums that Ollama enforces as a decoding
  grammar.
- **Measured.** Luna left 110 of 2,922 recall gaps unresolved, in 14 of 72
  calls. Two of those calls returned an entirely empty answer for 48 gaps.
  Inkling production left 0 of 977 unresolved. That is the distinct count:
  runs e, f and g share byte-identical recall requests and answers, served
  from one cache. The c107ff2 commit message's "0 of 2,931" counts the same
  answers three times.
- **Why inkling cannot fall short.** Ollama enforces the response format,
  which requires exactly one resolution per gap and an ID from the supplied
  list, as a decoding grammar. Over 3,771 formatted inkling responses in runs
  e and f, none was invalid JSON, had a wrong count or used an out-of-list
  value. Gap IDs are not required to be unique, so a repeated ID remains the
  one possible silent shortfall. It never occurred. gemma4 MLX models do not
  enforce the format: 31B returned non-JSON in 2 of 14 recall calls, and
  September 26B answers left gaps unresolved.
- **Effect.** Luna screens can fail for a reason production never has. The
  tolerant parse accepts the shortfall without a repair, and the recall
  checkpoint now records it (`gapResolutionAccounting`).
- **Options if a Gateway model ever becomes a production path:**
  - send `strict` where the provider supports the schema subset;
  - or pass the missing gap ids to the existing repair turn as a
    completeness check.
- **Until then.** Read unresolved counts in a Luna screen as screen noise,
  not as evidence about the arm.
- **If a format-unenforcing model becomes the extraction path** (a Gateway
  model or a gemma4 MLX model), add a repair, not a retry. Resending an
  identical recall request returned identical content every time. Wire
  `gapResolutionIdsAreComplete` into `structuredChat`'s `validateOutput`,
  with repair feedback naming the missing or repeated IDs. Put it behind a
  default-on flag, and replay the recorded Luna empty answers and the gemma
  bad-ID answers, with complete answers as controls.
- **Done when.** Gateway structured requests either send `strict` or route
  a shortfall to the repair turn, and a test pins that.
