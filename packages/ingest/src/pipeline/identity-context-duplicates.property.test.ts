/**
 * Property tests for the duplicate-prior signal recording in
 * buildReviewedIdentityContext (commit 5235637). The selection is mechanical:
 * a signal is recorded only when its via referent's own rows say one prior is
 * same and the other uncertain, and both priors resolve to different
 * published entities. These properties check conservation (no signal is lost
 * or double counted), canonical pair shape, and order independence.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { sha256 } from "../lib/hash";
import {
  buildReviewedIdentityContext,
  type AcceptedIdentityComparison,
  type PriorDuplicateSignal,
  type ReviewedIdentityContextInput,
} from "./identity-context";
import type { ChapterAssignmentDecision, ReviewedMentionBinding } from "./identity-review";

const bookId = "00000000-0000-4000-8000-000000000001";
const chapter = 4;
const entityPool = ["e-a", "e-b", "e-c", "e-d", "e-e"];

type Referent = { resolved: boolean; subject: number; rows: Array<{ prior: number; rel: number }>; currentRows: number[] };
type Spec = { priorEntities: number[]; referents: Referent[] };

// Biased so that most signals pass the early checks: referents are usually
// resolved, their entity usually is one of the priors' entities (a same row is
// then legal), and most priors are compared. Current-referent rows (no prior
// binding) reach the prior_unbound reason.
const spec = fc.record({
  priorCount: fc.integer({ min: 1, max: 5 }),
  referentCount: fc.integer({ min: 1, max: 5 }),
}).chain(({ priorCount, referentCount }) => fc.record({
  priorEntities: fc.array(fc.nat(entityPool.length - 1), { minLength: priorCount, maxLength: priorCount }),
  referents: fc.array(fc.record({
    resolved: fc.integer({ min: 0, max: 5 }).map((value) => value > 0),
    // Values < priorCount mean "the entity of prior N"; the rest pick the pool.
    subject: fc.nat(priorCount + 1),
    rows: fc.uniqueArray(fc.record({ prior: fc.nat(priorCount - 1), rel: fc.nat(1) }), {
      selector: (row) => row.prior, minLength: Math.min(priorCount, 2), maxLength: priorCount,
    }),
    currentRows: fc.uniqueArray(fc.nat(referentCount - 1), { maxLength: 2 }),
  }), { minLength: referentCount, maxLength: referentCount }),
}));

/** A consistent reviewed chapter: every row agrees with the final IDs, as the review contract requires. */
function inputFor({ priorEntities, referents }: Spec, signals: PriorDuplicateSignal[]): ReviewedIdentityContextInput {
  const subjectOf = (referent: Referent) => referent.subject < priorEntities.length
    ? entityPool[priorEntities[referent.subject]!]!
    : entityPool[referent.subject - priorEntities.length]!;
  const handles = referents.map((_, index) => `r${index}`);
  const sourceBlocks = handles.map((handle, index) => {
    const text = `Mention ${handle} here.`;
    return {
      databaseId: `db-${index}`, id: `b${index}`, order: index, kind: "paragraph" as const, text,
      textHash: sha256(text), startCodePoint: index * 100, endCodePoint: index * 100 + [...text].length,
    };
  });
  const finalDecisions: ChapterAssignmentDecision[] = referents.map((referent, index) => ({
    referentHandle: handles[index]!, decision: referent.resolved ? "new" : "unresolved",
    targetHandle: null, designationKind: null, designationText: null, rationale: "Accepted.",
  }));
  const mentionBindings: ReviewedMentionBinding[] = referents.flatMap((referent, index) => referent.resolved ? [{
    referentHandle: handles[index]!, candidateId: `candidate-${index}`, entityRef: `ref:${index}`,
    text: handles[index]!, blockId: `b${index}`, evidenceQuote: `Mention ${handles[index]}`, designation: null,
  }] : []);
  const acceptedComparisons: AcceptedIdentityComparison[] = referents.map((referent, index) => {
    const subject = subjectOf(referent);
    const currentRows = referent.currentRows.filter((other) => other !== index);
    return {
      referentHandle: handles[index]!, currentMeaning: `meaning ${index}`,
      shownCompleteCurrentSourceBlockIds: [`b${index}`], inspectedCompleteCurrentSourceBlockIds: [],
      candidateBindings: [
        ...referent.rows.map((row) => ({
          candidateHandle: `c${row.prior}`, referentHandles: [],
          priorTarget: { candidateSetId: `set:${index}`, candidateHandle: `c${row.prior}` },
        })),
        ...currentRows.map((other) => ({ candidateHandle: `x${other}`, referentHandles: [`r${other}`], priorTarget: null })),
      ],
      comparisons: referent.rows.map((row) => {
        const sameEntity = entityPool[priorEntities[row.prior]!] === subject;
        // A resolved subject's same row must match its final ID and a
        // different row must not; uncertain is always consistent.
        const relationship = row.rel === 0 ? "uncertain" as const
          : !referent.resolved ? "different_objects" as const
            : sameEntity ? "same_object" as const : "different_objects" as const;
        return { candidateHandle: `c${row.prior}`, candidateMeaning: `prior ${row.prior}`, rationale: "Compared.", relationship };
      }).concat(currentRows.map((other) => ({
        candidateHandle: `x${other}`, candidateMeaning: `referent ${other}`, rationale: "Compared.", relationship: "uncertain" as const,
      }))),
    };
  });
  return {
    bookId, chapter, runId: "run-1", documentId: "doc-1", documentContentHash: sha256("doc"),
    modelVersionId: "model-1", reviewInputHash: sha256("review"),
    sourceBlocks, finalDecisions, mentionBindings,
    finalEntityIdByRef: new Map(referents.map((referent, index) => [`ref:${index}`, subjectOf(referent)])),
    acceptedComparisons,
    priorCandidateBindings: referents.flatMap((_, index) => priorEntities.map((entity, prior) => ({
      candidateSetId: `set:${index}`, candidateHandle: `c${prior}`, entityId: entityPool[entity]!, bookId,
      boundaryChapter: chapter - 1,
    }))),
    priorDuplicateSignals: signals,
  };
}

/** Mostly real prior handles; sometimes an unknown prior or a current-referent row. */
const handleFor = (chapterSpec: Spec) => fc.oneof(
  { weight: 8, arbitrary: fc.integer({ min: 0, max: chapterSpec.priorEntities.length - 1 }).map((index) => `c${index}`) },
  { weight: 1, arbitrary: fc.constant(`c${chapterSpec.priorEntities.length}`) },
  { weight: 1, arbitrary: fc.integer({ min: 0, max: chapterSpec.referents.length - 1 }).map((index) => `x${index}`) },
);

const withSignals = spec.chain((chapterSpec) => fc.tuple(
  fc.constant(chapterSpec),
  fc.array(fc.oneof(
    {
      weight: 1,
      arbitrary: fc.record({
        referentHandle: fc.oneof(
          { weight: 9, arbitrary: fc.integer({ min: 0, max: chapterSpec.referents.length - 1 }).map((index) => `r${index}`) },
          { weight: 1, arbitrary: fc.constant(`r${chapterSpec.referents.length}`) },
        ),
        priorHandles: fc.tuple(handleFor(chapterSpec), handleFor(chapterSpec)),
        rationale: fc.constant("The two priors are one entity."),
      }),
    },
    {
      // Aligned with a referent's own rows, as a window that obeys its prompt emits them.
      weight: 2,
      arbitrary: fc.tuple(fc.nat(chapterSpec.referents.length - 1), fc.nat(), fc.nat()).map(([index, left, right]) => {
        const rows = chapterSpec.referents[index]!.rows;
        const decided = rows.filter((row) => row.rel === 1);
        const open = rows.filter((row) => row.rel === 0);
        const keep = decided.length ? decided[left % decided.length]! : rows[left % rows.length]!;
        const other = open.length ? open[right % open.length]! : rows[right % rows.length]!;
        return {
          referentHandle: `r${index}`,
          priorHandles: [`c${keep.prior}`, `c${other.prior}`] as [string, string],
          rationale: "The two priors are one entity.",
        };
      }),
    },
  ), { maxLength: 8 }),
));

const pairKey = (left: string, right: string) => `${left}|${right}`;

describe("duplicate-prior signal recording", () => {
  it("records or skips every signal exactly once, with one mechanical reason", () => {
    fc.assert(fc.property(withSignals, ([chapterSpec, signals]) => {
      const output = buildReviewedIdentityContext(inputFor(chapterSpec, signals));
      expect(output.duplicates.length + output.duplicatesSkipped.length).toBe(signals.length);
      const seen = [
        ...output.duplicates.map((row) => `${row.referentHandle}:${[row.keptCandidateHandle, row.otherCandidateHandle].sort().join(",")}`),
        ...output.duplicatesSkipped.map((row) => `${row.referentHandle}:${[...row.priorHandles].sort().join(",")}`),
      ].sort();
      expect(seen).toEqual(signals.map((signal) => `${signal.referentHandle}:${[...signal.priorHandles].sort().join(",")}`).sort());
    }), { numRuns: 400 });
  });

  it("records only canonical, distinct, non-self entity pairs whose kept prior is the via referent's own entity", () => {
    fc.assert(fc.property(withSignals, ([chapterSpec, signals]) => {
      const input = inputFor(chapterSpec, signals);
      const output = buildReviewedIdentityContext(input);
      const pairs = new Set<string>();
      for (const row of output.duplicates) {
        expect(row.leftEntityId < row.rightEntityId).toBe(true);
        expect([row.leftEntityId, row.rightEntityId].sort()).toEqual([row.keptEntityId, row.otherEntityId].sort());
        expect(pairs.has(pairKey(row.leftEntityId, row.rightEntityId))).toBe(false);
        pairs.add(pairKey(row.leftEntityId, row.rightEntityId));
        expect(row.chapter).toBe(chapter);
        const index = Number(row.referentHandle.slice(1));
        expect(row.keptEntityId).toBe(input.finalEntityIdByRef.get(`ref:${index}`));
        const comparison = input.acceptedComparisons[index]!;
        const relationship = (handle: string) => comparison.comparisons.find((entry) => entry.candidateHandle === handle)?.relationship;
        expect(relationship(row.keptCandidateHandle)).toBe("same_object");
        expect(relationship(row.otherCandidateHandle)).toBe("uncertain");
      }
    }), { numRuns: 400 });
  });

  it("records the same entity pairs whatever the order the windows emitted the signals in", () => {
    fc.assert(fc.property(withSignals, fc.gen(), ([chapterSpec, signals], g) => {
      const shuffled = g(fc.shuffledSubarray, signals, { minLength: signals.length, maxLength: signals.length });
      const pairs = (list: PriorDuplicateSignal[]) => buildReviewedIdentityContext(inputFor(chapterSpec, list))
        .duplicates.map((row) => pairKey(row.leftEntityId, row.rightEntityId)).sort();
      expect(pairs(shuffled)).toEqual(pairs(signals));
    }), { numRuns: 400 });
  });

  it("never loses a recorded pair when more signals arrive", () => {
    fc.assert(fc.property(withSignals, withSignals, ([chapterSpec, signals], [, extra]) => {
      const pairs = (list: PriorDuplicateSignal[]) => new Set(buildReviewedIdentityContext(inputFor(chapterSpec, list))
        .duplicates.map((row) => pairKey(row.leftEntityId, row.rightEntityId)));
      const more = pairs([...signals, ...extra.filter((signal) =>
        Number(signal.referentHandle.slice(1)) <= chapterSpec.referents.length)]);
      for (const pair of pairs(signals)) expect(more.has(pair)).toBe(true);
    }), { numRuns: 300 });
  });
});
