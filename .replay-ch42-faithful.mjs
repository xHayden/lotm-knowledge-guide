import { readFileSync } from "node:fs";
import { z } from "zod";
import { createDatabase } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/index.ts";
import {
  sourceContextForEntity,
  entityResolutionSystemPromptV2,
  entityResolutionOutputSchemaForHandles,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/identity-resolution.ts";
import {
  entityResolutionDemonstrationsV2,
  toResolverCardV2Candidate,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/prompts/demonstrations.ts";

const TMP = "/tmp/ccrun-replay";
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

// Copied verbatim shape from identity-resolution.ts (not exported).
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

// ---------- remedy (a): prompt sentence ----------
const remedyASentence =
  " Choosing existing for a candidate that shares no designation with the" +
  " mention requires that the supplied passage itself states the identity —" +
  " a renaming, an explicit identification, or an explicit narrative bridge." +
  " Appearing in the same chapter or scene is never that statement.";
const promptWithA = entityResolutionSystemPromptV2.replace(
  "An exact name can still be a\nhomonym. Decide from the supplied source.",
  "An exact name can still be a\nhomonym." +
    remedyASentence +
    " Decide from the supplied source.",
);
if (promptWithA === entityResolutionSystemPromptV2) {
  console.error("REMEDY A SPLICE FAILED — anchor not found");
  process.exit(1);
}

// ---------- remedy (b): demonstration ----------
const zeroOverlapDemo = {
  user: {
    currentChapter: 8,
    sourceBlocks: [
      {
        blockId: "demo-resolution-7",
        passages: [
          "Rell did not answer. He kept sorting the evening post beside the counter, deep in thought.",
        ],
      },
    ],
    referent: {
      proposedName: "Rell",
      proposedKind: "person",
      blockId: "demo-resolution-7",
      evidenceQuote: "Rell did not answer",
      candidates: [
        {
          candidateHandle: "candidate:0",
          source: "prior_chapter",
          name: "Rell",
          nameKind: "name",
          matchedDesignation: "Rell",
          kind: "person",
          firstKnownChapter: 6,
          exactMatch: true,
          lexicalMatch: true,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Rell Danton",
          retrieval: "exact-name",
          excerpt: "Rell Danton delivers the evening post.",
        },
        {
          candidateHandle: "current:0",
          source: "current_chapter",
          name: "Tobin",
          nameKind: "name",
          matchedDesignation: null,
          kind: "person",
          firstKnownChapter: 8,
          exactMatch: false,
          lexicalMatch: false,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Tobin",
          retrieval: "same-chapter",
          excerpt:
            "[target b0]\nChapter 8: Counter Clerk Tobin\n\n[adjacent b1]\nTobin wiped the counter and greeted the morning visitors.",
          knownDesignations: ["Tobin"],
        },
      ],
    },
  },
  assistant: {
    decision: "existing",
    candidateHandle: "candidate:0",
    designationKind: "name",
  },
};
const demosWithB = [...entityResolutionDemonstrationsV2, zeroOverlapDemo];

// ---------- remedy (c'): sort current cards by signal strength ----------
function reorderCurrents(cards) {
  const priors = cards.filter((c) => c.source === "prior_chapter");
  const currents = cards.filter((c) => c.source !== "prior_chapter");
  const score = (c) =>
    (c.exactMatch ? 4 : 0) +
    (c.lexicalMatch ? 2 : 0) +
    (c.nameContainment ? 1 : 0) +
    (c.sameEvidence ? 1 : 0);
  const sorted = [...currents].sort((l, r) => score(r) - score(l));
  return [...priors, ...sorted];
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

const cases = {
  b80: {
    label: "ch42-b80 Leonard (WRONG merge -> current:0 Klee)",
    chapter: 42,
    blockId: "b80",
    proposedName: "Leonard",
    proposedKind: "person",
    evidenceQuote: "Leonard",
    cardsFile: `${TMP}/ch42-b80-cards.json`,
  },
  b84: {
    label: "ch42-b84 Leonard (WRONG merge -> current:0 Klee)",
    chapter: 42,
    blockId: "b84",
    proposedName: "Leonard",
    proposedKind: "person",
    evidenceQuote: "Leonard",
    cardsFile: `${TMP}/ch42-b84-cards.json`,
  },
  b64: {
    label: "CONTROL ch42-b64 Leonard Mitchell (was current:5 — harmless)",
    chapter: 42,
    blockId: "b64",
    proposedName: "Leonard Mitchell",
    proposedKind: "person",
    evidenceQuote: "Leonard Mitchell",
    cardsFile: `${TMP}/ch42-b64-cards.json`,
  },
  captain: {
    label: "CONTROL ch27-b65 Captain (was current:15 Dunn Smith — correct zero-overlap)",
    chapter: 27,
    blockId: "b65",
    proposedName: "Captain",
    proposedKind: "person",
    evidenceQuote: "Captain",
    cardsFile: `${TMP}/ch27-b65-cards.json`,
  },
  klein: {
    label: "CONTROL ch2-b14 Klein Moretti (was current:0 Zhou Mingrui — correct zero-overlap)",
    chapter: 2,
    blockId: "b14",
    proposedName: "Klein Moretti",
    proposedKind: "person",
    evidenceQuote: "Klein Moretti",
    cardsFile: `${TMP}/ch2-b14-cards.json`,
  },
  ch18: {
    label: "ch18-b33 Klein (WRONG merge v1-era -> current:2 Chanis Gate)",
    chapter: 18,
    blockId: "b33",
    proposedName: "Klein",
    proposedKind: "person",
    evidenceQuote: "Klein",
    cardsFile: `${TMP}/ch18-b33-cards.json`,
  },
  ch20a: {
    label: "ch20-b89 Klein Moretti (WRONG merge v1-era -> current:2 Ince Zangwill)",
    chapter: 20,
    blockId: "b89",
    proposedName: "Klein Moretti",
    proposedKind: "person",
    evidenceQuote: "Klein Moretti",
    cardsFile: `${TMP}/ch20-b89-cards.json`,
  },
  ch20b: {
    label: "ch20-b90 Klein (WRONG merge v1-era -> current:1 Sealed Artifact 0-08)",
    chapter: 20,
    blockId: "b90",
    proposedName: "Klein",
    proposedKind: "person",
    evidenceQuote: "Klein",
    cardsFile: `${TMP}/ch20-b90-cards.json`,
  },
  ch26: {
    label: "ch26-b79 Klein (WRONG merge v1-era -> current:1 the priest)",
    chapter: 26,
    blockId: "b79",
    proposedName: "Klein",
    proposedKind: "person",
    evidenceQuote: "Klein",
    cardsFile: `${TMP}/ch26-b79-cards.json`,
  },
  countess: {
    label: "CONTROL ch8-b75 the Countess (was current:32 Mrs. Hall — correct C2 relational continuation)",
    chapter: 8,
    blockId: "b75",
    proposedName: "the Countess",
    proposedKind: "person",
    evidenceQuote: "the Countess",
    cardsFile: `${TMP}/ch8-b75-cards.json`,
  },
};

// psql jsonb sorts keys alphabetically; production JSON.stringify used code
// insertion order. Rebuild the exact production key order per card source.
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

async function buildRequest(testCase, transformCards) {
  const rawCards = JSON.parse(
    readFileSync(testCase.cardsFile, "utf8").trim(),
  ).map(restoreKeyOrder);
  const blocks = await chapterBlocks(testCase.chapter);
  const target = blocks.find((b) => b.id === testCase.blockId);
  if (!target) throw new Error(`target block missing ${testCase.blockId}`);
  const context = sourceContextForEntity(
    target,
    testCase.evidenceQuote,
    blocks,
  );
  const v2cards = rawCards.map(toResolverCardV2Candidate);
  const cards = transformCards ? transformCards(v2cards) : v2cards;
  return {
    currentChapter: testCase.chapter,
    sourceBlocks: [{ blockId: testCase.blockId, passages: [context] }],
    referent: {
      proposedName: testCase.proposedName,
      proposedKind: testCase.proposedKind,
      blockId: testCase.blockId,
      evidenceQuote: testCase.evidenceQuote,
      candidates: cards,
    },
  };
}

const conditions = {
  baseline: { label: "baseline v2", prompt: entityResolutionSystemPromptV2, demos: entityResolutionDemonstrationsV2, transform: null },
  a: { label: "remedy A (prompt sentence)", prompt: promptWithA, demos: entityResolutionDemonstrationsV2, transform: null },
  b: { label: "remedy B (demonstration)", prompt: entityResolutionSystemPromptV2, demos: demosWithB, transform: null },
  ab: { label: "remedy A+B", prompt: promptWithA, demos: demosWithB, transform: null },
  c: { label: "remedy C' (sort currents by signal)", prompt: entityResolutionSystemPromptV2, demos: entityResolutionDemonstrationsV2, transform: reorderCurrents },
  abc: { label: "remedy A+B+C'", prompt: promptWithA, demos: demosWithB, transform: reorderCurrents },
};

const conditionKeys = (process.argv[2] ?? "baseline").split(",");
const caseKeys = (process.argv[3] ?? "b80,b84").split(",");

for (const caseKey of caseKeys) {
  const testCase = cases[caseKey];
  if (!testCase) throw new Error(`unknown case ${caseKey}`);
  console.log(`\n########## ${testCase.label} ##########`);
  for (const conditionKey of conditionKeys) {
    const condition = conditions[conditionKey];
    if (!condition) throw new Error(`unknown condition ${conditionKey}`);
    const request = await buildRequest(testCase, condition.transform);
    const handles = request.referent.candidates.map((c) => c.candidateHandle);
    const started = Date.now();
    const answer = await ask(condition.prompt, condition.demos, request, handles);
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
      `${condition.label}: ${JSON.stringify(parsed)}${chosen ? ` -> ${chosen.name}` : ""} (${((Date.now() - started) / 1000).toFixed(0)}s)`,
    );
  }
}
await connection.end();
