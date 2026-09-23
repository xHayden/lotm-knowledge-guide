import { beforeEach, describe, expect, it, vi } from "vitest";
import { auditOperation } from "@lotm/llm/audit";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import type { Historian } from "./historian";
import type { ResolutionReviewAssignment } from "./identity-resolution";
import {
  buildChapterAssignmentReviewItems,
  buildDraftChapterAssignmentDecisions,
} from "./identity-review";
import { reviewIdentityComparisons } from "./identity-review-comparisons";
import { structuredAgentChat } from "./ollama";

vi.mock("./ollama", async (original) => ({
  ...(await original<typeof import("./ollama")>()),
  structuredAgentChat: vi.fn(),
}));
vi.mock("@lotm/llm/audit", async (original) => {
  const actual = await original<typeof import("@lotm/llm/audit")>();
  return { ...actual, auditOperation: vi.fn(actual.auditOperation) };
});
const blocks: SourceBlock[] = [
  "Nera held her compass.",
  "The captain smiled.",
  "Nera's face was wet.",
].map((text, i) => ({
  id: `b${i}`,
  order: i,
  kind: "paragraph",
  text,
  startCodePoint: i * 50,
  endCodePoint: i * 50 + text.length,
}));
const assignments = ["Nera", "The captain", "Nera's face"].map(
  (name, i): ResolutionReviewAssignment => ({
    entity: {
      candidateId: `e${i}`,
      ref: `new:${i}`,
      preferredName: name,
      kind: "person",
      nameKind: "provisional",
      blockId: `b${i}`,
      evidenceQuote: name,
    },
    context: blocks[i]!.text,
    priorCandidateSetId: `set:${i}`,
    priorCandidates: [],
    initialDecision: {
      referentId: `e${i}`,
      decision: "new",
      candidateHandle: null,
      designationKind: "provisional",
    },
    initialTarget: null,
    initialPriorReference: null,
  }),
);
const config = { OLLAMA_EXTRACTION_MODEL: "fixture" } as IngestionConfig;
const result = (
  comparisons: Array<{
    candidateHandle: string;
    relationship: "same_object" | "different_objects" | "uncertain";
  }> = [],
  ifNoPriorMatch: "new" | "unresolved" = "new",
) => ({
  currentMeaning: "A source-attested referent.",
  comparisons: comparisons.map((c) => ({
    ...c,
    candidateMeaning: "The supplied candidate.",
    rationale: "Fixture semantic judgment.",
  })),
  ifNoPriorMatch,
  designationKind: "provisional",
});
type Options = NonNullable<Parameters<typeof structuredAgentChat>[5]>;
function final(options: Options, value: unknown, turn = 1) {
  options.onTrace?.({
    phase: "assistant",
    turn,
    content: JSON.stringify(value),
    doneReason: "stop",
    toolCalls: [],
    toolsEnabled: true,
  });
}
function receiveSource(options: Options) {
  const readiness = options.finalReadiness?.();
  expect(readiness?.ready).toBe(false);
  if (!readiness || readiness.ready) throw Error("Expected evidence delivery");
  options.onTrace?.({
    phase: "control",
    turn: 1,
    action: "continue_required_work",
    reason: "application_incomplete",
    feedback: readiness.feedback,
    progressKey: readiness.progressKey,
  });
  return readiness.feedback;
}
function run(input = assignments, historian = {} as Historian, runtimeConfig = config) {
  const items = buildChapterAssignmentReviewItems(input, blocks);
  return reviewIdentityComparisons({
    config: runtimeConfig,
    chapter: 2,
    items,
    blocks,
    draftDecisions: buildDraftChapterAssignmentDecisions(items),
    historian,
    priorObjectHandle: (target) => target.candidateHandle,
  });
}
beforeEach(() => vi.clearAllMocks());

describe("comparison identity owner", () => {
  it.each([undefined, "1", "0"])("advertises each lookup's actual scope, including dual-scope candidates (%s)", async (flag) => {
    const prior = (handle: string) => ({
      candidateHandle: handle, name: "Earlier person", nameKind: "name" as const,
      matchedDesignation: null, kind: "person", firstKnownChapter: 1,
      exactMatch: false, lexicalMatch: false, semanticDistance: 0.2, excerpt: "Earlier source.",
    });
    const input = assignments.map((a, i) => ({
      ...a, priorCandidates: i === 0 ? [prior("prior:0")] : i === 2 ? [prior("prior:0"), prior("prior:1")] : [],
    }));
    const historian = {
      resolutionCandidateEntityId: (_set: string, handle: string) => handle,
      call: vi.fn(async () => ({ status: "ok" })),
    } as unknown as Historian;
    vi.mocked(structuredAgentChat).mockImplementation(async (_config, schema, messages, tools, execute, options = {}) => {
      const packet = JSON.parse(messages[1]!.content!);
      const definitions = tools as Array<{function: {name: string; parameters: {properties: {candidateHandle?: {enum: string[]}}}}}>;
      const handles = (name: string) => definitions.find(t => t.function.name === name)?.function.parameters.properties.candidateHandle?.enum;
      const first = packet.currentReferent.referentHandle === "r0";
      if (first) {
        expect(handles("inspect_candidate")).toBeUndefined();
        expect(handles("inspect_prior_target")).toEqual(["c0"]);
      }
      if (packet.currentReferent.referentHandle === "r2") {
        expect(handles("inspect_candidate")).toEqual(flag === "0" ? ["c0", "c1", "c2"] : ["c0", "c1"]);
        expect(handles("inspect_prior_target")).toEqual(flag === "0" ? ["c0", "c1", "c2"] : ["c0", "c2"]);
        await expect(execute("inspect_candidate", {candidateHandle: "c2"})).rejects.toMatchObject({issues: expect.any(Array)});
        await expect(execute("inspect_prior_target", {candidateHandle: "c1", query: "Evidence"})).rejects.toMatchObject({issues: expect.any(Array)});
        for (const candidateHandle of ["c0", "c1"]) await execute("inspect_candidate", {candidateHandle});
        for (const candidateHandle of ["c0", "c2"]) await execute("inspect_prior_target", {candidateHandle, query: "Evidence"});
      }
      const value = result(packet.candidates.map((c: {candidateHandle: string}) => ({
        candidateHandle: c.candidateHandle, relationship: first ? "same_object" : "different_objects",
      })));
      final(options, value);
      return schema.parse(value);
    });
    await run(input, historian, {...config, IDENTITY_REVIEW_TOOL_SCOPES: flag as "0" | "1" | undefined});
    expect(historian.call).toHaveBeenCalledTimes(4);
  });

  it("returns an empty review without model work when no referents exist", async () => {
    expect(await run([])).toEqual({ review: { decisions: [] }, toolTrace: [] });
    expect(structuredAgentChat).not.toHaveBeenCalled();
  });

  it("rejects missing source before starting model work", async () => {
    const items = buildChapterAssignmentReviewItems(assignments, blocks);
    await expect(reviewIdentityComparisons({
      config,
      chapter: 2,
      items,
      blocks: blocks.slice(1),
      draftDecisions: buildDraftChapterAssignmentDecisions(items),
      historian: {} as Historian,
      priorObjectHandle: (target) => target.candidateHandle,
    })).rejects.toThrow("IDENTITY_REVIEW_SOURCE_BLOCK_MISSING");
    expect(structuredAgentChat).not.toHaveBeenCalled();
  });

  it("distinguishes a displayed prior card's origin from its retained receipt anchor", async () => {
    const input = assignments.slice(0, 2).map((assignment, index) => ({
      ...assignment,
      priorCandidates: [
        {
          candidateHandle: `candidate:${index}`,
          name: "Nera",
          nameKind: "name" as const,
          matchedDesignation: null,
          kind: "person",
          firstKnownChapter: 1,
          exactMatch: false,
          lexicalMatch: false,
          semanticDistance: 0.1,
          excerpt: "Nera is the captain.",
        },
      ],
    }));
    const items = buildChapterAssignmentReviewItems(input, blocks);
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_config, schema, messages, _tools, _execute, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        expect(packet.candidates).toHaveLength(1);
        expect(packet.candidates[0]).not.toHaveProperty("priorCard");
        const value = result([
          { candidateHandle: "c0", relationship: "same_object" },
        ]);
        final(options, value);
        if (packet.currentReferent.referentHandle === "r1") {
          receiveSource(options);
          final(options, value, 2);
        }
        return schema.parse(value);
      },
    );
    const reviewed = await reviewIdentityComparisons({
      config,
      chapter: 2,
      items,
      blocks,
      draftDecisions: buildDraftChapterAssignmentDecisions(items),
      historian: {} as Historian,
      priorObjectHandle: () => "one-persistent-entity",
    });
    expect(reviewed.toolTrace[1]!.arguments).toMatchObject({
      candidateBindings: [
        {
          candidateHandle: "c0",
          priorTarget: {
            anchorReferentHandle: "r0",
            candidateSetId: "set:0",
            candidateHandle: "candidate:0",
          },
          priorCardSource: {
            referentHandle: "r1",
            candidateSetId: "set:1",
            candidateHandle: "candidate:1",
          },
        },
      ],
    });
    expect(
      reviewed.review.decisions.map((d) => [d.decision, d.targetHandle]),
    ).toEqual([
      ["existing", "p0"],
      ["existing", "r0"],
    ]);
  });

  it("records candidate bindings before a later referent fails", async () => {
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_config, schema, messages, _tools, _execute, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        if (packet.currentReferent.referentHandle === "r1")
          throw Error("HISTORIAN_SOURCE_INVARIANT_FAILED");
        const value = result();
        final(options, value);
        return schema.parse(value);
      },
    );
    await expect(run()).rejects.toThrow("HISTORIAN_SOURCE_INVARIANT_FAILED");
    const scopes = vi
      .mocked(auditOperation)
      .mock.calls.filter(
        ([operation]) => operation === "chapter_identity_comparison",
      );
    expect(scopes).toHaveLength(2);
    expect(scopes[1]![1]).toMatchObject({
      chapter: 2,
      referentHandle: "r1",
      candidateBindings: [
        { candidateHandle: "c0", referentHandles: ["r0"], priorTarget: null },
      ],
    });
  });

  it("assembles only explicit equivalence and delivers selected source before acceptance", async () => {
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_config, schema, messages, _tools, _execute, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        expect(packet).not.toHaveProperty("candidateBindings");
        const handle = packet.currentReferent.referentHandle;
        if (handle === "r0") {
          expect(packet.candidates).toEqual([]);
          expect(packet.comparisonScope).toContain("Return comparisons: []");
        } else {
          expect(packet).not.toHaveProperty("comparisonScope");
        }
        const value = result(
          handle === "r0"
            ? []
            : [
                {
                  candidateHandle: "c0",
                  relationship:
                    handle === "r1" ? "same_object" : "different_objects",
                },
              ],
        );
        final(options, value);
        if (handle === "r1") {
          expect(packet.candidates[0].currentChapterObject).toEqual([
            { designation: "Nera", blockId: "b0", evidenceQuote: "Nera" },
          ]);
          expect(packet.reviewedSourceBlocks).toEqual([
            { id: "b0", text: blocks[0]!.text },
          ]);
          expect(receiveSource(options)).toContain("Nera held her compass.");
          final(options, value, 2);
        }
        expect(options.finalReadiness?.()).toEqual({ ready: true });
        return schema.parse(value);
      },
    );
    const output = await run();
    expect(
      output.review.decisions.map((d) => [d.decision, d.targetHandle]),
    ).toEqual([
      ["new", null],
      ["existing", "r0"],
      ["new", null],
    ]);
    expect(output.toolTrace).toHaveLength(3);
    expect(output.toolTrace[1]!.arguments).toMatchObject({
      candidateBindings: [
        { candidateHandle: "c0", referentHandles: ["r0"], priorTarget: null },
      ],
    });
    expect(output.toolTrace[2]!.arguments).toMatchObject({
      candidateBindings: [
        {
          candidateHandle: "c0",
          referentHandles: ["r0", "r1"],
          priorTarget: null,
        },
      ],
    });
    expect(output.toolTrace[1]!.result).toMatchObject({
      trace: expect.arrayContaining([
        expect.objectContaining({
          phase: "control",
          action: "continue_required_work",
        }),
      ]),
    });
  });

  it("does not infer identity from identical names or explanatory prose", async () => {
    const input = assignments.slice(0, 2).map((a) => ({
      ...a,
      entity: { ...a.entity, preferredName: "Captain" },
    }));
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        const value = result(
          packet.currentReferent.referentHandle === "r0"
            ? []
            : [{ candidateHandle: "c0", relationship: "different_objects" }],
        );
        value.currentMeaning = "These words resemble another name.";
        final(options, value);
        return schema.parse(value);
      },
    );
    expect((await run(input)).review.decisions.map((d) => d.decision)).toEqual([
      "new",
      "new",
    ]);
  });

  it("requires same-block comparisons without treating shared source as identity", async () => {
    const sourceBlocks = [{ ...blocks[0]!, text: "Nera, the captain, held her compass." }];
    const input = ["Nera", "the captain", "her compass"].map((name, index) => ({
      ...assignments[index]!,
      entity: { ...assignments[index]!.entity, preferredName: name, evidenceQuote: name, blockId: "b0" },
      context: sourceBlocks[0]!.text,
    }));
    const items = buildChapterAssignmentReviewItems(input, sourceBlocks);
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_config, schema, messages, _tools, _execute, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        const handle = packet.currentReferent.referentHandle;
        expect(packet.draftDecision).toBe("new");
        expect(packet.requiredComparisons).toEqual(handle === "r0" ? [] : ["c0"]);
        const value = result(handle === "r0" ? [] : [{ candidateHandle: "c0",
          relationship: handle === "r1" ? "same_object" : "different_objects" }]);
        final(options, value);
        if (handle === "r1") { receiveSource(options); final(options, value, 2); }
        return schema.parse(value);
      },
    );
    const reviewed = await reviewIdentityComparisons({ config, chapter: 2, items,
      blocks: sourceBlocks, draftDecisions: buildDraftChapterAssignmentDecisions(items),
      historian: {} as Historian, priorObjectHandle: (target) => target.candidateHandle });
    expect(reviewed.review.decisions.map(d => [d.decision, d.targetHandle])).toEqual([
      ["new", null], ["existing", "r0"], ["new", null],
    ]);
  });

  it("retains explicit unresolved referents without publishing or silently dropping them", async () => {
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        const value = result(packet.requiredComparisons.map((candidateHandle: string) => ({
          candidateHandle, relationship: "uncertain" as const,
        })), "unresolved");
        final(options, value);
        return schema.parse(value);
      },
    );
    const output = await run();
    expect(output.review.decisions).toHaveLength(3);
    expect(
      output.review.decisions.every(
        (d) =>
          d.decision === "unresolved" &&
          d.targetHandle === null &&
          d.designationKind === null,
      ),
    ).toBe(true);
  });

  it("keeps the standard non-thinking agent policy for every designation kind", async () => {
    const input = assignments.map((a, i) => ({
      ...a,
      entity: { ...a.entity, preferredName: "Captain", nameKind: i === 1 ? "title" as const : "provisional" as const },
    }));
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        expect(options).not.toHaveProperty("think");
        const value = result(packet.requiredComparisons.map((candidateHandle: string) => ({
          candidateHandle, relationship: "different_objects" as const,
        })));
        final(options, value);
        return schema.parse(value);
      },
    );
    expect((await run(input)).review.decisions.map(d => d.decision)).toEqual(["new", "new", "new"]);
  });

  it("requires adjacent-context candidates and a distant draft target without deciding identity", async () => {
    const sourceBlocks = Array.from({ length: 9 }, (_, i) => ({
      ...blocks[0]!, id: `b${i}`, order: i, text: `Entity ${i} stood there.`,
    }));
    const input = [0, 3, 4, 8].map((blockIndex, i) => ({
      ...assignments[0]!,
      entity: { ...assignments[0]!.entity, candidateId: `e${i}`, ref: `new:${i}`,
        preferredName: `Entity ${blockIndex}`, evidenceQuote: `Entity ${blockIndex}`, blockId: `b${blockIndex}` },
      context: sourceBlocks[blockIndex]!.text,
      ...(i === 3 ? { initialDecision: { ...assignments[0]!.initialDecision, decision: "existing" as const },
        initialTarget: { ref: "new:0", preferredName: "Entity 0", kind: "person" as const } } : {}),
    }));
    const items = buildChapterAssignmentReviewItems(input, sourceBlocks);
    const expected = [[], ["c0"], ["c1"], ["c0"]];
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        expect(packet.requiredComparisons).toEqual(expected[Number(packet.currentReferent.referentHandle.slice(1))]);
        const value = result(packet.requiredComparisons.map((candidateHandle: string) => ({
          candidateHandle, relationship: "different_objects" as const,
        })));
        final(options, value);
        return schema.parse(value);
      },
    );
    const reviewed = await reviewIdentityComparisons({ config, chapter: 2, items,
      blocks: sourceBlocks, draftDecisions: buildDraftChapterAssignmentDecisions(items),
      historian: {} as Historian, priorObjectHandle: target => target.candidateHandle });
    expect(reviewed.review.decisions.map(d => d.decision)).toEqual(["new", "new", "new", "new"]);
  });

  it("retries the failed referent with fresh invocation state, retaining earlier accepted work", async () => {
    const seeds: number[] = [];
    let calls = 0;
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        calls++;
        if (packet.currentReferent.referentHandle === "r1") {
          seeds.push(options.seed!);
          if (seeds.length < 4) throw Error("OLLAMA_AGENT_RESPONSE_EMPTY");
        }
        const value = result(packet.requiredComparisons.map((candidateHandle: string) => ({
          candidateHandle, relationship: "different_objects" as const,
        })));
        final(options, value);
        return schema.parse(value);
      },
    );
    expect((await run()).review.decisions).toHaveLength(3);
    expect(seeds).toEqual([42, 43, 44, 45]);
    expect(calls).toBe(6);
  });

  it("fails closed on an omitted draft comparison without leaking partial mutations", async () => {
    const input = assignments.slice(0, 2).map((a, i) =>
      i
        ? {
            ...a,
            initialDecision: {
              ...a.initialDecision,
              decision: "existing" as const,
            },
            initialTarget: {
              ref: "new:0",
              preferredName: "Nera",
              kind: "person" as const,
            },
          }
        : a,
    );
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, _m, _t, _e, options = {}) => {
        const value = result();
        final(options, value);
        return schema.parse(value);
      },
    );
    await expect(run(input)).rejects.toThrow("IDENTITY_COMPARISONS_INCOMPLETE");
    expect(structuredAgentChat).toHaveBeenCalledTimes(5);
  });

  it("rejects a transitive join contradicting an explicit different-object judgment", async () => {
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        const handle = packet.currentReferent.referentHandle;
        const value = result(
          handle === "r0"
            ? []
            : handle === "r1"
              ? [{ candidateHandle: "c0", relationship: "different_objects" }]
              : [
                  { candidateHandle: "c0", relationship: "same_object" },
                  { candidateHandle: "c1", relationship: "same_object" },
                ],
        );
        final(options, value);
        if (handle === "r2") {
          expect(packet.earlierDifferentObjects.pairs).toEqual([{
            leftCandidate: "c1", rightCandidate: "c0", rationale: "Fixture semantic judgment.",
          }]);
          receiveSource(options);
          final(options, value, 2);
          expect(options.finalReadiness?.()).toMatchObject({
            ready: false,
            feedback: expect.stringContaining(
              "contradictoryEarlierComparisons",
            ),
          });
          const readiness = options.finalReadiness?.();
          if (!readiness || readiness.ready) throw Error("Expected conflict feedback");
          expect(readiness.feedback).toContain('"leftCandidate":"c1","rightCandidate":"c0"');
          expect(readiness.feedback).not.toContain('"left":"r1"');
        }
        return schema.parse(value);
      },
    );
    await expect(run()).rejects.toThrow("IDENTITY_COMPARISONS_INCOMPLETE");
    expect(structuredAgentChat).toHaveBeenCalledTimes(6);
  });

  it("lets a later designation bind an earlier new object through its own prior candidate set", async () => {
    const input = assignments.slice(0, 2).map((a, i) =>
      i
        ? {
            ...a,
            priorCandidates: [
              {
                candidateHandle: "prior:captain",
                name: "Nera",
                nameKind: "name" as const,
                matchedDesignation: "Nera",
                kind: "person" as const,
                firstKnownChapter: 1,
                exactMatch: false,
                lexicalMatch: false,
                semanticDistance: 0.2,
                excerpt: "Nera is the captain.",
              },
            ],
          }
        : a,
    );
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        const value = result(
          packet.currentReferent.referentHandle === "r0"
            ? []
            : [
                { candidateHandle: "c0", relationship: "same_object" },
                { candidateHandle: "c1", relationship: "same_object" },
              ],
        );
        final(options, value);
        if (packet.currentReferent.referentHandle === "r1") {
          receiveSource(options);
          final(options, value, 2);
        }
        return schema.parse(value);
      },
    );
    expect(
      (await run(input)).review.decisions.map((d) => [
        d.referentHandle,
        d.decision,
        d.targetHandle,
      ]),
    ).toEqual([
      ["r0", "existing", "r1"],
      ["r1", "existing", "p0"],
    ]);
  });

  it("does not silently merge two distinct stored prior identities", async () => {
    const input = assignments.slice(0, 2).map((a, i) => ({
      ...a,
      priorCandidates: [
        {
          candidateHandle: `prior:${i}`,
          name: a.entity.preferredName,
          nameKind: "name" as const,
          matchedDesignation: null,
          kind: "person" as const,
          firstKnownChapter: 1,
          exactMatch: false,
          lexicalMatch: false,
          semanticDistance: 0.2,
          excerpt: "Earlier source.",
        },
      ],
    }));
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        const value = result(
          packet.candidates.map((c: { candidateHandle: string }) => ({
            candidateHandle: c.candidateHandle,
            relationship: "same_object" as const,
          })),
        );
        final(options, value);
        if (packet.currentReferent.referentHandle === "r1") {
          receiveSource(options);
          final(options, value, 2);
        }
        return schema.parse(value);
      },
    );
    await expect(run(input)).rejects.toThrow("IDENTITY_COMPARISONS_INCOMPLETE");
    expect(structuredAgentChat).toHaveBeenCalledTimes(5);
  });

  it("allows later evidence to resolve a previously uncertain comparison", async () => {
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, schema, messages, _t, _e, options = {}) => {
        const packet = JSON.parse(messages[1]!.content!);
        const handle = packet.currentReferent.referentHandle;
        const value = result(
          handle === "r0"
            ? []
            : handle === "r1"
              ? [{ candidateHandle: "c0", relationship: "uncertain" }]
              : [
                  { candidateHandle: "c0", relationship: "same_object" },
                  { candidateHandle: "c1", relationship: "same_object" },
                ],
        );
        final(options, value);
        if (handle === "r2") {
          receiveSource(options);
          final(options, value, 2);
        }
        return schema.parse(value);
      },
    );
    expect(
      (await run()).review.decisions.map((d) => [d.decision, d.targetHandle]),
    ).toEqual([
      ["new", null],
      ["existing", "r0"],
      ["existing", "r0"],
    ]);
  });

  it("does not retry a deterministic historian failure", async () => {
    const input = [
      {
        ...assignments[0]!,
        priorCandidates: [
          {
            candidateHandle: "prior:0",
            name: "Nera",
            nameKind: "name" as const,
            matchedDesignation: null,
            kind: "person" as const,
            firstKnownChapter: 1,
            exactMatch: false,
            lexicalMatch: false,
            semanticDistance: 0.2,
            excerpt: "Earlier source.",
          },
        ],
      },
    ];
    const historian = {
      resolutionCandidateEntityId: () => "prior-id",
      call: vi.fn(async () => {
        throw Error("HISTORIAN_SOURCE_INVARIANT_FAILED");
      }),
    } as unknown as Historian;
    vi.mocked(structuredAgentChat).mockImplementation(
      async (_c, _schema, _messages, _tools, execute) =>
        execute("inspect_prior_target", {
          candidateHandle: "c0",
          query: "Nera",
        }),
    );
    await expect(run(input, historian)).rejects.toThrow(
      "HISTORIAN_SOURCE_INVARIANT_FAILED",
    );
    expect(structuredAgentChat).toHaveBeenCalledTimes(1);
  });
});
