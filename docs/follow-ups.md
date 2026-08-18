# Known gaps and follow-ups

Engineering debts that are real, understood, and deliberately not fixed yet —
distinct from [the roadmap](./roadmap.md), which holds deferred *product*
directions. Each entry names what is wrong, why it was left, and what "done"
means, so none of it survives only in a review transcript.

Delete an entry when it ships. An entry that cannot state its "done" condition
does not belong here.

## Reader URLs and the slug projection

**The projection does not run after a resumable background ingest.** `pnpm
rebuild` runs `pnpm project:slugs -- --apply` after ingestion, but
`pnpm ingest:start` does not, so chapters that land in the background have no
public URL until someone runs it. The reader degrades correctly — the coalesce
falls back to the internal slug and the pages work — but the URLs are the ugly
ones until then.

*Done when:* the projection runs as part of chapter publication inside
ingestion, with [`pipeline.md`](./pipeline.md) updated to name the new
projection stage and its owner.

**`pipeline.md` does not yet describe the slug projection.** The working
agreement requires the pipeline map to change in the same change as stage
ownership. This slipped, and the entry above is the natural place to fix it.

*Done when:* `pipeline.md` lists `reader.artifact_slugs` alongside the article,
search, and graph projections.

## Corpus defects the URL layer only papers over

**Two different entities are both named "Klein".** One carries 48 observations
and shares Zhou Mingrui's identity; the other has a single observation. They are
not merged, so the second takes `/klein-2`. The projection ranks by recorded
substance, so the bare `/klein` goes to the real one — but the duplicate is a
resolver defect, not a naming problem, and the ladder is hiding it.

*Done when:* identity resolution merges or explains the pair. The URL behavior
needs no change either way.

## Accounts

**Every request carrying a Supabase cookie makes an auth-server round trip.**
`resolveAccount` calls `getUser()`, which verifies the token rather than
trusting the cookie's decoded claims — that is the point, and it is why the
account boundary is real. It is still a network hop per request, skipped only
for readers with no `sb-` cookie at all.

*Done when:* measured under load. If it matters, the fix is a short-lived
verification cache keyed on the token, never a switch to trusting claims.

**Duplicate column helpers.** `reader.ts` hand-rolls
`timestamp("created_at", …).defaultNow().notNull()` because `createdAt()` is
private to `knowledge.ts`, and there is no `updatedAt()` helper at all.

*Done when:* both helpers are shared. Deliberately not done while an ingestion
run is in flight, since it touches a core schema module to save one line.

## Test coverage

**The API routes and Astro components have no automated coverage.** The pure
logic is tested (slug ladder, citation parsing, transcript rules, progress
arbitration). The transport, ownership gating, and chat resume paths were
verified by hand and with Playwright, but nothing pins them.

*Done when:* the ownership boundary in particular is covered — a second account
receiving 404 from `/chat/<id>` and `/api/ask` is the assertion that matters,
and it was found by hand once already.

## Pre-existing, not introduced here

**Migration `20260726035210_backfill_claim_publications` has no snapshot.** A
hand-written July data migration. `drizzle-kit check` passes, the journal is
strictly increasing, and the snapshot chain is intact, so nothing is broken
today; a future `drizzle-kit` operation that walks every snapshot may complain.
