import { pgSchema } from "drizzle-orm/pg-core";

export const sourceSchema = pgSchema("source");
export const knowledgeSchema = pgSchema("knowledge");
/**
 * Reader-facing projections and reader-owned state. Nothing here is a claim:
 * everything is either derived from the knowledge schema and regenerable, or
 * belongs to a person rather than to the corpus.
 */
export const readerSchema = pgSchema("reader");
