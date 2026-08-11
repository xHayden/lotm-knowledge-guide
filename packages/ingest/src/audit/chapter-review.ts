import {
  activeClaimSql,
  books,
  createDatabase,
  documents,
  entities,
  entityNames,
  entityResolutionDecisions,
  evidenceSpans,
  ingestionRuns,
  mentionCoverageItems,
  normalizeReaderDesignationKey,
  observations,
  relationshipObservations,
  selectReaderDesignation,
  sourceBlocks,
  structuredObservations,
  visibleEntityKindSql,
} from "@lotm/db";
import {
  and,
  asc,
  desc,
  eq,
  lte,
} from "drizzle-orm";
import { z } from "zod";
import type { IngestionConfig } from "../config";
import {
  chatModelIdentity,
  retryTransientModelOperation,
  structuredAgentChat,
  type StructuredAgentTraceEvent,
} from "../pipeline/ollama";
import {
  Historian,
  type HistorianReadOnlyInvocation,
} from "../pipeline/historian";

const PUBLISHED = "published" as const;

const reviewIssueTypeSchema = z.enum([
  "duplicate_entity",
  "missing_entity",
  "name_promotion",
  "invalid_designation",
  "claim_ownership",
  "unsupported_claim",
  "missing_relationship",
  "other",
]);

const reviewActionSchema = z.enum([
  "merge_entities",
  "add_entity",
  "promote_name",
  "reclassify_designation",
  "reassign_claim",
  "retract_claim",
  "add_relationship",
  "manual_review",
  "no_change",
]);

export const chapterReviewFindingSchema = z.object({
  issueType: reviewIssueTypeSchema,
  severity: z.enum(["critical", "high", "medium", "low"]),
  summary: z.string().trim().min(1).max(1_000),
  rationale: z.string().trim().min(1).max(2_000),
  recommendedAction: reviewActionSchema,
  confidence: z.number().min(0).max(1),
  entityIds: z.array(z.string().uuid()).max(12),
  claimIds: z.array(z.string().uuid()).max(24),
  evidence: z
    .array(
      z.object({
        blockId: z.string().trim().min(1),
        quote: z.string().min(1).max(4_000),
      }),
    )
    .max(12),
});

const chapterReviewWireFindingSchema = z.object({
  type: reviewIssueTypeSchema.default("other"),
  severity: z.enum(["critical", "high", "medium", "low"]).default("medium"),
  summary: z.string().trim().min(1).max(1_000),
  reasoning: z.string().trim().min(1).max(2_000).default("No reasoning supplied."),
  action: reviewActionSchema.default("manual_review"),
  confidence: z.number().min(0).max(1).default(0.5),
  entityId: z.string().uuid().nullable().default(null),
  entityIds: z.array(z.string().uuid()).max(12).default([]),
  claimIds: z.array(z.string().uuid()).max(24).default([]),
  evidence: z
    .array(
      z.object({
        blockId: z.string().trim().min(1),
        quote: z.string().min(1).max(4_000),
      }),
    )
    .max(12)
    .default([]),
});

const chapterReviewWireOutputSchema = z.object({
  assessment: z
    .enum([
      "reader_ready",
      "reader_ready_with_warnings",
      "not_reader_ready",
    ])
    .default("reader_ready_with_warnings"),
  findings: z.array(chapterReviewWireFindingSchema).max(50),
  reviewedSignals: z
    .array(z.string().trim().min(1).max(300))
    .max(50)
    .default([]),
  limitations: z
    .array(z.string().trim().min(1).max(500))
    .max(20)
    .default([]),
});

export type ChapterReviewFinding = z.infer<
  typeof chapterReviewFindingSchema
>;

interface ReviewNameRow {
  id: string;
  entityId: string;
  displayName: string;
  normalizedName: string;
  slug: string;
  nameKind: string;
  originChapter: number;
  visibleFromChapter: number;
  kind: string;
  evidenceSpanId: string;
  sourceOrder: number;
  evidenceStartCodePoint: number;
  createdAt: Date;
}

interface ReviewClaim {
  claimId: string;
  claimType: "observation" | "relationship" | "structured_detail";
  chapter: number;
  blockId: string | null;
  subjectEntityId: string;
  objectEntityId: string | null;
  predicate: string;
  readerText: string;
  evidenceText: string | null;
  status: string;
}

interface ReviewResolution {
  referentCandidateId: string;
  blockId: string;
  proposedName: string;
  proposedKind: string;
  evidenceQuote: string;
  candidateSet: unknown[];
  decision: string;
  designationKind: string | null;
  reasonCode: string;
  selectedCandidateHandle: string | null;
  selectedRef: string | null;
  selectedEntityId: string | null;
}

interface ReviewMention {
  blockId: string;
  exactText: string;
  normalizedText: string;
  detector: string;
  disposition: string;
  reasonCode: string;
  candidateIds: string[];
}

interface ReviewToolTrace {
  attempt: number;
  sequence: number;
  name: string;
  arguments: unknown;
  result: unknown;
  durationMs: number;
}

interface ReviewExposure {
  entityIds: Set<string>;
  claimIds: Set<string>;
  blockIds: Set<string>;
  inspectedSourceBlockIds: Set<string>;
}

function normalize(value: string) {
  return normalizeReaderDesignationKey(value);
}

function jsonSchemaParameters(schema: z.ZodType) {
  const { $schema: _schema, ...parameters } = z.toJSONSchema(schema);
  return parameters;
}

function candidateName(
  candidateSet: unknown[],
  selectedCandidateHandle: string | null,
) {
  if (!selectedCandidateHandle) return null;
  for (const candidate of candidateSet) {
    if (!candidate || typeof candidate !== "object") continue;
    const record = candidate as Record<string, unknown>;
    if (
      record.candidateHandle === selectedCandidateHandle &&
      typeof record.name === "string"
    ) {
      return record.name;
    }
  }
  return null;
}

function preferredNames(
  rows: readonly ReviewNameRow[],
  bookSlug: string,
  chapter: number,
) {
  const result = new Map<string, ReviewNameRow>();
  const grouped = namesByEntity(rows);
  for (const [entityId, names] of grouped) {
    const selected = selectReaderDesignation(
      bookSlug,
      chapter,
      names.map((name) => ({
        ...name,
        text: name.displayName,
        chapter: name.visibleFromChapter,
      })),
    );
    if (selected) result.set(entityId, selected.sourceName);
  }
  return result;
}

function namesByEntity(rows: readonly ReviewNameRow[]) {
  const result = new Map<string, ReviewNameRow[]>();
  for (const row of rows) {
    const values = result.get(row.entityId) ?? [];
    values.push(row);
    result.set(row.entityId, values);
  }
  return result;
}

function compactCandidateSet(candidateSet: unknown[]) {
  return candidateSet.flatMap((candidate) => {
    if (!candidate || typeof candidate !== "object") return [];
    const record = candidate as Record<string, unknown>;
    return [{
      candidateHandle:
        typeof record.candidateHandle === "string"
          ? record.candidateHandle
          : null,
      source:
        typeof record.source === "string" ? record.source : null,
      name: typeof record.name === "string" ? record.name : null,
      kind: typeof record.kind === "string" ? record.kind : null,
      firstKnownChapter:
        typeof record.firstKnownChapter === "number"
          ? record.firstKnownChapter
          : null,
      exactMatch: record.exactMatch === true,
      lexicalMatch: record.lexicalMatch === true,
      semanticDistance:
        typeof record.semanticDistance === "number"
          ? record.semanticDistance
          : null,
      excerpt:
        typeof record.excerpt === "string"
          ? record.excerpt.slice(0, 500)
          : "",
    }];
  });
}

function groupBy<T, Key extends string>(
  values: readonly T[],
  keyOf: (value: T) => Key,
) {
  const result = new Map<Key, T[]>();
  for (const value of values) {
    const key = keyOf(value);
    const entries = result.get(key) ?? [];
    entries.push(value);
    result.set(key, entries);
  }
  return result;
}

function resultExposure(
  value: unknown,
  exposure: ReviewExposure,
  key = "",
) {
  if (Array.isArray(value)) {
    for (const item of value) resultExposure(item, exposure, key);
    return;
  }
  if (!value || typeof value !== "object") {
    if (typeof value !== "string") return;
    if (
      key === "entityId" ||
      key === "entityRef" ||
      key === "subjectEntityId" ||
      key === "objectEntityId" ||
      key === "selectedEntityId"
    ) {
      exposure.entityIds.add(value);
    } else if (
      key === "claimId" ||
      key === "factRef" ||
      key === "relationshipRef"
    ) {
      exposure.claimIds.add(value);
    } else if (key === "blockId") {
      exposure.blockIds.add(value);
    }
    return;
  }
  for (const [childKey, childValue] of Object.entries(value)) {
    resultExposure(childValue, exposure, childKey);
  }
}

export function validateReviewFindings(input: {
  findings: readonly ChapterReviewFinding[];
  exposedEntityIds: ReadonlySet<string>;
  exposedClaimIds: ReadonlySet<string>;
  inspectedSourceBlockIds: ReadonlySet<string>;
  sourceByBlockId: ReadonlyMap<string, string>;
}) {
  return input.findings.map((finding) => {
    const problems: string[] = [];
    for (const entityId of finding.entityIds) {
      if (!input.exposedEntityIds.has(entityId)) {
        problems.push(`ENTITY_NOT_EXPOSED:${entityId}`);
      }
    }
    for (const claimId of finding.claimIds) {
      if (!input.exposedClaimIds.has(claimId)) {
        problems.push(`CLAIM_NOT_EXPOSED:${claimId}`);
      }
    }
    for (const evidence of finding.evidence) {
      if (!input.inspectedSourceBlockIds.has(evidence.blockId)) {
        problems.push(`SOURCE_BLOCK_NOT_INSPECTED:${evidence.blockId}`);
        continue;
      }
      const source = input.sourceByBlockId.get(evidence.blockId);
      if (!source?.includes(evidence.quote)) {
        problems.push(`QUOTE_NOT_EXACT:${evidence.blockId}`);
      }
    }
    if (finding.evidence.length === 0) {
      problems.push("SOURCE_EVIDENCE_REQUIRED");
    }
    return {
      finding,
      valid: problems.length === 0,
      problems,
    };
  });
}

function nullableToolQuerySchema(max: number) {
  return z.preprocess(
    (value) =>
      typeof value === "string" &&
      ["", "null", "none"].includes(value.trim().toLocaleLowerCase())
        ? null
        : value,
    z.string().trim().min(1).max(max).nullable().default(null),
  );
}

const sourceBlocksArgumentsSchema = z.object({
  blockIds: z.array(z.string().min(1)).max(20).default([]),
  query: nullableToolQuerySchema(200),
  limit: z.number().int().min(1).max(20).default(10),
});

const topicSearchArgumentsSchema = z.object({
  query: z.string().trim().min(1).max(300),
  limit: z.number().int().min(1).max(4).default(4),
});

const topicStateArgumentsSchema = z.object({
  entityId: z.string().uuid(),
  claimLimit: z.number().int().min(1).max(100).default(50),
});

const chapterClaimsArgumentsSchema = z.object({
  blockIds: z.array(z.string().min(1)).max(30).default([]),
  entityIds: z.array(z.string().uuid()).max(20).default([]),
  query: nullableToolQuerySchema(200),
  limit: z.number().int().min(1).max(100).default(50),
});

const resolutionArgumentsSchema = z.object({
  query: nullableToolQuerySchema(200),
  blockIds: z.array(z.string().min(1)).max(30).default([]),
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(50).default(25),
});

const mentionArgumentsSchema = z.object({
  query: nullableToolQuerySchema(200),
  disposition: z
    .enum(["covered", "excluded", "unresolved", "quarantined"])
    .nullable()
    .default(null),
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(100).default(50),
});

const emptyArgumentsSchema = z.object({});

const reviewToolDefinitions = [
  {
    type: "function" as const,
    function: {
      name: "get_review_signals",
      description:
        "Read deterministic end-of-chapter review signals. These are triage leads, not semantic verdicts.",
      parameters: jsonSchemaParameters(emptyArgumentsSchema),
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_source_blocks",
      description:
        "Read exact Chapter N source blocks by block ID or a literal case-insensitive query. Required before citing source evidence.",
      parameters: jsonSchemaParameters(sourceBlocksArgumentsSchema),
    },
  },
  {
    type: "function" as const,
    function: {
      name: "search_topics",
      description:
        "Hybrid lexical and vector search over chapter-visible corpus topics and claims.",
      parameters: jsonSchemaParameters(topicSearchArgumentsSchema),
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_topic_state",
      description:
        "Read one topic's visible names, facts, and graph neighbors through Chapter N.",
      parameters: jsonSchemaParameters(topicStateArgumentsSchema),
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_chapter_claims",
      description:
        "Read Chapter N claims filtered by source block, endpoint entity, or literal text query.",
      parameters: jsonSchemaParameters(chapterClaimsArgumentsSchema),
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_resolution_decisions",
      description:
        "Read Chapter N entity-resolution decisions and their complete bounded candidate cards.",
      parameters: jsonSchemaParameters(resolutionArgumentsSchema),
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_mention_coverage",
      description:
        "Read final mention-coverage outcomes for Chapter N.",
      parameters: jsonSchemaParameters(mentionArgumentsSchema),
    },
  },
] as const;

const reviewSystemPrompt = `
You are the final semantic auditor for one spoiler-bounded book chapter.
You do not publish, repair, or rewrite the corpus. You return typed findings
for a later compiler stage.

Use only source text, corpus records, and tool results supplied in this run.
Never use series memory.

Investigate:
- a source-local referent that should continue an earlier topic;
- a newly learned proper or official name that should replace a vague heading;
- descriptions incorrectly stored as names, aliases, or titles;
- accepted claims whose stored subject/object does not match their own source
  and reader text;
- explicit source relationships missing from the graph;
- durable named referents omitted from the chapter registry.

Signals are not proof. Exact names can be homonyms, co-occurrence is not
identity, and suspected identity must remain separate unless exact inspected
source establishes it. Every finding needs an exact quote from a source block
you inspected with get_source_blocks. Use only entity
and claim IDs returned by tools. Omit unresolved guesses.

Begin with get_review_signals. Use search_topics, topic state, resolution,
claims, mention coverage, and exact source tools to investigate the material
signals. Prefer a few well-supported structural findings to many speculative
ones. Return JSON only, using exactly this final shape:
{"assessment":"not_reader_ready","findings":[{"type":"claim_ownership","severity":"high","summary":"A concise finding.","reasoning":"Why the inspected records and exact source prove it.","action":"reassign_claim","confidence":0.95,"entityId":null,"entityIds":[],"claimIds":[],"evidence":[{"blockId":"b1","quote":"Exact source text."}]}],"reviewedSignals":[],"limitations":[]}
`.trim();

function sourceMatches(
  blockText: string,
  query: string,
) {
  return normalize(blockText).includes(normalize(query));
}

export async function auditChapterReview(
  config: IngestionConfig,
  options: {
    chapter: number;
    includeToolPayloads?: boolean;
  },
) {
  const { db, connection } = createDatabase(config.DATABASE_URL);
  try {
    const [book] = await db
      .select({
        id: books.id,
        slug: books.slug,
        publishedThroughChapter: books.publishedThroughChapter,
        readerThroughChapter: books.readerThroughChapter,
      })
      .from(books)
      .where(eq(books.slug, config.BOOK_SLUG))
      .limit(1);
    if (!book) throw new Error("CHAPTER_REVIEW_BOOK_UNAVAILABLE");
    if (options.chapter > book.publishedThroughChapter) {
      throw new Error("CHAPTER_REVIEW_CHAPTER_NOT_PUBLISHED");
    }
    const [document] = await db
      .select({ id: documents.id })
      .from(documents)
      .where(
        and(
          eq(documents.bookId, book.id),
          eq(documents.kind, "chapter"),
          eq(documents.canonicalChapter, options.chapter),
        ),
      )
      .limit(1);
    if (!document) throw new Error("CHAPTER_REVIEW_DOCUMENT_UNAVAILABLE");
    const [run] = await db
      .select({ id: ingestionRuns.id })
      .from(ingestionRuns)
      .where(
        and(
          eq(ingestionRuns.bookId, book.id),
          eq(ingestionRuns.documentId, document.id),
          eq(ingestionRuns.chapter, options.chapter),
          eq(ingestionRuns.stage, "extract"),
          eq(ingestionRuns.state, "succeeded"),
        ),
      )
      .orderBy(desc(ingestionRuns.createdAt))
      .limit(1);
    if (!run) throw new Error("CHAPTER_REVIEW_EXTRACT_RUN_UNAVAILABLE");

    const [
      blockRows,
      evidenceRows,
      nameRows,
      observationRows,
      relationshipRows,
      detailRows,
      resolutionRows,
      mentionRows,
    ] = await Promise.all([
      db
        .select({
          databaseId: sourceBlocks.id,
          blockId: sourceBlocks.blockId,
          order: sourceBlocks.order,
          text: sourceBlocks.exactText,
        })
        .from(sourceBlocks)
        .where(eq(sourceBlocks.documentId, document.id))
        .orderBy(asc(sourceBlocks.order)),
      db
        .select({
          evidenceSpanId: evidenceSpans.id,
          blockId: sourceBlocks.blockId,
        })
        .from(evidenceSpans)
        .innerJoin(
          sourceBlocks,
          eq(sourceBlocks.id, evidenceSpans.sourceBlockId),
        )
        .where(
          and(
            eq(evidenceSpans.bookId, book.id),
            lte(evidenceSpans.originChapter, options.chapter),
          ),
        ),
      db
        .select({
          id: entityNames.id,
          entityId: entityNames.entityId,
          displayName: entityNames.displayName,
          normalizedName: entityNames.normalizedName,
          slug: entityNames.slug,
          nameKind: entityNames.nameKind,
          originChapter: entityNames.originChapter,
          visibleFromChapter: entityNames.visibleFromChapter,
          kind: visibleEntityKindSql({
            bookId: book.id,
            chapter: options.chapter,
          }),
          evidenceSpanId: entityNames.evidenceSpanId,
          sourceOrder: sourceBlocks.order,
          evidenceStartCodePoint: evidenceSpans.startCodePoint,
          createdAt: entityNames.createdAt,
        })
        .from(entityNames)
        .innerJoin(entities, eq(entities.id, entityNames.entityId))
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
            eq(entityNames.bookId, book.id),
            eq(entityNames.publicationState, PUBLISHED),
            lte(entityNames.visibleFromChapter, options.chapter),
            activeClaimSql("entity_name", entityNames.id),
          ),
        )
        .orderBy(
          asc(entityNames.entityId),
          desc(entityNames.visibleFromChapter),
          desc(sourceBlocks.order),
          desc(evidenceSpans.startCodePoint),
          desc(entityNames.id),
        ),
      db
        .select({
          claimId: observations.id,
          chapter: observations.visibleFromChapter,
          entityId: observations.entityId,
          evidenceSpanId: observations.evidenceSpanId,
          readerText: observations.readerText,
          evidenceText: observations.evidenceText,
          status: observations.epistemicStatus,
        })
        .from(observations)
        .where(
          and(
            eq(observations.bookId, book.id),
            eq(observations.publicationState, PUBLISHED),
            eq(observations.visibleFromChapter, options.chapter),
            activeClaimSql("observation", observations.id),
          ),
        ),
      db
        .select({
          claimId: relationshipObservations.id,
          chapter: relationshipObservations.visibleFromChapter,
          subjectEntityId: relationshipObservations.subjectEntityId,
          objectEntityId: relationshipObservations.objectEntityId,
          evidenceSpanId: relationshipObservations.evidenceSpanId,
          predicate: relationshipObservations.predicate,
          readerText: relationshipObservations.readerText,
          evidenceText: relationshipObservations.evidenceText,
          status: relationshipObservations.epistemicStatus,
        })
        .from(relationshipObservations)
        .where(
          and(
            eq(relationshipObservations.bookId, book.id),
            eq(relationshipObservations.publicationState, PUBLISHED),
            eq(
              relationshipObservations.visibleFromChapter,
              options.chapter,
            ),
            activeClaimSql(
              "relationship",
              relationshipObservations.id,
            ),
          ),
        ),
      db
        .select({
          claimId: structuredObservations.id,
          chapter: structuredObservations.visibleFromChapter,
          subjectEntityId: structuredObservations.subjectEntityId,
          relatedEntityId: structuredObservations.relatedEntityId,
          evidenceSpanId: structuredObservations.evidenceSpanId,
          detailKind: structuredObservations.detailKind,
          readerText: structuredObservations.readerText,
          evidenceText: structuredObservations.evidenceText,
          status: structuredObservations.epistemicStatus,
        })
        .from(structuredObservations)
        .where(
          and(
            eq(structuredObservations.bookId, book.id),
            eq(structuredObservations.publicationState, PUBLISHED),
            eq(structuredObservations.visibleFromChapter, options.chapter),
            activeClaimSql(
              "structured_detail",
              structuredObservations.id,
            ),
          ),
        ),
      db
        .select({
          referentCandidateId:
            entityResolutionDecisions.referentCandidateId,
          blockId: entityResolutionDecisions.blockId,
          proposedName: entityResolutionDecisions.proposedName,
          proposedKind: entityResolutionDecisions.proposedKind,
          evidenceQuote: entityResolutionDecisions.evidenceQuote,
          candidateSet: entityResolutionDecisions.candidateSet,
          decision: entityResolutionDecisions.decision,
          designationKind:
            entityResolutionDecisions.designationKind,
          reasonCode: entityResolutionDecisions.reasonCode,
          selectedCandidateHandle:
            entityResolutionDecisions.selectedCandidateHandle,
          selectedRef: entityResolutionDecisions.selectedRef,
          selectedEntityId:
            entityResolutionDecisions.selectedEntityId,
        })
        .from(entityResolutionDecisions)
        .where(
          and(
            eq(entityResolutionDecisions.ingestionRunId, run.id),
            eq(
              entityResolutionDecisions.currentChapter,
              options.chapter,
            ),
          ),
        )
        .orderBy(asc(entityResolutionDecisions.createdAt)),
      db
        .select({
          blockId: sourceBlocks.blockId,
          exactText: mentionCoverageItems.exactText,
          normalizedText: mentionCoverageItems.normalizedText,
          detector: mentionCoverageItems.detector,
          disposition: mentionCoverageItems.disposition,
          reasonCode: mentionCoverageItems.reasonCode,
          candidateIds: mentionCoverageItems.candidateIds,
        })
        .from(mentionCoverageItems)
        .innerJoin(
          sourceBlocks,
          eq(sourceBlocks.id, mentionCoverageItems.sourceBlockId),
        )
        .where(eq(mentionCoverageItems.ingestionRunId, run.id))
        .orderBy(
          asc(sourceBlocks.order),
          asc(mentionCoverageItems.startCodePoint),
        ),
    ]);

    const evidenceBlockById = new Map(
      evidenceRows.map((row) => [row.evidenceSpanId, row.blockId]),
    );
    const names = nameRows satisfies ReviewNameRow[];
    const preferred = preferredNames(
      names,
      book.slug,
      options.chapter,
    );
    const allNamesByEntity = namesByEntity(names);
    const nameKeysByEntity = new Map(
      [...allNamesByEntity].map(([entityId, values]) => [
        entityId,
        new Set(values.map((value) => normalize(value.displayName))),
      ]),
    );
    const claims: ReviewClaim[] = [
      ...observationRows.map((row) => ({
        claimId: row.claimId,
        claimType: "observation" as const,
        chapter: row.chapter,
        blockId: evidenceBlockById.get(row.evidenceSpanId) ?? null,
        subjectEntityId: row.entityId,
        objectEntityId: null,
        predicate: "observation",
        readerText: row.readerText,
        evidenceText: row.evidenceText,
        status: row.status,
      })),
      ...relationshipRows.map((row) => ({
        claimId: row.claimId,
        claimType: "relationship" as const,
        chapter: row.chapter,
        blockId: evidenceBlockById.get(row.evidenceSpanId) ?? null,
        subjectEntityId: row.subjectEntityId,
        objectEntityId: row.objectEntityId,
        predicate: row.predicate,
        readerText: row.readerText ?? "",
        evidenceText: row.evidenceText,
        status: row.status,
      })),
      ...detailRows.map((row) => ({
        claimId: row.claimId,
        claimType: "structured_detail" as const,
        chapter: row.chapter,
        blockId: evidenceBlockById.get(row.evidenceSpanId) ?? null,
        subjectEntityId: row.subjectEntityId,
        objectEntityId: row.relatedEntityId,
        predicate: row.detailKind,
        readerText: row.readerText,
        evidenceText: row.evidenceText,
        status: row.status,
      })),
    ];
    const resolutions = resolutionRows satisfies ReviewResolution[];
    const mentions = mentionRows satisfies ReviewMention[];
    const visibleNamesByNormalized = groupBy(
      names,
      (name) => name.normalizedName,
    );
    const unresolvedKnownGroups = [
      ...groupBy(
        mentions.filter(
          (mention) =>
            mention.disposition === "unresolved" &&
            visibleNamesByNormalized.has(mention.normalizedText),
        ),
        (mention) => mention.normalizedText,
      ),
    ].map(([normalizedName, values]) => ({
      normalizedName,
      displayText: values[0]?.exactText ?? normalizedName,
      occurrences: values.length,
      blockIds: [...new Set(values.map((value) => value.blockId))],
      matchingTopics: [
        ...new Map(
          (visibleNamesByNormalized.get(normalizedName) ?? []).map(
            (name) => [
              name.entityId,
              {
                entityId: name.entityId,
                preferredName:
                  preferred.get(name.entityId)?.displayName ??
                  name.displayName,
                matchedName: name.displayName,
                kind: name.kind,
                firstKnownChapter: name.visibleFromChapter,
              },
            ],
          ),
        ).values(),
      ],
    }));

    const resolvedDesignationChanges = resolutions.flatMap(
      (resolution) => {
        if (resolution.decision !== "existing") return [];
        const selectedName = candidateName(
          resolution.candidateSet,
          resolution.selectedCandidateHandle,
        );
        if (
          !selectedName ||
          normalize(selectedName) === normalize(resolution.proposedName)
        ) {
          return [];
        }
        return [{
          blockId: resolution.blockId,
          proposedName: resolution.proposedName,
          proposedKind: resolution.proposedKind,
          evidenceQuote: resolution.evidenceQuote,
          selectedName,
          selectedEntityId: resolution.selectedEntityId,
          selectedRef: resolution.selectedRef,
        }];
      },
    );

    const repeatedVisibleNames = [
      ...groupBy(
        names,
        (name) => `${name.entityId}\0${name.normalizedName}`,
      ).values(),
    ]
      .filter((values) => values.length > 1)
      .map((values) => ({
        entityId: values[0]!.entityId,
        preferredName:
          preferred.get(values[0]!.entityId)?.displayName ??
          values[0]!.displayName,
        normalizedName: values[0]!.normalizedName,
        rows: values.map((value) => ({
          nameClaimId: value.id,
          displayName: value.displayName,
          nameKind: value.nameKind,
          chapter: value.visibleFromChapter,
        })),
      }));

    const newResolutionsByBlock = groupBy(
      resolutions.filter((resolution) => resolution.decision === "new"),
      (resolution) => resolution.blockId,
    );
    const introductionClusters = [
      ...newResolutionsByBlock.entries(),
    ].flatMap(([blockId, values]) => {
      if (values.length < 2) return [];
      const introduced = values.map((value) => {
        const matchingNames = names.filter(
          (name) =>
            name.originChapter === options.chapter &&
            normalize(name.displayName) === normalize(value.proposedName),
        );
        return {
          proposedName: value.proposedName,
          proposedKind: value.proposedKind,
          evidenceQuote: value.evidenceQuote,
          entityIds: [
            ...new Set(matchingNames.map((name) => name.entityId)),
          ],
        };
      });
      const clusterIds = new Set(
        introduced.flatMap((value) => value.entityIds),
      );
      const graphConnections = claims
        .filter(
          (claim) =>
            claim.chapter === options.chapter &&
            clusterIds.has(claim.subjectEntityId) &&
            claim.objectEntityId !== null &&
            clusterIds.has(claim.objectEntityId),
        )
        .map((claim) => ({
          claimId: claim.claimId,
          subjectEntityId: claim.subjectEntityId,
          predicate: claim.predicate,
          objectEntityId: claim.objectEntityId,
        }));
      return [{
        blockId,
        introduced,
        graphConnections,
      }];
    });

    const currentChapterClaims = claims.filter(
      (claim) => claim.chapter === options.chapter,
    );
    const ownershipSignals = unresolvedKnownGroups.flatMap((group) =>
      currentChapterClaims.flatMap((claim) => {
        if (
          !claim.blockId ||
          !group.blockIds.includes(claim.blockId) ||
          !normalize(claim.readerText).includes(group.normalizedName)
        ) {
          return [];
        }
        const endpointIds = [
          claim.subjectEntityId,
          ...(claim.objectEntityId ? [claim.objectEntityId] : []),
        ];
        const namedEndpoint = endpointIds.some((entityId) =>
          nameKeysByEntity.get(entityId)?.has(group.normalizedName),
        );
        if (namedEndpoint) return [];
        return [{
          normalizedName: group.normalizedName,
          claimId: claim.claimId,
          claimType: claim.claimType,
          blockId: claim.blockId,
          readerText: claim.readerText,
          subjectEntityId: claim.subjectEntityId,
          subjectName:
            preferred.get(claim.subjectEntityId)?.displayName ?? null,
          objectEntityId: claim.objectEntityId,
          objectName: claim.objectEntityId
            ? preferred.get(claim.objectEntityId)?.displayName ?? null
            : null,
        }];
      }),
    );

    const signals = {
      unresolvedExactKnownNames: unresolvedKnownGroups,
      resolvedDesignationChanges,
      repeatedVisibleNames,
      introductionClusters,
      possibleClaimOwnershipMismatches: ownershipSignals,
    };

    const sourceByBlockId = new Map(
      blockRows.map((block) => [block.blockId, block.text]),
    );
    const exposure: ReviewExposure = {
      entityIds: new Set(),
      claimIds: new Set(),
      blockIds: new Set(),
      inspectedSourceBlockIds: new Set(),
    };
    let activeAttempt = 0;
    const traces: ReviewToolTrace[] = [];
    const agentTraces: Array<
      StructuredAgentTraceEvent & { attempt: number }
    > = [];
    const attemptFailures: Array<{
      attempt: number;
      error: string;
    }> = [];
    const corpusLookupTraces: Array<
      HistorianReadOnlyInvocation & { attempt: number }
    > = [];
    const historian = await Historian.createReadOnly(
      db,
      config,
      options.chapter,
      book.id,
      (invocation) =>
        corpusLookupTraces.push({
          ...invocation,
          attempt: activeAttempt,
        }),
    );

    const presentClaim = (claim: ReviewClaim) => ({
      ...claim,
      subjectName:
        preferred.get(claim.subjectEntityId)?.displayName ?? "<unknown>",
      objectName: claim.objectEntityId
        ? preferred.get(claim.objectEntityId)?.displayName ?? "<unknown>"
        : null,
    });

    const executeTool = async (
      name: string,
      rawArguments: unknown,
    ) => {
      const startedAt = Date.now();
      let result: unknown;
      switch (name) {
        case "get_review_signals": {
          emptyArgumentsSchema.parse(rawArguments);
          result = signals;
          break;
        }
        case "get_source_blocks": {
          const input = sourceBlocksArgumentsSchema.parse(rawArguments);
          const requestedIds = new Set(input.blockIds);
          const matching = blockRows
            .filter(
              (block) =>
                requestedIds.has(block.blockId) ||
                (input.query !== null &&
                  sourceMatches(block.text, input.query)),
            )
            .slice(0, input.limit)
            .map((block) => ({
              blockId: block.blockId,
              order: block.order,
              text: block.text,
            }));
          for (const block of matching) {
            exposure.inspectedSourceBlockIds.add(block.blockId);
          }
          result = {
            status:
              input.blockIds.length === 0 && input.query === null
                ? "query_required"
                : "ok",
            blocks: matching,
          };
          break;
        }
        case "search_topics": {
          const input = topicSearchArgumentsSchema.parse(rawArguments);
          const historianLimit =
            input.limit === 1 ||
            input.limit === 2 ||
            input.limit === 3
              ? input.limit
              : 4;
          const searched = await historian.call(
            "search_prior_entities",
            {
              mention: input.query,
              context: `End-of-chapter review query: ${input.query}`,
              limit: historianLimit,
            },
            "model",
          );
          result =
            searched &&
            typeof searched === "object" &&
            "candidates" in searched &&
            Array.isArray(searched.candidates)
              ? {
                  status: "ok",
                  results: searched.candidates.map((candidate) => {
                    const record =
                      candidate as Record<string, unknown>;
                    const {
                      entityRef,
                      name: preferredName,
                      ...rest
                    } = record;
                    return {
                      ...rest,
                      entityId: entityRef,
                      preferredName,
                    };
                  }),
                }
              : searched;
          break;
        }
        case "get_topic_state": {
          const input = topicStateArgumentsSchema.parse(rawArguments);
          const topic = preferred.get(input.entityId);
          if (!topic) {
            result = { status: "not_found", entityId: input.entityId };
            break;
          }
          if (!historian.wasExposed(input.entityId)) {
            await historian.call(
              "search_prior_entities",
              {
                mention: topic.displayName,
                context:
                  `Authorize the exact chapter-visible topic selected by the end-of-chapter reviewer: ${topic.displayName}`,
                limit: 4,
              },
              "orchestrator",
            );
          }
          if (!historian.wasExposed(input.entityId)) {
            result = {
              status: "topic_not_returned_by_corpus_lookup",
              entityId: input.entityId,
              preferredName: topic.displayName,
            };
            break;
          }
          const [facts, neighbors] = await Promise.all([
            historian.call(
              "get_prior_entity_facts",
              {
                entityRef: input.entityId,
                limit: Math.min(12, input.claimLimit),
              },
              "model",
            ),
            historian.call(
              "get_prior_neighbors",
              {
                entityRef: input.entityId,
                direction: "both",
                predicates: [],
                limit: Math.min(12, input.claimLimit),
              },
              "model",
            ),
          ]);
          result = {
            status: "ok",
            entityId: input.entityId,
            preferredName: topic.displayName,
            kind: topic.kind,
            names: (allNamesByEntity.get(input.entityId) ?? []).map(
              (name) => ({
                nameClaimId: name.id,
                displayName: name.displayName,
                nameKind: name.nameKind,
                chapter: name.visibleFromChapter,
              }),
            ),
            facts,
            neighbors,
          };
          break;
        }
        case "get_chapter_claims": {
          const input = chapterClaimsArgumentsSchema.parse(rawArguments);
          const blockIds = new Set(input.blockIds);
          const entityIds = new Set(input.entityIds);
          const query = input.query ? normalize(input.query) : null;
          result = {
            claims: currentChapterClaims
              .filter((claim) => {
                if (
                  blockIds.size > 0 &&
                  (!claim.blockId || !blockIds.has(claim.blockId))
                ) {
                  return false;
                }
                if (
                  entityIds.size > 0 &&
                  !entityIds.has(claim.subjectEntityId) &&
                  (!claim.objectEntityId ||
                    !entityIds.has(claim.objectEntityId))
                ) {
                  return false;
                }
                if (
                  query &&
                  !normalize(
                    `${claim.readerText}\n${claim.evidenceText ?? ""}`,
                  ).includes(query)
                ) {
                  return false;
                }
                return true;
              })
              .slice(0, input.limit)
              .map(presentClaim),
          };
          break;
        }
        case "get_resolution_decisions": {
          const input = resolutionArgumentsSchema.parse(rawArguments);
          const blockIds = new Set(input.blockIds);
          const query = input.query ? normalize(input.query) : null;
          const filtered = resolutions.filter((resolution) => {
            if (blockIds.size > 0 && !blockIds.has(resolution.blockId)) {
              return false;
            }
            if (
              query &&
              !normalize(
                `${resolution.proposedName}\n${resolution.evidenceQuote}`,
              ).includes(query)
            ) {
              return false;
            }
            return true;
          });
          result = {
            total: filtered.length,
            decisions: filtered
              .slice(input.offset, input.offset + input.limit)
              .map((resolution) => ({
                ...resolution,
                candidateSet: compactCandidateSet(
                  resolution.candidateSet,
                ),
              })),
          };
          break;
        }
        case "get_mention_coverage": {
          const input = mentionArgumentsSchema.parse(rawArguments);
          const query = input.query ? normalize(input.query) : null;
          const filtered = mentions.filter(
            (mention) =>
              (input.disposition === null ||
                mention.disposition === input.disposition) &&
              (query === null ||
                normalize(
                  `${mention.exactText}\n${mention.normalizedText}`,
                ).includes(query)),
          );
          result = {
            total: filtered.length,
            mentions: filtered.slice(
              input.offset,
              input.offset + input.limit,
            ),
          };
          break;
        }
        default:
          result = { status: "unknown_tool", name };
      }
      resultExposure(result, exposure);
      traces.push({
        attempt: activeAttempt,
        sequence: traces.length + 1,
        name,
        arguments: rawArguments,
        result,
        durationMs: Date.now() - startedAt,
      });
      return result;
    };

    const signalCounts = {
      unresolvedExactKnownNames: unresolvedKnownGroups.length,
      resolvedDesignationChanges:
        resolvedDesignationChanges.length,
      repeatedVisibleNames: repeatedVisibleNames.length,
      introductionClusters: introductionClusters.length,
      possibleClaimOwnershipMismatches: ownershipSignals.length,
    };
    const request = {
      chapter: options.chapter,
      publishedThroughChapter: book.publishedThroughChapter,
      readerThroughChapter: book.readerThroughChapter,
      sourceBlockCount: blockRows.length,
      visibleTopicCount: preferred.size,
      currentChapterClaimCount: currentChapterClaims.length,
      currentChapterResolutionCount: resolutions.length,
      signalCounts,
      task:
        "Audit this chapter's final private corpus state. Investigate every material signal with tools and return only supported findings.",
    };

    const modelAttempt = await retryTransientModelOperation(
      (retryIndex) => {
        activeAttempt = retryIndex + 1;
        exposure.entityIds.clear();
        exposure.claimIds.clear();
        exposure.blockIds.clear();
        exposure.inspectedSourceBlockIds.clear();
        return structuredAgentChat(
          config,
          chapterReviewWireOutputSchema,
          [
            { role: "system", content: reviewSystemPrompt },
            {
              role: "user",
              content: JSON.stringify({
                chapter: 7,
                sourceBlockCount: 10,
                visibleTopicCount: 5,
                currentChapterClaimCount: 4,
                currentChapterResolutionCount: 3,
                signalCounts: {
                  unresolvedExactKnownNames: 0,
                  resolvedDesignationChanges: 1,
                  repeatedVisibleNames: 0,
                  introductionClusters: 0,
                  possibleClaimOwnershipMismatches: 0,
                },
                task:
                  "Demonstrate only the required final response shape. Do not call tools for this demonstration.",
              }),
            },
            {
              role: "assistant",
              content: JSON.stringify({
                assessment: "reader_ready_with_warnings",
                findings: [
                  {
                    type: "name_promotion",
                    severity: "medium",
                    summary:
                      "A newly learned proper name remains secondary.",
                    reasoning:
                      "The exact source introduces the proper name for the previously vague topic.",
                    action: "promote_name",
                    confidence: 0.9,
                    entityId:
                      "00000000-0000-4000-8000-000000000001",
                    entityIds: [],
                    claimIds: [],
                    evidence: [
                      {
                        blockId: "b1",
                        quote: "her brother, Rowan",
                      },
                    ],
                  },
                ],
                reviewedSignals: ["resolved designation change"],
                limitations: [],
              }),
            },
            { role: "user", content: JSON.stringify(request) },
          ],
          reviewToolDefinitions,
          executeTool,
          {
            operation: "audit_chapter_review",
            maxTurns: 48,
            maxCallsPerToolSignature: 2,
            seed: 42 + retryIndex,
            onTrace: (event) =>
              agentTraces.push({
                ...event,
                attempt: activeAttempt,
              }),
          },
        ).catch((error) => {
          attemptFailures.push({
            attempt: activeAttempt,
            error:
              error instanceof Error ? error.message : "UNKNOWN",
          });
          throw error;
        });
      },
      { operation: "chapter_review_probe" },
    ).then(
      (result) => ({ result, error: null }),
      (error: unknown) => ({
        result: null,
        error: error instanceof Error ? error.message : "UNKNOWN",
      }),
    );

    const toolCallsByName = Object.fromEntries(
      [...groupBy(traces, (trace) => trace.name).entries()].map(
        ([name, values]) => [name, values.length],
      ),
    );
    const corpusLookupCallsByName = Object.fromEntries(
      [
        ...groupBy(
          corpusLookupTraces,
          (trace) => trace.toolName,
        ).entries(),
      ].map(([name, values]) => [name, values.length]),
    );
    const toolPayloads = options.includeToolPayloads
      ? {
          agent: agentTraces,
          reviewer: traces,
          corpusLookups: corpusLookupTraces,
        }
      : undefined;

    if (!modelAttempt.result) {
      return {
        status: "model_failed" as const,
        chapter: options.chapter,
        model: chatModelIdentity(config).model,
        error: modelAttempt.error,
        attemptFailures,
        counts: {
          sourceBlocks: blockRows.length,
          visibleTopics: preferred.size,
          chapterClaims: currentChapterClaims.length,
          resolutionDecisions: resolutions.length,
          modelAttempts: activeAttempt,
          reviewerToolCalls: traces.length,
          corpusLookupCalls: corpusLookupTraces.length,
          finalAttemptInspectedSourceBlocks:
            exposure.inspectedSourceBlockIds.size,
          modelFindings: 0,
          acceptedFindings: 0,
          rejectedFindings: 0,
        },
        signalCounts,
        toolCallsByName,
        corpusLookupCallsByName,
        acceptedFindings: [],
        rejectedFindings: [],
        tools: toolPayloads,
      };
    }
    const modelOutput = modelAttempt.result;

    const normalizedFindings = modelOutput.findings.map((finding) =>
      chapterReviewFindingSchema.parse({
        issueType: finding.type,
        severity: finding.severity,
        summary: finding.summary,
        rationale: finding.reasoning,
        recommendedAction: finding.action,
        confidence: finding.confidence,
        entityIds: [
          ...new Set([
            ...finding.entityIds,
            ...(finding.entityId ? [finding.entityId] : []),
          ]),
        ],
        claimIds: finding.claimIds,
        evidence: finding.evidence,
      }),
    );
    const validated = validateReviewFindings({
      findings: normalizedFindings,
      exposedEntityIds: exposure.entityIds,
      exposedClaimIds: exposure.claimIds,
      inspectedSourceBlockIds: exposure.inspectedSourceBlockIds,
      sourceByBlockId,
    });
    const acceptedFindings = validated
      .filter((entry) => entry.valid)
      .map((entry) => entry.finding);
    const rejectedFindings = validated
      .filter((entry) => !entry.valid)
      .map((entry) => ({
        finding: entry.finding,
        problems: entry.problems,
      }));
    return {
      status: "completed" as const,
      chapter: options.chapter,
      model: chatModelIdentity(config).model,
      assessment: modelOutput.assessment,
      reviewedSignals: modelOutput.reviewedSignals,
      limitations: modelOutput.limitations,
      counts: {
        sourceBlocks: blockRows.length,
        visibleTopics: preferred.size,
        chapterClaims: currentChapterClaims.length,
        resolutionDecisions: resolutions.length,
        modelAttempts: activeAttempt,
        reviewerToolCalls: traces.length,
        corpusLookupCalls: corpusLookupTraces.length,
        finalAttemptInspectedSourceBlocks:
          exposure.inspectedSourceBlockIds.size,
        modelFindings: normalizedFindings.length,
        acceptedFindings: acceptedFindings.length,
        rejectedFindings: rejectedFindings.length,
      },
      signalCounts,
      toolCallsByName,
      corpusLookupCallsByName,
      acceptedFindings,
      rejectedFindings,
      attemptFailures,
      tools: toolPayloads,
    };
  } finally {
    await connection.end();
  }
}
