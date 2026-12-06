import type { APIRoute } from "astro";
import { z } from "zod";
import { askGuide, askIsConfigured, type AskStep } from "@/lib/ask";
import {
  appendAssistantAnswer,
  appendMessage,
  chatHistory,
  getOwnedChat,
  pendingMessage,
} from "@/lib/chats";
import { readerScope } from "@/lib/database";

/**
 * The ask console's transport: newline-delimited JSON, one event per line.
 *
 * The agent's lookups are the slowest part of an answer and the most
 * reassuring thing to show, so each tool call is emitted as it starts rather
 * than held back until the prose is ready.
 *
 * Asking requires an account, and every exchange belongs to a stored chat.
 * Prior turns are therefore read FROM THE DATABASE and never taken from the
 * request: a client that can invent prior assistant turns can invent what the
 * guide already "said".
 *
 * Events:
 * - `step`    the agent started a lookup (`tool`, `detail`)
 * - `answer`  the finished prose, its cited sources, and follow-up questions
 * - `error`   a terminal failure; nothing follows it
 */

const askEnv: Record<string, string | undefined> =
  (import.meta as { env?: Record<string, string | undefined> }).env ??
  process.env;

const askRequestSchema = z.object({
  /** Absent on a resumed chat, where the question is already stored. */
  question: z.string().trim().min(1).max(500).optional(),
  chatId: z.uuid().optional(),
});

export const POST: APIRoute = async ({ request, locals }) => {
  if (!askIsConfigured()) {
    return json(
      {
        error:
          "Asking is unavailable: this deployment has no AI_GATEWAY_API_KEY configured.",
      },
      503,
    );
  }

  const parsed = askRequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return json({ error: "Ask a question of 500 characters or fewer." }, 400);
  }

  // Asking requires an account. The model is the expensive part of this site
  // and every answer is stored against a conversation, so there is no anonymous
  // path to run it. Definitive and free: no lookup below can change the answer.
  const account = locals.account;
  if (!account) return json({ error: "Sign in to ask the guide." }, 401);
  const chatId = parsed.data.chatId ?? null;

  const scope = await readerScope(locals.reader.chapter);
  let question = parsed.data.question ?? null;
  let history: Array<{ role: "user" | "assistant"; content: string }> = [];
  // The exact user turn this run answers — the answer binds to it, so a
  // racing second run cannot store a reply under the wrong question.
  let answersMessageId: string | null = null;
  let priorSources: Array<{
    name: string;
    chapter: number | null;
    href: string | null;
  }> = [];

  if (chatId) {
    const owned = await getOwnedChat(account.id, chatId);
    // A chat belonging to someone else is reported exactly as one that does
    // not exist. The response must not confirm that an id is real.
    if (!owned) return json({ error: "That conversation was not found." }, 404);
    // Turns stored at a later chapter (the reader has since moved back) stay in
    // the transcript but never reach a new answer: they carry what that later
    // scope could see. READER_ASK_HISTORY_GATED=0 restores the ungated history.
    const historyThrough =
      askEnv.READER_ASK_HISTORY_GATED === "0"
        ? Number.POSITIVE_INFINITY
        : scope.chapter;
    priorSources = owned.messages.flatMap((message) =>
      message.role === "assistant" && message.chapter <= historyThrough
        ? message.sources
        : [],
    );

    if (question) {
      answersMessageId = await appendMessage({
        chatId,
        role: "user",
        content: question,
        chapter: scope.chapter,
      });
      history = chatHistory([...owned.messages, {
        id: "pending",
        role: "user" as const,
        content: question,
        sources: [],
        followUps: [],
        steps: [],
        chapter: scope.chapter,
      }], undefined, historyThrough);
    } else {
      // Resume: the question is the trailing unanswered turn.
      const pending = pendingMessage(owned.messages);
      if (!pending) {
        return json({ error: "That conversation has nothing to answer." }, 400);
      }
      question = pending.content;
      answersMessageId = pending.id;
      history = chatHistory(owned.messages, undefined, historyThrough);
    }
  }

  if (!question) {
    return json({ error: "Ask a question of 500 characters or fewer." }, 400);
  }

  const asked = question;
  const encoder = new TextEncoder();

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          closed = true;
        }
      };

      const steps: AskStep[] = [];
      try {
        const answer = await askGuide(
          scope,
          asked,
          history,
          (step) => {
            steps.push(step);
            send({ type: "step", ...step });
          },
          { priorSources },
        );
        if (chatId && answersMessageId) {
          // Stored with the sources, follow-ups, and trace as shown — but
          // only if the question this run answered is still the newest turn.
          // A racing run that already moved the conversation wins; this
          // client still receives its answer, it is just not recorded twice.
          const stored = await appendAssistantAnswer({
            chatId,
            answersMessageId,
            content: answer.answer,
            chapter: scope.chapter,
            sources: answer.sources,
            followUps: answer.followUps,
            steps,
          });
          if (!stored) console.warn("reader_ask_answer_not_stored", chatId);
        }
        send({ type: "answer", ...answer });
      } catch (error) {
        // The failure codes are operator vocabulary (AI_GATEWAY_CHAT_TIMEOUT
        // and friends). Log them, show the reader a sentence.
        console.error("reader_ask_failed", error);
        send({
          type: "error",
          message:
            "That question could not be answered just now. Try asking again.",
        });
      } finally {
        closed = true;
        try {
          controller.close();
        } catch {
          // Already closed by the client disconnecting.
        }
      }
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      // Reader-scoped: the same privacy rules as every other reader response.
      "Cache-Control": "private, no-store, max-age=0",
      "X-Accel-Buffering": "no",
      Vary: "Cookie",
    },
  });
};

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store, max-age=0",
      Vary: "Cookie",
    },
  });
}
