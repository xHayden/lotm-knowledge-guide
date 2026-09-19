import { defaultAIGatewayModel } from "@lotm/llm";
import runtimeDefaults from "../../config/runtime-defaults.json";

// Astro provides import.meta.env; the backfill scripts run under plain tsx
// where it is undefined, so they fall through to process.env (populated from
// .env.local by the script preamble). One config assembly, both runtimes.
const env: Record<string, string | undefined> =
  (import.meta as { env?: Record<string, string | undefined> }).env ??
  process.env;

/**
 * The one model configuration for reader-facing generation.
 *
 * Three features share it — the ask agent, chapter recaps, and entity
 * digests — and they are the only places a reader-facing request may reach a
 * language model. All three pin the Vercel AI Gateway regardless of
 * LLM_CHAT_PROVIDER: a person is waiting on the response, and the local
 * extraction model that serves ingestion is far too slow for that.
 *
 * The OLLAMA_* fields are still required by the transport's config shape (and
 * serve embeddings); env first, shared runtime defaults after, exactly as
 * src/lib/embedding.ts does.
 */
export function gatewayModelConfig() {
  return {
    LLM_CHAT_PROVIDER: "vercel-ai-gateway" as const,
    AI_GATEWAY_API_KEY: env.AI_GATEWAY_API_KEY,
    AI_GATEWAY_MODEL:
      env.AI_GATEWAY_MODEL ?? defaultAIGatewayModel,
    AI_GATEWAY_REASONING_EFFORT: "low" as const,
    OLLAMA_BASE_URL:
      env.OLLAMA_BASE_URL ?? runtimeDefaults.ollamaBaseUrl,
    OLLAMA_EXTRACTION_MODEL:
      env.OLLAMA_EXTRACTION_MODEL ??
      runtimeDefaults.extractionModel,
    OLLAMA_VISION_MODEL:
      env.OLLAMA_VISION_MODEL ?? runtimeDefaults.visionModel,
    OLLAMA_EMBEDDING_MODEL:
      env.OLLAMA_EMBEDDING_MODEL ?? runtimeDefaults.embeddingModel,
    OLLAMA_EMBEDDING_DIMENSIONS: Number.parseInt(
      env.OLLAMA_EMBEDDING_DIMENSIONS ??
        String(runtimeDefaults.embeddingDimensions),
      10,
    ),
  };
}

export function gatewayIsConfigured() {
  return Boolean(env.AI_GATEWAY_API_KEY?.trim());
}
