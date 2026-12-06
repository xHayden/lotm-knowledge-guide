import { and, asc, desc, eq } from "drizzle-orm";
import { chatMessages, chats } from "@lotm/db";
import { db } from "./database";
import type { AskAnswer, AskStep } from "./ask";

/**
 * Stored conversations.
 *
 * Ownership is the whole permission model: every read takes the account id and
 * filters on it in the query, so a chat that is not yours is indistinguishable
 * from one that does not exist. Nothing here trusts an id from the client on
 * its own.
 *
 * Chapter gating is untouched by any of this. A stored chat is a transcript,
 * not a capability: re-opening one shows the text that was written at the time,
 * and every NEW answer is re-gated against the reader's current chapter by the
 * same repository calls that gate the rest of the guide. Only turns stored at
 * or below that chapter are fed back to the agent as history (`chatHistory`).
 */

export interface ChatSummary {
  id: string;
  title: string;
  chapter: number;
  updatedAt: Date;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources: AskAnswer["sources"];
  followUps: string[];
  steps: AskStep[];
  chapter: number;
}

/** Chats are titled by their opening question, trimmed to a readable length. */
export function chatTitle(question: string) {
  const cleaned = question.replace(/\s+/gu, " ").trim();
  return cleaned.length > 80 ? `${cleaned.slice(0, 79)}…` : cleaned;
}

/**
 * Opens a conversation with its first question already stored, so the chat's
 * own page produces the answer and a refresh mid-answer resumes.
 *
 * Both writes are one transaction. Split, a failure on the second leaves a
 * titled chat with no question in it — a conversation the reader can open but
 * which can never answer itself, and which no path repairs.
 */
export async function createChat(input: {
  accountId: string;
  bookId: string;
  question: string;
  chapter: number;
}) {
  return db.transaction(async (transaction) => {
    const [chat] = await transaction
      .insert(chats)
      .values({
        accountId: input.accountId,
        bookId: input.bookId,
        title: chatTitle(input.question),
        chapter: input.chapter,
      })
      .returning({ id: chats.id });
    if (!chat) throw new Error("CHAT_CREATE_FAILED");
    await transaction.insert(chatMessages).values({
      chatId: chat.id,
      role: "user",
      content: input.question,
      chapter: input.chapter,
      sources: [],
      followUps: [],
      steps: [],
    });
    return chat.id;
  });
}

export async function listChats(accountId: string, limit = 50) {
  return db
    .select({
      id: chats.id,
      title: chats.title,
      chapter: chats.chapter,
      updatedAt: chats.updatedAt,
    })
    .from(chats)
    .where(eq(chats.accountId, accountId))
    .orderBy(desc(chats.updatedAt))
    .limit(limit);
}

/** The chat and its turns, or null when it is not this account's. */
export async function getOwnedChat(accountId: string, chatId: string) {
  const [chat] = await db
    .select({
      id: chats.id,
      title: chats.title,
      chapter: chats.chapter,
    })
    .from(chats)
    .where(and(eq(chats.id, chatId), eq(chats.accountId, accountId)))
    .limit(1);
  if (!chat) return null;

  const rows = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.chatId, chatId))
    .orderBy(asc(chatMessages.createdAt), asc(chatMessages.id));

  const messages: ChatMessage[] = rows.map((row) => ({
    id: row.id,
    role: row.role,
    content: row.content,
    sources: row.sources ?? [],
    followUps: row.followUps ?? [],
    steps: row.steps ?? [],
    chapter: row.chapter,
  }));
  return { chat, messages };
}

export async function appendMessage(input: {
  chatId: string;
  role: "user" | "assistant";
  content: string;
  chapter: number;
  sources?: AskAnswer["sources"];
  followUps?: string[];
  steps?: AskStep[];
}) {
  const [row] = await db
    .insert(chatMessages)
    .values({
      chatId: input.chatId,
      role: input.role,
      content: input.content,
      chapter: input.chapter,
      sources: input.sources ?? [],
      followUps: input.followUps ?? [],
      steps: input.steps ?? [],
    })
    .returning({ id: chatMessages.id });
  await db
    .update(chats)
    .set({ updatedAt: new Date() })
    .where(eq(chats.id, input.chatId));
  return row?.id ?? null;
}

/**
 * Store the answer to ONE SPECIFIC question, or store nothing.
 *
 * The naive "insert unless the last turn is already an assistant" check fails
 * the audited two-tab race: with [Q1, Q2] both pending, answer A1 landed under
 * Q2 (misattributed) and A2 was silently dropped — leaving a question that
 * could never be answered, since resume only fires when the transcript ends on
 * a user turn. Identity fixes what role could not: the answer is stored only
 * if the message it answers is STILL the newest turn, checked under a lock on
 * the chat row so two racers serialize.
 *
 * Returns false when someone else moved the conversation first; the caller
 * still streams its answer to its own client, it just does not record it.
 */
export async function appendAssistantAnswer(input: {
  chatId: string;
  answersMessageId: string;
  content: string;
  chapter: number;
  sources: AskAnswer["sources"];
  followUps: string[];
  steps: AskStep[];
}): Promise<boolean> {
  return db.transaction(async (transaction) => {
    await transaction
      .select({ id: chats.id })
      .from(chats)
      .where(eq(chats.id, input.chatId))
      .for("update");
    const [newest] = await transaction
      .select({ id: chatMessages.id })
      .from(chatMessages)
      .where(eq(chatMessages.chatId, input.chatId))
      .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
      .limit(1);
    if (newest?.id !== input.answersMessageId) return false;
    await transaction.insert(chatMessages).values({
      chatId: input.chatId,
      role: "assistant",
      content: input.content,
      chapter: input.chapter,
      sources: input.sources,
      followUps: input.followUps,
      steps: input.steps,
    });
    await transaction
      .update(chats)
      .set({ updatedAt: new Date() })
      .where(eq(chats.id, input.chatId));
    return true;
  });
}

/**
 * The trailing question that has no answer yet — a chat created from the home
 * composer, or one whose answer was interrupted. Resuming from storage is what
 * makes a refresh mid-answer harmless.
 */
export function pendingQuestion(messages: readonly ChatMessage[]) {
  return pendingMessage(messages)?.content ?? null;
}

/** The trailing unanswered turn itself — identity for the answer to bind to. */
export function pendingMessage(messages: readonly ChatMessage[]) {
  const last = messages.at(-1);
  return last?.role === "user" ? { id: last.id, content: last.content } : null;
}

// Astro's import.meta.env first, then the process environment (tests, scripts).
const askHistoryFlag = () =>
  (import.meta as { env?: Record<string, string | undefined> }).env
    ?.READER_ASK_HISTORY_GATED ?? process.env.READER_ASK_HISTORY_GATED;

/**
 * The highest chapter whose stored turns a new answer at `readerChapter` may
 * draw on or act on. A reader can move their progress back, and a turn stored
 * at a later chapter holds what that later scope could see — its text, cited
 * sources, model-written follow-ups and an unanswered question alike. Those
 * turns stay visible in the transcript (it is a record, not a capability) but
 * never feed, resume or seed a new answer. READER_ASK_HISTORY_GATED=0 restores
 * the ungated behavior.
 */
export function askHistoryThrough(readerChapter: number) {
  return askHistoryFlag() === "0"
    ? Number.POSITIVE_INFINITY
    : readerChapter;
}

/** What a new answer at `readerChapter` may take from a stored chat. */
export function gatedAskInputs(
  messages: readonly ChatMessage[],
  readerChapter: number,
) {
  const through = askHistoryThrough(readerChapter);
  const last = messages.at(-1);
  const trailingQuestion = last?.role === "user" ? last : undefined;
  return {
    through,
    /** Sources cited by turns at or below the bound, for re-citation. */
    priorSources: messages.flatMap((message) =>
      message.role === "assistant" && message.chapter <= through
        ? message.sources
        : [],
    ),
    /** The unanswered trailing question, only if it was asked within the bound. */
    pending:
      trailingQuestion && trailingQuestion.chapter <= through
        ? { id: trailingQuestion.id, content: trailingQuestion.content }
        : null,
    /** An unanswered question exists but was asked above the bound. */
    pendingAboveBound: Boolean(trailingQuestion && trailingQuestion.chapter > through),
  };
}

/** Follow-up chips a reader at the bound may click: none from a later turn. */
export function actionableFollowUps(message: ChatMessage, through: number) {
  return message.chapter <= through ? message.followUps : [];
}

/**
 * Prior turns as the agent consumes them, oldest first, bounded.
 *
 * Assistant turns carry a compact trailer naming the articles they consulted:
 * without it the agent forgets what it already read and either re-searches
 * everything on each follow-up or answers from prose with no way to re-cite.
 *
 * `throughChapter` is the reader's current chapter. A turn stored at a later
 * chapter (the reader has since moved their progress back) holds what that
 * later scope could see, so it stays in the transcript but never reaches a new
 * answer. The trailing question is removed first, so a filtered turn cannot
 * shift which message counts as the one being answered. Omitting the bound is
 * the former behavior (READER_ASK_HISTORY_GATED=0).
 */
export function chatHistory(
  messages: readonly ChatMessage[],
  turns = 6,
  throughChapter = Number.POSITIVE_INFINITY,
) {
  return messages
    .slice(0, -1)
    .filter((message) => message.chapter <= throughChapter)
    .slice(-turns)
    .map((message) => {
      const consulted =
        message.role === "assistant" && message.sources.length > 0
          ? `\n[consulted: ${message.sources.map((source) => source.name).join(", ")}]`
          : "";
      return { role: message.role, content: `${message.content}${consulted}` };
    });
}
