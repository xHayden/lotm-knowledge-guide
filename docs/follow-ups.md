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

*Done when:* a measurement of future-designation queries against matched
controls shows no ranking bias toward the future referent, or the lane is
replaced by one that cannot carry it.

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

## Dead channels (flagged, not fixed)

**`entity_snapshots.key_points` is never written.** Both editorial builders
hardcode `keyPoints: []`; 0 of 153 snapshots carry one, yet the schema,
contract, and "In brief" markup all exist. The new features deliberately do not
consume it (see the contract comment). Populating it is an editorial feature to
design, not a rendering fix.

**`entity_presentations.short_description` is dead on both ends.** The prompt
requests it, the citation gate nulls it (0 of 132 presentations carry one), and
`ReaderTopic.description` loads it but nothing renders it. First diagnose why
every candidate nulls at the gate; then surface it in search results, suggest,
and the agent's search payload.

## Accounts

**Every request carrying a Supabase cookie makes an auth-server round trip.**
Measured 2026-08-17 against local GoTrue, isolated from middleware's other
work: getUser p50 18.3ms, p95 23.0ms over 20 calls. Negligible locally; worth
re-measuring against a deployed auth server before calling it a problem. The
fix, if ever needed, is a short-lived verification cache keyed on the token —
never a switch to trusting decoded claims.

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

## Recently closed (context for the next reader)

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
  `src/lib/chats.db.test.ts` against the real database.
- Timestamp column helpers are shared (`packages/db/src/schema/helpers.ts`).
