import { describe, expect, it } from "vitest";
import {
  classifyModelFailure,
  retryTransientModelOperation,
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
