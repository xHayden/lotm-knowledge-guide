import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeSyntheticEpub } from "./epub-test-support";
import { parseEpub, parseEpubOptions, type ParsedEpub } from "./parser";

// Synthetic web export: every chapter but one ends with the same two-link
// menu after a rule. The menu texts are invented, so the criterion cannot be
// a list of one book's strings.
const menu =
  '<hr/><ul><li><a href="https://example.invalid/r">Leave a Review</a></li>' +
  '<li><a href="https://example.invalid/f">Join the Forum</a></li></ul>';
const chapter = (number: number, story: string) => ({
  id: `ch${number}`,
  body: `<section><h2>Chapter ${number}: Synthetic</h2>${story}</section>`,
});

let directory: string;
let on: ParsedEpub;
let off: ParsedEpub;
const document = (parsed: ParsedEpub, chapterNumber: number) =>
  parsed.documents.find((entry) => entry.canonicalChapter === chapterNumber)!;
const ids = (blocks: readonly { id: string }[]) => blocks.map((block) => block.id);

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "site-chrome-"));
  const epub = path.join(directory, "synthetic.epub");
  await writeSyntheticEpub(epub, [
    {
      id: "contents",
      bodyType: "frontmatter",
      body: "<nav><ul><li>Chapter 1</li><li>Chapter 2</li><li>Chapter 3</li></ul></nav>",
    },
    chapter(1, `<p>Story one.</p><p>To be continued.</p>${menu}`),
    // End-of-document notes follow the menu: the note keeps its parsed ID.
    {
      id: "ch2",
      body:
        `<section><h2>Chapter 2: Synthetic</h2><p>Story two.</p><p>To be continued.</p>${menu}</section>` +
        '<section class="footnotes"><aside><p>A note about story two.</p></aside></section>',
    },
    // A menu text inside the story is not trailing; a story list item that
    // directly precedes the menu is not chrome text.
    chapter(
      3,
      '<p>Story three.</p><ul><li>Leave a Review</li></ul><p>Story goes on.</p>' +
        `<ul><li>A brass key</li></ul>${menu}`,
    ),
    // No menu, and a story list at the very end.
    chapter(4, "<p>Story four.</p><p>To be continued.</p><ul><li>First clue</li><li>Second clue</li></ul>"),
    chapter(5, `<p>Story five.</p><p>To be continued.</p>${menu}`),
  ]);
  on = await parseEpub(epub, parseEpubOptions({}));
  off = await parseEpub(epub, parseEpubOptions({ SOURCE_DROP_SITE_CHROME: "0" }));
});

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe("SOURCE_DROP_SITE_CHROME", () => {
  it("is on by default and only \"0\" turns it off", () => {
    expect(parseEpubOptions({})).toEqual({ dropSiteChrome: true });
    expect(parseEpubOptions({ SOURCE_DROP_SITE_CHROME: "1" })).toEqual({ dropSiteChrome: true });
    expect(parseEpubOptions({ SOURCE_DROP_SITE_CHROME: "0" })).toEqual({ dropSiteChrome: false });
  });

  it("drops the repeated trailing menu and keeps story text", () => {
    expect(on.inspection.siteChromeTexts).toEqual(["Join the Forum", "Leave a Review"]);
    expect(on.inspection.siteChromeBlocks).toBe(8);

    expect(ids(document(on, 1).blocks)).toEqual(["b0", "b1", "b2"]);
    expect(ids(document(on, 1).siteChromeBlocks)).toEqual(["b3", "b4"]);
    // The note after the menu keeps b5; nothing is renumbered.
    expect(ids(document(on, 2).blocks)).toEqual(["b0", "b1", "b2", "b5"]);
    expect(document(on, 2).blocks.at(-1)?.text).toBe("A note about story two.");
    // Mid-chapter "Leave a Review" (b2) and the adjacent story item (b4) stay.
    expect(document(on, 3).blocks.map((block) => [block.id, block.kind, block.text])).toEqual([
      ["b0", "heading", "Chapter 3: Synthetic"],
      ["b1", "paragraph", "Story three."],
      ["b2", "list_item", "Leave a Review"],
      ["b3", "paragraph", "Story goes on."],
      ["b4", "list_item", "A brass key"],
    ]);
    expect(document(on, 4)).toEqual(document(off, 4));
    // A paragraph repeated at the end of most chapters is not a list item.
    for (const chapterNumber of [1, 2, 4, 5]) {
      expect(document(on, chapterNumber).blocks.map((block) => block.text)).toContain("To be continued.");
    }
    // The table of contents is a trailing list, but its items do not recur.
    expect(on.documents[0]!.blocks).toEqual(off.documents[0]!.blocks);
  });

  it("keeps every remaining block exactly as parsed", () => {
    for (const [index, kept] of on.documents.entries()) {
      const original = off.documents[index]!;
      const merged = [...kept.blocks, ...kept.siteChromeBlocks].sort(
        (left, right) => left.order - right.order,
      );
      expect(merged).toEqual(original.blocks);
      expect(kept.normalizedText).toBe(original.normalizedText);
      for (const block of kept.blocks) {
        expect(block.id).toBe(`b${block.order}`);
        expect([...kept.normalizedText].slice(block.startCodePoint, block.endCodePoint).join("")).toBe(block.text);
      }
    }
  });

  it("restores every parsed block when set to \"0\"", () => {
    expect(off.inspection.siteChromeBlocks).toBe(0);
    expect(off.inspection.siteChromeTexts).toEqual([]);
    for (const parsed of off.documents) {
      expect(parsed.siteChromeBlocks).toEqual([]);
      expect(ids(parsed.blocks)).toEqual(parsed.blocks.map((_, index) => `b${index}`));
    }
    expect(document(off, 2).blocks.map((block) => block.text)).toEqual([
      "Chapter 2: Synthetic",
      "Story two.",
      "To be continued.",
      "Leave a Review",
      "Join the Forum",
      "A note about story two.",
    ]);
  });
});
