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

/**
 * Exact reconstruction of the audited ch6 Beyonder component-kind request
 * (rebuild-v3-20260812-full run, HEAD 8e51e91). Reconstructed from the
 * knowledge.entity_resolution_decisions rows (referents
 * c0/c1:entity:recall:entity:beyonder), the ch6 semantic_validation
 * identityReview working decisions (r6 new / r12 existing->r6, both name),
 * and the source.source_blocks windows the projection slices (±3 adjacent
 * blocks around b25 and b40). Byte-proven: under the production prompt bytes
 * (HEAD 8e51e91) this packet's island cache key hashes exactly to the
 * production cache entry 94287a0f… (recompute the compiler fingerprint with
 * the production file URLs — it embeds absolute paths, so a relocated
 * worktree never cache-hits). That entry recorded the wrong decision this
 * case pins — SET person (published assignment 9b6e4893) for a designation
 * naming a category whose members are people. Both recall lanes honestly
 * proposed kind "other"; the new-root baseKind collapsed to unknown.
 */
function beyonderAuditedReplayCase(): ComponentKindReplayCase {
  const partitionHash = "audited-replay:ch6-beyonder";
  const members = [
    {
      referentHandle: "r6",
      sourceOrder: 6,
      evidenceCandidateId: "c0:entity:recall:entity:beyonder",
      designation: "Beyonder",
      designationKind: "name",
      candidateKind: "other",
      targetBlockId: "b25",
      designationEvidenceQuote: "Beyonder",
      sourceBlocks: [
        {
          blockId: "b22",
          order: 22,
          text: "The projection would disappear once the connection is cut, and the couple would then return… Zhou Mingrui nodded mildly and looked at the blond, chuckling. “Of course, if you make a formal request, you can return this very moment.”",
          startCodePoint: 3626,
          endCodePoint: 3857,
        },
        {
          blockId: "b23",
          order: 23,
          text: "When she did not identify any ill intention from his tone, Audrey heaved a sigh of relief. She believed that since a gentleman who was capable of such miraculous things had given his word, he would definitely abide by it stringently.",
          startCodePoint: 3859,
          endCodePoint: 4092,
        },
        {
          blockId: "b24",
          order: 24,
          text: "With her mind somewhat mollified, she surprisingly was in no hurry to request her leave. She rolled her virid eyes left and right, which sparkled with an abnormal radiance.",
          startCodePoint: 4094,
          endCodePoint: 4266,
        },
        {
          blockId: "b25",
          order: 25,
          text: "She said in an anxious, anticipative and tempted manner, “This is such a wonderful experience… Yes, I have always been hoping that something like this would happen. I mean—I like mysteries and supernatural miracles. No, my point is—what I mean is that, Sir, what can I do to become a Beyonder?”",
          startCodePoint: 4268,
          endCodePoint: 4562,
        },
        {
          blockId: "b26",
          order: 26,
          text: "She got more excited as she spoke, so much so that she was fumbling over her words. The dream that sprouted in her as a result of listening to thrilling fantasies as told by her elders finally saw the possibility of being materialized.",
          startCodePoint: 4564,
          endCodePoint: 4799,
        },
        {
          blockId: "b27",
          order: 27,
          text: "However, with just a few words, she had already forgotten all her previous fears and horrors.",
          startCodePoint: 4801,
          endCodePoint: 4894,
        },
        {
          blockId: "b28",
          order: 28,
          text: "Good question! I would also like to know the answer… Zhou Mingrui complained inwardly.",
          startCodePoint: 4896,
          endCodePoint: 4982,
        },
      ],
    },
    {
      referentHandle: "r12",
      sourceOrder: 12,
      evidenceCandidateId: "c1:entity:recall:entity:beyonder",
      designation: "Beyonder",
      designationKind: "name",
      candidateKind: "other",
      targetBlockId: "b40",
      designationEvidenceQuote: "Beyonder",
      sourceBlocks: [
        {
          blockId: "b37",
          order: 37,
          text: "It is certainly fascinating… Zhou Mingrui extended his right hand and caressed the edge of the bronze table a little while maintaining an unperturbed expression.",
          startCodePoint: 6166,
          endCodePoint: 6327,
        },
        {
          blockId: "b38",
          order: 38,
          text: "Alger inspected the surroundings, and after a few seconds of silence, he suddenly opened his mouth, and answered Audrey’s question in place of Zhou Mingrui.",
          startCodePoint: 6329,
          endCodePoint: 6485,
        },
        {
          blockId: "b39",
          order: 39,
          text: "“Are you from Loen?",
          startCodePoint: 6487,
          endCodePoint: 6506,
        },
        {
          blockId: "b40",
          order: 40,
          text: "“If you want to become a Beyonder, join the Churches of either the Evernight Goddess, the Lord of Storms, or the God of Steam and Machinery.",
          startCodePoint: 6508,
          endCodePoint: 6648,
        },
        {
          blockId: "b41",
          order: 41,
          text: "“The majority of us will not meet a Beyonder our entire lives. This has caused Churches, and even some clergymen within some of the biggest Churches, to suspect the same. While this is the case, I am certain to tell you that Beyonders still exist in courts, tribunals, and execution agencies. They are still fighting against the dangers that grow in the dark, only that their numbers are much fewer as compared to before and during the early days of the Iron Age.”",
          startCodePoint: 6650,
          endCodePoint: 7114,
        },
        {
          blockId: "b42",
          order: 42,
          text: "Zhou Mingrui listened attentively, but he tried his best to present himself as paying little attention to Alger’s words, much like how he was listening to kids telling stories.",
          startCodePoint: 7116,
          endCodePoint: 7292,
        },
        {
          blockId: "b43",
          order: 43,
          text: "Relying on Klein’s fragmented general knowledge of history, Zhou Mingrui knew clearly that the “Iron Age” referred to the current epoch, which was the Fifth Epoch that began 1349 years ago.",
          startCodePoint: 7294,
          endCodePoint: 7483,
        },
      ],
    },
  ] as const satisfies AcceptedIdentityComponentKindPacket["members"];
  return {
    key: "beyonder-term-not-person",
    description:
      "Beyonder names a class whose members are people, not an individual person.",
    partition: {
      status: "accepted",
      partitionHash,
      requiredComponents: [
        {
          partitionHash,
          componentHandle: "r6",
          kindReviewHandle: "r6",
          identityRoot: {
            source: "new",
            reference: "r6",
            preferredName: "Beyonder",
          },
          priorOrInitialKind: "unknown",
          members,
        },
      ],
    },
    expected: {
      disposition: "set",
      kind: "term",
      acceptedPrimaryEvidence: [
        {
          referentHandle: "r6",
          evidenceCandidateId: "c0:entity:recall:entity:beyonder",
          blockId: "b25",
          acceptableSemanticFragmentSets: [["become a Beyonder"]],
        },
        {
          referentHandle: "r12",
          evidenceCandidateId: "c1:entity:recall:entity:beyonder",
          blockId: "b40",
          acceptableSemanticFragmentSets: [["become a Beyonder"]],
        },
      ],
    },
  };
}

/**
 * Exact reconstruction of the audited ch9 Jotun component-kind request
 * (rebuild-v3-20260812-full run, HEAD 8e51e91). Reconstructed from the ch9
 * knowledge.entity_resolution_decisions row (c1:entity:primary:entity:jotun,
 * existing -> prior candidate:0 = entity 18a907d6, prior kind "language" kept
 * at ch6 by the island itself, cache 714eee2a…), the ch9 semantic_validation
 * identityReview working decision (r15 existing->p0, name), and the b50-b56
 * source window. Byte-proven: under the production prompt bytes (HEAD
 * 8e51e91) this packet's island cache key hashes exactly to the production
 * cache entry 5f320c20…, which recorded the wrong decision this case pins —
 * SET species (published assignment d78b4e27) from the b53 language-ancestry
 * clause ("Ancient Feysac, a branch of Jotun") plus an uncited giants
 * association, endorsing a primary-lane "species" hint whose evidence
 * establishes no category change.
 */
function jotunAuditedReplayCase(): ComponentKindReplayCase {
  const partitionHash = "audited-replay:ch9-jotun";
  // sha256("18a907d6-d777-4ece-8acc-f382d8443ed8").slice(0, 20), the
  // production prior-object review handle for the Jotun entity.
  const priorHandle = "prior-object:35836f0ac28b64a965fc";
  return {
    key: "jotun-language-retained",
    description:
      "An accepted language keeps its kind; branch-of ancestry with a species hint does not establish species.",
    partition: {
      status: "accepted",
      partitionHash,
      requiredComponents: [
        {
          partitionHash,
          componentHandle: priorHandle,
          kindReviewHandle: "r15",
          identityRoot: {
            source: "prior",
            reference: priorHandle,
            preferredName: "Jotun",
          },
          priorOrInitialKind: "language",
          members: [
            {
              referentHandle: "r15",
              sourceOrder: 15,
              evidenceCandidateId: "c1:entity:primary:entity:jotun",
              designation: "Jotun",
              designationKind: "name",
              candidateKind: "species",
              targetBlockId: "b53",
              designationEvidenceQuote: "Jotun",
              sourceBlocks: [
                {
                  blockId: "b50",
                  order: 50,
                  text: "The original Klein obviously had the habit of taking notes. He also liked to write diaries.",
                  startCodePoint: 7085,
                  endCodePoint: 7176,
                },
                {
                  blockId: "b51",
                  order: 51,
                  text: "Klein was fully aware that the cabinet that supported the desk on the right stored a whole stack of completed notebooks.",
                  startCodePoint: 7178,
                  endCodePoint: 7298,
                },
                {
                  blockId: "b52",
                  order: 52,
                  text: "The book he had began on the 10th of May. Matters regarding his school, and mentor, as well as content pertaining to knowledge were at the beginning.",
                  startCodePoint: 7300,
                  endCodePoint: 7449,
                },
                {
                  blockId: "b53",
                  order: 53,
                  text: "“12th May. Mr. Azik mentioned that the common language used by the Balam Empire in the Southern Continent also developed from Ancient Feysac, a branch of Jotun. Why is this so? Does this mean that every sentient living being once spoke the same language? No, there has to be a mistake. According to ‘The Revelation of Evernight’ and ‘The Book of Storms’, giants were not the only hegemons of the world in primordial times. There were also elves, mutants, and dragons. Anyways, these are just myths and fantasies.”",
                  startCodePoint: 7451,
                  endCodePoint: 7964,
                },
                {
                  blockId: "b54",
                  order: 54,
                  text: "“16th May. Senior Associate Professor Cohen and Mr. Azik discussed the inevitability of the Age of Steam. Mr. Azik opined that it was just a coincidence because if it wasn’t for Emperor Roselle, the Northern Continent would still be wielding swords like the Southern Continent. Mentor argued that Mr. Azik had placed too much emphasis on the contribution of an individual. He believes that with progress, even if there wasn’t an Emperor Roselle, there would be an Emperor Robert. Therefore, the Age of Steam might come late, but eventually come nevertheless. I found little meaning in their discussion. I prefer discovering new things and unraveling the hidden past. Perhaps I am more suited to study archeology than history.”",
                  startCodePoint: 7966,
                  endCodePoint: 8692,
                },
                {
                  blockId: "b55",
                  order: 55,
                  text: "“29th May. Welch found me and told me that he had acquired a notebook from the Fourth Epoch. Oh my Goddess! A notebook from the Fourth Epoch! He didn’t want to ask the archeology department’s students for help so he came to Naya and me to help him decode the contents. How can I refuse? Of course, I can only do it after my graduation defense. I can’t afford diverting my attention at this stage.”",
                  startCodePoint: 8694,
                  endCodePoint: 9091,
                },
                {
                  blockId: "b56",
                  order: 56,
                  text: "This caught Klein’s attention. Compared to the notes about history and viewpoint disagreements, the appearance of a notebook from the Fourth Epoch might have led to Klein’s suicide.",
                  startCodePoint: 9093,
                  endCodePoint: 9274,
                },
              ],
            },
          ],
        },
      ],
    },
    expected: { disposition: "keep", kind: "language" },
  };
}

export function componentKindReplayCases() {
  return [
    componentKindProductionReplayCase(),
    ...replaySpecs.map(replayCase),
    beyonderAuditedReplayCase(),
    jotunAuditedReplayCase(),
  ];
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
