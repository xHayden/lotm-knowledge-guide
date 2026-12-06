import { describe, expect, it, vi } from "vitest";

// The database client is constructed at module load; these are the pure
// transcript rules, which never touch it.
vi.mock("./database", () => ({ db: {} }));

const { actionableFollowUps, chatHistory, chatTitle, gatedAskInputs, pendingQuestion } = await import("./chats");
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

// Spoiler invariant: a new answer at Chapter N depends only on Chapters <= N.
// A reader can move their progress back (/api/progress accepts any chapter),
// and a stored turn written at a later chapter holds what that later scope
// could see. Feeding it to the agent lets a Chapter 3 answer repeat Chapter 8.
describe("chatHistory spoiler gate", () => {
  const at = (role: "user" | "assistant", content: string, chapter: number) =>
    ({ ...turn(role, content), chapter }) as ChatMessage;

  it("omits turns stored at a later chapter than the reader's current one", () => {
    const conversation = [
      at("user", "early question", 2),
      at("assistant", "early answer", 2),
      at("user", "later question", 8),
      at("assistant", "later answer naming a Chapter 8 secret", 8),
      at("user", "asked after moving back to Chapter 3", 3),
    ];
    expect(chatHistory(conversation, 6, 3).map((m) => m.content)).toEqual([
      "early question",
      "early answer",
    ]);
  });

  it("never lets a later turn into the history, for every small conversation", () => {
    // Exhaustive over chapters {1, 3, 8} for conversations of up to five turns.
    const chapters = [1, 3, 8];
    const conversations: number[][] = [[]];
    for (let length = 1; length <= 5; length += 1) {
      for (const prefix of conversations.filter((c) => c.length === length - 1)) {
        for (const chapter of chapters) conversations.push([...prefix, chapter]);
      }
    }
    for (const turnChapters of conversations) {
      const conversation = turnChapters.map((chapter, index) =>
        at(index % 2 === 0 ? "user" : "assistant", `m${index}@${chapter}`, chapter),
      );
      for (const readerChapter of chapters) {
        for (const turns of [1, 2, 6]) {
          const history = chatHistory(conversation, turns, readerChapter);
          expect(history.length).toBeLessThanOrEqual(turns);
          for (const entry of history) {
            expect(Number(entry.content.split("@")[1])).toBeLessThanOrEqual(readerChapter);
          }
          // The trailing turn is the question being answered: never history.
          const last = conversation.at(-1);
          if (last) {
            expect(history.map((entry) => entry.content)).not.toContain(last.content);
          }
        }
      }
    }
  });

  it("keeps the previous behavior when no chapter bound is passed (flag 0 arm)", () => {
    const conversation = [
      at("user", "later question", 8),
      at("assistant", "later answer", 8),
      at("user", "now", 3),
    ];
    expect(chatHistory(conversation).map((m) => m.content)).toEqual([
      "later question",
      "later answer",
    ]);
  });
});

describe("gatedAskInputs and follow-ups", () => {
  const at = (role: "user" | "assistant", chapter: number, followUps: string[] = []) =>
    ({ ...turn(role, `${role}@${chapter}`), chapter, followUps }) as ChatMessage;

  it("does not offer a later turn's follow-ups or resume a later question", () => {
    const later = at("assistant", 8, ["Who is the Chapter 8 figure?"]);
    expect(actionableFollowUps(later, 3)).toEqual([]);
    expect(actionableFollowUps(at("assistant", 3, ["ok"]), 3)).toEqual(["ok"]);
    const gate = gatedAskInputs([at("user", 2), at("assistant", 2), at("user", 8)], 3);
    expect(gate.pending).toBeNull();
    expect(gate.pendingAboveBound).toBe(true);
    expect(gatedAskInputs([at("user", 3)], 3).pending).toEqual({ id: "user@3", content: "user@3" });
  });
});
