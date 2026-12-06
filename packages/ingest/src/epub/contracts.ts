import { z } from "zod";

export const sourceBlockSchema = z.object({
  id: z.string().min(1),
  order: z.number().int().nonnegative(),
  kind: z.enum([
    "heading",
    "paragraph",
    "list_item",
    "blockquote",
    "caption",
  ]),
  text: z.string().min(1),
  startCodePoint: z.number().int().nonnegative(),
  endCodePoint: z.number().int().positive(),
});

export const imagePlacementSchema = z.object({
  sourcePath: z.string().min(1),
  domOrder: z.number().int().nonnegative(),
  sourceLocator: z.record(z.string(), z.unknown()),
  nearbyText: z.string(),
});

export const parsedDocumentSchema = z.object({
  spineIndex: z.number().int().nonnegative(),
  sourcePath: z.string().min(1),
  kind: z.enum([
    "frontmatter",
    "chapter",
    "side_story",
    "backmatter",
    "unknown",
  ]),
  canonicalChapter: z.number().int().positive().nullable(),
  title: z.string(),
  normalizedText: z.string(),
  contentHash: z.string().length(64),
  blocks: z.array(sourceBlockSchema),
  // Trailing site navigation removed from `blocks` (see site-chrome.ts), with
  // the IDs, order and code points it was parsed with. Empty when
  // SOURCE_DROP_SITE_CHROME=0. Never persisted as source blocks.
  siteChromeBlocks: z.array(sourceBlockSchema),
  imagePlacements: z.array(imagePlacementSchema),
});

export const parsedAssetSchema = z.object({
  sourcePath: z.string().min(1),
  contentHash: z.string().length(64),
  mediaType: z.string().min(1),
  byteLength: z.number().int().nonnegative(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
});

export const epubInspectionSchema = z.object({
  sourceHash: z.string().length(64),
  spineDocuments: z.number().int().nonnegative(),
  canonicalChapters: z.number().int().nonnegative(),
  firstCanonicalChapter: z.number().int().positive().nullable(),
  lastCanonicalChapter: z.number().int().positive().nullable(),
  frontmatterDocuments: z.number().int().nonnegative(),
  sideStoryDocuments: z.number().int().nonnegative(),
  backmatterDocuments: z.number().int().nonnegative(),
  unknownDocuments: z.number().int().nonnegative(),
  imageAssets: z.number().int().nonnegative(),
  imagePlacements: z.number().int().nonnegative(),
  quarantinedByStructure: z.number().int().nonnegative(),
  numberingIsContiguous: z.boolean(),
  siteChromeBlocks: z.number().int().nonnegative(),
  siteChromeTexts: z.array(z.string().min(1)),
});

export type SourceBlock = z.infer<typeof sourceBlockSchema>;
export type ImagePlacement = z.infer<typeof imagePlacementSchema>;
export type ParsedDocument = z.infer<typeof parsedDocumentSchema>;
export type ParsedAsset = z.infer<typeof parsedAssetSchema>;
export type EpubInspection = z.infer<typeof epubInspectionSchema>;
