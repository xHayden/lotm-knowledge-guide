/** Offline reconstruction of the archived, accepted private prefix. */
import type { SourceBlock } from "../epub/contracts";
import type { AcceptedIdentityComparison } from "../pipeline/identity-context";
import type { ChapterAssignmentReviewItem } from "../pipeline/identity-review";
import type { ObjectGroup, PriorTarget } from "../pipeline/identity-review-comparisons";

type FixtureTurn = {
  handle: string;
  shownCompleteCurrentSourceBlockIds: string[];
  input: { candidateBindings: Array<{
    candidateHandle: string;
    referentHandles: string[];
    priorTarget: {
      objectHandle: string; anchorReferentHandle: string;
      candidateSetId: string; candidateHandle: string;
    } | null;
    priorCardSource: { referentHandle: string; candidateSetId: string; candidateHandle: string } | null;
  }> };
  output: { result: {
    currentMeaning: string;
    comparisons: AcceptedIdentityComparison["comparisons"];
    ifNoPriorMatch: "new" | "unresolved";
    designationKind: ObjectGroup["members"][number]["kind"];
    designationText?: string | null;
  }; inspectedCompleteCurrentSourceBlockIds: string[] } | null;
};
export type FrozenIdentityFixture = {
  parentInput: { assignments: Array<{
    handle: string; sourceReferent: ChapterAssignmentReviewItem["assignment"]["entity"];
    context: string; priorCandidateSetId: string;
    manifest: ChapterAssignmentReviewItem["manifest"];
  }>; source: SourceBlock[] };
  turns: FixtureTurn[];
  r32ProvisionalProposal?: {
    eventId: string; attemptId: string; sequence: number;
    result: { currentMeaning: string; comparisons: AcceptedIdentityComparison["comparisons"];
      designationKind: ObjectGroup["members"][number]["kind"] };
    inspectedCompleteCurrentSourceBlockIds: string[];
  };
};

function requireValue<T>(value: T | undefined, code: string): T {
  if (value === undefined) throw new Error(code);
  return value;
}

export function reconstructAcceptedPrefix(fixture: FrozenIdentityFixture) {
  const source = fixture.parentInput.source;
  const provenanceGaps: string[] = [];
  const items: ChapterAssignmentReviewItem[] = fixture.parentInput.assignments.map((assignment, index) => {
    const turn = fixture.turns[index];
    if (assignment.handle !== `r${index}` || (turn && turn.handle !== assignment.handle))
      throw new Error("IDENTITY_PREFIX_ORDER_MISMATCH");
    if (!turn) provenanceGaps.push(`candidate_receipts_unavailable:${assignment.handle}`);
    const targets = new Map<string, PriorTarget>();
    for (const card of assignment.manifest.priorCorpusTargets) {
      if (!turn) continue;
      const binding = turn.input.candidateBindings.find((candidate) =>
        candidate.priorTarget?.objectHandle === card.targetHandle &&
        candidate.priorCardSource?.referentHandle === assignment.handle);
      if (!binding?.priorCardSource || binding.priorCardSource.candidateSetId !== assignment.priorCandidateSetId)
        throw new Error("IDENTITY_PREFIX_OWN_PRIOR_RECEIPT_MISSING");
      targets.set(card.targetHandle, {
        kind: "prior_candidate",
        handle: card.targetHandle,
        candidateSetId: binding.priorCardSource.candidateSetId,
        candidateHandle: binding.priorCardSource.candidateHandle,
        name: card.name,
        nameKind: card.nameKind,
        matchedDesignation: card.matchedDesignation,
        objectKind: card.kind,
        firstKnownChapter: card.firstKnownChapter,
        exactMatch: card.exactMatch,
        lexicalMatch: card.lexicalMatch,
        semanticDistance: card.semanticDistance,
        excerpt: card.excerpt,
        ...(card.reviewedIdentityContext ? { reviewedIdentityContext: card.reviewedIdentityContext } : {}),
      });
    }
    return {
      handle: assignment.handle,
      assignment: {
        entity: assignment.sourceReferent,
        context: assignment.context,
        priorCandidateSetId: assignment.priorCandidateSetId,
        priorCandidates: [],
        initialDecision: { referentId: assignment.sourceReferent.candidateId,
          decision: "unresolved", candidateHandle: null, designationKind: null },
        initialTarget: null,
        initialPriorReference: null,
      } as ChapterAssignmentReviewItem["assignment"],
      targets: targets as ChapterAssignmentReviewItem["targets"],
      manifest: assignment.manifest,
    };
  });
  const byHandle = new Map(items.map((item) => [item.handle, item]));
  let groups: ObjectGroup[] = [];
  const comparisons: AcceptedIdentityComparison[] = [];
  const order = (group: ObjectGroup) => Number(group.members[0]!.item.handle.slice(1));
  for (const [index, turn] of fixture.turns.slice(0, 32).entries()) {
    const current = items[index]!;
    if (turn.handle !== current.handle || !turn.output)
      throw new Error("IDENTITY_PREFIX_ACCEPTED_RESULT_MISSING");
    const result = turn.output.result;
    const byCandidate = new Map(turn.input.candidateBindings.map((candidate) =>
      [candidate.candidateHandle, candidate]));
    const selected = result.comparisons.filter((row) => row.relationship === "same_object")
      .map((row) => requireValue(byCandidate.get(row.candidateHandle),
        "IDENTITY_PREFIX_SELECTED_CANDIDATE_MISSING"));
    const selectedGroups = new Set<ObjectGroup>();
    let prior: ObjectGroup["prior"];
    for (const candidate of selected) {
      if (candidate.referentHandles.length) {
        const group = groups.find((entry) =>
          candidate.referentHandles.every((handle) =>
            entry.members.some((member) => member.item.handle === handle)));
        if (!group) throw new Error("IDENTITY_PREFIX_SELECTED_GROUP_MISSING");
        selectedGroups.add(group);
      }
      if (candidate.priorTarget) {
        const anchor = requireValue(byHandle.get(candidate.priorTarget.anchorReferentHandle),
          "IDENTITY_PREFIX_ANCHOR_MISSING");
        const target = anchor.targets.get(candidate.priorTarget.objectHandle);
        if (!target || target.kind !== "prior_candidate")
          throw new Error("IDENTITY_PREFIX_ANCHOR_RECEIPT_MISSING");
        if (prior && prior.key !== candidate.priorTarget.objectHandle)
          throw new Error("IDENTITY_PREFIX_MULTIPLE_PRIORS");
        prior = { key: candidate.priorTarget.objectHandle, anchor, target };
      }
    }
    const members = [...selectedGroups].flatMap((group) => group.members).concat({
      item: current, kind: result.designationKind,
      designationText: result.designationText ?? null,
    }).sort((left, right) => Number(left.item.handle.slice(1)) - Number(right.item.handle.slice(1)));
    const group: ObjectGroup = { members, prior,
      createNew: result.ifNoPriorMatch === "new" || [...selectedGroups].some((entry) => entry.createNew) };
    groups = groups.filter((entry) => !selectedGroups.has(entry)).concat(group).sort((a, b) => order(a) - order(b));
    comparisons.push({
      referentHandle: current.handle,
      currentMeaning: result.currentMeaning,
      shownCompleteCurrentSourceBlockIds: turn.shownCompleteCurrentSourceBlockIds,
      inspectedCompleteCurrentSourceBlockIds: turn.output.inspectedCompleteCurrentSourceBlockIds,
      candidateBindings: turn.input.candidateBindings.map((binding) => ({
        candidateHandle: binding.candidateHandle,
        referentHandles: binding.referentHandles,
        priorTarget: binding.priorTarget ? {
          candidateSetId: binding.priorTarget.candidateSetId,
          candidateHandle: binding.priorTarget.candidateHandle,
        } : null,
      })),
      comparisons: result.comparisons,
    });
  }
  // Compare the mechanically rebuilt groups with the actual candidate bindings
  // supplied to r32. This does not validate the prior model's semantic choices.
  const r32 = requireValue(fixture.turns[32], "IDENTITY_PREFIX_R32_MISSING");
  for (const group of groups) {
    const handles = group.members.map((member) => member.item.handle);
    const match = r32.input.candidateBindings.find((binding) =>
      handles.length === binding.referentHandles.length &&
      handles.every((handle) => binding.referentHandles.includes(handle)) &&
      (group.prior?.key ?? null) === (binding.priorTarget?.objectHandle ?? null));
    if (!match) throw new Error(`IDENTITY_PREFIX_GROUP_DIVERGED:${handles.join(",")}`);
  }
  return { items, blocks: source, groups, comparisons, provenanceGaps };
}
