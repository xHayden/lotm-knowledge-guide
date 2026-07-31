#!/usr/bin/env node
// One-time research scraper for the Lord of the Mysteries Fandom wiki STRUCTURE:
// the category taxonomy (pathways / sequences / beyonders / items / orgs / ...)
// and every content page with its categories. Used as an external importance &
// taxonomy prior to validate what the community considers notable — this is a
// deliberate, one-time spoiler-boundary exception for research only; its output
// must never feed the strict spoiler-safe reader build.
//
// Uses the MediaWiki JSON API over plain HTTP (the API is not blocked, so no
// browser/Playwright is needed). Polite: one paginated request at a time with a
// small delay and a real User-Agent.
//
//   node scripts/scrape-wiki-structure.mjs [--out research/lotm-wiki-structure.json]

import { writeFile } from "node:fs/promises";

const BASE = "https://lordofthemysteries.fandom.com/api.php";
const UA =
  "lotm-knowledge-tracker research scraper (one-time taxonomy import; contact: local dev)";
const DELAY_MS = 350;
const MAX_REQUESTS = 400; // safety backstop against runaway pagination

const outArgIndex = process.argv.indexOf("--out");
const OUT =
  outArgIndex >= 0 && process.argv[outArgIndex + 1]
    ? process.argv[outArgIndex + 1]
    : "research/lotm-wiki-structure.json";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let requestCount = 0;
async function api(params) {
  if (requestCount >= MAX_REQUESTS) {
    throw new Error(`request cap ${MAX_REQUESTS} hit — stopping`);
  }
  requestCount += 1;
  const url =
    BASE +
    "?" +
    new URLSearchParams({ format: "json", formatversion: "2", ...params });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (res.ok) return res.json();
    if (res.status === 429 || res.status >= 500) {
      await sleep(1500 * (attempt + 1));
      continue;
    }
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  throw new Error(`exhausted retries for ${url}`);
}

// Every content page (namespace 0) with the categories it belongs to.
async function fetchPagesWithCategories() {
  const pages = new Map();
  let cont = { continue: "" };
  do {
    const data = await api({
      action: "query",
      generator: "allpages",
      gapnamespace: "0",
      gaplimit: "500",
      gapfilterredir: "nonredirects",
      prop: "categories",
      cllimit: "max",
      clshow: "!hidden",
      ...cont,
    });
    for (const page of data.query?.pages ?? []) {
      const entry = pages.get(page.title) ?? {
        title: page.title,
        pageid: page.pageid,
        categories: [],
      };
      for (const category of page.categories ?? []) {
        const name = category.title.replace(/^Category:/, "");
        if (!entry.categories.includes(name)) entry.categories.push(name);
      }
      pages.set(page.title, entry);
    }
    cont = data.continue ?? null;
    process.stderr.write(
      `\rpages: ${pages.size}  requests: ${requestCount}   `,
    );
    if (cont) await sleep(DELAY_MS);
  } while (cont);
  process.stderr.write("\n");
  return [...pages.values()];
}

// Every category with its member/file/subcat counts (its size = importance).
async function fetchCategories() {
  const categories = [];
  let cont = { continue: "" };
  do {
    const data = await api({
      action: "query",
      list: "allcategories",
      aclimit: "500",
      acprop: "size",
      ...cont,
    });
    for (const category of data.query?.allcategories ?? []) {
      categories.push({
        name: category.category ?? category["*"],
        size: category.size ?? 0,
        pages: category.pages ?? 0,
        files: category.files ?? 0,
        subcats: category.subcats ?? 0,
      });
    }
    cont = data.continue ?? null;
    process.stderr.write(
      `\rcategories: ${categories.length}  requests: ${requestCount}   `,
    );
    if (cont) await sleep(DELAY_MS);
  } while (cont);
  process.stderr.write("\n");
  return categories;
}

async function main() {
  const info = await api({
    action: "query",
    meta: "siteinfo",
    siprop: "general|statistics",
  });
  const site = info.query?.general ?? {};
  const stats = info.query?.statistics ?? {};
  console.error(
    `wiki: ${site.sitename} (${site.server})  articles=${stats.articles} pages=${stats.pages}`,
  );

  const categories = await fetchCategories();
  const pages = await fetchPagesWithCategories();

  // Derived: category -> member content pages (from the page->category map).
  const membersByCategory = new Map();
  for (const page of pages) {
    for (const category of page.categories) {
      const list = membersByCategory.get(category) ?? [];
      list.push(page.title);
      membersByCategory.set(category, list);
    }
  }
  const categoryMembers = [...membersByCategory.entries()]
    .map(([name, members]) => ({ name, memberCount: members.length, members }))
    .sort((a, b) => b.memberCount - a.memberCount);

  const result = {
    fetchedAt: new Date().toISOString(),
    source: BASE,
    disclaimer:
      "External Fandom-wiki taxonomy for research/importance-prior validation only. Spoiler-heavy and future-aware; must not feed the strict spoiler-safe reader build.",
    site: { name: site.sitename, server: site.server },
    stats: {
      apiArticles: stats.articles ?? null,
      contentPages: pages.length,
      categories: categories.length,
      requests: requestCount,
    },
    categories: categories.sort((a, b) => b.size - a.size),
    categoryMembers,
    pages: pages.sort((a, b) => a.title.localeCompare(b.title)),
  };

  await writeFile(OUT, JSON.stringify(result, null, 2));
  console.error(
    `\nsaved ${OUT}: ${pages.length} pages, ${categories.length} categories, ${requestCount} requests`,
  );

  // Quick console summary of the taxonomy backbone.
  const taxonomy = categories
    .filter((c) =>
      /(Pathway|Sequence|Beyonder|Organization|Item|Ability|Character|God|Deity|Above the Sequence)/i.test(
        c.name,
      ),
    )
    .slice(0, 40)
    .map((c) => `${c.name} (${c.size})`);
  console.error("\ntaxonomy backbone (top 40 by size):\n  " + taxonomy.join("\n  "));
}

main().catch((error) => {
  console.error("\nscrape failed:", error.message);
  process.exit(1);
});
