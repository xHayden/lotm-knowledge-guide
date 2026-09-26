import { describe, expect, it } from "vitest";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import {
  entityResolutionDemonstrations,
  entityResolutionDemonstrationsV2,
  entityResolutionDemonstrationsV2Guarded,
  entityResolutionDemonstrationsV2GuardedSalient,
  resolverConceptContinuationDemonstration,
  resolverCurrentContinuationDemonstration,
  toResolverCardV2Candidate,
} from "../prompts/demonstrations";
import type { ExtractionOutput } from "./contracts";
import {
  currentCandidateSourceContext,
  buildEntityResolutionModelInput,
  dedupeResolvedAliases,
  entityResolutionOutputSchema,
  entityResolutionOutputSchemaForHandles,
  entityResolutionSystemPrompt,
  entityResolutionSystemPromptV2,
  entityResolutionSystemPromptV2Concept,
  entityResolutionSystemPromptV2Guarded,
  entityResolutionSystemPromptV2ConceptConjunction,
  sortCurrentCardSegment,
  getIdentityResolutionPipelineFingerprint,
  resolutionDecisionSetIsValid,
  selectCurrentResolutionCandidates,
  sourceContextForEntity,
  type CurrentResolutionEntry,
} from "./identity-resolution";

describe("persistent candidate context presentation", () => {
  it("shows bounded prior history and pair links only in the new arm", () => {
    const card = {
      candidateHandle: "candidate:0", source: "prior_chapter" as const,
      name: "the unnamed wraith", nameKind: "provisional" as const,
      matchedDesignation: null, kind: "person", firstKnownChapter: 1,
      exactMatch: false, lexicalMatch: true, nameContainment: false,
      sameEvidence: false, semanticDistance: null, excerpt: "A wraith appeared.",
      reviewedIdentityContext: {
        availability: "recorded" as const, occurrenceCount: 3,
        origin: { recordId: "origin", chapter: 1, occurrenceText: "a wraith",
          reviewedMeaning: "An unnamed wraith by the gate.",
          sourceBlockDatabaseId: "block-1", exactTextHash: "hash-1" },
        latest: { recordId: "latest", chapter: 3, occurrenceText: "Elias",
          reviewedMeaning: "The same wraith now named Elias.",
          sourceBlockDatabaseId: "block-3", exactTextHash: "hash-3" },
        historyScope: "origin_and_latest_only" as const,
      },
    };
    const referent = {
      entity: entity("Elias"), context: "The wraith said his name was Elias.",
      cards: [card, { ...card, candidateHandle: "candidate:1",
        name: "another wraith", reviewedIdentityContext: {
          ...card.reviewedIdentityContext,
          origin: { ...card.reviewedIdentityContext.origin,
            recordId: "other-origin", reviewedMeaning: "A separate wraith by the river." },
        } }],
      reviewedDistinctions: [{ leftCandidateHandle: "candidate:0",
        rightCandidateHandle: "candidate:1", chapter: 2, recordId: "difference",
        status: "historical_review_not_binding" as const }],
    };
    const enabled = buildEntityResolutionModelInput({
      config: { IDENTITY_REVIEW_PERSISTENT_CONTEXT: "1" } as IngestionConfig,
      chapter: 4, referent,
    }).request;
    const disabled = buildEntityResolutionModelInput({
      config: { IDENTITY_REVIEW_PERSISTENT_CONTEXT: "0" } as IngestionConfig,
      chapter: 4, referent,
    }).request;
    expect(enabled.referent.candidates[0]).toHaveProperty(
      "reviewedIdentityContext.origin.reviewedMeaning",
      "An unnamed wraith by the gate.",
    );
    expect(enabled).toHaveProperty("priorReviewedDistinctions.0.recordId", "difference");
    expect(disabled.referent.candidates[0]).not.toHaveProperty("reviewedIdentityContext");
    expect(disabled).not.toHaveProperty("priorReviewedDistinctions");
  });
});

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

describe("resolver card v2", () => {
  it("builds a genuinely different v2 prompt (the regex replace must not no-op)", () => {
    expect(entityResolutionSystemPromptV2).not.toBe(
      entityResolutionSystemPrompt,
    );
    expect(entityResolutionSystemPromptV2).toContain("readerHeading");
    expect(entityResolutionSystemPromptV2).toContain("context-similarity");
    // The shared contract around the replaced paragraph survives.
    expect(entityResolutionSystemPromptV2).toContain(
      'Return JSON only in this shape',
    );
    // Guard against partial-region drift: v1-only sentences must be GONE, not
    // merely outnumbered, or a future v1 edit could leak stale semantics into
    // the matched region's survivors.
    expect(entityResolutionSystemPromptV2).not.toContain(
      "canonical reader topic",
    );
    expect(entityResolutionSystemPromptV2).not.toContain(
      "found by lexical retrieval",
    );
  });

  it("transforms candidates mechanically: matched designation leads on exact cards", () => {
    const v2 = toResolverCardV2Candidate({
      source: "prior_chapter",
      name: "Klein's sister", // corrupted reader heading
      matchedDesignation: "Klein",
      exactMatch: true,
      lexicalMatch: true,
      semanticDistance: 0.39,
    });
    expect(v2.name).toBe("Klein");
    expect(v2.readerHeading).toBe("Klein's sister");
    expect(v2.retrieval).toBe("exact-name");
    expect(v2).not.toHaveProperty("semanticDistance");
  });

  it("keeps the heading on non-exact cards and labels context-only retrieval", () => {
    const v2 = toResolverCardV2Candidate({
      source: "prior_chapter",
      name: "Klein",
      matchedDesignation: null,
      exactMatch: false,
      lexicalMatch: false,
      semanticDistance: 0.34, // the seductive float from the ch12 wrong-merge
    });
    expect(v2.name).toBe("Klein");
    expect(v2.retrieval).toBe("context-similarity");
    expect(v2).not.toHaveProperty("semanticDistance");
  });

  it("v2 demonstrations mirror the v2 card shape exactly", () => {
    expect(entityResolutionDemonstrationsV2.length).toBe(
      entityResolutionDemonstrations.length + 1,
    );
    for (const demonstration of entityResolutionDemonstrationsV2) {
      for (const candidate of demonstration.user.referent.candidates) {
        expect(candidate).toHaveProperty("readerHeading");
        expect(candidate).toHaveProperty("retrieval");
        expect(candidate).not.toHaveProperty("semanticDistance");
      }
    }
    // The anti-over-merge counterweight survives the transform: an exact-match
    // homonym is still taught as `new` when the passage separates them.
    const mara = entityResolutionDemonstrationsV2.find(
      (demonstration) =>
        demonstration.user.referent.proposedName === "Mara",
    );
    expect(mara?.assistant.decision).toBe("new");
    // The new demo teaches the heading-divergence shape.
    const sela = entityResolutionDemonstrationsV2.find(
      (demonstration) =>
        demonstration.user.referent.proposedName === "Sela",
    );
    expect(sela?.assistant.decision).toBe("existing");
    const selaCard = sela?.user.referent.candidates[0];
    expect(selaCard?.name).toBe("Sela");
    expect(selaCard?.readerHeading).toBe("Oren's assistant");
  });
});

describe("resolver same-chapter guard", () => {
  it("splices the guard sentence into a genuinely different guarded prompt", () => {
    expect(entityResolutionSystemPromptV2Guarded).not.toBe(
      entityResolutionSystemPromptV2,
    );
    expect(entityResolutionSystemPromptV2Guarded).toContain(
      "shares no designation with the mention",
    );
    expect(entityResolutionSystemPromptV2Guarded).toContain(
      "never that statement",
    );
  });

  it("appends the zero-overlap demonstration to the guarded demo set", () => {
    expect(entityResolutionDemonstrationsV2Guarded.length).toBe(
      entityResolutionDemonstrationsV2.length + 1,
    );
    const rell = entityResolutionDemonstrationsV2Guarded.find(
      (demonstration) =>
        demonstration.user.referent.proposedName === "Rell",
    );
    expect(rell?.assistant.decision).toBe("existing");
    expect(rell?.assistant.candidateHandle).toBe("candidate:0");
    const cards = rell?.user.referent.candidates ?? [];
    expect(cards.some((card) => card.retrieval === "same-chapter")).toBe(
      true,
    );
  });

  it("keeps the guarded prompt free of salience wording (absence guard)", () => {
    // The salience explanation belongs only to the concept-continuation arm;
    // a leak here would describe fields the guarded arm never shows.
    expect(entityResolutionSystemPromptV2Guarded).not.toContain(
      "claimCount",
    );
    expect(entityResolutionSystemPromptV2).not.toContain("claimCount");
    expect(entityResolutionSystemPrompt).not.toContain("claimCount");
  });

  it("sorts only the current segment by signal strength, priors untouched", () => {
    const card = (
      handle: string,
      source: string,
      signals: Partial<Record<"exactMatch" | "lexicalMatch" | "nameContainment" | "sameEvidence", boolean>>,
    ) => ({
      candidateHandle: handle,
      source,
      exactMatch: false,
      lexicalMatch: false,
      nameContainment: false,
      sameEvidence: false,
      ...signals,
    });
    const sorted = sortCurrentCardSegment([
      card("candidate:0", "prior_chapter", { exactMatch: true }),
      card("candidate:1", "prior_chapter", {}),
      card("current:0", "current_chapter", {}), // chapter-title character
      card("current:1", "current_chapter", { lexicalMatch: true }),
      card("current:2", "current_chapter", { exactMatch: true, lexicalMatch: true }),
    ]);
    expect(sorted.map((entry) => entry.candidateHandle)).toEqual([
      "candidate:0",
      "candidate:1",
      "current:2",
      "current:1",
      "current:0",
    ]);
  });
});

describe("resolver current-continuation demonstration", () => {
  it("teaches exact-name current-chapter continuation as existing", () => {
    expect(resolverCurrentContinuationDemonstration.assistant).toEqual({
      decision: "existing",
      candidateHandle: "current:0",
      designationKind: "name",
    });
    const [card] =
      resolverCurrentContinuationDemonstration.user.referent.candidates;
    expect(card.source).toBe("current_chapter");
    expect(card.exactMatch).toBe(true);
    expect(card.retrieval).toBe("exact-name");
    // The load-bearing property: plain narrative continuity, no explicit
    // in-passage identity statement — the shape of every audited Class B
    // failure.
    expect(
      resolverCurrentContinuationDemonstration.user.sourceBlocks[0]
        .passages[0],
    ).not.toMatch(/is the same|identified as|renamed/iu);
  });

  it("stays a schema-valid single-referent turn", () => {
    expect(
      entityResolutionOutputSchema.safeParse(
        resolverCurrentContinuationDemonstration.assistant,
      ).success,
    ).toBe(true);
    expect(
      resolverCurrentContinuationDemonstration.user,
    ).toHaveProperty("referent");
    expect(
      resolverCurrentContinuationDemonstration.user,
    ).not.toHaveProperty("referents");
  });
});

describe("resolver concept-continuation arm", () => {
  it("splices the salience sentence into a genuinely different prompt", () => {
    expect(entityResolutionSystemPromptV2Concept).not.toBe(
      entityResolutionSystemPromptV2Guarded,
    );
    expect(entityResolutionSystemPromptV2Concept).toContain(
      "claimCount and claimChapters",
    );
    expect(entityResolutionSystemPromptV2Concept).toContain(
      "never identity proof",
    );
    // The guard sentence and closing instruction survive the splice.
    expect(entityResolutionSystemPromptV2Concept).toContain(
      "shares no designation with the mention",
    );
    expect(entityResolutionSystemPromptV2Concept).toContain(
      "Decide from the supplied source.",
    );
  });

  it("models the salience fields on every prior demonstration card", () => {
    expect(entityResolutionDemonstrationsV2GuardedSalient.length).toBe(
      entityResolutionDemonstrationsV2Guarded.length,
    );
    for (const demonstration of entityResolutionDemonstrationsV2GuardedSalient) {
      for (const card of demonstration.user.referent.candidates) {
        if (card.source === "prior_chapter") {
          expect(card).toHaveProperty("claimCount");
          expect(card).toHaveProperty("claimChapters");
        } else {
          expect(card).not.toHaveProperty("claimCount");
        }
      }
    }
    // Key placement mirrors trusted retrieval: salience directly follows
    // firstKnownChapter on the serialized card.
    const sela = entityResolutionDemonstrationsV2GuardedSalient.find(
      (demonstration) =>
        demonstration.user.referent.proposedName === "Sela",
    );
    const keys = Object.keys(sela!.user.referent.candidates[0]!);
    expect(keys.indexOf("claimCount")).toBe(
      keys.indexOf("firstKnownChapter") + 1,
    );
    expect(keys.indexOf("claimChapters")).toBe(
      keys.indexOf("firstKnownChapter") + 2,
    );
    // The homonym counterweight survives salience: established prior Mara is
    // still taught as `new` for the second clerk.
    const mara = entityResolutionDemonstrationsV2GuardedSalient.find(
      (demonstration) =>
        demonstration.user.referent.proposedName === "Mara",
    );
    expect(mara?.assistant.decision).toBe("new");
  });

  it("teaches concept continuation toward the established duplicate", () => {
    expect(resolverConceptContinuationDemonstration.assistant).toEqual({
      decision: "existing",
      candidateHandle: "candidate:0",
      designationKind: "name",
    });
    const [established, duplicate] =
      resolverConceptContinuationDemonstration.user.referent.candidates;
    // Established concept: kind mismatch with the proposed person referent,
    // excerpt about a DIFFERENT person, high claim record.
    expect(established.kind).toBe("term");
    expect(
      resolverConceptContinuationDemonstration.user.referent
        .proposedKind,
    ).toBe("person");
    expect(established.claimCount).toBeGreaterThan(0);
    expect(established.excerpt).toContain("Oren");
    // Accidental duplicate: zero claims, empty excerpt, same exact name.
    expect(duplicate.claimCount).toBe(0);
    expect(duplicate.claimChapters).toBeNull();
    expect(duplicate.excerpt).toBe("");
    expect(duplicate.name).toBe(established.name);
  });

  it("passes salience fields through the v2 card transform untouched", () => {
    const v2 = toResolverCardV2Candidate({
      source: "prior_chapter",
      name: "Lanternkeeper",
      matchedDesignation: "Lanternkeeper",
      kind: "term",
      firstKnownChapter: 3,
      claimCount: 14,
      claimChapters: "3-8",
      exactMatch: true,
      lexicalMatch: true,
      semanticDistance: 0.2,
    });
    expect(v2.claimCount).toBe(14);
    expect(v2.claimChapters).toBe("3-8");
    expect(v2).not.toHaveProperty("semanticDistance");
    const keys = Object.keys(v2);
    expect(keys.indexOf("claimCount")).toBe(
      keys.indexOf("firstKnownChapter") + 1,
    );
  });
});

describe("resolved alias dedup", () => {
  it("keys dedup on (name, nameKind) so a title attestation of a known name survives", () => {
    const alias = (
      name: string,
      nameKind: ExtractionOutput["aliases"][number]["nameKind"],
      entityRef = "prior:0",
    ): ExtractionOutput["aliases"][number] => ({
      candidateId: `entity:${name}:${nameKind}`,
      entityRef,
      name,
      nameKind,
      blockId: "chapter-14:block-1",
      evidenceQuote: name,
    });
    const deduped = dedupeResolvedAliases(
      [
        alias("Sailor", "title"),
        // Same surface string, different designation kind: a distinct
        // attestation that the name-only key silently dropped.
        alias("Sailor", "name"),
        // Exact repeat of an earlier (name, nameKind) pair: still deduped.
        alias("Sailor", "title"),
        // Normalized-equal variant of the same pair: still deduped.
        alias("sailor", "title"),
        // Unaccepted target: still filtered out.
        alias("Sailor", "title", "new:rejected"),
      ],
      new Set(["prior:0"]),
    );
    expect(deduped).toEqual([
      expect.objectContaining({ name: "Sailor", nameKind: "title" }),
      expect.objectContaining({ name: "Sailor", nameKind: "name" }),
    ]);
  });
});

describe("persona and conjunction contracts", () => {
  it("splices the conjunction guard into a genuinely different prompt", () => {
    expect(entityResolutionSystemPromptV2ConceptConjunction).not.toBe(
      entityResolutionSystemPromptV2Concept,
    );
    expect(entityResolutionSystemPromptV2ConceptConjunction).toContain(
      "conjoins two designations",
    );
    // Byte-equality with the validated harness construction: same base string,
    // same first-occurrence replace, same guidance text.
    expect(entityResolutionSystemPromptV2ConceptConjunction).toBe(
      entityResolutionSystemPromptV2Concept.replace(
        "Decide from the supplied source.",
        "A mention that conjoins two designations with 'and' names two referents jointly; it is not a designation of either one — return unresolved for a conjoined mention. Decide from the supplied source.",
      ),
    );
  });
});
