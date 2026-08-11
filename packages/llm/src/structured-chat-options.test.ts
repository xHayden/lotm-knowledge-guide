import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { structuredChat } from "./index";

const ollamaConfig = {
  OLLAMA_BASE_URL: "http://ollama.invalid",
  OLLAMA_EXTRACTION_MODEL: "test-model",
  OLLAMA_VISION_MODEL: "test-vision",
  OLLAMA_EMBEDDING_MODEL: "test-embedding",
  OLLAMA_EMBEDDING_DIMENSIONS: 8,
};

const packetSchema = z.object({
  observations: z.array(
    z.object({
      candidateId: z.string().min(1),
      readerText: z.string().min(1),
    }),
  ),
});

function stubResponses(contents: Array<string>) {
  const requestBodies: Array<Record<string, unknown>> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      requestBodies.push(
        JSON.parse(String(init.body)) as Record<string, unknown>,
      );
      return {
        ok: true,
        json: async () => ({
          message: {
            role: "assistant",
            content: contents[Math.min(requestBodies.length, contents.length) - 1],
          },
          done_reason: "stop",
        }),
      };
    }),
  );
  return requestBodies;
}

const validPacket = JSON.stringify({
  observations: [{
    candidateId: "observation:1",
    readerText: "A supported fact.",
  }],
});

describe("structured chat caller options", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("threads an explicit seed through repairs and whole-operation retries", async () => {
    // Empty response forces a whole-operation retry; the explicit seed must
    // hold instead of the default 42 + retryIndex ladder, because the caller
    // that supplies a seed owns its own retry group and varies it there.
    const requestBodies = stubResponses(["", validPacket]);

    await expect(
      structuredChat(
        ollamaConfig,
        packetSchema,
        [{ role: "user", content: "Extract this." }],
        { think: false, numPredict: 128, maxRepairs: 0, seed: 77 },
      ),
    ).resolves.toBeDefined();
    expect(
      requestBodies.map(
        (body) => (body.options as Record<string, unknown>).seed,
      ),
    ).toEqual([77, 77]);
  });

  it("repairs caller-validated output with exact feedback at one seed", async () => {
    const requestBodies = stubResponses([
      JSON.stringify({
        observations: [{
          candidateId: "observation:1",
          readerText: "Not supported by source.",
        }],
      }),
      validPacket,
    ]);

    const output = await structuredChat(
      ollamaConfig,
      packetSchema,
      [{ role: "user", content: "Extract this." }],
      {
        think: false,
        numPredict: 128,
        maxRepairs: 1,
        maxRetries: 0,
        seed: 77,
        validateOutput: (candidate) => {
          if (candidate.observations[0]?.readerText.startsWith("Not")) {
            throw new Error("SOURCE_EVIDENCE_NOT_EXACT");
          }
        },
        repairFeedback: (error) =>
          error instanceof Error &&
          error.message === "SOURCE_EVIDENCE_NOT_EXACT"
            ? "Repair validation code SOURCE_EVIDENCE_NOT_EXACT."
            : null,
      },
    );

    expect(output.observations[0]?.readerText).toBe("A supported fact.");
    expect(requestBodies).toHaveLength(2);
    expect(
      requestBodies.map(
        (body) => (body.options as Record<string, unknown>).seed,
      ),
    ).toEqual([77, 77]);
    const repairMessages = requestBodies[1]!.messages as Array<{
      role: string;
      content: string;
    }>;
    expect(repairMessages.slice(-2)).toMatchObject([
      { role: "assistant" },
      {
        role: "user",
        content: "Repair validation code SOURCE_EVIDENCE_NOT_EXACT.",
      },
    ]);
  });

  it("does not emit unused repair feedback after the final candidate", async () => {
    const repairFeedback = vi.fn(() => "Repair the rejected candidate.");
    stubResponses([
      JSON.stringify({
        observations: [{
          candidateId: "observation:1",
          readerText: "Still invalid.",
        }],
      }),
    ]);

    await expect(
      structuredChat(
        ollamaConfig,
        packetSchema,
        [{ role: "user", content: "Extract this." }],
        {
          think: false,
          maxRepairs: 1,
          maxRetries: 0,
          validateOutput: () => {
            throw new Error("SOURCE_EVIDENCE_NOT_EXACT");
          },
          repairFeedback,
        },
      ),
    ).rejects.toThrow("SOURCE_EVIDENCE_NOT_EXACT");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(repairFeedback).toHaveBeenCalledTimes(1);
  });

  it("fails a validation error immediately when repair feedback declines", async () => {
    stubResponses([validPacket]);

    await expect(
      structuredChat(
        ollamaConfig,
        packetSchema,
        [{ role: "user", content: "Extract this." }],
        {
          think: false,
          maxRepairs: 1,
          maxRetries: 0,
          validateOutput: () => {
            throw new Error("INGEST_EVIDENCE_SPAN_INVALID");
          },
          repairFeedback: () => null,
        },
      ),
    ).rejects.toThrow("INGEST_EVIDENCE_SPAN_INVALID");
    // A declined non-schema failure must not burn a repair generation.
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the legacy request bytes and repair prompt when options are absent", async () => {
    const requestBodies = stubResponses(["not json", validPacket]);
    const stdout = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);

    await expect(
      structuredChat(
        ollamaConfig,
        packetSchema,
        [{ role: "user", content: "Extract this." }],
        { think: false, numPredict: 128, maxRepairs: 1, maxRetries: 0 },
      ),
    ).resolves.toBeDefined();

    // The transport payload is byte-identical to the pre-options contract:
    // same option keys, hardcoded first-retry seed, default repair prompt.
    expect(requestBodies[0]!.options).toEqual({
      temperature: 0,
      seed: 42,
      num_predict: 128,
    });
    const repairMessages = requestBodies[1]!.messages as Array<{
      role: string;
      content: string;
    }>;
    expect(repairMessages.at(-1)).toEqual({
      role: "user",
      content:
        "Repair the preceding answer. Return only one JSON object that exactly satisfies the supplied response schema. Do not add prose or fences.",
    });
    // Without INGEST_DEBUG, invalid output leaves no diagnostic line behind.
    expect(
      stdout.mock.calls.filter(([record]) =>
        String(record).includes("structured_chat_invalid_output"),
      ),
    ).toEqual([]);
  });

  it("captures each invalid raw response without changing repair control flow", async () => {
    stubResponses([
      JSON.stringify({
        observations: [{
          candidateId: "observation:1",
          readerText: "Not supported by source.",
        }],
      }),
      validPacket,
    ]);
    const events: unknown[] = [];

    await expect(
      structuredChat(
        ollamaConfig,
        packetSchema,
        [{ role: "user", content: "Extract this." }],
        {
          operation: "selector_test",
          seed: 142,
          maxRepairs: 1,
          maxRetries: 0,
          validateOutput: (candidate) => {
            if (candidate.observations[0]?.readerText.startsWith("Not")) {
              throw new Error("SOURCE_EVIDENCE_NOT_EXACT");
            }
          },
          repairFeedback: () => "Repair validation code SOURCE_EVIDENCE_NOT_EXACT.",
          onInvalidOutput: (event) => events.push(event),
        },
      ),
    ).resolves.toBeDefined();
    expect(events).toMatchObject([
      {
        operation: "selector_test",
        seed: 142,
        repairAttempt: 0,
        content: JSON.stringify({
          observations: [{
            candidateId: "observation:1",
            readerText: "Not supported by source.",
          }],
        }),
      },
    ]);
  });

  it("swallows observer failures and preserves the generated error", async () => {
    stubResponses(["not json"]);

    await expect(
      structuredChat(
        ollamaConfig,
        packetSchema,
        [{ role: "user", content: "Extract this." }],
        {
          maxRepairs: 0,
          maxRetries: 0,
          onInvalidOutput: () => {
            throw new Error("OBSERVER_FAILED");
          },
        },
      ),
    ).rejects.toThrow("OLLAMA_STRUCTURED_SCHEMA_INVALID");
  });
});

describe("structured invalid-output debug capture", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("writes a bounded raw-output line per invalid response in debug mode", async () => {
    vi.stubEnv("INGEST_DEBUG", "1");
    const oversized = `{"selected":"${"x".repeat(700)}"}`;
    stubResponses(["not json", oversized, validPacket]);
    const stdout = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);

    await expect(
      structuredChat(
        ollamaConfig,
        packetSchema,
        [{ role: "user", content: "Extract this." }],
        {
          operation: "selector_test",
          maxRepairs: 2,
          maxRetries: 0,
        },
      ),
    ).resolves.toBeDefined();
    const lines = stdout.mock.calls
      .map(([record]) => String(record))
      .filter((record) => record.includes("structured_chat_invalid_output"))
      .map((record) => JSON.parse(record) as Record<string, unknown>);
    expect(lines).toEqual([
      {
        stage: "structured_chat_invalid_output",
        operation: "selector_test",
        failureCode: "OLLAMA_STRUCTURED_SCHEMA_INVALID",
        contentHead: "not json",
      },
      {
        stage: "structured_chat_invalid_output",
        operation: "selector_test",
        failureCode: "OLLAMA_STRUCTURED_SCHEMA_INVALID",
        contentHead: oversized.slice(0, 600),
      },
    ]);
  });

  it("preserves the caller observer and repair flow when stdout diagnostics fail", async () => {
    vi.stubEnv("INGEST_DEBUG", "1");
    stubResponses(["not json", validPacket]);
    vi.spyOn(process.stdout, "write").mockImplementation(() => {
      throw new Error("STDOUT_FAILED");
    });
    const events: unknown[] = [];

    await expect(
      structuredChat(
        ollamaConfig,
        packetSchema,
        [{ role: "user", content: "Extract this." }],
        {
          operation: "selector_test",
          seed: 142,
          maxRepairs: 1,
          maxRetries: 0,
          onInvalidOutput: (event) => events.push(event),
        },
      ),
    ).resolves.toBeDefined();
    expect(events).toMatchObject([
      {
        operation: "selector_test",
        seed: 142,
        repairAttempt: 0,
        content: "not json",
      },
    ]);
  });
});
