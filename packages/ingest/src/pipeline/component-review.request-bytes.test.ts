import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { SourceBlock } from "../epub/contracts";
import type { IngestionConfig } from "../config";
import type { ExtractionOutput } from "./contracts";
import type { Historian } from "./historian";
import { reviewExtractionComponents } from "./component-review";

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

// Invented chapter. It yields a multi-candidate entity component (keyed
// decisions, observation/detail instruction suffix), a singleton ordinary
// edge and a singleton same_identity_as edge (named-object array contract).
const texts = [
  "Tamsin Rook unlatched the brass compass and read its needle twice.",
  "She had served the Lantern Guild for six winters.",
  "The masked courier bowed. Under the mask was Varo, the ferryman's son.",
  "Tamsin pocketed the compass and followed the courier to the quay.",
];
const blocks: SourceBlock[] = texts.map((text, index) => ({
  id: `chapter-2:block-${index + 1}`,
  order: index + 1,
  kind: "paragraph",
  text,
  startCodePoint: index * 100,
  endCodePoint: index * 100 + [...text].length,
}));

const claimFields = { importance: "context", epistemicStatus: "confirmed", confidence: 1 } as const;
// Accepted identity mentions: the identity review's handoff, not reviewed here.
const identity: Pick<ExtractionOutput, "entities" | "aliases"> = {
  entities: [
    { candidateId: "entity:tamsin", ref: "new:tamsin", preferredName: "Tamsin Rook", kind: "person", nameKind: "name",
      blockId: blocks[0]!.id, evidenceQuote: "Tamsin Rook" },
    { candidateId: "entity:courier", ref: "new:courier", preferredName: "masked courier", kind: "person", nameKind: "provisional",
      blockId: blocks[2]!.id, evidenceQuote: "The masked courier" },
    { candidateId: "entity:varo", ref: "new:varo", preferredName: "Varo", kind: "person", nameKind: "name",
      blockId: blocks[2]!.id, evidenceQuote: "Varo" },
  ],
  aliases: [
    { candidateId: "name:tamsin", entityRef: "new:tamsin", name: "Tamsin", nameKind: "alias",
      blockId: blocks[3]!.id, evidenceQuote: "Tamsin" },
  ],
};
const output: ExtractionOutput = {
  ...identity,
  observations: [
    { candidateId: "observation:tamsin-read", entityRef: "new:tamsin", readerText: "Tamsin Rook read the brass compass's needle twice.",
      ...claimFields, blockId: blocks[0]!.id, evidenceQuote: "read its needle twice" },
    { candidateId: "observation:tamsin-quay", entityRef: "new:tamsin", readerText: "Tamsin followed the courier to the quay.",
      ...claimFields, blockId: blocks[3]!.id, evidenceQuote: "followed the courier to the quay" },
  ],
  relationships: [
    { candidateId: "relationship:tamsin-guild", subjectRef: "new:tamsin", predicate: "member_of", objectRef: "known:guild",
      readerText: "Tamsin served the Lantern Guild for six winters.", ...claimFields, importance: "notable",
      blockId: blocks[1]!.id, evidenceQuote: "served the Lantern Guild for six winters" },
    { candidateId: "relationship:courier-varo", subjectRef: "new:courier", predicate: "same_identity_as", objectRef: "new:varo",
      readerText: "The masked courier is Varo.", ...claimFields, importance: "notable",
      blockId: blocks[2]!.id, evidenceQuote: "Under the mask was Varo" },
  ],
  details: [
    { candidateId: "detail:tamsin-compass", subjectRef: "new:tamsin", relatedRef: "known:compass", detailKind: "use",
      position: null, amount: null, unit: null, readerText: "Tamsin used the brass compass.", ...claimFields,
      blockId: blocks[0]!.id, evidenceQuote: "unlatched the brass compass" },
  ],
};

const registry = [
  { ref: "new:tamsin", preferredName: "Tamsin Rook", names: ["Tamsin Rook", "Tamsin"], kind: "person", blockId: blocks[0]!.id,
    currentChapterReviewedIdentity: {
      mentionCount: 2,
      origin: { referentHandle: "r0", reviewedMeaning: "Tamsin Rook, a Lantern Guild member.",
        exactSource: "Tamsin Rook", blockId: blocks[0]!.id, exactSourceHash: "hash-tamsin-origin" },
      latest: { referentHandle: "r5", reviewedMeaning: "Tamsin Rook, a Lantern Guild member.",
        exactSource: "Tamsin", blockId: blocks[3]!.id, exactSourceHash: "hash-tamsin-latest" },
      historyScope: "current_chapter_origin_and_latest_only" as const,
    } },
  { ref: "known:guild", preferredName: "Lantern Guild", kind: "organization", blockId: blocks[1]!.id },
  { ref: "known:compass", preferredName: "brass compass", kind: "item", blockId: blocks[0]!.id },
  { ref: "new:courier", preferredName: "masked courier", kind: "person", blockId: blocks[2]!.id },
  { ref: "new:varo", preferredName: "Varo", names: ["Varo"], kind: "person", blockId: blocks[2]!.id },
];

const baseConfig = {
  BOOK_SLUG: "component-review-test",
  BOOK_SOURCE: "component-review-test.epub",
  INGEST_TARGET_CHAPTER: 2,
  DATABASE_URL: "postgresql://test:test@localhost:5432/test",
  SUPABASE_URL: "http://localhost:54321",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
  OLLAMA_BASE_URL: "http://ollama.invalid",
  OLLAMA_EXTRACTION_MODEL: "gemma4-test",
  OLLAMA_VISION_MODEL: "vision-test",
  OLLAMA_EMBEDDING_MODEL: "embedding-test",
  OLLAMA_EMBEDDING_DIMENSIONS: 1024 as const,
} as IngestionConfig;

/** Exact /api/chat bodies of one review run. The stubbed model inspects every
 * candidate's source on its first turn and answers on its second, in the
 * decision shape the request asks for. */
async function requestBodies(config: IngestionConfig) {
  const bodies: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = String(init.body);
    bodies.push(body);
    const messages = (JSON.parse(body) as { messages: Array<{ role: string; content: string }> }).messages;
    const packet = JSON.parse(messages[1]!.content) as { candidateCount: number; instruction: string };
    const indexes = Array.from({ length: packet.candidateCount }, (_, index) => index);
    const message = messages.at(-1)!.role !== "tool"
      ? { role: "assistant", content: "", tool_calls: [{ function: { name: "get_component_source", arguments: { candidateIndexes: indexes } } }] }
      : { role: "assistant", tool_calls: [], content: JSON.stringify({ decisions: packet.instruction.includes("keyed by that index")
        ? Object.fromEntries(indexes.map((index) => [String(index), ["accept", "Exact source."]]))
        : indexes.map((candidateIndex) => ({ candidateIndex, disposition: "accept", rationale: "Exact source." })) }) };
    return { ok: true, json: async () => ({ message, done_reason: "stop" }) };
  }));
  try {
    const reviewed = await reviewExtractionComponents({
      config, historian: {} as Historian, chapter: 2, blocks, output, registry, reviewedIdentity: identity,
    });
    expect(reviewed.output.observations).toHaveLength(2);
    expect(reviewed.output.relationships).toHaveLength(2);
    expect(reviewed.output.details).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
  return bodies;
}

const digest = (bodies: readonly string[]) =>
  bodies.map((body) => createHash("sha256").update(body).digest("hex"));

describe("component review request bytes", () => {
  it("sends the default and think-low request bodies unchanged", async () => {
    const unset = await requestBodies(baseConfig);
    // Three components, two turns each: source tool call, then decisions.
    expect(unset).toHaveLength(6);
    expect(unset.map((body) => JSON.parse(body).tools?.length ?? 0)).toEqual([3, 3, 3, 3, 3, 3]);
    // Digests taken at d583ef9 (phase3-scale-fixes), before the
    // COMPONENT_REVIEW_SINGLE_CALL removal. A change here changes what the
    // review model is shown.
    expect(digest(unset)).toEqual([
      "cf2cd04e81eaa52cdec91dfea8596988b5c7f283539dc4f03dc3564470ae5599",
      "cc30b2d4c856543b4302222a4b8d6ff192fd4e4cdbda83e6c95db50eccdebda7",
      "b39003c2b1981e0e5b43514ad0003e5032128f6954db1d7c2520647bd222866d",
      "183a76954dc985729f1f401e198218343c9def308086b69ee5945e406721a689",
      "20e9ac505424af9bde425fcdac55431ec18f5c79dec4cd3012e7148384ed9335",
      "0f4e04fc14a80b0a6882b747ea6e3200db6808ac8bcc07e7f41f86d8d610d97e",
    ]);
    const low = await requestBodies({ ...baseConfig, COMPONENT_REVIEW_THINK: "low" });
    expect(low.map((body) => JSON.parse(body).think)).toEqual(["low", "low", "low", "low", "low", "low"]);
    expect(low.map((body) => JSON.parse(body).options.num_predict)).toEqual([6_144, 6_144, 6_144, 6_144, 6_144, 6_144]);
    expect(digest(low)).toEqual([
      "e2c24c44d0ff700ef607d907dc81d836b9cfdcdc24ea3d6b26662be3d4ec5d1a",
      "aedab4a49e702908bd10c542da7b3533455e7c13aeb4c722963dde4b6c706276",
      "7661effd0e5d62f2bff31c6a265b930f8486e244a25ab45da8a7151aab632d93",
      "d5ce4cab93185f165126a7848b49d66cd5ce7fe8064c328851bf5d3b0d76de93",
      "9aab7277edfa848f4f8c0cfff177fb51b904069a32b15aa0d1d3074a1537b901",
      "9754e9e10662783b8d6b12b98a8ca5a590b34106650086fff05ef5b9ef470029",
    ]);
  });
});
