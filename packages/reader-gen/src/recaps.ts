import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  chapterRecaps,
  documents,
  getMentionedReaderTopics,
  resolveReaderScope,
  sourceBlocks,
  type Database,
  type ReaderScope,
} from "@lotm/db";
import { structuredChat } from "@lotm/llm";
import { auditScope, auditOperation } from "@lotm/llm/audit";

/**
 * Stored chapter recaps: what happened in Chapter N, written once from the
 * chapter's own text and cached forever (the text never changes).
 *
 * THE SPOILER GATE LIVES HERE AND ONLY HERE. The source tables this reads
 * (source.documents / source_blocks) are not reader-scoped, and the recap
 * table itself holds whatever was generated — so this module is the single
 * authority that refuses any chapter above the caller's reader scope, and it
 * exposes no scope-less generator. The backfill script inherits the same clamp
 * by resolving its scope through resolveReaderScope.
 *
 * The model config is injected rather than read from the environment so the
 * same implementation serves Astro requests (import.meta.env) and the backfill
 * script (process.env) without two copies of the generation logic.
 */

const recapSchema = z.object({
  recap: z
    .string()
    .min(100)
    .describe(
      "A faithful recap of this one chapter: 150-400 words of plain prose, events in order, characters and places named exactly as the text names them. No headings, no lists, no Markdown, no reference to other chapters.",
    ),
});

const recapSystemPrompt = [
  "You write chapter recaps for a spoiler-safe reader's guide to a novel.",
  "You are given the complete text of one chapter. Recap THIS chapter only: what happens, in order, naming characters and places exactly as the text names them.",
  "150-400 words of plain prose. No headings, no lists, no Markdown. Do not mention chapter numbers, other chapters, or anything not in the given text. Do not interpret or foreshadow; recount.",
].join("\n");

export interface ChapterRecap {
  chapter: number;
  body: string;
  mentions: Array<{ entityId: string; slug: string; name: string }>;
}

export type RecapModelConfig = Parameters<typeof structuredChat>[0];

/** Concurrent misses for one chapter coalesce into one generation. */
const inFlight = new Map<string, Promise<ChapterRecap | null>>();

export async function getChapterRecap(
  db: Database,
  scope: ReaderScope,
  requestedChapter: number,
  modelConfig: RecapModelConfig | null,
): Promise<ChapterRecap | null> {
  const chapter = Math.trunc(requestedChapter);
  // The gate: never a chapter the reader has not reached. scope.chapter is
  // itself clamped to the book's reader boundary at construction.
  if (!Number.isSafeInteger(chapter) || chapter < 1 || chapter > scope.chapter) {
    return null;
  }

  const existing = await readRecap(db, scope.bookId, chapter);
  if (existing) return existing;
  if (!modelConfig) return null;

  const key = `${scope.bookId}:${chapter}`;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const generation = generateRecap(db, scope, chapter, modelConfig).finally(
    () => inFlight.delete(key),
  );
  inFlight.set(key, generation);
  return generation;
}

async function readRecap(db: Database, bookId: string, chapter: number) {
  const [row] = await db
    .select({
      chapter: chapterRecaps.chapter,
      body: chapterRecaps.body,
      mentions: chapterRecaps.mentions,
    })
    .from(chapterRecaps)
    .where(
      and(eq(chapterRecaps.bookId, bookId), eq(chapterRecaps.chapter, chapter)),
    )
    .limit(1);
  if (!row) return null;
  return { chapter: row.chapter, body: row.body, mentions: row.mentions ?? [] };
}

async function generateRecap(
  db: Database,
  scope: ReaderScope,
  chapter: number,
  modelConfig: RecapModelConfig,
): Promise<ChapterRecap | null> {
  return auditScope({ context: { book: scope.bookSlug, bookId: scope.bookId, chapter } },
    () => auditOperation("reader_chapter_recap", { chapter }, async () => {
  const blocks = await db
    .select({ text: sourceBlocks.exactText })
    .from(sourceBlocks)
    .innerJoin(documents, eq(documents.id, sourceBlocks.documentId))
    .where(
      and(
        eq(documents.bookId, scope.bookId),
        eq(documents.kind, "chapter"),
        eq(documents.canonicalChapter, chapter),
        eq(documents.parseState, "parsed"),
        eq(sourceBlocks.kind, "paragraph"),
      ),
    )
    .orderBy(asc(sourceBlocks.order));
  const text = blocks.map((block) => block.text).join("\n\n").trim();
  if (!text) return null;

  const { recap } = await structuredChat(
    modelConfig,
    recapSchema,
    [
      { role: "system", content: recapSystemPrompt },
      { role: "user", content: text },
    ],
    { operation: "chapter_recap", timeoutMs: 180_000 },
  );

  // Mentions resolved against a scope pinned to THIS chapter, so a recap
  // stored at chapter N can never carry a later-visible designation.
  const recapScope = await resolveReaderScope(db, scope.bookSlug, chapter);
  const mentions = recapScope
    ? (await getMentionedReaderTopics(db, recapScope, [recap])).map((topic) => ({
        entityId: topic.entityId,
        slug: topic.slug,
        name: topic.name,
      }))
    : [];

  const model =
    modelConfig.AI_GATEWAY_MODEL ?? modelConfig.OLLAMA_EXTRACTION_MODEL;
  await db
    .insert(chapterRecaps)
    .values({ bookId: scope.bookId, chapter, body: recap, mentions, model })
    .onConflictDoNothing({
      target: [chapterRecaps.bookId, chapterRecaps.chapter],
    });
  // Another writer may have won the race; the stored row is the truth.
  return readRecap(db, scope.bookId, chapter);
  }));
}
