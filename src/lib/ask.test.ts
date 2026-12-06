import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReaderScope } from "@lotm/db";

const searchReaderKnowledge = vi.fn();
const getEntityPage = vi.fn();
const structuredAgentChat = vi.fn();
vi.mock("./database", () => ({ db: {} }));
vi.mock("./embedding", () => ({ embedSearchQuery: async () => null }));
vi.mock("./recaps", () => ({ getChapterRecap: async () => null }));
vi.mock("./gateway", () => ({
  gatewayIsConfigured: () => true,
  gatewayModelConfig: () => ({}),
  readerWriterConfig: () => null,
}));
vi.mock("@lotm/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@lotm/db")>()),
  searchReaderKnowledge: (...args: unknown[]) => searchReaderKnowledge(...args),
  getEntityPage: (...args: unknown[]) => getEntityPage(...args),
}));
vi.mock("@lotm/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@lotm/llm")>()),
  structuredAgentChat: (...args: unknown[]) => structuredAgentChat(...args),
}));

const { askGuide } = await import("./ask");

const scope = { bookId: "book", bookSlug: "lotm", chapter: 3, publishedThroughChapter: 20 } as ReaderScope;
type Execute = (name: string, args: unknown) => Promise<unknown>;
type AgentOptions = { onTrace?: (event: unknown) => void };

/**
 * Plays the agent protocol the way structuredAgentChat does: each assistant
 * turn is traced with its raw tool calls, then each call is executed.
 */
function agentCalling(calls: Array<{ name: string; args: Record<string, unknown> }>) {
  structuredAgentChat.mockImplementation(
    async (_config: unknown, _schema: unknown, _messages: unknown, _tools: unknown, execute: Execute, options: AgentOptions) => {
      for (const [turn, call] of calls.entries()) {
        options.onTrace?.({
          phase: "assistant", turn: turn + 1, toolsEnabled: true, doneReason: null, content: null,
          toolCalls: [{ function: { name: call.name, arguments: JSON.stringify(call.args) } }],
        });
        await execute(call.name, call.args);
      }
      return { answer: "The guide has nothing on that through Chapter 3.", sources: [], followUps: [] };
    },
  );
}

// 57527dc: lookup chips printed the model's own arguments. A model that
// remembers the series can search a later alias or guess a later slug; the
// scoped lookup returns nothing, but "Searched <later alias>" was still shown
// live and saved with the chat. A step may carry only what the reader's scope
// returned.
describe("ask step chips", () => {
  beforeEach(() => {
    searchReaderKnowledge.mockReset();
    getEntityPage.mockReset();
    structuredAgentChat.mockReset();
  });

  it("never shows the model's query or guessed slug when the scoped lookup misses", async () => {
    searchReaderKnowledge.mockResolvedValue([]);
    getEntityPage.mockResolvedValue(null);
    agentCalling([
      { name: "search_guide", args: { query: "Zzlater Alias" } },
      { name: "read_article", args: { slug: "zzguessed-later-slug" } },
      { name: "read_chapter_recap", args: { chapter: 9 } },
    ]);
    const steps: Array<{ tool: string; detail: string; scoped?: boolean }> = [];

    await askGuide(scope, "Who is that?", [], (step) => steps.push(step));

    expect(steps.map((step) => step.tool)).toEqual(["search_guide", "read_article", "read_chapter_recap"]);
    const shown = JSON.stringify(steps).toLowerCase();
    expect(shown).not.toContain("zzlater");
    expect(shown).not.toContain("zzguessed");
    expect(shown).not.toContain("chapter 9");
    expect(steps.every((step) => step.detail === "")).toBe(true);
  });

  it("labels a hit with the names the reader's scope returned", async () => {
    searchReaderKnowledge.mockResolvedValue([{
      slug: "klein", name: "Klein", kind: "person", firstKnownChapter: 1, excerpt: "A student.",
    }]);
    agentCalling([{ name: "search_guide", args: { query: "Zzlater Alias" } }]);
    const steps: Array<{ tool: string; detail: string; scoped?: boolean }> = [];

    await askGuide(scope, "Who is that?", [], (step) => steps.push(step));

    expect(steps).toEqual([{ tool: "search_guide", detail: "Klein", scoped: true }]);
  });
});
