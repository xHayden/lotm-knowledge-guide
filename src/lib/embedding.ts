import { formatReaderEmbeddingQuery } from "@lotm/db";
import { embedText } from "@lotm/llm";
import runtimeDefaults from "../../config/runtime-defaults.json";

export { formatReaderEmbeddingQuery } from "@lotm/db";

export async function embedSearchQuery(query: string) {
  const dimensions = Number.parseInt(
    import.meta.env.OLLAMA_EMBEDDING_DIMENSIONS ??
      String(runtimeDefaults.embeddingDimensions),
    10,
  );
  return embedText(
    {
      OLLAMA_BASE_URL:
        import.meta.env.OLLAMA_BASE_URL ?? runtimeDefaults.ollamaBaseUrl,
      OLLAMA_EMBEDDING_MODEL:
        import.meta.env.OLLAMA_EMBEDDING_MODEL ??
        runtimeDefaults.embeddingModel,
      OLLAMA_EMBEDDING_DIMENSIONS: dimensions,
    },
    formatReaderEmbeddingQuery(query),
    { operation: "reader_search_embedding" },
  ).catch(() => null);
}
