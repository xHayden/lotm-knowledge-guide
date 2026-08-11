export const readerEmbeddingDimensions = 1024 as const;

export const historianToolNameValues = [
  "search_prior_entities",
  "get_prior_entity_facts",
  "get_prior_neighbors",
] as const;

export type HistorianToolName =
  (typeof historianToolNameValues)[number];

export const entityKindValues = [
  "term",
  "person",
  "identity",
  "place",
  "organization",
  "event",
  "item",
  "artifact",
  "material",
  "deity",
  "mythical_figure",
  "pathway",
  "sequence",
  "potion",
  "ability",
  "recipe",
  "ingredient",
  "ritual",
  "requirement",
  "species",
  "creature",
  "document",
  "language",
  "symbol",
  "currency",
  "measurement",
  "other",
  "unknown",
] as const;

export const epistemicStatusValues = [
  "observed",
  "claimed",
  "rumored",
  "deduced",
  "confirmed",
  "disputed",
] as const;

export const importanceValues = [
  "context",
  "notable",
  "critical",
] as const;

export const structuredDetailKindValues = [
  "classification",
  "definition",
  "event_participant",
  "event_cause",
  "event_consequence",
  "event_outcome",
  "place_parent",
  "place_origin",
  "organization_membership",
  "organization_role",
  "ownership",
  "possession",
  "creation",
  "use",
  "transfer",
  "destruction",
  "title",
  "domain",
  "symbol",
  "pathway_sequence",
  "pathway_compatibility",
  "recipe_ingredient",
  "recipe_quantity",
  "recipe_instruction",
  "recipe_substitution",
  "ritual_prerequisite",
  "ritual_step",
  "ritual_risk",
  "ritual_result",
  "ability_effect",
  "ability_cost",
  "ability_limit",
  "ability_countermeasure",
  "other",
] as const;

export const claimKindValues = [
  "entity_kind",
  "entity_name",
  "entity_presentation",
  "observation",
  "relationship",
  "structured_detail",
  "snapshot",
  "image_annotation",
] as const;

export const claimActionValues = [
  "publish",
  "retract",
  "supersede",
] as const;

export const identityPredicateValues = [
  "is_identity_of",
  "same_identity_as",
  // Historical extraction spelling retained so already-published confirmed
  // edges participate in the same reader identity component.
  "is_same_as",
] as const;

export function isIdentityPredicate(
  value: string,
): value is IdentityPredicate {
  return (identityPredicateValues as readonly string[]).includes(value);
}

export const modelRoleValues = [
  "extraction",
  "validation",
  "vision",
  "embedding",
  "snapshot",
] as const;

export const promptRoleValues = [
  "extraction",
  "validation",
  "snapshot",
  "vision_caption",
  "identity_resolution",
] as const;

export const searchDocumentKindValues = [
  "entity_name",
  "observation",
  "relationship",
  "structured_detail",
  "snapshot",
  "image_caption",
] as const;

export const coverageProtocolValues = [
  "entity_inventory",
  "entity_recall",
  "entity_merge",
  "observations",
  "relationships_details",
  "claim_recall",
  "relationship_recall",
  "semantic_validation",
  "claim_ownership",
  "targeted_gleaning",
] as const;

export const coverageWorkStateValues = [
  "running",
  "completed",
  "failed",
] as const;

export const mentionDetectorValues = [
  "deterministic_capitalized",
  "accepted_entity",
  "accepted_alias",
  "prior_resolution",
  "corpus_candidate",
] as const;

export const mentionDispositionValues = [
  "covered",
  "excluded",
  "unresolved",
  "quarantined",
] as const;

export const entityResolutionDecisionValues = [
  "existing",
  "new",
  "unresolved",
] as const;

export const resolutionDesignationKindValues = [
  "name",
  "alias",
  "title",
  "translation",
  "provisional",
] as const;

export const entityResolutionReasonValues = [
  "model_decision",
  "resolver_unavailable",
  "decision_omitted",
  "decision_conflicting",
  "decision_contract_invalid",
  "selected_candidate_invalid",
  "selected_target_unavailable",
] as const;

export type EntityKind = (typeof entityKindValues)[number];
export type EpistemicStatus = (typeof epistemicStatusValues)[number];
export type Importance = (typeof importanceValues)[number];
export type StructuredDetailKind =
  (typeof structuredDetailKindValues)[number];
export type ClaimKind = (typeof claimKindValues)[number];
export type ClaimAction = (typeof claimActionValues)[number];
export type IdentityPredicate =
  (typeof identityPredicateValues)[number];
export type ModelRole = (typeof modelRoleValues)[number];
export type PromptRole = (typeof promptRoleValues)[number];
export type SearchDocumentKind =
  (typeof searchDocumentKindValues)[number];
export type CoverageProtocol = (typeof coverageProtocolValues)[number];
export type CoverageWorkState = (typeof coverageWorkStateValues)[number];
export type MentionDetector = (typeof mentionDetectorValues)[number];
export type MentionDisposition =
  (typeof mentionDispositionValues)[number];
export type EntityResolutionDecision =
  (typeof entityResolutionDecisionValues)[number];
export type ResolutionDesignationKind =
  (typeof resolutionDesignationKindValues)[number];
export type EntityResolutionReason =
  (typeof entityResolutionReasonValues)[number];
