import { afterEach, describe, expect, it, vi } from "vitest";
import { chatModelIdentity } from "@lotm/llm";
import { readerContentModelConfig } from "./model-config";

const config = {
  OLLAMA_BASE_URL: "http://127.0.0.1:11434",
  OLLAMA_EXTRACTION_MODEL: "gemma4:31b-mlx",
  OLLAMA_VISION_MODEL: "vision",
  OLLAMA_EMBEDDING_MODEL: "embedding",
  OLLAMA_EMBEDDING_DIMENSIONS: 1024,
};
afterEach(() => vi.unstubAllEnvs());

describe("reader writer selection", () => {
  it("defaults to the configured local model without any Gateway key", () => {
    vi.stubEnv("READER_LOCAL_WRITER", undefined);
    const selected = readerContentModelConfig(config)!;
    expect(chatModelIdentity(selected)).toMatchObject({provider: "ollama", model: "gemma4:31b-mlx"});
  });

  it("keeps writers local even when another caller uses Gateway; excludes unrelated secrets", () => {
    const selected = readerContentModelConfig({
      ...config, LLM_CHAT_PROVIDER: "vercel-ai-gateway", AI_GATEWAY_API_KEY: "test-secret",
      DATABASE_URL: "private-database-url",
    } as typeof config, true)!;
    expect(selected.LLM_CHAT_PROVIDER).toBe("ollama");
    expect(selected).not.toHaveProperty("AI_GATEWAY_API_KEY");
    expect(selected).not.toHaveProperty("DATABASE_URL");
  });

  it("uses the explicit model override, including historical rollback models", () => {
    const selected = readerContentModelConfig({...config, OLLAMA_EXTRACTION_MODEL: "older-local"}, true)!;
    expect(chatModelIdentity(selected).model).toBe("older-local");
  });

  it("restores the former Gateway provider and low reasoning with the flag off", () => {
    vi.stubEnv("READER_LOCAL_WRITER", "0");
    const selected = readerContentModelConfig({
      ...config, AI_GATEWAY_API_KEY: "test-key", AI_GATEWAY_MODEL: "remote-model",
      AI_GATEWAY_REASONING_EFFORT: "high",
    })!;
    expect(chatModelIdentity(selected)).toMatchObject({
      provider: "vercel-ai-gateway", model: "remote-model", reasoningPolicy: "low",
    });
  });

  it.each([undefined, "", "   "])("disables the explicit Gateway rollback without a usable key (%s)", (key) => {
    expect(readerContentModelConfig({...config, AI_GATEWAY_API_KEY: key}, false)).toBeNull();
  });
});
