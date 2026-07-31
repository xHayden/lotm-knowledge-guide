#!/usr/bin/env node
// Derives a compact committed relevance prior (config/wiki-importance.json) from
// the one-time Fandom scrape (research/lotm-wiki-structure.json). Maps a
// normalized page name -> its wiki category count (link density). Used ONLY as a
// deterministic "relevant vs incidental" signal for reader ranking; consulted
// only for entities that already exist in the reader corpus, never as content.
//
//   node scripts/build-wiki-importance.mjs

import { readFile, writeFile } from "node:fs/promises";

// Must match packages/db/src/reader/text.ts normalizeReaderTopicKey.
const norm = (value) =>
  value.normalize("NFKC").replace(/\s+/gu, " ").trim().toLocaleLowerCase();

const IN = "research/lotm-wiki-structure.json";
const OUT = "config/wiki-importance.json";

const data = JSON.parse(await readFile(IN, "utf8"));
const byName = {};
for (const page of data.pages ?? []) {
  // Skip obvious non-entity pages (image galleries, lists, chapter stubs) so the
  // name join stays clean; real matches come from character/item/org/god pages.
  if (/(Images?|Gallery|List|Lists)$|^\d|\//u.test(page.title)) continue;
  const key = norm(page.title);
  const density = (page.categories ?? []).length;
  if (!(key in byName) || byName[key] < density) byName[key] = density;
}

const out = {
  generatedFrom: data.source,
  note:
    "External Fandom-wiki relevance prior for deterministic importance ranking ONLY (relevant-before-irrelevant): normalizedName -> wiki category count. Spoiler-heavy/future-aware; consulted only for entities already in the reader corpus, never as content/identity. Regenerate with scripts/build-wiki-importance.mjs.",
  count: Object.keys(byName).length,
  byName,
};
await writeFile(OUT, JSON.stringify(out));
console.error(`wrote ${OUT}: ${out.count} names`);
