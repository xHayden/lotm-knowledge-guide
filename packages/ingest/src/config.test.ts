import { describe, expect, it } from "vitest";
import { parseIngestionConfig } from "./config";

const requiredEnvironment = {
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
};

describe("ingestion chat provider configuration", () => {
  it("keeps local Ollama as the keyless default", () => {
    const config = parseIngestionConfig(requiredEnvironment);

    expect(config.LLM_CHAT_PROVIDER).toBeUndefined();
    expect(config.AI_GATEWAY_API_KEY).toBeUndefined();
    expect(config.OLLAMA_EXTRACTION_MODEL).toBeTruthy();
  });

  it("requires a nonempty Gateway key when Gateway is selected", () => {
    expect(() =>
      parseIngestionConfig({
        ...requiredEnvironment,
        LLM_CHAT_PROVIDER: "vercel-ai-gateway",
      }),
    ).toThrow(/AI_GATEWAY_API_KEY is required/u);

    expect(() =>
      parseIngestionConfig({
        ...requiredEnvironment,
        LLM_CHAT_PROVIDER: "vercel-ai-gateway",
        AI_GATEWAY_API_KEY: "   ",
      }),
    ).toThrow();
  });

  it("accepts an explicit Gateway model and reasoning effort", () => {
    const config = parseIngestionConfig({
      ...requiredEnvironment,
      LLM_CHAT_PROVIDER: "vercel-ai-gateway",
      AI_GATEWAY_API_KEY: "test-gateway-key",
      AI_GATEWAY_MODEL: "openai/gpt-5.6-luna",
      AI_GATEWAY_REASONING_EFFORT: "max",
    });

    expect(config).toMatchObject({
      LLM_CHAT_PROVIDER: "vercel-ai-gateway",
      AI_GATEWAY_API_KEY: "test-gateway-key",
      AI_GATEWAY_MODEL: "openai/gpt-5.6-luna",
      AI_GATEWAY_REASONING_EFFORT: "max",
    });
  });
});
