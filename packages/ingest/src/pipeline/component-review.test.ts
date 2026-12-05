import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { SourceBlock } from "../epub/contracts";
import { extractionOutputSchema, type ExtractionOutput } from "./contracts";
import type { Historian } from "./historian";
import {
  boundReviewComponents,
  buildReviewComponents,
  componentReviewMaxCandidates,
  componentReviewShadowClaims,
  componentReviewSingleCallSystemPrompt,
  componentReviewSystemPromptFor,
  componentReviewThink,
  componentReviewTurnBudget,
  componentReviewUsesSingleCall,
  componentReviewDecisionSchema,
  componentReviewWireOutputSchema,
  componentReviewKeyedOutputSchema,
  enforceAcceptedEntityDependencies,
  normalizeComponentReviewOutput,
  reviewExtractionComponents,
} from "./component-review";
import { parseStructuredContent } from "./ollama";
import { prepareSelfRelationshipsForReview } from "./extract";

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
    id: "chapter-1:block-1",
    order: 1,
    kind: "paragraph",
    text: "Mara's elder brother, Oren, opened the Field Manual.",
    startCodePoint: 0,
    endCodePoint: 56,
  },
  {
    id: "chapter-1:block-2",
    order: 2,
    kind: "paragraph",
    text: "Oren gave the Field Manual to Mara.",
    startCodePoint: 57,
    endCodePoint: 92,
  },
];

const output: ExtractionOutput = {
  entities: [
    {
      candidateId: "entity:oren",
      ref: "new:oren",
      preferredName: "Mara's elder brother",
      kind: "person",
      nameKind: "provisional",
      blockId: "chapter-1:block-1",
      evidenceQuote: "Mara's elder brother",
    },
  ],
  aliases: [
    {
      candidateId: "name:oren",
      entityRef: "new:oren",
      name: "Oren",
      nameKind: "name",
      blockId: "chapter-1:block-1",
      evidenceQuote: "Mara's elder brother, Oren",
    },
  ],
  observations: [
    {
      candidateId: "observation:opened",
      entityRef: "new:oren",
      readerText: "Oren opened the Field Manual.",
      importance: "context",
      epistemicStatus: "confirmed",
      confidence: 1,
      blockId: "chapter-1:block-1",
      evidenceQuote: "Oren, opened the Field Manual",
    },
  ],
  relationships: [
    {
      candidateId: "relationship:gave",
      subjectRef: "new:oren",
      predicate: "gave",
      objectRef: "known:mara",
      readerText: "Oren gave the Field Manual to Mara.",
      importance: "notable",
      epistemicStatus: "confirmed",
      confidence: 1,
      blockId: "chapter-1:block-2",
      evidenceQuote: "Oren gave the Field Manual to Mara.",
    },
  ],
  details: [
    {
      candidateId: "detail:manual",
      subjectRef: "new:oren",
      relatedRef: "known:manual",
      detailKind: "use",
      position: null,
      amount: null,
      unit: null,
      readerText: "Oren handled the Field Manual.",
      importance: "context",
      epistemicStatus: "confirmed",
      confidence: 1,
      blockId: "chapter-1:block-1",
      evidenceQuote: "Oren, opened the Field Manual",
    },
  ],
};

describe("terminal component review structure", () => {
  it("normalizes exact keyed coverage without rescuing incomplete or foreign decisions", () => {
    const accept = ["accept", "Supported."];
    const reject = ["reject", "Wrong owner."];
    expect(normalizeComponentReviewOutput(2, { decisions: { "1": reject, "0": accept } }, true)).toEqual({
      decisions: [[0, "accept", "Supported."], [1, "reject", "Wrong owner."]],
    });
    for (const decisions of [{ "0": accept }, { "0": accept, "2": reject },
      { "0": accept, "1": reject, "2": accept }, [accept, reject],
      { "0": accept, "1": ["maybe", "Unknown disposition."] }]) {
      expect(componentReviewKeyedOutputSchema(2).safeParse({ decisions }).success).toBe(false);
    }
    const collapsedDuplicateKeys = JSON.parse('{"decisions":{"0":["accept","A"],"0":["reject","B"]}}');
    expect(() => normalizeComponentReviewOutput(2, collapsedDuplicateKeys, true)).toThrow();
    const schema = z.toJSONSchema(componentReviewKeyedOutputSchema(2));
    expect(schema).toMatchObject({ properties: { decisions: { required: ["0", "1"], additionalProperties: false } } });
  });
  it("reviews one object's designations and owned claims together", () => {
    const components = buildReviewComponents(output, blocks);
    const entity = components.find(
      (component) => component.componentKind === "entity",
    );

    expect(entity).toMatchObject({
      primaryRef: "new:oren",
      secondaryRef: null,
    });
    expect(entity?.handle).toMatch(/^component:[a-f0-9]{16}$/u);
    expect(
      entity?.candidates.map((candidate) => candidate.candidateKind),
    ).toEqual([
      "entity",
      "designation",
      "observation",
      "structured_detail",
    ]);
  });

  it("groups relationships by ordered endpoint pair only under COMPONENT_REVIEW_EDGE_GROUPS", () => {
    const [relationship] = output.relationships;
    const grouped = {
      ...output,
      relationships: [
        relationship!,
        { ...relationship!, candidateId: "relationship:same-pair", predicate: "gave_to" },
        { ...relationship!, candidateId: "relationship:reversed", subjectRef: relationship!.objectRef, objectRef: relationship!.subjectRef },
        { ...relationship!, candidateId: "relationship:identity", predicate: "same_identity_as" },
      ],
    };
    const edgeIds = (components: ReturnType<typeof buildReviewComponents>) => components
      .filter((component) => component.componentKind === "edge")
      .map((component) => component.candidates.map((candidate) => candidate.candidateId));
    expect(edgeIds(buildReviewComponents(grouped, blocks))).toHaveLength(4);
    const pairs = edgeIds(buildReviewComponents(grouped, blocks, undefined, { groupEdgesByPair: true }));
    expect(pairs).toHaveLength(3);
    expect(pairs).toContainEqual([relationship!.candidateId, "relationship:same-pair"]);
    expect(pairs).toContainEqual(["relationship:reversed"]);
    expect(pairs).toContainEqual(["relationship:identity"]);
    // Every candidate is reviewed exactly once either way.
    expect(pairs.flat().sort()).toEqual(edgeIds(buildReviewComponents(grouped, blocks)).flat().sort());
  });

  it("bounds a long component into balanced source-ordered parts and leaves short ones unchanged", () => {
    const [entity] = buildReviewComponents(output, blocks).filter(
      (component) => component.componentKind === "entity",
    );
    const candidate = entity!.candidates[0]!;
    const long = {
      ...entity!,
      candidates: Array.from({ length: 93 }, (_, index) => ({
        ...candidate,
        candidateId: `c${index}`,
      })),
    };
    const parts = boundReviewComponents([entity!, long], 32);
    expect(parts[0]).toBe(entity);
    expect(parts.slice(1).map((part) => part.candidates.length)).toEqual([31, 31, 31]);
    expect(parts.slice(1).flatMap((part) => part.candidates.map((c) => c.candidateId)))
      .toEqual(long.candidates.map((c) => c.candidateId));
    expect(new Set(parts.map((part) => part.handle)).size).toBe(4);
    expect(parts.slice(1).every((part) => part.primaryRef === long.primaryRef)).toBe(true);
    expect(boundReviewComponents([long], 32).map((part) => part.candidates.length)).toEqual([31, 31, 31]);
    expect(boundReviewComponents([{ ...long, candidates: long.candidates.slice(0, 63) }], 32)
      .map((part) => part.candidates.length)).toEqual([32, 31]);
    expect(boundReviewComponents([long], null)).toEqual([long]);
    const config = {
      BOOK_SLUG: "component-review-test",
      BOOK_SOURCE: "component-review-test.epub",
      INGEST_TARGET_CHAPTER: 1,
      DATABASE_URL: "postgresql://test:test@localhost:5432/test",
      SUPABASE_URL: "http://localhost:54321",
      SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
      OLLAMA_BASE_URL: "http://ollama.invalid",
      OLLAMA_EXTRACTION_MODEL: "gemma4-test",
      OLLAMA_VISION_MODEL: "vision-test",
      OLLAMA_EMBEDDING_MODEL: "embedding-test",
      OLLAMA_EMBEDDING_DIMENSIONS: 1024 as const,
    };
    expect(componentReviewMaxCandidates(config)).toBe(32);
    expect(componentReviewMaxCandidates({ ...config, COMPONENT_REVIEW_MAX_CANDIDATES: 0 })).toBeNull();
    expect(componentReviewMaxCandidates({ ...config, COMPONENT_REVIEW_MAX_CANDIDATES: 12 })).toBe(12);
    expect(componentReviewThink(config)).toBe(false);
    expect(componentReviewThink({ ...config, COMPONENT_REVIEW_THINK: "0" })).toBe(false);
    expect(componentReviewThink({ ...config, COMPONENT_REVIEW_THINK: "low" })).toBe("low");
    // The working-turn ceiling applies only at the measured think level.
    expect(componentReviewTurnBudget(config)).toBeUndefined();
    expect(componentReviewTurnBudget({ ...config, COMPONENT_REVIEW_THINK: "low" })).toBe(6_144);
    expect(componentReviewTurnBudget({ ...config, COMPONENT_REVIEW_THINK: "medium" })).toBeUndefined();
    expect(componentReviewTurnBudget({ ...config, COMPONENT_REVIEW_THINK: "low", COMPONENT_REVIEW_TURN_BUDGET: "0" })).toBeUndefined();
  });

  it("pairs each Jev shadow claim with its own bound part's review trace", () => {
    const [entity] = buildReviewComponents(output, blocks).filter(
      (component) => component.componentKind === "entity",
    );
    const observation = entity!.candidates.find((candidate) => candidate.candidateKind === "observation")!;
    const long = {
      ...entity!,
      candidates: Array.from({ length: 40 }, (_, index) => ({ ...observation, candidateId: `o${index}` })),
    };
    // Formerly the shadow walked the unbounded components and took
    // reviews[index]: here the 40-candidate component and the short one would
    // have read the first and second parts' traces.
    const parts = boundReviewComponents([long, entity!], 32);
    expect(parts).toHaveLength(3);
    const reviews = [...parts].reverse().map((part) => ({
      componentHandle: part.handle,
      toolTrace: [{ toolName: "get_component_source", arguments: {}, result: {
        sourceBlocks: [{ blockId: part.handle, kind: "paragraph", text: `source of ${part.handle}` }],
      } }],
    }));
    const claims = componentReviewShadowClaims({
      parts, reviews, registry: new Map(), identityContext: true, persistentContext: true,
    });
    const partOf = new Map(parts.flatMap((part) => part.candidates.map((candidate, index) =>
      [`${part.handle}/${candidate.candidateId}`, index] as const)));
    for (const claim of claims) {
      expect(claim.sourceBlocks.map((block) => block.blockId)).toEqual([claim.componentHandle]);
      expect(partOf.has(`${claim.componentHandle}/${claim.candidateId}`)).toBe(true);
    }
    // Every claim candidate appears once; entity and designation stay out.
    expect(claims.filter((claim) => /^o\d+$/u.test(claim.candidateId)).map((claim) => claim.candidateId).sort())
      .toEqual(long.candidates.map((candidate) => candidate.candidateId).sort());
    expect(() => componentReviewShadowClaims({
      parts, reviews: reviews.slice(1), registry: new Map(), identityContext: true, persistentContext: true,
    })).toThrow("COMPONENT_REVIEW_SHADOW_REVIEW_MISSING");
  });

  it("reviews every proposed relationship as its own edge component", () => {
    const components = buildReviewComponents(output, blocks);
    const edge = components.find(
      (component) => component.componentKind === "edge",
    );

    expect(edge).toMatchObject({
      primaryRef: "new:oren",
      secondaryRef: "known:mara",
    });
    expect(edge?.handle).toMatch(/^component:[a-f0-9]{16}$/u);
    expect(edge?.candidates).toHaveLength(1);
    expect(edge?.candidates[0]?.candidateId).toBe(
      "relationship:gave",
    );
  });

  it("keeps routed observations in their original singleton work slots without changing ordinary components", () => {
    const annotation = output.observations[0]!;
    const selfEdges = ["new:oren", "known:mara"].map((ref, index) => ({
      candidateId: `edge:self:${index}`, subjectRef: ref, objectRef: ref, predicate: "adopted_title",
      readerText: annotation.readerText, importance: annotation.importance,
      epistemicStatus: annotation.epistemicStatus, confidence: annotation.confidence,
      blockId: annotation.blockId, evidenceQuote: annotation.evidenceQuote,
    }));
    const original = extractionOutputSchema.parse({ ...output, relationships: [...output.relationships, ...selfEdges] });
    const routedIds = new Set(selfEdges.map((candidate) => candidate.candidateId));
    const before = buildReviewComponents(original, blocks);
    const prepared = prepareSelfRelationshipsForReview(original, () => undefined);
    const after = buildReviewComponents(prepared, blocks, routedIds);
    const unchanged = (components: typeof before) => components.filter((component) =>
      !component.candidates.some((candidate) => routedIds.has(candidate.candidateId)));

    expect(JSON.stringify(unchanged(after))).toBe(JSON.stringify(unchanged(before)));
    expect(after).toHaveLength(before.length);
    for (const candidateId of routedIds) {
      const previous = before.find((component) => component.candidates[0]!.candidateId === candidateId)!;
      const current = after.find((component) => component.candidates[0]!.candidateId === candidateId)!;
      expect(current.handle).toBe(previous.handle);
      expect(current).toMatchObject({ componentKind: "entity", primaryRef: previous.primaryRef, secondaryRef: null });
      expect(current.candidates).toHaveLength(1);
      expect(current.candidates[0]).toMatchObject({ candidateId, candidateKind: "observation" });
    }
    expect(buildReviewComponents(prepared, blocks, new Set())).toEqual(buildReviewComponents(prepared, blocks));
  });

  it("keeps designation classification outside component decisions", () => {
    expect(
      JSON.stringify(
        z.toJSONSchema(componentReviewWireOutputSchema(1)),
      ),
    ).not.toContain("designationKind");
    expect(
      componentReviewDecisionSchema.safeParse([
        0,
        "accept",
        "Stable relational heading.",
      ]).success,
    ).toBe(true);
    expect(
      componentReviewDecisionSchema.safeParse([
        0,
        "accept",
        "provisional",
        "Unbounded free-form kind.",
      ]).success,
    ).toBe(false);
  });

  it("normalizes named wire decisions only after exact coverage checks", () => {
    expect(
      normalizeComponentReviewOutput(2, {
        decisions: [
          {
            candidateIndex: 0,
            disposition: "accept",
            // A stale model field is irrelevant at this stage and is stripped
            // rather than allowed to override the identity-reviewed kind.
            designationKind: "provisional",
            rationale: "Stable relational heading.",
          },
          {
            candidateIndex: 1,
            disposition: "reject",
            rationale: "The exact quote does not support it.",
          },
        ],
      }),
    ).toEqual({
      decisions: [
        [0, "accept", "Stable relational heading."],
        [
          1,
          "reject",
          "The exact quote does not support it.",
        ],
      ],
    });

    expect(() =>
      normalizeComponentReviewOutput(2, {
        decisions: [
          {
            candidateIndex: 0,
            disposition: "accept",
          },
          {
            candidateIndex: 0,
            disposition: "defer",
          },
        ],
      }),
    ).toThrow();
  });

  it("recovers the observed bare array of named decisions", () => {
    const wire = parseStructuredContent(
      componentReviewWireOutputSchema(2),
      JSON.stringify([
        {
          candidateIndex: 0,
          disposition: "accept",
          rationale: "Supported.",
        },
        {
          candidateIndex: 1,
          disposition: "defer",
          rationale: "Ambiguous.",
        },
      ]),
    );

    expect(normalizeComponentReviewOutput(2, wire).decisions).toEqual([
      [0, "accept", "Supported."],
      [1, "defer", "Ambiguous."],
    ]);
  });

  it("continues an early final until every candidate source is inspected", async () => {
    const requests: Array<Record<string, unknown>> = [];
    let responseIndex = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const request = JSON.parse(
          String(init.body),
        ) as Record<string, unknown>;
        requests.push(request);
        const response = (() => {
          if (responseIndex === 1) {
            return {
              message: {
                role: "assistant",
                content: "",
                tool_calls: [{
                  function: {
                    name: "get_component_source",
                    arguments: { candidateIndexes: [0, 1] },
                  },
                }],
              },
              done_reason: "stop",
            };
          }
          return {
            message: {
              role: "assistant",
              content: JSON.stringify({
                decisions: {
                  "0": ["accept", "The exact source names Oren."],
                  "1": ["accept", "The exact source supports the observation."],
                },
              }),
              tool_calls: [],
            },
            done_reason: "stop",
          };
        })();
        responseIndex += 1;
        return {
          ok: true,
          json: async () => response,
        };
      }),
    );

    try {
      const reviewed = await reviewExtractionComponents({
        config: {
          BOOK_SLUG: "component-review-test",
          BOOK_SOURCE: "component-review-test.epub",
          INGEST_TARGET_CHAPTER: 1,
          DATABASE_URL: "postgresql://test:test@localhost:5432/test",
          SUPABASE_URL: "http://localhost:54321",
          SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EXTRACTION_MODEL: "gemma4-test",
          OLLAMA_VISION_MODEL: "vision-test",
          OLLAMA_EMBEDDING_MODEL: "embedding-test",
          OLLAMA_EMBEDDING_DIMENSIONS: 1024,
          IDENTITY_OWNS_MENTIONS: "0",
        },
        historian: {} as Historian,
        chapter: 1,
        blocks,
        output: {
          entities: [{
            candidateId: "entity:oren-only",
            ref: "new:oren-only",
            preferredName: "Oren",
            kind: "person",
            nameKind: "provisional",
            blockId: "chapter-1:block-1",
            evidenceQuote: "Oren",
          }],
          aliases: [],
          observations: [{
            candidateId: "observation:oren-opened",
            entityRef: "new:oren-only",
            readerText: "Oren opened the Field Manual.",
            importance: "context",
            epistemicStatus: "confirmed",
            confidence: 1,
            blockId: "chapter-1:block-1",
            evidenceQuote: "Oren, opened the Field Manual",
          }],
          relationships: [],
          details: [],
        },
        registry: [{
          ref: "new:oren-only",
          preferredName: "Oren",
          kind: "person",
          blockId: "chapter-1:block-1",
          currentChapterReviewedIdentity: {
            mentionCount: 1,
            origin: { referentHandle: "r0", reviewedMeaning: "Mara's brother Oren.",
              exactSource: "Oren", blockId: "chapter-1:block-1",
              exactSourceHash: "source-hash" },
            latest: null,
            historyScope: "current_chapter_origin_and_latest_only",
          },
        }],
      });

      expect(responseIndex).toBe(3);
      expect(reviewed.output.entities).toHaveLength(1);
      expect(reviewed.output.entities[0]?.nameKind).toBe(
        "provisional",
      );
      expect(reviewed.output.observations).toHaveLength(1);
      expect(reviewed.reviews[0]?.toolTrace).toHaveLength(1);
      const continuedMessages = requests[1]!
        .messages as Array<{ role: string; content?: string }>;
      expect(continuedMessages.at(-1)?.content).toContain(
        "source inspection is incomplete (0/2)",
      );
      expect(continuedMessages.at(-1)?.content).toContain(
        "candidateIndexes [0, 1]",
      );
      const firstMessages = requests[0]!.messages as Array<{ role: string; content?: string }>;
      const firstPacket = JSON.parse(firstMessages.at(-1)!.content!);
      expect(firstPacket.candidates[1].subject).toHaveProperty(
        "currentChapterReviewedIdentity.origin.reviewedMeaning",
        "Mara's brother Oren.",
      );
      const toolMessages = requests[2]!.messages as Array<{ role: string; content?: string }>;
      expect(toolMessages.at(-1)?.content).toContain("Mara's brother Oren.");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("single-call arm: source in the request, no tools, one constrained think:false call", async () => {
    const config = {
      BOOK_SLUG: "component-review-test",
      BOOK_SOURCE: "component-review-test.epub",
      INGEST_TARGET_CHAPTER: 1,
      DATABASE_URL: "postgresql://test:test@localhost:5432/test",
      SUPABASE_URL: "http://localhost:54321",
      SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
      OLLAMA_BASE_URL: "http://ollama.invalid",
      OLLAMA_EXTRACTION_MODEL: "gemma4-test",
      OLLAMA_VISION_MODEL: "vision-test",
      OLLAMA_EMBEDDING_MODEL: "embedding-test",
      OLLAMA_EMBEDDING_DIMENSIONS: 1024 as const,
    };
    // The default prompt is untouched; the arm replaces only its tool clauses.
    const agentPrompt = componentReviewSystemPromptFor(config, 2);
    expect(agentPrompt).toContain("call get_component_source for every candidate index");
    const singlePrompt = componentReviewSingleCallSystemPrompt(config, 2);
    expect(singlePrompt).not.toMatch(/get_component_source|get_prior_component|prior fact or neighbor tools/);
    expect(singlePrompt).toContain("supplied in the request");
    const sameIdentity = { candidates: [{ candidateKind: "relationship", value: { predicate: "same_identity_as" } }] } as never;
    const ordinaryEdge = { candidates: [{ candidateKind: "relationship", value: { predicate: "member_of" } }] } as never;
    expect(componentReviewUsesSingleCall(config, ordinaryEdge)).toBe(false);
    expect(componentReviewUsesSingleCall({ ...config, COMPONENT_REVIEW_SINGLE_CALL: "1" }, ordinaryEdge)).toBe(true);
    expect(componentReviewUsesSingleCall({ ...config, COMPONENT_REVIEW_SINGLE_CALL: "1" }, sameIdentity)).toBe(false);

    const requests: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return {
        ok: true,
        json: async () => ({
          message: {
            role: "assistant",
            content: JSON.stringify({ decisions: { "0": ["accept", "Exact source."], "1": ["reject", "Wrong owner."] } }),
          },
          done_reason: "stop",
        }),
      };
    }));
    try {
      const reviewed = await reviewExtractionComponents({
        config: { ...config, IDENTITY_OWNS_MENTIONS: "0", COMPONENT_REVIEW_SINGLE_CALL: "1" },
        historian: {} as Historian,
        chapter: 1,
        blocks,
        output: {
          entities: [{
            candidateId: "entity:oren-single", ref: "new:oren-single", preferredName: "Oren",
            kind: "person", nameKind: "provisional", blockId: "chapter-1:block-1", evidenceQuote: "Oren",
          }],
          aliases: [],
          observations: [{
            candidateId: "observation:oren-single-opened", entityRef: "new:oren-single",
            readerText: "Oren opened the Field Manual.", importance: "context",
            epistemicStatus: "confirmed", confidence: 1, blockId: "chapter-1:block-1",
            evidenceQuote: "Oren, opened the Field Manual",
          }],
          relationships: [],
          details: [],
        },
        registry: [{ ref: "new:oren-single", preferredName: "Oren", kind: "person", blockId: "chapter-1:block-1" }],
      });
      expect(requests).toHaveLength(1);
      const request = requests[0]!;
      expect(request.tools).toBeUndefined();
      expect(request.format).toBeDefined();
      expect(request.think).toBe(false);
      const messages = request.messages as Array<{ role: string; content: string }>;
      expect(messages[0]!.content).not.toContain("get_component_source");
      const packet = JSON.parse(messages[1]!.content);
      expect(packet.source.sourceBlocks.map((block: { blockId: string }) => block.blockId)).toContain("chapter-1:block-1");
      expect(packet.instruction).toContain("against its supplied source");
      expect(reviewed.output.observations).toHaveLength(0);
      expect(reviewed.reviews[0]?.toolTrace[0]).toMatchObject({
        toolName: "get_component_source",
        arguments: { candidateIndexes: [0, 1], suppliedInRequest: true },
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("single-call chapter layout: one shared chapter prefix, keyed singletons, evidence pointers only", async () => {
    const config = {
      BOOK_SLUG: "component-review-test",
      BOOK_SOURCE: "component-review-test.epub",
      INGEST_TARGET_CHAPTER: 1,
      DATABASE_URL: "postgresql://test:test@localhost:5432/test",
      SUPABASE_URL: "http://localhost:54321",
      SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
      OLLAMA_BASE_URL: "http://ollama.invalid",
      OLLAMA_EXTRACTION_MODEL: "gemma4-test",
      OLLAMA_VISION_MODEL: "vision-test",
      OLLAMA_EMBEDDING_MODEL: "embedding-test",
      OLLAMA_EMBEDDING_DIMENSIONS: 1024 as const,
      IDENTITY_OWNS_MENTIONS: "0" as const,
      COMPONENT_REVIEW_SINGLE_CALL: "chapter" as const,
    };
    const requests: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const request = JSON.parse(String(init.body)) as Record<string, unknown>;
      requests.push(request);
      const packet = JSON.parse((request.messages as Array<{ content: string }>).at(-1)!.content);
      const decisions = Object.fromEntries(Array.from({ length: packet.candidateCount }, (_, index) => [String(index), ["accept", "Exact source."]]));
      return { ok: true, json: async () => ({ message: { role: "assistant", content: JSON.stringify({ decisions }) }, done_reason: "stop" }) };
    }));
    try {
      await reviewExtractionComponents({
        config,
        historian: {} as Historian,
        chapter: 1,
        blocks,
        output,
        registry: [
          { ref: "new:oren", preferredName: "Mara's elder brother", kind: "person", blockId: "chapter-1:block-1" },
          { ref: "known:mara", preferredName: "Mara", kind: "person", blockId: "chapter-1:block-2" },
          { ref: "known:manual", preferredName: "Field Manual", kind: "item", blockId: "chapter-1:block-1" },
        ],
      });
      expect(requests.length).toBeGreaterThanOrEqual(2);
      // Everything before the per-request response contract is one shared prefix.
      const prefixes = requests.map((request) => {
        const system = (request.messages as Array<{ content: string }>)[0]!.content;
        return system.slice(0, system.indexOf("FINAL RESPONSE CONTRACT:"));
      });
      expect(new Set(prefixes).size).toBe(1);
      expect(prefixes[0]).toContain('"chapterSource"');
      for (const request of requests) {
        const messages = request.messages as Array<{ role: string; content: string }>;
        expect(messages).toHaveLength(2);
        expect(messages[0]!.content).toContain(blocks[1]!.text);
        const packet = JSON.parse(messages[1]!.content);
        expect(packet.source).toBeUndefined();
        expect(packet.evidence[0]).toHaveProperty("evidenceQuote");
        expect(JSON.stringify(request.format)).toContain('"0"');
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("cascades a rejected new entity across separately reviewed edges", () => {
    const accepted = enforceAcceptedEntityDependencies(
      output,
      new Set([
        "name:oren",
        "observation:opened",
        "relationship:gave",
        "detail:manual",
      ]),
    );

    expect([...accepted]).toEqual([]);
  });
});
