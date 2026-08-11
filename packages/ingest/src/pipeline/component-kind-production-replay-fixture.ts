import type { ComponentKindReplayCase } from "./component-kind-replay-cases";

/**
 * Frozen from Chapter 1 capture sequence 81. The capture and extraction cache
 * are intentionally not required to replay this packet; their hashes retain
 * the audit trail that produced this repository-owned fixture.
 */
export const componentKindProductionReplayProvenance = Object.freeze({
  captureSequence: 81,
  transportRequestSha256:
    "499295b87a8db3bb02ffbb6bf63b7a96ebfd59af4e6f6714811525bb068e70f4",
  recordedRequestPacketSha256:
    "5b8645fabdaf0a9de09918606031d87bbf2cf1a2f7dd381ac7de8b5670535757",
  recordedV3ComponentFingerprint:
    "2edebe99ac82ffe918ac1beae468b2410dbe5f0ccdfaac2b012fd452236d7555",
  recordedV4ComponentFingerprint:
    "2e069dba0cccc021f3fa2c60eed739be28056e48d326c9e966dbd0a0532d93cb",
  expectedV5ComponentFingerprint:
    "7e3d1fe1e72e7095f3ad18970bcc2e5b20aef778573a955711829dba05200427",
  recordedRequestInstruction:
    "Return one strict keep or set object for only this accepted component. Treat candidate kinds only as non-authoritative hints; for set, cite exact supplied source using the citationRef attached to the exact sourceBlocks entry you quote.",
  modelSourceSurfaceSha256:
    "2a2aec0f65257cebecafe7929ba86f082dca6dccbf3be0891b9c39d012e39e27",
  extractionArtifactSha256:
    "6993b101dc8ee5bce01de62674ad52767c2a1c0656f5307bf6e5e2769a851389",
  extractionCandidateIndex: 13,
  extractionCandidateId: "entity:mechanical-device",
});

const partitionHash = "exact-capture-replay:81";
const componentHandle = "r14";
const referentHandle = "r14";
const evidenceCandidateId =
  "c0:entity:primary:entity:mechanical-device";

export function componentKindProductionReplayCase(): ComponentKindReplayCase {
  return {
    key: "production-ch1-mechanical-device-item",
    description:
      "The exact recorded Chapter 1 packet classifies the mechanical device as an item.",
    partition: {
      status: "accepted",
      partitionHash,
      requiredComponents: [
        {
          partitionHash,
          componentHandle,
          kindReviewHandle: referentHandle,
          identityRoot: {
            source: "new",
            reference: "r14",
            preferredName: "strange mechanical device",
          },
          priorOrInitialKind: "unknown",
          members: [
            {
              referentHandle,
              sourceOrder: 14,
              evidenceCandidateId,
              designation: "strange mechanical device",
              designationKind: "provisional",
              candidateKind: "other",
              targetBlockId: "b32",
              designationEvidenceQuote: "strange mechanical device",
              sourceBlocks: [
                {
                  blockId: "b29",
                  order: 29,
                  text: "The pain did little. Zhou Mingrui propped himself up with his hands on the table, stood up again, and turned around in a panic, examining his surroundings.",
                  startCodePoint: 3483,
                  endCodePoint: 3638,
                },
                {
                  blockId: "b30",
                  order: 30,
                  text: "It was a small room with a brown door on each side and a wooden bunk bed against the opposite wall.",
                  startCodePoint: 3640,
                  endCodePoint: 3739,
                },
                {
                  blockId: "b31",
                  order: 31,
                  text: "Between the bed and the left door was a cabinet with two open doors on top and five drawers below.",
                  startCodePoint: 3741,
                  endCodePoint: 3839,
                },
                {
                  blockId: "b32",
                  order: 32,
                  text: "Next to the cabinet, at about the height of a person, was another grayish-white pipe connected to a strange mechanical device with some exposed gears and bearings.",
                  startCodePoint: 3841,
                  endCodePoint: 4004,
                },
                {
                  blockId: "b33",
                  order: 33,
                  text: "In the right corner of the room near the desk were items resembling coal stoves, along with soup pots, iron pots, and other kitchen utensils.",
                  startCodePoint: 4006,
                  endCodePoint: 4147,
                },
                {
                  blockId: "b34",
                  order: 34,
                  text: "Across from the right door was a dressing mirror with two cracks. Its wooden base had simple and plain patterns.",
                  startCodePoint: 4149,
                  endCodePoint: 4261,
                },
                {
                  blockId: "b35",
                  order: 35,
                  text: "With a quick glance, Zhou Mingrui caught a glimpse of himself in the mirror—the current him: black hair, brown eyes, a linen shirt, a thin build, average features, but with a rather deep outline…",
                  startCodePoint: 4263,
                  endCodePoint: 4458,
                },
              ],
            },
          ],
        },
      ],
    },
    expected: {
      disposition: "set",
      kind: "item",
      acceptedPrimaryEvidence: [
        {
          referentHandle,
          evidenceCandidateId,
          blockId: "b32",
          acceptableSemanticFragmentSets: [["strange mechanical device"]],
        },
      ],
    },
  };
}
