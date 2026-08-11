import type { IngestionConfig } from "../config";
import type {
  AcceptedComponentKindReviewPartition,
  AcceptedIdentityComponentKindPacket,
} from "./component-kind-review";

export const componentKindReviewTestConfig = {
  OLLAMA_EXTRACTION_MODEL: "fixture-model",
} as IngestionConfig;

const partitionHash = "accepted-partition-fixture";

export function componentKindSourceBlock(
  blockId: string,
  order: number,
  text: string,
) {
  const startCodePoint = order * 1_000;
  return {
    blockId,
    order,
    text,
    startCodePoint,
    endCodePoint: startCodePoint + [...text].length,
  };
}

export function componentKindPacket(input: {
  handle: string;
  referentHandle: string;
  name: string;
  sourceOrder: number;
  targetText: string;
  priorOrInitialKind?: AcceptedIdentityComponentKindPacket["priorOrInitialKind"];
  candidateKind?: AcceptedIdentityComponentKindPacket["members"][number]["candidateKind"];
  adjacentBlocks?: ReturnType<typeof componentKindSourceBlock>[];
}): AcceptedIdentityComponentKindPacket {
  const target = componentKindSourceBlock(
    `block:${input.handle}`,
    input.sourceOrder,
    input.targetText,
  );
  return {
    partitionHash,
    componentHandle: input.handle,
    kindReviewHandle: input.referentHandle,
    identityRoot: {
      source: "new",
      reference: `new:${input.handle}`,
      preferredName: input.name,
    },
    priorOrInitialKind: input.priorOrInitialKind ?? "unknown",
    members: [
      {
        referentHandle: input.referentHandle,
        sourceOrder: input.sourceOrder,
        evidenceCandidateId: `candidate:${input.handle}`,
        designation: input.name,
        designationKind: "name",
        candidateKind: input.candidateKind ?? "unknown",
        targetBlockId: target.blockId,
        designationEvidenceQuote: input.name,
        sourceBlocks: [...(input.adjacentBlocks ?? []), target],
      },
    ],
  };
}

export function componentKindPartition(
  requiredComponents: AcceptedIdentityComponentKindPacket[],
): AcceptedComponentKindReviewPartition {
  return {
    status: "accepted",
    partitionHash,
    requiredComponents,
  };
}
