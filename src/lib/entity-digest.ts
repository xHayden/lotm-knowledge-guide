import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  entityDigests,
  type ReaderEntityPage,
  type ReaderScope,
} from "@lotm/db";
import { structuredChat } from "@lotm/llm";
import { db } from "./database";
import { factsWindow } from "./facts-window";
import { gatewayIsConfigured, gatewayModelConfig } from "./gateway";

/**
 * The model-written prose of an entity page: a current status and an extended
 * character portrait, generated read-time through the Gateway and cached in
 * reader.entity_digests.
 *
 * Cache key = (entity, as_of_chapter) where as_of is the article's last
 * milestone at the viewed boundary — the article is identical for every
 * chapter between milestones, so the digest is too. The milestone alone is NOT
 * sufficient: claim adjudications change articles under an unchanged milestone
 * (1,287 adjudication rows existed in a 15-chapter corpus), so each row also
 * stores a hash of the exact input it was written from and regenerates in
 * place when the article has moved — rate-limited so two scopes that ever
 * disagreed about the input could not ping-pong paid regenerations.
 *
 * Spoiler safety is by construction: the input is the chapter-scoped
 * ReaderEntityPage the caller is already rendering, so a digest cannot contain
 * a fact the requesting reader could not see on the same page.
 *
 * Flag: READER_ENTITY_DIGEST default on, "0" restores the digest-less page.
 * Renders nothing without a Gateway key. This is the second documented
 * exception to "reader requests never call a language model".
 */

export interface EntityDigest {
  status: string;
  portrait: string;
  asOfChapter: number;
}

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
      "An extended portrait of the subject as a whole across everything known so far: who they are, how they have changed, what drives them, key relationships. 300-600 words, multiple paragraphs separated by blank lines. Plain prose, no headings, no lists, no Markdown.",
    ),
});

const digestSystemPrompt = [
  "You write reference prose for a spoiler-safe reader's guide to a novel.",
  "You are given everything the guide knows about one subject up to a stated chapter: a cumulative summary, its history over past chapters, per-chapter updates, recorded facts, relationships, and mentions. Facts carry an importance and an epistemic status.",
  "Write ONLY from the given material — no outside knowledge of the book, no speculation past the stated chapter. Where a fact's status is claimed, deduced, or rumored, qualify it in prose ('reportedly', 'by his own account') rather than asserting it flat.",
  "Entries marked { omitted: n } mean n recorded facts were elided for space; treat gaps as unknown, never as absence of events.",
  "No headings, no lists, no Markdown, no meta-commentary about the guide or the data.",
].join("\n");

/** Concurrent misses for one (entity, milestone) coalesce into one call. */
const inFlight = new Map<string, Promise<EntityDigest | null>>();
/** At most this many digest generations at once; over the cap the page simply
 * renders without a digest and the cache fills on a later visit. */
const maxConcurrentGenerations = 3;
let activeGenerations = 0;

/** A stale row younger than this is served as-is rather than regenerated, so
 * an input disagreement between two scopes cannot thrash paid calls. */
const regenerationCooldownMs = 60 * 60 * 1000;

export function entityDigestEnabled() {
  return (
    import.meta.env.READER_ENTITY_DIGEST !== "0" && gatewayIsConfigured()
  );
}

export async function getEntityDigest(
  scope: ReaderScope,
  page: ReaderEntityPage,
  asOfChapter: number,
): Promise<EntityDigest | null> {
  if (!entityDigestEnabled()) return null;
  if (!Number.isSafeInteger(asOfChapter) || asOfChapter < 1) return null;

  const entityId = page.topic.entityId;
  const input = digestInput(page, asOfChapter);
  const inputHash = createHash("sha256")
    .update(JSON.stringify(input))
    .digest("hex");

  const [row] = await db
    .select()
    .from(entityDigests)
    .where(
      and(
        eq(entityDigests.entityId, entityId),
        eq(entityDigests.asOfChapter, asOfChapter),
      ),
    )
    .limit(1);

  if (row) {
    const fresh = row.inputHash === inputHash;
    const cooling =
      Date.now() - row.updatedAt.getTime() < regenerationCooldownMs;
    if (fresh || cooling) {
      return { status: row.status, portrait: row.portrait, asOfChapter };
    }
  }

  const key = `${entityId}:${asOfChapter}`;
  const pending = inFlight.get(key);
  if (pending) return pending;
  if (activeGenerations >= maxConcurrentGenerations) {
    // Serve the stale row over nothing; a later visit regenerates.
    return row
      ? { status: row.status, portrait: row.portrait, asOfChapter }
      : null;
  }

  const generation = generate(scope, entityId, asOfChapter, input, inputHash)
    .catch((error) => {
      console.error("entity_digest_failed", error);
      return row
        ? { status: row.status, portrait: row.portrait, asOfChapter }
        : null;
    })
    .finally(() => {
      inFlight.delete(key);
      activeGenerations -= 1;
    });
  activeGenerations += 1;
  inFlight.set(key, generation);
  return generation;
}

/**
 * The exact serialized input the digest is written from — also the staleness
 * fingerprint, so it deliberately contains no scope-dependent values beyond
 * the milestone itself: page content between milestones is identical, which
 * is what keeps the hash stable across reader chapters.
 */
function digestInput(page: ReaderEntityPage, asOfChapter: number) {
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

async function generate(
  scope: ReaderScope,
  entityId: string,
  asOfChapter: number,
  input: ReturnType<typeof digestInput>,
  inputHash: string,
): Promise<EntityDigest> {
  const config = gatewayModelConfig();
  const output = await structuredChat(
    config,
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

  const model = config.AI_GATEWAY_MODEL;
  const values = {
    bookId: scope.bookId,
    entityId,
    asOfChapter,
    status: output.status,
    portrait: output.portrait,
    inputHash,
    model,
    updatedAt: new Date(),
  };
  await db
    .insert(entityDigests)
    .values(values)
    .onConflictDoUpdate({
      target: [entityDigests.entityId, entityDigests.asOfChapter],
      set: {
        status: values.status,
        portrait: values.portrait,
        inputHash,
        model,
        updatedAt: values.updatedAt,
      },
    });
  return { status: output.status, portrait: output.portrait, asOfChapter };
}
