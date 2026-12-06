import {
  assetAnnotations,
  assetPlacements,
  assetSources,
  assets,
  books,
  createDatabase,
  documents,
  sourceBlocks,
} from "@lotm/db";
import { auditRecord } from "@lotm/llm/audit";
import { createClient } from "@supabase/supabase-js";
import { and, eq, ne, or } from "drizzle-orm";
import type { IngestionConfig } from "../config";
import { sha256 } from "../lib/hash";
import type { ParsedEpub } from "./parser";

interface ImportResult {
  status: "imported";
  documents: number;
  assets: number;
  placements: number;
  canonicalChapters: number;
  siteChromeBlocks: number;
}

export async function importParsedEpub(
  parsed: ParsedEpub,
  config: IngestionConfig,
): Promise<ImportResult> {
  const { db, connection } = createDatabase(config.DATABASE_URL);
  const storage = createClient(
    config.SUPABASE_URL,
    config.SUPABASE_SERVICE_ROLE_KEY,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    },
  ).storage;

  try {
    const [book] = await db
      .select({ id: books.id })
      .from(books)
      .where(eq(books.slug, config.BOOK_SLUG))
      .limit(1);
    if (!book) throw new Error("INGEST_BOOK_NOT_CONFIGURED");

    const storagePaths = new Map<string, string>();
    for (const asset of parsed.assets) {
      const extension = asset.mediaType.split("/")[1] ?? "bin";
      const objectPath = `${config.BOOK_SLUG}/${asset.contentHash}.${extension}`;
      const { error } = await storage
        .from("book-assets")
        .upload(objectPath, asset.buffer, {
          contentType: asset.mediaType,
          upsert: true,
        });
      if (error) throw new Error("INGEST_ASSET_UPLOAD_FAILED");
      storagePaths.set(asset.contentHash, objectPath);
    }

    await db.transaction(async (transaction) => {
      const documentIds = new Map<string, string>();
      for (const document of parsed.documents) {
        const [row] = await transaction
          .insert(documents)
          .values({
            bookId: book.id,
            spineIndex: document.spineIndex,
            sourcePath: document.sourcePath,
            kind: document.kind,
            canonicalChapter: document.canonicalChapter,
            title: document.title,
            normalizedText: document.normalizedText,
            contentHash: document.contentHash,
            parseState:
              document.kind === "unknown" ? "quarantined" : "parsed",
            diagnosticCode:
              document.kind === "unknown"
                ? "STRUCTURE_UNKNOWN"
                : null,
          })
          .onConflictDoUpdate({
            target: [documents.bookId, documents.sourcePath],
            set: {
              spineIndex: document.spineIndex,
              kind: document.kind,
              canonicalChapter: document.canonicalChapter,
              title: document.title,
              normalizedText: document.normalizedText,
              contentHash: document.contentHash,
              parseState:
                document.kind === "unknown" ? "quarantined" : "parsed",
              diagnosticCode:
                document.kind === "unknown"
                  ? "STRUCTURE_UNKNOWN"
                  : null,
              updatedAt: new Date(),
            },
          })
          .returning({ id: documents.id });
        if (!row) throw new Error("INGEST_DOCUMENT_UPSERT_FAILED");
        documentIds.set(document.sourcePath, row.id);

        for (const block of document.blocks) {
          await transaction
            .insert(sourceBlocks)
            .values({
              documentId: row.id,
              blockId: block.id,
              order: block.order,
              kind: block.kind,
              exactText: block.text,
              startCodePoint: block.startCodePoint,
              endCodePoint: block.endCodePoint,
              textHash: sha256(block.text),
            })
            .onConflictDoUpdate({
              target: [sourceBlocks.documentId, sourceBlocks.blockId],
              set: {
                order: block.order,
                kind: block.kind,
                exactText: block.text,
                startCodePoint: block.startCodePoint,
                endCodePoint: block.endCodePoint,
                textHash: sha256(block.text),
              },
              // Evidence makes its source block immutable. A routine resume
              // reparses the same EPUB, so do not issue an UPDATE when every
              // persisted source value is already identical. If the source
              // really changed, this condition remains true and the database
              // spoiler guard rejects the mutation as designed.
              setWhere: or(
                ne(sourceBlocks.order, block.order),
                ne(sourceBlocks.kind, block.kind),
                ne(sourceBlocks.exactText, block.text),
                ne(sourceBlocks.startCodePoint, block.startCodePoint),
                ne(sourceBlocks.endCodePoint, block.endCodePoint),
                ne(sourceBlocks.textHash, sha256(block.text)),
              ),
            });
        }
      }

      const assetIds = new Map<string, string>();
      for (const asset of parsed.assets) {
        const [row] = await transaction
          .insert(assets)
          .values({
            bookId: book.id,
            contentHash: asset.contentHash,
            mediaType: asset.mediaType,
            byteLength: asset.byteLength,
            width: asset.width,
            height: asset.height,
            storageObjectPath:
              storagePaths.get(asset.contentHash) ?? null,
          })
          .onConflictDoUpdate({
            target: [assets.bookId, assets.contentHash],
            set: {
              mediaType: asset.mediaType,
              byteLength: asset.byteLength,
              width: asset.width,
              height: asset.height,
              storageObjectPath:
                storagePaths.get(asset.contentHash) ?? null,
            },
          })
          .returning({ id: assets.id });
        if (!row) throw new Error("INGEST_ASSET_UPSERT_FAILED");
        assetIds.set(asset.sourcePath, row.id);

        await transaction
          .insert(assetSources)
          .values({
            bookId: book.id,
            assetId: row.id,
            sourcePath: asset.sourcePath,
          })
          .onConflictDoUpdate({
            target: [assetSources.bookId, assetSources.sourcePath],
            set: { assetId: row.id },
          });

        const [existingAnnotation] = await transaction
          .select({ id: assetAnnotations.id })
          .from(assetAnnotations)
          .where(
            and(
              eq(assetAnnotations.bookId, book.id),
              eq(assetAnnotations.assetId, row.id),
            ),
          )
          .limit(1);
        if (!existingAnnotation) {
          await transaction.insert(assetAnnotations).values({
            bookId: book.id,
            assetId: row.id,
            visibilityState: "quarantined",
          });
        }
      }

      for (const document of parsed.documents) {
        const documentId = documentIds.get(document.sourcePath);
        if (!documentId) throw new Error("INGEST_DOCUMENT_MAPPING_MISSING");

        for (const placement of document.imagePlacements) {
          const assetId = assetIds.get(placement.sourcePath);
          if (!assetId) continue;
          await transaction
            .insert(assetPlacements)
            .values({
              assetId,
              documentId,
              domOrder: placement.domOrder,
              sourceLocator: placement.sourceLocator,
              nearbyText: placement.nearbyText,
            })
            .onConflictDoUpdate({
              target: [
                assetPlacements.assetId,
                assetPlacements.documentId,
                assetPlacements.domOrder,
              ],
              set: {
                sourceLocator: placement.sourceLocator,
                nearbyText: placement.nearbyText,
              },
            });
        }
      }

      await transaction
        .update(books)
        .set({
          sourceHash: parsed.sourceHash,
          language: parsed.metadata.language,
          parsedThroughChapter:
            parsed.inspection.lastCanonicalChapter ?? 0,
          updatedAt: new Date(),
        })
        .where(eq(books.id, book.id));
    });

    // Dropped site chrome is not a source block, so the private decision
    // trail keeps each one with its parsed coordinates. Its text also stays
    // at those coordinates in documents.normalized_text.
    auditRecord("source_site_chrome", {
      texts: parsed.inspection.siteChromeTexts,
      blockCount: parsed.inspection.siteChromeBlocks,
      documents: parsed.documents
        .filter((document) => document.siteChromeBlocks.length > 0)
        .map((document) => ({
          sourcePath: document.sourcePath,
          canonicalChapter: document.canonicalChapter,
          contentHash: document.contentHash,
          blocks: document.siteChromeBlocks.map((block) => ({
            ...block,
            textHash: sha256(block.text),
          })),
        })),
    });

    return {
      status: "imported",
      documents: parsed.inspection.spineDocuments,
      assets: parsed.inspection.imageAssets,
      placements: parsed.inspection.imagePlacements,
      canonicalChapters: parsed.inspection.canonicalChapters,
      siteChromeBlocks: parsed.inspection.siteChromeBlocks,
    };
  } finally {
    await connection.end();
  }
}
