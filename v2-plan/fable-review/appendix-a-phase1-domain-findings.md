# Appendix A — Phase 1 domain findings (verbatim)

Eight independent read-only domain reviews, each blind to git history, `v2-plan/**`, the `research/` memos, and other reviewers. Every **blocker/high** finding and every Observed defect was re-checked by a separate adversarial verifier instructed to refute it; those verdicts are quoted inline. Findings are the raw agent output: **Label** (Observed/Inferred/Hypothesized/Proposed), **severity**, **category**, **evidence**, **detail**, and **contradicting evidence** as recorded.


---

## Domain: pipeline-authority

**Reconstruction:** The executable pipeline per chapter is: cli.ts → withCompilerWriteLock → ingestChapterRange (ingest.ts:976) → extractChapter (extract.ts:1797), which runs per ~6k-char chunk [entities_aliases → entities_recall → deterministic typed-designation/mention scaffolds → promoteInventoryDesignationsToReferents → deterministic evidence filter → per-referent tool-using resolver (identity-resolution.ts)], then one chapter-level tool-bound identity review (identity-review.ts:1007) that replaces the entity/alias partition wholesale (extract.ts:2323-2341), then registry freeze (buildChapterObjectRegistry), per-chunk claim phases (observations → relationships_details → claim_recall → targeted_gleaning), exact-occurrence merge + self-edge filter (extract.ts:2836-2857) BEFORE tool-bound component review (extract.ts:2862), then dedup/orphan-prune, and finally publishChapter's single transaction that allocates entity IDs and advances C=N via a guarded compare-and-set (ingest.ts:944-958). R=N is advanced only by the `complete` command path through backfillPublishedSnapshots (snapshots.ts:2684-2713, 3495-3500) and deliberately advances even when editorial snapshots fail. The docs' authority map is largely accurate — semantic identity, claim support, and endpoints are owned by the tool-bound calls the docs name — but the per-referent resolver's candidateHandle closed set is not enum-encoded in its generation schema (contradicting pipeline.md's structured-contract claim and directly producing the chapter-5 hard failure), and editorial projections are gated by a deterministic natural-language heuristic battery plus a tool-free model verifier that sit in tension with architecture.md's "deliberate non-features."

### [HIGH] entity_resolution candidateHandle is a free string, not the schema-encoded enum pipeline.md claims

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** packages/ingest/src/pipeline/identity-resolution.ts:48-52 (`candidateHandle: z.string().min(1).nullable()` in the wire/generation schema), :583-595 and :729-733 (membership validated only post-generation via resolutionDecisionSetIsValid, throwing OLLAMA_STRUCTURED_SCHEMA_INVALID:ENTITY_RESOLUTION_DECISION_INVALID); historian.ts:393 (valid prior handles are `candidate:${index}`, index 0-7 given limit 8 at identity-resolution.ts:811). Contrast docs/pipeline.md 'Structured model contract': 'Packet-specific closed sets such as opaque claim references are encoded as enums in that visible schema, not introduced only as a post-generation custom rejection.'

**Detail.** The per-referent resolver supplies a small closed set of candidate handles (candidate:0..7 plus current:N) but its response_format schema lets the model emit any non-empty string. The chapter-5 hard failure is exactly this gap: gpt-5.6-luna returned {"decision":"existing","candidateHandle":"candidate:42"} — structurally valid per the wire schema, semantically outside the supplied set — and was rejected post-hoc on the initial attempt plus all 3 retries, killing the chapter. Building the per-request schema with z.enum over the actual handles (as withExactClaimReferences does at extract.ts:375-419 and as the identity reviewer does at identity-review.ts:1072-1074 via referentHandleSchema = z.enum) would let the Gateway's json_schema constrained decoding make the invalid handle unrepresentable.

**Contradicting / weakening evidence.** The doc sentence names 'opaque claim references', which ARE enum-encoded (extract.ts:384-386), and identity-review tool schemas also use enums — so the doc claim is true for the phases it literally names; entity_resolution is the un-migrated outlier. Also, enum-encoding cannot fix a model that refuses to pick any valid handle; it would force a possibly-wrong existing/new choice instead of a clean failure.

> **Adversarial verdict — CONFIRMED** (→ Observed / high).  
> **Reason.** Every cited element holds under independent inspection. The wire schema at packages/ingest/src/pipeline/identity-resolution.ts:50 is `candidateHandle: z.string().min(1).nullable()`; that exact schema (entityResolutionOutputSchema, line 59-60) is what resolveWithModel passes to structuredAgentChat and z.toJSONSchema (lines ~583-640), and structuredAgentChat serializes it into the transport `format` (packages/llm/src/index.ts:1352, 1459), which the Gateway path sends as `response_format: {type:"json_schema", ...}` (llm/src/index.ts:830-838). So any non-empty string is representable to the model. Candidate-set membership is enforced only post-generation by resolutionDecisionSetIsValid (identity-resolution.ts:348-384), throwing OLLAMA_STRUCTURED_SCHEMA_INVALID:ENTITY_RESOLUTION_DECISION_INVALID (line ~731). Valid handles are `candidate:${index}` (historian.ts:393) bounded by limit 8 (identity-resolution.ts:811) plus `current:${index}` (line 834). docs/pipeline.md:323-325 states verbatim that packet-specific closed sets 'are encoded as enums in that visible schema, not introduced only as a post-generation custom rejection' — entity_resolution violates this contract. The in-repo enum pattern exists: withExactClaimReferences (extract.ts:375-419) builds per-packet z.enum wire schemas used at extract.ts:2431/2450/2546/2710 through the same transport, and identity-review.ts:1072 uses z.enum for referentHandleSchema. The run log confirms the concrete harm: .data/logs/ingest.log lines 3290-3302 show chapter 5 referent c2:entity:recall:entity:father returning {"decision":"existing","candidateHandle":"candidate:42"} with zero tool calls on retryIndex 0-3, all rejected (chapter 5 never published); line 2020 shows the same candidate:42 hallucination in chapter 4 (recovered on retry); 15 total ENTITY_RESOLUTION_DECISION_INVALID attempt failures in the log. Demonstrations only use candidate:0/candidate:1 (prompts/demonstrations.ts:665-775), so candidate:42 is a pure hallucination the schema permitted. Two minor caveats that weaken but do not overturn: (1) whether the Gateway/provider strictly enforces enum values in constrained decoding is provider-dependent (Inferred, not Observed — though OpenAI-style json_schema structured outputs do enforce enums, and the schema is also shown in the prompt, so an enum would help even without hard enforcement); (2) an enum on candidateHandle alone cannot express the conditional nullability rules (existing requires non-null handle+designationKind; new/unresolved require both null), so some post-generation validation would remain — but the observed hard failure was purely set membership, which the enum addresses.  
> **Independent check.** Read identity-resolution.ts:48-60 (wire schema), 348-384 (resolutionDecisionSetIsValid), 575-745 (resolveWithModel passing entityResolutionOutputSchema to structuredAgentChat/z.toJSONSchema and post-hoc throw at ~731), 795-840 (limit: 8, current:N handles); historian.ts:385-400 (candidate:${index}); docs/pipeline.md:310-335 (structured model contract quote); extract.ts:375-419 and 2425-2455 (withExactClaimReferences z.enum used as wireSchema); identity-review.ts:1072 (referentHandleSchema = z.enum via grep); llm/src/index.ts:820-845 and 1329-1465 (format -> response_format json_schema); log: grep 'candidate:42' .data/logs/ingest.log -> lines 2020 (ch4) and 3290/3294/3298/3302 (ch5 retryIndex 0-3, all rejected), plus grep -c ENTITY_RESOLUTION_DECISION_INVALID = 15; prompts/demonstrations.ts:665-775 (only candidate:0/candidate:1 in demonstrations).

### [HIGH] Gateway retries of deterministic failures are byte-identical requests: retry loop structurally cannot recover

- **Label:** Observed  
- **Category:** operational-risk

**Evidence.** packages/llm/src/index.ts:801-861 (gatewayChatRequest sends temperature:0, no seed field in body; seed only used in the Ollama path at :483); identity-resolution.ts:722 passes `seed: 42 + retryIndex` which the gateway transport ignores; docs/pipeline.md 'Retry state': 'Gateway exposes no seed, so those retries reset state without claiming deterministic seed variation.' Ground truth: ch5 referent c2:entity:recall:entity:father returned the same invalid candidateHandle on all 4 attempts.

**Detail.** For remote mode, a whole-operation retry replays the identical prompt, demonstrations, request packet, and temperature-0 sampling. When the failure is a semantic-protocol error (invalid handle) rather than transient transport noise, all retries are near-guaranteed to reproduce it, so 'initial + 3 retries' degenerates into paying 4x tokens to reach FailedProtocol. There is no in-context feedback on retry (no message telling the model which handles were valid — that repair path exists only for malformed tool calls, not for invalid final structured output). Combined with the schema gap above, one stubborn referent halts the whole corpus at C=4.

**Contradicting / weakening evidence.** Upstream providers are not strictly deterministic at temperature 0 (batching nondeterminism), so retries occasionally recover in practice; and the docs explicitly acknowledge the no-seed limitation, so this is a known, documented tradeoff rather than a hidden one.

### [MEDIUM] A deliberately non-authoritative draft stage (per-referent resolver) holds fatal veto over the chapter

- **Label:** Observed  
- **Category:** architectural-hypothesis

**Evidence.** extract.ts:2309-2313 comment: 'The per-referent resolver is a proposal stage.'; docs/pipeline.md stage 3: 'This is deliberately provisional. Local candidate routing... has no final identity authority.'; failure path: identity-resolution.ts resolveWithModel throw → extractChapter → ingest.ts:1130-1141 marks run failed and rethrows, so chapter 5 never reached the reviewer that owns the final partition.

**Detail.** The authority map says the complete chapter identity review owns the final partition and can reassign every resolver decision (including unresolved). Yet a protocol failure in the resolver — a stage whose output the reviewer would re-adjudicate anyway — stops the chapter before the authoritative reviewer ever runs. An architectural alternative consistent with the docs' own authority assignments: treat an exhausted resolver protocol failure for one referent as an 'unresolved' DRAFT (not semantic defer — the reviewer still makes the real decision with full context), since normalizedDecisions already demote several invalid-decision shapes to unresolved drafts (identity-resolution.ts:1148-1157 with reasonCodes selected_target_unavailable / decision_contract_invalid). This is in tension with development-principles.md 'Never fabricate defer from a failed protocol', so it is a deliberate-policy conflict, not an accidental bug.

**Contradicting / weakening evidence.** development-principles.md and docs/pipeline.md are explicit that exhausted protocol failure must stop the chapter and never convert to a semantic decision; the code faithfully implements the documented policy. The trusted-code demotions at identity-resolution.ts:1062,1137-1141 are for structurally-valid-but-unusable decisions, which the docs may regard as a different class than exhausted invalid output.

### [MEDIUM] Editorial projections are gated by a deterministic NL-heuristic battery plus a tool-free model verifier, in tension with declared non-features

- **Label:** Observed  
- **Category:** architectural-hypothesis

**Evidence.** snapshots.ts:2538-2586 (qualityFailure chain: NO_CITATIONS, SPARSE_CONTEXT_OMITTED, DIRECT_QUOTATION, EDITORIAL_META, EPISODIC_LEAD, WEAK_LEAD, DEFINITION_NOT_FIRST → SNAPSHOT_EDITORIAL_QUALITY_FAILED), :2443-2537 (tool-free editorialGroundingVerifier model pass over each summary sentence), :1774-1775 (SNAPSHOT_CURRENT_CLAIMS_MISSING), :3462-3493 (failure marks the snapshot run failed). docs/architecture.md 'Deliberate non-features': 'no natural-language parser with publication authority' and 'no second tool-free semantic validator'. Ground truth: ch2/ch3 failed with DEFINITION_NOT_FIRST, SPARSE_CONTEXT_OMITTED, SNAPSHOT_CURRENT_CLAIMS_MISSING.

**Detail.** Snapshots are published claim-kind artifacts (entitySnapshots rows with claimAdjudications, snapshots.ts:3369-3433), and their publication is vetoed by regex/heuristic prose analysis (hasWeakEditorialLead, hasDefinitionFirstEditorialLead, mentionsTopicName, etc.) and by a second tool-free structured model call judging sentence grounding. Both mechanisms exist in code and caused the observed ch2/ch3 failures. The defensible reading is that non-features are scoped to ledger truth (architecture.md frames snapshots as 'replaceable projections' whose failure 'cannot corrupt ledger truth', and R still advances past failures), but the non-feature list itself is unscoped, so the doc as written differs from the code as built. The practical consequence observed: entities silently lack article overviews while their pages fall back to raw facts.

**Contradicting / weakening evidence.** docs/pipeline.md explicitly documents 'editorial:<namespace>' model operations and the 'Snapshot diagnostics' sensitive boundary, and development-principles.md's non-layering rule is stated about 'already accepted claims', which the editorial gate does not overturn — so the tension is with the unscoped non-feature list, not with the ledger authority model.

### [MEDIUM] Identity work is 77% of input tokens by construction; full-corpus completion projects to roughly $570 and ~350 hours at current per-chapter cost

- **Label:** Inferred  
- **Category:** cost-risk

**Evidence.** Measured: entity_resolution 258 calls/3.30M input tokens (12.8k/call), identity_review 36 calls/1.72M (47.8k/call), ~1.63M input tokens and ~14.6 min per chapter over ch2-5. Code drivers: identity-resolution.ts:596-611 (each referent's request repacks a 2,000-char context, up to 8 prior cards with excerpts, plus demonstrations) and the multi-turn agent loops (identity review resends the full conversation — manifest pages, tool results, partition projections — every assistant turn; structuredAgentChat with 131,072-token contexts, pipeline.md 'Retry state').

**Detail.** At 4/1430 chapters published, linear extrapolation gives ~2.32B input tokens (~$465 at $0.20/M) plus ~88M output (~$105) and ~347 hours wall-clock for the remainder. This is a floor: later chapters are denser, the Historian's prior-corpus candidate space grows with C, and identity-review turn count grows with referent count, so the per-chapter cost is plausibly superlinear. The dominant lever is the two-pass identity design: every referent pays a full resolver call whose decision is then re-reviewed by the chapter-level reviewer; the resolver is 50% of identity input tokens for a draft the docs call non-authoritative.

**Contradicting / weakening evidence.** Content-addressed caches make warm re-runs nearly free (docs/pipeline.md token-accounting table: cache hits are uncounted), so iteration cost is much lower than first-pass cost; and $570 total may be acceptable for a 1430-chapter corpus — the risk is the ~2 weeks of serial wall-clock and the superlinear growth assumption, which is inferred, not measured.

### [LOW] Post-identity-review exact-duplicate entity merge exists despite pipeline.md's 'no downstream merge cleanup or second identity authority'

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** extract.ts:2836 (`mergeExactCurrentChapterEntities(accumulated)` runs AFTER the identity review splice at :2323-2341); extract.ts:1318-1376 (merges entities sharing blockId+normalized name+evidenceQuote and remaps refs); docs/pipeline.md stage 4 closing: 'There is therefore no downstream merge cleanup or second identity authority' vs stage 8: 'Final cleanup removes exact duplicate realizations...'.

**Detail.** The doc contradicts itself (stage 4 says no downstream merge cleanup; stage 8 documents exactly that), and the code's placement differs from stage order: exact-occurrence merge and resolved-self-edge filtering run BEFORE component review (extract.ts:2836-2857 vs review at :2862), while dedup and orphan-prune run after. The merge is keyed to one exact source occurrence (same block, name, and quote), so it is duplicate-emission cleanup in the normal case; but because it runs on the reviewer's already-frozen partition, in the edge case where the reviewer deliberately kept two same-occurrence referents as distinct objects, this trusted pass would silently re-join them — a second identity authority in exactly the sense the doc denies.

**Contradicting / weakening evidence.** Same-occurrence duplicates are normally collapsed pre-resolution inside filterIndependentEntityDiscoveries (extract.ts:1299-1302), and materializeChapterAssignments emits one entity per reviewed component, so the post-review merge should be a no-op on real data; no observed instance of it overriding a reviewer split was found in the ch2-5 run.

### [LOW] Remote-mode failure codes mix OLLAMA_ and AI_GATEWAY_ namespaces

- **Label:** Observed  
- **Category:** operational-risk

**Evidence.** packages/llm/src/index.ts:508-510 (gatewayErrorNamespace rewrites only the OLLAMA_ prefix of transport errors to AI_GATEWAY_), vs :281-290 and identity-resolution.ts:729-733 where shared-layer protocol codes (OLLAMA_STRUCTURED_SCHEMA_INVALID:*, OLLAMA_STRUCTURED_OUTPUT_BUDGET_EXHAUSTED, OLLAMA_AGENT_REQUIRED_WORK_STALLED) are hardcoded with the OLLAMA_ prefix regardless of transport. Ground truth confirmed ch5's Gateway-mode failure surfaced as OLLAMA_STRUCTURED_SCHEMA_INVALID:ENTITY_RESOLUTION_DECISION_INVALID.

**Detail.** Transport failures (network/request/response) get AI_GATEWAY_ codes while schema/agent-protocol failures keep OLLAMA_ codes, so a remote run's log interleaves both namespaces for the same provider. This refines the ground-truth claim ('prefixed OLLAMA_ regardless of transport' — true only for the validation layer, which dominated this run's failures). Cosmetic, but it complicates failure-code aggregation on /maintenance and any alerting keyed on prefix; neither pipeline.md nor development-principles.md documents the convention.

**Contradicting / weakening evidence.** The retryable-failure classifier (index.ts:281-290) and audit tooling match on exact code strings, not prefixes, so control flow is unaffected; only human/dashboard interpretation is.

### [INFO] Stage map and cursor advance points verified: C=N inside the publication transaction; R=N per-chapter after projection attempt, unblocked by snapshot failures

- **Label:** Observed  
- **Category:** preserve-and-reuse

**Evidence.** C: ingest.ts:944-958 — UPDATE books SET publishedThroughChapter=chapter WHERE publishedThroughChapter=chapter-1, throwing INGEST_PUBLICATION_BOUNDARY_RACE on mismatch, inside the same transaction as evidence/names/claims/search/adjudications. R: snapshots.ts:2684-2713 (guarded compare-and-set SNAPSHOT_READER_BOUNDARY_RACE) called at :2858-2861, :3038-3042, :3495-3500 regardless of snapshotsFailed; only reached with activateReaderBoundary:true, which only buildReaderEditorialBoundary (repair.ts:70-83, called from cli.ts `complete` at :351,:376) sets.

**Detail.** This matches docs/pipeline.md's restart-boundaries table and the comment at snapshots.ts:2708-2711 ('Validated claims are the reader boundary. Article snapshots are repairable projections'). Two consequences worth preserving in docs: (1) the plain `ingest` and `baseline` commands never advance R (baseline passes activateReaderBoundary:false, cli.ts:291-295), so R lags C unless `complete` runs; (2) cli.ts's 'private_ready_reader_blocked' state (:344-368, :381-384) is nearly unreachable because R advance is unconditional after the projection attempt — it only triggers if backfillPublishedSnapshots itself throws (e.g., SNAPSHOT_RUN_CREATE_FAILED) before advancing. Also verified: entity UUIDs are generated in publishChapter (ingest.ts:539) but only persisted inside the transaction, satisfying 'IDs allocated only during publication' in spirit.

**Contradicting / weakening evidence.** none found after looking

### [INFO] Declared non-features are genuinely absent: no book identity policy, no mutable preferred flag, no post-publication duplicate reconciler

- **Label:** Observed  
- **Category:** preserve-and-reuse

**Evidence.** packages/db/src/reader/policies.ts:59-61 (getReaderIdentityPolicies returns []), :105-125 (selectReaderDesignation ignores _bookSlug; pure latest-primary-name hierarchy), :170-177 (selectReaderIdentityPolicy returns null); repair.ts:12-68 (repairPublishedReaderArticles only rebuilds snapshot projections, never entities/claims); no duplicate-reconciler code found under packages/ingest/src (grep for merge/reconcile authority paths).

**Detail.** The authority-map rows 'Canonical heading | Pure chapter-gated hierarchy' and 'Article collapse | One resolved object' match code. The vestigial compatibility surface (readerIdentityPolicySchema, selectReaderPresentationDirective, the unused _bookSlug parameter) is dead API kept for caller migration per its own comments — worth an eventual cleanup but currently harmless. Confidence is also fixed to 1 by trusted code post-review (extract.ts:97-101, :778, :803, :830), matching pipeline.md's claim that the wire does not ask for publication confidence.

**Contradicting / weakening evidence.** none found after looking

### [INFO] Deterministic detectors verified to hold proposal-only authority, with one nuance: typed-designation candidates enter inventory as pre-made entity candidates

- **Label:** Observed  
- **Category:** preserve-and-reuse

**Evidence.** extract.ts:1811-1841 (inventoryTypedDesignationCandidates become entity candidates namespaced 'typed', merged into the entity phase output at :2162-2173); coverage.ts:226-274 (inventoryDeterministicMentions produce 'unresolved' scaffold rows only), :388-390 comment ('...authority to invent topics' is withheld); every typed/detected candidate still flows through resolveInventoryEntities (semantic) and reviewChapterAssignments (semantic) before publication; deterministic filters (filterDeterministicallySupported, extract.ts:1174-1260) reject only on non-unique candidateIds, missing exact evidence, or unknown refs — the trusted checks the docs assign to trusted code.

**Detail.** This confirms the authority map rows for detectors ('may create diagnostic signals or proposal work... never semantic publication or veto authority') and for trusted code ('validates only exact evidence, supplied IDs, provenance, ...'). The one place a deterministic pass removes semantically-reviewed content is filterResolvedSelfRelationships (extract.ts:1454-1466) and deduplicateValidatedClaims (post-review), both structural per docs stage 8. Evidence-repair (repairContiguousEvidenceQuotes / expandContiguousEvidenceQuote) modifies model quotes deterministically but only to the unique exact contiguous superstring, preserving losslessness.

**Contradicting / weakening evidence.** filterDeterministicallySupported does drop claims whose refs point at unresolved (dropped) referents — a cascade from a semantic 'unresolved' decision rather than an independent veto, but it means a resolver deferral silently discards dependent claim candidates before the component reviewer ever sees them, which is a mild authority-ordering wrinkle the docs describe only implicitly ('unresolved publishes nothing').


---

## Domain: identity

**Reconstruction:** The identity subsystem resolves each source-local referent with one model call (identity-resolution.ts) against a bounded candidate set of at most 8 prior-corpus cards (handles candidate:0..7, minted by Historian.findResolutionCandidates) plus accumulated current-chapter cards (current:N), then re-reviews the whole chapter's assignment partition with a stateful tool agent (identity-review.ts) before any claims or entity IDs exist; reader-facing identity merges happen only through source-confirmed identity edges union-found at the reader boundary, and the reader heading is always the latest visible primary name (db/reader/identity.ts, policies.ts). The chapter-5 hard failure is fully explained: the model answered {"decision":"existing","candidateHandle":"candidate:42"} for the mention 'Father', trusted validation resolutionDecisionSetIsValid (identity-resolution.ts:348-385, membership check :371-378) rejected the out-of-set handle via the throw at :729-733, the OLLAMA_STRUCTURED_SCHEMA_INVALID prefix made it retryable (llm/index.ts:283), and all 3 retries replayed a byte-identical request because the gateway transport never sends the seed (llm/index.ts:824-857) and no corrective feedback is injected — while the semantically correct target ('Imperial Army sergeant', candidate:0, Klein's dead father) sat in the shown set. It is a genuine liveness bug: the uncaught exhaustion aborts chapter 5 before publication, publishedThroughChapter stays 4, chapter 6 is gated on it (ingest.ts:1001-1002, historian.ts:227-231), and readerThroughChapter is DB-constrained <= publishedThroughChapter (schema/source.ts:69), so one hallucinated handle deterministically wedges all 1426 remaining chapters until code changes. The hard stop is documented policy (D-004/D-006/D-007), but the pipeline already contains an audited unresolved-deferral mechanism (with now-unreachable reason codes selected_candidate_invalid/decision_contract_invalid) that, combined with schema-enum constrained decoding and an in-context repair turn, would make this failure class either unrepresentable or recoverable without silently losing knowledge.

### [BLOCKER] Chapter 5 hard-fail: hallucinated 'candidate:42' rejected by trusted handle-membership validation, wedging the entire book pipeline

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** Validation: packages/ingest/src/pipeline/identity-resolution.ts:348-385 (resolutionDecisionSetIsValid; the 'existing' branch at :371-378 requires referent.candidateHandles.includes(decision.candidateHandle)); throw at :729-733 ('OLLAMA_STRUCTURED_SCHEMA_INVALID:ENTITY_RESOLUTION_DECISION_INVALID'). Valid handles were candidate:0..candidate:7 (historian.ts:392-399 builds `candidate:${index}`; limit hard-capped at 8 by identityCandidateArgumentsSchema historian.ts:120 and the call at identity-resolution.ts:811) plus current:N (identity-resolution.ts:834). Log .data/logs/ingest.log:3290-3303 shows 4 attempts all returning candidateHandle 'candidate:42' with zero tool calls (attempt 0 designationKind 'title', attempts 1-3 'provisional'), then 'entity_resolution_failed' and 'INGEST_CHAPTER_FAILED:OLLAMA_STRUCTURED_SCHEMA_INVALID:ENTITY_RESOLUTION_DECISION_INVALID'. Liveness chain: ingest.ts:944-959 advances publishedThroughChapter only on full-chapter publication; ingest.ts:1001-1002 (INGEST_RANGE_MUST_CONTINUE_PUBLISHED_BOUNDARY) and historian.ts:227-231 (HISTORIAN_PRIOR_BOUNDARY_UNAVAILABLE) block chapter 6 until 5 publishes; packages/db/src/schema/source.ts:69 constrains readerThroughChapter <= publishedThroughChapter and snapshots.ts:2683-2695 advances it only sequentially. DB audit: knowledge.historian_tool_invocations id 709a3746-d1b7-4365-84b2-4af89c526538 shows the 8 cards actually offered for mention 'Father'; candidate:0 was 'Imperial Army sergeant' (person, title, firstKnownChapter 3) — the semantically correct target for Klein's deceased father, matching the model's attempt-0 designationKind 'title'. The model got the identity right and the handle index wrong.

**Detail.** The failure is a protocol-transcription error, not a semantic one. resolveWithModel runs one call per referent; the wire schema lets candidateHandle be any string, trusted code then checks membership in the shown handle set inside the retry boundary, and the mismatch is thrown with a message prefixed 'OLLAMA_STRUCTURED_SCHEMA_INVALID:' which isRetryableModelFailure (packages/llm/src/index.ts:283) classifies as retryable — initial + 3 retries (modelOperationMaxRetries=3, llm/index.ts:148). After exhaustion the error propagates uncaught through resolveInventoryEntities and aborts the chapter before publication, so publishedThroughChapter stays 4, chapter 6 can never start, and the reader boundary R (DB-constrained <= C, sequential-only advance) is permanently capped at 4 for all 1430 chapters. Because cachedJsonArtifact caches only valid outputs (shouldCache: outputIsValid, identity-resolution.ts:626-627) and the model is effectively deterministic at temperature 0, every re-run reproduces the same failure until code, prompt, or model changes — a permanent wedge, not a transient one. So yes: this is a liveness bug where one un-transcribable referent halts the whole book.

**Contradicting / weakening evidence.** The hard stop is documented policy, not an accident: docs/decisions.md D-007 ('Exhaustion stops the chapter') and D-004/D-006 (a malformed response is failed_protocol, never silently demoted to defer, because dropping one record makes the chapter appear semantically complete when it is not). The policy is defensible; what is broken is the retry mechanism the policy relies on (see the seed and feedback findings), which turns 'retry then stop' into 'always stop' for this failure class.

### [HIGH] Retry diversity is fictional on the gateway transport: seed is never sent, so all 4 attempts are byte-identical requests

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** packages/llm/src/index.ts:824-857 (gatewayChatRequest body: model, messages, tools, response_format, temperature: 0, max_tokens, providerOptions, reasoning — no seed field) versus llm/index.ts:481-488 (ollamaChatRequest sends options.seed = input.seed ?? 42). The retry design comment at llm/index.ts:1264-1268 ('each whole-operation retry gets a distinct deterministic path') and identity-resolution.ts:723 (seed: 42 + retryIndex) both assume seed reaches the provider. docs/decisions.md D-007: 'Each whole retry ... uses a distinct deterministic seed.' Log lines 3290-3302: retries 1-3 returned the identical bad handle.

**Detail.** For the current production provider (openai/gpt-5.6-luna via Vercel AI Gateway), the seed computed as 42+retryIndex is silently dropped, so every retry replays exactly the same request at temperature 0. This nullifies the entire premise of D-007's retry budget for structured-output failures: the ~3 extra entity_resolution calls per failure (each ~19k input tokens here) are pure waste, and any deterministic model error becomes a guaranteed chapter hard-stop. Incidental note: the seed value 42 and the hallucinated handle 'candidate:42' is a striking coincidence, but the seed is transmitted as an API option on the ollama path only and never appears in prompt text, and retries with (intended) seeds 43-45 still produced 'candidate:42', so seed-echo is not the cause; the '42' is best explained as a training-prior number (label for that sub-claim: Hypothesized).

**Contradicting / weakening evidence.** Attempt 0 returned designationKind 'title' while attempts 1-3 returned 'provisional', so the provider is not perfectly deterministic — retries were not literally guaranteed to fail, they were just overwhelmingly likely to. Also seed omission may be deliberate since OpenAI-compatible gateways treat seed as best-effort; no comment in the code says so.

### [HIGH] candidateHandle is a free string in the wire schema; constrained decoding with a per-referent handle enum would have made 'candidate:42' unrepresentable

- **Label:** Proposed  
- **Category:** architectural-hypothesis

**Evidence.** entityResolutionWireDecisionSchema at identity-resolution.ts:48-52 (candidateHandle: z.string().min(1).nullable()); the same z.toJSONSchema(outputSchema) is sent to the gateway as response_format json_schema at llm/index.ts:830-840, which the provider enforces via constrained decoding. The valid handle set is fully known before the call (protocolReferents, identity-resolution.ts:565-574). DB invocation 709a3746 shows the correct target ('Imperial Army sergeant', candidate:0) was in the shown set and the model's semantic intent (existing + title) matched it.

**Detail.** The system already builds the exact candidateHandles list per referent to validate the answer after the fact; supplying that list as an enum (candidateHandle: z.enum([...handles]).nullable(), or a discriminated union per decision type also encoding the existing/new nullability rules) in the response_format would move the trusted invariant from post-hoc rejection into the decoder, where the provider cannot emit an out-of-set handle at all. This converts the observed blocker from a retry-then-die problem into an impossibility, at zero extra tokens. It also honors D-005's division ('Trusted code decides ... supplied handle membership') — membership would be enforced structurally rather than by failing the chapter. The identity_review final schema (finalAssignmentDecisionSchema, identity-review.ts:31-55, and the parallel throw at identity-review.ts:2219-2221) has the same free-string targetHandle exposure.

**Contradicting / weakening evidence.** Schema-per-referent breaks response-schema caching uniformity and enum support in provider json_schema implementations varies; also the ollama transport's format enforcement may be weaker, so the post-hoc validator must stay regardless (defense in depth, not replacement). No evidence the team tried and rejected this.

### [HIGH] Semantic validation failures retry blind: no repair turn tells the model the handle was invalid or lists valid handles

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** The outputIsValid check and throw live outside the model conversation, inside the retry callback (identity-resolution.ts:729-733); retryTransientModelOperation (llm/index.ts:294-325) just re-invokes the operation, rebuilding the identical message list (identity-resolution.ts:637-657). Contrast: invalid tool arguments get one in-context repair with the Zod issues fed back (llm/index.ts:1630-1651), and structured parse failures inside structuredChatAttempt get a repair turn (llm/index.ts:1297-1301). Log 3290-3302: four attempts, model never told why the previous answer was rejected.

**Detail.** The codebase already has two working in-context repair patterns, but the one validation that hard-stopped the run — ENTITY_RESOLUTION_DECISION_INVALID — is the only one that gives the model zero information between attempts. Appending one user turn such as 'candidate:42 is not a supplied handle; the handles shown for this referent are candidate:0..candidate:7 and current:0..current:N; return a corrected decision' before the retry would very likely have recovered this case (the model's semantic choice was correct), and is strictly cheaper than a full blind retry because it can reuse the same conversation. Same gap applies to IDENTITY_REVIEW_ASSIGNMENTS_INVALID (identity-review.ts:2219-2221), though that path does have finalReadiness feedback for coverage issues.

**Contradicting / weakening evidence.** D-004 wants strict wire contracts and treats malformed records as protocol failures to be 'repaired/retried'; a repair turn is consistent with that policy, so the contradiction is only that the current blind-retry behavior might have been chosen to keep the trusted validator fully outside the model loop for auditability. None found in code comments.

> **Adversarial verdict — CONFIRMED** (→ Observed / high).  
> **Reason.** Every cited mechanism is real. The outputIsValid check throws AFTER structuredAgentChat returns, i.e. outside the model conversation but inside the retry callback (identity-resolution.ts:729-733); retryTransientModelOperation (llm/index.ts:294-325) merely re-invokes the callback, which rebuilds the identical system+demonstrations+request message list (identity-resolution.ts:638-657) — the only per-retry variation is seed: 42 + retryIndex (identity-resolution.ts:722). Both contrast patterns exist exactly as claimed: Zod tool-argument failures get one in-context repair with issues fed back (llm/index.ts:1630-1651), and structured-parse failures get an in-history repair turn (llm/index.ts:1297-1301). The log confirms the hard failure: .data/logs/ingest.log lines 3290-3303 show four attempts (retryIndex 0-3) for referent c2:entity:recall:entity:father, each a single assistant turn returning candidateHandle "candidate:42" with empty toolCalls, then entity_resolution_failed — the model was never told why it was rejected. The same post-hoc-throw pattern exists at identity-review.ts:2219-2221. Caveats that do not overturn the finding: (1) blind seed-varied retries DID recover three other occurrences of the identical failure code in this run (ingest.log:2020-2021 ch4, 3178-3179 and 3186-3187 ch5, each recovered after one retry), so blind retry is not always futile — but the one unrecovered case hard-stopped chapter 5 publication, justifying high severity; (2) the DETAIL's assertions that "the model's semantic choice was correct" and that a repair turn "would very likely have recovered this case" are Hypothesized, not Observed — candidate:42 was not in the supplied handle set at all (and its recurrence across different referents in ch4 and ch5, matching the seed value 42, suggests fixation rather than a correct semantic pick). The core defect claim stands as Observed.  
> **Independent check.** Read identity-resolution.ts:576-774 (outputIsValid def at 590-595 via resolutionDecisionSetIsValid; throw at 729-733; message rebuild 638-657; seed 42+retryIndex at 722); llm/index.ts:272-325 (isRetryableModelFailure includes OLLAMA_STRUCTURED_SCHEMA_INVALID: prefix at 283; retryTransientModelOperation loop passes only retryIndex), 1283-1304 (parse-failure repair turn pushed into history), 1616-1651 (one-shot Zod-issue repair result fed back as tool output); identity-review.ts:2208-2239 (post-conversation throw of IDENTITY_REVIEW_ASSIGNMENTS_INVALID). Log: grep of .data/logs/ingest.log — lines 3290-3303 (four candidate:42 attempts then entity_resolution_failed), plus counter-evidence at lines 2020-2021, 3178-3179, 3186-3187 (same failure code recovered by blind retry). Noted but did not open: v2-plan/README.md also matches "candidate:42" (directory excluded by instructions).

### [MEDIUM] A failed resolution pass loses the audit rows of its already-successful referents: recordResolutionDecisions runs only after every referent in the pass resolves

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** identity-resolution.ts:1160 (await input.historian.recordResolutionDecisions(auditInputs) — a single batch after the per-referent loop). Audit command: `pnpm audit:resolutions` shows chapter 5 runState failed with 56 referents; SQL over knowledge.entity_resolution_decisions for current_chapter=5 grouped by component prefix returns only c0=22 and c1=34 — component c2 (the 'father' pass) has zero rows even though the log (ingest.log:3270-3289) shows ~10 successful entity_resolution calls in that pass before the failure at 02:59:46-03:00:09.

**Detail.** The typed audit trail (entity_resolution_decisions) is the primary forensic surface for identity quality, and it silently omits the exact pass where the failure happened — the pass an operator most needs to inspect. The successful siblings' model outputs are preserved in the on-disk resolution cache, but their decision rows, reason codes, and candidate-set hashes never reach the database. Writing audit rows incrementally per referent (or in a finally block for the resolved prefix) would make hard failures diagnosable from the DB alone.

**Contradicting / weakening evidence.** The candidate-set tool invocations themselves ARE persisted (historian_tool_invocations rows exist for the father search), so partial forensics remain possible, and the failure log line carries the agentTrace. The batch write may be deliberate to keep decision rows transactional with a completed pass.

### [MEDIUM] Dead defer path: reason codes 'selected_candidate_invalid' and 'decision_contract_invalid' are unreachable because validation now pre-rejects, evidence of a demote-to-unresolved design superseded by hard-fail

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** identity-resolution.ts:1137-1142 sets reasonCode 'decision_contract_invalid' / 'selected_candidate_invalid' and falls through to the unresolved-demotion block at :1145-1157 — but every decision reaching this loop already passed resolutionDecisionSetIsValid inside resolveWithModel (:729), which guarantees the handle is in referent.cards (= priorCandidates ∪ currentCandidates), so the 'invalid selection' branches cannot trigger from a model decision. packages/db/src/domain.ts:198-206 still declares both values in entityResolutionReasonValues; `pnpm audit:resolutions` reports invalidSelections: 0 on every chapter.

**Detail.** The pipeline demonstrably contains a complete, safe deferral mechanism for exactly this failure shape: mark the referent unresolved, keep it as private repair work, audit it with a machine-readable reason, and let the chapter-wide identity review (which sees all referents plus prior candidates again) re-attempt the join. The audit vocabulary and the demotion code both survive, but the hard-throw at :729-733 was placed upstream of them, so the only reachable outcome for an out-of-set handle is chapter death. This is the concrete hook for a policy answer to 'hard-stop vs defer': after exhausting (fixed, feedback-carrying) retries, demoting to unresolved with reasonCode 'selected_candidate_invalid' plus a loud audit row would preserve liveness at the cost of dropping that referent's chapter-5 claims — a bounded, visible loss, versus today's unbounded loss of chapters 5-1430. Adopting it requires amending D-007, since D-004 forbids silent record-dropping; the key word is 'silent' — an audited, operator-surfaced deferral with a maintenance queue is arguably compliant.

**Contradicting / weakening evidence.** docs/decisions.md D-006 states flatly that a malformed response is 'failed_protocol, not defer', which reads as an explicit rejection of exactly this fallback; the dead code may be intentional belt-and-suspenders rather than leftover design. Also 'selected_target_unavailable' (:1062, :1137-1139) IS reachable (dropped ref / receipt failure), so the enum is not wholly vestigial.

### [MEDIUM] search_prior_entities accepts a kind hint but never uses it; 7 of 8 candidate cards for the person-mention 'Father' were items, lamps, and rituals

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** historian.ts:116-121 (identityCandidateArgumentsSchema declares kind: optional) and identity-resolution.ts:803-807 passes kind: entity.kind — but in execute() 'search_prior_entities' (historian.ts:632-824) the parsed input.kind is never referenced: the semantic query embeds mention+context only (:634-637), the lexical query filters on normalized name tokens only (:693-721), and ranking (:814-823) is exactMatch > lexicalMatch > semanticDistance > firstKnownChapter. DB invocation 709a3746: candidates for 'Father' were Imperial Army sergeant (person), cracked dressing mirror, silver vine-leaf pocket watch, Klein's sister, shimmering brass revolver, deity title, luck enhancement ritual, wall lamp.

**Detail.** The candidate budget is hard-capped at 8 (schema max at historian.ts:120), and for the failing referent most of that budget went to obviously non-person objects, leaving the model a noisy set. Here the correct person still ranked first, so it did not cause the failure, but as the corpus grows past a few chapters an 8-card cap with kind-blind retrieval will start excluding correct same-kind targets — and a missed prior candidate at resolution time becomes a permanent duplicate, because D-003 provides no routine post-publication reconciler. Using kind as a soft ranking boost (not a hard filter, to preserve cross-kind identity reveals like persona/embodiment merges) would spend the 8 cards far better.

**Contradicting / weakening evidence.** A comment at identity-resolution.ts:290-295 argues trusted code must not hide candidates on lexical grounds because identity aliases can be lexically unrelated — the same spirit could justify kind-blind retrieval (kinds can be mislabeled, e.g. the revolver card shows kind 'unknown'). And the correct candidate did surface at rank 0 in the observed case.

### [MEDIUM] Identity work is ~77% of run input tokens; measured rates extrapolate to roughly $470 input-side and ~2 weeks wall-clock for the full 1430-chapter book

- **Label:** Inferred  
- **Category:** cost-risk

**Evidence.** Log tail model_usage_run (ingest.log:3304): 1356 calls, 6,526,261 input tokens; entity_resolution 258 calls / 3,296,046 input; identity_review per ground truth 36 calls / 1.72M input. Per-referent calls resend the full system prompt + demonstrations + bounded context each time and grow with the current-chapter registry (log 3270-3289: 17,035 → 19,527 input tokens across consecutive referents in one pass). Sequential per-referent await loop at identity-resolution.ts:897-908; sequential chapter loop at ingest.ts:1009. Measured ~1.63M input tokens and ~14.6 min per chapter (ground truth over ch2-5).

**Detail.** 1430 chapters x ~1.63M input tokens ≈ 2.33B input tokens ≈ $466 at $0.20/M input (plus output), and 1430 x 14.6 min ≈ 348 hours of strictly sequential wall-clock — chapters cannot parallelize (publication boundary is sequential by design), and within a chapter the per-referent resolution loop is also fully serial even though each referent's model call is independent given the accumulated earlierCandidates ordering constraint. Chapter size and referent counts (35→73 across ch1-4 per pnpm audit:resolutions) are trending up, so this is a floor. The dominant lever is per-referent request overhead: the fixed system prompt + demonstrations (~12.8k tokens/call average) are resent 50-70x per chapter; prompt caching (if the gateway supports it), batching referents that share a candidate context, or trimming demonstrations would cut the bill multiplicatively.

**Contradicting / weakening evidence.** Absolute cost is small in dollars (~$470 for the whole book is cheap for 2.3B tokens); the real constraint is the ~2-week serial latency plus the fact that any single hard-fail (previous findings) restarts the clock at the wedge point. Also early chapters may not be representative of steady-state referent density.

### [LOW] Misleading failure-code prefixes: semantic and gateway-era failures still report as OLLAMA_*

- **Label:** Observed  
- **Category:** operational-risk

**Evidence.** gatewayErrorNamespace (llm/index.ts:508-510) maps transport errors to AI_GATEWAY_*, but structured-output failures are minted with a hardcoded OLLAMA_ prefix regardless of transport: parseStructuredContent llm/index.ts:1119-1123, identity-resolution.ts:731, identity-review.ts:2220. isRetryableModelFailure (llm/index.ts:272-292) matches on these prefixes, so the naming is load-bearing for retry classification.

**Detail.** Operators triaging the chapter-5 outage see OLLAMA_STRUCTURED_SCHEMA_INVALID against a Vercel-gateway/OpenAI run (confirms the measured ground truth). Worse, the prefix conflates three distinct classes under one retryable pattern: provider JSON-schema noncompliance, local Zod parse drift, and trusted semantic validation (handle membership) — the last of which is not transient and arguably should not share the transient retry budget. Renaming the semantic class (e.g. SEMANTIC_DECISION_INVALID) with its own bounded, feedback-carrying retry policy would make logs truthful and let D-007 treat the classes differently.

**Contradicting / weakening evidence.** The prefix scheme is consistent and grep-able, and the deliberate reuse at identity-resolution.ts:729-733 is commented as placing validation 'inside the retry boundary' — i.e., the misnomer is a conscious trick to opt into retries, not an oversight.

### [INFO] Vague-description-to-name, alias, and chronology handling is a coherent, well-tested design worth preserving through any refactor

- **Label:** Observed  
- **Category:** preserve-and-reuse

**Evidence.** Reader heading policy: packages/db/src/reader/policies.ts:94-125 (selectReaderDesignation — latest source-attested primary 'name' wins; alias/title/translation/provisional stay searchable but never displace a primary name). Spoiler-safe cross-chapter merges: packages/db/src/reader/identity.ts:248-257 (only epistemicStatus 'confirmed' identity edges union entities; claimed/rumored/deduced identities stay graph relationships) with union-find at :265-298. Same-chapter healing in both directions: identity-review.ts:417-452 (finalDecisionSetIsValid enforces acyclic chains where an earlier vague referent can point forward to a later proper name) and materializeChapterAssignments (:647-940) which resolves roots before emission so source order cannot break a description→name chain. Tests: identity-review.test.ts:1367 ('preserves a same-text upgrade from provisional heading to proper name'), :1421 ('can reverse a false initial join before Benson claims are authored'), :1605 ('uses a later name's prior candidate to heal an earlier vague referent'), :1499 ('preserves a prior heading's designation kind in latest-name selection'); identity-resolution.test.ts:325-335 asserts out-of-set handle 'candidate:9' is invalid (the ch5 rejection is intended, tested behavior). Synthetic aliases on merges: identity-resolution.ts:1039-1047, 1110-1117; dedupe by normalized text identity-resolution.ts:1169-1181.

**Detail.** The semantic architecture for the hard identity problems — vague referents later gaining names, shortened/alternate names as searchable aliases, titles/personas as designations of one continuing object, delayed cross-chapter identity reveals gated on confirmed source evidence, and chronology-correct reader headings selected at the reader's boundary rather than frozen at first mention — is sound, explicitly reasoned (system prompts at identity-resolution.ts:183-247 and identity-review.ts:942-1005 encode the apposition/homonym/persona rules), and covered by targeted unit tests. The chapter-5 outage is a protocol/transport reliability failure wrapped around this core, not a flaw in the identity model itself. Any fix (schema enums, retry feedback, deferral policy) should be additive at the wire/retry boundary and leave the review-partition and heading-selection semantics intact.

**Contradicting / weakening evidence.** Unit fixtures are small and early-chapter shaped; passing them does not prove heading quality deep into a 1430-chapter book with heavy persona play (a later persona name the model classifies as 'name' rather than 'alias'/'title' would seize the reader heading via latest-primary-wins — that classification is model-owned per D-005 with no test guarding a title-vs-name flip on an established character).


---

## Domain: claims-connections-consistency

**Reconstruction:** Reader-facing edges come from exactly two evidence-bearing stores (knowledge.relationship_observations and knowledge.structured_observations with related_entity_id, both with NOT NULL evidence_span_id), unified by getVisibleReaderEdgeLedger (packages/db/src/reader/repository.ts:218-306) and canonicalized through a union-find identity index built only from published, confirmed identity-predicate relationships (reader/identity.ts:230-344). getEntityPage projects article-relative directional relationships/structured connections, src/lib/connections.ts groups them by canonical entity ID (not display title), and graph/[slug].astro renders focused and full-graph views from the same primitives. The chapter-4 audit shows the typed ledger and graph agree (57 typed edges, 0 missing, 53 after dedup), but a global "known identity reference" text-rewrite pass (readerIdentityReferenceReplacements) demonstrably corrupts published claim text on live pages.

### [HIGH] Global identity-reference rewrite corrupts claim text and merges unrelated names

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** Live probe via getEntityPage at chapter 4: Feysac Empire page renders "Roselle Gustav made the Feysac language Empire bow down to the Intis Republic."; Zhou Mingrui page renders "Zhou Mingrui wonders whether he is now Zhou Mingrui." (source row: "Zhou Mingrui wonders whether he is now Klein Moretti."), "lives in a Their apartment", "swallow the Rye bread", "carries His notes in his jacket pocket". Replacement map (readerIdentityReferenceReplacements, packages/db/src/reader/identity.ts:509-532) contains "Feysac"=>"Feysac language", "Mr."=>"Mr. Franky", "Consul"=>"Roselle Gustav", "revolver"=>"Shimmering brass revolver", "peas"=>"Peas". Applied unconditionally to summaries, key points, observations, relationships, structured details and chapter updates in repository.ts:1075-1148.

**Detail.** identity.ts:527 registers a replacement for EVERY eligible designation of EVERY entity whose displayName differs from the presented heading — not just multi-member identity components, and without consulting canonicalizeReaderReferences. Because the heading is readerTitleFallback-capitalized (identity.ts:33-37), even case-only differences register ("rye bread"=>"Rye bread"), and canonicalizeIdentityReferenceText's case-insensitive protection pass (identity.ts:49-55, 'giu' flags) then force-capitalizes mid-sentence occurrences. Secondary-name replacement (identity.ts:66-82) has no protection for longer names of OTHER entities that contain the key as a substring, so alias "Feysac" (of entity 'Feysac language') rewrites inside the distinct entity name "Feysac Empire" — a text-level homonym merge that invents a non-existent "Feysac language Empire". The introducesDesignation guard (identity.ts:75-79) omits phrasings like "is now"/"whether he is", so the transmigration claim's meaning is destroyed by rewriting "Klein Moretti" to "Zhou Mingrui". Registered landmines "Mr."=>"Mr. Franky" and "Consul"=>"Roselle Gustav" will rewrite any future "Mr. <other person>" or "the Consul" text corpus-wide.

**Contradicting / weakening evidence.** The rewrites never touch the typed edge ledger, graph edges, endpoint canonical IDs, or evidence quotes (quote column is passed through untouched), so navigation and citations stay correct; damage is confined to displayed prose. Some rewrites are semantically harmless ("his landlord"=>"Mr. Franky").

> **Adversarial verdict — CONFIRMED** (→ Observed / high).  
> **Reason.** Independently reproduced every cited corruption with a fresh read-only probe against the local DB at chapter 4. The replacement map (76 entries) contains the exact claimed landmines ("Feysac"=>"Feysac language", "Mr."=>"Mr. Franky", "Consul"=>"Roselle Gustav", "Klein Moretti"=>"Zhou Mingrui", "rye bread"=>"Rye bread", "peas"=>"Peas") plus additional ones not cited ("transmigration"=>"Transmigration", "Sauron"=>"Sauron family"). Rendered pages show verbatim: "Roselle Gustav made the Feysac language Empire bow down to the Intis Republic." (invented homonym-merged name), "Zhou Mingrui wonders whether he is now Zhou Mingrui." (stored row says "...Klein Moretti." — the book's core transmigration premise reduced to a tautology), "lives in a Their apartment", "carries His notes in his jacket pocket", "swallow the Rye bread". Code mechanism confirmed: identity.ts:527 registers a replacement for every designation whose displayName differs from the capitalized heading with no canonicalizeReaderReferences gate; case-insensitive 'giu' regexes (identity.ts:51-53,67-69) force mid-sentence capitalization; secondary-name pass has no protection against longer names of other entities containing the key ("Feysac" rewrites inside "Feysac Empire"); introducesDesignation guard (identity.ts:76) omits "is now"; repository.ts:1075-1148 applies the rewrite unconditionally to summary, keyPoints, observations, structuredDetails, structuredConnections, relationships, contextualMentions, and chapterUpdates. Mitigating (does not change verdict): corruption is render-time only — stored rows in knowledge.observations/entity_snapshots are intact, so a code fix requires no data repair; the "future Mr. <other person>" claim is a sound mechanical projection, not yet observed.  
> **Independent check.** Read packages/db/src/reader/identity.ts (lines 33-37, 43-84, 154, 509-532) and packages/db/src/reader/repository.ts (lines 1067-1150). Ran a scratchpad probe (node --import tsx) calling readerIdentityReferenceReplacements and getEntityPage at chapter 4 against postgresql://127.0.0.1:55322: dumped all 76 replacements and rendered pages for slugs feysac-empire-c8b3cf3e and zhou-mingrui-2d695be9, reproducing every quoted corruption verbatim. Cross-checked stored source text via psql: knowledge.observations reader_text = "Zhou Mingrui wonders whether he is now Klein Moretti." / "...swallow the rye bread...", knowledge.entity_snapshots summary = "The Feysac Empire was made to bow down...", knowledge.relationship_observations reader_text = "Klein lives in a two bedroom apartment..." / "Zhou Mingrui carries his notes in his jacket pocket." — all grammatical pre-rewrite, corrupted post-rewrite.

### [MEDIUM] Article Connections silently drop UNCONFIRMED identity edges that the graph page keeps

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** src/pages/entity/[slug].astro:71-76 filters articleRelationships with !isIdentityPredicate(predicate) regardless of epistemic status; src/lib/connections.ts:196-204 (and 113-116) skip identity edges only when status === "confirmed", with the comment "Uncertain identity must remain a visible typed connection"; src/pages/graph/[slug].astro:28-38 passes unfiltered entity.relationships.

**Detail.** For an is_same_as/same_identity_as relationship with status claimed/deduced/disputed (exactly the epistemic states that do NOT collapse identity components per reader/identity.ts:249-255), the graph page's map and Connection ledger will show the edge while the article's Connections section and linkedTopics omit it. This is a concrete article-vs-graph divergence and contradicts the stated design intent in connections.ts. The full graph (getReaderGraph) also keeps such edges, so the article is the odd one out.

**Contradicting / weakening evidence.** Latent today: psql count of published identity-predicate relationships ('is_identity_of','same_identity_as','is_same_as') is 0 rows, so no reader currently sees the divergence.

> **Adversarial verdict — CONFIRMED** (→ Observed / medium).  
> **Reason.** Every cited line checks out. The entity article page pre-filters ALL identity-predicate relationships before calling the shared connection compiler, while that compiler (used unfiltered by the graph page) deliberately keeps identity edges whose status is not "confirmed", and the identity index only collapses confirmed identities — so a claimed/deduced/disputed identity edge would appear on the graph page's map and Connection ledger (and in getReaderGraph) but be silently absent from the article's Connections section and linkedTopics. This contradicts the explicit design comments in connections.ts and graph/[slug].astro and the dedicated unit test "keeps uncertain identity as a visible connection". Weakening evidence: the current database contains zero identity-predicate relationship rows (33 relationships total, 4 chapters published), so no reader currently sees the divergence — it is a latent code-level inconsistency that will surface as soon as any uncertain identity claim publishes, which is highly likely given the identity-heavy domain (identity work is ~77% of pipeline input tokens). Medium severity stands as a design-intent contradiction with future user-visible effect but no data corruption and no current live instance.  
> **Independent check.** Re-read src/pages/entity/[slug].astro:71-76 (filters all isIdentityPredicate edges regardless of status, feeding articleConnections and linkedTopics); src/lib/connections.ts:112-116 and 199-204 (skip only status === "confirmed", comment "Uncertain identity must remain a visible typed connection"); src/pages/graph/[slug].astro:28-38 and 57-63 (unfiltered entity.relationships); packages/db/src/reader/identity.ts:31 (readerIdentityComponentStatusValues = ["confirmed"]) and ~249-252 (comment: claimed/rumored/deduced/disputed identity "remains a graph relationship"); packages/db/src/reader/repository.ts getEntityPage relationship query (~727-770, no predicate/status filter) and getReaderGraph (316-374, keeps non-collapsed identity edges); src/lib/connections.test.ts:295-306 (test asserting a deduced same_identity_as edge yields a visible connection). Data check: psql postgresql://127.0.0.1:55322 "select predicate, epistemic_status ... from knowledge.relationship_observations where predicate in ('is_identity_of','same_identity_as','is_same_as')" returned 0 rows (33 total relationships, none identity-predicate).

### [MEDIUM] Relationships path lacks the self-connection filter that structured connections have

- **Label:** Inferred  
- **Category:** observed-defect

**Evidence.** packages/db/src/reader/repository.ts:1006-1012 filters structuredConnections where relatedTopic.entityId === stableDisplayTopic.entityId, but the parallel relationships projection (repository.ts:941-996) has no such check; src/pages/graph/[slug].astro:34-38 re-filters self-connections but src/pages/entity/[slug].astro:77-79 does not.

**Detail.** A published non-identity relationship between two members of one confirmed identity component (or a legal self-loop under the schema's 'same_as'/'self_reference' carve-out, knowledge.ts:888) yields a ReaderRelationship whose relatedTopic canonicalizes to the article's own topic. The article page's Connections section would then list the entity as connected to itself (with direction hardcoded 'outgoing' since subject∈identityEntityIds), while the graph page and full graph suppress it — an invented self-edge on one surface and an article/graph divergence. The asymmetry with the structured-connection filter three lines below strongly suggests an omission rather than intent.

**Contradicting / weakening evidence.** Requires a multi-member identity component or a self-loop row; the DB currently has 0 identity-predicate relationships and 0 self-loops (psql: self_loops=0 of 33), so it cannot fire today.

### [MEDIUM] Search executes a full getEntityPage (plus corpus-wide replacement map) per candidate result

- **Label:** Inferred  
- **Category:** cost-risk

**Evidence.** packages/db/src/reader/repository.ts:1401-1427 (searchReaderKnowledge maps every fused candidate — up to min(limit*4,200) — through getEntityPage); getEntityPage runs ~12 queries plus readerIdentityReferenceReplacements (repository.ts:1076), which loads ALL eligible designations for the book and rebuilds the whole identity index per call (identity.ts:509-532, no caching).

**Detail.** A single search at limit 15 can execute ~60 entity-page builds, each of which re-loads every published entity name and every identity relationship in the book to rebuild the same replacement map. At the current 4-published-chapter corpus (80 topics) this is invisible, but the target is 1430 chapters; the per-request query count and the O(all names) replacement pass scale multiplicatively with corpus size and will dominate search and article latency. The replacement map is also rebuilt from scratch on every entity page view.

**Contradicting / weakening evidence.** No latency measurements exist yet at scale; the audit path caps are explicit (edgeLimit) and the design may intend later caching. At today's corpus the probe completed all six entity pages in a few seconds.

### [LOW] Link projection merges homonyms by display title, not entity ID

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** src/pages/entity/[slug].astro:80-103 keys linkedTopics by normalizeReaderTopicKey(topic.name) (Map last-write-wins across relationships, structured connections, contextual mentions, mentionedTopics) and selfNames filters by name; packages/db/src/reader/repository.ts:126-148 getMentionedReaderTopics dedups candidate names in a cross-entity 'seen' set keyed by lowercased name.

**Detail.** Two distinct entities sharing a display title collapse to a single link target (whichever source list wins the Map), and a genuine homonym of the article's own name is excluded from links entirely by the selfNames name-based filter. connections.ts:40-46 explicitly fixed this class of bug for connection grouping ('grouping by normalized text silently conflated true homonyms'), but the LinkedText/linkedTopics path still keys by title. Inline text linking inherently matches by name, so ambiguity is partly unavoidable, but the current tie-break is arbitrary ordering rather than any relevance rule.

**Contradicting / weakening evidence.** audit:db reports duplicateReaderTitles: 0 at chapter 4, so no reader-visible homonym exists yet; the presentation layer's canonical-heading selection makes duplicate titles less likely (though not impossible) at larger scale.

> **Adversarial verdict — CONFIRMED** (→ Observed / low).  
> **Reason.** Every cited mechanism holds on independent read. src/pages/entity/[slug].astro:80-103 keys the linkedTopics Map by normalizeReaderTopicKey(topic.name) with Map last-write-wins across four source lists (mentionedTopics, listed last, wins collisions), so two distinct entities sharing a display title collapse to one link target chosen by list order, not relevance. The selfNames filter ([slug].astro:64-70, 93-96) excludes by normalized name, so a genuine homonym of the article's own name is dropped even though it has a different entityId (the repository-level exclusion at repository.ts:129/150-158 is ID-based and would not drop it). getMentionedReaderTopics (repository.ts:126-148) dedups candidates in a cross-entity 'seen' set keyed by lowercased name, so a second same-named entity never surfaces. connections.ts:40-46 keys by topic.entityId with a comment explicitly naming this exact bug class as fixed for connection grouping, confirming the LinkedText path was left behind. Weakening factors, consistent with low severity: LinkedText inherently matches inline text by name (only one target per surface string is representable), and with only 4 published chapters no true homonym pair likely exists in current data — this is a latent code-level defect, and the collision winner is deterministic (earliest-known entity) even if not relevance-based.  
> **Independent check.** Read src/pages/entity/[slug].astro:56-116 (linkedTopics Map keyed by name at line 98, selfNames filter at 93-96, selfNames built from name+aliases at 64-70); src/components/LinkedText.astro:22-36 (topicsByName keyed by lowercased name, links by segment match); packages/db/src/reader/repository.ts:77-160 (seen set keyed by NFKC-lowercased name at 135-139 across entities, entityId-based exclusion only for the article's own entity at 129 and 150-158, ordering by name length desc / visibleFromChapter asc / id asc at 121-125); packages/db/src/reader/text.ts:16-22 (normalizeReaderTopicKey = NFKC + whitespace collapse + lowercase); src/lib/connections.ts:40-46 (visibleTopicKey returns topic.entityId with the quoted homonym-conflation comment).

### [LOW] Canonical article heading flips between designations chapter-to-chapter, amplifying rewrite churn

- **Label:** Observed  
- **Category:** architectural-hypothesis

**Evidence.** knowledge.entity_names for entity 2d695be9: primary 'name' rows Klein/Klein Moretti/Zhou Mingrui at ch1, Klein Moretti+Zhou Mingrui at ch2, Zhou Mingrui at ch3; policies.ts:84-125 (selectReaderDesignation picks the LATEST primary by chapter desc, then source order desc). Probe shows the protagonist page titled 'Zhou Mingrui' at chapter 4 with all claim text rewritten to that name.

**Detail.** Because the heading is 'most recently attested primary name', whichever name the latest chapter happened to re-attest wins, and the corpus-wide replacement map then rewrites every other designation into it. When a later chapter re-publishes a 'Klein Moretti' name row, the heading and all rewritten prose across many articles will flip wholesale. Combined with the rewrite defect above, heading instability multiplies visible churn (e.g., 'Klein's father' page is currently titled 'Imperial Army sergeant' because its only non-provisional row is a chapter-3 title).

**Contradicting / weakening evidence.** The selection itself is deterministic and chapter-gated, and for genuinely renamed entities (City of Tingen -> Tingen) latest-wins is the desired behavior; whether Zhou Mingrui vs Klein Moretti is 'wrong' is editorial, not mechanical.

### [INFO] Verified: exactly two evidence-bearing edge stores feed the ledger; connections group by canonical entity ID

- **Label:** Observed  
- **Category:** preserve-and-reuse

**Evidence.** packages/db/src/reader/repository.ts:224-281 (only relationshipObservations and structuredObservations with isNotNull(relatedEntityId)); packages/db/src/schema/knowledge.ts:845-847 and 907-909 (evidence_span_id NOT NULL on both); src/lib/connections.ts:40-46 (visibleTopicKey returns topic.entityId); repository.ts:346-357 canonicalizes both endpoints. Audit output: pnpm audit:db --chapter 4 --details => typedEdges 57, visibleTypedEdges 57, typedEdgesMissingFromGraph 0, graphEdges 53 (4 lost only to same source/target/predicate dedup), duplicateReaderTitles 0.

**Detail.** The claim under review holds. getVisibleReaderEdgeLedger is the single typed edge source shared by getReaderGraph and the audit inspector (packages/ingest/src/audit/database-inspector.ts:73-163), and generated prose never contributes edges. Article and focused-graph connection grouping key on canonical entity IDs, so true homonyms cannot conflate in the connection compiler; the graph/ledger/audit triangle is internally consistent at chapter 4. This shared-ledger + shared-identity-index design is worth preserving in any rework.

**Contradicting / weakening evidence.** The ledger rows themselves carry raw (non-canonical) endpoint IDs; every consumer must remember to canonicalize (getReaderGraph and the auditor both do). A future consumer that forgets would diverge.

### [INFO] Edge-ledger truncation boundary is nondeterministic and predicate self-loop carve-out uses stale spellings

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** repository.ts:246-250 and 276-280 order each store by (visible_from_chapter, sequence_in_chapter) with no id tie-break before .limit(edgeLimit+1), while the merged JS sort (repository.ts:296-301) adds an id tie-break; schema knowledge.ts:888 permits self-loops only for predicates 'same_as'/'self_reference', which are not in identityPredicateValues ('is_same_as','same_identity_as','is_identity_of', domain.ts:111-117).

**Detail.** Beyond 1500 visible edges, ties at the SQL limit boundary can admit different rows across runs, making graph truncation non-reproducible. Separately, sequence_in_chapter counters are per-store, so relationship vs structured edges interleave in arbitrary 'narrative' order. The 'same_as' spelling in the self-loop check constraint predates the current identity predicate list; a published 'same_as' self-loop would enter the ledger and article but never the graph.

**Contradicting / weakening evidence.** Current corpus has 57 edges (audit output), far below the 1500 cap, and zero self-loop rows; both issues are unreachable today.


---

## Domain: editorial-spoiler

**Reconstruction:** Editorial articles are projections compiled per entity at each chapter boundary: `backfillPublishedSnapshots` builds a chapter-scoped claim page, asks the LLM for a summary, verifies each sentence's grounding, applies deterministic style gates (DEFINITION_NOT_FIRST, SPARSE_CONTEXT_OMITTED, WEAK_LEAD, etc.), and on any failure falls back to a deterministic claim-concatenation article that must pass the same gates; if the fallback also fails, only that entity's snapshot is skipped and the reader boundary (R) still advances ("advanceReaderBoundaryAfterProjectionAttempt"). Reader gating is a single HMAC-signed cookie clamped server-side to `reader_through_chapter`, with every reader query (entity page, search, suggest, graph, images, sitemap) filtered by `visible_from_chapter <= scope.chapter` plus publication/adjudication state. Adversarial probing confirms the core boundary holds (future vs unknown slugs are byte-identical 404s after slug-echo normalization, search fails closed on future-only designations), but the unauthenticated `/api/maintenance/stream` endpoint tails the raw compiler log — which contains future-chapter designation slugs and raw model output — and the boundary audit that should guard all this is currently red with 40 false positives.

### [HIGH] Unauthenticated /api/maintenance/stream serves the raw compiler log, leaking future-chapter designations and model output

- **Label:** Observed  
- **Category:** security-risk

**Evidence.** src/pages/api/maintenance/stream.ts:101-217 (GET handler with no auth, reads .data/logs/ingest.log and streams every line as SSE); src/middleware.ts:47 exempts /api/* from all gating; audit of the live log: `grep referentId .data/logs/ingest.log` yields "c1:entity:recall:new:exalted-thearch-of-heaven-and-earth" and "c2:entity:recall:entity:father", and entity_resolution_attempt_failed lines carry agentTrace with raw model output content. astro.config.mjs uses the node standalone adapter, so this route ships in production builds.

**Detail.** The product promise is that nothing past reader boundary N is reachable, yet any HTTP client can GET /api/maintenance/stream (no cookie, no secret) and tail the ingestion worker's stdout+stderr. Referent IDs embed slugified designations of entities being extracted (for a run toward chapter 1430 these would be flagrant character/plot names), and failure agentTrace entries include verbatim model output. reportPrivateSnapshotFailure (packages/ingest/src/pipeline/snapshots.ts:204-228) deliberately writes 'private' failure traces to stderr — which ops.mjs:338-354 redirects into the same publicly streamed file (file mode 0600 protects it from other OS users, not from HTTP). robots.txt Disallow:/api/ hides it from crawlers but not from readers. Fix direction: gate the maintenance API behind a shared secret/localhost check, or exclude it from production builds.

**Contradicting / weakening evidence.** The middleware comment (src/middleware.ts:41-44) and the page title 'Local processing status' indicate this surface was designed for a local, single-operator deployment; on a host that runs only the web server (no .data/logs), the stream degrades to an empty status feed. No canonical doc states the site and compiler must be colocated. Currently only chapters 2-5 have been ingested, so today's log content is mild.

### [HIGH] Spoiler-boundary audit (pnpm audit:boundary) is red with 40 false positives — the regression gate for the product promise is currently blind

- **Label:** Observed  
- **Category:** operational-risk

**Evidence.** `pnpm audit:boundary -- --chapter 1` → BOUNDARY_AUDIT_FAILED with 40 failures, every one `futureStatus:404, unknownStatus:404`. packages/ingest/src/audit/boundary.ts:38,175,183 compares the full 404 body with JSON.stringify equality; live probe: /entity/grain-act-edb02226 vs /entity/unknown-zzz 404 bodies differ only in the echoed slug inside <link rel="canonical"> and og:url — after normalizing the slug string the bodies are byte-identical (verified with sed+diff: IDENTICAL_AFTER_SLUG_NORMALIZATION).

**Detail.** The audit's contract is 'a future route and an unknown route are indistinguishable'. The layout now reflects the requested URL into canonical/og:url meta tags, so the raw-body comparison can never pass, and the one automated check that would catch a real future-content leak on entity/graph surfaces always fails. A perpetually red gate is operationally equivalent to no gate: a genuine regression would be indistinguishable from the known false positive. The fix is to normalize the requested slug out of both bodies (or compare a shape that excludes self-referential URL echoes) before comparing. Note the underlying property itself still holds today — the failures are false positives, not leaks.

**Contradicting / weakening evidence.** The search-surface comparison inside the same audit (boundary.ts:191-224) uses a parsed shape rather than raw bodies and still passes; the echoed-slug diff is not itself a spoiler (the requester supplied the slug). It is possible this only broke with the uncommitted working-tree changes and passed at last commit — I could not check history (Phase 1 rule).

### [MEDIUM] Editorial quality gates block only the individual entity article, never the chapter or reader boundary — and the boundary advances past currently-failing articles

- **Label:** Observed  
- **Category:** architectural-hypothesis

**Evidence.** packages/ingest/src/pipeline/snapshots.ts:2704-2713 ('Validated claims are the reader boundary. Article snapshots are repairable projections') and 3495-3500 (advanceReaderBoundaryAfterProjectionAttempt runs after the per-entity loop even when snapshotsFailed > 0); per-entity failures are caught at 3462-3493 and only mark that ingestion_runs row failed. packages/ingest/src/cli.ts:351-384 ('complete') advances R chapter by chapter via buildReaderEditorialBoundary regardless of snapshot failures. Live: `pnpm audit:articles -- --chapter 4` → canonicalArticles:80, passingArticles:73 (4x MISSING_CHAPTER_UPDATE, 1x NO_EDITORIAL_SUMMARY, SUMMARY_WEAK_LEAD/MISSING_SUBJECT/NOT_DEFINITION_FIRST) while readerThroughChapter=4.

**Detail.** Answer to question 1: the gates are non-blocking at chapter granularity. When both the LLM article and the deterministic fallback fail a gate, that entity gets no snapshot; its page renders overviewStatus 'evidence_fallback' from chapter-gated claims (packages/db/src/reader/repository.ts:1085-1091), which is spoiler-safe, so failing open at the chapter level does not endanger the boundary. This is a defensible design for style gates — blocking 1430 chapters on DEFINITION_NOT_FIRST would stall the corpus. The gap is that the promised compensations are manual: the 'complete' flow never runs auditReaderArticles or repairPublishedReaderArticles, so 7/80 live articles currently fail the strict audit (including published summaries that drifted out of compliance as later claims made a definition available) and nothing will fix them unless an operator runs `pnpm ingest:repair-articles`. Non-blocking gates need an automatic repair/audit step in the boundary coordinator to be honest.

**Contradicting / weakening evidence.** docs/architecture.md:20 ranks 'missing or deferred knowledge is acceptable' above completeness, and repair.ts exists precisely for this; the drifted-summary failures (WEAK_LEAD etc.) are quality, not spoiler, defects.

### [MEDIUM] Deterministic editorial fallback can fail its own quality gate (DEFINITION_NOT_FIRST) leaving entities permanently articleless; gate checks all claims while the fallback builds from the planned subset

- **Label:** Inferred  
- **Category:** observed-defect

**Evidence.** Log line (public stream content): {"diagnosticCode":"SNAPSHOT_ARTICLE:SNAPSHOT_EDITORIAL_QUALITY_FAILED:DEFINITION_NOT_FIRST:DEFINITION_NOT_FIRST", chapter:2} — the doubled code means the LLM article failed the gate AND safeFallback's deterministic article failed the same gate (snapshots.ts:2409-2425, 2583-2586). buildDeterministicEditorialArticle restricts summary candidates to plannedSummaryClaimIds when provided (snapshots.ts:1746-1752), but deterministicEditorialFallbackFailure checks definition availability against ALL input.claims (snapshots.ts:1851-1858, hasDefinitionFirstEditorialLead over input.claims statements).

**Detail.** When the summary planner selects claim IDs that omit the one definition-shaped statement, the deterministic fallback cannot open with a definition, yet the gate sees that a definition exists somewhere in input.claims and rejects — deterministically, every retry and every `repair-articles --refresh` that reuses the same plan. The same shape applies to SPARSE_CONTEXT_OMITTED (required-context names computed from the whole input at 1703-1712 versus a subset-built summary) and to the hard throw SNAPSHOT_CURRENT_CLAIMS_MISSING at 1774-1776 when the planned subset yields no lead-eligible summary claim. Result: a structural, non-transient failure class where the safety net rejects its own output; those entities ship with evidence_fallback pages indefinitely (audit shows NO_EDITORIAL_SUMMARY + MISSING_CHAPTER_UPDATE at ch2/ch3). The fallback generator and its validator should be fed the same claim universe, or the fallback should be allowed to pull the defining claim even when the planner omitted it.

**Contradicting / weakening evidence.** I did not step through the exact ch2 failing entity's plan to prove the planner omitted a definition claim (the subset-mismatch mechanism is inferred from code paths; an alternative is that selectNonRepetitiveClaims reordered the definition claim out of first position). Repair with refresh re-runs the LLM path too, which may succeed nondeterministically.

### [MEDIUM] Editorial prose spoiler-safety at generation time rests on an LLM grounding verifier over a plot-knowledgeable base model

- **Label:** Hypothesized  
- **Category:** model-limitation

**Evidence.** packages/ingest/src/pipeline/snapshots.ts:2443-2536: the only semantic check on accepted LLM summaries is per-sentence 'supported' verdicts from editorialGroundingVerifier (same provider, openai/gpt-5.6-luna); the deterministic gates at 2538-2582 test style (lead shape, quotation, meta-prose), not future knowledge. The generator's inputs are strictly chapter-gated (claims from getEntityPage at the boundary scope, snapshots.ts:2943-3009), so any future fact must come from the model's own knowledge of the published novel Lord of the Mysteries.

**Detail.** Since LOTM's full plot is in the base model's training data, a summary sentence can be future-aware in framing ('the man who would become...', epithets introduced hundreds of chapters later) while still being judged 'supported' by a lenient verifier reading the cited claims — verifier and generator share the same model family and failure modes. The fallback path is deterministically safe (exact claim-text concatenation, deterministicEditorialFallbackFailure requires summary.text === expected at 1819-1821), so the exposure is confined to accepted LLM summaries. A cheap deterministic backstop would be to reject any summary token sequence matching a designation whose visible_from_chapter exceeds the boundary (the corpus already knows future names during backfill).

**Contradicting / weakening evidence.** No leaked prose found in the four published chapters' snapshots; the grounding verifier rejects unsupported sentences in practice (SNAPSHOT_EDITORIAL_GROUNDING_FAILED fallbacks occur); hasEditorialMetaProse blocks some future-aware phrasings ('readers learn that...').

### [LOW] Stale safety-model comment: src/lib/database.ts claims reader_through_chapter advances only after articles 'clear the strict audit'; it actually advances after a mere projection attempt

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** src/lib/database.ts:27-30 ('reader_through_chapter only advances once a chapter's article projections clear the strict audit') versus packages/ingest/src/pipeline/snapshots.ts:2704-2713 (advanceReaderBoundaryAfterProjectionAttempt: 'Article snapshots are repairable projections... The article audit and repair command still report and rebuild failed projections') and the live state (R=4 with 7 failing articles).

**Detail.** The comment describes an older, stricter contract. A maintainer reading the web-side comment would assume every visible article passed the audit and might build on that guarantee (e.g., trusting summaries for downstream features). One of the two contracts should be made true; today the code's weaker contract wins.

**Contradicting / weakening evidence.** The comment is arguably about claim-ledger validation (which does gate R) rather than article quality; but 'article projections clear the strict audit' reads unambiguously as the article audit.

### [LOW] Search's private-designation suppression uses broad bidirectional substring matching, creating a weak future-name existence oracle and false-empty results

- **Label:** Inferred  
- **Category:** observed-defect

**Evidence.** packages/db/src/reader/repository.ts:1257-1282: matchingDesignationRows matches entity_names with NO chapter filter using four patterns including `normalized_name like '%query%'`; readerSearchQueryIsPrivateDesignationOnly (1186-1194) returns [] when every match is future. Live probe: q=act, q=grain, q=sergeant return 0 results at a chapter-2 cookie and 3 results at chapter-4 (names 'Grain Act' ch4, 'Imperial Army sergeant' ch3).

**Detail.** The check fails closed — the safe direction — but it is over-broad: any query that is a substring of a future-only designation is suppressed entirely, even when chapter-visible full-text/semantic matches exist. A reader who sees the word in a visible article yet gets an empty search page can infer 'a future designation contains this word', and ordinary readers lose legitimate results for common words. Restricting the suppression to queries where FTS/semantic search would otherwise surface nothing, or to whole-word/prefix designation matches, would keep the fail-closed property without the oracle.

**Contradicting / weakening evidence.** I could not construct a confirmed false-suppression on this 4-chapter corpus (audit:search for 'act' at chapter 2 shows the underlying pipeline also returns 0, so the suppressed queries may have had no visible hits anyway); the boundary audit's search-surface check passes.

### [INFO] Reader boundary enforcement is consistent and fail-closed across every probed surface — preserve this pattern

- **Label:** Observed  
- **Category:** preserve-and-reuse

**Evidence.** Cookie: HMAC-SHA256 signed, tamper/absence resets to chapter 1 (src/lib/reader-state.ts:28-50); scope clamps to reader_through_chapter, not published_through_chapter (packages/db/src/reader/repository.ts:179-186 feeding scope.ts:22-25), so even a forged high chapter or /api/progress request (src/pages/api/progress.ts:17) cannot exceed the audited boundary. Every reader query filters publication_state='published' AND visible_from_chapter <= scope.chapter AND latest-adjudication-active (repository.ts throughout; topics.ts:58-67; identity.ts:213-214,246-259 — only 'confirmed' identity edges collapse components). Graph drops edges with any endpoint lacking a visible name (repository.ts:308-374). Images: listing and byte-serving both gated (repository.ts:1446-1520, src/pages/api/image/[id].ts:14-22). Suggest gated in-repo (repository.ts:414-425). Sitemap lists only the requester's own visible topics; a cookieless crawler gets the chapter-1 view (src/pages/sitemap.xml.ts:19-30); robots.txt disallows /api/ and /maintenance. Middleware forces 'private, no-store' + Vary: Cookie on all reader responses and excludes /api from immutable caching (src/middleware.ts:18-26,69-71). Live probe: future-slug vs unknown-slug entity 404s byte-identical after normalizing the echoed slug.

**Detail.** Answer to question 2's main clause: apart from the maintenance log stream (separate finding) and the two theoretical channels above, no path was found through editorial prose storage, search, suggestions, images, graph, sitemap, or robots that serves future-chapter content at boundary N. The single-scope-object pattern (one createReaderScope, every repository function taking it) is the reason auditing this was tractable; any new endpoint should be forced through the same repository layer.

**Contradicting / weakening evidence.** Naming hazard: ReaderScope.publishedThroughChapter actually carries reader_through_chapter when built by resolveReaderScope but published_through_chapter when built inside the ingest backfill (snapshots.ts:2943-2948) — currently safe (the backfill is pipeline-side and snapshots get visible_from_chapter stamps), but the overloaded field name invites a future caller to clamp against the wrong cursor.


---

## Domain: resumability-ops

**Reconstruction:** The compiler serializes all mutating commands behind a session-scoped Postgres advisory lock (compiler-lock.ts) with CAS-guarded C/R cursor advances inside atomic publication transactions, so crashes, kills, and even lock-session loss cannot corrupt or double-publish the corpus; PID files are honestly demoted to operator convenience. Resume discipline works as documented: the `complete` entrypoint finishes reader-boundary catch-up before ingesting new chapters, stale 'running' run rows are lazily marked failed on same-chapter restart, and the measured post-failure state (C=4, R=4, ch5 unpublished of 1430) matches the restart-boundary table. However, the reader boundary deliberately advances past failed article projections (7 of 80 articles behind R=4 currently fail audit with only a manual repair command), retries carry no corrective feedback so a hallucinated candidate handle deterministically exhausted the budget and halted the run, and the diagnostics surface (audit:*, ingest.log, /maintenance) measures protocol, structure, retries, and cost — the only semantic checks are chapter-2 fixture canaries and a disclaimed model probe, with the docs conceding the real quality gate is a manual reader pass. Operationally, ingest:status masks the terminal chapter-5 failure behind a later succeeded image run, and every restart truncates the sole file holding token accounting and failure agent traces.

### [HIGH] Single hallucinated candidate handle hard-stops the whole pipeline because whole-retries carry no corrective feedback

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** .data/logs/ingest.log lines 3290-3294: entity_resolution_attempt_failed for 'c2:entity:recall:entity:father' returns {"decision":"existing","candidateHandle":"candidate:42",...} with toolCalls:[] on retryIndex 0 and 1 (same handle every attempt); validator packages/ingest/src/pipeline/identity-resolution.ts:371-378 rejects any candidateHandle not in referent.candidateHandles; retry seed variation identity-resolution.ts:722 ('seed: 42 + retryIndex') is Ollama-only and docs/pipeline.md:358-360 admits 'Gateway exposes no seed'; failure propagates via ingest.ts:1130-1140 to fail the whole ingestChapterRange, leaving C=4 of 1430.

**Detail.** The retry state machine (docs/pipeline.md:336-364) resets all state on a whole retry and never tells the model why its final structured output was rejected — the one in-context repair applies only to malformed tool-call arguments, not to a schema-valid final payload that violates the candidate-membership invariant. Against a near-deterministic remote model, the same hallucinated out-of-set handle (candidate:42/37/39, when only up to 8 candidates are supplied) recurs across initial+3 attempts, exhausts the retry budget, and the fail-stop design halts the entire multi-chapter run at that referent. The diagnostic code ENTITY_RESOLUTION_DECISION_INVALID also collapses three distinct invariants (out-of-set handle, null designationKind on 'existing', wrong decision count) into one opaque string, so the operator cannot see which rule fired without replaying the validator mentally. At 1430 chapters and ~258 entity_resolution calls per 4 chapters, this failure mode makes long unattended runs statistically fragile.

**Contradicting / weakening evidence.** Fail-stop on unvalidated identity is deliberate per docs/development principles (chapter publishes completely or not at all), and invalid outputs are not cached (identity-resolution.ts:627-628 shouldCache: outputIsValid), so a manual restart re-rolls the referent and may succeed; retryIndex 0 vs 1 produced different designationKind values ('title' → 'provisional'), showing the model is not fully deterministic.

### [HIGH] No scalable semantic-quality signal: audits check protocol and structure; the semantic gate is a manual reader pass

- **Label:** Observed  
- **Category:** missing-product-feature

**Evidence.** docs/pipeline.md:458 'After a meaningful run, Hayden's visual reader pass is the semantic quality gate'; corpus canaries are hardcoded to chapter-2 fixtures (packages/ingest/src/audit/corpus-canaries.ts:13-21: 'Klein Moretti', 'Quintessential Divination...', regex /\bthread-bound\b/); article audit is deterministic structural lint (audit/articles.ts:57-74 codes SUMMARY_MISSING_SUBJECT, MISSING_CHAPTER_UPDATE, SUMMARY_WEAK_LEAD); docs/pipeline.md:455 disclaims audit:review as 'a diagnostic probe, never publication or completeness authority'.

**Detail.** The audit surface is well-typed and genuinely useful for protocol health: coverage counts missing work items, audit:db reports edge-store parity, audit:boundary checks spoiler non-interference, audit:resolutions/audit:review expose raw decisions and agent traces for manual inspection. But nothing automated judges whether published claims, identity joins, or article prose are semantically correct beyond the chapter-2 canary fixture, which cannot extend to chapters 6..1430 without hand-writing ground truth per chapter. The /maintenance page (src/lib/maintenance/telemetry.ts) aggregates only calls/tokens/retries/cost/phase. At the measured pace (~14.6 min and ~1.63M input tokens per chapter), a human reader pass per chapter times 1430 chapters is the actual quality bottleneck, and the docs' own Sensitive Boundaries table names the risk: 'Aggregate parity hides semantic errors' (pipeline.md:437).

**Contradicting / weakening evidence.** audit:resolutions --suspects --tools and audit:review do surface per-decision semantic evidence for spot-checking, and the DB persists entityResolutionDecisions and historianToolInvocations so semantic review is possible retroactively; corpus-canaries is real semantic ground truth for the chapters it covers.

> **Adversarial verdict — CONFIRMED** (→ Observed / high).  
> **Reason.** Every cited fact checks out on independent read: the docs explicitly name a manual human reader pass as the semantic quality gate, the only semantic ground-truth checks (corpus canaries) are hardwired to chapter-2 fixtures that cannot extend to chapters 3..1430 without hand-written per-chapter truth, the article audit is purely deterministic structural/lexical lint, and /maintenance telemetry tracks only cost/volume/retry metrics with no quality dimension. The one inaccuracy is minor and cuts against the finding only slightly: audit:review (chapter-review.ts) is not merely 'raw decisions and agent traces' — it is an automated LLM reviewer emitting typed findings (issueType/severity/confidence/recommendedAction) that would mechanically scale; however it is explicitly advisory (default recommendedAction 'manual_review', prompt forbids corpus mutation, docs deny it authority) and is an LLM judging LLM output with no ground truth, so it does not constitute a trusted scalable semantic-quality signal. High severity is justified: 4/1430 chapters published, and the measured run's semantic failures were caught only by structural codes — well-formed but semantically wrong output past chapter 2 would pass every automated check.  
> **Independent check.** Re-read docs/pipeline.md:437,454-459 (exact quotes verified: reader pass is 'the semantic quality gate'; semantic review 'never publication or completeness authority'; 'Aggregate parity hides semantic errors'). Read packages/ingest/src/audit/corpus-canaries.ts in full: all checks hardcoded to chapter-2 fixtures (lines 13-21 constants; 44-105 check IDs all 'chapter-2-*'; 127-134 skips when through<2); corpus-canaries.test.ts confirms. Read packages/ingest/src/audit/articles.ts in full: failure codes at 49-71, all checks at 258-405 are deterministic length/regex/lexical-similarity lint (subsumptionSimilarity>=0.18), no semantic judgment. Grepped src/lib/maintenance/telemetry.ts: buckets carry only calls/tokens/retries/estCostUsd/duration/retriesByCode (lines 22-26, 95, 244-296), no quality metric. Counter-check: packages/ingest/src/audit/chapter-review.ts is an automated LLM reviewer with typed findings schema (lines 40-99), but its prompt (line 497) says 'You do not publish, repair, or rewrite the corpus', default action is manual_review, and docs strip it of authority — advisory probe only.

### [MEDIUM] Reader cursor R advances past chapters whose article projections failed, leaving durable degraded reader pages with only a manual repair path

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** packages/ingest/src/pipeline/snapshots.ts:2704-2713 advanceReaderBoundaryAfterProjectionAttempt advances R unconditionally after the attempt ('Article snapshots are repairable projections'); snapshots.ts:3495-3500 calls it even when snapshotsFailed > 0; live check: readerThroughChapter=4 while `pnpm audit:articles -- --to 4` reports passingArticles=73 of canonicalArticles=80, and the failing entityIds (365a16cd…, 44747283…, 76c43535…) match the ch2/ch3 snapshot_failure_private lines in .data/logs/ingest.log (SNAPSHOT_EDITORIAL_QUALITY_FAILED:DEFINITION_NOT_FIRST, SPARSE_CONTEXT_OMITTED, SNAPSHOT_CURRENT_CLAIMS_MISSING).

**Detail.** The corpus ledger itself stays consistent (claims are the boundary), but the reader-visible surface is half-projected: 7 of 80 articles behind R=4 lack a valid editorial summary or chapter update, and nothing re-attempts them automatically — `complete` only builds snapshots for entities changed in the chapter being activated, and repair-articles is a manual per-chapter command that no scheduled path invokes. A side effect is that the 'private_ready_reader_blocked' state machinery in cli.ts:344-368/381-384 is effectively unreachable for editorial failures (R always advances unless the CAS at snapshots.ts:2699 races), so the docs' restart-boundary row 'C=N, R=N-1 … Finish projections before N+1' describes a state the editorial path no longer produces.

**Contradicting / weakening evidence.** This is explicitly documented design intent (code comment snapshots.ts:2707-2711: a missing overview 'degrades only that entry, whose page falls back to its chapter-safe facts'), the failures are per-entity not per-chapter, audit:articles + repair-articles exist as the recovery loop, and ops.mjs rebuild runs audit:articles --strict which would catch this on a full rebuild.

### [MEDIUM] ingest:status masks a terminal chapter failure behind the most recent unrelated run row

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** Live output of `pnpm ingest:status`: 'Worker: not running', latestRun = {chapter: 1394, stage: "image", state: "succeeded"} — while the run's actual outcome was a hard failure at chapter 5 (ingest.log entity_resolution_failed + INGEST_CHAPTER_FAILED path, C stuck at 4/1430). cli.ts:56-70 selects a single run row ordered by createdAt desc across all stages and chapters.

**Detail.** Because a later model-free image-backfill run (chapter 1394) succeeded after the chapter-5 text-ingestion failure, the only failure-state diagnostic the operator dashboardable command shows is 'succeeded'. Nothing in status surfaces the most recent *failed* run, the failing chapter, or its diagnosticCode; the operator must know to grep ingest.log (which the next ingest-start truncates) or query ingestion_runs by hand. The chapterRuns breakdown similarly groups only the latest run's chapter (1394), not the frontier chapter (5). For a system whose stated resume discipline is 'database cursors and run rows are durable truth' (docs/pipeline.md:422-423), the operator-facing view of that truth hides exactly the row that explains why publishedThroughChapter stopped advancing.

**Contradicting / weakening evidence.** The gap between publishedThroughChapter=4 and targetChapter=1430 is visible in the same output, hinting something stopped; and the durableRunning fallback in ops.mjs:387-399 does surface unfinished ('running') rows — just not finished failed ones.

> **Adversarial verdict — CONFIRMED** (→ Observed / medium).  
> **Reason.** Every element reproduced independently: the status query selects one run row across all stages/chapters ordered by createdAt desc, the live command returns the succeeded chapter-1394 image row, and the database contains the masked terminal failure row for chapter 5 (extract, failed, INGEST_CHAPTER_FAILED:OLLAMA_STRUCTURED_SCHEMA_INVALID:ENTITY_RESOLUTION_DECISION_INVALID) created before an ~800-row image backfill that now sorts first. ingest-start truncates ingest.log (open with "w"), so the only remaining failure trace is destroyed on the next start. Additionally, ops.mjs infers durable worker liveness from the same single unfiltered row. Mildly weakening: status does expose publishedThroughChapter=4 vs targetChapter=1430, so stalling is visible even if the cause is not, and the failed row remains durable in the DB — consistent with medium, not high, severity. The docs line citation is off by two lines (420-421, not 422-423), which does not affect the finding.  
> **Independent check.** (1) Read packages/ingest/src/cli.ts:56-70 (single latestRun row, orderBy createdAt desc, no state/stage filter) and :71-87 (chapterRuns grouped only on latestRun.chapter). (2) Ran `pnpm ingest:status`: Worker not running; latestRun={chapter:1394, stage:"image", state:"succeeded", diagnosticCode:null}; publishedThroughChapter=4, targetChapter=1430. (3) Read-only SQL on knowledge.ingestion_runs: failed row chapter=5 stage=extract diagnostic_code=INGEST_CHAPTER_FAILED:OLLAMA_STRUCTURED_SCHEMA_INVALID:ENTITY_RESOLUTION_DECISION_INVALID created 02:55:33; ~succeeded image rows created 03:00:14.98-15.06 now sort first. (4) .data/logs/ingest.log tail: entity_resolution_failed + INGEST_CHAPTER_FAILED at 03:00:13.9; image rows inserted ~1s later by a separate `images` invocation (only caller of publishImportedImages is cli.ts:132). (5) scripts/ops.mjs:338 opens ingest.log with "w" (truncates on every ingest-start); ops.mjs:387-390 derives durableRunning from the same single latest row. (6) docs/pipeline.md:420-421 "database cursors and run rows are durable truth" (cited as 422-423, off by two lines, immaterial).

### [MEDIUM] ingest-start truncates ingest.log, destroying the only copy of token-usage accounting and failed-attempt agent traces

- **Label:** Observed  
- **Category:** cost-risk

**Evidence.** scripts/ops.mjs:338 `const logHandle = await open(ingestLog, "w", 0o600)` with the justifying comment at 335-337 ('Historical code is in Git and durable compiler decisions are in PostgreSQL'); scripts/model-usage.mjs:29-32 reads only .data/logs/ingest.log; per-call usage is emitted to stdout only (packages/ingest/src/pipeline/model-usage.ts:58-60 writeLine → process.stdout); failed-attempt agent traces likewise (identity-resolution.ts:736-748).

**Detail.** model_usage lines are documented as 'the record' of paid tokens (model-usage.ts:16-17), and the entity_resolution_attempt_failed agentTrace lines are the only forensic record of why chapter 5's referent exhausted retries — neither is persisted to PostgreSQL. The next `pnpm ingest:start` (or baseline-start) opens the log with the "w" flag and erases both, so the ~$1.60 / 6.5M-token accounting for this run and the evidence needed to diagnose the current blocker survive only until the next restart attempt. The /maintenance stream even has a 'reset' event codifying truncation as normal (src/pages/api/maintenance/stream.ts comment: 'the log was truncated (a new run started); discard state'). At full-corpus scale the cost ledger would be destroyed on every operator retry, making cumulative spend unmeasurable.

**Contradicting / weakening evidence.** Semantic decisions, tool invocations (entityResolutionDecisions, historianToolInvocations), run rows and diagnosticCodes ARE durable in PostgreSQL; the truncation rationale (stale worker output makes current failures harder to diagnose) is a real tradeoff and the docs describe the log as 'the latest run' by intent.

### [LOW] Concurrent ingest-start invocations race the PID file and can orphan a worker or corrupt the live log

- **Label:** Hypothesized  
- **Category:** operational-risk

**Evidence.** scripts/ops.mjs:322-356: readIngestPid check, then unconditional log truncation (line 338) and PID overwrite (line 356) with no file locking; ops.mjs:405-414 ingest-stop kills only the PID currently in the file.

**Detail.** Two near-simultaneous `pnpm ingest:start` runs both pass the liveness check, both truncate and hold independent write handles on ingest.log (interleaved writes at stale offsets corrupt telemetry lines), and the last writer wins ingest.pid. The database advisory lock guarantees one of the two compilers exits with COMPILER_WRITER_ALREADY_RUNNING, so the corpus is safe — but if the pid file records the loser, ingest-stop reports 'not running' while the winner keeps spending model tokens untracked, and a third start attempt would truncate the winner's log mid-run. Similarly, a worker started directly via `pnpm ingest` (bypassing ops.mjs) is invisible to the PID surface; only the durableRunning fallback in ingestStatus hints at it.

**Contradicting / weakening evidence.** Not observed in any log; requires an operator to double-invoke start within a ~seconds window on a single-operator local system, and the durable corpus is fully protected by the advisory lock + CAS cursors.

### [LOW] Stale 'running' run rows persist indefinitely after a kill until a same-chapter restart

- **Label:** Observed  
- **Category:** operational-risk

**Evidence.** packages/ingest/src/ingest.ts:1046-1059 and snapshots.ts:2732-2746 mark 'running' rows failed (INGEST_PREVIOUS_RUN_INTERRUPTED / SNAPSHOT_PREVIOUS_RUN_INTERRUPTED) only when a new run begins for that same chapter/stage; cli.ts has no SIGTERM handler, and ops.mjs:412 ingestStop sends SIGTERM to the process group with no drain.

**Detail.** A SIGTERM/SIGKILL mid-chapter leaves the ingestion_runs row in state 'running' with no finishedAt; if the operator never resumes that exact chapter (e.g., pivots to a rebuild, or the failure is upstream), the row stays 'running' forever and ingestStatus reports 'unknown (database reports unfinished work; PID unavailable)' (ops.mjs:395-399). The durable-truth model is respected — the row honestly encodes uncertainty and cursors are unaffected because C advances only in the publication transaction — but the lazily-repaired marker means 'mark stale run failed' in the restart-boundary table (docs/pipeline.md:415) happens at resume time, not at detection time, and the maintenance/status surfaces cannot distinguish 'killed 3 days ago' from 'racing right now'.

**Contradicting / weakening evidence.** The conservative 'unknown' wording in ingestStatus is deliberate (ops.mjs:392-394 comment: 'do not infer that an unavailable PID means stopped'), and any actual resume of the chapter self-heals the row.

### [INFO] Writer lock is crash-safe and overlap-proof: session-scoped advisory lock plus CAS-guarded cursors inside the publication transaction

- **Label:** Observed  
- **Category:** preserve-and-reuse

**Evidence.** packages/ingest/src/compiler-lock.ts:31-38 pg_try_advisory_lock on a dedicated reserved session, throwing COMPILER_WRITER_ALREADY_RUNNING; cli.ts:432-450 wraps every mutating command (import/images/snapshots/repair-articles/baseline/complete/ingest), with wait-mode for images; ingest.ts:944-958 advances C inside the publication transaction only where publishedThroughChapter = chapter-1 (INGEST_PUBLICATION_BOUNDARY_RACE); snapshots.ts:2686-2701 advances R with the same CAS (SNAPSHOT_READER_BOUNDARY_RACE); ingest.ts:1046-1059 marks stale 'running' rows INGEST_PREVIOUS_RUN_INTERRUPTED before a same-chapter restart.

**Detail.** There is no lock file to go stale: a killed or crashed compiler's Postgres session dies and the advisory lock frees automatically, so the PID file is correctly demoted to operator convenience (docs/pipeline.md:422-423). Even in the residual scenario where the dedicated lock session drops while work connections survive (DB restart), a second compiler that starts cannot corrupt the corpus: the compare-and-swap cursor advance inside the single publication transaction makes the losing writer's entire chapter roll back. C/R discipline is likewise sound — ranges must continue the published boundary (ingest.ts:1001-1003 INGEST_RANGE_MUST_CONTINUE_PUBLISHED_BOUNDARY), `pnpm ingest` maps to the `complete` command which finishes R catch-up before ingesting N+1 (cli.ts:344-368), and the measured post-failure state (C=4, R=4, ch5 unpublished) matches the restart-boundary table exactly. This design should be preserved through any refactor.

**Contradicting / weakening evidence.** compiler-lock.test.ts tests only the key-naming function, not concurrency; the two-books-colliding hashtextextended case and the lock-session-drop case are untested (both negligible/defended in practice).

### [INFO] audit:usage prints cost:null per operation despite a populated pricing table for the run's model

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** Live `pnpm audit:usage` output: every operations[] entry has "cost": null while config/model-pricing.json contains "openai/gpt-5.6-luna": {input: 0.2, output: 1.2}; scripts/model-usage.mjs operations mapping calls `cost(totals.inputTokens, totals.outputTokens)` with no model argument, and cost() returns null when model is undefined and no explicit --input-price/--output-price flags are set.

**Detail.** Per-operation totals are keyed by operation and could span models, so the script only prices the per-model rollup ('models' array) without flags. The practical effect is that the primary breakdown an operator reads — which stage is burning the money (entity_resolution 3.30M in / identity_review 1.72M in, ~77% of input tokens) — carries no dollar figure unless flags are supplied, even though this run was single-model and trivially priceable. A minor display gap, but it directly concerns the domain's cost-visibility question.

**Contradicting / weakening evidence.** The 'models' section of the same report does price per model from the table, and --input-price/--output-price with --chapters produce full projections; arguably pricing a mixed-model operation would be wrong, so omitting it is a defensible conservative choice.


---

## Domain: security-privacy-rights

**Reconstruction:** The web tier is an Astro node-standalone server (astro.config.mjs) fronted by a single middleware that HMAC-signs a chapter-boundary cookie (src/lib/reader-state.ts), sets CSP/no-store/noindex headers, and redirects visitors to /maintenance until the corpus is reader-ready. Public APIs are a reader-scoped typeahead (suggest), a chapter-set form (progress), a UUID-gated image proxy that serves EPUB-extracted assets from Supabase storage, and two unauthenticated maintenance endpoints that tail the local ingest log over SSE and fetch live gateway pricing. Ingestion sends prompts, source excerpts, conversation history, and tool results for a copyrighted novel (the Webnovel/CKTalon translation of Lord of the Mysteries, sourced per README from a fan archive) to Vercel AI Gateway and its upstream provider, and the site republishes derived articles, verbatim evidence quotes, and extracted images publicly next to a Ko-fi donation panel.

### [HIGH] Unauthenticated /api/maintenance/stream replays the entire ingest log to any visitor

- **Label:** Observed  
- **Category:** security-risk

**Evidence.** src/pages/api/maintenance/stream.ts:101 (GET with no auth check; backlog replay at poll(true) line 202); src/middleware.ts:45-56 (redirects all visitors to /maintenance pre-ready, whose script src/pages/maintenance.astro:377-386 auto-connects); log content: .data/logs/ingest.log contains stage:"snapshot_failure_private" lines with full stack traces exposing /Users/haydencarpenter/... paths, and "removedCandidateIds" lines containing entity-name slugs (e.g. c2:entity:recall:candidate:immortal-lord-heaven-earth) from chapters beyond the reader boundary

**Detail.** There is no authentication, IP restriction, or environment gate on /api/maintenance/stream or /api/maintenance/pricing, and the middleware exempts /api/* from the corpus-ready redirect. On a deployed instance that runs ingestion on the same host (the current single-machine model: log path is resolve(process.cwd(), ".data/logs/ingest.log")), any visitor gets: (1) the full raw run log including lines the pipeline itself labels "snapshot_failure_private" with stack traces and the operator's macOS username/paths; (2) entity names and candidate slugs from chapters far past the published boundary — a spoiler leak that directly contradicts the product's core spoiler-safety promise and the /maintenance page's own "Content-free diagnostics" claim (maintenance.astro:110); (3) worker PID and process liveness. Each connection also holds a 700ms poll loop and spawns `ps` per new PID (execFile with array args, so no injection), giving unauthenticated visitors a modest resource-exhaustion lever. /api/maintenance/pricing additionally reveals whether an AI_GATEWAY_API_KEY is configured ("source":"gateway+config") and lets visitors trigger server-side reads of .env.local plus authenticated outbound fetches (1h cache bounds abuse; the key itself is never returned).

**Contradicting / weakening evidence.** The page is titled "Local processing status" and robots.txt/X-Robots-Tag mark /maintenance and /api noindex+disallow, suggesting local-only intent; if the deployed host has no .data/logs/ingest.log the stream sends only status events with exists:false, so the leak requires deploying the same machine/state that runs ingestion. No code, however, restricts it to dev.

> **Adversarial verdict — CONFIRMED** (→ Observed / high).  
> **Reason.** Independently reproduced every load-bearing element: stream.ts GET (lines 101-218) has no auth/IP/env gate and replays the whole log from offset 0 via poll(true) at line 200; middleware.ts:47 exempts /api/* from the pre-ready redirect and line 55 sends all visitors to /maintenance, whose live.ts:418 auto-connects EventSource("/api/maintenance/stream"); ingest.log verifiably contains 4 snapshot_failure_private lines with stack traces exposing /Users/haydencarpenter paths (line 737), removedCandidateIds slug dumps (lines 543/1389/2501), and workerPid in status events; pricing.ts reads .env.local (lines 25-39), reveals key presence via source:"gateway+config" (line 125), never returns the key, 1h cache. Two corrections: (1) the cited spoiler example slug (immortal-lord-heaven-earth) is from chapter 2, which IS published — the actual beyond-boundary leak is chapter-5 slugs (e.g. c1:entity:recall:new:sky-lord-of-heaven-and-earth, c2:entity:recall:entity:father across 320 chapter-5 lines), i.e. boundary+1, not 'far past'; structurally every future run leaks the in-flight chapter pre-publication. (2) 'any visitor' is deployment-contingent: astro.config.mjs binds 127.0.0.1:4321, so internet exposure requires a reverse proxy — an inference supported by clear production intent (CSP, PROD cookie flags, SITE_URL, X-Robots-Tag) but not observed in-repo. Core code-level facts are Observed; severity high stands given the product's spoiler-safety premise and the /maintenance page's explicit 'Content-free diagnostics' claim (contradicted by raw-line replay).  
> **Independent check.** Read src/pages/api/maintenance/stream.ts (no auth in GET at :101; backlog replay poll(true) at :200; workerPid status :129-135; log path :23), src/middleware.ts (:47 /api/* exemption, :55 redirect, :98 connect-src 'self'), src/lib/maintenance/live.ts:418 (new EventSource("/api/maintenance/stream")), src/pages/maintenance.astro (~110 'Content-free diagnostics'; mountMaintenanceLive script), src/pages/api/maintenance/pricing.ts (:25-39 .env.local read, :83-86 authenticated gateway fetch, :125 source field), astro.config.mjs (output "server", node standalone, host 127.0.0.1:4321). Commands: grep on .data/logs/ingest.log — 4x snapshot_failure_private with /Users/haydencarpenter stack paths (lines 622, 737); removedCandidateIds at lines 543 (chapter 2 — the finding's cited example slug is from this PUBLISHED chapter), 1389 (ch3), 2501 (ch4); 320 lines with "chapter":5 including entity_resolution_attempt_failed with unpublished slugs sky-lord-of-heaven-and-earth and father; grep for auth/Authorization across maintenance API/lib found none.

### [HIGH] Public republication of images extracted from the copyrighted EPUB (rights risk flag — not legal advice)

- **Label:** Observed  
- **Category:** rights-risk

**Evidence.** packages/ingest/src/epub/importer.ts:49-61 uploads parsed.assets (EPUB image assets) to the book-assets bucket; src/pages/api/image/[id].ts:23-40 serves them publicly via service-role download; src/pages/images.astro:7 renders a gallery of up to 500 (getReaderImages(db, scope, { limit: 500 })); sitemap.xml.ts lists /images

**Detail.** Non-legal-advice risk flag: the site stores and re-serves, byte-for-byte, every image asset found inside the source EPUB — likely official or fan-made artwork of unclear provenance from a community-edited archive copy. Verbatim redistribution of whole images is the weakest position in any fair-use/fair-dealing analysis (no transformation of the asset itself), and a dedicated /images gallery page makes the site a substitute source for the artwork. For a publishable product this is the most direct takedown surface (DMCA to the host or to Supabase).

**Contradicting / weakening evidence.** Images are chapter-gated to the reader boundary and only 4 chapters are published today, so current live exposure is tiny; annotations/captions add some transformative framing. Neither reduces the copying itself.

### [HIGH] Corpus provenance: source EPUB obtained from an unauthorized fan archive of the official translation (rights risk flag — not legal advice)

- **Label:** Observed  
- **Category:** rights-risk

**Evidence.** README.md:42-47: "The current development corpus was sourced from the [LOTM-Reader Offline Archives](https://beyonders.pages.dev/download/), where it is listed as 'Webnovel Official,' translated by CKTalon, with community edits."; .env.example:26 BOOK_SOURCE=./source/Lord.of.the.Mysteries.-.Webnovel.Default.epub

**Detail.** Non-legal-advice risk flag: the English translation of Lord of the Mysteries is a licensed commercial work (Webnovel/Qidian; translator CKTalon). The repository openly documents that the working corpus is a copy redistributed by a third-party archive site, i.e., not an authorized copy, even though the same README says "Supply an EPUB you are authorized to use." Building a publishable product whose entire content is derived from an admittedly unauthorized copy undermines any good-faith/fair-use posture, and the admission is committed to a public GitHub repo linked from the live /support page (support.astro:48-53), making it trivially discoverable by the rightsholder.

**Contradicting / weakening evidence.** The novel text itself is not redistributed with the repository (README:37-38), and the raw chapters are never served to readers — only derived claims, quotes, and articles. The input-provenance admission remains.

### [MEDIUM] Published articles reproduce verbatim novel quotes at scale, monetized via Ko-fi (rights risk flag — not legal advice)

- **Label:** Observed  
- **Category:** rights-risk

**Evidence.** packages/db/src/reader/repository.ts:602,635,675,731 exposes observations.evidenceText as `quote` in reader queries; src/pages/entity/[slug].astro:220-232 renders claim.quote per claim; src/pages/support.astro:59-64 embeds the Ko-fi donation iframe and frames $400-800 model-run costs

**Detail.** Non-legal-advice risk flag: every published claim carries an evidenceQuote — a verbatim excerpt of the copyrighted translation — and these are systematically extracted for every entity across (eventually) 1430 chapters, then published on a site soliciting donations. Encyclopedic fan wikis derived from fiction are common and often tolerated, and short quotes with commentary are the classic fair-use pattern; but a systematic, machine-extracted quote database covering the whole work plus donation-based cost recovery (commerciality) is materially more exposed than a typical fan wiki. Aggregate quote volume across the full corpus is the key unknown; at 1430 chapters it could amount to a substantial fraction of the text.

**Contradicting / weakening evidence.** Quotes are per-claim snippets used as citations for AI-generated summary prose (genuinely transformative purpose); only 4 chapters are live; donations fund compute rather than profit. Fan wikis (e.g. Fandom LOTM wiki) operate similarly without documented enforcement — but they do not typically ship a pirated-source admission in a linked repo.

### [MEDIUM] Gateway data egress (prompts + source excerpts to Vercel and upstream provider) is disclosed only in developer docs; the training opt-out flag may be a silent no-op

- **Label:** Hypothesized  
- **Category:** privacy-risk

**Evidence.** docs/pipeline.md:304-310: "Gateway mode sends prompts, source excerpts, accumulated conversation history, and tool results to Vercel and that upstream provider. Every Gateway request opts out of prompt training... distinct from zero-data-retention, which remains a Vercel team policy"; packages/llm/src/index.ts:847-851 puts providerOptions.gateway.disallowPromptTraining into the raw OpenAI-compatible JSON body

**Detail.** Two parts. (1) Observed: the egress posture is honestly documented in docs/pipeline.md, but nowhere user-facing; since the egress payload is the copyrighted book text rather than user data, this is chiefly a confidentiality/rights posture for the operator, not a reader-privacy issue — reader requests never touch the gateway (only the ingest CLI does). ZDR is acknowledged as a Vercel account policy, not enforced in code. (2) Hypothesized: `providerOptions` is the Vercel AI SDK's client-side option shape; this code sends it as a top-level field of a hand-rolled fetch to the OpenAI-compatible /chat/completions endpoint (index.ts:824-857). If the REST endpoint expects a different placement (e.g. a header or gateway-namespaced key) it will silently ignore the unknown field and the documented "opts out of prompt training" guarantee is not actually in effect. Nothing verifies the opt-out was honored; packages/llm/src/index.test.ts:1181-1184 only asserts the client includes the field, not that the gateway understands it.

**Contradicting / weakening evidence.** Vercel's gateway may accept AI-SDK-style providerOptions passthrough on its OpenAI-compat endpoint — I could not verify the current API contract from the repo alone, which is exactly why this is Hypothesized rather than Observed.

### [LOW] Open redirect in /api/progress returnTo via backslash bypass

- **Label:** Observed  
- **Category:** security-risk

**Evidence.** src/pages/api/progress.ts:25-29: `rawReturn.startsWith("/") && !rawReturn.startsWith("//")` then `Location: returnTo`

**Detail.** A returnTo of "/\\evil.com" passes the check (starts with "/", not "//"), and per the WHATWG URL spec browsers treat backslash as a slash in special schemes, so `Location: /\evil.com` resolves to https://evil.com — an open redirect usable for phishing. Concrete failure: an attacker hosts an auto-submitting form that POSTs chapter=1&returnTo=/\evil.com; the victim is 303-redirected to evil.com under the trusted domain's cover (no cookie needed, so SameSite=Strict does not block it). Fix by also rejecting a second character of "\\", or by resolving against the request origin and comparing origins.

**Contradicting / weakening evidence.** The endpoint is POST-only and the site's own forms are constrained by CSP form-action 'self'; impact is limited to redirection, with no data exposure.

### [LOW] CSP permits 'unsafe-inline' scripts site-wide and no HSTS header is set

- **Label:** Observed  
- **Category:** security-risk

**Evidence.** src/middleware.ts:96 "script-src 'self' 'unsafe-inline'" applied to every non-asset response; no Strict-Transport-Security anywhere in src/middleware.ts:63-104

**Detail.** The CSP is otherwise tight (default-src 'self', frame-ancestors 'none', frame-src widened to ko-fi.com only on /support per middleware.ts:89-100, form-action 'self'), but 'unsafe-inline' in script-src forfeits most of CSP's XSS backstop for a site that renders large volumes of model-generated prose. Astro's default escaping is the real defense and the two set:html sites are safe (src/components/Icon.astro:67 internal SVGs; src/layouts/BaseLayout.astro:49-96 JSON-LD built from static strings on "/" only), so this is defense-in-depth, not an exploitable hole. Adding nonces/hashes for Astro's inline scripts and an HSTS header (if TLS termination does not inject one) would close it.

**Contradicting / weakening evidence.** No user-generated content is rendered anywhere (no comments or persisted inputs), and greps found no dangerous sinks; hosting proxies often add HSTS.

### [INFO] Reader cookie and crawl posture are well-engineered; preserve this design

- **Label:** Observed  
- **Category:** preserve-and-reuse

**Evidence.** src/lib/reader-state.ts:13-51 (HMAC-SHA256 over versioned payload, timingSafeEqual, bounded chapter 1..100000, tamper => reset to chapter 1); src/lib/reader-cookie.ts:1-9 (httpOnly, SameSite=Strict, secure in prod); src/middleware.ts:10-11 (fail-fast if COOKIE_SECRET missing); src/pages/api/image/[id].ts:6-13 (strict UUID gate, reader-scoped asset lookup); src/pages/robots.txt.ts + sitemap.xml.ts (crawlers see exactly the chapter-1 view; later slugs never listed)

**Detail.** Cookie secret handling is correct: server-side env only, required at boot, HMAC-signed with constant-time comparison, version-prefixed for rotation, and forged/invalid cookies degrade safely to chapter 1 (fail-closed for spoilers). The site carries no analytics or third-party scripts (grep for posthog/gtag/plausible: none), and the only cookie stores a chapter number — reader privacy posture is genuinely minimal-data with no user-facing privacy policy needed beyond a short notice. No SSRF or path traversal exists in the API routes: the image route downloads only DB-recorded storage paths, pricing fetches a fixed gateway URL, the stream reads fixed resolved paths, and suggest.ts escapes LIKE wildcards and binds parameters via drizzle (packages/db/src/reader/repository.ts:403,423-426). The runtime .env.local read in src/pages/api/maintenance/pricing.ts:25-39 is worth removing on principle, but it never leaks the value.

**Contradicting / weakening evidence.** none found after looking


---

## Domain: cost-scale

**Reconstruction:** The pipeline's token spend is dominated by chapter-local identity work (entity_resolution 3.30M + identity_review 1.72M = 77% of 6.53M input tokens over chapters 2-5). Both identity stages are structurally bounded with respect to corpus size: the Historian caps prior-candidate sets at 8 (already saturated at boundary 1), caps facts/neighbors at 32/8 rows, and the identity-review manifest covers only current-chapter referents. The dominant cost mechanism is intra-review conversation accumulation — structuredAgentChat re-sends the full history every turn, so a chapter review costs O(turns^2) in its own referent count (ch4: 17 turns, 4k→80k input/turn, 938k tokens), which scales with chapter density, not corpus length. The one genuinely unbounded-in-corpus term found in code is the editorial snapshot planner, which receives an entity's complete accumulated claims list with no input cap.

### [HIGH] Dominant cost mechanism: identity_review re-sends full conversation every turn — per-review cost is quadratic in turn count, driven by chapter referent density, not corpus length

- **Label:** Observed  
- **Category:** architectural-hypothesis

**Evidence.** packages/llm/src/index.ts:1329-1470 (structuredAgentChat: `messages: history` re-sent per turn, maxTurns default 64); identity-review.ts:29 (manifestPageSize=8), :1666-1706 (each page returns manifest + full sourceContext per referent). Log: ch2 review = 12 turns, per-turn kTokens [3,10,18,25,32,40,48,52,55,56,57,57] = 460k; ch4 = 17 turns [4,...,80,80,80,80] = 938k; ch3 = 7 turns = 323k.

**Detail.** The measured 47,818 input tokens/call for identity_review is an average over turns of a growing conversation, not a flat manifest size. Each inspect_chapter_referents page adds ~7-8k tokens (8 referents x ~2000-char sourceContext from identity-resolution.ts:407-469 plus manifest), and every subsequent turn re-pays all prior pages. Total review cost ≈ O((referents/8 + revisions)^2). Ch4's 2.6M chapter (vs ch2's 1.44M) is explained by 73 referents across 3 passes and 17 review turns, not by having 3 chapters of corpus behind it. This term is linear in book length only if chapter referent density stays constant; dense late-book chapters cost quadratically more individually.

**Contradicting / weakening evidence.** Turn counts also include revision loops whose frequency may correlate with candidate ambiguity (which does grow with corpus); ch3 needed 7 turns vs ch4's 17 on similar-length chapters, so density is not the sole driver.

### [HIGH] Only genuinely unbounded-in-corpus token term: editorial snapshot planner receives an entity's complete accumulated claims list with no input cap

- **Label:** Observed  
- **Category:** cost-risk

**Evidence.** snapshots.ts:2975 (`const claims = pageClaims(page)`), :2092 (`claims: planningCandidates.map(...)` — full list into model packet); snapshots.ts:1892-1957 (pageClaims maps ALL page.observations/structuredDetails/relationships); packages/db/src/reader/repository.ts:488-700 — observation/structured/relationship queries in getEntityPage have orderBy but no .limit(). The cap at snapshots.ts:381 (maximumEditorialPlanSelections=6) bounds the plan OUTPUT, not the model INPUT.

**Detail.** Every chapter, each entity with new claims gets an editorial planner/writer call whose subject packet embeds every published claim visible for that entity through the current chapter. For recurring entities (a protagonist appearing in most of 1430 chapters), this input grows ~linearly with chapter index, making cumulative editorial cost superlinear (roughly quadratic in N for always-present entities). At chapters 2-5 this is invisible — editorial ops total ~88k input tokens/chapter (~5% of spend, 1,633 in/call for planner) — but it is the only code path found where per-call input scales with total corpus history. It also threatens the 131,072-token context window for high-claim entities long before chapter 1430.

**Contradicting / weakening evidence.** deduplicateEditorialClaimsForProse and superseded-claim filtering (activeClaimSql) prune some accumulation; claims-per-entity-per-chapter for minor entities is near zero, so the term concentrates in a handful of protagonists. No measurement yet shows the coefficient — could be small if claim supersession is aggressive.

### [HIGH] Failure-risk growth: chapter review conversation already at 61% of the 131,072-token context window at a 73-referent chapter

- **Label:** Observed  
- **Category:** operational-risk

**Evidence.** packages/llm/src/index.ts:149 (structuredAgentContextWindow = 131_072); log: ch4 identity_review turns plateau at 80k input tokens; identity-review.ts pages all referents into one conversation (no per-conversation token budget check found).

**Detail.** Because the review is a single accumulating conversation covering every chapter referent, a chapter with ~2x ch4's referent density (or one needing several revision rounds, each re-paying full history) exceeds the context window mid-review. Overflow at a remote gateway means silent truncation or hard error (OLLAMA_AGENT_OUTPUT_BUDGET_EXHAUSTED handles output, not input overflow), i.e., a chapter-blocking failure like ch5's — and this failure mode gets more likely for dense late-book chapters. Chapter 5's measured hard-fail (4 attempts on referent c2:entity:recall:entity:father, each replaying the full resolver conversation per retryTransientModelOperation) already demonstrates the blocking pattern: publishedThroughChapter is stuck at 4 with 1426 chapters to go.

**Contradicting / weakening evidence.** gpt-5.6-luna's actual context limit may exceed the configured 131,072 numContext hint; no input-overflow failure has yet been observed in the log.

### [MEDIUM] Measured per-chapter cost: $0.37-$0.63 (complete chapters 2-4); linear extrapolation gives ~$40-63 to ch100, ~$185-315 to ch500, ~$530-905 to ch1430 at gpt-5.6-luna pricing

- **Label:** Inferred  
- **Category:** cost-risk

**Evidence.** node scripts/model-usage.mjs: ch2=1.436M in/68.1k out, ch3=1.519M/66.7k, ch4=2.610M/93.1k, ch5=0.962M (incomplete, hard-failed); measuredCost total $1.5857 for the run; config/model-pricing.json basis $0.20/M in, $1.20/M out. Per complete chapter: $0.369/$0.384/$0.634.

**Detail.** MEASURED: 3 complete chapters cost $0.37-$0.63 each (mean $0.46), ~14.6 min/chapter wall clock. EXTRAPOLATED (flat-linear, cold run, same model, same failure profile): chapter 100 ≈ 99x[$0.37-0.63] = $37-63; chapter 500 ≈ $185-315; chapter 1430 ≈ $530-905, plus ~350 hours sequential wall time. Adjusted range acknowledging the observed intra-run upward trend (ch4 = 1.7x ch2), the unquantified editorial superlinear term, and re-run waste from hard failures: $700-2,000 to chapter 1430 on this cheap model. Growth-term classification: linear terms = identity resolution/review (chapter-local, corpus-bounded payloads), extraction, embeddings; superlinear terms = editorial planner claims accumulation (linear per chapter → quadratic cumulative) and any ambiguity-driven increase in review revision turns/retries (bounded multiplier: maxTurns=64, maxCallsPerToolSignature=2, retry cap initial+3). Confirming evidence needed: cold-run spaced checkpoints (e.g., chapters 20-25, 50-55, 95-100) regressing per-chapter input tokens and editorial:planner-summary-content per-call input against chapter index; the per-call model_usage lines already emitted (model-usage.ts:85-95) are sufficient to compute this with no new instrumentation.

**Contradicting / weakening evidence.** Only 3 complete cold chapters measured — cannot statistically separate chapter-density noise from corpus growth; ch3 (1.52M) barely exceeds ch2 (1.44M), arguing the ch4 jump is density, not trend.

### [MEDIUM] Reader's ~$400-800 'high quality run' estimate is consistent with measured data ONLY under flat-linear growth at gpt-5.6-luna prices, with zero re-runs

- **Label:** Inferred  
- **Category:** cost-risk

**Evidence.** Measured $1.59 for chapters 2-5 (~$0.40/chapter incl. the failed ch5); flat projection 1429 x $0.37-0.63 = $529-905, straddling the estimate's upper half. Counter-evidence in same run: ch5 spent $0.21-equivalent (0.96M in) and published nothing; scripts/model-usage.mjs:205-218 shows the projection tooling itself assumes perChapter x chapters (flat).

**Detail.** The $400-800 band is defensible as a lower-bound scenario: it matches the measured mean only if (a) per-chapter cost does not trend upward (contradicted mildly by ch2→ch4), (b) the editorial claims-accumulation term stays negligible for 1430 chapters (unverified, structurally false for protagonists), (c) hard-failure re-runs are rare (ch5 failed on the first 4-chapter batch — 1 of 4 chapters), and (d) the same $0.20/M model is used, not a stronger one. A 'high quality run' on a model 5-10x the price would be $2,700-9,000 even flat-linear. Verdict: measured data supports $400-800 as optimistic-but-not-fantasy for this exact model; it does not survive a model upgrade or the observed failure rate.

**Contradicting / weakening evidence.** Warm-cache re-runs are near-free (cachedJsonArtifact in identity-resolution.ts:612 and identity-review.ts:1378 skip model calls on hit), so re-run waste after failures is bounded to the failed stage's cold work, softening condition (c).

### [MEDIUM] Ambiguity-driven cost/failure multiplier at scale is real but bounded by hard caps

- **Label:** Hypothesized  
- **Category:** cost-risk

**Evidence.** identity-resolution.ts:721 (maxCallsPerToolSignature: 2), llm/index.ts:1385 (maxTurns ?? 64), ollama retry wrapper (initial+3 per ground truth); log contrast: ch3 review = 7 turns/323k vs ch4 = 17 turns/938k — a 2.9x swing between adjacent chapters.

**Detail.** As the corpus grows, every mention draws a full 8-candidate set including near-homonyms, so more resolver decisions become 'difficult' (more get_candidate_facts/get_candidate_neighbors expansions, each adding a conversation turn that re-pays history), more review revision rounds, and more schema-invalid retries like ch5's. This is the plausible superlinear channel in the identity pipeline — but every loop has a hard ceiling (2 calls/tool-signature, 64 turns, 4 attempts), so worst case is a constant multiplier (~3-4x per chapter, per the measured ch3/ch4 spread), not unbounded growth. Confirming evidence: track existing:new decision ratio, tool-expansion frequency, and retry counts per chapter across a 100-chapter cold run.

**Contradicting / weakening evidence.** Chapters 2-5 all faced saturated 8-candidate sets already, yet resolver per-call input varied only 10.7k-14.3k — early evidence that saturation alone does not inflate cost much.

### [LOW] DB-side prior-candidate vector search scans all published search documents per mention — compute grows linearly with corpus, tokens do not

- **Label:** Observed  
- **Category:** operational-risk

**Evidence.** historian.ts:644-681: `with eligible as materialized (select ... from searchDocuments where publicationState='published' and visibleFromChapter <= chapter ...) ... order by embedding <=> ... limit N` — a materialized CTE forcing a full eligible-set scan and window function per query; ~65-77 search calls per chapter (log: boundary 4 = 77 calls).

**Detail.** At chapter 1430 with tens of thousands of search documents, each of ~70 per-chapter mention searches ranks the entire published corpus (the `materialized` hint defeats any pgvector index pushdown through the row_number partition). This grows wall-clock time linearly in corpus size but adds zero model tokens. At the measured 14.6 min/chapter, doubling DB latency matters for the ~350-hour full-run estimate, not the dollar cost.

**Contradicting / weakening evidence.** Query cost at ch1430 scale is unmeasured; pgvector HNSW on the inner select could still make this cheap, and embedding calls (qwen3-embedding local, $0) dominate the historian's current 124s/chapter latency share.

### [INFO] Identity pipeline per-chapter cost is corpus-size-bounded; the 8-candidate cap is already saturated at boundary 1

- **Label:** Observed  
- **Category:** preserve-and-reuse

**Evidence.** packages/ingest/src/pipeline/identity-resolution.ts:811 (limit: 8), historian.ts:639/823 (candidateLimit, slice(0, input.limit)), historian.ts:855/890 (.limit(32) facts), historian.ts:989 (neighbors cap). Log audit: every boundary shows search_prior_entities avgResults=8.0 — boundary 1: 'calls=52 avgResults=8.0 avgChars=2448'; boundary 4: 'calls=77 avgResults=8.0 avgChars=2646'.

**Detail.** The prior-candidate lookup does NOT grow with corpus entity count in token terms: the vector search has no distance threshold, so it already returns the full 8 candidates (each excerpt capped at 320 chars, historian.ts:779) when only chapter 1 is published. Corpus growth from 40 entities to 40,000 cannot enlarge this payload — the cap, not the corpus, sets it. get_prior_entity_facts orders desc-by-chapter and takes the newest 32 rows regardless of how many facts an entity has accumulated. This is the correct scale-safe design and should be preserved.

**Contradicting / weakening evidence.** avgChars per search result rose slightly (2448→2699 across boundaries 1-3), and per-call entity_resolution input rose 10,676→14,329 tokens (ch2→ch4); some of that rise could be corpus-driven richer excerpts rather than pure chapter-density variance, but the ceiling is structural either way.


---

## Domain: tests-validators

**Reconstruction:** The unit suite is 291 fully-mocked tests across 31 files (899ms, no model, no DB) in three clusters: LLM protocol/shape invariants (parsing, repair, retry, handle membership, cardinality), deterministic transforms (evidence spans, dedup, designation selection, connection grouping), and fixture-pinned regex heuristics (the "editorial prose quality" suite tests that the regexes behave as written, not that they measure quality). Blocking runtime validators split into two very different kinds: sound referential/provenance invariants (evidence membership, partition integrity, spoiler scope, decision-set membership) that belong exactly where they are, and semantic style judgments (DEFINITION_NOT_FIRST, WEAK_LEAD, EPISODIC_LEAD, meta-prose blocklists) implemented as English regexes that block article publication while the live DB shows they neither prevent poor published prose nor fail only bad prose. The chapter-5 hard stop is doc-mandated (development-principles.md "then stop the chapter") but is amplified by a retry mechanism that, in Gateway mode, replays a byte-identical temperature-0 request with no corrective feedback, making the 3 retries structurally futile before halting the remaining 1,426 chapters.

### [HIGH] Gateway-mode retries replay an identical request with no error feedback, so the ch5 hard stop was structurally unavoidable

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** packages/llm/src/index.ts:824-857 (Gateway body sends temperature:0 and never includes the seed; seed only reaches the Ollama transport at index.ts:483); packages/ingest/src/pipeline/identity-resolution.ts:722 passes seed 42+retryIndex which the Gateway transport silently drops; packages/llm/src/index.ts:294-325 (retryTransientModelOperation rethrows/reruns with no message added to context); identity-resolution.ts:729-733 throws ENTITY_RESOLUTION_DECISION_INVALID with no explanation returned to the model. Ground-truth log: the model returned the same {decision:existing, candidateHandle:'candidate:42'} on all 4 attempts.

**Detail.** The membership validator itself is correct (prior handles are 'candidate:0'..'candidate:7', limit 8 per historian.ts:393 + identity-resolution.ts:811; 'candidate:42' is hallucinated). The defect is the retry design: for a remote temperature-0 model, all 4 attempts are the same request, so a deterministic invalid decision fails identically 4 times (~4 x 12.8k input tokens) and then halts the chapter. The codebase already has the fix pattern for a sibling invariant: development-principles.md:133-135 says missing tool coverage gets 'the exact missing candidate indexes in the same invocation' before a whole-operation retry, and malformed tool arguments get one in-context repair (llm/index.test.ts covers it). No analogous in-context correction exists for an invalid final candidateHandle. Adding 'your handle X is not in the candidate set [list]' feedback inside the same invocation would respect the doc's whole-operation-boundary rule and would very likely have resolved c2:entity:recall:entity:father.

**Contradicting / weakening evidence.** Remote models at temperature 0 are not perfectly deterministic, so a retry can occasionally succeed; and development-principles.md:42-44 explicitly scopes seeds to transports that support one, so the behavior is documented, not accidental.

### [HIGH] Editorial style gates are semantic judgments enforced as blocking English regexes, and live data shows they misfire in both directions

- **Label:** Observed  
- **Category:** architectural-hypothesis

**Evidence.** packages/editorial/src/index.ts:127-140 (statementDefinesSubject is a copula regex), 172-198 (meta-prose phrase blocklist), 155-166 (repetition = token overlap > 0.78); packages/ingest/src/pipeline/snapshots.ts:2538-2586 (gate chain ending in DEFINITION_NOT_FIRST -> safeFallback) and 2409-2440 (the deterministic fallback must pass the same regexes or the snapshot throws). pnpm audit:articles: 73/80 pass; failures include SUMMARY_WEAK_LEAD, SUMMARY_MISSING_SUBJECT, SUMMARY_NOT_DEFINITION_FIRST on PUBLISHED articles, and NO_EDITORIAL_SUMMARY for entity 76c43535 = 'Evernight Goddess'.

**Detail.** Both directions of misfire are observable in the DB: (a) false positive — 'Klein's mother was a devotee of the Evernight Goddess. She passed away the year Klein passed the entrance examinations…' is human-acceptable prose flagged WEAK_LEAD/MISSING_SUBJECT; (b) false negative — the published 'peas' article (b8ca08ab) reads 'Mutton is an ingredient in Mutton stewed with Peas. The recipe Mutton stewed with Peas includes Mutton and Peas.' — a peas article that leads with mutton and repeats itself, which passed publication. Meanwhile the double gate (LLM output AND deterministic fallback must both satisfy the regexes) left Evernight Goddess — a central entity of the book — with no editorial summary at all after the ch2/ch3 SNAPSHOT_EDITORIAL_QUALITY_FAILED:DEFINITION_NOT_FIRST failures. Assessment per invariant: grounding belongs in semantic model review and already is (the LLM grounding verifier, snapshots.ts:2443-2519, correctly blocks); the style checks (DEFINITION_NOT_FIRST, WEAK_LEAD, EPISODIC_LEAD, EDITORIAL_META, repetition/dedup thresholds) belong as NON-BLOCKING audit warnings — the typed audit codes already exist in audit:articles, so demoting is mostly deletion of the blocking branch. A grounded summary with a suboptimal lead is strictly more reader-useful than a facts-only page, which matches the doc's own stance ('A safe incomplete article may show its validated ledger and a warning', development-principles.md:14-16).

**Contradicting / weakening evidence.** The blast radius is bounded by design: snapshots.ts:2704-2712 advances the reader boundary anyway and the entity page degrades to its chapter-safe facts ledger, and failed projections are reported/rebuildable by the repair command — so blocking costs an overview, not a chapter.

> **Adversarial verdict — CONFIRMED** (→ Observed / high).  
> **Reason.** Every load-bearing element verified against code, DB, and typed audit output. The regexes are as described (copula definition test, English phrase blocklist, 0.78 token-overlap repetition). The blocking chain and double gate are real: safeFallback throws `${failureCode}:${fallbackFailure}` when the deterministic fallback trips the same deterministic checks, and ingestion_runs contains the doubled diagnostic codes proving both gates fired in production (ch2 DEFINITION_NOT_FIRST:DEFINITION_NOT_FIRST; ch3 SPARSE_CONTEXT_OMITTED:SPARSE_CONTEXT_OMITTED for Evernight Goddess). Both misfire directions reproduce: (a) the published 'Klein's mother' summary is verbatim in the DB and is flagged WEAK_LEAD+MISSING_SUBJECT by the audit (mentionsTopicName fails under the alias 'their mother' despite the lead literally starting with 'Klein's mother'); (b) the published 'peas' summary is verbatim in the DB, and running the package's own hasRepetitiveArticleProse on it returns true while its lead defines Mutton, not peas — repetition is not even in the blocking chain, so it published. Evernight Goddess (76c43535) has zero entity_snapshots and zero entity_presentation_builds rows, giving a published page with NO_EDITORIAL_SUMMARY for a central entity. One detail corrected: her ch3 blocking failure was SPARSE_CONTEXT_OMITTED (another deterministic word-overlap gate in the same chain), not DEFINITION_NOT_FIRST — that code hit the 'notebook' entity at ch2. This substitution does not weaken the finding; it is a second instance of the same mechanism. The LLM grounding verifier (snapshots.ts:2443-2519) indeed handles grounding separately and merely falls back rather than throwing, and development-principles.md:14-16 supports warn-not-block for incomplete-but-safe articles. Severity high stands: 1 of 80 published articles (a series-central entity) has no summary, gate misfires appear on 4 of 80 published articles after only 4 chapters, and the double-gate design converts style disagreements into hard snapshot failures.  
> **Independent check.** Read packages/editorial/src/index.ts (statementDefinesSubject 127-140, repetition 155-166 with >0.78, meta-prose 172-198); packages/ingest/src/pipeline/snapshots.ts (gate chain 2538-2586, safeFallback 2409-2425, deterministicEditorialFallbackFailure 1793-1861 re-running WEAK_LEAD/DEFINITION_NOT_FIRST on fallback text, sparse-context check 1703-1712, grounding verifier 2443-2519); packages/ingest/src/audit/articles.ts:286-331 (same functions emit non-blocking audit codes). Ran pnpm audit:articles: 73/80 pass, NO_EDITORIAL_SUMMARY=76c43535, SUMMARY_WEAK_LEAD/MISSING_SUBJECT/NOT_DEFINITION_FIRST present. psql (read-only) on knowledge.entity_names confirmed 76c43535='Evernight Goddess', b8ca08ab='peas', 834d487a="Klein's mother"; knowledge.entity_snapshots returned the two cited summaries verbatim and zero rows for 76c43535; knowledge.ingestion_runs shows doubled gate codes SNAPSHOT_EDITORIAL_QUALITY_FAILED:DEFINITION_NOT_FIRST:DEFINITION_NOT_FIRST (ch2, 365a16cd) and :SPARSE_CONTEXT_OMITTED:SPARSE_CONTEXT_OMITTED (ch3, 76c43535). Reproduced with node+tsx importing @lotm/editorial: hasRepetitiveArticleProse(peas summary)=true, statementDefinesSubject(peas lead,'peas')=false, hasWeakEditorialLead(mom summary,'their mother',5)=true. Checked docs/development-principles.md:14-16.

### [HIGH] The chapter-5 hard stop is doc-mandated but over-eager relative to the 1,430-chapter corpus goal; a compatible audited quarantine path already exists

- **Label:** Inferred  
- **Category:** operational-risk

**Evidence.** docs/development-principles.md:140-142 ('A missing, duplicate, foreign, or contradictory disposition is instead a protocol failure: repair it in-context, then retry the whole operation three times, then stop the chapter'); identity-resolution.ts:1145-1157 (the 'unresolved' terminal state is defined as audited, non-publishing private repair work and is already used to demote existing-decisions whose resolved target became unavailable, reasonCode 'selected_candidate_invalid' at 1140-1141); corpus cursors: C=R=4 of 1430 after the ch5 halt.

**Detail.** The membership invariant should stay deterministic and blocking for the DECISION (never publish a merge to a hallucinated handle). The over-eager part is the response policy: one referent's protocol failure stops the entire chapter and everything after it in a serial 1,430-chapter corpus. One hard stop in a 4-chapter run extrapolates to a corpus that essentially cannot complete. The domain already distinguishes 'unresolved = publishes nothing, private repair work' from a fabricated semantic decision; demoting an exhausted protocol failure to an audited unresolved quarantine (distinct reasonCode, surfaced by audit:resolutions) would preserve the anti-fabrication intent while satisfying the doc's own higher-priority principles ('Breadth and reader usefulness come before perfect extraction'; 'Prefer explicit terminal outcomes… so the pipeline can continue and repair can operate later', development-principles.md:174-177). Note this is second-priority to fixing the futile retry (previous finding): with in-context feedback most of these failures likely never exhaust.

**Contradicting / weakening evidence.** development-principles.md:58-60 explicitly forbids 'silently convert[ing] exhausted invalid output into a semantic decision' and :142 says 'Never fabricate defer from a failed protocol' — the current behavior is a deliberate, documented design choice, and an unresolved-demotion for a recall referent (c2 'father') would silently drop a probably-real identity link for chapters 5+ until repaired.

### [HIGH] All 291 tests pass while reader-visible semantic failures ship: 'Melissa' is unsearchable by name and the peas article leads with mutton

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** psql (read-only): entity 7c08479d's published summary text contains 'Melissa was fifteen years old…' but its published designations are only 'his sister', 'Zhou Mingrui's sister/younger sister', 'Klein's sister'; a query for normalized_name ilike '%melissa%' over knowledge.entity_names returns zero rows. Entity b8ca08ab ('peas') summary: 'Mutton is an ingredient in Mutton stewed with Peas. The recipe Mutton stewed with Peas includes Mutton and Peas.' pnpm test: 291 passed in 899ms.

**Detail.** This is the concrete demonstration that passing tests + passing blocking validators coexist with poor reader-visible quality. The stated reader workflow (development-principles.md:8-12, step 2: 'search any chapter-visible name') fails for a main character's given name because no validator checks name-in-prose vs published-designation consistency — the gates check that the summary mentions the SUBJECT heading, never that names used in prose are searchable designations. The peas summary shows the dedup/repetition machinery (substantiallyDuplicatesFact >= 0.72, selectNonRepetitiveClaims) passing two restatements of one fact, and no gate notices the lead sentence is about a different subject ('Mutton') than the article ('peas'). None of these failure classes is expressible in the current unit suite because every test feeds curated fixture sentences to the heuristics.

**Contradicting / weakening evidence.** Search may still reach the article via prose/full-text or alias matching (repository search includes article excerpts; untested here), and 'Melissa' may become a published designation at a later chapter than R=4; audit:articles does flag b8ca08ab (SUMMARY_NOT_DEFINITION_FIRST) — the signal exists, it just neither blocks nor repairs.

### [MEDIUM] Unit suite characterization: protocol/shape and deterministic-transform coverage is strong; genuine semantic quality is untested by design

- **Label:** Observed  
- **Category:** architectural-hypothesis

**Evidence.** pnpm test: 31 files, 291 tests, 899ms, all model calls stubbed (largest files: snapshots.test.ts 67, extract.test.ts 44, llm/index.test.ts 34). Test-name survey: llm tests = transport parsing/JSON repair/retry/tool-call protocol; extract/coverage/identity tests = handle bookkeeping, cardinality, exact-evidence projection, dedup; the 'editorial prose quality' block feeds hand-written sentences to the regex heuristics.

**Detail.** Three honest categories: (1) protocol/shape invariants — the largest cluster and genuinely valuable (envelope repair, truncated tool-call refusal, retry classification, handle/cardinality membership); (2) deterministic transforms — evidence code-point spans, claim dedup, designation hierarchy, connection direction/grouping, edge geometry; (3) heuristic pinning — tests that assert the editorial regexes classify specific fixture sentences as intended, which pins behavior but provides zero evidence the heuristic measures reader quality. Nothing exercises a real model, real DB, or real chapter text. This is a coherent, documented design (development-principles.md:24-25 'Use the reader as the quality surface'; :191-193 warns that passing a narrow fixture is not progress) — the actual semantic quality surface is typed audits plus Hayden's visual pass. The implication to accept rather than 'fix' with more tests: 'reader-ready' as enforced by tests and gates means 'well-shaped and regex-compliant'; semantic regressions can only be caught by audits over real runs, so audit breadth (name-searchability, subject-topicality, staleness) is the highest-leverage validator investment, not more unit tests or more blocking gates.

**Contradicting / weakening evidence.** corpus-canaries.test.ts + audit:canaries pin four real-corpus semantic regressions (ritual edge exists, no duplicate edges, no prior-name re-creation), which is a small but real semantic regression harness; audit:articles/resolutions/review provide typed semantic audits over the live DB.

### [MEDIUM] Gate/audit asymmetry: publication blocks on checks the published corpus already violates, with only manual repair to reconcile

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** pnpm audit:articles at chapter 4: 7/80 articles failing, including SUMMARY_WEAK_LEAD and SUMMARY_MISSING_SUBJECT on published snapshots — the same predicates that throw SNAPSHOT_EDITORIAL_QUALITY_FAILED at generation time (snapshots.ts:2538-2586). Gates are claim-count-conditional (hasWeakEditorialLead returns false when claimCount < 4, editorial/src/index.ts:118; hasEpisodicEditorialLead < 3), so a snapshot legally published at a sparse boundary persists unchanged and later fails the audit once more claims exist.

**Detail.** The blocking gates create an impression of enforced quality that the corpus does not actually satisfy: a snapshot passes when the entity is sparse, is only rebuilt when its source-state hash changes, and if the rebuild then fails the gate the STALE old snapshot stays reader-visible (e.g. 7c08479d's summary leading with 'Zhou Mingrui's sister plans to make Mutton stewed with Peas for him'). So the same sentence can be simultaneously too-poor-to-publish (as a new snapshot) and published (as a stale one). This supports demoting the style gates to warnings: the audit already tolerates the corpus disagreeing with them, and blocking only determines WHICH imperfect artifact the reader sees (stale prose or no prose), not whether imperfection ships.

**Contradicting / weakening evidence.** The comment at snapshots.ts:2708-2711 shows this is a considered trade ('Article snapshots are repairable projections'), and the repair command can rebuild failed projections, so the asymmetry is repairable state rather than permanent divergence.

### [MEDIUM] Validator-triggered whole-operation retries concentrate cost in identity work and cap corpus throughput

- **Label:** Inferred  
- **Category:** cost-risk

**Evidence.** Measured ground truth: entity_resolution = 258 calls / 3.30M input tokens (12,775 in/call), identity_review = 36 calls / 47,818 in/call; identity work = 77% of all input tokens; ~1.63M input tokens and ~14.6 min per chapter; ch5 spent 4 full attempts on one referent before halting. Retry accounting is deliberate: llm/index.test.ts 'counts the tokens of every attempt, including the failed ones'.

**Detail.** At the measured per-chapter rate, 1,430 chapters is roughly 2.3B input tokens (~$470 at gpt-5.6-luna pricing — tolerable) but ~350 hours of wall-clock serial ingestion — and every futile 4x retry cycle (previous findings) adds directly to the dominant identity share. The cheapest validator improvement is not loosening any invariant but making the first retry informative (in-context feedback), which converts 4-attempt failures into 2-attempt successes and removes hard stops that force human-in-the-loop restarts of a ~15-min/chapter pipeline.

**Contradicting / weakening evidence.** Absolute dollar cost is currently trivial (~$1.60/run) and content-addressed caching (cachedJsonArtifact with accept/shouldCache) means successful work is never re-paid on resumption, so the real constraint is wall-clock and operator attention, not spend.

### [LOW] Trusted code embeds natural-language paraphrase regexes the project's own principles call out for removal

- **Label:** Observed  
- **Category:** observed-defect

**Evidence.** packages/ingest/src/pipeline/snapshots.ts:1573-1600 (deterministicClaimText rewrites 'X is/was from <subject>' into '<Subject> is X's place of origin.' and 'The X sells <subject>' into '<Subject> is/are sold by the X.' via regex, with singular/plural chosen by /s$/ on the subject name); docs/development-principles.md:34-36 lists 'natural-language string repair' among things to remove before adding passes.

**Detail.** These rewrites exist to help the deterministic fallback satisfy the subject-first regex gates — heuristics compensating for heuristics. They are pinned by fixtures (snapshots.test.ts 'renders safe subject-first inverses for contextual place facts') so tests pass, but any claim phrasing outside the anticipated patterns silently falls through to unrotated prose, which then trips WEAK_LEAD/DEFINITION_NOT_FIRST on the fallback path and hard-fails the snapshot (the ch2/ch3 SNAPSHOT_EDITORIAL_QUALITY_FAILED:DEFINITION_NOT_FIRST chain). If the style gates become non-blocking warnings, most of this rewrite machinery can be deleted rather than extended.

**Contradicting / weakening evidence.** The /s$/ pluralization and the two rewrite patterns are narrow and conservative (they only fire on exact matches), so the failure mode is a missed rewrite, not a wrong fact.

> **Adversarial verdict — CONFIRMED** (→ Observed / low).  
> **Reason.** All cited facts hold on independent read: deterministicClaimText (snapshots.ts:1573-1600) performs exactly the described natural-language regex paraphrases, including singular/plural chosen by /s$/ on the subject name (line 1598), and docs/development-principles.md:34-37 explicitly lists 'natural-language string repair' among things to remove before extending. The fixtures pinning the rewrites exist at snapshots.test.ts:1629 and 1321. The failure mechanism is real: unmatched phrasings fall through to unrotated prose (line 1601), which is gated by hasWeakEditorialLead/hasDefinitionFirstEditorialLead (1842-1859), and safeFallback hard-throws SNAPSHOT_EDITORIAL_QUALITY_FAILED:<fallbackFailure> (2409-2425, 2584-2586). Only 'partially': the DETAIL's attribution of the specific ch2/ch3 DEFINITION_NOT_FIRST failures to phrasings outside these regexes is inferred, not log-verified (no run logs accessible in repo; other gate failures produce the same code), and the principles text is a simplification guideline rather than a prohibition — but the headline observation stands as stated. Low severity is appropriate: it is a principles-conformance/brittleness issue on the deterministic fallback path, not a correctness or safety defect, and false output is prevented (failures are hard stops, not bad publications).  
> **Independent check.** Read packages/ingest/src/pipeline/snapshots.ts:1563-1602 (regex rewrites incl. origin match 1574-1582, citizenship 1583-1592, sold-by 1594-1600, /s$/ plural test at 1598, unmatched fallthrough 'return natural' at 1601); usage in fallback summary/updates at 1780-1789 and 1808; gate checks WEAK_LEAD/DEFINITION_NOT_FIRST at 1842-1859 and 2568-2581; safeFallback hard-throw '${failureCode}:${fallbackFailure}' at 2409-2425 invoked as SNAPSHOT_EDITORIAL_QUALITY_FAILED at 2584-2586. docs/development-principles.md:34-37 lists 'natural-language string repair' among things to remove before adding passes. Fixtures: snapshots.test.ts:1629-1674 (North Ward/Mara subject-first inverses) and 1321-1326 (lemon cakes sold-by). Searched repo for run logs (grep SNAPSHOT_EDITORIAL_QUALITY_FAILED outside src/tests; find *.log) — none accessible, so the specific ch2/ch3 causal attribution rests on the established ground truth plus the code path, not a log line.

### [INFO] Preserve: the deterministic safety invariants and the LLM grounding verifier are correctly designed and correctly placed

- **Label:** Observed  
- **Category:** preserve-and-reuse

**Evidence.** packages/ingest/src/pipeline/evidence.ts:15-40 (unique exact evidence span with code-unit->code-point conversion; ambiguous quotes rejected); packages/db/src/reader/scope.ts:16-33 (reader chapter clamps fail-closed to the published boundary) plus per-query lte(visibleFromChapter, scope.chapter) filters and activeClaimSql in eligibility.ts; identity-review.ts:455-523 (partition integrity with cycle detection); identity-resolution.ts:348-385 (decision-set cardinality + handle membership); snapshots.ts:2443-2519 (per-sentence LLM grounding verification of summary prose — semantic review by a model, blocking, with deterministic fallback).

**Detail.** Per-invariant placement verdict: evidence membership — deterministic, blocking, correct (provenance is safety-class per development-principles.md:48-50). Spoiler visibility — deterministic, blocking, correct, and the one class where hard failure is unambiguously right; the only structural note is that the visible_from_chapter filter is repeated per repository query rather than enforced at one choke point, so a future query can omit it and no existing test would notice. Identity partition coverage — deterministic, blocking, correct (a broken partition cannot be published safely). Edge/decision cardinality — deterministic, blocking, correct, but should get the same in-context repair treatment as tool coverage. Editorial grounding — correctly assigned to semantic model review and correctly blocking (an ungrounded sentence must not publish). These, plus the typed audit commands (audit:articles/resolutions/canaries) as the non-blocking warning channel, are the healthy skeleton to build on; the pathology is confined to the regex style gates and the feedback-free retry policy layered on top.

**Contradicting / weakening evidence.** none found after looking

