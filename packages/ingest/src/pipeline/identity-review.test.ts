import { describe, expect, it, vi } from "vitest";
import type { SourceBlock } from "../epub/contracts";
import { parseIngestionConfig } from "../config";
import type { ExtractionOutput } from "./contracts";
import { buildChapterObjectRegistry } from "./extract";
import type { Historian } from "./historian";
import type { ResolutionReviewAssignment } from "./identity-resolution";
import {
  buildChapterAssignmentReviewItems,
  buildDraftChapterAssignmentDecisions,
  materializeChapterAssignments,
  reviewChapterAssignments,
} from "./identity-review";

vi.mock("../lib/cache", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/cache")>();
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

const blocks: SourceBlock[] = [
  {
    id: "b1",
    order: 1,
    kind: "paragraph",
    text: "The disoriented man remembered that he was Zhou Mingrui.",
    startCodePoint: 0,
    endCodePoint: 56,
  },
  {
    id: "b2",
    order: 2,
    kind: "paragraph",
    text: "The same consciousness now inhabited Klein Moretti.",
    startCodePoint: 58,
    endCodePoint: 109,
  },
  {
    id: "b3",
    order: 3,
    kind: "paragraph",
    text: "His elder brother, Benson, entered the room.",
    startCodePoint: 111,
    endCodePoint: 155,
  },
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
  initialTarget?: ResolutionReviewAssignment["initialTarget"];
  priorCandidates?: ResolutionReviewAssignment["priorCandidates"];
  initialPriorReference?: ResolutionReviewAssignment["initialPriorReference"];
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
    context: blocks.map((block) => block.text).join("\n"),
    priorCandidateSetId: `set:${input.candidateId}`,
    priorCandidates: input.priorCandidates ?? [],
    initialDecision:
      input.initialDecision ?? {
        referentId: input.candidateId,
        decision: "new",
        candidateHandle: null,
        designationKind: null,
      },
    initialTarget: input.initialTarget ?? null,
    initialPriorReference: input.initialPriorReference ?? null,
  };
}

const historianWithoutPriorCalls = {
  resolutionCandidateEntityId: () =>
    "11111111-1111-4111-8111-111111111111",
} as unknown as Historian;

describe("pre-claim chapter identity review", () => {
  it("retains occurrence ownership without adding a contextual expression to names", async () => {
    const localBlocks = ["Nera entered.", "Captain, welcome, said Mara.", "Call me North Star, Nera said."].map((text, index) => ({
      id: `local:${index}`, order: index, kind: "paragraph" as const, text,
      startCodePoint: index * 100, endCodePoint: index * 100 + text.length,
    }));
    const items = buildChapterAssignmentReviewItems(
      ["Nera", "Captain", "North Star"].map((preferredName, index) => assignment({
        candidateId: `entity:${index}`, ref: `new:${index}`, preferredName,
        blockId: localBlocks[index]!.id, evidenceQuote: localBlocks[index]!.text,
      })), localBlocks,
    );
    const materialized = await materializeChapterAssignments({
      items, blocks: localBlocks, historian: historianWithoutPriorCalls, priorReferenceOffset: 0,
      decisions: [
        { referentHandle: "r0", decision: "new", targetHandle: null, designationKind: "name", designationText: "Nera", rationale: "Named person." },
        { referentHandle: "r1", decision: "existing", targetHandle: "r0", designationKind: null, designationText: null, rationale: "Ordinary address in this occurrence." },
        { referentHandle: "r2", decision: "existing", targetHandle: "r0", designationKind: "alias", designationText: "North Star", rationale: "Explicitly adopted code name." },
      ],
    });
    expect(materialized.output.entities).toHaveLength(1);
    expect(materialized.output.aliases.map(a => a.name)).toEqual(["North Star"]);
    expect([...materialized.referenceMap.values()]).toEqual(["new:0", "new:0", "new:0"]);
    expect(materialized.mentionBindings).toHaveLength(3);
    expect(materialized.mentionBindings[1]).toMatchObject({ candidateId: "entity:1", entityRef: "new:0", text: "Captain", designation: null });
    const { registry } = buildChapterObjectRegistry(materialized.output, localBlocks, [], materialized.mentionBindings);
    expect(registry[0]).toMatchObject({
      preferredName: "Nera", names: ["Nera", "North Star"],
      contextualMentions: [{ text: "Captain", blockId: "local:1", evidenceQuote: localBlocks[1]!.text }],
    });
  });

  it("retains the identity owner's qualified provisional label for a real unnamed entity", async () => {
    const source = [{ ...blocks[0]!, text: "Mara's mother arrived." }];
    const items = buildChapterAssignmentReviewItems([assignment({
      candidateId: "mother", ref: "new:mother", preferredName: "Mother", blockId: source[0]!.id, evidenceQuote: source[0]!.text,
    })], source);
    const materialized = await materializeChapterAssignments({
      items, blocks: source, historian: historianWithoutPriorCalls, priorReferenceOffset: 0,
      decisions: [{ referentHandle: "r0", decision: "new", targetHandle: null, designationKind: "provisional", designationText: "Mara's mother", rationale: "Distinct unnamed person with source-supported qualification." }],
    });
    expect(materialized.output.entities[0]).toMatchObject({ ref: "new:mother", preferredName: "Mara's mother", nameKind: "provisional" });
    expect(materialized.mentionBindings[0]).toMatchObject({ text: "Mother", designation: { text: "Mara's mother", kind: "provisional" } });
  });

  it("keeps a prior receipt and registry entry even when the only occurrence admits no name", async () => {
    const source = [{ ...blocks[0]!, text: "Captain replied." }];
    const priorReference = { currentMention: "Captain", blockId: "b1", receiptId: "prior:0", knownName: "Nera", knownKind: "person", knownNameKind: "name" as const };
    const items = buildChapterAssignmentReviewItems([assignment({
      candidateId: "captain", ref: "new:captain", preferredName: "Captain", blockId: "b1", evidenceQuote: source[0]!.text,
      priorCandidates: [{ candidateHandle: "candidate:0", name: "Nera", nameKind: "name", matchedDesignation: null, kind: "person", firstKnownChapter: 1, exactMatch: false, lexicalMatch: false, semanticDistance: 0.2, excerpt: "Nera commands the ship." }],
      initialDecision: { referentId: "captain", decision: "existing", candidateHandle: "candidate:0", designationKind: "title" },
      initialTarget: { ref: "prior:0", preferredName: "Nera", kind: "person", nameKind: "name" },
      initialPriorReference: priorReference,
    })], source);
    const materialized = await materializeChapterAssignments({
      items, blocks: source, historian: historianWithoutPriorCalls, priorReferenceOffset: 1,
      decisions: [{ referentHandle: "r0", decision: "existing", targetHandle: items[0]!.manifest.priorCorpusTargets[0]!.targetHandle, designationKind: null, designationText: null, rationale: "Contextual address of the prior captain, not naming." }],
    });
    expect(materialized.output.entities).toEqual([]);
    expect(materialized.output.aliases).toEqual([]);
    expect(materialized.priorReferences).toEqual([priorReference]);
    expect(materialized.referenceMap.get("new:captain")).toBe("prior:0");
    const { registry } = buildChapterObjectRegistry(materialized.output, source,
      materialized.priorReferences.map(r => ({ ref: r.receiptId, preferredName: r.knownName, nameKind: r.knownNameKind, kind: r.knownKind })), materialized.mentionBindings);
    expect(registry).toMatchObject([{ preferredName: "Nera", names: ["Nera"], contextualMentions: [{ text: "Captain", blockId: "b1" }] }]);
  });

  it("uses focused comparisons by default and materializes only the accepted chapter", async () => {
    const requests: Array<{ messages: Array<{ role: string; content: string }> }> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      requests.push(request);
      const packet = JSON.parse(request.messages[1].content);
      const value = !packet.currentReferent
        ? packet.admissions
          ? { primary: { referentHandle: "r1", text: "Klein Moretti", kind: "name" } }
          : { admissions: { r0: "reusable", r1: "reusable" } }
        : {
        currentMeaning: "The continuing actor named by this occurrence.",
        comparisons: packet.currentReferent.referentHandle === "r0" ? [] : [{
          candidateHandle: "c0", candidateMeaning: "The continuing actor.",
          relationship: "same_object", rationale: "The source establishes continuity.",
        }],
        ifNoPriorMatch: "new", designationKind: "name",
      };
      return { ok: true, json: async () => ({ done_reason: "stop", message: { role: "assistant", content: JSON.stringify(value) } }) };
    }));
    try {
      const reviewed = await reviewChapterAssignments({
        config: { ...parseIngestionConfig({ SUPABASE_SERVICE_ROLE_KEY: "test" }), OLLAMA_BASE_URL: "http://ollama.invalid", COMPONENT_KIND_REVIEW: "0", IDENTITY_REVIEW_PERSISTENT_CONTEXT: "0" },
        historian: {} as Historian, chapter: 1, blocks, priorReferenceOffset: 0,
        assignments: [
          assignment({ candidateId: "a", ref: "new:a", preferredName: "Zhou Mingrui", blockId: "b1", evidenceQuote: "Zhou Mingrui" }),
          assignment({ candidateId: "b", ref: "new:b", preferredName: "Klein Moretti", blockId: "b2", evidenceQuote: "Klein Moretti" }),
        ],
      });
      expect(requests).toHaveLength(5);
      expect(requests[2]!.messages.at(-1)!.content).toContain("The disoriented man remembered");
      expect(reviewed.output.entities).toHaveLength(1);
      expect(reviewed.output.entities[0]).toMatchObject({ ref: "new:a", preferredName: "Klein Moretti", blockId: "b2" });
      expect(reviewed.output.aliases.map(a => a.name)).toEqual(["Zhou Mingrui"]);
      expect(reviewed.namingDecisions[0]?.admissions).toEqual({ r0: "reusable", r1: "reusable" });
      expect(reviewed.referenceMap.get("new:a")).toBe(reviewed.referenceMap.get("new:b"));
      expect(reviewed.toolTrace[1]).toMatchObject({ toolName: "identity_comparison_decision", arguments: { candidateBindings: [{ candidateHandle: "c0", referentHandles: ["r0"] }] } });
    } finally { vi.unstubAllGlobals(); }
  });

  it("offers every other chapter referent as a semantic target without lexical filtering", () => {
    const zhou = assignment({
      candidateId: "entity:zhou",
      ref: "new:zhou",
      preferredName: "Zhou Mingrui",
      blockId: "b1",
      evidenceQuote: "Zhou Mingrui",
    });
    const klein = assignment({
      candidateId: "entity:klein",
      ref: "new:klein",
      preferredName: "Klein Moretti",
      blockId: "b2",
      evidenceQuote: "Klein Moretti",
    });

    const items = buildChapterAssignmentReviewItems(
      [klein, zhou],
      blocks,
    );

    expect(items.map((item) => item.assignment.entity.preferredName)).toEqual([
      "Zhou Mingrui",
      "Klein Moretti",
    ]);
    expect(items[1]?.targets.has(items[0]!.handle)).toBe(true);
    expect(items[0]?.targets.has(items[1]!.handle)).toBe(true);
    expect(items[0]?.manifest.priorCorpusTargets).toEqual([]);
    expect(items[1]?.manifest.priorCorpusTargets).toEqual([]);
  });

  it("preserves exact source-local joins in the actionable draft partition", async () => {
    const assignments = [
      assignment({
        candidateId: "entity:draft-zhou",
        ref: "new:draft-zhou",
        preferredName: "Zhou Mingrui",
        blockId: "b1",
        evidenceQuote: "Zhou Mingrui",
      }),
      assignment({
        candidateId: "entity:draft-klein",
        ref: "new:draft-klein",
        preferredName: "Klein Moretti",
        blockId: "b2",
        evidenceQuote: "Klein Moretti",
        initialDecision: {
          referentId: "entity:draft-klein",
          decision: "existing",
          candidateHandle: "current:0",
          designationKind: "name",
        },
        initialTarget: {
          ref: "new:draft-zhou",
          preferredName: "Zhou Mingrui",
          kind: "person",
          nameKind: "name",
        },
      }),
    ];
    const items = buildChapterAssignmentReviewItems(
      assignments,
      blocks,
    );
    const decisions =
      buildDraftChapterAssignmentDecisions(items);

    expect(items.map((item) => item.handle)).toEqual([
      "r0",
      "r1",
    ]);
    expect(decisions).toMatchObject([
      {
        referentHandle: "r0",
        decision: "new",
        targetHandle: null,
      },
      {
        referentHandle: "r1",
        decision: "existing",
        targetHandle: "r0",
        designationKind: "name",
      },
    ]);

    const materialized = await materializeChapterAssignments({
      items,
      decisions,
      blocks,
      historian: historianWithoutPriorCalls,
      priorReferenceOffset: 0,
    });
    expect(materialized.output.entities).toHaveLength(1);
    expect(
      buildChapterObjectRegistry(materialized.output, blocks)
        .registry[0],
    ).toMatchObject({
      preferredName: "Klein Moretti",
      names: ["Zhou Mingrui", "Klein Moretti"],
    });
  });

  it("distinguishes exact same-name draft targets by short handle", () => {
    const draftTarget = (targetRef: string) => {
      const items = buildChapterAssignmentReviewItems(
        [
          assignment({
            candidateId: "entity:same-name:first",
            ref: "new:same-name:first",
            preferredName: "Alex",
            blockId: "b1",
            evidenceQuote: "Zhou Mingrui",
          }),
          assignment({
            candidateId: "entity:same-name:second",
            ref: "new:same-name:second",
            preferredName: "Alex",
            blockId: "b2",
            evidenceQuote: "Klein Moretti",
          }),
          assignment({
            candidateId: "entity:same-name:mention",
            ref: "new:same-name:mention",
            preferredName: "Alex",
            blockId: "b3",
            evidenceQuote: "Benson",
            initialDecision: {
              referentId: "entity:same-name:mention",
              decision: "existing",
              candidateHandle: "current:selected",
              designationKind: "name",
            },
            initialTarget: {
              ref: targetRef,
              preferredName: "Alex",
              kind: "person",
              nameKind: "name",
            },
          }),
        ],
        blocks,
      );
      return buildDraftChapterAssignmentDecisions(items).find(
        (decision) => decision.referentHandle === "r2",
      )?.targetHandle;
    };

    expect(draftTarget("new:same-name:first")).toBe("r0");
    expect(draftTarget("new:same-name:second")).toBe("r1");
  });

  it("lists chapter referent handles once while retaining the full private target map", () => {
    const items = buildChapterAssignmentReviewItems(
      Array.from({ length: 33 }, (_, index) =>
        assignment({
          candidateId: `entity:${index}`,
          ref: `new:${index}`,
          preferredName: `Referent ${index}`,
          blockId: "b1",
          evidenceQuote: "The",
        }),
      ),
      blocks,
    );
    const serializedCatalog = JSON.stringify(
      items.map((item) => item.manifest),
    );

    for (const item of items) {
      const serializedHandle =
        `"referentHandle":"${item.handle}"`;
      expect(
        serializedCatalog.split(serializedHandle).length - 1,
      ).toBe(1);
      expect(
        [...item.targets.values()].filter(
          (target) => target.kind === "current_referent",
        ),
      ).toHaveLength(items.length - 1);
    }
  });

  it("extends the first object before claims and exposes its latest proper name", async () => {
    const assignments = [
      assignment({
        candidateId: "entity:zhou",
        ref: "new:zhou",
        preferredName: "Zhou Mingrui",
        blockId: "b1",
        evidenceQuote: "Zhou Mingrui",
      }),
      assignment({
        candidateId: "entity:klein",
        ref: "new:klein",
        preferredName: "Klein Moretti",
        blockId: "b2",
        evidenceQuote: "Klein Moretti",
      }),
    ];
    const items = buildChapterAssignmentReviewItems(
      assignments,
      blocks,
    );
    const materialized = await materializeChapterAssignments({
      items,
      decisions: [
        {
          referentHandle: items[0]!.handle,
          decision: "new",
          targetHandle: null,
          designationKind: "name",
          rationale: "The first durable referent begins the object.",
        },
        {
          referentHandle: items[1]!.handle,
          decision: "existing",
          targetHandle: items[0]!.handle,
          designationKind: "name",
          rationale:
            "The source explicitly continues the same consciousness under the later name.",
        },
      ],
      blocks,
      historian: historianWithoutPriorCalls,
      priorReferenceOffset: 0,
    });

    expect(materialized.output.entities).toHaveLength(1);
    expect(materialized.output.aliases).toContainEqual({
      candidateId: "entity:klein:reviewed-designation",
      entityRef: "new:zhou",
      name: "Klein Moretti",
      nameKind: "name",
      blockId: "b2",
      evidenceQuote: "Klein Moretti",
    });
    expect(
      buildChapterObjectRegistry(materialized.output, blocks).registry[0],
    ).toMatchObject({
      preferredName: "Klein Moretti",
      names: ["Zhou Mingrui", "Klein Moretti"],
    });
  });

  it("folds reviewed object kind independently of which designation is the new root", async () => {
    const vague = assignment({
      candidateId: "entity:vague-person",
      ref: "new:vague-person",
      preferredName: "disoriented man",
      nameKind: "provisional",
      kind: "person",
      blockId: "b1",
      evidenceQuote: "disoriented man",
    });
    const named = assignment({
      candidateId: "entity:named-unknown",
      ref: "new:named-unknown",
      preferredName: "Klein Moretti",
      nameKind: "name",
      kind: "unknown",
      blockId: "b2",
      evidenceQuote: "Klein Moretti",
    });
    const items = buildChapterAssignmentReviewItems(
      [vague, named],
      blocks,
    );
    const shared = {
      items,
      blocks,
      historian: historianWithoutPriorCalls,
      priorReferenceOffset: 0,
    };
    const vagueRoot = await materializeChapterAssignments({
      ...shared,
      decisions: [
        {
          referentHandle: items[0]!.handle,
          decision: "new",
          targetHandle: null,
          designationKind: "provisional",
          rationale: "The vague source designation begins the object.",
        },
        {
          referentHandle: items[1]!.handle,
          decision: "existing",
          targetHandle: items[0]!.handle,
          designationKind: "name",
          rationale: "The later name identifies the same person.",
        },
      ],
    });
    const nameRoot = await materializeChapterAssignments({
      ...shared,
      decisions: [
        {
          referentHandle: items[0]!.handle,
          decision: "existing",
          targetHandle: items[1]!.handle,
          designationKind: "provisional",
          rationale: "The vague source designation identifies the named person.",
        },
        {
          referentHandle: items[1]!.handle,
          decision: "new",
          targetHandle: null,
          designationKind: "name",
          rationale: "The proper name begins the object.",
        },
      ],
    });

    expect(vagueRoot.output.entities[0]).toMatchObject({
      kind: "person",
      nameKind: "provisional",
    });
    expect(nameRoot.output.entities[0]).toMatchObject({
      kind: "person",
      nameKind: "name",
    });
    expect(
      buildChapterObjectRegistry(vagueRoot.output, blocks)
        .registry[0]?.preferredName,
    ).toBe("Klein Moretti");
    expect(
      buildChapterObjectRegistry(nameRoot.output, blocks)
        .registry[0]?.preferredName,
    ).toBe("Klein Moretti");
  });

  it("keeps conflicting kind hints conservative inside a reviewed component", async () => {
    const person = assignment({
      candidateId: "entity:person-kind",
      ref: "new:person-kind",
      preferredName: "the visitor",
      nameKind: "provisional",
      kind: "person",
      blockId: "b1",
      evidenceQuote: "disoriented man",
    });
    const place = assignment({
      candidateId: "entity:place-kind",
      ref: "new:place-kind",
      preferredName: "Klein Moretti",
      nameKind: "name",
      kind: "place",
      blockId: "b2",
      evidenceQuote: "Klein Moretti",
    });
    const items = buildChapterAssignmentReviewItems(
      [person, place],
      blocks,
    );
    const materialized = await materializeChapterAssignments({
      items,
      decisions: [
        {
          referentHandle: items[0]!.handle,
          decision: "new",
          targetHandle: null,
          designationKind: "provisional",
          rationale: "The reviewed component begins here.",
        },
        {
          referentHandle: items[1]!.handle,
          decision: "existing",
          targetHandle: items[0]!.handle,
          designationKind: "name",
          rationale: "The reviewer assigned both designations together.",
        },
      ],
      blocks,
      historian: historianWithoutPriorCalls,
      priorReferenceOffset: 0,
    });

    expect(materialized.output.entities[0]?.kind).toBe("unknown");
  });

  it("preserves a same-text upgrade from provisional heading to proper name", async () => {
    const provisional = assignment({
      candidateId: "entity:klein-provisional",
      ref: "new:klein-provisional",
      preferredName: "Klein Moretti",
      nameKind: "provisional",
      blockId: "b1",
      evidenceQuote: "Zhou Mingrui",
    });
    const named = assignment({
      candidateId: "entity:klein-named",
      ref: "new:klein-named",
      preferredName: "Klein Moretti",
      nameKind: "name",
      blockId: "b2",
      evidenceQuote: "Klein Moretti",
    });
    const items = buildChapterAssignmentReviewItems(
      [provisional, named],
      blocks,
    );
    const materialized = await materializeChapterAssignments({
      items,
      decisions: [
        {
          referentHandle: items[0]!.handle,
          decision: "new",
          targetHandle: null,
          designationKind: "provisional",
          rationale: "The provisional referent starts the object.",
        },
        {
          referentHandle: items[1]!.handle,
          decision: "existing",
          targetHandle: items[0]!.handle,
          designationKind: "name",
          rationale:
            "The later source establishes the same spelling as a proper name.",
        },
      ],
      blocks,
      historian: historianWithoutPriorCalls,
      priorReferenceOffset: 0,
    });

    expect(materialized.output.aliases).toContainEqual(
      expect.objectContaining({
        entityRef: "new:klein-provisional",
        name: "Klein Moretti",
        nameKind: "name",
      }),
    );
  });

  it("can reverse a false initial join before Benson claims are authored", async () => {
    const klein = assignment({
      candidateId: "entity:klein",
      ref: "new:klein",
      preferredName: "Klein Moretti",
      blockId: "b2",
      evidenceQuote: "Klein Moretti",
    });
    const benson = assignment({
      candidateId: "entity:benson",
      ref: "new:benson",
      preferredName: "Benson",
      blockId: "b3",
      evidenceQuote: "Benson",
      initialDecision: {
        referentId: "entity:benson",
        decision: "existing",
        candidateHandle: "current:wrong-klein-target",
        designationKind: "name",
      },
      initialTarget: {
        ref: "new:klein",
        preferredName: "Klein Moretti",
        kind: "person",
      },
    });
    const items = buildChapterAssignmentReviewItems(
      [klein, benson],
      blocks,
    );
    const materialized = await materializeChapterAssignments({
      items,
      decisions: items.map((item) => ({
        referentHandle: item.handle,
        decision: "new" as const,
        targetHandle: null,
        designationKind: "name" as const,
        rationale: "The source establishes a distinct person.",
      })),
      blocks,
      historian: historianWithoutPriorCalls,
      priorReferenceOffset: 0,
    });

    expect(
      materialized.output.entities.map((entity) => entity.preferredName),
    ).toEqual(["Klein Moretti", "Benson"]);
    expect(materialized.referenceMap.get("new:benson")).toBe("new:benson");
  });

  it("puts a prior object and every current designation in one claim registry record", () => {
    const output: Pick<ExtractionOutput, "entities" | "aliases"> = {
      entities: [],
      aliases: [{
        candidateId: "entity:klein",
        entityRef: "prior:0",
        name: "Klein Moretti",
        nameKind: "name",
        blockId: "b2",
        evidenceQuote: "Klein Moretti",
      }],
    };

    const registry = buildChapterObjectRegistry(output, blocks, [{
      ref: "prior:0",
      preferredName: "Zhou Mingrui",
      kind: "person",
    }]);

    expect(registry.registry).toEqual([{
      ref: "current:0",
      preferredName: "Klein Moretti",
      names: ["Zhou Mingrui", "Klein Moretti"],
      kind: "person",
    }]);
    expect(registry.referenceMap.get("current:0")).toBe("prior:0");
  });

  it("preserves a prior heading's designation kind in latest-name selection", () => {
    const titled: Pick<ExtractionOutput, "entities" | "aliases"> = {
      entities: [],
      aliases: [{
        candidateId: "entity:mister-fool",
        entityRef: "prior:0",
        name: "Mister Fool",
        nameKind: "title",
        blockId: "b2",
        evidenceQuote: "Klein Moretti",
      }],
    };

    const latestFallback = buildChapterObjectRegistry(titled, blocks, [{
      ref: "prior:0",
      preferredName: "The Fool",
      kind: "person",
      nameKind: "title",
    }]);
    const retainedProperName = buildChapterObjectRegistry(titled, blocks, [{
      ref: "prior:0",
      preferredName: "Klein Moretti",
      kind: "person",
      nameKind: "name",
    }]);

    expect(latestFallback.registry[0]?.preferredName).toBe(
      "Mister Fool",
    );
    expect(retainedProperName.registry[0]?.preferredName).toBe(
      "Klein Moretti",
    );
  });

  it("preserves the final prior object's kind and receipt when extending it", async () => {
    const current = assignment({
      candidateId: "entity:klein",
      ref: "new:klein",
      preferredName: "Klein Moretti",
      blockId: "b2",
      evidenceQuote: "Klein Moretti",
      priorCandidates: [{
        candidateHandle: "candidate:0",
        name: "Zhou Mingrui",
        nameKind: "name",
        matchedDesignation: "Zhou Mingrui",
        kind: "person",
        firstKnownChapter: 1,
        exactMatch: false,
        lexicalMatch: false,
        semanticDistance: 0.12,
        excerpt: "The same consciousness continued.",
      }],
      initialDecision: {
        referentId: "entity:klein",
        decision: "existing",
        candidateHandle: "candidate:0",
        designationKind: "name",
      },
      initialTarget: {
        ref: "prior:0",
        preferredName: "Zhou Mingrui",
        kind: "person",
      },
      initialPriorReference: {
        currentMention: "Klein Moretti",
        blockId: "b2",
        receiptId: "prior:0",
        knownName: "Zhou Mingrui",
        knownKind: "person",
        knownNameKind: "name",
      },
    });
    const items = buildChapterAssignmentReviewItems([current], blocks);
    const priorTarget =
      items[0]!.manifest.priorCorpusTargets[0]!;
    const materialized = await materializeChapterAssignments({
      items,
      decisions: [{
        referentHandle: items[0]!.handle,
        decision: "existing",
        targetHandle: priorTarget.targetHandle,
        designationKind: "name",
        rationale:
          "The source explicitly continues the prior consciousness.",
      }],
      blocks,
      historian: historianWithoutPriorCalls,
      priorReferenceOffset: 1,
    });

    expect(materialized.priorReferences).toEqual([{
      currentMention: "Klein Moretti",
      blockId: "b2",
      receiptId: "prior:0",
      knownName: "Zhou Mingrui",
      knownKind: "person",
      knownNameKind: "name",
    }]);
    expect(materialized.output.aliases[0]).toMatchObject({
      entityRef: "prior:0",
      name: "Klein Moretti",
      nameKind: "name",
    });
  });

  it("uses a later name's prior candidate to heal an earlier vague referent", async () => {
    const vague = assignment({
      candidateId: "entity:vague",
      ref: "new:vague",
      preferredName: "disoriented man",
      blockId: "b1",
      evidenceQuote: "disoriented man",
    });
    const klein = assignment({
      candidateId: "entity:klein",
      ref: "new:klein",
      preferredName: "Klein Moretti",
      blockId: "b2",
      evidenceQuote: "Klein Moretti",
      priorCandidates: [{
        candidateHandle: "candidate:0",
        name: "Zhou Mingrui",
        nameKind: "name",
        matchedDesignation: null,
        kind: "person",
        firstKnownChapter: 1,
        exactMatch: false,
        lexicalMatch: false,
        semanticDistance: 0.1,
        excerpt: "The same consciousness continued.",
      }],
    });
    const items = buildChapterAssignmentReviewItems(
      [vague, klein],
      blocks,
    );
    const laterPriorTarget =
      items[1]!.manifest.priorCorpusTargets[0]!;
    const issued: unknown[] = [];
    const historian = {
      resolutionCandidateEntityId: () =>
        "11111111-1111-4111-8111-111111111111",
      issueResolutionReceipt: async (input: unknown) => {
        issued.push(input);
        return "persistent-receipt";
      },
      bindReferenceAlias: () => {},
    } as unknown as Historian;
    const materialized = await materializeChapterAssignments({
      items,
      decisions: [
        {
          referentHandle: items[0]!.handle,
          decision: "existing",
          targetHandle: items[1]!.handle,
          designationKind: "provisional",
          rationale:
            "The later explicit identity reveals the earlier vague man.",
        },
        {
          referentHandle: items[1]!.handle,
          decision: "existing",
          targetHandle: laterPriorTarget.targetHandle,
          designationKind: "name",
          rationale:
            "The later proper name continues the supplied prior object.",
        },
      ],
      blocks,
      historian,
      priorReferenceOffset: 1,
    });

    expect(materialized.output.entities).toEqual([]);
    expect(
      materialized.output.aliases.map((alias) => alias.name),
    ).toEqual(["disoriented man", "Klein Moretti"]);
    expect(
      materialized.priorReferences.map(
        (reference) => reference.receiptId,
      ),
    ).toEqual(["prior:1", "prior:1"]);
    expect(issued).toContainEqual(
      expect.objectContaining({
        candidateSetId: "set:entity:klein",
        blockId: "b2",
        currentMention: "Klein Moretti",
      }),
    );
  });

  it("deduplicates the same prior object exposed through separate candidate sets", async () => {
    const priorCandidate = {
      candidateHandle: "candidate:0",
      name: "Zhou Mingrui",
      nameKind: "name" as const,
      matchedDesignation: null,
      kind: "person",
      firstKnownChapter: 1,
      exactMatch: false,
      lexicalMatch: false,
      semanticDistance: 0.1,
      excerpt: "The same consciousness continued.",
    };
    const vague = assignment({
      candidateId: "entity:prior-vague",
      ref: "new:prior-vague",
      preferredName: "disoriented man",
      nameKind: "provisional",
      blockId: "b1",
      evidenceQuote: "disoriented man",
      priorCandidates: [priorCandidate],
    });
    const klein = assignment({
      candidateId: "entity:prior-klein",
      ref: "new:prior-klein",
      preferredName: "Klein Moretti",
      blockId: "b2",
      evidenceQuote: "Klein Moretti",
      priorCandidates: [priorCandidate],
    });
    const items = buildChapterAssignmentReviewItems(
      [vague, klein],
      blocks,
    );
    const issued: unknown[] = [];
    const historian = {
      resolutionCandidateEntityId: () =>
        "11111111-1111-4111-8111-111111111111",
      issueResolutionReceipt: async (input: unknown) => {
        issued.push(input);
        return `persistent-receipt:${issued.length}`;
      },
      bindReferenceAlias: () => {},
    } as unknown as Historian;
    const materialized = await materializeChapterAssignments({
      items,
      decisions: items.map((item) => ({
        referentHandle: item.handle,
        decision: "existing" as const,
        targetHandle:
          item.manifest.priorCorpusTargets[0]!.targetHandle,
        designationKind:
          item.assignment.entity.nameKind ?? "provisional",
        rationale:
          "Each source referent independently continues the same prior object.",
      })),
      blocks,
      historian,
      priorReferenceOffset: 0,
    });

    expect(issued).toHaveLength(2);
    expect(
      materialized.priorReferences.map(
        (reference) => reference.receiptId,
      ),
    ).toEqual(["prior:0", "prior:0"]);
    expect(
      buildChapterObjectRegistry(
        materialized.output,
        blocks,
        [{
          ref: "prior:0",
          preferredName: "Zhou Mingrui",
          kind: "person",
          nameKind: "name",
        }],
      ).registry,
    ).toHaveLength(1);
  });
});
