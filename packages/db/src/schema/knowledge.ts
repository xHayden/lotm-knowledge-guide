import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  entityKind,
  epistemicStatus,
  importance,
  ingestionStage,
  publicationState,
  runState,
  structuredDetailKind,
} from "./enums";
import { createdAt } from "./helpers";
import { knowledgeSchema } from "./namespaces";
import { books, documents, sourceBlocks } from "./source";
import {
  claimActionValues,
  claimKindValues,
  coverageProtocolValues,
  coverageWorkStateValues,
  entityResolutionDecisionValues,
  entityResolutionReasonValues,
  resolutionDesignationKindValues,
  mentionDetectorValues,
  mentionDispositionValues,
  modelRoleValues,
  promptRoleValues,
  type ClaimAction,
  type ClaimKind,
  type CoverageProtocol,
  type CoverageWorkState,
  type EntityResolutionDecision,
  type EntityResolutionReason,
  type ResolutionDesignationKind,
  type MentionDetector,
  type MentionDisposition,
  type ModelRole,
  type PromptRole,
} from "../domain";

const sqlStringList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value.replaceAll("'", "''")}'`).join(", "));


const confidence = () => real("confidence").default(1).notNull();

const provenanceColumns = () => ({
  sourceDocumentId: uuid("source_document_id")
    .notNull()
    .references(() => documents.id),
  originChapter: integer("origin_chapter").notNull(),
  visibleFromChapter: integer("visible_from_chapter").notNull(),
});

const provenanceChecks = (table: {
  originChapter: AnyPgColumn;
  visibleFromChapter: AnyPgColumn;
}) => [
  check(
    "visible_from_not_before_origin",
    sql`${table.visibleFromChapter} >= ${table.originChapter}`,
  ),
  check("origin_chapter_positive", sql`${table.originChapter} > 0`),
  check(
    "visible_from_chapter_positive",
    sql`${table.visibleFromChapter} > 0`,
  ),
];

export const modelVersions = knowledgeSchema.table(
  "model_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    role: text("role").$type<ModelRole>().notNull(),
    provider: text("provider").default("ollama").notNull(),
    modelTag: text("model_tag").notNull(),
    modelDigest: text("model_digest"),
    dimensions: integer("dimensions"),
    configurationHash: text("configuration_hash").default("legacy").notNull(),
    configuration: jsonb("configuration")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("model_versions_identity_idx").on(
      table.role,
      table.provider,
      table.modelTag,
      sql`coalesce(${table.modelDigest}, '')`,
      table.configurationHash,
    ),
    check(
      "model_versions_role_known",
      sql`${table.role} in (${sqlStringList(modelRoleValues)})`,
    ),
    check(
      "model_versions_dimensions_positive",
      sql`${table.dimensions} is null or ${table.dimensions} > 0`,
    ),
  ],
);

export const promptVersions = knowledgeSchema.table(
  "prompt_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    role: text("role").$type<PromptRole>().notNull(),
    version: text("version").notNull(),
    contentHash: text("content_hash").notNull(),
    template: text("template").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("prompt_versions_role_version_idx").on(
      table.role,
      table.version,
    ),
    check(
      "prompt_versions_role_known",
      sql`${table.role} in (${sqlStringList(promptRoleValues)})`,
    ),
  ],
);

export const ingestionRuns = knowledgeSchema.table(
  "ingestion_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").references(() => documents.id, {
      onDelete: "set null",
    }),
    chapter: integer("chapter"),
    stage: ingestionStage("stage").notNull(),
    state: runState("state").default("pending").notNull(),
    modelVersionId: uuid("model_version_id").references(() => modelVersions.id),
    promptVersionId: uuid("prompt_version_id").references(
      () => promptVersions.id,
    ),
    inputHash: text("input_hash"),
    outputHash: text("output_hash"),
    diagnosticCode: text("diagnostic_code"),
    candidateCount: integer("candidate_count").default(0).notNull(),
    acceptedCount: integer("accepted_count").default(0).notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    index("ingestion_runs_chapter_stage_idx").on(
      table.bookId,
      table.chapter,
      table.stage,
    ),
    check(
      "ingestion_runs_chapter_positive",
      sql`${table.chapter} is null or ${table.chapter} > 0`,
    ),
    check(
      "ingestion_runs_candidate_count_nonnegative",
      sql`${table.candidateCount} >= 0`,
    ),
    check(
      "ingestion_runs_accepted_count_valid",
      sql`${table.acceptedCount} >= 0 and ${table.acceptedCount} <= ${table.candidateCount}`,
    ),
  ],
);

export const extractionWorkItems = knowledgeSchema.table(
  "extraction_work_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ingestionRunId: uuid("ingestion_run_id")
      .notNull()
      .references(() => ingestionRuns.id, { onDelete: "cascade" }),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    sourceDocumentId: uuid("source_document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    chapter: integer("chapter").notNull(),
    windowIndex: integer("window_index").notNull(),
    protocol: text("protocol").$type<CoverageProtocol>().notNull(),
    targetBlockIds: text("target_block_ids")
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    contextBlockIds: text("context_block_ids")
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    inputHash: text("input_hash").notNull(),
    outputHash: text("output_hash"),
    state: text("state")
      .$type<CoverageWorkState>()
      .default("running")
      .notNull(),
    cacheHit: boolean("cache_hit").default(false).notNull(),
    candidateCount: integer("candidate_count").default(0).notNull(),
    acceptedCount: integer("accepted_count").default(0).notNull(),
    diagnosticCode: text("diagnostic_code"),
    auditPayload: jsonb("audit_payload").$type<Record<string, unknown>>(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("extraction_work_items_identity_idx").on(
      table.ingestionRunId,
      table.windowIndex,
      table.protocol,
    ),
    index("extraction_work_items_chapter_idx").on(
      table.bookId,
      table.chapter,
      table.windowIndex,
    ),
    check(
      "extraction_work_items_chapter_positive",
      sql`${table.chapter} > 0`,
    ),
    check(
      "extraction_work_items_window_nonnegative",
      sql`${table.windowIndex} >= 0`,
    ),
    check(
      "extraction_work_items_protocol_known",
      sql`${table.protocol} in (${sqlStringList(coverageProtocolValues)})`,
    ),
    check(
      "extraction_work_items_state_known",
      sql`${table.state} in (${sqlStringList(coverageWorkStateValues)})`,
    ),
    check(
      "extraction_work_items_counts_valid",
      sql`${table.candidateCount} >= 0 and ${table.acceptedCount} >= 0 and ${table.acceptedCount} <= ${table.candidateCount}`,
    ),
    check(
      "extraction_work_items_input_hash_nonempty",
      sql`length(trim(${table.inputHash})) > 0`,
    ),
  ],
);

export const mentionCoverageItems = knowledgeSchema.table(
  "mention_coverage_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ingestionRunId: uuid("ingestion_run_id")
      .notNull()
      .references(() => ingestionRuns.id, { onDelete: "cascade" }),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    sourceDocumentId: uuid("source_document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    sourceBlockId: uuid("source_block_id")
      .notNull()
      .references(() => sourceBlocks.id, { onDelete: "cascade" }),
    chapter: integer("chapter").notNull(),
    startCodePoint: integer("start_code_point").notNull(),
    endCodePoint: integer("end_code_point").notNull(),
    exactText: text("exact_text").notNull(),
    exactTextHash: text("exact_text_hash").notNull(),
    normalizedText: text("normalized_text").notNull(),
    detector: text("detector").$type<MentionDetector>().notNull(),
    disposition: text("disposition")
      .$type<MentionDisposition>()
      .notNull(),
    reasonCode: text("reason_code").notNull(),
    candidateIds: text("candidate_ids")
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("mention_coverage_items_identity_idx").on(
      table.ingestionRunId,
      table.sourceBlockId,
      table.startCodePoint,
      table.endCodePoint,
      table.detector,
    ),
    index("mention_coverage_items_chapter_disposition_idx").on(
      table.bookId,
      table.chapter,
      table.disposition,
    ),
    check(
      "mention_coverage_items_chapter_positive",
      sql`${table.chapter} > 0`,
    ),
    check(
      "mention_coverage_items_offsets_valid",
      sql`${table.startCodePoint} >= 0 and ${table.endCodePoint} > ${table.startCodePoint}`,
    ),
    check(
      "mention_coverage_items_detector_known",
      sql`${table.detector} in (${sqlStringList(mentionDetectorValues)})`,
    ),
    check(
      "mention_coverage_items_disposition_known",
      sql`${table.disposition} in (${sqlStringList(mentionDispositionValues)})`,
    ),
    check(
      "mention_coverage_items_text_nonempty",
      sql`length(trim(${table.exactText})) > 0 and length(trim(${table.normalizedText})) > 0`,
    ),
    check(
      "mention_coverage_items_reason_nonempty",
      sql`length(trim(${table.reasonCode})) > 0`,
    ),
  ],
);

export const historianToolInvocations = knowledgeSchema.table(
  "historian_tool_invocations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ingestionRunId: uuid("ingestion_run_id")
      .notNull()
      .references(() => ingestionRuns.id, { onDelete: "cascade" }),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    boundaryChapter: integer("boundary_chapter").notNull(),
    toolName: text("tool_name").notNull(),
    origin: text("origin").default("orchestrator").notNull(),
    // Private ingestion audit data. Reader code never receives this table,
    // but operators must be able to inspect what the model actually asked and
    // what chapter-safe corpus data the tool returned.
    arguments: jsonb("arguments")
      .$type<unknown>()
      .default({})
      .notNull(),
    result: jsonb("result").$type<unknown>().default({}).notNull(),
    argumentsHash: text("arguments_hash").notNull(),
    resultHash: text("result_hash").notNull(),
    resultCount: integer("result_count").default(0).notNull(),
    cacheHit: boolean("cache_hit").default(false).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index("historian_tool_invocations_run_idx").on(
      table.ingestionRunId,
      table.createdAt,
    ),
    check(
      "historian_tool_boundary_nonnegative",
      sql`${table.boundaryChapter} >= 0`,
    ),
    check(
      "historian_tool_result_count_nonnegative",
      sql`${table.resultCount} >= 0`,
    ),
    check(
      "historian_tool_origin_known",
      sql`${table.origin} in ('model', 'orchestrator')`,
    ),
  ],
);

export const entityResolutionDecisions = knowledgeSchema.table(
  "entity_resolution_decisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ingestionRunId: uuid("ingestion_run_id")
      .notNull()
      .references(() => ingestionRuns.id, { onDelete: "cascade" }),
    candidateToolInvocationId: uuid("candidate_tool_invocation_id")
      .notNull()
      .references(() => historianToolInvocations.id, {
        onDelete: "cascade",
      }),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    sourceDocumentId: uuid("source_document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    boundaryChapter: integer("boundary_chapter").notNull(),
    currentChapter: integer("current_chapter").notNull(),
    blockId: text("block_id").notNull(),
    referentCandidateId: text("referent_candidate_id").notNull(),
    proposedName: text("proposed_name").notNull(),
    proposedKind: text("proposed_kind").notNull(),
    evidenceQuote: text("evidence_quote").notNull(),
    evidenceTextHash: text("evidence_text_hash").notNull(),
    candidateSet: jsonb("candidate_set")
      .$type<unknown[]>()
      .default([])
      .notNull(),
    candidateSetHash: text("candidate_set_hash").notNull(),
    candidateCount: integer("candidate_count").default(0).notNull(),
    decision: text("decision")
      .$type<EntityResolutionDecision>()
      .notNull(),
    designationKind: text("designation_kind")
      .$type<ResolutionDesignationKind>(),
    reasonCode: text("reason_code")
      .$type<EntityResolutionReason>()
      .notNull(),
    selectedCandidateHandle: text("selected_candidate_handle"),
    selectedRef: text("selected_ref"),
    selectedEntityId: uuid("selected_entity_id").references(
      () => entities.id,
      { onDelete: "set null" },
    ),
    resolverCacheHit: boolean("resolver_cache_hit")
      .default(false)
      .notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("entity_resolution_decisions_referent_idx").on(
      table.ingestionRunId,
      table.referentCandidateId,
    ),
    index("entity_resolution_decisions_chapter_idx").on(
      table.bookId,
      table.currentChapter,
      table.createdAt,
    ),
    index("entity_resolution_decisions_tool_idx").on(
      table.candidateToolInvocationId,
    ),
    check(
      "entity_resolution_decisions_boundary_valid",
      sql`${table.boundaryChapter} >= 0 and ${table.currentChapter} = ${table.boundaryChapter} + 1`,
    ),
    check(
      "entity_resolution_decisions_decision_known",
      sql`${table.decision} in (${sqlStringList(entityResolutionDecisionValues)})`,
    ),
    check(
      "entity_resolution_decisions_reason_known",
      sql`${table.reasonCode} in (${sqlStringList(entityResolutionReasonValues)})`,
    ),
    check(
      "entity_resolution_decisions_designation_valid",
      sql`(${table.decision} = 'existing' and ${table.designationKind} in (${sqlStringList(resolutionDesignationKindValues)}))
        or (${table.decision} <> 'existing' and ${table.designationKind} is null)`,
    ),
    check(
      "entity_resolution_decisions_selection_valid",
      sql`(${table.decision} = 'existing' and ${table.selectedCandidateHandle} is not null and ${table.selectedRef} is not null)
        or (${table.decision} <> 'existing' and ${table.selectedCandidateHandle} is null)`,
    ),
    check(
      "entity_resolution_decisions_candidate_count_valid",
      sql`${table.candidateCount} >= 0 and jsonb_typeof(${table.candidateSet}) = 'array' and jsonb_array_length(${table.candidateSet}) = ${table.candidateCount}`,
    ),
    check(
      "entity_resolution_decisions_text_nonempty",
      sql`length(trim(${table.blockId})) > 0
        and length(trim(${table.referentCandidateId})) > 0
        and length(trim(${table.proposedName})) > 0
        and length(trim(${table.proposedKind})) > 0
        and length(${table.evidenceQuote}) > 0`,
    ),
  ],
);

export const historianResolutionReceipts = knowledgeSchema.table(
  "historian_resolution_receipts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ingestionRunId: uuid("ingestion_run_id")
      .notNull()
      .references(() => ingestionRuns.id, { onDelete: "cascade" }),
    toolInvocationId: uuid("tool_invocation_id")
      .notNull()
      .references(() => historianToolInvocations.id, { onDelete: "cascade" }),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    sourceDocumentId: uuid("source_document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    boundaryChapter: integer("boundary_chapter").notNull(),
    currentChapter: integer("current_chapter").notNull(),
    blockId: text("block_id").notNull(),
    mentionStartCodePoint: integer("mention_start_code_point").notNull(),
    mentionEndCodePoint: integer("mention_end_code_point").notNull(),
    mentionTextHash: text("mention_text_hash").notNull(),
    argumentsHash: text("arguments_hash").notNull(),
    resultHash: text("result_hash").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("historian_resolution_receipts_identity_idx").on(
      table.ingestionRunId,
      table.blockId,
      table.mentionStartCodePoint,
      table.mentionEndCodePoint,
      table.entityId,
    ),
    index("historian_resolution_receipts_run_idx").on(
      table.ingestionRunId,
      table.createdAt,
    ),
    check(
      "historian_resolution_receipts_boundary_valid",
      sql`${table.boundaryChapter} >= 0 and ${table.currentChapter} = ${table.boundaryChapter} + 1`,
    ),
    check(
      "historian_resolution_receipts_offsets_valid",
      sql`${table.mentionStartCodePoint} >= 0 and ${table.mentionEndCodePoint} > ${table.mentionStartCodePoint}`,
    ),
    check(
      "historian_resolution_receipts_block_nonempty",
      sql`length(trim(${table.blockId})) > 0`,
    ),
  ],
);

export const evidenceSpans = knowledgeSchema.table(
  "evidence_spans",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    sourceDocumentId: uuid("source_document_id")
      .notNull()
      .references(() => documents.id),
    sourceBlockId: uuid("source_block_id")
      .notNull()
      .references(() => sourceBlocks.id),
    originChapter: integer("origin_chapter").notNull(),
    startCodePoint: integer("start_code_point").notNull(),
    endCodePoint: integer("end_code_point").notNull(),
    exactTextHash: text("exact_text_hash").notNull(),
    sourceContentHash: text("source_content_hash").notNull(),
    extractionRunId: uuid("extraction_run_id")
      .notNull()
      .references(() => ingestionRuns.id),
    publicationState: publicationState("publication_state")
      .default("candidate")
      .notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("evidence_spans_identity_idx").on(
      table.sourceBlockId,
      table.startCodePoint,
      table.endCodePoint,
      table.exactTextHash,
      table.extractionRunId,
    ),
    index("evidence_spans_document_chapter_idx").on(
      table.sourceDocumentId,
      table.originChapter,
    ),
    check(
      "evidence_spans_offsets_valid",
      sql`${table.startCodePoint} >= 0 and ${table.endCodePoint} > ${table.startCodePoint}`,
    ),
    check("evidence_spans_origin_positive", sql`${table.originChapter} > 0`),
  ],
);

export const entities = knowledgeSchema.table(
  "entities",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    stableKey: uuid("stable_key").defaultRandom().notNull(),
    internalKindHint: entityKind("internal_kind_hint").default("unknown").notNull(),
    sourceDocumentId: uuid("source_document_id")
      .notNull()
      .references(() => documents.id),
    originChapter: integer("origin_chapter").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("entities_book_stable_key_idx").on(
      table.bookId,
      table.stableKey,
    ),
    check("entities_origin_positive", sql`${table.originChapter} > 0`),
  ],
);

type ReviewedIdentitySourceList = Array<{ sourceBlockId: string; sourceBlockDatabaseId: string; textHash: string }>;

/**
 * Complete-source lists shown to (or inspected by) the identity owner, stored
 * once per book and content-addressed. One chapter's occurrences share a
 * list, so occurrence rows reference it by hash instead of copying it. The
 * address is SHA-256 of the stored jsonb's canonical text, computed by
 * Postgres for the writer and the backfill alike. The list stays jsonb so a
 * read returns the same key and element order as the former per-row copy.
 */
export const reviewedIdentitySourceSets = knowledgeSchema.table(
  "reviewed_identity_source_sets",
  {
    bookId: uuid("book_id").notNull().references(() => books.id, { onDelete: "cascade" }),
    sourcesHash: text("sources_hash").notNull(),
    sources: jsonb("sources").$type<ReviewedIdentitySourceList>().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ name: "reviewed_identity_source_sets_pkey", columns: [table.bookId, table.sourcesHash] }),
    check("reviewed_identity_source_sets_hash_valid", sql`${table.sourcesHash} = encode(sha256(convert_to(${table.sources}::text, 'UTF8')), 'hex')`),
    check("reviewed_identity_source_sets_array", sql`jsonb_typeof(${table.sources}) = 'array'`),
  ],
);

/** Published source occurrences as interpreted by the final identity owner. */
export const reviewedIdentityOccurrences = knowledgeSchema.table(
  "reviewed_identity_occurrences",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id").notNull().references(() => books.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id").notNull().references(() => entities.id, { onDelete: "cascade" }),
    ingestionRunId: uuid("ingestion_run_id").notNull().references(() => ingestionRuns.id, { onDelete: "cascade" }),
    sourceDocumentId: uuid("source_document_id").notNull().references(() => documents.id),
    sourceBlockId: uuid("source_block_id").notNull().references(() => sourceBlocks.id),
    modelVersionId: uuid("model_version_id").notNull().references(() => modelVersions.id),
    visibleFromChapter: integer("visible_from_chapter").notNull(),
    sourceContentHash: text("source_content_hash").notNull(),
    sourceBlockTextHash: text("source_block_text_hash").notNull(),
    // Chapter review cache-context fingerprint; exact ordered wires live only
    // in the optional private model audit, not this operational ledger.
    reviewInputHash: text("review_input_hash").notNull(),
    referentHandle: text("referent_handle").notNull(),
    candidateId: text("candidate_id").notNull(),
    entityRef: text("entity_ref").notNull(),
    occurrenceText: text("occurrence_text").notNull(),
    exactText: text("exact_text").notNull(),
    exactTextHash: text("exact_text_hash").notNull(),
    startCodePoint: integer("start_code_point").notNull(),
    endCodePoint: integer("end_code_point").notNull(),
    designation: jsonb("designation").$type<{ text: string; kind: string } | null>(),
    reviewedMeaning: text("reviewed_meaning").notNull(),
    // Each source list is stored in exactly one form: this per-row copy
    // (legacy rows and IDENTITY_SOURCE_SETS=0), or the hash of a shared
    // reviewed_identity_source_sets row. Read both through
    // reviewedIdentityOccurrenceColumns(), never directly.
    shownCompleteCurrentSources: jsonb("shown_complete_current_sources")
      .$type<ReviewedIdentitySourceList>(),
    inspectedCompleteCurrentSources: jsonb("inspected_complete_current_sources")
      .$type<ReviewedIdentitySourceList>(),
    createdAt: createdAt(),
    shownSourcesHash: text("shown_sources_hash"),
    inspectedSourcesHash: text("inspected_sources_hash"),
  },
  (table) => [
    uniqueIndex("reviewed_identity_occurrences_run_referent_idx").on(table.ingestionRunId, table.referentHandle),
    foreignKey({ name: "reviewed_identity_occurrences_shown_sources_fk",
      columns: [table.bookId, table.shownSourcesHash],
      foreignColumns: [reviewedIdentitySourceSets.bookId, reviewedIdentitySourceSets.sourcesHash] }),
    foreignKey({ name: "reviewed_identity_occurrences_inspected_sources_fk",
      columns: [table.bookId, table.inspectedSourcesHash],
      foreignColumns: [reviewedIdentitySourceSets.bookId, reviewedIdentitySourceSets.sourcesHash] }),
    check("reviewed_identity_occurrences_sources_one_form", sql`(${table.shownCompleteCurrentSources} is null) <> (${table.shownSourcesHash} is null) and (${table.inspectedCompleteCurrentSources} is null) <> (${table.inspectedSourcesHash} is null)`),
    index("reviewed_identity_occurrences_entity_chapter_idx").on(table.bookId, table.entityId, table.visibleFromChapter.desc()),
    check("reviewed_identity_occurrences_chapter_positive", sql`${table.visibleFromChapter} > 0`),
    check("reviewed_identity_occurrences_offsets_valid", sql`${table.startCodePoint} >= 0 and ${table.endCodePoint} > ${table.startCodePoint}`),
    check("reviewed_identity_occurrences_text_nonempty", sql`length(${table.exactText}) > 0 and length(trim(${table.reviewedMeaning})) > 0`),
  ],
);

/** Historical explicit nonidentity judgments, not a merge veto or fact claim. */
export const reviewedIdentityDistinctions = knowledgeSchema.table(
  "reviewed_identity_distinctions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id").notNull().references(() => books.id, { onDelete: "cascade" }),
    ingestionRunId: uuid("ingestion_run_id").notNull().references(() => ingestionRuns.id, { onDelete: "cascade" }),
    originOccurrenceId: uuid("origin_occurrence_id").notNull().references(() => reviewedIdentityOccurrences.id, { onDelete: "cascade" }),
    subjectEntityId: uuid("subject_entity_id").notNull().references(() => entities.id, { onDelete: "cascade" }),
    candidateEntityId: uuid("candidate_entity_id").notNull().references(() => entities.id, { onDelete: "cascade" }),
    leftEntityId: uuid("left_entity_id").notNull().references(() => entities.id, { onDelete: "cascade" }),
    rightEntityId: uuid("right_entity_id").notNull().references(() => entities.id, { onDelete: "cascade" }),
    visibleFromChapter: integer("visible_from_chapter").notNull(),
    referentHandle: text("referent_handle").notNull(),
    candidateHandle: text("candidate_handle").notNull(),
    comparisonIndex: integer("comparison_index").notNull(),
    candidateBinding: jsonb("candidate_binding").$type<{
      candidateHandle: string;
      referentHandles: string[];
      priorTarget: { candidateSetId: string; candidateHandle: string } | null;
      /** Original model judgment context for a revised comparison row. */
      judgmentContext?: {
        currentMeaning: string;
        shownCompleteCurrentSources: ReadonlyArray<{
          sourceBlockId: string;
          sourceBlockDatabaseId: string;
          textHash: string;
        }>;
        inspectedCompleteCurrentSources: ReadonlyArray<{
          sourceBlockId: string;
          sourceBlockDatabaseId: string;
          textHash: string;
        }>;
      };
    }>().notNull(),
    priorCandidateProvenance: jsonb("prior_candidate_provenance").$type<{
      candidateSetId: string;
      candidateHandle: string;
      entityId: string;
      bookId: string;
      boundaryChapter: number;
    } | null>(),
    candidateMeaning: text("candidate_meaning").notNull(),
    rationale: text("rationale").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("reviewed_identity_distinctions_run_comparison_idx").on(table.ingestionRunId, table.referentHandle, table.comparisonIndex),
    index("reviewed_identity_distinctions_pair_chapter_idx").on(table.bookId, table.leftEntityId, table.rightEntityId, table.visibleFromChapter.desc()),
    check("reviewed_identity_distinctions_pair_valid", sql`${table.subjectEntityId} <> ${table.candidateEntityId} and ${table.leftEntityId} = least(${table.subjectEntityId}, ${table.candidateEntityId}) and ${table.rightEntityId} = greatest(${table.subjectEntityId}, ${table.candidateEntityId})`),
    check("reviewed_identity_distinctions_chapter_positive", sql`${table.visibleFromChapter} > 0 and ${table.comparisonIndex} >= 0`),
  ],
);

/**
 * The identity owner's explicit judgment that two published entities are one
 * (batched windows' duplicate-prior signal), recorded while it decided one
 * current occurrence. The counterpart of a distinction, not a fact claim: the
 * reader identity index unions the pair from `visibleFromChapter` on, for
 * runs that succeeded. Nothing is deleted or renamed.
 */
export const reviewedIdentityDuplicates = knowledgeSchema.table(
  "reviewed_identity_duplicates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id").notNull().references(() => books.id, { onDelete: "cascade" }),
    ingestionRunId: uuid("ingestion_run_id").notNull().references(() => ingestionRuns.id, { onDelete: "cascade" }),
    originOccurrenceId: uuid("origin_occurrence_id").notNull().references(() => reviewedIdentityOccurrences.id, { onDelete: "cascade" }),
    keptEntityId: uuid("kept_entity_id").notNull().references(() => entities.id, { onDelete: "cascade" }),
    otherEntityId: uuid("other_entity_id").notNull().references(() => entities.id, { onDelete: "cascade" }),
    leftEntityId: uuid("left_entity_id").notNull().references(() => entities.id, { onDelete: "cascade" }),
    rightEntityId: uuid("right_entity_id").notNull().references(() => entities.id, { onDelete: "cascade" }),
    visibleFromChapter: integer("visible_from_chapter").notNull(),
    referentHandle: text("referent_handle").notNull(),
    keptCandidateHandle: text("kept_candidate_handle").notNull(),
    otherCandidateHandle: text("other_candidate_handle").notNull(),
    keptPriorProvenance: jsonb("kept_prior_provenance").$type<{
      candidateSetId: string;
      candidateHandle: string;
      entityId: string;
      bookId: string;
      boundaryChapter: number;
    }>().notNull(),
    otherPriorProvenance: jsonb("other_prior_provenance").$type<{
      candidateSetId: string;
      candidateHandle: string;
      entityId: string;
      bookId: string;
      boundaryChapter: number;
    }>().notNull(),
    currentMeaning: text("current_meaning").notNull(),
    keptCandidateMeaning: text("kept_candidate_meaning").notNull(),
    otherCandidateMeaning: text("other_candidate_meaning").notNull(),
    rationale: text("rationale").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("reviewed_identity_duplicates_run_pair_idx").on(table.ingestionRunId, table.leftEntityId, table.rightEntityId),
    index("reviewed_identity_duplicates_book_chapter_idx").on(table.bookId, table.visibleFromChapter),
    check("reviewed_identity_duplicates_pair_valid", sql`${table.keptEntityId} <> ${table.otherEntityId} and ${table.leftEntityId} = least(${table.keptEntityId}, ${table.otherEntityId}) and ${table.rightEntityId} = greatest(${table.keptEntityId}, ${table.otherEntityId})`),
    check("reviewed_identity_duplicates_chapter_positive", sql`${table.visibleFromChapter} > 0`),
  ],
);

/**
 * Append-only, chapter-stamped object classifications.
 *
 * `entities.internal_kind_hint` remains the immutable creation-time fallback;
 * later chapters publish a new assignment instead of mutating that value and
 * leaking the later classification through earlier reader boundaries.
 */
export const entityKindAssignments = knowledgeSchema.table(
  "entity_kind_assignments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    evidenceSpanId: uuid("evidence_span_id")
      .notNull()
      .references(() => evidenceSpans.id),
    ...provenanceColumns(),
    kind: entityKind("kind").notNull(),
    publicationState: publicationState("publication_state")
      .default("candidate")
      .notNull(),
    extractionRunId: uuid("extraction_run_id").references(
      () => ingestionRuns.id,
    ),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("entity_kind_assignments_boundary_idx").on(
      table.bookId,
      table.entityId,
      table.visibleFromChapter,
    ),
    index("entity_kind_assignments_entity_chapter_idx").on(
      table.entityId,
      table.visibleFromChapter.desc(),
    ),
    ...provenanceChecks(table),
  ],
);

/** Ordered, immutable provenance spans for one entity-kind assignment. */
export const entityKindAssignmentEvidence = knowledgeSchema.table(
  "entity_kind_assignment_evidence",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityKindAssignmentId: uuid("entity_kind_assignment_id")
      .notNull()
      .references(() => entityKindAssignments.id, {
        onDelete: "cascade",
      }),
    evidenceSpanId: uuid("evidence_span_id")
      .notNull()
      .references(() => evidenceSpans.id),
    evidenceRole: text("evidence_role")
      .$type<"primary" | "supporting">()
      .notNull(),
    evidenceOrder: integer("evidence_order").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("entity_kind_assignment_evidence_order_idx").on(
      table.entityKindAssignmentId,
      table.evidenceOrder,
    ),
    uniqueIndex("entity_kind_assignment_evidence_span_idx").on(
      table.entityKindAssignmentId,
      table.evidenceSpanId,
    ),
    index("entity_kind_assignment_evidence_span_lookup_idx").on(
      table.evidenceSpanId,
    ),
    check(
      "entity_kind_assignment_evidence_role_known",
      sql`${table.evidenceRole} in ('primary', 'supporting')`,
    ),
    check(
      "entity_kind_assignment_evidence_role_order_valid",
      sql`(${table.evidenceRole} = 'primary' and ${table.evidenceOrder} = 0)
        or (${table.evidenceRole} = 'supporting' and ${table.evidenceOrder} > 0)`,
    ),
  ],
);

export const entityNames = knowledgeSchema.table(
  "entity_names",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    evidenceSpanId: uuid("evidence_span_id")
      .notNull()
      .references(() => evidenceSpans.id),
    ...provenanceColumns(),
    displayName: text("display_name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    slug: text("slug").notNull(),
    nameKind: text("name_kind")
      .$type<ResolutionDesignationKind>()
      .default("name")
      .notNull(),
    confidence: confidence(),
    publicationState: publicationState("publication_state")
      .default("candidate")
      .notNull(),
    extractionRunId: uuid("extraction_run_id").references(
      () => ingestionRuns.id,
    ),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("entity_names_book_slug_idx").on(table.bookId, table.slug),
    index("entity_names_entity_chapter_idx").on(
      table.entityId,
      table.visibleFromChapter,
    ),
    check("entity_names_display_nonempty", sql`length(trim(${table.displayName})) > 0`),
    check(
      "entity_names_normalized_nonempty",
      sql`length(trim(${table.normalizedName})) > 0`,
    ),
    check("entity_names_slug_nonempty", sql`length(trim(${table.slug})) > 0`),
    check(
      "entity_names_kind_known",
      sql`${table.nameKind} in (${sqlStringList(resolutionDesignationKindValues)})`,
    ),
    check(
      "entity_names_confidence_valid",
      sql`${table.confidence} between 0 and 1`,
    ),
    ...provenanceChecks(table),
  ],
);

export const entityPresentations = knowledgeSchema.table(
  "entity_presentations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    ...provenanceColumns(),
    title: text("title").notNull(),
    shortDescription: text("short_description"),
    titleKind: text("title_kind").default("normalized").notNull(),
    sourceNameIds: uuid("source_name_ids")
      .array()
      .default(sql`'{}'::uuid[]`)
      .notNull(),
    claimIds: uuid("claim_ids")
      .array()
      .default(sql`'{}'::uuid[]`)
      .notNull(),
    sourceStateHash: text("source_state_hash").notNull(),
    publicationState: publicationState("publication_state")
      .default("candidate")
      .notNull(),
    extractionRunId: uuid("extraction_run_id").references(
      () => ingestionRuns.id,
    ),
    modelVersionId: uuid("model_version_id").references(() => modelVersions.id),
    promptVersionId: uuid("prompt_version_id").references(
      () => promptVersions.id,
    ),
    inputHash: text("input_hash").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("entity_presentations_identity_idx").on(
      table.entityId,
      table.visibleFromChapter,
      table.inputHash,
    ),
    index("entity_presentations_lookup_idx")
      .on(table.entityId, table.visibleFromChapter.desc())
      .where(sql`${table.publicationState} = 'published'`),
    check(
      "entity_presentations_title_nonempty",
      sql`length(trim(${table.title})) > 0`,
    ),
    check(
      "entity_presentations_title_length",
      sql`length(${table.title}) <= 160`,
    ),
    check(
      "entity_presentations_description_length",
      sql`${table.shortDescription} is null or length(${table.shortDescription}) <= 280`,
    ),
    check(
      "entity_presentations_kind_known",
      sql`${table.titleKind} in ('attested', 'normalized', 'contextual')`,
    ),
    check(
      "entity_presentations_source_hash_nonempty",
      sql`length(trim(${table.sourceStateHash})) > 0`,
    ),
    ...provenanceChecks(table),
  ],
);

export const entityPresentationBuilds = knowledgeSchema.table(
  "entity_presentation_builds",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    boundaryChapter: integer("boundary_chapter").notNull(),
    sourceStateHash: text("source_state_hash").notNull(),
    compilerFingerprint: text("compiler_fingerprint").notNull(),
    inputHash: text("input_hash").notNull(),
    presentationId: uuid("presentation_id")
      .notNull()
      .references(() => entityPresentations.id),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("entity_presentation_builds_identity_idx").on(
      table.entityId,
      table.boundaryChapter,
      table.inputHash,
    ),
    index("entity_presentation_builds_lookup_idx").on(
      table.entityId,
      table.boundaryChapter.desc(),
    ),
    check(
      "entity_presentation_builds_boundary_positive",
      sql`${table.boundaryChapter} > 0`,
    ),
    check(
      "entity_presentation_builds_source_hash_nonempty",
      sql`length(trim(${table.sourceStateHash})) > 0`,
    ),
    check(
      "entity_presentation_builds_compiler_nonempty",
      sql`length(trim(${table.compilerFingerprint})) > 0`,
    ),
    check(
      "entity_presentation_builds_input_hash_nonempty",
      sql`length(trim(${table.inputHash})) > 0`,
    ),
  ],
);

export const observations = knowledgeSchema.table(
  "observations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    evidenceSpanId: uuid("evidence_span_id")
      .notNull()
      .references(() => evidenceSpans.id),
    ...provenanceColumns(),
    sequenceInChapter: integer("sequence_in_chapter").notNull(),
    readerText: text("reader_text").notNull(),
    importance: importance("importance").default("context").notNull(),
    epistemicStatus: epistemicStatus("epistemic_status")
      .default("observed")
      .notNull(),
    confidence: confidence(),
    sourceLocator: jsonb("source_locator")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    evidenceText: text("evidence_text"),
    publicationState: publicationState("publication_state")
      .default("candidate")
      .notNull(),
    extractionRunId: uuid("extraction_run_id").references(
      () => ingestionRuns.id,
    ),
    createdAt: createdAt(),
  },
  (table) => [
    index("observations_entity_chapter_idx")
      .on(table.entityId, table.visibleFromChapter, table.sequenceInChapter)
      .where(sql`${table.publicationState} = 'published'`),
    // Trigrams let the reader's Context name match (`~*`, repository.ts
    // contextMentionPredicate) probe only rows that can contain a page's
    // names, instead of running every pattern over every claim.
    index("observations_reader_text_trgm_idx")
      .using("gin", table.readerText.op("gin_trgm_ops"))
      .where(sql`${table.publicationState} = 'published'`),
    check(
      "observations_sequence_nonnegative",
      sql`${table.sequenceInChapter} >= 0`,
    ),
    check("observations_reader_text_nonempty", sql`length(trim(${table.readerText})) > 0`),
    check(
      "observations_confidence_valid",
      sql`${table.confidence} between 0 and 1`,
    ),
    ...provenanceChecks(table),
  ],
);

export const relationshipObservations = knowledgeSchema.table(
  "relationship_observations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    subjectEntityId: uuid("subject_entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    objectEntityId: uuid("object_entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    evidenceSpanId: uuid("evidence_span_id")
      .notNull()
      .references(() => evidenceSpans.id),
    ...provenanceColumns(),
    sequenceInChapter: integer("sequence_in_chapter").notNull(),
    predicate: text("predicate").notNull(),
    readerText: text("reader_text"),
    importance: importance("importance").default("context").notNull(),
    epistemicStatus: epistemicStatus("epistemic_status")
      .default("observed")
      .notNull(),
    confidence: confidence(),
    sourceLocator: jsonb("source_locator")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    evidenceText: text("evidence_text"),
    publicationState: publicationState("publication_state")
      .default("candidate")
      .notNull(),
    extractionRunId: uuid("extraction_run_id").references(
      () => ingestionRuns.id,
    ),
    createdAt: createdAt(),
  },
  (table) => [
    index("relationships_subject_chapter_idx")
      .on(table.subjectEntityId, table.visibleFromChapter)
      .where(sql`${table.publicationState} = 'published'`),
    index("relationships_object_chapter_idx")
      .on(table.objectEntityId, table.visibleFromChapter)
      .where(sql`${table.publicationState} = 'published'`),
    check(
      "relationships_sequence_nonnegative",
      sql`${table.sequenceInChapter} >= 0`,
    ),
    check("relationships_predicate_nonempty", sql`length(trim(${table.predicate})) > 0`),
    check(
      "relationships_confidence_valid",
      sql`${table.confidence} between 0 and 1`,
    ),
    check(
      "relationships_self_reference_explicit",
      sql`${table.subjectEntityId} <> ${table.objectEntityId} or ${table.predicate} in ('same_as', 'self_reference')`,
    ),
    ...provenanceChecks(table),
  ],
);

export const structuredObservations = knowledgeSchema.table(
  "structured_observations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    subjectEntityId: uuid("subject_entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    relatedEntityId: uuid("related_entity_id").references(() => entities.id, {
      onDelete: "set null",
    }),
    evidenceSpanId: uuid("evidence_span_id")
      .notNull()
      .references(() => evidenceSpans.id),
    ...provenanceColumns(),
    sequenceInChapter: integer("sequence_in_chapter").notNull(),
    detailKind: structuredDetailKind("detail_kind").notNull(),
    position: integer("position"),
    readerText: text("reader_text").notNull(),
    amount: text("amount"),
    unit: text("unit"),
    importance: importance("importance").default("context").notNull(),
    epistemicStatus: epistemicStatus("epistemic_status")
      .default("observed")
      .notNull(),
    confidence: confidence(),
    sourceLocator: jsonb("source_locator")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    evidenceText: text("evidence_text"),
    publicationState: publicationState("publication_state")
      .default("candidate")
      .notNull(),
    extractionRunId: uuid("extraction_run_id").references(
      () => ingestionRuns.id,
    ),
    createdAt: createdAt(),
  },
  (table) => [
    index("structured_subject_kind_chapter_idx")
      .on(
        table.subjectEntityId,
        table.detailKind,
        table.visibleFromChapter,
      )
      .where(sql`${table.publicationState} = 'published'`),
    // See observations_reader_text_trgm_idx.
    index("structured_reader_text_trgm_idx")
      .using("gin", table.readerText.op("gin_trgm_ops"))
      .where(sql`${table.publicationState} = 'published'`),
    check(
      "structured_sequence_nonnegative",
      sql`${table.sequenceInChapter} >= 0`,
    ),
    check(
      "structured_position_nonnegative",
      sql`${table.position} is null or ${table.position} >= 0`,
    ),
    check("structured_reader_text_nonempty", sql`length(trim(${table.readerText})) > 0`),
    check(
      "structured_confidence_valid",
      sql`${table.confidence} between 0 and 1`,
    ),
    ...provenanceChecks(table),
  ],
);

export const entitySnapshots = knowledgeSchema.table(
  "entity_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    ...provenanceColumns(),
    summary: text("summary").notNull(),
    keyPoints: text("key_points")
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    summaryClaimIds: uuid("summary_claim_ids")
      .array()
      .default(sql`'{}'::uuid[]`)
      .notNull(),
    chapterUpdate: jsonb("chapter_update")
      .$type<Array<{ text: string; claimIds: string[] }>>()
      .default([])
      .notNull(),
    publicationState: publicationState("publication_state")
      .default("candidate")
      .notNull(),
    extractionRunId: uuid("extraction_run_id").references(
      () => ingestionRuns.id,
    ),
    modelVersionId: uuid("model_version_id").references(() => modelVersions.id),
    promptVersionId: uuid("prompt_version_id").references(
      () => promptVersions.id,
    ),
    sourceStateHash: text("source_state_hash").default("legacy").notNull(),
    inputHash: text("input_hash").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("entity_snapshots_identity_idx").on(
      table.entityId,
      table.visibleFromChapter,
      table.inputHash,
    ),
    index("entity_snapshots_lookup_idx")
      .on(table.entityId, table.visibleFromChapter.desc())
      .where(sql`${table.publicationState} = 'published'`),
    check("entity_snapshots_summary_nonempty", sql`length(trim(${table.summary})) > 0`),
    ...provenanceChecks(table),
  ],
);

export const artifactDependencies = knowledgeSchema.table(
  "artifact_dependencies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    derivedKind: text("derived_kind").notNull(),
    derivedId: uuid("derived_id").notNull(),
    inputKind: text("input_kind").notNull(),
    inputId: uuid("input_id").notNull(),
    inputVisibleFromChapter: integer("input_visible_from_chapter").notNull(),
    inputHash: text("input_hash").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("artifact_dependencies_identity_idx").on(
      table.derivedKind,
      table.derivedId,
      table.inputKind,
      table.inputId,
    ),
    index("artifact_dependencies_derived_idx").on(
      table.derivedKind,
      table.derivedId,
    ),
    index("artifact_dependencies_input_idx").on(
      table.inputKind,
      table.inputId,
    ),
    check(
      "artifact_dependencies_input_chapter_positive",
      sql`${table.inputVisibleFromChapter} > 0`,
    ),
    check(
      "artifact_dependencies_kinds_known",
      sql`${table.derivedKind} in ('snapshot', 'entity_presentation', 'search_document', 'image_annotation', 'redirect')
        and ${table.inputKind} in ('asset_placement', 'evidence_span', 'entity_kind', 'entity_name', 'observation', 'relationship', 'structured_detail', 'image_annotation')`,
    ),
  ],
);

export const claimAdjudications = knowledgeSchema.table(
  "claim_adjudications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    claimKind: text("claim_kind").$type<ClaimKind>().notNull(),
    claimId: uuid("claim_id").notNull(),
    action: text("action").$type<ClaimAction>().notNull(),
    replacementClaimId: uuid("replacement_claim_id"),
    reasonCode: text("reason_code").notNull(),
    ingestionRunId: uuid("ingestion_run_id").references(() => ingestionRuns.id),
    recordedAt: timestamp("recorded_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // Ends with `id` so the reader's eligibility test (latest adjudication,
    // `recorded_at desc, id desc`) reads one index entry instead of sorting
    // every adjudication of the claim (`activeClaimSql`).
    index("claim_adjudications_claim_idx").on(
      table.claimKind,
      table.claimId,
      table.recordedAt,
      table.id,
    ),
    check(
      "claim_adjudications_kind_known",
      sql`${table.claimKind} in (${sqlStringList(claimKindValues)})`,
    ),
    check(
      "claim_adjudications_action_known",
      sql`${table.action} in (${sqlStringList(claimActionValues)})`,
    ),
    check(
      "claim_adjudications_replacement_valid",
      sql`(${table.action} = 'supersede' and ${table.replacementClaimId} is not null)
        or (${table.action} <> 'supersede' and ${table.replacementClaimId} is null)`,
    ),
  ],
);

export type Entity = typeof entities.$inferSelect;
export type NewEntity = typeof entities.$inferInsert;
export type EntityKindAssignment = typeof entityKindAssignments.$inferSelect;
export type NewEntityKindAssignment = typeof entityKindAssignments.$inferInsert;
export type EntityKindAssignmentEvidence =
  typeof entityKindAssignmentEvidence.$inferSelect;
export type NewEntityKindAssignmentEvidence =
  typeof entityKindAssignmentEvidence.$inferInsert;
export type EntityName = typeof entityNames.$inferSelect;
export type NewEntityName = typeof entityNames.$inferInsert;
export type EntityPresentation = typeof entityPresentations.$inferSelect;
export type NewEntityPresentation = typeof entityPresentations.$inferInsert;
export type EntityPresentationBuild =
  typeof entityPresentationBuilds.$inferSelect;
export type NewEntityPresentationBuild =
  typeof entityPresentationBuilds.$inferInsert;
export type Observation = typeof observations.$inferSelect;
export type NewObservation = typeof observations.$inferInsert;
export type RelationshipObservation =
  typeof relationshipObservations.$inferSelect;
export type StructuredObservation =
  typeof structuredObservations.$inferSelect;
export type HistorianToolInvocation =
  typeof historianToolInvocations.$inferSelect;
export type EntityResolutionDecisionRecord =
  typeof entityResolutionDecisions.$inferSelect;
export type NewEntityResolutionDecisionRecord =
  typeof entityResolutionDecisions.$inferInsert;
export type HistorianResolutionReceipt =
  typeof historianResolutionReceipts.$inferSelect;
export type EvidenceSpan = typeof evidenceSpans.$inferSelect;
export type ExtractionWorkItem =
  typeof extractionWorkItems.$inferSelect;
export type NewExtractionWorkItem =
  typeof extractionWorkItems.$inferInsert;
export type MentionCoverageItem =
  typeof mentionCoverageItems.$inferSelect;
export type NewMentionCoverageItem =
  typeof mentionCoverageItems.$inferInsert;
export type ArtifactDependency = typeof artifactDependencies.$inferSelect;
export type ClaimAdjudication = typeof claimAdjudications.$inferSelect;
