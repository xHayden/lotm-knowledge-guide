// Class B same-chapter cross-chunk duplicate replay.
// Replays the audited "second mention declines the exact-match current card"
// decisions under the committed rebuild configuration (card v2 + same-chapter
// guard + sorted current segment), then tests remedy D: one added
// demonstration teaching the missing shape — exact-name current-chapter card
// continuation -> existing current:N.
import { z } from "zod";
import { createDatabase } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/index.ts";
import {
  sourceContextForEntity,
  entityResolutionSystemPromptV2,
  entityResolutionSystemPromptV2Guarded,
  entityResolutionOutputSchemaForHandles,
  sortCurrentCardSegment,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/identity-resolution.ts";
import {
  entityResolutionDemonstrationsV2,
  entityResolutionDemonstrationsV2Guarded,
  toResolverCardV2Candidate,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/prompts/demonstrations.ts";

const { connection } = createDatabase(
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres",
);

// ---- resolver tool definitions (verbatim shape from identity-resolution.ts) ----
const candidateExpansionArgumentsSchema = z.object({
  candidateHandle: z.string().min(1),
  query: z.string().trim().min(1).max(200).optional(),
});
const neighborExpansionArgumentsSchema =
  candidateExpansionArgumentsSchema.extend({
    direction: z.enum(["incoming", "outgoing", "both"]).default("both"),
    predicates: z.array(z.string().trim().min(1).max(100)).max(8).default([]),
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

// ---- remedy D: the missing worked example ----
// Exact-name current-chapter card, plain narrative continuity, no explicit
// identity statement — the shape of every audited Class B failure.
const exactNameCurrentContinuationDemonstration = {
  user: {
    currentChapter: 8,
    sourceBlocks: [
      {
        blockId: "demo-resolution-8",
        passages: [
          "“I finished the morning ledger,” Bram said, setting down his pen at the archive counter.",
        ],
      },
    ],
    referent: {
      proposedName: "Bram",
      proposedKind: "person",
      blockId: "demo-resolution-8",
      evidenceQuote: "Bram said",
      candidates: [
        {
          candidateHandle: "current:0",
          source: "current_chapter",
          name: "Bram",
          nameKind: "name",
          matchedDesignation: null,
          kind: "person",
          firstKnownChapter: 8,
          exactMatch: true,
          lexicalMatch: true,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Bram",
          retrieval: "exact-name",
          excerpt:
            "[target b2]\nBram unlocked the archive counter at dawn and set out the day’s ledger.\n\n[adjacent b3]\nThe reading room stayed empty until the first patrons arrived.",
          knownDesignations: ["Bram"],
        },
      ],
    },
  },
  assistant: {
    decision: "existing",
    candidateHandle: "current:0",
    designationKind: "name",
  },
};

// ---- audited cases (latest 'new' decision per chapter/block) ----
const cases = {
  rochelle: { label: "ch29-b26 Mrs. Rochelle (dup pair 1f220b8c/44d6189c)", chapter: 29, blockId: "b26" },
  klee: { label: "ch42-b62 Klee (dup pair 36ec5547/a69d8e5a; heading-born card)", chapter: 42, blockId: "b62" },
  rozanne: { label: "ch17-b47 Rozanne (dup pair 654d233c/f4c0f29c)", chapter: 17, blockId: "b47" },
  ghost: { label: "ch34-b41 Ghost Shark blood (dup 6a6c0363/7e546afa)", chapter: 34, blockId: "b41" },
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

async function auditRow(chapter, blockId) {
  const rows = await connection`
    select proposed_name, proposed_kind, evidence_quote, candidate_set
    from knowledge.entity_resolution_decisions
    where current_chapter = ${chapter} and block_id = ${blockId}
      and decision = 'new'
    order by created_at desc limit 1`;
  if (rows.length === 0) throw new Error(`no audit row ${chapter}/${blockId}`);
  return rows[0];
}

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

async function buildRequest(testCase, transformCards) {
  const row = await auditRow(testCase.chapter, testCase.blockId);
  const rawCards = row.candidate_set.map(restoreKeyOrder);
  const blocks = await chapterBlocks(testCase.chapter);
  const target = blocks.find((b) => b.id === testCase.blockId);
  if (!target) throw new Error(`target block missing ${testCase.blockId}`);
  const context = sourceContextForEntity(target, row.evidence_quote, blocks);
  const v2cards = rawCards.map(toResolverCardV2Candidate);
  const cards = transformCards ? transformCards(v2cards) : v2cards;
  return {
    currentChapter: testCase.chapter,
    sourceBlocks: [{ blockId: testCase.blockId, passages: [context] }],
    referent: {
      proposedName: row.proposed_name,
      proposedKind: row.proposed_kind,
      blockId: testCase.blockId,
      evidenceQuote: row.evidence_quote,
      candidates: cards,
    },
  };
}

async function ask(system, demos, request, handles) {
  if (process.env.DRY === "1") {
    const currents = request.referent.candidates.filter(
      (c) => c.source === "current_chapter",
    );
    const exact = request.referent.candidates.findIndex(
      (c) => c.source === "current_chapter" && c.exactMatch,
    );
    return JSON.stringify({
      dry: true,
      cards: request.referent.candidates.length,
      currents: currents.length,
      firstExactCurrentIndex: exact,
      firstExactCurrentHandle:
        request.referent.candidates[exact]?.candidateHandle ?? null,
      demoCount: demos.length,
      contextHead: request.sourceBlocks[0].passages[0].slice(0, 120),
    });
  }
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
      options: { temperature: 0, seed: 42, num_predict: 12288, num_ctx: 131072 },
      messages,
    }),
  });
  const payload = await response.json();
  const toolCalls = payload.message?.tool_calls ?? [];
  if (toolCalls.length > 0) return `TOOL_CALLS: ${JSON.stringify(toolCalls)}`;
  return payload.message?.content ?? JSON.stringify(payload);
}

const conditions = {
  // What actually ran at ch42 (card v2, no guard, registry card order).
  asrun: {
    label: "as-run (v2 unguarded, unsorted)",
    prompt: entityResolutionSystemPromptV2,
    demos: entityResolutionDemonstrationsV2,
    transform: null,
  },
  // The committed rebuild configuration (flags default on).
  rebuild: {
    label: "rebuild config (v2 guarded + sorted)",
    prompt: entityResolutionSystemPromptV2Guarded,
    demos: entityResolutionDemonstrationsV2Guarded,
    transform: sortCurrentCardSegment,
  },
  // Rebuild configuration + remedy D demonstration.
  rebuildD: {
    label: "rebuild + remedy D (exact-name current demo)",
    prompt: entityResolutionSystemPromptV2Guarded,
    demos: [
      ...entityResolutionDemonstrationsV2Guarded,
      exactNameCurrentContinuationDemonstration,
    ],
    transform: sortCurrentCardSegment,
  },
};

const conditionKeys = (process.argv[2] ?? "rebuild").split(",");
const caseKeys = (process.argv[3] ?? "rochelle").split(",");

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
      `${condition.label}: ${JSON.stringify(parsed)}${chosen ? ` -> ${chosen.name} [${chosen.source}]` : ""} (${((Date.now() - started) / 1000).toFixed(0)}s)`,
    );
  }
}
await connection.end();
