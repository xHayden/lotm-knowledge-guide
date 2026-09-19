import {
  books,
  createDatabase,
  entityResolutionDecisions,
  extractionWorkItems,
  historianToolInvocations,
  ingestionRuns,
} from "@lotm/db";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  lte,
} from "drizzle-orm";
import { z } from "zod";
import type { IngestionConfig } from "../config";

const candidateCardSchema = z.object({
  candidateHandle: z.string(),
  source: z.enum(["prior_chapter", "current_chapter"]),
  name: z.string(),
  matchedDesignation: z.string().nullable().optional(),
  kind: z.string(),
  firstKnownChapter: z.number().nullable(),
  exactMatch: z.boolean(),
  lexicalMatch: z.boolean(),
  nameContainment: z.boolean().optional(),
  sameEvidence: z.boolean().optional(),
  semanticDistance: z.number().nullable(),
  excerpt: z.string(),
});

interface ResolutionAuditRow {
  runId: string;
  runState: string;
  runCreatedAt: Date;
  candidateToolInvocationId: string;
  chapter: number;
  referentCandidateId: string;
  proposedName: string;
  proposedKind: string;
  blockId: string;
  evidenceQuote: string;
  candidateSet: unknown[];
  decision: "existing" | "new" | "unresolved";
  designationKind: string | null;
  reasonCode: string;
  selectedCandidateHandle: string | null;
  selectedRef: string | null;
  selectedEntityId: string | null;
  resolverCacheHit: boolean;
}

interface ToolAuditRow {
  id: string;
  runId: string;
  boundaryChapter: number;
  toolName: string;
  origin: string;
  arguments: unknown;
  result: unknown;
  resultCount: number;
  cacheHit: boolean;
  createdAt: Date;
}

interface ClaimRevisionAuditRow {
  runId: string;
  chapter: number;
  state: string;
  candidateCount: number;
  acceptedCount: number;
  auditPayload: unknown;
}

export type ResolutionAuditDetailMode =
  | "noteworthy"
  | "suspects"
  | "all";

export interface ResolutionAuditView {
  detailMode?: ResolutionAuditDetailMode;
  includeToolPayloads?: boolean;
}

function normalizeCandidateName(value: string) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();
}

function parsedCandidates(row: ResolutionAuditRow) {
  const proposedName = normalizeCandidateName(row.proposedName);
  return row.candidateSet.flatMap((candidate) => {
    const parsed = candidateCardSchema.safeParse(candidate);
    if (!parsed.success) return [];
    const candidateName = normalizeCandidateName(parsed.data.name);
    const nameContainment =
      parsed.data.nameContainment ??
      (proposedName.length > 0 &&
        candidateName.length > 0 &&
        proposedName !== candidateName &&
        (proposedName.includes(candidateName) ||
          candidateName.includes(proposedName)));
    return [{
      ...parsed.data,
      nameContainment,
    }];
  });
}

function candidateEntityRefs(tool: ToolAuditRow | undefined) {
  if (!tool?.result || typeof tool.result !== "object") {
    return new Set<string>();
  }
  const result = tool.result as Record<string, unknown>;
  if (!Array.isArray(result.candidates)) {
    return new Set<string>();
  }
  return new Set(
    result.candidates.flatMap((candidate) => {
      if (!candidate || typeof candidate !== "object") return [];
      const entityRef = (candidate as Record<string, unknown>)
        .entityRef;
      return typeof entityRef === "string" ? [entityRef] : [];
    }),
  );
}

function toolEntityRef(tool: ToolAuditRow) {
  if (!tool.arguments || typeof tool.arguments !== "object") {
    return null;
  }
  const entityRef = (
    tool.arguments as Record<string, unknown>
  ).entityRef;
  return typeof entityRef === "string" ? entityRef : null;
}

function toolPayload(tool: ToolAuditRow) {
  return {
    id: tool.id,
    toolName: tool.toolName,
    origin: tool.origin,
    arguments: tool.arguments,
    result: tool.result,
    resultCount: tool.resultCount,
    cacheHit: tool.cacheHit,
    createdAt: tool.createdAt,
  };
}

export function summarizeEntityResolutionAudit(
  rows: readonly ResolutionAuditRow[],
  tools: readonly ToolAuditRow[],
  view: ResolutionAuditView = {},
  revisionRows: readonly ClaimRevisionAuditRow[] = [],
) {
  const detailMode = view.detailMode ?? "noteworthy";
  const toolsById = new Map(tools.map((tool) => [tool.id, tool]));
  const chapterNumbers = [
    ...new Set(rows.map((row) => row.chapter)),
  ].sort((left, right) => left - right);
  const chapters = chapterNumbers.map((chapter) => {
    const chapterRows = rows.filter((row) => row.chapter === chapter);
    const runId = chapterRows[0]?.runId ?? "";
    const chapterTools = tools.filter((tool) => tool.runId === runId);
    const details = chapterRows.flatMap((row) => {
      const candidates = parsedCandidates(row);
      const selected = candidates.find(
        (candidate) =>
          candidate.candidateHandle ===
          row.selectedCandidateHandle,
      );
      const selectionIntegrity =
        row.decision !== "existing" || selected !== undefined;
      const exactCandidateConflict =
        row.decision !== "existing" &&
        candidates.some((candidate) => candidate.exactMatch);
      const containmentCandidateConflict =
        row.decision !== "existing" &&
        candidates.some((candidate) => candidate.nameContainment);
      const suspicious =
        row.reasonCode !== "model_decision" ||
        !selectionIntegrity ||
        exactCandidateConflict ||
        containmentCandidateConflict;
      const noteworthy =
        detailMode === "all" ||
        (detailMode === "suspects"
          ? suspicious
          : suspicious ||
            row.decision === "unresolved");
      const candidateLookup = toolsById.get(
        row.candidateToolInvocationId,
      );
      const includeCandidateLookup =
        view.includeToolPayloads && candidateLookup;
      const lookupEntityRefs =
        candidateEntityRefs(candidateLookup);
      const candidateExpansions = view.includeToolPayloads
        ? chapterTools
            .filter((tool) => {
              if (tool.origin !== "model") return false;
              const entityRef = toolEntityRef(tool);
              return (
                entityRef !== null &&
                lookupEntityRefs.has(entityRef)
              );
            })
            .map(toolPayload)
        : undefined;
      if (!noteworthy) return [];
      return [{
        referentCandidateId: row.referentCandidateId,
        proposedName: row.proposedName,
        proposedKind: row.proposedKind,
        blockId: row.blockId,
        evidenceQuote: row.evidenceQuote,
        decision: row.decision,
        designationKind: row.designationKind,
        reasonCode: row.reasonCode,
        selectedCandidateHandle: row.selectedCandidateHandle,
        selectedRef: row.selectedRef,
        selectedEntityId: row.selectedEntityId,
        selectedCandidate: selected ?? null,
        selectionIntegrity,
        auditSignals: {
          nonModelOutcome: row.reasonCode !== "model_decision",
          invalidSelection: !selectionIntegrity,
          exactCandidateConflict,
          containmentCandidateConflict,
        },
        candidates:
          detailMode === "all" ||
          detailMode === "suspects" ||
          view.includeToolPayloads
            ? candidates
            : undefined,
        candidateLookup: includeCandidateLookup
          ? toolPayload(candidateLookup)
          : undefined,
        candidateExpansions,
      }];
    });
    const candidateSets = chapterRows.map(parsedCandidates);
    const decisionCount = (decision: ResolutionAuditRow["decision"]) =>
      chapterRows.filter((row) => row.decision === decision).length;
    const toolCount = (name: string) =>
      chapterTools.filter((tool) => tool.toolName === name).length;
    const invalidSelections = details.filter(
      (detail) => !detail.selectionIntegrity,
    ).length;
    const exactCandidateConflicts = chapterRows.filter((row) => {
      if (row.decision === "existing") return false;
      return parsedCandidates(row).some(
        (candidate) => candidate.exactMatch,
      );
    }).length;
    const containmentCandidateConflicts = chapterRows.filter((row) => {
      if (row.decision === "existing") return false;
      return parsedCandidates(row).some(
        (candidate) => candidate.nameContainment,
      );
    }).length;
    const decisionOmissions = chapterRows.filter(
      (row) => row.reasonCode === "decision_omitted",
    ).length;
    const suspiciousOutcomes = chapterRows.filter((row) => {
      const candidates = parsedCandidates(row);
      const validSelection =
        row.decision !== "existing" ||
        candidates.some(
          (candidate) =>
            candidate.candidateHandle ===
            row.selectedCandidateHandle,
        );
      return (
        row.reasonCode !== "model_decision" ||
        !validSelection ||
        (row.decision !== "existing" &&
          candidates.some(
            (candidate) =>
              candidate.exactMatch ||
              candidate.nameContainment,
          ))
      );
    }).length;
    return {
      chapter,
      runId,
      runState: chapterRows[0]?.runState ?? "unknown",
      referents: chapterRows.length,
      existing: decisionCount("existing"),
      created: decisionCount("new"),
      unresolved: decisionCount("unresolved"),
      nonModelOutcomes: chapterRows.filter(
        (row) => row.reasonCode !== "model_decision",
      ).length,
      invalidSelections,
      decisionOmissions,
      exactCandidateConflicts,
      containmentCandidateConflicts,
      suspiciousOutcomes,
      resolverCacheHits: chapterRows.filter(
        (row) => row.resolverCacheHit,
      ).length,
      candidateCards: candidateSets.reduce(
        (total, candidates) => total + candidates.length,
        0,
      ),
      priorCandidateCards: candidateSets.reduce(
        (total, candidates) =>
          total +
          candidates.filter(
            (candidate) => candidate.source === "prior_chapter",
          ).length,
        0,
      ),
      currentCandidateCards: candidateSets.reduce(
        (total, candidates) =>
          total +
          candidates.filter(
            (candidate) => candidate.source === "current_chapter",
          ).length,
        0,
      ),
      emptyCandidateSets: candidateSets.filter(
        (candidates) => candidates.length === 0,
      ).length,
      candidateLookups: toolCount("search_prior_entities"),
      factExpansions: toolCount("get_prior_entity_facts"),
      neighborExpansions: toolCount("get_prior_neighbors"),
      modelToolCalls: chapterTools.filter(
        (tool) => tool.origin === "model",
      ).length,
      emptyToolResults: chapterTools.filter(
        (tool) => tool.resultCount === 0,
      ).length,
      toolCacheHits: chapterTools.filter((tool) => tool.cacheHit)
        .length,
      lookupDecisionDifference:
        toolCount("search_prior_entities") - chapterRows.length,
      details,
      claimRevisionReviews: view.includeToolPayloads
        ? revisionRows.filter((row) => row.runId === runId && row.chapter === chapter)
        : undefined,
    };
  });
  return {
    through: chapterNumbers.at(-1) ?? 0,
    chapters,
    totals: {
      chaptersAudited: chapters.length,
      referents: chapters.reduce(
        (total, chapter) => total + chapter.referents,
        0,
      ),
      existing: chapters.reduce(
        (total, chapter) => total + chapter.existing,
        0,
      ),
      created: chapters.reduce(
        (total, chapter) => total + chapter.created,
        0,
      ),
      unresolved: chapters.reduce(
        (total, chapter) => total + chapter.unresolved,
        0,
      ),
      nonModelOutcomes: chapters.reduce(
        (total, chapter) => total + chapter.nonModelOutcomes,
        0,
      ),
      invalidSelections: chapters.reduce(
        (total, chapter) => total + chapter.invalidSelections,
        0,
      ),
      decisionOmissions: chapters.reduce(
        (total, chapter) => total + chapter.decisionOmissions,
        0,
      ),
      exactCandidateConflicts: chapters.reduce(
        (total, chapter) =>
          total + chapter.exactCandidateConflicts,
        0,
      ),
      containmentCandidateConflicts: chapters.reduce(
        (total, chapter) =>
          total + chapter.containmentCandidateConflicts,
        0,
      ),
      suspiciousOutcomes: chapters.reduce(
        (total, chapter) => total + chapter.suspiciousOutcomes,
        0,
      ),
      candidateLookups: chapters.reduce(
        (total, chapter) => total + chapter.candidateLookups,
        0,
      ),
      factExpansions: chapters.reduce(
        (total, chapter) => total + chapter.factExpansions,
        0,
      ),
      neighborExpansions: chapters.reduce(
        (total, chapter) => total + chapter.neighborExpansions,
        0,
      ),
    },
  };
}

export async function auditEntityResolution(
  config: IngestionConfig,
  options: {
    through?: number;
    chapter?: number;
    includeDetails?: boolean;
    detailMode?: ResolutionAuditDetailMode;
    includeToolPayloads?: boolean;
  } = {},
) {
  if (
    options.includeToolPayloads &&
    options.chapter === undefined
  ) {
    throw new Error(
      "RESOLUTION_AUDIT_TOOL_PAYLOADS_REQUIRE_CHAPTER",
    );
  }
  const { db, connection } = createDatabase(config.DATABASE_URL);
  try {
    const [book] = await db
      .select({ id: books.id })
      .from(books)
      .where(eq(books.slug, config.BOOK_SLUG))
      .limit(1);
    if (!book) throw new Error("RESOLUTION_AUDIT_BOOK_UNAVAILABLE");
    const chapterCondition =
      options.chapter !== undefined
        ? eq(entityResolutionDecisions.currentChapter, options.chapter)
        : options.through !== undefined
          ? lte(
              entityResolutionDecisions.currentChapter,
              options.through,
            )
          : undefined;
    const allRows = await db
      .select({
        runId: entityResolutionDecisions.ingestionRunId,
        runState: ingestionRuns.state,
        runCreatedAt: ingestionRuns.createdAt,
        candidateToolInvocationId:
          entityResolutionDecisions.candidateToolInvocationId,
        chapter: entityResolutionDecisions.currentChapter,
        referentCandidateId:
          entityResolutionDecisions.referentCandidateId,
        proposedName: entityResolutionDecisions.proposedName,
        proposedKind: entityResolutionDecisions.proposedKind,
        blockId: entityResolutionDecisions.blockId,
        evidenceQuote: entityResolutionDecisions.evidenceQuote,
        candidateSet: entityResolutionDecisions.candidateSet,
        decision: entityResolutionDecisions.decision,
        designationKind:
          entityResolutionDecisions.designationKind,
        reasonCode: entityResolutionDecisions.reasonCode,
        selectedCandidateHandle:
          entityResolutionDecisions.selectedCandidateHandle,
        selectedRef: entityResolutionDecisions.selectedRef,
        selectedEntityId: entityResolutionDecisions.selectedEntityId,
        resolverCacheHit:
          entityResolutionDecisions.resolverCacheHit,
      })
      .from(entityResolutionDecisions)
      .innerJoin(
        ingestionRuns,
        eq(
          ingestionRuns.id,
          entityResolutionDecisions.ingestionRunId,
        ),
      )
      .where(
        and(
          eq(entityResolutionDecisions.bookId, book.id),
          chapterCondition,
        ),
      )
      .orderBy(
        asc(entityResolutionDecisions.currentChapter),
        desc(ingestionRuns.createdAt),
        asc(entityResolutionDecisions.createdAt),
      );
    const latestRunByChapter = new Map<number, string>();
    for (const row of allRows) {
      if (!latestRunByChapter.has(row.chapter)) {
        latestRunByChapter.set(row.chapter, row.runId);
      }
    }
    const rows = allRows.filter(
      (row) =>
        latestRunByChapter.get(row.chapter) === row.runId,
    );
    const runIds = [...new Set(rows.map((row) => row.runId))];
    const tools =
      runIds.length === 0
        ? []
        : await db
            .select({
              id: historianToolInvocations.id,
              runId: historianToolInvocations.ingestionRunId,
              boundaryChapter:
                historianToolInvocations.boundaryChapter,
              toolName: historianToolInvocations.toolName,
              origin: historianToolInvocations.origin,
              arguments: historianToolInvocations.arguments,
              result: historianToolInvocations.result,
              resultCount: historianToolInvocations.resultCount,
              cacheHit: historianToolInvocations.cacheHit,
              createdAt: historianToolInvocations.createdAt,
            })
            .from(historianToolInvocations)
            .where(
              inArray(
                historianToolInvocations.ingestionRunId,
                runIds,
              ),
            );
    const revisionRows = options.includeToolPayloads && runIds.length > 0
      ? await db.select({
          runId: extractionWorkItems.ingestionRunId,
          chapter: extractionWorkItems.chapter,
          state: extractionWorkItems.state,
          candidateCount: extractionWorkItems.candidateCount,
          acceptedCount: extractionWorkItems.acceptedCount,
          auditPayload: extractionWorkItems.auditPayload,
        }).from(extractionWorkItems).where(and(
          eq(extractionWorkItems.bookId, book.id),
          eq(extractionWorkItems.chapter, options.chapter!),
          eq(extractionWorkItems.protocol, "claim_ownership"),
          inArray(extractionWorkItems.ingestionRunId, runIds),
        ))
      : [];
    return summarizeEntityResolutionAudit(
      rows,
      tools,
      {
        detailMode:
          options.detailMode ??
          (options.includeDetails ? "all" : "noteworthy"),
        includeToolPayloads:
          options.includeToolPayloads ?? false,
      },
      revisionRows,
    );
  } finally {
    await connection.end();
  }
}
