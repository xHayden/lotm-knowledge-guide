import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  chatModelIdentity,
  embedTexts,
  isRetryableModelFailure,
  retryTransientModelOperation,
  parseStructuredContent,
  setModelUsageObserver,
  structuredChat,
  structuredAgentChat,
  structuredAgentContextWindow,
  structuredAgentToolCallSignature,
  visionText,
  type ModelUsageEvent,
} from "./index";

const packetSchema = z.object({
  observations: z.array(
    z.object({
      candidateId: z.string().min(1),
      readerText: z.string().min(1),
    }),
  ),
});

const tolerantRelationshipDetailSchema = z.object({
  relationships: z.array(z.record(z.string(), z.unknown())),
  details: z.array(z.record(z.string(), z.unknown())),
});

const relationshipDetailFormatSchema = z.object({
  relationships: z.array(
    z.object({
      candidateId: z.string(),
      subjectRef: z.string(),
      predicate: z.string(),
      objectRef: z.string(),
    }),
  ),
  details: z.array(
    z.object({
      candidateId: z.string(),
      subjectRef: z.string(),
      relatedRef: z.string().nullable(),
      detailKind: z.string(),
    }),
  ),
});

const gatewayConfig = {
  LLM_CHAT_PROVIDER: "vercel-ai-gateway" as const,
  AI_GATEWAY_API_KEY: "test-gateway-key",
  AI_GATEWAY_MODEL: "openai/gpt-5.6-luna",
  AI_GATEWAY_REASONING_EFFORT: "max" as const,
  OLLAMA_BASE_URL: "http://ollama.invalid",
  OLLAMA_EXTRACTION_MODEL: "test-local-model",
  OLLAMA_VISION_MODEL: "test-vision",
  OLLAMA_EMBEDDING_MODEL: "test-embedding",
  OLLAMA_EMBEDDING_DIMENSIONS: 8,
};

describe("structured Ollama response parsing", () => {
  it("repairs JSON syntax before applying the typed schema", () => {
    expect(
      parseStructuredContent(
        packetSchema,
        `{observations:[{candidateId:"observation:1",readerText:"A supported fact.",}],}`,
      ),
    ).toEqual({
      observations: [
        {
          candidateId: "observation:1",
          readerText: "A supported fact.",
        },
      ],
    });
  });

  it("still rejects repaired JSON that does not satisfy the schema", () => {
    expect(() =>
      parseStructuredContent(
        packetSchema,
        `{observations:[{candidateId:"observation:1"}]}`,
      ),
    ).toThrow(
      /^OLLAMA_STRUCTURED_SCHEMA_INVALID:.*:ROOT_OBSERVATIONS:ARRAY$/,
    );
  });

  it("reports only structural shapes for rejected model output", () => {
    expect(() =>
      parseStructuredContent(
        packetSchema,
        JSON.stringify({
          cumulativeSummary: {
            text: "This content must not appear in diagnostics.",
            claimIndexes: [0],
          },
        }),
      ),
    ).toThrow(
      /ROOT_CUMULATIVESUMMARY:OBJECT_CLAIMINDEXES_TEXT$/,
    );
  });

  it("preserves exact schema issues privately without expanding the diagnostic code", () => {
    const schema = z.object({ choice: z.enum(["new", "unresolved"]) });
    try {
      parseStructuredContent(schema, '{"choice":"private rejected text"}');
      throw new Error("Expected a schema failure");
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      const failure = error as Error;
      expect(failure.message).toMatch(/^OLLAMA_STRUCTURED_SCHEMA_INVALID:CHOICE:INVALID_VALUE:/);
      expect(failure.message).not.toContain("private rejected text");
      expect(failure.cause).toBeInstanceOf(z.ZodError);
      expect((failure.cause as z.ZodError).issues[0]).toMatchObject({
        code: "invalid_value", path: ["choice"], values: ["new", "unresolved"],
      });
      expect(isRetryableModelFailure(failure)).toBe(true);
    }
  });

  it("recovers a dropped single-array response envelope", () => {
    expect(
      parseStructuredContent(
        packetSchema,
        JSON.stringify([
          {
            candidateId: "observation:1",
            readerText: "A supported fact.",
          },
        ]),
      ),
    ).toEqual({
      observations: [
        {
          candidateId: "observation:1",
          readerText: "A supported fact.",
        },
      ],
    });
  });

  it("partitions a dropped mixed-array envelope by typed item shape", () => {
    expect(
      parseStructuredContent(
        tolerantRelationshipDetailSchema,
        JSON.stringify([
          {
            candidateId: "relationship:1",
            subjectRef: "known:a",
            predicate: "owns",
            objectRef: "known:b",
          },
          {
            candidateId: "detail:1",
            subjectRef: "known:b",
            relatedRef: null,
            detailKind: "ritual_step",
          },
        ]),
        relationshipDetailFormatSchema,
      ),
    ).toEqual({
      relationships: [
        {
          candidateId: "relationship:1",
          subjectRef: "known:a",
          predicate: "owns",
          objectRef: "known:b",
        },
      ],
      details: [
        {
          candidateId: "detail:1",
          subjectRef: "known:b",
          relatedRef: null,
          detailKind: "ritual_step",
        },
      ],
    });
  });

  it("merges a root array of valid envelope fragments", () => {
    expect(
      parseStructuredContent(
        tolerantRelationshipDetailSchema,
        JSON.stringify([
          {
            relationships: [
              {
                candidateId: "relationship:1",
                subjectRef: "known:a",
                predicate: "owns",
                objectRef: "known:b",
              },
            ],
          },
          {
            details: [
              {
                candidateId: "detail:1",
                subjectRef: "known:b",
                relatedRef: null,
                detailKind: "ritual_step",
              },
            ],
          },
          { relationships: [] },
        ]),
        relationshipDetailFormatSchema,
      ),
    ).toEqual({
      relationships: [
        {
          candidateId: "relationship:1",
          subjectRef: "known:a",
          predicate: "owns",
          objectRef: "known:b",
        },
      ],
      details: [
        {
          candidateId: "detail:1",
          subjectRef: "known:b",
          relatedRef: null,
          detailKind: "ritual_step",
        },
      ],
    });
  });

  it("rejects an ambiguous dropped envelope instead of guessing", () => {
    expect(() =>
      parseStructuredContent(
        tolerantRelationshipDetailSchema,
        JSON.stringify([
          {
            candidateId: "ambiguous:1",
            subjectRef: "known:a",
          },
        ]),
        relationshipDetailFormatSchema,
      ),
    ).toThrow(/^OLLAMA_STRUCTURED_SCHEMA_INVALID:/);
  });
});

describe("structured agent tool calls", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("recognizes the same arguments regardless of object key order", () => {
    expect(
      structuredAgentToolCallSignature("lookup", {
        context: "local",
        nested: { second: 2, first: 1 },
        mention: "Mara",
      }),
    ).toBe(
      structuredAgentToolCallSignature("lookup", {
        mention: "Mara",
        nested: { first: 1, second: 2 },
        context: "local",
      }),
    );
  });

  it("keeps different tool arguments distinct", () => {
    expect(
      structuredAgentToolCallSignature("lookup", {
        mention: "Mara",
      }),
    ).not.toBe(
      structuredAgentToolCallSignature("lookup", {
        mention: "Niko",
      }),
    );
  });

  it("retains the repeat guard for identical fixed lookups", async () => {
    const repeatedLookup = {
      message: {
        role: "assistant",
        content: "",
        tool_calls: [{
          function: {
            name: "lookup",
            arguments: { query: "Mara" },
          },
        }],
      },
      done_reason: "stop",
    };
    const responses = [
      repeatedLookup,
      repeatedLookup,
      {
        message: {
          role: "assistant",
          content: JSON.stringify({ result: "supported" }),
          tool_calls: [],
        },
        done_reason: "stop",
      },
    ];
    const requestBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        requestBodies.push(
          JSON.parse(String(init.body)) as Record<string, unknown>,
        );
        return {
          ok: true,
          json: async () => responses.shift(),
        };
      }),
    );
    const trace: Array<{ phase: string; reason?: string }> = [];

    await expect(
      structuredAgentChat(
        {
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EXTRACTION_MODEL: "test-model",
          OLLAMA_VISION_MODEL: "test-vision",
          OLLAMA_EMBEDDING_MODEL: "test-embedding",
          OLLAMA_EMBEDDING_DIMENSIONS: 8,
        },
        z.object({ result: z.string() }),
        [{ role: "user", content: "Look this up." }],
        [{
          type: "function",
          function: {
            name: "lookup",
            parameters: { type: "object" },
          },
        }],
        async () => ({ status: "found" }),
        { onTrace: (event) => trace.push(event) },
      ),
    ).resolves.toEqual({ result: "supported" });

    const finalMessages = requestBodies[2]!.messages as Array<{
      role: string;
      content?: string;
    }>;
    const repeatedResult = JSON.parse(
      finalMessages
        .filter((message) => message.role === "tool")
        .at(-1)?.content ?? "{}",
    );
    expect(repeatedResult.toolNotice).toMatchObject({
      repeatedCall: true,
      callCount: 2,
    });
    expect(requestBodies[2]).not.toHaveProperty("tools");
    expect(trace).toContainEqual(
      expect.objectContaining({
        reason: "repeated_fixed_boundary_call",
      }),
    );
  });

  it("moves from an empty post-tool turn into explicit finalization", async () => {
    const responses = [
      {
        message: {
          role: "assistant",
          content: "",
          tool_calls: [
            {
              function: {
                name: "lookup",
                arguments: { query: "Mara" },
              },
            },
          ],
        },
        done_reason: "stop",
      },
      {
        message: {
          role: "assistant",
          content: "",
          tool_calls: [],
        },
        done_reason: "stop",
      },
      {
        message: {
          role: "assistant",
          content: JSON.stringify({ result: "supported" }),
          tool_calls: [],
        },
        done_reason: "stop",
      },
    ];
    const requestBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        requestBodies.push(
          JSON.parse(String(init.body)) as Record<string, unknown>,
        );
        const response = responses.shift();
        return {
          ok: true,
          json: async () => response,
        };
      }),
    );
    const trace: Array<{ phase: string; reason?: string }> = [];

    const result = await structuredAgentChat(
      {
        OLLAMA_BASE_URL: "http://ollama.invalid",
        OLLAMA_EXTRACTION_MODEL: "test-model",
        OLLAMA_VISION_MODEL: "test-vision",
        OLLAMA_EMBEDDING_MODEL: "test-embedding",
        OLLAMA_EMBEDDING_DIMENSIONS: 8,
      },
      z.object({ result: z.string() }),
      [{ role: "user", content: "Review this." }],
      [{
        type: "function",
        function: {
          name: "lookup",
          parameters: { type: "object" },
        },
      }],
      async () => ({ status: "ok" }),
      {
        seed: 47,
        onTrace: (event) => trace.push(event),
      },
    );

    expect(result).toEqual({ result: "supported" });
    expect(trace).toContainEqual(
      expect.objectContaining({
        phase: "control",
        reason: "model_ended_lookup",
      }),
    );
    expect(
      requestBodies.map(
        (body) =>
          (body.options as Record<string, unknown>).seed,
      ),
    ).toEqual([47, 47, 47]);
    expect(
      requestBodies.map(
        (body) =>
          (body.options as Record<string, unknown>).num_ctx,
      ),
    ).toEqual([
      structuredAgentContextWindow,
      structuredAgentContextWindow,
      structuredAgentContextWindow,
    ]);
    expect(requestBodies[2]).not.toHaveProperty("tools");
  });

  it("repairs malformed model tool arguments without hiding trusted failures", async () => {
    const config = {
      OLLAMA_BASE_URL: "http://ollama.invalid",
      OLLAMA_EXTRACTION_MODEL: "test-model",
      OLLAMA_VISION_MODEL: "test-vision",
      OLLAMA_EMBEDDING_MODEL: "test-embedding",
      OLLAMA_EMBEDDING_DIMENSIONS: 8,
    };
    const tool = [{
      type: "function",
      function: {
        name: "lookup",
        parameters: { type: "object" },
      },
    }];
    const responses = [
      {
        message: {
          role: "assistant",
          content: "",
          tool_calls: [{
            function: {
              name: "lookup",
              arguments: {},
            },
          }],
        },
        done_reason: "stop",
      },
      {
        message: {
          role: "assistant",
          content: "",
          tool_calls: [{
            function: {
              name: "lookup",
              arguments: { query: "supported" },
            },
          }],
        },
        done_reason: "stop",
      },
      {
        message: {
          role: "assistant",
          content: JSON.stringify({ result: "supported" }),
          tool_calls: [],
        },
        done_reason: "stop",
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => responses.shift(),
      })),
    );
    await expect(
      structuredAgentChat(
        config,
        z.object({ result: z.string() }),
        [{ role: "user", content: "Review this." }],
        tool,
        async (_name, raw) =>
          z.object({ query: z.string().min(1) }).parse(raw),
      ),
    ).resolves.toEqual({ result: "supported" });

    const trustedResponse = {
      message: {
        role: "assistant",
        content: "",
        tool_calls: [{
          function: {
            name: "lookup",
            arguments: { query: "supported" },
          },
        }],
      },
      done_reason: "stop",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => trustedResponse,
      })),
    );
    await expect(
      structuredAgentChat(
        config,
        z.object({ result: z.string() }),
        [{ role: "user", content: "Review this." }],
        tool,
        async () => {
          throw new Error("INGEST_EVIDENCE_SPAN_INVALID");
        },
      ),
    ).rejects.toThrow("INGEST_EVIDENCE_SPAN_INVALID");
  });

  it("repairs malformed JSON tool arguments in context before retry escalation", async () => {
    const responses = [
      {
        message: {
          role: "assistant",
          content: "",
          tool_calls: [{
            function: {
              name: "lookup",
              arguments: "{\"query\":",
            },
          }],
        },
        done_reason: "stop",
      },
      {
        message: {
          role: "assistant",
          content: "",
          tool_calls: [{
            function: {
              name: "lookup",
              arguments: { query: "supported" },
            },
          }],
        },
        done_reason: "stop",
      },
      {
        message: {
          role: "assistant",
          content: JSON.stringify({ result: "supported" }),
          tool_calls: [],
        },
        done_reason: "stop",
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => responses.shift(),
      })),
    );
    const calls: unknown[] = [];

    await expect(
      structuredAgentChat(
        {
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EXTRACTION_MODEL: "test-model",
          OLLAMA_VISION_MODEL: "test-vision",
          OLLAMA_EMBEDDING_MODEL: "test-embedding",
          OLLAMA_EMBEDDING_DIMENSIONS: 8,
        },
        z.object({ result: z.string() }),
        [{ role: "user", content: "Review this." }],
        [{
          type: "function",
          function: {
            name: "lookup",
            parameters: { type: "object" },
          },
        }],
        async (_name, raw) => {
          calls.push(raw);
          return { status: "ok" };
        },
      ),
    ).resolves.toEqual({ result: "supported" });
    expect(calls).toEqual([{ query: "supported" }]);
  });

  it.each(["repair", "default", "still-invalid", "trusted-failure", "rollback"])(
    "gives one correction turn to a mixed invalid tool batch (%s)", async (mode) => {
      vi.stubEnv("AGENT_TOOL_BATCH_REPAIR", mode === "default" ? undefined : mode === "rollback" ? "0" : "1");
      const completes = mode === "repair" || mode === "default";
      const call = (id: string, args: string) => ({ id, type: "function", function: { name: "lookup", arguments: args } });
      const batches = [
        [call("bad-json", "{"), call("bad-schema", "{}"), call("duplicate-bad-schema", "{}"), call("valid", '{"query":"valid"}')],
        [call("corrected", mode === "still-invalid" ? "{}" : '{"query":"corrected"}')],
        [],
      ];
      const bodies: Array<{ messages: Array<{role: string; tool_call_id?: string; content?: string}>; tools?: unknown }> = [];
      const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        const tool_calls = batches.shift()!;
        return { ok: true, json: async () => ({ choices: [{
          message: { role: "assistant", content: tool_calls.length ? null : '{"status":"complete"}', tool_calls },
          finish_reason: tool_calls.length ? "tool_calls" : "stop",
        }] }) };
      });
      vi.stubGlobal("fetch", fetchMock);
      const executed: string[] = [];
      const operation = structuredAgentChat(
        { ...gatewayConfig, AI_GATEWAY_REASONING_EFFORT: "none" },
        z.object({ status: z.literal("complete") }),
        [{ role: "user", content: "Look up the supplied objects." }],
        [{ type: "function", function: { name: "lookup", parameters: { type: "object" } } }],
        async (_name, args) => {
          const {query} = z.object({query: z.string().min(1)}).parse(args);
          if (mode === "trusted-failure") throw new Error("INGEST_EVIDENCE_SPAN_INVALID");
          executed.push(query);
          return {query};
        },
      );
      if (completes) await expect(operation).resolves.toEqual({status: "complete"});
      else await expect(operation).rejects.toThrow(mode === "trusted-failure"
        ? "INGEST_EVIDENCE_SPAN_INVALID" : "OLLAMA_TOOL_ARGUMENTS_SCHEMA_INVALID");
      expect(fetchMock).toHaveBeenCalledTimes(completes ? 3 : mode === "still-invalid" ? 2 : 1);
      if (bodies.length > 1) {
        expect(bodies[1]!.tools).toBeDefined();
        const results = bodies[1]!.messages.filter(m => m.role === "tool");
        expect(results.map(m => m.tool_call_id)).toEqual(["bad-json", "bad-schema", "duplicate-bad-schema", "valid"]);
        expect(results.slice(0, 3).map(m => JSON.parse(m.content!).status)).toEqual(Array(3).fill("invalid_arguments"));
      }
      expect(executed).toEqual(completes ? ["valid", "corrected"] : mode === "still-invalid" ? ["valid"] : []);
    },
  );

  it("allows only one malformed-argument repair per agent attempt", async () => {
    const responses = [
      {
        message: {
          role: "assistant",
          content: "",
          tool_calls: [{
            function: {
              name: "lookup",
              arguments: {},
            },
          }],
        },
        done_reason: "stop",
      },
      {
        message: {
          role: "assistant",
          content: "",
          tool_calls: [{
            function: {
              name: "lookup",
              arguments: { query: "" },
            },
          }],
        },
        done_reason: "stop",
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => responses.shift(),
      })),
    );

    await expect(
      structuredAgentChat(
        {
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EXTRACTION_MODEL: "test-model",
          OLLAMA_VISION_MODEL: "test-vision",
          OLLAMA_EMBEDDING_MODEL: "test-embedding",
          OLLAMA_EMBEDDING_DIMENSIONS: 8,
        },
        z.object({ result: z.string() }),
        [{ role: "user", content: "Review this." }],
        [{
          type: "function",
          function: {
            name: "lookup",
            parameters: { type: "object" },
          },
        }],
        async (_name, raw) =>
          z.object({ query: z.string().min(1) }).parse(raw),
      ),
    ).rejects.toThrow("OLLAMA_TOOL_ARGUMENTS_SCHEMA_INVALID");
  });

  it("keeps tools enabled until controller-owned work is ready", async () => {
    const responses = [
      {
        message: {
          role: "assistant",
          content: "",
          tool_calls: [],
        },
        done_reason: "stop",
      },
      {
        message: {
          role: "assistant",
          content: "{\"results\":[]}",
          tool_calls: [],
        },
        done_reason: "stop",
      },
      {
        message: {
          role: "assistant",
          content: "",
          tool_calls: [{
            function: {
              name: "complete_required_work",
              arguments: {},
            },
          }],
        },
        done_reason: "stop",
      },
      {
        message: {
          role: "assistant",
          content: "{\"status\":\"complete\"}",
          tool_calls: [],
        },
        done_reason: "stop",
      },
    ];
    const requestBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        requestBodies.push(
          JSON.parse(String(init.body)) as Record<string, unknown>,
        );
        return {
          ok: true,
          json: async () => responses.shift(),
        };
      }),
    );
    let ready = false;
    const trace: Array<{
      phase: string;
      action?: string;
      reason?: string;
      feedback?: string;
      progressKey?: string;
    }> = [];

    await expect(
      structuredAgentChat(
        {
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EXTRACTION_MODEL: "test-model",
          OLLAMA_VISION_MODEL: "test-vision",
          OLLAMA_EMBEDDING_MODEL: "test-embedding",
          OLLAMA_EMBEDDING_DIMENSIONS: 8,
        },
        z.object({ status: z.literal("complete") }),
        [{ role: "user", content: "Finish the review." }],
        [{
          type: "function",
          function: {
            name: "complete_required_work",
            parameters: {
              type: "object",
              properties: {},
            },
          },
        }],
        async () => {
          ready = true;
          return { status: "ready" };
        },
        {
          finalReadiness: () =>
            ready
              ? { ready: true }
              : {
                  ready: false,
                  progressKey: "required-work:pending",
                  feedback:
                    "Required work is incomplete. Call complete_required_work.",
                },
          onTrace: (event) => trace.push(event),
        },
      ),
    ).resolves.toEqual({ status: "complete" });

    expect(
      trace.filter(
        (event) =>
          event.action === "continue_required_work" &&
          event.reason === "application_incomplete",
      ),
    ).toHaveLength(2);
    expect(trace).toContainEqual(
      expect.objectContaining({
        action: "continue_required_work",
        feedback:
          "Required work is incomplete. Call complete_required_work.",
        progressKey: "required-work:pending",
      }),
    );
    expect(
      requestBodies.slice(0, 3).every((body) =>
        Object.hasOwn(body, "tools"),
      ),
    ).toBe(true);
    const firstMessages = requestBodies[0]!
      .messages as Array<{ role: string; content?: string }>;
    expect(firstMessages[0]?.role).toBe("system");
    expect(firstMessages[0]?.content).toContain(
      "FINAL RESPONSE CONTRACT",
    );
    expect(firstMessages[0]?.content).toContain("\"status\"");
  });

  it.each([
    [false, "not JSON"],
    [true, "not JSON"],
    [false, '{"decision":"same_object"}'],
    [true, '{"decision":"same_object"}'],
  ] as const)("constrains content-final repair and supplied-evidence turns only when selected (%s, %s)", async (contentFinal, malformed) => {
    const bodies: Array<Record<string, unknown>> = [];
    const responses = [
      { message: { role: "assistant", content: "", tool_calls: [{ function: { name: "inspect", arguments: {} } }] } },
      { message: { role: "assistant", content: malformed } },
      { message: { role: "assistant", content: '{"decision":"same"}' } },
      { message: { role: "assistant", content: '{"decision":"same"}' } },
    ];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return { ok: true, json: async () => responses.shift() };
    }));
    let proposed = false, supplied = false;
    const inspect = vi.fn(async () => ({ source: "Initial exact source." }));
    await expect(structuredAgentChat(
      { OLLAMA_BASE_URL: "http://ollama.invalid", OLLAMA_EXTRACTION_MODEL: "test-model",
        OLLAMA_VISION_MODEL: "test-vision", OLLAMA_EMBEDDING_MODEL: "test-embedding", OLLAMA_EMBEDDING_DIMENSIONS: 8 },
      z.object({ decision: z.enum(["same", "different"]) }),
      [{ role: "user", content: "Compare the supplied objects." }],
      [{ type: "function", function: { name: "inspect", parameters: { type: "object", properties: {} } } }],
      inspect,
      { contentFinal,
        onTrace: (event) => {
          if (event.phase === "assistant" && event.content === '{"decision":"same"}') proposed = true;
          if (event.phase === "control" && event.action === "continue_required_work") supplied = true;
        },
        finalReadiness: () => proposed && !supplied
          ? { ready: false, feedback: "Additional exact source. Confirm or correct your decision.", progressKey: "source:pending" }
          : { ready: true },
      },
    )).resolves.toEqual({ decision: "same" });
    expect(inspect).toHaveBeenCalledOnce();
    expect(bodies).toHaveLength(4);
    expect(bodies.every(body => body.think === false)).toBe(true);
    for (const body of bodies.slice(0, 2)) {
      expect(body).toHaveProperty("tools");
      expect(body).not.toHaveProperty("format");
    }
    for (const body of bodies.slice(2)) {
      expect(Object.hasOwn(body, "tools")).toBe(!contentFinal);
      expect(Object.hasOwn(body, "format")).toBe(contentFinal);
    }
    const repair = (bodies[2]!.messages as Array<{ content: string }>).at(-1)!.content;
    expect(repair.includes("Validation error:")).toBe(contentFinal);
    if (contentFinal) {
      expect(repair).toContain(malformed === "not JSON"
        ? "OLLAMA_STRUCTURED_SCHEMA_INVALID:ROOT:INVALID_TYPE"
        : "OLLAMA_STRUCTURED_SCHEMA_INVALID:DECISION:INVALID_VALUE");
      expect(repair).toContain("Schema issues:");
      if (malformed !== "not JSON") {
        expect(repair).toContain('"path":["decision"]');
        expect(repair).toContain('same');
        expect(repair).toContain('different');
      }
    }
    expect(JSON.stringify(bodies[3]!.messages)).toContain("Additional exact source");
  });

  it.each([
    ["recovers once with a constrained answer turn", "1", true, 1, "recovered"],
    ["fails when AGENT_LENGTH_RECOVERY=0", "0", true, 1, "throws"],
    ["fails when required work is incomplete", "1", false, 1, "throws"],
    ["fails when the recovery turn also hits the limit", "1", true, 2, "throws"],
  ] as const)("unconstrained output-budget stop: %s", async (_label, flag, ready, lengthStops, outcome) => {
    vi.stubEnv("AGENT_LENGTH_RECOVERY", flag);
    const bodies: Array<Record<string, unknown>> = [];
    const responses = [
      { message: { role: "assistant", content: "", tool_calls: [{ function: { name: "inspect", arguments: {} } }] } },
      ...Array.from({ length: lengthStops }, () => ({ message: { role: "assistant", content: "" }, done_reason: "length" })),
      { message: { role: "assistant", content: '{"decision":"same"}' }, done_reason: "stop" },
    ];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return { ok: true, json: async () => responses.shift() };
    }));
    const events: Array<Record<string, unknown>> = [];
    const run = structuredAgentChat(
      { OLLAMA_BASE_URL: "http://ollama.invalid", OLLAMA_EXTRACTION_MODEL: "test-model",
        OLLAMA_VISION_MODEL: "test-vision", OLLAMA_EMBEDDING_MODEL: "test-embedding", OLLAMA_EMBEDDING_DIMENSIONS: 8 },
      z.object({ decision: z.enum(["same", "different"]) }),
      [{ role: "user", content: "Compare the supplied objects." }],
      [{ type: "function", function: { name: "inspect", parameters: { type: "object", properties: {} } } }],
      vi.fn(async () => ({ source: "Exact source." })),
      { unconstrainedTurnThink: "low",
        onTrace: (event) => events.push(event as Record<string, unknown>),
        finalReadiness: () => ready ? { ready: true } : { ready: false, feedback: "Inspect first.", progressKey: "pending" } },
    );
    if (outcome === "throws") {
      await expect(run).rejects.toThrow("OLLAMA_AGENT_OUTPUT_BUDGET_EXHAUSTED");
    } else {
      await expect(run).resolves.toEqual({ decision: "same" });
    }
    if (flag === "1" && ready) {
      expect(events.filter((event) => event.reason === "unconstrained_output_budget")).toHaveLength(1);
      const recovery = bodies[2]!;
      expect(Object.hasOwn(recovery, "tools")).toBe(false);
      expect(Object.hasOwn(recovery, "format")).toBe(true);
      expect(recovery.think).toBe(false);
      expect((recovery.messages as Array<{ content: string }>).at(-1)!.content).toContain("reached the output limit");
      expect(bodies).toHaveLength(3);
    } else {
      expect(events.some((event) => event.reason === "unconstrained_output_budget")).toBe(false);
      expect(bodies).toHaveLength(2);
    }
    vi.unstubAllEnvs();
  });

  it("an unconstrained-turn ceiling changes only the working turns, never the forced final request", async () => {
    const run = async (ceiling: number | undefined) => {
      const bodies: Array<Record<string, unknown>> = [];
      const responses = [
        { message: { role: "assistant", content: "", tool_calls: [{ function: { name: "inspect", arguments: {} } }] } },
        { message: { role: "assistant", content: "" }, done_reason: "length" },
        { message: { role: "assistant", content: '{"decision":"same"}' }, done_reason: "stop" },
      ];
      vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return { ok: true, json: async () => responses.shift() };
      }));
      await expect(structuredAgentChat(
        { OLLAMA_BASE_URL: "http://ollama.invalid", OLLAMA_EXTRACTION_MODEL: "test-model",
          OLLAMA_VISION_MODEL: "test-vision", OLLAMA_EMBEDDING_MODEL: "test-embedding", OLLAMA_EMBEDDING_DIMENSIONS: 8 },
        z.object({ decision: z.enum(["same", "different"]) }),
        [{ role: "user", content: "Compare the supplied objects." }],
        [{ type: "function", function: { name: "inspect", parameters: { type: "object", properties: {} } } }],
        vi.fn(async () => ({ source: "Exact source." })),
        { unconstrainedTurnThink: "low", unconstrainedTurnNumPredict: ceiling, finalReadiness: () => ({ ready: true }) },
      )).resolves.toEqual({ decision: "same" });
      return bodies;
    };
    const capped = await run(6_144);
    const former = await run(undefined);
    const predict = (body: Record<string, unknown>) => (body.options as { num_predict: number }).num_predict;
    expect(capped.slice(0, 2).map(predict)).toEqual([6_144, 6_144]);
    expect(former.slice(0, 2).map(predict)).toEqual([12_288, 12_288]);
    expect(capped).toHaveLength(3);
    expect(JSON.stringify(capped[2])).toBe(JSON.stringify(former[2]));
    expect(predict(capped[2]!)).toBe(12_288);
  });

  it("applies unconstrainedTurnThink only to turns sent without a format", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const responses = [
      { message: { role: "assistant", content: "", tool_calls: [{ function: { name: "inspect", arguments: {} } }] } },
      { message: { role: "assistant", content: "not JSON" } },
      { message: { role: "assistant", content: '{"decision":"same"}' } },
    ];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return { ok: true, json: async () => responses.shift() };
    }));
    await expect(structuredAgentChat(
      { OLLAMA_BASE_URL: "http://ollama.invalid", OLLAMA_EXTRACTION_MODEL: "test-model",
        OLLAMA_VISION_MODEL: "test-vision", OLLAMA_EMBEDDING_MODEL: "test-embedding", OLLAMA_EMBEDDING_DIMENSIONS: 8 },
      z.object({ decision: z.enum(["same", "different"]) }),
      [{ role: "user", content: "Compare the supplied objects." }],
      [{ type: "function", function: { name: "inspect", parameters: { type: "object", properties: {} } } }],
      vi.fn(async () => ({ source: "Exact source." })),
      { contentFinal: true, finalReadiness: () => ({ ready: true }), unconstrainedTurnThink: "low" },
    )).resolves.toEqual({ decision: "same" });
    expect(bodies).toHaveLength(3);
    expect(bodies.map((body) => [Object.hasOwn(body, "format"), body.think])).toEqual([
      [false, "low"],
      [false, "low"],
      [true, false],
    ]);
  });

  it.each([
    [true, true, 6, true],
    [true, false, 5, false],
    [false, true, 3, false],
  ] as const)("renews content-final schema repair only on new required-work progress (%s, %s)", async (contentFinal, newProgress, expectedCalls, succeeds) => {
    const bodies: Array<Record<string, unknown>> = [];
    const invalid = '{"decision":"same_object"}', valid = '{"decision":"same"}';
    const replies = [invalid, valid, invalid, valid, invalid, valid];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return { ok: true, json: async () => ({ message: { role: "assistant", content: replies.shift() } }) };
    }));
    let validCount = 0, currentValid = false;
    const operation = structuredAgentChat(
      { OLLAMA_BASE_URL: "http://ollama.invalid", OLLAMA_EXTRACTION_MODEL: "test-model",
        OLLAMA_VISION_MODEL: "test-vision", OLLAMA_EMBEDDING_MODEL: "test-embedding", OLLAMA_EMBEDDING_DIMENSIONS: 8 },
      z.object({ decision: z.enum(["same", "different"]) }),
      [{ role: "user", content: "Compare these objects." }], [], async () => ({}),
      { contentFinal, maxTurns: 8,
        onTrace: (event) => {
          if (event.phase === "assistant") {
            currentValid = event.content === valid;
            if (currentValid) validCount++;
          }
        },
        finalReadiness: () => currentValid && validCount <= 2
          ? { ready: false, feedback: "Read the missing source and confirm.", progressKey: `source:${newProgress ? validCount : 1}` }
          : { ready: true },
      },
    );
    if (succeeds) await expect(operation).resolves.toEqual({ decision: "same" });
    else await expect(operation).rejects.toThrow("OLLAMA_STRUCTURED_SCHEMA_INVALID:DECISION:INVALID_VALUE");
    expect(bodies).toHaveLength(expectedCalls);
    if (contentFinal) for (const body of bodies.slice(1)) {
      expect(body).toHaveProperty("format");
      expect(body).not.toHaveProperty("tools");
    }
  });

  it("reserves decision, source feedback, and repair turns after bounded optional lookups", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const responses = [
      ...[1, 2, 3, 4].map((index) => ({ message: {
        role: "assistant", content: "", tool_calls: [{
          function: { name: "inspect", arguments: { index } },
        }],
      } })),
      { message: { role: "assistant", content: '{"decision":"unknown"}' } },
      { message: { role: "assistant", content: '{"decision":"same"}' } },
      { message: { role: "assistant", content: '{"decision":"unknown"}' } },
      { message: { role: "assistant", content: '{"decision":"different"}' } },
    ];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return { ok: true, json: async () => responses.shift() };
    }));
    const inspect = vi.fn(async () => ({ source: "Exact source." }));
    const controls: Array<{ action?: string; reason?: string; feedback?: string }> = [];
    let supplied = false;
    let validProposal = false;
    await expect(structuredAgentChat(
      { OLLAMA_BASE_URL: "http://ollama.invalid", OLLAMA_EXTRACTION_MODEL: "test-model",
        OLLAMA_VISION_MODEL: "test-vision", OLLAMA_EMBEDDING_MODEL: "test-embedding", OLLAMA_EMBEDDING_DIMENSIONS: 8 },
      z.object({ decision: z.enum(["same", "different"]) }),
      [{ role: "user", content: "Compare every required candidate." }],
      [{ type: "function", function: { name: "inspect", parameters: { type: "object", properties: { index: { type: "number" } } } } }],
      inspect,
      { contentFinal: true, maxTurns: 8,
        onTrace: (event) => {
          if (event.phase === "assistant") {
            validProposal = event.content === '{"decision":"same"}';
          }
          if (event.phase === "control") {
            controls.push(event);
            if (event.action === "continue_required_work") supplied = true;
          }
        },
        finalReadiness: () => validProposal && !supplied
          ? { ready: false, feedback: "Additional exact source. Confirm or correct every comparison.", progressKey: "source:4" }
          : { ready: true },
      },
    )).resolves.toEqual({ decision: "different" });
    expect(inspect).toHaveBeenCalledTimes(4);
    expect(bodies).toHaveLength(8);
    expect(bodies.slice(0, 4).every((body) => Object.hasOwn(body, "tools"))).toBe(true);
    expect(bodies.slice(4).every((body) => !Object.hasOwn(body, "tools") && Object.hasOwn(body, "format"))).toBe(true);
    expect(controls[0]).toMatchObject({ action: "force_final", reason: "turn_ceiling" });
    expect(controls[0]!.feedback).toContain("every required disposition");
    expect(controls[0]!.feedback).not.toContain("omit");
    expect(controls).toContainEqual(expect.objectContaining({ action: "continue_required_work", reason: "application_incomplete" }));
    expect((bodies[6]!.messages as Array<{ content: string }>).at(-1)!.content).toContain("Additional exact source");
    expect((bodies[7]!.messages as Array<{ content: string }>).at(-1)!.content).toContain("Validation error:");
  });

  it("restores the original readiness-gated lookup budget when the reserve flag is off", async () => {
    vi.stubEnv("CONTENT_FINAL_PHASE_RESERVE", "0");
    const bodies: Array<Record<string, unknown>> = [];
    let index = 0;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      index += 1;
      return { ok: true, json: async () => ({ message: {
        role: "assistant", content: "", tool_calls: [{
          function: { name: "inspect", arguments: { index } },
        }],
      } }) };
    }));
    const inspect = vi.fn(async () => ({ source: "Exact source." }));
    await expect(structuredAgentChat(
      { OLLAMA_BASE_URL: "http://ollama.invalid", OLLAMA_EXTRACTION_MODEL: "test-model",
        OLLAMA_VISION_MODEL: "test-vision", OLLAMA_EMBEDDING_MODEL: "test-embedding", OLLAMA_EMBEDDING_DIMENSIONS: 8 },
      z.object({ decision: z.enum(["same", "different"]) }),
      [{ role: "user", content: "Compare every required candidate." }],
      [{ type: "function", function: { name: "inspect", parameters: { type: "object", properties: { index: { type: "number" } } } } }],
      inspect,
      { contentFinal: true, maxTurns: 8, finalReadiness: () => ({ ready: true }) },
    )).rejects.toThrow("OLLAMA_AGENT_TURN_BUDGET_EXHAUSTED");
    expect(inspect).toHaveBeenCalledTimes(8);
    expect(bodies.every((body) => Object.hasOwn(body, "tools") && !Object.hasOwn(body, "format"))).toBe(true);
  });

  it.each([true, false])("ends repeated optional lookups only with the content-final reserve enabled (%s)", async (reserve) => {
    const bodies: Array<Record<string, unknown>> = [];
    const replies = [
      { message: { role: "assistant", content: "", tool_calls: [{ function: { name: "inspect", arguments: { index: 1 } } }] } },
      { message: { role: "assistant", content: "", tool_calls: [{ function: { name: "inspect", arguments: { index: 1 } } }] } },
      { message: { role: "assistant", content: '{"decisions":["same","different"]}' } },
    ];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return { ok: true, json: async () => replies.shift() };
    }));
    const inspect = vi.fn(async () => ({ source: "Exact source." }));
    await expect(structuredAgentChat(
      { OLLAMA_BASE_URL: "http://ollama.invalid", OLLAMA_EXTRACTION_MODEL: "test-model",
        OLLAMA_VISION_MODEL: "test-vision", OLLAMA_EMBEDDING_MODEL: "test-embedding", OLLAMA_EMBEDDING_DIMENSIONS: 8 },
      z.object({ decisions: z.tuple([z.enum(["same", "different"]), z.enum(["same", "different"])]) }),
      [{ role: "user", content: "Decide both comparisons." }],
      [{ type: "function", function: { name: "inspect", parameters: { type: "object", properties: { index: { type: "number" } } } } }],
      inspect,
      { contentFinal: true, contentFinalPhaseReserve: reserve, maxTurns: 8,
        finalReadiness: () => ({ ready: true }) },
    )).resolves.toEqual({ decisions: ["same", "different"] });
    expect(inspect).toHaveBeenCalledTimes(2);
    expect(Object.hasOwn(bodies[2]!, "tools")).toBe(!reserve);
    expect(Object.hasOwn(bodies[2]!, "format")).toBe(reserve);
    if (reserve) {
      expect((bodies[2]!.messages as Array<{ content: string }>).at(-1)!.content).toContain("every required disposition");
    }
  });

  it.each(["", '{"decision":"same"}'])("does not execute a tool call after closing the content-final lookup phase (%s)", async (content) => {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return { ok: true, json: async () => ({ message: {
        role: "assistant", content, tool_calls: [{ function: { name: "inspect", arguments: {} } }],
      } }) };
    }));
    const inspect = vi.fn(async () => ({ source: "Exact source." }));
    await expect(structuredAgentChat(
      { OLLAMA_BASE_URL: "http://ollama.invalid", OLLAMA_EXTRACTION_MODEL: "test-model",
        OLLAMA_VISION_MODEL: "test-vision", OLLAMA_EMBEDDING_MODEL: "test-embedding", OLLAMA_EMBEDDING_DIMENSIONS: 8 },
      z.object({ decision: z.enum(["same", "different"]) }),
      [{ role: "user", content: "Decide every comparison." }],
      [{ type: "function", function: { name: "inspect", parameters: { type: "object", properties: {} } } }],
      inspect,
      { contentFinal: true, maxTurns: 4, finalReadiness: () => ({ ready: true }) },
    )).rejects.toThrow("OLLAMA_AGENT_RESPONSE_INVALID");
    expect(inspect).not.toHaveBeenCalled();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toHaveProperty("tools");
    expect(bodies[0]).toHaveProperty("format");
    expect(isRetryableModelFailure(new Error("OLLAMA_AGENT_RESPONSE_INVALID"))).toBe(true);
  });

  it("keeps tool handling unchanged when the content-final reserve is disabled", async () => {
    const replies = [
      { message: { role: "assistant", content: '{"decision":"same"}', tool_calls: [{ function: { name: "inspect", arguments: {} } }] } },
      { message: { role: "assistant", content: '{"decision":"different"}' } },
    ];
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => replies.shift() })));
    const inspect = vi.fn(async () => ({ source: "Exact source." }));
    await expect(structuredAgentChat(
      { OLLAMA_BASE_URL: "http://ollama.invalid", OLLAMA_EXTRACTION_MODEL: "test-model",
        OLLAMA_VISION_MODEL: "test-vision", OLLAMA_EMBEDDING_MODEL: "test-embedding", OLLAMA_EMBEDDING_DIMENSIONS: 8 },
      z.object({ decision: z.enum(["same", "different"]) }),
      [{ role: "user", content: "Decide every comparison." }],
      [{ type: "function", function: { name: "inspect", parameters: { type: "object", properties: {} } } }],
      inspect,
      { contentFinal: true, contentFinalPhaseReserve: false, maxTurns: 4,
        finalReadiness: () => ({ ready: true }) },
    )).resolves.toEqual({ decision: "different" });
    expect(inspect).toHaveBeenCalledOnce();
  });

  it("keeps revision tools available after readiness becomes true at the turn ceiling", async () => {
    const responses = [
      {
        message: {
          role: "assistant",
          content: "",
          tool_calls: [{
            function: {
              name: "inspect",
              arguments: {},
            },
          }],
        },
        done_reason: "stop",
      },
      {
        message: {
          role: "assistant",
          content: "",
          tool_calls: [{
            function: {
              name: "review_partition",
              arguments: {},
            },
          }],
        },
        done_reason: "stop",
      },
      {
        message: {
          role: "assistant",
          content: "{\"status\":\"complete\"}",
          tool_calls: [],
        },
        done_reason: "stop",
      },
    ];
    const requestBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        requestBodies.push(
          JSON.parse(String(init.body)) as Record<string, unknown>,
        );
        return {
          ok: true,
          json: async () => responses.shift(),
        };
      }),
    );
    let ready = false;

    await expect(
      structuredAgentChat(
        {
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EXTRACTION_MODEL: "test-model",
          OLLAMA_VISION_MODEL: "test-vision",
          OLLAMA_EMBEDDING_MODEL: "test-embedding",
          OLLAMA_EMBEDDING_DIMENSIONS: 8,
        },
        z.object({ status: z.literal("complete") }),
        [{ role: "user", content: "Review the partition." }],
        ["inspect", "review_partition", "revise"].map((name) => ({
          type: "function",
          function: {
            name,
            parameters: {
              type: "object",
              properties: {},
            },
          },
        })),
        async (name) => {
          if (name === "review_partition") ready = true;
          return { status: "ok" };
        },
        {
          maxTurns: 4,
          finalReadiness: () =>
            ready
              ? { ready: true }
              : {
                  ready: false,
                  progressKey: "partition:unreviewed",
                  feedback: "Review the partition.",
                },
        },
      ),
    ).resolves.toEqual({ status: "complete" });
    expect(requestBodies[2]).toHaveProperty("tools");
  });

  it("never executes a truncated tool-call prefix", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          message: {
            role: "assistant",
            content: "",
            tool_calls: [{
              function: {
                name: "record_decision",
                arguments: { value: "partial" },
              },
            }],
          },
          done_reason: "length",
        }),
      })),
    );
    const executeTool = vi.fn(async () => ({ status: "ok" }));

    await expect(
      structuredAgentChat(
        {
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EXTRACTION_MODEL: "test-model",
          OLLAMA_VISION_MODEL: "test-vision",
          OLLAMA_EMBEDDING_MODEL: "test-embedding",
          OLLAMA_EMBEDDING_DIMENSIONS: 8,
        },
        z.object({ status: z.literal("complete") }),
        [{ role: "user", content: "Finish the review." }],
        [{
          type: "function",
          function: {
            name: "record_decision",
            parameters: { type: "object" },
          },
        }],
        executeTool,
      ),
    ).rejects.toThrow("OLLAMA_AGENT_OUTPUT_BUDGET_EXHAUSTED");
    expect(executeTool).not.toHaveBeenCalled();
  });

  it("retries instead of filling context with premature finals at unchanged controller state", async () => {
    const response = {
      message: {
        role: "assistant",
        content: "{\"results\":[]}",
        tool_calls: [],
      },
      done_reason: "stop",
    };
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => response,
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      structuredAgentChat(
        {
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EXTRACTION_MODEL: "test-model",
          OLLAMA_VISION_MODEL: "test-vision",
          OLLAMA_EMBEDDING_MODEL: "test-embedding",
          OLLAMA_EMBEDDING_DIMENSIONS: 8,
        },
        z.object({ status: z.literal("complete") }),
        [{ role: "user", content: "Finish the review." }],
        [{
          type: "function",
          function: {
            name: "record_decision",
            parameters: { type: "object" },
          },
        }],
        async () => ({ status: "ok" }),
        {
          finalReadiness: () => ({
            ready: false,
            progressKey: "ledger:0",
            feedback: "Call record_decision.",
          }),
        },
      ),
    ).rejects.toThrow("OLLAMA_AGENT_REQUIRED_WORK_STALLED");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(
      isRetryableModelFailure(
        new Error("OLLAMA_AGENT_REQUIRED_WORK_STALLED"),
      ),
    ).toBe(true);
  });
});

describe("Vercel AI Gateway chat transport", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    setModelUsageObserver(null);
  });

  it("uses Luna's OpenAI-compatible structured output contract", async () => {
    const usage: ModelUsageEvent[] = [];
    setModelUsageObserver((event) => usage.push(event));
    const fetchMock = vi.fn(
      async (_url: string, _init: RequestInit) => ({
        ok: true,
        json: async () => ({
          choices: [{
            message: {
              role: "assistant",
              content: JSON.stringify({
                observations: [{
                  candidateId: "observation:1",
                  readerText: "A supported fact.",
                }],
              }),
            },
            finish_reason: "stop",
          }],
          usage: {
            prompt_tokens: 321,
            completion_tokens: 45,
          },
        }),
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      structuredChat(
        gatewayConfig,
        packetSchema,
        [{ role: "user", content: "Extract this." }],
        {
          think: false,
          numPredict: 512,
          maxRepairs: 0,
          maxRetries: 0,
          operation: "gateway:test",
        },
      ),
    ).resolves.toEqual({
      observations: [{
        candidateId: "observation:1",
        readerText: "A supported fact.",
      }],
    });

    expect(chatModelIdentity(gatewayConfig)).toEqual({
      provider: "vercel-ai-gateway",
      model: "openai/gpt-5.6-luna",
      reasoningPolicy: "max",
      cacheTag:
        "vercel-ai-gateway:openai/gpt-5.6-luna:reasoning-max",
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(
      "https://ai-gateway.vercel.sh/v1/chat/completions",
    );
    expect(init.headers).toEqual({
      authorization: "Bearer test-gateway-key",
      "content-type": "application/json",
    });
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: "openai/gpt-5.6-luna",
      stream: false,
      temperature: 0,
      max_tokens: 512,
      providerOptions: {
        gateway: {
          disallowPromptTraining: true,
        },
      },
      reasoning: { effort: "max" },
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "lotm_structured_response",
          schema: {
            type: "object",
          },
        },
      },
    });
    expect(body).not.toHaveProperty("format");
    expect(body).not.toHaveProperty("think");
    expect(body).not.toHaveProperty("options");
    expect(body).not.toHaveProperty("seed");
    expect(body).not.toHaveProperty("num_ctx");
    expect(JSON.stringify(body)).not.toContain("test-gateway-key");
    expect(usage).toEqual([
      expect.objectContaining({
        operation: "gateway:test",
        endpoint: "chat",
        model: "openai/gpt-5.6-luna",
        inputTokens: 321,
        outputTokens: 45,
      }),
    ]);
  });

  it("preserves tool-call IDs through the complete agent round trip", async () => {
    const requestBodies: Array<Record<string, unknown>> = [];
    const responses = [
      {
        choices: [{
          message: {
            role: "assistant",
            content: null,
            tool_calls: [{
              id: "call_lookup_1",
              type: "function",
              function: {
                name: "lookup",
                arguments: JSON.stringify({ query: "Klein" }),
              },
            }],
          },
          finish_reason: "tool_calls",
        }],
      },
      {
        choices: [{
          message: {
            role: "assistant",
            content: JSON.stringify({ status: "complete" }),
          },
          finish_reason: "stop",
        }],
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        requestBodies.push(
          JSON.parse(String(init.body)) as Record<string, unknown>,
        );
        return {
          ok: true,
          json: async () => responses.shift(),
        };
      }),
    );

    await expect(
      structuredAgentChat(
        gatewayConfig,
        z.object({ status: z.literal("complete") }),
        [{ role: "user", content: "Inspect Klein." }],
        [{
          type: "function",
          function: {
            name: "lookup",
            parameters: {
              type: "object",
              properties: { query: { type: "string" } },
              required: ["query"],
              additionalProperties: false,
            },
          },
        }],
        async () => ({ canonicalName: "Klein Moretti" }),
      ),
    ).resolves.toEqual({ status: "complete" });

    const secondMessages = requestBodies[1]!.messages as Array<{
      role: string;
      tool_calls?: Array<{ id: string }>;
      tool_call_id?: string;
      tool_name?: string;
    }>;
    expect(secondMessages).toContainEqual(
      expect.objectContaining({
        role: "assistant",
        tool_calls: [
          expect.objectContaining({ id: "call_lookup_1" }),
        ],
      }),
    );
    expect(secondMessages).toContainEqual(
      expect.objectContaining({
        role: "tool",
        tool_call_id: "call_lookup_1",
      }),
    );
    expect(
      secondMessages.find((message) => message.role === "tool"),
    ).not.toHaveProperty("tool_name");
  });

  it.each(["tool", "invalid-final"])("lets a read-only replay capture the first %s response without tools or repair", async (kind) => {
    const toolCalls = kind === "tool" ? [{
      id: "call_replay_1", type: "function",
      function: { name: "lookup", arguments: "{}" },
    }] : [];
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{
        message: { role: "assistant", content: kind === "tool" ? null : "not JSON", tool_calls: toolCalls },
        finish_reason: kind === "tool" ? "tool_calls" : "stop",
      }] }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const executeTool = vi.fn(async () => ({}));
    const captured = new Error("REPLAY_FIRST_RESPONSE_CAPTURED");
    await expect(structuredAgentChat(
      { ...gatewayConfig, AI_GATEWAY_MODEL: "openai/gpt-6-luna", AI_GATEWAY_REASONING_EFFORT: "none" },
      z.object({ status: z.literal("complete") }),
      [{ role: "user", content: "Inspect the supplied fictional object." }],
      [{ type: "function", function: { name: "lookup", parameters: { type: "object", properties: {} } } }],
      executeTool,
      { onTrace(event) {
        if (event.phase !== "assistant") return;
        expect(event.toolCalls).toHaveLength(kind === "tool" ? 1 : 0);
        expect(event.content).toBe(kind === "tool" ? null : "not JSON");
        throw captured;
      } },
    )).rejects.toBe(captured);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(executeTool).not.toHaveBeenCalled();
  });

  it("requires a key only when Gateway is selected", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { AI_GATEWAY_API_KEY: _key, ...withoutKey } = gatewayConfig;

    await expect(
      structuredChat(
        withoutKey,
        packetSchema,
        [{ role: "user", content: "Extract this." }],
        { maxRetries: 0 },
      ),
    ).rejects.toThrow("AI_GATEWAY_API_KEY_REQUIRED");
    expect(fetchMock).not.toHaveBeenCalled();

    expect(
      chatModelIdentity({
        ...gatewayConfig,
        LLM_CHAT_PROVIDER: undefined,
      }),
    ).toEqual({
      provider: "ollama",
      model: "test-local-model",
      reasoningPolicy: "per-call",
      cacheTag: "test-local-model",
    });
    expect(
      chatModelIdentity({
        ...gatewayConfig,
        AI_GATEWAY_REASONING_EFFORT: undefined,
      }).cacheTag,
    ).toBe(
      "vercel-ai-gateway:openai/gpt-5.6-luna:reasoning-per-call",
    );
  });

  it("keeps vision requests on local Ollama in Gateway mode", async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init: RequestInit) => ({
        ok: true,
        json: async () => ({
          message: {
            role: "assistant",
            content: "A local image description.",
          },
          done_reason: "stop",
        }),
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      visionText(gatewayConfig, {
        system: "Describe the image.",
        prompt: "What is shown?",
        imageBase64: "base64-image",
      }),
    ).resolves.toBe("A local image description.");

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://ollama.invalid/api/chat");
    expect(init.headers).toEqual({
      "content-type": "application/json",
    });
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.model).toBe("test-vision");
    expect(body.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: "user",
          images: ["base64-image"],
        }),
      ]),
    );
  });

  it("keeps embedding requests on local Ollama in Gateway mode", async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init: RequestInit) => ({
        ok: true,
        json: async () => ({
          embeddings: [[0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]],
        }),
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      embedTexts(gatewayConfig, ["Klein"]),
    ).resolves.toHaveLength(1);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://ollama.invalid/api/embed");
    expect(init.headers).toEqual({
      "content-type": "application/json",
    });
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.model).toBe("test-embedding");
    expect(JSON.stringify(body)).not.toContain("test-gateway-key");
  });

  it("retries Gateway request failures without exposing the key", async () => {
    const stdout = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 503,
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      structuredChat(
        gatewayConfig,
        packetSchema,
        [{ role: "user", content: "Extract this." }],
        { maxRepairs: 0 },
      ),
    ).rejects.toThrow("AI_GATEWAY_STRUCTURED_REQUEST_FAILED");
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(
      isRetryableModelFailure(
        new Error("AI_GATEWAY_STRUCTURED_REQUEST_FAILED"),
      ),
    ).toBe(true);
    expect(
      stdout.mock.calls.flat().join(""),
    ).not.toContain("test-gateway-key");
  });
});

describe("blocking model-operation retries", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setModelUsageObserver(null);
  });

  it("restarts the whole structured request with a new seed", async () => {
    const requestBodies: Array<Record<string, unknown>> = [];
    let attempts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        attempts += 1;
        requestBodies.push(
          JSON.parse(String(init.body)) as Record<string, unknown>,
        );
        return {
          ok: true,
          json: async () => ({
            message: {
              role: "assistant",
              content:
                attempts < 4
                  ? ""
                  : JSON.stringify({
                      observations: [{
                        candidateId: "observation:1",
                        readerText: "A supported fact.",
                      }],
                    }),
            },
            done_reason: "stop",
          }),
        };
      }),
    );

    await expect(
      structuredChat(
        {
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EXTRACTION_MODEL: "test-model",
          OLLAMA_VISION_MODEL: "test-vision",
          OLLAMA_EMBEDDING_MODEL: "test-embedding",
          OLLAMA_EMBEDDING_DIMENSIONS: 8,
        },
        packetSchema,
        [{ role: "user", content: "Extract this." }],
        { think: false, numPredict: 128, maxRepairs: 0 },
      ),
    ).resolves.toEqual({
      observations: [{
        candidateId: "observation:1",
        readerText: "A supported fact.",
      }],
    });
    expect(attempts).toBe(4);
    expect(
      requestBodies.map(
        (body) =>
          (body.options as Record<string, unknown>).seed,
      ),
    ).toEqual([42, 43, 44, 45]);
  });

  it("classifies a valid-JSON but malformed chat envelope as retryable", async () => {
    let attempts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        attempts += 1;
        return {
          ok: true,
          json: async () => ({
            message: { content: { unexpected: true } },
            done_reason: "stop",
          }),
        };
      }),
    );

    await expect(
      structuredChat(
        {
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EXTRACTION_MODEL: "test-model",
          OLLAMA_VISION_MODEL: "test-vision",
          OLLAMA_EMBEDDING_MODEL: "test-embedding",
          OLLAMA_EMBEDDING_DIMENSIONS: 8,
        },
        packetSchema,
        [{ role: "user", content: "Extract this." }],
        {
          think: false,
          numPredict: 128,
          maxRepairs: 0,
          maxRetries: 0,
        },
      ),
    ).rejects.toThrow("OLLAMA_STRUCTURED_RESPONSE_INVALID");
    expect(attempts).toBe(1);
  });

  it("passes a caller's isRetryable through structuredChat", async () => {
    const run = async (isRetryable?: (error: unknown) => boolean) => {
      let attempts = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          attempts += 1;
          return {
            ok: true,
            json: async () => ({
              message: { role: "assistant", content: "{\"items\":[" },
              done_reason: "length",
            }),
          };
        }),
      );
      await expect(
        structuredChat(
          {
            OLLAMA_BASE_URL: "http://ollama.invalid",
            OLLAMA_EXTRACTION_MODEL: "test-model",
            OLLAMA_VISION_MODEL: "test-vision",
            OLLAMA_EMBEDDING_MODEL: "test-embedding",
            OLLAMA_EMBEDDING_DIMENSIONS: 8,
          },
          packetSchema,
          [{ role: "user", content: "Extract this." }],
          { think: false, numPredict: 128, maxRepairs: 0, isRetryable },
        ),
      ).rejects.toThrow("OLLAMA_STRUCTURED_OUTPUT_BUDGET_EXHAUSTED");
      return attempts;
    };
    // Default classifier: the initial attempt plus three whole-operation retries.
    expect(await run()).toBe(4);
    // A caller with a cheaper fallback excludes the budget stop.
    expect(await run((error) =>
      !(error instanceof Error && error.message === "OLLAMA_STRUCTURED_OUTPUT_BUDGET_EXHAUSTED"))).toBe(1);
  });

  it("retries a transient failure three times before succeeding", async () => {
    const attempts: number[] = [];
    const result = await retryTransientModelOperation(
      async (retryIndex) => {
        attempts.push(retryIndex);
        if (retryIndex < 3) {
          throw new Error(
            "OLLAMA_STRUCTURED_OUTPUT_BUDGET_EXHAUSTED",
          );
        }
        return "ok";
      },
      { operation: "test" },
    );

    expect(result).toBe("ok");
    expect(attempts).toEqual([0, 1, 2, 3]);
  });

  it("does not retry deterministic pipeline failures", async () => {
    const attempts: number[] = [];
    await expect(
      retryTransientModelOperation(
        async (retryIndex) => {
          attempts.push(retryIndex);
          throw new Error("INGEST_EVIDENCE_SPAN_INVALID");
        },
        { operation: "test" },
      ),
    ).rejects.toThrow("INGEST_EVIDENCE_SPAN_INVALID");
    expect(attempts).toEqual([0]);
  });

  it("retries the complete embedding request and validates its shape", async () => {
    let attempts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        attempts += 1;
        return {
          ok: true,
          json: async () => ({
            embeddings:
              attempts < 4
                ? []
                : [[0.1, 0.2]],
          }),
        };
      }),
    );

    await expect(
      embedTexts(
        {
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EMBEDDING_MODEL: "test-embedding",
          OLLAMA_EMBEDDING_DIMENSIONS: 2,
        },
        ["query"],
      ),
    ).resolves.toEqual([[0.1, 0.2]]);
    expect(attempts).toBe(4);
    vi.unstubAllGlobals();
  });

  it("counts the tokens of every attempt, including the failed ones", async () => {
    const usage: ModelUsageEvent[] = [];
    setModelUsageObserver((event) => usage.push(event));
    let attempts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        attempts += 1;
        return {
          ok: true,
          json: async () => ({
            message: {
              role: "assistant",
              content:
                attempts < 2
                  ? ""
                  : JSON.stringify({
                      observations: [{
                        candidateId: "observation:1",
                        readerText: "A supported fact.",
                      }],
                    }),
            },
            done_reason: "stop",
            prompt_eval_count: 4_321,
            eval_count: 128,
          }),
        };
      }),
    );

    await expect(
      structuredChat(
        {
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EXTRACTION_MODEL: "test-model",
          OLLAMA_VISION_MODEL: "test-vision",
          OLLAMA_EMBEDDING_MODEL: "test-embedding",
          OLLAMA_EMBEDDING_DIMENSIONS: 8,
        },
        packetSchema,
        [{ role: "user", content: "Extract this." }],
        {
          think: false,
          numPredict: 128,
          maxRepairs: 0,
          operation: "extract:observations",
        },
      ),
    ).resolves.toBeDefined();

    // The empty first response was rejected and retried. It still cost a
    // prompt ingestion and a generation, so it is still accounted for.
    expect(usage).toHaveLength(2);
    expect(usage[0]).toMatchObject({
      operation: "extract:observations",
      endpoint: "chat",
      model: "test-model",
      inputTokens: 4_321,
      outputTokens: 128,
    });
  });

  it("reports embedding prompt tokens and leaves unlabeled calls visible", async () => {
    const usage: ModelUsageEvent[] = [];
    setModelUsageObserver((event) => usage.push(event));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          embeddings: [[0.1, 0.2]],
          prompt_eval_count: 57,
        }),
      })),
    );

    await expect(
      embedTexts(
        {
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EMBEDDING_MODEL: "test-embedding",
          OLLAMA_EMBEDDING_DIMENSIONS: 2,
        },
        ["query"],
      ),
    ).resolves.toEqual([[0.1, 0.2]]);
    expect(usage).toEqual([
      expect.objectContaining({
        operation: "unattributed",
        endpoint: "embed",
        model: "test-embedding",
        inputTokens: 57,
        outputTokens: 0,
      }),
    ]);
  });

  it("rejects a degenerate all-zero embedding and evicts the poisoned runner", async () => {
    // qwen3-embedding runner-poison class: an all-zero vector is 1024 finite
    // numbers, so only the norm check catches it; the throw must be preceded
    // by a best-effort keep_alive:0 eviction so the NEXT call gets a fresh
    // runner, and the code must stay non-retryable (same-input retries just
    // re-poison a freshly loaded runner).
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: { body?: string }) => {
        calls.push({
          url: String(url),
          body: JSON.parse(init?.body ?? "{}") as Record<string, unknown>,
        });
        return {
          ok: true,
          json: async () => ({
            embeddings: [[0, 0]],
            prompt_eval_count: 3,
          }),
        };
      }),
    );

    await expect(
      embedTexts(
        {
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EMBEDDING_MODEL: "test-embedding",
          OLLAMA_EMBEDDING_DIMENSIONS: 2,
        },
        ["import merchant\n[adjacent b66]"],
      ),
    ).rejects.toThrow("OLLAMA_EMBEDDING_VALUE_DEGENERATE");
    const eviction = calls.at(-1);
    expect(eviction?.url).toBe("http://ollama.invalid/api/embed");
    expect(eviction?.body).toMatchObject({
      model: "test-embedding",
      keep_alive: 0,
    });
    expect(
      isRetryableModelFailure(
        new Error("OLLAMA_EMBEDDING_VALUE_DEGENERATE"),
      ),
    ).toBe(false);
  });

  it("passes negative-component vectors that are not all-zero", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          embeddings: [[-0.5, 0]],
          prompt_eval_count: 3,
        }),
      })),
    );
    await expect(
      embedTexts(
        {
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EMBEDDING_MODEL: "test-embedding",
          OLLAMA_EMBEDDING_DIMENSIONS: 2,
        },
        ["query"],
      ),
    ).resolves.toEqual([[-0.5, 0]]);
  });

  it("never fails a model operation because accounting failed", async () => {
    setModelUsageObserver(() => {
      throw new Error("OBSERVER_BROKEN");
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          message: {
            role: "assistant",
            content: JSON.stringify({
              observations: [{
                candidateId: "observation:1",
                readerText: "A supported fact.",
              }],
            }),
          },
          done_reason: "stop",
        }),
      })),
    );

    await expect(
      structuredChat(
        {
          OLLAMA_BASE_URL: "http://ollama.invalid",
          OLLAMA_EXTRACTION_MODEL: "test-model",
          OLLAMA_VISION_MODEL: "test-vision",
          OLLAMA_EMBEDDING_MODEL: "test-embedding",
          OLLAMA_EMBEDDING_DIMENSIONS: 8,
        },
        packetSchema,
        [{ role: "user", content: "Extract this." }],
        { think: false, numPredict: 128, maxRepairs: 0 },
      ),
    ).resolves.toEqual({
      observations: [{
        candidateId: "observation:1",
        readerText: "A supported fact.",
      }],
    });
  });

  it("classifies model output and transport failures only", () => {
    expect(
      isRetryableModelFailure(
        new Error("OLLAMA_STRUCTURED_SCHEMA_INVALID:ROOT"),
      ),
    ).toBe(true);
    expect(
      isRetryableModelFailure(
        new Error("OLLAMA_STRUCTURED_NETWORK_FAILURE"),
      ),
    ).toBe(true);
    expect(
      isRetryableModelFailure(
        new Error("OLLAMA_STRUCTURED_JSON_INVALID"),
      ),
    ).toBe(true);
    expect(
      isRetryableModelFailure(
        new Error("OLLAMA_TOOL_ARGUMENTS_SCHEMA_INVALID"),
      ),
    ).toBe(true);
    expect(
      isRetryableModelFailure(
        new Error("OLLAMA_EMBEDDING_COUNT_MISMATCH"),
      ),
    ).toBe(true);
    expect(
      isRetryableModelFailure(
        new Error("OLLAMA_AGENT_TURN_BUDGET_EXHAUSTED"),
      ),
    ).toBe(true);
    expect(
      isRetryableModelFailure(
        new Error("OLLAMA_EMBEDDING_VALUE_INVALID"),
      ),
    ).toBe(true);
    expect(
      isRetryableModelFailure(
        new Error("INGEST_SOURCE_BLOCKS_UNAVAILABLE"),
      ),
    ).toBe(false);
  });
});

describe("a multi-value answer outside a clean sequence on each caller path", () => {
  const ollama = {
    OLLAMA_BASE_URL: "http://ollama.invalid",
    OLLAMA_EXTRACTION_MODEL: "test-model",
    OLLAMA_VISION_MODEL: "test-vision",
    OLLAMA_EMBEDDING_MODEL: "test-embedding",
    OLLAMA_EMBEDDING_DIMENSIONS: 8,
  };
  const listSchema = z.object({
    items: z.array(z.object({ id: z.string(), tags: z.array(z.string()) })),
  });
  // Two copies separated by a space, holding the "/[" trigger: jsonrepair
  // merges them into one schema-valid object with a corrupted third item.
  const once = JSON.stringify({ items: [{ id: "", tags: ["/"] }, { id: "", tags: ["/["] }] });
  const twice = `${once} ${once}`;
  const corrected = { items: [{ id: "a", tags: [] }] };
  const reply = (contents: string[]) => {
    const bodies: Array<{ messages: Array<{ content: string }> }> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return {
        ok: true,
        json: async () => ({
          message: { role: "assistant", content: contents.shift() ?? twice },
          done_reason: "stop",
        }),
      };
    }));
    return bodies;
  };
  const feedback = (body: { messages: Array<{ content: string }> }) => body.messages.at(-1)!.content;
  const list = [{ role: "user" as const, content: "List the items." }];

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("enters structuredChat's repair turn instead of being accepted", async () => {
    const bodies = reply([twice, JSON.stringify(corrected)]);
    await expect(structuredChat(ollama, listSchema, list, { think: false, maxRepairs: 1 }))
      .resolves.toEqual(corrected);
    expect(bodies).toHaveLength(2);
    expect(feedback(bodies[1]!)).toContain("Return only one JSON object");
  });

  it("gets structuredChat's three whole-operation retries when it never changes", async () => {
    const bodies = reply([]);
    await expect(structuredChat(ollama, listSchema, list, { think: false, maxRepairs: 0 }))
      .rejects.toThrow(/^OLLAMA_STRUCTURED_JSON_INVALID$/);
    expect(bodies).toHaveLength(4);
  });

  it("gets the agent's one final-answer repair; only a content-final agent is shown the code", async () => {
    for (const contentFinal of [false, true]) {
      const bodies = reply([twice, JSON.stringify(corrected)]);
      await expect(structuredAgentChat(ollama, listSchema, list, [], async () => null, { contentFinal }))
        .resolves.toEqual(corrected);
      expect(bodies).toHaveLength(2);
      expect(feedback(bodies[1]!)).toContain("Return only one JSON object");
      if (contentFinal) {
        expect(feedback(bodies[1]!)).toContain("Validation error: OLLAMA_STRUCTURED_JSON_INVALID");
      } else {
        expect(feedback(bodies[1]!)).not.toContain("Validation error");
      }
    }
  });

  it("=0 restores accepting the corrupted merge without a repair turn", async () => {
    vi.stubEnv("STRUCTURED_REJECT_MULTIPLE_VALUES", "0");
    const bodies = reply([twice]);
    const merged = await structuredChat(ollama, listSchema, list, { think: false, maxRepairs: 1 });
    expect(bodies).toHaveLength(1);
    expect(merged.items).toHaveLength(3);
  });
});
