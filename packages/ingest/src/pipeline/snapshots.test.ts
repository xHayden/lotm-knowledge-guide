import { describe, expect, it } from "vitest";
import { selectReaderPresentationDirective } from "@lotm/db";
import {
  DrizzleError,
  DrizzleQueryError,
} from "drizzle-orm";
import {
  bindEditorialRealizations,
  buildDeterministicEntityPresentation,
  selectPresentationFallbackName,
  buildDeterministicEditorialPlan,
  buildDeterministicEditorialArticle,
  isOwnableEditorialClaim,
  compileEditorialPlan,
  compileEditorialRealizationClaimGroups,
  editorialPlanBudgetsFor,
  boundEditorialPlanningSlate,
  maximumEditorialPlanningSlate,
  editorialPlanTask,
  editorialPlanTaskRich,
  editorialRealizationTask,
  editorialRealizationTaskRich,
  editorialSummaryLengthCap,
  editorialUnitClaimBound,
  compactEditorialSummary,
  contextualizeRelationshipForEditorial,
  deduplicateEditorialClaims,
  deduplicateEditorialClaimsForProse,
  deterministicEditorialFallbackIsSafe,
  deterministicEditorialFallbackFailure,
  deterministicChapterUpdatesAreSafe,
  deterministicChapterUpdateText,
  editorialGroundingVerificationSchema,
  editorialGroundingBatchVerificationSchema,
  editorialProjectionInputHash,
  editorialPlanIsStructurallyValid,
  editorialPolicyDependencyFingerprint,
  editorialSummaryCoversCorePlan,
  editorialSummaryUsesRequiredSparseContext,
  normalizeEditorialPlanStructure,
  editorialRequestTimeoutMs,
  editorialSourceStateHash,
  editorialStructuredRepairAttempts,
  entityArticleProjection,
  entityPresentationContentEqual,
  entityPresentationProjection,
  inventsDirectSubjectLocation,
  isPresentationNameMissingFailure,
  maximumEditorialPlanSelections,
  needsGeneratedEntityPresentation,
  presentationEligibleClaims,
  readerTextMentionsName,
  publishedSnapshotBuildActivatesReaderBoundary,
  resolvePublishedSnapshotBuildRange,
  safeIncomingInverseStatement,
  safeInverseRelationshipPredicates,
  safeSnapshotFailureCode,
  snapshotFailureTrace,
  stableEditorialCacheInput,
  validatedEditorialClaimForWriter,
  zeroSnapshotRecoveryClaimIds,
} from "./snapshots";
import { renderDirectIdentityProposition } from "@lotm/editorial";
import {
  claimsAtSummaryBoundary,
  containmentSimilarity,
  hasDirectQuotation,
  hasEpisodicEditorialLead,
  hasEditorialMetaProse,
  hasInternalCitationMarkers,
  hasDefinitionFirstEditorialLead,
  hasWeakEditorialLead,
  hasRepetitiveArticleProse,
  maximumEditorialSummaryLength,
  mentionsTopicName,
  statementDefinesSubject,
  stripAttestedQuotationMarks,
  stripInternalCitationMarkers,
} from "../audit/articles";

describe("snapshot failure diagnostics", () => {
  it("classifies a database failure through Drizzle and publication wrappers", () => {
    const postgresError = Object.assign(
      new Error(
        'duplicate key value violates unique constraint "artifact_dependencies_pkey"',
      ),
      {
        name: "PostgresError",
        code: "23505",
        detail: "Key already exists.",
        constraint_name: "artifact_dependencies_pkey",
      },
    );
    const drizzleError = new DrizzleQueryError(
      "insert into artifact_dependencies",
      [],
      postgresError,
    );
    const publicationError = new Error(
      `SNAPSHOT_PUBLICATION:${safeSnapshotFailureCode(drizzleError)}`,
      { cause: drizzleError },
    );

    expect(safeSnapshotFailureCode(drizzleError)).toBe(
      "SNAPSHOT_DATABASE_FAILURE",
    );
    expect(
      safeSnapshotFailureCode(
        new DrizzleError({
          message: "Database adapter failed",
        }),
      ),
    ).toBe("SNAPSHOT_DATABASE_FAILURE");
    expect(drizzleError.name).toBe("Error");
    expect(safeSnapshotFailureCode(publicationError)).toBe(
      "SNAPSHOT_PUBLICATION:SNAPSHOT_DATABASE_FAILURE",
    );
    expect(snapshotFailureTrace(publicationError)).toEqual([
      expect.objectContaining({
        depth: 0,
        name: "Error",
        message:
          "SNAPSHOT_PUBLICATION:SNAPSHOT_DATABASE_FAILURE",
      }),
      expect.objectContaining({
        depth: 1,
        name: "DrizzleQueryError",
        message:
          "Failed query: insert into artifact_dependencies\nparams: ",
      }),
      expect.objectContaining({
        depth: 2,
        name: "PostgresError",
        metadata: expect.objectContaining({
          code: "23505",
          detail: "Key already exists.",
          constraint_name: "artifact_dependencies_pkey",
        }),
      }),
    ]);
  });

  it("classifies the presentation-name-missing class through the publication wrapper", () => {
    // The exact production composition: the inner throw inside the publication
    // transaction, wrapped the way the catch block wraps it.
    const inner = new Error("SNAPSHOT_PRESENTATION_NAME_MISSING");
    const wrapped = new Error(
      `SNAPSHOT_PUBLICATION:${safeSnapshotFailureCode(inner)}`,
      { cause: inner },
    );
    expect(safeSnapshotFailureCode(wrapped)).toBe(
      "SNAPSHOT_PUBLICATION:SNAPSHOT_PRESENTATION_NAME_MISSING",
    );
    expect(
      isPresentationNameMissingFailure(safeSnapshotFailureCode(wrapped)),
    ).toBe(true);
    expect(
      isPresentationNameMissingFailure(
        "SNAPSHOT_PRESENTATION_NAME_MISSING",
      ),
    ).toBe(true);
    // Segment equality, not substring matching: sibling codes stay out.
    expect(
      isPresentationNameMissingFailure(
        "SNAPSHOT_PUBLICATION:SNAPSHOT_DATABASE_FAILURE",
      ),
    ).toBe(false);
    expect(
      isPresentationNameMissingFailure(
        "SNAPSHOT_PRESENTATION_NAME_INVALID",
      ),
    ).toBe(false);
  });

  it("retains the exact private cause when no bounded code applies", () => {
    const error = new Error("A library threw an unfamiliar message");

    expect(safeSnapshotFailureCode(error)).toBe(
      "SNAPSHOT_UNCLASSIFIED_FAILURE",
    );
    expect(snapshotFailureTrace(error)).toEqual([
      expect.objectContaining({
        depth: 0,
        name: "Error",
        message: "A library threw an unfamiliar message",
        stack: expect.stringContaining(
          "A library threw an unfamiliar message",
        ),
      }),
    ]);
  });
});

describe("editorial content planning", () => {
  it("audits an immutable summary against claims visible at its own boundary", () => {
    const claims = [
      { id: "chapter-1", chapter: 1 },
      { id: "chapter-2", chapter: 2 },
      { id: "chapter-3", chapter: 3 },
    ];
    expect(claimsAtSummaryBoundary(claims, 1)).toEqual([
      claims[0],
    ]);
    expect(claimsAtSummaryBoundary(claims, null)).toEqual([]);
  });

  it("rejects reader-directed narration as editorial meta prose", () => {
    expect(
      hasEditorialMetaProse(
        "At this point, readers learn that Klein lives in Tingen.",
      ),
    ).toBe(true);
  });

  it("renders attested identity evidence as a direct reader proposition", () => {
    expect(
      renderDirectIdentityProposition({
        canonicalName: "Tingen Technical School",
        attestedAlternateNames: [
          "Tingen Technical School",
          "Technical School",
        ],
        sourceText:
          "The text establishes that 'Tingen Technical School' is the full name and 'Technical School' refers to the same entity.",
      }),
    ).toBe(
      "Technical School is another name for Tingen Technical School.",
    );
    expect(
      renderDirectIdentityProposition({
        canonicalName: "Republic of Orvale",
        attestedAlternateNames: [
          "Republic of Orvale",
          "Kingdom of Orvale",
        ],
        sourceText:
          "The Kingdom of Orvale became the Republic of Orvale.",
        identityKind: "evolving_state_name",
      }),
    ).toBe(
      "Kingdom of Orvale is an earlier designation for Republic of Orvale.",
    );
  });

  it("keeps evidence-dropdown quotes out of the prose writer packet", () => {
    expect(
      validatedEditorialClaimForWriter({
        id: "claim-1",
        kind: "observation",
        chapter: 1,
        statement: "The Feysac language is ancient.",
        quote:
          "The Feysac language is ancient and the source of every language.",
        status: "observed",
        importance: "context",
      }),
    ).toEqual({
      id: "claim-1",
      kind: "observation",
      chapter: 1,
      statement: "The Feysac language is ancient.",
      status: "observed",
      importance: "context",
    });
  });

  it("distinguishes one-boundary appends from explicit historical rebuilds", () => {
    expect(
      resolvePublishedSnapshotBuildRange(30, {
        fromChapter: 30,
        throughChapter: 30,
      }),
    ).toEqual({
      fromChapter: 30,
      throughChapter: 30,
    });
    expect(resolvePublishedSnapshotBuildRange(30)).toEqual({
      fromChapter: 1,
      throughChapter: 30,
    });
    expect(
      resolvePublishedSnapshotBuildRange(30, {
        fromChapter: 12,
        throughChapter: 40,
      }),
    ).toEqual({
      fromChapter: 12,
      throughChapter: 30,
    });
  });

  it("keeps direct snapshot backfills non-activating by default", () => {
    expect(publishedSnapshotBuildActivatesReaderBoundary()).toBe(false);
    expect(
      publishedSnapshotBuildActivatesReaderBoundary({
        activateReaderBoundary: true,
      }),
    ).toBe(true);
  });

  it("rejects invalid historical build boundaries", () => {
    expect(() =>
      resolvePublishedSnapshotBuildRange(30, { fromChapter: 0 }),
    ).toThrow("SNAPSHOT_FROM_CHAPTER_INVALID");
    expect(() =>
      resolvePublishedSnapshotBuildRange(30, { throughChapter: 1.5 }),
    ).toThrow("SNAPSHOT_THROUGH_CHAPTER_INVALID");
  });

  it("automatically fingerprints imported editorial policy code", async () => {
    expect(await editorialPolicyDependencyFingerprint()).toMatch(
      /^[a-f0-9]{64}$/u,
    );
  });

  it("compiles bounded stable-first selections from model-proposed index classes", () => {
    const normalized = normalizeEditorialPlanStructure(
      {
        stableClaimIndexes: [0, 1, 0],
        episodicClaimIndexes: [2],
      },
      3,
    );
    expect(normalized).toEqual({
      selections: [
        {
          claimIndex: 0,
          editorialClass: "stable",
          priority: "core",
        },
        {
          claimIndex: 1,
          editorialClass: "stable",
          priority: "core",
        },
        {
          claimIndex: 2,
          editorialClass: "episodic",
          priority: "supporting",
        },
      ],
    });
    expect(editorialPlanIsStructurallyValid(normalized, 3)).toBe(true);
  });

  it("uses the lead budget for stable orientation without treating every fact as core", () => {
    const normalized = normalizeEditorialPlanStructure(
      {
        stableClaimIndexes: [0, 1, 2, 3, 4, 5, 6, 7, 8],
        episodicClaimIndexes: [9],
      },
      10,
    );
    expect(normalized.selections).toHaveLength(
      maximumEditorialPlanSelections,
    );
    expect(
      normalized.selections.map((selection) => selection.claimIndex),
    ).toEqual([0, 1, 2, 3, 4, 5]);
    expect(
      normalized.selections.map((selection) => selection.priority),
    ).toEqual([
      "core",
      "core",
      "core",
      "core",
      "supporting",
      "supporting",
    ]);
    expect(editorialPlanIsStructurallyValid(normalized, 10)).toBe(true);
  });

  it("requires the writer to realize every trusted core selection", () => {
    const plan = normalizeEditorialPlanStructure(
      {
        stableClaimIndexes: [3, 1, 4, 2, 0],
        episodicClaimIndexes: [],
      },
      5,
    );
    expect(editorialSummaryCoversCorePlan(plan, [3, 1, 4, 2])).toBe(
      true,
    );
    expect(editorialSummaryCoversCorePlan(plan, [3, 1, 4])).toBe(
      false,
    );
    expect(
      editorialSummaryCoversCorePlan(plan, [3, 1, 4, 2, 0]),
    ).toBe(true);
  });

  it("adds omitted stable baseline facts as supporting context, not new core obligations", () => {
    const claims = [
      {
        id: "education",
        kind: "observation" as const,
        chapter: 1,
        statement:
          "Oren recently graduated from the Department of History at Arbor University.",
        quote: null,
        status: "confirmed",
        importance: "notable",
      },
      {
        id: "attendance",
        kind: "relationship" as const,
        chapter: 1,
        statement: "Oren studied at Arbor University.",
        quote: null,
        status: "confirmed",
        importance: "notable",
      },
      {
        id: "episode",
        kind: "observation" as const,
        chapter: 1,
        statement: "Oren felt pain in his head.",
        quote: null,
        status: "observed",
        importance: "critical",
      },
    ];
    const compiled = compileEditorialPlan(
      {
        stableClaimIndexes: [1],
        episodicClaimIndexes: [2],
      },
      claims,
      "Arbor University",
    );
    expect(compiled.selections).toEqual([
      {
        claimIndex: 1,
        editorialClass: "stable",
        priority: "core",
      },
      {
        claimIndex: 0,
        editorialClass: "stable",
        priority: "supporting",
      },
      {
        claimIndex: 2,
        editorialClass: "episodic",
        priority: "supporting",
      },
    ]);
    expect(editorialPlanIsStructurallyValid(compiled, claims.length)).toBe(
      true,
    );
  });

  it("consolidates redundant advice before assigning core obligations", () => {
    const claims = [
      {
        id: "generic-education",
        kind: "observation" as const,
        chapter: 1,
        statement: "Oren is a history graduate.",
        quote: null,
        status: "confirmed",
        importance: "notable",
      },
      {
        id: "specific-education",
        kind: "relationship" as const,
        chapter: 1,
        statement:
          "Oren is a recent history graduate from Arbor University.",
        quote: null,
        status: "confirmed",
        importance: "notable",
      },
      {
        id: "location",
        kind: "observation" as const,
        chapter: 1,
        statement: "Oren lives in Arbor.",
        quote: null,
        status: "confirmed",
        importance: "notable",
      },
      {
        id: "family",
        kind: "observation" as const,
        chapter: 1,
        statement: "Oren has an elder brother.",
        quote: null,
        status: "confirmed",
        importance: "notable",
      },
    ];

    const compiled = compileEditorialPlan(
      {
        stableClaimIndexes: [0, 1, 2, 3],
        episodicClaimIndexes: [],
      },
      claims,
      "Oren",
    );

    expect(
      compiled.selections.map((selection) => selection.claimIndex),
    ).toEqual([1, 2, 3]);
    expect(
      compiled.selections.map((selection) => selection.priority),
    ).toEqual(["core", "core", "core"]);
    const article = buildDeterministicEditorialArticle(
      {
        entityId: "oren",
        name: "Oren",
        kind: "person",
        chapter: 1,
        names: [],
        needsSnapshot: true,
        needsPresentation: false,
        previousSummary: null,
        previousKeyPoints: [],
        currentClaimIds: claims.map((claim) => claim.id),
        claims,
      },
      compiled.selections.map(
        (selection) => claims[selection.claimIndex]!.id,
      ),
    );
    expect(
      compiled.selections
        .filter((selection) => selection.priority === "core")
        .every((selection) =>
          article.summary.claimIds.includes(
            claims[selection.claimIndex]!.id,
          ),
        ),
    ).toBe(true);
  });

  it("places an eligible subject definition in the first core slot", () => {
    const claims = [
      {
        id: "location",
        kind: "observation" as const,
        chapter: 1,
        statement: "Oren lives in Arbor.",
        quote: null,
        status: "confirmed",
        importance: "notable",
      },
      {
        id: "identity",
        kind: "relationship" as const,
        chapter: 1,
        statement: "Oren is the identity of Rowan.",
        quote: null,
        status: "confirmed",
        importance: "critical",
      },
      {
        id: "education",
        kind: "observation" as const,
        chapter: 1,
        statement: "Oren graduated from Arbor University.",
        quote: null,
        status: "confirmed",
        importance: "notable",
      },
    ];
    const compiled = compileEditorialPlan(
      {
        stableClaimIndexes: [0, 2],
        episodicClaimIndexes: [],
      },
      claims,
      "Oren",
    );
    expect(compiled.selections.slice(0, 3)).toEqual([
      {
        claimIndex: 1,
        editorialClass: "stable",
        priority: "core",
      },
      {
        claimIndex: 0,
        editorialClass: "stable",
        priority: "core",
      },
      {
        claimIndex: 2,
        editorialClass: "stable",
        priority: "core",
      },
    ]);
  });

  it("places a full subject orientation ahead of a shortened contextual claim", () => {
    const claims = [
      {
        id: "shortened",
        kind: "relationship" as const,
        chapter: 3,
        statement: "Melissa borrows tools from her Technical School.",
        quote: null,
        status: "confirmed",
        importance: "context",
      },
      {
        id: "oriented",
        kind: "relationship" as const,
        chapter: 3,
        statement:
          "Melissa is a student at Tingen Technical School.",
        quote: null,
        status: "confirmed",
        importance: "notable",
      },
    ];

    const compiled = compileEditorialPlan(
      {
        stableClaimIndexes: [0],
        episodicClaimIndexes: [],
      },
      claims,
      "Tingen Technical School",
    );

    expect(compiled.selections[0]).toEqual({
      claimIndex: 1,
      editorialClass: "stable",
      priority: "core",
    });
  });

  it("requires unique in-range claims, a core selection, and stable-first order", () => {
    expect(
      editorialPlanIsStructurallyValid(
        {
          selections: [
            {
              claimIndex: 1,
              editorialClass: "stable",
              priority: "core",
            },
            {
              claimIndex: 0,
              editorialClass: "stable",
              priority: "core",
            },
            {
              claimIndex: 2,
              editorialClass: "episodic",
              priority: "supporting",
            },
          ],
        },
        3,
      ),
    ).toBe(true);
    expect(
      editorialPlanIsStructurallyValid(
        {
          selections: [
            {
              claimIndex: 2,
              editorialClass: "episodic",
              priority: "core",
            },
            {
              claimIndex: 1,
              editorialClass: "stable",
              priority: "supporting",
            },
          ],
        },
        3,
      ),
    ).toBe(false);
    expect(
      editorialPlanIsStructurallyValid(
        {
          selections: [
            {
              claimIndex: 0,
              editorialClass: "stable",
              priority: "core",
            },
            {
              claimIndex: 2,
              editorialClass: "episodic",
              priority: "core",
            },
          ],
        },
        3,
      ),
    ).toBe(false);
    expect(
      editorialPlanIsStructurallyValid(
        {
          selections: [
            {
              claimIndex: 0,
              editorialClass: "stable",
              priority: "core",
            },
            {
              claimIndex: 0,
              editorialClass: "stable",
              priority: "supporting",
            },
          ],
        },
        3,
      ),
    ).toBe(false);
  });

  it("has a deterministic definition-first fallback when the selector is unavailable", () => {
    const plan = buildDeterministicEditorialPlan(
      [
        {
          id: "episode",
          kind: "observation",
          chapter: 1,
          statement: "Oren experienced a severe headache.",
          quote: null,
          status: "observed",
          importance: "critical",
        },
        {
          id: "identity",
          kind: "relationship",
          chapter: 1,
          statement: "Oren is Mara's elder brother.",
          quote: null,
          status: "confirmed",
          importance: "notable",
        },
        {
          id: "education",
          kind: "observation",
          chapter: 1,
          statement: "Oren is a recent history graduate.",
          quote: null,
          status: "confirmed",
          importance: "notable",
        },
      ],
      "Oren",
    );
    expect(
      plan.selections.map((selection) => ({
        claimIndex: selection.claimIndex,
        editorialClass: selection.editorialClass,
      })),
    ).toEqual([
      { claimIndex: 1, editorialClass: "stable" },
      { claimIndex: 2, editorialClass: "stable" },
      { claimIndex: 0, editorialClass: "episodic" },
    ]);
  });
});

describe("editorial response normalization", () => {
  it("keeps local editorial requests bounded for corpus-scale resumption", () => {
    expect(editorialRequestTimeoutMs).toBe(120_000);
    expect(editorialStructuredRepairAttempts).toBe(0);
  });

  it("binds exact indexed prose units to compiler-owned claims", () => {
    expect(
      bindEditorialRealizations(
        {
          realizations: [
            [0, "Oren is Mara's elder brother."],
            [1, "He works at the Lantern Archive."],
          ],
        },
        [[4], [7]],
      ),
    ).toEqual({
      sentences: [
        {
          text: "Oren is Mara's elder brother.",
          claimIndexes: [4],
        },
        {
          text: "He works at the Lantern Archive.",
          claimIndexes: [7],
        },
      ],
    });
  });

  it("pairs adjacent stable claims while keeping episodes atomic", () => {
    expect(
      compileEditorialRealizationClaimGroups([
        { claimIndex: 4, editorialClass: "stable" },
        { claimIndex: 7, editorialClass: "stable" },
        { claimIndex: 9, editorialClass: "stable" },
        { claimIndex: 11, editorialClass: "episodic" },
        { claimIndex: 12, editorialClass: "episodic" },
      ], new Set()),
    ).toEqual([[4, 7], [9], [11], [12]]);
    expect(
      bindEditorialRealizations(
        {
          realizations: [
            [
              0,
              "Oren is Mara's elder brother and works at the Lantern Archive.",
            ],
          ],
        },
        [[4, 7]],
      ),
    ).toEqual({
      sentences: [
        {
          text:
            "Oren is Mara's elder brother and works at the Lantern Archive.",
          claimIndexes: [4, 7],
        },
      ],
    });
  });

  it("keeps inverse contextual claims atomic during prose realization", () => {
    expect(
      compileEditorialRealizationClaimGroups(
        [
          { claimIndex: 2, editorialClass: "stable" },
          { claimIndex: 4, editorialClass: "stable" },
          { claimIndex: 7, editorialClass: "stable" },
        ],
        new Set([2, 4]),
      ),
    ).toEqual([[2], [4], [7]]);
  });

  it("attributes incoming relationships to their source topic", () => {
    expect(
      contextualizeRelationshipForEditorial({
        statement:
          "Mara is a citizen of Orvale, North Ward, Orvale City.",
        direction: "incoming",
        relatedTopicName: "Mara",
        subjectName: "North Ward",
      }),
    ).toEqual({
      statement:
        "Mara: Mara is a citizen of Orvale, North Ward, Orvale City.",
      contextual: true,
    });
    expect(
      contextualizeRelationshipForEditorial({
        statement: "North Ward is part of Orvale City.",
        direction: "outgoing",
        relatedTopicName: "Orvale City",
        subjectName: "North Ward",
      }),
    ).toEqual({
      statement: "North Ward is part of Orvale City.",
      contextual: false,
    });
  });

  it("locks the safe-inverse allowlist to the validated v1 template map", () => {
    // The template map is the single extension point; every addition must be
    // deliberate. Classification (is_a/was_a), citizenship, mentioned_in, and
    // the direction-corruption-prone possesses/is_member_of/works_at classes
    // are deliberately absent.
    expect([...safeInverseRelationshipPredicates].sort()).toEqual([
      "has_address_at",
      "initiator_of",
      "is_located_at",
      "is_located_in",
      "is_on",
      "is_part_of",
      "is_the_master_of",
      "owns_or_operates",
      "placed_under_protection_of",
      "was_consul_of",
    ]);
  });

  it("renders every safe-inverse template as a subject-defining statement", () => {
    for (const predicate of safeInverseRelationshipPredicates) {
      const statement = safeIncomingInverseStatement({
        statement: "Wendy Smyrin is connected to Smyrin Bakery.",
        predicate,
        relatedTopicName: "Wendy Smyrin",
        subjectName: "Smyrin Bakery",
      });
      expect(statement).not.toBeNull();
      expect(
        statementDefinesSubject(statement ?? "", "Smyrin Bakery"),
      ).toBe(true);
    }
  });

  it("re-voices an allowlisted incoming edge subject-first (Smyrin Bakery)", () => {
    expect(
      contextualizeRelationshipForEditorial({
        statement: "Wendy Smyrin is the owner of Smyrin Bakery.",
        direction: "incoming",
        predicate: "owns_or_operates",
        relatedTopicName: "Wendy Smyrin",
        subjectName: "Smyrin Bakery",
        safeInverse: true,
      }),
    ).toEqual({
      statement: "Smyrin Bakery is owned or operated by Wendy Smyrin.",
      contextual: false,
    });
    // "0" fallback: the same edge stays a contextual mention.
    expect(
      contextualizeRelationshipForEditorial({
        statement: "Wendy Smyrin is the owner of Smyrin Bakery.",
        direction: "incoming",
        predicate: "owns_or_operates",
        relatedTopicName: "Wendy Smyrin",
        subjectName: "Smyrin Bakery",
        safeInverse: false,
      }),
    ).toEqual({
      statement:
        "Wendy Smyrin: Wendy Smyrin is the owner of Smyrin Bakery.",
      contextual: true,
    });
  });

  it("refuses to re-voice an edge whose prose never names the subject", () => {
    // The mis-resolved "a Cabinet" shape: the edge sentence talks about a
    // different referent entirely, so a fluent subject-first rendering would
    // launder a resolution error into an authoritative statement.
    expect(
      safeIncomingInverseStatement({
        statement: "Aguesid Negan is a member of the Conservative Party.",
        predicate: "owns_or_operates",
        relatedTopicName: "Aguesid Negan",
        subjectName: "a Cabinet",
      }),
    ).toBeNull();
  });

  it("default-denies classification and citizenship edges (fabrication class)", () => {
    // is_a stays contextual: "Beyonder" must not claim every Beyonder.
    expect(
      contextualizeRelationshipForEditorial({
        statement: "Klein Moretti is a Beyonder.",
        direction: "incoming",
        predicate: "is_a",
        relatedTopicName: "Klein Moretti",
        subjectName: "Beyonder",
        safeInverse: true,
      }),
    ).toEqual({
      statement: "Klein Moretti: Klein Moretti is a Beyonder.",
      contextual: true,
    });
    // The North Ward citizenship shape stays contextual and therefore gated.
    expect(
      contextualizeRelationshipForEditorial({
        statement:
          "Mara is a citizen of Orvale, North Ward, Orvale City.",
        direction: "incoming",
        predicate: "is_citizen_of",
        relatedTopicName: "Mara",
        subjectName: "North Ward",
        safeInverse: true,
      }),
    ).toEqual({
      statement:
        "Mara: Mara is a citizen of Orvale, North Ward, Orvale City.",
      contextual: true,
    });
  });

  it("rejects a geographic hierarchy invented from contextual citizenship", () => {
    expect(
      inventsDirectSubjectLocation(
        "North Ward is located inside Orvale City.",
        "North Ward",
        [
          {
            statement:
              "Mara is a citizen of Orvale, North Ward, Orvale City.",
            contextual: true,
          },
        ],
      ),
    ).toBe(true);
    expect(
      inventsDirectSubjectLocation(
        "North Ward is located inside Orvale City.",
        "North Ward",
        [
          {
            statement:
              "North Ward is located inside Orvale City.",
            contextual: false,
          },
        ],
      ),
    ).toBe(false);
  });

  it("rejects missing, duplicate, or unknown prose units", () => {
    expect(() =>
      bindEditorialRealizations(
        { realizations: [[0, "Only one unit."]] },
        [[4], [7]],
      ),
    ).toThrow("EDITORIAL_REALIZATION_CARDINALITY_INVALID");
    expect(() =>
      bindEditorialRealizations(
        {
          realizations: [
            [0, "First."],
            [0, "Duplicate."],
          ],
        },
        [[4], [7]],
      ),
    ).toThrow("EDITORIAL_REALIZATION_CARDINALITY_INVALID");
    expect(() =>
      bindEditorialRealizations(
        {
          realizations: [
            [0, "First."],
            [2, "Unknown."],
          ],
        },
        [[4], [7]],
      ),
    ).toThrow("EDITORIAL_REALIZATION_CARDINALITY_INVALID");
  });

  it("normalizes only exact equivalent grounding verdict envelopes", () => {
    expect(
      editorialGroundingVerificationSchema.parse({
        supported: true,
      }),
    ).toEqual({ supported: true });
    expect(editorialGroundingVerificationSchema.parse(true)).toEqual({
      supported: true,
    });
    expect(
      editorialGroundingVerificationSchema.parse("supported"),
    ).toEqual({ supported: true });
    expect(
      editorialGroundingVerificationSchema.parse("unsupported"),
    ).toEqual({ supported: false });
    expect(() =>
      editorialGroundingVerificationSchema.parse(
        "The summary seems supported.",
      ),
    ).toThrow();
  });

  it("parses batched grounding verdicts and coerces string supported", () => {
    expect(
      editorialGroundingBatchVerificationSchema.parse({
        verdicts: [
          { sentenceIndex: 0, supported: true },
          { sentenceIndex: 1, supported: "false" },
          { sentenceIndex: 2, supported: "supported" },
        ],
      }),
    ).toEqual({
      verdicts: [
        { sentenceIndex: 0, supported: true },
        { sentenceIndex: 1, supported: false },
        { sentenceIndex: 2, supported: true },
      ],
    });
  });
});

describe("contextual snapshot scheduling", () => {
  it("uses whole-name boundaries", () => {
    expect(
      readerTextMentionsName(
        "The Loen Kingdom enacted the Basic Education Law.",
        "Loen Kingdom",
      ),
    ).toBe(true);
    expect(readerTextMentionsName("He opened it.", "pen")).toBe(false);
    expect(readerTextMentionsName("A copper penny.", "pen")).toBe(false);
  });
});

describe("chapter-versioned entity presentations", () => {
  it("uses the model only for generic designations that may need context", () => {
    expect(
      needsGeneratedEntityPresentation({
        kind: "item",
        name: "brass revolver",
      }),
    ).toBe(true);
    expect(
      needsGeneratedEntityPresentation({
        kind: "document",
        name: "Quintessential Divination and Arcane Arts",
      }),
    ).toBe(false);
    expect(
      needsGeneratedEntityPresentation({
        kind: "person",
        name: "Klein Moretti",
      }),
    ).toBe(false);
    expect(
      needsGeneratedEntityPresentation({
        kind: "deity",
        name: "Evernight Goddess",
      }),
    ).toBe(false);
  });

  it("sentence-cases generic source names without inventing context", () => {
    expect(
      buildDeterministicEntityPresentation({
        name: "ink bottle",
        names: [
          {
            id: "name-1",
            text: "ink bottle",
            kind: "name",
            chapter: 1,
          },
        ],
      }),
    ).toEqual({
      title: "Ink bottle",
      shortDescription: null,
      titleKind: "normalized",
      sourceNameIds: ["name-1"],
      claimIds: [],
    });
  });

  it("prefers the heading row as the provisional-title fallback source", () => {
    const rows = [
      {
        id: "name-early",
        text: "his mother",
        kind: "provisional",
        chapter: 1,
      },
      {
        id: "name-heading",
        text: "Klein's mother",
        kind: "provisional",
        chapter: 1,
      },
    ];
    expect(
      selectPresentationFallbackName(rows, "Klein's mother")?.id,
    ).toBe("name-heading");
    // No exact heading row: earliest visible row (query order) wins.
    expect(
      selectPresentationFallbackName(rows, "Klein's Mother")?.id,
    ).toBe("name-early");
    expect(selectPresentationFallbackName([], "Klein's mother")).toBeNull();
  });

  it("deterministic builder cites the provisional fallback row", () => {
    // The SNAPSHOT_PROVISIONAL_TITLE fallback hands the heading's own
    // designation row to the presentation path; the deterministic builder
    // must carry the row id (publication throws on empty sourceNameIds).
    expect(
      buildDeterministicEntityPresentation({
        name: "Klein's mother",
        names: [
          {
            id: "name-heading",
            text: "Klein's mother",
            kind: "provisional",
            chapter: 1,
          },
        ],
      }),
    ).toEqual({
      title: "Klein's mother",
      shortDescription: null,
      titleKind: "attested",
      sourceNameIds: ["name-heading"],
      claimIds: [],
    });
  });

  it("gates the writer's claim slate through the planner's ownable rule", () => {
    const base = {
      kind: "observation" as const,
      quote: null,
      status: "confirmed",
      importance: "notable",
    };
    // Genuinely foreign: the subject is merely listed inside another topic's
    // fact — exactly the claim shape that must never supply a contextual
    // title's "distinguishing attribute".
    const foreign = {
      ...base,
      id: "foreign",
      chapter: 3,
      contextual: true,
      statement: "Mara: Mara kept her letters beside a brass key.",
      mentionSourceName: "Mara",
    };
    const ownedEarly = {
      ...base,
      id: "owned-early",
      chapter: 1,
      statement: "The brass key opens the sailor's chest.",
    };
    const ownedLate = {
      ...base,
      id: "owned-late",
      chapter: 3,
      statement: "The brass key is engraved with an anchor.",
    };
    const claims = [foreign, ownedEarly, ownedLate];
    // Foreign-subject claims are filtered out; list order is preserved.
    expect(presentationEligibleClaims(claims, "brass key", true)).toEqual([
      ownedEarly,
      ownedLate,
    ]);
    // An owned slate passes unchanged.
    expect(
      presentationEligibleClaims([ownedEarly, ownedLate], "brass key", true),
    ).toEqual([ownedEarly, ownedLate]);
    // Empty-after-filter falls back to the unfiltered slate: a contextual
    // title with a weak (foreign-perspective) attribute beats the writer
    // failing its contract against zero eligible claims and collapsing to
    // the generic deterministic fallback title.
    expect(presentationEligibleClaims([foreign], "brass key", true)).toEqual([
      foreign,
    ]);
    // "0" A/B arm is byte-identical: the exact input array, untouched.
    expect(presentationEligibleClaims(claims, "brass key", false)).toBe(
      claims,
    );
  });

  it("curated directive fires for a provisional-only names list", () => {
    // For any non-empty names pool generateEntityPresentation takes the
    // curated early-return, so a provisional-only entity publishes under the
    // RAW row text (no sentence-casing — "stack of books" stays lowercase).
    // The title is reader-inert today (headings come from
    // selectReaderDesignation); this pins the branch that actually runs.
    const directive = selectReaderPresentationDirective("lotm", 1, [
      {
        id: "name-heading",
        text: "stack of books",
        chapter: 1,
        kind: "provisional",
      },
    ]);
    expect(directive?.sourceName).toMatchObject({
      id: "name-heading",
      text: "stack of books",
    });
  });

  it("reuses a presentation only when reader-visible content is unchanged", () => {
    const presentation = {
      title: "Ink bottle with an embossed angel pattern",
      shortDescription: "A black container.",
      titleKind: "contextual",
    };
    expect(
      entityPresentationContentEqual(presentation, {
        ...presentation,
      }),
    ).toBe(true);
    expect(
      entityPresentationContentEqual(presentation, {
        ...presentation,
        title: "Ink bottle",
      }),
    ).toBe(false);
  });

  it("hashes the complete semantic input independently of generated IDs and order", () => {
    const base = {
      entityId: "entity-1",
      chapter: 3,
      names: [
        {
          id: "name-a",
          text: "Arbor",
          kind: "name",
          chapter: 1,
        },
        {
          id: "name-b",
          text: "Old Arbor",
          kind: "alias",
          chapter: 3,
        },
      ],
      claims: [
        {
          id: "claim-a",
          kind: "observation" as const,
          chapter: 1,
          statement: "Arbor is a city.",
          quote: "Arbor was a city",
          status: "observed",
          importance: "notable",
        },
        {
          id: "claim-b",
          kind: "relationship" as const,
          chapter: 3,
          statement: "Arbor is within a county.",
          quote: "Arbor in the county",
          status: "observed",
          importance: "context",
        },
      ],
    };
    const regenerated = {
      ...base,
      names: [...base.names]
        .reverse()
        .map((name, index) => ({ ...name, id: `new-name-${index}` })),
      claims: [...base.claims]
        .reverse()
        .map((claim, index) => ({ ...claim, id: `new-claim-${index}` })),
    };

    expect(editorialSourceStateHash(regenerated)).toBe(
      editorialSourceStateHash(base),
    );
  });

  it("invalidates only projections whose complete inputs changed", () => {
    const input = {
      entityId: "entity-1",
      name: "notebook",
      kind: "document",
      chapter: 2,
      names: [
        {
          id: "name-1",
          text: "notebook",
          kind: "name",
          chapter: 1,
        },
      ],
      claims: [
        {
          id: "claim-1",
          kind: "observation" as const,
          chapter: 2,
          statement: "The notebook contains handwriting.",
          quote: null,
          status: "observed",
          importance: "notable",
        },
      ],
      previousSummary: "A notebook is present.",
      previousKeyPoints: [],
    };
    const changedContinuity = {
      ...input,
      previousSummary: "A notebook is on a desk.",
    };

    expect(
      editorialProjectionInputHash(
        input,
        entityArticleProjection,
        "compiler-a",
      ),
    ).not.toBe(
      editorialProjectionInputHash(
        changedContinuity,
        entityArticleProjection,
        "compiler-a",
      ),
    );
    expect(
      editorialProjectionInputHash(
        input,
        entityPresentationProjection,
        "compiler-a",
      ),
    ).toBe(
      editorialProjectionInputHash(
        changedContinuity,
        entityPresentationProjection,
        "compiler-a",
      ),
    );
    expect(
      editorialProjectionInputHash(
        input,
        entityPresentationProjection,
        "compiler-a",
      ),
    ).not.toBe(
      editorialProjectionInputHash(
        input,
        entityPresentationProjection,
        "compiler-b",
      ),
    );
  });

});

describe("editorial claim deduplication", () => {
  it("keeps one same-chapter paraphrase while preserving uncertainty", () => {
    const base = {
      kind: "observation" as const,
      chapter: 3,
      quote: null,
      status: "observed",
      importance: "notable",
    };
    const claims = deduplicateEditorialClaims([
      {
        ...base,
        id: "claim-1",
        statement:
          "The ancient language of Feysac is considered the origin of all languages in the Northern Continent.",
      },
      {
        ...base,
        id: "claim-2",
        statement:
          "The ancient language of Feysac is the origin of all languages in the Northern Continent.",
      },
      {
        ...base,
        id: "claim-3",
        status: "claimed",
        statement:
          "The ancient language of Feysac is claimed to be the origin of all languages in the Northern Continent.",
      },
    ]);

    expect(claims.map((claim) => claim.id)).toEqual([
      "claim-1",
      "claim-3",
    ]);
  });

  it("collapses perception-framed copies of the same scene fact", () => {
    const base = {
      kind: "observation" as const,
      chapter: 1,
      quote: null,
      status: "observed",
      importance: "context",
    };
    const claims = deduplicateEditorialClaims([
      {
        ...base,
        id: "claim-1",
        statement:
          "A stack of approximately eight books is to the left of the notebook.",
      },
      {
        ...base,
        id: "claim-2",
        statement:
          "Zhou Mingrui saw a stack of about eight books to the left of the notebook.",
      },
    ]);

    expect(claims).toHaveLength(1);
  });

  it("collapses same-chapter prose duplicates while retaining stronger certainty", () => {
    const claims = deduplicateEditorialClaimsForProse([
      {
        id: "deduced",
        kind: "observation",
        chapter: 4,
        statement: "One crown is equivalent to twenty soli.",
        quote: null,
        status: "deduced",
        importance: "notable",
      },
      {
        id: "confirmed",
        kind: "structured_detail",
        chapter: 4,
        statement: "A crown is equivalent to twenty soli.",
        quote: null,
        status: "confirmed",
        importance: "notable",
      },
    ]);

    expect(claims.map((claim) => claim.id)).toEqual(["confirmed"]);
  });

  it("does not equate an acquisition event with an ownership state", () => {
    const claims = deduplicateEditorialClaimsForProse([
      {
        id: "purchase",
        kind: "observation",
        chapter: 2,
        statement:
          "Klein Moretti previously purchased a book titled Quintessential Divination and Arcane Arts of the Qin and Han Dynasty at an old bookstore.",
        quote: null,
        status: "observed",
        importance: "notable",
      },
      {
        id: "ownership",
        kind: "relationship",
        chapter: 2,
        statement:
          "Klein Moretti owns a book titled Quintessential Divination and Arcane Arts of the Qin and Han Dynasty.",
        quote: null,
        status: "confirmed",
        importance: "notable",
      },
    ]);

    expect(claims.map((claim) => claim.id)).toEqual([
      "purchase",
      "ownership",
    ]);
  });

  it("does not let a long artifact title collapse different properties", () => {
    const claims = deduplicateEditorialClaimsForProse([
      {
        id: "binding",
        kind: "observation",
        chapter: 2,
        statement:
          "The book Quintessential Divination and Arcane Arts of the Qin and Han Dynasty is thread-bound.",
        quote: null,
        status: "observed",
        importance: "notable",
      },
      {
        id: "script",
        kind: "observation",
        chapter: 2,
        statement:
          "The book Quintessential Divination and Arcane Arts of the Qin and Han Dynasty uses vertical script.",
        quote: null,
        status: "observed",
        importance: "notable",
      },
    ]);

    expect(claims.map((claim) => claim.id)).toEqual([
      "binding",
      "script",
    ]);
  });

  it("consolidates repeated facts in cumulative prose but preserves chronology", () => {
    const claims = [
      {
        id: "chapter-2",
        kind: "relationship" as const,
        chapter: 2,
        statement: "Benson is Klein Moretti's elder brother.",
        quote: null,
        status: "confirmed",
        importance: "notable",
      },
      {
        id: "chapter-3",
        kind: "relationship" as const,
        chapter: 3,
        statement: "Benson is Klein's elder brother.",
        quote: null,
        status: "confirmed",
        importance: "notable",
      },
    ];

    expect(deduplicateEditorialClaims(claims)).toHaveLength(2);
    expect(deduplicateEditorialClaimsForProse(claims)).toHaveLength(1);
  });
});

describe("deterministic editorial fallback", () => {
  it("orients a provable sparse sales statement around its subject", () => {
    const article = buildDeterministicEditorialArticle({
      entityId: "topic",
      name: "lemon cakes",
      kind: "item",
      chapter: 4,
      names: [
        {
          id: "name-1",
          text: "lemon cakes",
          kind: "name",
          chapter: 4,
        },
      ],
      needsSnapshot: true,
      needsPresentation: true,
      previousSummary: null,
      previousKeyPoints: [],
      currentClaimIds: ["claim-1"],
      claims: [
        {
          id: "claim-1",
          kind: "observation",
          chapter: 4,
          statement: "The bakery sells lemon cakes.",
          quote: "some lemon cakes for sale at the bakery",
          status: "observed",
          importance: "context",
        },
      ],
    });

    expect(article.summary.text).toBe(
      "Lemon cakes are sold by the bakery.",
    );
    expect(article.chapterUpdate[0]?.text).toBe(
      "Lemon cakes are sold by the bakery.",
    );
  });

  it("proves exact validated claim composition without another model verdict", () => {
    const input = {
      entityId: "entity-1",
      name: "Arbor",
      kind: "place",
      chapter: 4,
      names: [
        {
          id: "name-1",
          text: "Arbor",
          kind: "name",
          chapter: 4,
        },
      ],
      needsSnapshot: true,
      needsPresentation: true,
      previousSummary: null,
      previousKeyPoints: [],
      currentClaimIds: ["claim-1", "claim-2"],
      claims: [
        {
          id: "claim-1",
          kind: "observation" as const,
          chapter: 4,
          statement: "Arbor is a southern nation.",
          quote: null,
          status: "deduced",
          importance: "context",
        },
        {
          id: "claim-2",
          kind: "relationship" as const,
          chapter: 4,
          statement: "A ruler placed Arbor under his protection.",
          quote: null,
          status: "confirmed",
          importance: "notable",
        },
      ],
    };
    const article = buildDeterministicEditorialArticle(input);

    expect(article.summary.text.startsWith("Arbor is")).toBe(true);
    expect(
      deterministicChapterUpdatesAreSafe(
        input,
        article.chapterUpdate,
      ),
    ).toBe(true);
    expect(
      deterministicChapterUpdatesAreSafe(input, [
        {
          ...article.chapterUpdate[0]!,
          text: "Arbor is prosperous.",
        },
      ]),
    ).toBe(false);
    expect(deterministicEditorialFallbackIsSafe(input, article)).toBe(
      true,
    );
    expect(
      deterministicEditorialFallbackIsSafe(input, {
        ...article,
        summary: {
          ...article.summary,
          text: `${article.summary.text} It is prosperous.`,
        },
      }),
    ).toBe(false);
    expect(
      deterministicEditorialFallbackFailure(input, {
        ...article,
        summary: {
          ...article.summary,
          text: `${article.summary.text} It is prosperous.`,
        },
      }),
    ).toBe("SUMMARY_NOT_EXACT");
  });

  it("deduplicates fallback prose without discarding core citations", () => {
    const input = {
      entityId: "entity-1",
      name: "Arbor",
      kind: "place",
      chapter: 4,
      names: [
        {
          id: "name-1",
          text: "Arbor",
          kind: "name",
          chapter: 4,
        },
      ],
      needsSnapshot: true,
      needsPresentation: false,
      previousSummary: null,
      previousKeyPoints: [],
      currentClaimIds: ["claim-1", "claim-2"],
      claims: [
        {
          id: "claim-1",
          kind: "observation" as const,
          chapter: 4,
          statement: "Arbor is a southern nation.",
          quote: null,
          status: "confirmed",
          importance: "notable",
        },
        {
          id: "claim-2",
          kind: "observation" as const,
          chapter: 4,
          statement:
            "Arbor is a southern nation under a ruler's protection.",
          quote: null,
          status: "confirmed",
          importance: "notable",
        },
      ],
    };
    const article = buildDeterministicEditorialArticle(input, [
      "claim-1",
      "claim-2",
    ]);

    expect(article.summary.text).toBe(
      "Arbor is a southern nation under a ruler's protection.",
    );
    expect(article.summary.claimIds).toEqual([
      "claim-1",
      "claim-2",
    ]);
    expect(deterministicEditorialFallbackFailure(input, article)).toBe(
      null,
    );
  });

  it("keeps quotation-bearing claims in the chapter log but out of a viable lead", () => {
    const input = {
      entityId: "language",
      name: "Hermes language",
      kind: "language",
      chapter: 1,
      names: [
        {
          id: "name-1",
          text: "Hermes language",
          kind: "name",
          chapter: 1,
        },
      ],
      needsSnapshot: true,
      needsPresentation: true,
      previousSummary: null,
      previousKeyPoints: [],
      currentClaimIds: ["use", "inscription"],
      claims: [
        {
          id: "use",
          kind: "observation" as const,
          chapter: 1,
          statement:
            "The Hermes language is often found in ancient mausoleums related to rituals and prayers.",
          quote: "the Hermes language often found in ancient mausoleums",
          status: "claimed",
          importance: "notable",
        },
        {
          id: "inscription",
          kind: "observation" as const,
          chapter: 1,
          statement:
            "The notebook text written in the Hermes language says, “Everyone will die, including me.”",
          quote: "The dark ink said: “Everyone will die, including me.”",
          status: "observed",
          importance: "critical",
        },
      ],
    };

    const article = buildDeterministicEditorialArticle(input, [
      "use",
      "inscription",
    ]);

    expect(article.summary.claimIds).toEqual(["use"]);
    expect(article.summary.text).not.toContain("Everyone will die");
    expect(article.chapterUpdate.map((item) => item.claimIds)).toEqual([
      ["use"],
      ["inscription"],
    ]);
    expect(deterministicEditorialFallbackFailure(input, article)).toBe(
      null,
    );
  });

  it("preserves distinct place relations despite repeated entity names", () => {
    const claims = [
      {
        id: "origin",
        kind: "relationship" as const,
        chapter: 1,
        statement: "Klein Moretti is from the City of Tingen.",
        quote: null,
        status: "confirmed",
        importance: "notable",
      },
      {
        id: "residence",
        kind: "relationship" as const,
        chapter: 1,
        statement: "Klein Moretti lives in the City of Tingen.",
        quote: null,
        status: "confirmed",
        importance: "notable",
      },
      {
        id: "citizenship",
        kind: "relationship" as const,
        chapter: 1,
        statement:
          "Klein Moretti is a citizen of the City of Tingen in Awwa County.",
        quote: null,
        status: "confirmed",
        importance: "notable",
      },
    ];
    const input = {
      entityId: "tingen",
      name: "City of Tingen",
      kind: "place",
      chapter: 1,
      names: [],
      needsSnapshot: true,
      needsPresentation: false,
      previousSummary: null,
      previousKeyPoints: [],
      currentClaimIds: claims.map((claim) => claim.id),
      claims,
    };

    const article = buildDeterministicEditorialArticle(input);

    expect(article.summary.claimIds).toEqual([
      "origin",
      "residence",
      "citizenship",
    ]);
    expect(
      hasRepetitiveArticleProse(article.summary.text),
    ).toBe(true);
    expect(deterministicEditorialFallbackFailure(input, article)).toBe(
      null,
    );
  });

  it("summarizes from an entity's own claims and excludes contextual foreign mentions", () => {
    // Reader mis-attribution regression: a deterministic summary must be built
    // only from claims genuinely about the subject, never from a foreign
    // name-mention (Klein's recommendation-letter fact that merely names
    // Backlund University). The owned charter claim summarizes it; the mention
    // does not leak in.
    const input = {
      entityId: "backlund-university",
      name: "Backlund University",
      kind: "organization",
      chapter: 3,
      names: [],
      needsSnapshot: true,
      needsPresentation: false,
      previousSummary: null,
      previousKeyPoints: [],
      currentClaimIds: ["charter"],
      claims: [
        {
          id: "charter",
          kind: "observation" as const,
          chapter: 3,
          statement:
            "Backlund University is a prestigious institution located in Backlund.",
          quote: null,
          status: "confirmed",
          importance: "notable",
        },
        {
          id: "recommendation",
          kind: "observation" as const,
          chapter: 3,
          statement:
            "Klein Moretti: Klein had received a recommendation letter for Backlund University.",
          quote: null,
          status: "confirmed",
          importance: "notable",
          contextual: true,
        },
      ],
    };

    const article = buildDeterministicEditorialArticle(input);

    expect(article.summary.claimIds).toEqual(["charter"]);
    expect(article.summary.text).not.toMatch(/recommendation letter/);
  });

  it("does not fabricate a summary for an entity with only contextual claims", () => {
    // North Ward is known only through Mara's citizenship/origin (all contextual).
    // Such an entity is not projected: the builder refuses rather than summarize a
    // place from another person's facts. The reader renders its relationships
    // under overviewStatus: "evidence_fallback" instead. This is the same class as
    // the Masin / Lanti Wine mis-attributions.
    const input = {
      entityId: "north-ward",
      name: "North Ward",
      kind: "place",
      chapter: 1,
      names: [],
      needsSnapshot: true,
      needsPresentation: false,
      previousSummary: null,
      previousKeyPoints: [],
      currentClaimIds: ["citizenship", "origin"],
      claims: [
        {
          id: "citizenship",
          kind: "relationship" as const,
          chapter: 1,
          statement:
            "Mara: Mara is a citizen of Orvale, North Ward, Orvale City.",
          quote: null,
          status: "confirmed",
          importance: "notable",
          contextual: true,
        },
        {
          id: "origin",
          kind: "structured_detail" as const,
          chapter: 1,
          statement: "Mara: Mara is from North Ward.",
          quote: null,
          status: "confirmed",
          importance: "notable",
          contextual: true,
        },
      ],
    };

    expect(() => buildDeterministicEditorialArticle(input)).toThrow(
      "SNAPSHOT_CURRENT_CLAIMS_MISSING",
    );
  });

  it("classifies ownable vs foreign contextual claims", () => {
    const base = {
      id: "c",
      kind: "observation" as const,
      chapter: 1,
      quote: null,
      status: "confirmed",
      importance: "notable",
      contextual: true,
    };
    // Genuinely foreign: the subject is merely listed inside another topic's fact.
    expect(
      isOwnableEditorialClaim(
        {
          ...base,
          statement:
            "Grain Act: Under the Grain Act, grain imports from Southern nations such as Masin cease.",
        },
        "Masin",
      ),
    ).toBe(false);
    // Subject-defining incoming relationship: legitimately about the subject.
    expect(
      isOwnableEditorialClaim(
        { ...base, statement: "The Hanged Man is a Beyonder." },
        "The Hanged Man",
      ),
    ).toBe(true);
    // Same-named sibling mention (identity-fragmentation artifact).
    expect(
      isOwnableEditorialClaim(
        {
          ...base,
          statement:
            "Rozanne: Rozanne has been with the Nighthawks for five years.",
          mentionSourceName: "Rozanne",
        },
        "Rozanne",
      ),
    ).toBe(true);
    // Owned claims always qualify.
    expect(
      isOwnableEditorialClaim(
        { ...base, contextual: undefined, statement: "Anything." },
        "Anything",
      ),
    ).toBe(true);
  });

  it("regenerates a zero-snapshot entity from its latest ownable claims only", () => {
    const base = {
      kind: "observation" as const,
      quote: null,
      status: "confirmed",
      importance: "notable",
    };
    const claims = [
      { ...base, id: "early", chapter: 3, statement: "Daly is a Nighthawk." },
      {
        ...base,
        id: "latest",
        chapter: 7,
        statement: "Daly is a Spirit Medium.",
      },
      // Foreign contextual claim in the latest chapter: never ownable, never
      // justifies the regeneration.
      {
        ...base,
        id: "foreign",
        chapter: 7,
        contextual: true,
        statement:
          "Grain Act: Under the Grain Act, officials such as Daly convene.",
      },
    ];
    // The owed boundary is the latest chapter holding an ownable claim.
    expect(zeroSnapshotRecoveryClaimIds(claims, "Daly", true)).toEqual([
      "latest",
    ]);
    // No ownable claim in any chapter: the entity stays unprojected — the
    // fabricated-from-foreign-mentions gate survives the recovery path.
    expect(
      zeroSnapshotRecoveryClaimIds(
        claims.filter((claim) => claim.id === "foreign"),
        "Daly",
        true,
      ),
    ).toEqual([]);
    // Gate off ("0" A/B arm semantics): contextual claims count again.
    expect(
      zeroSnapshotRecoveryClaimIds(claims, "Daly", false).sort(),
    ).toEqual(["foreign", "latest"]);
  });

  it("builds an overview from a subject-defining contextual claim (incoming relationship)", () => {
    // The-Hanged-Man class: every claim is contextual, but subject-defining
    // incoming relationships are ownable and must ground the overview.
    const article = buildDeterministicEditorialArticle({
      entityId: "hanged-man",
      name: "The Hanged Man",
      kind: "person",
      chapter: 9,
      names: [],
      needsSnapshot: true,
      needsPresentation: false,
      previousSummary: null,
      previousKeyPoints: [],
      currentClaimIds: ["beyonder"],
      claims: [
        {
          id: "beyonder",
          kind: "relationship" as const,
          chapter: 9,
          statement: "The Hanged Man is a Beyonder.",
          quote: null,
          status: "confirmed",
          importance: "notable",
          contextual: true,
        },
      ],
    });
    expect(article.summary.claimIds).toEqual(["beyonder"]);
  });

  it("falls back to the raw current claim when prose dedup collapses it into an older duplicate", () => {
    // Ma'am Daly ch22 regression: the only current claim near-duplicates an
    // older, higher-importance claim; cross-chapter prose dedup collapses it
    // and the builder previously threw SNAPSHOT_CURRENT_CLAIMS_MISSING.
    const article = buildDeterministicEditorialArticle({
      entityId: "daly",
      name: "Ma'am Daly",
      kind: "person",
      chapter: 22,
      names: [],
      needsSnapshot: true,
      needsPresentation: false,
      previousSummary: null,
      previousKeyPoints: [],
      currentClaimIds: ["current"],
      claims: [
        {
          id: "older",
          kind: "observation" as const,
          chapter: 14,
          statement: "Daly is the Spirit Medium.",
          quote: null,
          status: "confirmed",
          importance: "critical",
        },
        {
          id: "current",
          kind: "observation" as const,
          chapter: 22,
          statement: "Ma'am Daly is the Spirit Medium.",
          quote: null,
          status: "confirmed",
          importance: "notable",
        },
      ],
    });
    expect(
      article.chapterUpdate.some((point) =>
        point.claimIds.includes("current"),
      ),
    ).toBe(true);
  });

  it("never lets a contextual duplicate replace an owned claim", () => {
    // Lady Florena regression: a longer foreign-perspective near-duplicate must
    // not swallow the entity's only owned fact.
    const article = buildDeterministicEditorialArticle({
      entityId: "florena",
      name: "Lady Florena",
      kind: "person",
      chapter: 21,
      names: [],
      needsSnapshot: true,
      needsPresentation: false,
      previousSummary: null,
      previousKeyPoints: [],
      currentClaimIds: ["owned"],
      claims: [
        {
          id: "owned",
          kind: "observation" as const,
          chapter: 21,
          statement: "Lady Florena attended a grand New Year Gala.",
          quote: null,
          status: "confirmed",
          importance: "notable",
        },
        {
          id: "foreign",
          kind: "observation" as const,
          chapter: 21,
          statement:
            "Emperor Roselle: Lady Florena attended a grand New Year Gala at the winter palace.",
          quote: null,
          status: "confirmed",
          importance: "notable",
          contextual: true,
        },
      ],
    });
    expect(article.summary.claimIds).toContain("owned");
  });

  it("does not treat lexical distance from validated evidence as a quality metric", () => {
    const input = {
      entityId: "language",
      name: "Hermes language",
      kind: "language",
      chapter: 1,
      names: [
        {
          id: "name-1",
          text: "Hermes language",
          kind: "name",
          chapter: 1,
        },
      ],
      needsSnapshot: true,
      needsPresentation: false,
      previousSummary: null,
      previousKeyPoints: [],
      currentClaimIds: ["use"],
      claims: [
        {
          id: "use",
          kind: "observation" as const,
          chapter: 1,
          statement:
            "The Hermes language is often found in ancient mausoleums related to rituals and prayers.",
          quote:
            "the Hermes language often found in ancient mausoleums related to rituals and prayers",
          status: "claimed",
          importance: "notable",
        },
      ],
    };

    const article = buildDeterministicEditorialArticle(input);

    expect(deterministicEditorialFallbackFailure(input, article)).toBe(
      null,
    );
  });
});

describe("editorial prose quality", () => {
  it("removes model-local citation markers without changing prose", () => {
    const generated =
      "The Hermes language is used in a notebook. [1] Klein studied it. [0, 2]";
    expect(hasInternalCitationMarkers(generated)).toBe(true);
    expect(stripInternalCitationMarkers(generated)).toBe(
      "The Hermes language is used in a notebook. Klein studied it.",
    );
    expect(
      hasInternalCitationMarkers(
        "The Hermes language is used in a notebook.",
      ),
    ).toBe(false);
  });

  it("recognizes a bounded identity alias as a definition-first appositive", () => {
    expect(
      statementDefinesSubject(
        "Oren, also known as Rowan, is a historian in Arbor.",
        "Oren",
      ),
    ).toBe(true);
    expect(
      hasDefinitionFirstEditorialLead(
        "Oren, the identity of Rowan, is a historian in Arbor.",
        "Oren",
        ["Oren is the identity of Rowan."],
      ),
    ).toBe(true);
    expect(
      hasDefinitionFirstEditorialLead(
        "Klein Moretti, who is the identity of Zhou Mingrui, is a citizen of the Loen Kingdom.",
        "Klein Moretti",
        ["Klein Moretti is the identity of Zhou Mingrui."],
      ),
    ).toBe(true);
  });

  it("keeps direct quotations in evidence rather than encyclopedia leads", () => {
    expect(
      hasDirectQuotation(
        "The notebook says “Everyone will die.”",
      ),
    ).toBe(true);
    expect(
      hasDirectQuotation(
        "The notebook contains a fatalistic message.",
      ),
    ).toBe(false);
    expect(
      hasDirectQuotation(
        "Melissa studies in Tingen Technical School’s Steam and Machinery department.",
      ),
    ).toBe(false);
    expect(
      hasDirectQuotation(
        "The notebook contains ‘a fatalistic message.’",
      ),
    ).toBe(true);
  });

  it("removes quotation punctuation only from attested designations", () => {
    const normalized = stripAttestedQuotationMarks(
      "The ritual appears in ‘Quintessential Divination and Arcane Arts’ beside “an unsupported warning.”",
      [
        "The book Quintessential Divination and Arcane Arts contains the ritual.",
      ],
    );
    expect(normalized).toBe(
      "The ritual appears in Quintessential Divination and Arcane Arts beside “an unsupported warning.”",
    );
    expect(hasDirectQuotation(normalized)).toBe(true);
    expect(
      hasDirectQuotation(
        stripAttestedQuotationMarks(
          "The ritual appears in ‘Quintessential Divination and Arcane Arts’.",
          [
            "The book Quintessential Divination and Arcane Arts contains the ritual.",
          ],
        ),
      ),
    ).toBe(false);
  });

  it("requires a sparse contextual page to retain why the reader knows it", () => {
    const input = {
      entityId: "place-1",
      name: "Alder County",
      kind: "place",
      chapter: 1,
      names: [],
      needsSnapshot: true,
      needsPresentation: false,
      previousSummary: null,
      previousKeyPoints: [],
      currentClaimIds: ["claim-1"],
      claims: [
        {
          id: "claim-1",
          kind: "observation" as const,
          chapter: 1,
          statement:
            "Oren: Oren lives in Alder County in the Kingdom of Orvale.",
          quote: null,
          status: "confirmed",
          importance: "notable",
          contextual: true,
        },
      ],
    };
    expect(
      editorialSummaryUsesRequiredSparseContext(
        input,
        "Alder County is in the Kingdom of Orvale.",
      ),
    ).toBe(false);
    expect(
      editorialSummaryUsesRequiredSparseContext(
        input,
        "Alder County is where Oren lives in the Kingdom of Orvale.",
      ),
    ).toBe(true);
  });

  it("uses the validated standalone proposition as the chapter update", () => {
    const claim = {
      id: "feysac-origin",
      kind: "observation" as const,
      chapter: 1,
      statement:
        "The Feysac language is considered the source of all languages on the Northern Continent.",
      quote:
        "Feysac language—considered the source of all languages in the Northern Continent",
      status: "confirmed",
      importance: "notable",
    };
    const update = deterministicChapterUpdateText(
      claim,
      "Feysac language",
    );

    expect(update).toBe(
      "The Feysac language is considered the source of all languages on the Northern Continent.",
    );
  });

  it("requires a stable definition first when the claims provide one", () => {
    const claims = [
      "Benson is the elder brother of Klein Moretti.",
      "Benson's savings include several soli notes.",
    ];
    expect(
      hasDefinitionFirstEditorialLead(
        "Benson is the elder brother of Klein Moretti. His savings include several soli notes.",
        "Benson",
        claims,
      ),
    ).toBe(true);
    expect(
      hasDefinitionFirstEditorialLead(
        "Benson's savings include several soli notes. Benson is the elder brother of Klein Moretti.",
        "Benson",
        claims,
      ),
    ).toBe(false);
    expect(
      hasDefinitionFirstEditorialLead(
        "The term sounds like tarot cards on Earth. Earth is mentioned in the comparison.",
        "Earth",
        [
          "On Earth, tarot cards are used for divination.",
          "On Earth, the temperature is below thirty degrees.",
        ],
      ),
    ).toBe(true);
    expect(
      hasDefinitionFirstEditorialLead(
        "Mr. Franky is a landlord who closely monitors water usage.",
        "Mr. Franky",
        ["Mr. Franky is a landlord."],
      ),
    ).toBe(true);
    expect(
      hasDefinitionFirstEditorialLead(
        "Klein Moretti, the identity of Zhou Mingrui, is a citizen of the Loen Kingdom residing in Tingen.",
        "Klein Moretti",
        ["Klein Moretti is the identity of Zhou Mingrui."],
      ),
    ).toBe(true);
  });

  it("does not mistake a subject's episodic property for its definition", () => {
    const name = "silver vine-leaf pocket watch";
    expect(
      statementDefinesSubject(
        "The silver vine-leaf pocket watch is a second-hand item that occasionally malfunctions.",
        name,
      ),
    ).toBe(true);
    expect(
      statementDefinesSubject(
        "The silver vine-leaf pocket watch's second hand was not moving.",
        name,
      ),
    ).toBe(false);

    const claims = [
      {
        id: "claim-action",
        kind: "observation" as const,
        chapter: 3,
        statement:
          "The silver vine-leaf pocket watch's second hand was not moving when Zhou Mingrui looked at it.",
        quote: null,
        status: "observed",
        importance: "notable",
      },
      {
        id: "claim-definition",
        kind: "structured_detail" as const,
        chapter: 3,
        statement:
          "The silver vine-leaf pocket watch is a second-hand item that occasionally malfunctions.",
        quote: null,
        status: "observed",
        importance: "notable",
      },
    ];
    const input = {
      entityId: "watch-1",
      name,
      kind: "item",
      chapter: 3,
      names: [
        {
          id: "name-watch",
          text: name,
          kind: "name",
          chapter: 3,
        },
      ],
      needsSnapshot: true,
      needsPresentation: true,
      previousSummary: null,
      previousKeyPoints: [],
      currentClaimIds: claims.map((claim) => claim.id),
      claims,
    };
    const article = buildDeterministicEditorialArticle(input);

    expect(article.summary.text).toMatch(
      /^The silver vine-leaf pocket watch is a second-hand item/u,
    );
    expect(deterministicEditorialFallbackIsSafe(input, article)).toBe(
      true,
    );
  });

  it("detects duplicate facts and repeated sentence frames", () => {
    expect(
      hasRepetitiveArticleProse(
        "The copper penny circulated after King George III ascended. The copper penny was circulated after King George III took the throne.",
      ),
    ).toBe(true);
    expect(
      hasRepetitiveArticleProse(
        "Melissa used inferior tea leaves to make tea. Melissa used about ten tea leaves for the drink.",
      ),
    ).toBe(false);
    expect(
      hasRepetitiveArticleProse(
        "Benson's savings include several notes, including two five-soli notes. Benson has two five-soli notes.",
      ),
    ).toBe(true);
  });

  it("allows related but distinct encyclopedia sentences", () => {
    expect(
      hasRepetitiveArticleProse(
        "Benson is Klein Moretti's elder brother. He works for an import and export company and helps support the family.",
      ),
    ).toBe(false);
  });

  it("recognizes ordinary singular and plural topic mentions", () => {
    expect(
      mentionsTopicName(
        "Copper pennies circulated after the ascension.",
        "copper penny",
      ),
    ).toBe(true);
  });

  it("rejects editorial scaffolding from reader prose", () => {
    expect(
      hasEditorialMetaProse(
        "Only one detail is known so far about Awwa County.",
      ),
    ).toBe(true);
    expect(
      hasEditorialMetaProse(
        "This chapter establishes: Klein is a citizen of Awwa County.",
      ),
    ).toBe(true);
    expect(
      hasEditorialMetaProse(
        "The text explicitly states that one designation became another, establishing a rename/evolution.",
      ),
    ).toBe(true);
    expect(
      hasEditorialMetaProse(
        "The text describes a political transition and the candidate profile identifies its successor.",
      ),
    ).toBe(true);
    expect(
      hasEditorialMetaProse(
        "Klein Moretti is a citizen of Awwa County.",
      ),
    ).toBe(false);
  });

  it("rejects transient scene state as an encyclopedia lead", () => {
    expect(
      hasEpisodicEditorialLead(
        "The brass revolver is covered in crimson light. It is a semi-regulated firearm kept in Klein's room.",
        "brass revolver",
        5,
      ),
    ).toBe(true);
    expect(
      hasEpisodicEditorialLead(
        "The brass revolver is a semi-regulated firearm kept in Klein's room.",
        "brass revolver",
        5,
      ),
    ).toBe(false);
    expect(
      hasEpisodicEditorialLead(
        "Awwa County is located in the Loen Kingdom.",
        "Awwa County",
        5,
        "place",
      ),
    ).toBe(false);
  });

  it("requires evidence-rich leads to orient the subject immediately", () => {
    expect(
      hasWeakEditorialLead(
        "Klein's possible suicide went unnoticed. Klein Moretti is a history graduate.",
        "Klein Moretti",
        8,
      ),
    ).toBe(true);
    expect(
      hasWeakEditorialLead(
        "Klein Moretti is a history graduate living in Tingen. He is trying to understand his circumstances.",
        "Klein Moretti",
        8,
      ),
    ).toBe(false);
    expect(
      hasWeakEditorialLead(
        "Klein's mentor recommended him to Backlund University.",
        "Backlund University",
        1,
      ),
    ).toBe(false);
  });

  it("keeps the encyclopedia lead compact enough to scan", () => {
    expect(maximumEditorialSummaryLength).toBe(900);
  });

  it("compacts a long lead only at complete sentence boundaries", () => {
    const longLead = [
      "Klein Moretti is a history graduate living in Tingen.",
      "He is Benson and Melissa's brother.",
      "He is currently trying to understand his circumstances.",
    ].join(" ");
    expect(compactEditorialSummary(longLead, 100)).toBe(
      "Klein Moretti is a history graduate living in Tingen. He is Benson and Melissa's brother.",
    );
  });
});

describe("editorial cache identity", () => {
  it("is stable across regenerated database and claim UUIDs", () => {
    const packet = (entityId: string, claimId: string) => ({
      subject: {
        entityId,
        name: "notebook",
        currentClaimIds: [claimId],
        claims: [
          {
            id: claimId,
            kind: "observation",
            chapter: 2,
            statement: "The notebook contains a fatalistic sentence.",
            quote: "Everyone will die, including me.",
            status: "observed",
            importance: "notable",
          },
        ],
      },
    });

    expect(
      stableEditorialCacheInput(
        packet(
          "26526569-67c5-42ce-adf8-9901dd309bff",
          "1ad88bf2-f13a-4bfe-911b-46556cbc5fe6",
        ),
      ),
    ).toEqual(
      stableEditorialCacheInput(
        packet(
          "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        ),
      ),
    );
  });
});

describe("deterministic editorial fallback", () => {
  it("preserves a validated content plan instead of re-ranking by narrative importance", () => {
    const input = {
      entityId: "topic",
      name: "Oren",
      kind: "person",
      chapter: 3,
      names: [
        {
          id: "name-1",
          text: "Oren",
          kind: "name",
          chapter: 3,
        },
      ],
      needsSnapshot: true,
      needsPresentation: true,
      previousSummary: null,
      previousKeyPoints: [],
      currentClaimIds: ["identity", "role", "injury"],
      claims: [
        {
          id: "injury",
          kind: "observation" as const,
          chapter: 3,
          statement: "Oren has a severe wound.",
          quote: "a severe wound",
          status: "observed",
          importance: "critical",
        },
        {
          id: "identity",
          kind: "relationship" as const,
          chapter: 3,
          statement: "Oren is Mara's elder brother.",
          quote: "Mara's elder brother, Oren",
          status: "observed",
          importance: "context",
        },
        {
          id: "role",
          kind: "observation" as const,
          chapter: 3,
          statement: "Oren works as an archivist.",
          quote: "worked as an archivist",
          status: "observed",
          importance: "notable",
        },
      ],
    };
    const article = buildDeterministicEditorialArticle(input, [
      "identity",
      "role",
    ]);
    expect(article.summary.claimIds).toEqual(["identity", "role"]);
    expect(article.summary.text).not.toContain("wound");
  });

  it("uses a self-contained claim directly for a sparse overview", () => {
    const article = buildDeterministicEditorialArticle({
      entityId: "topic",
      name: "Backlund University",
      kind: "organization",
      chapter: 3,
      names: [
        {
          id: "name-1",
          text: "Backlund University",
          kind: "name",
          chapter: 3,
        },
      ],
      needsSnapshot: true,
      needsPresentation: true,
      previousSummary: null,
      previousKeyPoints: [],
      currentClaimIds: ["claim-1"],
      claims: [
        {
          id: "claim-1",
          kind: "observation",
          chapter: 3,
          statement:
            "Klein's mentor gave him a recommendation letter for Backlund University.",
          quote:
            "His mentor had given him a recommendation letter for Backlund University.",
          status: "observed",
          importance: "notable",
        },
      ],
    });

    expect(article.summary.text).toBe(
      "Klein's mentor gave him a recommendation letter for Backlund University.",
    );
    expect(article.chapterUpdate[0]?.text).toBe(
      "Klein's mentor gave him a recommendation letter for Backlund University.",
    );
  });

  it("uses only cited claim prose and preserves uncertainty", () => {
    const article = buildDeterministicEditorialArticle({
      entityId: "topic",
      name: "wound",
      kind: "other",
      chapter: 2,
      names: [
        {
          id: "name-1",
          text: "wound",
          kind: "name",
          chapter: 2,
        },
      ],
      needsSnapshot: true,
      needsPresentation: true,
      previousSummary: null,
      previousKeyPoints: [],
      currentClaimIds: ["claim-1", "claim-2"],
      claims: [
        {
          id: "claim-1",
          kind: "observation",
          chapter: 2,
          statement: "The wound is visibly healing.",
          quote: "the discernible growth of flesh and blood",
          status: "observed",
          importance: "critical",
        },
        {
          id: "claim-2",
          kind: "observation",
          chapter: 2,
          statement:
            "Zhou Mingrui deduces the healing may be caused by transmigration.",
          quote: "The restorative effects that transmigration brings?",
          status: "deduced",
          importance: "notable",
        },
      ],
    });

    expect(article.summary.text).toContain("The wound is visibly healing.");
    expect(article.chapterUpdate[1]?.text).toBe(
      "Zhou Mingrui deduces the healing may be caused by transmigration.",
    );
    expect(article.chapterUpdate.flatMap((item) => item.claimIds)).toEqual([
      "claim-1",
      "claim-2",
    ]);
  });
});

describe("rich summary arms (EDITORIAL_RICH_SUMMARY)", () => {
  it("scales plan budgets with claim mass and preserves legacy at rich-off", () => {
    expect(editorialPlanBudgetsFor(400, false)).toEqual({
      selections: 6,
      core: 4,
    });
    expect(editorialPlanBudgetsFor(10, true)).toEqual({
      selections: 6,
      core: 4,
    });
    expect(editorialPlanBudgetsFor(80, true)).toEqual({
      selections: 9,
      core: 4,
    });
    expect(editorialPlanBudgetsFor(400, true)).toEqual({
      selections: 14,
      core: 4,
    });
    expect(editorialUnitClaimBound(false)).toBe(2);
    expect(editorialUnitClaimBound(true)).toBe(4);
    expect(editorialSummaryLengthCap(false)).toBe(900);
    expect(editorialSummaryLengthCap(true)).toBe(1_600);
  });

  it("groups up to four adjacent stable claims into one rich unit", () => {
    const selections = [0, 1, 2, 3, 4].map((claimIndex) => ({
      claimIndex,
      editorialClass: "stable" as const,
    }));
    expect(
      compileEditorialRealizationClaimGroups(selections, new Set()),
    ).toEqual([[0, 1], [2, 3], [4]]);
    expect(
      compileEditorialRealizationClaimGroups(selections, new Set(), 4),
    ).toEqual([[0, 1, 2, 3], [4]]);
  });

  it("accepts a multi-sentence unit realization within the rich cap only", () => {
    const twoSentences =
      "Klein joined the Nighthawks as a civilian clerk. He later became an official member while secretly convening the Tarot Club.";
    const padded = twoSentences + " Filler.".repeat(200);
    expect(
      bindEditorialRealizations(
        { realizations: [[0, twoSentences]] },
        [[0, 1]],
        editorialSummaryLengthCap(true),
      ).sentences[0]?.text,
    ).toBe(twoSentences);
    expect(() =>
      bindEditorialRealizations(
        { realizations: [[0, padded]] },
        [[0, 1]],
        editorialSummaryLengthCap(true),
      ),
    ).toThrow("EDITORIAL_REALIZATION_TOO_LONG");
  });

  it("keeps the legacy task strings byte-stable and the rich arms distinct", () => {
    expect(editorialPlanTask).toContain(
      "Rank up to eight nonredundant stable orientation candidates",
    );
    expect(editorialRealizationTask).toContain(
      "Return exactly one natural-language sentence for every unit",
    );
    expect(editorialPlanTaskRich).toContain(
      "select stable facts from its early, middle, and recent spans",
    );
    expect(editorialPlanTaskRich).toContain(
      "Stable facts carried by previousSummary remain summary-worthy",
    );
    expect(editorialRealizationTaskRich).toContain(
      "at most three short sentences when clarity requires",
    );
    expect(editorialRealizationTaskRich).toContain(
      "Do not merge, omit, or add units.",
    );
  });
});

describe("bounded planning slate (EDITORIAL_RICH_SUMMARY)", () => {
  const claim = (chapter: number, importance: string, id: string) => ({
    chapter,
    importance,
    id,
  });
  const deep = [
    ...Array.from({ length: 200 }, (_, i) => claim(1 + (i % 50), i % 7 === 0 ? "critical" : "context", `early-${i}`)),
    ...Array.from({ length: 200 }, (_, i) => claim(60 + (i % 40), i % 9 === 0 ? "notable" : "context", `mid-${i}`)),
    ...Array.from({ length: 200 }, (_, i) => claim(110 + (i % 45), "context", `late-${i}`)),
  ];

  it("returns small and legacy slates unchanged", () => {
    const small = deep.slice(0, 50);
    expect(boundEditorialPlanningSlate(small, true)).toEqual(small);
    const legacy = boundEditorialPlanningSlate(deep, false);
    expect(legacy).toHaveLength(deep.length);
    expect(legacy).toEqual(deep);
  });

  it("caps a deep slate with every chapter tercile represented, order preserved", () => {
    const bounded = boundEditorialPlanningSlate(deep, true);
    expect(bounded).toHaveLength(maximumEditorialPlanningSlate);
    const spanMin = 1;
    const span = Math.max(...deep.map((c) => c.chapter)) - spanMin;
    const terciles = new Set(
      bounded.map((c) => Math.min(2, Math.floor(((c.chapter - spanMin) / span) * 3))),
    );
    expect(terciles.size).toBe(3);
    // input order preserved: indexes in the original array are increasing
    const positions = bounded.map((c) => deep.indexOf(c));
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    // every critical early-span claim survives (importance stratification)
    const criticalEarly = deep.filter((c) => c.importance === "critical");
    expect(criticalEarly.every((c) => bounded.includes(c))).toBe(true);
    // deterministic
    expect(boundEditorialPlanningSlate(deep, true)).toEqual(bounded);
  });

  it("routes model salience: anchor and current claims always survive", () => {
    // Low-importance mid-span claims the PREVIOUS summary cited (the model's
    // own accumulated selections) and current-boundary claims must survive
    // the bound even though the fill policy would have dropped them.
    const anchors = new Set(["mid-3", "mid-11"]);
    const current = new Set(["late-7"]);
    const bounded = boundEditorialPlanningSlate(deep, true, {
      previousSummaryClaimIds: anchors,
      currentClaimIds: current,
    });
    expect(bounded).toHaveLength(maximumEditorialPlanningSlate);
    const ids = new Set(bounded.map((c) => c.id));
    expect(ids.has("mid-3")).toBe(true);
    expect(ids.has("mid-11")).toBe(true);
    expect(ids.has("late-7")).toBe(true);
    // order preserved and deterministic with anchors too
    const positions = bounded.map((c) => deep.indexOf(c));
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(
      boundEditorialPlanningSlate(deep, true, {
        previousSummaryClaimIds: anchors,
        currentClaimIds: current,
      }),
    ).toEqual(bounded);
  });
});
