import { describe, expect, it, vi } from "vitest";
import type { SourceBlock } from "../epub/contracts";
import type { ExtractionOutput } from "./contracts";
import type { Historian } from "./historian";
import type { ResolutionReviewAssignment } from "./identity-resolution";
import {
  buildChapterAssignmentReviewItems,
  buildDraftChapterAssignmentDecisions,
  materializeChapterAssignments,
  reviewChapterAssignments,
} from "./identity-review";
import {
  assertReviewedEntityKindDecisionSet,
  kindReviewPartitionComponents,
  projectComponentKindReviewPartition,
  reviewComponentKindsWithDegrade,
} from "./identity-review-kind";
import {
  acceptedIdentityComponentKindFingerprint,
  acceptedComponentKindReviewPartitionSchema,
  type AcceptedComponentKindReviewPartition,
  type ReviewedComponentKindDecision,
} from "./component-kind-review";
import type { AcceptedIdentityComparison } from "./identity-context";
import { assertAcceptedComponentKindBoundary } from "./component-kind-review-boundary";
import {
  entityKindEvidenceCitations,
  entityKindEvidenceKey,
} from "./ingest";
import { identityReviewTestConfig } from "./identity-review-test-support";

vi.mock("../lib/cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/cache")>();
  return {
    ...actual,
    cachedJsonArtifact: async <Output>(input: {
      schema: { parse: (value: unknown) => Output };
      generate: () => Promise<Output>;
    }) => ({
      value: input.schema.parse(await input.generate()),
      cacheHit: false,
    }),
  };
});

vi.mock("./ollama", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ollama")>();
  return { ...actual, structuredChat: vi.fn(actual.structuredChat) };
});

import { structuredChat } from "./ollama";

function block(id: string, order: number, text: string): SourceBlock {
  const startCodePoint = order * 1_000;
  return {
    id,
    order,
    kind: "paragraph",
    text,
    startCodePoint,
    endCodePoint: startCodePoint + [...text].length,
  };
}

const blocks: SourceBlock[] = [
  block("b1", 1, "Daly Simone examined the corpse beside the chapel."),
  block(
    "b2",
    2,
    "His father was a sergeant in the Imperial Army for a decade.",
  ),
  block("b3", 3, "The Nighthawks handled every supernatural incident."),
];

function assignment(input: {
  candidateId: string;
  ref: string;
  preferredName: string;
  blockId: string;
  evidenceQuote: string;
  nameKind?: "name" | "alias" | "title" | "translation" | "provisional";
  kind?: ExtractionOutput["entities"][number]["kind"];
  initialDecision?: ResolutionReviewAssignment["initialDecision"];
  priorCandidates?: ResolutionReviewAssignment["priorCandidates"];
}): ResolutionReviewAssignment {
  return {
    entity: {
      candidateId: input.candidateId,
      ref: input.ref,
      preferredName: input.preferredName,
      kind: input.kind ?? "person",
      nameKind: input.nameKind ?? "name",
      blockId: input.blockId,
      evidenceQuote: input.evidenceQuote,
    },
    context: blocks.map((value) => value.text).join("\n"),
    priorCandidateSetId: `set:${input.candidateId}`,
    priorCandidates: input.priorCandidates ?? [],
    initialDecision:
      input.initialDecision ?? {
        referentId: input.candidateId,
        decision: "new",
        candidateHandle: null,
        designationKind: null,
      },
    initialTarget: null,
    initialPriorReference: null,
  };
}

function priorCandidate(input: {
  candidateHandle: string;
  name: string;
  kind: string;
}): ResolutionReviewAssignment["priorCandidates"][number] {
  return {
    candidateHandle: input.candidateHandle,
    name: input.name,
    nameKind: "name",
    matchedDesignation: input.name,
    kind: input.kind,
    firstKnownChapter: 1,
    exactMatch: true,
    lexicalMatch: true,
    semanticDistance: null,
    excerpt: `${input.name} excerpt`,
  };
}

const historian = {
  resolutionCandidateEntityId: () =>
    "11111111-1111-4111-8111-111111111111",
} as unknown as Historian;

const priorObjectHandle = () => "prior-object:fixture";

function keptKindDecision(
  component: AcceptedComponentKindReviewPartition["requiredComponents"][number],
): ReviewedComponentKindDecision {
  return {
    partitionHash: component.partitionHash,
    componentFingerprint: acceptedIdentityComponentKindFingerprint(component),
    componentHandle: component.componentHandle,
    kindReviewHandle: component.kindReviewHandle,
    sourceOrder: Math.min(...component.members.map((member) => member.sourceOrder)),
    disposition: "keep",
    kind: component.priorOrInitialKind,
    evidenceReferentHandle: null,
    evidenceCandidateId: null,
    evidenceBlockId: null,
    evidenceQuote: null,
    supportingEvidence: [],
    rationale: "The accepted kind remains supported.",
    cacheHit: false,
  };
}

function assertKindOutput(input: {
  partition: AcceptedComponentKindReviewPartition | null;
  decisions: ReviewedComponentKindDecision[];
  degraded?: Set<string>;
  enabled?: boolean;
}) {
  assertReviewedEntityKindDecisionSet({
    partition: input.partition,
    kindDecisions: input.decisions,
    degradedComponentHandles: input.degraded ?? new Set(),
    componentKindReviewEnabled: input.enabled ?? true,
  });
}

function acceptedMeaning(
  referentHandle: string,
  currentMeaning: string,
  rowSubjectMeanings?: Record<string, string>,
): AcceptedIdentityComparison {
  return {
    referentHandle,
    currentMeaning,
    shownCompleteCurrentSourceBlockIds: [],
    inspectedCompleteCurrentSourceBlockIds: [],
    ...(rowSubjectMeanings ? { rowSubjectMeanings } : {}),
    candidateBindings: [],
    comparisons: [],
  };
}

describe("kind review eligibility and packet projection", () => {
  it("routes new roots, generic priors, and kind conflicts; skips settled priors", () => {
    const assignments = [
      // New root with one specific member kind: baseline collapses to person.
      assignment({
        candidateId: "c:daly",
        ref: "new:daly",
        preferredName: "Daly Simone",
        blockId: "b1",
        evidenceQuote: "Daly Simone",
        kind: "person",
      }),
      // Prior root with a settled specific kind and agreeing candidate kind.
      assignment({
        candidateId: "c:army",
        ref: "new:army",
        preferredName: "Imperial Army",
        blockId: "b2",
        evidenceQuote: "Imperial Army",
        kind: "organization",
        initialDecision: {
          referentId: "c:army",
          decision: "existing",
          candidateHandle: "prior:army",
          designationKind: "name",
        },
        priorCandidates: [
          priorCandidate({
            candidateHandle: "prior:army",
            name: "Imperial Army",
            kind: "organization",
          }),
        ],
      }),
      // Prior root stuck generic: always re-reviewed.
      assignment({
        candidateId: "c:nighthawks",
        ref: "new:nighthawks",
        preferredName: "Nighthawks",
        blockId: "b3",
        evidenceQuote: "Nighthawks",
        kind: "organization",
        initialDecision: {
          referentId: "c:nighthawks",
          decision: "existing",
          candidateHandle: "prior:nighthawks",
          designationKind: "name",
        },
        priorCandidates: [
          priorCandidate({
            candidateHandle: "prior:nighthawks",
            name: "Nighthawks",
            kind: "unknown",
          }),
        ],
      }),
    ];
    const items = buildChapterAssignmentReviewItems(assignments, blocks);
    const decisions = buildDraftChapterAssignmentDecisions(items);
    const components = kindReviewPartitionComponents(
      items,
      decisions,
      (target) => `prior-object:${target.candidateHandle}`,
    );
    const byHandle = new Map(
      components.map((component) => {
        const member = component.members[0]!;
        return [member.designation, component] as const;
      }),
    );
    expect(byHandle.get("Daly Simone")?.kindState).toMatchObject({
      priorOrInitialKind: "person",
      reviewEligible: true,
    });
    expect(byHandle.get("Imperial Army")?.kindState).toMatchObject({
      priorOrInitialKind: "organization",
      reviewEligible: false,
    });
    expect(byHandle.get("Nighthawks")?.kindState).toMatchObject({
      priorOrInitialKind: "unknown",
      reviewEligible: true,
    });
  });

  it("collapses conflicting member kinds to unknown (the Daly person/identity case)", () => {
    const assignments = [
      assignment({
        candidateId: "c:daly-person",
        ref: "new:daly-person",
        preferredName: "Daly Simone",
        blockId: "b1",
        evidenceQuote: "Daly Simone",
        kind: "person",
      }),
      assignment({
        candidateId: "c:daly-identity",
        ref: "new:daly-identity",
        preferredName: "the corpse",
        blockId: "b1",
        evidenceQuote: "the corpse",
        kind: "identity",
        nameKind: "provisional",
      }),
    ];
    const items = buildChapterAssignmentReviewItems(assignments, blocks);
    // Join both referents into one new component.
    const decisions = buildDraftChapterAssignmentDecisions(items).map(
      (decision, index) =>
        index === 1
          ? {
              ...decision,
              decision: "existing" as const,
              targetHandle: items[0]!.handle,
              designationKind: "provisional" as const,
            }
          : decision,
    );
    const components = kindReviewPartitionComponents(
      items,
      decisions,
      priorObjectHandle,
    );
    expect(components).toHaveLength(1);
    expect(components[0]!.kindState).toMatchObject({
      priorOrInitialKind: "unknown",
      candidateKinds: ["person", "identity"],
      reviewEligible: true,
    });
  });

  it("projects an island-valid packet with the ±3 source window", () => {
    const assignments = [
      assignment({
        candidateId: "c:army",
        ref: "new:army",
        preferredName: "Imperial Army",
        blockId: "b2",
        evidenceQuote: "Imperial Army",
        kind: "unknown",
      }),
    ];
    const items = buildChapterAssignmentReviewItems(assignments, blocks);
    const decisions = buildDraftChapterAssignmentDecisions(items);
    const partition = projectComponentKindReviewPartition({
      items,
      decisions,
      draftDecisions: decisions,
      blocks,
      priorObjectHandle,
    });
    // The projected packet must satisfy the island's own strict contract.
    assertAcceptedComponentKindBoundary(
      acceptedComponentKindReviewPartitionSchema.parse(partition),
    );
    expect(partition.requiredComponents).toHaveLength(1);
    const packet = partition.requiredComponents[0]!;
    expect(packet.identityRoot).toMatchObject({
      source: "new",
      preferredName: "Imperial Army",
    });
    expect(packet.priorOrInitialKind).toBe("unknown");
    const member = packet.members[0]!;
    expect(member.candidateKind).toBe("unknown");
    expect(member.designationEvidenceQuote).toBe("Imperial Army");
    expect(member.targetBlockId).toBe("b2");
    // All three chapter blocks fall inside the ±3 window around b2.
    expect(member.sourceBlocks.map((value) => value.blockId)).toEqual([
      "b1",
      "b2",
      "b3",
    ]);
  });

  it("routes a reconsidered settled prior even when its final assignment matches the draft", () => {
    const assignments = [assignment({
      candidateId: "c:army",
      ref: "new:army",
      preferredName: "Imperial Army",
      blockId: "b2",
      evidenceQuote: "Imperial Army",
      kind: "organization",
      initialDecision: {
        referentId: "c:army",
        decision: "existing",
        candidateHandle: "prior:army",
        designationKind: "name",
      },
      priorCandidates: [priorCandidate({
        candidateHandle: "prior:army",
        name: "Imperial Army",
        kind: "organization",
      })],
    })];
    const items = buildChapterAssignmentReviewItems(assignments, blocks);
    const decisions = buildDraftChapterAssignmentDecisions(items);
    const baseline = projectComponentKindReviewPartition({
      items, decisions, draftDecisions: decisions, blocks,
      priorObjectHandle: (target) => `prior-object:${target.candidateHandle}`,
    });
    expect(baseline.requiredComponents).toHaveLength(0);

    const revised = projectComponentKindReviewPartition({
      items, decisions, draftDecisions: decisions, blocks,
      priorObjectHandle: (target) => `prior-object:${target.candidateHandle}`,
      revisionRoutedReferentHandles: [items[0]!.handle],
    });
    expect(revised.partitionHash).not.toBe(baseline.partitionHash);
    expect(revised.requiredComponents).toHaveLength(1);
    expect(revised.requiredComponents[0]!.identityRoot.source).toBe("prior");
    assertKindOutput({
      partition: revised,
      decisions: [keptKindDecision(revised.requiredComponents[0]!)],
    });
    expect(() => assertKindOutput({
      partition: baseline,
      decisions: [{
        ...keptKindDecision(revised.requiredComponents[0]!),
        partitionHash: baseline.partitionHash,
      }],
    })).toThrow("IDENTITY_REVIEW_KIND_OUTPUT_SCOPE_INVALID");
    expect(() => projectComponentKindReviewPartition({
      items, decisions, draftDecisions: decisions, blocks,
      priorObjectHandle: (target) => `prior-object:${target.candidateHandle}`,
      revisionRoutedReferentHandles: ["r999"],
    })).toThrow("IDENTITY_REVIEW_KIND_REVISION_HANDLE_NOT_EXPOSED");
  });

  it("includes only final accepted meanings and keeps legacy and rollback packets unchanged", () => {
    const assignments = [
      assignment({ candidateId: "c:daly", ref: "new:daly", preferredName: "Daly Simone", blockId: "b1", evidenceQuote: "Daly Simone" }),
      assignment({ candidateId: "c:army", ref: "new:army", preferredName: "Imperial Army", blockId: "b2", evidenceQuote: "Imperial Army" }),
    ];
    const items = buildChapterAssignmentReviewItems(assignments, blocks);
    const decisions = buildDraftChapterAssignmentDecisions(items);
    const base = { items, decisions, draftDecisions: decisions, blocks, priorObjectHandle };
    const legacy = projectComponentKindReviewPartition(base);
    const acceptedComparisons = [
      acceptedMeaning(items[0]!.handle, "Earlier meaning."),
      acceptedMeaning(items[0]!.handle, "Final reviewed meaning.", { c0: "Historical row meaning." }),
    ];
    const enriched = projectComponentKindReviewPartition({ ...base, acceptedComparisons });
    const rolledBack = projectComponentKindReviewPartition({
      ...base, acceptedComparisons, acceptedMeaningEnabled: false,
    });
    expect(rolledBack).toEqual(legacy);
    expect(JSON.stringify(rolledBack)).toBe(JSON.stringify(legacy));
    expect(enriched.partitionHash).toBe(legacy.partitionHash);
    expect(enriched.requiredComponents[0]!.members[0]!.currentMeaning).toBe("Final reviewed meaning.");
    expect(enriched.requiredComponents[1]!.members[0]).not.toHaveProperty("currentMeaning");
    expect(acceptedIdentityComponentKindFingerprint(enriched.requiredComponents[0]!))
      .not.toBe(acceptedIdentityComponentKindFingerprint(legacy.requiredComponents[0]!));
    expect(acceptedIdentityComponentKindFingerprint(enriched.requiredComponents[1]!))
      .toBe(acceptedIdentityComponentKindFingerprint(legacy.requiredComponents[1]!));
  });

  it.each([
    { label: "new", priorKind: null, candidateKind: "person", routed: false },
    { label: "generic prior", priorKind: "unknown", candidateKind: "person", routed: false },
    { label: "conflicting prior", priorKind: "organization", candidateKind: "person", routed: false },
    { label: "revised prior", priorKind: "person", candidateKind: "person", routed: true },
  ] as const)("accepts the reviewed $label partition", ({ priorKind, candidateKind, routed }) => {
    const assignments = [assignment({
      candidateId: "c:daly", ref: "new:daly", preferredName: "Daly Simone",
      blockId: "b1", evidenceQuote: "Daly Simone", kind: candidateKind,
      ...(priorKind === null ? {} : {
        initialDecision: {
          referentId: "c:daly" as const,
          decision: "existing" as const,
          candidateHandle: "prior:daly",
          designationKind: "name" as const,
        },
        priorCandidates: [priorCandidate({
          candidateHandle: "prior:daly", name: "Daly Simone", kind: priorKind,
        })],
      }),
    })];
    const items = buildChapterAssignmentReviewItems(assignments, blocks);
    const decisions = buildDraftChapterAssignmentDecisions(items);
    const partition = projectComponentKindReviewPartition({
      items, decisions, draftDecisions: decisions, blocks,
      priorObjectHandle,
      ...(routed ? { revisionRoutedReferentHandles: [items[0]!.handle] } : {}),
    });
    expect(partition.requiredComponents).toHaveLength(1);
    assertKindOutput({ partition, decisions: [keptKindDecision(partition.requiredComponents[0]!)] });
  });

  it("rejects foreign, duplicate, missing, degraded, and malformed evidence decisions", () => {
    const assignments = [assignment({
      candidateId: "c:daly", ref: "new:daly", preferredName: "Daly Simone",
      blockId: "b1", evidenceQuote: "Daly Simone", kind: "person",
    })];
    const items = buildChapterAssignmentReviewItems(assignments, blocks);
    const decisions = buildDraftChapterAssignmentDecisions(items);
    const partition = projectComponentKindReviewPartition({
      items, decisions, draftDecisions: decisions, blocks, priorObjectHandle,
      acceptedComparisons: [acceptedMeaning(items[0]!.handle, "A corpse was investigated in another chapter.")],
    });
    const packet = partition.requiredComponents[0]!;
    const keep = keptKindDecision(packet);
    const set: ReviewedComponentKindDecision = {
      ...keep, disposition: "set", kind: "organization",
      evidenceReferentHandle: packet.kindReviewHandle,
      evidenceCandidateId: packet.members[0]!.evidenceCandidateId,
      evidenceBlockId: "b1", evidenceQuote: "Daly Simone",
    };
    assertKindOutput({ partition, decisions: [set] });
    expect(() => assertKindOutput({ partition, decisions: [] }))
      .toThrow("IDENTITY_REVIEW_KIND_OUTPUT_MISSING");
    expect(() => assertKindOutput({ partition, decisions: [keep, keep] }))
      .toThrow("IDENTITY_REVIEW_KIND_OUTPUT_DUPLICATE");
    expect(() => assertKindOutput({ partition, decisions: [{ ...keep, componentHandle: "foreign" }] }))
      .toThrow("IDENTITY_REVIEW_KIND_OUTPUT_SCOPE_INVALID");
    expect(() => assertKindOutput({ partition, decisions: [{ ...keep, componentFingerprint: "stale" }] }))
      .toThrow("IDENTITY_REVIEW_KIND_OUTPUT_SCOPE_INVALID");
    expect(() => assertKindOutput({ partition, decisions: [keep], degraded: new Set([packet.componentHandle]) }))
      .toThrow("IDENTITY_REVIEW_KIND_OUTPUT_SCOPE_INVALID");
    expect(() => assertKindOutput({ partition, decisions: [], degraded: new Set(["foreign"]) }))
      .toThrow("IDENTITY_REVIEW_KIND_DEGRADED_SCOPE_INVALID");
    assertKindOutput({ partition, decisions: [], degraded: new Set([packet.componentHandle]) });
    expect(() => assertKindOutput({ partition: null, decisions: [keep], enabled: false }))
      .toThrow("IDENTITY_REVIEW_KIND_DISABLED_OUTPUT");
    expect(() => assertKindOutput({ partition, decisions: [{ ...set, evidenceCandidateId: "foreign" }] }))
      .toThrow("IDENTITY_REVIEW_KIND_OUTPUT_EVIDENCE_INVALID");
    expect(() => assertKindOutput({ partition, decisions: [{ ...set, evidenceQuote: "A corpse was investigated in another chapter." }] }))
      .toThrow("IDENTITY_REVIEW_KIND_OUTPUT_EVIDENCE_INVALID");
    expect(() => assertKindOutput({ partition, decisions: [{ ...set, evidenceBlockId: "outside" }] }))
      .toThrow("IDENTITY_REVIEW_KIND_OUTPUT_EVIDENCE_INVALID");
    expect(() => assertKindOutput({ partition, decisions: [{
      ...set,
      supportingEvidence: [{
        referentHandle: set.evidenceReferentHandle!,
        evidenceCandidateId: set.evidenceCandidateId!,
        blockId: set.evidenceBlockId!,
        exactQuote: set.evidenceQuote!,
      }],
    }] })).toThrow("IDENTITY_REVIEW_KIND_OUTPUT_EVIDENCE_INVALID");
  });

  it("holds the cross-component boundary invariants on a full projection", () => {
    // Production reviews one component per island call, so the donor's
    // cross-component arms (duplicate component/root/referent/evidence
    // handles, shared-block consistency) never execute there — they hold by
    // construction of the projection. This full-partition pin is the net that
    // catches a future projection edit breaking that construction.
    const assignments = [
      assignment({
        candidateId: "c:daly-person",
        ref: "new:daly-person",
        preferredName: "Daly Simone",
        blockId: "b1",
        evidenceQuote: "Daly Simone",
        kind: "person",
      }),
      assignment({
        candidateId: "c:daly-identity",
        ref: "new:daly-identity",
        preferredName: "the corpse",
        blockId: "b1",
        evidenceQuote: "the corpse",
        kind: "identity",
        nameKind: "provisional",
      }),
      assignment({
        candidateId: "c:army",
        ref: "new:army",
        preferredName: "Imperial Army",
        blockId: "b2",
        evidenceQuote: "Imperial Army",
        kind: "unknown",
      }),
      assignment({
        candidateId: "c:nighthawks",
        ref: "new:nighthawks",
        preferredName: "Nighthawks",
        blockId: "b3",
        evidenceQuote: "Nighthawks",
        kind: "organization",
        initialDecision: {
          referentId: "c:nighthawks",
          decision: "existing",
          candidateHandle: "prior:nighthawks",
          designationKind: "name",
        },
        priorCandidates: [
          priorCandidate({
            candidateHandle: "prior:nighthawks",
            name: "Nighthawks",
            kind: "unknown",
          }),
        ],
      }),
    ];
    const items = buildChapterAssignmentReviewItems(assignments, blocks);
    // Join the corpse referent into Daly's component so one component carries
    // two members whose ±3 windows share every chapter block with the others.
    const decisions = buildDraftChapterAssignmentDecisions(items).map(
      (decision, index) =>
        index === 1
          ? {
              ...decision,
              decision: "existing" as const,
              targetHandle: items[0]!.handle,
              designationKind: "provisional" as const,
            }
          : decision,
    );
    const partition = projectComponentKindReviewPartition({
      items,
      decisions,
      draftDecisions: decisions,
      blocks,
      priorObjectHandle: (target) =>
        `prior-object:${target.candidateHandle}`,
    });
    expect(partition.requiredComponents).toHaveLength(3);
    expect(
      partition.requiredComponents.flatMap((component) =>
        component.members.map((member) => member.referentHandle),
      ),
    ).toHaveLength(4);
    assertAcceptedComponentKindBoundary(
      acceptedComponentKindReviewPartitionSchema.parse(partition),
    );
  });
});

describe("component kind degrade wrapper", () => {
  const partitionFor = (
    ...names: string[]
  ): AcceptedComponentKindReviewPartition => ({
    status: "accepted",
    partitionHash: "partition:degrade-fixture",
    requiredComponents: names.map((name, index) => ({
      partitionHash: "partition:degrade-fixture",
      componentHandle: `component:${name}`,
      kindReviewHandle: `referent:${name}`,
      identityRoot: {
        source: "new" as const,
        reference: `new:${name}`,
        preferredName: name,
      },
      priorOrInitialKind: "person" as const,
      members: [
        {
          referentHandle: `referent:${name}`,
          sourceOrder: index,
          evidenceCandidateId: `candidate:${name}`,
          designation: name,
          designationKind: "name" as const,
          candidateKind: "person" as const,
          targetBlockId: "b1",
          designationEvidenceQuote: "Daly Simone",
          sourceBlocks: [
            {
              blockId: "b1",
              order: 1,
              text: blocks[0]!.text,
              startCodePoint: blocks[0]!.startCodePoint,
              endCodePoint: blocks[0]!.endCodePoint,
            },
          ],
        },
      ],
    })),
  });

  it("keeps succeeded components and degrades only the failed one, loudly", async () => {
    const lines: string[] = [];
    const writeSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(((chunk: unknown) => {
        lines.push(String(chunk));
        return true;
      }) as typeof process.stdout.write);
    try {
      vi.mocked(structuredChat).mockImplementation(
        async (_config, _schema, messages) => {
          const request = JSON.parse(
            String(messages[1]!.content),
          ) as { componentHandle: string };
          if (request.componentHandle === "component:Broken") {
            // Terminal invalid output: a changed kind without evidence fails
            // deterministic validation on every retry of the ladder.
            return { kind: "organization", rationale: "invalid change" };
          }
          return { kind: "person", rationale: "kept" };
        },
      );
      const result = await reviewComponentKindsWithDegrade({
        config: { ...identityReviewTestConfig, SEMANTIC_REVIEW_FAIL_CLOSED: "0" },
        chapter: 7,
        partition: partitionFor("Daly", "Broken"),
      });
      expect(result.decisions).toHaveLength(1);
      expect(result.decisions[0]).toMatchObject({
        componentHandle: "component:Daly",
        disposition: "keep",
        kind: "person",
      });
      expect(result.degradedComponentHandles).toEqual(
        new Set(["component:Broken"]),
      );
      // A run with any degraded component is never a cache hit, even when
      // every returned decision replayed from the island cache (or, at the
      // vacuous extreme, every component degraded and decisions is empty).
      expect(result.cacheHit).toBe(false);
      const degradeLine = lines
        .map((line) => {
          try {
            return JSON.parse(line) as Record<string, unknown>;
          } catch {
            return null;
          }
        })
        .find(
          (line) => line?.stage === "component_kind_review_degraded",
        );
      expect(degradeLine).toMatchObject({
        chapter: 7,
        componentHandle: "component:Broken",
        failureCode: "COMPONENT_KIND_REVIEW_CHANGED_KIND_EVIDENCE_REQUIRED",
      });
    } finally {
      writeSpy.mockRestore();
      vi.mocked(structuredChat).mockReset();
    }
  });

  it("rethrows a non-degradable failure instead of degrading", async () => {
    vi.mocked(structuredChat).mockRejectedValue(
      new Error("TEST_DETERMINISTIC_BUG"),
    );
    try {
      await expect(
        reviewComponentKindsWithDegrade({
          config: identityReviewTestConfig,
          chapter: 7,
          partition: partitionFor("Daly"),
        }),
      ).rejects.toThrow("TEST_DETERMINISTIC_BUG");
    } finally {
      vi.mocked(structuredChat).mockReset();
    }
  });

  it.each(["OLLAMA_TIMEOUT", "OLLAMA_NETWORK_FAILURE", "OLLAMA_STRUCTURED_RESPONSE_EMPTY"])(
    "stops after four whole attempts without fabricating a kind: %s", async (code) => {
      vi.mocked(structuredChat).mockReset().mockRejectedValue(new Error(code));
      try {
        await expect(reviewComponentKindsWithDegrade({
          config: identityReviewTestConfig, chapter: 7, partition: partitionFor("Daly"),
        })).rejects.toThrow(code);
        expect(structuredChat).toHaveBeenCalledTimes(4);
        expect(vi.mocked(structuredChat).mock.calls.map((call) => call[3]?.seed)).toEqual([42, 43, 44, 45]);
      } finally { vi.mocked(structuredChat).mockReset(); }
    },
  );

  it("does not retry or degrade a trusted partition failure", async () => {
    vi.mocked(structuredChat).mockReset();
    const partition = partitionFor("Daly");
    await expect(reviewComponentKindsWithDegrade({
      config: identityReviewTestConfig, chapter: 7,
      partition: { ...partition, requiredComponents: [{ ...partition.requiredComponents[0]!, partitionHash: "foreign" }] },
    })).rejects.toThrow("COMPONENT_KIND_REVIEW");
    expect(structuredChat).not.toHaveBeenCalled();
  });
});

describe("kind decisions at materialization", () => {
  const newObjectFixture = () => {
    const assignments = [
      assignment({
        candidateId: "c:army",
        ref: "new:army",
        preferredName: "Imperial Army",
        blockId: "b2",
        evidenceQuote: "Imperial Army",
        kind: "unknown",
      }),
    ];
    const items = buildChapterAssignmentReviewItems(assignments, blocks);
    const decisions = buildDraftChapterAssignmentDecisions(items);
    return { items, decisions };
  };

  it("flag-off arm: no kind decisions leaves entity values byte-identical and emits no assignments", async () => {
    const { items, decisions } = newObjectFixture();
    const materialized = await materializeChapterAssignments({
      items,
      decisions,
      blocks,
      historian,
      priorReferenceOffset: 0,
    });
    expect(materialized.output.entities[0]).toMatchObject({
      ref: "new:army",
      kind: "unknown",
    });
    expect(materialized.kindAssignments).toEqual([]);
  });

  it("an evidence-backed reviewed change replaces the new entity kind and emits a publishable assignment", async () => {
    const { items, decisions } = newObjectFixture();
    const referentHandle = items[0]!.handle;
    const materialized = await materializeChapterAssignments({
      items,
      decisions,
      blocks,
      historian,
      priorReferenceOffset: 0,
      kindDecisions: [
        {
          referentHandle,
          kind: "organization",
          evidenceReferentHandle: referentHandle,
          evidenceBlockId: "b2",
          evidenceQuote: "a sergeant in the Imperial Army",
          supportingEvidence: [
            {
              referentHandle,
              blockId: "b2",
              exactQuote: "for a decade",
            },
          ],
          rationale: "The source establishes a military organization.",
        },
      ],
    });
    expect(materialized.output.entities[0]).toMatchObject({
      ref: "new:army",
      kind: "organization",
    });
    expect(materialized.kindAssignments).toEqual([
      {
        entityRef: "new:army",
        kind: "organization",
        evidenceCandidateId: "c:army",
        blockId: "b2",
        evidenceQuote: "a sergeant in the Imperial Army",
        supportingEvidence: [
          {
            referentHandle,
            evidenceCandidateId: "c:army",
            blockId: "b2",
            exactQuote: "for a decade",
          },
        ],
        rationale: "The source establishes a military organization.",
        source: "new_object",
      },
    ]);
  });

  it("a keep decision changes nothing and emits no assignment", async () => {
    const { items, decisions } = newObjectFixture();
    const materialized = await materializeChapterAssignments({
      items,
      decisions,
      blocks,
      historian,
      priorReferenceOffset: 0,
      kindDecisions: [
        {
          referentHandle: items[0]!.handle,
          kind: "unknown",
          evidenceReferentHandle: null,
          evidenceBlockId: null,
          evidenceQuote: null,
          supportingEvidence: [],
          rationale: "The source does not establish a category.",
        },
      ],
    });
    expect(materialized.output.entities[0]).toMatchObject({
      kind: "unknown",
    });
    expect(materialized.kindAssignments).toEqual([]);
  });

  it("a prior refinement emits an assignment and updates the chapter-visible prior kind", async () => {
    const assignments = [
      assignment({
        candidateId: "c:nighthawks",
        ref: "new:nighthawks",
        preferredName: "Nighthawks",
        blockId: "b3",
        evidenceQuote: "Nighthawks",
        kind: "organization",
        initialDecision: {
          referentId: "c:nighthawks",
          decision: "existing",
          candidateHandle: "prior:nighthawks",
          designationKind: "name",
        },
        priorCandidates: [
          priorCandidate({
            candidateHandle: "prior:nighthawks",
            name: "Nighthawks",
            kind: "unknown",
          }),
        ],
      }),
    ];
    const items = buildChapterAssignmentReviewItems(assignments, blocks);
    const decisions = buildDraftChapterAssignmentDecisions(items);
    const referentHandle = items[0]!.handle;
    const materialized = await materializeChapterAssignments({
      items,
      decisions,
      blocks,
      historian: {
        ...historian,
        issueResolutionReceipt: async () => "receipt:nighthawks",
        bindReferenceAlias: () => undefined,
      } as unknown as Historian,
      priorReferenceOffset: 0,
      kindDecisions: [
        {
          referentHandle,
          kind: "organization",
          evidenceReferentHandle: referentHandle,
          evidenceBlockId: "b3",
          evidenceQuote: "The Nighthawks handled every supernatural incident.",
          supportingEvidence: [],
          rationale: "The source establishes an organized group.",
        },
      ],
    });
    expect(materialized.kindAssignments).toEqual([
      expect.objectContaining({
        kind: "organization",
        source: "prior_refinement",
        blockId: "b3",
      }),
    ]);
    expect(materialized.priorReferences[0]).toMatchObject({
      knownKind: "organization",
    });
  });
});

describe("publish evidence citation keys", () => {
  it("enumerates primary and supporting citations in evidence order", () => {
    const citations = entityKindEvidenceCitations([
      {
        entityRef: "new:army",
        kind: "organization",
        evidenceCandidateId: "c:army",
        blockId: "b2",
        evidenceQuote: "a sergeant in the Imperial Army",
        supportingEvidence: [
          {
            referentHandle: "r0",
            evidenceCandidateId: "c:army",
            blockId: "b2",
            exactQuote: "for a decade",
          },
        ],
        rationale: "fixture",
        source: "new_object",
      },
    ]);
    expect(citations).toEqual([
      {
        candidateId: entityKindEvidenceKey("new:army", 0),
        blockId: "b2",
        evidenceQuote: "a sergeant in the Imperial Army",
      },
      {
        candidateId: entityKindEvidenceKey("new:army", 1),
        blockId: "b2",
        evidenceQuote: "for a decade",
      },
    ]);
    // Kind keys live outside the `<chunk>:<phase>:<id>` claim namespace.
    expect(citations[0]!.candidateId).toContain("\0");
  });
});

describe("review seam flag arms", () => {
  const seamFixture = () => {
    const assignments = [
      assignment({
        candidateId: "c:daly",
        ref: "new:daly",
        preferredName: "Daly Simone",
        blockId: "b1",
        evidenceQuote: "Daly Simone",
        kind: "person",
      }),
    ];
    let call = 0;
    const identityResponses = [
      {
        message: {
          role: "assistant",
          content: JSON.stringify({
            currentMeaning: "Daly Simone, the person named in the source.",
            comparisons: [],
            ifNoPriorMatch: "new",
            designationKind: "name",
          }),
          tool_calls: [],
        },
        done_reason: "stop",
      },
    ];
    const fetchMock = vi.fn(async () => {
      const response =
        identityResponses[call] ??
        (() => {
          throw new Error("TEST_UNEXPECTED_MODEL_CALL");
        })();
      call += 1;
      return { ok: true, json: async () => response };
    });
    return { assignments, fetchMock };
  };

  it("flag '0': no island calls, no kind assignments, unchanged entity values", async () => {
    const { assignments, fetchMock } = seamFixture();
    vi.stubGlobal("fetch", fetchMock);
    try {
      const reviewed = await reviewChapterAssignments({
        config: {
          ...identityReviewTestConfig,
          COMPONENT_KIND_REVIEW: "0",
          IDENTITY_REVIEW_DESIGNATION_SCOPE: "0",
        },
        historian: {} as Historian,
        chapter: 1,
        blocks,
        assignments,
        priorReferenceOffset: 0,
      });
      // One focused identity call; the kind-review island was never invoked.
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(reviewed.kindAssignments).toEqual([]);
      expect(reviewed.output.entities[0]).toMatchObject({
        ref: "new:daly",
        kind: "person",
        nameKind: "name",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("flag on (default): the island reviews the eligible component and a keep changes nothing", async () => {
    const { assignments, fetchMock } = seamFixture();
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(structuredChat).mockResolvedValueOnce({
      kind: "person",
      rationale: "The source keeps the extractor kind.",
    });
    try {
      const reviewed = await reviewChapterAssignments({
        config: { ...identityReviewTestConfig, IDENTITY_REVIEW_DESIGNATION_SCOPE: "0" },
        historian: {} as Historian,
        chapter: 1,
        blocks,
        assignments,
        priorReferenceOffset: 0,
      });
      expect(vi.mocked(structuredChat)).toHaveBeenCalledTimes(1);
      expect(reviewed.kindAssignments).toEqual([]);
      expect(reviewed.output.entities[0]).toMatchObject({
        ref: "new:daly",
        kind: "person",
        nameKind: "name",
      });
    } finally {
      vi.unstubAllGlobals();
      vi.mocked(structuredChat).mockReset();
    }
  });

  it("flag on: an evidence-backed island change reaches the materialized entity and assignments", async () => {
    const { assignments, fetchMock } = seamFixture();
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(structuredChat).mockImplementationOnce(
      async (_config, _schema, messages) => {
        const request = JSON.parse(String(messages[1]!.content)) as {
          members: Array<{
            sourceBlocks: Array<{ citationRef: string; blockId: string }>;
          }>;
        };
        const citation = request.members[0]!.sourceBlocks.find(
          (candidate) => candidate.blockId === "b1",
        )!;
        return {
          kind: "deity",
          evidence: [
            {
              role: "primary",
              citationRef: citation.citationRef,
              exactQuote: "the chapel",
            },
          ],
          rationale: "Fixture: the source establishes a deity.",
        };
      },
    );
    try {
      const reviewed = await reviewChapterAssignments({
        config: { ...identityReviewTestConfig, IDENTITY_REVIEW_DESIGNATION_SCOPE: "0" },
        historian: {} as Historian,
        chapter: 1,
        blocks,
        assignments,
        priorReferenceOffset: 0,
      });
      expect(reviewed.output.entities[0]).toMatchObject({
        ref: "new:daly",
        kind: "deity",
      });
      expect(reviewed.kindAssignments).toEqual([
        expect.objectContaining({
          entityRef: "new:daly",
          kind: "deity",
          blockId: "b1",
          evidenceQuote: "the chapel",
          source: "new_object",
        }),
      ]);
    } finally {
      vi.unstubAllGlobals();
      vi.mocked(structuredChat).mockReset();
    }
  });
});
