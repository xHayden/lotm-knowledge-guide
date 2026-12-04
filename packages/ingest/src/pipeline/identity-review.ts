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
import { identityComparisonReviewEnabled, reviewIdentityComparisons } from "./identity-review-comparisons";
import {
  batchedWindowSettings,
  identityBatchedRequestArm,
  identityBatchedWindowsEnabled,
  identityBatchedWindowsModel,
  reviewIdentityBatchedWindows,
} from "./identity-batched-windows";
import { BATCHED_INPUT_FORMAT, BATCHED_PROMPT_VERSION } from "./identity-batched-core";
import { buildObjectNamingRequest, identityObjectNamingEnabled, materializeReviewedObjectNames, reviewObjectNaming, type ReviewedObjectNaming } from "./identity-review-naming";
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
  isRetryableModelFailure,
  retryTransientModelOperation,
  structuredAgentChat,
  structuredAgentContextWindow,
  structuredOutputProtocolVersion,
} from "./ollama";

const identityReviewCacheDirectory = new URL(
  "../../../../.data/identity-review-cache/",
  import.meta.url,
);
// Referents inspected per inspect_chapter_referents page. The reviewer must
// inspect every referent before it can accept, and each turn re-sends the whole
// accumulated transcript, so more turns means more replayed tokens. A larger
// page cuts a ~105-referent chapter from ~14 inspection turns to ~5 with no
// change to what is inspected; manifest entries are compact enough to fit the
// context window comfortably.
const manifestPageSize = 24;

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

const identityReviewCompletionSchema = z.object({
  status: z.literal("complete"),
});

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

function jsonSchemaParameters(schema: z.ZodType) {
  const { $schema: _schema, ...parameters } = z.toJSONSchema(schema);
  return parameters;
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

function finalDecisionSetIsValid(
  items: readonly ChapterAssignmentReviewItem[],
  inspectedHandles: ReadonlySet<string>,
  decisions: readonly ChapterAssignmentDecision[],
) {
  const itemByHandle = new Map(
    items.map((item) => [item.handle, item] as const),
  );
  if (
    inspectedHandles.size !== items.length ||
    items.some((item) => !inspectedHandles.has(item.handle)) ||
    decisions.length !== items.length
  ) {
    return false;
  }
  const decisionByHandle = new Map<
    string,
    ChapterAssignmentDecision[]
  >();
  for (const decision of decisions) {
    const values = decisionByHandle.get(decision.referentHandle) ?? [];
    values.push(decision);
    decisionByHandle.set(decision.referentHandle, values);
  }
  for (const item of items) {
    const values = decisionByHandle.get(item.handle);
    if (values?.length !== 1) return false;
    const decision = values[0]!;
    if (decision.decision === "existing") {
      if (
        !decision.targetHandle ||
        (!decision.designationKind && decision.designationText !== null) ||
        !item.targets.has(decision.targetHandle)
      ) {
        return false;
      }
    } else if (decision.decision === "new") {
      if (
        decision.targetHandle !== null ||
        !decision.designationKind
      ) {
        return false;
      }
    } else if (
      decision.targetHandle !== null ||
      decision.designationKind !== null
    ) {
      return false;
    }
  }

  // A current-chapter assignment may point in either source direction so an
  // earlier vague caricature can continue through a later proper name. Ensure
  // every chain is acyclic and reaches an affirmative new object or a supplied
  // prior-corpus target; no fact may later attach through a referent the same
  // review deferred.
  const singleDecision = new Map(
    decisions.map((decision) => [
      decision.referentHandle,
      decision,
    ]),
  );
  const reachesObject = (
    handle: string,
    seen: Set<string>,
  ): boolean => {
    if (seen.has(handle)) return false;
    seen.add(handle);
    const item = itemByHandle.get(handle);
    const decision = singleDecision.get(handle);
    if (!item || !decision || decision.decision === "unresolved") {
      return false;
    }
    if (decision.decision === "new") return true;
    const target = decision.targetHandle
      ? item.targets.get(decision.targetHandle)
      : undefined;
    if (!target) return false;
    return target.kind === "prior_candidate"
      ? true
      : reachesObject(target.referentHandle, seen);
  };
  return decisions.every(
    (decision) =>
      decision.decision === "unresolved" ||
      reachesObject(decision.referentHandle, new Set()),
  );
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

const identityReviewSystemPrompt = `
You are the final semantic identity reviewer for all source-local referent
assignments in one private fiction chapter. An earlier resolver proposed each
assignment independently. The controller preserves those exact assignments as
one actionable working object partition before facts or database IDs exist.
Review that partition; do not regenerate scalar assignment edges and do not
copy unchanged components back to the controller.

Each object group lists every source designation that names that same object.
Choose one member as anchorReferentHandle only to make the data structure
concrete; anchor choice never controls the reader heading. For priorObjects,
priorTargetHandle must be one target supplied on that anchor referent. Classify
each designation as name, alias, title, translation, or provisional when
changing its classification; otherwise the controller preserves the current
classification. The controller stores every designation on one object and
chooses the latest supported proper name for the reader heading. Give each
changed group a concise source-based rationale.

Fiction may introduce a person through a vague description and reveal a proper
name later. One continuing actor or consciousness can acquire a personal name,
embodied identity, title, card, role, or persona. When the inspected source
establishes that bridge, extend the earlier object and keep every designation
on it. Short and full names can likewise continue one character.
An occupational title or role predicated of a person is a designation of that
person, not a separate person: in an invented sentence like "her uncle was a
harbor captain," "her uncle" and "harbor captain" designate one person while
the harbor authority remains a distinct organization. A shortened form can
likewise continue a full designation when source context establishes it, such
as "Old Asteric language" followed by "Asteric" as the language.

Do not collapse related people, owners and possessions, members and
organizations, successors, class/instance pairs, or true homonyms. In
relational apposition such as "his elder brother, Benson," Benson is the
brother—not another designation for the person denoted by "his." Shared words,
exact names, kinds, proximity, retrieval scores, and the earlier proposal are
signals only, never identity proof.

Use this exact workflow:

1. Page through inspect_chapter_referents until nextOffset is null. It returns
   each compact manifest together with exact evidence and bounded context.
2. Call review_identity_draft({}) by itself. Compare every proposed component
   against the complete chapter source.
3. If the working partition is already correct, call
   accept_identity_partition({}) by itself on the next turn. Do not resubmit
   unchanged components.
4. If any components are wrong, call revise_identity_components by itself.
   Select a short rN handle from every affected current component, then provide
   a replacement partition only for their complete member union through
   newObjects, priorObjects, and unresolved. The controller preserves every
   unselected component byte-for-byte, rejects partial coverage or outsiders,
   and returns the normalized changed components. Inspect that result before
   making another revision or accepting it on a later turn.
5. Only after accept_identity_partition reports acceptance, return the tiny final JSON
   object {"status":"complete"}. Never put partition data in the final response;
   the controller builds typed assignments from its accepted working partition.

Use inspect_prior_target only when prior facts or neighbors are needed. Decide
only from supplied chapter source and tool results. Do not invent handles,
names, facts, or source text. Never combine review_identity_draft,
revise_identity_components, or accept_identity_partition with another tool call
in the same assistant turn; you must read each result before the next semantic
action.
`.trim();

export async function reviewChapterAssignments(input: {
  config: IngestionConfig;
  historian: Historian;
  chapter: number;
  blocks: readonly SourceBlock[];
  assignments: readonly ResolutionReviewAssignment[];
  priorReferenceOffset: number;
}) {
  const sharedPriorHandles = input.config.IDENTITY_REVIEW_SHARED_PRIOR_HANDLES !== "0";
  const comparisonReview = identityComparisonReviewEnabled(input.config);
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
  const systemPrompt = identityReviewSystemPrompt + (sharedPriorHandles && priorHandlesByEntity.size > 0
    ? "\n\nPrior pN handles have one chapter-wide identity. The same pN on two referent cards denotes the same stored prior object; each anchor must still use a target supplied on its own card. The draft root uses this same pN handle."
    : "");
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
  const draftDecisionByHandle = new Map(
    draftDecisions.map(
      (decision) =>
        [decision.referentHandle, decision] as const,
    ),
  );
  const reviewOutputSchema = finalReviewSchema(items.length);
  const pageArgumentsSchema = z.object({
    offset: z.number().int().nonnegative().default(0),
    limit: z
      .number()
      .int()
      .min(1)
      .max(manifestPageSize)
      .default(manifestPageSize),
  });
  const referentHandleSchema = z.enum(
    items.map((item) => item.handle) as [string, ...string[]],
  );
  const emptyArgumentsSchema = z.object({});
  const partitionMemberSchema = z.object({
    referentHandle: referentHandleSchema,
    designationKind: resolvedDesignationKindSchema.optional(),
  });
  const newObjectGroupSchema = z.object({
    anchorReferentHandle: referentHandleSchema,
    members: z
      .array(partitionMemberSchema)
      .min(1)
      .max(items.length),
    rationale: z.string().trim().min(1),
  });
  const priorTargetHandles = [
    ...new Set(
      items.flatMap((item) =>
        [...item.targets.values()].flatMap((target) =>
          target.kind === "prior_candidate"
            ? [target.handle]
            : [],
        ),
      ),
    ),
  ];
  const priorTargetHandleSchema =
    priorTargetHandles.length > 0
      ? z.enum(
          priorTargetHandles as [string, ...string[]],
        )
      : z.string().min(1);
  const priorObjectGroupSchema = z.object({
    anchorReferentHandle: referentHandleSchema,
    priorTargetHandle: priorTargetHandleSchema,
    members: z
      .array(partitionMemberSchema)
      .min(1)
      .max(items.length),
    rationale: z.string().trim().min(1),
  });
  const unresolvedReferentSchema = z.object({
    referentHandle: referentHandleSchema,
    rationale: z.string().trim().min(1),
  });
  // The model omits a partition array whenever it has nothing for that category
  // (e.g. no unresolved referents). Forcing each to be present made gemma stall:
  // it dropped `unresolved`, the tool rejected the entire call on a Zod "expected
  // array, received undefined", and the agent looped on that error until its turn
  // budget was exhausted. Default every partition list to empty — genuinely
  // uncovered referents are still caught below by the missingHandles check, so a
  // "nothing here" omission is now a valid empty partition instead of a hard fail.
  const revisionArgumentsSchema = z.object({
    selectedReferentHandles: z
      .array(referentHandleSchema)
      .min(1)
      .max(items.length),
    newObjects: z
      .array(newObjectGroupSchema)
      .max(items.length)
      .default([]),
    priorObjects:
      priorTargetHandles.length > 0
        ? z
            .array(priorObjectGroupSchema)
            .max(items.length)
            .default([])
        : z
            .array(priorObjectGroupSchema)
            .length(0)
            .default([]),
    unresolved: z
      .array(unresolvedReferentSchema)
      .max(items.length)
      .default([]),
  });
  type IdentityRevision = z.infer<
    typeof revisionArgumentsSchema
  >;
  const normalizeRevisionPartition = (
    submitted: IdentityRevision,
    expectedHandles: ReadonlySet<string>,
    reviewedDesignationKinds: ReadonlyMap<
      string,
      ResolvedDesignationKind
    >,
  ) => {
    const decisions = new Map<
      string,
      ChapterAssignmentDecision
    >();
    const issues: Array<{
      referentHandle: string;
      code:
        | "anchor_not_member"
        | "duplicate_referent"
        | "prior_target_not_supplied_for_anchor";
    }> = [];
    const record = (
      decision: ChapterAssignmentDecision,
    ) => {
      if (decisions.has(decision.referentHandle)) {
        issues.push({
          referentHandle: decision.referentHandle,
          code: "duplicate_referent",
        });
        return;
      }
      decisions.set(decision.referentHandle, decision);
    };
    const designationKindFor = (
      member: z.infer<typeof partitionMemberSchema>,
    ): ResolvedDesignationKind =>
      member.designationKind ??
      reviewedDesignationKinds.get(
        member.referentHandle,
      ) ??
      itemByHandle.get(member.referentHandle)?.assignment.entity
        .nameKind ??
      "provisional";

    for (const group of submitted.newObjects) {
      if (
        !group.members.some(
          (member) =>
            member.referentHandle ===
            group.anchorReferentHandle,
        )
      ) {
        issues.push({
          referentHandle: group.anchorReferentHandle,
          code: "anchor_not_member",
        });
      }
      for (const member of group.members) {
        record({
          referentHandle: member.referentHandle,
          decision:
            member.referentHandle ===
            group.anchorReferentHandle
              ? "new"
              : "existing",
          targetHandle:
            member.referentHandle ===
            group.anchorReferentHandle
              ? null
              : group.anchorReferentHandle,
          designationKind: designationKindFor(member),
          rationale: group.rationale,
        });
      }
    }

    for (const group of submitted.priorObjects) {
      if (
        !group.members.some(
          (member) =>
            member.referentHandle ===
            group.anchorReferentHandle,
        )
      ) {
        issues.push({
          referentHandle: group.anchorReferentHandle,
          code: "anchor_not_member",
        });
      }
      const priorTarget = itemByHandle
        .get(group.anchorReferentHandle)
        ?.targets.get(group.priorTargetHandle);
      if (priorTarget?.kind !== "prior_candidate") {
        issues.push({
          referentHandle: group.anchorReferentHandle,
          code: "prior_target_not_supplied_for_anchor",
        });
      }
      for (const member of group.members) {
        record({
          referentHandle: member.referentHandle,
          decision: "existing",
          targetHandle:
            member.referentHandle ===
            group.anchorReferentHandle
              ? group.priorTargetHandle
              : group.anchorReferentHandle,
          designationKind: designationKindFor(member),
          rationale: group.rationale,
        });
      }
    }

    for (const unresolved of submitted.unresolved) {
      record({
        referentHandle: unresolved.referentHandle,
        decision: "unresolved",
        targetHandle: null,
        designationKind: null,
        rationale: unresolved.rationale,
      });
    }

    const missingHandles = items.flatMap((item) =>
      expectedHandles.has(item.handle) &&
      !decisions.has(item.handle)
        ? [item.handle]
        : [],
    );
    const unexpectedHandles = items.flatMap((item) =>
      !expectedHandles.has(item.handle) &&
      decisions.has(item.handle)
        ? [item.handle]
        : [],
    );
    const ordered = items.flatMap((item) => {
      if (!expectedHandles.has(item.handle)) return [];
      const decision = decisions.get(item.handle);
      return decision ? [decision] : [];
    });
    return {
      decisions: ordered,
      issues,
      missingHandles,
      unexpectedHandles,
    };
  };
  const priorArgumentsSchema = z
    .object({
      referentHandle: referentHandleSchema,
      targetHandle: z.string().min(1),
      query: z.string().trim().min(1).max(200).optional(),
    })
    .superRefine((value, context) => {
      const target = itemByHandle
        .get(value.referentHandle)
        ?.targets.get(value.targetHandle);
      if (target?.kind === "prior_candidate") return;
      context.addIssue({
        code: "custom",
        path: ["targetHandle"],
        message:
          "targetHandle must be a supplied prior-corpus target for referentHandle",
      });
    });
  const statefulIdentityToolNames = [
    "review_identity_draft",
    "revise_identity_components",
    "accept_identity_partition",
  ] as const;
  const statefulIdentityTools = new Set<string>(
    statefulIdentityToolNames,
  );
  const tools = [
    {
      type: "function" as const,
      function: {
        name: "inspect_chapter_referents",
        description:
          "Page through every source-local referent once. Each page returns its compact manifest, exact draft assignment, evidence, and bounded source context. Continue until nextOffset is null.",
        parameters: jsonSchemaParameters(pageArgumentsSchema),
      },
    },
    {
      type: "function" as const,
      function: {
        name: "inspect_prior_target",
        description:
          "Optionally inspect prior-corpus facts and neighbors for one supplied prior target when chapter source alone does not distinguish continuity.",
        parameters: jsonSchemaParameters(priorArgumentsSchema),
      },
    },
    {
      type: "function" as const,
      function: {
        name: "review_identity_draft",
        description:
          "After complete chapter inspection, inspect the controller-owned working object partition. If it is correct, call accept_identity_partition({}) on the next turn. Do not copy unchanged components into a revision.",
        parameters: jsonSchemaParameters(emptyArgumentsSchema),
      },
    },
    {
      type: "function" as const,
      function: {
        name: "revise_identity_components",
        description:
          "Atomically replace only affected complete components. Select at least one rN handle from every current component being changed. Then cover the controller-expanded union exactly once across newObjects, priorObjects, and unresolved; omit all unchanged components. A designationKind is needed only when changing its current classification.",
        parameters: jsonSchemaParameters(
          revisionArgumentsSchema,
        ),
      },
    },
    {
      type: "function" as const,
      function: {
        name: "accept_identity_partition",
        description:
          "Accept the current controller-owned partition after reviewing the latest draft or revision result. Call with {} by itself on a later assistant turn.",
        parameters: jsonSchemaParameters(
          emptyArgumentsSchema,
        ),
      },
    },
  ];
  const blockById = new Map(
    input.blocks.map((block, index) => [
      block.id,
      { block, index },
    ] as const),
  );
  const request = {
    chapter: input.chapter,
    referentCount: items.length,
    manifestPageSize,
    task:
      "Inspect the complete chapter and review the controller-owned object partition. Revise only affected components when necessary, accept the correct working partition, then return only the completion status.",
  };
  const persistentContextEnabled = comparisonReview && input.config.IDENTITY_REVIEW_PERSISTENT_CONTEXT !== "0";
  const reconsiderationEnabled = comparisonReview && input.config.IDENTITY_REVIEW_RECONSIDERATION !== "0";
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
      ...(comparisonReview ? {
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
      } : {}),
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
      prompt: systemPrompt,
      completionSchema: z.toJSONSchema(
        identityReviewCompletionSchema,
      ),
      reviewSchema: z.toJSONSchema(reviewOutputSchema),
      draftReviewSchema: z.toJSONSchema(
        emptyArgumentsSchema,
      ),
      componentRevisionSchema: z.toJSONSchema(
        revisionArgumentsSchema,
      ),
      partitionAcceptanceSchema: z.toJSONSchema(
        emptyArgumentsSchema,
      ),
      request,
      // Keep every semantic excerpt once. Current chapter targets are derived
      // from this complete catalog; repeating every target map here would
      // restore the quadratic payload that the tool boundary avoids. The
      // run-bound candidate-set ID prevents reuse against a later Historian
      // invocation.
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
      if (comparisonReview) {
        return reviewIdentityComparisons({
          ...input,
          // Naming is a separate, lossless subtask after the fixed partition.
          // Preserve the validated identity-only request in either flag arm.
          config: { ...input.config, IDENTITY_REVIEW_DESIGNATION_SCOPE: "0" },
          items,
          draftDecisions,
          priorObjectHandle: priorObjectReviewHandle,
        });
      }
      try {
        return await retryTransientModelOperation(
          async (retryIndex) => {
          const inspectedHandles = new Set<string>();
          const inspectedPriorTargets = new Set<string>();
          let draftReviewed = false;
          let workingDecisions = draftDecisions.map(
            (decision) => ({ ...decision }),
          );
          const reviewedDesignationKinds = new Map<
            string,
            ResolvedDesignationKind
          >(
            items.map((item) => {
              const draftKind =
                draftDecisionByHandle.get(item.handle)
                  ?.designationKind;
              return [
                item.handle,
                draftKind ??
                  item.assignment.entity.nameKind ??
                  "provisional",
              ] as const;
            }),
          );
          let partitionRevision = 0;
          let acceptedRevision: number | null = null;
          let revisionRepairRequired = false;
          const requiredRepairHandles = new Set<string>();
          let repairScopeUnknown = false;
          let currentAssistantTurn = 0;
          let blockedSemanticTurn: number | null = null;
          let lastProjectionTurn = -1;
          const toolTrace: Array<
            z.infer<typeof identityReviewTraceSchema>
          > = [];
          const agentTrace: unknown[] = [];
          const nextUninspectedOffset = () => {
            const index = items.findIndex(
              (item) => !inspectedHandles.has(item.handle),
            );
            return index < 0 ? null : index;
          };
          const requireRepairForRevisionAttempt = (
            rawArguments: unknown,
          ) => {
            acceptedRevision = null;
            revisionRepairRequired = true;
            let candidateArguments = rawArguments;
            if (typeof candidateArguments === "string") {
              try {
                candidateArguments = JSON.parse(
                  candidateArguments,
                );
              } catch {
                repairScopeUnknown = true;
                return;
              }
            }
            if (
              !candidateArguments ||
              typeof candidateArguments !== "object"
            ) {
              repairScopeUnknown = true;
              return;
            }
            const argumentRecord = candidateArguments as Record<
              string,
              unknown
            >;
            const mentionedHandles = new Set<string>();
            const recordHandle = (value: unknown) => {
              if (
                typeof value === "string" &&
                itemByHandle.has(value)
              ) {
                mentionedHandles.add(value);
              }
            };
            const selected =
              argumentRecord.selectedReferentHandles;
            if (Array.isArray(selected)) {
              for (const handle of selected) {
                recordHandle(handle);
              }
            }
            for (const collectionName of [
              "newObjects",
              "priorObjects",
            ] as const) {
              const groups =
                argumentRecord[collectionName];
              if (!Array.isArray(groups)) continue;
              for (const group of groups) {
                if (!group || typeof group !== "object") {
                  continue;
                }
                const groupRecord = group as Record<
                  string,
                  unknown
                >;
                recordHandle(
                  groupRecord.anchorReferentHandle,
                );
                if (!Array.isArray(groupRecord.members)) {
                  continue;
                }
                for (const member of groupRecord.members) {
                  if (
                    member &&
                    typeof member === "object"
                  ) {
                    recordHandle(
                      (
                        member as Record<string, unknown>
                      ).referentHandle,
                    );
                  }
                }
              }
            }
            const unresolved = argumentRecord.unresolved;
            if (Array.isArray(unresolved)) {
              for (const entry of unresolved) {
                if (entry && typeof entry === "object") {
                  recordHandle(
                    (
                      entry as Record<string, unknown>
                    ).referentHandle,
                  );
                }
              }
            }
            if (mentionedHandles.size === 0) {
              repairScopeUnknown = true;
              return;
            }
            try {
              for (const component of
                assignmentPartitionComponents(
                  items,
                  workingDecisions,
                  priorObjectReviewHandle,
                  reviewedDesignationKinds,
                )) {
                if (
                  component.members.some((member) =>
                    mentionedHandles.has(
                      member.referentHandle,
                    ),
                  )
                ) {
                  for (const member of component.members) {
                    requiredRepairHandles.add(
                      member.referentHandle,
                    );
                  }
                }
              }
            } catch {
              // The typed callback will preserve the deterministic failure.
              // Until then, never allow acceptance against unknown scope.
              repairScopeUnknown = true;
            }
          };
          const finalReadiness = ():
            | { ready: true }
            | {
                ready: false;
                feedback: string;
                progressKey: string;
              } => {
            const nextOffset = nextUninspectedOffset();
            if (nextOffset !== null) {
              return {
                ready: false,
                progressKey:
                  `inspection:${inspectedHandles.size}:${nextOffset}` +
                  `:prior:${inspectedPriorTargets.size}`,
                feedback:
                  `Required chapter inspection is incomplete (${inspectedHandles.size}/${items.length}). ` +
                  `Call inspect_chapter_referents with offset ${nextOffset} and continue until nextOffset is null.`,
              };
            }
            if (!draftReviewed) {
              return {
                ready: false,
                progressKey:
                  "draft-unreviewed" +
                  `:prior:${inspectedPriorTargets.size}`,
                feedback:
                  "The controller-built draft object partition has not been reviewed. " +
                  "Call review_identity_draft({}) by itself.",
              };
            }
            if (revisionRepairRequired) {
              const requiredHandles = items.flatMap((item) =>
                requiredRepairHandles.has(item.handle)
                  ? [item.handle]
                  : [],
              );
              return {
                ready: false,
                progressKey:
                  `revision-repair:${partitionRevision}` +
                  `:${requiredHandles.join(",")}` +
                  `:unknown:${repairScopeUnknown}` +
                  `:prior:${inspectedPriorTargets.size}`,
                feedback:
                  "A revision attempt was rejected or malformed, so the earlier partition cannot be accepted as stale state. " +
                  `Call revise_identity_components by itself with one valid complete-component replacement covering the pending repair scope${
                    requiredHandles.length > 0
                      ? ` (${requiredHandles.join(", ")})`
                      : ""
                  }. ${
                    repairScopeUnknown
                      ? "If malformed arguments hid the selected handles, repeat that intended revision with valid arguments. "
                      : ""
                  }A valid no-op replacement of the pending scope is allowed.`,
              };
            }
            if (acceptedRevision !== partitionRevision) {
              return {
                ready: false,
                progressKey:
                  `partition-unaccepted:${partitionRevision}` +
                  `:prior:${inspectedPriorTargets.size}`,
                feedback:
                  "The current working object partition has not been accepted. " +
                  "If it is correct, call accept_identity_partition({}) by itself. Otherwise revise only the affected complete components.",
              };
            }
            return { ready: true };
          };
          try {
            const completion = await structuredAgentChat(
              input.config,
              identityReviewCompletionSchema,
              [
                {
                  role: "system",
                  content: systemPrompt,
                },
                { role: "user", content: JSON.stringify(request) },
              ],
              tools,
              async (name, rawArguments) => {
                let result: unknown;
                if (name === "inspect_chapter_referents") {
                  const parsed =
                    pageArgumentsSchema.parse(rawArguments);
                  const page = items.slice(
                    parsed.offset,
                    parsed.offset + parsed.limit,
                  );
                  const referents = page.map((item) => {
                    const sourceBlock = blockById.get(
                      item.assignment.entity.blockId,
                    );
                    if (!sourceBlock) {
                      throw new Error(
                        "IDENTITY_REVIEW_SOURCE_BLOCK_MISSING",
                      );
                    }
                    inspectedHandles.add(item.handle);
                    return {
                      ...item.manifest,
                      draftAssignment:
                        draftDecisionByHandle.get(item.handle),
                      exactEvidence: {
                        blockId: item.assignment.entity.blockId,
                        evidenceQuote:
                          item.assignment.entity.evidenceQuote,
                      },
                      sourceContext: item.assignment.context,
                    };
                  });
                  const nextOffset = nextUninspectedOffset();
                  result = {
                    totalReferents: items.length,
                    offset: parsed.offset,
                    inspectedCount: inspectedHandles.size,
                    nextOffset,
                    nextRequiredAction:
                      nextOffset === null
                        ? "Call review_identity_draft({}) by itself."
                        : `Inspect the next missing page at offset ${nextOffset}.`,
                    referents,
                  };
                } else if (name === "inspect_prior_target") {
                  const parsed =
                    priorArgumentsSchema.parse(rawArguments);
                  inspectedPriorTargets.add(
                    `${parsed.referentHandle}\0${parsed.targetHandle}`,
                  );
                  const item = itemByHandle.get(
                    parsed.referentHandle,
                  );
                  const target = item?.targets.get(
                    parsed.targetHandle,
                  );
                  if (target?.kind === "prior_candidate") {
                    const entityId =
                      input.historian.resolutionCandidateEntityId(
                        target.candidateSetId,
                        target.candidateHandle,
                      );
                    if (!entityId) {
                      result = { status: "target_not_exposed" };
                    } else {
                      const [facts, neighbors] = await Promise.all([
                        input.historian.call(
                          "get_prior_entity_facts",
                          {
                            entityRef: entityId,
                            query: parsed.query,
                            limit: 8,
                          },
                          "model",
                        ),
                        input.historian.call(
                          "get_prior_neighbors",
                          {
                            entityRef: entityId,
                            direction: "both",
                            predicates: [],
                            limit: 8,
                          },
                          "model",
                        ),
                      ]);
                      result = {
                        status: "ok",
                        target: {
                          name: target.name,
                          matchedDesignation:
                            target.matchedDesignation,
                          kind: target.objectKind,
                        },
                        facts,
                        neighbors,
                      };
                    }
                  } else {
                    // The invocation schema above owns supplied-handle
                    // membership. This branch is unreachable after parsing.
                    throw new Error(
                      "IDENTITY_REVIEW_PRIOR_TARGET_SCHEMA_DRIFT",
                    );
                  }
                } else if (name === "review_identity_draft") {
                  if (
                    blockedSemanticTurn ===
                    currentAssistantTurn
                  ) {
                    result = {
                      status: "semantic_tool_batch_rejected",
                      instruction:
                        "Call review_identity_draft by itself so you can inspect its result before the next semantic action.",
                    };
                  } else {
                    emptyArgumentsSchema.parse(rawArguments);
                    const nextOffset =
                      nextUninspectedOffset();
                    if (nextOffset !== null) {
                      result = {
                        status:
                          "chapter_inspection_incomplete",
                        inspectedCount:
                          inspectedHandles.size,
                        totalReferents: items.length,
                        nextOffset,
                        instruction:
                          "Inspect every chapter referent before reviewing the working partition.",
                      };
                    } else {
                      draftReviewed = true;
                      const components =
                        assignmentPartitionComponents(
                          items,
                          workingDecisions,
                          priorObjectReviewHandle,
                          reviewedDesignationKinds,
                        );
                      lastProjectionTurn =
                        currentAssistantTurn;
                      result = {
                        status:
                          partitionRevision === 0
                            ? "draft_partition_ready"
                            : "working_partition_ready",
                        componentCount: components.length,
                        components,
                        nextRequiredAction:
                          "If this partition is correct, call accept_identity_partition({}) by itself on the next turn. Otherwise revise only affected complete components; do not submit unchanged components.",
                      };
                    }
                  }
                } else if (
                  name === "revise_identity_components"
                ) {
                  if (
                    blockedSemanticTurn ===
                    currentAssistantTurn
                  ) {
                    result = {
                      status: "semantic_tool_batch_rejected",
                      instruction:
                        "Call revise_identity_components by itself. You must inspect the normalized revision result before another semantic action.",
                    };
                  } else {
                    const parsed =
                      revisionArgumentsSchema.parse(
                        rawArguments,
                      );
                    const nextOffset =
                      nextUninspectedOffset();
                    if (nextOffset !== null) {
                      result = {
                        status:
                          "chapter_inspection_incomplete",
                        inspectedCount:
                          inspectedHandles.size,
                        totalReferents: items.length,
                        nextOffset,
                        instruction:
                          "Inspect every chapter referent before revising the partition.",
                      };
                    } else if (!draftReviewed) {
                      result = {
                        status: "draft_review_required",
                        instruction:
                          "Call review_identity_draft({}) by itself before revising the partition.",
                      };
                    } else {
                      const selected = new Set<string>();
                      const duplicateSelectedHandles: string[] =
                        [];
                      for (const handle of
                        parsed.selectedReferentHandles) {
                        if (selected.has(handle)) {
                          duplicateSelectedHandles.push(
                            handle,
                          );
                        }
                        selected.add(handle);
                      }
                      const currentComponents =
                        assignmentPartitionComponents(
                          items,
                          workingDecisions,
                          priorObjectReviewHandle,
                          reviewedDesignationKinds,
                        );
                      const affectedHandles = new Set<string>();
                      for (const component of
                        currentComponents) {
                        if (
                          component.members.some((member) =>
                            selected.has(
                              member.referentHandle,
                            ),
                          )
                        ) {
                          for (const member of
                            component.members) {
                            affectedHandles.add(
                              member.referentHandle,
                            );
                          }
                        }
                      }
                      const normalized =
                        normalizeRevisionPartition(
                          parsed,
                          affectedHandles,
                          reviewedDesignationKinds,
                        );
                      const requiredReferentHandles =
                        new Set(affectedHandles);
                      for (const group of
                        parsed.priorObjects) {
                        const target = itemByHandle
                          .get(
                            group.anchorReferentHandle,
                          )
                          ?.targets.get(
                            group.priorTargetHandle,
                          );
                        if (
                          target?.kind !==
                          "prior_candidate"
                        ) {
                          continue;
                        }
                        const priorRoot =
                          priorObjectReviewHandle(target);
                        for (const component of
                          currentComponents) {
                          if (
                            component.root.source !==
                              "prior_corpus" ||
                            component.root.targetHandle !==
                              priorRoot
                          ) {
                            continue;
                          }
                          for (const member of
                            component.members) {
                            requiredReferentHandles.add(
                              member.referentHandle,
                            );
                          }
                        }
                      }
                      const priorClosureHandles = items.flatMap(
                        (item) =>
                          requiredReferentHandles.has(
                            item.handle,
                          ) &&
                          !affectedHandles.has(item.handle)
                            ? [item.handle]
                            : [],
                      );
                      for (const handle of
                        requiredReferentHandles) {
                        requiredRepairHandles.add(handle);
                      }
                      const unrepairedHandles = items.flatMap(
                        (item) =>
                          requiredRepairHandles.has(
                            item.handle,
                          ) &&
                          !affectedHandles.has(item.handle)
                            ? [item.handle]
                            : [],
                      );
                      const replacementByHandle = new Map(
                        normalized.decisions.map(
                          (decision) =>
                            [
                              decision.referentHandle,
                              decision,
                            ] as const,
                        ),
                      );
                      const candidateDecisions =
                        workingDecisions.map(
                          (decision) =>
                            replacementByHandle.get(
                              decision.referentHandle,
                            ) ?? decision,
                        );
                      const structuralIssues =
                        assignmentPartitionIssues(
                          items,
                          candidateDecisions,
                        );
                      if (
                        duplicateSelectedHandles.length >
                          0 ||
                        priorClosureHandles.length > 0 ||
                        unrepairedHandles.length > 0 ||
                        normalized.issues.length > 0 ||
                        normalized.missingHandles.length >
                          0 ||
                        normalized.unexpectedHandles.length >
                          0 ||
                        structuralIssues.length > 0 ||
                        !finalDecisionSetIsValid(
                          items,
                          inspectedHandles,
                          candidateDecisions,
                        )
                      ) {
                        result = {
                          status:
                            "component_revision_rejected",
                          duplicateSelectedHandles,
                          requiredReferentHandles:
                            items.flatMap((item) =>
                              requiredRepairHandles.has(
                                item.handle,
                              )
                                ? [item.handle]
                                : [],
                            ),
                          missingHandles:
                            normalized.missingHandles,
                          unexpectedHandles:
                            normalized.unexpectedHandles,
                          priorClosureHandles,
                          unrepairedHandles,
                          issues: normalized.issues,
                          structuralIssues,
                          instruction:
                            "Retry one atomic revision. Select at least one member from every affected current component and cover the controller-expanded requiredReferentHandles exactly once. Include no outsiders. Every anchor must be a member and each prior target must belong to its anchor.",
                        };
                      } else {
                        workingDecisions =
                          candidateDecisions;
                        for (const decision of
                          normalized.decisions) {
                          if (decision.designationKind) {
                            reviewedDesignationKinds.set(
                              decision.referentHandle,
                              decision.designationKind,
                            );
                          }
                        }
                        partitionRevision += 1;
                        acceptedRevision = null;
                        revisionRepairRequired = false;
                        requiredRepairHandles.clear();
                        repairScopeUnknown = false;
                        lastProjectionTurn =
                          currentAssistantTurn;
                        const components =
                          assignmentPartitionComponents(
                            items,
                            workingDecisions,
                            priorObjectReviewHandle,
                            reviewedDesignationKinds,
                          );
                        const changedComponents =
                          components.filter((component) =>
                            component.members.some((member) =>
                              affectedHandles.has(
                                member.referentHandle,
                              ),
                            ),
                          );
                        result = {
                          status:
                            "component_revision_ready",
                          changedReferentHandles:
                            items.flatMap((item) =>
                              affectedHandles.has(
                                item.handle,
                              )
                                ? [item.handle]
                                : [],
                            ),
                          componentCount:
                            components.length,
                          changedComponents,
                          unchangedComponentCount:
                            components.length -
                            changedComponents.length,
                          nextRequiredAction:
                            "Inspect these normalized changed components. If the working partition is now correct, call accept_identity_partition({}) by itself on a later turn; otherwise make another focused revision.",
                        };
                      }
                    }
                  }
                } else if (
                  name === "accept_identity_partition"
                ) {
                  if (
                    blockedSemanticTurn ===
                    currentAssistantTurn
                  ) {
                    result = {
                      status: "semantic_tool_batch_rejected",
                      instruction:
                        "Call accept_identity_partition({}) by itself after reading the latest partition projection.",
                    };
                  } else {
                    emptyArgumentsSchema.parse(rawArguments);
                    const nextOffset =
                      nextUninspectedOffset();
                    if (nextOffset !== null) {
                      result = {
                        status:
                          "chapter_inspection_incomplete",
                        inspectedCount:
                          inspectedHandles.size,
                        totalReferents: items.length,
                        nextOffset,
                        instruction:
                          "Inspect every chapter referent before accepting the partition.",
                      };
                    } else if (!draftReviewed) {
                      result = {
                        status: "draft_review_required",
                        instruction:
                          "Call review_identity_draft({}) by itself before accepting the partition.",
                      };
                    } else if (revisionRepairRequired) {
                      result = {
                        status:
                          "valid_revision_required",
                        instruction:
                          "The last revision attempt was rejected or malformed. Submit one valid complete-component revision, including a no-op revision if the prior state should be retained, before acceptance.",
                      };
                    } else if (
                      currentAssistantTurn <=
                      lastProjectionTurn
                    ) {
                      result = {
                        status:
                          "partition_projection_review_required",
                        instruction:
                          "Read the latest draft or revision result, then call accept_identity_partition({}) by itself on a later assistant turn.",
                      };
                    } else if (
                      !finalDecisionSetIsValid(
                        items,
                        inspectedHandles,
                        workingDecisions,
                      )
                    ) {
                      result = {
                        status: "working_partition_invalid",
                        instruction:
                          "Revise the affected complete components before acceptance.",
                      };
                    } else {
                      acceptedRevision =
                        partitionRevision;
                      const componentCount =
                        assignmentPartitionComponents(
                          items,
                          workingDecisions,
                          priorObjectReviewHandle,
                          reviewedDesignationKinds,
                        ).length;
                      result = {
                        status: "partition_accepted",
                        referentCount: items.length,
                        componentCount,
                        nextRequiredAction:
                          "Return only {\"status\":\"complete\"}.",
                      };
                    }
                  }
                } else {
                  throw new Error("IDENTITY_REVIEW_TOOL_UNKNOWN");
                }
                return result;
              },
              {
                operation: "identity_review",
                maxTurns: 64,
                maxCallsPerToolSignature: 2,
                statefulToolNames: statefulIdentityToolNames,
                numContext: structuredAgentContextWindow,
                seed: 42 + retryIndex,
                onTrace: (event) => {
                  agentTrace.push(event);
                  if (event.phase === "tool_result") {
                    toolTrace.push({
                      toolName: event.toolName,
                      arguments: event.arguments,
                      result: event.result,
                    });
                  }
                  if (event.phase === "assistant") {
                    currentAssistantTurn = event.turn;
                    const hasSemanticCall =
                      event.toolCalls.some((call) =>
                        statefulIdentityTools.has(
                          call.function.name,
                        ),
                      );
                    blockedSemanticTurn =
                      hasSemanticCall &&
                      event.toolCalls.length !== 1
                        ? event.turn
                        : null;
                    for (const call of event.toolCalls) {
                      if (
                        call.function.name ===
                        "revise_identity_components"
                      ) {
                        // onTrace runs before argument parsing. Even a
                        // malformed, premature, or batched correction revokes
                        // stale acceptance and records every recoverable
                        // affected current component.
                        requireRepairForRevisionAttempt(
                          call.function.arguments,
                        );
                      }
                    }
                  }
                },
                finalReadiness,
              },
            );
            const decisions = workingDecisions;
            if (
              completion.status !== "complete" ||
              !draftReviewed ||
              revisionRepairRequired ||
              acceptedRevision !== partitionRevision ||
              !finalDecisionSetIsValid(
                items,
                inspectedHandles,
                decisions,
              )
            ) {
              throw new Error(
                "OLLAMA_STRUCTURED_SCHEMA_INVALID:IDENTITY_REVIEW_ASSIGNMENTS_INVALID",
              );
            }
            const review = reviewOutputSchema.parse({ decisions });
            return { review, toolTrace };
          } catch (error) {
            process.stdout.write(
              `${JSON.stringify({
                stage: "chapter_identity_review_attempt_failed",
                chapter: input.chapter,
                retryIndex,
                failureCode:
                  error instanceof Error ? error.message : "UNKNOWN",
                agentTrace,
              })}\n`,
            );
            throw error;
          }
        },
          {
            operation: "chapter_identity_review",
            timeoutMaxRetries: input.config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0" ? 3 : undefined,
            // The default authoritative path uses the complete operation
            // retry contract. Only the explicit rollback arm retains the old
            // immediate resolver-draft fallback on non-convergence.
            isRetryable: (error) =>
              isRetryableModelFailure(error) &&
              (input.config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0" ||
                (error instanceof Error &&
                  !/^OLLAMA_AGENT_(?:REQUIRED_WORK_STALLED|TURN_BUDGET_EXHAUSTED)$/u.test(error.message))),
          },
        );
      } catch (error) {
        if (input.config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0") throw error;
        // Graceful degradation: the review agent could not converge on a valid
        // partition within its retry/turn budget (e.g. it latched into
        // revisionRepairRequired and oscillated on a self-contradictory revision
        // until the turn budget was exhausted). Rather than hard-failing the whole
        // chapter, accept the source-local resolver's draft partition. It is a
        // complete, valid decision set: it seeds every attempt and the agent can
        // accept it unchanged, so reviewOutputSchema.parse is guaranteed to pass.
        // Cross-referent refinements are skipped for this one chapter only; logged
        // loudly so the degradation rate stays auditable across a run.
        const review = reviewOutputSchema.parse({
          decisions: draftDecisions,
        });
        process.stdout.write(
          `${JSON.stringify({
            stage: "chapter_identity_review_degraded",
            chapter: input.chapter,
            reason:
              error instanceof Error ? error.message : "UNKNOWN",
            referents: items.length,
            fallback: "resolver_draft",
          })}\n`,
        );
        return { review, toolTrace: [] };
      }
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
  const namingDecisions: ReviewedObjectNaming[] = [];
  let namingCacheHit = true;
  const namingComponents = identityObjectNamingEnabled(input.config)
    ? assignmentPartitionComponents(items, cached.value.review.decisions, priorObjectReviewHandle, undefined, true) : [];
  for (const component of namingComponents) {
    if (component.root.source !== "new" && component.root.source !== "prior_corpus") continue;
    const naming = await reviewObjectNaming(input.config, buildObjectNamingRequest({
      chapter: input.chapter, component, components: namingComponents, blocks: input.blocks, items,
    }));
    namingCacheHit &&= naming.cacheHit;
    namingDecisions.push({ rootHandle: component.root.targetHandle, memberHandles: component.members.map(m => m.referentHandle), admissions: naming.admissions, primary: naming.primary });
  }
  let materialized = await materializeChapterAssignments({
    items,
    decisions: cached.value.review.decisions,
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
      existing: cached.value.review.decisions.filter(
        (decision) => decision.decision === "existing",
      ).length,
      created: cached.value.review.decisions.filter(
        (decision) => decision.decision === "new",
      ).length,
      unresolved: cached.value.review.decisions.filter(
        (decision) => decision.decision === "unresolved",
      ).length,
      cacheHit: cached.cacheHit,
      decisionHash: sha256(
        JSON.stringify(cached.value.review.decisions),
      ),
    })}\n`,
  );
  return {
    output: materialized.output,
    priorReferences: materialized.priorReferences,
    review: cached.value.review,
    toolTrace: cached.value.toolTrace,
    acceptedComparisons: cached.value.acceptedComparisons ?? [],
    priorDuplicateSignals: cached.value.priorDuplicateSignals ?? [],
    reviewInputHash: sha256(JSON.stringify(cacheKey)),
    cacheHit: cached.cacheHit && kindReviewCacheHit && namingCacheHit,
    referentCount: items.length,
    referenceMap: materialized.referenceMap,
    mentionBindings: materialized.mentionBindings,
    namingDecisions,
    kindAssignments: materialized.kindAssignments,
  };
}
