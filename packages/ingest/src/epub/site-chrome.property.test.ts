/**
 * Properties of the site-chrome criterion over arbitrary books. Texts come
 * from a tiny shared alphabet (so recurrence is common) mixed with texts that
 * are unique to one block. The criterion is mechanical; these properties pin
 * what it may drop, not whether any text "looks like" navigation.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { SourceBlock } from "./contracts";
import { SITE_CHROME_MIN_DOCUMENTS, selectSiteChrome } from "./site-chrome";

const runs = { numRuns: 500 };
const kinds = ["paragraph", "list_item", "heading"] as const;
const blockSpec = fc.record({
  kind: fc.constantFrom(...kinds, "list_item", "list_item"),
  shared: fc.option(fc.constantFrom("Alpha", "Beta", "Gamma"), { nil: null }),
});
const book = fc
  .array(fc.array(blockSpec, { minLength: 0, maxLength: 7 }), { minLength: 1, maxLength: 8 })
  .map((documents) =>
    documents.map((specs, documentIndex) => {
      let offset = 0;
      return {
        blocks: specs.map((spec, order): SourceBlock => {
          const text = spec.shared ?? `Unique ${documentIndex}.${order}`;
          const block = {
            id: `b${order}`,
            order,
            kind: spec.kind,
            text,
            startCodePoint: offset,
            endCodePoint: offset + [...text].length,
          };
          offset = block.endCodePoint + 2;
          return block;
        }),
      };
    }),
  );
// Every document ends its list run with the same menu, after arbitrary story.
const bookWithMenu = fc
  .tuple(book, fc.integer({ min: 0, max: 7 }))
  .filter(([documents]) => documents.length >= SITE_CHROME_MIN_DOCUMENTS)
  .map(([documents, menuAfter]) =>
    documents.map((document) => {
      const story = document.blocks.filter((block) => block.text !== "Menu");
      const menuOrder = story.length;
      const tail = Array.from({ length: menuAfter % 3 }, (_, index): SourceBlock => ({
        id: `b${menuOrder + 1 + index}`, order: menuOrder + 1 + index, kind: "paragraph",
        text: `Note ${index}`, startCodePoint: 0, endCodePoint: 6,
      }));
      return {
        blocks: [
          ...story,
          { id: `b${menuOrder}`, order: menuOrder, kind: "list_item" as const, text: "Menu", startCodePoint: 0, endCodePoint: 4 },
          ...tail,
        ],
      };
    }),
  );

const documentsContaining = (documents: readonly { blocks: readonly SourceBlock[] }[], text: string) =>
  documents.filter((document) => document.blocks.some((block) => block.text === text)).length;

describe("selectSiteChrome", () => {
  it("never drops a block whose text occurs in only one document", () => {
    fc.assert(fc.property(book, (documents) => {
      const { dropped } = selectSiteChrome(documents);
      for (const block of dropped.flat()) {
        expect(documentsContaining(documents, block.text)).toBeGreaterThan(1);
      }
    }), runs);
  });

  it("drops only texts that recur in a majority of documents and at least the minimum", () => {
    fc.assert(fc.property(book, (documents) => {
      const { dropped, texts } = selectSiteChrome(documents);
      for (const text of texts) {
        const count = documentsContaining(documents, text);
        expect(count).toBeGreaterThanOrEqual(SITE_CHROME_MIN_DOCUMENTS);
        expect(count * 2).toBeGreaterThan(documents.length);
      }
      for (const block of dropped.flat()) expect(texts).toContain(block.text);
    }), runs);
  });

  it("drops an unchanged contiguous run of list items with no list item after it", () => {
    fc.assert(fc.property(book, (documents) => {
      const { dropped } = selectSiteChrome(documents);
      expect(dropped).toHaveLength(documents.length);
      for (const [index, document] of documents.entries()) {
        const removed = dropped[index]!;
        if (removed.length === 0) continue;
        const first = document.blocks.indexOf(removed[0]!);
        expect(first).toBeGreaterThanOrEqual(0);
        expect(document.blocks.slice(first, first + removed.length)).toEqual(removed);
        for (const block of removed) expect(block.kind).toBe("list_item");
        expect(
          document.blocks.slice(first + removed.length).some((block) => block.kind === "list_item"),
        ).toBe(false);
      }
    }), runs);
  });

  it("drops a menu that ends every document's list run, whatever follows it", () => {
    fc.assert(fc.property(bookWithMenu, (documents) => {
      const { dropped, texts } = selectSiteChrome(documents);
      expect(texts).toContain("Menu");
      for (const removed of dropped) {
        expect(removed.at(-1)?.text).toBe("Menu");
      }
    }), runs);
  });
});
