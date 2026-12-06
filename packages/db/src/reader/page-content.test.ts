import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it } from "vitest";
import type { Database } from "../client";
import type { ReaderIdentityIndex } from "./identity";
import { getReaderPagesWithContent } from "./repository";
import { createReaderScope } from "./scope";

const chapter = 8;
const scope = createReaderScope({
  bookId: "book-id",
  bookSlug: "test-book",
  requestedChapter: chapter,
  publishedThroughChapter: 300,
});

// One page per kind of content an article can show, plus pages with none.
const headings: Record<string, string> = {
  fact: "Klein",
  connected: "Tingen",
  summarized: "Benson",
  pictured: "Audrey",
  mentioned: "Rome",
  aliased: "Mr. Sades",
  described: "Jotun2",
  self: "Elvish",
  empty: "Jotun1",
};
const pageIds = Object.keys(headings);

// The fake database answers each content statement with fixed rows and
// evaluates the Context statement against these claims.
const aliases = [
  ["aliased", "Sades", "alias"],
  // A descriptor is not a reader-facing name, so it never matches Context.
  ["described", "the man", "provisional"],
];
const observation = { table: "observations", owner: "entity_id" };
const detail = { table: "structured_observations", owner: "subject_entity_id" };
const claims = [
  { ...observation, entityId: "zhou", text: "Zhou walked through Rome." },
  { ...detail, entityId: "zhou", text: "Sades left early." },
  { ...observation, entityId: "zhou", text: "The man waited." },
  // A page's own claims are not Context rows of that page.
  { ...observation, entityId: "self", text: "Elvish is a language." },
  { ...detail, entityId: "self", text: "Elvish has a script." },
];

const identity = {
  resolve: (entityId: string) => ({
    canonicalEntityId: entityId,
    memberEntityIds: [entityId],
    canonicalName: headings[entityId] ? { displayName: headings[entityId] } : null,
    secondaryNames: [],
    canonicalizeReaderReferences: false,
  }),
} as unknown as ReaderIdentityIndex;

/**
 * Evaluate the batched Context statement: its VALUES rows against `claims`.
 * A claim is read only if the statement reads its table and matches its text
 * against the page's names, and excluded as the page's own only if the
 * statement says so.
 */
function contextMatches(query: string, params: unknown[]) {
  const value = (reference: string) => params[Number(reference.trim().slice(1)) - 1] as string;
  const list = (references: string) =>
    references.split(",").filter((reference) => reference.trim()).map(value);
  const rows = query.matchAll(
    /\((\$\d+)::text, array\[([^\]]*)\]::uuid\[\], array\[([^\]]*)\]::text\[\]\)/g,
  );
  const matched: string[][] = [];
  for (const [, page, members, patterns] of rows) {
    const memberIds = list(members!);
    const expressions = list(patterns!).map(
      (pattern) => new RegExp(pattern.replaceAll("[:alnum:]", "\\p{L}\\p{N}"), "iu"),
    );
    const reads = (claim: (typeof claims)[number]) =>
      query.includes(`from "knowledge"."${claim.table}"`) &&
      query.includes(`"knowledge"."${claim.table}"."reader_text" ~* any(context_page.mention_patterns)`) &&
      !(memberIds.includes(claim.entityId) &&
        query.includes(`"knowledge"."${claim.table}"."${claim.owner}" <> all(context_page.member_ids)`));
    if (claims.some((claim) => reads(claim) &&
      expressions.some((expression) => expression.test(claim.text)))) {
      matched.push([value(page!)]);
    }
  }
  return matched;
}

function fixture() {
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const db = drizzle(async (query, params) => {
    statements.push({ sql: query, params });
    const reads = (name: string) => query.includes(`from "knowledge"."${name}"`);
    if (query.includes("context_page")) return { rows: contextMatches(query, params) };
    if (reads("observations")) return { rows: [["fact"]] };
    if (reads("structured_observations")) return { rows: [["other", "connected"]] };
    if (reads("relationship_observations")) return { rows: [] };
    if (reads("entity_snapshots")) return { rows: [["summarized"]] };
    if (reads("asset_entities")) return { rows: [["pictured"]] };
    if (reads("entity_names")) return { rows: aliases };
    throw new Error(`Unexpected page-content query: ${query}`);
  }) as unknown as Database;
  return { db, statements };
}

const occurrences = (text: string, fragment: string) => text.split(fragment).length - 1;

// Run f, Chapter 8: 13 of 189 index articles rendered a heading and nothing
// else. The index hides a page only when every part of its article is empty.
describe("getReaderPagesWithContent", () => {
  it("finds own facts, connections, summaries, images and Context rows, and nothing for an empty page", async () => {
    const { db } = fixture();
    const pages = await getReaderPagesWithContent(db, scope, identity, pageIds);
    expect([...pages].sort()).toEqual(
      ["aliased", "connected", "fact", "mentioned", "pictured", "summarized"],
    );
  });

  it("matches Context on reader-visible aliases, never on descriptors or the page's own claims", async () => {
    const { db } = fixture();
    const pages = await getReaderPagesWithContent(db, scope, identity, ["aliased", "described", "self"]);
    expect([...pages]).toEqual(["aliased"]);
  });

  it("issues a fixed number of statements, whatever the number of pages", async () => {
    const few = fixture();
    await getReaderPagesWithContent(few.db, scope, identity, ["mentioned", "empty"]);
    const many = fixture();
    await getReaderPagesWithContent(many.db, scope, identity, pageIds);
    expect(many.statements).toHaveLength(7);
    expect(few.statements).toHaveLength(many.statements.length);
    // Only pages the content statements left empty reach the Context check.
    const context = many.statements.find((statement) => statement.sql.includes("context_page"))!;
    expect(context.params).toContain("mentioned");
    expect(context.params).not.toContain("fact");
  });

  it("gates every read by the reader's chapter and by its claim's adjudication", async () => {
    const { db, statements } = fixture();
    await getReaderPagesWithContent(db, scope, identity, pageIds);
    const adjudicated: Record<string, string> = {
      observations: "observation",
      structured_observations: "structured_detail",
      relationship_observations: "relationship",
      entity_snapshots: "snapshot",
      entity_names: "entity_name",
      asset_annotations: "image_annotation",
    };
    const stamped = [...Object.keys(adjudicated), "asset_entities"];
    let checked = 0;
    for (const { sql, params } of statements) {
      const chapterParams = new Set(
        params.flatMap((value, index) => (value === chapter ? [`$${index + 1}`] : [])),
      );
      for (const table of stamped) {
        const reads = occurrences(sql, `from "knowledge"."${table}"`) +
          occurrences(sql, `join "knowledge"."${table}"`);
        if (reads === 0) continue;
        checked += reads;
        const gates = [...sql.matchAll(new RegExp(`"knowledge"\\."${table}"\\."visible_from_chapter" <= (\\$\\d+)`, "g"))]
          .filter(([, parameter]) => chapterParams.has(parameter!)).length;
        expect(gates, `${table} chapter gate in: ${sql}`).toBeGreaterThanOrEqual(reads);
        const kind = adjudicated[table];
        if (kind) {
          expect(
            occurrences(sql, `adjudication.claim_id = "knowledge"."${table}"."id"`),
            `${table} adjudication in: ${sql}`,
          ).toBeGreaterThanOrEqual(reads);
          expect(params).toContain(kind);
        }
      }
    }
    // Own and Context reads of observations and structured details, plus the
    // relationship, snapshot, image link, image annotation and name reads.
    expect(checked).toBe(9);
  });

  it("counts a snapshot's summary, chapter update or key points, and nothing else", async () => {
    const { db, statements } = fixture();
    await getReaderPagesWithContent(db, scope, identity, pageIds);
    const snapshot = statements.find((statement) => statement.sql.includes('from "knowledge"."entity_snapshots"'))!;
    expect(snapshot.sql).toMatch(/"knowledge"\."entity_snapshots"\."summary" <> \$\d+/);
    expect(snapshot.params).toContain("");
    expect(snapshot.sql).toContain('jsonb_array_length("knowledge"."entity_snapshots"."chapter_update") > 0');
    expect(snapshot.sql).toContain('cardinality("knowledge"."entity_snapshots"."key_points") > 0');
  });

  it("keeps a page with no canonical name rather than judge it", async () => {
    const { db } = fixture();
    const pages = await getReaderPagesWithContent(db, scope, identity, ["unnamed"]);
    expect(pages.has("unnamed")).toBe(true);
  });
});
