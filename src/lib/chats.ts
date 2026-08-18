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
 * same repository calls that gate the rest of the guide.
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
  await db.insert(chatMessages).values({
    chatId: input.chatId,
    role: input.role,
    content: input.content,
    chapter: input.chapter,
    sources: input.sources ?? [],
    followUps: input.followUps ?? [],
    steps: input.steps ?? [],
  });
  await db
    .update(chats)
    .set({ updatedAt: new Date() })
    .where(eq(chats.id, input.chatId));
}

/**
 * The trailing question that has no answer yet — a chat created from the home
 * composer, or one whose answer was interrupted. Resuming from storage is what
 * makes a refresh mid-answer harmless.
 */
export function pendingQuestion(messages: readonly ChatMessage[]) {
  const last = messages.at(-1);
  return last?.role === "user" ? last.content : null;
}

/** Prior turns as the agent consumes them, oldest first, bounded. */
export function chatHistory(messages: readonly ChatMessage[], turns = 6) {
  return messages
    .slice(0, -1)
    .slice(-turns)
    .map((message) => ({ role: message.role, content: message.content }));
}
