import { sha256Json } from "../lib/hash";
import { locateExactEvidenceSpan } from "./evidence";
import {
  ComponentKindBoundaryConflictError,
  type AcceptedComponentKindReviewPartition,
  type ComponentKindBoundaryConflictCode,
} from "./component-kind-review-contracts";

function boundaryConflict(
  code: ComponentKindBoundaryConflictCode,
  componentHandle: string | null = null,
): never {
  throw new ComponentKindBoundaryConflictError(code, componentHandle);
}

export function assertAcceptedComponentKindBoundary(
  partition: AcceptedComponentKindReviewPartition,
) {
  const componentHandles = new Set<string>();
  const identityRoots = new Set<string>();
  const referentHandles = new Set<string>();
  const evidenceCandidateIds = new Set<string>();
  const sourceBlocks = new Map<string, string>();

  for (const component of partition.requiredComponents) {
    const handle = component.componentHandle;
    if (component.partitionHash !== partition.partitionHash) {
      boundaryConflict("PARTITION_HASH_MISMATCH", handle);
    }
    if (componentHandles.has(handle)) {
      boundaryConflict("DUPLICATE_COMPONENT_HANDLE", handle);
    }
    componentHandles.add(handle);
    const rootKey =
      `${component.identityRoot.source}\0` + component.identityRoot.reference;
    if (identityRoots.has(rootKey)) {
      boundaryConflict("DUPLICATE_IDENTITY_ROOT", handle);
    }
    identityRoots.add(rootKey);

    if (
      !component.members.some(
        (member) => member.referentHandle === component.kindReviewHandle,
      )
    ) {
      boundaryConflict("KIND_REVIEW_HANDLE_OUTSIDE_COMPONENT", handle);
    }

    for (const member of component.members) {
      if (referentHandles.has(member.referentHandle)) {
        boundaryConflict("DUPLICATE_REFERENT_HANDLE", handle);
      }
      referentHandles.add(member.referentHandle);
      if (evidenceCandidateIds.has(member.evidenceCandidateId)) {
        boundaryConflict("DUPLICATE_EVIDENCE_CANDIDATE", handle);
      }
      evidenceCandidateIds.add(member.evidenceCandidateId);

      const blockIds = new Set<string>();
      for (const block of member.sourceBlocks) {
        if (blockIds.has(block.blockId)) {
          boundaryConflict("SOURCE_BLOCK_DUPLICATE", handle);
        }
        blockIds.add(block.blockId);
        const sourceFingerprint = sha256Json(block);
        const previousSource = sourceBlocks.get(block.blockId);
        if (previousSource && previousSource !== sourceFingerprint) {
          boundaryConflict("SOURCE_BLOCK_CONFLICT", handle);
        }
        sourceBlocks.set(block.blockId, sourceFingerprint);
        if (
          block.endCodePoint - block.startCodePoint !==
          [...block.text].length
        ) {
          boundaryConflict("SOURCE_BLOCK_RANGE_INVALID", handle);
        }
      }
      const target = member.sourceBlocks.find(
        (block) => block.blockId === member.targetBlockId,
      );
      if (!target) boundaryConflict("TARGET_SOURCE_MISSING", handle);
      if (!locateExactEvidenceSpan(target, member.designationEvidenceQuote)) {
        boundaryConflict("DESIGNATION_EVIDENCE_INVALID", handle);
      }
    }
  }
}
