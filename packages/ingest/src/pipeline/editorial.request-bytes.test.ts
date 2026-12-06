import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { IngestionConfig } from "../config";
import {
  editorialGroundingBatchVerifierSystemPrompt,
  editorialPlanTask,
  editorialRealizationTask,
  editorialSystemPrompt,
  generateEditorialBatch,
  type EditorialInput,
} from "./snapshots";

vi.mock("../lib/cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/cache")>();
  return {
    ...actual,
    cachedJsonArtifact: async <Output>(input: {
      schema: { parse: (value: unknown) => Output };
      generate: () => Promise<Output>;
    }) => ({ value: input.schema.parse(await input.generate()), cacheHit: false }),
  };
});

// Invented subject with an earlier summary, owned claims across three
// chapters and one deduced claim, so the planner, the unit writer and the
// summary verifier each send one request.
const input: EditorialInput = {
  entityId: "00000000-0000-4000-8000-0000000000a1",
  name: "Tamsin Rook",
  kind: "person",
  chapter: 3,
  names: [
    { id: "name-tamsin-rook", text: "Tamsin Rook", kind: "name", chapter: 1 },
    { id: "name-tamsin", text: "Tamsin", kind: "alias", chapter: 2 },
  ],
  needsSnapshot: true,
  needsPresentation: true,
  previousSummary: "Tamsin Rook has served the Lantern Guild for six winters.",
  previousSummaryClaimIds: ["claim-guild"],
  previousKeyPoints: [],
  claims: [
    { id: "claim-guild", kind: "relationship", chapter: 1, statement: "Tamsin Rook has served the Lantern Guild for six winters.",
      quote: "served the Lantern Guild for six winters", status: "confirmed", importance: "notable" },
    { id: "claim-compass", kind: "observation", chapter: 2, statement: "Tamsin Rook carries a brass compass.",
      quote: "unlatched the brass compass", status: "observed", importance: "context" },
    { id: "claim-quay", kind: "observation", chapter: 3, statement: "Tamsin Rook followed a masked courier to the quay.",
      quote: "followed the courier to the quay", status: "observed", importance: "notable" },
    { id: "claim-ferry", kind: "observation", chapter: 3, statement: "Tamsin Rook suspects the courier is the ferryman's son.",
      quote: null, status: "deduced", importance: "context" },
  ],
  currentClaimIds: ["claim-quay", "claim-ferry"],
};

const config = {
  BOOK_SLUG: "editorial-request-test",
  BOOK_SOURCE: "editorial-request-test.epub",
  INGEST_TARGET_CHAPTER: 3,
  DATABASE_URL: "postgresql://test:test@localhost:5432/test",
  SUPABASE_URL: "http://localhost:54321",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
  OLLAMA_BASE_URL: "http://ollama.invalid",
  OLLAMA_EXTRACTION_MODEL: "gemma4-test",
  OLLAMA_VISION_MODEL: "vision-test",
  OLLAMA_EMBEDDING_MODEL: "embedding-test",
  OLLAMA_EMBEDDING_DIMENSIONS: 1024 as const,
} as IngestionConfig;

type Packet = {
  task?: string;
  subject?: {
    claims?: Array<{ claimIndex: number }>;
    units?: Array<{ unitIndex: number; claims: Array<{ statement: string }> }>;
  };
  sentences?: Array<{ sentenceIndex: number }>;
};

/** Exact /api/chat bodies of one article build. The stub answers each
 * request in the shape it asks for: select every planning claim, realize
 * each unit from its own statements, and support every sentence. */
async function requestBodies() {
  const bodies: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = String(init.body);
    bodies.push(body);
    const messages = (JSON.parse(body) as { messages: Array<{ content: string }> }).messages;
    const packet = JSON.parse(messages.at(-1)!.content) as Packet;
    const answer = packet.task === editorialPlanTask
      ? { stableClaimIndexes: packet.subject!.claims!.map((claim) => claim.claimIndex), episodicClaimIndexes: [] }
      : packet.task === editorialRealizationTask
        ? { realizations: packet.subject!.units!.map((unit) => [unit.unitIndex, unit.claims.map((claim) => claim.statement).join(" ")]) }
        : packet.sentences
          ? { verdicts: packet.sentences.map(({ sentenceIndex }) => ({ sentenceIndex, supported: true })) }
          : null;
    if (!answer) throw new Error("UNEXPECTED_EDITORIAL_REQUEST");
    return { ok: true, json: async () => ({ message: { role: "assistant", content: JSON.stringify(answer) }, done_reason: "stop" }) };
  }));
  try {
    const [built] = await generateEditorialBatch(config, [input]);
    expect(built?.article.summary.text).toContain("followed a masked courier");
  } finally {
    vi.unstubAllGlobals();
  }
  return bodies;
}

const digest = (bodies: readonly string[]) =>
  bodies.map((body) => createHash("sha256").update(body).digest("hex"));

describe("editorial article request bytes", () => {
  it("sends the planner, unit-writer and summary-verifier bodies unchanged", async () => {
    const bodies = await requestBodies();
    expect(bodies).toHaveLength(3);
    const requests = bodies.map((body) => JSON.parse(body) as { messages: Array<{ role: string; content: string }> });
    // The transport appends the response contract to each system prompt.
    expect(requests.map(({ messages }) => [
      editorialSystemPrompt,
      editorialSystemPrompt,
      editorialGroundingBatchVerifierSystemPrompt,
    ].findIndex((prompt) => messages[0]!.content.startsWith(`${prompt}\n\nFINAL RESPONSE CONTRACT:`)))).toEqual([0, 0, 2]);
    expect(requests.slice(0, 2).map(({ messages }) => (JSON.parse(messages.at(-1)!.content) as Packet).task)).toEqual([
      editorialPlanTask,
      editorialRealizationTask,
    ]);
    // Digests taken at 1340e1a (phase3-scale-fixes), before the unreachable
    // presentation writer was removed. A change here changes what the
    // editorial model is shown.
    expect(digest(bodies)).toEqual([
      "04d39d461546a19f1ac7c127aacee99d62e5bdcc739c53140572af128171dfc8",
      "43b74e9199cdc5b41929ef4a719745873e0a7858a27723ade4ffbc2cb4a26d00",
      "875a106e5cc3f36080f94870210dfef5f4238f48372694906dd1666ff72207b3",
    ]);
  });
});
