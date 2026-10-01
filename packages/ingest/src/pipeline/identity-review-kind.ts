import { entityKindValues, type EntityKind } from "@lotm/db";
import { z } from "zod";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import { sha256 } from "../lib/hash";
import {
  ComponentKindBoundaryConflictError,
  ComponentKindDecisionValidationError,
  reviewAcceptedIdentityComponentKinds,
  type AcceptedComponentKindReviewPartition,
  type ComponentKindReviewResult,
  type ReviewedComponentKindDecision,
} from "./component-kind-review";
import { locateExactEvidenceSpan } from "./evidence";
import type {
  ChapterAssignmentDecision,
  ChapterAssignmentReviewItem,
} from "./identity-review";

// Structural view of the identity review's target union; the prior arm carries
// the persistent candidate handle plus the prior corpus kind used as the
// review baseline.
type AssignmentTarget =
  ChapterAssignmentReviewItem["targets"] extends Map<string, infer Target>
    ? Target
    : never;
export type KindReviewPriorTarget = Extract<
  AssignmentTarget,
  { kind: "prior_candidate" }
>;

export const reviewedEntityKindSchema = z.enum(entityKindValues);

export const maximumSupportingKindEvidenceSpans = 8;
const reviewedEntityKindSupportingEvidenceSchema = z.object({
  referentHandle: z.string().min(1),
  blockId: z.string().min(1),
  exactQuote: z.string().trim().min(1).max(600),
});

export const reviewedEntityKindDecisionSchema = z.object({
  referentHandle: z.string().min(1),
  kind: reviewedEntityKindSchema,
  evidenceReferentHandle: z.string().min(1).nullable(),
  evidenceBlockId: z.string().min(1).nullable(),
  evidenceQuote: z.string().trim().min(1).max(600).nullable(),
  supportingEvidence: z
    .array(reviewedEntityKindSupportingEvidenceSchema)
    .max(maximumSupportingKindEvidenceSpans)
    .default([]),
  rationale: z.string().trim().min(1),
});

export type ReviewedEntityKindDecision = z.infer<
  typeof reviewedEntityKindDecisionSchema
>;

/** One publishable evidence-backed kind change, keyed by resolved root ref. */
export interface ReviewedEntityKindAssignment {
  entityRef: string;
  kind: EntityKind;
  evidenceCandidateId: string;
  blockId: string;
  evidenceQuote: string;
  supportingEvidence: Array<{
    referentHandle: string;
    evidenceCandidateId: string;
    blockId: string;
    exactQuote: string;
  }>;
  rationale: string;
  source: "new_object" | "prior_refinement";
}

export function entityKindIsGeneric(kind: EntityKind) {
  return kind === "unknown" || kind === "other";
}

const maximumKindReviewAdjacentBlocks = 3;

function kindReviewSourceBlocks(
  blocks: readonly SourceBlock[],
  blockIndexById: ReadonlyMap<string, number>,
  targetBlockId: string,
) {
  const targetBlockIndex = blockIndexById.get(targetBlockId);
  if (targetBlockIndex === undefined) return null;
  return blocks.slice(
    Math.max(0, targetBlockIndex - maximumKindReviewAdjacentBlocks),
    targetBlockIndex + maximumKindReviewAdjacentBlocks + 1,
  );
}

/**
 * Referents whose final working decision differs from the resolver draft. A
 * revision-routed member marks its whole component eligible for kind review
 * even when the prior kind is specific and unconflicted.
 */
export function identityRevisionRoutedReferentHandles(
  draftDecisions: readonly ChapterAssignmentDecision[],
  workingDecisions: readonly ChapterAssignmentDecision[],
) {
  const workingByHandle = new Map(
    workingDecisions.map((decision) => [decision.referentHandle, decision]),
  );
  return new Set(
    draftDecisions.flatMap((draft) => {
      const working = workingByHandle.get(draft.referentHandle);
      return !working ||
        working.decision !== draft.decision ||
        working.targetHandle !== draft.targetHandle ||
        working.designationKind !== draft.designationKind
        ? [draft.referentHandle]
        : [];
    }),
  );
}

/**
 * Mirror of the identity review's partition grouping, extended with the kind
 * routing state the component-kind review needs. Kept local to the adapter so
 * the model-visible partition projection inside identity-review.ts stays
 * byte-identical.
 */
export function kindReviewPartitionComponents(
  items: readonly ChapterAssignmentReviewItem[],
  decisions: readonly ChapterAssignmentDecision[],
  priorObjectHandle: (target: KindReviewPriorTarget) => string,
  revisionRoutedReferentHandles: ReadonlySet<string> = new Set(),
) {
  const itemByHandle = new Map(
    items.map((item) => [item.handle, item] as const),
  );
  const decisionByHandle = new Map(
    decisions.map((decision) => [decision.referentHandle, decision]),
  );
  const rootFor = (referentHandle: string) => {
    let currentHandle = referentHandle;
    const seen = new Set<string>();
    for (;;) {
      if (seen.has(currentHandle)) {
        return {
          source: "invalid" as const,
          targetHandle: currentHandle,
        };
      }
      seen.add(currentHandle);
      const item = itemByHandle.get(currentHandle);
      const decision = decisionByHandle.get(currentHandle);
      if (!item || !decision) {
        return {
          source: "invalid" as const,
          targetHandle: currentHandle,
        };
      }
      if (decision.decision === "new") {
        return {
          source: "new" as const,
          targetHandle: currentHandle,
        };
      }
      if (decision.decision === "unresolved") {
        return {
          source: "unresolved" as const,
          targetHandle: currentHandle,
        };
      }
      const target = decision.targetHandle
        ? item.targets.get(decision.targetHandle)
        : undefined;
      if (!target) {
        return {
          source: "invalid" as const,
          targetHandle: currentHandle,
        };
      }
      if (target.kind === "prior_candidate") {
        return {
          source: "prior_corpus" as const,
          targetHandle: priorObjectHandle(target),
          name: target.name,
          kind: target.objectKind as EntityKind,
        };
      }
      currentHandle = target.referentHandle;
    }
  };
  const components = new Map<
    string,
    {
      root: ReturnType<typeof rootFor>;
      members: Array<{
        referentHandle: string;
        designation: string;
        designationKind: string | null;
        objectKind: EntityKind;
        exactEvidence: {
          blockId: string;
          evidenceQuote: string;
        };
      }>;
    }
  >();
  for (const item of items) {
    const root = rootFor(item.handle);
    const key = `${root.source}\0${root.targetHandle}`;
    const component = components.get(key) ?? { root, members: [] };
    component.members.push({
      referentHandle: item.handle,
      designation: item.assignment.entity.preferredName,
      designationKind:
        decisionByHandle.get(item.handle)?.designationKind ?? null,
      objectKind: item.assignment.entity.kind as EntityKind,
      exactEvidence: {
        blockId: item.assignment.entity.blockId,
        evidenceQuote: item.assignment.entity.evidenceQuote,
      },
    });
    components.set(key, component);
  }
  return [...components.values()].map((component) => {
    const candidateKinds = [
      ...new Set(
        component.members
          .map((member) => member.objectKind)
          .filter((kind) => kind !== "unknown"),
      ),
    ];
    // Deliberate v3 deviation from the donor: a NEW root's review baseline is
    // the same deterministic member-kind collapse materialization publishes
    // (one agreed specific kind, else unknown) instead of a flat "unknown".
    // A keep decision therefore preserves today's extractor-derived kind, and
    // only an evidence-backed change replaces it — the extractor kind stays
    // the floor, never regressed to unknown by a keep.
    const specificKinds = new Set(
      component.members
        .map((member) => member.objectKind)
        .filter((kind) => !entityKindIsGeneric(kind)),
    );
    const baseKind: EntityKind =
      component.root.source === "prior_corpus"
        ? component.root.kind
        : specificKinds.size === 1
          ? [...specificKinds][0]!
          : "unknown";
    const priorSpecificKindConflict =
      component.root.source === "prior_corpus" &&
      !entityKindIsGeneric(baseKind) &&
      candidateKinds.some((kind) => kind !== baseKind);
    const revisionRouted = component.members.some((member) =>
      revisionRoutedReferentHandles.has(member.referentHandle),
    );
    const eligible =
      component.root.source === "new" ||
      (component.root.source === "prior_corpus" &&
        (entityKindIsGeneric(baseKind) ||
          priorSpecificKindConflict ||
          revisionRouted));
    return {
      ...component,
      componentHandle: component.root.targetHandle,
      kindReviewHandle:
        component.members[0]?.referentHandle ?? component.root.targetHandle,
      kindState: {
        priorOrInitialKind: baseKind,
        candidateKinds,
        revisionRouted,
        reviewEligible: eligible,
      },
    };
  });
}

/**
 * Mechanically project the kind-review packet. This helper does not certify
 * identity semantics; the controller must validate the accepted identity
 * partition immediately before calling it.
 */
export function projectComponentKindReviewPartition(input: {
  items: readonly ChapterAssignmentReviewItem[];
  decisions: readonly ChapterAssignmentDecision[];
  draftDecisions: readonly ChapterAssignmentDecision[];
  blocks: readonly SourceBlock[];
  priorObjectHandle: (target: KindReviewPriorTarget) => string;
  revisionRoutedReferentHandles?: readonly string[];
}): AcceptedComponentKindReviewPartition {
  const partitionHash = sha256(
    JSON.stringify({
      contract: "accepted-identity-partition-for-kind-review-v1",
      decisions: input.decisions,
      source: input.blocks,
      ...(input.revisionRoutedReferentHandles?.length
        ? { revisionRoutedReferentHandles: [...new Set(input.revisionRoutedReferentHandles)].sort() }
        : {}),
    }),
  );
  const itemByHandle = new Map(
    input.items.map((item) => [item.handle, item] as const),
  );
  if (input.revisionRoutedReferentHandles?.some((handle) => !itemByHandle.has(handle))) {
    throw new Error("IDENTITY_REVIEW_KIND_REVISION_HANDLE_NOT_EXPOSED");
  }
  const sourceOrderByHandle = new Map(
    input.items.map((item, index) => [item.handle, index] as const),
  );
  const blockIndexById = new Map(
    input.blocks.map((block, index) => [block.id, index] as const),
  );
  const components = kindReviewPartitionComponents(
    input.items,
    input.decisions,
    input.priorObjectHandle,
    new Set([
      ...identityRevisionRoutedReferentHandles(
        input.draftDecisions,
        input.decisions,
      ),
      ...(input.revisionRoutedReferentHandles ?? []),
    ]),
  );

  return {
    status: "accepted",
    partitionHash,
    requiredComponents: components
      .filter((component) => component.kindState.reviewEligible)
      .map((component) => {
        if (
          component.root.source !== "new" &&
          component.root.source !== "prior_corpus"
        ) {
          throw new Error("IDENTITY_REVIEW_KIND_COMPONENT_ROOT_INVALID");
        }
        const preferredName =
          component.root.source === "prior_corpus"
            ? component.root.name
            : (itemByHandle.get(component.root.targetHandle)?.assignment.entity
                .preferredName ?? component.members[0]?.designation);
        if (!preferredName) {
          throw new Error("IDENTITY_REVIEW_KIND_COMPONENT_NAME_MISSING");
        }
        return {
          partitionHash,
          componentHandle: component.componentHandle,
          kindReviewHandle: component.kindReviewHandle,
          identityRoot: {
            source:
              component.root.source === "prior_corpus"
                ? ("prior" as const)
                : ("new" as const),
            reference: component.root.targetHandle,
            preferredName,
          },
          priorOrInitialKind: component.kindState.priorOrInitialKind,
          members: component.members.map((member) => {
            const item = itemByHandle.get(member.referentHandle);
            const sourceOrder = sourceOrderByHandle.get(member.referentHandle);
            const sourceBlocks = kindReviewSourceBlocks(
              input.blocks,
              blockIndexById,
              member.exactEvidence.blockId,
            );
            if (
              !item ||
              sourceOrder === undefined ||
              !sourceBlocks ||
              member.designationKind === null
            ) {
              throw new Error("IDENTITY_REVIEW_KIND_COMPONENT_MEMBER_INVALID");
            }
            const normalizedSourceBlocks = sourceBlocks.map((block) => ({
              blockId: block.id,
              order: block.order,
              text: block.text,
              startCodePoint: block.startCodePoint,
              endCodePoint: block.endCodePoint,
            }));
            return {
              referentHandle: member.referentHandle,
              sourceOrder,
              evidenceCandidateId: item.assignment.entity.candidateId,
              designation: member.designation,
              designationKind: member.designationKind as
                | "name"
                | "alias"
                | "title"
                | "translation"
                | "provisional",
              candidateKind: member.objectKind,
              targetBlockId: member.exactEvidence.blockId,
              designationEvidenceQuote: member.exactEvidence.evidenceQuote,
              sourceBlocks: normalizedSourceBlocks,
            };
          }),
        };
      }),
  };
}

export function reviewedKindDecisionsFromComponentResult(
  result: ComponentKindReviewResult,
): ReviewedEntityKindDecision[] {
  return result.decisions.map((decision) => ({
    referentHandle: decision.kindReviewHandle,
    kind: reviewedEntityKindSchema.parse(decision.kind),
    evidenceReferentHandle: decision.evidenceReferentHandle,
    evidenceBlockId: decision.evidenceBlockId,
    evidenceQuote: decision.evidenceQuote,
    supportingEvidence: decision.supportingEvidence.map(
      ({ referentHandle, blockId, exactQuote }) => ({
        referentHandle,
        blockId,
        exactQuote,
      }),
    ),
    rationale: decision.rationale,
  }));
}

function reviewedKindDispositionEvidenceIsValid(input: {
  disposition: ReviewedEntityKindDecision;
  priorOrInitialKind: ReviewedEntityKindDecision["kind"];
  componentMembers: readonly {
    referentHandle: string;
    exactEvidence: { blockId: string };
  }[];
  blocks: readonly SourceBlock[];
  blockIndexById: ReadonlyMap<string, number>;
  blockById: ReadonlyMap<string, SourceBlock>;
}) {
  const changed = input.disposition.kind !== input.priorOrInitialKind;
  if (!changed) {
    return (
      input.disposition.evidenceReferentHandle === null &&
      input.disposition.evidenceBlockId === null &&
      input.disposition.evidenceQuote === null &&
      input.disposition.supportingEvidence.length === 0
    );
  }
  if (input.disposition.kind === "unknown") return false;
  if (
    input.disposition.evidenceReferentHandle === null ||
    input.disposition.evidenceBlockId === null ||
    input.disposition.evidenceQuote === null
  ) {
    return false;
  }

  const memberByHandle = new Map(
    input.componentMembers.map((member) => [member.referentHandle, member]),
  );
  const spans = [
    {
      referentHandle: input.disposition.evidenceReferentHandle,
      blockId: input.disposition.evidenceBlockId,
      exactQuote: input.disposition.evidenceQuote,
    },
    ...input.disposition.supportingEvidence,
  ];
  const seenLocations = new Set<string>();
  for (const span of spans) {
    const member = memberByHandle.get(span.referentHandle);
    const allowedBlocks = member
      ? kindReviewSourceBlocks(
          input.blocks,
          input.blockIndexById,
          member.exactEvidence.blockId,
        )
      : null;
    const block = input.blockById.get(span.blockId);
    const location = block
      ? locateExactEvidenceSpan(block, span.exactQuote)
      : null;
    if (
      !allowedBlocks?.some((candidate) => candidate.id === span.blockId) ||
      !location
    ) {
      return false;
    }
    const locationKey =
      `${span.blockId}\0${location.startCodePoint}` +
      `\0${location.endCodePoint}`;
    if (seenLocations.has(locationKey)) return false;
    seenLocations.add(locationKey);
  }
  return true;
}

/**
 * Validate kind-decision scope and source evidence against the accepted
 * partition. Degraded components are exempt from coverage: their absence IS
 * the keep-prior fallback, and nothing may reference them.
 */
export function assertReviewedEntityKindDecisionSet(input: {
  items: readonly ChapterAssignmentReviewItem[];
  decisions: readonly ChapterAssignmentDecision[];
  draftDecisions: readonly ChapterAssignmentDecision[];
  kindDecisions: readonly ReviewedEntityKindDecision[];
  degradedComponentHandles: ReadonlySet<string>;
  blocks: readonly SourceBlock[];
  priorObjectHandle: (target: KindReviewPriorTarget) => string;
  componentKindReviewEnabled: boolean;
}) {
  if (!input.componentKindReviewEnabled) {
    if (
      input.kindDecisions.length > 0 ||
      input.degradedComponentHandles.size > 0
    ) {
      throw new Error("IDENTITY_REVIEW_KIND_DISABLED_OUTPUT");
    }
    return;
  }
  const components = kindReviewPartitionComponents(
    input.items,
    input.decisions,
    input.priorObjectHandle,
    identityRevisionRoutedReferentHandles(
      input.draftDecisions,
      input.decisions,
    ),
  );
  const eligible = components.filter(
    (component) => component.kindState.reviewEligible,
  );
  const eligibleHandles = new Set(
    eligible.map((component) => component.componentHandle),
  );
  const componentByMember = new Map(
    components.flatMap((component) =>
      component.members.map(
        (member) => [member.referentHandle, component] as const,
      ),
    ),
  );
  const blockIndexById = new Map(
    input.blocks.map((block, index) => [block.id, index] as const),
  );
  const blockById = new Map(
    input.blocks.map((block) => [block.id, block] as const),
  );
  const reviewedComponents = new Set<string>();

  for (const disposition of input.kindDecisions) {
    const component = componentByMember.get(disposition.referentHandle);
    if (
      !component ||
      !eligibleHandles.has(component.componentHandle) ||
      disposition.referentHandle !== component.kindReviewHandle ||
      input.degradedComponentHandles.has(component.componentHandle)
    ) {
      throw new Error("IDENTITY_REVIEW_KIND_OUTPUT_SCOPE_INVALID");
    }
    if (reviewedComponents.has(component.componentHandle)) {
      throw new Error("IDENTITY_REVIEW_KIND_OUTPUT_DUPLICATE");
    }
    reviewedComponents.add(component.componentHandle);

    if (
      !reviewedKindDispositionEvidenceIsValid({
        disposition,
        priorOrInitialKind: component.kindState.priorOrInitialKind,
        componentMembers: component.members,
        blocks: input.blocks,
        blockIndexById,
        blockById,
      })
    ) {
      throw new Error("IDENTITY_REVIEW_KIND_OUTPUT_EVIDENCE_INVALID");
    }
  }

  if (
    eligible.some(
      (component) =>
        !reviewedComponents.has(component.componentHandle) &&
        !input.degradedComponentHandles.has(component.componentHandle),
    )
  ) {
    throw new Error("IDENTITY_REVIEW_KIND_OUTPUT_MISSING");
  }
}

// A terminal review failure the model could not be coaxed past (unrecoverable
// JSON / shape-invalid output, an exhausted deterministic evidence repair, or
// a malformed packet edge). These degrade to keep-prior/extractor-kind rather
// than hard-failing the chapter; a transport fault / bug is not degradable and
// still propagates. Mirrors the component-review accept-all degrade.
const degradableKindReviewReasonPattern =
  /_(?:JSON_INVALID|SCHEMA_INVALID|REPAIR_EXHAUSTED|RESPONSE_EMPTY|RESPONSE_INVALID|OUTPUT_BUDGET_EXHAUSTED|REQUIRED_WORK_STALLED|TURN_BUDGET_EXHAUSTED)(?::|$)/u;

function isDegradableKindReviewFailure(error: unknown) {
  if (
    error instanceof ComponentKindDecisionValidationError ||
    error instanceof ComponentKindBoundaryConflictError
  ) {
    return true;
  }
  const code = error instanceof Error ? error.message : "UNKNOWN";
  return degradableKindReviewReasonPattern.test(code);
}

/**
 * Review each eligible component before materialization. Stop on failure by
 * default; successful components remain cached for resume. Only the explicit
 * legacy arm may keep a failed component's unreviewed kind.
 */
export async function reviewComponentKindsWithDegrade(input: {
  config: IngestionConfig;
  chapter: number;
  partition: AcceptedComponentKindReviewPartition;
  onInvalidOutput?: Parameters<
    typeof reviewAcceptedIdentityComponentKinds
  >[0]["onInvalidOutput"];
}): Promise<{
  decisions: ReviewedComponentKindDecision[];
  degradedComponentHandles: Set<string>;
  cacheHit: boolean;
}> {
  const decisions: ReviewedComponentKindDecision[] = [];
  const degradedComponentHandles = new Set<string>();
  for (const component of input.partition.requiredComponents) {
    try {
      const result = await reviewAcceptedIdentityComponentKinds({
        config: input.config,
        partition: {
          status: "accepted",
          partitionHash: input.partition.partitionHash,
          requiredComponents: [component],
        },
        onInvalidOutput: input.onInvalidOutput,
      });
      decisions.push(...result.decisions);
    } catch (error) {
      if (input.config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0") throw error;
      if (!isDegradableKindReviewFailure(error)) throw error;
      degradedComponentHandles.add(component.componentHandle);
      process.stdout.write(
        `${JSON.stringify({
          stage: "component_kind_review_degraded",
          chapter: input.chapter,
          componentHandle: component.componentHandle,
          failureCode:
            error instanceof Error ? error.message : "UNKNOWN",
          fallback: "keep_prior_or_extractor_kind",
        })}\n`,
      );
    }
  }
  return {
    decisions,
    degradedComponentHandles,
    // A degraded run is never a cache hit: degraded components ran (and
    // failed) live and are uncached, so they retry next run. Without the size
    // guard an all-degraded chapter would report vacuously cacheHit:true.
    cacheHit:
      degradedComponentHandles.size === 0 &&
      decisions.every((decision) => decision.cacheHit),
  };
}
