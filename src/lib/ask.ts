import { z } from "zod";
import {
  getEntityPage,
  readerEntityPath,
  type ReaderScope,
  searchReaderKnowledge,
} from "@lotm/db";
import { structuredAgentChat } from "@lotm/llm";
import { db } from "./database";
import { embedSearchQuery } from "./embedding";
import { factsWindow } from "./facts-window";
import { gatewayIsConfigured, gatewayModelConfig, readerWriterConfig } from "./gateway";
import { getChapterRecap } from "./recaps";

/**
 * The reader's question, answered by an agent that can only see what the
 * reader can see.
 *
 * Spoiler safety is not re-implemented here and must not be: both tools are
 * the same chapter-scoped reader repository calls the search page and the
 * article page already make, so the model is physically unable to retrieve a
 * fact from a later chapter. The prompt handles voice and citation format;
 * the scope handles disclosure.
 */

const searchArgumentsSchema = z.object({
  query: z
    .string()
    .min(1)
    .max(200)
    .describe("Names or a phrase to look up, the way a reader would type it."),
});

const readArgumentsSchema = z.object({
  slug: z
    .string()
    .min(1)
    .max(200)
    .describe("The slug of an article returned by search_guide."),
});

const recapArgumentsSchema = z.object({
  chapter: z
    .number()
    .int()
    .min(1)
    .describe("The chapter number to recap. Must be one the reader has read."),
});

const askAnswerSchema = z.object({
  answer: z
    .string()
    .min(1)
    .describe(
      "Plain prose, no Markdown. Cite with bracketed numbers like [1] that index the sources array.",
    ),
  sources: z
    .array(
      z.object({
        slug: z.string(),
        name: z.string(),
      }),
    )
    // Roomier than the prompt asks for: an enthusiastic model citing eleven
    // sources should lose nothing — a hard cap of 8 failed the ENTIRE answer
    // with SOURCES:TOO_BIG after the model had already done the work.
    .max(24)
    .describe(
      "The articles the answer draws on, in citation order. At most eight.",
    ),
  followUps: z
    .array(z.string().min(1).max(90))
    .max(3)
    .describe(
      "Up to three short follow-up questions this guide can actually answer from what was just read. Empty when the lookups found nothing.",
    ),
});

const systemPrompt = [
  "You are the reference desk for a spoiler-safe Lord of the Mysteries guide.",
  "",
  "The reader is partway through the novel. Every tool you can call is already limited to the chapters they have read, so anything a tool returns is safe to repeat and anything it does not return is either unread or not in the guide. Never speculate past what the tools returned, never draw on outside knowledge of the series, and never hint that later material exists.",
  "",
  "Work by looking things up. For a question about a specific chapter — 'what happened in chapter 12', 'the chapter I just read' — call read_chapter_recap first; searching for chapter numbers finds nothing. Otherwise call search_guide to find the relevant articles, then read_article for the detail behind the ones that matter. Two or three lookups is usually enough; search again with different wording if the first attempt misses.",
  "",
  "Facts carry an importance and sometimes an epistemic status. Where a fact is claimed, deduced, or rumored, qualify it in your answer ('reportedly', 'she claims') instead of asserting it flat. A totalFactCount larger than the facts shown means you are seeing a window; treat gaps as unknown, not as nothing having happened.",
  "",
  "Then answer in plain prose — no Markdown, no headings, no bullet characters. Two short paragraphs at most. Attach a bracketed number to each claim, like [1], indexing the sources array in the order you first cite them. Cite only what you actually consulted: articles you read, or — for recap-grounded claims — the articles listed under 'appearing' in that recap.",
  "",
  "Finish with up to three follow-up questions the reader might ask next, each one you know this guide can answer from what you just read. Phrase them the way a reader would, under ten words.",
  "",
  "If the lookups turn up nothing, say plainly that the guide has nothing on it through the reader's current chapter. That is a complete answer; do not pad it, and offer no follow-ups.",
].join("\n");

export type AskStep = { tool: string; detail: string };

export interface AskAnswer {
  answer: string;
  sources: Array<{ name: string; chapter: number | null; href: string | null }>;
  followUps: string[];
}

export const askIsConfigured = gatewayIsConfigured;

function jsonSchemaParameters(schema: z.ZodType) {
  const { $schema: _schema, ...parameters } = z.toJSONSchema(schema);
  return parameters;
}

const tools = [
  {
    type: "function" as const,
    function: {
      name: "search_guide",
      description:
        "Search the guide's articles by name and meaning together. Returns the best matches with a short excerpt of each.",
      parameters: jsonSchemaParameters(searchArgumentsSchema),
    },
  },
  {
    type: "function" as const,
    function: {
      name: "read_article",
      description:
        "Read one article in full: its summary, the recorded facts with the chapter each was learned in, and its connections to other topics.",
      parameters: jsonSchemaParameters(readArgumentsSchema),
    },
  },
  {
    type: "function" as const,
    function: {
      name: "read_chapter_recap",
      description:
        "What happened in one specific chapter, in order. Use this FIRST for any question about a particular chapter ('what happened in the chapter I just read?'); article search cannot find chapters by number.",
      parameters: jsonSchemaParameters(recapArgumentsSchema),
    },
  },
];

export async function askGuide(
  scope: ReaderScope,
  question: string,
  history: Array<{ role: "user" | "assistant"; content: string }>,
  onStep: (step: AskStep) => void,
  options: {
    /**
     * Sources cited earlier in this stored conversation, so a follow-up can
     * re-cite what a previous turn already read without re-looking it up.
     * Seeded only at or below the current scope; the values came from the
     * repository when stored, never from the model.
     */
    priorSources?: ReadonlyArray<{
      name: string;
      chapter: number | null;
      href: string | null;
    }>;
  } = {},
): Promise<AskAnswer> {
  // Only a slug the reader's own scope actually returned may become a link, so
  // a misremembered slug degrades to an unlinked source rather than a 404. The
  // chapter comes from the same place, never from the model.
  const visited = new Map<string, number>();
  for (const source of options.priorSources ?? []) {
    const slug = source.href?.match(/^\/e\/([a-z0-9-]+)$/u)?.[1];
    if (
      slug &&
      !/^[0-9a-f]{8}-/u.test(slug) &&
      source.chapter !== null &&
      source.chapter <= scope.chapter
    ) {
      visited.set(slug, source.chapter);
    }
  }

  const executeTool = async (name: string, rawArguments: unknown) => {
    if (name === "search_guide") {
      const { query } = searchArgumentsSchema.parse(rawArguments);
      const embedding = await embedSearchQuery(query);
      const matches = await searchReaderKnowledge(db, scope, {
        query,
        embedding,
        limit: 8,
      });
      for (const match of matches) {
        visited.set(match.slug, match.firstKnownChapter);
      }
      return {
        results: matches.map((match) => ({
          slug: match.slug,
          name: match.name,
          kind: match.kind ?? null,
          firstKnownChapter: match.firstKnownChapter,
          excerpt: match.excerpt,
        })),
      };
    }

    if (name === "read_chapter_recap") {
      const { chapter } = recapArgumentsSchema.parse(rawArguments);
      if (chapter > scope.chapter) {
        return {
          available: false,
          note: `The reader has only read through Chapter ${scope.chapter}.`,
        };
      }
      const recap = await getChapterRecap(
        db,
        scope,
        chapter,
        readerWriterConfig(),
      );
      if (!recap) {
        return {
          available: false,
          note: "No recap could be produced for that chapter.",
        };
      }
      for (const mention of recap.mentions) {
        if (!visited.has(mention.slug)) visited.set(mention.slug, chapter);
      }
      return {
        available: true,
        chapter: recap.chapter,
        recap: recap.body,
        appearing: recap.mentions.map((mention) => ({
          name: mention.name,
          slug: mention.slug,
        })),
      };
    }

    const { slug } = readArgumentsSchema.parse(rawArguments);
    const page = await getEntityPage(db, scope, slug);
    if (!page) {
      return {
        found: false,
        note: "No such article is visible at this reader's chapter. Search again rather than guessing a slug.",
      };
    }
    visited.set(page.topic.slug, page.topic.firstKnownChapter);
    return {
      found: true,
      slug: page.topic.slug,
      name: page.topic.name,
      kind: page.topic.kind ?? null,
      firstKnownChapter: page.topic.firstKnownChapter,
      summary: page.summary,
      summaryChapter: page.summaryChapter,
      aliases: page.aliases.map((alias) => alias.name),
      // A window, not the record: head anchors the origin, criticals always
      // survive, the tail carries what is current, and elision markers say
      // where the gaps are. totalFactCount tells the model it is a window.
      totalFactCount: page.observations.length,
      facts: factsWindow(page.observations, 40).map((entry) =>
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
      // The per-chapter digest of what each chapter taught about this subject
      // — the one structure purpose-built for "what happened", which never
      // reached the model before. Arrives newest-first; presented ascending.
      byChapter: [...page.chapterUpdates]
        .slice(0, 15)
        .reverse()
        .map((update) => ({
          chapter: update.chapter,
          learned: update.items.map((item) => item.text),
        })),
      details: page.structuredDetails.slice(-25).map((detail) => ({
        chapter: detail.chapter,
        kind: detail.kind,
        text: detail.text,
      })),
      connections: [
        ...page.relationships.slice(0, 25).map((relationship) => ({
          predicate: relationship.predicate,
          direction: relationship.direction,
          relatedName: relationship.relatedTopic.name,
          relatedSlug: relationship.relatedTopic.slug,
          text: relationship.text,
          chapter: relationship.chapter,
        })),
        ...page.structuredConnections.slice(0, 15).map((connection) => ({
          predicate: connection.kind,
          direction: connection.direction,
          relatedName: connection.relatedTopic.name,
          relatedSlug: connection.relatedTopic.slug,
          text: connection.text,
          chapter: connection.chapter,
        })),
      ],
      // For thin evidence_fallback articles these mentions are the page's
      // only substance; without them the agent reported such entities as
      // having nothing recorded at all.
      mentionedIn: page.contextualMentions.slice(0, 10).map((mention) => ({
        chapter: mention.chapter,
        text: mention.text,
        about: mention.sourceTopic.name,
      })),
    };
  };

  const answer = await structuredAgentChat(
    gatewayModelConfig(),
    askAnswerSchema,
    [
      { role: "system", content: systemPrompt },
      ...history.map((turn) => ({
        role: turn.role,
        content: turn.content,
      })),
      {
        role: "user",
        content: `The reader has read through Chapter ${scope.chapter}.\n\nQuestion: ${question}`,
      },
    ],
    tools,
    executeTool,
    {
      // Enough turns for a search, a couple of reads, and a retry on a miss.
      maxTurns: 10,
      timeoutMs: 90_000,
      operation: "reader_ask",
      onTrace: (event) => {
        if (event.phase !== "assistant") return;
        for (const call of event.toolCalls) {
          onStep({
            tool: call.function.name,
            detail: toolCallDetail(call.function.name, call.function.arguments),
          });
        }
      },
    },
  );

  return {
    answer: answer.answer,
    sources: answer.sources.map((source) => {
      const seen = visited.get(source.slug);
      return {
        name: source.name,
        chapter: seen ?? null,
        href: seen !== undefined ? readerEntityPath(source.slug) : null,
      };
    }),
    followUps: answer.followUps,
  };
}

/** The human-readable half of a step chip: what the agent is looking up. */
function toolCallDetail(name: string, rawArguments: unknown): string {
  let parsed: unknown = rawArguments;
  if (typeof rawArguments === "string") {
    try {
      parsed = JSON.parse(rawArguments);
    } catch {
      return "";
    }
  }
  if (!parsed || typeof parsed !== "object") return "";
  const record = parsed as Record<string, unknown>;
  const value = name === "search_guide" ? record.query : record.slug;
  return typeof value === "string" ? value.slice(0, 120) : "";
}
