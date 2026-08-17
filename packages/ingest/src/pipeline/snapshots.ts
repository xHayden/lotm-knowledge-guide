import { randomUUID } from "node:crypto";
import {
  artifactDependencies,
  activeClaimSql,
  books,
  claimAdjudications,
  createDatabase,
  createReaderScope,
  documents,
  entityNames,
  entityPresentationBuilds,
  entityPresentations,
  entitySnapshots,
  getEntityPage,
  ingestionRuns,
  isIdentityPredicate,
  loadVisiblePreferredNameRows,
  observations,
  readerIdentityPolicyFingerprint,
  readerTitleFallback,
  relationshipObservations,
  selectReaderPresentationDirective,
  structuredObservations,
  type ReaderEntityPage,
} from "@lotm/db";
import { and, desc, eq, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { IngestionConfig } from "../config";
import {
  editorialDemonstrationGuide,
  presentationDemonstrationGuide,
} from "../prompts/demonstrations";
import { cachedJsonArtifact } from "../lib/cache";
import { modelUsageLedger } from "./model-usage";
import {
  moduleSourceFingerprint,
  sha256,
} from "../lib/hash";
import {
  containmentSimilarity,
  editorialPolicyModuleUrl,
  hasDefinitionFirstEditorialLead,
  hasDirectQuotation,
  hasEpisodicEditorialLead,
  hasEditorialMetaProse,
  hasInternalCitationMarkers,
  hasWeakEditorialLead,
  maximumEditorialSummaryLength,
  mentionsTopicName,
  renderDirectIdentityProposition,
  statementDefinesSubject,
  stripAttestedQuotationMarks,
  stripInternalCitationMarkers,
} from "@lotm/editorial";
import {
  chatModelIdentity,
  structuredChat,
  structuredOutputProtocolVersion,
} from "./ollama";
import {
  ensureCurrentPrompt,
  ensureModelConfiguration,
} from "./provenance";
import { validatedReplacementPublication } from "./publication";

const snapshotCacheDirectory = new URL(
  "../../../../.data/snapshot-cache/",
  import.meta.url,
);
export const editorialRequestTimeoutMs = 2 * 60_000;
export const editorialStructuredRepairAttempts = 0;
export const entityArticleProjection = "entity-article";
export const entityPresentationProjection = "entity-presentation";

export function editorialPolicyDependencyFingerprint() {
  return moduleSourceFingerprint(editorialPolicyModuleUrl);
}

function reportSnapshotProgress(
  event: Record<string, unknown>,
) {
  process.stdout.write(`${JSON.stringify(event)}\n`);
}

function snapshotFailureCauseChain(error: unknown) {
  const chain: unknown[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (
    current !== undefined &&
    current !== null &&
    !seen.has(current)
  ) {
    chain.push(current);
    seen.add(current);
    current =
      typeof current === "object" && "cause" in current
        ? current.cause
        : undefined;
  }
  return chain;
}

function snapshotFailureRecord(value: unknown) {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

function snapshotFailureName(value: unknown) {
  const record = snapshotFailureRecord(value);
  const declaredName =
    typeof record?.name === "string" && record.name.length > 0
      ? record.name
      : null;
  const constructorName =
    typeof record?.constructor === "function" &&
    typeof record.constructor.name === "string" &&
    record.constructor.name.length > 0
      ? record.constructor.name
      : null;
  if (declaredName && declaredName !== "Error") {
    return declaredName;
  }
  if (constructorName && constructorName !== "Object") {
    return constructorName;
  }
  return declaredName ?? typeof value;
}

function snapshotFailureMessage(value: unknown) {
  const record = snapshotFailureRecord(value);
  if (
    typeof record?.message === "string" &&
    record.message.length > 0
  ) {
    return record.message;
  }
  try {
    return String(value);
  } catch {
    return "[unprintable thrown value]";
  }
}

export interface SnapshotFailureTraceEntry {
  depth: number;
  name: string;
  message: string;
  stack: string | null;
  metadata: Record<string, string | number | boolean | null>;
}

const snapshotFailureMetadataKeys = [
  "code",
  "detail",
  "hint",
  "severity",
  "schema_name",
  "table_name",
  "column_name",
  "data_type_name",
  "constraint_name",
  "position",
  "file",
  "line",
  "routine",
] as const;

/**
 * Complete causal hierarchy for the private compiler log. The durable run row
 * keeps a bounded diagnostic code; this trace retains the library wrapper,
 * underlying error, stacks, and database metadata needed to diagnose it.
 */
export function snapshotFailureTrace(
  error: unknown,
): SnapshotFailureTraceEntry[] {
  return snapshotFailureCauseChain(error).map((value, depth) => {
    const record = snapshotFailureRecord(value);
    const metadata = Object.fromEntries(
      snapshotFailureMetadataKeys.flatMap((key) => {
        const field = record?.[key];
        return typeof field === "string" ||
          typeof field === "number" ||
          typeof field === "boolean" ||
          field === null
          ? [[key, field] as const]
          : [];
      }),
    );
    return {
      depth,
      name: snapshotFailureName(value),
      message: snapshotFailureMessage(value),
      stack:
        typeof record?.stack === "string"
          ? record.stack
          : null,
      metadata,
    };
  });
}

function reportPrivateSnapshotFailure(input: {
  chapter: number;
  entityId: string;
  item: number;
  items: number;
  diagnosticCode: string;
  error: unknown;
}) {
  try {
    process.stderr.write(
      `${JSON.stringify({
        stage: "snapshot_failure_private",
        chapter: input.chapter,
        entityId: input.entityId,
        item: input.item,
        items: input.items,
        diagnosticCode: input.diagnosticCode,
        failureTrace: snapshotFailureTrace(input.error),
      })}\n`,
    );
  } catch {
    // Diagnostics observe the failure. They cannot mask it or change the
    // snapshot's durable state.
  }
}

export function safeSnapshotFailureCode(error: unknown) {
  for (const current of snapshotFailureCauseChain(error)) {
    if (current instanceof z.ZodError) {
      return "SNAPSHOT_INTERNAL_SCHEMA_INVALID";
    }
    const record = snapshotFailureRecord(current);
    const message =
      typeof record?.message === "string"
        ? record.message
        : null;
    if (message && /^[A-Z0-9_:.-]+$/.test(message)) {
      return message;
    }
    const name = snapshotFailureName(current);
    if (
      name === "PostgresError" ||
      name === "DrizzleQueryError" ||
      name === "DrizzleError"
    ) {
      return "SNAPSHOT_DATABASE_FAILURE";
    }
    if (current instanceof TypeError) {
      return "SNAPSHOT_TYPE_ERROR";
    }
    if (current instanceof RangeError) {
      return "SNAPSHOT_RANGE_ERROR";
    }
  }
  return "SNAPSHOT_UNCLASSIFIED_FAILURE";
}

/**
 * SNAPSHOT_PRESENTATION_NAME_MISSING previously surfaced only on the private
 * stderr diagnostics channel, so an entity whose publication failed there
 * could end a run with zero published snapshots and no public trace (7/308
 * entities in the 50/50 run). The failure now ALSO emits a public counted
 * stage line. Codes compose mechanically as colon-joined segments
 * (SNAPSHOT_PUBLICATION:SNAPSHOT_PRESENTATION_NAME_MISSING), so segment
 * equality — not substring matching — identifies the class.
 */
export function isPresentationNameMissingFailure(
  diagnosticCode: string,
): boolean {
  return diagnosticCode
    .split(":")
    .includes("SNAPSHOT_PRESENTATION_NAME_MISSING");
}

export function readerTextMentionsName(text: string, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(^|[^\\p{Letter}\\p{Number}])${escaped}([^\\p{Letter}\\p{Number}]|$)`,
    "iu",
  ).test(text);
}

export const editorialRealizationBatchSchema = z.object({
  realizations: z
    .array(
      z.tuple([
        z.number().int().nonnegative(),
        z.string().trim().min(1).max(900),
      ]),
    )
    .min(1)
    .max(6),
});

export function bindEditorialRealizations(
  value: z.infer<typeof editorialRealizationBatchSchema>,
  plannedClaimIndexGroups: ReadonlyArray<readonly number[]>,
  summaryLengthCap: number = maximumEditorialSummaryLength,
) {
  const realizations = new Map<number, string>();
  let invalid = false;
  for (const [unitIndex, text] of value.realizations) {
    if (
      unitIndex < 0 ||
      unitIndex >= plannedClaimIndexGroups.length ||
      realizations.has(unitIndex)
    ) {
      invalid = true;
      continue;
    }
    realizations.set(unitIndex, text);
  }
  if (
    invalid ||
    realizations.size !== plannedClaimIndexGroups.length
  ) {
    throw new Error("EDITORIAL_REALIZATION_CARDINALITY_INVALID");
  }
  const sentences = plannedClaimIndexGroups.map((claimIndexes, unitIndex) => ({
    text: realizations.get(unitIndex) ?? "",
    claimIndexes: [...claimIndexes],
  }));
  const combinedLength = sentences.reduce(
    (length, sentence, index) =>
      length + sentence.text.length + (index > 0 ? 1 : 0),
    0,
  );
  if (combinedLength > summaryLengthCap) {
    throw new Error("EDITORIAL_REALIZATION_TOO_LONG");
  }
  return { sentences };
}

export function compileEditorialRealizationClaimGroups(
  selections: ReadonlyArray<{
    claimIndex: number;
    editorialClass: "stable" | "episodic";
  }>,
  contextualClaimIndexes: ReadonlySet<number>,
  maximumUnitClaims = 2,
) {
  const groups: Array<{
    editorialClass: "stable" | "episodic";
    claimIndexes: number[];
  }> = [];
  for (const selection of selections) {
    const previous = groups.at(-1);
    if (
      selection.editorialClass === "stable" &&
      previous?.editorialClass === "stable" &&
      previous.claimIndexes.length < maximumUnitClaims &&
      !contextualClaimIndexes.has(selection.claimIndex) &&
      previous.claimIndexes.every(
        (claimIndex) => !contextualClaimIndexes.has(claimIndex),
      )
    ) {
      previous.claimIndexes.push(selection.claimIndex);
      continue;
    }
    groups.push({
      editorialClass: selection.editorialClass,
      claimIndexes: [selection.claimIndex],
    });
  }
  return groups.map((group) => group.claimIndexes);
}

export const editorialGroundingVerificationFormatSchema = z.object({
  supported: z.boolean(),
});

export const editorialGroundingVerificationSchema = z.preprocess(
  (value) => {
    if (typeof value === "boolean") return { supported: value };
    if (typeof value !== "string") return value;
    const normalized = value.trim().toLocaleLowerCase();
    if (normalized === "supported" || normalized === "true") {
      return { supported: true };
    }
    if (normalized === "unsupported" || normalized === "false") {
      return { supported: false };
    }
    return value;
  },
  editorialGroundingVerificationFormatSchema,
);

// Batched form of the per-sentence grounding verifier: one call judges an ordered
// array of atomic sentences and returns exactly one verdict per input sentence.
// Same semantic checks as the single-sentence verifier; the caller enforces exact
// cardinality (fail-closed) so a missing/extra verdict makes the summary
// unsupported. Gated behind EDITORIAL_VERIFIER_BATCH.
export const editorialGroundingBatchVerificationFormatSchema = z.object({
  verdicts: z.array(
    z.object({
      sentenceIndex: z.number().int().nonnegative(),
      supported: z.boolean(),
    }),
  ),
});

export const editorialGroundingBatchVerificationSchema = z.preprocess(
  (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return value;
    }
    const record = value as Record<string, unknown>;
    const rawVerdicts = Array.isArray(record.verdicts)
      ? record.verdicts
      : [];
    return {
      verdicts: rawVerdicts.map((verdict) => {
        if (!verdict || typeof verdict !== "object") return verdict;
        const entry = verdict as Record<string, unknown>;
        if (typeof entry.supported === "string") {
          const normalized = entry.supported.trim().toLocaleLowerCase();
          return {
            ...entry,
            supported:
              normalized === "true" || normalized === "supported",
          };
        }
        return entry;
      }),
    };
  },
  editorialGroundingBatchVerificationFormatSchema,
);

// Over-long ranked lists are CLAMPED, not rejected: the task text promises
// "trusted code bounds the final selection", editorial calls run with zero
// repair attempts, and a deep-slate planner (120 candidates) readily ranks
// past the cap — rejecting the whole proposal for over-ranking dropped the
// entire model path to the deterministic fallback (battery: Klein rich arm,
// EPISODICCLAIMINDEXES TOO_BIG 3/3). Keeping the head of the ranked list is
// the contract, mechanically.
const clampedIndexArray = z.preprocess(
  (value) => (Array.isArray(value) ? value.slice(0, 32) : value),
  z.array(z.number().int().nonnegative()).max(32),
);
export const editorialPlanProposalSchema = z.object({
  stableClaimIndexes: clampedIndexArray,
  episodicClaimIndexes: clampedIndexArray,
});

export const maximumEditorialPlanSelections = 6;
const maximumEditorialPlanCoreSelections = 4;

export interface EditorialPlanBudgets {
  selections: number;
  core: number;
}

export const defaultEditorialPlanBudgets: EditorialPlanBudgets = {
  selections: maximumEditorialPlanSelections,
  core: maximumEditorialPlanCoreSelections,
};

/**
 * EDITORIAL_RICH_SUMMARY: the fixed 6-unit budget forces a 155-chapter
 * protagonist into the same lead as a one-scene shopkeeper, so the planner
 * fills it with recent surface facts. Scale the unit budget with the ownable
 * claim mass (deterministic; the model still chooses WHICH claims fill it).
 * Rich-off returns the legacy constants byte-for-byte.
 */
export function editorialPlanBudgetsFor(
  claimCount: number,
  richSummary: boolean,
): EditorialPlanBudgets {
  if (!richSummary) return defaultEditorialPlanBudgets;
  return {
    selections: Math.min(
      14,
      maximumEditorialPlanSelections + Math.floor(claimCount / 25),
    ),
    // Core stays at the legacy 4 even in rich mode: core units are the
    // must-cover set the summary-coverage validator enforces, and raising it
    // to 8 doubled CORE_PLAN_OMITTED hard-failures in the battery (Dunn 3/3,
    // Audrey 1/3). Richness comes from MORE SUPPORTING units and larger
    // multi-claim units, not more mandatory ones.
    core: maximumEditorialPlanCoreSelections,
  };
}

/** Unit size bound for compileEditorialRealizationClaimGroups (rich: 4). */
export function editorialUnitClaimBound(richSummary: boolean) {
  return richSummary ? 4 : 2;
}

/**
 * Deterministic bounded planning slate (EDITORIAL_RICH_SUMMARY). The planner
 * packet previously carried the ENTIRE ownable claim history — 1,500+ claims
 * for a ch155 protagonist, 50-90k input tokens against the 120s editorial
 * timeout, so content selection ALWAYS timed out for deep entities and every
 * deep summary silently fell back to the 4-claim deterministic path (47
 * planner-timeout fallbacks in the to600 run log). Selection is code's job:
 * cap what the planner reads, stratified for arc coverage so early-span
 * facts survive alongside recent ones. Order within the slate preserves the
 * original claim order (the planner's claimIndexes are positions in what it
 * sees). Legacy arm returns the slate unchanged (the known-broken unbounded
 * behavior, byte-for-byte).
 */
export const maximumEditorialPlanningSlate = 120;
export function boundEditorialPlanningSlate<
  T extends { id: string; chapter: number; importance: string },
>(
  claims: readonly T[],
  richSummary: boolean,
  anchors: {
    /** Claims the previous summary cited: the model's accumulated salience. */
    previousSummaryClaimIds?: ReadonlySet<string>;
    /** Current-boundary claims: the new material the model must judge. */
    currentClaimIds?: ReadonlySet<string>;
  } = {},
): T[] {
  if (!richSummary || claims.length <= maximumEditorialPlanningSlate) {
    return [...claims];
  }
  // MODEL-SALIENCE-LED composition (the deterministic stratification below is
  // only the FILL policy for capacity the model has never judged): claims the
  // previous summary cited are the planner's own prior selections — routing
  // them back keeps salience cumulative and model-owned, and lets the model
  // DROP a stale fact deliberately instead of losing it to code exclusion.
  // Current-boundary claims are the new material it must see. Both anchor
  // classes always survive the bound (truncated only in the degenerate case
  // where anchors alone exceed the slate).
  const anchorIds = new Set([
    ...(anchors.previousSummaryClaimIds ?? []),
    ...(anchors.currentClaimIds ?? []),
  ]);
  const importanceRank = { critical: 3, notable: 2, context: 1 } as const;
  const chapters = claims.map((claim) => claim.chapter);
  const minChapter = Math.min(...chapters);
  const span = Math.max(1, Math.max(...chapters) - minChapter);
  const tercileOf = (claim: T) =>
    Math.min(2, Math.floor(((claim.chapter - minChapter) / span) * 3));
  // Stratify: each chapter tercile gets an equal share of the slate, filled
  // by importance (then recency, then stable input order) so a deep entity's
  // origin facts cannot be crowded out by recent volume. Leftover capacity
  // from thin terciles flows to the fullest ones.
  const byTercile: T[][] = [[], [], []];
  claims.forEach((claim) => byTercile[tercileOf(claim)]!.push(claim));
  for (const bucket of byTercile) {
    bucket.sort(
      (left, right) =>
        (importanceRank[right.importance as keyof typeof importanceRank] ?? 0) -
          (importanceRank[left.importance as keyof typeof importanceRank] ?? 0) ||
        right.chapter - left.chapter,
    );
  }
  const selected = new Set<T>();
  for (const claim of claims) {
    if (selected.size >= maximumEditorialPlanningSlate) break;
    if (anchorIds.has(claim.id)) selected.add(claim);
  }
  const remainingCapacity = maximumEditorialPlanningSlate - selected.size;
  const perTercile = Math.floor(remainingCapacity / 3);
  for (const bucket of byTercile) {
    let taken = 0;
    for (const claim of bucket) {
      if (taken >= perTercile) break;
      if (selected.has(claim)) continue;
      selected.add(claim);
      taken += 1;
    }
  }
  const spill = [...byTercile.flat()].filter((claim) => !selected.has(claim));
  spill.sort(
    (left, right) =>
      (importanceRank[right.importance as keyof typeof importanceRank] ?? 0) -
        (importanceRank[left.importance as keyof typeof importanceRank] ?? 0) ||
      right.chapter - left.chapter,
  );
  for (const claim of spill) {
    if (selected.size >= maximumEditorialPlanningSlate) break;
    selected.add(claim);
  }
  // Original input order preserved so claimIndex semantics stay positional.
  return claims.filter((claim) => selected.has(claim));
}

/** Summary length cap (rich: a fuller but still compact lead). */
export function editorialSummaryLengthCap(richSummary: boolean) {
  return richSummary ? 1_600 : maximumEditorialSummaryLength;
}

const editorialPlanSchema = z.object({
  selections: z
    .array(
      z.object({
        claimIndex: z.number().int().nonnegative(),
        editorialClass: z.enum(["stable", "episodic"]),
        priority: z.enum(["core", "supporting"]),
      }),
    )
    .min(1)
    // Absolute shape guard at the rich-arm ceiling; the effective bound is
    // EditorialPlanBudgets (legacy 6 at "0").
    .max(14),
});

type EditorialPlan = z.infer<typeof editorialPlanSchema>;
type EditorialPlanProposal = z.infer<
  typeof editorialPlanProposalSchema
>;

export function editorialPlanIsStructurallyValid(
  plan: EditorialPlan,
  claimCount: number,
  budgets: EditorialPlanBudgets = defaultEditorialPlanBudgets,
) {
  if (plan.selections.length === 0) return false;
  const indexes = plan.selections.map((selection) => selection.claimIndex);
  if (
    new Set(indexes).size !== indexes.length ||
    indexes.some((index) => index < 0 || index >= claimCount)
  ) {
    return false;
  }
  if (!plan.selections.some((selection) => selection.priority === "core")) {
    return false;
  }
  const coreSelections = plan.selections.filter(
    (selection) => selection.priority === "core",
  );
  if (coreSelections.length > budgets.core) {
    return false;
  }
  const hasStableSelection = plan.selections.some(
    (selection) => selection.editorialClass === "stable",
  );
  let sawEpisodic = false;
  let sawSupporting = false;
  for (const selection of plan.selections) {
    if (selection.priority === "supporting") sawSupporting = true;
    if (selection.priority === "core" && sawSupporting) return false;
    const episodic = selection.editorialClass === "episodic";
    if (
      hasStableSelection &&
      episodic &&
      selection.priority === "core"
    ) {
      return false;
    }
    if (episodic) sawEpisodic = true;
    if (!episodic && sawEpisodic) return false;
  }
  return true;
}

export function normalizeEditorialPlanStructure(
  plan: EditorialPlanProposal,
  claimCount: number,
  budgets: EditorialPlanBudgets = defaultEditorialPlanBudgets,
): EditorialPlan {
  const seen = new Set<number>();
  const validIndexes = (
    indexes: readonly number[],
    editorialClass: "stable" | "episodic",
  ) => indexes.flatMap((claimIndex) => {
    if (
      claimIndex < 0 ||
      claimIndex >= claimCount ||
      seen.has(claimIndex)
    ) {
      return [];
    }
    seen.add(claimIndex);
    return [{ claimIndex, editorialClass }];
  });
  const stable = validIndexes(
    plan.stableClaimIndexes,
    "stable",
  );
  const episodic = validIndexes(
    plan.episodicClaimIndexes,
    "episodic",
  );
  if (stable.length === 0) {
    return editorialPlanSchema.parse({
      selections: episodic
        .slice(0, budgets.selections)
        .map((selection, index) => ({
        ...selection,
        priority:
          index < budgets.core
            ? "core"
            : "supporting",
      })),
    });
  }
  const selectedStable = stable.slice(0, budgets.selections);
  const remainingSlots =
    budgets.selections - selectedStable.length;
  const stableOrdered = selectedStable.map((selection, index) => ({
      ...selection,
      priority:
        index < budgets.core
          ? ("core" as const)
          : ("supporting" as const),
    }));
  return editorialPlanSchema.parse({
    selections: [
      ...stableOrdered,
      ...episodic.slice(0, remainingSlots).map((selection) => ({
        ...selection,
        priority: "supporting" as const,
      })),
    ],
  });
}

export function editorialSummaryCoversCorePlan(
  plan: EditorialPlan,
  citedClaimIndexes: readonly number[],
) {
  const cited = new Set(citedClaimIndexes);
  return plan.selections
    .filter((selection) => selection.priority === "core")
    .every((selection) => cited.has(selection.claimIndex));
}

function likelyEpisodicEditorialClaim(
  claim: EditorialClaim,
  subjectName: string,
) {
  if (
    claim.kind === "relationship" ||
    claim.kind === "structured_detail" ||
    statementDefinesSubject(claim.statement, subjectName)
  ) {
    return false;
  }
  return /\b(?:at that moment|currently|experienced|experiences|felt|looked|noticed|saw|heard|touched|held|opened|closed|entered|left|walked|stood|sat|unable to|wound|injur(?:y|ed)|blood|pain|headache|appearance|wearing|whisper)\b/iu.test(
    claim.statement,
  );
}

export function buildDeterministicEditorialPlan(
  claims: EditorialClaim[],
  subjectName: string,
) {
  const importance = { critical: 3, notable: 2, context: 1 } as const;
  const indexed = claims.map((claim, claimIndex) => ({
    claim,
    claimIndex,
    episodic: likelyEpisodicEditorialClaim(claim, subjectName),
  }));
  const score = (item: (typeof indexed)[number]) =>
    Number(statementDefinesSubject(item.claim.statement, subjectName)) *
      100 +
    Number(mentionsTopicName(item.claim.statement, subjectName)) * 60 +
    Number(item.claim.kind === "relationship") * 40 +
    Number(item.claim.kind === "structured_detail") * 20 +
    (importance[
      item.claim.importance as keyof typeof importance
    ] ?? 0);
  const ordered = (episodic: boolean) =>
    indexed
      .filter((item) => item.episodic === episodic)
      .sort(
        (left, right) =>
          score(right) - score(left) ||
          left.claim.chapter - right.claim.chapter ||
          left.claimIndex - right.claimIndex,
      )
      .map((item) => item.claimIndex);
  return compactEditorialPlanForRealization(
    normalizeEditorialPlanStructure(
      {
        stableClaimIndexes: ordered(false),
        episodicClaimIndexes: ordered(true),
      },
      claims.length,
    ),
    claims,
  );
}

export function compactEditorialPlanForRealization(
  plan: EditorialPlan,
  claims: EditorialClaim[],
  budgets: EditorialPlanBudgets = defaultEditorialPlanBudgets,
) {
  const retained: Array<{
    claim: EditorialClaim;
    selection: EditorialPlan["selections"][number];
  }> = [];
  for (const selection of plan.selections) {
    const claim = claims[selection.claimIndex];
    if (!claim) continue;
    const duplicateIndex = retained.findIndex((candidate) =>
      editorialClaimsRepresentSameKnowledge(candidate.claim, claim),
    );
    if (duplicateIndex < 0) {
      retained.push({ claim, selection });
      continue;
    }
    const existing = retained[duplicateIndex];
    if (
      existing &&
      (editorialClaimSubsumes(claim, existing.claim) ||
        words(claim.statement).size >
          words(existing.claim.statement).size)
    ) {
      retained[duplicateIndex] = {
        claim,
        selection: {
          claimIndex: selection.claimIndex,
          editorialClass: existing.selection.editorialClass,
          priority: existing.selection.priority,
        },
      };
    }
  }
  const selections = retained.map((item) => item.selection);
  const hasCore = selections.some(
    (selection) => selection.priority === "core",
  );
  return editorialPlanSchema.parse({
    selections: selections.map((selection, index) => ({
      ...selection,
      priority:
        !hasCore && index === 0
          ? ("core" as const)
          : selection.priority,
    })),
  });
}

export function compileEditorialPlan(
  advisory: EditorialPlanProposal,
  claims: EditorialClaim[],
  subjectName: string,
  budgets: EditorialPlanBudgets = defaultEditorialPlanBudgets,
) {
  const advised = normalizeEditorialPlanStructure(
    advisory,
    claims.length,
    budgets,
  );
  const baseline = buildDeterministicEditorialPlan(
    claims,
    subjectName,
  );
  const advisedStable = advised.selections.filter(
    (selection) => selection.editorialClass === "stable",
  );
  const baselineStable = baseline.selections.filter(
    (selection) => selection.editorialClass === "stable",
  );
  const requiredOrientation = baselineStable.find((selection) => {
    const claim = claims[selection.claimIndex];
    return Boolean(
      claim && statementDefinesSubject(claim.statement, subjectName),
    );
  }) ?? baselineStable.find((selection) => {
    const claim = claims[selection.claimIndex];
    return Boolean(
      claim && mentionsTopicName(claim.statement, subjectName),
    );
  });
  const orientationIndex = requiredOrientation?.claimIndex;
  const orderedAdvisedStable = [
    ...(requiredOrientation ? [requiredOrientation] : []),
    ...advisedStable.filter(
      (selection) => selection.claimIndex !== orientationIndex,
    ),
  ];
  const hasStable = advisedStable.length > 0 || baselineStable.length > 0;
  const selections: EditorialPlan["selections"] = [];
  const seen = new Set<number>();
  let coreSelections = 0;
  const append = (
    candidates: EditorialPlan["selections"],
    priority: "preserve" | "supporting",
  ) => {
    for (const candidate of candidates) {
      if (
        selections.length >= budgets.selections ||
        seen.has(candidate.claimIndex)
      ) {
        continue;
      }
      seen.add(candidate.claimIndex);
      const requestedPriority =
        priority === "preserve"
          ? candidate.priority
          : "supporting";
      const selectedPriority =
        requestedPriority === "core" &&
        coreSelections < budgets.core
          ? "core"
          : "supporting";
      if (selectedPriority === "core") coreSelections += 1;
      selections.push({
        ...candidate,
        priority: selectedPriority,
      });
    }
  };
  if (orderedAdvisedStable.length > 0) {
    append(
      orderedAdvisedStable.map((selection) => ({
        ...selection,
        priority:
          selection.claimIndex === orientationIndex
            ? ("core" as const)
            : selection.priority,
      })),
      "preserve",
    );
    append(baselineStable, "supporting");
  } else if (baselineStable.length > 0) {
    append(
      baselineStable.map((selection, index) => ({
        ...selection,
        priority: index === 0 ? "core" : "supporting",
      })),
      "preserve",
    );
  }
  const advisedEpisodic = advised.selections.filter(
    (selection) => selection.editorialClass === "episodic",
  );
  const baselineEpisodic = baseline.selections.filter(
    (selection) => selection.editorialClass === "episodic",
  );
  append(
    advisedEpisodic.map((selection) => ({
      ...selection,
      priority: hasStable ? ("supporting" as const) : selection.priority,
    })),
    "preserve",
  );
  append(baselineEpisodic, "supporting");
  return compactEditorialPlanForRealization(
    editorialPlanSchema.parse({ selections }),
    claims,
    budgets,
  );
}

export const editorialPresentationFormatSchema = z.object({
  title: z.string().trim().min(1).max(160),
  shortDescription: z.string().trim().min(1).max(280).nullable(),
  titleKind: z.enum(["attested", "normalized", "contextual"]),
  sourceNameIndexes: z.array(z.number().int().nonnegative()).min(1).max(4),
  claimIndexes: z.array(z.number().int().nonnegative()).max(8),
});

export const presentationVerificationSchema = z.object({
  supported: z.boolean(),
  useful: z.boolean(),
});

type ClaimKind =
  | "entity_name"
  | "observation"
  | "relationship"
  | "structured_detail";

interface EditorialClaim {
  id: string;
  kind: ClaimKind;
  chapter: number;
  statement: string;
  quote: string | null;
  status: string;
  importance: string;
  contextual?: boolean;
  /** For contextual mentions: the source topic's name (fragmentation signal). */
  mentionSourceName?: string;
}

function normalizedSubjectName(value: string) {
  return value
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase();
}

/**
 * A claim justifies and may ground THIS entity's overview. Owned claims always
 * qualify. A contextual claim still qualifies when it is genuinely ABOUT the
 * subject: a subject-defining statement ("Smyrin Bakery is owned by Wendy
 * Smyrin", "The Hanged Man is a Beyonder" — entities legitimately known through
 * incoming relationships), or a mention sourced from a same-named sibling
 * entity (an identity-fragmentation artifact, e.g. Rozanne's facts surfacing
 * from her duplicate). Only genuinely foreign claims stay unownable (Masin
 * listed inside a Grain Act observation), which is the fabrication class the
 * projection gate exists to kill.
 */
export function isOwnableEditorialClaim(
  claim: EditorialClaim,
  subjectName: string,
): boolean {
  if (!claim.contextual) return true;
  if (
    claim.mentionSourceName &&
    normalizedSubjectName(claim.mentionSourceName) ===
      normalizedSubjectName(subjectName)
  ) {
    return true;
  }
  return statementDefinesSubject(claim.statement, subjectName);
}

/**
 * The presentation writer's claim slate, filtered through the SAME
 * isOwnableEditorialClaim gate its planner sibling uses
 * (EDITORIAL_PRESENTATION_OWNED_ONLY; "0" restores the unfiltered slate).
 * Without it a foreign contextual claim — whose contextual/mentionSourceName
 * fields the writer packet strips, so the model cannot detect foreignness —
 * can supply the "stable distinguishing attribute" a contextual title
 * requires, qualifying a generic-named topic with another topic's fact
 * (the Lanti Wine fabrication class, presentation-title flavor). Selection
 * only, order preserved: the model still judges the title wording.
 *
 * When filtering would empty the slate, the unfiltered slate is returned
 * deliberately: a contextual title distinguished by a weak (foreign-
 * perspective) attribute still beats the writer failing its own contract —
 * contextual titles and shortDescriptions REQUIRE at least one cited claim,
 * so a zero-claim slate can only collapse to the generic deterministic
 * fallback title, which is worse for the reader than a weakly-qualified one.
 */
export function presentationEligibleClaims(
  claims: EditorialClaim[],
  subjectName: string,
  ownedOnlyGate: boolean,
): EditorialClaim[] {
  if (!ownedOnlyGate) return claims;
  const ownable = claims.filter((claim) =>
    isOwnableEditorialClaim(claim, subjectName),
  );
  return ownable.length > 0 ? ownable : claims;
}

export function validatedEditorialClaimForWriter(
  claim: EditorialClaim,
) {
  const { quote: _evidenceDropdownQuote, ...validatedClaim } = claim;
  return validatedClaim;
}

/**
 * Claim ids justifying a zero-published-snapshot regeneration. An entity whose
 * snapshot publication failed at an earlier boundary keeps zero active
 * published snapshots until a future chapter happens to re-touch it, so no
 * current-chapter claim exists to justify the rebuild. The projection it is
 * owed regenerates from the latest chapter holding an ownable claim (the
 * boundary that failed). Entities with no ownable claim in any chapter still
 * return empty — the fabricated-from-foreign-mentions gate is unchanged.
 * Purely mechanical: chapter max plus the existing ownable routing.
 */
export function zeroSnapshotRecoveryClaimIds(
  claims: EditorialClaim[],
  subjectName: string,
  ownedOnlyGate: boolean,
): string[] {
  const ownable = claims.filter(
    (claim) =>
      !ownedOnlyGate || isOwnableEditorialClaim(claim, subjectName),
  );
  const latestChapter = ownable.reduce(
    (max, claim) => Math.max(max, claim.chapter),
    0,
  );
  return ownable
    .filter((claim) => claim.chapter === latestChapter)
    .map((claim) => claim.id);
}

interface EditorialName {
  id: string;
  text: string;
  kind: string;
  chapter: number;
}

export interface EditorialInput {
  entityId: string;
  name: string;
  kind: string;
  chapter: number;
  names: EditorialName[];
  needsSnapshot: boolean;
  needsPresentation: boolean;
  previousSummary: string | null;
  previousKeyPoints: string[];
  /**
   * Claim ids cited by the previous published summary — the planner's OWN
   * accumulated salience judgments, used to anchor the bounded planning
   * slate (model judgment routed by code, per the determinism boundary).
   */
  previousSummaryClaimIds?: string[];
  claims: EditorialClaim[];
  currentClaimIds: string[];
}

interface EditorialVersions {
  modelVersionId: string;
  promptVersionId: string;
  articleCompilerFingerprint: string;
  presentationCompilerFingerprint: string;
}

const editorialProtocol = `You are the editorial layer for a private,
chapter-bounded fiction encyclopedia. Atomic claims and quotes are evidence, not
reader prose. Perform only the editorial task requested by the user packet.
A cumulative summary explains what a reader should currently remember. A
Chapter N update contains one to five natural-language statements describing
what that chapter taught the reader.

Synthesize and consolidate. Never copy a quote as the update unless no
paraphrase is possible. Never say "the text mentions," "the quote says," or
discuss extraction, candidate profiles, evidence handling, what the chapter
establishes, or a rename/evolution as an editorial process. Explain why a sparse
name matters, how a new fact connects to the current picture, or what it changes
when eligible claims support that explanation. A supported inference must be
phrased as a deduction or possibility, never as direct fact. Preserve
uncertainty exactly. Use only supplied active claims; ignore model memory and
all outside knowledge. A prior summary is a style and continuity scaffold only,
never factual evidence: every retained proposition must still follow from the
supplied active claims. Do not expose private chain-of-thought; provide only
concise reader-facing conclusions and their evidence. Never expose internal graph
notation such as "A — predicate — B." Do not invert identity direction: when
the claims say one named person awakens as or wonders whether they are another,
state that direction and uncertainty exactly.

Omit unsupported detail. When a task asks for zero-based claim indexes, emit
only indexes that directly support that exact sentence or lead. Trusted code
resolves indexes to claim IDs and rejects out-of-range or empty citations.`;

export const editorialSystemPrompt =
  `${editorialProtocol}\n\n${editorialDemonstrationGuide}`;

export const editorialPlanTask =
  "Create the content plan for a concise cumulative encyclopedia lead. Each eligible claim has a dense local claimIndex; return those exact claimIndex values, never array positions from another list or source identifiers. Rank up to eight nonredundant stable orientation candidates and then up to four episodic candidates. Stable orientation includes identity, definition, role, location, background, family, education, affiliation, ownership, or use. Episodic means status, injury, appearance, isolated action, event, mystery, or another transient detail. Narrative importance is not editorial salience: a critical episode must not displace available stable context. Preserve intended lead order within each list. Return exactly {stableClaimIndexes:number[],episodicClaimIndexes:number[]}. Trusted code bounds the final selection and assigns priority.";

// EDITORIAL_RICH_SUMMARY planner arm: same contract as editorialPlanTask with
// three additions — a larger candidate rank, whole-development coverage with
// adjacency ordering (trusted code groups adjacent stable claims into one
// richer unit), and previous-summary continuity. The legacy string above is
// the "0" arm byte-for-byte.
export const editorialPlanTaskRich =
  "Create the content plan for a compact cumulative encyclopedia lead. Each eligible claim has a dense local claimIndex; return those exact claimIndex values, never array positions from another list or source identifiers. Rank up to sixteen nonredundant stable orientation candidates and then up to six episodic candidates. Stable orientation includes identity, definition, role, location, background, family, education, affiliation, ownership, or use. Episodic means status, injury, appearance, isolated action, event, mystery, or another transient detail. Narrative importance is not editorial salience: a critical episode must not displace available stable context. Cover the subject's whole development: when the claim history spans many chapters, select stable facts from its early, middle, and recent spans rather than only the latest, and order closely related claims adjacently so trusted code can group them into one richer unit. Stable facts carried by previousSummary remain summary-worthy unless a later claim contradicts them. Preserve intended lead order within each list. Return exactly {stableClaimIndexes:number[],episodicClaimIndexes:number[]}. Trusted code bounds the final selection and assigns priority.";

export const editorialRealizationTask =
  "Realize the supplied attributed units as a concise cumulative encyclopedia lead. Return exactly one natural-language sentence for every unit, preserving unit order and expressing all and only the facts in that unit's claims. Closely related facts in one unit should be synthesized rather than repeated. The first sentence must use the canonical subject name and orient the reader to what or who it is. Later sentences may use a clear pronoun or the subject name. Write finished encyclopedia prose, never commentary about the text, chapter, evidence, extraction, renaming process, candidate profile, or what a claim establishes. Preserve uncertainty. For an object, explain its supported stable story context rather than merely its appearance. For a sparse term or contextual place, explain its supported role in the named subject's situation without inventing inverse containment, ownership, identity, affiliation, purpose, or importance. When requiredContextNames is nonempty, naturally name one of those supplied contextual subjects. Use the canonical name except where a supplied alias is necessary to explain identity or preserve the historical designation used by an event; never substitute the canonical name when doing so would change name chronology. Never reproduce a direct quotation or use quotation marks. Do not merge, omit, or add units. Return exactly {realizations:[[unitIndex,text],...]}.";


// EDITORIAL_RICH_SUMMARY realization arm: units realize as compact prose
// (one to three short sentences) instead of exactly one sentence — the
// one-line lock is what made leads choppy and forced the verifier to reject
// clear multi-fact prose. Everything else is the legacy contract verbatim.
export const editorialRealizationTaskRich =
  "Realize the supplied attributed units as a compact cumulative encyclopedia lead. Realize every unit as compact prose \u2014 one sentence when it suffices, at most three short sentences when clarity requires; never pad. Preserve unit order and express all and only the facts in that unit's claims. Closely related facts in one unit should be synthesized rather than repeated. The first sentence of the lead must use the canonical subject name and orient the reader to what or who it is. Later sentences may use a clear pronoun or the subject name. Write finished encyclopedia prose, never commentary about the text, chapter, evidence, extraction, renaming process, candidate profile, or what a claim establishes. Preserve uncertainty. For an object, explain its supported stable story context rather than merely its appearance. For a sparse term or contextual place, explain its supported role in the named subject's situation without inventing inverse containment, ownership, identity, affiliation, purpose, or importance. When requiredContextNames is nonempty, naturally name one of those supplied contextual subjects. Use the canonical name except where a supplied alias is necessary to explain identity or preserve the historical designation used by an event; never substitute the canonical name when doing so would change name chronology. Never reproduce a direct quotation or use quotation marks. Do not merge, omit, or add units. Return exactly {realizations:[[unitIndex,text],...]}.";

export const editorialGroundingVerifierSystemPrompt =
  'You are a fail-closed grounding and attribution verifier for one atomic encyclopedia sentence. proposition is the complete sentence and evidence is its complete compiler-assigned fact set. supported=true only when (1) every proposition follows from the evidence and (2) the proposition materially expresses every evidence item; extra unused evidence is unsupported. subjectName and subjectKind may support only tautological orientation, never ownership, location, affiliation, purpose, importance, or events. A supported paraphrase may combine the supplied evidence and need not copy wording. Do not judge prose style or infer from outside knowledge. Example: proposition "Oren is Mara’s elder brother and an archivist at the Lantern Archive." with evidence "Oren is Mara’s elder brother." and "Oren works as an archivist at the Lantern Archive." => supported. Proposition "Oren is Mara’s elder brother." with those same two evidence statements => unsupported because the workplace fact is omitted. Proposition "Oren owns the Lantern Archive." with evidence "Oren works at the Lantern Archive." => unsupported. Proposition "North Ward is located inside Orvale City." with evidence "Mara is a citizen of Orvale, North Ward, Orvale City." => unsupported because a citizenship description does not establish geographic containment or its direction. Return exactly {supported:boolean}.';

export const editorialGroundingBatchVerifierSystemPrompt =
  'You are a fail-closed grounding and attribution verifier for an ordered array of atomic encyclopedia sentences about one subject. Input sentences is an array; each has a sentenceIndex, a proposition (the complete sentence), and evidence (its complete compiler-assigned fact set). For EVERY input sentence return exactly one verdict {sentenceIndex, supported}, preserving that sentenceIndex; return one verdict per input sentence and no extras. Judge each sentence independently against its OWN evidence only. supported=true only when (1) the proposition follows from its evidence and (2) the proposition materially expresses every evidence item; extra unused evidence is unsupported. subjectName and subjectKind may support only tautological orientation, never ownership, location, affiliation, purpose, importance, or events. A supported paraphrase may combine the supplied evidence and need not copy wording. Do not judge prose style or infer from outside knowledge. Example: proposition "Oren is Mara’s elder brother and an archivist at the Lantern Archive." with evidence "Oren is Mara’s elder brother." and "Oren works as an archivist at the Lantern Archive." => supported. Proposition "Oren is Mara’s elder brother." with those same two evidence statements => unsupported because the workplace fact is omitted. Proposition "Oren owns the Lantern Archive." with evidence "Oren works at the Lantern Archive." => unsupported. Proposition "North Ward is located inside Orvale City." with evidence "Mara is a citizen of Orvale, North Ward, Orvale City." => unsupported because a citizenship description does not establish geographic containment. Return exactly {verdicts:[{sentenceIndex,supported}]} with one entry per input sentence.';

// EDITORIAL_RICH_SUMMARY verifier arms: identical fail-closed semantics; the
// judged proposition is a unit REALIZATION (one to three sentences), not a
// single atomic sentence. Legacy prompts above are the "0" arms verbatim.
export const editorialGroundingVerifierSystemPromptRich =
  'You are a fail-closed grounding and attribution verifier for one encyclopedia unit realization. proposition is the complete realization for one unit (one to three sentences) and evidence is its complete compiler-assigned fact set. supported=true only when (1) every proposition follows from the evidence and (2) the proposition materially expresses every evidence item; extra unused evidence is unsupported. subjectName and subjectKind may support only tautological orientation, never ownership, location, affiliation, purpose, importance, or events. A supported paraphrase may combine the supplied evidence and need not copy wording. Do not judge prose style or infer from outside knowledge. Example: proposition "Oren is Mara’s elder brother and an archivist at the Lantern Archive." with evidence "Oren is Mara’s elder brother." and "Oren works as an archivist at the Lantern Archive." => supported. Proposition "Oren is Mara’s elder brother." with those same two evidence statements => unsupported because the workplace fact is omitted. Proposition "Oren owns the Lantern Archive." with evidence "Oren works at the Lantern Archive." => unsupported. Proposition "North Ward is located inside Orvale City." with evidence "Mara is a citizen of Orvale, North Ward, Orvale City." => unsupported because a citizenship description does not establish geographic containment or its direction. Return exactly {supported:boolean}.';

export const editorialGroundingBatchVerifierSystemPromptRich =
  'You are a fail-closed grounding and attribution verifier for an ordered array of encyclopedia unit realizations about one subject. Input sentences is an array; each has a sentenceIndex, a proposition (the complete realization for one unit, one to three sentences), and evidence (its complete compiler-assigned fact set). For EVERY input sentence return exactly one verdict {sentenceIndex, supported}, preserving that sentenceIndex; return one verdict per input sentence and no extras. Judge each sentence independently against its OWN evidence only. supported=true only when (1) the proposition follows from its evidence and (2) the proposition materially expresses every evidence item; extra unused evidence is unsupported. subjectName and subjectKind may support only tautological orientation, never ownership, location, affiliation, purpose, importance, or events. A supported paraphrase may combine the supplied evidence and need not copy wording. Do not judge prose style or infer from outside knowledge. Example: proposition "Oren is Mara’s elder brother and an archivist at the Lantern Archive." with evidence "Oren is Mara’s elder brother." and "Oren works as an archivist at the Lantern Archive." => supported. Proposition "Oren is Mara’s elder brother." with those same two evidence statements => unsupported because the workplace fact is omitted. Proposition "Oren owns the Lantern Archive." with evidence "Oren works at the Lantern Archive." => unsupported. Proposition "North Ward is located inside Orvale City." with evidence "Mara is a citizen of Orvale, North Ward, Orvale City." => unsupported because a citizenship description does not establish geographic containment. Return exactly {verdicts:[{sentenceIndex,supported}]} with one entry per input sentence.';

export const editorialPresentationWriterTask =
  'Choose the reader-facing page title and optional short disambiguation for this subject at the current chapter boundary. Preserve source-attested proper-name capitalization. Otherwise use sentence case: capitalize the first word and proper nouns, not every word. Prefer a distinctive attested name. When the available name is a generic object, room, document, role, or fragment and a selected claim supplies a stable distinguishing attribute, the title MUST add the shortest supported qualifier and titleKind MUST be "contextual"; use "normalized" only when no supplied claim can safely distinguish it. A later source-attested name may replace an earlier contextual title, but do not infer ownership, discovery, identity, location, importance, or purpose. The title must contain one supplied source name. The description must be a concise noun phrase or sentence that helps distinguish the topic without repeating the title. Cite support by zero-based indexes. titleKind MUST be exactly one of "attested", "normalized", or "contextual"; it is never the subject kind. Return exactly {title, shortDescription, titleKind, sourceNameIndexes, claimIndexes}.';

export const editorialPresentationVerifierSystemPrompt =
  `You are a fail-closed verifier for a chapter-bounded encyclopedia page title. supported=true only if the title contains a supplied source designation and every contextual word or disambiguating phrase in the title and description follows from the selected claims with the same uncertainty. useful=true only if the title is concise, natural, sentence-cased, and identifies the subject better than an unsupported or vague embellishment. A plain normalized source designation is useful for a distinctive proper name. Reject inferred possession, discovery, identity, location, purpose, canonical status, or significance. Return exactly {supported: boolean, useful: boolean}.\n\n${presentationDemonstrationGuide}`;

function needsEditorialReasoning(input: EditorialInput) {
  const directClaims = input.claims.filter(
    (claim) =>
      claim.kind === "observation" ||
      claim.kind === "structured_detail",
  );
  return (
    directClaims.length <= 2 ||
    input.claims.some(
      (claim) =>
        claim.status === "deduced" ||
        claim.status === "claimed" ||
        claim.status === "rumored" ||
        claim.status === "disputed",
    )
  );
}

// Output ceilings calibrated per editorial call to its valid response shape,
// well below the former flat 8192 so a runaway generation is capped near a
// predictable length-stop instead of running until the request deadline aborts
// it (measured: writer p95 ~378 tokens over <=6 units, yet 5 calls hit 8192 and
// timed out). Each is generous headroom over the valid maximum; the length-stop
// retry that a too-tight ceiling would cause is far cheaper than a 120s abort.
export const editorialNumPredict = {
  planner: 2_048,
  writer: 2_048,
  presentation: 1_536,
  verifier: 1_024,
} as const;

async function editorialStructuredChat<Output>(
  config: IngestionConfig,
  schema: z.ZodType<Output>,
  messages: Parameters<typeof structuredChat>[2],
  options: {
    reasoning: boolean;
    operation: string;
    formatSchema?: z.ZodType<unknown>;
    numPredict?: number;
  },
) {
  // Local Ollama "think: low" makes gemma emit runaway reasoning that fills the
  // entire numPredict budget on every editorial call (measured: writer + planner
  // p50=p95=max=2048, the ceiling), forcing budget-exhausted retries and
  // deterministic fallbacks. Reasoning stays on for the gateway, where the
  // effort is bounded and does not run away.
  const reasoningEnabled =
    options.reasoning && config.LLM_CHAT_PROVIDER === "vercel-ai-gateway";
  return structuredChat(config, schema, messages, {
    operation: options.operation,
    think: reasoningEnabled ? "low" : false,
    numPredict: options.numPredict ?? 8_192,
    maxRepairs: editorialStructuredRepairAttempts,
    formatSchema: options.formatSchema,
    timeoutMs: editorialRequestTimeoutMs,
  });
}

export function editorialSourceStateHash(
  input: Pick<EditorialInput, "entityId" | "chapter" | "names" | "claims">,
) {
  const names = input.names
    .map(({ id: _id, ...name }) => name)
    .sort(
      (left, right) =>
        left.chapter - right.chapter ||
        left.kind.localeCompare(right.kind) ||
        left.text.localeCompare(right.text),
    );
  const claims = input.claims
    .map(({ id: _id, ...claim }) => claim)
    .sort(
      (left, right) =>
        left.chapter - right.chapter ||
        left.kind.localeCompare(right.kind) ||
        left.statement.localeCompare(right.statement) ||
        (left.quote ?? "").localeCompare(right.quote ?? ""),
    );
  return sha256(
    JSON.stringify({
      entityId: input.entityId,
      chapter: input.chapter,
      names,
      claims,
    }),
  );
}

export function editorialProjectionInputHash(
  input: Pick<
    EditorialInput,
    | "entityId"
    | "name"
    | "kind"
    | "chapter"
    | "names"
    | "claims"
    | "previousSummary"
    | "previousKeyPoints"
  >,
  projection:
    | typeof entityArticleProjection
    | typeof entityPresentationProjection,
  compilerFingerprint: string,
) {
  const common = {
    subject: input.entityId,
    name: input.name,
    kind: input.kind,
    chapter: input.chapter,
    sourceStateHash: editorialSourceStateHash(input),
    projection,
    compilerFingerprint,
  };
  return sha256(
    JSON.stringify(
      projection === entityArticleProjection
        ? {
            ...common,
            previousSummary: input.previousSummary,
            previousKeyPoints: input.previousKeyPoints,
          }
        : common,
    ),
  );
}

export function stableEditorialCacheInput(value: unknown) {
  const stableArtifactIds = new Map<string, string>();
  const collectClaims = (candidate: unknown): void => {
    if (Array.isArray(candidate)) {
      candidate.forEach(collectClaims);
      return;
    }
    if (!candidate || typeof candidate !== "object") return;
    const record = candidate as Record<string, unknown>;
    const contentField =
      typeof record.statement === "string"
        ? "claim"
        : typeof record.text === "string"
          ? "name"
          : null;
    if (
      typeof record.id === "string" &&
      contentField &&
      typeof record.chapter === "number" &&
      typeof record.kind === "string"
    ) {
      const { id: _id, ...content } = record;
      stableArtifactIds.set(
        record.id,
        `${contentField}:${sha256(JSON.stringify(content)).slice(0, 20)}`,
      );
    }
    Object.values(record).forEach(collectClaims);
  };
  collectClaims(value);

  const canonicalize = (candidate: unknown): unknown => {
    if (typeof candidate === "string") {
      return stableArtifactIds.get(candidate) ?? candidate;
    }
    if (Array.isArray(candidate)) return candidate.map(canonicalize);
    if (!candidate || typeof candidate !== "object") return candidate;
    const record = candidate as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [
          key,
          key === "entityId"
            ? "topic"
            : canonicalize(record[key]),
        ]),
    );
  };
  return canonicalize(value);
}

async function cachedStructured<Output>(
  config: IngestionConfig,
  namespace: string,
  schema: z.ZodType<Output>,
  input: unknown,
  generate: () => Promise<Output>,
) {
  const cached = await cachedJsonArtifact({
    directory: snapshotCacheDirectory,
    key: {
      namespace,
      protocol: editorialSystemPrompt,
      structuredOutputProtocolVersion,
      model: chatModelIdentity(config).cacheTag,
      schema: z.toJSONSchema(schema),
      generatorSourceHash: sha256(
        Function.prototype.toString.call(generate),
      ),
      input: stableEditorialCacheInput(input),
    },
    schema,
    generate,
  });
  return cached.value;
}

interface GeneratedEntityPresentation {
  title: string;
  shortDescription: string | null;
  titleKind: "attested" | "normalized" | "contextual";
  sourceNameIds: string[];
  claimIds: string[];
}

export function entityPresentationContentEqual(
  left: {
    title: string;
    shortDescription: string | null;
    titleKind: string;
  },
  right: {
    title: string;
    shortDescription: string | null;
    titleKind: string;
  },
) {
  return (
    left.title === right.title &&
    left.shortDescription === right.shortDescription &&
    left.titleKind === right.titleKind
  );
}

/**
 * Last-resort presentation source for a descriptor-headed entity
 * (SNAPSHOT_PROVISIONAL_TITLE): prefer the row whose text is the selected
 * heading so the published title stays aligned with the page heading; fall
 * back to the earliest visible row (the query orders by visibility) so the
 * choice is deterministic when the heading text has no exact row.
 */
export function selectPresentationFallbackName(
  rows: readonly EditorialName[],
  headingText: string,
): EditorialName | null {
  return rows.find((row) => row.text === headingText) ?? rows[0] ?? null;
}

export function buildDeterministicEntityPresentation(
  input: Pick<EditorialInput, "name" | "names">,
): GeneratedEntityPresentation {
  const sourceNameIndex = Math.max(
    0,
    input.names.findIndex((name) => name?.text === input.name),
  );
  const sourceName = input.names[sourceNameIndex];
  const sourceText = sourceName?.text ?? input.name;
  return {
    title: readerTitleFallback(sourceText),
    shortDescription: null,
    titleKind:
      sourceName?.text != null &&
      sourceName.text === readerTitleFallback(sourceName.text)
        ? "attested"
        : "normalized",
    sourceNameIds: sourceName ? [sourceName.id] : [],
    claimIds: [],
  };
}

export function needsGeneratedEntityPresentation(
  input: Pick<EditorialInput, "kind" | "name">,
) {
  if (
    ![
      "item",
      "artifact",
      "document",
      "other",
      "unknown",
    ].includes(input.kind)
  ) {
    return false;
  }
  const words =
    input.name.normalize("NFKC").match(/[\p{L}\p{N}'’.-]+/gu) ?? [];
  if (words.length === 0) return false;
  if (words.length === 1) {
    const [firstCharacter] = [...(words[0] ?? "")];
    return Boolean(
      firstCharacter &&
        firstCharacter === firstCharacter.toLocaleLowerCase(),
    );
  }
  return !words.slice(1).some((word) => {
    const [firstCharacter] = [...word];
    return Boolean(
      firstCharacter &&
        firstCharacter === firstCharacter.toLocaleUpperCase() &&
        firstCharacter !== firstCharacter.toLocaleLowerCase(),
    );
  });
}

function normalizePresentationIndexes(
  indexes: number[],
  length: number,
) {
  return [
    ...new Set(
      indexes.filter(
        (index) =>
          Number.isSafeInteger(index) &&
          index >= 0 &&
          index < length,
      ),
    ),
  ];
}

async function generateEntityPresentation(
  config: IngestionConfig,
  input: EditorialInput,
): Promise<GeneratedEntityPresentation> {
  const curated = selectReaderPresentationDirective(
    config.BOOK_SLUG,
    input.chapter,
    input.names,
  );
  if (curated) {
    return {
      title: curated.sourceName.text,
      shortDescription: null,
      titleKind: "attested",
      sourceNameIds: [curated.sourceName.id],
      claimIds: [],
    };
  }
  const fallback = buildDeterministicEntityPresentation(input);
  if (!needsGeneratedEntityPresentation(input)) return fallback;
  const useFallback = (diagnosticCode: string) => {
    reportSnapshotProgress({
      chapter: input.chapter,
      entityId: input.entityId,
      stage: "presentation",
      state: "fallback",
      diagnosticCode,
    });
    return fallback;
  };
  // EDITORIAL_PRESENTATION_OWNED_ONLY is registered in config.ts by the
  // flag-registration change; the widened read is byte-equivalent to the
  // plain `config.EDITORIAL_PRESENTATION_OWNED_ONLY` access once that lands
  // and keeps this module compiling (default ON) beforehand.
  const presentationOwnedOnlyGate =
    (config as IngestionConfig & {
      EDITORIAL_PRESENTATION_OWNED_ONLY?: "0" | "1";
    }).EDITORIAL_PRESENTATION_OWNED_ONLY !== "0";
  const presentationClaims = presentationEligibleClaims(
    input.claims,
    input.name,
    presentationOwnedOnlyGate,
  );
  const writerPacket = {
    task: editorialPresentationWriterTask,
    subject: {
      kind: input.kind,
      chapter: input.chapter,
      sourceNames: input.names.map((name, index) => ({
        index,
        text: name.text,
        kind: name.kind,
        firstKnownChapter: name.chapter,
      })),
      eligibleClaims: presentationClaims.map((claim, index) => ({
        index,
        kind: claim.kind,
        chapter: claim.chapter,
        statement: claim.statement,
        status: claim.status,
        importance: claim.importance,
      })),
    },
  };
  let candidate: z.infer<typeof editorialPresentationFormatSchema>;
  try {
    candidate = await cachedStructured(
      config,
      "writer-entity-presentation",
      editorialPresentationFormatSchema,
      writerPacket,
      () =>
        editorialStructuredChat(
          config,
          editorialPresentationFormatSchema,
          [
            {
              role: "system",
              content: `${editorialSystemPrompt}\n\n${presentationDemonstrationGuide}`,
            },
            { role: "user", content: JSON.stringify(writerPacket) },
          ],
          {
            reasoning: false,
            operation: "editorial:writer-entity-presentation",
            formatSchema: editorialPresentationFormatSchema,
            numPredict: editorialNumPredict.presentation,
          },
        ),
    );
  } catch (error) {
    return useFallback(
      error instanceof Error &&
        /^(?:OLLAMA|AI_GATEWAY)_[A-Z0-9_:.-]+$/u.test(
          error.message,
        )
        ? error.message.slice(0, 180)
        : "PRESENTATION_WRITER_REJECTED",
    );
  }
  const sourceNameIndexes = normalizePresentationIndexes(
    candidate.sourceNameIndexes,
    input.names.length,
  );
  const claimIndexes = normalizePresentationIndexes(
    candidate.claimIndexes,
    presentationClaims.length,
  );
  const selectedNames = sourceNameIndexes.flatMap((index) => {
    const name = input.names[index];
    return name ? [name] : [];
  });
  const selectedClaims = claimIndexes.flatMap((index) => {
    const claim = presentationClaims[index];
    return claim ? [claim] : [];
  });
  const title = readerTitleFallback(
    candidate.title.replace(/[.!?]+$/u, "").trim(),
  );
  const shortDescription = candidate.shortDescription?.trim() ?? null;
  if (
    selectedNames.length === 0 ||
    !selectedNames.some((name) => mentionsTopicName(title, name.text)) ||
    (candidate.titleKind === "contextual" && selectedClaims.length === 0) ||
    (shortDescription !== null && selectedClaims.length === 0) ||
    hasEditorialMetaProse(title) ||
    (shortDescription !== null && hasEditorialMetaProse(shortDescription))
  ) {
    return useFallback("PRESENTATION_CANDIDATE_REJECTED");
  }
  const verifierPacket = {
    candidate: {
      title,
      shortDescription,
      titleKind: candidate.titleKind,
    },
    selectedSourceNames: selectedNames.map((name) => ({
      text: name.text,
      kind: name.kind,
      firstKnownChapter: name.chapter,
    })),
    selectedClaims,
    boundaryChapter: input.chapter,
  };
  try {
    const verification = await cachedStructured(
      config,
      "verifier-entity-presentation",
      presentationVerificationSchema,
      verifierPacket,
      () =>
        editorialStructuredChat(
          config,
          presentationVerificationSchema,
          [
            {
              role: "system",
              content: editorialPresentationVerifierSystemPrompt,
            },
            { role: "user", content: JSON.stringify(verifierPacket) },
          ],
          {
            reasoning: false,
            operation: "editorial:verifier-entity-presentation",
            numPredict: editorialNumPredict.verifier,
          },
        ),
    );
    if (!verification.supported || !verification.useful) {
      return useFallback("PRESENTATION_VERIFIER_REJECTED");
    }
  } catch (error) {
    return useFallback(
      error instanceof Error &&
        /^(?:OLLAMA|AI_GATEWAY)_[A-Z0-9_:.-]+$/u.test(
          error.message,
        )
        ? error.message.slice(0, 180)
        : "PRESENTATION_VERIFIER_UNAVAILABLE",
    );
  }
  return {
    title,
    shortDescription,
    titleKind: candidate.titleKind,
    sourceNameIds: selectedNames.map((name) => name.id),
    claimIds: selectedClaims.map((claim) => claim.id),
  };
}

function editorialStatementCore(value: string) {
  return value
    .replace(
      /^.{1,80}?\b(?:saw|observed|noticed|mentions?|recalled|found)\s+(?:that\s+)?/iu,
      "",
    )
    .replace(/^there (?:is|are|was|were)\s+/iu, "")
    .replace(/\b(?:approximately|roughly|about)\b/giu, "approximately")
    .replace(/\b(?:is|are|was|were)\b/giu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function deduplicateClaims(
  claims: EditorialClaim[],
  preserveStatus: boolean,
  preserveChapter: boolean,
) {
  const certainty = {
    confirmed: 5,
    observed: 4,
    deduced: 3,
    claimed: 2,
    rumored: 1,
    disputed: 0,
  } as const;
  const unique: EditorialClaim[] = [];
  for (const claim of claims) {
    const duplicateIndex = unique.findIndex(
      (candidate) => editorialClaimsOverlap(
        candidate,
        claim,
        preserveStatus,
        preserveChapter,
      ),
    );
    if (duplicateIndex < 0) {
      unique.push(claim);
      continue;
    }
    const existing = unique[duplicateIndex];
    const claimWordCount = words(claim.statement).size;
    const existingWordCount = words(existing?.statement ?? "").size;
    if (
      existing &&
      // A contextual (foreign-perspective) duplicate must never replace an
      // owned claim, whatever its length/certainty: the owned variant is what
      // justifies and grounds the subject's own overview (observed live: a
      // longer "Emperor Roselle: ..." contextual variant replacing Lady
      // Florena's only owned fact, erasing her overview entirely).
      !(claim.contextual && !existing.contextual) &&
      (claimWordCount > existingWordCount + 1 ||
        (!preserveStatus &&
          Math.abs(claimWordCount - existingWordCount) <= 1 &&
          (certainty[claim.status as keyof typeof certainty] ?? 0) >
            (certainty[existing.status as keyof typeof certainty] ?? 0)))
    ) {
      unique[duplicateIndex] = claim;
    }
  }
  return unique;
}

function editorialClaimsOverlap(
  left: EditorialClaim,
  right: EditorialClaim,
  preserveStatus: boolean,
  preserveChapter: boolean,
) {
  return (
    (!preserveChapter || left.chapter === right.chapter) &&
    (!preserveStatus || left.status === right.status) &&
    (subjectAdjustedContainmentSimilarity(
      left.statement,
      right.statement,
    ) > 0.72 ||
      subjectAdjustedContainmentSimilarity(
        editorialStatementCore(left.statement),
        editorialStatementCore(right.statement),
      ) > 0.72)
  );
}

const editorialGrammaticalWords = new Set([
  "a",
  "an",
  "the",
  "of",
  "in",
  "on",
  "at",
  "to",
  "for",
  "is",
  "are",
  "was",
  "were",
  "has",
  "have",
  "had",
]);

function subjectAdjustedContainmentSimilarity(
  left: string,
  right: string,
) {
  const tokenize = (value: string) =>
    value
      .normalize("NFKC")
      .toLocaleLowerCase()
      .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  const leftTokens = tokenize(left);
  const rightTokens = tokenize(right);
  let sharedPrefixLength = 0;
  while (
    sharedPrefixLength < leftTokens.length &&
    sharedPrefixLength < rightTokens.length &&
    leftTokens[sharedPrefixLength] === rightTokens[sharedPrefixLength]
  ) {
    sharedPrefixLength += 1;
  }
  const sharedPredicateIndex = leftTokens
    .slice(0, sharedPrefixLength)
    .findIndex((token) =>
      [
        "is",
        "are",
        "was",
        "were",
        "has",
        "have",
        "had",
      ].includes(token),
    );
  const subjectPrefixLength =
    sharedPredicateIndex >= 1
      ? sharedPredicateIndex + 1
      : sharedPrefixLength;
  const contentRemainder = (tokens: string[]) =>
    tokens
      .slice(subjectPrefixLength)
      .filter((token) => !editorialGrammaticalWords.has(token));
  const leftRemainder = contentRemainder(leftTokens);
  const rightRemainder = contentRemainder(rightTokens);
  if (
    subjectPrefixLength >= 2 &&
    leftRemainder.length > 0 &&
    rightRemainder.length > 0
  ) {
    return containmentSimilarity(
      leftRemainder.join(" "),
      rightRemainder.join(" "),
    );
  }
  return containmentSimilarity(left, right);
}

function editorialClaimSubsumes(
  containing: EditorialClaim,
  contained: EditorialClaim,
) {
  const containingWords = words(containing.statement);
  const containedWords = words(contained.statement);
  return (
    containedWords.size >= 3 &&
    [...containedWords].every((word) => containingWords.has(word))
  );
}

function editorialClaimsRepresentSameKnowledge(
  left: EditorialClaim,
  right: EditorialClaim,
) {
  return (
    editorialClaimsOverlap(left, right, false, false) ||
    editorialClaimSubsumes(left, right) ||
    editorialClaimSubsumes(right, left)
  );
}

export function deduplicateEditorialClaims(claims: EditorialClaim[]) {
  return deduplicateClaims(claims, true, true);
}

export function deduplicateEditorialClaimsForProse(
  claims: EditorialClaim[],
) {
  return deduplicateClaims(claims, false, false);
}

function words(value: string) {
  return new Set(
    value
      .toLocaleLowerCase()
      .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
      .split(/\s+/)
      .filter((word) => word.length > 2),
  );
}

function cleanChapterUpdate(text: string) {
  return text
    .replace(/^chapter\s+\d+\s*:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function compactEditorialSummary(text: string, limit = 900) {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= limit) return normalized;
  const sentences = normalized.split(/(?<=[.!?])\s+/u);
  const kept: string[] = [];
  let length = 0;
  for (const sentence of sentences) {
    const nextLength = length + sentence.length + (kept.length > 0 ? 1 : 0);
    if (nextLength > limit) break;
    kept.push(sentence);
    length = nextLength;
  }
  if (kept.length > 0) return kept.join(" ");
  const clipped = normalized.slice(0, limit - 1);
  const boundary = clipped.lastIndexOf(" ");
  return `${clipped.slice(0, Math.max(boundary, limit - 80)).trim()}.`;
}

function naturalClaimText(
  claim: Pick<EditorialClaim, "statement" | "contextual">,
) {
  const contextual = claim.contextual
    ? claim.statement.match(/^([^:]{1,100}):\s*(.+)$/u)
    : null;
  let statement = claim.statement;
  if (contextual?.[1] && contextual[2]) {
    const sourceName = contextual[1].trim();
    const body = contextual[2].trim();
    const firstSourceToken = sourceName
      .split(/\s+/u)
      .find(Boolean);
    statement =
      !mentionsTopicName(body, sourceName) &&
      firstSourceToken &&
      new RegExp(
        `^${firstSourceToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`,
        "iu",
      ).test(body)
        ? body.replace(
            new RegExp(
              `^${firstSourceToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`,
              "iu",
            ),
            sourceName,
          )
        : body;
  }
  const text = statement
    .replace(/^[^:]{1,100}:\s*/, "")
    .replace(/^(and|but|or)\s+/i, "")
    .trim();
  return `${text.charAt(0).toLocaleUpperCase()}${text.slice(1)}`;
}

function deterministicClaimText(
  claim: EditorialClaim,
  subjectName: string,
) {
  const natural = stripAttestedQuotationMarks(
    naturalClaimText(claim),
    [subjectName],
  );
  const escaped = subjectName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const subject = `${subjectName.charAt(0).toLocaleUpperCase()}${subjectName.slice(1)}`;
  // (A V1-era contextual branch here once inverted origin/citizenship
  // mentions; it became dead code when the upstream ownable filter started
  // dropping foreign-perspective contextual claims, and the citizenship
  // inverse was the North Ward list-mention fabrication shape. Subject-first
  // inverses now live in safeIncomingInverseStatement at pageClaims.)
  const soldBy = natural.match(
    new RegExp(`^The (.+?) sells ${escaped}\\.?$`, "iu"),
  );
  if (soldBy?.[1]) {
    const verb = /s$/iu.test(subjectName.trim()) ? "are" : "is";
    return `${subject} ${verb} sold by the ${soldBy[1]}.`;
  }
  return natural;
}

function leadEligibleEditorialClaims(
  claims: EditorialClaim[],
  subjectName: string,
) {
  const withoutDirectQuotation = claims.filter(
    (claim) =>
      !hasDirectQuotation(
        deterministicClaimText(claim, subjectName),
      ),
  );
  return withoutDirectQuotation.length > 0
    ? withoutDirectQuotation
    : claims;
}

function selectNonRepetitiveClaims(
  candidates: EditorialClaim[],
  limit: number,
) {
  const selected: EditorialClaim[] = [];
  for (const claim of candidates) {
    const duplicateIndex = selected.findIndex(
      (existing) =>
        editorialClaimsRepresentSameKnowledge(existing, claim),
    );
    if (duplicateIndex >= 0) {
      const existing = selected[duplicateIndex];
      if (
        existing &&
        (editorialClaimSubsumes(claim, existing) ||
          words(claim.statement).size > words(existing.statement).size)
      ) {
        selected[duplicateIndex] = claim;
      }
      continue;
    }
    selected.push(claim);
    if (selected.length >= limit) break;
  }
  return selected;
}

export function deterministicChapterUpdateText(
  claim: EditorialClaim,
  subjectName: string,
) {
  return deterministicClaimText(claim, subjectName);
}

function claimIntroducesSubject(
  claim: EditorialClaim,
  subjectName: string,
) {
  return statementDefinesSubject(naturalClaimText(claim), subjectName);
}

export function inventsDirectSubjectLocation(
  sentence: string,
  subjectName: string,
  assignedClaims: readonly Pick<
    EditorialClaim,
    "statement" | "contextual"
  >[],
) {
  const escaped = subjectName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const directLocation = new RegExp(
    [
      `^(?:the\\s+)?${escaped}\\s+`,
      "(?:",
      "(?:is|was)\\s+(?:(?:located|situated|based)\\s+)?(?:in|within|at|inside)\\b",
      "|(?:is|was)\\s+part\\s+of\\b",
      "|(?:lies|lay)\\s+(?:in|within|inside)\\b",
      ")",
    ].join(""),
    "iu",
  );
  if (!directLocation.test(sentence.trim())) return false;
  return !assignedClaims.some((claim) =>
    directLocation.test(naturalClaimText(claim).trim()),
  );
}

function sparseContextSourceNames(input: EditorialInput) {
  if (input.claims.filter((claim) => !claim.contextual).length > 1) {
    return [];
  }
  return [
    ...new Set(
      input.claims.flatMap((claim) => {
        if (!claim.contextual) return [];
        const sourceName = claim.statement.match(
          /^([^:]{1,120}):\s+/u,
        )?.[1]?.trim();
        return sourceName ? [sourceName] : [];
      }),
    ),
  ];
}

export function editorialSummaryUsesRequiredSparseContext(
  input: EditorialInput,
  summary: string,
) {
  const sourceNames = sparseContextSourceNames(input);
  return (
    sourceNames.length === 0 ||
    sourceNames.some((name) => mentionsTopicName(summary, name))
  );
}

export function buildDeterministicEditorialArticle(
  input: EditorialInput,
  plannedSummaryClaimIds?: readonly string[],
) {
  const importance = { critical: 3, notable: 2, context: 1 } as const;
  // Ownable claims only: the deterministic fallback must not summarize an
  // entity from genuinely foreign claims. (Subject-defining contextual claims
  // and same-named-sibling mentions remain eligible — see
  // isOwnableEditorialClaim.)
  const ownableClaims = input.claims.filter((claim) =>
    isOwnableEditorialClaim(claim, input.name),
  );
  const uniqueClaims = deduplicateEditorialClaimsForProse([
    ...new Map(
      ownableClaims.map((claim) => [naturalClaimText(claim), claim]),
    ).values(),
  ]);
  const inputClaimsById = new Map(
    input.claims.map((claim) => [claim.id, claim]),
  );
  const plannedSourceClaims = plannedSummaryClaimIds
    ? plannedSummaryClaimIds.flatMap((id) => {
        const claim = inputClaimsById.get(id);
        return claim ? [claim] : [];
      })
    : null;
  const selectNonRepetitive = (
    candidates: EditorialClaim[],
    limit: number,
  ) =>
    selectNonRepetitiveClaims(candidates, limit);
  const orderedClaims = [...uniqueClaims].sort(
    (left, right) =>
      Number(claimIntroducesSubject(right, input.name)) -
        Number(claimIntroducesSubject(left, input.name)) ||
      (importance[right.importance as keyof typeof importance] ?? 0) -
        (importance[left.importance as keyof typeof importance] ?? 0) ||
      right.chapter - left.chapter,
  );
  const summaryCandidates = leadEligibleEditorialClaims(
    plannedSourceClaims
      ? deduplicateEditorialClaimsForProse(plannedSourceClaims)
      : orderedClaims,
    input.name,
  );
  let summaryClaims = selectNonRepetitive(summaryCandidates, 4);
  if (summaryClaims.length === 0 && ownableClaims.length > 0) {
    // Lead-eligibility/dedup filtered every candidate away; fall back to the
    // raw ownable set rather than failing an entity the gate admitted.
    summaryClaims = selectNonRepetitive(
      deduplicateEditorialClaimsForProse(ownableClaims),
      4,
    );
  }
  const summaryClaimIds = plannedSourceClaims
    ? plannedSourceClaims
        .filter((claim) =>
          summaryClaims.some((summaryClaim) =>
            editorialClaimsOverlap(
              summaryClaim,
              claim,
              false,
              false,
            ) ||
            editorialClaimSubsumes(summaryClaim, claim),
          ),
        )
        .map((claim) => claim.id)
    : summaryClaims.map((claim) => claim.id);
  let currentClaims = selectNonRepetitive(
    orderedClaims.filter((claim) =>
      input.currentClaimIds.includes(claim.id),
    ),
    5,
  );
  if (currentClaims.length === 0) {
    // The cross-chapter prose dedup above can collapse the ONLY current claim
    // into an older near-duplicate (observed live: Ma'am Daly ch22, whose
    // "Ma'am Daly is a Spirit Medium." merged into ch14's "Daly is the Spirit
    // Medium."). The projection gate guarantees the raw current set is
    // non-empty for projected entities, so fall back to it instead of
    // throwing.
    currentClaims = selectNonRepetitive(
      ownableClaims.filter((claim) =>
        input.currentClaimIds.includes(claim.id),
      ),
      5,
    );
  }
  if (summaryClaims.length === 0 || currentClaims.length === 0) {
    throw new Error("SNAPSHOT_CURRENT_CLAIMS_MISSING");
  }
  return {
    entityId: input.entityId,
    summary: {
      text: summaryClaims
        .map((claim) => deterministicClaimText(claim, input.name))
        .join(" "),
      claimIds: summaryClaimIds,
    },
    keyPoints: [] as Array<{ text: string; claimIds: string[] }>,
    chapterUpdate: currentClaims.map((claim) => ({
      text: deterministicChapterUpdateText(claim, input.name),
      claimIds: [claim.id],
    })),
  };
}

export function deterministicEditorialFallbackFailure(
  input: EditorialInput,
  article: ReturnType<typeof buildDeterministicEditorialArticle>,
) {
  const claimsById = new Map(
    input.claims.map((claim) => [claim.id, claim]),
  );
  const expectedSummary = selectNonRepetitiveClaims(
    deduplicateEditorialClaimsForProse(
      article.summary.claimIds
        .map((id) => claimsById.get(id))
        .filter((claim): claim is EditorialClaim => Boolean(claim)),
    ),
    4,
  )
    .map((claim) => deterministicClaimText(claim, input.name))
    .join(" ");
  const updatesAreExact = deterministicChapterUpdatesAreSafe(
    input,
    article.chapterUpdate,
  );
  if (article.entityId !== input.entityId) return "ENTITY_MISMATCH";
  if (article.summary.claimIds.length === 0) return "NO_CITATIONS";
  if (!article.summary.claimIds.every((id) => claimsById.has(id))) {
    return "UNKNOWN_CITATION";
  }
  if (article.summary.text !== expectedSummary) {
    return "SUMMARY_NOT_EXACT";
  }
  if (article.chapterUpdate.length === 0) return "NO_CHAPTER_UPDATE";
  if (!updatesAreExact) return "UPDATE_NOT_EXACT";
  if (article.summary.text.length > maximumEditorialSummaryLength) {
    return "SUMMARY_TOO_LONG";
  }
  if (!mentionsTopicName(article.summary.text, input.name)) {
    return "SUBJECT_NAME_MISSING";
  }
  if (
    !editorialSummaryUsesRequiredSparseContext(
      input,
      article.summary.text,
    )
  ) {
    return "SPARSE_CONTEXT_OMITTED";
  }
  if (hasDirectQuotation(article.summary.text)) return "DIRECT_QUOTATION";
  if (hasEditorialMetaProse(article.summary.text)) {
    return "EDITORIAL_META";
  }
  if (
    hasWeakEditorialLead(
      article.summary.text,
      input.name,
      input.claims.length,
    )
  ) {
    return "WEAK_LEAD";
  }
  if (
    !hasDefinitionFirstEditorialLead(
      article.summary.text,
      input.name,
      input.claims.map((claim) => claim.statement),
    )
  ) {
    return "DEFINITION_NOT_FIRST";
  }
  return null;
}

export function deterministicEditorialFallbackIsSafe(
  input: EditorialInput,
  article: ReturnType<typeof buildDeterministicEditorialArticle>,
) {
  return deterministicEditorialFallbackFailure(input, article) === null;
}

// Editorial quality failures split into two tiers. Integrity and safety
// failures (missing/invalid/unknown citations, an omitted required claim, an
// internal citation marker, a verbatim quotation, an entity mismatch, or a
// broken deterministic fallback) block publication. Pure style, lead, and
// completeness failures (a weak or non-definitional lead, an episodic lead,
// omitted sparse context, meta-prose, or the subject name not being repeated)
// do NOT block: a grounded, cited article that covers its core plan publishes
// with a recorded quality warning rather than falling back to no summary at
// all. This was leaving notable, accurate entities (Smyrin Bakery, Lord of
// Storms) with no article. Grounding is verified separately and always blocks.
const blockingEditorialQualityCodes = new Set([
  "NO_CITATIONS",
  "INVALID_CITATION",
  "UNKNOWN_CITATION",
  "CORE_PLAN_OMITTED",
  "INTERNAL_CITATION_MARKERS",
  "DIRECT_QUOTATION",
  "ENTITY_MISMATCH",
  "SUMMARY_NOT_EXACT",
  "NO_CHAPTER_UPDATE",
  "UPDATE_NOT_EXACT",
  "SUMMARY_TOO_LONG",
]);

function isBlockingEditorialQualityFailure(code: string): boolean {
  return blockingEditorialQualityCodes.has(code);
}

export function deterministicChapterUpdatesAreSafe(
  input: EditorialInput,
  updates: Array<{ text: string; claimIds: string[] }>,
) {
  const claimsById = new Map(
    input.claims.map((claim) => [claim.id, claim]),
  );
  const currentIds = new Set(input.currentClaimIds);
  return updates.length > 0 && updates.every((update) => {
    if (update.claimIds.length !== 1) return false;
    const claimId = update.claimIds[0];
    const claim = claimId ? claimsById.get(claimId) : null;
    return (
      Boolean(claim && currentIds.has(claim.id)) &&
      update.text ===
        (claim
          ? deterministicChapterUpdateText(claim, input.name)
          : "")
    );
  });
}

export function pageClaims(
  page: ReaderEntityPage,
  options?: { safeInverse?: boolean },
): EditorialClaim[] {
  // pageClaims is a pure function without config access; the projection and
  // audit call sites read EDITORIAL_SAFE_INVERSE and thread it through here.
  const safeInverse = options?.safeInverse ?? true;
  return deduplicateEditorialClaims([
    ...page.observations.map((claim) => ({
      id: claim.id,
      kind: "observation" as const,
      chapter: claim.chapter,
      statement: claim.text,
      quote: claim.quote,
      status: claim.status,
      importance: claim.importance,
    })),
    ...page.structuredDetails.map((claim) => ({
      id: claim.id,
      kind: "structured_detail" as const,
      chapter: claim.chapter,
      statement: claim.text,
      quote: claim.quote,
      status: claim.status,
      importance: claim.importance,
    })),
    ...page.relationships.flatMap((claim) => {
      const directStatement =
        isIdentityPredicate(claim.predicate) &&
        hasEditorialMetaProse(claim.text)
          ? renderDirectIdentityProposition({
              canonicalName: page.topic.name,
              attestedAlternateNames: [
                claim.relatedTopic.name,
                ...page.aliases.map((alias) => alias.name),
              ],
              sourceText: claim.text,
              identityKind: claim.identityKind,
            })
          : claim.text;
      const { statement, contextual } =
        contextualizeRelationshipForEditorial({
          statement: directStatement,
          direction: claim.direction,
          predicate: claim.predicate,
          relatedTopicName: claim.relatedTopic.name,
          subjectName: page.topic.sourceName ?? page.topic.name,
          safeInverse,
        });
      return statement
        ? [{
            id: claim.id,
            kind: "relationship" as const,
            chapter: claim.chapter,
            statement,
            quote: claim.quote,
            status: claim.status,
            importance: claim.importance,
            contextual,
          }]
        : [];
    }),
    ...page.contextualMentions.map((claim) => ({
      id: claim.id,
      kind: claim.sourceClaimKind,
      chapter: claim.chapter,
      statement: `${claim.sourceTopic.name}: ${claim.text}`,
      quote: claim.quote,
      status: claim.status,
      importance: claim.importance,
      contextual: true,
      mentionSourceName: claim.sourceTopic.name,
    })),
  ]);
}

// V1 safe-inverse template map (EDITORIAL_SAFE_INVERSE). One directed edge
// genuinely asserts a fact about BOTH endpoints, but extraction stores only
// the actor-perspective sentence, which statementDefinesSubject rightly
// rejects on the object's page. For these predicates — and ONLY these — the
// object-side reading is unambiguous enough for a fixed copular re-voicing.
// DEFAULT-DENY: everything absent stays contextual, deliberately including
// is_a/was_a (classification), citizenship shapes (the North Ward / Masin
// fabrication class), mentioned_in, episodic action predicates, and
// possesses/has_possession_of/is_member_of/works_at (live data showed
// direction-corrupted and episodic edges in those classes at zero regain
// cost). Every template is copular so statementDefinesSubject passes by
// construction; each addition must keep the template-loop test green.
const safeInverseTemplates: ReadonlyMap<
  string,
  (subject: string, related: string) => string
> = new Map([
  ["owns_or_operates", (s, x) => `${s} is owned or operated by ${x}.`],
  ["is_located_at", (s, x) => `${s} is the location of ${x}.`],
  ["is_located_in", (s, x) => `${s} is the location of ${x}.`],
  ["is_on", (s, x) => `${s} is the location of ${x}.`],
  ["is_part_of", (s, x) => `${s} contains ${x}.`],
  ["is_the_master_of", (s, x) => `${s} is under the mastery of ${x}.`],
  [
    "placed_under_protection_of",
    (s, x) => `${s} is under the protection of ${x}.`,
  ],
  ["initiator_of", (s, x) => `${s} is initiated by ${x}.`],
  ["has_address_at", (s, x) => `${s} is the address of ${x}.`],
  ["was_consul_of", (s, x) => `${s} is where ${x} served as Consul.`],
]);

export const safeInverseRelationshipPredicates = [
  ...safeInverseTemplates.keys(),
];

/**
 * Render the subject-first inverse of an incoming relationship edge, or null
 * when no mechanical guard admits it. Guards: the predicate must be in the
 * default-deny template map (trimmed, lowercased string equality), and the
 * edge sentence must itself name the subject — a mis-resolved edge whose
 * prose never mentions this topic must not be re-voiced as a fluent assertion
 * about it (the audited "a Cabinet" shape). The caller supplies only
 * foreign-perspective incoming statements (direction === "incoming" and
 * !statementDefinesSubject).
 */
export function safeIncomingInverseStatement(input: {
  statement: string;
  predicate: string | undefined;
  relatedTopicName: string;
  subjectName: string;
}): string | null {
  const template = input.predicate
    ? safeInverseTemplates.get(input.predicate.trim().toLocaleLowerCase())
    : undefined;
  if (!template) return null;
  if (!mentionsTopicName(input.statement, input.subjectName)) return null;
  return template(input.subjectName, input.relatedTopicName);
}

export function contextualizeRelationshipForEditorial(input: {
  statement: string | null;
  direction: "outgoing" | "incoming";
  relatedTopicName: string;
  subjectName: string;
  predicate?: string;
  safeInverse?: boolean;
}) {
  const foreignPerspective =
    input.direction === "incoming" &&
    Boolean(
      input.statement &&
        !statementDefinesSubject(input.statement, input.subjectName),
    );
  // Safe subject-first inverse: an allowlisted incoming edge re-voices as a
  // copular subject-defining statement instead of a contextual mention, so
  // entities known only through such edges (Smyrin Bakery) can ground an
  // overview. The claim id/quote/status/importance carry through untouched.
  const inverse =
    foreignPerspective && input.safeInverse && input.statement
      ? safeIncomingInverseStatement({
          statement: input.statement,
          predicate: input.predicate,
          relatedTopicName: input.relatedTopicName,
          subjectName: input.subjectName,
        })
      : null;
  if (inverse !== null) {
    return { statement: inverse, contextual: false };
  }
  return {
    statement:
      input.statement && foreignPerspective
        ? `${input.relatedTopicName}: ${input.statement}`
        : input.statement,
    contextual: foreignPerspective,
  };
}

async function ensureEditorialVersions(
  db: ReturnType<typeof createDatabase>["db"],
  config: IngestionConfig,
): Promise<EditorialVersions> {
  const chatModel = chatModelIdentity(config);
  const configuration = {
    purpose: "chapter-scoped-encyclopedia-editorial",
    ...(chatModel.provider === "vercel-ai-gateway"
      ? {
          chatProvider: chatModel.provider,
          reasoningPolicy: chatModel.reasoningPolicy,
        }
      : { thinking: "selective-low" }),
    temperature: 0,
    projections: ["article", "entity_presentation"],
    requestTimeoutMs: editorialRequestTimeoutMs,
    structuredRepairAttempts: editorialStructuredRepairAttempts,
  };
  const model = await ensureModelConfiguration({
    db,
    role: "snapshot",
    provider: chatModel.provider,
    modelTag: chatModel.model,
    configuration,
  });
  const prompt = await ensureCurrentPrompt({
    db,
    role: "snapshot",
    template: editorialSystemPrompt,
  });
  const contentHash = prompt.contentHash;
  const moduleSourceHash = await moduleSourceFingerprint(import.meta.url);
  const editorialPolicyHash =
    await editorialPolicyDependencyFingerprint();
  return {
    modelVersionId: model.id,
    promptVersionId: prompt.id,
    articleCompilerFingerprint: sha256(
      JSON.stringify({
        model: chatModel.cacheTag,
        contentHash,
        projection: entityArticleProjection,
        moduleSourceHash,
        editorialPolicyHash,
      }),
    ),
    presentationCompilerFingerprint: sha256(
      JSON.stringify({
        model: chatModel.cacheTag,
        contentHash,
        projection: entityPresentationProjection,
        moduleSourceHash,
        editorialPolicyHash,
        identityPolicyFingerprint: readerIdentityPolicyFingerprint(
          config.BOOK_SLUG,
        ),
      }),
    ),
  };
}

// Exported for the .replay-rich-summary.mjs battery (production generation
// path on reconstructed inputs); production callers are unchanged.
export async function generateEditorialBatch(
  config: IngestionConfig,
  inputs: EditorialInput[],
) {
  if (inputs.length !== 1) throw new Error("SNAPSHOT_BATCH_SIZE_INVALID");
  const input = inputs[0];
  if (!input) throw new Error("SNAPSHOT_INPUT_MISSING");
  const reasoning = needsEditorialReasoning(input) ? "low" : false;
  const directPlanningClaims = deduplicateEditorialClaimsForProse(
    input.claims.filter((claim) =>
      isOwnableEditorialClaim(claim, input.name),
    ),
  );
  // Never pad a thin lead with foreign claims (mentions and object-role
  // relationships that are genuinely about ANOTHER topic). That padding is
  // exactly what fabricated other-topic summaries — e.g. "Lanti Wine" describing
  // "the Eye of the Spirit". Ownable contextual claims (subject-defining
  // incoming relationships, same-named-sibling mentions) remain eligible so
  // entities legitimately known through relationships still ground a lead. A
  // thin ownable set yields a thin but correct summary; a zero-ownable entity
  // never reaches here (the projection gate skips it and it renders as
  // overviewStatus: "evidence_fallback").
  const planningClaimsBeforeQuotePolicy = directPlanningClaims;
  const richSummaryEnabled = config.EDITORIAL_RICH_SUMMARY !== "0";
  const planningClaims = boundEditorialPlanningSlate(
    leadEligibleEditorialClaims(
      planningClaimsBeforeQuotePolicy,
      input.name,
    ),
    richSummaryEnabled,
    {
      previousSummaryClaimIds: new Set(input.previousSummaryClaimIds ?? []),
      currentClaimIds: new Set(input.currentClaimIds),
    },
  );
  const originalClaimIndex = new Map(
    input.claims.map((claim, index) => [claim.id, index]),
  );
  const planningCandidates = planningClaims.flatMap((claim) => {
    const sourceClaimIndex = originalClaimIndex.get(claim.id);
    return sourceClaimIndex === undefined
      ? []
      : [
          {
            claimIndex: 0,
            sourceClaimIndex,
            claim,
          },
        ];
  }).map((candidate, claimIndex) => ({
    ...candidate,
    claimIndex,
  }));
  const editorialSubject = {
    entityId: input.entityId,
    name: input.name,
    kind: input.kind,
    chapter: input.chapter,
    knownNames: input.names.map((name) => ({
      text: name.text,
      kind: name.kind,
      firstKnownChapter: name.chapter,
    })),
    previousSummary: input.previousSummary,
    previousKeyPoints: input.previousKeyPoints,
    claims: planningCandidates.map(({ claimIndex, claim }) => ({
      claimIndex,
      ...claim,
    })),
    currentClaimIds: input.currentClaimIds,
  };
  // EDITORIAL_RICH_SUMMARY (default ON, "0" restores the legacy one-line
  // contract byte-for-byte): mass-scaled unit budgets, arc-coverage planner
  // guidance, multi-claim units, and compact multi-sentence unit realizations
  // verified per-unit.
  const richSummary = richSummaryEnabled;
  const planBudgets = editorialPlanBudgetsFor(
    planningCandidates.length,
    richSummary,
  );
  const planPacket = {
    task: richSummary ? editorialPlanTaskRich : editorialPlanTask,
    subject: editorialSubject,
  };
  const generatePlan = (
    namespace: string,
    packet: Record<string, unknown>,
  ) =>
    cachedStructured(
      config,
      namespace,
      editorialPlanProposalSchema,
      packet,
      () =>
        editorialStructuredChat(
          config,
          editorialPlanProposalSchema,
          [
            { role: "system", content: editorialSystemPrompt },
            { role: "user", content: JSON.stringify(packet) },
          ],
          {
            reasoning: true,
            operation: `editorial:${namespace}`,
            formatSchema: editorialPlanProposalSchema,
            // Deep slates marginally trigger a degenerate index-array
            // generation loop (temp-0, warm-KV prompt-cache variant: Dunn 2/3
            // OUTPUT_BUDGET_EXHAUSTED at 2048 AND 4096, robust across all
            // four retry seeds; think is already forced off on ollama).
            // DOCUMENTED RESIDUAL MARGINAL, not chased: the failure state is
            // the deterministic fallback (today's production behavior) for
            // that one boundary, and the next boundary's changed packet
            // cold-evaluates and retries fresh. Headroom only; the loop is
            // seed-robust so more retries would not help.
            numPredict: richSummary ? 4_096 : editorialNumPredict.planner,
          },
        ),
    );
  let editorialPlan: EditorialPlan;
  try {
    editorialPlan = compileEditorialPlan(
      await generatePlan("planner-summary-content", planPacket),
      planningCandidates.map((candidate) => candidate.claim),
      input.name,
      planBudgets,
    );
    if (
      !editorialPlanIsStructurallyValid(
        editorialPlan,
        planningCandidates.length,
        planBudgets,
      )
    ) {
      throw new Error("SNAPSHOT_EDITORIAL_PLAN_INVALID");
    }
  } catch (error) {
    reportSnapshotProgress({
      chapter: input.chapter,
      entityId: input.entityId,
      stage: "content_selection",
      state: "fallback",
      diagnosticCode: safeSnapshotFailureCode(error),
    });
    editorialPlan = buildDeterministicEditorialPlan(
      planningCandidates.map((candidate) => candidate.claim),
      input.name,
    );
  }
  const sourceEditorialPlan = editorialPlanSchema.parse({
    selections: editorialPlan.selections.flatMap((selection) => {
      const candidate = planningCandidates[selection.claimIndex];
      return candidate
        ? [
            {
              ...selection,
              claimIndex: candidate.sourceClaimIndex,
            },
          ]
        : [];
    }),
  });
  const plannedSummaryClaimIds = sourceEditorialPlan.selections.flatMap(
    (selection) => {
      const claim = input.claims[selection.claimIndex];
      return claim ? [claim.id] : [];
    },
  );
  const plannedSummaryClaimIndexes = new Set(
    sourceEditorialPlan.selections.map(
      (selection) => selection.claimIndex,
    ),
  );
  const requiredCoreSummaryClaimIds = sourceEditorialPlan.selections
    .filter((selection) => selection.priority === "core")
    .flatMap((selection) => {
      const claim = input.claims[selection.claimIndex];
      return claim ? [claim.id] : [];
    });
  const {
    claims: _planningClaims,
    ...editorialSubjectWithoutPlanningClaims
  } = editorialSubject;
  const realizationClaimIndexGroups =
    compileEditorialRealizationClaimGroups(
      sourceEditorialPlan.selections,
      new Set(
        input.claims.flatMap((claim, claimIndex) =>
          claim.contextual ? [claimIndex] : [],
        ),
      ),
      editorialUnitClaimBound(richSummary),
    );
  const plannedEditorialSubject = {
    ...editorialSubjectWithoutPlanningClaims,
    requiredContextNames: sparseContextSourceNames(input),
    units: realizationClaimIndexGroups.flatMap(
      (claimIndexes, unitIndex) => {
        const claims = claimIndexes.flatMap((claimIndex) => {
          const claim = input.claims[claimIndex];
          return claim
            ? [validatedEditorialClaimForWriter(claim)]
            : [];
        });
        if (claims.length !== claimIndexes.length) return [];
        return [
          {
            unitIndex,
            claims,
          },
        ];
      },
    ),
  };
  const summaryPacket = {
    task: richSummary
      ? editorialRealizationTaskRich
      : editorialRealizationTask,
    subject: plannedEditorialSubject,
  };
  let summaryResult: {
    sentences: Array<{ text: string; claimIndexes: number[] }>;
  };
  let deterministicSummaryFallbackUsed = false;
  try {
    const realizationResult = await cachedStructured(
      config,
      "writer-attributed-units",
      editorialRealizationBatchSchema,
      summaryPacket,
      () =>
        editorialStructuredChat(
          config,
          editorialRealizationBatchSchema,
          [
            { role: "system", content: editorialSystemPrompt },
            {
              role: "user",
              content: JSON.stringify({
                task:
                  "Realize every attributed unit as one encyclopedia sentence.",
                subject: {
                  name: "Oren",
                  kind: "person",
                  requiredContextNames: ["Mara"],
                  units: [
                    {
                      unitIndex: 0,
                      claims: [
                        {
                          statement: "Oren is Mara's elder brother.",
                          status: "confirmed",
                        },
                        {
                          statement:
                            "Oren works as an archivist at the Lantern Archive.",
                          status: "confirmed",
                        },
                      ],
                    },
                  ],
                },
              }),
            },
            {
              role: "assistant",
              content: JSON.stringify({
                realizations: [
                  [
                    0,
                    "Oren is Mara's elder brother and works as an archivist at the Lantern Archive.",
                  ],
                ],
              }),
            },
            { role: "user", content: JSON.stringify(summaryPacket) },
          ],
          {
            reasoning: Boolean(reasoning),
            operation: "editorial:writer-attributed-units",
            formatSchema: editorialRealizationBatchSchema,
            numPredict: richSummary ? 3_072 : editorialNumPredict.writer,
          },
        ),
    );
    summaryResult = bindEditorialRealizations(
      realizationResult,
      realizationClaimIndexGroups,
      editorialSummaryLengthCap(richSummary),
    );
  } catch (error) {
    reportSnapshotProgress({
      chapter: input.chapter,
      entityId: input.entityId,
      stage: "summary",
      state: "fallback",
      diagnosticCode: safeSnapshotFailureCode(error),
    });
    const fallback = buildDeterministicEditorialArticle(
      input,
      plannedSummaryClaimIds,
    );
    summaryResult = {
      sentences: [
        {
          text: fallback.summary.text,
          claimIndexes: fallback.summary.claimIds.flatMap((claimId) => {
            const index = input.claims.findIndex(
              (claim) => claim.id === claimId,
            );
            return index >= 0 ? [index] : [];
          }),
        },
      ],
    };
    deterministicSummaryFallbackUsed = true;
  }
  if (!deterministicSummaryFallbackUsed) {
    const attestedSummaryPhrases = [
      ...input.names.map((name) => name.text),
      ...input.claims.map((claim) => claim.statement),
    ];
    summaryResult = {
      sentences: summaryResult.sentences.map((sentence) => ({
        ...sentence,
        text: stripAttestedQuotationMarks(
          stripInternalCitationMarkers(sentence.text),
          attestedSummaryPhrases,
        ),
      })),
    };
  }
  const currentIds = new Set(input.currentClaimIds);
  const currentClaims = input.claims.filter((claim) =>
    currentIds.has(claim.id),
  );
  const deterministicUpdates = buildDeterministicEditorialArticle(
    input,
    plannedSummaryClaimIds,
  ).chapterUpdate;
  if (
    !deterministicChapterUpdatesAreSafe(input, deterministicUpdates)
  ) {
    throw new Error("SNAPSHOT_DETERMINISTIC_UPDATES_INVALID");
  }
  const updateResult = {
    updates: deterministicUpdates.map((item) => ({
      text: item.text,
      claimIndexes: item.claimIds.flatMap((claimId) => {
        const index = currentClaims.findIndex(
          (claim) => claim.id === claimId,
        );
        return index >= 0 ? [index] : [];
      }),
    })),
  };
  const createArticle = () => {
    const summaryClaimIds = [
      ...new Set(
        summaryResult.sentences.flatMap((sentence) =>
          sentence.claimIndexes.flatMap((index) => {
            if (!plannedSummaryClaimIndexes.has(index)) return [];
            const claim = input.claims[index];
            return claim ? [claim.id] : [];
          }),
        ),
      ),
    ];
    const chapterUpdate = updateResult.updates.flatMap((update) => {
      const claimIds = [
        ...new Set(
          update.claimIndexes.flatMap((index) => {
            const claim = currentClaims[index];
            return claim ? [claim.id] : [];
          }),
        ),
      ];
      return claimIds.length > 0
        ? [
            {
              text: cleanChapterUpdate(update.text),
              claimIds,
            },
          ]
        : [];
    });
    return {
      entityId: input.entityId,
      summary: {
        text: summaryResult.sentences
          .map((sentence) => sentence.text)
          .join(" "),
        claimIds: summaryClaimIds,
      },
      keyPoints: [] as Array<{ text: string; claimIds: string[] }>,
      chapterUpdate,
    };
  };
  const summaryHasInvalidCitations = () =>
    summaryResult.sentences.some((sentence) =>
      sentence.claimIndexes.some(
        (index) => !plannedSummaryClaimIndexes.has(index),
      ),
    );
  let article = createArticle();
  const articleCoversCorePlan = (candidate: typeof article) =>
    requiredCoreSummaryClaimIds.every((claimId) =>
      candidate.summary.claimIds.includes(claimId),
    );
  const safeFallback = (failureCode: string) => {
    const fallback = buildDeterministicEditorialArticle(
      input,
      plannedSummaryClaimIds,
    );
    if (!articleCoversCorePlan(fallback)) {
      throw new Error(`${failureCode}:CORE_PLAN_OMITTED`);
    }
    const fallbackFailure = deterministicEditorialFallbackFailure(
      input,
      fallback,
    );
    if (
      fallbackFailure &&
      isBlockingEditorialQualityFailure(fallbackFailure)
    ) {
      throw new Error(`${failureCode}:${fallbackFailure}`);
    }
    if (fallbackFailure) {
      reportSnapshotProgress({
        chapter: input.chapter,
        entityId: input.entityId,
        stage: "summary_quality",
        state: "warn",
        diagnosticCode: fallbackFailure,
      });
    }
    return [{ input, article: fallback }];
  };
  if (deterministicSummaryFallbackUsed) {
    if (!articleCoversCorePlan(article)) {
      throw new Error(
        "SNAPSHOT_EDITORIAL_FALLBACK_INVALID:CORE_PLAN_OMITTED",
      );
    }
    const fallbackFailure = deterministicEditorialFallbackFailure(
      input,
      article,
    );
    if (
      fallbackFailure &&
      isBlockingEditorialQualityFailure(fallbackFailure)
    ) {
      throw new Error(
        `SNAPSHOT_EDITORIAL_FALLBACK_INVALID:${fallbackFailure}`,
      );
    }
    if (fallbackFailure) {
      reportSnapshotProgress({
        chapter: input.chapter,
        entityId: input.entityId,
        stage: "summary_quality",
        state: "warn",
        diagnosticCode: fallbackFailure,
      });
    }
    return [{ input, article }];
  }
  const verify = async (namespace: string) => {
    const candidateClaimsById = new Map(
      input.claims.map((claim) => [claim.id, claim]),
    );
    if (
      summaryResult.sentences.some((sentence) =>
        inventsDirectSubjectLocation(
          sentence.text,
          input.name,
          sentence.claimIndexes.flatMap((claimIndex) => {
            const claim = input.claims[claimIndex];
            return claim ? [claim] : [];
          }),
        ),
      )
    ) {
      return { summarySupported: false };
    }
    const items = summaryResult.sentences.map(
      (sentence, sentenceIndex) => {
        const sentenceClaimIds = sentence.claimIndexes.flatMap(
          (index) => {
            if (!plannedSummaryClaimIndexes.has(index)) return [];
            const claim = input.claims[index];
            return claim ? [claim.id] : [];
          },
        );
        return {
          sentenceIndex,
          subjectName: input.name,
          subjectKind: input.kind,
          proposition: sentence.text,
          evidence: sentenceClaimIds.flatMap((claimId) => {
            const claim = candidateClaimsById.get(claimId);
            return claim
              ? [
                  {
                    statement: claim.statement,
                    epistemicStatus: claim.status,
                  },
                ]
              : [];
          }),
        };
      },
    );
    if (config.EDITORIAL_VERIFIER_BATCH !== "0") {
      const packet = {
        subjectName: input.name,
        subjectKind: input.kind,
        sentences: items.map((item) => ({
          sentenceIndex: item.sentenceIndex,
          proposition: item.proposition,
          evidence: item.evidence,
        })),
      };
      // Cache-key note: the verifier SYSTEM prompt is not part of the key
      // (protocol keys the shared editorialSystemPrompt), so an identical
      // {proposition, evidence} packet can share a verdict across the
      // legacy/rich arms. Deliberate: both arms apply identical fail-closed
      // judgment semantics — the rich prompt only relabels the proposition
      // shape — so a shared verdict is correct for both.
      const result = await cachedStructured(
        config,
        `${namespace}-summary-batch`,
        editorialGroundingBatchVerificationSchema,
        packet,
        () =>
          editorialStructuredChat(
            config,
            editorialGroundingBatchVerificationSchema,
            [
              {
                role: "system",
                content: richSummary
                  ? editorialGroundingBatchVerifierSystemPromptRich
                  : editorialGroundingBatchVerifierSystemPrompt,
              },
              {
                role: "user",
                content: JSON.stringify(packet),
              },
            ],
            {
              reasoning: Boolean(reasoning),
              operation: `editorial:${namespace}-summary-batch`,
              formatSchema:
                editorialGroundingBatchVerificationFormatSchema,
              numPredict: Math.max(
                editorialNumPredict.verifier,
                256 + items.length * 48,
              ),
            },
          ),
      );
      // Exact-cardinality, fail-closed: every input sentence must receive exactly
      // one verdict and every verdict must be supported; a missing, duplicate, or
      // extra verdict makes the whole summary unsupported (it then falls back to
      // the deterministic article). This preserves the per-sentence grounding
      // guarantee instead of trusting an incomplete batch response.
      const supportedByIndex = new Map(
        result.verdicts.map((verdict) => [
          verdict.sentenceIndex,
          verdict.supported,
        ]),
      );
      if (
        result.verdicts.length !== items.length ||
        supportedByIndex.size !== items.length
      ) {
        return { summarySupported: false };
      }
      for (const item of items) {
        if (supportedByIndex.get(item.sentenceIndex) !== true) {
          return { summarySupported: false };
        }
      }
      return { summarySupported: true };
    }
    for (const item of items) {
      const verdict = await cachedStructured(
        config,
        `${namespace}-summary-sentence`,
        editorialGroundingVerificationSchema,
        item,
        () =>
          editorialStructuredChat(
            config,
            editorialGroundingVerificationSchema,
            [
              {
                role: "system",
                content: richSummary
                  ? editorialGroundingVerifierSystemPromptRich
                  : editorialGroundingVerifierSystemPrompt,
              },
              {
                role: "user",
                content: JSON.stringify(item),
              },
            ],
            {
              reasoning: Boolean(reasoning),
              operation: `editorial:${namespace}-summary-sentence`,
              formatSchema:
                editorialGroundingVerificationFormatSchema,
              numPredict: editorialNumPredict.verifier,
            },
          ),
      );
      if (!verdict.supported) return { summarySupported: false };
    }
    return { summarySupported: true };
  };

  let verification: Awaited<ReturnType<typeof verify>>;
  try {
    verification = await verify("verifier-editorial-quality");
  } catch (error) {
    reportSnapshotProgress({
      chapter: input.chapter,
      entityId: input.entityId,
      stage: "summary_grounding",
      state: "fallback",
      diagnosticCode: safeSnapshotFailureCode(error),
    });
    return safeFallback("SNAPSHOT_EDITORIAL_FALLBACK_INVALID");
  }
  if (!verification.summarySupported) {
    return safeFallback("SNAPSHOT_EDITORIAL_GROUNDING_FAILED");
  }
  const qualityFailure =
    article.summary.claimIds.length === 0
      ? "NO_CITATIONS"
      : summaryHasInvalidCitations()
        ? "INVALID_CITATION"
        : !editorialSummaryCoversCorePlan(
              sourceEditorialPlan,
              summaryResult.sentences.flatMap(
                (sentence) => sentence.claimIndexes,
              ),
            )
          ? "CORE_PLAN_OMITTED"
          : !editorialSummaryUsesRequiredSparseContext(
                input,
                article.summary.text,
              )
            ? "SPARSE_CONTEXT_OMITTED"
            : hasInternalCitationMarkers(article.summary.text)
                ? "INTERNAL_CITATION_MARKERS"
              : hasDirectQuotation(article.summary.text)
                ? "DIRECT_QUOTATION"
                : hasEditorialMetaProse(article.summary.text)
                    ? "EDITORIAL_META"
                  : hasEpisodicEditorialLead(
                        article.summary.text,
                        input.name,
                        input.claims.length,
                        input.kind,
                      )
                    ? "EPISODIC_LEAD"
                    : hasWeakEditorialLead(
                          article.summary.text,
                          input.name,
                          input.claims.length,
                        )
                      ? "WEAK_LEAD"
                      : !hasDefinitionFirstEditorialLead(
                            article.summary.text,
                            input.name,
                            input.claims.map(
                              (claim) => claim.statement,
                            ),
                          )
                        ? "DEFINITION_NOT_FIRST"
                        : null;
  if (
    qualityFailure &&
    isBlockingEditorialQualityFailure(qualityFailure)
  ) {
    return safeFallback(
      `SNAPSHOT_EDITORIAL_QUALITY_FAILED:${qualityFailure}`,
    );
  }
  if (qualityFailure) {
    // Style/lead/completeness issue only: the grounded, cited, core-plan
    // article publishes as-is with a warning instead of failing to no summary.
    reportSnapshotProgress({
      chapter: input.chapter,
      entityId: input.entityId,
      stage: "summary_quality",
      state: "warn",
      diagnosticCode: qualityFailure,
    });
  }
  if (
    !deterministicChapterUpdatesAreSafe(
      input,
      article.chapterUpdate,
    )
  ) {
    throw new Error("SNAPSHOT_DETERMINISTIC_UPDATES_INVALID");
  }
  return [
    {
      input,
      article,
    },
  ];
}

export interface PublishedSnapshotBuildRequest {
  fromChapter?: number;
  throughChapter?: number;
  refresh?: boolean;
  entitySlugs?: readonly string[];
  activateReaderBoundary?: boolean;
}

export function resolvePublishedSnapshotBuildRange(
  publishedThroughChapter: number,
  request: PublishedSnapshotBuildRequest = {},
) {
  const fromChapter = request.fromChapter ?? 1;
  if (!Number.isSafeInteger(fromChapter) || fromChapter < 1) {
    throw new Error("SNAPSHOT_FROM_CHAPTER_INVALID");
  }
  if (
    request.throughChapter !== undefined &&
    (!Number.isSafeInteger(request.throughChapter) ||
      request.throughChapter < 1)
  ) {
    throw new Error("SNAPSHOT_THROUGH_CHAPTER_INVALID");
  }
  return {
    fromChapter,
    throughChapter: Math.min(
      request.throughChapter ?? publishedThroughChapter,
      publishedThroughChapter,
    ),
  };
}

export function publishedSnapshotBuildActivatesReaderBoundary(
  request: PublishedSnapshotBuildRequest = {},
) {
  return request.activateReaderBoundary ?? false;
}

export async function backfillPublishedSnapshots(
  config: IngestionConfig,
  request: PublishedSnapshotBuildRequest = {},
) {
  const { db, connection } = createDatabase(config.DATABASE_URL);
  try {
    const [book] = await db
      .select({
        id: books.id,
        publishedThroughChapter: books.publishedThroughChapter,
        readerThroughChapter: books.readerThroughChapter,
      })
      .from(books)
      .where(eq(books.slug, config.BOOK_SLUG))
      .limit(1);
    if (!book) throw new Error("INGEST_BOOK_NOT_CONFIGURED");
    const { fromChapter, throughChapter } =
      resolvePublishedSnapshotBuildRange(
        book.publishedThroughChapter,
        request,
      );
    const requestedEntitySlugs = request.entitySlugs
      ? new Set(request.entitySlugs)
      : null;
    const refresh = request.refresh ?? false;
    // Projection backfills are not reader-boundary authority. The normal
    // editorial-boundary coordinator opts in only after the reviewed ledger
    // has published for the chapter.
    const activateReaderBoundary =
      publishedSnapshotBuildActivatesReaderBoundary(request);
    if (
      requestedEntitySlugs &&
      [...requestedEntitySlugs].some((slug) => slug.trim().length === 0)
    ) {
      throw new Error("SNAPSHOT_ENTITY_SLUG_INVALID");
    }
    const versions = await ensureEditorialVersions(db, config);
    let snapshotsPublished = 0;
    let presentationsPublished = 0;
    let presentationBuildsReused = 0;
    let snapshotsFailed = 0;
    let readerThroughChapter = book.readerThroughChapter;
    const advanceReaderBoundary = async (chapter: number) => {
      if (chapter !== readerThroughChapter + 1) return;
      const advanced = await db
        .update(books)
        .set({
          readerThroughChapter: chapter,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(books.id, book.id),
            eq(books.readerThroughChapter, readerThroughChapter),
          ),
        )
        .returning({ id: books.id });
      if (advanced.length !== 1) {
        throw new Error("SNAPSHOT_READER_BOUNDARY_RACE");
      }
      readerThroughChapter = chapter;
    };
    const advanceReaderBoundaryAfterProjectionAttempt = async (
      chapter: number,
    ) => {
      if (chapter !== readerThroughChapter + 1) return;
      // Validated claims are the reader boundary. Article snapshots are
      // repairable projections: a missing overview degrades only that entry,
      // whose page falls back to its chapter-safe facts. The article audit and
      // repair command still report and rebuild failed projections.
      await advanceReaderBoundary(chapter);
    };

    for (
      let chapter = fromChapter;
      chapter <= throughChapter;
      chapter += 1
    ) {
      const [document] = await db
        .select({ id: documents.id, contentHash: documents.contentHash })
        .from(documents)
        .where(
          and(
            eq(documents.bookId, book.id),
            eq(documents.kind, "chapter"),
            eq(documents.canonicalChapter, chapter),
          ),
        )
        .limit(1);
      if (!document) continue;
      await db
        .update(ingestionRuns)
        .set({
          state: "failed",
          diagnosticCode: "SNAPSHOT_PREVIOUS_RUN_INTERRUPTED",
          finishedAt: new Date(),
        })
        .where(
          and(
            eq(ingestionRuns.bookId, book.id),
            eq(ingestionRuns.chapter, chapter),
            eq(ingestionRuns.stage, "snapshot"),
            eq(ingestionRuns.state, "running"),
          ),
        );
      const changed = await db.execute<{ entityId: string }>(sql`
        select distinct entity_id as "entityId"
        from (
          select entity_id
          from knowledge.entity_names
          where book_id = ${book.id}
            and publication_state = 'published'
            and visible_from_chapter = ${chapter}
            and ${activeClaimSql("entity_name", entityNames.id)}
          union all
          select entity_id
          from knowledge.observations
          where book_id = ${book.id}
            and publication_state = 'published'
            and visible_from_chapter = ${chapter}
            and ${activeClaimSql("observation", observations.id)}
          union all
          select subject_entity_id
          from knowledge.structured_observations
          where book_id = ${book.id}
            and publication_state = 'published'
            and visible_from_chapter = ${chapter}
            and ${activeClaimSql(
              "structured_detail",
              structuredObservations.id,
            )}
          union all
          select subject_entity_id
          from knowledge.relationship_observations
          where book_id = ${book.id}
            and publication_state = 'published'
            and visible_from_chapter = ${chapter}
            and ${activeClaimSql(
              "relationship",
              relationshipObservations.id,
            )}
          union all
          select object_entity_id
          from knowledge.relationship_observations
          where book_id = ${book.id}
            and publication_state = 'published'
            and visible_from_chapter = ${chapter}
            and ${activeClaimSql(
              "relationship",
              relationshipObservations.id,
            )}
        ) changed
      `);
      const entityIdSet = new Set(
        Array.from(changed).map((row) => row.entityId),
      );
      const [
        structuredContextClaims,
        observationContextClaims,
        contextNames,
      ] = await Promise.all([
        db
          .select({ text: structuredObservations.readerText })
          .from(structuredObservations)
          .where(
            and(
              eq(structuredObservations.bookId, book.id),
              eq(structuredObservations.publicationState, "published"),
              eq(structuredObservations.visibleFromChapter, chapter),
              activeClaimSql(
                "structured_detail",
                structuredObservations.id,
              ),
            ),
          ),
        db
          .select({ text: observations.readerText })
          .from(observations)
          .where(
            and(
              eq(observations.bookId, book.id),
              eq(observations.publicationState, "published"),
              eq(observations.visibleFromChapter, chapter),
              activeClaimSql("observation", observations.id),
            ),
          ),
        db
          .select({
            entityId: entityNames.entityId,
            name: entityNames.displayName,
          })
          .from(entityNames)
          .where(
            and(
              eq(entityNames.bookId, book.id),
              eq(entityNames.publicationState, "published"),
              sql`${entityNames.visibleFromChapter} <= ${chapter}`,
              activeClaimSql("entity_name", entityNames.id),
            ),
          ),
      ]);
      const contextClaims = [
        ...structuredContextClaims,
        ...observationContextClaims,
      ];
      for (const name of contextNames) {
        if (
          contextClaims.some((claim) =>
            readerTextMentionsName(claim.text, name.name),
          )
        ) {
          entityIdSet.add(name.entityId);
        }
      }
      // Zero-published-snapshot recovery: an entity whose snapshot publication
      // failed at an earlier boundary has zero active published snapshots and
      // only re-entered this changed-entity population when a later chapter
      // happened to re-touch it — a black hole (7/308 entities in the 50/50
      // run). Such an entity is now always eligible for regeneration at the
      // next boundary. Default ON; SNAPSHOT_ZERO_PUBLISHED_RETRY="0" restores
      // the changed-entities-only population for A/B.
      const zeroSnapshotRetry =
        config.SNAPSHOT_ZERO_PUBLISHED_RETRY !== "0";
      const zeroSnapshotEntityIds = new Set<string>();
      if (zeroSnapshotRetry) {
        const unsnapshotted = await db.execute<{ entityId: string }>(sql`
          select distinct entity_id as "entityId"
          from knowledge.entity_names
          where book_id = ${book.id}
            and publication_state = 'published'
            and visible_from_chapter <= ${chapter}
            and ${activeClaimSql("entity_name", entityNames.id)}
            and not exists (
              select 1
              from knowledge.entity_snapshots
              where entity_snapshots.book_id = ${book.id}
                and entity_snapshots.entity_id = entity_names.entity_id
                and entity_snapshots.publication_state = 'published'
                and ${activeClaimSql("snapshot", entitySnapshots.id)}
            )
        `);
        for (const row of Array.from(unsnapshotted)) {
          zeroSnapshotEntityIds.add(row.entityId);
          entityIdSet.add(row.entityId);
        }
      }
      const entityIds = [...entityIdSet];
      if (entityIds.length === 0) {
        if (activateReaderBoundary) {
          await advanceReaderBoundaryAfterProjectionAttempt(chapter);
        }
        continue;
      }
      const [
        existingSnapshots,
        existingPresentations,
        existingPresentationReceipts,
      ] =
        await Promise.all([
          db
            .select({
              id: entitySnapshots.id,
              entityId: entitySnapshots.entityId,
              inputHash: entitySnapshots.inputHash,
            })
            .from(entitySnapshots)
            .where(
              and(
                eq(entitySnapshots.bookId, book.id),
                eq(entitySnapshots.visibleFromChapter, chapter),
                eq(entitySnapshots.publicationState, "published"),
                activeClaimSql(
                  "snapshot",
                  entitySnapshots.id,
                ),
              ),
            ),
          db
            .select({
              id: entityPresentations.id,
              entityId: entityPresentations.entityId,
              inputHash: entityPresentations.inputHash,
            })
            .from(entityPresentations)
            .where(
              and(
                eq(entityPresentations.bookId, book.id),
                eq(entityPresentations.visibleFromChapter, chapter),
                eq(entityPresentations.publicationState, "published"),
                activeClaimSql(
                  "entity_presentation",
                  entityPresentations.id,
                ),
              ),
            ),
          db
            .select({
              entityId: entityPresentationBuilds.entityId,
              inputHash: entityPresentationBuilds.inputHash,
            })
            .from(entityPresentationBuilds)
            .innerJoin(
              entityPresentations,
              eq(
                entityPresentations.id,
                entityPresentationBuilds.presentationId,
              ),
            )
            .where(
              and(
                eq(entityPresentationBuilds.bookId, book.id),
                eq(
                  entityPresentationBuilds.boundaryChapter,
                  chapter,
                ),
                eq(entityPresentations.publicationState, "published"),
                activeClaimSql(
                  "entity_presentation",
                  entityPresentations.id,
                ),
              ),
            ),
        ]);
      const existingSnapshotBuilds = new Set(
        existingSnapshots.map(
          (row) => `${row.entityId}\0${row.inputHash}`,
        ),
      );
      const existingPresentationBuilds = new Set(
        [...existingPresentations, ...existingPresentationReceipts].map(
          (row) => `${row.entityId}\0${row.inputHash}`,
        ),
      );
      const scope = createReaderScope({
        bookId: book.id,
        bookSlug: config.BOOK_SLUG,
        requestedChapter: chapter,
        publishedThroughChapter: book.publishedThroughChapter,
      });
      const selectedNames = await loadVisiblePreferredNameRows(
        db,
        scope,
        { entityIds },
      );
      const selectedNameByEntity = new Map(
        selectedNames.map((name) => [name.entityId, name]),
      );
      const inputs: EditorialInput[] = [];
      const inputEntityIds = new Set<string>();
      const staleProjectionRetractions: Array<
        typeof claimAdjudications.$inferInsert
      > = [];
      const ownedOnlyGate = config.EDITORIAL_OWNED_ONLY !== "0";
      const safeInverseGate = config.EDITORIAL_SAFE_INVERSE !== "0";
      for (const entityId of entityIds) {
        const name = selectedNameByEntity.get(entityId);
        if (!name) continue;
        // Write-time consumer: the reader-side name union must not silently
        // change the editorial model's input (names, claims, previousSummary)
        // or the projection cache keys with the env flag. Promoting the union
        // into editorial is a separately flagged decision (EDITORIAL_NAME_UNION),
        // mirroring the historian pin.
        const page = await getEntityPage(db, scope, name.slug, {
          nameUnion: false,
        });
        if (!page) continue;
        if (
          requestedEntitySlugs &&
          !requestedEntitySlugs.has(page.topic.slug)
        ) {
          continue;
        }
        if (
          inputEntityIds.has(page.topic.entityId)
        ) {
          continue;
        }
        const claims = pageClaims(page, { safeInverse: safeInverseGate });
        const subjectName = page.topic.sourceName ?? page.topic.name;
        // Only an OWNABLE claim this chapter — a fact genuinely about this
        // entity (its own claims, a subject-defining incoming relationship like
        // "The Hanged Man is a Beyonder", or a same-named sibling's mention) —
        // justifies generating an overview. This is what stops pages fabricated
        // entirely from borrowed foreign mentions (e.g. Masin summarized from a
        // Grain Act observation) without starving entities legitimately known
        // through incoming relationships. An entity with no ownable current
        // claim is not projected and renders as overviewStatus:
        // "evidence_fallback" with its relationships.
        let currentClaimIds = claims
          .filter(
            (claim) =>
              claim.chapter === chapter &&
              (!ownedOnlyGate ||
                isOwnableEditorialClaim(claim, subjectName)),
          )
          .map((claim) => claim.id);
        if (
          currentClaimIds.length === 0 &&
          zeroSnapshotEntityIds.has(page.topic.entityId)
        ) {
          // This entity is owed a snapshot from a failed earlier boundary and
          // has no current-chapter claim to justify one; regenerate from its
          // latest ownable claims instead of waiting for a re-touch.
          currentClaimIds = zeroSnapshotRecoveryClaimIds(
            claims,
            subjectName,
            ownedOnlyGate,
          );
        }
        if (currentClaimIds.length === 0) {
          // A previously published snapshot/presentation at THIS boundary was
          // necessarily justified by claims that no longer qualify (the
          // fabricated-from-foreign-mentions class) — retract it so the reader
          // stops serving it, instead of leaving it live forever. Reversible
          // via the adjudication ledger (latest action wins).
          if (ownedOnlyGate) {
            for (const row of existingSnapshots) {
              if (row.entityId !== page.topic.entityId) continue;
              staleProjectionRetractions.push({
                bookId: book.id,
                claimKind: "snapshot",
                claimId: row.id,
                action: "retract",
                reasonCode: "EDITORIAL_CONTEXTUAL_ONLY_RETRACTED",
              });
            }
            for (const row of existingPresentations) {
              if (row.entityId !== page.topic.entityId) continue;
              staleProjectionRetractions.push({
                bookId: book.id,
                claimKind: "entity_presentation",
                claimId: row.id,
                action: "retract",
                reasonCode: "EDITORIAL_CONTEXTUAL_ONLY_RETRACTED",
              });
            }
          }
          continue;
        }
        const previousScope =
          chapter > 1
            ? createReaderScope({
                bookId: book.id,
                bookSlug: config.BOOK_SLUG,
                requestedChapter: chapter - 1,
                publishedThroughChapter: book.publishedThroughChapter,
              })
            : null;
        const previousPage = previousScope
          ? await getEntityPage(db, previousScope, name.slug, {
              nameUnion: false,
            })
          : null;
        // The previous summary's cited claim ids anchor the bounded planning
        // slate (the planner's own prior salience selections; see
        // boundEditorialPlanningSlate). Latest active published snapshot
        // below this boundary.
        const [previousSummaryRow] = await db
          .select({
            summaryClaimIds: entitySnapshots.summaryClaimIds,
          })
          .from(entitySnapshots)
          .where(
            and(
              eq(entitySnapshots.bookId, book.id),
              eq(entitySnapshots.entityId, page.topic.entityId),
              eq(entitySnapshots.publicationState, "published"),
              lte(entitySnapshots.visibleFromChapter, chapter - 1),
              activeClaimSql("snapshot", entitySnapshots.id),
            ),
          )
          .orderBy(
            desc(entitySnapshots.visibleFromChapter),
            desc(entitySnapshots.createdAt),
          )
          .limit(1);
        const editorialNames: EditorialName[] = page.aliases.map(
          (alias) => ({
            id: alias.id,
            text: alias.name,
            kind: alias.kind,
            chapter: alias.chapter,
          }),
        );
        if (
          editorialNames.length === 0 &&
          config.SNAPSHOT_PROVISIONAL_TITLE !== "0"
        ) {
          // Reader-visible aliases exclude descriptor designations, so an
          // entity whose only designations are provisional ("Klein's mother")
          // hands the presentation writer an empty source-name list and can
          // never publish a snapshot. Supply one of the canonical entity's own
          // active designation rows as the last-resort presentation source
          // (descriptors are already the heading's last-resort tier). The
          // heading text may belong to another identity member, so the exact
          // match can miss — any active row is an acceptable citation and the
          // earliest-visible pick is deterministic. Page headings self-correct
          // at read time the moment a proper name is attested; this
          // presentation row regenerates at the entity's next ownable-claim
          // boundary.
          const headingRows = await db
            .select({
              id: entityNames.id,
              text: entityNames.displayName,
              kind: entityNames.nameKind,
              chapter: entityNames.visibleFromChapter,
            })
            .from(entityNames)
            .where(
              and(
                eq(entityNames.bookId, book.id),
                eq(entityNames.entityId, page.topic.entityId),
                eq(entityNames.publicationState, "published"),
                lte(entityNames.visibleFromChapter, chapter),
                activeClaimSql("entity_name", entityNames.id),
              ),
            )
            .orderBy(
              entityNames.visibleFromChapter,
              entityNames.createdAt,
              entityNames.id,
            );
          const fallbackName = selectPresentationFallbackName(
            headingRows,
            subjectName,
          );
          if (fallbackName) editorialNames.push(fallbackName);
        }
        const baseInput: EditorialInput = {
          entityId: page.topic.entityId,
          name: page.topic.sourceName ?? page.topic.name,
          kind: page.topic.kind ?? "unknown",
          chapter,
          names: editorialNames,
          needsSnapshot: false,
          needsPresentation: false,
          previousSummary: previousPage?.summary ?? null,
          previousSummaryClaimIds: previousSummaryRow?.summaryClaimIds ?? [],
          previousKeyPoints: previousPage?.keyPoints ?? [],
          claims,
          currentClaimIds,
        };
        const snapshotInputHash = editorialProjectionInputHash(
          baseInput,
          entityArticleProjection,
          versions.articleCompilerFingerprint,
        );
        const presentationInputHash = editorialProjectionInputHash(
          baseInput,
          entityPresentationProjection,
          versions.presentationCompilerFingerprint,
        );
        const needsSnapshot =
          refresh ||
          !existingSnapshotBuilds.has(
            `${page.topic.entityId}\0${snapshotInputHash}`,
          );
        const needsPresentation =
          refresh ||
          !existingPresentationBuilds.has(
            `${page.topic.entityId}\0${presentationInputHash}`,
          );
        if (!needsSnapshot && !needsPresentation) continue;
        inputs.push({
          ...baseInput,
          needsSnapshot,
          needsPresentation,
        });
        inputEntityIds.add(page.topic.entityId);
      }
      if (staleProjectionRetractions.length > 0) {
        await db
          .insert(claimAdjudications)
          .values(staleProjectionRetractions);
        process.stdout.write(
          `${JSON.stringify({
            stage: "editorial_contextual_only_retracted",
            chapter,
            retracted: staleProjectionRetractions.length,
          })}\n`,
        );
      }
      if (inputs.length === 0) {
        if (activateReaderBoundary) {
          await advanceReaderBoundaryAfterProjectionAttempt(chapter);
        }
        continue;
      }
      for (let offset = 0; offset < inputs.length; offset += 1) {
        const batch = inputs.slice(offset, offset + 1);
        reportSnapshotProgress({
          chapter,
          entityId: batch[0]?.entityId ?? "unknown",
          stage: "snapshot",
          item: offset + 1,
          items: inputs.length,
          state: "running",
        });
        const [run] = await db
          .insert(ingestionRuns)
          .values({
            bookId: book.id,
            documentId: document.id,
            chapter,
            stage: "snapshot",
            state: "running",
            modelVersionId: versions.modelVersionId,
            promptVersionId: versions.promptVersionId,
            inputHash: sha256(
              JSON.stringify(
                batch.map((input) => ({
                  snapshot: input.needsSnapshot
                    ? editorialProjectionInputHash(
                        input,
                        entityArticleProjection,
                        versions.articleCompilerFingerprint,
                      )
                    : null,
                  presentation: input.needsPresentation
                    ? editorialProjectionInputHash(
                        input,
                        entityPresentationProjection,
                        versions.presentationCompilerFingerprint,
                      )
                    : null,
                })),
              ),
            ),
            startedAt: new Date(),
          })
          .returning({ id: ingestionRuns.id });
        if (!run) throw new Error("SNAPSHOT_RUN_CREATE_FAILED");
        try {
          let generated: Awaited<
            ReturnType<typeof generateEditorialBatch>
          >;
          try {
            if (batch[0] && !batch[0].needsSnapshot) {
              generated = [
                {
                  input: batch[0],
                  article: buildDeterministicEditorialArticle(batch[0]),
                },
              ];
            } else {
              generated = await modelUsageLedger.scopeChapter(
                chapter,
                () => generateEditorialBatch(config, batch),
              );
            }
          } catch (error) {
            throw new Error(
              `SNAPSHOT_ARTICLE:${safeSnapshotFailureCode(error)}`,
              { cause: error },
            );
          }
          const generatedWithPresentations: Array<
            (typeof generated)[number] & {
              presentation: GeneratedEntityPresentation | null;
            }
          > = [];
          for (const item of generated) {
            let presentation: GeneratedEntityPresentation | null;
            try {
              presentation = item.input.needsPresentation
                ? await modelUsageLedger.scopeChapter(chapter, () =>
                    generateEntityPresentation(config, item.input),
                  )
                : null;
            } catch (error) {
              throw new Error(
                `SNAPSHOT_PRESENTATION:${safeSnapshotFailureCode(error)}`,
                { cause: error },
              );
            }
            generatedWithPresentations.push({
              ...item,
              presentation,
            });
          }
          try {
            await db.transaction(async (transaction) => {
            for (const item of generatedWithPresentations) {
              const candidateSnapshotId = randomUUID();
              const candidatePresentationId = randomUUID();
              const citedIds = [
                ...new Set([
                  ...item.article.summary.claimIds,
                  ...item.article.keyPoints.flatMap(
                    (point) => point.claimIds,
                  ),
                  ...item.article.chapterUpdate.flatMap(
                    (point) => point.claimIds,
                  ),
                ]),
              ];
              const claimsById = new Map(
                item.input.claims.map((claim) => [claim.id, claim]),
              );
              const namesById = new Map(
                item.input.names.map((name) => [name.id, name]),
              );
              const sourceStateHash = editorialSourceStateHash(item.input);
              const inputHash = editorialProjectionInputHash(
                item.input,
                entityArticleProjection,
                versions.articleCompilerFingerprint,
              );
              if (item.presentation) {
                const presentationInputHash = editorialProjectionInputHash(
                  item.input,
                  entityPresentationProjection,
                  versions.presentationCompilerFingerprint,
                );
                if (item.presentation.sourceNameIds.length === 0) {
                  throw new Error("SNAPSHOT_PRESENTATION_NAME_MISSING");
                }
                const [incumbentPresentation] = await transaction
                  .select({
                    id: entityPresentations.id,
                    title: entityPresentations.title,
                    shortDescription:
                      entityPresentations.shortDescription,
                    titleKind: entityPresentations.titleKind,
                  })
                  .from(entityPresentations)
                  .where(
                    and(
                      eq(entityPresentations.bookId, book.id),
                      eq(
                        entityPresentations.entityId,
                        item.input.entityId,
                      ),
                      eq(
                        entityPresentations.publicationState,
                        "published",
                      ),
                      lte(
                        entityPresentations.visibleFromChapter,
                        chapter,
                      ),
                      activeClaimSql(
                        "entity_presentation",
                        entityPresentations.id,
                      ),
                    ),
                  )
                  .orderBy(
                    desc(entityPresentations.visibleFromChapter),
                    desc(entityPresentations.createdAt),
                    desc(entityPresentations.id),
                  )
                  .limit(1);
                const reusedPresentation =
                  incumbentPresentation &&
                  entityPresentationContentEqual(
                    item.presentation,
                    incumbentPresentation,
                  )
                    ? incumbentPresentation
                    : null;
                let presentationId = reusedPresentation?.id ?? null;
                let newlyInsertedPresentationId: string | null = null;
                if (!presentationId) {
                  const [insertedPresentation] = await transaction
                    .insert(entityPresentations)
                    .values({
                      id: candidatePresentationId,
                      bookId: book.id,
                      entityId: item.input.entityId,
                      sourceDocumentId: document.id,
                      originChapter: chapter,
                      visibleFromChapter: chapter,
                      title: item.presentation.title,
                      shortDescription:
                        item.presentation.shortDescription,
                      titleKind: item.presentation.titleKind,
                      sourceNameIds: item.presentation.sourceNameIds,
                      claimIds: item.presentation.claimIds,
                      sourceStateHash,
                      publicationState: "published",
                      extractionRunId: run.id,
                      modelVersionId: versions.modelVersionId,
                      promptVersionId: versions.promptVersionId,
                      inputHash: presentationInputHash,
                    })
                    .onConflictDoNothing()
                    .returning({ id: entityPresentations.id });
                  if (!insertedPresentation) {
                    const [racedPresentation] = await transaction
                      .select({ id: entityPresentations.id })
                      .from(entityPresentations)
                      .where(
                        and(
                          eq(
                            entityPresentations.entityId,
                            item.input.entityId,
                          ),
                          eq(
                            entityPresentations.visibleFromChapter,
                            chapter,
                          ),
                          eq(
                            entityPresentations.inputHash,
                            presentationInputHash,
                          ),
                          eq(
                            entityPresentations.publicationState,
                            "published",
                          ),
                          activeClaimSql(
                            "entity_presentation",
                            entityPresentations.id,
                          ),
                        ),
                      )
                      .limit(1);
                    presentationId = racedPresentation?.id ?? null;
                  } else {
                    presentationId = insertedPresentation.id;
                    newlyInsertedPresentationId =
                      insertedPresentation.id;
                  }
                  if (!presentationId) {
                    throw new Error(
                      "SNAPSHOT_PRESENTATION_PUBLISH_FAILED",
                    );
                  }
                  const publishedPresentationId =
                    newlyInsertedPresentationId;
                  if (publishedPresentationId) {
                    const presentationDependencies = [
                    ...item.presentation.sourceNameIds.map((nameId) => {
                      const name = namesById.get(nameId);
                      if (!name) {
                        throw new Error(
                          "SNAPSHOT_PRESENTATION_NAME_INVALID",
                        );
                      }
                      return {
                        bookId: book.id,
                        derivedKind: "entity_presentation",
                        derivedId: publishedPresentationId,
                        inputKind: "entity_name",
                        inputId: name.id,
                        inputVisibleFromChapter: name.chapter,
                        inputHash: sha256(JSON.stringify(name)),
                      };
                    }),
                    ...item.presentation.claimIds.map((claimId) => {
                      const claim = claimsById.get(claimId);
                      if (!claim) {
                        throw new Error(
                          "SNAPSHOT_PRESENTATION_CLAIM_INVALID",
                        );
                      }
                      return {
                        bookId: book.id,
                        derivedKind: "entity_presentation",
                        derivedId: publishedPresentationId,
                        inputKind: claim.kind,
                        inputId: claim.id,
                        inputVisibleFromChapter: claim.chapter,
                        inputHash: sha256(JSON.stringify(claim)),
                      };
                    }),
                    ];
                    await transaction
                      .insert(artifactDependencies)
                      .values(presentationDependencies);
                    await transaction
                      .insert(claimAdjudications)
                      .values(
                        validatedReplacementPublication({
                          bookId: book.id,
                          claimKind: "entity_presentation",
                          claimId: publishedPresentationId,
                          previousClaimIds: existingPresentations
                            .filter(
                              (presentation) =>
                                presentation.entityId ===
                                item.input.entityId,
                            )
                            .map((presentation) => presentation.id),
                          publishReasonCode:
                            "VALIDATED_EDITORIAL_PRESENTATION",
                          supersedeReasonCode:
                            "EDITORIAL_PRESENTATION_REPLACED_AT_BOUNDARY",
                          ingestionRunId: run.id,
                        }),
                      );
                    presentationsPublished += 1;
                  }
                }
                const [insertedBuild] = await transaction
                  .insert(entityPresentationBuilds)
                  .values({
                    bookId: book.id,
                    entityId: item.input.entityId,
                    boundaryChapter: chapter,
                    sourceStateHash,
                    compilerFingerprint:
                      versions.presentationCompilerFingerprint,
                    inputHash: presentationInputHash,
                    presentationId,
                  })
                  .onConflictDoNothing()
                  .returning({ id: entityPresentationBuilds.id });
                if (insertedBuild && reusedPresentation) {
                  presentationBuildsReused += 1;
                }
              }
              if (!item.input.needsSnapshot) continue;
              const [insertedSnapshot] = await transaction
                .insert(entitySnapshots)
                .values({
                  id: candidateSnapshotId,
                  bookId: book.id,
                  entityId: item.input.entityId,
                  sourceDocumentId: document.id,
                  originChapter: chapter,
                  visibleFromChapter: chapter,
                  summary: item.article.summary.text,
                  keyPoints: item.article.keyPoints.map(
                    (point) => point.text,
                  ),
                  summaryClaimIds: item.article.summary.claimIds,
                  chapterUpdate: item.article.chapterUpdate.map((point) => ({
                    text: point.text,
                    claimIds: point.claimIds,
                  })),
                  publicationState: "published",
                  extractionRunId: run.id,
                  modelVersionId: versions.modelVersionId,
                  promptVersionId: versions.promptVersionId,
                  sourceStateHash,
                  inputHash,
                })
                .onConflictDoNothing()
                .returning({ id: entitySnapshots.id });
              if (!insertedSnapshot) continue;
              const snapshotId = insertedSnapshot.id;
              await transaction.insert(artifactDependencies).values(
                citedIds.map((claimId) => {
                  const claim = claimsById.get(claimId);
                  if (!claim) throw new Error("SNAPSHOT_CLAIM_MISSING");
                  return {
                    bookId: book.id,
                    derivedKind: "snapshot",
                    derivedId: snapshotId,
                    inputKind: claim.kind,
                    inputId: claim.id,
                    inputVisibleFromChapter: claim.chapter,
                    inputHash: sha256(JSON.stringify(claim)),
                  };
                }),
              );
              await transaction
                .insert(claimAdjudications)
                .values(
                  validatedReplacementPublication({
                    bookId: book.id,
                    claimKind: "snapshot",
                    claimId: snapshotId,
                    previousClaimIds: existingSnapshots
                      .filter(
                        (snapshot) =>
                          snapshot.entityId === item.input.entityId,
                      )
                      .map((snapshot) => snapshot.id),
                    publishReasonCode:
                      "VALIDATED_EDITORIAL_GROUNDING",
                    supersedeReasonCode:
                      "EDITORIAL_SNAPSHOT_REPLACED_AT_BOUNDARY",
                    ingestionRunId: run.id,
                  }),
                );
              snapshotsPublished += 1;
            }
            await transaction
              .update(ingestionRuns)
              .set({
                state: "succeeded",
                candidateCount: batch.length,
                acceptedCount: batch.length,
                outputHash: sha256(
                  JSON.stringify(generatedWithPresentations),
                ),
                finishedAt: new Date(),
              })
              .where(eq(ingestionRuns.id, run.id));
            });
          } catch (error) {
            throw new Error(
              `SNAPSHOT_PUBLICATION:${safeSnapshotFailureCode(error)}`,
              { cause: error },
            );
          }
          reportSnapshotProgress({
            chapter,
            entityId: batch[0]?.entityId ?? "unknown",
            stage: "snapshot",
            item: offset + 1,
            items: inputs.length,
            state: "published",
          });
        } catch (error) {
          const baseDiagnosticCode = safeSnapshotFailureCode(error);
          const failedEntityId = batch[0]?.entityId.toLocaleUpperCase();
          reportPrivateSnapshotFailure({
            chapter,
            entityId: batch[0]?.entityId ?? "unknown",
            item: offset + 1,
            items: inputs.length,
            diagnosticCode: baseDiagnosticCode,
            error,
          });
          if (isPresentationNameMissingFailure(baseDiagnosticCode)) {
            // Public counted stage line for the failure class that previously
            // vanished into the private stderr channel, leaving the entity
            // with zero published snapshots and no visible trace in the run
            // log. The durable failed-run row and private trace are unchanged.
            reportSnapshotProgress({
              chapter,
              entityId: batch[0]?.entityId ?? "unknown",
              stage: "snapshot_presentation_name_missing",
              state: "warn",
              item: offset + 1,
              items: inputs.length,
              diagnosticCode: baseDiagnosticCode,
            });
          }
          await db
            .update(ingestionRuns)
            .set({
              state: "failed",
              diagnosticCode: failedEntityId
                ? `${baseDiagnosticCode}:${failedEntityId}`
                : baseDiagnosticCode,
              finishedAt: new Date(),
            })
            .where(eq(ingestionRuns.id, run.id));
          snapshotsFailed += batch.length;
          reportSnapshotProgress({
            chapter,
            entityId: batch[0]?.entityId ?? "unknown",
            stage: "snapshot",
            item: offset + 1,
            items: inputs.length,
            state: "failed",
            diagnosticCode: baseDiagnosticCode,
          });
        }
      }
      if (
        activateReaderBoundary &&
        chapter === readerThroughChapter + 1
      ) {
        await advanceReaderBoundaryAfterProjectionAttempt(chapter);
      }
    }
    return {
      fromChapter,
      throughChapter,
      readerThroughChapter,
      snapshotsPublished,
      presentationsPublished,
      presentationBuildsReused,
      snapshotsFailed,
    };
  } finally {
    await connection.end();
  }
}
