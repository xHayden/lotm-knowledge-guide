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
  ComponentKindDecisionValidationError,
  reviewAcceptedIdentityComponentKinds,
  type AcceptedIdentityComponentKindPacket,
} from "./component-kind-review";
import {
  componentKindPacket as component,
  componentKindPartition as partition,
  componentKindReviewTestConfig as config,
} from "./component-kind-review-test-support";
import { modelOperationMaxRetries, structuredChat } from "./ollama";

beforeEach(() => {
  cacheState.values.clear();
  vi.mocked(structuredChat).mockReset();
});

describe("component kind evidence validation and cache", () => {
  it("never accepts a quote present only in the identity meaning, live or cached", async () => {
    const base = component({
      handle: "component:meaning-only", referentHandle: "r-meaning-only",
      name: "Hound Pub", sourceOrder: 1,
      targetText: "They met at Hound Pub.", candidateKind: "place",
    });
    const packet = {
      ...base,
      members: [{ ...base.members[0]!, currentMeaning: "A private academy was involved." }],
    };
    const invalid = {
      kind: "place", rationale: "The meaning says it is a place.",
      evidence: [{ role: "primary", citationRef: "e0", exactQuote: "private academy" }],
    };
    const valid = {
      kind: "place", rationale: "The source names a place.",
      evidence: [{ role: "primary", citationRef: "e0", exactQuote: "Hound Pub" }],
    };
    vi.mocked(structuredChat).mockResolvedValue(invalid);
    await expect(reviewAcceptedIdentityComponentKinds({
      config, partition: partition([packet]),
    })).rejects.toMatchObject({ code: "EVIDENCE_NOT_EXACT" });
    expect(cacheState.values.size).toBe(0);
    vi.mocked(structuredChat).mockResolvedValue(valid);
    await reviewAcceptedIdentityComponentKinds({ config, partition: partition([packet]) });
    const [cacheKey] = cacheState.values.keys();
    cacheState.values.set(cacheKey!, invalid);
    const regenerated = await reviewAcceptedIdentityComponentKinds({
      config, partition: partition([packet]),
    });
    expect(regenerated.decisions[0]?.cacheHit).toBe(false);
    expect(regenerated.decisions[0]?.evidenceQuote).toBe("Hound Pub");
    expect(structuredChat).toHaveBeenCalledTimes(modelOperationMaxRetries + 3);
  });

  it("rejects inexact evidence before caching it", async () => {
    const spectator = component({
      handle: "component:spectator",
      referentHandle: "r-spectator",
      name: "Spectator",
      sourceOrder: 50,
      targetText:
        "Spectator allowed one to easily understand another's thoughts.",
      candidateKind: "sequence",
    });
    vi.mocked(structuredChat).mockResolvedValue({
      kind: "sequence",
      evidence: [
        {
          role: "primary",
          citationRef: "e0",
          exactQuote:
            "Spectator allowed one to easy understand another's thoughts.",
        },
      ],
      rationale: "Sequence context.",
    });

    const error = await reviewAcceptedIdentityComponentKinds({
      config,
      partition: partition([spectator]),
    }).catch((caught) => caught);
    expect(error).toBeInstanceOf(ComponentKindDecisionValidationError);
    expect(error).toMatchObject({ code: "EVIDENCE_NOT_EXACT" });
    expect(structuredChat).toHaveBeenCalledTimes(modelOperationMaxRetries + 1);
    expect(
      vi.mocked(structuredChat).mock.calls.map((call) => call[3]?.seed),
    ).toEqual([42, 43, 44, 45]);
    expect(cacheState.values.size).toBe(0);
  });

  it.each([
    {
      label: "missing primary",
      evidence: [
        {
          role: "supporting" as const,
          citationRef: "e0",
          exactQuote: "Hound Pub",
        },
      ],
    },
    {
      label: "multiple primaries",
      evidence: [
        {
          role: "primary" as const,
          citationRef: "e0",
          exactQuote: "Hound Pub",
        },
        {
          role: "primary" as const,
          citationRef: "e0",
          exactQuote: "Besik Street",
        },
      ],
    },
  ])("retries and rejects $label evidence", async ({ evidence }) => {
    const houndPub = component({
      handle: "component:role-cardinality",
      referentHandle: "r-role-cardinality",
      name: "Hound Pub",
      sourceOrder: 55,
      targetText: "They entered Hound Pub on Besik Street.",
      candidateKind: "place",
    });
    vi.mocked(structuredChat).mockResolvedValue({
      kind: "place",
      rationale: "The citations establish a venue.",
      evidence,
    });

    const error = await reviewAcceptedIdentityComponentKinds({
      config,
      partition: partition([houndPub]),
    }).catch((caught) => caught);
    expect(error).toBeInstanceOf(ComponentKindDecisionValidationError);
    expect(error).toMatchObject({
      code: "EVIDENCE_ROLE_CARDINALITY_INVALID",
    });
    expect(structuredChat).toHaveBeenCalledTimes(modelOperationMaxRetries + 1);
    expect(
      vi.mocked(structuredChat).mock.calls.map((call) => call[3]?.seed),
    ).toEqual([42, 43, 44, 45]);
    expect(cacheState.values.size).toBe(0);
  });

  it("rejects a schema-valid poisoned cache entry and regenerates", async () => {
    const houndPub = component({
      handle: "component:poisoned-cache",
      referentHandle: "r-poisoned-cache",
      name: "Hound Pub",
      sourceOrder: 56,
      targetText: "They entered Hound Pub.",
      candidateKind: "place",
    });
    const valid = {
      kind: "place" as const,
      rationale: "The source establishes a venue.",
      evidence: [
        {
          role: "primary" as const,
          citationRef: "e0",
          exactQuote: "Hound Pub",
        },
      ],
    };
    vi.mocked(structuredChat).mockResolvedValue(valid);

    await reviewAcceptedIdentityComponentKinds({
      config,
      partition: partition([houndPub]),
    });
    const [cacheKey] = cacheState.values.keys();
    expect(cacheKey).toBeDefined();
    cacheState.values.set(cacheKey!, {
      ...valid,
      evidence: [
        {
          role: "supporting",
          citationRef: "e0",
          exactQuote: "Hound Pub",
        },
      ],
    });

    const regenerated = await reviewAcceptedIdentityComponentKinds({
      config,
      partition: partition([houndPub]),
    });
    expect(regenerated.decisions[0]).toMatchObject({
      disposition: "set",
      evidenceQuote: "Hound Pub",
      cacheHit: false,
    });
    const cached = await reviewAcceptedIdentityComponentKinds({
      config,
      partition: partition([houndPub]),
    });
    expect(cached.decisions[0]?.cacheHit).toBe(true);
    expect(structuredChat).toHaveBeenCalledTimes(2);
  });

  it("retries a citation ref whose quote belongs to a different source", async () => {
    const sailor = component({
      handle: "component:sailor",
      referentHandle: "r-sailor",
      name: "Sailor",
      sourceOrder: 60,
      targetText: "Sequence 9 was called Sailor.",
      candidateKind: "sequence",
    });
    const mixture = component({
      handle: "component:mixture",
      referentHandle: "r-mixture",
      name: "blue mixture",
      sourceOrder: 61,
      targetText: "The blue mixture filled the vial.",
      candidateKind: "potion",
    });
    const joined = {
      ...sailor,
      componentHandle: "component:joined",
      identityRoot: {
        ...sailor.identityRoot,
        reference: "new:joined",
      },
      members: [...sailor.members, ...mixture.members],
    } satisfies AcceptedIdentityComponentKindPacket;
    vi.mocked(structuredChat)
      .mockResolvedValueOnce({
        kind: "potion",
        evidence: [
          {
            role: "primary",
            citationRef: "e0",
            exactQuote: "The blue mixture filled the vial.",
          },
        ],
        rationale: "This citation belongs to another member.",
      })
      .mockResolvedValueOnce({
        kind: "unknown",
        rationale: "No supported kind refinement.",
      });
    const result = await reviewAcceptedIdentityComponentKinds({
      config,
      partition: partition([joined]),
    });
    expect(result.decisions[0]).toMatchObject({ disposition: "keep" });
    const calls = vi.mocked(structuredChat).mock.calls;
    expect(calls.map((call) => call[3]?.seed)).toEqual([42, 43]);
    const responseSchema = calls[0]![1];
    const validPair = {
      kind: "potion" as const,
      evidence: [
        {
          role: "primary" as const,
          citationRef: "e1",
          exactQuote: "The blue mixture filled the vial.",
        },
      ],
      rationale: "The cited member is a potion.",
    };
    expect(responseSchema.safeParse(validPair).success).toBe(true);
    expect(
      responseSchema.safeParse({
        ...validPair,
        evidence: [{ ...validPair.evidence[0], citationRef: "e2" }],
      }).success,
    ).toBe(false);
    expect(
      responseSchema.safeParse({
        ...validPair,
        evidence: [
          {
            ...validPair.evidence[0],
            referentHandle: "r-sailor",
            blockId: "block:component:mixture",
          },
        ],
      }).success,
    ).toBe(false);
    const cached = await reviewAcceptedIdentityComponentKinds({
      config,
      partition: partition([joined]),
    });
    expect(cached.decisions[0]!.cacheHit).toBe(true);
    expect(structuredChat).toHaveBeenCalledTimes(2);
  });
});
