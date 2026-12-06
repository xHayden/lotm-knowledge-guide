import { describe, expect, it } from "vitest";
import {
  classifyModelFailure,
  isModelTransportFailure,
  retryTransientModelOperation,
  transportRetryBackoffMs,
} from "./index";

describe("classifyModelFailure", () => {
  it.each([
    ["OLLAMA_STRUCTURED_TIMEOUT", "timeout"],
    ["AI_GATEWAY_STRUCTURED_TIMEOUT", "timeout"],
    ["OLLAMA_STRUCTURED_NETWORK_FAILURE", "network"],
    ["OLLAMA_EMBEDDING_REQUEST_FAILED", "network"],
    ["OLLAMA_STRUCTURED_OUTPUT_BUDGET_EXHAUSTED", "budget"],
    ["OLLAMA_AGENT_TURN_BUDGET_EXHAUSTED", "budget"],
    ["OLLAMA_STRUCTURED_RESPONSE_EMPTY", "empty"],
    ["OLLAMA_STRUCTURED_SCHEMA_INVALID:ENTITIES.1.KIND", "schema"],
    ["OLLAMA_TOOL_ARGUMENTS_SCHEMA_INVALID", "schema"],
    ["OLLAMA_STRUCTURED_JSON_INVALID", "schema"],
    ["OLLAMA_AGENT_REQUIRED_WORK_STALLED", "schema"],
    ["SOMETHING_UNRELATED", "other"],
  ] as const)("classifies %s as %s", (code, expected) => {
    expect(classifyModelFailure(code)).toBe(expected);
  });
});

describe("retryTransientModelOperation failover", () => {
  const countAttempts = async (code: string) => {
    let attempts = 0;
    await expect(
      retryTransientModelOperation(
        async () => {
          attempts += 1;
          throw new Error(code);
        },
        { operation: "test" },
      ),
    ).rejects.toThrow(code);
    return attempts;
  };

  it("bounds a timeout to one retry but a connection drop to the full budget", async () => {
    // Timeout: initial + 1 bounded retry.
    expect(await countAttempts("OLLAMA_STRUCTURED_TIMEOUT")).toBe(2);
    // Network drop: initial + 3 retries (unchanged).
    expect(await countAttempts("OLLAMA_STRUCTURED_NETWORK_FAILURE")).toBe(4);
  });

  it("stops immediately on payment and auth rejections but retries a 503", async () => {
    const attemptsFor = async (status: number) => {
      let attempts = 0;
      await expect(
        retryTransientModelOperation(
          async () => {
            attempts += 1;
            throw new Error("AI_GATEWAY_AGENT_REQUEST_FAILED", {
              cause: { status, statusText: "x" },
            });
          },
          { operation: "test" },
        ),
      ).rejects.toThrow("AI_GATEWAY_AGENT_REQUEST_FAILED");
      return attempts;
    };
    expect(await attemptsFor(402)).toBe(1);
    expect(await attemptsFor(401)).toBe(1);
    expect(await attemptsFor(403)).toBe(1);
    expect(await attemptsFor(503)).toBe(4);
  });

  it("spaces transport retries without changing the retry count", async () => {
    const previous = process.env.MODEL_TRANSPORT_RETRY_BACKOFF_MS;
    process.env.MODEL_TRANSPORT_RETRY_BACKOFF_MS = "40,80";
    try {
      expect(transportRetryBackoffMs(0)).toBe(40);
      expect(transportRetryBackoffMs(1)).toBe(80);
      expect(transportRetryBackoffMs(5)).toBe(80);
      const times: number[] = [];
      await expect(
        retryTransientModelOperation(
          async () => {
            times.push(Date.now());
            throw new Error("AI_GATEWAY_AGENT_NETWORK_FAILURE");
          },
          { operation: "test" },
        ),
      ).rejects.toThrow("AI_GATEWAY_AGENT_NETWORK_FAILURE");
      expect(times).toHaveLength(4);
      expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(35);
      expect(times[2]! - times[1]!).toBeGreaterThanOrEqual(75);
      // Schema-class failures are re-rolled immediately.
      const schemaTimes: number[] = [];
      await expect(
        retryTransientModelOperation(
          async () => {
            schemaTimes.push(Date.now());
            throw new Error("OLLAMA_STRUCTURED_JSON_INVALID");
          },
          { operation: "test" },
        ),
      ).rejects.toThrow("OLLAMA_STRUCTURED_JSON_INVALID");
      expect(schemaTimes[3]! - schemaTimes[0]!).toBeLessThan(35);
      // A request the server rejected (400) keeps its retries but does not
      // wait; a rate limit (429) waits like a connection drop.
      const spanFor = async (status: number) => {
        const statusTimes: number[] = [];
        await expect(
          retryTransientModelOperation(
            async () => {
              statusTimes.push(Date.now());
              throw new Error("AI_GATEWAY_AGENT_REQUEST_FAILED", {
                cause: { status, statusText: "x" },
              });
            },
            { operation: "test" },
          ),
        ).rejects.toThrow("AI_GATEWAY_AGENT_REQUEST_FAILED");
        expect(statusTimes).toHaveLength(4);
        return statusTimes[3]! - statusTimes[0]!;
      };
      expect(await spanFor(400)).toBeLessThan(35);
      expect(await spanFor(429)).toBeGreaterThanOrEqual(190);
    } finally {
      if (previous === undefined) delete process.env.MODEL_TRANSPORT_RETRY_BACKOFF_MS;
      else process.env.MODEL_TRANSPORT_RETRY_BACKOFF_MS = previous;
    }
  });

  it("lets a per-call isRetryable predicate exclude an otherwise-retryable code", async () => {
    let attempts = 0;
    await expect(
      retryTransientModelOperation(
        async () => {
          attempts += 1;
          throw new Error("OLLAMA_AGENT_REQUIRED_WORK_STALLED");
        },
        {
          operation: "test",
          // Non-convergence: identity review degrades to the draft instead of
          // re-rolling, so this code must fall through on the first attempt even
          // though the global classifier treats it as retryable.
          isRetryable: (error) =>
            error instanceof Error &&
            error.message !== "OLLAMA_AGENT_REQUIRED_WORK_STALLED",
        },
      ),
    ).rejects.toThrow("OLLAMA_AGENT_REQUIRED_WORK_STALLED");
    expect(attempts).toBe(1);
  });
});

describe("isModelTransportFailure", () => {
  const wrap = (code: string, cause?: unknown) => new Error(`INGEST_CHAPTER_FAILED:${code}`, { cause: new Error(code, { cause }) });
  it.each([
    ["a timeout", wrap("OLLAMA_STRUCTURED_TIMEOUT"), true],
    ["a dropped connection", wrap("OLLAMA_NETWORK_FAILURE"), true],
    ["a server error", wrap("OLLAMA_STRUCTURED_REQUEST_FAILED", { status: 503 }), true],
    ["a rejected request", wrap("OLLAMA_STRUCTURED_REQUEST_FAILED", { status: 400 }), false],
    ["exhausted schema repairs", wrap("OLLAMA_STRUCTURED_SCHEMA_INVALID:ROOT:INVALID_TYPE"), false],
    ["an exhausted output budget", wrap("OLLAMA_STRUCTURED_OUTPUT_BUDGET_EXHAUSTED"), false],
    ["a publication invariant", new Error("INGEST_CHAPTER_FAILED:PUBLICATION_INVARIANT"), false],
    ["a timeout wrapping a deeper schema failure", new Error("OLLAMA_STRUCTURED_TIMEOUT", {
      cause: new Error("OLLAMA_STRUCTURED_SCHEMA_INVALID:ROOT:INVALID_TYPE"),
    }), false],
    ["a schema code wrapping a deeper timeout", new Error("OLLAMA_STRUCTURED_SCHEMA_INVALID:ROOT", {
      cause: new Error("OLLAMA_STRUCTURED_TIMEOUT"),
    }), true],
    ["a non-error", "OLLAMA_STRUCTURED_TIMEOUT", false],
  ])("%s", (_label, error, expected) => {
    expect(isModelTransportFailure(error)).toBe(expected);
  });
});
