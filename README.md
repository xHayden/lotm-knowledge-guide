# LOTM Knowledge Tracker

A local, spoiler-safe knowledge graph for *Lord of the Mysteries*. Ingestion
turns chapter source into chapter-gated objects, names, facts, connections,
search rows, and reader pages. Reader requests never call a language model;
they read validated PostgreSQL projections at the reader's selected chapter.

## Status: experimental and not production-ready

This project is an early research prototype. It is nowhere near ready for a
production release or dependable public reader use. V1 is a recoverable
engineering checkpoint, not a claim that the product or corpus is good enough.

Broad-run reliability, identity continuity, name handling, connection
completeness, article quality, model consistency, and inference cost all still
need substantial work. Generated pages may be incomplete, noisy, duplicated,
misconfigured, or wrong even when a pipeline run finishes successfully. Do not
treat the current corpus as a completeness guarantee or rely on it as the sole
protection against spoilers.

## Current documentation

- [Development principles](./docs/development-principles.md) defines the
  engineering rules and investigation workflow.
- [Current pipeline](./docs/pipeline.md) is the sole executable state map for
  ingestion, identity review, retries, publication, and reader projections.
- [Architecture](./docs/architecture.md) describes stable data boundaries.
- [Decisions](./docs/decisions.md) contains only active architectural
  decisions. Git preserves superseded experiments.
- [Post-V1 roadmap](./docs/roadmap.md) records deferred product directions
  without turning them into current pipeline requirements.
- [Known gaps and follow-ups](./docs/follow-ups.md) tracks engineering debts
  that are understood and deliberately unfixed, each with its "done" condition.

Read the development principles and current pipeline before changing
ingestion, identity, graph, article, search, or audit behavior.

## Local book source

The novel text is not redistributed with this repository. Supply an EPUB you
are authorized to use at:

```text
source/Lord.of.the.Mysteries.-.Webnovel.Default.epub
```

The current development corpus was sourced from the
[LOTM-Reader Offline Archives](https://beyonders.pages.dev/download/), where it
is listed as “Webnovel Official,” translated by CKTalon, with community edits.

## Common operations

```bash
# Set up services, models, migrations, and local environment.
pnpm setup

# Start the local application.
pnpm dev

# Diagnose dependencies without changing corpus state.
pnpm doctor

# Run schema-history checks, tests, types, and the production build.
pnpm validate

# Generate a migration after changing packages/db/src/schema.
pnpm db:generate

# Destructively rebuild all derived local data through a bounded chapter.
pnpm rebuild -- --to 30

# Start or stop a resumable bounded ingestion in the background.
pnpm ingest:start -- --to 30
pnpm ingest:status
pnpm ingest:stop
```

Articles live in the `/e/` namespace at their own name — `/e/klein-moretti`,
not `/entity/klein-moretti-c03b134c`. Root-level `/klein-moretti` and the old
`/entity/*` paths both redirect there. That URL is a projection in
`reader.artifact_slugs`, rebuilt from display names by `pnpm project:slugs --
--apply` (report-only without `--apply`, and re-runnable at any time). It
cannot live on the claim: `knowledge.entity_names` rows are published claims and
`prevent_published_mutation` rejects every update to them. Keeping it as a
projection is also what makes it stable — the old slug embedded a random UUID
fragment and so was reissued by every rebuild.

`pnpm rebuild` runs the projection after ingestion. A resumable background
ingest does not, so run it after one lands; until then the newly ingested
articles fall back to their internal slugs and keep working.

`/e/<entity-id>` is the permalink in the same namespace: it redirects to
whatever that artifact is called at the reader's current chapter, so it is what
to store in a bookmark or a note. Rendered pages link the name form directly —
the site knows the current name, so internal navigation never hops through a
redirect.

Chapter gating is unchanged by any of this: a slug the reader has not reached
404s exactly as it did before, so `/e/klein-moretti` is not a back door, and
`/e/<id>` redirects to the name the reader already knows rather than revealing a
later one.

## Accounts and conversations

Accounts are Supabase Auth (magic link, PKCE — the implicit flow returns the
session in a URL fragment the server never sees). Set `SUPABASE_PUBLISHABLE_KEY`
to enable them; unset, sign-in is hidden and the guide works exactly as it did
before. Locally, `supabase status` prints the key and Mailpit
(<http://127.0.0.1:55324>) catches the sign-in emails.

Reported mistakes queue at `/corrections`: a reader sees their own, an
administrator sees all of them and records a decision. A report never edits the
corpus — published claims are immutable and change only through the pipeline's
own adjudication, so a report is evidence for a human, not an edit.
Administrators are listed in `reader.admin_emails`, inserted after migration
(not from `seed.sql`, which `db:reset` wipes) and overridable with
`ADMIN_EMAILS`.

An account gates three things and widens nothing: asking the guide anything runs the
model and is refused without one, conversations are saved and revisitable at
`/chat/<id>`, and reading progress follows the person between devices. Chapter gating is the same repository filter for a signed-in
reader as for an anonymous one.

Ownership is enforced in the query — every chat read filters on the account id,
so someone else's conversation is a 404, indistinguishable from one that does
not exist. Stored transcripts are shown as they were written; every NEW answer
is re-gated against the reader's current chapter, so re-opening an old chat
never replays stale permissions.

Progress arbitration lives in `src/lib/reader-progress.ts`. Signed out, the
signed cookie is authoritative. Signed in, the account is, and a first sign-in
adopts the cookie's chapter. It deliberately does not take the higher of the
two: higher means more of the book revealed, and a device-local cookie should
not be able to advance a durable account — on a shared browser that would spoil
the book everywhere at once.

`pnpm db:reset` and `pnpm rebuild` delete local derived data. Use them only
when a clean corpus is intentional. A background start imports the EPUB
idempotently but resumes the current database; it does not reset an existing
corpus.

Semantic text chat uses local Ollama/Gemma by default. To test the opt-in
Vercel AI Gateway transport, keep the key only in ignored `.env.local`:

```dotenv
LLM_CHAT_PROVIDER=vercel-ai-gateway
AI_GATEWAY_API_KEY=replace-with-a-vercel-ai-gateway-key
AI_GATEWAY_MODEL=openai/gpt-5.6-luna
# Optional global override; otherwise each operation keeps its own effort.
AI_GATEWAY_REASONING_EFFORT=max
```

Three reader-facing features are exceptions to the provider switch AND to
"reader requests never call a language model" — all pinned to the Gateway
(`AI_GATEWAY_MODEL`, default `openai/gpt-5.6-luna`), all disabled cleanly when
`AI_GATEWAY_API_KEY` is unset, all feeding the model only chapter-scoped
reader-repository data so nothing past the reader's boundary can be retrieved:

- The **ask console** (account-required) answers questions through the same
  search/article lookups the pages use, plus per-chapter recaps.
- **Chapter recaps** (`reader.chapter_recaps`) are generated once per chapter
  from its own text and cached forever. The ingestion boundary writes each
  chapter's recap as it publishes (`READER_BOUNDARY_CONTENT=0` disables);
  `pnpm recaps:backfill` covers catch-up, and the spoiler gate lives solely in
  the shared recap module (never a chapter above the reader boundary).
- **Entity digests** (`reader.entity_digests`) are the "Where things stand"
  status and "Summary" sections on entity pages: cached per (entity, article
  milestone) with an input hash, regenerated when adjudications change the
  article under an unchanged milestone. The ingestion boundary generates
  digests for every article that changed as each chapter publishes; page
  visits never block (they serve the newest stored digest and heal staleness
  in the background), and `pnpm digests:backfill` covers bulk catch-up.
  Flag `READER_ENTITY_DIGEST` (default on, "0" off). One implementation for
  all producers lives in `@lotm/reader-gen`.

Gateway mode changes all non-vision semantic chat, including extraction,
identity/component review, read-only semantic audits, image-context titles,
and editorial synthesis. Vision and embeddings remain local. It sends the
semantic prompts, source excerpts, accumulated tool history, and tool results
to Vercel and its selected upstream provider. The compiler does not
automatically fall back between local and remote transports; Gateway may
perform its own provider routing for the selected model. Gateway requests opt
out of prompt training. They do not require zero-data-retention; configure
that separately in the Vercel team if the corpus requires it.

## Pipeline in one view

```text
EPUB blocks
  → independent source-local designation/referent proposals
  → per-referent source-context identity proposals
  → complete tool-bound Chapter N assignment review
  → one frozen object registry with every designation
  → strict fact and typed-connection proposals
  → tool-bound semantic component review
  → trusted structural checks
  → atomic ledger publication
  → shared article/search/graph projections
```

An object owns every source-attested designation in source order. Inventory
first represents a vague introduction, later proper name, short name, alias,
title, or persona independently; it cannot attach one to another object. The
private identity reviewer joins them only when the story establishes
continuity, before claims are authored or database IDs are allocated. The
latest visible primary `name`, or otherwise the latest visible designation,
supplies the reader heading; all designations remain searchable.

Lexical similarity, containment, retrieval distance, and co-occurrence may
rank evidence but never decide identity. Semantic identity and connection
validity belong to tool-using model review. Trusted code owns exact source
evidence, handle validity, complete tool coverage, provenance, chapter
visibility, transactions, and database invariants.

The full graph and its audit consume one shared typed edge ledger. Article
Connections read the same relationship/detail stores. Both group endpoints by
canonical entity ID, not display text, so homonyms remain distinct.

## Investigation and audits

Prefer typed, read-only audits over ad hoc SQL:

```bash
# Resolver decisions, candidates, and complete private tool traces.
pnpm audit:resolutions -- --chapter 2 --suspects --tools

# Reader entities, duplicate titles, identity review records, and graph edges.
pnpm audit:db -- --chapter 2 --entity <slug> --details

# Protocol and terminal component-review coverage.
pnpm audit:coverage -- --to 5

# Experimental semantic probe of the final private chapter corpus.
pnpm audit:review -- --chapter 2 --tools

# Search and spoiler-boundary diagnostics.
pnpm audit:search -- --chapter 2 --strict
pnpm audit:boundary -- --chapter 2

# Spoiler differential on a throwaway clone of a run database: each reader
# surface at Chapter N against the corpus truncated to Chapter N.
pnpm audit:spoilers -- --template <run database> --chapters 1:8

# Measured tokens per stage, plus a metered-API projection in dollars per
# million tokens across a chapter target.
pnpm audit:usage
pnpm audit:usage -- --input-price 0.2 --output-price 1.2 --chapters 1430
```

Explicit `--input-price` and `--output-price` values apply to every logged
model, including local embeddings, and the projection divides across every
attempted chapter number, including a partial terminal chapter. Treat that
projection as a rough accounting view rather than a full-run forecast.

`audit:review` records diagnostic leads; it is not a completeness certificate
and never repairs or publishes data. Extend the nearest typed audit command
when an investigation repeatedly needs information it cannot expose.

`audit:usage` reads the `model_usage` lines in `.data/logs/ingest.log`. Only
cold cache misses reach a model, so measure a chapter range that actually ran
cold before trusting a projection.

After a meaningful run, group visible symptoms by their earliest shared cause.
Inspect stored model outputs, complete tool arguments/results, receipts,
claims, identity decisions, typed edges, and reader projections before
changing the pipeline.

## Failure and retry policy

Blocking model transport, empty-response, output-budget, and structured-output
failures receive one initial attempt plus three whole-operation retries.
Malformed tool arguments get one in-context repair opportunity within an
attempt. Each whole retry resets invocation-local state and repeats schema,
handle, cardinality, and required-tool checks.

Deterministic evidence, provenance, spoiler, migration, transaction, and
database-invariant failures stop immediately. A semantic reviewer may return
an explicit local `defer`; exhausted protocol failures are never converted
into fabricated semantic decisions.

The latest background worker log is `.data/logs/ingest.log`. Do not start
overlapping ingestion workers.

## License

This software is licensed under
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)
([full text in `LICENSE`](./LICENSE)).

In plain terms:

- **You may** copy, modify, and share the code for noncommercial purposes.
- **You must** give attribution (credit Hayden Carpenter, retain copyright
  and license notices, and note modifications).
- **ShareAlike:** if you distribute adapted versions, they must use
  CC BY-NC-SA 4.0 (or a CC-approved compatible license).
- **No commercial use** under this license (use that is primarily for
  commercial advantage or monetary compensation).
- The novel text and any EPUB you supply are **not** licensed here;
  you must have independent rights to that source material.

The copyright holder may also offer the code under separate commercial
terms later (for example when generalizing this into a broader product).
That does not revoke the public CC BY-NC-SA grant already published.

Contributions are welcome. By opening a pull request or otherwise
submitting a contribution, you license your contribution under
CC BY-NC-SA 4.0, and grant the copyright holder a perpetual, worldwide,
royalty-free license to use, modify, sublicense, and commercially exploit
that contribution as part of this project and its successors. If you
cannot offer that grant, do not contribute.
