import {
  claimAdjudications,
  documents,
  evidenceSpans,
  extractionWorkItems,
  getEntityPage,
  ingestionRuns,
  loadVisibleReaderTopics,
  observations,
  relationshipObservations,
  sourceBlocks,
  structuredObservations,
  type Database,
  type ReaderScope,
} from "@lotm/db";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { sha256 } from "../lib/hash";

/**
 * Read-only chapter claim listing for `audit:db --claims`. It reports what the
 * database stored: published fact rows with their latest adjudication, and the
 * component-review decisions of the latest extract run and of each run whose
 * claims are listed. It never re-judges a claim.
 */
export const claimViewStatuses = ["accepted", "rejected", "published", "retracted", "superseded",
  "candidate", "quarantined"] as const;
export type ClaimViewStatus = (typeof claimViewStatuses)[number];

export function parseClaimViewStatuses(value: string | undefined): ClaimViewStatus[] | undefined {
  if (value === undefined) return undefined;
  const statuses = value.split(",").map((status) => status.trim()).filter(Boolean);
  if (!statuses.length || statuses.some((status) => !(claimViewStatuses as readonly string[]).includes(status)))
    throw new Error("DATABASE_AUDIT_CLAIM_STATUS_INVALID");
  return statuses as ClaimViewStatus[];
}

type FactKind = "observation" | "relationship" | "structured_detail";
type ShownEndpoint = { name: string | null; kind: string | null; status: string | null } | null;
type Presented = { slug: string; name: string };

export interface StoredFactClaim {
  claimId: string;
  claimKind: FactKind;
  extractionRunId: string | null;
  ownerEntityId: string;
  otherEntityId: string | null;
  /** Relationship predicate, or a structured detail's kind. */
  predicate: string | null;
  readerText: string | null;
  epistemicStatus: string;
  publicationState: string;
  visibleFromChapter: number;
  sourceBlockId: string;
  evidenceTextHash: string;
  adjudication: { action: string; reasonCode: string; replacementClaimId: string | null; recordedAt: Date } | null;
}

export interface StoredReviewDecision {
  /** The extract run whose component review made the decision. */
  runId: string | null;
  candidateId: string;
  componentHandle: string;
  componentKind: string | null;
  decision: string;
  rationale: string;
  /** Listed in the run's rejectedCandidateIds (review rejection or its dependency cascade). */
  removedByReview: boolean;
  sourceBlockId: string | null;
  evidenceTextHash: string | null;
  subject: ShownEndpoint;
  object: ShownEndpoint;
  related: ShownEndpoint;
  /**
   * The source card's shape: component review adds `object` to a relationship
   * and `related` to a structured detail. Null for an observation, or when the
   * card carried no endpoints (an arm without identity context).
   */
  cardKind: "relationship" | "structured_detail" | null;
}

const traceEndpointSchema = z.object({
  name: z.string().optional(), kind: z.string().optional(), status: z.string().optional(),
}).passthrough().nullable().optional();
const traceCandidateSchema = z.object({
  candidateIndex: z.number().int().nonnegative(),
  targetBlockId: z.string().optional(),
  evidenceQuote: z.string().optional(),
  subject: traceEndpointSchema, object: traceEndpointSchema, related: traceEndpointSchema,
}).passthrough();
const reviewPayloadSchema = z.object({
  reviews: z.array(z.object({
    componentHandle: z.string(),
    componentKind: z.string().optional(),
    candidateIds: z.array(z.string()),
    decisions: z.array(z.tuple([z.number().int().nonnegative(), z.string(), z.string()])),
    toolTrace: z.array(z.object({ toolName: z.string(), result: z.unknown() }).passthrough()).default([]),
  }).passthrough()).default([]),
  rejectedCandidateIds: z.array(z.string()).default([]),
  identityOwnedCandidateIds: z.array(z.string()).default([]),
}).passthrough();

// Only the name and kind the reviewer saw; the card's stored source excerpts stay private.
const shownEndpoint = (value: z.infer<typeof traceEndpointSchema>): ShownEndpoint =>
  value ? { name: value.name ?? null, kind: value.kind ?? null, status: value.status ?? null } : null;

/** Component-review decisions from a semantic_validation work item's audit payload of run `runId`. */
export function reviewDecisionsFromPayload(payload: unknown, runId: string | null = null) {
  if (payload === null || payload === undefined)
    return { status: "not_recorded" as const, decisions: [], identityOwnedCount: 0 };
  const parsed = reviewPayloadSchema.safeParse(payload);
  if (!parsed.success) return { status: "unparseable" as const, decisions: [], identityOwnedCount: 0 };
  const removed = new Set(parsed.data.rejectedCandidateIds);
  const decisions: StoredReviewDecision[] = [];
  for (const review of parsed.data.reviews) {
    const traced = new Map<number, z.infer<typeof traceCandidateSchema>>();
    for (const call of review.toolTrace) {
      if (call.toolName !== "get_component_source") continue;
      const candidates = z.object({ candidates: z.array(traceCandidateSchema) }).safeParse(call.result);
      for (const candidate of candidates.success ? candidates.data.candidates : [])
        if (!traced.has(candidate.candidateIndex)) traced.set(candidate.candidateIndex, candidate);
    }
    for (const [index, decision, rationale] of review.decisions) {
      const candidateId = review.candidateIds[index];
      if (candidateId === undefined) continue;
      const source = traced.get(index);
      decisions.push({
        runId, candidateId, componentHandle: review.componentHandle, componentKind: review.componentKind ?? null,
        decision, rationale, removedByReview: removed.has(candidateId),
        sourceBlockId: source?.targetBlockId ?? null,
        evidenceTextHash: source?.evidenceQuote === undefined ? null : sha256(source.evidenceQuote),
        subject: shownEndpoint(source?.subject), object: shownEndpoint(source?.object),
        related: shownEndpoint(source?.related),
        cardKind: source?.object !== undefined ? "relationship"
          : source?.related !== undefined ? "structured_detail" : null,
      });
    }
  }
  return { status: "recorded" as const, decisions, identityOwnedCount: parsed.data.identityOwnedCandidateIds.length };
}

export function storedClaimStatus(claim: Pick<StoredFactClaim, "adjudication" | "publicationState">): ClaimViewStatus {
  if (claim.adjudication?.action === "retract") return "retracted";
  if (claim.adjudication?.action === "supersede") return "superseded";
  return claim.publicationState as ClaimViewStatus;
}

export const claimViewCoverage = {
  scope: "fact claims (observations, relationships, structured details) visible from this chapter, " +
    "and the component-review decisions of the chapter's latest extract run and of each run whose claims " +
    "are listed; every decision is one row, named by its run (extractionRunId), and joins only its own " +
    "run's claims (reviewRuns lists each run and its state)",
  candidateToClaimLineage: "not_recorded_in_database: a stored claim shares a row with a review decision only " +
    "when, in that run, it is the single stored claim and the decision the single accepted decision with its " +
    "exact evidence span (block id and quote hash) and claim kind (from the source card's shape); the decision " +
    "trail's publication_plan holds the exact mapping",
  status: "a stored claim's publication state or latest adjudication; accepted/rejected only for a review " +
    "decision without a joined claim (its decision is under review either way)",
  accepted: "kept by component review; later same-chapter deduplication or orphan pruning is not stored",
  predicate: "stored for claim rows only; a review-only row's proposal is in audit:trail --proposals",
  sourceText: "withheld: block ids and quote hashes only",
} as const;

/**
 * Join accepted review decisions to stored claims of the same run on a unique
 * exact evidence span and kind, present owners through the reader's identity
 * projection, and filter. Mechanical only: equal keys, counts, and exact
 * designation text. The true source of a stored claim is an accepted decision
 * of its run with the same span and kind, so a unique pair cannot be a wrong
 * join; an ambiguous group stays unjoined and lists its members. A decision of
 * another run (a later blocked run, say) never joins, and stays its own row.
 */
export function projectChapterClaims(input: {
  claims: readonly StoredFactClaim[];
  reviews: readonly StoredReviewDecision[];
  presented: ReadonlyMap<string, Presented>;
  blockOrder: ReadonlyMap<string, number>;
  statuses?: readonly ClaimViewStatus[];
  entity?: { slugs: ReadonlySet<string>; names: ReadonlySet<string> };
}) {
  const key = (blockId: string | null, hash: string | null) =>
    blockId === null || hash === null ? null : `${blockId}\0${hash}`;
  const push = <T>(map: Map<string, T[]>, mapKey: string | null, value: T) => {
    if (mapKey !== null) map.set(mapKey, [...(map.get(mapKey) ?? []), value]);
  };
  const claimsByKey = new Map<string, StoredFactClaim[]>();
  const reviewsByKey = new Map<string, StoredReviewDecision[]>();
  const claimsByJoin = new Map<string, StoredFactClaim[]>();
  const reviewsByJoin = new Map<string, StoredReviewDecision[]>();
  for (const claim of input.claims) {
    const evidence = key(claim.sourceBlockId, claim.evidenceTextHash);
    push(claimsByKey, evidence, claim);
    if (evidence && claim.extractionRunId !== null)
      push(claimsByJoin, `${evidence}\0${claim.claimKind}\0${claim.extractionRunId}`, claim);
  }
  for (const review of input.reviews) {
    const evidence = key(review.sourceBlockId, review.evidenceTextHash);
    push(reviewsByKey, evidence, review);
    // A decision the review did not keep never became a stored claim.
    if (evidence && review.runId !== null && review.decision === "accept" && !review.removedByReview)
      push(reviewsByJoin, `${evidence}\0${review.cardKind ?? "observation"}\0${review.runId}`, review);
  }
  const unique = new Map<StoredFactClaim | StoredReviewDecision, StoredFactClaim | StoredReviewDecision>();
  for (const [join, claims] of claimsByJoin) {
    const reviews = reviewsByJoin.get(join) ?? [];
    if (claims.length === 1 && reviews.length === 1) {
      unique.set(claims[0]!, reviews[0]!);
      unique.set(reviews[0]!, claims[0]!);
    }
  }
  const endpoint = (entityId: string | null) => entityId === null ? null
    : { entityId, slug: input.presented.get(entityId)?.slug ?? null, name: input.presented.get(entityId)?.name ?? null };
  const sameEvidence = (evidence: string | null, self: StoredFactClaim | StoredReviewDecision) => {
    if (evidence === null || unique.has(self)) return undefined;
    const claimIds = (claimsByKey.get(evidence) ?? []).filter((row) => row !== self).map((row) => row.claimId);
    const candidateIds = (reviewsByKey.get(evidence) ?? []).filter((row) => row !== self).map((row) => row.candidateId);
    return claimIds.length || candidateIds.length ? { claimIds, candidateIds } : undefined;
  };
  const reviewFields = (review: StoredReviewDecision) => ({
    decision: review.decision, reason: review.rationale, removedByReview: review.removedByReview,
    componentKind: review.componentKind, componentHandle: review.componentHandle,
    shown: { subject: review.subject, object: review.object, related: review.related },
  });
  const claimRows = input.claims.map((claim) => {
    const review = unique.get(claim) as StoredReviewDecision | undefined;
    return {
      candidateId: review?.candidateId ?? null, claimId: claim.claimId, kind: claim.claimKind,
      predicate: claim.predicate, status: storedClaimStatus(claim),
      owner: endpoint(claim.ownerEntityId), other: endpoint(claim.otherEntityId),
      review: review ? reviewFields(review) : null, adjudication: claim.adjudication,
      sourceBlockIds: [claim.sourceBlockId], epistemicStatus: claim.epistemicStatus,
      readerText: claim.readerText, extractionRunId: claim.extractionRunId,
      link: review ? "unique_exact_evidence_span_and_kind" : null,
      sameEvidence: sameEvidence(key(claim.sourceBlockId, claim.evidenceTextHash), claim),
    };
  });
  const reviewRows = input.reviews.filter((review) => !unique.has(review)).map((review) => ({
    candidateId: review.candidateId, claimId: null, kind: null, predicate: null,
    status: (review.removedByReview || review.decision !== "accept" ? "rejected" : "accepted") as ClaimViewStatus,
    owner: null, other: null, review: reviewFields(review), adjudication: null,
    sourceBlockIds: review.sourceBlockId === null ? [] : [review.sourceBlockId],
    epistemicStatus: null, readerText: null, extractionRunId: review.runId, link: null,
    sameEvidence: sameEvidence(key(review.sourceBlockId, review.evidenceTextHash), review),
  }));
  const all = [...claimRows, ...reviewRows];
  const order = (blockIds: string[]) => input.blockOrder.get(blockIds[0] ?? "") ?? Number.MAX_SAFE_INTEGER;
  all.sort((left, right) => order(left.sourceBlockIds) - order(right.sourceBlockIds) ||
    (left.claimId ?? left.candidateId ?? "").localeCompare(right.claimId ?? right.candidateId ?? ""));
  const entityMatch = (row: (typeof all)[number]) => {
    if (!input.entity) return null;
    if ([row.owner?.slug, row.other?.slug].some((slug) => slug && input.entity!.slugs.has(slug))) return "page_slug";
    const shown = row.owner ? [] : [row.review?.shown.subject, row.review?.shown.object, row.review?.shown.related];
    return shown.some((value) => value?.name && input.entity!.names.has(value.name))
      ? "reviewed_card_designation_text" : null;
  };
  const byStatus: Partial<Record<ClaimViewStatus, number>> = {};
  for (const row of all) byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
  const rows = all.flatMap((row) => {
    if (input.statuses && !input.statuses.includes(row.status)) return [];
    const match = entityMatch(row);
    if (input.entity && !match) return [];
    // Undefined (omitted from JSON) unless a page filter selected the row.
    return [{ ...row, entityMatch: match ?? undefined }];
  });
  return {
    counts: { storedClaims: input.claims.length, reviewDecisions: input.reviews.length,
      joinedOnEvidence: unique.size / 2, byStatus, shown: rows.length },
    rows,
  };
}

/** Load the chapter's stored claims and review decisions (read-only, no source text). */
export async function loadChapterClaims(db: Database, scope: ReaderScope, options: {
  statuses?: readonly ClaimViewStatus[];
  entitySlug?: string;
} = {}) {
  const chapterClaim = <T extends typeof observations | typeof relationshipObservations | typeof structuredObservations>(table: T) =>
    and(eq(table.bookId, scope.bookId), eq(table.visibleFromChapter, scope.chapter));
  const evidence = { sourceBlockId: sourceBlocks.blockId, evidenceTextHash: evidenceSpans.exactTextHash };
  const reviewedRun = and(eq(extractionWorkItems.bookId, scope.bookId), eq(extractionWorkItems.chapter, scope.chapter),
    eq(extractionWorkItems.protocol, "semantic_validation"), eq(ingestionRuns.stage, "extract"));
  const [observationRows, relationshipRows, detailRows, blockRows, latestRows] = await Promise.all([
    db.select({ claimId: observations.id, ownerEntityId: observations.entityId,
      readerText: observations.readerText, epistemicStatus: observations.epistemicStatus,
      publicationState: observations.publicationState, visibleFromChapter: observations.visibleFromChapter,
      extractionRunId: observations.extractionRunId, ...evidence })
      .from(observations).innerJoin(evidenceSpans, eq(evidenceSpans.id, observations.evidenceSpanId))
      .innerJoin(sourceBlocks, eq(sourceBlocks.id, evidenceSpans.sourceBlockId))
      .where(chapterClaim(observations)),
    db.select({ claimId: relationshipObservations.id, ownerEntityId: relationshipObservations.subjectEntityId,
      otherEntityId: relationshipObservations.objectEntityId, predicate: relationshipObservations.predicate,
      readerText: relationshipObservations.readerText, epistemicStatus: relationshipObservations.epistemicStatus,
      publicationState: relationshipObservations.publicationState,
      visibleFromChapter: relationshipObservations.visibleFromChapter,
      extractionRunId: relationshipObservations.extractionRunId, ...evidence })
      .from(relationshipObservations)
      .innerJoin(evidenceSpans, eq(evidenceSpans.id, relationshipObservations.evidenceSpanId))
      .innerJoin(sourceBlocks, eq(sourceBlocks.id, evidenceSpans.sourceBlockId))
      .where(chapterClaim(relationshipObservations)),
    db.select({ claimId: structuredObservations.id, ownerEntityId: structuredObservations.subjectEntityId,
      otherEntityId: structuredObservations.relatedEntityId, predicate: structuredObservations.detailKind,
      readerText: structuredObservations.readerText, epistemicStatus: structuredObservations.epistemicStatus,
      publicationState: structuredObservations.publicationState,
      visibleFromChapter: structuredObservations.visibleFromChapter,
      extractionRunId: structuredObservations.extractionRunId, ...evidence })
      .from(structuredObservations)
      .innerJoin(evidenceSpans, eq(evidenceSpans.id, structuredObservations.evidenceSpanId))
      .innerJoin(sourceBlocks, eq(sourceBlocks.id, evidenceSpans.sourceBlockId))
      .where(chapterClaim(structuredObservations)),
    db.select({ blockId: sourceBlocks.blockId, order: sourceBlocks.order }).from(sourceBlocks)
      .innerJoin(documents, eq(documents.id, sourceBlocks.documentId))
      .where(and(eq(documents.bookId, scope.bookId), eq(documents.canonicalChapter, scope.chapter)))
      .orderBy(asc(sourceBlocks.order)),
    db.select({ runId: ingestionRuns.id })
      .from(extractionWorkItems).innerJoin(ingestionRuns, eq(ingestionRuns.id, extractionWorkItems.ingestionRunId))
      .where(reviewedRun).orderBy(desc(ingestionRuns.createdAt), desc(ingestionRuns.id)).limit(1),
  ]);
  const unadjudicated = [
    ...observationRows.map((row) => ({ ...row, claimKind: "observation" as const, otherEntityId: null, predicate: null })),
    ...relationshipRows.map((row) => ({ ...row, claimKind: "relationship" as const })),
    ...detailRows.map((row) => ({ ...row, claimKind: "structured_detail" as const })),
  ];
  const adjudicationRows = unadjudicated.length ? await db.select({
    claimKind: claimAdjudications.claimKind, claimId: claimAdjudications.claimId,
    action: claimAdjudications.action, reasonCode: claimAdjudications.reasonCode,
    replacementClaimId: claimAdjudications.replacementClaimId, recordedAt: claimAdjudications.recordedAt,
  }).from(claimAdjudications).where(and(eq(claimAdjudications.bookId, scope.bookId),
    inArray(claimAdjudications.claimId, unadjudicated.map((row) => row.claimId))))
    .orderBy(desc(claimAdjudications.recordedAt), desc(claimAdjudications.id)) : [];
  const latestAdjudication = new Map<string, StoredFactClaim["adjudication"]>();
  for (const { claimKind, claimId, ...row } of adjudicationRows) {
    const id = `${claimKind}\0${claimId}`;
    if (!latestAdjudication.has(id)) latestAdjudication.set(id, row);
  }
  const claims: StoredFactClaim[] = unadjudicated.map((row) => ({ ...row,
    adjudication: latestAdjudication.get(`${row.claimKind}\0${row.claimId}`) ?? null }));
  // The latest run's decisions, and each listed claim's own run's, so that a
  // claim meets its decision and a later (say, blocked) run's decisions stay
  // their own rows instead of repeating claims they did not produce.
  const latestRunId = latestRows[0]?.runId ?? null;
  const runIds = [...new Set([...(latestRunId ? [latestRunId] : []),
    ...claims.flatMap((row) => (row.extractionRunId ? [row.extractionRunId] : []))])];
  const reviewRows = runIds.length ? await db.select({ runId: ingestionRuns.id, state: ingestionRuns.state,
    auditPayload: extractionWorkItems.auditPayload })
    .from(extractionWorkItems).innerJoin(ingestionRuns, eq(ingestionRuns.id, extractionWorkItems.ingestionRunId))
    .where(and(reviewedRun, inArray(ingestionRuns.id, runIds)))
    .orderBy(desc(ingestionRuns.createdAt), desc(ingestionRuns.id)) : [];
  const reviewRuns = reviewRows.map((row) => ({ runId: row.runId, state: row.state,
    ...reviewDecisionsFromPayload(row.auditPayload, row.runId) }));
  const review = reviewRuns.find((run) => run.runId === latestRunId) ?? reviewDecisionsFromPayload(undefined);
  const entityIds = [...new Set(claims.flatMap((row) =>
    row.otherEntityId ? [row.ownerEntityId, row.otherEntityId] : [row.ownerEntityId]))];
  const topics = await loadVisibleReaderTopics(db, scope, { entityIds });
  const presented = new Map([...topics.bySourceEntityId].map(([id, topic]) => [id, { slug: topic.slug, name: topic.name }]));
  const page = options.entitySlug ? await getEntityPage(db, scope, options.entitySlug) : undefined;
  const entity = page ? {
    slugs: new Set([options.entitySlug!, page.topic.slug]),
    names: new Set([page.topic.name, page.topic.sourceName ?? page.topic.name, ...page.aliases.map((alias) => alias.name)]),
  } : undefined;
  const projection = options.entitySlug && !page
    ? { counts: null, rows: [] }
    : projectChapterClaims({ claims, reviews: reviewRuns.flatMap((run) => run.decisions),
      presented, blockOrder: new Map(blockRows.map((row) => [row.blockId, row.order])),
      statuses: options.statuses, entity });
  return {
    coverage: { ...claimViewCoverage, reviewPayload: review.status, reviewRunId: latestRunId,
      identityOwnedCandidates: review.identityOwnedCount,
      reviewRuns: reviewRuns.map((run) => ({ runId: run.runId, state: run.state, latest: run.runId === latestRunId,
        payload: run.status, decisions: run.decisions.length })),
      identityOwnedNote: "designations belong to the identity review: see --details chapterIdentityReview" },
    filters: { statuses: options.statuses ?? null, entity: options.entitySlug ?? null,
      ...(options.entitySlug ? { entityPage: page ? { slug: page.topic.slug, name: page.topic.name } : null } : {}) },
    ...projection,
  };
}
