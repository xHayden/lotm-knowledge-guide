# PHASE 1 — FROZEN CONCLUSIONS (written BEFORE any git-history review)

Freeze timestamp intent: written after the 8-domain read-only workflow + my own inline
verification, and BEFORE running `git log`/`git show`/`git blame` on anything. Nothing below
was informed by commit history. (Caveat: my environment banner pre-exposed the 5 most recent
commit *subjects* — "Updates with Ultra", "preserve snapshot failure causes", "separate semantic
review authorities", "revise identity components transactionally", "review chapter identities as
object partitions" — before the task began. I did not open those commits. Flag where relevant.)

## MEASURED GROUND TRUTH (Observed)
- Provider: openai/gpt-5.6-luna via Vercel AI Gateway. Pricing $0.20/M in, $1.20/M out.
- Corpus cursors: C = R = 4 published, parsed = 1430, target = 1430. => 4/1430 = 0.28% published.
- Latest run covered ch2..5, 1356 calls, 6,526,261 in-tok, 246,440 out-tok, 3,501,791 ms (~58 min) ≈ $1.60.
- Chapter 5 HARD-FAILED: referent c2:entity:recall:entity:father; model returned
  {"decision":"existing","candidateHandle":"candidate:42"} on all 4 attempts; rejected as
  ENTITY_RESOLUTION_DECISION_INVALID; chapter never published. Reader boundary wedged at 4.
- Token concentration: entity_resolution 258 calls/3.30M in (12,775/call); identity_review 36 calls/1.72M in (47,818/call). Identity = 77% of input tokens.
- Editorial snapshot failures ch2/ch3: DEFINITION_NOT_FIRST, SPARSE_CONTEXT_OMITTED, SNAPSHOT_CURRENT_CLAIMS_MISSING.

## BLOCKERS TO PUBLICATION (Observed unless noted)
B1. RENDER-TIME IDENTITY REWRITE CORRUPTS ARTICLE TEXT — SHIPPING NOW, reader-visible on ~every article.
   packages/db/src/reader/identity.ts:44-80 (case-insensitive `giu` regex; secondary-name substring pass;
   introducesDesignation guard omits "is now"); repository.ts:1068,1130 apply unconditionally.
   Live-confirmed at chapter 1 over HTTP: "The Two bedroom apartment is where Klein lives" (forced
   mid-sentence caps), "was a sergeant... and was Klein's father" (tautology), stray "Zhou Mingrui"
   fragment on Klein page, doubled punctuation. Agent DB-repro at ch4 worse: "lives in a Their apartment",
   "carries His notes", "he is now Zhou Mingrui" (transmigration premise reduced to tautology),
   "Feysac language Empire" (homonym merge). Render-time only; stored rows intact => code fix, no data repair.
   VERDICT: confirmed/high (agent) + my own live HTTP repro.
B2. CHAPTER-5 HARD STOP wedges the whole 1430-ch pipeline on one hallucinated handle.
   identity-resolution.ts:50 (candidateHandle is free `z.string().min(1)`, NOT enum) + :348-384 membership
   validated only post-generation + :729-733 throw. Gateway retries are byte-identical (no seed sent:
   llm/index.ts gateway path; identity-resolution.ts:722 seed ignored) and carry NO corrective feedback
   (contrast tool-arg repair llm/index.ts:1630-1651). A `new`/`unresolved` decision is always valid, yet
   the pipeline hard-stops rather than degrading the one referent to an unresolved DRAFT.
   Doc-mandated (D-007 "exhaustion stops the chapter") => deliberate policy, but a publishability blocker
   at 1430-ch scale. VERDICT: confirmed/blocker.
B3. UNAUTHENTICATED /api/maintenance/stream replays the ENTIRE ingest log (offset 0, "backlog":true).
   src/pages/api/maintenance/stream.ts (no auth gate; readSlice from offset 0). Leaks model outputs, token
   accounting, in-flight chapter-N+1 designation slugs (spoilers), local /Users/haydencarpenter paths.
   middleware.ts:47 exempts /api/*, :55 sends not-ready visitors to /maintenance which auto-connects
   (live.ts:418). Deployment-contingent (binds 127.0.0.1) but contradicts the product's spoiler promise
   and /maintenance's "content-free diagnostics" claim. VERDICT: confirmed/high + my own live repro.
B4. SPOILER REGRESSION GATE IS BLIND: `pnpm audit:boundary` red with ~40 false positives.
   The one automated guard for the core product promise is currently non-functional/ignored. (Observed by
   editorial-spoiler domain; not independently re-run by me — label its 40-count as Inferred pending re-run.)

## HIGH (Observed)
H1. Editorial quality gates are semantic judgments enforced as blocking English regexes and misfire BOTH ways.
    snapshots.ts deterministic battery (copula def test, phrase blocklist, 0.78 overlap) + a doubled gate via
    safeFallback that throws `CODE:CODE`. Live: Evernight Goddess (series-central) has ZERO snapshot => page
    with NO_EDITORIAL_SUMMARY; "peas" article leads with "mutton" yet published; "Klein's mother" flagged
    WEAK_LEAD despite a clean lead. 4/80 published articles show gate misfire after only 4 chapters.
    VERDICT: confirmed/high.
H2. All 291 tests pass while reader-visible semantic failures ship (Melissa unsearchable by name; peas→mutton).
    Tests cover protocol/shape + deterministic transforms; genuine semantic quality is untested BY DESIGN.
    Semantic gate = a MANUAL human reader pass (docs). Corpus canaries hardwired to ch-2 fixtures; do not scale.
    VERDICT: confirmed/high (no scalable semantic-quality signal).
H3. Article "Connections" silently drop UNCONFIRMED identity edges the graph page keeps.
    connections.ts / entity/[slug].astro pre-filter all identity predicates; graph keeps non-confirmed.
    Latent now (0 identity-relationship rows in 4 ch) but identity-heavy domain => will surface. confirmed/medium→high.
H4. Cost mechanism: identity_review re-sends full conversation each turn => per-review tokens QUADRATIC in
    turn count, driven by per-chapter referent DENSITY (not corpus length). Context already 61% of 131,072 at a
    73-referent chapter. The one genuinely corpus-UNBOUNDED term: editorial snapshot planner receives an
    entity's COMPLETE accumulated claims list with no input cap => grows with entity lifetime across chapters.
    VERDICT: confirmed/high (growth mechanism).
H5. Rights (flag, not legal advice): (a) images extracted from copyrighted EPUB republished publicly;
    (b) source EPUB is an unauthorized fan archive of the official translation; (c) verbatim novel quotes
    reproduced at scale, now monetized via Ko-fi. Publishable-product IP exposure. Observed facts; legal
    conclusion Hypothesized.

## MEDIUM / LOW (Observed unless noted)
M1. entity_resolution candidateHandle free-string violates pipeline.md's own enum-encoding contract (the fix for B2).
M2. Per-referent resolver (a "deliberately non-authoritative" draft stage) holds fatal veto over the chapter (B2 root).
M3. Post-identity-review exact-duplicate entity merge exists despite pipeline.md "no downstream merge cleanup".
    extract.ts:2836 mergeExactCurrentChapterEntities after the review splice. (low; structural not semantic.)
M4. Failed resolution pass loses audit rows of already-successful referents (recordResolutionDecisions runs only after all resolve).
M5. Dead defer path: reason codes selected_candidate_invalid / decision_contract_invalid now unreachable => evidence a demote-to-unresolved design was superseded by hard-fail. (supports B2 remedy.)
M6. search_prior_entities accepts a kind hint but never uses it; 7/8 candidate cards for person-mention "Father" were items/lamps/rituals => bad candidate sets inflate cost & wrong merges.
M7. R advances past chapters whose article projections FAILED, leaving durable degraded reader pages, manual repair only.
    Stale comment in src/lib/database.ts claims R advances only after articles "clear the strict audit" — false.
M8. ingest:status masks the ch5 terminal failure behind a later unrelated image run row; ingest-start truncates ingest.log ("w") destroying the only token-accounting + failed-agent traces.
M9. Gateway data egress (prompts + source excerpts + tool results to Vercel + upstream) disclosed only in dev docs; the just-added reader AI-disclaimer banner discloses AI authorship but NOT the egress. Training opt-out flag may be a silent no-op (Hypothesized).
M10. Open redirect in /api/progress returnTo via backslash bypass (low). CSP allows 'unsafe-inline' site-wide; no HSTS (low).
M11. Search executes a full getEntityPage + corpus-wide replacement map per candidate result (cost/perf, medium).
M12. Link projection merges homonyms by display title not entity ID (entity/[slug].astro linkedTopics Map keyed by name); latent (low).
M13. audit:usage prints cost:null per operation despite populated pricing table (observability, info).
M14. Failure codes prefixed OLLAMA_ even in Gateway mode (observability, low).

## PRESERVE & REUSE (Observed — do NOT break in V2)
P1. Reader boundary enforcement is fail-closed and CONSISTENT across every probed surface (scope centralized in
    reader/scope.ts, clamps requested→published; image API + search + topics all take scope). This is the core asset.
P2. Writer lock is crash-safe + overlap-proof: pg session-scoped advisory lock + CAS-guarded cursors in the publication txn.
P3. Exactly two evidence-bearing edge stores feed getVisibleReaderEdgeLedger; connections group by canonical entity ID.
P4. Vague-description→name, alias/title/persona, and name-chronology identity design is coherent and well-tested.
P5. Publication is atomic; projections are replaceable => the corruption/editorial defects are fixable without data repair.
P6. Reader cookie signing + crawl posture (robots/sitemap/noindex) are well-engineered.
P7. LLM grounding verifier and deterministic safety invariants (evidence membership, visibility) are correctly placed.
P8. Declared non-features genuinely absent (no book identity policy, no mutable preferred flag, no post-pub reconciler).

## COST/SCALE EXTRAPOLATION (Measured vs Extrapolated)
- MEASURED: complete chapters 2-4 ≈ $0.37-0.63/ch; ~14.6 min/ch; identity=77% input.
- EXTRAPOLATION (linear, gpt-5.6-luna, zero re-runs): ~$40-63 to ch100, ~$185-315 to ch500, ~$530-905 to ch1430;
  wall-clock ~350 h (~2 weeks continuous). Reader's $400-800 estimate is consistent ONLY under flat-linear + no re-runs.
- SUPERLINEAR/UNBOUNDED RISK TERMS: (a) editorial planner's uncapped per-entity claims list (grows with entity lifetime);
  (b) identity_review quadratic-in-turns for dense chapters (bounded per chapter but heavy; 61% context at 73 referents);
  (c) re-run multiplier — any structural fix reruns from ch1 (no warm reuse of rejected work). These make $400-800 a floor, not a ceiling.

## COMPETING V2 DESIGNS (Proposed — tradeoffs; evidence to distinguish)
Problem framing: 4/1430 published; the binding constraints are (i) liveness (one referent halts everything),
(ii) reader-text quality (rewrite corruption + editorial gate misfires), (iii) no scalable semantic-quality signal,
(iv) cost concentration in identity.

V2-A "Harden the current architecture" (minimal, evidence-driven):
  - Enum-encode candidateHandle per referent (kills B2 class); add one in-context repair turn that lists valid handles;
    on exhaustion demote the single referent to unresolved DRAFT and let the authoritative reviewer decide (not a semantic defer).
  - Replace the render-time string-rewrite (B1) with reference resolution at PROJECTION/STORE time keyed by entity ID, or drop it.
  - Convert editorial style gates from blocking→warning; keep only spoiler/evidence as blocking (H1/H2).
  - Auth-gate /api/maintenance/* (B3). Fix audit:boundary (B4).
  Tradeoff: preserves the well-tested identity core (P4) and all invariants; lowest risk; does NOT reduce identity's 77% cost.
  Distinguishing evidence: after these, does a 30-chapter run complete without a hard stop and with clean article text?

V2-B "Cheaper identity" (cost-first):
  - Collapse per-referent resolver + chapter identity review into ONE chapter-level pass (the resolver is already
    "non-authoritative" — M2/M5 suggest it mostly generates cost + a fatal veto). Feed a compact per-chapter manifest.
  Tradeoff: could cut the 3.30M-token resolver stage substantially; risk of losing the focused prior-candidate routing
    that improves recall. Distinguishing evidence: A/B identity F1 (merge/split accuracy) on a labeled 10-chapter slice,
    resolver-on vs resolver-off, at equal or lower token cost.

V2-C "Scalable semantic-quality gate" (quality-first):
  - Promote audit:review (already an LLM reviewer emitting typed findings) into a NON-BLOCKING per-chapter quality score
    with a small labeled gold slice per ~50 chapters; gate publication on spoiler/evidence only, surface quality as warnings.
  Tradeoff: adds model cost per chapter; buys the missing scalable signal (H2). Distinguishing evidence: does the score
    correlate with Hayden's manual reader-pass verdicts on held-out chapters?

Not mutually exclusive: A is a prerequisite; B and C are independent bets. Recommended sequence: A → C → (B if cost forces it).

## FALSIFIABLE EXPERIMENTS / METRICS / GATES (Proposed)
- Liveness gate: a 30-chapter run completes with ZERO hard stops. (Falsifies B2 fix if any single referent halts it.)
- Article-text integrity metric: 0 occurrences of the corruption signatures (mid-sentence forced caps of headings,
  "was <X> ... was <X>" tautologies, "a Their/His/Her", double punctuation) across all published articles. (B1.)
- Identity quality slice: hand-label merge/split truth for ~10 representative chapters (dense + sparse + a delayed-identity
  reveal like Klein/Zhou/Sherlock once reached); measure precision/recall of the frozen partition. (No fixture < 10 ch.)
- Spoiler gate: audit:boundary green; plus an adversarial probe that no boundary-N page/search/stream exposes a ch>N designation.
- Cost gate: $/published-chapter and tokens/chapter tracked per run; alarm if editorial planner input tokens grow >X% vs entity age.
- Publishability gates (all must hold): boundary audit green; 0 corruption signatures; <=Y% articles with NO_EDITORIAL_SUMMARY;
  maintenance endpoints authenticated; a documented rights posture.

## HIGHEST-VALUE NEXT TASKS FOR ANOTHER AGENT (Proposed, ranked)
1. Fix B1 (render-time rewrite) — highest reader impact, no data repair, isolated to reader/identity.ts + repository.ts.
2. Fix B2 (enum handle + repair turn + demote-to-unresolved) — unblocks reaching any meaningful chapter count.
3. Auth-gate maintenance endpoints (B3) + fix audit:boundary (B4) — restore the spoiler safety guarantees/gate.
4. Convert editorial style gates to non-blocking; ensure every published entity gets SOME article (H1/H2).
5. Stand up a scalable semantic-quality signal (V2-C) + a 10-chapter labeled slice.
6. Then run 30 chapters and do the visual reader pass (per AGENTS.md protocol).
7. Decide rights posture before any public launch (H5).
