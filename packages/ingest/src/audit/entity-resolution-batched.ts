/**
 * Read-only view of the batched identity arm (IDENTITY_BATCHED_WINDOWS) for
 * `audit:resolutions`. Under that arm the resolver rows are all
 * `unresolved / resolver_unavailable`: identity is decided by window requests
 * whose answers are stored only in the semantic-validation work item's
 * `identityReview.toolTrace`. This joins that trace to the resolver rows
 * (which keep each referent's retrieved candidate set) per referent.
 *
 * Determinism boundary: everything here is exact string equality, handle
 * lookup, ordering and counting. The three suspect flags SELECT referents for
 * a human or model to inspect; none of them is a verdict about identity.
 * Nothing here is called by ingestion, publication or repair.
 */
import { z } from "zod";

const handle = z.string();
const cmpRowSchema = z.object({
  h: handle,
  hm: z.string().optional(),
  rel: z.string(),
});
const windowDecisionSchema = z.object({
  r: handle,
  m: z.string(),
  cmp: z.array(cmpRowSchema),
  ifNoPrior: z.string().optional(),
  dk: z.string().nullable().optional(),
});
const traceEntrySchema = z.object({
  toolName: z.string(),
  arguments: z.unknown(),
  result: z.unknown(),
});
const handlesResultSchema = z.object({
  referents: z.record(z.string(), z.string()),
  priors: z.record(z.string(), z.string()),
});
const windowArgumentsSchema = z.object({
  window: z.string(),
  referents: z.array(handle),
});
const windowResultSchema = z.object({
  output: z.object({ decisions: z.array(windowDecisionSchema) }),
  invalid: z.array(z.unknown()).optional(),
});
const collisionResultSchema = z.object({
  added: z.array(z.object({ r: handle, h: handle })).optional(),
});
const identityReviewSchema = z.object({
  decisions: z.array(z.object({
    referentHandle: handle,
    decision: z.enum(["existing", "new", "unresolved"]),
    targetHandle: handle.nullable(),
    designationKind: z.string().nullable().optional(),
  })),
  toolTrace: z.array(traceEntrySchema),
  mentionBindings: z.array(z.object({
    referentHandle: handle,
    candidateId: z.string(),
    text: z.string(),
    blockId: z.string().optional(),
    entityRef: z.string().optional(),
  })).optional(),
});
const priorCardSchema = z.object({
  candidateHandle: z.string(),
  source: z.string(),
  name: z.string(),
});

export const BATCHED_HANDLES_TOOL = "identity_batched_handles";
export const BATCHED_WINDOW_TOOL = "identity_batched_window";
export const HEADING_COLLISION_TOOL = "identity_heading_collision";

export interface BatchedAuditResolutionRow {
  referentCandidateId: string;
  proposedName: string;
  proposedKind: string;
  blockId: string;
  candidateSet: unknown[];
  candidateToolInvocationId: string;
}

export interface BatchedAuditInput {
  chapter: number;
  /** The work item's `auditPayload.identityReview`, as stored. */
  identityReview: unknown;
  resolutionRows: readonly BatchedAuditResolutionRow[];
  /** Candidate lookup results by tool invocation id (`search_prior_entities`). */
  lookupResults: ReadonlyMap<string, unknown>;
  /**
   * Page headings the reader showed before this chapter, or null when they
   * could not be loaded (that flag is then reported as unavailable, not zero).
   */
  pageHeadings: ReadonlyArray<{ entityId: string; name: string }> | null;
  detailMode: "noteworthy" | "suspects" | "all";
}

type ShownPrior = {
  candidateHandle: string;
  heading: string;
  entityId: string | null;
  reviewHandle: string | null;
  windowHandle: string | null;
};

function lookupEntityIds(result: unknown) {
  if (!result || typeof result !== "object") return [];
  const candidates = (result as Record<string, unknown>).candidates;
  if (!Array.isArray(candidates)) return [];
  return candidates.map((candidate) => {
    if (!candidate || typeof candidate !== "object") return null;
    const record = candidate as Record<string, unknown>;
    return typeof record.entityRef === "string" && typeof record.name === "string"
      ? { entityId: record.entityRef, name: record.name }
      : null;
  });
}

/** True when the stored identity review came from the batched windows arm. */
export function isBatchedIdentityReview(identityReview: unknown) {
  const parsed = identityReviewSchema.safeParse(identityReview);
  return parsed.success &&
    parsed.data.toolTrace.some((entry) => entry.toolName === BATCHED_HANDLES_TOOL);
}

/**
 * The per-referent batched view, or null when the stored review is not from
 * the batched arm. Unreadable trace entries are counted, never guessed.
 */
export function summarizeBatchedIdentityAudit(input: BatchedAuditInput) {
  const parsed = identityReviewSchema.safeParse(input.identityReview);
  if (!parsed.success) return null;
  const review = parsed.data;
  const handlesEntry = review.toolTrace.find((entry) => entry.toolName === BATCHED_HANDLES_TOOL);
  if (!handlesEntry) return null;
  const handles = handlesResultSchema.safeParse(handlesEntry.result);
  if (!handles.success) return null;

  const reviewByWindowReferent = new Map(Object.entries(handles.data.referents));
  const windowByReviewReferent = new Map([...reviewByWindowReferent].map(([w, r]) => [r, w]));
  const reviewByWindowPrior = new Map(Object.entries(handles.data.priors));
  const windowByReviewPrior = new Map([...reviewByWindowPrior].map(([w, r]) => [r, w]));
  const toReview = (windowHandle: string) =>
    reviewByWindowReferent.get(windowHandle) ?? reviewByWindowPrior.get(windowHandle) ?? null;

  // Window answers and heading-collision rows, keyed by window referent handle.
  const windowOf = new Map<string, string>();
  const answerOf = new Map<string, z.infer<typeof windowDecisionSchema>>();
  const collisionRowsOf = new Map<string, string[]>();
  let windows = 0;
  let windowRepairs = 0;
  let unreadableTraceEntries = 0;
  const otherTraceTools = new Map<string, number>();
  for (const entry of review.toolTrace) {
    if (entry.toolName === BATCHED_HANDLES_TOOL) continue;
    if (entry.toolName === BATCHED_WINDOW_TOOL) {
      const args = windowArgumentsSchema.safeParse(entry.arguments);
      const result = windowResultSchema.safeParse(entry.result);
      if (!args.success || !result.success) {
        unreadableTraceEntries += 1;
        continue;
      }
      windows += 1;
      windowRepairs += result.data.invalid?.length ?? 0;
      for (const r of args.data.referents) windowOf.set(r, args.data.window);
      for (const decision of result.data.output.decisions) answerOf.set(decision.r, decision);
      continue;
    }
    if (entry.toolName === HEADING_COLLISION_TOOL) {
      const result = collisionResultSchema.safeParse(entry.result);
      if (!result.success) {
        unreadableTraceEntries += 1;
        continue;
      }
      for (const row of result.data.added ?? []) {
        collisionRowsOf.set(row.r, [...(collisionRowsOf.get(row.r) ?? []), row.h]);
      }
      continue;
    }
    otherTraceTools.set(entry.toolName, (otherTraceTools.get(entry.toolName) ?? 0) + 1);
  }

  // Review handle -> resolver row. The stored mention bindings name the
  // extraction candidate id; one referent left without a binding (an
  // unresolved one records none) is bound by elimination when exactly one
  // resolver row is also left.
  const rowByCandidateId = new Map(input.resolutionRows.map((row) => [row.referentCandidateId, row]));
  const rowByReviewHandle = new Map<string, BatchedAuditResolutionRow>();
  const textByReviewHandle = new Map<string, string>();
  for (const binding of review.mentionBindings ?? []) {
    textByReviewHandle.set(binding.referentHandle, binding.text);
    const row = rowByCandidateId.get(binding.candidateId);
    if (row) rowByReviewHandle.set(binding.referentHandle, row);
  }
  const unboundHandles = review.decisions
    .map((decision) => decision.referentHandle)
    .filter((referentHandle) => !rowByReviewHandle.has(referentHandle));
  const boundRows = new Set(rowByReviewHandle.values());
  const unboundRows = input.resolutionRows.filter((row) => !boundRows.has(row));
  if (unboundHandles.length === 1 && unboundRows.length === 1) {
    rowByReviewHandle.set(unboundHandles[0]!, unboundRows[0]!);
  }
  const referentsWithoutResolverRow = review.decisions.filter(
    (decision) => !rowByReviewHandle.has(decision.referentHandle),
  ).length;

  // Shown prior candidates per referent: the resolver row's prior cards,
  // index-aligned with its lookup result (entity ids). A card whose name
  // differs from the lookup entry at its index keeps a null entity id.
  const reviewOrder = [...review.decisions]
    .map((decision) => decision.referentHandle)
    .sort((left, right) => Number(left.slice(1)) - Number(right.slice(1)));
  const shownByReviewHandle = new Map<string, ShownPrior[]>();
  const derivedPriorHandleByEntity = new Map<string, string>();
  let unalignedCards = 0;
  for (const referentHandle of reviewOrder) {
    const row = rowByReviewHandle.get(referentHandle);
    if (!row) continue;
    const lookup = lookupEntityIds(input.lookupResults.get(row.candidateToolInvocationId));
    const cards = row.candidateSet.flatMap((card) => {
      const parsedCard = priorCardSchema.safeParse(card);
      return parsedCard.success && parsedCard.data.source === "prior_chapter" ? [parsedCard.data] : [];
    });
    shownByReviewHandle.set(referentHandle, cards.map((card, index) => {
      const entry = lookup[index];
      const entityId = entry && entry.name === card.name ? entry.entityId : null;
      if (!entityId) unalignedCards += 1;
      // The review numbers priors p0.. by first exposure in referent order.
      if (entityId && !derivedPriorHandleByEntity.has(entityId)) {
        derivedPriorHandleByEntity.set(entityId, `p${derivedPriorHandleByEntity.size}`);
      }
      return {
        candidateHandle: card.candidateHandle,
        heading: card.name,
        entityId,
        reviewHandle: null,
        windowHandle: null,
      };
    }));
  }
  // The derived numbering is trusted only when it reproduces the recorded
  // prior handle set exactly; otherwise prior handles stay unbound to entities.
  const recordedPriorHandles = new Set(reviewByWindowPrior.values());
  const priorHandlesBound =
    referentsWithoutResolverRow === 0 &&
    unalignedCards === 0 &&
    derivedPriorHandleByEntity.size === recordedPriorHandles.size &&
    [...derivedPriorHandleByEntity.values()].every((value) => recordedPriorHandles.has(value));
  const priorByReviewHandle = new Map<string, { entityId: string; heading: string }>();
  if (priorHandlesBound) {
    for (const shown of shownByReviewHandle.values()) {
      for (const prior of shown) {
        const reviewHandle = derivedPriorHandleByEntity.get(prior.entityId!)!;
        prior.reviewHandle = reviewHandle;
        prior.windowHandle = windowByReviewPrior.get(reviewHandle) ?? null;
        if (!priorByReviewHandle.has(reviewHandle)) {
          priorByReviewHandle.set(reviewHandle, { entityId: prior.entityId!, heading: prior.heading });
        }
      }
    }
  }

  // Final partition from the stored decisions: a referent's component and the
  // prior it continues, if any.
  const decisionByReviewHandle = new Map(review.decisions.map((decision) => [decision.referentHandle, decision]));
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let root = x;
    while (parent.has(root) && parent.get(root) !== root) root = parent.get(root)!;
    parent.set(x, root);
    return root;
  };
  for (const decision of review.decisions) {
    if (decision.decision !== "unresolved" && decision.targetHandle?.startsWith("r") &&
      decisionByReviewHandle.has(decision.targetHandle)) {
      parent.set(find(decision.referentHandle), find(decision.targetHandle));
    }
  }
  const priorOfComponent = new Map<string, string>();
  for (const decision of review.decisions) {
    if (decision.decision === "existing" && decision.targetHandle?.startsWith("p")) {
      priorOfComponent.set(find(decision.referentHandle), decision.targetHandle);
    }
  }
  const membersOfComponent = new Map<string, string[]>();
  for (const referentHandle of reviewOrder) {
    const decision = decisionByReviewHandle.get(referentHandle)!;
    if (decision.decision === "unresolved") continue;
    const root = find(referentHandle);
    membersOfComponent.set(root, [...(membersOfComponent.get(root) ?? []), referentHandle]);
  }

  const headings = input.pageHeadings?.filter((page) => page.name.length > 0) ?? null;

  const referents = reviewOrder.map((referentHandle) => {
    const decision = decisionByReviewHandle.get(referentHandle)!;
    const windowHandle = windowByReviewReferent.get(referentHandle) ?? null;
    const answer = windowHandle ? answerOf.get(windowHandle) : undefined;
    const row = rowByReviewHandle.get(referentHandle);
    const shown = shownByReviewHandle.get(referentHandle) ?? [];
    const describeTarget = (targetWindowHandle: string) => {
      const reviewHandle = toReview(targetWindowHandle);
      if (targetWindowHandle.startsWith("p")) {
        const prior = reviewHandle ? priorByReviewHandle.get(reviewHandle) : undefined;
        return {
          targetKind: "prior_entity" as const,
          handle: targetWindowHandle,
          reviewHandle,
          entityId: prior?.entityId ?? null,
          heading: prior?.heading ?? null,
        };
      }
      return {
        targetKind: "chapter_referent" as const,
        handle: targetWindowHandle,
        reviewHandle,
        entityId: null,
        heading: reviewHandle ? textByReviewHandle.get(reviewHandle) ?? null : null,
      };
    };
    const comparisons = [
      ...(answer?.cmp ?? []).map((cmp) => ({
        source: "window" as const,
        ...describeTarget(cmp.h),
        verdict: cmp.rel,
        targetMeaning: cmp.hm ?? null,
      })),
      ...(windowHandle ? collisionRowsOf.get(windowHandle) ?? [] : []).map((target) => ({
        source: "heading_collision" as const,
        ...describeTarget(target),
        verdict: "same",
        targetMeaning: null,
      })),
    ];

    const resolved = decision.decision !== "unresolved";
    const root = resolved ? find(referentHandle) : null;
    const continuedPrior = root ? priorOfComponent.get(root) ?? null : null;
    const members = root ? membersOfComponent.get(root) ?? [] : [];
    const joinedTo = (comparison: (typeof comparisons)[number]) => {
      if (!root || !comparison.reviewHandle) return false;
      return comparison.targetKind === "prior_entity"
        ? continuedPrior === comparison.reviewHandle
        : decisionByReviewHandle.get(comparison.reviewHandle)?.decision !== "unresolved" &&
          decisionByReviewHandle.has(comparison.reviewHandle) &&
          find(comparison.reviewHandle) === root;
    };
    const differentYetJoined = comparisons.filter(
      (comparison) => comparison.verdict === "different" && joinedTo(comparison),
    );
    const meaning = answer?.m ?? null;
    const headingMatches = decision.decision === "new" && meaning !== null && headings
      ? headings.filter((page) => meaning.includes(page.name)).map((page) => ({
          heading: page.name,
          entityId: page.entityId,
          // Exact equality with a shown card's heading; a miss here means the
          // heading was not among this referent's retrieved candidates.
          shownAsCandidate: shown.some((prior) => prior.heading === page.name),
        }))
      : [];
    const comparedHandles = new Set(comparisons.map((comparison) => comparison.reviewHandle));
    const flags = {
      newWithoutComparison: decision.decision === "new" && comparisons.length === 0,
      newMeaningNamesExistingHeading: headingMatches.length > 0,
      differentVerdictYetJoined: differentYetJoined.length > 0,
    };
    const continued = continuedPrior ? priorByReviewHandle.get(continuedPrior) : undefined;
    return {
      window: windowHandle ? windowOf.get(windowHandle) ?? null : null,
      handle: windowHandle,
      reviewHandle: referentHandle,
      referentCandidateId: row?.referentCandidateId ?? null,
      designationText: textByReviewHandle.get(referentHandle) ?? row?.proposedName ?? null,
      proposedKind: row?.proposedKind ?? null,
      blockId: row?.blockId ?? null,
      meaning,
      decision: decision.decision === "existing" ? "same" as const : decision.decision,
      designationKind: decision.designationKind ?? null,
      target: decision.decision === "existing" ? {
        reviewHandle: decision.targetHandle,
        handle: decision.targetHandle?.startsWith("p")
          ? windowByReviewPrior.get(decision.targetHandle) ?? null
          : decision.targetHandle ? windowByReviewReferent.get(decision.targetHandle) ?? null : null,
        heading: decision.targetHandle?.startsWith("p")
          ? priorByReviewHandle.get(decision.targetHandle)?.heading ?? null
          : decision.targetHandle ? textByReviewHandle.get(decision.targetHandle) ?? null : null,
      } : null,
      entity: !resolved ? null : continuedPrior ? {
        kind: "prior_entity" as const,
        reviewHandle: continuedPrior,
        handle: windowByReviewPrior.get(continuedPrior) ?? null,
        entityId: continued?.entityId ?? null,
        heading: continued?.heading ?? null,
        chapterMembers: members,
      } : {
        kind: "chapter_new" as const,
        reviewHandle: members[0] ?? referentHandle,
        handle: windowByReviewReferent.get(members[0] ?? referentHandle) ?? null,
        entityId: null,
        heading: textByReviewHandle.get(members[0] ?? referentHandle) ?? null,
        chapterMembers: members,
      },
      comparisons,
      candidatesShownNotCompared: priorHandlesBound
        ? shown.filter((prior) => !comparedHandles.has(prior.reviewHandle))
        : null,
      candidatesShown: shown.length,
      flags,
      flagDetails: {
        ...(headingMatches.length ? { existingHeadingsInMeaning: headingMatches } : {}),
        ...(differentYetJoined.length ? {
          differentRowsJoined: differentYetJoined.map(({ handle: h, reviewHandle, heading, source }) =>
            ({ handle: h, reviewHandle, heading, source })),
        } : {}),
      },
    };
  });

  const count = (predicate: (referent: (typeof referents)[number]) => boolean) =>
    referents.filter(predicate).length;
  const flagged = (referent: (typeof referents)[number]) =>
    Object.values(referent.flags).some(Boolean);
  const withoutWindowRows = (referent: (typeof referents)[number]) =>
    !referent.comparisons.some((comparison) => comparison.source === "window");
  const summary = {
    referents: referents.length,
    windows,
    windowRepairs,
    same: count((referent) => referent.decision === "same"),
    new: count((referent) => referent.decision === "new"),
    unresolved: count((referent) => referent.decision === "unresolved"),
    comparisonRows: referents.reduce((total, referent) => total + referent.comparisons.length, 0),
    headingCollisionRows: referents.reduce((total, referent) =>
      total + referent.comparisons.filter((comparison) => comparison.source === "heading_collision").length, 0),
    // Zero rows in the referent's own window answer, whatever was decided: a
    // referent can still be joined by another referent's same row toward it
    // or by a heading-collision row.
    referentsWithoutWindowComparison: {
      total: count(withoutWindowRows),
      new: count((referent) => withoutWindowRows(referent) && referent.decision === "new"),
      same: count((referent) => withoutWindowRows(referent) && referent.decision === "same"),
      unresolved: count((referent) => withoutWindowRows(referent) && referent.decision === "unresolved"),
    },
    referentsWithoutWindowAnswer: count((referent) => referent.meaning === null),
    flaggedReferents: count(flagged),
    newWithoutComparison: count((referent) => referent.flags.newWithoutComparison),
    newMeaningNamesExistingHeading: headings
      ? count((referent) => referent.flags.newMeaningNamesExistingHeading)
      : null,
    differentVerdictYetJoined: count((referent) => referent.flags.differentVerdictYetJoined),
  };
  const selected = referents.filter((referent) =>
    input.detailMode === "all" ||
    flagged(referent) ||
    (input.detailMode === "noteworthy" && referent.decision === "unresolved"));
  return {
    arm: "identity_batched_windows" as const,
    request: handlesEntry.arguments,
    summary,
    summaryLines: [
      `chapter ${input.chapter}: ${summary.newWithoutComparison} of ${summary.referents} referents decided new with zero comparison rows (${summary.referentsWithoutWindowComparison.total} of ${summary.referents} wrote zero window rows under any decision)`,
      summary.newMeaningNamesExistingHeading === null
        ? `chapter ${input.chapter}: existing-heading check unavailable (page headings before this chapter could not be loaded)`
        : `chapter ${input.chapter}: ${summary.newMeaningNamesExistingHeading} of ${summary.new} new referents have a meaning containing an existing page heading as an exact substring`,
      `chapter ${input.chapter}: ${summary.differentVerdictYetJoined} of ${summary.referents} referents carry a different row against an entity they were joined to`,
    ],
    coverage: {
      // Routing signals only: each flag is exact equality or counting.
      flagsAreRoutingSignals: true,
      pageHeadings: headings ? headings.length : "unavailable",
      priorHandlesBoundToEntities: priorHandlesBound,
      referentsWithoutResolverRow,
      priorCardsWithoutLookupEntity: unalignedCards,
      unreadableTraceEntries,
      otherTraceTools: Object.fromEntries(otherTraceTools),
      // The window also shows the whole chapter and earlier referents; only
      // retrieved prior cards are stored per referent, so only those are listed.
      candidatesShownNotCompared: "retrieved prior cards only",
    },
    referents: selected,
  };
}
