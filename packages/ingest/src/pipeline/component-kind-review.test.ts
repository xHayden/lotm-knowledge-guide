import { beforeEach, describe, expect, it, vi } from "vitest";

const cacheState = vi.hoisted(() => ({
  values: new Map<string, unknown>(),
}));

vi.mock("../lib/cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/cache")>();
  return {
    ...actual,
    cachedJsonArtifact: async <Output>(input: {
      key: unknown;
      schema: {
        parse: (value: unknown) => Output;
        safeParse: (
          value: unknown,
        ) => { success: true; data: Output } | { success: false };
      };
      generate: () => Promise<Output>;
      accept?: (value: Output) => boolean;
      shouldCache?: (value: Output) => boolean;
    }) => {
      const key = JSON.stringify(input.key);
      if (cacheState.values.has(key)) {
        const cached = input.schema.safeParse(cacheState.values.get(key));
        if (cached.success && (!input.accept || input.accept(cached.data))) {
          return { value: cached.data, cacheHit: true };
        }
      }
      const generated = input.schema.parse(await input.generate());
      if (!input.shouldCache || input.shouldCache(generated)) {
        cacheState.values.set(key, generated);
      }
      return { value: generated, cacheHit: false };
    },
  };
});

vi.mock("./ollama", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ollama")>();
  return { ...actual, structuredChat: vi.fn() };
});

import {
  prepareComponentKindReviewRequest,
  ComponentKindBoundaryConflictError,
  reviewAcceptedIdentityComponentKinds,
  type AcceptedComponentKindReviewPartition,
  type AcceptedIdentityComponentKindPacket,
} from "./component-kind-review";
import {
  componentKindPacket as component,
  componentKindPartition as partition,
  componentKindReviewTestConfig as config,
  componentKindSourceBlock as sourceBlock,
} from "./component-kind-review-test-support";
import { structuredChat } from "./ollama";

beforeEach(() => {
  cacheState.values.clear();
  vi.mocked(structuredChat).mockReset();
});

describe("isolated accepted-component kind review", () => {
  it("includes an accepted meaning only when supplied and keys the changed member card", async () => {
    const legacy = component({
      handle: "component:meaning", referentHandle: "r0", name: "Hound Pub",
      sourceOrder: 1, targetText: "They met at Hound Pub.",
      priorOrInitialKind: "place",
    });
    const enriched = {
      ...legacy,
      members: [{ ...legacy.members[0]!, currentMeaning: "The place discussed by the identity owner." }],
    };
    const oldRequest = prepareComponentKindReviewRequest(legacy).request;
    const newRequest = prepareComponentKindReviewRequest(enriched).request;
    expect(oldRequest.members[0]).not.toHaveProperty("currentMeaning");
    expect(newRequest.members[0]).toHaveProperty("currentMeaning", "The place discussed by the identity owner.");
    expect(newRequest.componentFingerprint).not.toBe(oldRequest.componentFingerprint);
    const { currentMeaning: _meaning, ...memberWithoutMeaning } = newRequest.members[0]!;
    expect({ ...newRequest, componentFingerprint: oldRequest.componentFingerprint,
      members: [memberWithoutMeaning] }).toEqual(oldRequest);
    expect(JSON.stringify({ ...newRequest, componentFingerprint: oldRequest.componentFingerprint,
      members: [memberWithoutMeaning] })).toBe(JSON.stringify(oldRequest));
    vi.mocked(structuredChat).mockResolvedValue({ kind: "place", rationale: "The place kind remains." });
    await reviewAcceptedIdentityComponentKinds({ config, partition: partition([legacy]) });
    await reviewAcceptedIdentityComponentKinds({ config, partition: partition([enriched]) });
    await reviewAcceptedIdentityComponentKinds({ config, partition: partition([legacy]) });
    expect(structuredChat).toHaveBeenCalledTimes(2);
  });

  it("keys potion-scope guidance with its prompt without changing the packet or schema", async () => {
    const packet = component({
      handle: "component:known-potion",
      referentHandle: "r0",
      name: "Moon tea",
      sourceOrder: 1,
      targetText: "She wanted the formula for Moon tea.",
      priorOrInitialKind: "potion",
    });
    vi.mocked(structuredChat).mockResolvedValue({
      kind: "potion", rationale: "The established kind is unchanged.",
    });
    const on = { config, partition: partition([packet]) };
    await reviewAcceptedIdentityComponentKinds(on);
    await reviewAcceptedIdentityComponentKinds(on);
    expect(structuredChat).toHaveBeenCalledTimes(1);
    await reviewAcceptedIdentityComponentKinds({
      ...on, config: { ...config, COMPONENT_KIND_POTION_SCOPE: "0" },
    });
    expect(structuredChat).toHaveBeenCalledTimes(2);
    const [enabled, disabled] = vi.mocked(structuredChat).mock.calls;
    expect(enabled![2][0]).not.toEqual(disabled![2][0]);
    expect(enabled![2].slice(1)).toEqual(disabled![2].slice(1));
    expect(enabled![1].toJSONSchema()).toEqual(disabled![1].toJSONSchema());
    expect(cacheState.values.size).toBe(2);
  });

  it("keeps the wire request identical across keep-evidence arms and separates their caches", async () => {
    const packet = component({
      handle: "component:keep-evidence-cache",
      referentHandle: "r0",
      name: "Hound Pub",
      sourceOrder: 1,
      targetText: "They met at Hound Pub.",
      priorOrInitialKind: "place",
    });
    const answer = {
      kind: "place",
      evidence: [{ role: "primary", citationRef: "e0", exactQuote: "Hound Pub" }],
      rationale: "The kind is unchanged.",
    };
    vi.mocked(structuredChat).mockResolvedValue(answer);
    const on = { config, partition: partition([packet]) };
    await reviewAcceptedIdentityComponentKinds(on);
    const cached = await reviewAcceptedIdentityComponentKinds(on);
    expect(cached.decisions[0]?.cacheHit).toBe(true);
    expect(structuredChat).toHaveBeenCalledTimes(1);
    expect([...cacheState.values.values()]).toEqual([answer]);

    await expect(reviewAcceptedIdentityComponentKinds({
      ...on, config: { ...config, COMPONENT_KIND_KEEP_EVIDENCE: "0" },
    })).rejects.toMatchObject({ code: "UNCHANGED_KIND_EVIDENCE_FORBIDDEN" });
    const [enabled, disabled] = vi.mocked(structuredChat).mock.calls;
    expect(disabled![2]).toEqual(enabled![2]);
    expect(disabled![1].toJSONSchema()).toEqual(enabled![1].toJSONSchema());
    expect([...cacheState.values.values()]).toEqual([answer]);
  });

  it("uses one fresh call per component and aggregates in source order", async () => {
    const apprentice = component({
      handle: "component:apprentice",
      referentHandle: "r-apprentice",
      name: "Apprentice",
      sourceOrder: 20,
      targetText: "Apprentice appeared in the following notes.",
      candidateKind: "potion",
      adjacentBlocks: [
        sourceBlock(
          "block:apprentice-context",
          19,
          "Sequence 9 was known as Apprentice.",
        ),
      ],
    });
    const houndPub = component({
      handle: "component:hound-pub",
      referentHandle: "r-hound-pub",
      name: "Hound Pub",
      sourceOrder: 40,
      targetText: "They agreed to meet at the Hound Pub.",
      priorOrInitialKind: "place",
      candidateKind: "unknown",
    });
    vi.mocked(structuredChat).mockImplementation(
      async (_config, _schema, messages) => {
        const request = JSON.parse(messages[1]!.content!);
        if (request.componentHandle === "component:apprentice") {
          return {
            kind: "sequence",
            evidence: [
              {
                role: "primary",
                citationRef: "e0",
                exactQuote: "Sequence 9 was known as Apprentice.",
              },
            ],
            rationale:
              "The adjacent source explicitly identifies the designation as a Sequence.",
          };
        }
        return {
          kind: "place",
          rationale: "The accepted place kind remains supported.",
        };
      },
    );

    const first = await reviewAcceptedIdentityComponentKinds({
      config,
      partition: partition([houndPub, apprentice]),
    });

    expect(first.decisions.map((decision) => decision.componentHandle)).toEqual(
      ["component:apprentice", "component:hound-pub"],
    );
    expect(first.decisions[0]).toMatchObject({
      disposition: "set",
      kind: "sequence",
      evidenceReferentHandle: "r-apprentice",
      evidenceCandidateId: "candidate:component:apprentice",
      evidenceBlockId: "block:apprentice-context",
      evidenceQuote: "Sequence 9 was known as Apprentice.",
      cacheHit: false,
    });
    expect(first.decisions[0]).not.toHaveProperty("citationRef");
    expect(first.decisions[1]).toMatchObject({
      disposition: "keep",
      kind: "place",
      evidenceQuote: null,
      cacheHit: false,
    });
    expect(structuredChat).toHaveBeenCalledTimes(2);
    const calls = vi.mocked(structuredChat).mock.calls;
    expect(calls[0]![2]).not.toBe(calls[1]![2]);
    expect(calls.map((call) => call[2].map((message) => message.role))).toEqual(
      [
        ["system", "user"],
        ["system", "user"],
      ],
    );
    for (const call of calls) {
      expect(call[3]).toMatchObject({
        think: false,
        numPredict: 8_192,
        maxRepairs: 1,
        maxRetries: 0,
        seed: 42,
        operation: "component_kind_review",
      });
      const request = JSON.parse(call[2][1]!.content!);
      expect(request.candidateKindsAreAuthoritative).toBe(false);
      expect(request.citationSources).toEqual(
        request.members.flatMap(
          (member: {
            referentHandle: string;
            sourceBlocks: Array<{ citationRef: string; blockId: string }>;
          }) =>
            member.sourceBlocks.map((block) => ({
              citationRef: block.citationRef,
              referentHandle: member.referentHandle,
              blockId: block.blockId,
            })),
        ),
      );
    }

    const second = await reviewAcceptedIdentityComponentKinds({
      config,
      partition: partition([apprentice, houndPub]),
    });
    expect(structuredChat).toHaveBeenCalledTimes(2);
    expect(second.decisions.every((decision) => decision.cacheHit)).toBe(true);
    expect(second.decisionSetHash).toBe(first.decisionSetHash);

    const reboundPartitionHash = "accepted-partition-after-unrelated-change";
    const rebound = [apprentice, houndPub].map((packet) => ({
      ...packet,
      partitionHash: reboundPartitionHash,
    }));
    const third = await reviewAcceptedIdentityComponentKinds({
      config,
      partition: {
        status: "accepted",
        partitionHash: reboundPartitionHash,
        requiredComponents: rebound,
      },
    });
    expect(structuredChat).toHaveBeenCalledTimes(2);
    expect(third.decisions.every((decision) => decision.cacheHit)).toBe(true);
    expect(
      third.decisions.every(
        (decision) => decision.partitionHash === reboundPartitionHash,
      ),
    ).toBe(true);
    expect(third.decisionSetHash).not.toBe(first.decisionSetHash);
  });

  it("fails with a typed conflict when packets cross partitions", async () => {
    const houndPub = component({
      handle: "component:hound-pub",
      referentHandle: "r-hound-pub",
      name: "Hound Pub",
      sourceOrder: 70,
      targetText: "They entered the Hound Pub.",
    });
    const crossedPartition = {
      ...houndPub,
      partitionHash: "different-partition",
    } satisfies AcceptedIdentityComponentKindPacket;

    const error = await reviewAcceptedIdentityComponentKinds({
      config,
      partition: partition([crossedPartition]),
    }).catch((caught) => caught);
    expect(error).toBeInstanceOf(ComponentKindBoundaryConflictError);
    expect(error).toMatchObject({
      code: "PARTITION_HASH_MISMATCH",
      componentHandle: "component:hound-pub",
    });
    expect(structuredChat).not.toHaveBeenCalled();

    const malformed = {
      ...partition([houndPub]),
      status: "draft",
    } as unknown as AcceptedComponentKindReviewPartition;
    const packetError = await reviewAcceptedIdentityComponentKinds({
      config,
      partition: malformed,
    }).catch((caught) => caught);
    expect(packetError).toBeInstanceOf(ComponentKindBoundaryConflictError);
    expect((packetError as Error).cause).toMatchObject({
      name: "ZodError",
    });
    expect(structuredChat).not.toHaveBeenCalled();
  });

  it("rejects conflicting bytes for one physical source block", async () => {
    const sailor = component({
      handle: "component:sailor-source",
      referentHandle: "r-sailor-source",
      name: "Sailor",
      sourceOrder: 80,
      targetText: "Sequence 9 was called Sailor.",
    });
    const spectator = component({
      handle: "component:spectator-source",
      referentHandle: "r-spectator-source",
      name: "Spectator",
      sourceOrder: 81,
      targetText: "Sequence 9 was called Spectator.",
    });
    const conflictingMember = {
      ...spectator.members[0]!,
      targetBlockId: sailor.members[0]!.targetBlockId,
      sourceBlocks: spectator.members[0]!.sourceBlocks.map((block) => ({
        ...block,
        blockId: sailor.members[0]!.targetBlockId,
      })),
    };
    const joined = {
      ...sailor,
      componentHandle: "component:source-conflict",
      identityRoot: {
        ...sailor.identityRoot,
        reference: "new:source-conflict",
      },
      members: [sailor.members[0]!, conflictingMember],
    } satisfies AcceptedIdentityComponentKindPacket;

    const error = await reviewAcceptedIdentityComponentKinds({
      config,
      partition: partition([joined]),
    }).catch((caught) => caught);
    expect(error).toBeInstanceOf(ComponentKindBoundaryConflictError);
    expect(error).toMatchObject({ code: "SOURCE_BLOCK_CONFLICT" });
    expect(structuredChat).not.toHaveBeenCalled();
  });
});
