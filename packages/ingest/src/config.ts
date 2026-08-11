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
  // Claim-grounding gate: a deterministic capitalized-phrase detector routes
  // publishable claims whose reader_text carries designations attested neither
  // by their own evidence quote nor by their cited subjects to a batched model
  // adjudication + repair pass (claim-grounding.ts). Never drops a claim:
  // rejected claims take a detector-verified model revision or publish
  // unchanged with clamped confidence + an audit adjudication. Default ON
  // (undefined -> enabled) so the gate is exercised during testing; "0"
  // bypasses it entirely for an old/new A/B.
  CLAIM_GROUNDING_GATE: z.enum(["0", "1"]).optional(),
  // Persona-adoption identity contract: teaches the claims phase that an
  // in-scene adoption ("Call me X") IS the confirmation same_identity_as
  // requires, banning invented identity predicates. Replay-validated 3/3 on
  // the real Fool/Hanged Man adoption scenes; epithet controls clean. "0"
  // restores the prior task+demonstration.
  EXTRACT_PERSONA_IDENTITY_CONTRACT: z.enum(["0", "1"]).optional(),
  // Conjunction guard (concept arm): a conjoined "X and Y" mention is a
  // designation of neither conjunct - return unresolved. Replay-validated
  // 6/6 at 3/3. "0" restores the plain concept prompt.
  RESOLVER_CONJUNCTION_GUARD: z.enum(["0", "1"]).optional(),
  // Component-kind review (ported codex island): after the accepted identity
  // partition, a focused constrained-format model call reviews the object kind
  // of each eligible component (new roots; prior roots with a generic kind, a
  // specific-kind conflict, or a revision-routed member) and publishes any
  // evidence-backed change as an entity_kind_assignments claim. Fixes kinds
  // frozen at first extraction (Sailor/Seer/Daly stuck "unknown"). Terminal
  // model failures degrade loudly to the extractor/prior kind and never fail
  // the chapter. "0" restores the pre-review pipeline byte-for-byte: no island
  // calls, no assignment rows, and the reader helper falls back to
  // internal_kind_hint on an assignment-free corpus.
  COMPONENT_KIND_REVIEW: z.enum(["0", "1"]).optional(),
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
