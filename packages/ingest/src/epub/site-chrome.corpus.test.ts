/**
 * Opt-in check against the private source EPUB. The book is copyrighted and
 * never committed; point SOURCE_CHROME_CORPUS_EPUB at a local copy, e.g.
 *
 *   SOURCE_CHROME_CORPUS_EPUB=$PWD/../../source/Lord.of.the.Mysteries.-.Webnovel.Default.epub \
 *     pnpm exec vitest run src/epub/site-chrome.corpus.test.ts
 *
 * Only web-menu strings and SHA-256 digests appear here, never book text.
 */
import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { parseEpub, type ParsedEpub } from "./parser";

const corpus = process.env.SOURCE_CHROME_CORPUS_EPUB;
const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

// Digests of the parser output before site chrome existed (f784b15), for
// EPUB source hash 1e9bfed3…1008.
const BEFORE_BLOCKS = "3109607d8f65c9905397262055902453389dcc8692d39dc576bc7771a199cba5";
const BEFORE_DOCUMENTS = "b371c3d9e04e0eff29e4304355e4d1284634ff815e58b34bf9debc669528da23";

describe.skipIf(!corpus)("site chrome over the private source EPUB", () => {
  let on: ParsedEpub;
  let off: ParsedEpub;
  beforeAll(async () => {
    on = await parseEpub(corpus!, { dropSiteChrome: true });
    off = await parseEpub(corpus!, { dropSiteChrome: false });
  }, 120_000);

  it("drops exactly the two-link reader-site menu", () => {
    expect(on.inspection.sourceHash).toBe(
      "1e9bfed3ee678e6a0bb06215634af49736486b39dea8e6a0b26a59ea72ef1008",
    );
    expect(on.inspection.siteChromeTexts).toEqual(["Discord", "Read Comments"]);
    const counts: Record<string, number> = {};
    const documentsByKind: Record<string, number> = {};
    for (const document of on.documents) {
      if (document.siteChromeBlocks.length > 0) {
        documentsByKind[document.kind] = (documentsByKind[document.kind] ?? 0) + 1;
      }
      for (const block of document.siteChromeBlocks) {
        expect(block.kind).toBe("list_item");
        counts[block.text] = (counts[block.text] ?? 0) + 1;
      }
    }
    expect(counts).toEqual({ Discord: 1435, "Read Comments": 1435 });
    expect(documentsByKind).toEqual({ chapter: 1422, side_story: 13 });
    expect(on.inspection.siteChromeBlocks).toBe(2870);
    // The menu was the only list content in chapters.
    expect(
      on.documents
        .filter((document) => document.kind === "chapter")
        .flatMap((document) => document.blocks)
        .filter((block) => block.kind === "list_item"),
    ).toEqual([]);
    const chapter = (number: number) =>
      on.documents.find((document) => document.canonicalChapter === number)!;
    expect(chapter(2).siteChromeBlocks.map((block) => block.id)).toEqual(["b77", "b78"]);
    expect(chapter(8).siteChromeBlocks.map((block) => block.id)).toEqual(["b121", "b122"]);
  });

  it("keeps every other block as parsed and \"0\" reproduces the old parser", () => {
    expect(digest(off.documents.map((document) => [document.sourcePath, document.blocks]))).toBe(BEFORE_BLOCKS);
    expect(
      digest(off.documents.map((document) => [
        document.sourcePath, document.kind, document.canonicalChapter, document.title,
        document.normalizedText, document.contentHash, document.blocks, document.imagePlacements,
      ])),
    ).toBe(BEFORE_DOCUMENTS);
    for (const [index, document] of on.documents.entries()) {
      const merged = [...document.blocks, ...document.siteChromeBlocks].sort(
        (left, right) => left.order - right.order,
      );
      expect(merged).toEqual(off.documents[index]!.blocks);
      expect(document.normalizedText).toBe(off.documents[index]!.normalizedText);
    }
  });
});
