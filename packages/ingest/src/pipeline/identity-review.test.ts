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

  it.each([undefined, "0"] as const)("keeps prior handles consistent without widening candidate membership (flag %s)", async (flag) => {
    const prior = (id: string) => ({
      candidateHandle: id, name: id, nameKind: "name" as const,
      matchedDesignation: null, kind: "person", firstKnownChapter: 1,
      exactMatch: false, lexicalMatch: false, semanticDistance: 0.1, excerpt: id,
    });
    const assignments = [
      assignment({ candidateId: "a", ref: "new:a", preferredName: "Zhou Mingrui", blockId: "b1", evidenceQuote: "Zhou Mingrui", priorCandidates: [prior("a"), prior("b")] }),
      assignment({ candidateId: "b", ref: "new:b", preferredName: "Klein Moretti", blockId: "b2", evidenceQuote: "Klein Moretti", priorCandidates: [prior("b"), prior("c")] }),
      assignment({ candidateId: "c", ref: "new:c", preferredName: "Benson", blockId: "b3", evidenceQuote: "Benson", priorCandidates: [prior("a")] }),
    ];
    const requests: Array<{ messages: Array<{ role: string; content: string; tool_name?: string }> }> = [];
    const names = ["inspect_chapter_referents", "review_identity_draft", "accept_identity_partition"];
    vi.stubGlobal("fetch", vi.fn(async (_url, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)));
      const name = names[requests.length - 1];
      return { ok: true, json: async () => ({ done_reason: "stop", message: name
        ? { role: "assistant", content: "", tool_calls: [{ function: { name, arguments: name === "inspect_chapter_referents" ? { offset: 0, limit: 24 } : {} } }] }
        : { role: "assistant", content: '{"status":"complete"}' } }) };
    }));
    try {
      const reviewed = await reviewChapterAssignments({
        config: {
          BOOK_SLUG: "handles", BOOK_SOURCE: "test.epub", INGEST_TARGET_CHAPTER: 2,
          DATABASE_URL: "postgresql://test:test@localhost/test", SUPABASE_URL: "http://localhost:54321", SUPABASE_SERVICE_ROLE_KEY: "test",
          OLLAMA_BASE_URL: "http://ollama.invalid", OLLAMA_EXTRACTION_MODEL: "test", OLLAMA_VISION_MODEL: "test", OLLAMA_EMBEDDING_MODEL: "test", OLLAMA_EMBEDDING_DIMENSIONS: 1024,
          COMPONENT_KIND_REVIEW: "0", IDENTITY_REVIEW_COMPARISONS: "0", IDENTITY_REVIEW_SHARED_PRIOR_HANDLES: flag,
        },
        historian: { resolutionCandidateEntityId: (_set: string, handle: string) => `persistent:${handle}` } as unknown as Historian,
        chapter: 2, blocks, assignments, priorReferenceOffset: 0,
      });
      expect(reviewed.output.entities).toHaveLength(3);
      const inspected = requests[1]!.messages.find(m => m.tool_name === "inspect_chapter_referents")!;
      const page = JSON.parse(inspected.content);
      const manifests = page.referents;
      expect(manifests.map((m: { priorCorpusTargets: Array<{ targetHandle: string }> }) => m.priorCorpusTargets.map(t => t.targetHandle)))
        .toEqual(flag === "0" ? [["p0", "p1"], ["p0", "p1"], ["p0"]] : [["p0", "p1"], ["p1", "p2"], ["p0"]]);
      expect(manifests.map((m: { priorCorpusTargets: Array<{ name: string }> }) => m.priorCorpusTargets.map(t => t.name)))
        .toEqual([["a", "b"], ["b", "c"], ["a"]]);
      expect(requests[0]!.messages[0]!.content.includes("one chapter-wide identity")).toBe(flag !== "0");
    } finally { vi.unstubAllGlobals(); }
  });

  it("reviews a multi-page draft and self-heals incomplete partition coverage", async () => {
    const assignments = Array.from({ length: 17 }, (_, index) =>
      assignment({
        candidateId: `entity:ledger:${index.toString().padStart(2, "0")}`,
        ref: `new:ledger:${index}`,
        preferredName: `Ledger Referent ${index}`,
        blockId: "b1",
        evidenceQuote: "The",
        initialDecision:
          index === 15
            ? {
                referentId: `entity:ledger:${index
                  .toString()
                  .padStart(2, "0")}`,
                decision: "unresolved",
                candidateHandle: null,
                designationKind: null,
              }
            : undefined,
      }),
    );
    const items = buildChapterAssignmentReviewItems(
      assignments,
      blocks,
    );
    const handles = items.map((item) => item.handle);
    const requests: Array<Record<string, unknown>> = [];
    let responseIndex = 0;
    const assistantToolCalls = (
      calls: Array<{ name: string; argumentsValue: unknown }>,
    ) => ({
      message: {
        role: "assistant",
        content: "",
        tool_calls: calls.map(({ name, argumentsValue }) => ({
          function: {
            name,
            arguments: argumentsValue,
          },
        })),
      },
      done_reason: "stop",
    });
    const toolCall = (name: string, argumentsValue: unknown) =>
      assistantToolCalls([{ name, argumentsValue }]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(
          String(init.body),
        ) as Record<string, unknown>;
        requests.push(body);

        const member = (referentHandle: string) => ({
          referentHandle,
          designationKind: "name",
        });
        const joinedComponentsRevision = {
          selectedReferentHandles: [
            handles[0],
            handles[1],
            handles[2],
            handles[16],
          ],
          newObjects: [
            {
              anchorReferentHandle: handles[0],
              members: [
                member(handles[0]!),
                member(handles[16]!),
              ],
              rationale:
                "The source establishes that the final designation continues the first object.",
            },
            {
              anchorReferentHandle: handles[1],
              members: [
                member(handles[1]!),
                member(handles[2]!),
              ],
              rationale:
                "The source establishes a second multi-referent object for testing component-scoped repairs.",
            },
          ],
          priorObjects: [],
          unresolved: [],
        };
        const response = (() => {
          switch (responseIndex) {
            case 0:
              return {
                message: {
                  role: "assistant",
                  content:
                    "| referent | decision |\n|---|---|\n| partial | new |",
                  tool_calls: [],
                },
                done_reason: "stop",
              };
            case 1:
              return toolCall("inspect_chapter_referents", {
                offset: 0,
                limit: 8,
              });
            case 2:
              return toolCall("inspect_chapter_referents", {
                offset: 8,
                limit: 8,
              });
            case 3:
              return toolCall("inspect_chapter_referents", {
                offset: 16,
                limit: 8,
              });
            case 4:
              return assistantToolCalls([
                {
                  name: "review_identity_draft",
                  argumentsValue: {},
                },
                {
                  name: "accept_identity_partition",
                  argumentsValue: {},
                },
              ]);
            case 5:
              return toolCall("review_identity_draft", {});
            case 6:
              return toolCall(
                "revise_identity_components",
                joinedComponentsRevision,
              );
            case 7:
              return toolCall("accept_identity_partition", {});
            case 8:
              return toolCall("revise_identity_components", {
                selectedReferentHandles: [handles[0]],
                newObjects: [{
                  anchorReferentHandle: handles[0],
                  members: [member(handles[0]!)],
                  rationale:
                    "This attempted correction accidentally omits the other member of the affected component.",
                }, {
                  anchorReferentHandle: handles[2],
                  members: [member(handles[2]!)],
                  rationale:
                    "This unselected outsider must make its whole current component part of the repair scope.",
                }],
                priorObjects: [],
                unresolved: [],
              });
            case 9:
              return toolCall("accept_identity_partition", {});
            case 10:
              return toolCall("revise_identity_components", {
                selectedReferentHandles: [handles[3]],
                newObjects: [{
                  anchorReferentHandle: handles[3],
                  members: [member(handles[3]!)],
                  rationale:
                    "This unrelated component is already correct and should remain unchanged.",
                }],
                priorObjects: [],
                unresolved: [],
              });
            case 11:
              return {
                message: {
                  role: "assistant",
                  content: "{\"status\":\"complete\"}",
                  tool_calls: [],
                },
                done_reason: "stop",
              };
            case 12:
              return toolCall("revise_identity_components", {
                selectedReferentHandles: [
                  handles[2],
                  handles[3],
                  handles[16],
                ],
                newObjects: [
                  ...joinedComponentsRevision.newObjects,
                  {
                    anchorReferentHandle: handles[3],
                    members: [member(handles[3]!)],
                    rationale:
                      "The unrelated component remains unchanged while the pending original component is repaired.",
                  },
                ],
                priorObjects: [],
                unresolved: [],
              });
            case 13:
              return toolCall("accept_identity_partition", {});
            case 14:
              return {
                message: {
                  role: "assistant",
                  content: "{\"status\":\"complete\"}",
                  tool_calls: [],
                },
                done_reason: "stop",
              };
            default:
              throw new Error(
                "TEST_IDENTITY_REVIEW_UNEXPECTED_MODEL_CALL",
              );
          }
        })();
        responseIndex += 1;
        return {
          ok: true,
          json: async () => response,
        };
      }),
    );

    try {
      const reviewed = await reviewChapterAssignments({
        config: {
          BOOK_SLUG: "identity-review-test",
          BOOK_SOURCE: "identity-review-test.epub",
          INGEST_TARGET_CHAPTER: 1,
          DATABASE_URL: "postgresql://test:test@localhost:5432/test",
          SUPABASE_URL: "http://localhost:54321",
          SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EXTRACTION_MODEL: "gemma4-test",
          OLLAMA_VISION_MODEL: "vision-test",
          OLLAMA_EMBEDDING_MODEL: "embedding-test",
          OLLAMA_EMBEDDING_DIMENSIONS: 1024,
          // This fixture drives identity tool turns only; kind review has its
          // own production-boundary tests and must not silently degrade here.
          COMPONENT_KIND_REVIEW: "0",
          IDENTITY_REVIEW_COMPARISONS: "0",
        },
        historian: {} as Historian,
        chapter: 1,
        blocks,
        assignments,
        priorReferenceOffset: 0,
      });

      expect(responseIndex).toBe(15);
      expect((requests[0]!.messages as Array<{ content: string }>)[0]!.content)
        .not.toContain("one chapter-wide identity");
      expect(reviewed.review.decisions).toHaveLength(17);
      expect(reviewed.output.entities).toHaveLength(14);
      expect(
        requests.slice(0, 14).every((request) =>
          Object.hasOwn(request, "tools"),
        ),
      ).toBe(true);
      const secondRequestMessages = requests[1]!
        .messages as Array<{ role: string; content?: string }>;
      expect(
        secondRequestMessages.at(-1)?.content,
      ).toContain("inspection is incomplete (0/17)");
      const batchedSemanticResults = (
        requests[5]!.messages as Array<{
          role: string;
          content?: string;
        }>
      )
        .filter((message) => message.role === "tool")
        .slice(-2)
        .map((message) => JSON.parse(message.content!));
      expect(batchedSemanticResults).toEqual([
        expect.objectContaining({
          status: "semantic_tool_batch_rejected",
        }),
        expect.objectContaining({
          status: "semantic_tool_batch_rejected",
        }),
      ]);
      const seventhRequestMessages = requests[6]!
        .messages as Array<{ role: string; content?: string }>;
      const reviewedDraftResult = JSON.parse(
        seventhRequestMessages
          .filter((message) => message.role === "tool")
          .at(-1)!.content!,
      );
      expect(reviewedDraftResult).toMatchObject({
        status: "draft_partition_ready",
        components: expect.arrayContaining([
          expect.objectContaining({
            root: {
              source: "unresolved",
              targetHandle: handles[15],
            },
            members: [
              expect.objectContaining({
                referentHandle: handles[15],
              }),
            ],
          }),
        ]),
      });
      expect(reviewedDraftResult).not.toHaveProperty("toolNotice");
      expect(
        requests
          .flatMap(
            (request) =>
              request.messages as Array<{
                role: string;
                content?: string;
              }>,
          )
          .some((message) =>
            message.content?.includes(
              "\"repeatedCall\":true",
            ),
          ),
      ).toBe(false);
      const acceptedInitialRevisionResult = JSON.parse(
        (
          requests[8]!.messages as Array<{
            role: string;
            content?: string;
          }>
        ).at(-1)!.content!,
      );
      expect(acceptedInitialRevisionResult).toMatchObject({
        status: "partition_accepted",
        componentCount: 15,
      });
      const rejectedCorrectionResult = JSON.parse(
        (
          requests[9]!.messages as Array<{
            role: string;
            content?: string;
          }>
        ).at(-1)!.content!,
      ) as {
        status: string;
        requiredReferentHandles: string[];
        missingHandles: string[];
      };
      expect(rejectedCorrectionResult).toMatchObject({
        status: "component_revision_rejected",
        requiredReferentHandles: [
          handles[0],
          handles[1],
          handles[2],
          handles[16],
        ],
        missingHandles: [handles[16]],
        unexpectedHandles: [handles[2]],
        unrepairedHandles: [
          handles[1],
          handles[2],
        ],
      });
      const staleAcceptanceResult = (
        requests[10]!.messages as Array<{
          role: string;
          content?: string;
        }>
      )
        .filter((message) => message.role === "tool")
        .map((message) => JSON.parse(message.content!))
        .at(-1);
      expect(staleAcceptanceResult).toMatchObject({
        status: "valid_revision_required",
      });
      const unrelatedNoOpResult = JSON.parse(
        (
          requests[11]!.messages as Array<{
            role: string;
            content?: string;
          }>
        ).at(-1)!.content!,
      );
      expect(unrelatedNoOpResult).toMatchObject({
        status: "component_revision_rejected",
        requiredReferentHandles: [
          handles[0],
          handles[1],
          handles[2],
          handles[3],
          handles[16],
        ],
        missingHandles: [],
        unrepairedHandles: [
          handles[0],
          handles[1],
          handles[2],
          handles[16],
        ],
      });
      const correctionReadinessMessages = requests[12]!
        .messages as Array<{ role: string; content?: string }>;
      expect(
        correctionReadinessMessages.at(-1)?.content,
      ).toContain(
        "earlier partition cannot be accepted as stale state",
      );
      expect(
        correctionReadinessMessages.at(-1)?.content,
      ).toContain(
        `(${handles[0]}, ${handles[1]}, ${handles[2]}, ${handles[3]}, ${handles[16]})`,
      );
      const noOpRecoveryResult = JSON.parse(
        (
          requests[13]!.messages as Array<{
            role: string;
            content?: string;
          }>
        ).at(-1)!.content!,
      );
      expect(noOpRecoveryResult).toMatchObject({
        status: "component_revision_ready",
        changedReferentHandles: [
          handles[0],
          handles[1],
          handles[2],
          handles[3],
          handles[16],
        ],
        changedComponents: expect.arrayContaining([
          expect.objectContaining({
            members: [
              expect.objectContaining({
                referentHandle: handles[0],
              }),
              expect.objectContaining({
                referentHandle: handles[16],
              }),
            ],
          }),
          expect.objectContaining({
            members: [
              expect.objectContaining({
                referentHandle: handles[1],
              }),
              expect.objectContaining({
                referentHandle: handles[2],
              }),
            ],
          }),
          expect.objectContaining({
            members: [
              expect.objectContaining({
                referentHandle: handles[3],
              }),
            ],
          }),
        ]),
      });
      expect(
        reviewed.toolTrace.filter(
          (entry) =>
            entry.toolName === "review_identity_draft",
        ).at(-1),
      ).toMatchObject({
        result: {
          components: expect.arrayContaining([
            expect.objectContaining({
              root: {
                source: "unresolved",
                targetHandle: handles[15],
              },
            }),
          ]),
        },
      });
      const toolSchemaWire = JSON.stringify(
        requests[0]!.tools,
      );
      const traceWire = JSON.stringify(reviewed.toolTrace);
      expect(toolSchemaWire.toLowerCase()).not.toContain(
        "receipt",
      );
      expect(traceWire.toLowerCase()).not.toContain("receipt");
      expect(toolSchemaWire).not.toContain(
        "submit_identity_partition",
      );
      expect(
        reviewed.toolTrace.map((entry) => entry.toolName),
      ).not.toContain("submit_identity_partition");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("requires a post-review repair for a pre-review revision attempt", async () => {
    const assignments = [
      assignment({
        candidateId: "entity:premature-revision",
        ref: "new:premature-revision",
        preferredName: "Zhou Mingrui",
        blockId: "b1",
        evidenceQuote: "Zhou Mingrui",
      }),
    ];
    const items = buildChapterAssignmentReviewItems(
      assignments,
      blocks,
    );
    const referentHandle = items[0]!.handle;
    const requests: Array<{
      messages: Array<{
        role: string;
        content?: string;
      }>;
    }> = [];
    const noOpRevision = {
      selectedReferentHandles: [referentHandle],
      newObjects: [{
        anchorReferentHandle: referentHandle,
        members: [{
          referentHandle,
          designationKind: "name",
        }],
        rationale:
          "The source supports retaining this single current component.",
      }],
      priorObjects: [],
      unresolved: [],
    };
    let responseIndex = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as {
          messages: Array<{
            role: string;
            content?: string;
          }>;
        };
        requests.push(body);
        const toolCall = (
          name: string,
          argumentsValue: unknown,
        ) => ({
          message: {
            role: "assistant",
            content: "",
            tool_calls: [{
              function: {
                name,
                arguments: argumentsValue,
              },
            }],
          },
          done_reason: "stop",
        });
        const response = (() => {
          switch (responseIndex) {
            case 0:
              return toolCall("inspect_chapter_referents", {
                offset: 0,
                limit: 8,
              });
            case 1:
              return toolCall(
                "revise_identity_components",
                noOpRevision,
              );
            case 2:
              return toolCall("review_identity_draft", {});
            case 3:
              return toolCall("accept_identity_partition", {});
            case 4:
              return toolCall(
                "revise_identity_components",
                noOpRevision,
              );
            case 5:
              return toolCall("accept_identity_partition", {});
            case 6:
              return {
                message: {
                  role: "assistant",
                  content: "{\"status\":\"complete\"}",
                  tool_calls: [],
                },
                done_reason: "stop",
              };
            default:
              throw new Error(
                "TEST_IDENTITY_REVIEW_UNEXPECTED_MODEL_CALL",
              );
          }
        })();
        responseIndex += 1;
        return {
          ok: true,
          json: async () => response,
        };
      }),
    );

    try {
      const reviewed = await reviewChapterAssignments({
        config: {
          BOOK_SLUG: "identity-review-test",
          BOOK_SOURCE: "identity-review-test.epub",
          INGEST_TARGET_CHAPTER: 1,
          DATABASE_URL: "postgresql://test:test@localhost:5432/test",
          SUPABASE_URL: "http://localhost:54321",
          SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EXTRACTION_MODEL: "gemma4-test",
          OLLAMA_VISION_MODEL: "vision-test",
          OLLAMA_EMBEDDING_MODEL: "embedding-test",
          OLLAMA_EMBEDDING_DIMENSIONS: 1024,
          COMPONENT_KIND_REVIEW: "0",
          IDENTITY_REVIEW_COMPARISONS: "0",
        },
        historian: {} as Historian,
        chapter: 1,
        blocks,
        assignments,
        priorReferenceOffset: 0,
      });

      const latestToolResult = (requestIndex: number) =>
        JSON.parse(
          requests[requestIndex]!.messages
            .filter((message) => message.role === "tool")
            .at(-1)!.content!,
        );
      expect(latestToolResult(2)).toMatchObject({
        status: "draft_review_required",
      });
      expect(latestToolResult(4)).toMatchObject({
        status: "valid_revision_required",
      });
      expect(latestToolResult(5)).toMatchObject({
        status: "component_revision_ready",
        changedReferentHandles: [referentHandle],
      });
      expect(responseIndex).toBe(7);
      expect(reviewed.output.entities).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reviews separate candidate-set handles for one prior entity as one component", async () => {
    const priorCandidate = {
      candidateHandle: "candidate:shared",
      name: "Zhou Mingrui",
      nameKind: "name" as const,
      matchedDesignation: "Zhou Mingrui",
      kind: "person",
      firstKnownChapter: 0,
      exactMatch: false,
      lexicalMatch: false,
      semanticDistance: 0.1,
      excerpt: "The prior corpus describes the same consciousness.",
    };
    const assignments = [
      assignment({
        candidateId: "entity:prior-review:zhou",
        ref: "new:prior-review:zhou",
        preferredName: "Zhou Mingrui",
        blockId: "b1",
        evidenceQuote: "Zhou Mingrui",
        priorCandidates: [priorCandidate],
        initialDecision: {
          referentId: "entity:prior-review:zhou",
          decision: "existing",
          candidateHandle: "candidate:shared",
          designationKind: "name",
        },
        initialTarget: {
          ref: "prior:0",
          preferredName: "Zhou Mingrui",
          kind: "person",
          nameKind: "name",
        },
        initialPriorReference: {
          currentMention: "Zhou Mingrui",
          blockId: "b1",
          receiptId: "prior:0",
          knownName: "Zhou Mingrui",
          knownKind: "person",
          knownNameKind: "name",
        },
      }),
      assignment({
        candidateId: "entity:prior-review:klein",
        ref: "new:prior-review:klein",
        preferredName: "Klein Moretti",
        blockId: "b2",
        evidenceQuote: "Klein Moretti",
        priorCandidates: [priorCandidate],
        initialDecision: {
          referentId: "entity:prior-review:klein",
          decision: "existing",
          candidateHandle: "candidate:shared",
          designationKind: "name",
        },
        initialTarget: {
          ref: "prior:1",
          preferredName: "Zhou Mingrui",
          kind: "person",
          nameKind: "name",
        },
        initialPriorReference: {
          currentMention: "Klein Moretti",
          blockId: "b2",
          receiptId: "prior:1",
          knownName: "Zhou Mingrui",
          knownKind: "person",
          knownNameKind: "name",
        },
      }),
    ];
    const items = buildChapterAssignmentReviewItems(
      assignments,
      blocks,
    );
    const issuedReceipts: unknown[] = [];
    const historian = {
      resolutionCandidateEntityId: () =>
        "11111111-1111-4111-8111-111111111111",
      issueResolutionReceipt: async (input: unknown) => {
        issuedReceipts.push(input);
        return `persistent-receipt:${issuedReceipts.length}`;
      },
      bindReferenceAlias: () => {},
    } as unknown as Historian;
    let responseIndex = 0;
    let reviewedPartition: {
      componentCount: number;
      components: Array<{
        root: {
          source: string;
        };
        members: Array<{
          referentHandle: string;
          designation: string;
        }>;
      }>;
    } | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as {
          messages: Array<{
            role: string;
            content?: string;
          }>;
        };
        const latestToolResult = [...body.messages]
          .reverse()
          .find((message) => message.role === "tool")?.content;
        if (latestToolResult) {
          const parsed = JSON.parse(latestToolResult) as {
            componentCount?: number;
            components?: Array<{
              root: {
                source: string;
              };
              members: Array<{
                referentHandle: string;
                designation: string;
              }>;
            }>;
          };
          if (
            typeof parsed.componentCount === "number" &&
            parsed.components
          ) {
            reviewedPartition = {
              componentCount: parsed.componentCount,
              components: parsed.components,
            };
          }
        }
        const toolCall = (
          name: string,
          argumentsValue: unknown,
        ) => ({
          message: {
            role: "assistant",
            content: "",
            tool_calls: [{
              function: {
                name,
                arguments: argumentsValue,
              },
            }],
          },
          done_reason: "stop",
        });
        const response = (() => {
          if (responseIndex === 0) {
            return toolCall("inspect_chapter_referents", {
              offset: 0,
              limit: 8,
            });
          }
          if (responseIndex === 1) {
            return toolCall("review_identity_draft", {});
          }
          if (responseIndex === 2) {
            return toolCall("accept_identity_partition", {});
          }
          if (responseIndex === 3) {
            return {
              message: {
                role: "assistant",
                content: "{\"status\":\"complete\"}",
                tool_calls: [],
              },
              done_reason: "stop",
            };
          }
          throw new Error(
            "TEST_IDENTITY_REVIEW_UNEXPECTED_MODEL_CALL",
          );
        })();
        responseIndex += 1;
        return {
          ok: true,
          json: async () => response,
        };
      }),
    );

    try {
      const reviewed = await reviewChapterAssignments({
        config: {
          BOOK_SLUG: "identity-review-test",
          BOOK_SOURCE: "identity-review-test.epub",
          INGEST_TARGET_CHAPTER: 1,
          DATABASE_URL: "postgresql://test:test@localhost:5432/test",
          SUPABASE_URL: "http://localhost:54321",
          SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EXTRACTION_MODEL: "gemma4-test",
          OLLAMA_VISION_MODEL: "vision-test",
          OLLAMA_EMBEDDING_MODEL: "embedding-test",
          OLLAMA_EMBEDDING_DIMENSIONS: 1024,
          IDENTITY_REVIEW_COMPARISONS: "0",
        },
        historian,
        chapter: 1,
        blocks,
        assignments,
        priorReferenceOffset: 0,
      });

      expect(reviewedPartition).toMatchObject({
        componentCount: 1,
        components: [{
          root: {
            source: "prior_corpus",
          },
          members: [
            {
              referentHandle: items[0]!.handle,
              designation: "Zhou Mingrui",
            },
            {
              referentHandle: items[1]!.handle,
              designation: "Klein Moretti",
            },
          ],
        }],
      });
      expect(
        reviewed.toolTrace.find(
          (entry) =>
            entry.toolName === "accept_identity_partition",
        ),
      ).toMatchObject({
        arguments: {},
        result: {
          status: "partition_accepted",
          componentCount: 1,
        },
      });
      expect(
        reviewed.priorReferences.map(
          (reference) => reference.receiptId,
        ),
      ).toEqual(["prior:0", "prior:0"]);
      expect(issuedReceipts).toEqual([]);
      expect(responseIndex).toBe(4);
      expect(
        reviewed.toolTrace.map((entry) => entry.toolName),
      ).toEqual([
        "inspect_chapter_referents",
        "review_identity_draft",
        "accept_identity_partition",
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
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
