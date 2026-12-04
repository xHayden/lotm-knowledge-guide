import type { SourceBlock } from "../epub/contracts";
import { z } from "zod";
import { sha256 } from "../lib/hash";
import { locateExactEvidenceSpan } from "./evidence";
import type {
  ChapterAssignmentDecision,
  ReviewedMentionBinding,
} from "./identity-review";

/**
 * A typed, accepted comparison from the identity owner. The producer must pass
 * this directly from the successful review, not reconstruct it from audit logs.
 */
export const acceptedIdentityComparisonSchema = z.object({
  referentHandle: z.string().min(1),
  currentMeaning: z.string().min(1).refine((value) => value.trim().length > 0),
  // Only COMPLETE current-chapter blocks belong here. The current sourceContext
  // can be clipped; the exact evidence quote is retained separately below.
  shownCompleteCurrentSourceBlockIds: z.array(z.string().min(1)),
  inspectedCompleteCurrentSourceBlockIds: z.array(z.string().min(1)),
  // Focused identity reconsideration can revise the occurrence meaning while
  // retaining older comparison rows and their exact original exposure.
  meaningShownCompleteCurrentSourceBlockIds: z.array(z.string().min(1)).optional(),
  meaningInspectedCompleteCurrentSourceBlockIds: z.array(z.string().min(1)).optional(),
  rowSubjectMeanings: z.record(z.string(), z.string().trim().min(1)).optional(),
  candidateBindings: z.array(z.object({
    candidateHandle: z.string().min(1),
    referentHandles: z.array(z.string().min(1)),
    priorTarget: z.object({
      candidateSetId: z.string().min(1),
      candidateHandle: z.string().min(1),
    }).nullable(),
  })),
  comparisons: z.array(z.object({
    candidateHandle: z.string().min(1),
    candidateMeaning: z.string().min(1).refine((value) => value.trim().length > 0),
    rationale: z.string().min(1).refine((value) => value.trim().length > 0),
    relationship: z.enum(["same_object", "different_objects", "uncertain"]),
    // A focused private revision can inspect new source for one row without
    // rewriting the exposure recorded for unrelated earlier judgments.
    shownCompleteCurrentSourceBlockIds: z.array(z.string().min(1)).optional(),
    inspectedCompleteCurrentSourceBlockIds: z.array(z.string().min(1)).optional(),
  })),
});
export type AcceptedIdentityComparison = z.infer<typeof acceptedIdentityComparisonSchema>;

/**
 * The identity owner's judgment that two published priors denote one entity,
 * made while deciding `referentHandle` (review handles). Batched windows emit
 * it as `priorDuplicates`; it is the "same" counterpart of a distinction.
 */
export const priorDuplicateSignalSchema = z.object({
  referentHandle: z.string().min(1),
  priorHandles: z.tuple([z.string().min(1), z.string().min(1)]),
  rationale: z.string().trim().min(1),
});
export type PriorDuplicateSignal = z.infer<typeof priorDuplicateSignalSchema>;

export interface BoundPriorIdentityCandidate {
  candidateSetId: string;
  candidateHandle: string;
  entityId: string;
  bookId: string;
  boundaryChapter: number;
}

export interface IdentityContextSourceBlock extends SourceBlock {
  databaseId: string;
  textHash: string;
}

export interface ReviewedIdentityOccurrenceRecord {
  bookId: string;
  chapter: number;
  runId: string;
  documentId: string;
  documentContentHash: string;
  modelVersionId: string;
  /** Chapter review cache-context fingerprint, not an ordered model-wire hash. */
  reviewInputHash: string;
  referentHandle: string;
  candidateId: string;
  entityRef: string;
  entityId: string;
  occurrenceText: string;
  sourceBlockId: string;
  sourceBlockDatabaseId: string;
  sourceBlockTextHash: string;
  startCodePoint: number;
  endCodePoint: number;
  exactTextHash: string;
  exactText: string;
  designation: ReviewedMentionBinding["designation"];
  reviewedMeaning: string;
  shownCompleteCurrentSources: readonly {
    sourceBlockId: string;
    sourceBlockDatabaseId: string;
    textHash: string;
  }[];
  inspectedCompleteCurrentSources: ReviewedIdentityOccurrenceRecord["shownCompleteCurrentSources"];
}

export interface ReviewedIdentityDistinctionRecord {
  bookId: string;
  chapter: number;
  runId: string;
  documentId: string;
  modelVersionId: string;
  reviewInputHash: string;
  referentHandle: string;
  candidateHandle: string;
  candidateBinding: AcceptedIdentityComparison["candidateBindings"][number] & {
    /** Private row context when reconsideration changed the occurrence context. */
    judgmentContext?: {
      currentMeaning: string;
      shownCompleteCurrentSources: ReviewedIdentityOccurrenceRecord["shownCompleteCurrentSources"];
      inspectedCompleteCurrentSources: ReviewedIdentityOccurrenceRecord["inspectedCompleteCurrentSources"];
    };
  };
  /** Candidate-set exposure, not a fabricated occurrence-resolution receipt. */
  priorCandidateProvenance: BoundPriorIdentityCandidate | null;
  comparisonIndex: number;
  subjectEntityId: string;
  candidateEntityId: string;
  /** Mechanical ID order for bounded pair lookup; not a semantic direction. */
  leftEntityId: string;
  rightEntityId: string;
  currentMeaning: string;
  candidateMeaning: string;
  rationale: string;
  sourceOccurrenceCandidateId: string;
  shownCompleteCurrentSources: ReviewedIdentityOccurrenceRecord["shownCompleteCurrentSources"];
  inspectedCompleteCurrentSources: ReviewedIdentityOccurrenceRecord["inspectedCompleteCurrentSources"];
}

/**
 * The identity owner's explicit "same" verdict about two published priors,
 * made while deciding one current occurrence. Not a fact claim: the reader
 * identity index unions the pair from this chapter on.
 */
export interface ReviewedIdentityDuplicateRecord {
  bookId: string;
  chapter: number;
  runId: string;
  referentHandle: string;
  /** The prior the via referent was bound to (its same row). */
  keptCandidateHandle: string;
  /** The prior it marked uncertain and reported as the duplicate. */
  otherCandidateHandle: string;
  keptPriorProvenance: BoundPriorIdentityCandidate;
  otherPriorProvenance: BoundPriorIdentityCandidate;
  keptEntityId: string;
  otherEntityId: string;
  /** Mechanical ID order for pair lookup; not a semantic direction. */
  leftEntityId: string;
  rightEntityId: string;
  currentMeaning: string;
  keptCandidateMeaning: string;
  otherCandidateMeaning: string;
  rationale: string;
}

export interface PriorDuplicateSkip {
  referentHandle: string;
  priorHandles: readonly [string, string];
  reason: "via_unresolved" | "row_missing" | "rows_inconsistent" | "prior_unbound" | "same_entity" | "subject_mismatch" | "pair_repeated";
}

export interface ReviewedIdentityContextInput {
  bookId: string;
  chapter: number;
  runId: string;
  documentId: string;
  documentContentHash: string;
  modelVersionId: string;
  reviewInputHash: string;
  sourceBlocks: readonly IdentityContextSourceBlock[];
  finalDecisions: readonly ChapterAssignmentDecision[];
  mentionBindings: readonly ReviewedMentionBinding[];
  finalEntityIdByRef: ReadonlyMap<string, string>;
  acceptedComparisons: readonly AcceptedIdentityComparison[];
  priorCandidateBindings: readonly BoundPriorIdentityCandidate[];
  /** IDENTITY_BATCHED_PRIOR_DUPLICATES; absent or empty records none. */
  priorDuplicateSignals?: readonly PriorDuplicateSignal[];
}

export interface IdentityComparisonWithoutPublishedPair {
  referentHandle: string;
  candidateHandle: string;
  relationship: AcceptedIdentityComparison["comparisons"][number]["relationship"];
  reason: "unresolved_subject" | "unresolved_candidate";
}

function requireValue(value: string | undefined | null, code: string): string {
  if (!value) throw new Error(code);
  return value;
}

function requireHash(value: string, code: string): string {
  if (!/^[a-f0-9]{64}$/.test(value)) throw new Error(code);
  return value;
}

function priorKey(setId: string, handle: string): string {
  return `${setId}\0${handle}`;
}

/**
 * Pure final-ID/source mapping. This does not publish, judge referents, or
 * retrieve past context. In particular, its output has no authority to merge
 * entities or to turn model-authored interpretations into factual claims.
 */
export function buildReviewedIdentityContext(input: ReviewedIdentityContextInput): {
  occurrences: ReviewedIdentityOccurrenceRecord[];
  distinctions: ReviewedIdentityDistinctionRecord[];
  withoutPublishedPair: IdentityComparisonWithoutPublishedPair[];
  duplicates: ReviewedIdentityDuplicateRecord[];
  duplicatesSkipped: PriorDuplicateSkip[];
} {
  if (!Number.isInteger(input.chapter) || input.chapter < 1)
    throw new Error("IDENTITY_CONTEXT_CHAPTER_INVALID");
  for (const value of [input.bookId, input.runId, input.documentId, input.modelVersionId])
    requireValue(value, "IDENTITY_CONTEXT_PROVENANCE_MISSING");
  requireHash(input.documentContentHash, "IDENTITY_CONTEXT_DOCUMENT_HASH_INVALID");
  requireHash(input.reviewInputHash, "IDENTITY_CONTEXT_REVIEW_HASH_INVALID");

  const blocks = new Map<string, IdentityContextSourceBlock>();
  for (const block of input.sourceBlocks) {
    if (blocks.has(block.id)) throw new Error("IDENTITY_CONTEXT_SOURCE_DUPLICATE");
    if (!block.databaseId || sha256(block.text) !== block.textHash ||
      block.endCodePoint - block.startCodePoint !== [...block.text].length)
      throw new Error("IDENTITY_CONTEXT_SOURCE_INVALID");
    blocks.set(block.id, block);
  }

  const decisions = new Map<string, ChapterAssignmentDecision>();
  for (const decision of input.finalDecisions) {
    if (decisions.has(decision.referentHandle))
      throw new Error("IDENTITY_CONTEXT_DECISION_DUPLICATE");
    decisions.set(decision.referentHandle, decision);
  }
  const prior = new Map<string, BoundPriorIdentityCandidate>();
  for (const candidate of input.priorCandidateBindings) {
    const key = priorKey(candidate.candidateSetId, candidate.candidateHandle);
    if (prior.has(key)) throw new Error("IDENTITY_CONTEXT_PRIOR_BINDING_DUPLICATE");
    if (!candidate.entityId || candidate.bookId !== input.bookId ||
      candidate.boundaryChapter !== input.chapter - 1)
      throw new Error("IDENTITY_CONTEXT_PRIOR_BINDING_INVALID");
    prior.set(key, candidate);
  }

  const accepted = new Set(
    input.finalDecisions.filter((decision) => decision.decision !== "unresolved")
      .map((decision) => decision.referentHandle),
  );
  const bindings = new Map<string, ReviewedMentionBinding>();
  for (const binding of input.mentionBindings) {
    if (bindings.has(binding.referentHandle))
      throw new Error("IDENTITY_CONTEXT_MENTION_DUPLICATE");
    if (!accepted.has(binding.referentHandle))
      throw new Error("IDENTITY_CONTEXT_MENTION_NOT_ACCEPTED");
    bindings.set(binding.referentHandle, binding);
  }
  if (bindings.size !== accepted.size)
    throw new Error("IDENTITY_CONTEXT_MENTION_MISSING");

  const comparisons = new Map<string, AcceptedIdentityComparison>();
  for (const comparison of input.acceptedComparisons) {
    if (comparisons.has(comparison.referentHandle))
      throw new Error("IDENTITY_CONTEXT_COMPARISON_DUPLICATE");
    if (!decisions.has(comparison.referentHandle) || !comparison.currentMeaning.trim())
      throw new Error("IDENTITY_CONTEXT_COMPARISON_INVALID");
    comparisons.set(comparison.referentHandle, comparison);
  }
  if (comparisons.size !== decisions.size)
    throw new Error("IDENTITY_CONTEXT_COMPARISON_MISSING");

  const finalIdForHandle = (handle: string): string | null => {
    const decision = decisions.get(handle);
    if (!decision) throw new Error("IDENTITY_CONTEXT_CANDIDATE_REFERENT_UNKNOWN");
    if (decision.decision === "unresolved") return null;
    const binding = bindings.get(handle);
    if (!binding) throw new Error("IDENTITY_CONTEXT_MENTION_MISSING");
    return requireValue(input.finalEntityIdByRef.get(binding.entityRef),
      "IDENTITY_CONTEXT_FINAL_ID_MISSING");
  };
  const sourcesByHandle = new Map<string, {
    shown: ReviewedIdentityOccurrenceRecord["shownCompleteCurrentSources"];
    inspected: ReviewedIdentityOccurrenceRecord["inspectedCompleteCurrentSources"];
  }>();
  for (const [handle, comparison] of comparisons) {
    const binding = bindings.get(handle);
    if (!binding) {
      // Unresolved reviews are retained privately, not given an entity row.
      continue;
    }
    const sourceRefs = (ids: readonly string[], label: string) => {
      const seen = new Set<string>();
      return ids.map((id) => {
        if (seen.has(id)) throw new Error(`IDENTITY_CONTEXT_${label}_SOURCE_DUPLICATE`);
        seen.add(id);
        const block = blocks.get(id);
        if (!block) throw new Error(`IDENTITY_CONTEXT_${label}_SOURCE_MISSING`);
        return {
          sourceBlockId: id,
          sourceBlockDatabaseId: block.databaseId,
          textHash: block.textHash,
        };
      });
    };
    // The current referent's exact evidence quote is supplied independently.
    // Its sourceContext may contain only a clipped target/adjacent excerpt, so
    // no complete-block exposure can be inferred from the target block ID.
    // Partial excerpts need typed refs from a future producer contract.
    sourcesByHandle.set(handle, {
      shown: sourceRefs(comparison.meaningShownCompleteCurrentSourceBlockIds ??
        comparison.shownCompleteCurrentSourceBlockIds, "SHOWN"),
      inspected: sourceRefs(comparison.meaningInspectedCompleteCurrentSourceBlockIds ??
        comparison.inspectedCompleteCurrentSourceBlockIds, "INSPECTED"),
    });
  }

  const occurrences: ReviewedIdentityOccurrenceRecord[] = [];
  for (const binding of input.mentionBindings) {
    const block = blocks.get(binding.blockId);
    if (!block) throw new Error("IDENTITY_CONTEXT_MENTION_SOURCE_MISSING");
    const location = locateExactEvidenceSpan(block, binding.evidenceQuote);
    if (!location) throw new Error("IDENTITY_CONTEXT_MENTION_SPAN_NOT_UNIQUE");
    const meaning = comparisons.get(binding.referentHandle)!;
    occurrences.push({
      bookId: input.bookId,
      chapter: input.chapter,
      runId: input.runId,
      documentId: input.documentId,
      documentContentHash: input.documentContentHash,
      modelVersionId: input.modelVersionId,
      reviewInputHash: input.reviewInputHash,
      referentHandle: binding.referentHandle,
      candidateId: binding.candidateId,
      entityRef: binding.entityRef,
      entityId: finalIdForHandle(binding.referentHandle)!,
      occurrenceText: binding.text,
      sourceBlockId: block.id,
      sourceBlockDatabaseId: block.databaseId,
      sourceBlockTextHash: block.textHash,
      ...location,
      exactTextHash: sha256(binding.evidenceQuote),
      exactText: binding.evidenceQuote,
      designation: binding.designation,
      reviewedMeaning: meaning.currentMeaning,
      shownCompleteCurrentSources: sourcesByHandle.get(binding.referentHandle)!.shown,
      inspectedCompleteCurrentSources: sourcesByHandle.get(binding.referentHandle)!.inspected,
    });
  }

  const distinctions: ReviewedIdentityDistinctionRecord[] = [];
  const withoutPublishedPair: IdentityComparisonWithoutPublishedPair[] = [];
  const sourceRefsForRow = (ids: readonly string[], label: string) => {
    const seen = new Set<string>();
    return ids.map((id) => {
      if (seen.has(id)) throw new Error(`IDENTITY_CONTEXT_${label}_SOURCE_DUPLICATE`);
      seen.add(id);
      const block = blocks.get(id);
      if (!block) throw new Error(`IDENTITY_CONTEXT_${label}_SOURCE_MISSING`);
      return {
        sourceBlockId: id,
        sourceBlockDatabaseId: block.databaseId,
        textHash: block.textHash,
      };
    });
  };
  for (const comparison of input.acceptedComparisons) {
    const subjectId = finalIdForHandle(comparison.referentHandle);
    const bindingByHandle = new Map<string, AcceptedIdentityComparison["candidateBindings"][number]>();
    for (const candidate of comparison.candidateBindings) {
      if (bindingByHandle.has(candidate.candidateHandle))
        throw new Error("IDENTITY_CONTEXT_CANDIDATE_DUPLICATE");
      bindingByHandle.set(candidate.candidateHandle, candidate);
    }
    const seenComparisons = new Set<string>();
    for (const [comparisonIndex, decision] of comparison.comparisons.entries()) {
      if (seenComparisons.has(decision.candidateHandle))
        throw new Error("IDENTITY_CONTEXT_COMPARISON_CANDIDATE_DUPLICATE");
      seenComparisons.add(decision.candidateHandle);
      const candidate = bindingByHandle.get(decision.candidateHandle);
      if (!candidate || !decision.candidateMeaning.trim() || !decision.rationale.trim())
        throw new Error("IDENTITY_CONTEXT_COMPARISON_CANDIDATE_INVALID");
      const endpointIds = new Set<string>();
      let unresolvedEndpoint = false;
      let priorCandidateProvenance: BoundPriorIdentityCandidate | null = null;
      for (const handle of candidate.referentHandles) {
        const id = finalIdForHandle(handle);
        if (id) endpointIds.add(id);
        else unresolvedEndpoint = true;
      }
      if (candidate.priorTarget) {
        const key = priorKey(candidate.priorTarget.candidateSetId,
          candidate.priorTarget.candidateHandle);
        const exposed = prior.get(key);
        if (!exposed) throw new Error("IDENTITY_CONTEXT_PRIOR_CANDIDATE_NOT_EXPOSED");
        priorCandidateProvenance = exposed;
        endpointIds.add(exposed.entityId);
      }
      if (endpointIds.size > 1 || (unresolvedEndpoint && endpointIds.size > 0) ||
        (!unresolvedEndpoint && endpointIds.size === 0))
        throw new Error("IDENTITY_CONTEXT_CANDIDATE_FINAL_ID_CONFLICT");
      if (!subjectId || unresolvedEndpoint) {
        withoutPublishedPair.push({
          referentHandle: comparison.referentHandle,
          candidateHandle: decision.candidateHandle,
          relationship: decision.relationship,
          reason: !subjectId ? "unresolved_subject" : "unresolved_candidate",
        });
        continue;
      }
      const candidateId = [...endpointIds][0]!;
      if (decision.relationship === "same_object" && subjectId !== candidateId)
        throw new Error("IDENTITY_CONTEXT_SAME_OBJECT_FINAL_ID_CONFLICT");
      if (decision.relationship === "different_objects" && subjectId === candidateId)
        throw new Error("IDENTITY_CONTEXT_DIFFERENT_OBJECTS_FINAL_ID_CONFLICT");
      if (decision.relationship !== "different_objects") continue;
      const [leftEntityId, rightEntityId] = [subjectId, candidateId].sort();
      const rowCurrentMeaning = comparison.rowSubjectMeanings?.[decision.candidateHandle] ?? comparison.currentMeaning;
      const rowShown = decision.shownCompleteCurrentSourceBlockIds
        ? sourceRefsForRow(decision.shownCompleteCurrentSourceBlockIds, "SHOWN")
        : sourceRefsForRow(comparison.shownCompleteCurrentSourceBlockIds, "SHOWN");
      const rowInspected = decision.inspectedCompleteCurrentSourceBlockIds
        ? sourceRefsForRow(decision.inspectedCompleteCurrentSourceBlockIds, "INSPECTED")
        : sourceRefsForRow(comparison.inspectedCompleteCurrentSourceBlockIds, "INSPECTED");
      const revisedRowContext = rowCurrentMeaning !== comparison.currentMeaning ||
        comparison.meaningShownCompleteCurrentSourceBlockIds !== undefined ||
        comparison.meaningInspectedCompleteCurrentSourceBlockIds !== undefined ||
        decision.shownCompleteCurrentSourceBlockIds !== undefined ||
        decision.inspectedCompleteCurrentSourceBlockIds !== undefined;
      distinctions.push({
        bookId: input.bookId,
        chapter: input.chapter,
        runId: input.runId,
        documentId: input.documentId,
        modelVersionId: input.modelVersionId,
        reviewInputHash: input.reviewInputHash,
        referentHandle: comparison.referentHandle,
        candidateHandle: decision.candidateHandle,
        candidateBinding: revisedRowContext ? {
          ...candidate,
          judgmentContext: {
            currentMeaning: rowCurrentMeaning,
            shownCompleteCurrentSources: rowShown,
            inspectedCompleteCurrentSources: rowInspected,
          },
        } : candidate,
        priorCandidateProvenance,
        comparisonIndex,
        subjectEntityId: subjectId,
        candidateEntityId: candidateId,
        leftEntityId: leftEntityId!,
        rightEntityId: rightEntityId!,
        currentMeaning: rowCurrentMeaning,
        candidateMeaning: decision.candidateMeaning,
        rationale: decision.rationale,
        sourceOccurrenceCandidateId: bindings.get(comparison.referentHandle)!.candidateId,
        shownCompleteCurrentSources: rowShown,
        inspectedCompleteCurrentSources: rowInspected,
      });
    }
  }

  // Duplicate-prior signals: kept only when the via referent's own rows say
  // what the window prompt asks for (one prior same, the other uncertain) and
  // both priors resolve to different published entities. This selects the
  // model's consistent output; it never judges identity. Others are returned
  // as skipped, with the mechanical reason.
  const duplicates: ReviewedIdentityDuplicateRecord[] = [];
  const duplicatesSkipped: PriorDuplicateSkip[] = [];
  const seenPairs = new Set<string>();
  for (const signal of input.priorDuplicateSignals ?? []) {
    const skip = (reason: PriorDuplicateSkip["reason"]) =>
      duplicatesSkipped.push({ referentHandle: signal.referentHandle, priorHandles: signal.priorHandles, reason });
    const comparison = comparisons.get(signal.referentHandle);
    const subjectId = comparison ? finalIdForHandle(signal.referentHandle) : null;
    if (!comparison || !subjectId) { skip("via_unresolved"); continue; }
    const rows = signal.priorHandles.map((handle) => {
      const index = comparison.comparisons.findIndex((row) => row.candidateHandle === handle);
      const binding = comparison.candidateBindings.find((row) => row.candidateHandle === handle);
      return index < 0 || !binding ? null : { index, row: comparison.comparisons[index]!, binding };
    });
    if (rows.some((row) => !row)) { skip("row_missing"); continue; }
    const same = rows.filter((row) => row!.row.relationship === "same_object");
    const uncertain = rows.filter((row) => row!.row.relationship === "uncertain");
    if (same.length !== 1 || uncertain.length !== 1) { skip("rows_inconsistent"); continue; }
    const kept = same[0]!, other = uncertain[0]!;
    const provenance = (target: typeof kept.binding.priorTarget) =>
      target ? prior.get(priorKey(target.candidateSetId, target.candidateHandle)) ?? null : null;
    const keptPrior = provenance(kept.binding.priorTarget);
    const otherPrior = provenance(other.binding.priorTarget);
    if (!keptPrior || !otherPrior) { skip("prior_unbound"); continue; }
    if (keptPrior.entityId === otherPrior.entityId) { skip("same_entity"); continue; }
    if (keptPrior.entityId !== subjectId) { skip("subject_mismatch"); continue; }
    const [leftEntityId, rightEntityId] = [keptPrior.entityId, otherPrior.entityId].sort();
    const pair = `${leftEntityId}\0${rightEntityId}`;
    if (seenPairs.has(pair)) { skip("pair_repeated"); continue; }
    seenPairs.add(pair);
    duplicates.push({
      bookId: input.bookId,
      chapter: input.chapter,
      runId: input.runId,
      referentHandle: signal.referentHandle,
      keptCandidateHandle: kept.row.candidateHandle,
      otherCandidateHandle: other.row.candidateHandle,
      keptPriorProvenance: keptPrior,
      otherPriorProvenance: otherPrior,
      keptEntityId: keptPrior.entityId,
      otherEntityId: otherPrior.entityId,
      leftEntityId: leftEntityId!,
      rightEntityId: rightEntityId!,
      currentMeaning: comparison.currentMeaning,
      keptCandidateMeaning: kept.row.candidateMeaning,
      otherCandidateMeaning: other.row.candidateMeaning,
      rationale: signal.rationale,
    });
  }
  return { occurrences, distinctions, withoutPublishedPair, duplicates, duplicatesSkipped };
}
