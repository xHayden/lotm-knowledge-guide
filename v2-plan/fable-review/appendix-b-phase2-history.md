# Appendix B — Phase 2 git-history classification (verbatim)

Run **only after** the Phase 1 conclusions were frozen to a file outside the repository. Each frozen finding is classified from history alone as **regression**, **known-tradeoff**, **unresolved-pattern**, or **insufficient-history**, with commit SHAs and diff hunks, and an explicit note on whether the history **changes the Phase 1 conclusion**.


---

## Cluster: Identity resolver liveness + candidateHandle schema (the chapter-5 hard stop).

### [UNRESOLVED-PATTERN]

**Finding.** (a) entity_resolution candidateHandle is a FREE STRING (z.string().min(1).nullable()) not a schema-encoded enum, so the ch5 'candidate:42' hallucination passes schema, fails trusted membership check, and is rejected 4x.

**Commit evidence.** candidateHandle was NEVER an enum. It was born as a free string in the very first version of the file, commit 73b133a 'replace competing identity resolution paths' (identity-resolution.ts created new here; parent tree has no such file), and has read `candidateHandle: z.string().min(1).nullable()` in EVERY subsequent revision (verified across all 16 touching commits 73b133a..9a84dc4). Pickaxe for `candidateHandle: z.enum` / `Handle: z.enum` over the full archive branch returns ZERO hits — no enum encoding was ever present or removed here.

Meanwhile the enum-from-runtime-handle-set technique DOES exist and was adopted in the SIBLING phases:
- extract.ts: `? z.enum(uniqueIds as [string, ...string[]])` introduced by e4996c1 'fix: expose packet invariants to Gemma' (git log -S 'z.enum(uniqueIds' returns only e4996c1).
- identity-review.ts: `const referentHandleSchema = z.enum(items.map((item) => item.handle) as [string, ...string[]])` introduced by b9133a6 'fix: freeze chapter identity before claims' and evolved by 05d9be4 'review chapter identities as object partitions' / bdba0d6 'revise identity components transactionally'. (Note even identity-review keeps a `z.string().min(1)` free-string FALLBACK for priorTargetHandleSchema when the handle set is empty.)

The resolver deliberately validates membership in trusted code instead: 4ac692f 'fix: scalarize identity resolution protocol' added the comment `// The model owns only semantic choice fields. Trusted code binds the sole referent ID and validates candidate membership...` and the gate `if (!outputIsValid(output)) { throw new Error('OLLAMA_STRUCTURED_SCHEMA_INVALID:ENTITY_RESOLUTION_DECISION_INVALID'); }`, where outputIsValid -> resolutionDecisionSetIsValid checks `referent.candidateHandles.includes(decision.candidateHandle)` (line 375). 4ac692f touched this exact schema line (`candidateHandle: z.string().min(1).nullable()`) during the scalarize refactor and left it a free string.

**Does history change the Phase 1 conclusion?** No.  
**Explanation.** History confirms and strengthens the Phase-1 conclusion rather than changing it. The free-string-not-enum characterization is exactly right: candidateHandle has been a free string since inception and no enum was ever removed. This is not a deliberate, documented rejection of the enum approach — it is an inconsistently-adopted pattern. Two sibling phases (extract.ts via e4996c1, identity-review.ts via b9133a6/05d9be4/bdba0d6) migrated to constraining handles with a runtime-built z.enum, but the resolver phase was never migrated and instead relies on post-hoc trusted-code membership validation that hard-throws on a miss. The fix pattern (build z.enum from referent.cards handles, exactly like referentHandleSchema) already exists elsewhere in the same package, so this is a solvable unresolved inconsistency, not an accepted tradeoff.

### [KNOWN-TRADEOFF — CHANGES PHASE 1]

**Finding.** (b) A single unresolvable referent HARD-STOPS the whole chapter instead of degrading to unresolved; the normalizedDecisions demote-to-unresolved reason codes (selected_candidate_invalid / decision_contract_invalid, lines ~1137-1157) are the documented graceful path.

**Commit evidence.** Degrade-to-unresolved WAS the prior behavior and was deliberately removed. At commit 70c0c1a 'focus ambiguous identity resolution' (2026-07-28) the resolver was FAIL-OPEN: after retries were exhausted the model call caught the error and CONTINUED the chapter by demoting the whole batch to unresolved:
```
} catch (error) {
  // stage: entity_resolution_failed_closed
  return {
    decisions: input.referents.map((referent) => ({
      referentId: referent.entity.candidateId,
      decision: 'unresolved' as const,
      candidateHandle: null,
    })),
    failureCode: 'RESOLVER_UNAVAILABLE_AFTER_RETRIES',
  };
}
```
It also had a repair pass (protocolRetryCount/protocolRepairCount) and normalization fallbacks that rewrote missing/contract-invalid decisions to `decision: 'unresolved'`.

Commit 3c76a67 'harden whole-operation model retries' (2026-07-30) REMOVED all of that fail-open machinery: the catch-and-return-unresolved block, the protocol-repair loop, and the normalization demote fallbacks were deleted and replaced with throws — `throw new Error('OLLAMA_STRUCTURED_SCHEMA_INVALID:ENTITY_RESOLUTION_DECISION_SET_INVALID')` and `throw new Error('ENTITY_RESOLUTION_DECISION_MISSING')`. The diff shows `-decision: 'unresolved'` / `-referentId: referent.entity.candidateId` fallbacks being deleted in favor of `+throw`. 4ac692f 'scalarize' then renamed the throw to the per-referent DECISION_INVALID and kept `throw error` rethrow at lines 749/766.

The fail-closed replacement is DOCUMENTED: b9133a6 'fix: freeze chapter identity before claims' wrote the retry state machine into docs/pipeline.md — `WholeRetry --> FailedProtocol: initial + 3 retries exhausted` (the '4x' the finding observes) and the explicit policy line 'A protocol failure is never converted to semantic `defer`.' plus 'Trusted source, evidence, provenance... failures bypass this retry group and stop immediately.' (git log -S 'never converted to semantic' and -S 'FailedProtocol' on docs/pipeline.md return only b9133a6).

**Does history change the Phase 1 conclusion?** Yes.  
**Explanation.** History downgrades this from a plain liveness bug to a deliberate, documented tradeoff, and it also revises the Phase-1 assumption about the demote paths. (1) The hard-stop is intentional: fail-open degrade-to-unresolved existed (70c0c1a), was consciously ripped out (3c76a67 'harden whole-operation model retries'), and the fail-closed policy was written into docs/pipeline.md (b9133a6): a protocol failure — which is how an invalid candidate handle is classified, since it fails outputIsValid and throws OLLAMA_STRUCTURED_SCHEMA_INVALID — is retried 4x then terminates as FailedProtocol and is 'never converted to semantic defer'. The cost (one bad handle stops the chapter) is the acknowledged consequence of treating invalid generated protocol as an invariant tripwire. (2) The demote-to-unresolved reason codes at 1137-1157 (selected_candidate_invalid in particular) are NOT the path this failure takes and are effectively vestigial for it: cards = priorCandidates + currentCards (lines 860-871) and expectedReferents.candidateHandles = cards handles, so outputIsValid (resolutionDecisionSetIsValid, membership via candidateHandles.includes, line 375) rejects a non-member handle at the model layer and hard-throws BEFORE normalization is ever reached. selected_candidate_invalid can only fire for a handle that is in cards yet in neither currentCandidates nor priorCandidates — which cannot happen given how cards is assembled. So the 'graceful demote' the finding points at is unreachable for the candidate:42 case; the real terminal behavior is the intentional, documented FailedProtocol hard stop.


---

## Cluster: Render-time identity-reference rewrite corrupting article text.

### [UNRESOLVED-PATTERN]

**Finding.** packages/db/src/reader/identity.ts canonicalizeIdentityReferenceText + repository.ts application produce reader-visible corruption (forced mid-sentence capitalization, "was X ... was X" tautologies, "a Their/His apartment", homonym merges like "Feysac language Empire") via a case-insensitive substring rewrite of all prose.

**Commit evidence.** ORIGIN (single big "checkpoint", not a regression from a safer version): db6a029 "checkpoint chapter compiler and editorial audit" created packages/db/src/reader/identity.ts (517 insertions, parent is e0669a6 "Initial"; the reader package did not exist before). canonicalizeIdentityReferenceText was introduced already fully formed with (a) the case-insensitive `giu` flag [`git show db6a029:.../identity.ts` lines 70,87 = "giu"], (b) the `\p{Letter}\p{Number}` lookbehind/lookahead boundaries, (c) the length-sorted secondary-name substring pass, and (d) the introducesDesignation phrase-list guard `/\b(?:became|become|called|known as|named|self-proclaimed|style(?:d)? as|title(?:d)? as)\b[^.!?]{0,80}$/iu`. There was never a case-sensitive or entity-ID-keyed *text* rewrite: `git log --all -G '"gu"|"giu"' -- identity.ts` returns only db6a029 and b689925, and `git log --all -S canonicalizeIdentityReferenceText` shows no predecessor.

ITERATIVE PATCHING OF THE HEURISTIC: d53906b "canonicalize cross-article identity references" (Sun Jul 26) reactively widened the guard one commit later — hunk: `-...|known as|named|...` -> `+...|known as|identity of|named|...` — and wired `secondaryNames` into ReaderIdentityResolution so the substring pass actually fires; it also documents the intent in docs/decisions.md: "ordinary references from other articles are canonicalized to `Klein Moretti`; explicit alias-introduction phrases such as “known as” and “identity of” retain the attested alternate designation."

SCOPE REPEATEDLY WIDENED: 4ca7332 "canonicalize visible identities across reader articles" added canonicalizeKnownIdentityReferences (multi-name cross-article rewrite) now applied in repository.ts to summary, keyPoints, observations, structuredDetails, structuredConnections, relationships, and contextualMentions (rewriteKnownIdentityReferences, repository.ts ~1075-1140); 62e0887 "canonicalize identity references in image titles" extended it to image titles.

NO REVERTS / NO FUNDAMENTAL FIX: `git log --all --grep=revert -i` finds none. Later identity.ts commits (48bc368, 3cbbf1c, 75ed983, 73b133a "replace competing identity resolution paths", a5bdf93, b9133a6) touch the union-find entity resolution but leave the text-rewrite function's giu/guard/substring lines untouched (0 lines changed in each). 73b133a's "competing paths" refers to which entity is canonical, not to entity-ID-anchored text rendering.

**Does history change the Phase 1 conclusion?** No.  
**Explanation.** History does NOT downgrade the finding to an accepted tradeoff and does NOT reveal a reverted fix. (1) Not a regression: the case-insensitive `giu` substring approach and the phrase-list guard were the ORIGINAL design in db6a029 — no safer case-sensitive or entity-ID-keyed text-rewrite ever existed, so the mid-sentence capitalization corruption has been present since the mechanism's birth. (2) Only a narrow slice is a documented known-tradeoff: docs/decisions.md (d53906b) acknowledges exactly one cost — that alias-introduction phrases must be preserved — and that is precisely why the introducesDesignation guard exists. It says nothing about, and does not accept, the corruptions the finding actually cites (forced capitalization of headings, "was X…was X" tautology, "a Their/His apartment", or homonym/substring merges). (3) The guard is a reactive phrase-list that was already expanded once ("identity of" in d53906b) and the application surface widened repeatedly (4ca7332, 62e0887) without the underlying case-insensitive-substring approach ever being replaced by ID-anchored rendering — the signature of an unresolved pattern that has been symptom-patched, never fixed. The Phase-1 conclusion (genuine reader-visible corruption) stands; history adds that it is architectural residue baked in at origin, patched only at the phrase-heuristic level, and never reverted.


---

## Cluster: Editorial snapshot quality gates (blocking English regexes) + snapshot-failure-causes work

### [UNRESOLVED-PATTERN — CHANGES PHASE 1]

**Finding.** (a) Editorial style gates (DEFINITION_NOT_FIRST, SPARSE_CONTEXT_OMITTED, repetition) are blocking and misfire both directions; a doubled gate throws CODE:CODE via safeFallback; a series-central entity (Evernight Goddess) ended up with NO article. Did the snapshot-failure-causes commit change blocking behavior? Was blocking->warning tried?

**Commit evidence.** The gates are an incrementally audit-driven feature, repeatedly added AND reverted rather than designed once:
- e0669a6 'Initial' / db6a029 'checkpoint chapter compiler and editorial audit' / ba7d4d0 'simplify editorial compiler after chapter one audit' / 2cdbbbe 'stabilize grounded article realization' (all 2026-07-26): hasWeakEditorialLead, hasDefinitionFirstEditorialLead, hasEpisodicEditorialLead, hasEditorialMetaProse land through successive audit passes.
- 344f25b 'report exact editorial fallback failures' (2026-07-27) converted the single boolean deterministicEditorialFallbackIsSafe into deterministicEditorialFallbackFailure returning named codes, and — this is the 'CODE:CODE' — changed safeFallback from `throw new Error(failureCode)` to `throw new Error(\`${failureCode}:${fallbackFailure}\`)`, e.g. SNAPSHOT_EDITORIAL_QUALITY_FAILED:DEFINITION_NOT_FIRST. That throw path still exists verbatim at snapshots.ts:2409-2425.
- Gates were also REMOVED after being added: 2cdbbbe introduced REPETITIVE_PROSE; 018b7e7 'make duplicate facts a claim-plan invariant' deleted hasRepetitiveArticleProse/REPETITIVE_PROSE and replaced the blocking repetition gate with constructive selectNonRepetitiveClaims. 45ea3f4 'remove subjective summary length gates' deleted SUMMARY_TOO_QUOTE_LIKE and length gates. So the repetition gate cited in Phase 1 is no longer a blocking gate.
- ADR-069 in 5ac8c05 'make article projection failures nonblocking' (2026-07-27) IS the blocking->warning attempt: it deleted advanceReaderBoundaryAfterAudit (which did `break`/`return false` and halted the reader prefix on any failing article) and replaced it with advanceReaderBoundaryAfterProjectionAttempt (snapshots.ts:2704-2710, still live), commenting 'Article snapshots are repairable projections: a missing overview degrades only that entry, whose page falls back to its chapter-safe facts.' decisions.md ADR-069 explicitly names the triggering case: 'A Chapter 1 run published nineteen safe articles ... but one sparse ink-bottle overview failed SPARSE_CONTEXT_OMITTED.'
- 96461ba 'fix: preserve snapshot failure causes' (the recent commit): rewrote safeSnapshotFailureCode to walk the `cause` chain and added reportPrivateSnapshotFailure/snapshotFailureTrace. It touched ONLY diagnostics/classification and the private compiler-log emission; it did NOT change the safeFallback throw, the quality-failure gate ladder (2538-2587), or the reader boundary. A CODE:CODE message still matches /^[A-Z0-9_:.-]+$/ and is returned verbatim as the durable run code exactly as before.

**Does history change the Phase 1 conclusion?** Yes.  
**Explanation.** History materially reframes the finding on three points. (1) The 'no article for a failing/central entity' is not an accidental bug but a documented known-tradeoff: ADR-069 (5ac8c05) deliberately made article-projection failures nonblocking so validated claims still advance and the page falls back to chapter-safe facts; the cost ('overview incomplete') was explicitly acknowledged. So blocking->warning WAS tried and adopted — but only at the run/reader-boundary level; the per-article throw still yields empty prose, and ADR-069 justified this for a minor 'ink-bottle' entity, never reconsidering that a series-central entity (Evernight Goddess) would be silently left prose-less. (2) The 'repetition' blocking gate no longer exists — 018b7e7 replaced it with a constructive selection — so that specific sub-claim is stale. (3) The recent snapshot-failure-causes commit (96461ba) is diagnostics-only and does NOT change blocking behavior, so it neither caused nor fixed this. Net: the gates are a genuine unresolved-pattern of audit-driven add/revert churn (DEFINITION_NOT_FIRST/WEAK_LEAD/SPARSE_CONTEXT still throw CODE:CODE), while the pipeline-doesn't-halt behavior is an accepted, documented degradation.

### [KNOWN-TRADEOFF]

**Finding.** (b) deterministicClaimText natural-language regex paraphrases at snapshots.ts:1573-1600 (X-is-from-Y -> place of origin, citizenship, 'sold by the ...') that the project's own principles say to remove.

**Commit evidence.** The regex paraphrases were added deliberately and documented, not by accident:
- e0669a6 'Initial': the soldBy paraphrase `^The (.+?) sells ${escaped}\.?$` -> 'X is/are sold by the ...' already exists.
- ee1c583 'render safe inverse place context' (2026-07-27) ADDED the two contextual regexes now at 1573-1592: `^(.{1,120}?) (is|was) from (the )?SUBJECT` -> "SUBJECT is <src>'s place of origin." and the `citizen of` -> "included in <src>'s stated citizenship" paraphrase. Its decisions.md ADR text scopes them: 'Exact fallback may invert only two grammatically explicit, lossless place relations: X is from Y becomes Y is X's place of origin, and a citizenship statement that names Y becomes Y is included in X's stated citizenship.' The commit also added a memo editorial-simplification-after-chapter-1.md and test coverage. Unchanged since.
This directly conflicts with docs/development-principles.md principle 6: 'Remove ... natural-language string repair ... before adding a pass, parser, threshold, exception, or database.' The regexes are natural-language string repair added rather than removed.

**Does history change the Phase 1 conclusion?** No.  
**Explanation.** History confirms Phase 1: these are natural-language paraphrasing regexes that principle 6 says to remove, and they are still present at 1573-1600. What history adds is that they are a conscious, documented, scoped choice (ADR in decisions.md restricting them to two 'lossless place relations'), introduced by ee1c583 to fix specific chapter-1 inverse-context articles — a known-tradeoff, not an oversight. They were never reverted. This does not change the Phase-1 recommendation to remove them (they still violate the stated principle and constitute exactly the 'natural-language string repair' the project says to eliminate); it only clarifies the removal must undo a deliberate, documented decision rather than an accidental hack, so it warrants a superseding ADR.


---

## Cluster: Ops + security surfaces

### [REGRESSION]

**Finding.** (a) /api/maintenance/stream is UNAUTHENTICATED and replays the full ingest.log backlog (spoilers + absolute local paths) as SSE to any client; the middleware /maintenance redirect exposes it to unready visitors.

**Commit evidence.** History lives on archive/pre-v1-history-2026-07-30 (main is a squashed 'V1' root b689925). The stream endpoint + its client are brand-new whole-cloth files in e5c1474 'Prepare V1 snapshot': `git show e5c1474 --stat` lists `src/pages/api/maintenance/stream.ts | 218 ++++` and `src/lib/maintenance/live.ts | 459 ++++` both as `new file mode 100644`; live.ts:418 `const source = new EventSource("/api/maintenance/stream")`. stream.ts poll(true) reads from `offset=0` over the whole file (`readSlice(offset, stats.size-offset)` with initial offset 0) and streams it as `backlog:true` lines — the full current log, unauthenticated (GET handler takes only `request`, does no cookie/authz check; app has no auth system, only a reader-chapter cookie). CRITICALLY, the /maintenance redirect that funnels visitors here was introduced EARLIER, not together: `git log -p archive... -- src/middleware.ts` shows `+ return context.redirect("/maintenance", 307);` first appears in db6a029 'checkpoint chapter compiler and editorial audit', whereas the stream endpoint is e5c1474. The SAME e5c1474 middleware hunk added `response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive")` for `/maintenance` and `/api/`, and CSP tweaks for the Ko-fi /support page — i.e. crawler exposure was considered, authz never was. The maintenance.astro page itself is old (e0669a6 'Initial') but only showed DB `ingestionRuns` rows; the live raw-log tail is the new exposure surface.

**Does history change the Phase 1 conclusion?** No.  
**Explanation.** History confirms and sharpens Phase-1 rather than overturning it: the unauthenticated full-log replay surface did not exist before e5c1474 and was introduced whole-cloth there, so it is a genuine newly-introduced exposure (regression by the 'absent -> introduced' definition), not a pre-existing accepted posture. The endpoint/redirect were NOT introduced together (redirect db6a029 predates endpoint e5c1474), and the diffs show the author reasoned only about search-engine indexing (X-Robots noindex) and write-safety (the header comment stresses it 'never signals, restarts, or writes'), never about read authorization — auth was never considered.

### [UNRESOLVED-PATTERN]

**Finding.** (b) audit:boundary spoiler gate is red with false positives.

**Commit evidence.** packages/ingest/src/audit/boundary.ts touched only in e0669a6 'Initial' and db6a029 'checkpoint chapter compiler and editorial audit'. Since Initial the entity/graph surfaces compare FULL response bodies of two different URLs: `if (JSON.stringify(futureShape) !== JSON.stringify(unknownShape))` and the graph equivalent, where responseShape includes `body: await response.text()` (boundary.ts:38, 175-190). Both routes correctly 404 for a reader at the chapter, but both render through BaseLayout.astro which echoes the request path: BaseLayout `const canonical = new URL(Astro.url.pathname, origin)` -> `<link rel="canonical" href={canonical}>` (:79) and `<meta property="og:url" content={canonical}>` (:86). So `/entity/{futureSlug}` vs `/entity/unknown-boundary-audit-N` bodies ALWAYS differ by the echoed slug -> a guaranteed false positive per candidate, independent of any real spoiler leak. db6a029 shows the maintainers KNEW this and fixed it for the search surface only: the diff adds `searchResponseShape` (extracts just `entityHrefs` + `empty`, discarding the body) and guards with `readerNameMatchBoost(name.name, knownDesignations) === 0`, replacing Initial's naive `futureHrefs.some(href => search.includes(href))`. The structural-signal fix was never extended to the entity/graph full-body comparison.

**Does history change the Phase 1 conclusion?** No.  
**Explanation.** History corroborates Phase-1: the red results are real false positives with a concrete structural cause (full-body diff of two distinct URLs that each echo their own pathname into canonical/og:url), not the gate correctly catching a leak. It reveals the fix pattern already exists in-repo (db6a029 reworked the search surface to compare extracted structural signal instead of raw bodies) but was never applied to the entity/graph surfaces, marking this a partially-attempted, unresolved fragility rather than a one-off.

### [KNOWN-TRADEOFF — CHANGES PHASE 1]

**Finding.** (c-i) ingest-start truncates .data/logs/ingest.log, destroying prior-run accounting.

**Commit evidence.** scripts/ops.mjs opened the log in APPEND mode from Initial: e0669a6 has `const logHandle = await open(ingestLog, "a", 0o600)`. 2c22c5d 'tighten corpus audit and worker invariants' deliberately flipped it to truncate WITH a documented rationale: the hunk is `- const logHandle = await open(ingestLog, "a", 0o600);` `+ // This file represents the latest run. Historical code is in Git and durable` `+ // compiler decisions are in PostgreSQL; appending stale worker output makes` `+ // current failures actively harder to diagnose.` `+ const logHandle = await open(ingestLog, "w", 0o600);`. The current file (ops.mjs:335-338) still carries that comment and `"w"`; no later commit reverts it, so it is a stable, intentional decision.

**Does history change the Phase 1 conclusion?** Yes.  
**Explanation.** This downgrades the Phase-1 framing. The truncation is not an accidental data-loss bug: it was a deliberate append->truncate change (2c22c5d) with the cost explicitly acknowledged in the commit's code comment — the author argues durable accounting lives in Postgres (ingestionRuns) and history in Git, and that keeping stale worker output actively hinders diagnosing the current run. It is a known, documented tradeoff. (One may still contest the tradeoff, but historically it is a considered choice, not an oversight.)

### [UNRESOLVED-PATTERN]

**Finding.** (c-ii) ingest:status masks terminal failures behind the latest run row.

**Commit evidence.** The underlying `status` query has surfaced only the single most-recent run since Initial: e0669a6 packages/ingest/src/cli.ts already has `const [latestRun] = await db.select(...).from(ingestionRuns)... .orderBy(desc(ingestionRuns.createdAt)).limit(1)` and scopes `chapterRuns` to `eq(ingestionRuns.chapter, latestRun.chapter)` only (cli.ts:56-87 today, identical shape at Initial). A terminal FAILED run for any earlier chapter is not reported once a newer run row exists. The ops.mjs wrapper compounds this: 0e46c7c 'report uncertain worker liveness safely' added `durableRunning = payload.latestRun?.state === "running"` and derives the worker label solely from that single row (ops.mjs:387-402) — a completed/running latest row yields 'not running'/'running' with no signal that a prior run failed. The single-latest-row model was never widened to aggregate failed states across runs.

**Does history change the Phase 1 conclusion?** No.  
**Explanation.** History supports Phase-1: the masking is structural and original (single `ORDER BY createdAt DESC LIMIT 1` since e0669a6), and the one commit that revisited status reporting (0e46c7c) only refined worker-liveness reporting off that same single row rather than surfacing cross-run terminal failures. There is no comment or commit message acknowledging the limitation, so it is an unresolved, never-addressed pattern rather than a documented tradeoff.

### [UNRESOLVED-PATTERN]

**Finding.** (d-i) Open redirect in /api/progress returnTo via backslash bypass.

**Commit evidence.** src/pages/api/progress.ts:26-29 validates `rawReturn.startsWith("/") && !rawReturn.startsWith("//")` before using it as the 303 `Location`. `/\evil.com` passes (starts with `/`, not `//`) yet browsers treat `\` as `/`, making it protocol-relative -> external redirect. `git show e0669a6:src/pages/api/progress.ts` and `git show db6a029:src/pages/api/progress.ts` both contain the identical check verbatim; `git log --follow -p archive... -- src/pages/api/progress.ts` shows the block was added in e0669a6 'Initial' and never modified since. The author added the `!startsWith("//")` guard (awareness of protocol-relative redirects) but never handled the backslash variant.

**Does history change the Phase 1 conclusion?** No.  
**Explanation.** History confirms Phase-1: the bypass is real and has existed unchanged since the Initial commit; it was never touched, reverted, or documented. The presence of the `//` guard shows partial open-redirect awareness, which makes the missed backslash case an unresolved gap rather than a deliberate tradeoff. No commit ever tightened it.

### [UNRESOLVED-PATTERN]

**Finding.** (d-ii) CSP allows 'unsafe-inline' for script-src and style-src site-wide.

**Commit evidence.** src/middleware.ts:94-95 emits `script-src 'self' 'unsafe-inline'` and `style-src 'self' 'unsafe-inline'` for every response. `git log -S "unsafe-inline" archive...` returns only e0669a6 'Initial' — the token count has never changed, so unsafe-inline has been present, unaltered, since the first commit. The only later CSP edit (e5c1474 'Prepare V1 snapshot') merely widened `frame-src` to `https://ko-fi.com` on the /support page (middleware.ts:89-100); it did not introduce nonces/hashes or remove unsafe-inline. No doc under docs/ mentions unsafe-inline/nonce/CSP rationale.

**Does history change the Phase 1 conclusion?** No.  
**Explanation.** History supports Phase-1: the weak script/style CSP is original (e0669a6) and was never tightened; the one subsequent CSP change only broadened it for the Ko-fi frame. There is no commit message or comment acknowledging unsafe-inline as an accepted cost, so it is an unresolved, never-revisited posture rather than a documented tradeoff — and not a regression, since it was never stricter.


---

## Cluster: Cost concentration + architectural authority split in the identity/editorial pipeline

### [KNOWN-TRADEOFF — CHANGES PHASE 1]

**Finding.** (a) Two identity passes: a per-referent resolver (identity-resolution.ts, documented non-authoritative, ~3.30M input tokens, on the critical path) plus a full chapter identity reviewer (identity-review.ts). Was there ever a SINGLE identity pass later split into resolver+reviewer, i.e. is the two-pass architecture a recent split (regression toward cost) or long-standing?

**Commit evidence.** The two-pass architecture is RECENT and deliberate. Timeline:
- 73b133a 'replace competing identity resolution paths' (Jul 28) CREATED the single resolver identity-resolution.ts (+810 lines) and deleted the older competing paths; commit message = consolidation to ONE resolution path. Before this, identity lived in reconcile.ts (1599 lines) + claim-ownership.ts.
- a5bdf93 'simplify identity and component review pipeline' (Jul 29) DELETED reconcile.ts (-1599) and claim-ownership.ts (-414) and added component-review.ts (claim components, not identity). Identity = resolver ONLY at this point (single authoritative pass).
- b9133a6 'fix: freeze chapter identity before claims' (Jul 30 13:00) CREATED identity-review.ts (+1066 lines) and created docs/pipeline.md. This is the birth of the SECOND identity pass. pipeline.md stage 3 now labels the resolver 'deliberately provisional ... Local candidate routing improves focus but has no final identity authority', and stage 4 reviewer is 'the only normal Chapter N identity freeze'. So the pre-existing resolver was DEMOTED to non-authoritative but RETAINED at full per-referent cost, and an authoritative chapter reviewer was layered on top.
- Follow-on churn all Jul 30: 4ac692f 'scalarize identity resolution protocol', 05d9be4 'review chapter identities as object partitions' (reviewer rewrite, +1046 lines changed), bdba0d6 'revise identity components transactionally', 0f313d7 'separate semantic review authorities' (moved designation-kind ownership from component review into identity review). extract.ts:~2313 confirms both run: `resolveInventoryEntities` per chunk then `reviewChapterAssignments` once, whose output splices/replaces the accumulated entities. Both are awaited with no try/catch → the non-authoritative resolver's failure aborts the chapter (the 'fatal veto').

**Does history change the Phase 1 conclusion?** Yes.  
**Explanation.** Phase-1's 'recent split (regression toward cost)?' hypothesis is confirmed on timing but reclassified on intent. The two-pass identity architecture is only ~2 days old (reviewer born b9133a6, Jul 30, immediately before the V1 squash) and is deliberate and heavily documented (pipeline.md stages 3-4, development-principles.md, architecture.md) for CORRECTNESS: repairing false splits (Zhou/Klein) and false joins (Benson/Klein) before claims attach — see the extract.ts comment 'The per-referent resolver is a proposal stage ... freeze that partition exactly once before any claim can be authored'. So it is a known correctness tradeoff, not an accidental regression. HOWEVER the specific cost concern Phase-1 raised — keeping the demoted, non-authoritative resolver running at full 3.30M-token scale AND running a second full-chapter review, plus its abort-on-failure position — is NOT acknowledged in any commit message (the only efficiency note, in 0f313d7, is about linear vs quadratic review manifests, not the double pass). The subsystem was still being restructured up to the last commit, so the redundant-resolver cost is an unaddressed consequence of a very recent, deliberate correctness split rather than a defended cost decision.

### [KNOWN-TRADEOFF — CHANGES PHASE 1]

**Finding.** (b) Post-identity-review exact-duplicate entity merge at extract.ts:2836 (mergeExactCurrentChapterEntities), despite docs saying 'no downstream merge cleanup'. Was this merge added after the doc claim (regression/contradiction) or always present?

**Commit evidence.** The merge is LONG-STANDING and predates the doc claim; the apparent contradiction dissolves on inspection.
- e0669a6 'Initial' already defines mergeExactCurrentChapterEntities. At Initial the merge key was JUST the normalized lowercased preferredName — i.e. it collapsed ANY two entities sharing a name across the chapter (a genuine name-based conflation that could merge homonyms).
- 73b133a 'replace competing identity resolution paths' (Jul 28) NARROWED the key to `[blockId, normalizedName, evidenceQuote]` (same block + same name + same exact evidence span) and added the defensive comment now at extract.ts:~1319: 'This is duplicate-emission cleanup, not entity resolution. Only two passes describing the same exact source occurrence may be collapsed. Equal names at different source occurrences can be true homonyms and must go through the semantic resolver.' So the merge was deliberately hardened AWAY from identity merging.
- The doc phrase 'There is therefore no downstream merge cleanup or second identity authority' was introduced later, in b9133a6/05d9be4 (Jul 30) in pipeline.md/development-principles.md, and is explicitly about IDENTITY: it sits in the stage-4 'Freeze one object partition' section ('final assignments are materialized before claims exist').

**Does history change the Phase 1 conclusion?** Yes.  
**Explanation.** This downgrades Phase-1's 'contradiction/regression' to a non-contradiction. The merge was not added after the doc — it has existed since the Initial commit and was deliberately scoped down (Jul 28, 73b133a) to collapse only literal duplicate emissions of the SAME source occurrence (identical block + name + evidence quote), a distinct concern from the semantic identity merge the docs disclaim. The in-code comment explicitly anticipates exactly this objection and routes true homonyms/identity to the resolver+reviewer. So docs('no downstream identity merge') and code(exact-occurrence emission dedup) are consistent by design; the finding is a documentation-precision issue at worst, not a behavioral regression.

### [UNRESOLVED-PATTERN]

**Finding.** (c) Editorial planner presents an uncapped per-entity claims list to the model. Was a cap ever present?

**Commit evidence.** No count cap on the planner's INPUT claim list has ever existed.
- db6a029 'checkpoint chapter compiler and editorial audit' (the first checkpoint containing the editorial compiler) already builds `editorialSubject.claims` from `planningCandidates` = `planningClaims.flatMap(...)`, where `planningClaims = directPlanningClaims.length>=3 ? directPlanningClaims : deduplicateEditorialClaimsForProse(input.claims)` — dedup/filter only, never sliced to a maximum count. Same shape persists today (snapshots.ts:~2050-2094).
- Present code confirms uncapped input in two editorial calls: snapshots.ts:2091 `claims: planningCandidates.map(...)` (plan packet) and snapshots.ts:1171 `eligibleClaims: input.claims.map((claim, index) => ...)` (writer/title packet) — every eligible claim for the entity is serialized into the prompt.
- The only content filters are `deduplicateEditorialClaimsForProse` and `leadEligibleEditorialClaims` (snapshots.ts:1604, drops only direct-quotation claims) — neither bounds count.
- Caps that DO exist are on the OUTPUT selection only: `maximumEditorialPlanSelections = 6`, `maximumEditorialPlanCoreSelections = 4`, and the plan schema `.max(maximumEditorialPlanSelections)` (snapshots.ts:381-394). `git log -S` finds no commit that ever added or removed a numeric cap on the eligible/planning claim input (searched planningClaims.slice, max*Claim patterns).

**Does history change the Phase 1 conclusion?** No.  
**Explanation.** History confirms rather than overturns the Phase-1 finding: the editorial planner's per-entity input claim list has been uncapped since the compiler's inception (db6a029) and no cap was ever attempted-and-removed. The presence of an OUTPUT cap (max 6 selections) shows the author was bounding-conscious about the model's response but left the INPUT — the actual input-token cost driver for high-claim entities like major LOTM characters — unbounded. This is a long-standing latent cost pattern that was never resolved, not a regression from a previously-capped state. Note: any per-entity claim bounding would have to come from upstream (how `input.claims` is assembled), but the planner itself applies none.

