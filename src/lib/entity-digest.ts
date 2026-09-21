import {
  articleMilestones,
  digestInput,
  digestInputHash,
  generateEntityDigest,
  readEntityDigest,
  type EntityDigest,
} from "@lotm/reader-gen";
import type { ReaderEntityPage, ReaderScope } from "@lotm/db";
import { db } from "./database";
import { readerWriterConfig } from "./gateway";

export { articleMilestones, type EntityDigest };

/**
 * The app-side digest scheduler. What a digest IS lives in @lotm/reader-gen
 * (shared with the ingestion boundary stage, which writes digests as chapters
 * publish, and the backfill sweep); what lives here is only request-path
 * policy:
 *
 * - NON-BLOCKING: an article click must never wait on a language model. The
 *   page renders now with the newest stored digest at or below its milestone
 *   (a previous milestone's digest is an earlier, spoiler-safe view, honestly
 *   labeled by its own as-of chapter) and generation runs behind it. With the
 *   pipeline generating at every boundary this path is a safety net for
 *   adjudication staleness, not the primary producer.
 * - Coalescing + a small semaphore, so concurrent misses cost one call and a
 *   crawler cannot fan out model generations.
 * - A regeneration cooldown, so two scopes that ever disagreed about the
 *   input cannot ping-pong regenerations.
 *
 * Flag: READER_ENTITY_DIGEST default on, "0" restores the digest-less page.
 * This is the second documented exception to "reader requests never call a
 * language model".
 */

const env: Record<string, string | undefined> =
  (import.meta as { env?: Record<string, string | undefined> }).env ??
  process.env;

const inFlight = new Map<string, Promise<EntityDigest | null>>();
const maxConcurrentGenerations = 3;
let activeGenerations = 0;

/** A stale row younger than this is served as-is rather than regenerated. */
const regenerationCooldownMs = 60 * 60 * 1000;

export function entityDigestEnabled() {
  return env.READER_ENTITY_DIGEST !== "0" && readerWriterConfig() !== null;
}

export async function getEntityDigest(
  scope: ReaderScope,
  page: ReaderEntityPage,
  asOfChapter: number,
): Promise<EntityDigest | null> {
  if (!entityDigestEnabled()) return null;
  const modelConfig = readerWriterConfig();
  if (!modelConfig) return null;
  if (!Number.isSafeInteger(asOfChapter) || asOfChapter < 1) return null;

  const entityId = page.topic.entityId;
  const row = await readEntityDigest(db, entityId, asOfChapter);

  const current = row?.asOfChapter === asOfChapter ? row : undefined;
  if (current) {
    const fresh =
      current.inputHash === digestInputHash(digestInput(page, asOfChapter));
    const cooling =
      Date.now() - current.updatedAt.getTime() < regenerationCooldownMs;
    if (fresh || cooling) {
      return {
        status: current.status,
        portrait: current.portrait,
        asOfChapter,
      };
    }
  }

  const key = `${entityId}:${asOfChapter}`;
  if (!inFlight.has(key) && activeGenerations < maxConcurrentGenerations) {
    const generation = generateEntityDigest(
      db,
      modelConfig,
      scope,
      page,
      asOfChapter,
    )
      .catch((error) => {
        console.error("entity_digest_failed", error);
        return null;
      })
      .finally(() => {
        inFlight.delete(key);
        activeGenerations -= 1;
      });
    activeGenerations += 1;
    inFlight.set(key, generation);
  }
  return row
    ? {
        status: row.status,
        portrait: row.portrait,
        asOfChapter: row.asOfChapter,
      }
    : null;
}

/** Awaitable variant for the offline backfill; never used on a request path. */
export async function ensureEntityDigest(
  scope: ReaderScope,
  page: ReaderEntityPage,
  asOfChapter: number,
): Promise<{ digest: EntityDigest | null; generated: boolean }> {
  if (!entityDigestEnabled()) return { digest: null, generated: false };
  const cached = await getEntityDigest(scope, page, asOfChapter);
  const key = `${page.topic.entityId}:${asOfChapter}`;
  const pending = inFlight.get(key);
  if (pending) return { digest: await pending, generated: true };
  return { digest: cached, generated: false };
}
