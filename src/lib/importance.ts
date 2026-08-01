import {
  getVisibleReaderEdgeLedger,
  normalizeReaderTopicKey,
  readerImportanceScore,
  type ReaderScope,
} from "@lotm/db";
import wikiImportance from "../../config/wiki-importance.json";
import { db } from "@/lib/database";

const wikiByName = (wikiImportance as { byName: Record<string, number> })
  .byName;

/**
 * Deterministic per-entity importance for the given topics: chapter-gated edge
 * degree (spoiler-safe, dominant) blended with the external wiki relevance
 * prior. Shared by the home index, search, and the graph so an entity's
 * prominence is consistent across every reader surface. See
 * packages/db/src/reader/importance.ts for the score.
 */
export async function readerImportanceByEntity(
  scope: ReaderScope,
  topics: ReadonlyArray<{ entityId: string; name: string }>,
): Promise<Map<string, number>> {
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
  return new Map(
    topics.map((topic) => {
      const wikiDensity = wikiByName[normalizeReaderTopicKey(topic.name)];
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
