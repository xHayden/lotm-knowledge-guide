import { randomUUID } from "node:crypto";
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
  searchDocuments,
  selectReaderDesignation,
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
import { sha256 } from "../lib/hash";
import { spoilerNeutralSeriesPrimer } from "../prompts/series-primer";
import {
  applyClaimGroundingGate,
  claimGroundingModuleFingerprint,
  type ClaimGroundingAudit,
} from "./claim-grounding";
import type { ExtractionOutput } from "./contracts";
import { locateExactEvidenceSpan } from "./evidence";
import {
  extractChapter,
  extractionGenerationContract,
  extractionProtocol,
  extractionTargetCharacters,
  getExtractionPipelineFingerprint,
} from "./extract";
import type { ChapterCoverageManifest } from "./coverage";
import { Historian } from "./historian";
import type { ReviewedEntityKindAssignment } from "./identity-review-kind";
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
    claimGroundingGate: config.CLAIM_GROUNDING_GATE !== "0",
    claimGroundingFingerprint: await claimGroundingModuleFingerprint(),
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

  const embeddings: number[][] = [];
  const embeddingInputs = units.map(
    (unit) => `${unit.title}\n\n${unit.body}`,
  );
  // Ollama accepts an array of inputs. Batching avoids paying model
  // scheduling and HTTP overhead once per claim while keeping individual
  // search documents independently addressable in pgvector.
  for (let offset = 0; offset < embeddingInputs.length; offset += 32) {
    embeddings.push(
      ...(await embedTexts(
        input.config,
        embeddingInputs.slice(offset, offset + 32),
        { operation: "search_index_embedding" },
      )),
    );
  }
  return units.map((unit, index) => ({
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
      embedding: embeddings[index] as number[],
      publicationState: "published" as const,
    },
  }));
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

async function publishChapter(input: {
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
  claimGroundingAudits: readonly ClaimGroundingAudit[];
  historian: Historian;
}) {
  const refToEntityId = new Map<string, string>();
  const namesByEntity = new Map<string, string>();

  const priorRefs = new Set<string>();
  for (const item of [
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

  type PriorNameRow = {
    id: string;
    entityId: string;
    text: string;
    chapter: number;
    nameKind: string;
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
  interface PublicationDesignationCandidate {
    id: string;
    candidateId: string | null;
    text: string;
    chapter: number;
    nameKind: string;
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
      ...input.output.entities,
      ...input.output.aliases,
      ...input.output.observations,
      ...input.output.relationships,
      ...input.output.details,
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
      output: input.output,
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
    output: input.output,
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
          isDescriptorDesignation(entity.preferredName) ||
          isCollectiveDescriptor(entity.preferredName)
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
            isDescriptorDesignation(alias.name) ||
            isCollectiveDescriptor(alias.name)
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

    for (const [sequence, observation] of input.output.observations.entries()) {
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

    for (const [sequence, relationship] of input.output.relationships.entries()) {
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

    for (const [sequence, detail] of input.output.details.entries()) {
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
        outputHash: sha256(JSON.stringify(input.output)),
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, input.runId));
    });
  } catch (error) {
    throw new Error(
      `INGEST_PUBLICATION_TRANSACTION_FAILED:${safeFailureCode(error)}`,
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
        // Claim-grounding gate: between extraction and publication, so it sees
        // exactly the publishable claim population (post-dedup, post-review)
        // while every extraction/review cache stays byte-for-byte valid.
        // Prior names arrive through the historian's receipts at the
        // spoiler-safe N-1 boundary.
        const grounded =
          config.CLAIM_GROUNDING_GATE !== "0"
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
        throw new Error(diagnosticCode);
      }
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
