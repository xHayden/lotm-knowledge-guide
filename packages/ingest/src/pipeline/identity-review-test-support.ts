import type { IngestionConfig } from "../config";

export const identityReviewTestConfig: IngestionConfig = {
  BOOK_SLUG: "identity-review-test",
  BOOK_SOURCE: "identity-review-test.epub",
  INGEST_TARGET_CHAPTER: 1,
  DATABASE_URL: "postgresql://test:test@localhost:5432/test",
  SUPABASE_URL: "http://localhost:54321",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
  OLLAMA_BASE_URL: "http://ollama.invalid",
  OLLAMA_EXTRACTION_MODEL: "gemma4-test",
  OLLAMA_VISION_MODEL: "vision-test",
  OLLAMA_EMBEDDING_MODEL: "embedding-test",
  OLLAMA_EMBEDDING_DIMENSIONS: 1024,
};
