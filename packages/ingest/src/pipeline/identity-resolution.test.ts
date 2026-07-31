import { describe, expect, it } from "vitest";
import type { SourceBlock } from "../epub/contracts";
import { entityResolutionDemonstrations } from "../prompts/demonstrations";
import type { ExtractionOutput } from "./contracts";
import {
  currentCandidateSourceContext,
  entityResolutionOutputSchema,
  entityResolutionOutputSchemaForHandles,
  getIdentityResolutionPipelineFingerprint,
  resolutionDecisionSetIsValid,
  selectCurrentResolutionCandidates,
  sourceContextForEntity,
  type CurrentResolutionEntry,
} from "./identity-resolution";

function entity(
  preferredName: string,
  blockId = "chapter-14:block-1",
  evidenceQuote = preferredName,
): ExtractionOutput["entities"][number] {
  return {
    candidateId: `entity:${preferredName}`,
    ref: `new:${preferredName}`,
    preferredName,
    kind: "unknown",
    blockId,
    evidenceQuote,
  };
}

describe("current-chapter identity candidate generation", () => {
  it("keeps the full seven-block resolver window within the Historian contract", () => {
    const blocks: SourceBlock[] = Array.from(
      { length: 7 },
      (_, index) => ({
        id: `block-${index}`,
        order: index,
        kind: "paragraph",
        text:
          index === 3
            ? `${"before ".repeat(300)}Klein Moretti${" after".repeat(300)}`
            : `context-${index} `.repeat(250),
        startCodePoint: index * 10_000,
        endCodePoint: (index + 1) * 10_000,
      }),
    );
    const context = sourceContextForEntity(
      blocks[3]!,
      "Klein Moretti",
      blocks,
    );

    expect(context.length).toBeLessThanOrEqual(2_000);
    expect(context).toContain("[target block-3]");
    expect(context).toContain("Klein Moretti");
    expect(
      context.match(/\[adjacent block-/g),
    ).toHaveLength(6);
  });

  it("fingerprints resolver and historian implementation state", async () => {
    expect(
      await getIdentityResolutionPipelineFingerprint(),
    ).toMatch(/^[a-f0-9]{64}$/u);
  });

  it("exposes every earlier object without deciding identity", () => {
    const registry: CurrentResolutionEntry[] = [
      {
        ref: "new:welch-apartment",
        preferredName: "Welch’s apartment",
        kind: "place",
        sourceContext: "Welch rented this apartment.",
      },
      {
        ref: "new:southern-continent",
        preferredName: "Southern Continent",
        kind: "place",
        sourceContext: "The Southern Continent was mentioned.",
      },
    ];

    expect(
      selectCurrentResolutionCandidates(
        entity("Welch's rented place"),
        registry,
      ).map(({ candidate }) => candidate.ref),
    ).toEqual([
      "new:welch-apartment",
      "new:southern-continent",
    ]);
  });

  it("returns every bounded exact homonym for semantic adjudication", () => {
    const registry: CurrentResolutionEntry[] = [
      {
        ref: "new:naya-1",
        preferredName: "Naya",
        kind: "person",
        sourceContext: "Naya stood beside Welch.",
      },
      {
        ref: "new:naya-2",
        preferredName: "Naya",
        kind: "person",
        sourceContext: "A different passage also names Naya.",
      },
    ];

    expect(
      selectCurrentResolutionCandidates(entity("Naya"), registry).map(
        ({ candidate }) => candidate.ref,
      ),
    ).toEqual(["new:naya-1", "new:naya-2"]);
  });

  it("uses shared source context only as a candidate signal", () => {
    const registry: CurrentResolutionEntry[] = [
      {
        ref: "new:mara-father",
        preferredName: "Mara's father",
        kind: "person",
        blockId: "chapter-14:block-1",
        evidenceQuote: "Mara's father, Elias",
        sourceContext: "Mara's father, Elias, entered the room.",
      },
    ];

    expect(
      selectCurrentResolutionCandidates(
        entity(
          "Elias",
          "chapter-14:block-1",
          "Mara's father, Elias",
        ),
        registry,
      )[0]?.candidate.ref,
    ).toBe("new:mara-father");
  });

  it("retains nested source evidence without parsing apposition grammar", () => {
    const registry: CurrentResolutionEntry[] = [
      {
        ref: "new:mara-father",
        preferredName: "Mara's father",
        kind: "person",
        blockId: "chapter-14:block-1",
        evidenceQuote: "Mara's father, Elias",
        sourceContext: "Mara's father, Elias, entered the room.",
      },
    ];

    expect(
      selectCurrentResolutionCandidates(
        entity(
          "Elias",
          "chapter-14:block-1",
          "Elias",
        ),
        registry,
      )[0],
    ).toMatchObject({
      sameEvidence: true,
      lexical: false,
    });
  });

  it("keeps unrelated candidates visible with false signals", () => {
    const registry: CurrentResolutionEntry[] = [
      {
        ref: "new:wooden-desk",
        preferredName: "Wooden desk",
        kind: "item",
        blockId: "chapter-14:block-1",
        evidenceQuote: "wooden desk",
        sourceContext:
          "A wooden desk stood beside a brass lantern.",
      },
    ];

    expect(
      selectCurrentResolutionCandidates(
        entity(
          "Brass lantern",
          "chapter-14:block-1",
          "brass lantern",
        ),
        registry,
      )[0],
    ).toMatchObject({
      exact: false,
      lexical: false,
      containment: false,
      sameEvidence: false,
    });
  });

  it("reports typed current-candidate signals for model routing", () => {
    const registry: CurrentResolutionEntry[] = [
      {
        ref: "new:brass-lantern",
        preferredName: "Brass lantern",
        kind: "item",
        blockId: "chapter-14:block-1",
        evidenceQuote: "a brass lantern",
        sourceContext: "A brass lantern stood on Mara's desk.",
      },
    ];

    expect(
      selectCurrentResolutionCandidates(
        entity("Dented brass lantern"),
        registry,
      )[0],
    ).toMatchObject({
      exact: false,
      lexical: true,
      containment: true,
      sameEvidence: false,
    });
  });

  it("does not turn visibility into an identity signal", () => {
    const registry: CurrentResolutionEntry[] = [
      {
        ref: "new:lantern-archive",
        preferredName: "Lantern Archive",
        kind: "organization",
        sourceContext: "The Lantern Archive maintains old records.",
      },
    ];

    expect(
      selectCurrentResolutionCandidates(
        entity("Seat of Honor"),
        registry,
      )[0],
    ).toMatchObject({
      candidate: expect.objectContaining({
        ref: "new:lantern-archive",
      }),
      exact: false,
      lexical: false,
      containment: false,
      sameEvidence: false,
    });
  });

  it("groups all known designations for one current object", () => {
    const registry: CurrentResolutionEntry[] = [
      {
        ref: "new:roselle",
        preferredName: "Emperor Caesar",
        kind: "person",
        sourceContext: "He became the self-proclaimed Emperor Caesar.",
      },
      {
        ref: "new:roselle",
        preferredName: "Roselle",
        kind: "person",
        sourceContext: "Roselle reformed Intis.",
      },
    ];

    expect(
      selectCurrentResolutionCandidates(
        entity("Roselle Gustav"),
        registry,
      ),
    ).toEqual([
      expect.objectContaining({
        candidate: expect.objectContaining({ ref: "new:roselle" }),
        knownDesignations: ["Emperor Caesar", "Roselle"],
      }),
    ]);
  });

  it("shows bounded bridge prose instead of an isolated earlier mention", () => {
    const context = `START-OMITTED ${"Earlier material. ".repeat(40)}An open notebook rests in the center of the desk. Its pages are coarse and yellowed.${" Later material.".repeat(60)}`;
    const excerpt = currentCandidateSourceContext(
      context,
      "open notebook",
    );

    expect(excerpt).toContain("open notebook");
    expect(excerpt).toContain("Its pages are coarse and yellowed.");
    expect(excerpt.length).toBeLessThanOrEqual(
      "open notebook".length + 2_000,
    );
  });

  it("anchors repeated evidence to the labelled target block", () => {
    const context = `[adjacent b1]\nKlein opened the door.${" Earlier filler.".repeat(100)}\n\n[target b2]\nKlein opened the door. Benson stood behind it.`;
    const excerpt = currentCandidateSourceContext(
      context,
      "Klein opened the door.",
    );

    expect(excerpt).toContain("[target b2]");
    expect(excerpt).toContain("Benson stood behind it.");
  });
});

describe("identity resolver component contract", () => {
  it("accepts exactly one contract-valid decision per referent", () => {
    const referents = [
      {
        referentId: "referent:1",
        candidateHandles: ["candidate:0"],
      },
    ];
    expect(
      resolutionDecisionSetIsValid(referents, [
        {
          referentId: "referent:1",
          decision: "existing",
          candidateHandle: "candidate:0",
          designationKind: "name",
        },
      ]),
    ).toBe(true);
    expect(
      resolutionDecisionSetIsValid(referents, []),
    ).toBe(false);
    expect(
      resolutionDecisionSetIsValid(referents, [
        {
          referentId: "referent:1",
          decision: "existing",
          candidateHandle: "candidate:9",
          designationKind: "name",
        },
      ]),
    ).toBe(false);
    expect(
      resolutionDecisionSetIsValid(referents, [
        {
          referentId: "different:referent",
          decision: "new",
          candidateHandle: null,
          designationKind: null,
        },
      ]),
    ).toBe(false);
    expect(
      resolutionDecisionSetIsValid(referents, [
        {
          referentId: "referent:1",
          decision: "existing",
          candidateHandle: "candidate:0",
          designationKind: null,
        },
      ]),
    ).toBe(false);
    expect(
      resolutionDecisionSetIsValid(referents, [
        {
          referentId: "referent:1",
          decision: "new",
          candidateHandle: null,
          designationKind: "alias",
        },
      ]),
    ).toBe(false);
  });

  it("makes an out-of-set candidate handle unrepresentable in the generation schema", () => {
    // The Chapter 5 hard stop: the model returned candidate:42 for a referent
    // whose only handles were current:0 and candidate:1. With the per-referent
    // enum, that handle cannot be generated at all.
    const schema = entityResolutionOutputSchemaForHandles([
      "current:0",
      "candidate:1",
    ]);
    expect(
      schema.safeParse({
        decision: "existing",
        candidateHandle: "candidate:42",
        designationKind: "alias",
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        decision: "existing",
        candidateHandle: "current:0",
        designationKind: "name",
      }).success,
    ).toBe(true);
    expect(
      schema.safeParse({
        decision: "new",
        candidateHandle: null,
        designationKind: null,
      }).success,
    ).toBe(true);
  });

  it("permits only null handles when a referent has no candidates", () => {
    const schema = entityResolutionOutputSchemaForHandles([]);
    expect(
      schema.safeParse({
        decision: "unresolved",
        candidateHandle: null,
        designationKind: null,
      }).success,
    ).toBe(true);
    expect(
      schema.safeParse({
        decision: "existing",
        candidateHandle: "candidate:0",
        designationKind: "name",
      }).success,
    ).toBe(false);
  });

  it("uses a scalar controller-bound contract and validates the demonstrations", () => {
    expect(
      entityResolutionOutputSchema.safeParse({
        decisions: [
          {
            referentId: "referent:1",
            decision: "new",
            candidateHandle: null,
            designationKind: null,
          },
        ],
      }).success,
    ).toBe(false);
    for (const demonstration of entityResolutionDemonstrations) {
      expect(
        entityResolutionOutputSchema.safeParse(
          demonstration.assistant,
        ).success,
      ).toBe(true);
      expect(demonstration.user).toHaveProperty("referent");
      expect(demonstration.user).not.toHaveProperty("referents");
      expect(demonstration.assistant).not.toHaveProperty(
        "referentId",
      );
    }
  });
});
