import { describe, expect, it, vi } from "vitest";

type EdgeCount = { sourceEntityId: string; targetEntityId: string; count: number };
const edgeCounts = vi.fn(async (): Promise<EdgeCount[]> => []);
const pageOfMember = vi.fn((entityId: string) => entityId);
vi.mock("@/lib/database", () => ({ db: {} }));
vi.mock("@lotm/db", async (original) => ({
  ...await original<typeof import("@lotm/db")>(),
  getVisibleReaderEdgeEndpointCounts: () => edgeCounts(),
  resolveReaderIdentityIndex: async () => ({ canonicalEntityId: (entityId: string) => pageOfMember(entityId) }),
}));
const { pageDegree, readerImportanceByEntity, readerTopicSignals } = await import("./importance");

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

// a2cbc30 through the exported reader signals, not only pageDegree: a merged
// page whose edges are all recorded on a non-canonical member must be ranked
// and listed by them. With raw entity IDs it scored 0 and a provisional
// heading was hidden (run f, Chapter 8: the protagonist's page scored 6).
describe("reader signals for a merged page", () => {
  const page = { entityId: "sailor", name: "The old sailor", sourceName: "the old sailor", nameKind: "provisional", kind: "person" };
  const other = { entityId: "harbor-master", name: "Qzx harbor master", sourceName: "Qzx harbor master", nameKind: "name", kind: "person" };

  it("counts a member's edges for its page in importance and visibility", async () => {
    edgeCounts.mockResolvedValue([{ sourceEntityId: "sailor-member", targetEntityId: "harbor-master", count: 3 }]);
    pageOfMember.mockImplementation((entityId) => (entityId === "sailor-member" ? "sailor" : entityId));
    try {
      const { importance, visibility } = await readerTopicSignals({} as never, [page, other]);
      expect(importance.get("sailor")).toBe(importance.get("harbor-master"));
      expect(importance.get("sailor")).toBeGreaterThan(0);
      expect(visibility.get("sailor")).toBe("article");
      const ranked = await readerImportanceByEntity({} as never, [page, other]);
      expect(ranked.get("sailor")).toBe(importance.get("sailor"));
    } finally {
      edgeCounts.mockReset();
      edgeCounts.mockResolvedValue([]);
      pageOfMember.mockReset();
      pageOfMember.mockImplementation((entityId) => entityId);
    }
  });
});
