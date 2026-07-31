import process from "node:process";
import runtimeDefaults from "../config/runtime-defaults.json" with {
  type: "json",
};

const defaultQueries = [
  "manager",
  "Benson",
  "older brother",
  "landlord water",
  "currency gas",
  "divination book",
];
const chapterThreeExpectations = new Map([
  ["manager", { top: "Manager", includes: ["Manager"], maximum: 1 }],
  ["Benson", { top: "Benson", includes: ["Benson"] }],
  ["older brother", { top: "Benson", includes: ["Benson"] }],
  ["landlord water", { top: "Mr. Franky", includes: ["Mr. Franky"] }],
  [
    "currency gas",
    {
      top: "Gas meter",
      includes: ["Gas meter", "Copper penny"],
    },
  ],
  [
    "divination book",
    {
      top: "Quintessential Divination and Arcane Arts of the Qin and Han Dynasty",
      includes: [
        "Quintessential Divination and Arcane Arts of the Qin and Han Dynasty",
      ],
    },
  ],
]);

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1] ?? fallback;
}

function decodeHtml(value) {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function searchResults(html) {
  return [
    ...html.matchAll(
      /<a class="search-result" href="([^"]+)">.*?<h2>(.*?)<\/h2>.*?<p>(.*?)<\/p>/gs,
    ),
  ].map((match) => ({
    href: match[1],
    name: decodeHtml(match[2]),
    excerpt: decodeHtml(match[3]),
  }));
}

const baseUrl = option("--base-url", runtimeDefaults.appUrl);
const chapter = Number.parseInt(option("--chapter", "3"), 10);
const requestedQueries = process.argv
  .filter((value) => value.startsWith("--query="))
  .map((value) => value.slice("--query=".length).trim())
  .filter(Boolean);
const queries =
  requestedQueries.length > 0 ? requestedQueries : defaultQueries;
const strict = process.argv.includes("--strict");

if (!Number.isSafeInteger(chapter) || chapter < 1) {
  throw new Error("--chapter must be a positive whole number");
}

const progressResponse = await fetch(`${baseUrl}/api/progress`, {
  method: "POST",
  body: new URLSearchParams({
    chapter: String(chapter),
    returnTo: "/",
  }),
  headers: { origin: baseUrl },
  redirect: "manual",
});
if (progressResponse.status !== 303) {
  throw new Error(
    `Could not set reader chapter: HTTP ${progressResponse.status}`,
  );
}
const cookie = progressResponse.headers.get("set-cookie")?.split(";")[0];
if (!cookie) throw new Error("Reader chapter response did not set a cookie");

const report = [];
const violations = [];
for (const query of queries) {
  const response = await fetch(
    `${baseUrl}/search?q=${encodeURIComponent(query)}`,
    { headers: { cookie } },
  );
  if (!response.ok) {
    throw new Error(`Search "${query}" failed: HTTP ${response.status}`);
  }
  const results = searchResults(await response.text());
  const uniqueHrefs = new Set(results.map((result) => result.href));
  if (uniqueHrefs.size !== results.length) {
    violations.push(`${query}: duplicate result route`);
  }
  if (strict && chapter === 3) {
    const expectation = chapterThreeExpectations.get(query);
    const names = results.map((result) => result.name);
    if (expectation?.top && names[0] !== expectation.top) {
      violations.push(
        `${query}: expected top "${expectation.top}", received "${names[0] ?? "none"}"`,
      );
    }
    for (const required of expectation?.includes ?? []) {
      if (!names.includes(required)) {
        violations.push(`${query}: missing required result "${required}"`);
      }
    }
    if (
      expectation?.maximum !== undefined &&
      results.length > expectation.maximum
    ) {
      violations.push(
        `${query}: expected at most ${expectation.maximum} results, received ${results.length}`,
      );
    }
  }
  report.push({
    query,
    count: results.length,
    results,
  });
}

const routes = [...new Set(report.flatMap((entry) =>
  entry.results.map((result) => result.href),
))];
const routeFailures = [];
for (const route of routes) {
  const response = await fetch(`${baseUrl}${route}`, {
    headers: { cookie },
    redirect: "manual",
  });
  if (response.status !== 200) {
    routeFailures.push({ route, status: response.status });
  }
}
if (routeFailures.length > 0) {
  violations.push(`${routeFailures.length} emitted entity routes failed`);
}

process.stdout.write(
  `${JSON.stringify(
    {
      chapter,
      baseUrl,
      searches: report,
      routeCheck: {
        checked: routes.length,
        failures: routeFailures,
      },
      violations,
    },
    null,
    2,
  )}\n`,
);
if (violations.length > 0) process.exitCode = 1;
