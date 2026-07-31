import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { documentKind, parseState, sourceBlockKind } from "./enums";
import { sourceSchema } from "./namespaces";

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
};

export const books = sourceSchema.table(
  "books",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    author: text("author"),
    language: text("language").default("en").notNull(),
    edition: text("edition"),
    sourceHash: text("source_hash"),
    expectedChapters: integer("expected_chapters"),
    parsedThroughChapter: integer("parsed_through_chapter").default(0).notNull(),
    publishedThroughChapter: integer("published_through_chapter")
      .default(0)
      .notNull(),
    readerThroughChapter: integer("reader_through_chapter")
      .default(0)
      .notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("books_slug_idx").on(table.slug),
    check(
      "books_expected_chapters_positive",
      sql`${table.expectedChapters} is null or ${table.expectedChapters} > 0`,
    ),
    check(
      "books_parsed_through_nonnegative",
      sql`${table.parsedThroughChapter} >= 0`,
    ),
    check(
      "books_published_through_nonnegative",
      sql`${table.publishedThroughChapter} >= 0`,
    ),
    check(
      "books_reader_through_nonnegative",
      sql`${table.readerThroughChapter} >= 0`,
    ),
    check(
      "books_publication_not_ahead_of_parse",
      sql`${table.publishedThroughChapter} <= ${table.parsedThroughChapter}`,
    ),
    check(
      "books_reader_not_ahead_of_publication",
      sql`${table.readerThroughChapter} <= ${table.publishedThroughChapter}`,
    ),
  ],
);

export const documents = sourceSchema.table(
  "documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    spineIndex: integer("spine_index").notNull(),
    sourcePath: text("source_path").notNull(),
    kind: documentKind("kind").default("unknown").notNull(),
    canonicalChapter: integer("canonical_chapter"),
    title: text("title"),
    normalizedText: text("normalized_text"),
    contentHash: text("content_hash").notNull(),
    parseState: parseState("parse_state").default("pending").notNull(),
    diagnosticCode: text("diagnostic_code"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("documents_book_spine_idx").on(
      table.bookId,
      table.spineIndex,
    ),
    uniqueIndex("documents_book_path_idx").on(table.bookId, table.sourcePath),
    uniqueIndex("documents_canonical_chapter_idx")
      .on(table.bookId, table.canonicalChapter)
      .where(
        sql`${table.canonicalChapter} is not null and ${table.kind} = 'chapter'`,
      ),
    check("documents_spine_nonnegative", sql`${table.spineIndex} >= 0`),
    check(
      "documents_chapter_positive",
      sql`${table.canonicalChapter} is null or ${table.canonicalChapter} > 0`,
    ),
    index("documents_parse_state_idx").on(table.bookId, table.parseState),
  ],
);

export const sourceBlocks = sourceSchema.table(
  "source_blocks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    blockId: text("block_id").notNull(),
    order: integer("block_order").notNull(),
    kind: sourceBlockKind("kind").notNull(),
    exactText: text("exact_text").notNull(),
    startCodePoint: integer("start_code_point").notNull(),
    endCodePoint: integer("end_code_point").notNull(),
    textHash: text("text_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("source_blocks_document_block_idx").on(
      table.documentId,
      table.blockId,
    ),
    uniqueIndex("source_blocks_document_order_idx").on(
      table.documentId,
      table.order,
    ),
    check("source_blocks_order_nonnegative", sql`${table.order} >= 0`),
    check(
      "source_blocks_offsets_valid",
      sql`${table.startCodePoint} >= 0 and ${table.endCodePoint} > ${table.startCodePoint}`,
    ),
    check(
      "source_blocks_text_nonempty",
      sql`length(${table.exactText}) > 0`,
    ),
  ],
);

export const assets = sourceSchema.table(
  "assets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    contentHash: text("content_hash").notNull(),
    mediaType: text("media_type").notNull(),
    byteLength: bigint("byte_length", { mode: "number" }).notNull(),
    width: integer("width"),
    height: integer("height"),
    storageObjectPath: text("storage_object_path"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("assets_book_hash_idx").on(table.bookId, table.contentHash),
    check("assets_byte_length_nonnegative", sql`${table.byteLength} >= 0`),
    check("assets_width_positive", sql`${table.width} is null or ${table.width} > 0`),
    check(
      "assets_height_positive",
      sql`${table.height} is null or ${table.height} > 0`,
    ),
  ],
);

export const assetSources = sourceSchema.table(
  "asset_sources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    sourcePath: text("source_path").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("asset_sources_book_path_idx").on(
      table.bookId,
      table.sourcePath,
    ),
    index("asset_sources_asset_idx").on(table.assetId),
  ],
);

export const assetPlacements = sourceSchema.table(
  "asset_placements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    domOrder: integer("dom_order").notNull(),
    sourceLocator: jsonb("source_locator")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    nearbyText: text("nearby_text"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("asset_placements_unique_idx").on(
      table.assetId,
      table.documentId,
      table.domOrder,
    ),
    check("asset_placements_order_nonnegative", sql`${table.domOrder} >= 0`),
  ],
);

export type Book = typeof books.$inferSelect;
export type NewBook = typeof books.$inferInsert;
export type SourceDocument = typeof documents.$inferSelect;
export type NewSourceDocument = typeof documents.$inferInsert;
export type SourceBlock = typeof sourceBlocks.$inferSelect;
export type NewSourceBlock = typeof sourceBlocks.$inferInsert;
export type SourceAsset = typeof assets.$inferSelect;
export type NewSourceAsset = typeof assets.$inferInsert;
export type SourceAssetPath = typeof assetSources.$inferSelect;
