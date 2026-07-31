import {
  artifactDependencies,
  assetAnnotations,
  assetPlacements,
  assets,
  claimAdjudications,
  type Database,
} from "@lotm/db";
import { and, asc, eq, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { sha256 } from "../lib/hash";
import {
  validatedReplacementPublication,
} from "./publication";

/**
 * Images are source projections, not semantic summaries. Their placement in a
 * canonical chapter is sufficient to publish them at that chapter boundary.
 */
export const chapterImageProjection = "chapter-placement-v1";

export function chapterImageInputHash(input: {
  assetHash: string;
  placementId: string;
  domOrder: number;
  sourceLocator: unknown;
  chapter: number;
}) {
  return sha256(
    JSON.stringify({
      projection: chapterImageProjection,
      assetHash: input.assetHash,
      placementId: input.placementId,
      domOrder: input.domOrder,
      sourceLocator: input.sourceLocator,
      chapter: input.chapter,
    }),
  );
}

export async function publishChapterImages(input: {
  db: Database;
  bookId: string;
  documentId: string;
  chapter: number;
  runId: string;
}) {
  const placements = await input.db
    .select({
      placementId: assetPlacements.id,
      assetId: assetPlacements.assetId,
      domOrder: assetPlacements.domOrder,
      sourceLocator: assetPlacements.sourceLocator,
      contentHash: assets.contentHash,
      storageObjectPath: assets.storageObjectPath,
    })
    .from(assetPlacements)
    .innerJoin(assets, eq(assets.id, assetPlacements.assetId))
    .where(
      and(
        eq(assetPlacements.documentId, input.documentId),
        eq(assets.bookId, input.bookId),
      ),
    )
    .orderBy(asc(assetPlacements.domOrder));
  if (placements.length === 0) {
    return { annotations: [], dependencies: [], adjudications: [] };
  }

  const existingAnnotations = await input.db
    .select({
      id: assetAnnotations.id,
      placementId: assetAnnotations.assetPlacementId,
      inputHash: assetAnnotations.inputHash,
    })
    .from(assetAnnotations)
    .where(
      and(
        eq(assetAnnotations.bookId, input.bookId),
        eq(assetAnnotations.visibilityState, "published"),
        inArray(
          assetAnnotations.assetPlacementId,
          placements.map((placement) => placement.placementId),
        ),
      ),
    );
  const annotations: Array<typeof assetAnnotations.$inferInsert> = [];
  const dependencies: Array<typeof artifactDependencies.$inferInsert> = [];
  const adjudications: Array<typeof claimAdjudications.$inferInsert> = [];

  for (const placement of placements) {
    if (!placement.storageObjectPath) {
      throw new Error("INGEST_IMAGE_STORAGE_PATH_MISSING");
    }
    const inputHash = chapterImageInputHash({
      assetHash: placement.contentHash,
      placementId: placement.placementId,
      domOrder: placement.domOrder,
      sourceLocator: placement.sourceLocator,
      chapter: input.chapter,
    });
    const previousAnnotations = existingAnnotations.filter(
      (annotation) => annotation.placementId === placement.placementId,
    );
    if (
      previousAnnotations.some(
        (annotation) => annotation.inputHash === inputHash,
      )
    ) {
      continue;
    }

    const annotationId = randomUUID();
    annotations.push({
      id: annotationId,
      bookId: input.bookId,
      assetId: placement.assetId,
      assetPlacementId: placement.placementId,
      sourceDocumentId: input.documentId,
      originChapter: input.chapter,
      visibleFromChapter: input.chapter,
      visibilityState: "published",
      literalDescription: null,
      // The current database guard requires non-empty reader context. This is
      // deliberately only the source chapter, never generated narrative.
      contextCaption: `Chapter ${input.chapter}`,
      inputHash,
      sourceCredit: "Source EPUB",
      modelVersionId: null,
      extractionRunId: input.runId,
    });
    dependencies.push({
      bookId: input.bookId,
      derivedKind: "image_annotation",
      derivedId: annotationId,
      inputKind: "asset_placement",
      inputId: placement.placementId,
      inputVisibleFromChapter: input.chapter,
      inputHash,
    });
    adjudications.push(
      ...validatedReplacementPublication({
        bookId: input.bookId,
        claimKind: "image_annotation",
        claimId: annotationId,
        previousClaimIds: previousAnnotations.map(
          (previous) => previous.id,
        ),
        publishReasonCode: "SOURCE_CHAPTER_PLACEMENT",
        supersedeReasonCode: "IMAGE_PLACEMENT_PROJECTION_SUPERSEDED",
        ingestionRunId: input.runId,
      }),
    );
  }

  return { annotations, dependencies, adjudications };
}
