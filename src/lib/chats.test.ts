import { describe, expect, it, vi } from "vitest";

// The database client is constructed at module load; these are the pure
// transcript rules, which never touch it.
vi.mock("./database", () => ({ db: {} }));

const { chatHistory, chatTitle, pendingQuestion } = await import("./chats");
type ChatMessage = Awaited<
  ReturnType<typeof import("./chats").getOwnedChat>
> extends { messages: infer M } | null
  ? M extends Array<infer T>
    ? T
    : never
  : never;

const turn = (role: "user" | "assistant", content: string) =>
  ({
    id: content,
    role,
    content,
    sources: [],
    followUps: [],
    steps: [],
    chapter: 1,
  }) as ChatMessage;

describe("chatTitle", () => {
  it("names a chat by its opening question", () => {
    expect(chatTitle("Who is Klein?")).toBe("Who is Klein?");
  });

  it("collapses the whitespace a pasted question carries", () => {
    expect(chatTitle("  Who   is\n\nKlein? ")).toBe("Who is Klein?");
  });

  it("truncates a long question to a listable length", () => {
    const title = chatTitle("q".repeat(200));
    expect(title).toHaveLength(80);
    expect(title.endsWith("…")).toBe(true);
  });

  it("leaves a question exactly at the limit alone", () => {
    expect(chatTitle("q".repeat(80))).toBe("q".repeat(80));
  });
});

describe("pendingQuestion", () => {
  it("finds the trailing question a chat still owes an answer to", () => {
    expect(pendingQuestion([turn("user", "Who is Klein?")])).toBe(
      "Who is Klein?",
    );
  });

  it("reports nothing when the last turn is already answered", () => {
    expect(
      pendingQuestion([turn("user", "Who is Klein?"), turn("assistant", "A.")]),
    ).toBeNull();
  });

  it("reports nothing for an empty chat", () => {
    expect(pendingQuestion([])).toBeNull();
  });
});

describe("chatHistory", () => {
  const conversation = [
    turn("user", "one"),
    turn("assistant", "first"),
    turn("user", "two"),
    turn("assistant", "second"),
    turn("user", "three"),
  ];

  it("excludes the question being answered, which is passed separately", () => {
    expect(chatHistory(conversation).map((m) => m.content)).toEqual([
      "one",
      "first",
      "two",
      "second",
    ]);
  });

  it("keeps the most recent turns when bounded", () => {
    expect(chatHistory(conversation, 2).map((m) => m.content)).toEqual([
      "two",
      "second",
    ]);
  });

  it("carries only role and content to the model", () => {
    expect(Object.keys(chatHistory(conversation)[0]!).sort()).toEqual([
      "content",
      "role",
    ]);
  });

  it("returns nothing for a chat with only its opening question", () => {
    expect(chatHistory([turn("user", "one")])).toEqual([]);
  });
});
