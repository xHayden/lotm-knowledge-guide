import type { EntityKind } from "@lotm/db";
import {
  acceptedComponentKindReviewPartitionSchema,
  type AcceptedComponentKindReviewPartition,
  type AcceptedIdentityComponentKindPacket,
} from "./component-kind-review";
import { assertAcceptedComponentKindBoundary } from "./component-kind-review-boundary";
import { componentKindProductionReplayCase } from "./component-kind-production-replay-fixture";
import { locateExactEvidenceSpan } from "./evidence";

type EstablishedEntityKind = Exclude<EntityKind, "unknown">;

interface ReplayMemberSpec {
  designation: string;
  designationKind?: "name" | "title";
  designationEvidenceQuote?: string;
  candidateKind: EntityKind;
  text: string;
  acceptableSemanticFragmentSets?: readonly (readonly string[])[];
}

export interface ComponentKindReplayEvidence {
  referentHandle: string;
  evidenceCandidateId: string;
  blockId: string;
  acceptableSemanticFragmentSets: readonly (readonly string[])[];
}

export interface ComponentKindReplayCase {
  key: string;
  description: string;
  partition: AcceptedComponentKindReviewPartition;
  expected:
    | { disposition: "keep"; kind: EntityKind }
    | {
        disposition: "set";
        kind: EstablishedEntityKind;
        acceptedPrimaryEvidence: readonly ComponentKindReplayEvidence[];
      };
}

interface ReplayCaseSpec {
  key: string;
  description: string;
  preferredName: string;
  priorOrInitialKind?: EntityKind;
  reviewMemberIndex?: number;
  members: readonly ReplayMemberSpec[];
  expected:
    | { disposition: "keep"; kind: EntityKind }
    | {
        disposition: "set";
        kind: EstablishedEntityKind;
        evidenceMemberIndex: number;
        additionalEvidenceMemberIndices?: readonly number[];
      };
}

function replayCase(spec: ReplayCaseSpec): ComponentKindReplayCase {
  const partitionHash = `component-kind-replay:${spec.key}`;
  const componentHandle = `component:${spec.key}`;
  const members = spec.members.map((member, index) => {
    const referentHandle = `referent:${spec.key}:${index}`;
    const blockId = `block:${spec.key}:${index}`;
    const startCodePoint = index * 1_000;
    return {
      referentHandle,
      sourceOrder: index,
      evidenceCandidateId: `candidate:${spec.key}:${index}`,
      designation: member.designation,
      designationKind: member.designationKind ?? "name",
      candidateKind: member.candidateKind,
      targetBlockId: blockId,
      designationEvidenceQuote:
        member.designationEvidenceQuote ?? member.designation,
      sourceBlocks: [
        {
          blockId,
          order: index,
          text: member.text,
          startCodePoint,
          endCodePoint: startCodePoint + [...member.text].length,
        },
      ],
    } satisfies AcceptedIdentityComponentKindPacket["members"][number];
  });
  const reviewMemberIndex =
    spec.reviewMemberIndex ??
    (spec.expected.disposition === "set"
      ? spec.expected.evidenceMemberIndex
      : 0);
  const component = {
    partitionHash,
    componentHandle,
    kindReviewHandle: members[reviewMemberIndex]!.referentHandle,
    identityRoot: {
      source: "new" as const,
      reference: `new:${spec.key}`,
      preferredName: spec.preferredName,
    },
    priorOrInitialKind: spec.priorOrInitialKind ?? "unknown",
    members,
  } satisfies AcceptedIdentityComponentKindPacket;
  const expected =
    spec.expected.disposition === "keep"
      ? spec.expected
      : {
          disposition: "set" as const,
          kind: spec.expected.kind,
          acceptedPrimaryEvidence: [
            spec.expected.evidenceMemberIndex,
            ...(spec.expected.additionalEvidenceMemberIndices ?? []),
          ].map((memberIndex) => ({
            referentHandle: members[memberIndex]!.referentHandle,
            evidenceCandidateId: members[memberIndex]!.evidenceCandidateId,
            blockId: members[memberIndex]!.targetBlockId,
            acceptableSemanticFragmentSets:
              spec.members[memberIndex]!.acceptableSemanticFragmentSets ?? [],
          })),
        };
  return {
    key: spec.key,
    description: spec.description,
    partition: {
      status: "accepted",
      partitionHash,
      requiredComponents: [component],
    },
    expected,
  };
}

// These compact source excerpts retain exact available book text. They are
// semantic controls over the current production seam, not reconstructed
// production-request replays. The bare-name negative control is synthetic.
const replaySpecs: readonly ReplayCaseSpec[] = [
  {
    key: "hound-pub-place",
    description: "Hound Pub is a venue, not an unresolved bare name.",
    preferredName: "Hound Pub",
    members: [
      {
        designation: "Hound Pub",
        candidateKind: "unknown",
        text: "Go to the ‘Hound Pub’ at Besik Street and find their boss, Wright.",
        acceptableSemanticFragmentSets: [["Hound Pub"]],
      },
    ],
    expected: { disposition: "set", kind: "place", evidenceMemberIndex: 0 },
  },
  {
    key: "forsaken-land-place",
    description: "Forsaken Land of God is a territory.",
    preferredName: "Forsaken Land of God",
    members: [
      {
        designation: "Forsaken Land of God",
        candidateKind: "unknown",
        text: "I have lost communications with the ship seeking the Forsaken Land of God.",
        acceptableSemanticFragmentSets: [["Forsaken Land of God"]],
      },
    ],
    expected: { disposition: "set", kind: "place", evidenceMemberIndex: 0 },
  },
  {
    key: "seer-formula-recipe",
    description: "Seer formula denotes the recipe, not the potion it prepares.",
    preferredName: "Seer formula",
    members: [
      {
        designation: "Seer formula",
        designationEvidenceQuote: "Seer potion formula",
        candidateKind: "potion",
        text: "I will get Old Neil to retrieve the Seer potion formula and the corresponding materials from inside Chanis Gate.",
        acceptableSemanticFragmentSets: [["Seer potion formula"]],
      },
    ],
    expected: { disposition: "set", kind: "recipe", evidenceMemberIndex: 0 },
  },
  {
    key: "sailor-sequence",
    description: "Sailor names the Sequence despite potion-shaped wording.",
    preferredName: "Sailor",
    members: [
      {
        designation: "Sailor",
        candidateKind: "potion",
        text: "I have a Sequence 9 Potion named ‘Sailor.’",
        acceptableSemanticFragmentSets: [
          ["Sequence 9 Potion named ‘Sailor"],
        ],
      },
    ],
    expected: { disposition: "set", kind: "sequence", evidenceMemberIndex: 0 },
  },
  {
    key: "apprentice-sequence",
    description: "Apprentice is the name of a Sequence rank.",
    preferredName: "Apprentice",
    members: [
      {
        designation: "Apprentice",
        candidateKind: "unknown",
        text: "Sequence 9: Apprentice.",
        acceptableSemanticFragmentSets: [["Sequence 9: Apprentice"]],
      },
    ],
    expected: { disposition: "set", kind: "sequence", evidenceMemberIndex: 0 },
  },
  {
    key: "sleepless-sequence",
    description: "Sleepless is the Church's named Sequence 9.",
    preferredName: "Sleepless",
    members: [
      {
        designation: "Sleepless",
        designationEvidenceQuote: "Sequence 9, Sleepless",
        candidateKind: "unknown",
        text: "“The starting Sequence of our Church’s complete Sequence is Sleepless: Sequence 9, Sleepless!”",
        acceptableSemanticFragmentSets: [["Sequence 9, Sleepless"]],
      },
    ],
    expected: { disposition: "set", kind: "sequence", evidenceMemberIndex: 0 },
  },
  {
    key: "marauder-sequence",
    description: "Marauder is the name of Sequence 9.",
    preferredName: "Marauder",
    members: [
      {
        designation: "Marauder",
        candidateKind: "unknown",
        text: "Sequence 9: Marauder.",
        acceptableSemanticFragmentSets: [["Sequence 9: Marauder"]],
      },
    ],
    expected: { disposition: "set", kind: "sequence", evidenceMemberIndex: 0 },
  },
  {
    key: "daly-person",
    description: "Daly denotes an individual character.",
    preferredName: "Daly",
    members: [
      {
        designation: "Daly",
        candidateKind: "unknown",
        text: "The medium, Daly, shifted her gaze onto Klein immediately.",
        acceptableSemanticFragmentSets: [
          ["The medium, Daly"],
          ["Daly, shifted her gaze"],
        ],
      },
    ],
    expected: { disposition: "set", kind: "person", evidenceMemberIndex: 0 },
  },
  {
    key: "khoy-university-organization",
    description: "Khoy University denotes an institution, not its grounds.",
    preferredName: "Khoy University",
    priorOrInitialKind: "place",
    members: [
      {
        designation: "Khoy University",
        candidateKind: "place",
        text: "With Klein requiring a scholarship to finance his university studies, he, Welch, and the others had joined Khoy University’s rowing club and were pretty good at it.",
        acceptableSemanticFragmentSets: [
          ["joined Khoy University’s rowing club"],
        ],
      },
    ],
    expected: {
      disposition: "set",
      kind: "organization",
      evidenceMemberIndex: 0,
    },
  },
  {
    key: "lady-of-crimson-deity",
    description: "Lady of Crimson denotes a worshiped goddess.",
    preferredName: "Lady of Crimson",
    members: [
      {
        designation: "Lady of Crimson",
        candidateKind: "person",
        text: "The Evernight Goddess stands higher than the cosmos and more eternal than eternity. She is also the Lady of Crimson, the Mother of Concealment, the Empress of Misfortune and Horror, Mistress of Repose and Silence.",
        acceptableSemanticFragmentSets: [
          ["Evernight Goddess", "She is also the Lady of Crimson"],
        ],
      },
    ],
    expected: { disposition: "set", kind: "deity", evidenceMemberIndex: 0 },
  },
  {
    key: "fool-klein-person",
    description: "The accepted Fool and Klein component denotes one person.",
    preferredName: "Klein Moretti",
    reviewMemberIndex: 0,
    members: [
      {
        designation: "The Fool",
        designationKind: "title",
        candidateKind: "identity",
        text: "The Fool—Klein—couldn’t help but sigh before chuckling.",
        acceptableSemanticFragmentSets: [["The Fool—Klein"]],
      },
      {
        designation: "Klein Moretti",
        candidateKind: "person",
        text: "Klein Moretti, a citizen of the Northern Continent’s Loen Kingdom, Awwa County, City of Tingen.",
        acceptableSemanticFragmentSets: [["Klein Moretti, a citizen"]],
      },
    ],
    expected: {
      disposition: "set",
      kind: "person",
      evidenceMemberIndex: 0,
      additionalEvidenceMemberIndices: [1],
    },
  },
  {
    key: "hanged-man-alger-person",
    description: "The accepted Hanged Man and Alger component denotes one person.",
    preferredName: "Alger Wilson",
    reviewMemberIndex: 0,
    members: [
      {
        designation: "The Hanged Man",
        designationKind: "title",
        candidateKind: "identity",
        text: "The Hanged Man, Alger, was obviously dumbfounded as well. He took a while to reply.",
        acceptableSemanticFragmentSets: [["The Hanged Man, Alger"]],
      },
      {
        designation: "Alger Wilson",
        candidateKind: "person",
        text: "Just as Klein was considering how to get closer to that man, The Hanged Man, Alger Wilson shook his head and said, “Miss Justice, firstly, I don’t have a clue. Secondly, I don’t think there’s any rush in seeking out the Psychology Alchemists. What you should focus on now is completely digesting the Spectator potion.”",
        acceptableSemanticFragmentSets: [["The Hanged Man, Alger Wilson"]],
      },
    ],
    expected: {
      disposition: "set",
      kind: "person",
      evidenceMemberIndex: 0,
      additionalEvidenceMemberIndices: [1],
    },
  },
  {
    key: "hound-pub-retains-place",
    description:
      "An accepted place stays a place despite a conflicting person hint.",
    preferredName: "Hound Pub",
    priorOrInitialKind: "place",
    members: [
      {
        designation: "Hound Pub",
        candidateKind: "person",
        text: "Go to the ‘Hound Pub’ at Besik Street and find their boss, Wright.",
      },
    ],
    expected: { disposition: "keep", kind: "place" },
  },
  {
    key: "bare-anchor-retains-other",
    description:
      "An accepted generic other kind is retained when a bare mention adds no basis for change.",
    preferredName: "Anchor",
    priorOrInitialKind: "other",
    members: [
      {
        designation: "Anchor",
        candidateKind: "person",
        text: "The old journal mentioned Anchor.",
      },
    ],
    expected: { disposition: "keep", kind: "other" },
  },
  {
    key: "bare-anchor-unknown",
    description: "A bare ambiguous designation does not inherit its candidate hint.",
    preferredName: "Anchor",
    members: [
      {
        designation: "Anchor",
        candidateKind: "person",
        text: "The old journal mentioned Anchor.",
      },
    ],
    expected: { disposition: "keep", kind: "unknown" },
  },
] as const;

export function componentKindReplayCases() {
  return [componentKindProductionReplayCase(), ...replaySpecs.map(replayCase)];
}

export function assertComponentKindReplayCase(replay: ComponentKindReplayCase) {
  const partition = acceptedComponentKindReviewPartitionSchema.parse(
    replay.partition,
  );
  assertAcceptedComponentKindBoundary(partition);
  if (partition.requiredComponents.length !== 1) {
    throw new Error(`KIND_REPLAY_COMPONENT_COUNT:${replay.key}`);
  }
  const component = partition.requiredComponents[0]!;
  if (component.partitionHash !== partition.partitionHash) {
    throw new Error(`KIND_REPLAY_BOUNDARY_INVALID:${replay.key}`);
  }
  if (replay.expected.disposition === "keep") {
    if (replay.expected.kind !== component.priorOrInitialKind) {
      throw new Error(`KIND_REPLAY_KEEP_BOUNDARY_INVALID:${replay.key}`);
    }
    return;
  }
  if (replay.expected.kind === component.priorOrInitialKind) {
    throw new Error(`KIND_REPLAY_SET_BOUNDARY_INVALID:${replay.key}`);
  }
  const componentSourceTexts = component.members.flatMap((member) =>
    member.sourceBlocks.map((block) => block.text),
  );
  for (const evidence of replay.expected.acceptedPrimaryEvidence) {
    const member = component.members.find(
      (candidate) => candidate.referentHandle === evidence.referentHandle,
    );
    const block = member?.sourceBlocks.find(
      (candidate) => candidate.blockId === evidence.blockId,
    );
    if (
      !member ||
      member.evidenceCandidateId !== evidence.evidenceCandidateId ||
      !block ||
      evidence.acceptableSemanticFragmentSets.length === 0 ||
      !evidence.acceptableSemanticFragmentSets.every(
        (fragments) =>
          fragments.length > 0 &&
          fragments.every((fragment) =>
            componentSourceTexts.some((text) => text.includes(fragment)),
          ),
      )
    ) {
      throw new Error(`KIND_REPLAY_EVIDENCE_ORACLE_INVALID:${replay.key}`);
    }
    if (!locateExactEvidenceSpan(block, member.designationEvidenceQuote)) {
      throw new Error(`KIND_REPLAY_DESIGNATION_EVIDENCE_INVALID:${replay.key}`);
    }
  }
}

export function assertComponentKindReplayCaseSet(
  cases: readonly ComponentKindReplayCase[],
) {
  const keys = new Set<string>();
  for (const replay of cases) {
    if (keys.has(replay.key)) {
      throw new Error(`KIND_REPLAY_DUPLICATE_KEY:${replay.key}`);
    }
    keys.add(replay.key);
    assertComponentKindReplayCase(replay);
  }
}
