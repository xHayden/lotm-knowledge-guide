import { createHash } from "node:crypto";
import { and, desc, eq, lte } from "drizzle-orm";
import { z } from "zod";
import {
  entityDigests,
  type Database,
  type ReaderEntityPage,
  type ReaderScope,
} from "@lotm/db";
import { structuredChat } from "@lotm/llm";
import { auditScope, auditOperation } from "@lotm/llm/audit";
import { factsWindow } from "./facts-window";

/**
 * Entity digests — the "Where things stand" status and the extended Summary on
 * entity pages — generation core.
 *
 * Dependency-injected (db + model config passed in) so ONE implementation
 * serves all three producers: the ingestion boundary stage that writes digests
 * as chapters publish, the app's background regenerator that heals staleness
 * between boundaries, and the offline backfill sweep. The app-side scheduling
 * policy (non-blocking, semaphore, cooldown) stays in src/lib/entity-digest.ts;
 * everything that decides WHAT a digest is lives here.
 *
 * Cache key = (entity, as_of_chapter) where as_of is the article's last
 * milestone at the viewed boundary, plus an input hash: claim adjudications
 * change articles under an unchanged milestone, so rows regenerate in place
 * when the serialized input moves. Spoiler safety is by construction — the
 * input is a chapter-scoped ReaderEntityPage, so a digest cannot contain a
 * fact invisible to a reader of the same page.
 */

export interface EntityDigest {
  status: string;
  portrait: string;
  asOfChapter: number;
}

export type DigestModelConfig = Parameters<typeof structuredChat>[0];

const digestSchema = z.object({
  status: z
    .string()
    .min(40)
    .describe(
      "Where things stand for this subject as of the stated chapter: 2-4 sentences, present tense, concrete — situation, location, immediate concerns. Plain prose.",
    ),
  portrait: z
    .string()
    .min(400)
    .describe(
      "An extended summary of the subject as a whole across everything known so far: who they are, how they have changed, what drives them, key relationships. 300-600 words, multiple paragraphs separated by blank lines. Plain prose, no headings, no lists, no Markdown.",
    ),
});

const digestSystemPrompt = [
  "You write reference prose for a spoiler-safe reader's guide to a novel.",
  "You are given everything the guide knows about one subject up to a stated chapter: a cumulative summary, its history over past chapters, per-chapter updates, recorded facts, relationships, and mentions. Facts carry an importance and an epistemic status.",
  "Write ONLY from the given material — no outside knowledge of the book, no speculation past the stated chapter. Where a fact's status is claimed, deduced, or rumored, qualify it in prose ('reportedly', 'by his own account') rather than asserting it flat.",
  "Entries marked { omitted: n } mean n recorded facts were elided for space; treat gaps as unknown, never as absence of events.",
  "No headings, no lists, no Markdown, no meta-commentary about the guide or the data.",
].join("\n");

/**
 * The chapters at which this article actually changed — its version list, and
 * therefore the digest cache keys. One definition shared by the page (version
 * switcher + digest key), the ingestion boundary stage, and the backfill.
 */
export function articleMilestones(page: ReaderEntityPage): number[] {
  return [
    ...new Set([
      page.topic.firstKnownChapter,
      ...page.observations.map((row) => row.chapter),
      ...page.structuredDetails.map((row) => row.chapter),
      ...page.relationships.map((row) => row.chapter),
      ...page.chapterUpdates.map((row) => row.chapter),
    ]),
  ].sort((left, right) => left - right);
}

/**
 * The exact serialized input the digest is written from — also the staleness
 * fingerprint, so it deliberately contains no scope-dependent values beyond
 * the milestone itself: page content between milestones is identical, which
 * is what keeps the hash stable across reader chapters.
 */
export function digestInput(page: ReaderEntityPage, asOfChapter: number) {
  return {
    name: page.topic.name,
    kind: page.topic.kind ?? null,
    asOfChapter,
    summary: page.summary,
    summaryHistory: page.summaryHistory.slice(-5),
    // Arrives newest-first; the model reads the arc forward.
    chapterUpdates: [...page.chapterUpdates]
      .slice(0, 25)
      .reverse()
      .map((update) => ({
        chapter: update.chapter,
        items: update.items.map((item) => item.text),
      })),
    facts: factsWindow(page.observations, 60).map((entry) =>
      "omitted" in entry
        ? entry
        : {
            chapter: entry.chapter,
            text: entry.text,
            importance: entry.importance,
            ...(entry.status !== "observed" && entry.status !== "confirmed"
              ? { status: entry.status }
              : {}),
          },
    ),
    details: page.structuredDetails.slice(-40).map((detail) => ({
      chapter: detail.chapter,
      kind: detail.kind,
      text: detail.text,
    })),
    relationships: page.relationships.slice(0, 25).map((relationship) => ({
      predicate: relationship.predicate,
      direction: relationship.direction,
      other: relationship.relatedTopic.name,
      text: relationship.text,
      chapter: relationship.chapter,
    })),
    mentions: page.contextualMentions.slice(0, 10).map((mention) => ({
      chapter: mention.chapter,
      text: mention.text,
      about: mention.sourceTopic.name,
    })),
    aliases: page.aliases.map((alias) => alias.name),
  };
}

export function digestInputHash(input: ReturnType<typeof digestInput>) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

/**
 * Newest stored digest at or below the milestone. An article that just gained
 * a fact moves its milestone; the previous milestone's digest is spoiler-safe
 * (an earlier view) and honestly labeled by its own as-of chapter, so callers
 * can keep serving it while a fresh one generates.
 */
export async function readEntityDigest(
  db: Database,
  entityId: string,
  asOfChapter: number,
) {
  const [row] = await db
    .select()
    .from(entityDigests)
    .where(
      and(
        eq(entityDigests.entityId, entityId),
        lte(entityDigests.asOfChapter, asOfChapter),
      ),
    )
    .orderBy(desc(entityDigests.asOfChapter))
    .limit(1);
  return row ?? null;
}

/**
 * Generate and upsert the digest for one (entity, milestone). BLOCKING — the
 * pipeline and backfill want to wait; the app schedules it in the background.
 */
export async function generateEntityDigest(
  db: Database,
  modelConfig: DigestModelConfig,
  scope: ReaderScope,
  page: ReaderEntityPage,
  asOfChapter: number,
): Promise<EntityDigest> {
  return auditScope({ context: { book: scope.bookSlug, bookId: scope.bookId, entityId: page.topic.entityId, chapter: asOfChapter } },
    () => auditOperation("reader_entity_digest", { page, asOfChapter }, async () => {
  const input = digestInput(page, asOfChapter);
  const inputHash = digestInputHash(input);
  const output = await structuredChat(
    modelConfig,
    digestSchema,
    [
      { role: "system", content: digestSystemPrompt },
      {
        role: "user",
        content: `Everything known about "${input.name}" through Chapter ${asOfChapter}:\n${JSON.stringify(input)}`,
      },
    ],
    { operation: "entity_digest", numPredict: 4096, timeoutMs: 180_000 },
  );

  const model =
    modelConfig.AI_GATEWAY_MODEL ?? modelConfig.OLLAMA_EXTRACTION_MODEL;
  await db
    .insert(entityDigests)
    .values({
      bookId: scope.bookId,
      entityId: page.topic.entityId,
      asOfChapter,
      status: output.status,
      portrait: output.portrait,
      inputHash,
      model,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [entityDigests.entityId, entityDigests.asOfChapter],
      set: {
        status: output.status,
        portrait: output.portrait,
        inputHash,
        model,
        updatedAt: new Date(),
      },
    });
  return { status: output.status, portrait: output.portrait, asOfChapter };
  }));
}

/**
 * Idempotent ensure for offline producers: skip when the stored row at this
 * exact milestone is already fresh by hash, otherwise generate and wait.
 */
export async function ensureEntityDigestFresh(
  db: Database,
  modelConfig: DigestModelConfig,
  scope: ReaderScope,
  page: ReaderEntityPage,
  asOfChapter: number,
): Promise<{ digest: EntityDigest; generated: boolean }> {
  const row = await readEntityDigest(db, page.topic.entityId, asOfChapter);
  if (
    row &&
    row.asOfChapter === asOfChapter &&
    row.inputHash === digestInputHash(digestInput(page, asOfChapter))
  ) {
    return {
      digest: { status: row.status, portrait: row.portrait, asOfChapter },
      generated: false,
    };
  }
  return {
    digest: await generateEntityDigest(db, modelConfig, scope, page, asOfChapter),
    generated: true,
  };
}
