import { createHash } from "node:crypto";
import { and, desc, eq, lte } from "drizzle-orm";
import { z } from "zod";
import {
  entityDigests,
  getEntityPageForEntity,
  readerChapterSchema,
  type Database,
  type ReaderEntityPage,
  type ReaderScope,
} from "@lotm/db";
import { chatModelIdentity, structuredChat } from "@lotm/llm";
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
 * when the serialized input moves.
 *
 * Spoiler safety: a digest stored at milestone M is served to every reader
 * from chapter M until the next milestone, so it is always written (and its
 * freshness hashed) from the article AS OF M — see digestSourcePage — never
 * from the later scope that happened to request it.
 */

export interface EntityDigest {
  status: string;
  portrait: string;
  asOfChapter: number;
}

export type DigestModelConfig = Parameters<typeof structuredChat>[0];

const legacyDigestSchema = z.object({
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

const evidenceProportionalDigestSchema = z.object({
  status: z.string().min(1).describe(
    "A concise account of the subject's latest known situation or defining property. One sentence is sufficient when little is known; use more only for supported information. Plain prose.",
  ),
  portrait: z.string().min(1).describe(
    "A grounded summary of this subject across the supplied material. Match length to the available information: one sentence can fully describe a sparse subject; a richly documented subject warrants several paragraphs covering its development and important relationships. Preserve uncertainty. No minimum word count, padding, headings, lists, or Markdown.",
  ),
});

export function digestWritingContract(
  evidenceProportional = digestEvidenceLengthEnabled(),
) {
  return evidenceProportional
    ? {
        schema: evidenceProportionalDigestSchema,
        systemPrompt: `${digestSystemPrompt}\nLet the supplied evidence determine length. Do not invent motivations, developments, relationships, or a present situation to fill a template. A sparse subject needs only its supported distinguishing information; a rich subject still needs a useful synthesis of its important history and relationships. Do not pad with statements about missing records or repeat the same fact to reach a length target.`,
      }
    : { schema: legacyDigestSchema, systemPrompt: digestSystemPrompt };
}

function digestEvidenceLengthEnabled() {
  return ((import.meta as { env?: Record<string, string | undefined> }).env?.READER_DIGEST_EVIDENCE_LENGTH
    ?? process.env.READER_DIGEST_EVIDENCE_LENGTH) !== "0";
}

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

export function digestInputHash(
  input: ReturnType<typeof digestInput>,
  evidenceProportional = digestEvidenceLengthEnabled(),
) {
  const contract = digestWritingContract(evidenceProportional);
  // All producers share this fingerprint. The 0 arm retains the historical
  // input-only hash; a new writing contract cannot reuse an old digest as fresh.
  const value = evidenceProportional
    ? { input, systemPrompt: contract.systemPrompt, schema: z.toJSONSchema(contract.schema) }
    : input;
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/**
 * The article a digest at `asOfChapter` is written from: the page as of that
 * milestone. Contextual mentions, names and related-topic names can change
 * after the article's last milestone without moving it, so a page loaded at a
 * later reader scope may contain text a reader at the milestone cannot see.
 * (The Chapter 1 Tingen digest once cited a Chapter 2 mention this way.)
 * Returns null when the entity has no visible name at the milestone.
 */
export async function digestSourcePage(
  db: Database,
  scope: ReaderScope,
  page: ReaderEntityPage,
  asOfChapter: number,
): Promise<ReaderEntityPage | null> {
  if (scope.chapter === asOfChapter) return page;
  return getEntityPageForEntity(
    db,
    { ...scope, chapter: readerChapterSchema.parse(asOfChapter) },
    page.topic.entityId,
  );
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
  const source = await digestSourcePage(db, scope, page, asOfChapter);
  if (!source) throw new Error("READER_DIGEST_MILESTONE_PAGE_UNAVAILABLE");
  return auditScope({ context: { book: scope.bookSlug, bookId: scope.bookId, entityId: page.topic.entityId, chapter: asOfChapter } },
    () => auditOperation("reader_entity_digest", { page: source, asOfChapter }, async () => {
  const input = digestInput(source, asOfChapter);
  const inputHash = digestInputHash(input);
  const contract = digestWritingContract();
  const identity = chatModelIdentity(modelConfig);
  const localNoThink = ((import.meta as { env?: Record<string, string | undefined> }).env?.READER_DIGEST_LOCAL_NO_THINK
    ?? process.env.READER_DIGEST_LOCAL_NO_THINK) !== "0";
  const output = await structuredChat(
    modelConfig,
    contract.schema,
    [
      { role: "system", content: contract.systemPrompt },
      {
        role: "user",
        content: `Everything known about "${input.name}" through Chapter ${asOfChapter}:\n${JSON.stringify(input)}`,
      },
    ],
    {
      operation: "entity_digest", numPredict: 4096, timeoutMs: 180_000,
      think: identity.provider === "ollama" && localNoThink ? false : "low",
    },
  );

  const model = identity.model;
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
  const source = row?.asOfChapter === asOfChapter
    ? await digestSourcePage(db, scope, page, asOfChapter)
    : null;
  if (
    row &&
    source &&
    row.asOfChapter === asOfChapter &&
    row.inputHash === digestInputHash(digestInput(source, asOfChapter))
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
