import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/database", () => ({ db: {} }));
vi.mock("@lotm/db", async (original) => ({
  ...await original<typeof import("@lotm/db")>(),
  getVisibleReaderEdgeLedger: async () => ({ rows: [], truncated: false }),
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
