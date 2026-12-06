import { fileURLToPath } from "node:url";
import { config as loadEnvironment } from "dotenv";
import { z } from "zod";
import runtimeDefaults from "../../../config/runtime-defaults.json" with {
  type: "json",
};
import { readerEmbeddingDimensions } from "@lotm/db";

loadEnvironment({
  path: fileURLToPath(new URL("../../../.env.local", import.meta.url)),
  quiet: true,
});

const environmentSchema = z.object({
  BOOK_SLUG: z.string().min(1).default(runtimeDefaults.bookSlug),
  BOOK_SOURCE: z
    .string()
    .min(1)
    .default(runtimeDefaults.bookSource),
  // Source import (epub/site-chrome.ts): drop the web export's trailing
  // navigation list items, recognized by exact list-item text that recurs in
  // the trailing list run of most spine documents. Kept blocks keep their
  // parsed IDs, order and code points. Applies at import, so only a fresh
  // database sees it. "0" restores every parsed block byte for byte.
  SOURCE_DROP_SITE_CHROME: z.enum(["0", "1"]).optional(),
  INGEST_TARGET_CHAPTER: z.coerce
    .number()
    .int()
    .positive()
    .default(runtimeDefaults.ingestTargetChapter),
  DATABASE_URL: z
    .string()
    .url()
    .default(runtimeDefaults.databaseUrl),
  SUPABASE_URL: z.string().url().default(runtimeDefaults.supabaseUrl),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  LLM_CHAT_PROVIDER: z
    .enum(["ollama", "vercel-ai-gateway"])
    .optional(),
  AI_GATEWAY_API_KEY: z.string().trim().min(1).optional(),
  AI_GATEWAY_MODEL: z.string().trim().min(1).optional(),
  AI_GATEWAY_REASONING_EFFORT: z
    .enum(["none", "low", "medium", "high", "xhigh", "max"])
    .optional(),
  AI_GATEWAY_STREAM: z.enum(["0", "1"]).optional(),
  // Private durable observation; "0" disables capture, never changes decisions.
  MODEL_AUDIT: z.enum(["0", "1"]).optional(),
  // Request-bytes model-call memo (staged rollout): unset/"shadow" observes,
  // "1" serves a resume's recorded answers, "0" is off. Read by @lotm/llm/memo.
  MODEL_CALL_MEMO: z.enum(["0", "1", "shadow"]).optional(),
  // Observational pilot only. Explicit prefix bounds external data sharing;
  // absence of the opt-in, key, or boundary performs no remote work.
  JEV_CLAIM_SHADOW: z.enum(["0", "1"]).optional(),
  JEV_SHADOW_THROUGH_CHAPTER: z.coerce.number().int().positive().optional(),
  JEV_SHADOW_CHAPTER_REQUEST_BYTES: z.coerce.number().int().positive().optional(),
  // Cache every bounded source block the component owner may inspect, including
  // adjacent context. "0" restores the legacy target-block-only cache inputs.
  COMPONENT_REVIEW_CONTEXT_CACHE: z.enum(["0", "1"]).optional(),
  // Generate multi-candidate decisions keyed by their indexes, with exact
  // coverage. Singletons stay unchanged. "0" restores the named-object array.
  COMPONENT_REVIEW_KEYED_DECISIONS: z.enum(["0", "1"]).optional(),
  // Preserve frozen names/opaque endpoint handles in manifest and source tools.
  // "0" restores the lossy display-name-only cards for A/B.
  COMPONENT_REVIEW_IDENTITY_CONTEXT: z.enum(["0", "1"]).optional(),
  // Largest candidate count in one component review request (default 32).
  // Longer components are reviewed as consecutive source-ordered parts.
  // "0" restores one unbounded request per component for A/B.
  COMPONENT_REVIEW_MAX_CANDIDATES: z.coerce.number().int().min(0).optional(),
  // Thinking level for component review's unconstrained (tool-enabled) turns.
  // Unset or "0" keeps think:false. inkling-2-mini reasons in a discarded
  // channel under think:false and can loop to the output budget; set "low"
  // for that model (see docs/pipeline.md, component review).
  COMPONENT_REVIEW_THINK: z.enum(["0", "low", "medium", "high"]).optional(),
  COMPONENT_REVIEW_TURN_BUDGET: z.enum(["0", "1"]).optional(),
  // Accepted identity mentions have one owner. "0" restores the downstream
  // entity/designation review and legacy mention/orphan cleanup for A/B.
  IDENTITY_OWNS_MENTIONS: z.enum(["0", "1"]).optional(),
  // Route exact self-edge proposals into unchanged observations for the same
  // component owner. "0" restores the former resolved-prior self-edge filter.
  SELF_RELATIONSHIP_AS_OBSERVATION: z.enum(["0", "1"]).optional(),
  // One prior-object handle across the chapter review. "0" restores scoped
  // pN cards plus separate hashed prior roots, without changing candidate sets.
  IDENTITY_REVIEW_SHARED_PRIOR_HANDLES: z.enum(["0", "1"]).optional(),
  // Experimental, default OFF: decide each chapter's referents in v8 windows
  // over one shared chapter prefix instead of the per-referent resolver and
  // comparison conversations (docs/identity-batched-windows-design-2026-12-02.md).
  // Requires the comparison owner, shared prior handles, and the local model.
  IDENTITY_BATCHED_WINDOWS: z.enum(["0", "1"]).optional(),
  // Local model for the windows; defaults to OLLAMA_EXTRACTION_MODEL.
  IDENTITY_BATCHED_WINDOWS_MODEL: z.string().trim().min(1).optional(),
  // Inside batched mode, default on: persist the windows' consistent
  // duplicate-prior signals (reviewed_identity_duplicates), which the reader
  // identity index unions. "0" records none.
  IDENTITY_BATCHED_PRIOR_DUPLICATES: z.enum(["0", "1"]).optional(),
  // Inside batched mode with COMPONENT_KIND_REVIEW=0, default on: after
  // naming, ask the window model about each pair of entities whose headings
  // are exactly equal (or a new entity named like a prior it retrieved); only
  // its same verdict joins them, and a different verdict blocks any join
  // between the two sides (identity-heading-collision.ts). "0" restores the
  // former partition. "1" with COMPONENT_KIND_REVIEW on is a config error.
  IDENTITY_HEADING_COLLISION_REVIEW: z.enum(["0", "1"]).optional(),
  // Inside batched mode: the window request shape. "decided" (default) sends
  // each window as one turn with a compact list of earlier decisions, so the
  // prompt is bounded by the chapter; "full" restores the growing v8
  // conversation for A/B; "compact" (experimental) also asks for cmp rows
  // only for same/uncertain candidates.
  IDENTITY_BATCHED_REQUEST: z.enum(["full", "decided", "compact"]).optional(),
  // Experimental, default OFF: a window shows at most 128 priorDistinctions
  // rows, keeping namesake rows, then rows among one referent's own retrieved
  // priors, then the rest (each in chapter order). Unchanged at or below the
  // cap, which no recorded Chapter 1-8 window reaches. Part of the request arm
  // (cache key and provenance) only when "1"; unset or "0" sends identical bytes.
  IDENTITY_WINDOW_DISTINCTION_CAP: z.enum(["0", "1"]).optional(),
  // Default on: a window referent's mustCompare list holds at most the 16
  // rows an answer can carry, keeping the nearest earlier identical-text
  // mentions (unchanged below the cap). "0" lists every earlier identical
  // mention, which made 17+ non-coreferent identical mentions unanswerable.
  IDENTITY_MUST_COMPARE_CAP: z.enum(["0", "1"]).optional(),
  // Contrast the exact supplied mention with a rank held by a person. "0"
  // restores the previous comparison system prompt byte-for-byte for A/B.
  IDENTITY_REVIEW_REFERENT_SCOPE: z.enum(["0", "1"]).optional(),
  // A typed conflict in the focused comparison owner may open one separate,
  // bounded same-turn reconsideration of affected private components. "0"
  // restores the previous comparison requests, schema and controller path.
  IDENTITY_REVIEW_RECONSIDERATION: z.enum(["0", "1"]).optional(),
  // Advertise each identity lookup's actual candidate scope, not all candidates.
  IDENTITY_REVIEW_TOOL_SCOPES: z.enum(["0", "1"]).optional(),
  // Require exact-word chapter candidates to be compared, never auto-joined.
  // "0" restores the old required-comparison set.
  IDENTITY_REVIEW_EXACT_WORD_COMPARISONS: z.enum(["0", "1"]).optional(),
  // Show earlier explicit distinctions as compact cN pairs; full rationales
  // remain in the private audit. "0" restores the prior model packet.
  IDENTITY_REVIEW_COMPACT_DIFFERENCES: z.enum(["0", "1"]).optional(),
  // Persist source-bound final identity meanings and distinctions as
  // operational Chapter N-1 context. "0" preserves the old request and
  // publication behavior for A/B; MODEL_AUDIT does not control this ledger.
  IDENTITY_REVIEW_PERSISTENT_CONTEXT: z.enum(["0", "1"]).optional(),
  // Storage only: write each chapter's identity complete-source lists once to
  // reviewed_identity_source_sets and reference them by content hash from
  // reviewed_identity_occurrences. Readers return identical bytes from either
  // form, so no request changes. "0" restores the per-row copies.
  IDENTITY_SOURCE_SETS: z.enum(["0", "1"]).optional(),
  // Resolve contextual mentions without admitting them as reusable names.
  // "0" restores the comparison owner's former naming contract.
  IDENTITY_REVIEW_DESIGNATION_SCOPE: z.enum(["0", "1"]).optional(),
  // Experimental, default off. "1" sends the naming admission and heading
  // calls with the whole chapter source after the constant task prompt (no
  // per-object sourceBlocks), every admission before every heading, so the
  // chapter's naming requests share one reusable prefix.
  IDENTITY_NAMING_CHAPTER_PREFIX: z.enum(["0", "1"]).optional(),
  // Reserve part of the existing agent turn budget for a content final and
  // required evidence/schema correction. "0" restores optional lookups until
  // the full turn ceiling.
  CONTENT_FINAL_PHASE_RESERVE: z.enum(["0", "1"]).optional(),
  // One argument-repair opportunity per assistant batch, not per parallel call.
  AGENT_TOOL_BATCH_REPAIR: z.enum(["0", "1"]).optional(),
  // Read by @lotm/llm parseStructuredContent: a root array of envelope
  // fragments that repeats an earlier fragment's item byte for byte (an answer
  // emitted twice) is refused as schema-invalid and enters the existing
  // repair/retry path instead of being concatenated with every item
  // duplicated. Only that case changes; "0" restores concatenation.
  STRUCTURED_REJECT_REPEATED_FRAGMENTS: z.enum(["0", "1"]).optional(),
  // Read by @lotm/llm parseStructuredContent: an answer text holding two or
  // more complete top-level JSON values that is not a clean newline- or
  // comma-separated sequence (copies apart by spaces, fences or prose) is
  // refused as OLLAMA_STRUCTURED_JSON_INVALID before jsonrepair, which can
  // merge two copies into one corrupted object. "0" restores jsonrepair.
  STRUCTURED_REJECT_MULTIPLE_VALUES: z.enum(["0", "1"]).optional(),
  // Heading paratext guard: source blocks with kind "heading" (chapter titles
  // and similar paratext) stay visible as extraction context but are never
  // extraction targets or gap/recall cues, so a chapter title like
  // "Chapter 42: Butler Klee" cannot mint a titles-only entity that later
  // becomes the canonical resolver target. "0" restores headings as ordinary
  // target blocks for A/B.
  EXTRACT_HEADING_CONTEXT_ONLY: z.enum(["0", "1"]).optional(),
  // Resolver candidate-card v2: exact-match prior cards lead with the stored
  // designation that actually matched (readerHeading demoted to context), and
  // raw semantic distances are replaced with categorical retrieval labels.
  // Prevents the audited wrong-split (ch13 Klein) and wrong-merge (ch12
  // Melissa) classes. "0" restores the v1 cards/prompt/demos for A/B.
  RESOLVER_CARD_V2: z.enum(["0", "1"]).optional(),
  // Same-chapter guard (active only within the v2 arm): a prompt sentence
  // requiring an in-passage identity statement for zero-shared-designation
  // merges, a demonstration teaching the shape, and mechanical signal-strength
  // ordering of the current-card segment. Replay-validated to fix all six
  // audited current-card wrong merges (ch18/20/26/42) while holding every
  // legitimate zero-overlap continuation control. "0" restores plain v2.
  RESOLVER_SAME_CHAPTER_GUARD: z.enum(["0", "1"]).optional(),
  // Exact-designation recall lane in the historian's search_prior_entities: a
  // separate entity_names query on stored normalized_name string equality is
  // unioned ahead of the chapter-ordered substring window (whose LIMIT junk
  // matches like "the" hitting "norTHErn" permanently crowded out the audited
  // ch13 "The Hanged Man" prior), and stopword tokens are dropped from
  // substring recall. Strictly recall-adding retrieval mechanics; the exact-first
  // candidate sort is unchanged. Replay-validated to flip the audited ch13
  // fragmentation. "0" restores the previous lexical-only recall for A/B.
  HISTORIAN_EXACT_DESIGNATION_LANE: z.enum(["0", "1"]).optional(),
  // Match prior facts inside their eligible SQL rows before each 32-row
  // window. "0" restores filtering after the chapter-ordered windows.
  HISTORIAN_QUERY_BEFORE_LIMIT: z.enum(["0", "1"]).optional(),
  // Total order for the historian's vector probe: exact embedding ties break
  // by earliest visible chapter, then document id, so which documents pass
  // the probe LIMIT never depends on heap scan order. "0" restores the
  // distance-only ORDER BY for A/B.
  RETRIEVAL_TOTAL_ORDER: z.enum(["0", "1"]).optional(),
  // Total order for the historian's two lexical name lanes (exact designation
  // and substring): same-chapter names break ties by entity_names.id, so which
  // names pass each lane's LIMIT, and the order the stable card sort keeps for
  // tied cards, never depend on heap scan order. Separate from the vector
  // lane's flag so each A/B stays separable. "0" restores the chapter-only
  // ORDER BY.
  RETRIEVAL_LEXICAL_TOTAL_ORDER: z.enum(["0", "1"]).optional(),
  // Historian vector probe: rank by that total order first, then run the
  // claim-adjudication test on the nearest documents only, falling back to
  // the full statement when it cannot prove the same rows. Same rows by
  // construction; needs RETRIEVAL_TOTAL_ORDER. "0" runs only the former
  // statement.
  SEMANTIC_PROBE_RANK_FIRST: z.enum(["0", "1"]).optional(),
  // Concept-continuation arm (active only within the guarded v2 arm, layered
  // exactly like RESOLVER_SAME_CHAPTER_GUARD): trusted claim-record salience
  // fields (claimCount/claimChapters, mechanical SQL counts) on prior
  // candidate cards, matching constant fields on the demonstration prior
  // cards, one prompt sentence explaining them, and a concept-continuation
  // demonstration. Replay-validated ONLY as the combined pair — fields alone
  // flipped none of the audited failures and the demo alone derailed a
  // control — fixing the single-token concept fragmentation class
  // (ch35 Spectator, ch36 Beyonder, ch45 Nighthawk) with zero over-merges
  // across 11/11 combined-arm runs. "0" restores plain guarded v2.
  RESOLVER_CONCEPT_CONTINUATION: z.enum(["0", "1"]).optional(),
  // Exact-name current-chapter continuation demonstration (active only within
  // the guarded v2 arm): the one worked example the demo set never contained —
  // a later mention continuing an exact-name current-chapter card on plain
  // narrative continuity, with no explicit identity statement. Replay-
  // validated to flip the audited Class B same-chapter duplicate pairs (ch29
  // Mrs. Rochelle, ch42 Klee) under the rebuild configuration, which alone
  // did not close them. "0" removes the demonstration for A/B.
  RESOLVER_CURRENT_CONTINUATION_DEMO: z.enum(["0", "1"]).optional(),
  // Model-classified items compare source-local possession/continuity before
  // choosing identity, in the existing resolver call. "0" restores the old
  // three-field response contract. Person/role requests are unchanged.
  RESOLVER_ITEM_CONTINUITY: z.enum(["0", "1"]).optional(),
  // Ground the item comparison in quoted current-source context. "0" restores
  // the original five-field contract with name-echoing demonstrations.
  RESOLVER_ITEM_SOURCE_EVIDENCE: z.enum(["0", "1"]).optional(),
  // Relationship-edge guards: demote matrix-fused causative predicates
  // (mechanical regex, zero corpus false positives) and model-labeled episodic
  // relationships to observations at wire normalization. Demote-never-drop.
  // "0" disables ONLY the demotion executor - the durability field remains in
  // the wire/format schema, task wording, and demonstrations regardless (the
  // model is always asked for the label; only whether the label is acted on is
  // flagged), so flag-off output differs from pre-guard output by the inert
  // durability field.
  RELATIONSHIP_MATRIX_DEMOTION: z.enum(["0", "1"]).optional(),
  RELATIONSHIP_DURABILITY_DEMOTION: z.enum(["0", "1"]).optional(),
  // Subject-binding sentence in the component-review system prompt
  // (component-review.ts): observation and structured-detail subject
  // correctness is the reviewer's to judge. "0" removes only that sentence.
  CLAIM_GROUNDING_SUBJECT_CHECK: z.enum(["0", "1"]).optional(),
  // Includes a naming/adoption contract in terminal review. "0" removes it;
  // IDENTITY_ENDPOINTS below selects the scoped or legacy wording. Earlier
  // adoption-only validation missed a physical-card endpoint; see the
  // endpoint replay report before using the legacy wording.
  COMPONENT_REVIEW_PERSONA_CONTRACT: z.enum(["0", "1"]).optional(),
  // Require identity of the actual stored endpoints, not merely adoption of
  // their spelling. "0" restores the legacy persona-adoption sentence.
  COMPONENT_REVIEW_IDENTITY_ENDPOINTS: z.enum(["0", "1"]).optional(),
  // Evidence-span ambiguity repair for ENTITY-designation candidates
  // (extract.ts repairContiguousEvidenceQuotes): a designation-attesting
  // quote that occurs MULTIPLE times in its target block used to be rejected
  // outright by hasUniqueExactEvidence (the byte-proven ch3 drop: chunk 0's
  // merged Melissa candidate died because b10 contains "Melissa" twice).
  // Span choice for a designation-attesting quote is mechanical bookkeeping —
  // every occurrence attests the designation equally — so the FIRST
  // occurrence is selected deterministically by expanding the quote forward,
  // code point by code point, until it locates uniquely in the block
  // (mirroring the existing name-based quote repair, which already rewrites
  // entity evidence pointers). Scoped strictly to entity candidates:
  // claims-phase evidence is NOT changed, because a fact-supporting quote's
  // position can matter to what the claim asserts. "0" restores rejection.
  EXTRACT_EVIDENCE_FIRST_OCCURRENCE: z.enum(["0", "1"]).optional(),
  // Ref-collision keep-valid (extract.ts filterDeterministicallySupported):
  // the refCounts===1 cross-phase enforcement used to drop EVERY candidate
  // sharing a ref, including a valid one colliding only with candidates that
  // already fail the deterministic checks (the byte-proven ch3 drop: chunk
  // 1's valid recall Melissa candidate — unique evidence in target block b31
  // — was killed because an invalid primary candidate citing context-only
  // block b25 shared ref new:melissa). When colliding candidates are
  // distinguishable by validity (context-only citation, unlocatable quote,
  // duplicate candidateId — all already deterministically computed), the ref
  // count is taken over the valid candidates only, so the valid member
  // survives under the ref. Two VALID candidates colliding still drop, as
  // today. Pure mechanics: only which member survives changes, never any
  // judgment. "0" restores current behavior.
  EXTRACT_REF_COLLISION_KEEP_VALID: z.enum(["0", "1"]).optional(),
  // Invocation-local handles from independent inventory passes/splits cannot
  // collide before identity review. "0" restores legacy ref reuse/filtering.
  EXTRACT_SCOPED_INVENTORY_REFS: z.enum(["0", "1"]).optional(),
  // Split/phase namespacing (extract.ts namespaceSplitCandidates): a reference
  // field that spells a candidate ID is scoped as an intra-packet reference
  // only when that ID belongs to an ENTITY in the packet (the only candidate
  // IDs any wire normalizer resolves a reference to). A registry ref such as
  // "current:3" that a model also reused as an observation/relationship/detail
  // candidateId stays unchanged instead of being rewritten to a split-scoped
  // ID no registry entry has. Exact string equality only; changes nothing
  // without such a collision. "0" restores the fallback to every candidate ID.
  EXTRACT_SCOPED_ENTITY_CANDIDATE_REFS: z.enum(["0", "1"]).optional(),
  // An extraction output-budget stop goes straight to its fallback (target
  // split or larger budget) instead of three identical re-rolls; a stop with
  // no fallback keeps its retries. Recovery path only: requests are unchanged.
  // "0" restores retry-then-split.
  EXTRACT_SPLIT_BEFORE_RETRY: z.enum(["0", "1"]).optional(),
  // Adaptive one-block split (extract.ts splitExtractionTargetBlocks): when
  // no space lies between 30% and 70% of the block, the fallback cut at the
  // UTF-16 midpoint moves to the start of a surrogate pair it would split, so
  // neither child request carries a lone surrogate. Only a cut that split a
  // pair changes. "0" restores the raw midpoint.
  EXTRACT_SPLIT_CODE_POINT_BOUNDARY: z.enum(["0", "1"]).optional(),
  // Exact same-chapter claim duplicates collapse before component review
  // (same key as the post-review cleanup), so each distinct claim is reviewed
  // once. "0" restores reviewing every copy.
  CLAIM_DEDUPE_BEFORE_REVIEW: z.enum(["0", "1"]).optional(),
  // Snapshot boundary candidates (snapshots.ts collectSnapshotBoundaryInputs):
  // every candidate page's head and claim rows are read in a fixed number of
  // statements with getEntityPage's own steps, and a page that provably
  // selects no claim ids is not built; the previous chapter's summary and key
  // points come from getEntityPageSummary instead of a full page. Inputs,
  // retractions and publications are unchanged. "0" restores a full
  // getEntityPage for every candidate and for the previous page.
  SNAPSHOT_OWNABLE_GATE: z.enum(["0", "1"]).optional(),
  // Coverage adjudication designation check (coverage.ts): a mention is
  // covered by MATCHED_ACCEPTED_CLAIM only when the mention text is an exact
  // normalized designation of an entity the claim is actually bound to.
  // Scope (verified against the code path and the live ch3 corpus): an
  // audit-manifest honesty fix plus a gleaning-gap requiredness upgrade — the
  // manifest stops recording false covered|MATCHED_ACCEPTED_CLAIM rows for
  // misbound claims, and a registry-matched mention such a claim used to
  // cover can now surface REQUIRED targeted-gleaning work. It does NOT force
  // the referent-recall lane (that lane is claim-independent and runs before
  // claims exist); the proposal-side ch3 fix is extract.ts's deterministic
  // filters. "0" restores the prior
  // covered-by-claim adjudication byte-identically.
  COVERAGE_CLAIM_DESIGNATION_MATCH: z.enum(["0", "1"]).optional(),
  // Conjunction guard (concept arm): a conjoined "X and Y" mention is a
  // designation of neither conjunct - return unresolved. Replay-validated
  // 6/6 at 3/3. "0" restores the plain concept prompt.
  RESOLVER_CONJUNCTION_GUARD: z.enum(["0", "1"]).optional(),
  // TODO(resolver arms, 2026-08-12): three further resolver arms were
  // candidate-built and replay-validated against byte-proven ch1-10 audit
  // packets (.replay-resolver-arms.mjs, since removed; see git history;
  // 11-case fixture, all packets cache-
  // HIT the production resolver cache) and NONE converged 3/3 with controls,
  // so no flag is registered and no prompt/demonstration bytes changed:
  // - RESOLVER_TITLE_APPOSITION ("TITLE, ProperName" apposition continues
  //   the just-minted title referent; ch8 Pallas/Duke of Negan split): eight
  //   configurations (clause v1-v3 wordings, two demonstrations in four
  //   orderings/placements) show a strict trade-off — every configuration
  //   that fixes the proper-name side (pallas existing->Duke 3/3) regresses
  //   the title-mention side (duke merges into the brother or parrots a
  //   demonstration handle 3/3), and vice versa.
  // - RESOLVER_PAST_DESIGNATION ("it was called X in the past" continues the
  //   renamed referent; ch6 Keepers of the Seas/Sailor split): clause v1,
  //   dialogue-aware v2, and v2 plus an exact-shape demonstration all left
  //   the decision at new 3/3 even though the Sailor card's excerpt shows
  //   the complete b53-b55 naming/question/confirmation window — the packet
  //   information is proven visible (the card is shown last of 37; the
  //   in-loop prompt/demo channels do not move it).
  // - cross-kind aka magnet (ch9 "Age of the Gods" onto the Feysac
  //   language): the equivalence clause v1 converts the wrong MERGE into a
  //   split (new 3/3, controls hold) but never reaches the same-window
  //   Fourth Epoch card (shown 35/39, all-false signals, excerpt without
  //   the apposition sentence); a handle-namespace sentence and a
  //   search-directing v2 clause failed (v2 restored the magnet merge 3/3).
  // Full per-iteration logs live beside the harness; residual candidate
  // levers are candidate REPRESENTATION (excerpt windows/ordering of deep-
  // tail same-chapter cards), which is Historian retrieval mechanics with
  // its own blast radius, not another prompt clause. The TODO lives here
  // rather than identity-resolution.ts because any byte change there
  // rotates every resolver cache entry via the module fingerprint and
  // breaks byte-proof recomputation against the recorded production caches.
  // Component-kind review (ported codex island): after the accepted identity
  // partition, a focused constrained-format model call reviews the object kind
  // of each eligible component (new roots; prior roots with a generic kind, a
  // specific-kind conflict, or a revision-routed member) and publishes any
  // evidence-backed change as an entity_kind_assignments claim. Fixes kinds
  // frozen at first extraction (Sailor/Seer/Daly stuck "unknown"). Terminal
  // model failures stop before publication.
  // "0" restores the pre-review pipeline byte-for-byte: no island
  // calls, no assignment rows, and the reader helper falls back to
  // internal_kind_hint on an assignment-free corpus.
  COMPONENT_KIND_REVIEW: z.enum(["0", "1"]).optional(),
  // Exact, well-formed citations may accompany an unchanged kind. They remain
  // in the private model receipt/cache, not a new kind-assignment claim.
  // "0" restores rejection of evidence on keep decisions.
  COMPONENT_KIND_KEEP_EVIDENCE: z.enum(["0", "1"]).optional(),
  // Scope clarification for an already-classified potion; the model still
  // owns any kind change. "0" restores the previous prompt byte-for-byte.
  COMPONENT_KIND_POTION_SCOPE: z.enum(["0", "1"]).optional(),
  // Include the identity owner's final accepted occurrence meaning on the
  // kind-review member card when available. "0" restores the former wire.
  COMPONENT_KIND_ACCEPTED_MEANING: z.enum(["0", "1"]).optional(),
  OLLAMA_BASE_URL: z.string().url().default(runtimeDefaults.ollamaBaseUrl),
  OLLAMA_EXTRACTION_MODEL: z
    .string()
    .min(1)
    .default(runtimeDefaults.extractionModel),
  OLLAMA_VISION_MODEL: z
    .string()
    .min(1)
    .default(runtimeDefaults.visionModel),
  OLLAMA_EMBEDDING_MODEL: z
    .string()
    .min(1)
    .default(runtimeDefaults.embeddingModel),
  OLLAMA_EMBEDDING_DIMENSIONS: z.coerce
    .number()
    .int()
    .refine(
      (value) => value === readerEmbeddingDimensions,
      `The database vector contract is fixed at ${readerEmbeddingDimensions} dimensions.`,
    )
    .default(
      runtimeDefaults.embeddingDimensions as typeof readerEmbeddingDimensions,
    ),
}).superRefine((environment, context) => {
  const kindReviewOn = environment.COMPONENT_KIND_REVIEW !== "0";
  if (environment.IDENTITY_HEADING_COLLISION_REVIEW === "1" && kindReviewOn) {
    context.addIssue({
      code: "custom",
      path: ["IDENTITY_HEADING_COLLISION_REVIEW"],
      message: "IDENTITY_HEADING_COLLISION_REQUIRES_KIND_REVIEW_OFF: IDENTITY_HEADING_COLLISION_REVIEW=1 runs only with COMPONENT_KIND_REVIEW=0.",
    });
  }
  if (
    environment.LLM_CHAT_PROVIDER === "vercel-ai-gateway" &&
    !environment.AI_GATEWAY_API_KEY
  ) {
    context.addIssue({
      code: "custom",
      path: ["AI_GATEWAY_API_KEY"],
      message:
        "AI_GATEWAY_API_KEY is required when LLM_CHAT_PROVIDER=vercel-ai-gateway.",
    });
  }
});

export type IngestionConfig = z.infer<typeof environmentSchema>;

/**
 * Flags of rejected experiments whose code is gone, each with where its record
 * is. The schema would drop one silently, so a resumed run whose env still
 * turns one on would change behaviour without a word. Unset and "0" (the off
 * arm, which is what remains) are accepted; anything else is refused.
 */
export const REMOVED_FLAGS: Readonly<Record<string, string>> = {
  IDENTITY_MEANING_REFERENCE_REVIEW:
    'docs/project-history.md, "December 6: meaning-reference review and combined identity-component review fail on inkling"; last code at 55e28f0',
  COMPONENT_REVIEW_EDGE_GROUPS:
    'docs/project-history.md, "December 5, afternoon: queue 7 replays of the refactor branches"; last code at 55e28f0',
  COMPONENT_REVIEW_SINGLE_CALL:
    'docs/project-history.md, "December 4, evening: what a chapter costs, and the first levers" (not adopted) and "December 6: component-review prefix agent on a second chapter" (the arm that reused it, not adopted); last code at d583ef9',
};

export function parseIngestionConfig(
  environment: NodeJS.ProcessEnv,
): IngestionConfig {
  for (const [name, record] of Object.entries(REMOVED_FLAGS)) {
    const value = environment[name];
    if (value !== undefined && value !== "0") {
      throw new Error(`REMOVED_FLAG: ${name} was removed and has no effect; unset it or set it to "0". Record: ${record}.`);
    }
  }
  return environmentSchema.parse(environment);
}

export function getConfig(): IngestionConfig {
  return parseIngestionConfig(process.env);
}
