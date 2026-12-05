import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/database", () => ({ db: {} }));
vi.mock("@lotm/db", async (original) => ({
  ...await original<typeof import("@lotm/db")>(),
  getVisibleReaderEdgeEndpointCounts: async () => [],
  resolveReaderIdentityIndex: async () => ({ canonicalEntityId: (entityId: string) => entityId }),
}));
const { pageDegree, readerTopicSignals } = await import("./importance");

// Reader topics are merged pages keyed by their canonical entity; edges carry
// raw member IDs. Run f, Chapter 8: counting raw IDs gave the protagonist's
// 391-fact merged page an importance of 6.
describe("pageDegree", () => {
  const pageOf = (entityId: string) => ({ fool: "zhou", sir: "zhou" } as Record<string, string>)[entityId] ?? entityId;

  it("counts every member's edges for its merged page", () => {
    const degree = pageDegree([
      { sourceEntityId: "zhou", targetEntityId: "melissa" },
      { sourceEntityId: "fool", targetEntityId: "audrey" },
      { sourceEntityId: "benson", targetEntityId: "sir" },
    ], pageOf);
    expect(degree.get("zhou")).toBe(3);
    expect(degree.has("fool")).toBe(false);
    expect(degree.get("audrey")).toBe(1);
  });

  it("adds the counted edges of an endpoint pair", () => {
    const degree = pageDegree([
      { sourceEntityId: "fool", targetEntityId: "audrey", count: 4 },
      { sourceEntityId: "zhou", targetEntityId: "audrey" },
    ], pageOf);
    expect(degree.get("zhou")).toBe(5);
    expect(degree.get("audrey")).toBe(5);
  });

  it("does not count an edge between two members of one page", () => {
    const degree = pageDegree([
      { sourceEntityId: "fool", targetEntityId: "zhou" },
      { sourceEntityId: "zhou", targetEntityId: null },
    ], pageOf);
    expect(degree.get("zhou")).toBe(1);
  });
});

// D7: the eligibility rules read capitalization, and the display heading is
// title-cased, so every one-word provisional heading looked like a proper
// noun (run f, Chapter 8: 54 indexed pages such as "Chair").
describe("readerTopicSignals visibility", () => {
  it("classifies the stored designation, not the title-cased heading", async () => {
    const { visibility } = await readerTopicSignals({} as never, [
      { entityId: "chair", name: "Chair", sourceName: "chair", nameKind: "provisional", kind: "item" },
      { entityId: "sefirah", name: "Sefirah", sourceName: "Sefirah", nameKind: "provisional", kind: "place" },
    ]);
    expect(visibility.get("chair")).toBe("hide");
    expect(visibility.get("sefirah")).toBe("article");
  });
});

// The wiki prior knows the whole book: it may order pages, but not list one.
// Reference corpus, Chapter 5: a provisional "Animal trainer" with no edges
// was indexed only because a wiki page carries that name.
describe("readerTopicSignals and the wiki prior", () => {
  const topic = { entityId: "trainer", name: "Animal trainer", sourceName: "Animal trainer", nameKind: "provisional", kind: "person" };

  it("ranks by the wiki prior but does not list a page because of it", async () => {
    const { visibility, importance } = await readerTopicSignals({} as never, [topic]);
    expect(visibility.get("trainer")).toBe("hide");
    expect(importance.get("trainer")).toBeGreaterThan(0);
  });

  it("restores the wiki rescue with READER_VISIBILITY_WITHOUT_WIKI=0", async () => {
    vi.stubEnv("READER_VISIBILITY_WITHOUT_WIKI", "0");
    try {
      const { visibility } = await readerTopicSignals({} as never, [topic]);
      expect(visibility.get("trainer")).toBe("article");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
