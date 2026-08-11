import { readFileSync } from "node:fs";
import { z } from "zod";
import { createDatabase } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/index.ts";
import {
  sourceContextForEntity,
  entityResolutionSystemPromptV2Guarded,
  entityResolutionOutputSchemaForHandles,
  sortCurrentCardSegment,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/identity-resolution.ts";
import {
  entityResolutionDemonstrationsV2Guarded,
  toResolverCardV2Candidate,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/prompts/demonstrations.ts";

const { connection } = createDatabase(
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres",
);

async function chapterBlocks(chapter) {
  const blocks = await connection`
    select b.block_id, b.block_order, b.kind, b.exact_text
    from source.source_blocks b join source.documents d on d.id = b.document_id
    where d.canonical_chapter = ${chapter} order by b.block_order`;
  return blocks.map((b) => ({
    id: b.block_id,
    order: b.block_order,
    kind: b.kind,
    text: b.exact_text,
  }));
}

const candidateExpansionArgumentsSchema = z.object({
  candidateHandle: z.string().min(1),
  query: z.string().trim().min(1).max(200).optional(),
});
const neighborExpansionArgumentsSchema =
  candidateExpansionArgumentsSchema.extend({
    direction: z.enum(["incoming", "outgoing", "both"]).default("both"),
    predicates: z
      .array(z.string().trim().min(1).max(100))
      .max(8)
      .default([]),
  });
function jsonSchemaParameters(schema) {
  const { $schema: _schema, ...parameters } = z.toJSONSchema(schema);
  return parameters;
}
const resolverToolDefinitions = [
  {
    type: "function",
    function: {
      name: "get_candidate_facts",
      description:
        "Read compact Chapter N-1 facts for one prior_chapter candidate already shown for the current referent. Use only when the candidate cards do not establish whether the mention continues that entity.",
      parameters: jsonSchemaParameters(candidateExpansionArgumentsSchema),
    },
  },
  {
    type: "function",
    function: {
      name: "get_candidate_neighbors",
      description:
        "Read compact Chapter N-1 relationships for one prior_chapter candidate already shown for the current referent. Use only when local role, family, possession, affiliation, or location context can distinguish candidates.",
      parameters: jsonSchemaParameters(neighborExpansionArgumentsSchema),
    },
  },
];

// production key order (copied from .replay-ch42-faithful.mjs)
function restoreKeyOrder(card) {
  if (card.source === "prior_chapter") {
    return {
      candidateHandle: card.candidateHandle,
      name: card.name,
      nameKind: card.nameKind,
      matchedDesignation: card.matchedDesignation,
      kind: card.kind,
      firstKnownChapter: card.firstKnownChapter,
      exactMatch: card.exactMatch,
      lexicalMatch: card.lexicalMatch,
      semanticDistance: card.semanticDistance,
      excerpt: card.excerpt,
      source: card.source,
      nameContainment: card.nameContainment,
      sameEvidence: card.sameEvidence,
    };
  }
  return {
    candidateHandle: card.candidateHandle,
    source: card.source,
    name: card.name,
    nameKind: card.nameKind,
    matchedDesignation: card.matchedDesignation,
    kind: card.kind,
    firstKnownChapter: card.firstKnownChapter,
    exactMatch: card.exactMatch,
    lexicalMatch: card.lexicalMatch,
    nameContainment: card.nameContainment,
    sameEvidence: card.sameEvidence,
    semanticDistance: card.semanticDistance,
    excerpt: card.excerpt,
    knownDesignations: card.knownDesignations,
  };
}

async function ask(system, demos, request, handles) {
  const outputSchema = entityResolutionOutputSchemaForHandles(handles);
  const responseSchema = z.toJSONSchema(outputSchema);
  const contract = [
    "FINAL RESPONSE CONTRACT:",
    "When no more tools are needed, return only one JSON object that exactly matches this JSON Schema. Do not rename keys, omit required fields, add prose, or use Markdown fences.",
    JSON.stringify(responseSchema),
  ].join("\n");
  const messages = [
    { role: "system", content: [system, contract].join("\n\n") },
    ...demos.flatMap((d) => [
      { role: "user", content: JSON.stringify(d.user) },
      { role: "assistant", content: JSON.stringify(d.assistant) },
    ]),
    { role: "user", content: JSON.stringify(request) },
  ];
  const response = await fetch("http://127.0.0.1:11434/api/chat", {
    method: "POST",
    body: JSON.stringify({
      model: "gemma4:26b-mlx",
      stream: false,
      think: false,
      tools: resolverToolDefinitions,
      format: responseSchema,
      options: {
        temperature: 0,
        seed: 42,
        num_predict: 12288,
        num_ctx: 131072,
      },
      messages,
    }),
  });
  const payload = await response.json();
  const toolCalls = payload.message?.tool_calls ?? [];
  if (toolCalls.length > 0) {
    return `TOOL_CALLS: ${JSON.stringify(toolCalls)}`;
  }
  return payload.message?.content ?? JSON.stringify(payload);
}

// ---- load audited ch13 candidate set ----
const rawCards = readFileSync("/tmp/ch13_candidates.jsonl", "utf8")
  .split("\n")
  .filter((line) => line.trim())
  .map((line) => JSON.parse(line))
  .map(restoreKeyOrder);

// The missing prior card exactly as production retrieval WOULD emit it had the
// exact-designation lane included entity a0d14e16 (ch9 "The Hanged Man"):
// exact match sorts first -> candidate:0; existing priors shift by one.
function withInjectedCard(cards, excerpt) {
  const priors = cards.filter((c) => c.source === "prior_chapter");
  const currents = cards.filter((c) => c.source !== "prior_chapter");
  const injected = {
    candidateHandle: "candidate:0",
    name: "The Hanged Man",
    nameKind: "name",
    matchedDesignation: "The Hanged Man",
    kind: "person",
    firstKnownChapter: 9,
    exactMatch: true,
    lexicalMatch: true,
    semanticDistance: null,
    excerpt,
    source: "prior_chapter",
    nameContainment: false,
    sameEvidence: false,
  };
  const shifted = priors.map((card, index) => ({
    ...card,
    candidateHandle: `candidate:${index + 1}`,
  }));
  return [injected, ...shifted, ...currents];
}

const testCase = {
  chapter: 13,
  blockId: "b4",
  proposedName: "The Hanged Man",
  proposedKind: "unknown",
  evidenceQuote: "The Hanged Man",
};

async function buildRequest(cards) {
  const blocks = await chapterBlocks(testCase.chapter);
  const target = blocks.find((b) => b.id === testCase.blockId);
  if (!target) throw new Error(`target block missing ${testCase.blockId}`);
  const context = sourceContextForEntity(
    target,
    testCase.evidenceQuote,
    blocks,
  );
  const v2cards = sortCurrentCardSegment(
    cards.map(toResolverCardV2Candidate),
  );
  return {
    currentChapter: testCase.chapter,
    sourceBlocks: [{ blockId: testCase.blockId, passages: [context] }],
    referent: {
      proposedName: testCase.proposedName,
      proposedKind: testCase.proposedKind,
      blockId: testCase.blockId,
      evidenceQuote: testCase.evidenceQuote,
      candidates: v2cards,
    },
  };
}

const conditions = {
  baseline: { label: "baseline (audited cards, guarded prod arm)", cards: rawCards },
  fixed: {
    label: "retrieval fix (exact-designation lane card injected, empty excerpt)",
    cards: withInjectedCard(rawCards, ""),
  },
  fixedExcerpt: {
    label: "retrieval fix + entity_name-doc excerpt",
    cards: withInjectedCard(rawCards, "person: The Hanged Man"),
  },
};

const conditionKeys = (process.argv[2] ?? "baseline,fixed").split(",");
for (const key of conditionKeys) {
  const condition = conditions[key];
  if (!condition) throw new Error(`unknown condition ${key}`);
  const request = await buildRequest(condition.cards);
  const handles = request.referent.candidates.map((c) => c.candidateHandle);
  const started = Date.now();
  const answer = await ask(
    entityResolutionSystemPromptV2Guarded,
    entityResolutionDemonstrationsV2Guarded,
    request,
    handles,
  );
  let parsed;
  try {
    parsed = JSON.parse(answer);
  } catch {
    parsed = { raw: answer };
  }
  const chosen =
    parsed.candidateHandle &&
    request.referent.candidates.find(
      (c) => c.candidateHandle === parsed.candidateHandle,
    );
  console.log(
    `${condition.label}: ${JSON.stringify(parsed)}${
      chosen ? ` -> ${chosen.name} (${chosen.source}, firstKnownChapter ${chosen.firstKnownChapter})` : ""
    } (${((Date.now() - started) / 1000).toFixed(0)}s)`,
  );
}
await connection.end();
