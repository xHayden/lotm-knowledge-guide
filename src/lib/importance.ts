import {
  classifyArticleVisibility,
  getVisibleReaderEdgeLedger,
  normalizeReaderTopicKey,
  readerImportanceScore,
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
  kind?: string | null;
  nameKind?: string | null;
};

interface DegreeSignals {
  degree: Map<string, number>;
  truncated: boolean;
}

// Chapter-gated edge degree, computed once per render. Both importance and
// article visibility read from it, so a single ledger query feeds both.
async function loadDegreeSignals(scope: ReaderScope): Promise<DegreeSignals> {
  const edgeLedger = await getVisibleReaderEdgeLedger(db, scope);
  const degree = new Map<string, number>();
  for (const edge of edgeLedger.rows) {
    degree.set(
      edge.sourceEntityId,
      (degree.get(edge.sourceEntityId) ?? 0) + 1,
    );
    if (edge.targetEntityId) {
      degree.set(
        edge.targetEntityId,
        (degree.get(edge.targetEntityId) ?? 0) + 1,
      );
    }
  }
  return { degree, truncated: edgeLedger.truncated };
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
  const { degree } = await loadDegreeSignals(scope);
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
 * Both reader ranking signals from a single ledger query: `importance` (for
 * ordering) and `visibility` ("article" | "hide" | "suppress", for article
 * eligibility). The home index and graph want both; search wants importance
 * plus a suppress filter. See packages/db/src/reader/article-eligibility.ts.
 */
export async function readerTopicSignals(
  scope: ReaderScope,
  topics: ReadonlyArray<ReaderTopicRef>,
): Promise<{
  importance: Map<string, number>;
  visibility: Map<string, ReaderArticleVisibility>;
}> {
  const { degree, truncated } = await loadDegreeSignals(scope);
  const importance = new Map<string, number>();
  const visibility = new Map<string, ReaderArticleVisibility>();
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
    visibility.set(
      topic.entityId,
      classifyArticleVisibility({
        heading: topic.name,
        headingNameKind: topic.nameKind,
        kind: topic.kind,
        connectionCount,
        wikiPresent,
        ledgerTruncated: truncated,
      }),
    );
  }
  return { importance, visibility };
}
