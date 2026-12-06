import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Route-level spoiler gate for /api/ask. A reader can move their progress
// back (/api/progress accepts any chapter); turns stored at a later chapter
// must not feed, resume or seed a new answer at the reader's current chapter.
const mocks = vi.hoisted(() => ({
  askGuide: vi.fn(),
  getOwnedChat: vi.fn(),
  appendMessage: vi.fn(),
  appendAssistantAnswer: vi.fn(),
}));
vi.mock("@/lib/ask", () => ({
  askIsConfigured: () => true,
  askGuide: mocks.askGuide,
}));
vi.mock("@/lib/database", () => ({
  db: {},
  readerScope: async (chapter: number) => ({
    bookId: "book", bookSlug: "book", chapter, publishedThroughChapter: 8,
  }),
}));
// The real chats module (chatHistory, gatedAskInputs) with storage replaced.
vi.mock("./database", () => ({ db: {} }));
vi.mock("@/lib/chats", async () => ({
  ...(await import("./chats")),
  getOwnedChat: mocks.getOwnedChat,
  appendMessage: mocks.appendMessage,
  appendAssistantAnswer: mocks.appendAssistantAnswer,
}));

const { POST } = await import("../pages/api/ask");

const CHAT = "0b6f5a3e-8c1d-4f6a-9a51-6d0f3e2b7c11";
const source = (name: string, chapter: number) => ({ name, chapter, href: `/e/${name}` });
const turn = (
  id: string,
  role: "user" | "assistant",
  chapter: number,
  extra: { sources?: ReturnType<typeof source>[] } = {},
) => ({
  id, role, content: `${id} text`, chapter,
  sources: extra.sources ?? [], followUps: [], steps: [],
});

const earlyAndLater = [
  turn("q2", "user", 2),
  turn("a2", "assistant", 2, { sources: [source("early-page", 2)] }),
  turn("q8", "user", 8),
  turn("a8", "assistant", 8, { sources: [source("later-page", 2)] }),
];

async function post(body: Record<string, unknown>, readerChapter = 3) {
  const response = (await POST({
    request: new Request("http://localhost/api/ask", {
      method: "POST",
      body: JSON.stringify({ chatId: CHAT, ...body }),
    }),
    locals: { account: { id: "account" }, reader: { chapter: readerChapter } },
  } as unknown as Parameters<typeof POST>[0])) as Response;
  await response.text(); // drain the stream so the agent call completes
  return response;
}

function agentInput() {
  expect(mocks.askGuide).toHaveBeenCalledTimes(1);
  const [, question, history, , options] = mocks.askGuide.mock.calls[0]!;
  return {
    question: question as string,
    history: (history as Array<{ content: string }>).map((entry) => entry.content.split("\n")[0]),
    priorSources: (options as { priorSources: Array<{ name: string }> }).priorSources.map((s) => s.name),
  };
}

beforeEach(() => {
  mocks.askGuide.mockResolvedValue({ answer: "ok", sources: [], followUps: [] });
  mocks.appendMessage.mockResolvedValue("stored-question");
  mocks.appendAssistantAnswer.mockResolvedValue(true);
});
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("/api/ask spoiler gate", () => {
  it("feeds only turns and sources stored at or below the reader's chapter", async () => {
    mocks.getOwnedChat.mockResolvedValue({ chat: { id: CHAT }, messages: earlyAndLater });
    await post({ question: "new question" });
    expect(agentInput()).toEqual({
      question: "new question",
      history: ["q2 text", "a2 text"],
      priorSources: ["early-page"],
    });
  });

  it("resumes a question asked at the reader's chapter without the later turns", async () => {
    mocks.getOwnedChat.mockResolvedValue({
      chat: { id: CHAT }, messages: [...earlyAndLater, turn("q3", "user", 3)],
    });
    await post({});
    expect(agentInput()).toEqual({
      question: "q3 text",
      history: ["q2 text", "a2 text"],
      priorSources: ["early-page"],
    });
  });

  it("does not resume a question asked at a later chapter", async () => {
    mocks.getOwnedChat.mockResolvedValue({
      chat: { id: CHAT }, messages: [...earlyAndLater, turn("q8b", "user", 8)],
    });
    const response = await post({});
    expect(response.status).toBe(409);
    expect(mocks.askGuide).not.toHaveBeenCalled();
  });

  it("restores the ungated history and resume with READER_ASK_HISTORY_GATED=0", async () => {
    vi.stubEnv("READER_ASK_HISTORY_GATED", "0");
    mocks.getOwnedChat.mockResolvedValue({
      chat: { id: CHAT }, messages: [...earlyAndLater, turn("q8b", "user", 8)],
    });
    await post({});
    expect(agentInput()).toEqual({
      question: "q8b text",
      history: ["q2 text", "a2 text", "q8 text", "a8 text"],
      priorSources: ["early-page", "later-page"],
    });
  });
});

// The chat page is Astro markup, so its use of the shared gate is checked
// structurally: auto-resume and clickable follow-ups both go through it.
describe("chat page wiring", () => {
  const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8");

  it("auto-resumes only a question the gate allows", () => {
    const page = read("../pages/chat/[id].astro");
    expect(page).toContain("gatedAskInputs(owned.messages, scope.chapter)");
    expect(page).toMatch(/resume=\{gate\.pending !== null\}/);
    expect(page).toMatch(/followUpsThrough=\{gate\.through\}/);
  });

  it("makes only gated follow-ups clickable in a stored transcript", () => {
    const transcript = read("../components/ChatTranscript.astro");
    const clickable = transcript.match(/data-ask-followup/g) ?? [];
    expect(clickable).toHaveLength(1);
    // The one clickable chip is rendered from the gated list.
    const branch = transcript.slice(
      transcript.indexOf("actionableFollowUps(message, followUpsThrough).map("),
      transcript.indexOf("data-ask-followup"),
    );
    expect(branch).toContain("actionableFollowUps(message, followUpsThrough).map(");
    expect(branch.length).toBeLessThan(200);
  });
});
