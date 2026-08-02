import { describe, expect, it } from "vitest";
import { classifyModelFailure } from "./index";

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
