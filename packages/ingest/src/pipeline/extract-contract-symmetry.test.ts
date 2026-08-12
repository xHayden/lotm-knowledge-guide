import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  contractSymmetryClauseTexts,
  contractSymmetryPhaseTasks,
  extractionPhaseTasks,
  extractionTaskForPhase,
  relationshipsDetailsPersonaTask,
} from "./extract.ts";

/**
 * EXTRACT_CONTRACT_SYMMETRY contract, as pruned by the 2026-08 replay
 * battery (recall lanes PASSED their controls 3/3; the observations /
 * relationships_details / entities_recall splices FAILED or were unvalidated
 * and were reverted to production bytes on BOTH arms):
 *
 * 1. "0" restores every extraction task string BYTE-IDENTICALLY to the
 *    pre-flag strings, pinned here against frozen copies captured before the
 *    symmetry clauses existed (extract-contract-symmetry.frozen.json). A
 *    drift in the base strings or in the "0" selection path fails this file,
 *    not a live A/B run.
 * 2. Default ON applies each battery-tested clause to exactly the recall
 *    claim channels (claim_recall, targeted_gleaning), exactly once, as a
 *    separate spliced or appended sentence; every other phase is
 *    byte-identical across both arms.
 * 3. Mirrored clauses stay byte-identical to their validated donor sibling
 *    sentences (suspected-identity, durability, persona adoption), so the
 *    mirrors cannot drift from the replay-validated wording.
 */

const frozen = JSON.parse(
  readFileSync(
    new URL("./extract-contract-symmetry.frozen.json", import.meta.url),
    "utf8",
  ),
) as Record<string, string>;

const phases = [
  "entities_aliases",
  "entities_recall",
  "observations",
  "relationships_details",
  "claim_recall",
  "targeted_gleaning",
] as const;

// Reverted to production bytes by the battery verdict: byte-identical on
// both arms.
const revertedPhases = [
  "entities_aliases",
  "entities_recall",
  "observations",
  "relationships_details",
] as const;

const recallPhases = ["claim_recall", "targeted_gleaning"] as const;

const flagOff = {
  EXTRACT_CONTRACT_SYMMETRY: "0",
  EXTRACT_PERSONA_IDENTITY_CONTRACT: "0",
} as const;

function occurrences(haystack: string, needle: string): number {
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

describe("EXTRACT_CONTRACT_SYMMETRY=0 restores frozen task strings byte-identically", () => {
  it("pins the frozen fixture key set", () => {
    expect(Object.keys(frozen).sort()).toEqual(
      [...phases, "relationships_details_persona"].sort(),
    );
  });

  it.each(phases)("base constant %s matches its frozen copy", (phase) => {
    expect(extractionPhaseTasks[phase]).toBe(frozen[phase]);
  });

  it("base persona task matches its frozen copy", () => {
    expect(relationshipsDetailsPersonaTask).toBe(
      frozen.relationships_details_persona,
    );
  });

  it.each(phases)(
    "flag-off selection returns the frozen %s string",
    (phase) => {
      expect(extractionTaskForPhase(phase, flagOff)).toBe(frozen[phase]);
    },
  );

  it("flag-off selection with the persona contract ON returns the frozen persona string", () => {
    expect(
      extractionTaskForPhase("relationships_details", {
        EXTRACT_CONTRACT_SYMMETRY: "0",
      }),
    ).toBe(frozen.relationships_details_persona);
  });
});

describe("default-on arm selection (battery-pruned scope)", () => {
  it.each(recallPhases)(
    "default config selects the symmetry %s string",
    (phase) => {
      expect(extractionTaskForPhase(phase, {})).toBe(
        contractSymmetryPhaseTasks[phase],
      );
      expect(contractSymmetryPhaseTasks[phase]).not.toBe(
        extractionPhaseTasks[phase],
      );
    },
  );

  it.each(revertedPhases)(
    "battery-reverted phase %s is byte-identical across both arms",
    (phase) => {
      expect(contractSymmetryPhaseTasks[phase]).toBe(
        extractionPhaseTasks[phase],
      );
      if (phase !== "relationships_details") {
        expect(extractionTaskForPhase(phase, {})).toBe(
          extractionPhaseTasks[phase],
        );
      }
    },
  );

  it("relationships_details rides only the independent persona flag", () => {
    expect(extractionTaskForPhase("relationships_details", {})).toBe(
      relationshipsDetailsPersonaTask,
    );
    expect(
      extractionTaskForPhase("relationships_details", {
        EXTRACT_PERSONA_IDENTITY_CONTRACT: "0",
      }),
    ).toBe(extractionPhaseTasks.relationships_details);
    // The symmetry flag no longer changes this phase in either direction.
    expect(
      extractionTaskForPhase("relationships_details", {
        EXTRACT_CONTRACT_SYMMETRY: "0",
      }),
    ).toBe(relationshipsDetailsPersonaTask);
  });

  it("the recall persona mirrors ride the symmetry flag, not the persona flag", () => {
    for (const phase of recallPhases) {
      expect(
        extractionTaskForPhase(phase, {
          EXTRACT_PERSONA_IDENTITY_CONTRACT: "0",
        }),
      ).toContain(contractSymmetryClauseTexts.personaAdoptionContractRecall);
      expect(
        extractionTaskForPhase(phase, { EXTRACT_CONTRACT_SYMMETRY: "0" }),
      ).not.toContain(
        contractSymmetryClauseTexts.personaAdoptionContractRecall,
      );
    }
  });
});

describe("clause placement: each battery-tested clause lands in exactly its lanes, exactly once", () => {
  const placements: ReadonlyArray<{
    clause: keyof typeof contractSymmetryClauseTexts;
    tasks: ReadonlyArray<(typeof phases)[number]>;
  }> = [
    {
      clause: "pronounPossessiveBindingRecall",
      tasks: ["claim_recall", "targeted_gleaning"],
    },
    {
      clause: "pronounPossessiveBindingGleaningGap",
      tasks: ["targeted_gleaning"],
    },
    {
      clause: "structuredDetailParticipant",
      tasks: ["claim_recall", "targeted_gleaning"],
    },
    {
      clause: "readerTextSelfContainmentRecall",
      tasks: ["claim_recall", "targeted_gleaning"],
    },
    {
      clause: "suspectedIdentity",
      // The relationships_details occurrence is the DONOR sentence already
      // present in the base task; the recall occurrences are the mirrors.
      tasks: ["relationships_details", "claim_recall", "targeted_gleaning"],
    },
    {
      clause: "personaAdoptionContractRecall",
      tasks: ["claim_recall", "targeted_gleaning"],
    },
    {
      clause: "durabilityDefinitions",
      // The relationships_details occurrence is the DONOR sentence already
      // present in the base task; the recall occurrences are the mirrors.
      tasks: ["relationships_details", "claim_recall", "targeted_gleaning"],
    },
    {
      clause: "epistemicUncertaintyRecall",
      tasks: ["claim_recall", "targeted_gleaning"],
    },
    {
      clause: "undifferentiatedClassEndpointRecall",
      // The relationships_details sibling keeps its own differently-ended
      // sentence ("leave the fact to an observation"), so the recall wording
      // appears only in the recall lanes.
      tasks: ["claim_recall", "targeted_gleaning"],
    },
    {
      clause: "undifferentiatedClassEndpointGleaningGap",
      tasks: ["targeted_gleaning"],
    },
    {
      clause: "causeFusionRecall",
      // The relationships_details sibling's cause-fusion sentence lacks the
      // let/ordered/compelled spellings, so the recall wording appears only
      // in the recall lanes.
      tasks: ["claim_recall", "targeted_gleaning"],
    },
  ];

  it.each(placements)(
    "$clause appears exactly once in $tasks and nowhere else",
    ({ clause, tasks }) => {
      const text = contractSymmetryClauseTexts[clause];
      for (const phase of phases) {
        expect(
          occurrences(contractSymmetryPhaseTasks[phase], text),
          `${clause} in symmetric ${phase}`,
        ).toBe(tasks.includes(phase) ? 1 : 0);
      }
    },
  );

  it("the persona task keeps the validated persona splice byte-identically", () => {
    const personaSentence =
      "An in-scene adoption is such a confirmation: when a person adopts, is assigned, or thereafter answers to a code name, card name, title, or persona";
    expect(relationshipsDetailsPersonaTask).toContain(personaSentence);
    expect(frozen.relationships_details_persona).toContain(personaSentence);
  });
});

describe("mirror fidelity: mirrored clauses are byte-identical to their donor sibling sentences", () => {
  it("suspected-identity mirror matches the relationships_details base sentence", () => {
    expect(frozen.relationships_details).toContain(
      contractSymmetryClauseTexts.suspectedIdentity,
    );
  });

  it("durability-definitions mirror matches the relationships_details base sentences", () => {
    expect(frozen.relationships_details).toContain(
      contractSymmetryClauseTexts.durabilityDefinitions,
    );
  });

  it("the recall persona contract embeds the validated persona splice verbatim", () => {
    // Anchor sentence + adoption sentence exactly as the frozen persona task
    // carries them, closed by the sibling's separate-but-connected sentence.
    const mirror = contractSymmetryClauseTexts.personaAdoptionContractRecall;
    expect(frozen.relationships_details_persona).toContain(
      mirror.replace(
        " Such topics remain separate but connected until source evidence confirms identity.",
        "",
      ),
    );
    expect(mirror.endsWith(
      "Such topics remain separate but connected until source evidence confirms identity.",
    )).toBe(true);
  });
});
