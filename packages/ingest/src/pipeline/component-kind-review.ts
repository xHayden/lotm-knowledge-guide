import { entityKindValues } from "@lotm/db";
import { z } from "zod";
import type { IngestionConfig } from "../config";
import { cachedJsonArtifact } from "../lib/cache";
import { compositeModuleSourceFingerprint, sha256Json } from "../lib/hash";
import { assertAcceptedComponentKindBoundary } from "./component-kind-review-boundary";
import { locateExactEvidenceSpan } from "./evidence";
import {
  focusedDecisionRepairFeedback,
  focusedModelGenerationContract,
  retryFocusedModelOperation,
} from "./focused-model-operation";
import {
  chatModelIdentity,
  modelOperationMaxRetries,
  structuredChat,
  structuredOutputProtocolVersion,
} from "./ollama";
import {
  focusedEvidenceDistinctInstruction,
  focusedEvidencePairingRepairInstruction,
  focusedEvidenceReferenceInstruction,
  focusedEvidenceScopes,
  focusedEvidenceSourceRef,
  focusedEvidenceSources,
  focusedEvidenceUniqueVerbatimQuoteInstruction,
  focusedEvidenceWireCitationSchema,
  resolveFocusedEvidenceWireCitation,
  type FocusedEvidenceSource,
  type FocusedEvidenceWireCitation,
} from "./focused-evidence-contracts";
import { selectComponentKindReviewPrompt } from "./component-kind-review-prompt";
import {
  acceptedComponentKindReviewPartitionSchema,
  assertComponentKindDecisionContract,
  ComponentKindBoundaryConflictError,
  ComponentKindDecisionValidationError,
  componentKindEvidenceCitationSchema,
  componentKindEvidenceListSchema,
  componentKindReviewWireDecisionSchema,
  type AcceptedComponentKindReviewPartition,
  type AcceptedIdentityComponentKindPacket,
  type ComponentKindEvidenceRole,
  type ComponentKindReviewResult,
  type ComponentKindReviewWireDecision,
  type ReviewedComponentKindDecision,
} from "./component-kind-review-contracts";

export * from "./component-kind-review-contracts";

const componentKindReviewCacheDirectory = new URL(
  "../../../../.data/component-kind-review-cache/",
  import.meta.url,
);

const componentKindReviewContractVersion =
  "accepted-identity-component-kind-review-v5";

export const componentKindReviewSourceDependencies = [
  new URL("./component-kind-review.ts", import.meta.url),
  new URL("./component-kind-review-contracts.ts", import.meta.url),
  new URL("./component-kind-review-boundary.ts", import.meta.url),
  new URL("./component-kind-review-prompt.ts", import.meta.url),
  new URL("./focused-model-operation.ts", import.meta.url),
  new URL("./focused-evidence-contracts.ts", import.meta.url),
  new URL("./evidence.ts", import.meta.url),
] as const;

type ComponentKindReviewModelDecision = Omit<
  ComponentKindReviewWireDecision,
  "evidence"
> & {
  evidence?: (FocusedEvidenceWireCitation & {
    role: ComponentKindEvidenceRole;
  })[];
};

type ComponentKindInvalidOutputObserver = NonNullable<
  NonNullable<Parameters<typeof structuredChat>[3]>["onInvalidOutput"]
>;

type ResolvedComponentKindEvidence = z.infer<
  typeof componentKindEvidenceCitationSchema
> & {
  role: ComponentKindEvidenceRole;
};

type ResolvedComponentKindDecision = Omit<
  ComponentKindReviewWireDecision,
  "evidence"
> & {
  evidence: ResolvedComponentKindEvidence[];
};

const componentKindEvidenceRoleRepairInstruction =
  "Use role primary on exactly one evidence citation and role supporting on " +
  "zero to eight other evidence citations.";

const componentKindChangedUnknownRepairInstruction =
  "unknown does not establish a new category. Return priorOrInitialKind " +
  "exactly and omit evidence.";

const componentKindChangedEvidenceRepairInstruction =
  "kind differs from priorOrInitialKind. Include exact supplied-source " +
  "evidence for the new category.";

const componentKindUnchangedEvidenceRepairInstruction =
  "kind equals priorOrInitialKind. Omit evidence entirely.";

function compareText(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonicalComponent(component: AcceptedIdentityComponentKindPacket) {
  return {
    ...component,
    members: [...component.members]
      .sort(
        (left, right) =>
          left.sourceOrder - right.sourceOrder ||
          compareText(left.referentHandle, right.referentHandle),
      )
      .map((member) => ({
        ...member,
        sourceBlocks: [...member.sourceBlocks].sort(
          (left, right) =>
            left.order - right.order ||
            compareText(left.blockId, right.blockId),
        ),
      })),
  };
}

export function acceptedIdentityComponentKindFingerprint(
  component: AcceptedIdentityComponentKindPacket,
) {
  const { partitionHash: _partitionHash, ...componentSemanticPacket } =
    canonicalComponent(component);
  return sha256Json({
    contract: componentKindReviewContractVersion,
    component: componentSemanticPacket,
  });
}

function scopedWireDecisionSchema(
  evidenceSources: readonly [FocusedEvidenceSource, ...FocusedEvidenceSource[]],
): z.ZodType<ComponentKindReviewModelDecision> {
  const [firstEvidenceSource, ...otherEvidenceSources] = evidenceSources;
  const citation = focusedEvidenceWireCitationSchema.extend({
    citationRef: z.enum([
      firstEvidenceSource.citationRef,
      ...otherEvidenceSources.map((source) => source.citationRef),
    ]),
  });
  return componentKindReviewWireDecisionSchema.extend({
    evidence: componentKindEvidenceListSchema(citation).optional(),
  });
}

function resolveWireDecision(
  evidenceSources: readonly FocusedEvidenceSource[],
  modelDecision: ComponentKindReviewModelDecision,
): ResolvedComponentKindDecision {
  const evidence = (modelDecision.evidence ?? []).map(
    ({ role, ...wireCitation }) => {
      const citation = resolveFocusedEvidenceWireCitation(
        evidenceSources,
        wireCitation,
      );
      return citation ? { role, ...citation } : null;
    },
  );
  if (
    !evidence.every(
      (citation): citation is NonNullable<typeof citation> => citation !== null,
    )
  ) {
    throw new ComponentKindDecisionValidationError(
      "EVIDENCE_PROVENANCE_INVALID",
    );
  }
  return {
    ...modelDecision,
    evidence,
  };
}

function evidenceLocation(
  component: AcceptedIdentityComponentKindPacket,
  citation: z.infer<typeof componentKindEvidenceCitationSchema>,
) {
  const member = component.members.find(
    (candidate) => candidate.referentHandle === citation.referentHandle,
  );
  const block = member?.sourceBlocks.find(
    (candidate) => candidate.blockId === citation.blockId,
  );
  if (!member || !block) {
    throw new ComponentKindDecisionValidationError(
      "EVIDENCE_PROVENANCE_INVALID",
    );
  }
  const location = locateExactEvidenceSpan(block, citation.exactQuote);
  if (!location) {
    throw new ComponentKindDecisionValidationError("EVIDENCE_NOT_EXACT");
  }
  return { member, location };
}

export function normalizeComponentKindDecision(
  component: AcceptedIdentityComponentKindPacket,
  evidenceSources: readonly FocusedEvidenceSource[],
  modelDecision: ComponentKindReviewModelDecision,
  cacheHit: boolean,
  allowUnchangedEvidence = true,
): ReviewedComponentKindDecision {
  assertComponentKindDecisionContract({
    priorOrInitialKind: component.priorOrInitialKind,
    decision: modelDecision,
    allowUnchangedEvidence,
  });
  const wire = resolveWireDecision(evidenceSources, modelDecision);
  const sourceOrder = Math.min(
    ...component.members.map((member) => member.sourceOrder),
  );
  const common = {
    partitionHash: component.partitionHash,
    componentFingerprint: acceptedIdentityComponentKindFingerprint(component),
    componentHandle: component.componentHandle,
    kindReviewHandle: component.kindReviewHandle,
    sourceOrder,
    rationale: wire.rationale,
    cacheHit,
  };
  const seenLocations = new Set<string>();
  const resolveEvidence = (evidence: ResolvedComponentKindEvidence) => {
    const { role, ...citation } = evidence;
    const { member, location } = evidenceLocation(component, citation);
    const locationKey =
      `${citation.blockId}\0${location.startCodePoint}` +
      `\0${location.endCodePoint}`;
    if (seenLocations.has(locationKey)) {
      throw new ComponentKindDecisionValidationError("EVIDENCE_DUPLICATE");
    }
    seenLocations.add(locationKey);
    return { role, citation, member };
  };
  const resolved = wire.evidence.map(resolveEvidence);
  if (wire.kind === component.priorOrInitialKind) {
    // All optional citations have passed the same provenance checks as a
    // changed kind. The raw decision remains in the private receipt/cache;
    // publication needs no new kind assignment for a keep.
    return {
      ...common,
      disposition: "keep",
      kind: component.priorOrInitialKind,
      evidenceReferentHandle: null,
      evidenceCandidateId: null,
      evidenceBlockId: null,
      evidenceQuote: null,
      supportingEvidence: [],
    };
  }
  const primary = resolved.find((evidence) => evidence.role === "primary");
  const supporting = resolved.filter(
    (evidence) => evidence.role === "supporting",
  );
  if (!primary) {
    throw new ComponentKindDecisionValidationError(
      "EVIDENCE_ROLE_CARDINALITY_INVALID",
    );
  }
  return {
    ...common,
    disposition: "set",
    kind: wire.kind,
    evidenceReferentHandle: primary.citation.referentHandle,
    evidenceCandidateId: primary.member.evidenceCandidateId,
    evidenceBlockId: primary.citation.blockId,
    evidenceQuote: primary.citation.exactQuote,
    supportingEvidence: supporting.map(({ citation, member }) => ({
      referentHandle: citation.referentHandle,
      evidenceCandidateId: member.evidenceCandidateId,
      blockId: citation.blockId,
      exactQuote: citation.exactQuote,
    })),
  };
}

function decisionIsValid(
  component: AcceptedIdentityComponentKindPacket,
  evidenceSources: readonly FocusedEvidenceSource[],
  wire: ComponentKindReviewModelDecision,
  allowUnchangedEvidence: boolean,
) {
  try {
    normalizeComponentKindDecision(
      component, evidenceSources, wire, false, allowUnchangedEvidence,
    );
    return true;
  } catch (error) {
    if (error instanceof ComponentKindDecisionValidationError) {
      return false;
    }
    throw error;
  }
}

function componentKindReviewModelRequest(
  component: AcceptedIdentityComponentKindPacket,
  evidenceSources: readonly [FocusedEvidenceSource, ...FocusedEvidenceSource[]],
) {
  const canonical = canonicalComponent(component);
  return {
    componentFingerprint: acceptedIdentityComponentKindFingerprint(canonical),
    componentHandle: canonical.componentHandle,
    kindReviewHandle: canonical.kindReviewHandle,
    acceptedIdentityRoot: canonical.identityRoot,
    priorOrInitialKind: canonical.priorOrInitialKind,
    candidateKinds: [
      ...new Set(canonical.members.map((member) => member.candidateKind)),
    ],
    candidateKindsAreAuthoritative: false,
    ontology: entityKindValues,
    citationSources: evidenceSources,
    members: canonical.members.map((member) => ({
      referentHandle: member.referentHandle,
      designation: member.designation,
      designationKind: member.designationKind,
      candidateKindHint: member.candidateKind,
      targetBlockId: member.targetBlockId,
      designationEvidenceQuote: member.designationEvidenceQuote,
      ...(member.currentMeaning === undefined
        ? {}
        : { currentMeaning: member.currentMeaning }),
      sourceBlocks: member.sourceBlocks.map((block) => ({
        citationRef: focusedEvidenceSourceRef(
          evidenceSources,
          member.referentHandle,
          block.blockId,
        ),
        ...block,
      })),
    })),
    instruction:
      "Return only kind, optional evidence, and rationale. If unchanged, set kind to the value supplied by priorOrInitialKind, but never return the priorOrInitialKind key. For a changed kind, cite exact supplied source using each quoted block's citationRef.",
  };
}

/** Build the ordered production request and its citation namespace together. */
export function prepareComponentKindReviewRequest(
  component: AcceptedIdentityComponentKindPacket,
) {
  const canonical = canonicalComponent(component);
  const evidenceSources = focusedEvidenceSources(
    focusedEvidenceScopes(canonical.members),
  );
  return {
    evidenceSources,
    request: componentKindReviewModelRequest(canonical, evidenceSources),
  };
}

async function reviewOneComponent(input: {
  config: IngestionConfig;
  component: AcceptedIdentityComponentKindPacket;
  cacheDirectory: URL;
  compilerFingerprint: string;
  onInvalidOutput?: ComponentKindInvalidOutputObserver;
}) {
  const { evidenceSources, request } = prepareComponentKindReviewRequest(input.component);
  const schema = scopedWireDecisionSchema(evidenceSources);
  const systemPrompt = selectComponentKindReviewPrompt(
    input.config,
    input.component.priorOrInitialKind,
    input.component.members.some((member) => member.currentMeaning !== undefined),
  );
  const allowUnchangedEvidence =
    input.config.COMPONENT_KIND_KEEP_EVIDENCE !== "0";
  const modelIdentity = chatModelIdentity(input.config);
  const generationContract = focusedModelGenerationContract(
    modelIdentity.provider,
  );
  const cached = await cachedJsonArtifact({
    directory: input.cacheDirectory,
    key: {
      phase: componentKindReviewContractVersion,
      compilerFingerprint: input.compilerFingerprint,
      structuredOutputProtocolVersion,
      model: modelIdentity.cacheTag,
      retryPolicy: {
        maxRepairs: generationContract.maxRepairs,
        maxRetries: modelOperationMaxRetries,
        timeoutMaxRetries: input.config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0" ? modelOperationMaxRetries : undefined,
      },
      generationContract,
      systemPrompt,
      wireSchema: z.toJSONSchema(schema),
      request,
      ...(allowUnchangedEvidence ? { allowUnchangedEvidence: true } : {}),
    },
    schema,
    accept: (wire) => decisionIsValid(
      input.component, evidenceSources, wire, allowUnchangedEvidence,
    ),
    generate: async () => {
      return retryFocusedModelOperation({
        operation: "component_kind_review",
        timeoutMaxRetries: input.config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0" ? modelOperationMaxRetries : undefined,
        isDecisionValidationFailure: (error) =>
          error instanceof ComponentKindDecisionValidationError,
        attempt: async (retryIndex) => {
          const wire = await structuredChat(
            input.config,
            schema,
            [
              {
                role: "system",
                content: systemPrompt,
              },
              { role: "user", content: JSON.stringify(request) },
            ],
            {
              ...generationContract,
              seed: 42 + retryIndex,
              validateOutput: (decision) => {
                normalizeComponentKindDecision(
                  input.component,
                  evidenceSources,
                  decision,
                  false,
                  allowUnchangedEvidence,
                );
              },
              repairFeedback: (error) =>
                error instanceof ComponentKindDecisionValidationError
                  ? focusedDecisionRepairFeedback(
                      error.code,
                      error.code === "CHANGED_KIND_UNKNOWN"
                        ? componentKindChangedUnknownRepairInstruction
                        : error.code === "CHANGED_KIND_EVIDENCE_REQUIRED"
                          ? componentKindChangedEvidenceRepairInstruction
                          : error.code === "UNCHANGED_KIND_EVIDENCE_FORBIDDEN"
                            ? componentKindUnchangedEvidenceRepairInstruction
                            : error.code === "EVIDENCE_PROVENANCE_INVALID"
                              ? focusedEvidenceReferenceInstruction
                              : error.code === "EVIDENCE_NOT_EXACT"
                                ? focusedEvidencePairingRepairInstruction
                                : error.code === "EVIDENCE_DUPLICATE"
                                  ? focusedEvidenceDistinctInstruction
                                  : error.code ===
                                      "EVIDENCE_ROLE_CARDINALITY_INVALID"
                                    ? componentKindEvidenceRoleRepairInstruction
                                    : undefined,
                    )
                  : null,
              operation: "component_kind_review",
              onInvalidOutput: input.onInvalidOutput,
            },
          );
          normalizeComponentKindDecision(
            input.component, evidenceSources, wire, false, allowUnchangedEvidence,
          );
          return wire;
        },
      });
    },
  });
  return normalizeComponentKindDecision(
    input.component,
    evidenceSources,
    cached.value,
    cached.cacheHit,
    allowUnchangedEvidence,
  );
}

export async function reviewAcceptedIdentityComponentKinds(input: {
  config: IngestionConfig;
  partition: AcceptedComponentKindReviewPartition;
  cacheDirectory?: URL;
  onInvalidOutput?: ComponentKindInvalidOutputObserver;
}): Promise<ComponentKindReviewResult> {
  let partition: AcceptedComponentKindReviewPartition;
  try {
    partition = acceptedComponentKindReviewPartitionSchema.parse(
      input.partition,
    );
  } catch (cause) {
    throw new ComponentKindBoundaryConflictError("PACKET_INVALID", null, cause);
  }
  assertAcceptedComponentKindBoundary(partition);
  const components = partition.requiredComponents
    .map(canonicalComponent)
    .sort((left, right) => {
      const leftOrder = Math.min(
        ...left.members.map((member) => member.sourceOrder),
      );
      const rightOrder = Math.min(
        ...right.members.map((member) => member.sourceOrder),
      );
      return (
        leftOrder - rightOrder ||
        compareText(left.componentHandle, right.componentHandle)
      );
    });
  const compilerFingerprint = await compositeModuleSourceFingerprint(
    componentKindReviewSourceDependencies,
  );
  const decisions: ReviewedComponentKindDecision[] = [];
  for (const component of components) {
    decisions.push(
      await reviewOneComponent({
        config: input.config,
        component,
        cacheDirectory:
          input.cacheDirectory ?? componentKindReviewCacheDirectory,
        compilerFingerprint,
        onInvalidOutput: input.onInvalidOutput,
      }),
    );
  }
  const semanticDecisions = decisions.map(
    ({ cacheHit: _cacheHit, ...decision }) => decision,
  );
  return {
    partitionHash: partition.partitionHash,
    decisionSetHash: sha256Json({
      contract: componentKindReviewContractVersion,
      partitionHash: partition.partitionHash,
      decisions: semanticDecisions,
    }),
    decisions,
  };
}
