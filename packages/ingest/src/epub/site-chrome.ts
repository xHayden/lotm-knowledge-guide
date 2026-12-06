import type { SourceBlock } from "./contracts";

/**
 * Site chrome is navigation that a web export repeats after the story, such
 * as a reader site's comment and chat links. It is selected only from
 * MECHANICAL facts: block kind, position, and exact-text recurrence across the
 * book's spine. Nothing here reads or judges the words.
 *
 * 1. A document's trailing list run is its last maximal run of consecutive
 *    `list_item` blocks. Later non-list blocks (for example end-of-document
 *    notes) do not change which run is last.
 * 2. A text is chrome when it occurs, as a `list_item`, in the trailing list
 *    runs of at least `SITE_CHROME_MIN_DOCUMENTS` documents and of more than
 *    half of all spine documents.
 * 3. A document drops the longest suffix of its trailing list run whose texts
 *    are all chrome. A non-chrome list item stops the suffix, so it and
 *    everything before it stay.
 *
 * The caller keeps every remaining block exactly as parsed: IDs, order and
 * code-point offsets do not move.
 */
export const SITE_CHROME_MIN_DOCUMENTS = 3;

export interface SiteChromeSelection {
  /** Distinct chrome texts, sorted. */
  texts: string[];
  /** Per input document, the blocks to drop, in source order. */
  dropped: SourceBlock[][];
}

function trailingListRun(blocks: readonly SourceBlock[]) {
  let end = blocks.length - 1;
  while (end >= 0 && blocks[end]!.kind !== "list_item") end -= 1;
  let start = end;
  while (start > 0 && blocks[start - 1]!.kind === "list_item") start -= 1;
  return blocks.slice(start, end + 1);
}

export function selectSiteChrome(
  documents: readonly { readonly blocks: readonly SourceBlock[] }[],
): SiteChromeSelection {
  const runs = documents.map((document) => trailingListRun(document.blocks));
  const support = new Map<string, number>();
  for (const run of runs) {
    for (const text of new Set(run.map((block) => block.text))) {
      support.set(text, (support.get(text) ?? 0) + 1);
    }
  }
  const chrome = new Set(
    [...support]
      .filter(
        ([, count]) =>
          count >= SITE_CHROME_MIN_DOCUMENTS && count * 2 > documents.length,
      )
      .map(([text]) => text),
  );
  return {
    texts: [...chrome].sort(),
    dropped: runs.map((run) => {
      let start = run.length;
      while (start > 0 && chrome.has(run[start - 1]!.text)) start -= 1;
      return run.slice(start);
    }),
  };
}
