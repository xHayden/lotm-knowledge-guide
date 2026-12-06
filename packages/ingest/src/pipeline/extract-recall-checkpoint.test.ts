import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IngestionConfig } from "../config";
import type { Historian } from "./historian";
import { extractChapter } from "./extract";

// c107ff2: the entity_recall coverage checkpoint recorded unresolvedGapIds []
// and rejectedResolutionCount 0 without counting, so an answer that skipped
// supplied gaps still claimed completeness. gapResolutionAccounting is tested
// on its own; this test checks that extractChapter writes its counts into the
// checkpoint.
//
// The extraction cache is replaced: primary inventory and recall answers are
// served from memory, and the next phase stops the chapter. No model, no
// network and no database are reached. The private trail write is recorded in
// memory. The source text is invented.

const state = vi.hoisted(() => ({
  recall: null as null | ((gapIds: string[]) => unknown),
  recallGapIds: [] as string[],
  records: [] as Array<{ kind: string; payload: Record<string, unknown> }>,
}));

vi.mock("../lib/cache", () => ({
  cachedJsonArtifact: async (input: {
    key: { phase?: string; requestPacket?: { referentGaps?: Array<{ gapId: string }> } };
    schema: { parse: (value: unknown) => unknown };
  }) => {
    if (input.key.phase === "entities_aliases") {
      return { value: input.schema.parse({ entities: [], aliases: [] }), cacheHit: true };
    }
    if (input.key.phase === "entities_recall") {
      state.recallGapIds = (input.key.requestPacket?.referentGaps ?? []).map((gap) => gap.gapId);
      return { value: input.schema.parse(state.recall!(state.recallGapIds)), cacheHit: true };
    }
    throw new Error("TEST_NEXT_PHASE");
  },
}));

vi.mock("@lotm/llm/audit", async (importOriginal) => ({
  ...await importOriginal<typeof import("@lotm/llm/audit")>(),
  auditRecord: (kind: string, payload: Record<string, unknown>) => {
    state.records.push({ kind, payload });
  },
}));

const config = {
  LLM_CHAT_PROVIDER: "ollama",
  OLLAMA_BASE_URL: "http://fixture.invalid",
  OLLAMA_EXTRACTION_MODEL: "fixture-model",
} as IngestionConfig;

const text = "At the Gilded Lantern, Mara Velk met Oren Tash and the Brass Warden of Quillmoor.";
const input = {
  config,
  historian: {} as Historian,
  chapter: 1,
  blocks: [{ id: "b1", order: 0, kind: "paragraph" as const, text, startCodePoint: 0, endCodePoint: text.length }],
};

const resolution = (gapId: string) => ({ gapId, disposition: "no_durable_referent", rationale: "Invented rationale." });

async function recallCheckpoint() {
  await expect(extractChapter(input)).rejects.toThrow();
  const recall = state.records
    .filter((record) => record.kind === "coverage_work_completed")
    .map((record) => record.payload as { item: { protocol: string; auditPayload: Record<string, unknown> }; output: Record<string, unknown> })
    .filter((record) => record.item.protocol === "entity_recall");
  expect(recall).toHaveLength(1);
  return recall[0]!;
}

beforeEach(() => {
  state.records.length = 0;
  state.recallGapIds = [];
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no network in this test"); }));
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("entity_recall coverage checkpoint", () => {
  it("names every supplied gap the recall answer left out", async () => {
    state.recall = () => ({ gapResolutions: [], entities: [], aliases: [] });
    const checkpoint = await recallCheckpoint();
    expect(state.recallGapIds.length).toBeGreaterThan(0);
    expect(checkpoint.item.auditPayload).toMatchObject({
      unresolvedGapIds: state.recallGapIds,
      rejectedResolutionCount: 0,
    });
    expect(checkpoint.output.unresolvedGapIds).toEqual(state.recallGapIds);
  });

  it("counts unknown and repeated gap ids as rejected", async () => {
    state.recall = (gapIds) => ({
      gapResolutions: [resolution(gapIds[0]!), resolution("gap-not-supplied"), resolution(gapIds[0]!)],
      entities: [],
      aliases: [],
    });
    const checkpoint = await recallCheckpoint();
    expect(state.recallGapIds.length).toBeGreaterThan(0);
    expect(checkpoint.item.auditPayload).toMatchObject({
      unresolvedGapIds: state.recallGapIds.slice(1),
      rejectedResolutionCount: 2,
    });
    expect(checkpoint.output.unresolvedGapIds).toEqual(state.recallGapIds.slice(1));
  });

  it("records a complete answer as complete", async () => {
    state.recall = (gapIds) => ({ gapResolutions: gapIds.map(resolution), entities: [], aliases: [] });
    const checkpoint = await recallCheckpoint();
    expect(checkpoint.item.auditPayload).toMatchObject({ unresolvedGapIds: [], rejectedResolutionCount: 0 });
  });
});
