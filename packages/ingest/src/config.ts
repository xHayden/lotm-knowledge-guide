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
  // Observational pilot only. Explicit prefix bounds external data sharing;
  // absence of the opt-in, key, or boundary performs no remote work.
  JEV_CLAIM_SHADOW: z.enum(["0", "1"]).optional(),
  JEV_SHADOW_THROUGH_CHAPTER: z.coerce.number().int().positive().optional(),
  JEV_SHADOW_CHAPTER_REQUEST_BYTES: z.coerce.number().int().positive().optional(),
  // Authoritative reviews must finish successfully. "0" restores the legacy
  // accept-all/resolver-draft/keep-kind fallbacks and legacy retry behavior.
  SEMANTIC_REVIEW_FAIL_CLOSED: z.enum(["0", "1"]).optional(),
  // Cache every bounded source block the component owner may inspect, including
  // adjacent context. "0" restores the legacy target-block-only cache inputs.
  COMPONENT_REVIEW_CONTEXT_CACHE: z.enum(["0", "1"]).optional(),
  // Component review is the sole claim owner, with the bound subject kept
  // beside evidence. "0" restores its old request and the legacy post-review
  // grounding verifier, repair and lexical veto for A/B.
  COMPONENT_REVIEW_OWNS_GROUNDING: z.enum(["0", "1"]).optional(),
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
  // Accepted identity mentions have one owner. "0" restores the downstream
  // entity/designation review and legacy mention/orphan cleanup for A/B.
  IDENTITY_OWNS_MENTIONS: z.enum(["0", "1"]).optional(),
  // Route exact self-edge proposals into unchanged observations for the same
  // component owner. "0" restores the former resolved-prior self-edge filter.
  SELF_RELATIONSHIP_AS_OBSERVATION: z.enum(["0", "1"]).optional(),
  // One prior-object handle across the chapter review. "0" restores scoped
  // pN cards plus separate hashed prior roots, without changing candidate sets.
  IDENTITY_REVIEW_SHARED_PRIOR_HANDLES: z.enum(["0", "1"]).optional(),
  // Review one referent through explicit same-object comparisons. "0" restores
  // the whole-chapter mutable-partition review and its original model requests.
  IDENTITY_REVIEW_COMPARISONS: z.enum(["0", "1"]).optional(),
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
  // Inside batched mode: the window request shape. "full" (default) keeps the
  // growing conversation; "decided" sends each window as one turn with a
  // compact list of earlier decisions (bounded prompt); "compact" also asks
  // for cmp rows only for same/uncertain candidates. Experimental arms.
  IDENTITY_BATCHED_REQUEST: z.enum(["full", "decided", "compact"]).optional(),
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
  // Resolve contextual mentions without admitting them as reusable names.
  // "0" restores the comparison owner's former naming contract.
  IDENTITY_REVIEW_DESIGNATION_SCOPE: z.enum(["0", "1"]).optional(),
  // Reserve part of the existing agent turn budget for a content final and
  // required evidence/schema correction. "0" restores optional lookups until
  // the full turn ceiling.
  CONTENT_FINAL_PHASE_RESERVE: z.enum(["0", "1"]).optional(),
  // One argument-repair opportunity per assistant batch, not per parallel call.
  AGENT_TOOL_BATCH_REPAIR: z.enum(["0", "1"]).optional(),
  // A failed proposal pass is not an empty successful inventory. "0" restores
  // the legacy empty-pass fallback and shorter timeout retry cap.
  EXTRACT_FAIL_CLOSED: z.enum(["0", "1"]).optional(),
  // A valid unresolved grounding rejection blocks private-chapter publication;
  // "0" restores publishing the original claim with reduced confidence.
  CLAIM_GROUNDING_BLOCK_UNRESOLVED: z.enum(["0", "1"]).optional(),
  // Changed wording returns to the existing component owner before publication.
  // "0" restores unverified grounding revisions for A/B.
  CLAIM_GROUNDING_VERIFY_REVISIONS: z.enum(["0", "1"]).optional(),
  // Editorial optimization feature flag. Default ON (undefined -> enabled) so the
  // new implementation is exercised during testing; set to "0" to fall back to
  // the prior per-sentence implementation for a head-to-head comparison before we
  // delete the loser. See snapshots.ts.
  // (Reuse-when-unchanged was investigated and NOT added: entities with no new
  // claim are already skipped, and a changed entity needs a fresh chapterUpdate,
  // so the writer can't be skipped without first splitting it — deferred.)
  EDITORIAL_VERIFIER_BATCH: z.enum(["0", "1"]).optional(),
  // Gates the ownable-claims projection population (which entities get generated
  // overviews + retraction of stale contextual-only snapshots). "0" restores the
  // legacy any-current-claim population for A/B. The summary-CONTENT owned-only
  // rules are unconditional correctness, not gated.
  EDITORIAL_OWNED_ONLY: z.enum(["0", "1"]).optional(),
  // Safe subject-first inverse rendering of incoming relationship edges at
  // pageClaims: a default-deny predicate template map re-voices an incoming
  // edge ("Wendy Smyrin is the owner of Smyrin Bakery.") as a copular
  // subject-defining statement ("Smyrin Bakery is owned or operated by Wendy
  // Smyrin.") so entities known only through such edges can ground an
  // overview. Templates are fixed strings gated on mechanical checks (predicate
  // allowlist + the edge text naming the subject); the ownable-claims gate
  // itself is unchanged. "0" restores contextual-only rendering for A/B.
  EDITORIAL_SAFE_INVERSE: z.enum(["0", "1"]).optional(),
  // Rich cumulative summaries: mass-scaled unit budgets (6 -> up to 14 with
  // claim history), arc-coverage + previous-summary continuity planner
  // guidance, multi-claim units (up to 4), and compact multi-sentence unit
  // realizations (one to three sentences) verified per-unit against the
  // unit's own evidence. Fixes the one-line surface-fact leads on deep
  // entities (Klein at ch155 = three sentences of recent trivia). "0"
  // restores the legacy one-sentence-per-unit contract byte-for-byte.
  EDITORIAL_RICH_SUMMARY: z.enum(["0", "1"]).optional(),
  // Presentation-writer claim slate filtered through the SAME
  // isOwnableEditorialClaim gate its planner sibling received after the
  // fabricated-other-topic-summary failure (snapshots.ts). Without it a
  // foreign contextual claim — whose ownership fields the writer packet
  // strips — can supply the "stable distinguishing attribute" a contextual
  // title requires, qualifying a generic-named topic with another topic's
  // fact. Selection only; the model still judges wording. "0" restores the
  // unfiltered slate for A/B.
  EDITORIAL_PRESENTATION_OWNED_ONLY: z.enum(["0", "1"]).optional(),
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
  // substring recall (mirroring the read-side NAME_UNION_STOPWORDS
  // precedent). Strictly recall-adding retrieval mechanics; the exact-first
  // candidate sort is unchanged. Replay-validated to flip the audited ch13
  // fragmentation. "0" restores the previous lexical-only recall for A/B.
  HISTORIAN_EXACT_DESIGNATION_LANE: z.enum(["0", "1"]).optional(),
  // Match prior facts inside their eligible SQL rows before each 32-row
  // window. "0" restores filtering after the chapter-ordered windows.
  HISTORIAN_QUERY_BEFORE_LIMIT: z.enum(["0", "1"]).optional(),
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
  // Legacy gate, used only with COMPONENT_REVIEW_OWNS_GROUNDING=0:
  // a deterministic capitalized-phrase detector routes
  // publishable claims whose reader_text carries designations attested neither
  // by their own evidence quote nor by their cited subjects to a batched model
  // adjudication + repair pass (claim-grounding.ts). Never drops a claim:
  // rejected claims take an eligible model revision or block publication
  // (confidence-clamping requires its separate explicit rollback flag).
  // "0" bypasses this legacy gate even in the rollback arm.
  CLAIM_GROUNDING_GATE: z.enum(["0", "1"]).optional(),
  // Inverse-binding arm of the grounding gate (claim-grounding.ts): the
  // forward detector is structurally blind to a claim whose readerText is
  // fully covered by its own quote but filed under the WRONG entity (the
  // audited ch3 Melissa class published at confidence 1 with no
  // adjudication). A second deterministic router flags claims whose
  // readerText leads with another registry entity's exact attested
  // designation while never naming the bound entity and routes them to a
  // neutral subject-binding model verdict; a misbound verdict clamps
  // confidence and records an audit adjudication — never a drop, never a
  // deterministic rebinding. "0" restores the pre-subject-check gate
  // byte-for-byte.
  CLAIM_GROUNDING_SUBJECT_CHECK: z.enum(["0", "1"]).optional(),
  // Persona-adoption identity contract: teaches the claims phase that an
  // in-scene adoption ("Call me X") IS the confirmation same_identity_as
  // requires, banning invented identity predicates. Replay-validated 3/3 on
  // the real Fool/Hanged Man adoption scenes; epithet controls clean. "0"
  // restores the prior task+demonstration.
  EXTRACT_PERSONA_IDENTITY_CONTRACT: z.enum(["0", "1"]).optional(),
  // Includes a naming/adoption contract in terminal review. "0" removes it;
  // IDENTITY_ENDPOINTS below selects the scoped or legacy wording. Earlier
  // adoption-only validation missed a physical-card endpoint; see the
  // endpoint replay report before using the legacy wording.
  COMPONENT_REVIEW_PERSONA_CONTRACT: z.enum(["0", "1"]).optional(),
  // Require identity of the actual stored endpoints, not merely adoption of
  // their spelling. "0" restores the legacy persona-adoption sentence.
  COMPONENT_REVIEW_IDENTITY_ENDPOINTS: z.enum(["0", "1"]).optional(),
  // Extraction task-string contract symmetry (extract.ts): mirrors contract
  // clauses that existed in only one sibling task into the RECALL claim
  // channels (claim_recall, targeted_gleaning) that emit the same claim
  // shapes — pronoun/possessive binding, structured-detail participant
  // endpoints, readerText self-containment, suspected-identity and
  // persona-adoption identity contracts, durability definitions,
  // epistemic-uncertainty preservation, undifferentiated-class endpoint and
  // cause-fusion guards. Scope pruned to the recall lanes by the 2026-08
  // replay battery: the observations binding-clause arm FAILED 3/3 (the
  // misbound-Melissa class persists while the referent lacks a registry
  // handle) and the observations sufficiency/span clauses caused multi-fact
  // row consolidation (-31% gross count) plus a nondeterministic control
  // flip, so observations, relationships_details, and entities_recall keep
  // their production bytes on BOTH arms; the recall-lane clause sets passed
  // their controls 3/3. Each clause is a separate appended or spliced
  // sentence for per-clause bisection. "0" restores every task string
  // byte-identically (pinned against extract-contract-symmetry.frozen.json).
  EXTRACT_CONTRACT_SYMMETRY: z.enum(["0", "1"]).optional(),
  // Recall-proposal correspondence TELEMETRY (extract.ts). Demoted from
  // wire-schema enforcement by the 2026-08 replay battery: enforcement failed
  // 0/3 (over-captured sentence-initial census gap strings such as "When Zhou
  // Mingrui" can never be accounted by a well-formed candidate, so the repair
  // ladder exhausted terminally and the whole recall pass degraded to empty —
  // strictly worse than production), and the byte-proven ch3 cache
  // contradicts the enforcement premise: both ch3 recall responses DID emit a
  // well-formed Melissa candidate; her registry absence was caused downstream
  // by the two deterministic drops now gated by
  // EXTRACT_EVIDENCE_FIRST_OCCURRENCE and EXTRACT_REF_COLLISION_KEEP_VALID
  // below. What remains here is post-parse observability only: one
  // {stage:"recall_proposal_unaccounted"} log line per referent_proposed gap
  // whose normalized mention text no emitted candidate accounts for
  // mechanically (coverage.ts normalizeMention on both sides). It never fails
  // validation, never repairs, never changes any output. "0" silences the
  // telemetry.
  EXTRACT_RECALL_PROPOSAL_VERIFIED: z.enum(["0", "1"]).optional(),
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
  // An extraction output-budget stop goes straight to its fallback (target
  // split or larger budget) instead of three identical re-rolls; a stop with
  // no fallback keeps its retries. Recovery path only: requests are unchanged.
  // "0" restores retry-then-split.
  EXTRACT_SPLIT_BEFORE_RETRY: z.enum(["0", "1"]).optional(),
  // Exact same-chapter claim duplicates collapse before component review
  // (same key as the post-review cleanup), so each distinct claim is reviewed
  // once. "0" restores reviewing every copy.
  CLAIM_DEDUPE_BEFORE_REVIEW: z.enum(["0", "1"]).optional(),
  // Coverage adjudication designation check (coverage.ts): a mention is
  // covered by MATCHED_ACCEPTED_CLAIM only when the mention text is an exact
  // normalized designation of an entity the claim is actually bound to.
  // Scope (verified against the code path and the live ch3 corpus): an
  // audit-manifest honesty fix plus a gleaning-gap requiredness upgrade — the
  // manifest stops recording false covered|MATCHED_ACCEPTED_CLAIM rows for
  // misbound claims, and a registry-matched mention such a claim used to
  // cover can now surface REQUIRED targeted-gleaning work. It does NOT force
  // the referent-recall lane (that lane is claim-independent and runs before
  // claims exist); the proposal-side ch3 fix is
  // EXTRACT_RECALL_PROPOSAL_VERIFIED above. "0" restores the prior
  // covered-by-claim adjudication byte-identically.
  COVERAGE_CLAIM_DESIGNATION_MATCH: z.enum(["0", "1"]).optional(),
  // Byte-identical duplicate suppression at the publication boundary
  // (ingest.ts): a claim is skipped only when an already-inserted claim in
  // the same chapter batch has a byte-identical claim-shape tuple —
  // normalized reader_text, evidence span, and bound entities, plus the
  // relationship predicate/durability with ORDERED endpoints and any
  // structured-detail content fields (detailKind/amount/unit/position), so
  // different predicates, asymmetric-edge directions, and typed detail
  // content are never collapsed. Pure string equality, no model judgment,
  // nothing published is removed. "0" restores the previous
  // publish-everything behavior byte-identically.
  PUBLISH_DUPLICATE_SKIP: z.enum(["0", "1"]).optional(),
  // Conjunction guard (concept arm): a conjoined "X and Y" mention is a
  // designation of neither conjunct - return unresolved. Replay-validated
  // 6/6 at 3/3. "0" restores the plain concept prompt.
  RESOLVER_CONJUNCTION_GUARD: z.enum(["0", "1"]).optional(),
  // TODO(resolver arms, 2026-08-12): three further resolver arms were
  // candidate-built and replay-validated against byte-proven ch1-10 audit
  // packets (.replay-resolver-arms.mjs, 11-case fixture, all packets cache-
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
  // model failures stop before publication unless SEMANTIC_REVIEW_FAIL_CLOSED=0.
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
  // Zero-published-snapshot recovery: an entity whose snapshot publication
  // failed at an earlier boundary re-enters the projection population at every
  // later boundary until a snapshot publishes (closes the 7/308 black hole
  // from the 50/50 run). "0" restores the changed-entities-only population.
  SNAPSHOT_ZERO_PUBLISHED_RETRY: z.enum(["0", "1"]).optional(),
  // Descriptor-headed entities ("Klein's mother"): publish snapshots under
  // the heading's own designation row when no reader-visible proper name
  // exists yet, instead of failing SNAPSHOT_PRESENTATION_NAME_MISSING forever.
  // Page headings self-correct at read time once a proper name is attested;
  // the presentation row regenerates at the next ownable-claim boundary.
  // "0" restores the name-required behavior.
  SNAPSHOT_PROVISIONAL_TITLE: z.enum(["0", "1"]).optional(),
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

export function parseIngestionConfig(
  environment: NodeJS.ProcessEnv,
): IngestionConfig {
  return environmentSchema.parse(environment);
}

export function getConfig(): IngestionConfig {
  return parseIngestionConfig(process.env);
}
