import { z } from "zod";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import { cachedJsonArtifact } from "../lib/cache";
import { moduleSourceFingerprint, sha256 } from "../lib/hash";
import {
  extractionOutputSchema,
  type ExtractionOutput,
} from "./contracts";
import type { Historian, ReviewedIdentityCardContext } from "./historian";
import { acceptedIdentityComparisonSchema, priorDuplicateSignalSchema, type PriorDuplicateSignal } from "./identity-context";
import { reviewIdentityComparisons } from "./identity-review-comparisons";
import {
  batchedWindowSettings,
  identityBatchedRequestArm,
  identityBatchedWindowsEnabled,
  identityBatchedWindowsModel,
  reviewIdentityBatchedWindows,
} from "./identity-batched-windows";
import { BATCHED_INPUT_FORMAT, BATCHED_PROMPT_VERSION } from "./identity-batched-core";
import { identityPairReviewEnabled, reviewIdentityPairs } from "./identity-pair-review";
import { buildObjectNamingRequest, identityNamingChapterPrefix, identityObjectNamingEnabled, materializeReviewedObjectNames, reviewObjectNaming, reviewObjectNamingAdmission, reviewObjectNamingHeading, type ReviewedObjectNaming } from "./identity-review-naming";
import {
  resolvedDesignationKindSchema,
  type ResolvedDesignationKind,
  type ResolutionReviewAssignment,
  type ResolvedPriorReference,
} from "./identity-resolution";
import {
  assertReviewedEntityKindDecisionSet,
  projectComponentKindReviewPartition,
  reviewComponentKindsWithDegrade,
  reviewedKindDecisionsFromComponentResult,
  type ReviewedEntityKindAssignment,
  type ReviewedEntityKindDecision,
} from "./identity-review-kind";
import type { AcceptedComponentKindReviewPartition, ReviewedComponentKindDecision } from "./component-kind-review";
import {
  chatModelIdentity,
  structuredAgentContextWindow,
  structuredOutputProtocolVersion,
} from "./ollama";

const identityReviewCacheDirectory = new URL(
  "../../../../.data/identity-review-cache/",
  import.meta.url,
);

const finalAssignmentDecisionSchema = z
  .object({
    referentHandle: z.string().min(1),
    decision: z.enum(["existing", "new", "unresolved"]),
    targetHandle: z.string().min(1).nullable(),
    designationKind: resolvedDesignationKindSchema.nullable(),
    // Absent only in historical/rollback decisions; null is occurrence-only.
    designationText: z.string().trim().min(1).max(160).nullable().optional(),
    rationale: z.string().trim().min(1),
  })
  .superRefine((decision, context) => {
    const valid =
      decision.decision === "existing"
        ? decision.targetHandle !== null &&
          (decision.designationKind !== null || decision.designationText === null)
        : decision.decision === "new"
          ? decision.targetHandle === null &&
            decision.designationKind !== null
          : decision.targetHandle === null &&
            decision.designationKind === null;
    const consistentText = decision.designationText === undefined ||
      (decision.designationKind === null) === (decision.designationText === null);
    if (valid && consistentText) return;
    context.addIssue({
      code: "custom",
      message:
        "existing requires targetHandle and either a designation or an explicit null designationText; new requires a designation and a null targetHandle; unresolved requires null fields. Designation kind and text must agree.",
    });
  });

export type ChapterAssignmentDecision = z.infer<
  typeof finalAssignmentDecisionSchema
>;

/** Source occurrence ownership is retained even when no name is admitted. */
export interface ReviewedMentionBinding {
  referentHandle: string;
  candidateId: string;
  entityRef: string;
  text: string;
  blockId: string;
  evidenceQuote: string;
  designation: { text: string; kind: ResolvedDesignationKind } | null;
}

function finalReviewSchema(referentCount: number) {
  return z.object({
    decisions: z
      .array(finalAssignmentDecisionSchema)
      .length(referentCount),
  });
}

const identityReviewTraceSchema = z.object({
  toolName: z.string().min(1),
  arguments: z.unknown(),
  result: z.unknown(),
});

interface CurrentReferentTarget {
  kind: "current_referent";
  handle: string;
  referentHandle: string;
  name: string;
  nameKind: ResolvedDesignationKind;
  objectKind: string;
}

interface PriorCandidateTarget {
  kind: "prior_candidate";
  handle: string;
  candidateSetId: string;
  candidateHandle: string;
  name: string;
  nameKind: ResolvedDesignationKind;
  matchedDesignation: string | null;
  objectKind: string;
  firstKnownChapter: number;
  exactMatch: boolean;
  lexicalMatch: boolean;
  semanticDistance: number | null;
  excerpt: string;
  reviewedIdentityContext?: ReviewedIdentityCardContext;
}

type AssignmentTarget = CurrentReferentTarget | PriorCandidateTarget;

export interface ChapterAssignmentReviewItem {
  handle: string;
  assignment: ResolutionReviewAssignment;
  targets: Map<string, AssignmentTarget>;
  manifest: {
    referentHandle: string;
    proposedDesignation: {
      text: string;
      designationKind: string;
      kind: string;
      blockId: string;
    };
    priorCorpusTargets: Array<{
      targetHandle: string;
      name: string;
      nameKind: ResolvedDesignationKind;
      matchedDesignation: string | null;
      kind: string;
      firstKnownChapter: number;
      exactMatch: boolean;
      lexicalMatch: boolean;
      semanticDistance: number | null;
      excerpt: string;
      reviewedIdentityContext?: ReviewedIdentityCardContext;
    }>;
  };
}

function compareAssignments(
  left: ResolutionReviewAssignment,
  right: ResolutionReviewAssignment,
  blocks: readonly SourceBlock[],
) {
  const blockOrder = new Map(
    blocks.map((block) => [block.id, block.order]),
  );
  const blockText = new Map(
    blocks.map((block) => [block.id, block.text]),
  );
  return (
    (blockOrder.get(left.entity.blockId) ?? Number.MAX_SAFE_INTEGER) -
      (blockOrder.get(right.entity.blockId) ?? Number.MAX_SAFE_INTEGER) ||
    (blockText
      .get(left.entity.blockId)
      ?.indexOf(left.entity.evidenceQuote) ?? -1) -
      (blockText
        .get(right.entity.blockId)
        ?.indexOf(right.entity.evidenceQuote) ?? -1) ||
    left.entity.candidateId.localeCompare(right.entity.candidateId)
  );
}

/**
 * Build the chapter-wide semantic review over original source designation
 * referents, not over already-remapped objects. Every other chapter referent
 * is a possible current-chapter target; lexical fields remain display-only
 * signals.
 */
export function buildChapterAssignmentReviewItems(
  assignments: readonly ResolutionReviewAssignment[],
  blocks: readonly SourceBlock[],
  priorHandleFor?: (candidateSetId: string, candidateHandle: string) => string,
) {
  const ordered = [...assignments].sort((left, right) =>
    compareAssignments(left, right, blocks),
  );
  const chapterReferents = ordered.map((assignment, index) => ({
    handle: `r${index}`,
    assignment,
  }));
  const items: ChapterAssignmentReviewItem[] = [];
  for (const { handle, assignment } of chapterReferents) {
    const targets = new Map<string, AssignmentTarget>();
    for (const candidate of chapterReferents) {
      if (candidate.handle === handle) continue;
      const target: CurrentReferentTarget = {
        kind: "current_referent",
        handle: candidate.handle,
        referentHandle: candidate.handle,
        name: candidate.assignment.entity.preferredName,
        nameKind:
          candidate.assignment.entity.nameKind ?? "provisional",
        objectKind: candidate.assignment.entity.kind,
      };
      targets.set(target.handle, target);
    }
    for (const [
      priorIndex,
      candidate,
    ] of assignment.priorCandidates.entries()) {
      const target: PriorCandidateTarget = {
        kind: "prior_candidate",
        handle: priorHandleFor?.(
          assignment.priorCandidateSetId,
          candidate.candidateHandle,
        ) ?? `p${priorIndex}`,
        candidateSetId: assignment.priorCandidateSetId,
        candidateHandle: candidate.candidateHandle,
        name: candidate.name,
        nameKind: candidate.nameKind,
        matchedDesignation: candidate.matchedDesignation,
        objectKind: candidate.kind,
        firstKnownChapter: candidate.firstKnownChapter,
        exactMatch: candidate.exactMatch,
        lexicalMatch: candidate.lexicalMatch,
        semanticDistance: candidate.semanticDistance,
        excerpt: candidate.excerpt,
        ...(candidate.reviewedIdentityContext
          ? { reviewedIdentityContext: candidate.reviewedIdentityContext }
          : {}),
      };
      targets.set(target.handle, target);
    }
    const item: ChapterAssignmentReviewItem = {
      handle,
      assignment,
      targets,
      manifest: {
        referentHandle: handle,
        proposedDesignation: {
          text: assignment.entity.preferredName,
          designationKind:
            assignment.entity.nameKind ?? "provisional",
          kind: assignment.entity.kind,
          blockId: assignment.entity.blockId,
        },
        priorCorpusTargets: [...targets.values()]
          .filter(
            (target): target is PriorCandidateTarget =>
              target.kind === "prior_candidate",
          )
          .map((target) => ({
            targetHandle: target.handle,
            name: target.name,
            nameKind: target.nameKind,
            matchedDesignation: target.matchedDesignation,
            kind: target.objectKind,
            firstKnownChapter: target.firstKnownChapter,
            exactMatch: target.exactMatch,
            lexicalMatch: target.lexicalMatch,
            semanticDistance: target.semanticDistance,
            excerpt: target.excerpt,
            ...(target.reviewedIdentityContext
              ? { reviewedIdentityContext: target.reviewedIdentityContext }
              : {}),
          })),
      },
    };
    items.push(item);
  }
  return items;
}

/**
 * Preserve the source-local resolver's work as the chapter review draft.
 * Current-chapter target refs are resolved in source order, exactly as the
 * resolver exposed them. The global reviewer receives this actionable
 * partition and replaces it as object groups instead of reconstructing every
 * scalar edge from an empty ledger.
 */
export function buildDraftChapterAssignmentDecisions(
  items: readonly ChapterAssignmentReviewItem[],
) {
  const sourceHandleByRef = new Map(
    items.map(
      (item) =>
        [item.assignment.entity.ref, item.handle] as const,
    ),
  );
  const latestHandleByResolvedRef = new Map<string, string>();
  const decisions: ChapterAssignmentDecision[] = [];

  for (const item of items) {
    const initial = item.assignment.initialDecision;
    const designationKind =
      initial.designationKind ??
      item.assignment.entity.nameKind ??
      "provisional";
    let decision: ChapterAssignmentDecision;

    if (initial.decision === "unresolved") {
      decision = {
        referentHandle: item.handle,
        decision: "unresolved",
        targetHandle: null,
        designationKind: null,
        rationale:
          "The source-local resolver left this referent unresolved.",
      };
    } else if (initial.decision === "new") {
      decision = {
        referentHandle: item.handle,
        decision: "new",
        targetHandle: null,
        designationKind,
        rationale:
          "The source-local resolver proposed a distinct object.",
      };
    } else {
      const priorTarget = initial.candidateHandle
        ? [...item.targets.values()].find(
            (target): target is PriorCandidateTarget =>
              target.kind === "prior_candidate" &&
              target.candidateHandle ===
                initial.candidateHandle,
          )
        : undefined;
      const resolvedTargetRef =
        item.assignment.initialTarget?.ref ?? null;
      const currentTargetHandle = resolvedTargetRef
        ? latestHandleByResolvedRef.get(resolvedTargetRef) ??
          sourceHandleByRef.get(resolvedTargetRef)
        : undefined;
      const targetHandle =
        priorTarget?.handle ?? currentTargetHandle;
      if (!targetHandle || targetHandle === item.handle) {
        throw new Error(
          "IDENTITY_REVIEW_DRAFT_TARGET_NOT_EXPOSED",
        );
      }
      decision = {
        referentHandle: item.handle,
        decision: "existing",
        targetHandle,
        designationKind,
        rationale:
          "The source-local resolver proposed the same object as this supplied target.",
      };
    }

    decisions.push(decision);
    if (initial.decision !== "unresolved") {
      latestHandleByResolvedRef.set(
        item.assignment.entity.ref,
        item.handle,
      );
      const resolvedTargetRef =
        item.assignment.initialTarget?.ref;
      if (resolvedTargetRef) {
        latestHandleByResolvedRef.set(
          resolvedTargetRef,
          item.handle,
        );
      }
      const priorReceipt =
        item.assignment.initialPriorReference?.receiptId;
      if (priorReceipt) {
        latestHandleByResolvedRef.set(
          priorReceipt,
          item.handle,
        );
      }
    }
  }

  const issues = assignmentPartitionIssues(items, decisions);
  if (issues.length > 0) {
    throw new Error(
      `IDENTITY_REVIEW_DRAFT_PARTITION_INVALID:${issues
        .map((issue) => issue.code)
        .join("_")}`,
    );
  }
  return decisions;
}

function assignmentPartitionIssues(
  items: readonly ChapterAssignmentReviewItem[],
  decisions: readonly ChapterAssignmentDecision[],
) {
  const itemByHandle = new Map(
    items.map((item) => [item.handle, item] as const),
  );
  const decisionByHandle = new Map(
    decisions.map((decision) => [
      decision.referentHandle,
      decision,
    ]),
  );
  const issues: Array<{
    referentHandle: string;
    code:
      | "decision_missing"
      | "target_missing"
      | "target_unresolved"
      | "current_target_cycle";
  }> = [];
  for (const item of items) {
    const originHandle = item.handle;
    let currentHandle = originHandle;
    const seen = new Set<string>();
    for (;;) {
      if (seen.has(currentHandle)) {
        issues.push({
          referentHandle: originHandle,
          code: "current_target_cycle",
        });
        break;
      }
      seen.add(currentHandle);
      const currentItem = itemByHandle.get(currentHandle);
      const decision = decisionByHandle.get(currentHandle);
      if (!currentItem || !decision) {
        issues.push({
          referentHandle: originHandle,
          code: "decision_missing",
        });
        break;
      }
      if (decision.decision === "unresolved") {
        if (currentHandle !== originHandle) {
          issues.push({
            referentHandle: originHandle,
            code: "target_unresolved",
          });
        }
        break;
      }
      if (decision.decision === "new") break;
      const target = decision.targetHandle
        ? currentItem.targets.get(decision.targetHandle)
        : undefined;
      if (!target) {
        issues.push({
          referentHandle: originHandle,
          code: "target_missing",
        });
        break;
      }
      if (target.kind === "prior_candidate") break;
      currentHandle = target.referentHandle;
    }
  }
  return issues;
}

export function assignmentPartitionComponents(
  items: readonly ChapterAssignmentReviewItem[],
  decisions: readonly ChapterAssignmentDecision[],
  priorObjectHandle: (target: PriorCandidateTarget) => string,
  reviewedDesignationKinds?: ReadonlyMap<
    string,
    ResolvedDesignationKind
  >,
  includePriorDesignationContext = false,
) {
  const itemByHandle = new Map(
    items.map((item) => [item.handle, item] as const),
  );
  const decisionByHandle = new Map(
    decisions.map((decision) => [
      decision.referentHandle,
      decision,
    ]),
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
          ...(includePriorDesignationContext ? { priorDesignation: {
            nameKind: target.nameKind, matchedDesignation: target.matchedDesignation,
            firstKnownChapter: target.firstKnownChapter, excerpt: target.excerpt,
          } } : {}),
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
        designationKind: ResolvedDesignationKind | null;
        objectKind: string;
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
    const component = components.get(key) ?? {
      root,
      members: [],
    };
    component.members.push({
      referentHandle: item.handle,
      designation: item.assignment.entity.preferredName,
      designationKind:
        reviewedDesignationKinds?.get(item.handle) ??
        decisionByHandle.get(item.handle)?.designationKind ??
        null,
      objectKind: item.assignment.entity.kind,
      exactEvidence: {
        blockId: item.assignment.entity.blockId,
        evidenceQuote: item.assignment.entity.evidenceQuote,
      },
    });
    components.set(key, component);
  }
  return [...components.values()];
}

function normalizeIdentityText(value: string) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();
}

/**
 * Freeze the reviewed assignment partition. No claims exist yet, so the
 * operation only creates private entities, stores designations, and issues
 * provenance receipts for final prior-corpus targets.
 */
export async function materializeChapterAssignments(input: {
  items: readonly ChapterAssignmentReviewItem[];
  decisions: readonly ChapterAssignmentDecision[];
  blocks: readonly SourceBlock[];
  historian: Historian;
  priorReferenceOffset: number;
  /**
   * Accepted component-kind review decisions (flag-gated; absent or empty
   * restores the pre-review materialization byte-for-byte). A decision whose
   * evidence fields are null is a keep and changes nothing; an evidence-backed
   * change replaces the deterministic kind for a new root and emits a
   * publishable kind assignment for either root source.
   */
  kindDecisions?: readonly ReviewedEntityKindDecision[];
}) {
  const itemByHandle = new Map(
    input.items.map((item) => [item.handle, item] as const),
  );
  const decisionByHandle = new Map(
    input.decisions.map((decision) => [
      decision.referentHandle,
      decision,
    ]),
  );
  const blockById = new Map(
    input.blocks.map((block) => [block.id, block] as const),
  );
  type AssignmentRoot = {
    ref: string;
    name: string;
    kind: string;
    nameKind: ResolvedDesignationKind;
    source: "new" | "prior";
  };
  const rootByReferent = new Map<string, AssignmentRoot | null>();
  const resolvingReferents = new Set<string>();
  const priorRootByEntityKey = new Map<
    string,
    AssignmentRoot
  >();
  const entities: ExtractionOutput["entities"] = [];
  const aliases: ExtractionOutput["aliases"] = [];
  const priorReferences: ResolvedPriorReference[] = [];
  const referenceMap = new Map<string, string>();
  const mentionBindings: ReviewedMentionBinding[] = [];
  let nextPriorIndex = input.priorReferenceOffset;

  const resolvePriorRoot = async (
    item: ChapterAssignmentReviewItem,
    target: PriorCandidateTarget,
  ): Promise<AssignmentRoot> => {
    const persistentEntityId =
      input.historian.resolutionCandidateEntityId?.(
        target.candidateSetId,
        target.candidateHandle,
      );
    if (!persistentEntityId) {
      throw new Error(
        "IDENTITY_REVIEW_PRIOR_TARGET_NOT_EXPOSED",
      );
    }
    const entityKey = persistentEntityId;
    const reusesInitialReceipt =
      item.assignment.initialDecision.decision === "existing" &&
      item.assignment.priorCandidateSetId ===
        target.candidateSetId &&
      item.assignment.initialDecision.candidateHandle ===
        target.candidateHandle &&
      item.assignment.initialPriorReference !== null;
    let persistentReceiptId: string | null = null;
    if (!reusesInitialReceipt) {
      const block = blockById.get(item.assignment.entity.blockId);
      if (!block) {
        throw new Error("IDENTITY_REVIEW_SOURCE_BLOCK_MISSING");
      }
      persistentReceiptId =
        await input.historian.issueResolutionReceipt({
          candidateSetId: target.candidateSetId,
          candidateHandle: target.candidateHandle,
          blockId: item.assignment.entity.blockId,
          blockStartCodePoint: block.startCodePoint,
          blockText: block.text,
          currentMention: item.assignment.entity.evidenceQuote,
        });
      if (!persistentReceiptId) {
        throw new Error(
          "IDENTITY_REVIEW_PRIOR_RECEIPT_UNAVAILABLE",
        );
      }
    }

    // Keep one local claim handle per persistent object, while still issuing
    // (or reusing) a mention-bound Historian receipt for every direct final
    // prior assignment. The extra receipt is audit provenance, not a second
    // model-selectable object.
    const existingRoot = priorRootByEntityKey.get(entityKey);
    if (existingRoot) return existingRoot;

    let root: AssignmentRoot;
    if (reusesInitialReceipt) {
      const initial = item.assignment.initialPriorReference!;
      root = {
        ref: initial.receiptId,
        name: initial.knownName,
        kind: initial.knownKind,
        nameKind: initial.knownNameKind,
        source: "prior",
      };
    } else {
      const localReceiptId = `prior:${nextPriorIndex}`;
      nextPriorIndex += 1;
      input.historian.bindReferenceAlias(
        localReceiptId,
        persistentReceiptId!,
      );
      root = {
        ref: localReceiptId,
        name: target.name,
        kind: target.objectKind,
        nameKind: target.nameKind,
        source: "prior",
      };
    }
    priorRootByEntityKey.set(entityKey, root);
    return root;
  };

  const resolveReferentRoot = async (
    referentHandle: string,
  ): Promise<AssignmentRoot | null> => {
    if (rootByReferent.has(referentHandle)) {
      return rootByReferent.get(referentHandle) ?? null;
    }
    if (resolvingReferents.has(referentHandle)) {
      throw new Error("IDENTITY_REVIEW_CURRENT_TARGET_CYCLE");
    }
    const item = itemByHandle.get(referentHandle);
    if (!item) {
      throw new Error("IDENTITY_REVIEW_REFERENT_MISSING");
    }
    const decision = decisionByHandle.get(referentHandle);
    if (!decision) {
      throw new Error("IDENTITY_REVIEW_DECISION_MISSING");
    }
    if (decision.decision === "unresolved") {
      rootByReferent.set(referentHandle, null);
      return null;
    }
    if (decision.decision === "new") {
      if (!decision.designationKind) {
        throw new Error(
          "IDENTITY_REVIEW_NEW_DESIGNATION_KIND_MISSING",
        );
      }
      const root: AssignmentRoot = {
        ref: item.assignment.entity.ref,
        name: decision.designationText ?? item.assignment.entity.preferredName,
        kind: item.assignment.entity.kind,
        nameKind: decision.designationKind,
        source: "new",
      };
      rootByReferent.set(referentHandle, root);
      return root;
    }

    const target = decision.targetHandle
      ? item.targets.get(decision.targetHandle)
      : undefined;
    if (!target || (!decision.designationKind && decision.designationText !== null)) {
      throw new Error("IDENTITY_REVIEW_EXISTING_TARGET_INVALID");
    }
    resolvingReferents.add(referentHandle);
    let root: AssignmentRoot | null;
    try {
      root =
        target.kind === "prior_candidate"
          ? await resolvePriorRoot(item, target)
          : await resolveReferentRoot(target.referentHandle);
    } finally {
      resolvingReferents.delete(referentHandle);
    }
    if (!root) {
      throw new Error(
        "IDENTITY_REVIEW_CURRENT_TARGET_UNRESOLVED",
      );
    }
    rootByReferent.set(referentHandle, root);
    return root;
  };

  // Resolve the functional identity graph first. Emission happens only after
  // every accepted referent has a stable root, so source order cannot make a
  // valid earlier-description -> later-name chain fail.
  for (const item of input.items) {
    await resolveReferentRoot(item.handle);
  }

  // Root direction is an identity-graph implementation detail, not ontology
  // authority. Reconcile kind hints only inside the already reviewed new
  // identity component: one specific kind refines unknown/other, while
  // conflicting specific kinds remain unknown.
  type EntityKind =
    ExtractionOutput["entities"][number]["kind"];
  const specificKindsByNewRoot = new Map<
    string,
    Set<EntityKind>
  >();
  for (const item of input.items) {
    const root = rootByReferent.get(item.handle);
    if (!root || root.source !== "new") continue;
    const kind = item.assignment.entity.kind;
    if (kind === "unknown" || kind === "other") continue;
    const kinds =
      specificKindsByNewRoot.get(root.ref) ??
      new Set<EntityKind>();
    kinds.add(kind);
    specificKindsByNewRoot.set(root.ref, kinds);
  }
  const materializedNewKind = (rootRef: string): EntityKind => {
    const specificKinds = specificKindsByNewRoot.get(rootRef);
    return specificKinds?.size === 1
      ? [...specificKinds][0]!
      : "unknown";
  };

  // Component-kind review results, keyed by resolved root. A keep decision
  // carries no evidence and repeats the deterministic baseline, so only an
  // evidence-backed decision can change what materializes; with the flag off
  // this map is empty and every path below is byte-identical to the
  // pre-review pipeline.
  const reviewedKindByRootRef = new Map<
    string,
    ReviewedEntityKindDecision
  >();
  for (const kindDecision of input.kindDecisions ?? []) {
    const root = rootByReferent.get(kindDecision.referentHandle);
    if (!root) {
      throw new Error("IDENTITY_REVIEW_KIND_TARGET_UNRESOLVED");
    }
    if (reviewedKindByRootRef.has(root.ref)) {
      throw new Error("IDENTITY_REVIEW_KIND_TARGET_DUPLICATE");
    }
    reviewedKindByRootRef.set(root.ref, kindDecision);
  }
  const reviewedKindChange = (rootRef: string) => {
    const reviewed = reviewedKindByRootRef.get(rootRef);
    return reviewed &&
      reviewed.evidenceReferentHandle !== null &&
      reviewed.evidenceBlockId !== null &&
      reviewed.evidenceQuote !== null
      ? reviewed
      : null;
  };
  const kindAssignments: ReviewedEntityKindAssignment[] = [];
  const materializedSupportingEvidence = (
    decision: ReviewedEntityKindDecision,
  ): ReviewedEntityKindAssignment["supportingEvidence"] =>
    decision.supportingEvidence.map((support) => {
      const evidenceItem = itemByHandle.get(support.referentHandle);
      if (!evidenceItem) {
        throw new Error(
          "IDENTITY_REVIEW_KIND_SUPPORTING_EVIDENCE_MISSING",
        );
      }
      return {
        referentHandle: support.referentHandle,
        evidenceCandidateId:
          evidenceItem.assignment.entity.candidateId,
        blockId: support.blockId,
        exactQuote: support.exactQuote,
      };
    });

  for (const item of input.items) {
    const decision = decisionByHandle.get(item.handle);
    if (!decision) {
      throw new Error("IDENTITY_REVIEW_DECISION_MISSING");
    }
    const root = rootByReferent.get(item.handle);
    if (!root) continue;

    referenceMap.set(item.assignment.entity.ref, root.ref);
    if (decision.designationText !== undefined) {
      mentionBindings.push({
        referentHandle: item.handle,
        candidateId: item.assignment.entity.candidateId,
        entityRef: root.ref,
        text: item.assignment.entity.preferredName,
        blockId: item.assignment.entity.blockId,
        evidenceQuote: item.assignment.entity.evidenceQuote,
        designation: decision.designationKind ? {
          text: decision.designationText!, kind: decision.designationKind,
        } : null,
      });
    }
    if (decision.decision === "new") {
      if (!decision.designationKind) {
        throw new Error(
          "IDENTITY_REVIEW_NEW_DESIGNATION_KIND_MISSING",
        );
      }
      const reviewedChange = reviewedKindChange(root.ref);
      entities.push({
        ...item.assignment.entity,
        ...(decision.designationText ? { preferredName: decision.designationText } : {}),
        kind: reviewedChange
          ? reviewedChange.kind
          : materializedNewKind(root.ref),
        nameKind: decision.designationKind,
      });
      if (reviewedChange) {
        const evidenceItem = itemByHandle.get(
          reviewedChange.evidenceReferentHandle!,
        );
        if (!evidenceItem) {
          throw new Error("IDENTITY_REVIEW_KIND_EVIDENCE_MISSING");
        }
        kindAssignments.push({
          entityRef: root.ref,
          kind: reviewedChange.kind,
          evidenceCandidateId:
            evidenceItem.assignment.entity.candidateId,
          blockId: reviewedChange.evidenceBlockId!,
          evidenceQuote: reviewedChange.evidenceQuote!,
          supportingEvidence:
            materializedSupportingEvidence(reviewedChange),
          rationale: reviewedChange.rationale,
          source: "new_object",
        });
      }
    } else if (!decision.designationKind && decision.designationText !== null) {
      throw new Error("IDENTITY_REVIEW_EXISTING_TARGET_INVALID");
    } else if (decision.designationKind && (
      normalizeIdentityText(
        decision.designationText ?? item.assignment.entity.preferredName,
      ) !== normalizeIdentityText(root.name) ||
      decision.designationKind !== root.nameKind
    )) {
      aliases.push({
        candidateId: `${item.assignment.entity.candidateId}:reviewed-designation`,
        entityRef: root.ref,
        name: decision.designationText ?? item.assignment.entity.preferredName,
        nameKind: decision.designationKind,
        blockId: item.assignment.entity.blockId,
        evidenceQuote: item.assignment.entity.evidenceQuote,
      });
    }
    if (root.source === "prior") {
      priorReferences.push({
        currentMention: item.assignment.entity.preferredName,
        blockId: item.assignment.entity.blockId,
        receiptId: root.ref,
        knownName: root.name,
        // A reviewed refinement is chapter-visible knowledge for the claim
        // phases; a keep repeats the prior kind and changes nothing.
        knownKind:
          reviewedKindByRootRef.get(root.ref)?.kind ?? root.kind,
        knownNameKind: root.nameKind,
      });
    }
  }

  // Prior-corpus refinements: an evidence-backed reviewed kind that differs
  // from the prior classification publishes a new temporal assignment. The
  // prior entity's immutable creation-time hint stays untouched — the reader
  // helper's monotone selection supersedes it at this chapter boundary.
  for (const [rootRef, reviewedKind] of reviewedKindByRootRef) {
    const member = input.items.find(
      (item) => rootByReferent.get(item.handle)?.ref === rootRef,
    );
    const root = member ? rootByReferent.get(member.handle) : null;
    if (
      !root ||
      root.source !== "prior" ||
      reviewedKind.kind === "unknown" ||
      reviewedKind.kind === root.kind ||
      !reviewedKindChange(rootRef)
    ) {
      continue;
    }
    const evidenceItem = itemByHandle.get(
      reviewedKind.evidenceReferentHandle!,
    );
    if (!evidenceItem) {
      throw new Error("IDENTITY_REVIEW_KIND_EVIDENCE_MISSING");
    }
    kindAssignments.push({
      entityRef: root.ref,
      kind: reviewedKind.kind,
      evidenceCandidateId:
        evidenceItem.assignment.entity.candidateId,
      blockId: reviewedKind.evidenceBlockId!,
      evidenceQuote: reviewedKind.evidenceQuote!,
      supportingEvidence:
        materializedSupportingEvidence(reviewedKind),
      rationale: reviewedKind.rationale,
      source: "prior_refinement",
    });
  }

  const aliasKeys = new Set<string>();
  const uniqueAliases = aliases.filter((alias) => {
    const key =
      `${alias.entityRef}\0${normalizeIdentityText(alias.name)}` +
      `\0${alias.nameKind}`;
    if (aliasKeys.has(key)) return false;
    aliasKeys.add(key);
    return true;
  });
  const output = extractionOutputSchema.parse({
    entities,
    aliases: uniqueAliases,
    observations: [],
    relationships: [],
    details: [],
  });
  return {
    output,
    priorReferences: [
      ...new Map(
        priorReferences.map((reference) => [
          `${reference.receiptId}\0${reference.blockId}\0${reference.currentMention}`,
          reference,
        ]),
      ).values(),
    ],
    referenceMap,
    mentionBindings,
    kindAssignments,
  };
}

export async function reviewChapterAssignments(input: {
  config: IngestionConfig;
  historian: Historian;
  chapter: number;
  blocks: readonly SourceBlock[];
  assignments: readonly ResolutionReviewAssignment[];
  priorReferenceOffset: number;
}) {
  const sharedPriorHandles = input.config.IDENTITY_REVIEW_SHARED_PRIOR_HANDLES !== "0";
  const priorHandlesByEntity = new Map<string, string>();
  const priorHandleFor = (candidateSetId: string, candidateHandle: string) => {
    const entityId = input.historian.resolutionCandidateEntityId(
      candidateSetId,
      candidateHandle,
    );
    if (!entityId) throw new Error("IDENTITY_REVIEW_PRIOR_TARGET_NOT_EXPOSED");
    let handle = priorHandlesByEntity.get(entityId);
    if (!handle) {
      handle = `p${priorHandlesByEntity.size}`;
      priorHandlesByEntity.set(entityId, handle);
    }
    return handle;
  };
  const items = buildChapterAssignmentReviewItems(
    input.assignments,
    input.blocks,
    sharedPriorHandles ? priorHandleFor : undefined,
  );
  if (items.length === 0) {
    return {
      output: extractionOutputSchema.parse({
        entities: [],
        aliases: [],
        observations: [],
        relationships: [],
        details: [],
      }),
      priorReferences: [] as ResolvedPriorReference[],
      review: { decisions: [] as ChapterAssignmentDecision[] },
      toolTrace: [],
      acceptedComparisons: [],
      priorDuplicateSignals: [] as PriorDuplicateSignal[],
      reviewInputHash: sha256("empty_identity_review"),
      cacheHit: false,
      referentCount: 0,
      referenceMap: new Map<string, string>(),
      mentionBindings: [] as ReviewedMentionBinding[],
      namingDecisions: [] as ReviewedObjectNaming[],
      kindAssignments: [] as ReviewedEntityKindAssignment[],
    };
  }
  const itemByHandle = new Map(
    items.map((item) => [item.handle, item] as const),
  );
  const priorObjectReviewHandle = (
    target: PriorCandidateTarget,
  ) => {
    if (sharedPriorHandles) {
      return priorHandleFor(target.candidateSetId, target.candidateHandle);
    }
    const persistentEntityId =
      input.historian.resolutionCandidateEntityId(
        target.candidateSetId,
        target.candidateHandle,
      );
    if (!persistentEntityId) {
      throw new Error(
        "IDENTITY_REVIEW_PRIOR_TARGET_NOT_EXPOSED",
      );
    }
    return `prior-object:${sha256(persistentEntityId).slice(0, 20)}`;
  };
  const draftDecisions =
    buildDraftChapterAssignmentDecisions(items);
  const reviewOutputSchema = finalReviewSchema(items.length);
  const persistentContextEnabled = input.config.IDENTITY_REVIEW_PERSISTENT_CONTEXT !== "0";
  const reconsiderationEnabled = input.config.IDENTITY_REVIEW_RECONSIDERATION !== "0";
  const cacheSchema = z.object({
    review: reviewOutputSchema,
    toolTrace: z.array(identityReviewTraceSchema),
    acceptedComparisons: z.array(acceptedIdentityComparisonSchema).optional(),
    revisionRoutedReferentHandles: z.array(z.string().min(1)).optional(),
    // IDENTITY_BATCHED_WINDOWS: the model's duplicate-prior signals, in
    // review handles. Absent in caches written before they were returned.
    priorDuplicateSignals: z.array(priorDuplicateSignalSchema).optional(),
  }).superRefine((value, ctx) => {
    if (persistentContextEnabled && !value.acceptedComparisons)
      ctx.addIssue({ code: "custom", path: ["acceptedComparisons"], message: "IDENTITY_REVIEW_CONTEXT_CACHE_MISSING" });
    if (value.revisionRoutedReferentHandles?.some((handle) => !itemByHandle.has(handle)))
      ctx.addIssue({ code: "custom", path: ["revisionRoutedReferentHandles"], message: "IDENTITY_REVIEW_REVISION_HANDLE_NOT_EXPOSED" });
  });
  const batchedWindows = identityBatchedWindowsEnabled(input.config);
  const cacheKey = {
      phase: "chapter_assignment_review",
      failClosed: input.config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0",
      agentToolBatchRepair: process.env.AGENT_TOOL_BATCH_REPAIR !== "0",
      compilerFingerprint: await moduleSourceFingerprint(import.meta.url),
      comparisonToolScopes: input.config.IDENTITY_REVIEW_TOOL_SCOPES !== "0",
      comparisonExactWordComparisons: input.config.IDENTITY_REVIEW_EXACT_WORD_COMPARISONS !== "0",
      comparisonCompactDifferences: input.config.IDENTITY_REVIEW_COMPACT_DIFFERENCES !== "0",
      comparisonReferentScope: input.config.IDENTITY_REVIEW_REFERENT_SCOPE !== "0",
      ...(reconsiderationEnabled ? {
        comparisonReconsideration: true,
        comparisonReconsiderationFingerprint: await moduleSourceFingerprint(
          new URL("./identity-review-reconsideration.ts", import.meta.url).href,
        ),
      } : {}),
      ...(persistentContextEnabled ? { persistentContext: true } : {}),
      designationScope: input.config.IDENTITY_REVIEW_DESIGNATION_SCOPE !== "0",
      contentFinalPhaseReserve: input.config.CONTENT_FINAL_PHASE_RESERVE !== "0",
      historianQueryBeforeLimit: input.config.HISTORIAN_QUERY_BEFORE_LIMIT !== "0",
      comparisonReviewFingerprint: await moduleSourceFingerprint(
        new URL("./identity-review-comparisons.ts", import.meta.url).href,
      ),
      comparisonTransportFingerprint: await moduleSourceFingerprint(
        import.meta.resolve("@lotm/llm"),
      ),
      ...(batchedWindows ? {
        batchedWindows: {
          promptVersion: BATCHED_PROMPT_VERSION,
          inputFormat: BATCHED_INPUT_FORMAT,
          model: identityBatchedWindowsModel(input.config),
          settings: batchedWindowSettings,
          requestArm: identityBatchedRequestArm(input.config),
          coreFingerprint: await moduleSourceFingerprint(
            new URL("./identity-batched-core.ts", import.meta.url).href,
          ),
          runnerFingerprint: await moduleSourceFingerprint(
            new URL("./identity-batched-windows.ts", import.meta.url).href,
          ),
        },
      } : {}),
      structuredOutputProtocolVersion,
      model: chatModelIdentity(input.config).cacheTag,
      contextWindow: structuredAgentContextWindow,
      reviewSchema: z.toJSONSchema(reviewOutputSchema),
      chapter: input.chapter,
      referentCount: items.length,
      // Keep every semantic excerpt once. The run-bound candidate-set ID
      // prevents reuse against a later Historian invocation.
      assignments: items.map((item) => ({
        handle: item.handle,
        sourceReferent: item.assignment.entity,
        manifest: item.manifest,
        context: item.assignment.context,
        priorCandidateSetId:
          item.assignment.priorCandidateSetId,
      })),
      draftDecisions,
      source: input.blocks,
    };
  const cached = await cachedJsonArtifact<z.infer<typeof cacheSchema>>({
    directory: identityReviewCacheDirectory,
    key: cacheKey,
    schema: cacheSchema,
    generate: async () => {
      if (batchedWindows) {
        // Replaces the per-referent comparison conversations; kind review,
        // naming and materialization below consume its result unchanged.
        return reviewIdentityBatchedWindows({
          config: input.config,
          chapter: input.chapter,
          blocks: input.blocks,
          items,
        });
      }
      return reviewIdentityComparisons({
        ...input,
        // Naming is a separate, lossless subtask after the fixed partition.
        // Preserve the validated identity-only request in either flag arm.
        config: { ...input.config, IDENTITY_REVIEW_DESIGNATION_SCOPE: "0" },
        items,
        draftDecisions,
        priorObjectHandle: priorObjectReviewHandle,
      });
    },
  });
  // Component-kind review (default ON): a focused constrained-format call per
  // eligible accepted component, after the identity partition is final and
  // before materialization. The island keeps its own byte-keyed per-component
  // cache, so an identity cache hit replays reviewed kinds deterministically
  // without model calls. A failure stops by default and is never cached; the
  // legacy SEMANTIC_REVIEW_FAIL_CLOSED=0 arm alone permits degradation. With
  // COMPONENT_KIND_REVIEW off nothing below runs and materialization is
  // byte-identical to the pre-review pipeline.
  const componentKindReviewEnabled =
    input.config.COMPONENT_KIND_REVIEW !== "0";
  let kindDecisions: ReviewedEntityKindDecision[] = [];
  let kindPartition: AcceptedComponentKindReviewPartition | null = null;
  let reviewedKindDecisions: ReviewedComponentKindDecision[] = [];
  let degradedComponentHandles = new Set<string>();
  let kindReviewCacheHit = true;
  let eligibleKindComponentCount = 0;
  if (componentKindReviewEnabled) {
    kindPartition = projectComponentKindReviewPartition({
      items,
      decisions: cached.value.review.decisions,
      draftDecisions,
      blocks: input.blocks,
      priorObjectHandle: priorObjectReviewHandle,
      revisionRoutedReferentHandles: cached.value.revisionRoutedReferentHandles,
      acceptedComparisons: cached.value.acceptedComparisons,
      acceptedMeaningEnabled: input.config.COMPONENT_KIND_ACCEPTED_MEANING !== "0",
    });
    eligibleKindComponentCount =
      kindPartition.requiredComponents.length;
    const kindReview = await reviewComponentKindsWithDegrade({
      config: input.config,
      chapter: input.chapter,
      partition: kindPartition,
      onInvalidOutput:
        process.env.INGEST_DEBUG === "1"
          ? (event) =>
              process.stderr.write(
                `${JSON.stringify({
                  stage: "component_kind_invalid_output",
                  chapter: input.chapter,
                  seed: event.seed,
                  repairAttempt: event.repairAttempt,
                  content: event.content,
                  failureCode:
                    event.error instanceof Error
                      ? event.error.message
                      : String(event.error),
                })}\n`,
              )
          : undefined,
    });
    degradedComponentHandles = kindReview.degradedComponentHandles;
    kindReviewCacheHit = kindReview.cacheHit;
    reviewedKindDecisions = kindReview.decisions;
  }
  assertReviewedEntityKindDecisionSet({
    partition: kindPartition,
    kindDecisions: reviewedKindDecisions,
    degradedComponentHandles,
    componentKindReviewEnabled,
  });
  if (kindPartition) {
    kindDecisions = reviewedKindDecisionsFromComponentResult({
      partitionHash: kindPartition.partitionHash,
      decisionSetHash: sha256(
        JSON.stringify(
          reviewedKindDecisions.map(
            ({ cacheHit: _cacheHit, ...decision }) => decision,
          ),
        ),
      ),
      decisions: reviewedKindDecisions,
    });
  }
  let namingCacheHit = true;
  type NamingComponent = ReturnType<typeof assignmentPartitionComponents>[number];
  const isNamed = (component: NamingComponent) =>
    component.root.source === "new" || component.root.source === "prior_corpus";
  const nameComponents = async (namedComponents: readonly NamingComponent[], namingComponents: readonly NamingComponent[]) => {
    const namingDecisions: ReviewedObjectNaming[] = [];
    if (identityNamingChapterPrefix(input.config)) {
      // Chapter-prefix layout: every admission, then every heading, so
      // consecutive requests share one prefix. Each heading still sees only its
      // own component's admission; the decisions are the same two judgments.
      const requests = namedComponents.map((component) => buildObjectNamingRequest({
        chapter: input.chapter, component, components: namingComponents, blocks: input.blocks, items, chapterPrefix: true,
      }));
      const admissions = [];
      for (const request of requests) admissions.push(await reviewObjectNamingAdmission(input.config, request));
      for (const [index, component] of namedComponents.entries()) {
        const heading = await reviewObjectNamingHeading(input.config, requests[index]!, admissions[index]!.value);
        namingCacheHit &&= admissions[index]!.cacheHit && heading.cacheHit;
        namingDecisions.push({ rootHandle: component.root.targetHandle, memberHandles: component.members.map(m => m.referentHandle), admissions: admissions[index]!.value.admissions, primary: heading.value.primary });
      }
    } else for (const component of namedComponents) {
      const naming = await reviewObjectNaming(input.config, buildObjectNamingRequest({
        chapter: input.chapter, component, components: namingComponents, blocks: input.blocks, items,
      }));
      namingCacheHit &&= naming.cacheHit;
      namingDecisions.push({ rootHandle: component.root.targetHandle, memberHandles: component.members.map(m => m.referentHandle), admissions: naming.admissions, primary: naming.primary });
    }
    return namingDecisions;
  };
  let review = cached.value.review;
  let acceptedComparisons = cached.value.acceptedComparisons ?? [];
  let toolTrace = cached.value.toolTrace;
  let namingComponents = identityObjectNamingEnabled(input.config)
    ? assignmentPartitionComponents(items, review.decisions, priorObjectReviewHandle, undefined, true) : [];
  let namingDecisions = await nameComponents(namingComponents.filter(isNamed), namingComponents);
  // IDENTITY_HEADING_COLLISION_REVIEW and IDENTITY_MEANING_REFERENCE_REVIEW:
  // equal headings, or a window meaning containing another entity's name,
  // select pairs for the window model; its same verdicts re-assemble the
  // partition, and only the components that changed are named again.
  let collisionCacheHit = true;
  if (batchedWindows && identityObjectNamingEnabled(input.config) && identityPairReviewEnabled(input.config)) {
    if (componentKindReviewEnabled) throw new Error("IDENTITY_HEADING_COLLISION_REQUIRES_KIND_REVIEW_OFF");
    const collision = await reviewIdentityPairs({
      config: input.config, chapter: input.chapter, blocks: input.blocks, items, toolTrace,
      components: namingComponents, naming: namingDecisions,
    });
    collisionCacheHit = collision.cacheHit;
    toolTrace = [...toolTrace, ...collision.trace];
    if (collision.assembled) {
      review = { ...review, decisions: collision.assembled.decisions };
      acceptedComparisons = collision.assembled.acceptedComparisons;
      const joined = assignmentPartitionComponents(items, review.decisions, priorObjectReviewHandle, undefined, true);
      const key = (rootHandle: string, members: readonly string[]) => `${rootHandle}|${[...members].sort().join(",")}`;
      const kept = new Map(namingDecisions.map((naming) => [key(naming.rootHandle, naming.memberHandles), naming]));
      const keyOf = (component: NamingComponent) => key(component.root.targetHandle, component.members.map((m) => m.referentHandle));
      const named = joined.filter(isNamed);
      const fresh = await nameComponents(named.filter((component) => !kept.has(keyOf(component))), joined);
      namingDecisions = named.map((component) => kept.get(keyOf(component)) ??
        fresh.find((naming) => naming.rootHandle === component.root.targetHandle)!);
      namingComponents = joined;
    }
  }
  let materialized = await materializeChapterAssignments({
    items,
    decisions: review.decisions,
    blocks: input.blocks,
    historian: input.historian,
    priorReferenceOffset: input.priorReferenceOffset,
    kindDecisions,
  });
  if (identityObjectNamingEnabled(input.config)) materialized = materializeReviewedObjectNames({
    materialized, items, components: namingComponents, naming: namingDecisions,
  });
  if (componentKindReviewEnabled) {
    process.stdout.write(
      `${JSON.stringify({
        stage: "component_kind_review",
        chapter: input.chapter,
        eligible: eligibleKindComponentCount,
        reviewed: kindDecisions.length,
        changed: materialized.kindAssignments.length,
        degraded: degradedComponentHandles.size,
        cacheHit: kindReviewCacheHit,
        decisionHash: sha256(JSON.stringify(kindDecisions)),
      })}\n`,
    );
  }
  process.stdout.write(
    `${JSON.stringify({
      stage: "chapter_identity_review",
      chapter: input.chapter,
      referents: items.length,
      existing: review.decisions.filter(
        (decision) => decision.decision === "existing",
      ).length,
      created: review.decisions.filter(
        (decision) => decision.decision === "new",
      ).length,
      unresolved: review.decisions.filter(
        (decision) => decision.decision === "unresolved",
      ).length,
      cacheHit: cached.cacheHit,
      decisionHash: sha256(
        JSON.stringify(review.decisions),
      ),
    })}\n`,
  );
  return {
    output: materialized.output,
    priorReferences: materialized.priorReferences,
    review,
    toolTrace,
    acceptedComparisons,
    priorDuplicateSignals: cached.value.priorDuplicateSignals ?? [],
    reviewInputHash: sha256(JSON.stringify(cacheKey)),
    cacheHit: cached.cacheHit && kindReviewCacheHit && namingCacheHit && collisionCacheHit,
    referentCount: items.length,
    referenceMap: materialized.referenceMap,
    mentionBindings: materialized.mentionBindings,
    namingDecisions,
    kindAssignments: materialized.kindAssignments,
  };
}
