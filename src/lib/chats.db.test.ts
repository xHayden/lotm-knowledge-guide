import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { books, createDatabase } from "@lotm/db";

/**
 * The ownership boundary, asserted against the real database.
 *
 * Every other test in the repo is pure; this one exists because the assertion
 * that matters — a second account seeing someone else's chat as NOTHING — was
 * only ever verified by hand, and the two-question resume race was found by an
 * adversarial review, not by a test. Skips itself when no local database is
 * reachable (the probe doubles as the FK-satisfying book lookup: chats.book_id
 * is a real FK, so a fabricated id cannot be used).
 */

const databaseUrl =
  process.env.DATABASE_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";

const probe = createDatabase(databaseUrl, { maxConnections: 2 });
const bookId: string | null = await probe.db
  .select({ id: books.id })
  .from(books)
  .limit(1)
  .then(
    (rows) => rows[0]?.id ?? null,
    () => null,
  );

vi.mock("./database", () => ({ db: probe.db }));
const { appendAssistantAnswer, appendMessage, createChat, getOwnedChat, listChats } =
  await import("./chats");
const { chats } = await import("@lotm/db");
const { eq } = await import("drizzle-orm");

const owner = randomUUID();
const stranger = randomUUID();
const createdChats: string[] = [];

describe.runIf(bookId !== null)("chat ownership against the real DB", () => {
  beforeAll(() => {
    expect(bookId).toBeTruthy();
  });

  afterAll(async () => {
    for (const id of createdChats) {
      await probe.db.delete(chats).where(eq(chats.id, id));
    }
    await probe.connection.end();
  });

  it("a chat is invisible to any other account", async () => {
    const chatId = await createChat({
      accountId: owner,
      bookId: bookId as string,
      question: "Who is Klein?",
      chapter: 3,
    });
    createdChats.push(chatId);

    const own = await getOwnedChat(owner, chatId);
    expect(own?.chat.id).toBe(chatId);
    expect(own?.messages).toHaveLength(1);

    // The boundary: for a stranger the chat does not exist — same shape as a
    // genuinely unknown id, never a permission error that confirms it is real.
    expect(await getOwnedChat(stranger, chatId)).toBeNull();
    expect(
      (await listChats(stranger)).some((chat) => chat.id === chatId),
    ).toBe(false);
  });

  it("stores an answer only for the question that is still newest", async () => {
    const chatId = await createChat({
      accountId: owner,
      bookId: bookId as string,
      question: "First question",
      chapter: 3,
    });
    createdChats.push(chatId);
    const first = await getOwnedChat(owner, chatId);
    const firstQuestionId = first!.messages[0]!.id;

    // A second tab asks before the first answer lands.
    const secondQuestionId = await appendMessage({
      chatId,
      role: "user",
      content: "Second question",
      chapter: 3,
    });

    // The slow first answer must NOT be stored under the second question.
    expect(
      await appendAssistantAnswer({
        chatId,
        answersMessageId: firstQuestionId,
        content: "Answer to the first",
        chapter: 3,
        sources: [],
        followUps: [],
        steps: [],
      }),
    ).toBe(false);

    // The answer to the actually-newest question stores fine.
    expect(
      await appendAssistantAnswer({
        chatId,
        answersMessageId: secondQuestionId as string,
        content: "Answer to the second",
        chapter: 3,
        sources: [],
        followUps: [],
        steps: [],
      }),
    ).toBe(true);

    const after = await getOwnedChat(owner, chatId);
    const roles = after!.messages.map((message) => message.role);
    expect(roles).toEqual(["user", "user", "assistant"]);
    expect(after!.messages.at(-1)!.content).toBe("Answer to the second");
  });

  it("racing identical answers store exactly once", async () => {
    const chatId = await createChat({
      accountId: owner,
      bookId: bookId as string,
      question: "Race me",
      chapter: 3,
    });
    createdChats.push(chatId);
    const questionId = (await getOwnedChat(owner, chatId))!.messages[0]!.id;

    const answer = (label: string) =>
      appendAssistantAnswer({
        chatId,
        answersMessageId: questionId,
        content: label,
        chapter: 3,
        sources: [],
        followUps: [],
        steps: [],
      });
    const results = await Promise.all([answer("A"), answer("B")]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const after = await getOwnedChat(owner, chatId);
    expect(after!.messages.filter((m) => m.role === "assistant")).toHaveLength(1);
  });
});

describe.runIf(bookId === null)("chat ownership (no database)", () => {
  it("skipped: local database unreachable", async () => {
    await probe.connection.end();
    expect(bookId).toBeNull();
  });
});
