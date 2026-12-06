import { readFile } from "node:fs/promises";
import path from "node:path";
import { load, type CheerioAPI } from "cheerio";
import sharp from "sharp";
import * as unzipper from "unzipper";
import {
  epubInspectionSchema,
  parsedAssetSchema,
  parsedDocumentSchema,
  type EpubInspection,
  type ImagePlacement,
  type ParsedAsset,
  type ParsedDocument,
  type SourceBlock,
} from "./contracts";
import { sha256 } from "../lib/hash";
import { selectSiteChrome } from "./site-chrome";

interface BufferedAsset extends ParsedAsset {
  buffer: Buffer;
}

export interface ParsedEpub {
  sourceHash: string;
  metadata: {
    title: string;
    creator: string;
    language: string;
  };
  documents: ParsedDocument[];
  assets: BufferedAsset[];
  inspection: EpubInspection;
}

export interface ParseEpubOptions {
  /** Drop trailing site navigation blocks (site-chrome.ts). */
  dropSiteChrome: boolean;
}

/** `SOURCE_DROP_SITE_CHROME` is on by default; "0" keeps every parsed block. */
export function parseEpubOptions(config: {
  SOURCE_DROP_SITE_CHROME?: "0" | "1";
}): ParseEpubOptions {
  return { dropSiteChrome: config.SOURCE_DROP_SITE_CHROME !== "0" };
}

function normalizeText(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function resolveArchivePath(fromPath: string, reference: string) {
  const withoutFragment = reference.split("#", 1)[0] ?? reference;
  return path.posix.normalize(
    path.posix.join(path.posix.dirname(fromPath), decodeURI(withoutFragment)),
  );
}

function textByLocalName($: CheerioAPI, localName: string) {
  const element = $("metadata")
    .find("*")
    .filter((_, node) => {
      const tagName = "tagName" in node ? node.tagName : "";
      return tagName === localName || tagName.endsWith(`:${localName}`);
    })
    .first();
  return normalizeText(element.text());
}

function classifyDocument(
  $: CheerioAPI,
  title: string,
): {
  kind: ParsedDocument["kind"];
  canonicalChapter: number | null;
} {
  const chapterMatch = title.match(/^Chapter\s+(\d+)\s*:/i);
  if (chapterMatch) {
    return {
      kind: "chapter",
      canonicalChapter: Number.parseInt(chapterMatch[1], 10),
    };
  }

  const bodyType = $("body").attr("epub:type") ?? "";
  if (bodyType.includes("frontmatter")) {
    return { kind: "frontmatter", canonicalChapter: null };
  }
  if (bodyType.includes("backmatter")) {
    return { kind: "backmatter", canonicalChapter: null };
  }
  if (bodyType.includes("bodymatter")) {
    return { kind: "side_story", canonicalChapter: null };
  }
  return { kind: "unknown", canonicalChapter: null };
}

function extractBlocks($: CheerioAPI): SourceBlock[] {
  const pendingBlocks: Array<
    Omit<SourceBlock, "startCodePoint" | "endCodePoint">
  > = [];
  const selector = "h1,h2,h3,h4,h5,h6,p,li,blockquote,figcaption";

  $("body")
    .find(selector)
    .each((_, node) => {
      const element = $(node);
      if (
        element.children("p,li,blockquote,figcaption").length > 0 ||
        element.closest("[hidden]").length > 0
      ) {
        return;
      }

      const text = normalizeText(element.text());
      if (!text) return;

      const tagName = node.tagName.toLowerCase();
      const kind: SourceBlock["kind"] =
        tagName.startsWith("h")
          ? "heading"
          : tagName === "li"
            ? "list_item"
            : tagName === "blockquote"
              ? "blockquote"
              : tagName === "figcaption"
                ? "caption"
                : "paragraph";
      const order = pendingBlocks.length;
      pendingBlocks.push({
        id: `b${order}`,
        order,
        kind,
        text,
      });
    });

  let codePointOffset = 0;
  return pendingBlocks.map((block, index) => {
    const startCodePoint = codePointOffset;
    const endCodePoint = startCodePoint + [...block.text].length;
    codePointOffset = endCodePoint + (index < pendingBlocks.length - 1 ? 2 : 0);
    return {
      ...block,
      startCodePoint,
      endCodePoint,
    };
  });
}

function extractImagePlacements(
  $: CheerioAPI,
  documentPath: string,
): ImagePlacement[] {
  const placements: ImagePlacement[] = [];

  $("body")
    .find("img,image")
    .each((domOrder, node) => {
      const element = $(node);
      const reference =
        element.attr("src") ??
        element.attr("href") ??
        element.attr("xlink:href");
      if (!reference) return;

      const figure = element.closest("figure");
      const caption = normalizeText(figure.find("figcaption").first().text());
      const previous = normalizeText(
        (figure.length ? figure : element)
          .prevAll("p,h1,h2,h3,h4,h5,h6,li,blockquote")
          .first()
          .text(),
      );
      const next = normalizeText(
        (figure.length ? figure : element)
          .nextAll("p,h1,h2,h3,h4,h5,h6,li,blockquote")
          .first()
          .text(),
      );

      placements.push({
        sourcePath: resolveArchivePath(documentPath, reference),
        domOrder,
        sourceLocator: {
          element: node.tagName.toLowerCase(),
          domOrder,
        },
        nearbyText: [previous, caption, next].filter(Boolean).join("\n"),
      });
    });

  return placements;
}

export async function parseEpub(
  epubPath: string,
  options: ParseEpubOptions,
): Promise<ParsedEpub> {
  const sourceBuffer = await readFile(epubPath);
  const archive = await unzipper.Open.file(epubPath);
  const entries = new Map(archive.files.map((entry) => [entry.path, entry]));

  const readEntry = async (entryPath: string) => {
    const entry = entries.get(entryPath);
    if (!entry) throw new Error(`EPUB_ENTRY_MISSING:${entryPath}`);
    return entry.buffer();
  };

  const containerXml = (await readEntry("META-INF/container.xml")).toString(
    "utf8",
  );
  const container = load(containerXml, { xmlMode: true });
  const packagePath = container("rootfile").attr("full-path");
  if (!packagePath) throw new Error("EPUB_PACKAGE_PATH_MISSING");

  const packageXml = (await readEntry(packagePath)).toString("utf8");
  const opf = load(packageXml, { xmlMode: true });
  const packageDirectory = path.posix.dirname(packagePath);
  const manifest = new Map<
    string,
    { path: string; mediaType: string; properties: string }
  >();

  opf("manifest item").each((_, node) => {
    const item = opf(node);
    const id = item.attr("id");
    const href = item.attr("href");
    if (!id || !href) return;
    manifest.set(id, {
      path: path.posix.normalize(path.posix.join(packageDirectory, href)),
      mediaType: item.attr("media-type") ?? "application/octet-stream",
      properties: item.attr("properties") ?? "",
    });
  });

  const documents: ParsedDocument[] = [];
  const spineReferences = opf("spine itemref").toArray();

  for (const [spineIndex, itemRef] of spineReferences.entries()) {
    const id = opf(itemRef).attr("idref");
    const item = id ? manifest.get(id) : undefined;
    if (!item) throw new Error(`EPUB_SPINE_ITEM_MISSING:${spineIndex}`);

    const buffer = await readEntry(item.path);
    const xhtml = load(buffer.toString("utf8"), { xmlMode: true });
    xhtml("script,style").remove();
    const heading = normalizeText(
      xhtml("h1,h2,h3,h4,h5,h6").first().text(),
    );
    const title =
      heading ||
      normalizeText(xhtml("head title").first().text()) ||
      path.posix.basename(item.path);
    const classification = classifyDocument(xhtml, title);
    const blocks = extractBlocks(xhtml);

    documents.push(
      parsedDocumentSchema.parse({
        spineIndex,
        sourcePath: item.path,
        kind: classification.kind,
        canonicalChapter: classification.canonicalChapter,
        title,
        // Every parsed block, site chrome included: block code points are
        // coordinates in this text, and dropping chrome must not move them.
        normalizedText: blocks.map((block) => block.text).join("\n\n"),
        contentHash: sha256(buffer),
        blocks,
        siteChromeBlocks: [],
        imagePlacements: extractImagePlacements(xhtml, item.path),
      }),
    );
  }

  // Chrome is recognized by recurrence across the whole spine, so it is
  // selected only after every document is parsed. Removal is a filter: kept
  // blocks retain their parsed IDs, order and code points.
  const siteChrome = options.dropSiteChrome
    ? selectSiteChrome(documents)
    : { texts: [], dropped: [] };
  for (const [index, dropped] of siteChrome.dropped.entries()) {
    if (dropped.length === 0) continue;
    const document = documents[index]!;
    const droppedIds = new Set(dropped.map((block) => block.id));
    documents[index] = {
      ...document,
      blocks: document.blocks.filter((block) => !droppedIds.has(block.id)),
      siteChromeBlocks: dropped,
    };
  }

  const assets: BufferedAsset[] = [];
  for (const item of manifest.values()) {
    if (!item.mediaType.startsWith("image/")) continue;
    const buffer = await readEntry(item.path);
    const metadata = await sharp(buffer).metadata();
    const parsed = parsedAssetSchema.parse({
      sourcePath: item.path,
      contentHash: sha256(buffer),
      mediaType: item.mediaType,
      byteLength: buffer.byteLength,
      width: metadata.width ?? null,
      height: metadata.height ?? null,
    });
    assets.push({ ...parsed, buffer });
  }

  const canonical = documents
    .flatMap((document) =>
      document.canonicalChapter === null ? [] : [document.canonicalChapter],
    )
    .sort((left, right) => left - right);
  const canonicalSet = new Set(canonical);
  const numberingIsContiguous =
    canonical.length === 0 ||
    canonical.every(
      (chapter, index) => chapter === (canonical[0] ?? 1) + index,
    );
  const chapterAssetPaths = new Set(
    documents
      .filter((document) => document.kind === "chapter")
      .flatMap((document) =>
        document.imagePlacements.map((placement) => placement.sourcePath),
      ),
  );

  const inspection = epubInspectionSchema.parse({
    sourceHash: sha256(sourceBuffer),
    spineDocuments: documents.length,
    canonicalChapters: canonicalSet.size,
    firstCanonicalChapter: canonical[0] ?? null,
    lastCanonicalChapter: canonical.at(-1) ?? null,
    frontmatterDocuments: documents.filter(
      (document) => document.kind === "frontmatter",
    ).length,
    sideStoryDocuments: documents.filter(
      (document) => document.kind === "side_story",
    ).length,
    backmatterDocuments: documents.filter(
      (document) => document.kind === "backmatter",
    ).length,
    unknownDocuments: documents.filter(
      (document) => document.kind === "unknown",
    ).length,
    imageAssets: assets.length,
    imagePlacements: documents.reduce(
      (count, document) => count + document.imagePlacements.length,
      0,
    ),
    quarantinedByStructure: assets.filter(
      (asset) => !chapterAssetPaths.has(asset.sourcePath),
    ).length,
    numberingIsContiguous,
    siteChromeBlocks: documents.reduce(
      (count, document) => count + document.siteChromeBlocks.length,
      0,
    ),
    siteChromeTexts: siteChrome.texts,
  });

  return {
    sourceHash: inspection.sourceHash,
    metadata: {
      title: textByLocalName(opf, "title"),
      creator: textByLocalName(opf, "creator"),
      language: textByLocalName(opf, "language") || "en",
    },
    documents,
    assets,
    inspection,
  };
}
