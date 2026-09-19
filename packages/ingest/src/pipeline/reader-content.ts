import {
  createDatabase,
  entityNames,
  getEntityPage,
  loadVisibleReaderTopics,
  observations,
  relationshipObservations,
  resolveReaderScope,
  structuredObservations,
} from "@lotm/db";
import {
  articleMilestones,
  ensureEntityDigestFresh,
  getChapterRecap,
  type DigestModelConfig,
} from "@lotm/reader-gen";
import { and, eq } from "drizzle-orm";
import type { IngestionConfig } from "../config";

/**
 * Reader content — the chapter recap and the changed articles' digests —
 * generated AT THE BOUNDARY, as part of publication, so nothing waits for a
 * page visit or a manual backfill. The lazy app path and the backfill scripts
 * remain as safety nets (adjudication staleness between boundaries; corpora
 * ingested before this wiring), but the pipeline is the primary producer.
 *
 * Fail-soft by design: this prose is derived, regenerable data with two other
 * producers — a Gateway outage must never fail a chapter whose corpus
 * publication already committed. Everything is logged; nothing is retried
 * here (the next boundary, page visit, or backfill retries naturally).
 *
 * Gated by READER_BOUNDARY_CONTENT (default on, "0" restores the previous
 * boundary behavior) and skipped entirely without an AI_GATEWAY_API_KEY.
 */
export async function generateReaderContentBoundary(
  config: IngestionConfig,
  chapter: number,
) {
  if (process.env.READER_BOUNDARY_CONTENT === "0") return;
  if (!config.AI_GATEWAY_API_KEY) return;

  const modelConfig: DigestModelConfig = {
    LLM_CHAT_PROVIDER: "vercel-ai-gateway",
    AI_GATEWAY_API_KEY: config.AI_GATEWAY_API_KEY,
    AI_GATEWAY_MODEL: config.AI_GATEWAY_MODEL,
    AI_GATEWAY_REASONING_EFFORT: "low",
    OLLAMA_BASE_URL: config.OLLAMA_BASE_URL,
    OLLAMA_EXTRACTION_MODEL: config.OLLAMA_EXTRACTION_MODEL,
    OLLAMA_VISION_MODEL: config.OLLAMA_VISION_MODEL,
    OLLAMA_EMBEDDING_MODEL: config.OLLAMA_EMBEDDING_MODEL,
    OLLAMA_EMBEDDING_DIMENSIONS: config.OLLAMA_EMBEDDING_DIMENSIONS,
  };

  const { db, connection } = createDatabase(config.DATABASE_URL);
  const startedAt = Date.now();
  let recapState = "skipped";
  let digestsGenerated = 0;
  let digestsFresh = 0;
  let digestsFailed = 0;
  try {
    // Clamped to the reader boundary that just advanced; if this chapter is
    // reader-blocked the scope stays below it and the recap gate refuses.
    const scope = await resolveReaderScope(db, config.BOOK_SLUG, chapter);
    if (!scope || scope.chapter < chapter) {
      recapState = "reader_blocked";
      return;
    }

    try {
      const recap = await getChapterRecap(db, scope, chapter, modelConfig);
      recapState = recap ? "ok" : "unavailable";
    } catch (error) {
      recapState = "failed";
      process.stdout.write(
        `${JSON.stringify({
          stage: "reader_content_recap_failed",
          chapter,
          error: error instanceof Error ? error.message : "UNKNOWN",
        })}\n`,
      );
    }

    // Articles that changed at this chapter: any entity that gained a claim
    // here — the same channels that define an article's milestones.
    const changed = new Set<string>();
    for (const rows of await Promise.all([
      db
        .selectDistinct({ entityId: observations.entityId })
        .from(observations)
        .where(
          and(
            eq(observations.bookId, scope.bookId),
            eq(observations.visibleFromChapter, chapter),
          ),
        ),
      db
        .selectDistinct({ entityId: structuredObservations.subjectEntityId })
        .from(structuredObservations)
        .where(
          and(
            eq(structuredObservations.bookId, scope.bookId),
            eq(structuredObservations.visibleFromChapter, chapter),
          ),
        ),
      db
        .selectDistinct({
          entityId: relationshipObservations.subjectEntityId,
        })
        .from(relationshipObservations)
        .where(
          and(
            eq(relationshipObservations.bookId, scope.bookId),
            eq(relationshipObservations.visibleFromChapter, chapter),
          ),
        ),
      db
        .selectDistinct({ entityId: relationshipObservations.objectEntityId })
        .from(relationshipObservations)
        .where(
          and(
            eq(relationshipObservations.bookId, scope.bookId),
            eq(relationshipObservations.visibleFromChapter, chapter),
          ),
        ),
      db
        .selectDistinct({ entityId: entityNames.entityId })
        .from(entityNames)
        .where(
          and(
            eq(entityNames.bookId, scope.bookId),
            eq(entityNames.visibleFromChapter, chapter),
          ),
        ),
    ])) {
      for (const row of rows) changed.add(row.entityId);
    }

    // Canonical presentation collapses identity members onto one article each.
    const presented = await loadVisibleReaderTopics(db, scope, {
      entityIds: [...changed],
    });
    const topics = [
      ...new Map(
        presented.topics.map((topic) => [topic.entityId, topic]),
      ).values(),
    ];

    const queue = [...topics];
    await Promise.all(
      Array.from({ length: 2 }, async () => {
        for (;;) {
          const topic = queue.shift();
          if (!topic) return;
          try {
            const page = await getEntityPage(db, scope, topic.slug);
            if (!page) continue;
            const milestone = articleMilestones(page)
              .filter((value) => value <= scope.chapter)
              .at(-1);
            if (milestone === undefined) continue;
            const result = await ensureEntityDigestFresh(
              db,
              modelConfig,
              scope,
              page,
              milestone,
            );
            if (result.generated) digestsGenerated += 1;
            else digestsFresh += 1;
          } catch (error) {
            digestsFailed += 1;
            process.stdout.write(
              `${JSON.stringify({
                stage: "reader_content_digest_failed",
                chapter,
                slug: topic.slug,
                error: error instanceof Error ? error.message : "UNKNOWN",
              })}\n`,
            );
          }
        }
      }),
    );
  } catch (error) {
    process.stdout.write(
      `${JSON.stringify({
        stage: "reader_content_boundary",
        chapter,
        state: "failed",
        error: error instanceof Error ? error.message : "UNKNOWN",
      })}\n`,
    );
    return;
  } finally {
    process.stdout.write(
      `${JSON.stringify({
        stage: "reader_content_boundary",
        chapter,
        recap: recapState,
        digestsGenerated,
        digestsFresh,
        digestsFailed,
        ms: Date.now() - startedAt,
      })}\n`,
    );
    await connection.end();
  }
}
