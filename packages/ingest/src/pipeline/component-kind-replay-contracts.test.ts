import { describe, expect, it } from "vitest";
import {
  acceptedIdentityComponentKindFingerprint,
  type ComponentKindReviewResult,
} from "./component-kind-review";
import {
  assertComponentKindReplayCaseSet,
  componentKindReplayCases,
  type ComponentKindReplayCase,
  type ComponentKindReplayEvidence,
} from "./component-kind-replay-cases";
import { scoreComponentKindReplay } from "./component-kind-replay-contracts";

function passingResult(
  replay: ComponentKindReplayCase,
  evidenceOverride?: ComponentKindReplayEvidence,
): ComponentKindReviewResult {
  const component = replay.partition.requiredComponents[0]!;
  const common = {
    partitionHash: replay.partition.partitionHash,
    componentFingerprint: acceptedIdentityComponentKindFingerprint(component),
    componentHandle: component.componentHandle,
    kindReviewHandle: component.kindReviewHandle,
    sourceOrder: 0,
    rationale: "The exact source establishes the replay oracle.",
    cacheHit: false,
  };
  if (replay.expected.disposition === "keep") {
    return {
      partitionHash: replay.partition.partitionHash,
      decisionSetHash: "deterministic-test-hash",
      decisions: [
        {
          ...common,
          disposition: "keep",
          kind: replay.expected.kind,
          evidenceReferentHandle: null,
          evidenceCandidateId: null,
          evidenceBlockId: null,
          evidenceQuote: null,
          supportingEvidence: [],
        },
      ],
    };
  }
  const evidence =
    evidenceOverride ?? replay.expected.acceptedPrimaryEvidence[0]!;
  const member = component.members.find(
    (candidate) => candidate.referentHandle === evidence.referentHandle,
  )!;
  const block = member.sourceBlocks.find(
    (candidate) => candidate.blockId === evidence.blockId,
  )!;
  const decision = {
    ...common,
    disposition: "set" as const,
    kind: replay.expected.kind,
    evidenceReferentHandle: evidence.referentHandle,
    evidenceCandidateId: evidence.evidenceCandidateId,
    evidenceBlockId: evidence.blockId,
    evidenceQuote: block.text,
    supportingEvidence: [],
  };
  return {
    partitionHash: replay.partition.partitionHash,
    decisionSetHash: "deterministic-test-hash",
    decisions: [decision],
  };
}

describe("component kind semantic replay contracts", () => {
  it("maintains the compact changed-and-retained semantic case set", () => {
    const cases = componentKindReplayCases();
    expect(() => assertComponentKindReplayCaseSet(cases)).not.toThrow();
    expect(cases.map((replay) => replay.key)).toEqual([
      "production-ch1-mechanical-device-item",
      "hound-pub-place",
      "forsaken-land-place",
      "seer-formula-recipe",
      "sailor-sequence",
      "apprentice-sequence",
      "sleepless-sequence",
      "marauder-sequence",
      "daly-person",
      "khoy-university-organization",
      "lady-of-crimson-deity",
      "fool-klein-person",
      "hanged-man-alger-person",
      "hound-pub-retains-place",
      "bare-anchor-retains-other",
      "bare-anchor-unknown",
      "beyonder-term-not-person",
      "jotun-language-retained",
    ]);
    expect(
      cases.every(
        (replay) => {
          const prior =
            replay.partition.requiredComponents[0]?.priorOrInitialKind;
          return replay.expected.disposition === "keep"
            ? prior === replay.expected.kind
            : prior !== replay.expected.kind;
        },
      ),
    ).toBe(true);
    expect(
      cases.find((replay) => replay.key === "khoy-university-organization")
        ?.partition.requiredComponents[0]?.priorOrInitialKind,
    ).toBe("place");
    expect(
      cases.find((replay) => replay.key === "bare-anchor-unknown")?.partition
        .requiredComponents[0]?.members[0]?.candidateKind,
    ).toBe("person");
  });

  it("accepts only the exact normalized decision and evidence receipt", () => {
    for (const replay of componentKindReplayCases()) {
      expect(scoreComponentKindReplay(replay, passingResult(replay))).toEqual(
        [],
      );
    }
  });

  it("accepts shorter exact primary evidence and permitted supporting receipts", () => {
    const replay = componentKindReplayCases().find(
      (candidate) => candidate.key === "hound-pub-place",
    )!;
    const passing = passingResult(replay);
    const decision = passing.decisions[0]!;
    const shorter = {
      ...passing,
      decisions: [
        {
          ...decision,
          evidenceQuote: "Go to the ‘Hound Pub’ at Besik Street",
          supportingEvidence: [
            {
              referentHandle: decision.evidenceReferentHandle!,
              evidenceCandidateId: decision.evidenceCandidateId!,
              blockId: decision.evidenceBlockId!,
              exactQuote: "their boss, Wright",
            },
          ],
        },
      ],
    } satisfies ComponentKindReviewResult;
    expect(scoreComponentKindReplay(replay, shorter)).toEqual([]);
  });

  it("rejects an irrelevant exact substring inside an accepted source block", () => {
    const replay = componentKindReplayCases().find(
      (candidate) => candidate.key === "hound-pub-place",
    )!;
    const passing = passingResult(replay);
    const decision = passing.decisions[0]!;
    const irrelevant = {
      ...passing,
      decisions: [{ ...decision, evidenceQuote: "G" }],
    } satisfies ComponentKindReviewResult;

    expect(
      scoreComponentKindReplay(replay, irrelevant).some((issue) =>
        issue.startsWith(
          "evidence set is not semantically sufficient within an accepted source scope:",
        ),
      ),
    ).toBe(true);
  });

  it("accepts class evidence split across primary and supporting spans", () => {
    const replay = componentKindReplayCases().find(
      (candidate) => candidate.key === "lady-of-crimson-deity",
    )!;
    const passing = passingResult(replay);
    const decision = passing.decisions[0]!;
    const split = {
      ...passing,
      decisions: [
        {
          ...decision,
          evidenceQuote: "She is also the Lady of Crimson",
          supportingEvidence: [
            {
              referentHandle: decision.evidenceReferentHandle!,
              evidenceCandidateId: decision.evidenceCandidateId!,
              blockId: decision.evidenceBlockId!,
              exactQuote: "The Evernight Goddess",
            },
          ],
        },
      ],
    } satisfies ComponentKindReviewResult;

    expect(scoreComponentKindReplay(replay, split)).toEqual([]);
  });

  it("rejects designation-only evidence that does not establish the kind", () => {
    const replay = componentKindReplayCases().find(
      (candidate) => candidate.key === "lady-of-crimson-deity",
    )!;
    const passing = passingResult(replay);
    const designationOnly = {
      ...passing,
      decisions: [
        {
          ...passing.decisions[0]!,
          evidenceQuote: "She is also the Lady of Crimson",
          supportingEvidence: [],
        },
      ],
    } satisfies ComponentKindReviewResult;

    expect(scoreComponentKindReplay(replay, designationOnly)).not.toEqual([]);
  });

  it.each(["fool-klein-person", "hanged-man-alger-person"])(
    "accepts person evidence from either member of %s",
    (key) => {
      const replay = componentKindReplayCases().find(
        (candidate) => candidate.key === key,
      )!;
      if (replay.expected.disposition !== "set") {
        throw new Error(`TEST_REPLAY_SET_EXPECTED:${key}`);
      }
      expect(replay.expected.acceptedPrimaryEvidence).toHaveLength(2);
      for (const evidence of replay.expected.acceptedPrimaryEvidence) {
        expect(
          scoreComponentKindReplay(
            replay,
            passingResult(replay, evidence),
          ),
        ).toEqual([]);
      }
    },
  );

  it.each(["fool-klein-person", "hanged-man-alger-person"])(
    "still rejects foreign or non-exact alternate-member evidence for %s",
    (key) => {
      const replay = componentKindReplayCases().find(
        (candidate) => candidate.key === key,
      )!;
      if (replay.expected.disposition !== "set") {
        throw new Error(`TEST_REPLAY_SET_EXPECTED:${key}`);
      }
      const alternate = replay.expected.acceptedPrimaryEvidence[1]!;
      const passing = passingResult(replay, alternate);
      const decision = passing.decisions[0]!;
      const mutations: ComponentKindReviewResult[] = [
        {
          ...passing,
          decisions: [
            { ...decision, evidenceReferentHandle: "referent:foreign" },
          ],
        },
        {
          ...passing,
          decisions: [
            { ...decision, evidenceCandidateId: "candidate:foreign" },
          ],
        },
        {
          ...passing,
          decisions: [{ ...decision, evidenceBlockId: "block:foreign" }],
        },
        {
          ...passing,
          decisions: [
            {
              ...decision,
              evidenceQuote: "This paraphrase is absent from the source.",
            },
          ],
        },
      ];
      for (const mutated of mutations) {
        expect(scoreComponentKindReplay(replay, mutated)).not.toEqual([]);
      }
    },
  );

  it("rejects wrong kind, stale cache, extra decisions, and invalid primary scope", () => {
    const replay = componentKindReplayCases().find(
      (candidate) => candidate.key === "hound-pub-place",
    )!;
    const passing = passingResult(replay);
    const decision = passing.decisions[0]!;
    const mutations: ComponentKindReviewResult[] = [
      {
        ...passing,
        decisions: [{ ...decision, kind: "person" }],
      },
      {
        ...passing,
        decisions: [{ ...decision, cacheHit: true }],
      },
      {
        ...passing,
        decisions: [decision, decision],
      },
      {
        ...passing,
        decisions: [{ ...decision, evidenceBlockId: "wrong-block" }],
      },
      {
        ...passing,
        decisions: [
          { ...decision, evidenceQuote: "Hound Pub on Besik Street" },
        ],
      },
      {
        ...passing,
        partitionHash: "stale-partition",
      },
    ];
    for (const mutated of mutations) {
      expect(scoreComponentKindReplay(replay, mutated)).not.toEqual([]);
    }
  });

  it("rejects evidence on the ambiguous keep control", () => {
    const replay = componentKindReplayCases().find(
      (candidate) => candidate.key === "bare-anchor-unknown",
    )!;
    const passing = passingResult(replay);
    const mutated = {
      ...passing,
      decisions: [
        {
          ...passing.decisions[0]!,
          evidenceReferentHandle: "referent:bare-anchor-unknown:0",
        },
      ],
    } satisfies ComponentKindReviewResult;
    expect(scoreComponentKindReplay(replay, mutated)).toContain(
      "keep returned evidence",
    );
  });
});
