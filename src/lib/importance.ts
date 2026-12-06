import {
  classifyArticleVisibility,
  getReaderPagesWithContent,
  getVisibleReaderEdgeEndpointCounts,
  normalizeReaderTopicKey,
  readerImportanceScore,
  resolveReaderIdentityIndex,
  type ArticleVisibilitySignals,
  type Database,
  type ReaderArticleVisibility,
  type ReaderScope,
} from "@lotm/db";
import wikiImportance from "../../config/wiki-importance.json";
import { db } from "@/lib/database";

const wikiByName = (wikiImportance as { byName: Record<string, number> })
  .byName;

type ReaderTopicRef = {
  entityId: string;
  name: string;
  /** The stored designation before display title-casing. */
  sourceName?: string;
  kind?: string | null;
  nameKind?: string | null;
};

// Chapter-gated edge degree per reader page, computed once per render. Both
// importance and article visibility read from it, so one counted query with
// no row cap feeds both. Edge endpoints are raw entity IDs while topics are
// merged pages (canonical IDs), so each endpoint is mapped to its page first;
// otherwise a merged page counted only its canonical member's edges (run f,
// Chapter 8: the protagonist's 391-fact page scored 6). An edge inside one
// page is not a connection to another page.
async function loadDegreeSignals(
  scope: ReaderScope,
  topics: ReadonlyArray<ReaderTopicRef>,
  database: Database = db,
) {
  const [edgeCounts, identity] = await Promise.all([
    getVisibleReaderEdgeEndpointCounts(database, scope),
    resolveReaderIdentityIndex(
      database,
      scope,
      topics.map((topic) => ({ entityId: topic.entityId, name: topic.sourceName ?? topic.name })),
    ),
  ]);
  return {
    degree: pageDegree(edgeCounts, (entityId) => identity.canonicalEntityId(entityId)),
    identity,
  };
}

/**
 * Edge count per reader page; mechanical counting over the identity index.
 * `count` is how many edges share the endpoint pair (1 when absent).
 */
export function pageDegree(
  edges: ReadonlyArray<{ sourceEntityId: string; targetEntityId: string | null; count?: number }>,
  pageOf: (entityId: string) => string,
): Map<string, number> {
  const degree = new Map<string, number>();
  for (const edge of edges) {
    const source = pageOf(edge.sourceEntityId);
    const target = edge.targetEntityId ? pageOf(edge.targetEntityId) : null;
    if (target === source) continue;
    const count = edge.count ?? 1;
    degree.set(source, (degree.get(source) ?? 0) + count);
    if (target) degree.set(target, (degree.get(target) ?? 0) + count);
  }
  return degree;
}

const wikiDensityFor = (name: string): number | undefined =>
  wikiByName[normalizeReaderTopicKey(name)];

/**
 * Deterministic per-entity importance for the given topics: chapter-gated edge
 * degree (spoiler-safe, dominant) blended with the external wiki relevance
 * prior. Shared by the home index, search, and the graph so an entity's
 * prominence is consistent across every reader surface. See
 * packages/db/src/reader/importance.ts for the score.
 */
export async function readerImportanceByEntity(
  scope: ReaderScope,
  topics: ReadonlyArray<ReaderTopicRef>,
): Promise<Map<string, number>> {
  const { degree } = await loadDegreeSignals(scope, topics);
  return new Map(
    topics.map((topic) => {
      const wikiDensity = wikiDensityFor(topic.name);
      return [
        topic.entityId,
        readerImportanceScore({
          connectionCount: degree.get(topic.entityId) ?? 0,
          wikiPresent: wikiDensity !== undefined,
          wikiDensity: wikiDensity ?? 0,
        }),
      ];
    }),
  );
}

/**
 * Both reader ranking signals from one edge count: `importance` (for
 * ordering) and `visibility` ("article" | "hide" | "suppress", for article
 * eligibility). Visibility also counts the content of listed pages with no
 * connection. The home index and graph want both; search wants importance
 * plus a suppress filter. See packages/db/src/reader/article-eligibility.ts.
 */
export async function readerTopicSignals(
  scope: ReaderScope,
  topics: ReadonlyArray<ReaderTopicRef>,
  options: {
    /**
     * Count what each unconnected listed page shows (default true). Search
     * passes false: it drops only "suppress", which the count never changes.
     */
    countPageContent?: boolean;
    /**
     * The connection to read (default: the app's). `pnpm audit:spoilers`
     * passes its rolled-back transaction so it audits these exact signals.
     */
    database?: Database;
  } = {},
): Promise<{
  importance: Map<string, number>;
  visibility: Map<string, ReaderArticleVisibility>;
}> {
  const database = options.database ?? db;
  const { degree, identity } = await loadDegreeSignals(scope, topics, database);
  const importance = new Map<string, number>();
  const signals = new Map<string, ArticleVisibilitySignals>();
  for (const topic of topics) {
    const wikiDensity = wikiDensityFor(topic.name);
    const wikiPresent = wikiDensity !== undefined;
    const connectionCount = degree.get(topic.entityId) ?? 0;
    importance.set(
      topic.entityId,
      readerImportanceScore({
        connectionCount,
        wikiPresent,
        wikiDensity: wikiDensity ?? 0,
      }),
    );
    signals.set(topic.entityId, {
      // The stored designation, not the title-cased display heading: the
      // eligibility rules read capitalization, and title-casing made every
      // one-word provisional heading ("chair", "key") look like a proper
      // noun (run f, Chapter 8: 54 such pages indexed).
      heading: topic.sourceName ?? topic.name,
      headingNameKind: topic.nameKind,
      kind: topic.kind,
      connectionCount,
      // The wiki prior knows the whole book, so it may order pages but not
      // decide which ones the index lists: a minor Chapter 3 figure with a
      // wiki page would otherwise be listed because of what comes later.
      // READER_VISIBILITY_WITHOUT_WIKI=0 restores the wiki rescue.
      wikiPresent:
        process.env.READER_VISIBILITY_WITHOUT_WIKI === "0" && wikiPresent,
    });
  }
  // A listed page with no connection may still have nothing else to show
  // (run f, Chapter 8: 13 of 189 index articles rendered a heading only).
  // Count the rest of its article for those pages alone; the count lowers
  // "article" to "hide", which keeps the page searchable and linkable.
  // READER_HIDE_EMPTY_PAGES=0 lists them again.
  const unconnected = [...signals]
    .filter(
      ([, topicSignals]) =>
        topicSignals.connectionCount === 0 &&
        classifyArticleVisibility(topicSignals) === "article",
    )
    .map(([entityId]) => entityId);
  const withContent =
    options.countPageContent !== false &&
    process.env.READER_HIDE_EMPTY_PAGES !== "0" &&
    unconnected.length > 0
      ? await getReaderPagesWithContent(database, scope, identity, unconnected)
      : null;
  const counted = new Set(unconnected);
  const visibility = new Map<string, ReaderArticleVisibility>();
  for (const [entityId, topicSignals] of signals) {
    visibility.set(
      entityId,
      classifyArticleVisibility({
        ...topicSignals,
        hasPageContent:
          withContent && counted.has(entityId)
            ? withContent.has(entityId)
            : undefined,
      }),
    );
  }
  return { importance, visibility };
}
