import {
  entityKindValues,
  resolutionDesignationKindValues,
  type EntityKind,
} from "@lotm/db";
import { z } from "zod";
import {
  focusedEvidenceCitationSchema,
  focusedEvidenceExactQuoteSchema,
} from "./focused-evidence-contracts";

export const maximumComponentKindSupportingEvidenceSpans = 8;

export const componentKindSourceBlockSchema = z
  .object({
    blockId: z.string().min(1),
    order: z.number().int().nonnegative(),
    text: z.string().min(1),
    startCodePoint: z.number().int().nonnegative(),
    endCodePoint: z.number().int().positive(),
  })
  .strict();

export const acceptedIdentityComponentKindPacketSchema = z
  .object({
    partitionHash: z.string().min(1),
    componentHandle: z.string().min(1),
    kindReviewHandle: z.string().min(1),
    identityRoot: z
      .object({
        source: z.enum(["new", "prior"]),
        reference: z.string().min(1),
        preferredName: z.string().min(1),
      })
      .strict(),
    priorOrInitialKind: z.enum(entityKindValues),
    members: z
      .array(
        z
          .object({
            referentHandle: z.string().min(1),
            sourceOrder: z.number().int().nonnegative(),
            evidenceCandidateId: z.string().min(1),
            designation: z.string().min(1),
            designationKind: z.enum(resolutionDesignationKindValues),
            candidateKind: z.enum(entityKindValues),
            targetBlockId: z.string().min(1),
            designationEvidenceQuote: focusedEvidenceExactQuoteSchema,
            // Identity-owner context only; citations still resolve to sourceBlocks.
            currentMeaning: z.string().min(1).optional(),
            sourceBlocks: z.array(componentKindSourceBlockSchema).min(1),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export const acceptedComponentKindReviewPartitionSchema = z
  .object({
    status: z.literal("accepted"),
    partitionHash: z.string().min(1),
    requiredComponents: z.array(acceptedIdentityComponentKindPacketSchema),
  })
  .strict();

type DeepReadonly<Value> = Value extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : Value extends object
    ? { readonly [Key in keyof Value]: DeepReadonly<Value[Key]> }
    : Value;

export type AcceptedIdentityComponentKindPacket = DeepReadonly<
  z.infer<typeof acceptedIdentityComponentKindPacketSchema>
>;
export type AcceptedComponentKindReviewPartition = DeepReadonly<
  z.infer<typeof acceptedComponentKindReviewPartitionSchema>
>;

export const componentKindEvidenceCitationSchema =
  focusedEvidenceCitationSchema;

export const componentKindEvidenceRoleSchema = z.enum([
  "primary",
  "supporting",
]);
export type ComponentKindEvidenceRole = z.infer<
  typeof componentKindEvidenceRoleSchema
>;

export function componentKindEvidenceListSchema<
  const CitationShape extends z.ZodRawShape,
>(citationSchema: z.ZodObject<CitationShape>) {
  return z
    .array(
      z
        .object({
          role: componentKindEvidenceRoleSchema,
          ...citationSchema.shape,
        })
        .strict(),
    )
    .max(maximumComponentKindSupportingEvidenceSpans + 1);
}

export const componentKindReviewWireDecisionSchema = z
  .object({
    kind: z.enum(entityKindValues),
    evidence: componentKindEvidenceListSchema(
      componentKindEvidenceCitationSchema,
    ).optional(),
    rationale: z.string().trim().min(1).max(1_200),
  })
  .strict();

export type ComponentKindReviewWireDecision = z.infer<
  typeof componentKindReviewWireDecisionSchema
>;

export type ComponentKindBoundaryConflictCode =
  | "PACKET_INVALID"
  | "PARTITION_HASH_MISMATCH"
  | "DUPLICATE_COMPONENT_HANDLE"
  | "DUPLICATE_IDENTITY_ROOT"
  | "DUPLICATE_REFERENT_HANDLE"
  | "DUPLICATE_EVIDENCE_CANDIDATE"
  | "KIND_REVIEW_HANDLE_OUTSIDE_COMPONENT"
  | "SOURCE_BLOCK_RANGE_INVALID"
  | "SOURCE_BLOCK_DUPLICATE"
  | "SOURCE_BLOCK_CONFLICT"
  | "TARGET_SOURCE_MISSING"
  | "DESIGNATION_EVIDENCE_INVALID";

export class ComponentKindBoundaryConflictError extends Error {
  readonly name = "ComponentKindBoundaryConflictError";

  constructor(
    readonly code: ComponentKindBoundaryConflictCode,
    readonly componentHandle: string | null = null,
    cause?: unknown,
  ) {
    super(
      `COMPONENT_KIND_REVIEW_BOUNDARY_${code}`,
      cause === undefined ? undefined : { cause },
    );
  }
}

export type ComponentKindDecisionValidationCode =
  | "CHANGED_KIND_EVIDENCE_REQUIRED"
  | "UNCHANGED_KIND_EVIDENCE_FORBIDDEN"
  | "CHANGED_KIND_UNKNOWN"
  | "EVIDENCE_PROVENANCE_INVALID"
  | "EVIDENCE_NOT_EXACT"
  | "EVIDENCE_DUPLICATE"
  | "EVIDENCE_ROLE_CARDINALITY_INVALID";

export class ComponentKindDecisionValidationError extends Error {
  readonly name = "ComponentKindDecisionValidationError";

  constructor(readonly code: ComponentKindDecisionValidationCode) {
    super(`COMPONENT_KIND_REVIEW_${code}`);
  }
}

export function assertComponentKindDecisionContract(input: {
  priorOrInitialKind: EntityKind;
  allowUnchangedEvidence?: boolean;
  decision: {
    kind: EntityKind;
    evidence?: readonly { role: ComponentKindEvidenceRole }[];
  };
}) {
  const evidence = input.decision.evidence ?? [];
  if (input.decision.kind === input.priorOrInitialKind) {
    if (evidence.length > 0 && input.allowUnchangedEvidence === false) {
      throw new ComponentKindDecisionValidationError(
        "UNCHANGED_KIND_EVIDENCE_FORBIDDEN",
      );
    }
    if (evidence.length === 0) return;
  } else if (input.decision.kind === "unknown") {
    throw new ComponentKindDecisionValidationError(
      "CHANGED_KIND_UNKNOWN",
    );
  }
  if (evidence.length === 0) {
    throw new ComponentKindDecisionValidationError(
      "CHANGED_KIND_EVIDENCE_REQUIRED",
    );
  }
  const primaryCount = evidence.filter(
    (citation) => citation.role === "primary",
  ).length;
  if (
    primaryCount !== 1 ||
    evidence.length - primaryCount > maximumComponentKindSupportingEvidenceSpans
  ) {
    throw new ComponentKindDecisionValidationError(
      "EVIDENCE_ROLE_CARDINALITY_INVALID",
    );
  }
}

export interface ReviewedComponentKindDecision {
  partitionHash: string;
  componentFingerprint: string;
  componentHandle: string;
  kindReviewHandle: string;
  sourceOrder: number;
  disposition: "keep" | "set";
  kind: EntityKind;
  evidenceReferentHandle: string | null;
  evidenceCandidateId: string | null;
  evidenceBlockId: string | null;
  evidenceQuote: string | null;
  supportingEvidence: Array<{
    referentHandle: string;
    evidenceCandidateId: string;
    blockId: string;
    exactQuote: string;
  }>;
  rationale: string;
  cacheHit: boolean;
}

export interface ComponentKindReviewResult {
  partitionHash: string;
  decisionSetHash: string;
  decisions: ReviewedComponentKindDecision[];
}
