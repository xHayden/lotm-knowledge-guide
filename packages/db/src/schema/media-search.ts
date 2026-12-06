import { sql } from "drizzle-orm";
import {
  check,
  customType,
  index,
  integer,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import { assetVisibilityState, publicationState } from "./enums";
import {
  readerEmbeddingDimensions,
  type ClaimKind,
  type SearchDocumentKind,
} from "../domain";
import {
  entities,
  ingestionRuns,
  modelVersions,
} from "./knowledge";
import { knowledgeSchema } from "./namespaces";
import {
  assetPlacements,
  assets,
  books,
  documents,
} from "./source";

const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

export const assetAnnotations = knowledgeSchema.table(
  "asset_annotations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    assetPlacementId: uuid("asset_placement_id").references(
      () => assetPlacements.id,
      { onDelete: "cascade" },
    ),
    sourceDocumentId: uuid("source_document_id").references(() => documents.id),
    originChapter: integer("origin_chapter"),
    visibleFromChapter: integer("visible_from_chapter"),
    visibilityState: assetVisibilityState("visibility_state")
      .default("quarantined")
      .notNull(),
    literalDescription: text("literal_description"),
    contextCaption: text("context_caption"),
    inputHash: text("input_hash").default("legacy").notNull(),
    sourceCredit: text("source_credit"),
    modelVersionId: uuid("model_version_id").references(() => modelVersions.id),
    extractionRunId: uuid("extraction_run_id").references(
      () => ingestionRuns.id,
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("asset_annotations_book_visibility_idx").on(
      table.bookId,
      table.visibleFromChapter,
      table.visibilityState,
    ),
    uniqueIndex("asset_annotations_placement_input_idx")
      .on(table.assetPlacementId, table.inputHash)
      .where(sql`${table.assetPlacementId} is not null`),
    check(
      "asset_annotations_input_hash_nonempty",
      sql`length(trim(${table.inputHash})) > 0`,
    ),
    check(
      "asset_annotations_publish_requires_origin",
      sql`
        ${table.visibilityState} in ('quarantined', 'rejected')
        or (
          ${table.originChapter} is not null
          and ${table.visibleFromChapter} is not null
          and ${table.visibleFromChapter} >= ${table.originChapter}
          and length(trim(coalesce(${table.contextCaption}, ''))) > 0
        )
      `,
    ),
  ],
);

export const assetEntities = knowledgeSchema.table(
  "asset_entities",
  {
    annotationId: uuid("annotation_id")
      .notNull()
      .references(() => assetAnnotations.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    sourceDocumentId: uuid("source_document_id")
      .notNull()
      .references(() => documents.id),
    originChapter: integer("origin_chapter").notNull(),
    visibleFromChapter: integer("visible_from_chapter").notNull(),
    publicationState: publicationState("publication_state")
      .default("candidate")
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("asset_entities_identity_idx").on(
      table.annotationId,
      table.entityId,
      table.visibleFromChapter,
    ),
    check(
      "asset_entities_visibility_not_before_origin",
      sql`${table.visibleFromChapter} >= ${table.originChapter}`,
    ),
    check("asset_entities_origin_positive", sql`${table.originChapter} > 0`),
  ],
);

export const searchDocuments = knowledgeSchema.table(
  "search_documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id").references(() => entities.id, {
      onDelete: "cascade",
    }),
    assetAnnotationId: uuid("asset_annotation_id").references(
      () => assetAnnotations.id,
      { onDelete: "cascade" },
    ),
    sourceDocumentId: uuid("source_document_id")
      .notNull()
      .references(() => documents.id),
    originChapter: integer("origin_chapter").notNull(),
    visibleFromChapter: integer("visible_from_chapter").notNull(),
    documentKind: text("document_kind").$type<SearchDocumentKind>().notNull(),
    sourceClaimKind: text("source_claim_kind").$type<ClaimKind>(),
    sourceClaimId: uuid("source_claim_id"),
    title: text("title").notNull(),
    body: text("body").default("").notNull(),
    contentHash: text("content_hash").notNull(),
    embeddingModelVersionId: uuid("embedding_model_version_id").references(
      () => modelVersions.id,
    ),
    embedding: vector("embedding", {
      dimensions: readerEmbeddingDimensions,
    }),
    fts: tsvector("fts").generatedAlwaysAs(
      sql`
        setweight(to_tsvector('english', coalesce(${sql.raw('"title"')}, '')), 'A')
        || setweight(to_tsvector('english', coalesce(${sql.raw('"body"')}, '')), 'B')
      `,
    ),
    publicationState: publicationState("publication_state")
      .default("candidate")
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("search_documents_identity_idx").on(
      table.documentKind,
      table.contentHash,
      table.visibleFromChapter,
    ),
    index("search_documents_fts_idx")
      .using("gin", table.fts)
      .where(sql`${table.publicationState} = 'published'`),
    // No vector index: both semantic lanes are exact scans. The former HNSW
    // index was never chosen by either query, and a plan that did use it
    // returned at most `hnsw.ef_search` (40) rows before the chapter and
    // claim filters (dropped by 20261206042142_drop_unused_embedding_hnsw).
    check(
      "search_documents_kind_known",
      sql`${table.documentKind} in ('entity_name', 'observation', 'relationship', 'structured_detail', 'snapshot', 'image_caption')`,
    ),
    check(
      "search_documents_source_claim_known",
      sql`
        (${table.documentKind} in ('entity_name', 'observation', 'relationship', 'structured_detail')
          and ${table.sourceClaimId} is not null
          and ${table.sourceClaimKind} = ${table.documentKind})
        or (${table.documentKind} in ('snapshot', 'image_caption'))
      `,
    ),
    check(
      "search_documents_visibility_not_before_origin",
      sql`${table.visibleFromChapter} >= ${table.originChapter}`,
    ),
    check("search_documents_origin_positive", sql`${table.originChapter} > 0`),
    check("search_documents_title_nonempty", sql`length(trim(${table.title})) > 0`),
  ],
);

export type AssetAnnotation = typeof assetAnnotations.$inferSelect;
export type SearchDocument = typeof searchDocuments.$inferSelect;
export type NewSearchDocument = typeof searchDocuments.$inferInsert;
