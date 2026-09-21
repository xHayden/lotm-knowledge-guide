import type { OllamaRuntimeConfig } from "@lotm/llm";

/** One writer selection for boundary, lazy, ask-tool, and backfill producers. */
export function readerContentModelConfig(
  config: OllamaRuntimeConfig,
  localWriter = process.env.READER_LOCAL_WRITER !== "0",
): OllamaRuntimeConfig | null {
  const local = {
    OLLAMA_BASE_URL: config.OLLAMA_BASE_URL,
    OLLAMA_EXTRACTION_MODEL: config.OLLAMA_EXTRACTION_MODEL,
    OLLAMA_VISION_MODEL: config.OLLAMA_VISION_MODEL,
    OLLAMA_EMBEDDING_MODEL: config.OLLAMA_EMBEDDING_MODEL,
    OLLAMA_EMBEDDING_DIMENSIONS: config.OLLAMA_EMBEDDING_DIMENSIONS,
  };
  if (localWriter) return { ...local, LLM_CHAT_PROVIDER: "ollama" };
  // Explicit rollback restores the former Gateway writer and its key gate.
  // Local failures never fall back to a paid provider.
  if (!config.AI_GATEWAY_API_KEY?.trim()) return null;
  return {
    ...local,
    LLM_CHAT_PROVIDER: "vercel-ai-gateway",
    AI_GATEWAY_API_KEY: config.AI_GATEWAY_API_KEY,
    AI_GATEWAY_MODEL: config.AI_GATEWAY_MODEL,
    AI_GATEWAY_REASONING_EFFORT: "low",
  };
}
