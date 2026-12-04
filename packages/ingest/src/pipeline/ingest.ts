import { randomUUID } from "node:crypto";
import { auditScope, auditOperation, auditRecord, auditConfiguration } from "@lotm/llm/audit";
import {
  activeClaimSql,
  artifactDependencies,
  assetAnnotations,
  assetPlacements,
  books,
  claimAdjudications,
  createDatabase,
  documents,
  entities,
  entityKindAssignmentEvidence,
  entityKindAssignments,
  entityNames,
  evidenceSpans,
  extractionWorkItems,
  ingestionRuns,
  isCollectiveDescriptor,
  isDescriptorDesignation,
  observations,
  mentionCoverageItems,
  readerEmbeddingContract,
  relationshipObservations,
  reviewedIdentityDistinctions,
  reviewedIdentityDuplicates,
  reviewedIdentityOccurrences,
  searchDocuments,
  selectReaderDesignation,
  reviewedDesignationSql,
  sourceBlocks,
  structuredObservations,
} from "@lotm/db";
import {
  and,
  asc,
  eq,
  inArray,
  lte,
  sql,
} from "drizzle-orm";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import { moduleSourceFingerprint, sha256 } from "../lib/hash";
import { identityComparisonReviewEnabled } from "./identity-review-comparisons";
import { batchedWindowSettings, identityBatchedPriorDuplicatesEnabled, identityBatchedRequestArm, identityBatchedWindowsEnabled, identityBatchedWindowsModel } from "./identity-batched-windows";
import { BATCHED_PROMPT_VERSION } from "./identity-batched-core";
import { identityObjectNamingEnabled } from "./identity-review-naming";
import { spoilerNeutralSeriesPrimer } from "../prompts/series-primer";
import {
  applyClaimGroundingGate,
  claimGroundingGateEnabled,
  claimGroundingModuleFingerprint,
  type ClaimGroundingAudit,
} from "./claim-grounding";
import type { ExtractionOutput } from "./contracts";
import { componentReviewMaxCandidates, componentReviewThink, reviewClaimRevisions } from "./component-review";
import { locateExactEvidenceSpan } from "./evidence";
import {
  extractChapter,
  extractionGenerationContract,
  extractionProtocol,
  extractionTargetCharacters,
  getExtractionPipelineFingerprint,
} from "./extract";
import {
  type ChapterCoverageManifest,
  coverageClaimDesignationMatchEnabled,
} from "./coverage";
import { Historian } from "./historian";
import type { ReviewedEntityKindAssignment } from "./identity-review-kind";
import type { ReviewedMentionBinding } from "./identity-review";
import type { ChapterAssignmentDecision } from "./identity-review";
import { buildReviewedIdentityContext, type AcceptedIdentityComparison, type PriorDuplicateSignal } from "./identity-context";
import { publishChapterImages } from "./images";
import { modelUsageLedger } from "./model-usage";
import {
  chatModelIdentity,
  embedTexts,
} from "./ollama";
import { claimSearchEndpointIds } from "./search-index";
import {
  ensureCurrentPrompt,
  ensureModelConfiguration,
} from "./provenance";
import {
  type PublicationEvent,
  publicationEvent,
  validatedPublication,
} from "./publication";

interface RangeOptions {
  from?: number;
  to: number;
}

function safeFailureCode(error: unknown, depth = 0): string {
  if (
    error instanceof Error &&
    /^[A-Z0-9_:.-]+$/.test(error.message)
  ) {
    return error.message;
  }
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    if (record.cause && depth < 3) {
      const causeCode = safeFailureCode(record.cause, depth + 1);
      if (causeCode !== "UNKNOWN" && causeCode !== "DATABASE_UNKNOWN") {
        return causeCode;
      }
    }
    const hasDriverCode = typeof record.code === "string";
    const constraint =
      typeof record.constraint_name === "string"
        ? record.constraint_name
        : typeof record.constraint === "string"
          ? record.constraint
          : "";
    // Only attribute to the database when the error actually carries a DB signal
    // (a driver code or a constraint). A generic JS error — e.g. a Zod/schema
    // throw whose message has spaces and no code — must NOT be mislabeled
    // DATABASE_UNKNOWN (that once disguised a z.toJSONSchema failure as a DB
    // error). Surface a sanitized snippet of its message so the real failure is
    // visible.
    if (hasDriverCode || constraint) {
      const code = hasDriverCode
        ? (record.code as string)
            .replace(/[^A-Z0-9]/gi, "")
            .toLocaleUpperCase()
        : "UNKNOWN";
      const safeConstraint = constraint
        .replace(/[^A-Z0-9_]/gi, "_")
        .toLocaleUpperCase()
        .slice(0, 80);
      return safeConstraint
        ? `DATABASE_${code}:${safeConstraint}`
        : `DATABASE_${code}`;
    }
    if (error instanceof Error && error.message) {
      const snippet = error.message
        .replace(/[^A-Z0-9]+/gi, "_")
        .replace(/^_+|_+$/g, "")
        .toLocaleUpperCase()
        .slice(0, 60);
      return snippet ? `ERROR:${snippet}` : "UNKNOWN";
    }
  }
  return "UNKNOWN";
}

function normalizeName(value: string) {
  return value.replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

function slugify(value: string) {
  return (
    value
      .normalize("NFKD")
      .replace(/\p{Diacritic}/gu, "")
      .toLocaleLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "topic"
  );
}

interface PersistedSourceBlock extends SourceBlock {
  databaseId: string;
  textHash: string;
}

/**
 * PUBLISH_DUPLICATE_SKIP flag read (default ON; "0" restores the previous
 * publish-everything behavior byte-identically). The flag is registered in
 * config.ts separately; the structural read plus process.env fallback keeps
 * this call site correct regardless of registration order, since the config
 * module's dotenv load populates process.env from .env.local.
 */
export function publishDuplicateSkipEnabled(config: IngestionConfig) {
  const flags = config as IngestionConfig & {
    PUBLISH_DUPLICATE_SKIP?: string;
  };
  return (
    (flags.PUBLISH_DUPLICATE_SKIP ??
      process.env.PUBLISH_DUPLICATE_SKIP) !== "0"
  );
}

type PublishedClaimKind =
  | "observation"
  | "relationship"
  | "structured_detail";

export interface DuplicateClaimSkip {
  keptClaimKind: PublishedClaimKind;
  keptCandidateId: string;
  skippedClaimKind: PublishedClaimKind;
  skippedCandidateId: string;
}

/**
 * Byte-identical duplicate suppression at the publication boundary
 * (PUBLISH_DUPLICATE_SKIP). A claim is skipped only when an already-inserted
 * claim of the same or a sibling claim table in the SAME chapter batch has a
 * byte-identical claim-shape tuple — pure string equality over values trusted
 * code already computed; no model judgment and no similarity measure. The
 * tuple is (normalized reader_text, evidence span, bound entities) plus the
 * claim-shape fields that carry knowledge of their own:
 *
 * - relationships additionally key on the predicate, the durability label
 *   (when present on the row), and the ORDERED (subject, object) endpoints —
 *   two same-text edges with different predicates, or an A->B vs B->A pair of
 *   an asymmetric predicate, are different knowledge and both publish;
 * - a structured detail that carries structured content (a detailKind other
 *   than null/'other', or any non-null amount/unit/position) keys on that
 *   content too, so a text-identical observation can never absorb a struct
 *   row whose typed fields the observation does not carry. Only a contentless
 *   detail (detailKind null/'other' AND amount/unit/position all null) shares
 *   the observation key — exactly the audited mother-devotee obs+struct
 *   shape, where the struct row adds nothing the observation lacks.
 *
 * Near-duplicates, paraphrases, and any pair differing in evidence span or
 * bound entities are untouched: in particular the targeted-gleaning mandate
 * that a relationship edge coexists with an observation paraphrasing it
 * survives by construction (the relationship key carries predicate segments
 * no observation key has, in addition to the differing endpoints).
 *
 * Never-drop is unaffected: nothing published is removed, and the skipped
 * candidate remains in the extraction work-item audit trail — an unpublished
 * exact duplicate is simply not inserted twice. Evidence: 6 verified
 * identical-span duplicate pairs in the ch1-3 corpus audit (byte-identical
 * reader_text across sibling tables, e.g. the mother-devotee obs+struct
 * pair).
 *
 * A claim whose span or reference cannot be resolved here is NEVER skipped:
 * the existing publication error paths (INGEST_EVIDENCE_SPAN_NOT_UNIQUE,
 * INGEST_*_MAPPING_MISSING) must surface exactly as before.
 */
export function skipByteIdenticalDuplicateClaims(input: {
  output: ExtractionOutput;
  blocks: readonly (SourceBlock & { databaseId: string })[];
  refToEntityId: ReadonlyMap<string, string>;
}): { output: ExtractionOutput; skipped: DuplicateClaimSkip[] } {
  const blocksById = new Map(
    input.blocks.map((block) => [block.id, block]),
  );
  // Deliberate mirror of extract.ts's claim-identity normalization
  // (normalizedClaimIdentityText): NFKC, case fold, non-alphanumerics to
  // single spaces. Byte-identity is judged on this normalized value.
  const normalizedReaderText = (value: string) =>
    value
      .normalize("NFKC")
      .toLocaleLowerCase()
      .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
      .trim();
  const duplicateKey = (
    claim: { blockId: string; evidenceQuote: string; readerText: string },
    boundRefs: readonly string[],
    options: {
      // Relationships keep (subject, object) order so an A->B vs B->A pair
      // of an asymmetric predicate never collapses; observations and details
      // keep the original unordered-set identity.
      orderedEndpoints: boolean;
      // Claim-shape fields (predicate/durability, detail content) that make
      // otherwise text-identical rows different knowledge.
      shapeSegments: readonly string[];
    },
  ) => {
    const block = blocksById.get(claim.blockId);
    if (!block) return null;
    const location = locateExactEvidenceSpan(block, claim.evidenceQuote);
    if (!location) return null;
    const boundEntityIds: string[] = [];
    for (const reference of boundRefs) {
      const entityId = input.refToEntityId.get(reference);
      if (!entityId) return null;
      boundEntityIds.push(entityId);
    }
    return [
      normalizedReaderText(claim.readerText),
      // Same span identity resolveEvidenceSpans uses: identical quotes at the
      // same offsets share one evidence-span row.
      block.databaseId,
      String(location.startCodePoint),
      String(location.endCodePoint),
      sha256(claim.evidenceQuote),
      ...(options.orderedEndpoints
        ? boundEntityIds
        : [...new Set(boundEntityIds)].sort()),
      ...options.shapeSegments,
    ].join("\0");
  };
  const seen = new Map<
    string,
    { claimKind: PublishedClaimKind; candidateId: string }
  >();
  const skipped: DuplicateClaimSkip[] = [];
  const keepFirstByteIdentical = <
    Claim extends {
      candidateId: string;
      blockId: string;
      evidenceQuote: string;
      readerText: string;
    },
  >(
    claims: readonly Claim[],
    claimKind: PublishedClaimKind,
    keyFor: (claim: Claim) => string | null,
  ) =>
    claims.filter((claim) => {
      const key = keyFor(claim);
      if (key === null) return true;
      const existing = seen.get(key);
      if (existing) {
        skipped.push({
          keptClaimKind: existing.claimKind,
          keptCandidateId: existing.candidateId,
          skippedClaimKind: claimKind,
          skippedCandidateId: claim.candidateId,
        });
        return false;
      }
      seen.set(key, { claimKind, candidateId: claim.candidateId });
      return true;
    });
  // Publication insertion order: observations, then relationships, then
  // structured details — the earlier-inserted claim of a byte-identical pair
  // is the one kept.
  const observationRows = keepFirstByteIdentical(
    input.output.observations,
    "observation",
    (claim) =>
      duplicateKey(claim, [claim.entityRef], {
        orderedEndpoints: false,
        shapeSegments: [],
      }),
  );
  const relationshipRows = keepFirstByteIdentical(
    input.output.relationships,
    "relationship",
    (claim) =>
      duplicateKey(claim, [claim.subjectRef, claim.objectRef], {
        orderedEndpoints: true,
        shapeSegments: [
          "relationship",
          claim.predicate,
          // Durability is normalized off ExtractionOutput relationships today
          // (an explicit episodic label demotes the edge to an observation at
          // wire normalization), so this reads "" — kept in the key
          // structurally so a future row that does carry the label never
          // collapses across durability values.
          (claim as { durability?: string }).durability ?? "",
        ],
      }),
  );
  const detailRows = keepFirstByteIdentical(
    input.output.details,
    "structured_detail",
    (claim) => {
      const carriesStructuredContent =
        (claim.detailKind != null && claim.detailKind !== "other") ||
        claim.amount != null ||
        claim.unit != null ||
        claim.position != null;
      return duplicateKey(
        claim,
        claim.relatedRef === null
          ? [claim.subjectRef]
          : [claim.subjectRef, claim.relatedRef],
        {
          orderedEndpoints: false,
          // A contentless detail shares the observation key shape so the
          // audited cross-kind obs+struct duplicate still collapses; a
          // detail with real typed content never does.
          shapeSegments: carriesStructuredContent
            ? [
                "structured_detail",
                String(claim.detailKind),
                claim.amount == null ? "" : String(claim.amount),
                claim.unit ?? "",
                claim.position == null ? "" : String(claim.position),
              ]
            : [],
        },
      );
    },
  );
  return {
    output: {
      ...input.output,
      observations: observationRows,
      relationships: relationshipRows,
      details: detailRows,
    },
    skipped,
  };
}

async function persistChapterCoverage(input: {
  db: ReturnType<typeof createDatabase>["db"];
  runId: string;
  bookId: string;
  documentId: string;
  chapter: number;
  blocks: readonly PersistedSourceBlock[];
  coverage: ChapterCoverageManifest;
}) {
  if (input.coverage.chapter !== input.chapter) {
    throw new Error("INGEST_COVERAGE_CHAPTER_MISMATCH");
  }
  const blockDatabaseIds = new Map(
    input.blocks.map((block) => [block.id, block.databaseId]),
  );
  const now = new Date();
  await input.db.transaction(async (transaction) => {
    if (input.coverage.workItems.length > 0) {
      await transaction.insert(extractionWorkItems).values(
        input.coverage.workItems.map((item) => ({
          ingestionRunId: input.runId,
          bookId: input.bookId,
          sourceDocumentId: input.documentId,
          chapter: input.chapter,
          windowIndex: item.windowIndex,
          protocol: item.protocol,
          targetBlockIds: item.targetBlockIds,
          contextBlockIds: item.contextBlockIds,
          inputHash: item.inputHash,
          outputHash: item.outputHash,
          state: item.state,
          cacheHit: item.cacheHit,
          candidateCount: item.candidateCount,
          acceptedCount: item.acceptedCount,
          diagnosticCode: item.diagnosticCode,
          auditPayload: item.auditPayload,
          startedAt: now,
          finishedAt: now,
        })),
      );
    }
    if (input.coverage.mentions.length > 0) {
      await transaction.insert(mentionCoverageItems).values(
        input.coverage.mentions.map((mention) => {
          const sourceBlockId = blockDatabaseIds.get(mention.blockId);
          if (!sourceBlockId) {
            throw new Error("INGEST_COVERAGE_BLOCK_UNAVAILABLE");
          }
          return {
            ingestionRunId: input.runId,
            bookId: input.bookId,
            sourceDocumentId: input.documentId,
            sourceBlockId,
            chapter: input.chapter,
            startCodePoint: mention.startCodePoint,
            endCodePoint: mention.endCodePoint,
            exactText: mention.exactText,
            exactTextHash: mention.exactTextHash,
            normalizedText: mention.normalizedText,
            detector: mention.detector,
            disposition: mention.disposition,
            reasonCode: mention.reasonCode,
            candidateIds: mention.candidateIds,
          };
        }),
      );
    }
  });
}

export async function ensureProvenanceVersions(
  db: ReturnType<typeof createDatabase>["db"],
  config: IngestionConfig,
) {
  const chatModel = chatModelIdentity(config);
  const extractionPipelineFingerprint =
    await getExtractionPipelineFingerprint();
  const extractionConfiguration = {
    ...(chatModel.provider === "vercel-ai-gateway"
      ? {
          chatProvider: chatModel.provider,
          reasoningPolicy: chatModel.reasoningPolicy,
        }
      : { thinking: false }),
    temperature: 0,
    historianBoundary: "N-1",
    pipelineFingerprint: extractionPipelineFingerprint,
    semanticPhases: [
      "entities_aliases",
      "entities_recall",
      "observations",
      "relationships_details",
      "claim_recall",
      "targeted_gleaning",
      "component_review",
    ],
    targetCharacters: extractionTargetCharacters,
    perPhaseStructuredOutputBudgets:
      extractionGenerationContract.structuredOutputBudgets,
    adaptiveTargetSplitDepth:
      extractionGenerationContract.adaptiveTargetSplitDepth,
    // The claim-grounding gate rewrites or confidence-clamps publishable claim
    // prose between extraction and publication, so its flag state and module
    // fingerprint are provenance for what a chapter published. Recorded here in
    // ingest.ts (which no extraction cache key hashes) rather than in
    // getExtractionPipelineFingerprint, so the proposal/review caches stay
    // byte-for-byte valid.
    componentReviewOwnsGrounding: config.COMPONENT_REVIEW_OWNS_GROUNDING !== "0",
    componentReviewKeyedDecisions: config.COMPONENT_REVIEW_KEYED_DECISIONS !== "0",
    componentReviewIdentityContext: config.COMPONENT_REVIEW_IDENTITY_CONTEXT !== "0",
    componentReviewMaxCandidates: componentReviewMaxCandidates(config),
    componentReviewThink: componentReviewThink(config),
    componentReviewIdentityEndpoints: config.COMPONENT_REVIEW_PERSONA_CONTRACT !== "0" &&
      config.COMPONENT_REVIEW_IDENTITY_ENDPOINTS !== "0",
    claimGroundingGate: claimGroundingGateEnabled(config),
    claimGroundingBlockUnresolved: config.CLAIM_GROUNDING_BLOCK_UNRESOLVED !== "0",
    claimGroundingVerifyRevisions: config.CLAIM_GROUNDING_VERIFY_REVISIONS !== "0",
    scopedInventoryRefs: config.EXTRACT_SCOPED_INVENTORY_REFS !== "0",
    extractionFailClosed: config.EXTRACT_FAIL_CLOSED !== "0",
    extractionSplitBeforeRetry: config.EXTRACT_SPLIT_BEFORE_RETRY !== "0",
    claimDedupeBeforeReview: config.CLAIM_DEDUPE_BEFORE_REVIEW !== "0",
    resolverItemContinuity: config.RESOLVER_ITEM_CONTINUITY !== "0",
    resolverItemSourceEvidence: config.RESOLVER_ITEM_SOURCE_EVIDENCE !== "0",
    semanticReviewFailClosed: config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0",
    componentReviewContextCache: config.COMPONENT_REVIEW_CONTEXT_CACHE !== "0",
    identityOwnsMentions: config.IDENTITY_OWNS_MENTIONS !== "0",
    selfRelationshipAsObservation: config.SELF_RELATIONSHIP_AS_OBSERVATION !== "0",
    identityReviewSharedPriorHandles: config.IDENTITY_REVIEW_SHARED_PRIOR_HANDLES !== "0",
    identityReviewComparisons: identityComparisonReviewEnabled(config),
    ...(identityBatchedWindowsEnabled(config) ? {
      identityBatchedWindows: {
        promptVersion: BATCHED_PROMPT_VERSION,
        model: identityBatchedWindowsModel(config),
        settings: batchedWindowSettings,
        requestArm: identityBatchedRequestArm(config),
        coreFingerprint: await moduleSourceFingerprint(new URL("./identity-batched-core.ts", import.meta.url).href),
        runnerFingerprint: await moduleSourceFingerprint(new URL("./identity-batched-windows.ts", import.meta.url).href),
        priorDuplicates: identityBatchedPriorDuplicatesEnabled(config),
      },
    } : {}),
    identityReviewReferentScope: identityComparisonReviewEnabled(config) &&
      config.IDENTITY_REVIEW_REFERENT_SCOPE !== "0",
    identityReviewReconsideration: identityComparisonReviewEnabled(config) &&
      config.IDENTITY_REVIEW_RECONSIDERATION !== "0",
    identityReviewToolScopes: config.IDENTITY_REVIEW_TOOL_SCOPES !== "0",
    identityReviewExactWordComparisons: config.IDENTITY_REVIEW_EXACT_WORD_COMPARISONS !== "0",
    identityReviewCompactDifferences: config.IDENTITY_REVIEW_COMPACT_DIFFERENCES !== "0",
    identityReviewPersistentContext: config.IDENTITY_REVIEW_PERSISTENT_CONTEXT !== "0",
    identityReviewContextFingerprint: await moduleSourceFingerprint(new URL("./identity-context.ts", import.meta.url).href),
    identityReviewContextQueryFingerprint: await moduleSourceFingerprint(new URL("./identity-context-data.ts", import.meta.url).href),
    identityReviewDesignationScope: config.IDENTITY_REVIEW_DESIGNATION_SCOPE !== "0",
    contentFinalPhaseReserve: config.CONTENT_FINAL_PHASE_RESERVE !== "0",
    historianQueryBeforeLimit: config.HISTORIAN_QUERY_BEFORE_LIMIT !== "0",
    identityReviewObjectNaming: identityObjectNamingEnabled(config),
    identityReviewNamingFingerprint: await moduleSourceFingerprint(new URL("./identity-review-naming.ts", import.meta.url).href),
    componentKindAcceptedMeaning: config.COMPONENT_KIND_REVIEW !== "0" &&
      config.COMPONENT_KIND_ACCEPTED_MEANING !== "0",
    agentToolBatchRepair: process.env.AGENT_TOOL_BATCH_REPAIR !== "0",
    ...(identityComparisonReviewEnabled(config) ? {
      identityReviewComparisonsFingerprint: await moduleSourceFingerprint(
        new URL("./identity-review-comparisons.ts", import.meta.url),
      ),
      identityReviewComparisonTransportFingerprint: await moduleSourceFingerprint(
        import.meta.resolve("@lotm/llm"),
      ),
      ...(config.IDENTITY_REVIEW_RECONSIDERATION !== "0" ? {
        identityReviewReconsiderationFingerprint: await moduleSourceFingerprint(
          new URL("./identity-review-reconsideration.ts", import.meta.url),
        ),
      } : {}),
    } : {}),
    claimGroundingFingerprint: await claimGroundingModuleFingerprint(),
    // Deterministic safety-net flags recorded on the same precedent as
    // claimGroundingGate: both change what a chapter adjudicates/publishes and
    // neither is hashed by any extraction cache key, so their state is chapter
    // provenance rather than cache identity.
    coverageClaimDesignationMatch: coverageClaimDesignationMatchEnabled(
      config as { COVERAGE_CLAIM_DESIGNATION_MATCH?: string },
    ),
    publishDuplicateSkip: publishDuplicateSkipEnabled(config),
  };
  const model = await ensureModelConfiguration({
    db,
    role: "extraction",
    provider: chatModel.provider,
    modelTag: chatModel.model,
    configuration: extractionConfiguration,
  });

  const extractionPrompt = `${extractionProtocol}\n\n${spoilerNeutralSeriesPrimer}`;
  const prompt = await ensureCurrentPrompt({
    db,
    role: "extraction",
    template: extractionPrompt,
  });

  const embeddingModel = await ensureModelConfiguration({
    db,
    role: "embedding",
    modelTag: config.OLLAMA_EMBEDDING_MODEL,
    dimensions: config.OLLAMA_EMBEDDING_DIMENSIONS,
    configuration: readerEmbeddingContract,
  });

  return {
    modelVersionId: model.id,
    embeddingModelVersionId: embeddingModel.id,
    promptVersionId: prompt.id,
  };
}

async function buildSearchDocuments(input: {
  config: IngestionConfig;
  output: ExtractionOutput;
  refToEntityId: Map<string, string>;
  namesByEntity: Map<string, string>;
  documentId: string;
  bookId: string;
  chapter: number;
  embeddingModelVersionId: string;
  claimIdsByCandidate: Map<string, string>;
}) {
  const units: Array<{
    candidateId: string;
    entityId: string;
    documentKind:
      | "entity_name"
      | "observation"
      | "relationship"
      | "structured_detail";
    sourceClaimId: string;
    title: string;
    body: string;
  }> = [];

  for (const entity of input.output.entities) {
    const entityId = input.refToEntityId.get(entity.ref);
    if (!entityId) throw new Error("INGEST_ENTITY_MAPPING_MISSING");
    const sourceClaimId = input.claimIdsByCandidate.get(entity.candidateId);
    if (!sourceClaimId) throw new Error("INGEST_CLAIM_ID_MISSING");
    units.push({
      candidateId: entity.candidateId,
      entityId,
      documentKind: "entity_name",
      sourceClaimId,
      title: entity.preferredName,
      body: `${entity.kind}: ${entity.preferredName}`,
    });
  }
  for (const alias of input.output.aliases) {
    const entityId = input.refToEntityId.get(alias.entityRef);
    if (!entityId) throw new Error("INGEST_ALIAS_MAPPING_MISSING");
    const sourceClaimId = input.claimIdsByCandidate.get(alias.candidateId);
    if (!sourceClaimId) throw new Error("INGEST_CLAIM_ID_MISSING");
    units.push({
      candidateId: alias.candidateId,
      entityId,
      documentKind: "entity_name",
      sourceClaimId,
      title: alias.name,
      body: `${alias.nameKind}: ${alias.name}`,
    });
  }
  for (const observation of input.output.observations) {
    const entityId = input.refToEntityId.get(observation.entityRef);
    if (!entityId) throw new Error("INGEST_OBSERVATION_MAPPING_MISSING");
    const sourceClaimId = input.claimIdsByCandidate.get(
      observation.candidateId,
    );
    if (!sourceClaimId) throw new Error("INGEST_CLAIM_ID_MISSING");
    units.push({
      candidateId: observation.candidateId,
      entityId,
      documentKind: "observation",
      sourceClaimId,
      title: input.namesByEntity.get(entityId) ?? "Known topic",
      body: observation.readerText,
    });
  }
  for (const relationship of input.output.relationships) {
    const subjectId = input.refToEntityId.get(relationship.subjectRef);
    const objectId = input.refToEntityId.get(relationship.objectRef);
    if (!subjectId || !objectId) {
      throw new Error("INGEST_RELATIONSHIP_MAPPING_MISSING");
    }
    const sourceClaimId = input.claimIdsByCandidate.get(
      relationship.candidateId,
    );
    if (!sourceClaimId) throw new Error("INGEST_CLAIM_ID_MISSING");
    const title =
      `${input.namesByEntity.get(subjectId) ?? "Known topic"} — ` +
      `${relationship.predicate} — ` +
      `${input.namesByEntity.get(objectId) ?? "known topic"}`;
    // A directed claim is knowledge about both endpoints. Indexing it only
    // under the subject made relationally described objects impossible to
    // retrieve when a later chapter supplied their proper name.
    for (const entityId of claimSearchEndpointIds(
      subjectId,
      objectId,
    )) {
      units.push({
        candidateId: relationship.candidateId,
        entityId,
        documentKind: "relationship",
        sourceClaimId,
        title,
        body: relationship.readerText,
      });
    }
  }
  for (const detail of input.output.details) {
    const subjectId = input.refToEntityId.get(detail.subjectRef);
    if (!subjectId) throw new Error("INGEST_DETAIL_MAPPING_MISSING");
    const relatedId = detail.relatedRef
      ? input.refToEntityId.get(detail.relatedRef)
      : undefined;
    if (detail.relatedRef && !relatedId) {
      throw new Error("INGEST_DETAIL_RELATED_MAPPING_MISSING");
    }
    const sourceClaimId = input.claimIdsByCandidate.get(detail.candidateId);
    if (!sourceClaimId) throw new Error("INGEST_CLAIM_ID_MISSING");
    const title = relatedId
      ? `${input.namesByEntity.get(subjectId) ?? "Known topic"} — ` +
        `${detail.detailKind} — ` +
        `${input.namesByEntity.get(relatedId) ?? "known topic"}`
      : input.namesByEntity.get(subjectId) ?? "Known topic";
    for (const entityId of claimSearchEndpointIds(
      subjectId,
      relatedId,
    )) {
      units.push({
        candidateId: detail.candidateId,
        entityId,
        documentKind: "structured_detail",
        sourceClaimId,
        title,
        body: detail.readerText,
      });
    }
  }

  const embeddings: Array<number[] | null> = [];
  const embeddingInputs = units.map(
    (unit) => `${unit.title}\n\n${unit.body}`,
  );
  // Ollama accepts an array of inputs. Batching avoids paying model
  // scheduling and HTTP overhead once per claim while keeping individual
  // search documents independently addressable in pgvector.
  //
  // OLLAMA_EMBEDDING_VALUE_DEGENERATE isolation: the all-zero guard throws
  // for the whole batch (the poisoned-runner bug zeroes every input after
  // the poisonous one), so retry the batch per item on a fresh runner and
  // drop only the item(s) that degenerate individually. This is a NARROW
  // exception to the caller's deliberate hard-dependency rule ("skipping
  // ships a permanent search gap — halt instead"): that rule targets
  // outages, where halting is recoverable. A degenerate input is a model
  // bug on specific BYTES — every retry and every rerun degenerates again,
  // so halting makes the chapter permanently unfinishable (the ch156
  // poison-chapter shape), and the pre-guard alternative silently wrote a
  // corrupt all-zero vector into pgvector (worse than absence: NaN at
  // query time). One claim's search row, loudly logged, is the bounded
  // cost. Every other failure class still throws and halts as designed.
  const embedBatch = async (batchInputs: string[]) =>
    embedTexts(input.config, batchInputs, {
      operation: "search_index_embedding",
    });
  for (let offset = 0; offset < embeddingInputs.length; offset += 32) {
    const batch = embeddingInputs.slice(offset, offset + 32);
    try {
      embeddings.push(...(await embedBatch(batch)));
    } catch (error) {
      const code = error instanceof Error ? error.message : "UNKNOWN";
      if (code !== "OLLAMA_EMBEDDING_VALUE_DEGENERATE") throw error;
      for (const [batchIndex, text] of batch.entries()) {
        try {
          embeddings.push((await embedBatch([text]))[0] ?? null);
        } catch (itemError) {
          const itemCode =
            itemError instanceof Error ? itemError.message : "UNKNOWN";
          if (itemCode !== "OLLAMA_EMBEDDING_VALUE_DEGENERATE") {
            throw itemError;
          }
          const unit = units[offset + batchIndex];
          process.stdout.write(
            `${JSON.stringify({
              stage: "search_document_embedding_degenerate",
              chapter: input.chapter,
              candidateId: unit?.candidateId ?? null,
              fallback: "search_document_skipped",
            })}\n`,
          );
          embeddings.push(null);
        }
      }
    }
  }
  // Degenerate-skipped units carry a null embedding and produce no search row.
  return units.flatMap((unit, index) => {
    const embedding = embeddings[index];
    if (!embedding) return [];
    return [buildSearchDocumentRow(unit, embedding)];
  });

  function buildSearchDocumentRow(
    unit: (typeof units)[number],
    embedding: number[],
  ) {
    return {
    candidateId: unit.candidateId,
    row: {
      id: randomUUID(),
      bookId: input.bookId,
      entityId: unit.entityId,
      sourceDocumentId: input.documentId,
      originChapter: input.chapter,
      visibleFromChapter: input.chapter,
      documentKind: unit.documentKind,
      sourceClaimKind: unit.documentKind,
      sourceClaimId: unit.sourceClaimId,
      title: unit.title,
      body: unit.body,
      contentHash: sha256(
        `${unit.documentKind}\0${unit.sourceClaimId}\0${unit.entityId}\0${unit.title}\0${unit.body}`,
      ),
      embeddingModelVersionId: input.embeddingModelVersionId,
      embedding,
      publicationState: "published" as const,
    },
    };
  }
}

/**
 * Synthetic evidence keys for reviewed kind-assignment citations. They live in
 * the same span-resolution namespace as claim candidateIds, so an identical
 * quote shares its span row; the prefix cannot collide with the namespaced
 * `<chunk>:<phase>:<id>` candidate keys.
 */
export function entityKindEvidenceKey(entityRef: string, order: number) {
  return `entity_kind\0${entityRef}\0${order}`;
}

export function entityKindEvidenceCitations(
  assignments: readonly ReviewedEntityKindAssignment[],
) {
  return assignments.flatMap((assignment) => [
    {
      candidateId: entityKindEvidenceKey(assignment.entityRef, 0),
      blockId: assignment.blockId,
      evidenceQuote: assignment.evidenceQuote,
    },
    ...assignment.supportingEvidence.map((support, index) => ({
      candidateId: entityKindEvidenceKey(assignment.entityRef, index + 1),
      blockId: support.blockId,
      evidenceQuote: support.exactQuote,
    })),
  ]);
}

function resolveEvidenceSpans(input: {
  output: ExtractionOutput;
  kindAssignments: readonly ReviewedEntityKindAssignment[];
  blocks: PersistedSourceBlock[];
  bookId: string;
  documentId: string;
  documentContentHash: string;
  chapter: number;
  runId: string;
}) {
  const blocksById = new Map(input.blocks.map((block) => [block.id, block]));
  const spansByCandidate = new Map<
    string,
    {
      id: string;
      exactTextHash: string;
    }
  >();
  const rows: Array<typeof evidenceSpans.$inferInsert> = [];
  const spanByIdentity = new Map<
    string,
    {
      id: string;
      exactTextHash: string;
    }
  >();
  const allCandidates = [
    ...input.output.entities,
    ...input.output.aliases,
    ...input.output.observations,
    ...input.output.relationships,
    ...input.output.details,
    ...entityKindEvidenceCitations(input.kindAssignments),
  ];

  for (const candidate of allCandidates) {
    const block = blocksById.get(candidate.blockId);
    if (!block) throw new Error("INGEST_EVIDENCE_BLOCK_MISSING");
    const location = locateExactEvidenceSpan(
      block,
      candidate.evidenceQuote,
    );
    if (!location) {
      throw new Error("INGEST_EVIDENCE_SPAN_NOT_UNIQUE");
    }
    const { startCodePoint, endCodePoint } = location;
    const exactTextHash = sha256(candidate.evidenceQuote);
    const identity = `${block.databaseId}\0${startCodePoint}\0${endCodePoint}\0${exactTextHash}`;
    const existing = spanByIdentity.get(identity);
    if (existing) {
      spansByCandidate.set(candidate.candidateId, existing);
      continue;
    }
    const span = { id: randomUUID(), exactTextHash };
    spanByIdentity.set(identity, span);
    spansByCandidate.set(candidate.candidateId, span);
    rows.push({
      id: span.id,
      bookId: input.bookId,
      sourceDocumentId: input.documentId,
      sourceBlockId: block.databaseId,
      originChapter: input.chapter,
      startCodePoint,
      endCodePoint,
      exactTextHash,
      sourceContentHash: input.documentContentHash,
      extractionRunId: input.runId,
      publicationState: "published",
    });
  }
  return { rows, spansByCandidate };
}

/**
 * Prior-chapter attested designations for every prior entity a claim cites,
 * keyed by the claim's reference string, for the claim-grounding gate.
 * References resolve through the historian's receipts (the only trusted
 * prior-reference authority) and the name query enforces the same spoiler-safe
 * N-1 boundary publishChapter itself uses. An unresolvable reference is
 * skipped here — the gate has zero authority and must not pre-empt
 * publishChapter's INGEST_PRIOR_RECEIPT_INVALID.
 */
async function loadPriorAttestedNamesByRef(input: {
  db: ReturnType<typeof createDatabase>["db"];
  historian: Historian;
  bookId: string;
  chapter: number;
  output: ExtractionOutput;
}): Promise<Map<string, readonly string[]>> {
  const entityIdByRef = new Map<string, string>();
  for (const reference of [
    ...input.output.observations.map((claim) => claim.entityRef),
    ...input.output.relationships.flatMap((claim) => [
      claim.subjectRef,
      claim.objectRef,
    ]),
    ...input.output.details.flatMap((claim) =>
      claim.relatedRef
        ? [claim.subjectRef, claim.relatedRef]
        : [claim.subjectRef],
    ),
  ]) {
    if (reference.startsWith("new:") || entityIdByRef.has(reference)) {
      continue;
    }
    const entityId = input.historian.resolveReference(reference);
    if (entityId) entityIdByRef.set(reference, entityId);
  }
  if (entityIdByRef.size === 0) return new Map();
  const priorNames = await input.db
    .select({
      entityId: entityNames.entityId,
      text: entityNames.displayName,
    })
    .from(entityNames)
    .where(
      and(
        eq(entityNames.bookId, input.bookId),
        inArray(entityNames.entityId, [
          ...new Set(entityIdByRef.values()),
        ]),
        eq(entityNames.publicationState, "published"),
        lte(entityNames.visibleFromChapter, input.chapter - 1),
        activeClaimSql("entity_name", entityNames.id),
      ),
    )
    // Deterministic row order: subjectNames ordering is embedded in both the
    // model packets and the gate's cache key, so an unordered scan would make
    // cache hits and weak-model inputs nondeterministic across runs.
    .orderBy(asc(entityNames.entityId), asc(entityNames.id));
  const namesByEntity = new Map<string, string[]>();
  for (const name of priorNames) {
    const names = namesByEntity.get(name.entityId) ?? [];
    names.push(name.text);
    namesByEntity.set(name.entityId, names);
  }
  return new Map(
    [...entityIdByRef].map(([reference, entityId]) => [
      reference,
      namesByEntity.get(entityId) ?? [],
    ]),
  );
}

export async function publishChapter(input: {
  db: ReturnType<typeof createDatabase>["db"];
  config: IngestionConfig;
  bookId: string;
  documentId: string;
  chapter: number;
  runId: string;
  modelVersionId: string;
  embeddingModelVersionId: string;
  documentContentHash: string;
  blocks: PersistedSourceBlock[];
  output: ExtractionOutput;
  kindAssignments: readonly ReviewedEntityKindAssignment[];
  mentionBindings: readonly ReviewedMentionBinding[];
  reviewedIdentityContext: {
    finalDecisions: readonly ChapterAssignmentDecision[];
    acceptedComparisons: readonly AcceptedIdentityComparison[];
    reviewInputHash: string;
    priorDuplicateSignals?: readonly PriorDuplicateSignal[];
  } | null;
  claimGroundingAudits: readonly ClaimGroundingAudit[];
  historian: Historian;
}) {
  const refToEntityId = new Map<string, string>();
  const namesByEntity = new Map<string, string>();

  const priorRefs = new Set<string>();
  for (const item of [
    ...input.mentionBindings.map((value) => value.entityRef),
    ...input.output.aliases.map((value) => value.entityRef),
    ...input.output.observations.map((value) => value.entityRef),
    ...input.output.relationships.flatMap((value) => [
      value.subjectRef,
      value.objectRef,
    ]),
    ...input.output.details.flatMap((value) =>
      value.relatedRef
        ? [value.subjectRef, value.relatedRef]
        : [value.subjectRef],
    ),
  ]) {
    if (!item.startsWith("new:")) {
      const entityId = input.historian.resolveReference(item);
      if (!entityId) throw new Error("INGEST_PRIOR_RECEIPT_INVALID");
      priorRefs.add(entityId);
      refToEntityId.set(item, entityId);
    }
  }

  for (const entity of input.output.entities) {
    const id = randomUUID();
    refToEntityId.set(entity.ref, id);
    namesByEntity.set(id, entity.preferredName);
  }

  const identityContextActive =
    input.config.IDENTITY_REVIEW_PERSISTENT_CONTEXT !== "0" &&
    identityComparisonReviewEnabled(input.config) &&
    input.config.IDENTITY_OWNS_MENTIONS !== "0";
  if (identityContextActive && !input.reviewedIdentityContext)
    throw new Error("INGEST_IDENTITY_CONTEXT_HANDOFF_MISSING");
  if (!identityContextActive && input.reviewedIdentityContext)
    throw new Error("INGEST_IDENTITY_CONTEXT_FLAG_MISMATCH");
  const reviewedIdentityContext = input.reviewedIdentityContext
    ? buildReviewedIdentityContext({
        bookId: input.bookId,
        chapter: input.chapter,
        runId: input.runId,
        documentId: input.documentId,
        documentContentHash: input.documentContentHash,
        modelVersionId: input.modelVersionId,
        reviewInputHash: input.reviewedIdentityContext.reviewInputHash,
        sourceBlocks: input.blocks,
        finalDecisions: input.reviewedIdentityContext.finalDecisions,
        mentionBindings: input.mentionBindings,
        finalEntityIdByRef: refToEntityId,
        acceptedComparisons: input.reviewedIdentityContext.acceptedComparisons,
        priorCandidateBindings: [
          ...new Map(input.reviewedIdentityContext.acceptedComparisons
            .flatMap((review) => review.candidateBindings.flatMap((candidate) => {
              const target = candidate.priorTarget;
              if (!target) return [];
              const binding = input.historian.resolutionCandidateIdentityBinding(
                target.candidateSetId,
                target.candidateHandle,
              );
              if (!binding) throw new Error("INGEST_IDENTITY_PRIOR_CANDIDATE_NOT_EXPOSED");
              return [[`${target.candidateSetId}\0${target.candidateHandle}`, binding] as const];
            }))).values(),
        ],
        priorDuplicateSignals: identityBatchedPriorDuplicatesEnabled(input.config)
          ? input.reviewedIdentityContext.priorDuplicateSignals ?? []
          : [],
      })
    : null;
  if (reviewedIdentityContext && (reviewedIdentityContext.duplicates.length > 0 ||
    reviewedIdentityContext.duplicatesSkipped.length > 0)) {
    process.stdout.write(`${JSON.stringify({
      stage: "identity_prior_duplicates",
      chapter: input.chapter,
      recorded: reviewedIdentityContext.duplicates.map((record) => ({
        referentHandle: record.referentHandle,
        kept: record.keptCandidateHandle,
        other: record.otherCandidateHandle,
      })),
      skipped: reviewedIdentityContext.duplicatesSkipped,
    })}\n`);
  }

  type PriorNameRow = {
    id: string;
    entityId: string;
    text: string;
    chapter: number;
    nameKind: string;
    namingReviewed: boolean;
    sourceOrder: number;
    evidenceStartCodePoint: number;
  };
  const priorNamesByEntity = new Map<string, PriorNameRow[]>();
  if (priorRefs.size > 0) {
    const priorNames = await input.db
      .select({
        id: entityNames.id,
        entityId: entityNames.entityId,
        text: entityNames.displayName,
        chapter: entityNames.visibleFromChapter,
        nameKind: entityNames.nameKind,
        namingReviewed: reviewedDesignationSql(),
        sourceOrder: sourceBlocks.order,
        evidenceStartCodePoint: evidenceSpans.startCodePoint,
      })
      .from(entityNames)
      .innerJoin(
        evidenceSpans,
        eq(evidenceSpans.id, entityNames.evidenceSpanId),
      )
      .innerJoin(
        sourceBlocks,
        eq(sourceBlocks.id, evidenceSpans.sourceBlockId),
      )
      .where(
        and(
          eq(entityNames.bookId, input.bookId),
          inArray(entityNames.entityId, [...priorRefs]),
          eq(entityNames.publicationState, "published"),
          lte(entityNames.visibleFromChapter, input.chapter - 1),
          activeClaimSql("entity_name", entityNames.id),
        ),
      )
      .orderBy(
        asc(entityNames.entityId),
        asc(entityNames.id),
      );
    for (const name of priorNames) {
      const names = priorNamesByEntity.get(name.entityId) ?? [];
      names.push(name);
      priorNamesByEntity.set(name.entityId, names);
    }
  }
  const blockById = new Map(
    input.blocks.map((block) => [block.id, block]),
  );
  // Byte-identical duplicate skip (PUBLISH_DUPLICATE_SKIP, default ON). Runs
  // after every claim reference is resolved to a concrete entity id and
  // before claim ids, search documents, and evidence spans are derived, so
  // every downstream artifact sees only the claims that actually publish.
  const duplicateSkip = publishDuplicateSkipEnabled(input.config)
    ? skipByteIdenticalDuplicateClaims({
        output: input.output,
        blocks: input.blocks,
        refToEntityId,
      })
    : { output: input.output, skipped: [] };
  const publishableOutput = duplicateSkip.output;
  const skippedDuplicateCandidateIds = new Set(
    duplicateSkip.skipped.map((skip) => skip.skippedCandidateId),
  );
  for (const skip of duplicateSkip.skipped) {
    process.stdout.write(
      `${JSON.stringify({
        stage: "duplicate_claim_skipped",
        chapter: input.chapter,
        keptClaimKind: skip.keptClaimKind,
        keptCandidateId: skip.keptCandidateId,
        skippedClaimKind: skip.skippedClaimKind,
        skippedCandidateId: skip.skippedCandidateId,
      })}\n`,
    );
  }
  interface PublicationDesignationCandidate {
    id: string;
    candidateId: string | null;
    text: string;
    chapter: number;
    nameKind: string;
    namingReviewed: boolean;
    sourceOrder: number;
    evidenceStartCodePoint: number;
  }
  const designationsByEntity = new Map<
    string,
    PublicationDesignationCandidate[]
  >();
  const appendDesignation = (
    entityId: string,
    designation: PublicationDesignationCandidate,
  ) => {
    const designations = designationsByEntity.get(entityId) ?? [];
    designations.push(designation);
    designationsByEntity.set(entityId, designations);
  };
  for (const [entityId, names] of priorNamesByEntity) {
    for (const name of names) {
      appendDesignation(entityId, {
        id: name.id,
        candidateId: null,
        text: name.text,
        chapter: name.chapter,
        nameKind: name.nameKind,
        namingReviewed: name.namingReviewed,
        sourceOrder: name.sourceOrder,
        evidenceStartCodePoint: name.evidenceStartCodePoint,
      });
    }
  }
  for (const entity of input.output.entities) {
    const entityId = refToEntityId.get(entity.ref);
    if (!entityId) throw new Error("INGEST_ENTITY_MAPPING_MISSING");
    const block = blockById.get(entity.blockId);
    appendDesignation(entityId, {
      id: entity.candidateId,
      candidateId: entity.candidateId,
      text: entity.preferredName,
      chapter: input.chapter,
      nameKind: entity.nameKind ?? "provisional",
      namingReviewed: identityObjectNamingEnabled(input.config),
      sourceOrder: block?.order ?? Number.MAX_SAFE_INTEGER,
      evidenceStartCodePoint:
        block?.text.indexOf(entity.evidenceQuote) ?? -1,
    });
  }
  for (const alias of input.output.aliases) {
    const entityId = refToEntityId.get(alias.entityRef);
    if (!entityId) throw new Error("INGEST_ALIAS_MAPPING_MISSING");
    const block = blockById.get(alias.blockId);
    appendDesignation(entityId, {
      id: alias.candidateId,
      candidateId: alias.candidateId,
      text: alias.name,
      chapter: input.chapter,
      nameKind: alias.nameKind,
      namingReviewed: identityObjectNamingEnabled(input.config),
      sourceOrder: block?.order ?? Number.MAX_SAFE_INTEGER,
      evidenceStartCodePoint:
        block?.text.indexOf(alias.evidenceQuote) ?? -1,
    });
  }
  for (const [entityId, designations] of designationsByEntity) {
    const selected = selectReaderDesignation(
      input.config.BOOK_SLUG,
      input.chapter,
      designations,
    );
    if (!selected) continue;
    namesByEntity.set(entityId, selected.sourceName.text);
  }
  if (
    [...priorRefs].some((entityId) => !namesByEntity.has(entityId))
  ) {
    throw new Error("INGEST_PRIOR_ENTITY_NOT_VISIBLE");
  }

  const claimIdsByCandidate = new Map(
    [
      ...publishableOutput.entities,
      ...publishableOutput.aliases,
      ...publishableOutput.observations,
      ...publishableOutput.relationships,
      ...publishableOutput.details,
    ].map((candidate) => [candidate.candidateId, randomUUID()]),
  );
  const claimId = (candidateId: string) => {
    const id = claimIdsByCandidate.get(candidateId);
    if (!id) throw new Error("INGEST_CLAIM_ID_MISSING");
    return id;
  };

  let searchable;
  try {
    searchable = await buildSearchDocuments({
      config: input.config,
      output: publishableOutput,
      refToEntityId,
      namesByEntity,
      documentId: input.documentId,
      bookId: input.bookId,
      chapter: input.chapter,
      embeddingModelVersionId: input.embeddingModelVersionId,
      claimIdsByCandidate,
    });
  } catch (error) {
    // DELIBERATE hard dependency (do not degrade to empty): these embeddings ARE
    // the semantic search index, and buildSearchDocuments is the only writer of
    // searchDocuments with no backfill/rebuild path — so skipping them would ship
    // a permanent, unrecoverable search gap for the chapter. Throwing BEFORE the
    // publish transaction correctly refuses to publish an incomplete chapter. A
    // transient embed blip already retries (retryTransientModelOperation); a
    // persistent embed outage/misconfig should halt+alert (supervisor), not be
    // silently papered over. Unlike the non-authoritative historian probe (which
    // has a lexical backstop), there is no lossless fallback here.
    throw new Error(`INGEST_SEARCH_BUILD_FAILED:${safeFailureCode(error)}`);
  }
  const resolvedEvidence = resolveEvidenceSpans({
    output: publishableOutput,
    kindAssignments: input.kindAssignments,
    blocks: input.blocks,
    bookId: input.bookId,
    documentId: input.documentId,
    documentContentHash: input.documentContentHash,
    chapter: input.chapter,
    runId: input.runId,
  });
  const evidenceSpanId = (candidateId: string) => {
    const span = resolvedEvidence.spansByCandidate.get(candidateId);
    if (!span) throw new Error("INGEST_EVIDENCE_MAPPING_MISSING");
    return span.id;
  };
  const imagePublication = await publishChapterImages({
    db: input.db,
    bookId: input.bookId,
    documentId: input.documentId,
    chapter: input.chapter,
    runId: input.runId,
  });

  auditRecord("publication_plan", {
    runId: input.runId,
    output: publishableOutput,
    refs: [...refToEntityId],
    claims: [...claimIdsByCandidate],
    evidence: resolvedEvidence.rows,
    kindAssignments: input.kindAssignments,
    ...(input.mentionBindings.length ? {
      mentionBindings: input.mentionBindings.map(binding => {
        const entityId = refToEntityId.get(binding.entityRef);
        if (!entityId) throw new Error("INGEST_MENTION_MAPPING_MISSING");
        return { ...binding, entityId };
      }),
    } : {}),
  });
  try {
    await input.db.transaction(async (transaction) => {
    const publicationEvents: PublicationEvent[] = [];
    if (resolvedEvidence.rows.length > 0) {
      await transaction.insert(evidenceSpans).values(resolvedEvidence.rows);
    }
    if (imagePublication.annotations.length > 0) {
      await transaction
        .insert(assetAnnotations)
        .values(imagePublication.annotations);
    }
    for (const entity of input.output.entities) {
      const entityId = refToEntityId.get(entity.ref);
      if (!entityId) throw new Error("INGEST_ENTITY_MAPPING_MISSING");
      await transaction.insert(entities).values({
        id: entityId,
        bookId: input.bookId,
        internalKindHint: entity.kind,
        sourceDocumentId: input.documentId,
        originChapter: input.chapter,
      });
      await transaction.insert(entityNames).values({
        id: claimId(entity.candidateId),
        bookId: input.bookId,
        entityId,
        evidenceSpanId: evidenceSpanId(entity.candidateId),
        sourceDocumentId: input.documentId,
        originChapter: input.chapter,
        visibleFromChapter: input.chapter,
        displayName: entity.preferredName,
        normalizedName: normalizeName(entity.preferredName),
        slug: `${slugify(entity.preferredName)}-${entityId.slice(0, 8)}`,
        // A descriptor/collective must never be a canonical name (it would win
        // the reader heading over a real proper name). Force provisional here at
        // the write chokepoint so it applies to every source path, not just the
        // extract new-entity branch.
        nameKind:
          !identityObjectNamingEnabled(input.config) && (isDescriptorDesignation(entity.preferredName) ||
          isCollectiveDescriptor(entity.preferredName))
            ? "provisional"
            : entity.nameKind ?? "provisional",
        confidence: 1,
        publicationState: "published",
        extractionRunId: input.runId,
      });
      publicationEvents.push(validatedPublication({
        bookId: input.bookId,
        claimKind: "entity_name",
        claimId: claimId(entity.candidateId),
        ingestionRunId: input.runId,
      }));
    }
    if (reviewedIdentityContext) {
      const occurrenceIds = new Map<string, string>();
      if (reviewedIdentityContext.occurrences.length > 0) {
        await transaction.insert(reviewedIdentityOccurrences).values(
          reviewedIdentityContext.occurrences.map((record) => {
            const id = randomUUID();
            occurrenceIds.set(record.referentHandle, id);
            return {
              id,
              bookId: record.bookId,
              entityId: record.entityId,
              ingestionRunId: record.runId,
              sourceDocumentId: record.documentId,
              sourceBlockId: record.sourceBlockDatabaseId,
              modelVersionId: record.modelVersionId,
              visibleFromChapter: record.chapter,
              sourceContentHash: record.documentContentHash,
              sourceBlockTextHash: record.sourceBlockTextHash,
              reviewInputHash: record.reviewInputHash,
              referentHandle: record.referentHandle,
              candidateId: record.candidateId,
              entityRef: record.entityRef,
              occurrenceText: record.occurrenceText,
              exactText: record.exactText,
              exactTextHash: record.exactTextHash,
              startCodePoint: record.startCodePoint,
              endCodePoint: record.endCodePoint,
              designation: record.designation,
              reviewedMeaning: record.reviewedMeaning,
              shownCompleteCurrentSources: [...record.shownCompleteCurrentSources],
              inspectedCompleteCurrentSources: [...record.inspectedCompleteCurrentSources],
            };
          }),
        );
      }
      if (reviewedIdentityContext.distinctions.length > 0)
        await transaction.insert(reviewedIdentityDistinctions).values(
          reviewedIdentityContext.distinctions.map((record) => {
            const originOccurrenceId = occurrenceIds.get(record.referentHandle);
            if (!originOccurrenceId) throw new Error("INGEST_IDENTITY_DISTINCTION_ORIGIN_MISSING");
            return {
              bookId: record.bookId,
              ingestionRunId: record.runId,
              originOccurrenceId,
              subjectEntityId: record.subjectEntityId,
              candidateEntityId: record.candidateEntityId,
              leftEntityId: record.leftEntityId,
              rightEntityId: record.rightEntityId,
              visibleFromChapter: record.chapter,
              referentHandle: record.referentHandle,
              candidateHandle: record.candidateHandle,
              comparisonIndex: record.comparisonIndex,
              candidateBinding: record.candidateBinding,
              priorCandidateProvenance: record.priorCandidateProvenance,
              candidateMeaning: record.candidateMeaning,
              rationale: record.rationale,
            };
          }),
        );
      if (reviewedIdentityContext.duplicates.length > 0)
        await transaction.insert(reviewedIdentityDuplicates).values(
          reviewedIdentityContext.duplicates.map((record) => {
            const originOccurrenceId = occurrenceIds.get(record.referentHandle);
            if (!originOccurrenceId) throw new Error("INGEST_IDENTITY_DUPLICATE_ORIGIN_MISSING");
            return {
              bookId: record.bookId,
              ingestionRunId: record.runId,
              originOccurrenceId,
              keptEntityId: record.keptEntityId,
              otherEntityId: record.otherEntityId,
              leftEntityId: record.leftEntityId,
              rightEntityId: record.rightEntityId,
              visibleFromChapter: record.chapter,
              referentHandle: record.referentHandle,
              keptCandidateHandle: record.keptCandidateHandle,
              otherCandidateHandle: record.otherCandidateHandle,
              keptPriorProvenance: record.keptPriorProvenance,
              otherPriorProvenance: record.otherPriorProvenance,
              currentMeaning: record.currentMeaning,
              keptCandidateMeaning: record.keptCandidateMeaning,
              otherCandidateMeaning: record.otherCandidateMeaning,
              rationale: record.rationale,
            };
          }),
        );
    }

    // Reviewed kind assignments: assemble each as a private candidate with its
    // complete ordered evidence set, then publish. The evidence links must be
    // inserted while the assignment is still 'candidate' (publication seals
    // the set) and the deferred set triggers validate the whole group at
    // commit. The entity rows above must already exist for the FK.
    for (const assignment of input.kindAssignments) {
      const entityId =
        refToEntityId.get(assignment.entityRef) ??
        (assignment.entityRef.startsWith("new:")
          ? undefined
          : input.historian.resolveReference(assignment.entityRef));
      if (!entityId) {
        throw new Error("INGEST_KIND_ENTITY_MAPPING_MISSING");
      }
      const assignmentId = randomUUID();
      auditRecord("publication_kind_mapping", { entityId, assignmentId, assignment });
      await transaction.insert(entityKindAssignments).values({
        id: assignmentId,
        bookId: input.bookId,
        entityId,
        evidenceSpanId: evidenceSpanId(
          entityKindEvidenceKey(assignment.entityRef, 0),
        ),
        sourceDocumentId: input.documentId,
        originChapter: input.chapter,
        visibleFromChapter: input.chapter,
        kind: assignment.kind,
        publicationState: "candidate",
        extractionRunId: input.runId,
      });
      await transaction.insert(entityKindAssignmentEvidence).values([
        {
          entityKindAssignmentId: assignmentId,
          evidenceSpanId: evidenceSpanId(
            entityKindEvidenceKey(assignment.entityRef, 0),
          ),
          evidenceRole: "primary" as const,
          evidenceOrder: 0,
        },
        ...assignment.supportingEvidence.map((_, index) => ({
          entityKindAssignmentId: assignmentId,
          evidenceSpanId: evidenceSpanId(
            entityKindEvidenceKey(assignment.entityRef, index + 1),
          ),
          evidenceRole: "supporting" as const,
          evidenceOrder: index + 1,
        })),
      ]);
      await transaction
        .update(entityKindAssignments)
        .set({ publicationState: "published" })
        .where(eq(entityKindAssignments.id, assignmentId));
      publicationEvents.push(validatedPublication({
        bookId: input.bookId,
        claimKind: "entity_kind",
        claimId: assignmentId,
        ingestionRunId: input.runId,
      }));
    }

    for (const alias of input.output.aliases) {
      const entityId = refToEntityId.get(alias.entityRef);
      if (!entityId) throw new Error("INGEST_ALIAS_MAPPING_MISSING");
      const slug = `${slugify(alias.name)}-${sha256(`${entityId}:${alias.name}`).slice(0, 8)}`;
      const aliasId = claimId(alias.candidateId);
      await transaction
        .insert(entityNames)
        .values({
          id: aliasId,
          bookId: input.bookId,
          entityId,
          evidenceSpanId: evidenceSpanId(alias.candidateId),
          sourceDocumentId: input.documentId,
          originChapter: input.chapter,
          visibleFromChapter: input.chapter,
          displayName: alias.name,
          normalizedName: normalizeName(alias.name),
          slug: `${slug}-${aliasId.slice(0, 8)}`,
          // Same descriptor guard as the entity path above — covers model aliases
          // and identity-resolution synthetic aliases ("the original Klein"),
          // which previously bypassed the downgrade entirely.
          nameKind:
            !identityObjectNamingEnabled(input.config) && (isDescriptorDesignation(alias.name) ||
            isCollectiveDescriptor(alias.name))
              ? "provisional"
              : alias.nameKind,
          confidence: 1,
          publicationState: "published",
          extractionRunId: input.runId,
        });
      publicationEvents.push(validatedPublication({
        bookId: input.bookId,
        claimKind: "entity_name",
        claimId: aliasId,
        ingestionRunId: input.runId,
      }));
    }

    for (const [sequence, observation] of publishableOutput.observations.entries()) {
      const entityId = refToEntityId.get(observation.entityRef);
      if (!entityId) throw new Error("INGEST_OBSERVATION_MAPPING_MISSING");
      const observationClaimId = claimId(observation.candidateId);
      await transaction.insert(observations).values({
        id: observationClaimId,
        bookId: input.bookId,
        entityId,
        evidenceSpanId: evidenceSpanId(observation.candidateId),
        sourceDocumentId: input.documentId,
        originChapter: input.chapter,
        visibleFromChapter: input.chapter,
        sequenceInChapter: sequence,
        readerText: observation.readerText,
        importance: observation.importance,
        epistemicStatus: observation.epistemicStatus,
        confidence: observation.confidence,
        sourceLocator: { blockId: observation.blockId },
        evidenceText: observation.evidenceQuote,
        publicationState: "published",
        extractionRunId: input.runId,
      });
      publicationEvents.push(validatedPublication({
        bookId: input.bookId,
        claimKind: "observation",
        claimId: observationClaimId,
        ingestionRunId: input.runId,
      }));
    }

    for (const [sequence, relationship] of publishableOutput.relationships.entries()) {
      const subjectEntityId = refToEntityId.get(relationship.subjectRef);
      const objectEntityId = refToEntityId.get(relationship.objectRef);
      if (!subjectEntityId || !objectEntityId) {
        throw new Error("INGEST_RELATIONSHIP_MAPPING_MISSING");
      }
      const relationshipClaimId = claimId(relationship.candidateId);
      await transaction.insert(relationshipObservations).values({
        id: relationshipClaimId,
        bookId: input.bookId,
        subjectEntityId,
        objectEntityId,
        evidenceSpanId: evidenceSpanId(relationship.candidateId),
        sourceDocumentId: input.documentId,
        originChapter: input.chapter,
        visibleFromChapter: input.chapter,
        sequenceInChapter: sequence,
        predicate: relationship.predicate,
        readerText: relationship.readerText,
        importance: relationship.importance,
        epistemicStatus: relationship.epistemicStatus,
        confidence: relationship.confidence,
        sourceLocator: { blockId: relationship.blockId },
        evidenceText: relationship.evidenceQuote,
        publicationState: "published",
        extractionRunId: input.runId,
      });
      publicationEvents.push(validatedPublication({
        bookId: input.bookId,
        claimKind: "relationship",
        claimId: relationshipClaimId,
        ingestionRunId: input.runId,
      }));
    }

    for (const [sequence, detail] of publishableOutput.details.entries()) {
      const subjectEntityId = refToEntityId.get(detail.subjectRef);
      const relatedEntityId = detail.relatedRef
        ? refToEntityId.get(detail.relatedRef)
        : null;
      if (!subjectEntityId || (detail.relatedRef && !relatedEntityId)) {
        throw new Error("INGEST_DETAIL_MAPPING_MISSING");
      }
      const detailClaimId = claimId(detail.candidateId);
      await transaction.insert(structuredObservations).values({
        id: detailClaimId,
        bookId: input.bookId,
        subjectEntityId,
        relatedEntityId,
        evidenceSpanId: evidenceSpanId(detail.candidateId),
        sourceDocumentId: input.documentId,
        originChapter: input.chapter,
        visibleFromChapter: input.chapter,
        sequenceInChapter: sequence,
        detailKind: detail.detailKind,
        position: detail.position,
        readerText: detail.readerText,
        amount: detail.amount,
        unit: detail.unit,
        importance: detail.importance,
        epistemicStatus: detail.epistemicStatus,
        confidence: detail.confidence,
        sourceLocator: { blockId: detail.blockId },
        evidenceText: detail.evidenceQuote,
        publicationState: "published",
        extractionRunId: input.runId,
      });
      publicationEvents.push(validatedPublication({
        bookId: input.bookId,
        claimKind: "structured_detail",
        claimId: detailClaimId,
        ingestionRunId: input.runId,
      }));
    }

    // Claim-grounding audit trail: a revised or confidence-clamped claim gets
    // a second publish adjudication carrying the gate's reason code. The
    // latest action stays "publish", so claim activeness is unchanged; the
    // rows exist for the audit/repair passes.
    for (const audit of input.claimGroundingAudits) {
      // A grounding audit for a claim skipped as a byte-identical duplicate
      // has no published claim row to adjudicate. Scoped to the actually
      // skipped candidates so any OTHER unknown candidateId still fails the
      // publication with INGEST_CLAIM_ID_MISSING exactly as before; under
      // PUBLISH_DUPLICATE_SKIP "0" nothing is skipped and this never fires.
      if (skippedDuplicateCandidateIds.has(audit.candidateId)) continue;
      publicationEvents.push(
        publicationEvent({
          bookId: input.bookId,
          claimKind: audit.claimKind,
          claimId: claimId(audit.candidateId),
          action: "publish",
          reasonCode: audit.reasonCode,
          ingestionRunId: input.runId,
        }),
      );
    }

    if (searchable.length > 0) {
      await transaction
        .insert(searchDocuments)
        .values(searchable.map((item) => item.row));
      await transaction.insert(artifactDependencies).values(
        searchable.map((item) => {
          const span = resolvedEvidence.spansByCandidate.get(
            item.candidateId,
          );
          if (!span) throw new Error("INGEST_EVIDENCE_MAPPING_MISSING");
          return {
            bookId: input.bookId,
            derivedKind: "search_document",
            derivedId: item.row.id,
            inputKind: item.row.sourceClaimKind,
            inputId: item.row.sourceClaimId,
            inputVisibleFromChapter: input.chapter,
            inputHash: item.row.contentHash,
          };
        }),
      );
    }
    if (publicationEvents.length > 0) {
      publicationEvents.push(...imagePublication.adjudications);
      await transaction.insert(claimAdjudications).values(publicationEvents);
    } else if (imagePublication.adjudications.length > 0) {
      await transaction
        .insert(claimAdjudications)
        .values(imagePublication.adjudications);
    }
    if (imagePublication.dependencies.length > 0) {
      await transaction
        .insert(artifactDependencies)
        .values(imagePublication.dependencies);
    }
    const publicationAdvance = await transaction
      .update(books)
      .set({
        publishedThroughChapter: input.chapter,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(books.id, input.bookId),
          eq(books.publishedThroughChapter, input.chapter - 1),
        ),
      )
      .returning({ id: books.id });
    if (publicationAdvance.length !== 1) {
      throw new Error("INGEST_PUBLICATION_BOUNDARY_RACE");
    }
    await transaction
      .update(ingestionRuns)
      .set({
        state: "succeeded",
        // Hash what actually published: with PUBLISH_DUPLICATE_SKIP active the
        // skipped duplicates are not part of the chapter's published output;
        // with the flag at "0" this is byte-identical to hashing input.output.
        outputHash: sha256(JSON.stringify(publishableOutput)),
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, input.runId));
    });
    auditRecord("publication_committed", { runId: input.runId, chapter: input.chapter });
  } catch (error) {
    auditRecord("publication_failed", { runId: input.runId });
    throw new Error(
      `INGEST_PUBLICATION_TRANSACTION_FAILED:${safeFailureCode(error)}`,
      { cause: error },
    );
  }
}

export async function ingestChapterRange(
  config: IngestionConfig,
  options: RangeOptions,
) {
  const { db, connection } = createDatabase(config.DATABASE_URL);
  try {
    const [book] = await db
      .select({
        id: books.id,
        publishedThroughChapter: books.publishedThroughChapter,
        parsedThroughChapter: books.parsedThroughChapter,
      })
      .from(books)
      .where(eq(books.slug, config.BOOK_SLUG))
      .limit(1);
    if (!book) throw new Error("INGEST_BOOK_NOT_CONFIGURED");

    const from = options.from ?? book.publishedThroughChapter + 1;
    const to = Math.min(options.to, book.parsedThroughChapter);
    if (to < from) {
      return {
        status: "up_to_date" as const,
        publishedThroughChapter: book.publishedThroughChapter,
      };
    }
    if (from !== book.publishedThroughChapter + 1) {
      throw new Error("INGEST_RANGE_MUST_CONTINUE_PUBLISHED_BOUNDARY");
    }

    const versions = await ensureProvenanceVersions(db, config);
    let chaptersPublished = 0;
    let candidatesAccepted = 0;

    for (let chapter = from; chapter <= to; chapter += 1) {
      const [document] = await db
        .select({
          id: documents.id,
          contentHash: documents.contentHash,
        })
        .from(documents)
        .where(
          and(
            eq(documents.bookId, book.id),
            eq(documents.kind, "chapter"),
            eq(documents.canonicalChapter, chapter),
            eq(documents.parseState, "parsed"),
          ),
        )
        .limit(1);
      if (!document) {
        throw new Error("INGEST_CANONICAL_DOCUMENT_UNAVAILABLE");
      }
      const persistedBlocks = await db
        .select({
          databaseId: sourceBlocks.id,
          id: sourceBlocks.blockId,
          order: sourceBlocks.order,
          kind: sourceBlocks.kind,
          text: sourceBlocks.exactText,
          startCodePoint: sourceBlocks.startCodePoint,
          endCodePoint: sourceBlocks.endCodePoint,
          textHash: sourceBlocks.textHash,
        })
        .from(sourceBlocks)
        .where(eq(sourceBlocks.documentId, document.id))
        .orderBy(asc(sourceBlocks.order));
      if (persistedBlocks.length === 0) {
        throw new Error("INGEST_SOURCE_BLOCKS_UNAVAILABLE");
      }

      await db
        .update(ingestionRuns)
        .set({
          state: "failed",
          diagnosticCode: "INGEST_PREVIOUS_RUN_INTERRUPTED",
          finishedAt: new Date(),
        })
        .where(
          and(
            eq(ingestionRuns.bookId, book.id),
            eq(ingestionRuns.chapter, chapter),
            eq(ingestionRuns.state, "running"),
          ),
        );

      const [run] = await db
        .insert(ingestionRuns)
        .values({
          bookId: book.id,
          documentId: document.id,
          chapter,
          stage: "extract",
          state: "running",
          modelVersionId: versions.modelVersionId,
          promptVersionId: versions.promptVersionId,
          inputHash: document.contentHash,
          startedAt: new Date(),
        })
        .returning({ id: ingestionRuns.id });
      if (!run) throw new Error("INGEST_RUN_CREATE_FAILED");

      await auditScope({ context: { book: config.BOOK_SLUG, bookId: book.id, documentId: document.id,
        chapter, ingestionRunId: run.id } }, () => auditOperation("ingest_chapter", {
          configuration: auditConfiguration(config), source: persistedBlocks, document, versions,
        }, async () => {
      try {
        const historian = await Historian.create(
          db,
          config,
          chapter,
          run.id,
          book.id,
          document.id,
        );
        const extracted = await modelUsageLedger.scopeChapter(
          chapter,
          () =>
            extractChapter({
              config,
              historian,
              chapter,
              blocks: persistedBlocks,
            }),
        );
        auditRecord("extraction_output", extracted);
        await persistChapterCoverage({
          db,
          runId: run.id,
          bookId: book.id,
          documentId: document.id,
          chapter,
          blocks: persistedBlocks,
          coverage: extracted.coverage,
        });
        await db
          .update(ingestionRuns)
          .set({
            candidateCount: extracted.candidateCount,
            acceptedCount: extracted.acceptedCount,
          })
          .where(eq(ingestionRuns.id, run.id));
        // The component owner already reviewed these claims with source tools.
        // Only the explicit rollback arm runs the legacy second judgment.
        // Do not load its prior names or read its cached verdicts by default.
        const grounded =
          claimGroundingGateEnabled(config)
            ? await modelUsageLedger.scopeChapter(chapter, async () =>
                applyClaimGroundingGate({
                  config,
                  chapter,
                  output: extracted.output,
                  priorNamesByRef: await loadPriorAttestedNamesByRef({
                    db,
                    historian,
                    bookId: book.id,
                    chapter,
                    output: extracted.output,
                  }),
                }),
              )
            : {
                output: extracted.output,
                audits: [] as ClaimGroundingAudit[],
              };
        auditRecord("grounding_output", grounded);
        const revisionReview = await modelUsageLedger.scopeChapter(chapter, () =>
          reviewClaimRevisions({
            config, historian, chapter, blocks: persistedBlocks,
            originalOutput: extracted.output, output: grounded.output,
            registry: extracted.componentRegistry,
          }),
        );
        if (revisionReview) {
          // Persist both wordings and complete tool judgments before rejecting
          // a repair. Do not publish a rejected revision, fall back to the
          // rejected original, or delete a genuine claim to advance the cursor.
          await persistChapterCoverage({
            db, runId: run.id, bookId: book.id, documentId: document.id,
            chapter, blocks: persistedBlocks,
            coverage: { chapter, workItems: [revisionReview.workItem], mentions: [] },
          });
          if (revisionReview.rejectedCandidateIds.length > 0) {
            throw new Error("CLAIM_GROUNDING_REVISION_REVIEW_REQUIRED", {
              cause: { chapter, candidateIds: revisionReview.rejectedCandidateIds },
            });
          }
        }
        await modelUsageLedger.scopeChapter(chapter, () =>
          publishChapter({
            db,
            config,
            bookId: book.id,
            documentId: document.id,
            chapter,
            runId: run.id,
            modelVersionId: versions.modelVersionId,
            embeddingModelVersionId: versions.embeddingModelVersionId,
            documentContentHash: document.contentHash,
            blocks: persistedBlocks,
            output: grounded.output,
            kindAssignments: extracted.kindAssignments,
            mentionBindings: extracted.mentionBindings,
            reviewedIdentityContext: extracted.reviewedIdentityContext,
            claimGroundingAudits: grounded.audits,
            historian,
          }),
        );
        chaptersPublished += 1;
        candidatesAccepted += extracted.acceptedCount;
      } catch (error) {
        const diagnosticCode = `INGEST_CHAPTER_FAILED:${safeFailureCode(error)}`;
        await db
          .update(ingestionRuns)
          .set({
            state: "failed",
            diagnosticCode,
            finishedAt: new Date(),
          })
          .where(eq(ingestionRuns.id, run.id));
        throw new Error(diagnosticCode, { cause: error });
      }
      }));
    }

    return {
      status: "published" as const,
      from,
      to,
      chaptersPublished,
      candidatesAccepted,
    };
  } finally {
    await connection.end();
  }
}

export async function publishImportedImages(
  config: IngestionConfig,
  requestedThrough?: number,
) {
  const { db, connection } = createDatabase(config.DATABASE_URL);
  try {
    const [book] = await db
      .select({
        id: books.id,
        parsedThroughChapter: books.parsedThroughChapter,
      })
      .from(books)
      .where(eq(books.slug, config.BOOK_SLUG))
      .limit(1);
    if (!book) throw new Error("INGEST_BOOK_NOT_CONFIGURED");
    const through = Math.min(
      requestedThrough ?? book.parsedThroughChapter,
      book.parsedThroughChapter,
    );
    let chaptersProcessed = 0;
    let imagesPublished = 0;

    for (let chapter = 1; chapter <= through; chapter += 1) {
      const [document] = await db
        .select({ id: documents.id })
        .from(documents)
        .where(
          and(
            eq(documents.bookId, book.id),
            eq(documents.canonicalChapter, chapter),
            eq(documents.kind, "chapter"),
          ),
        )
        .limit(1);
      if (!document) continue;
      const [imagePlacement] = await db
        .select({ id: assetPlacements.id })
        .from(assetPlacements)
        .where(eq(assetPlacements.documentId, document.id))
        .limit(1);
      if (!imagePlacement) continue;

      const [run] = await db
        .insert(ingestionRuns)
        .values({
          bookId: book.id,
          documentId: document.id,
          chapter,
          stage: "image",
          state: "running",
          startedAt: new Date(),
        })
        .returning({ id: ingestionRuns.id });
      if (!run) throw new Error("INGEST_RUN_CREATE_FAILED");
      try {
        const publication = await publishChapterImages({
          db,
          bookId: book.id,
          documentId: document.id,
          chapter,
          runId: run.id,
        });
        await db.transaction(async (transaction) => {
          if (publication.annotations.length > 0) {
            await transaction
              .insert(assetAnnotations)
              .values(publication.annotations);
          }
          if (publication.dependencies.length > 0) {
            await transaction
              .insert(artifactDependencies)
              .values(publication.dependencies);
          }
          if (publication.adjudications.length > 0) {
            await transaction
              .insert(claimAdjudications)
              .values(publication.adjudications);
          }
          await transaction
            .update(ingestionRuns)
            .set({
              state: "succeeded",
              candidateCount: publication.annotations.length,
              acceptedCount: publication.annotations.length,
              outputHash: sha256(
                JSON.stringify(
                  publication.annotations.map((annotation) => annotation.id),
                ),
              ),
              finishedAt: new Date(),
            })
            .where(eq(ingestionRuns.id, run.id));
        });
        chaptersProcessed += 1;
        imagesPublished += publication.annotations.length;
      } catch (error) {
        const diagnosticCode = `INGEST_IMAGE_BACKFILL_FAILED:${safeFailureCode(error)}`;
        await db
          .update(ingestionRuns)
          .set({
            state: "failed",
            diagnosticCode,
            finishedAt: new Date(),
          })
          .where(eq(ingestionRuns.id, run.id));
        throw new Error(diagnosticCode);
      }
    }

    return {
      status: "published" as const,
      through,
      chaptersProcessed,
      imagesPublished,
    };
  } finally {
    await connection.end();
  }
}
