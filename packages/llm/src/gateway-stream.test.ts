import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  createGatewayStreamAssembler,
  setModelActivityObserver,
  setModelUsageObserver,
  structuredChat,
  type ModelActivityEvent,
  type ModelUsageEvent,
} from "./index";

const gatewayStreamingConfig = {
  LLM_CHAT_PROVIDER: "vercel-ai-gateway" as const,
  AI_GATEWAY_API_KEY: "test-gateway-key",
  AI_GATEWAY_MODEL: "openai/gpt-5.6-luna",
  AI_GATEWAY_REASONING_EFFORT: "max" as const,
  AI_GATEWAY_STREAM: "1",
  OLLAMA_BASE_URL: "http://ollama.invalid",
  OLLAMA_EXTRACTION_MODEL: "test-local-model",
  OLLAMA_VISION_MODEL: "test-vision",
  OLLAMA_EMBEDDING_MODEL: "test-embedding",
  OLLAMA_EMBEDDING_DIMENSIONS: 8,
};

function sseBody(events: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const event of events) {
        controller.enqueue(encoder.encode(`data: ${event}\n\n`));
      }
      controller.close();
    },
  });
}

describe("gateway stream assembly", () => {
  it("reassembles content deltas into the non-streaming payload shape", () => {
    const assembler = createGatewayStreamAssembler({
      errorNamespace: "AI_GATEWAY_STRUCTURED",
    });
    assembler.push(
      'data: {"choices":[{"delta":{"role":"assistant","content":"{\\"ok\\":"}}]}\n\n',
    );
    // A chunk boundary may fall inside an SSE line.
    assembler.push('data: {"choices":[{"delta":{"content":"true}"},');
    assembler.push('"finish_reason":"stop"}]}\n\n');
    assembler.push(
      'data: {"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":7}}\n\n',
    );
    assembler.push("data: [DONE]\n\n");

    expect(assembler.done()).toBe(true);
    expect(assembler.finish()).toEqual({
      choices: [
        {
          message: { role: "assistant", content: '{"ok":true}' },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 11, completion_tokens: 7 },
    });
  });

  it("reassembles indexed tool-call argument deltas", () => {
    const assembler = createGatewayStreamAssembler({
      errorNamespace: "AI_GATEWAY_AGENT",
    });
    const first = JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_1",
                function: { name: "lookup", arguments: '{"slug":' },
              },
            ],
          },
        },
      ],
    });
    const second = JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [
              { index: 0, function: { arguments: '"fool"}' } },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
    });
    assembler.push(`data: ${first}\n\ndata: ${second}\n\n`);
    assembler.push("data: [DONE]\n\n");

    const payload = assembler.finish() as {
      choices: Array<{
        message: {
          tool_calls?: Array<{
            id: string | null;
            function: { name: string; arguments: string };
          }>;
        };
      }>;
    };
    expect(payload.choices[0]!.message.tool_calls).toEqual([
      {
        id: "call_1",
        type: "function",
        function: { name: "lookup", arguments: '{"slug":"fool"}' },
      },
    ]);
  });

  it("reports growing output sizes through onProgress", () => {
    const sizes: number[] = [];
    const assembler = createGatewayStreamAssembler({
      errorNamespace: "AI_GATEWAY_STRUCTURED",
      onProgress: (chars) => sizes.push(chars),
    });
    assembler.push('data: {"choices":[{"delta":{"content":"abcd"}}]}\n');
    assembler.push('data: {"choices":[{"delta":{"content":"efgh"}}]}\n');
    expect(sizes).toEqual([4, 8]);
  });

  it("rejects malformed stream chunks as an invalid response", () => {
    const assembler = createGatewayStreamAssembler({
      errorNamespace: "AI_GATEWAY_STRUCTURED",
    });
    expect(() => assembler.push("data: {not json}\n")).toThrow(
      "AI_GATEWAY_STRUCTURED_RESPONSE_INVALID",
    );
  });
});

describe("streaming gateway transport", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    setModelUsageObserver(null);
    setModelActivityObserver(null);
  });

  it("streams a structured response and reports usage from the final chunk", async () => {
    const usage: ModelUsageEvent[] = [];
    const activity: ModelActivityEvent[] = [];
    setModelUsageObserver((event) => usage.push(event));
    setModelActivityObserver((event) => activity.push(event));

    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<
        string,
        unknown
      >;
      expect(body.stream).toBe(true);
      expect(body.stream_options).toEqual({ include_usage: true });
      const answer = JSON.stringify({
        observations: [
          { candidateId: "observation:1", readerText: "Streamed fact." },
        ],
      });
      return {
        ok: true,
        body: sseBody([
          JSON.stringify({
            choices: [
              {
                delta: {
                  role: "assistant",
                  content: answer.slice(0, 20),
                },
              },
            ],
          }),
          JSON.stringify({
            choices: [
              {
                delta: { content: answer.slice(20) },
                finish_reason: "stop",
              },
            ],
          }),
          JSON.stringify({
            choices: [],
            usage: { prompt_tokens: 222, completion_tokens: 33 },
          }),
          "[DONE]",
        ]),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const schema = z.object({
      observations: z.array(
        z.object({
          candidateId: z.string().min(1),
          readerText: z.string().min(1),
        }),
      ),
    });
    await expect(
      structuredChat(gatewayStreamingConfig, schema, [
        { role: "system", content: "Extract." },
        { role: "user", content: "Chapter text." },
      ], { operation: "extract:observations" }),
    ).resolves.toEqual({
      observations: [
        { candidateId: "observation:1", readerText: "Streamed fact." },
      ],
    });

    expect(usage).toEqual([
      expect.objectContaining({
        operation: "extract:observations",
        endpoint: "chat",
        model: "openai/gpt-5.6-luna",
        inputTokens: 222,
        outputTokens: 33,
      }),
    ]);
    expect(activity[0]).toEqual(
      expect.objectContaining({
        type: "call_start",
        operation: "extract:observations",
        model: "openai/gpt-5.6-luna",
      }),
    );
  });

  it("keeps the non-streaming transport unchanged when the flag is off", async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<
        string,
        unknown
      >;
      expect(body.stream).toBe(false);
      expect(body.stream_options).toBeUndefined();
      return {
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                role: "assistant",
                content: JSON.stringify({ observations: [] }),
              },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const schema = z.object({
      observations: z.array(z.object({ candidateId: z.string() })),
    });
    await expect(
      structuredChat(
        { ...gatewayStreamingConfig, AI_GATEWAY_STREAM: undefined },
        schema,
        [{ role: "user", content: "Chapter text." }],
        { maxRetries: 0 },
      ),
    ).resolves.toEqual({ observations: [] });
  });
});
