import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { books } from "@lotm/db";
import {
  assertScratchDatabase,
  openScratchDatabase,
} from "@lotm/db/test-support/live-database";
import { eq } from "drizzle-orm";

/**
 * The ownership boundary, asserted against a live Postgres.
 *
 * This suite exists because the assertion that matters (a second account
 * seeing someone else's chat as NOTHING) was only ever verified by hand, and
 * the two-question resume race was found by an adversarial review, not by a
 * test.
 *
 * Opt-in only: point CHATS_TEST_DATABASE_URL at a local scratch database with
 * migrations applied. The shared guard (`@lotm/db/test-support/live-database`)
 * refuses `postgres`, run, legacy, restore and context-replay databases, a URL
 * with a query string, and any database that already holds a chat, knowledge
 * or run bookkeeping, before this suite writes anything. The suite never
 * reaches whatever DATABASE_URL names: `./database` is replaced, and every
 * query `./chats` makes refuses until the guard has passed.
 *
 * The rows are committed, then deleted. A rolled-back transaction cannot hold
 * these cases: `now()` is fixed for a whole transaction, so two questions
 * asked in one transaction tie and "newest" falls to their random ids, and the
 * race needs two sessions that both see the chat. So the suite creates its own
 * invented book after the guard passes, deletes it at the end (its chats and
 * turns cascade), and asserts the database passes the guard again. A crash in
 * between leaves chats behind, and every guarded suite then refuses the
 * database. Give the suite its own scratch database: while it runs, other
 * guarded suites would refuse a shared one.
 */

// Where `./chats` sends its queries: null, and refusing, until the guard passes.
const route = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("./database", () => ({
  get db() {
    if (route.db === null) throw new Error("CHATS_TEST_DATABASE_NOT_GUARDED");
    return route.db;
  },
}));
const { appendAssistantAnswer, appendMessage, createChat, getOwnedChat, listChats } =
  await import("./chats");

/** The only way this suite opens a database. Two sessions, for the race. */
const openChatsDatabase = (url: string) =>
  openScratchDatabase(url, { maxConnections: 2 });

describe("chat suite database guard (no database)", () => {
  // Invented credentials on a closed local port: if the guard ever let one of
  // these through, the error would be a connection failure, not the refusal.
  const endpoint = "postgresql://invented:invented-secret@127.0.0.1:9";

  it.each([
    ["the live database", `${endpoint}/postgres`],
    ["a closed-loop run database", `${endpoint}/lotm_batched_closed_loop_20261206h`],
    ["a legacy run database", `${endpoint}/lotm_legacy_controller_20260925_sol1`],
    ["a query string naming another database", `${endpoint}/lotm_agent_chats_scratch?database=postgres`],
  ])("refuses %s before it connects, and the chat code reaches no database", async (_case, url) => {
    await expect(openChatsDatabase(url)).rejects.toThrow(/^TEST_DATABASE_REFUSED: /u);
    await expect(
      createChat({ accountId: randomUUID(), bookId: randomUUID(), question: "An invented question?", chapter: 1 }),
    ).rejects.toThrow("CHATS_TEST_DATABASE_NOT_GUARDED");
    await expect(listChats(randomUUID())).rejects.toThrow("CHATS_TEST_DATABASE_NOT_GUARDED");
  });
});

const databaseUrl = process.env.CHATS_TEST_DATABASE_URL;
const owner = randomUUID();
const stranger = randomUUID();
const bookId = randomUUID();

describe.skipIf(!databaseUrl)("chat ownership against a live database", () => {
  let database: Awaited<ReturnType<typeof openChatsDatabase>> | undefined;

  beforeAll(async () => {
    database = await openChatsDatabase(databaseUrl!);
    await database.db.insert(books).values({
      id: bookId,
      slug: `chats-fixture-${bookId}`,
      title: "Invented chat fixture",
    });
    route.db = database.db;
  });

  afterAll(async () => {
    route.db = null;
    if (!database) return;
    try {
      await database.db.delete(books).where(eq(books.id, bookId));
      await assertScratchDatabase(database.connection);
    } finally {
      await database.connection.end();
    }
  });

  // First, while the database holds no chat.
  it("refuses the database once it holds a chat", async () => {
    const rollback = new Error("EXPECTED_CHATS_GUARD_ROLLBACK");
    await expect(
      database!.connection.begin(async (sql) => {
        await assertScratchDatabase(sql);
        await sql`insert into reader.chats (account_id, book_id, title, chapter)
          values (${randomUUID()}, ${bookId}, 'An invented chat', 1)`;
        await expect(assertScratchDatabase(sql)).rejects.toThrow(
          /^TEST_DATABASE_REFUSED: \w+ already holds rows in reader\.chats$/u,
        );
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  });

  it("a chat is invisible to any other account", async () => {
    const chatId = await createChat({
      accountId: owner,
      bookId,
      question: "Who is Klein?",
      chapter: 3,
    });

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
      bookId,
      question: "First question",
      chapter: 3,
    });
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
      bookId,
      question: "Race me",
      chapter: 3,
    });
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
    // Open both sessions first. Otherwise the second racer waits for a new
    // connection, the first commits meanwhile, and the race never happens:
    // with the row lock removed this case still passed, 5 runs of 5.
    const sessions = await Promise.all(
      [0, 1].map(() =>
        database!.connection<{ pid: number }[]>`select pg_backend_pid() as pid, pg_sleep(0.05)`,
      ),
    );
    expect(new Set(sessions.map(([row]) => row!.pid)).size).toBe(2);
    const results = await Promise.all([answer("A"), answer("B")]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const after = await getOwnedChat(owner, chatId);
    expect(after!.messages.filter((m) => m.role === "assistant")).toHaveLength(1);
  });
});
