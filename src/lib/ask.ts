import { z } from "zod";
import {
  getEntityPage,
  readerEntityPath,
  type ReaderScope,
  searchReaderKnowledge,
} from "@lotm/db";
import { defaultAIGatewayModel, structuredAgentChat } from "@lotm/llm";
import { db } from "@/lib/database";
import { embedSearchQuery } from "@/lib/embedding";
import runtimeDefaults from "../../config/runtime-defaults.json";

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
    .max(8)
    .describe("The articles the answer draws on, in citation order."),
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
  "Work by looking things up. Call search_guide to find the relevant articles, then read_article for the detail behind the ones that matter. Two or three lookups is usually enough; search again with different wording if the first attempt misses.",
  "",
  "Then answer in plain prose — no Markdown, no headings, no bullet characters. Two short paragraphs at most. Attach a bracketed number to each claim, like [1], indexing the sources array in the order you first cite them. Only cite articles you actually read.",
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

/** Mirrors src/lib/embedding.ts: env first, shared runtime defaults after. */
function askModelConfig() {
  return {
    // Pinned to the Gateway rather than following LLM_CHAT_PROVIDER: a reader
    // is waiting on this response, and the local extraction model that serves
    // ingestion is far too slow to hold a conversation.
    LLM_CHAT_PROVIDER: "vercel-ai-gateway" as const,
    AI_GATEWAY_API_KEY: import.meta.env.AI_GATEWAY_API_KEY,
    AI_GATEWAY_MODEL:
      import.meta.env.AI_GATEWAY_MODEL ?? defaultAIGatewayModel,
    AI_GATEWAY_REASONING_EFFORT: "low" as const,
    OLLAMA_BASE_URL:
      import.meta.env.OLLAMA_BASE_URL ?? runtimeDefaults.ollamaBaseUrl,
    OLLAMA_EXTRACTION_MODEL:
      import.meta.env.OLLAMA_EXTRACTION_MODEL ??
      runtimeDefaults.extractionModel,
    OLLAMA_VISION_MODEL:
      import.meta.env.OLLAMA_VISION_MODEL ?? runtimeDefaults.visionModel,
    OLLAMA_EMBEDDING_MODEL:
      import.meta.env.OLLAMA_EMBEDDING_MODEL ?? runtimeDefaults.embeddingModel,
    OLLAMA_EMBEDDING_DIMENSIONS: Number.parseInt(
      import.meta.env.OLLAMA_EMBEDDING_DIMENSIONS ??
        String(runtimeDefaults.embeddingDimensions),
      10,
    ),
  };
}

export function askIsConfigured() {
  return Boolean(import.meta.env.AI_GATEWAY_API_KEY?.trim());
}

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
];

export async function askGuide(
  scope: ReaderScope,
  question: string,
  history: Array<{ role: "user" | "assistant"; content: string }>,
  onStep: (step: AskStep) => void,
): Promise<AskAnswer> {
  // Only a slug the reader's own scope actually returned may become a link, so
  // a misremembered slug degrades to an unlinked source rather than a 404. The
  // chapter and the entity id come from the same place, never from the model.
  //
  // Citations are stored with a conversation and outlive the naming they were
  // written under, so they link by id rather than by the name-derived slug,
  // which moves as the corpus grows.
  const visited = new Map<string, { chapter: number; entityId: string }>();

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
        visited.set(match.slug, {
          chapter: match.firstKnownChapter,
          entityId: match.entityId,
        });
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

    const { slug } = readArgumentsSchema.parse(rawArguments);
    const page = await getEntityPage(db, scope, slug);
    if (!page) {
      return {
        found: false,
        note: "No such article is visible at this reader's chapter. Search again rather than guessing a slug.",
      };
    }
    visited.set(page.topic.slug, {
      chapter: page.topic.firstKnownChapter,
      entityId: page.topic.entityId,
    });
    return {
      found: true,
      slug: page.topic.slug,
      name: page.topic.name,
      kind: page.topic.kind ?? null,
      firstKnownChapter: page.topic.firstKnownChapter,
      summary: page.summary,
      keyPoints: page.keyPoints,
      aliases: page.aliases.map((alias) => alias.name),
      // Bounded: an article's long tail of minor observations costs prompt
      // budget without changing the answer.
      facts: page.observations.slice(0, 40).map((observation) => ({
        chapter: observation.chapter,
        text: observation.text,
      })),
      connections: page.relationships.slice(0, 25).map((relationship) => ({
        predicate: relationship.predicate,
        direction: relationship.direction,
        relatedName: relationship.relatedTopic.name,
        relatedSlug: relationship.relatedTopic.slug,
        text: relationship.text,
      })),
    };
  };

  const answer = await structuredAgentChat(
    askModelConfig(),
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
        chapter: seen?.chapter ?? null,
        href: seen ? readerEntityPath(source.slug) : null,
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
