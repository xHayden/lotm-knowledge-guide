// Class C replay: single-token concept fragmentation (ch36 Beyonder et al).
// Faithful reconstruction from knowledge.entity_resolution_decisions cards +
// source blocks, following .replay-ch42-faithful.mjs.
import { readFileSync } from "node:fs";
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

const TMP = "/tmp/ccrun-c";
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

// ---------- remedy S: claim-record salience on prior cards ----------
const salienceSentence =
  " claimCount and claimChapters report how many published claims a prior" +
  " candidate has accumulated and over which chapters — a mechanical record" +
  " count, not a judgment. When several candidates match the mention" +
  " equally, they identify which one is the established topic; a same-name" +
  " candidate with zero claims is usually an accidental duplicate of the" +
  " established topic rather than a distinct referent. Like every retrieval" +
  " signal they are context, never identity proof.";
function promptWithSalience(prompt) {
  const spliced = prompt.replace(
    "Decide from the supplied source.",
    "claimCount and claimChapters follow the same rule." +
      salienceSentence +
      " Decide from the supplied source.",
  );
  if (spliced === prompt) throw new Error("SALIENCE SPLICE FAILED");
  return spliced;
}

// Rebuild the v2 card with claimCount/claimChapters inserted after
// firstKnownChapter, mirroring where trusted code would put them.
function withSalience(v2card, claimCount, claimChapters) {
  if (v2card.source !== "prior_chapter") return v2card;
  const out = {};
  for (const [key, value] of Object.entries(v2card)) {
    out[key] = value;
    if (key === "firstKnownChapter") {
      out.claimCount = claimCount;
      out.claimChapters = claimChapters;
    }
  }
  return out;
}

// Demo prior cards get hand-written constant counts (same as production would:
// demos are literals, live cards get trusted SQL counts).
const demoSalience = {
  // second-Mara homonym demo: prior Mara is established
  Mara: [6, "2-7"],
  // masked archivist demo: two candidates, both modestly established
  "Archivist Oren": [4, "3-7"],
  "Archivist Vale": [3, "4-7"],
  // Oren relational continuation
  "Mara's elder brother": [2, "3"],
  // Sela heading-divergence demo
  Sela: [8, "5-7"],
  // Rell same-chapter guard demo
  Rell: [5, "6-7"],
};
function demosWithSalience(demos) {
  return demos.map((demonstration) => ({
    ...demonstration,
    user: {
      ...demonstration.user,
      referent: {
        ...demonstration.user.referent,
        candidates: demonstration.user.referent.candidates.map((card) => {
          if (card.source !== "prior_chapter") return card;
          const key = card.name;
          const [count, span] = demoSalience[key] ?? [3, "2-7"];
          return withSalience(card, count, span);
        }),
      },
    },
  }));
}

// ---------- remedy D: concept-continuation demonstration ----------
// A class term mentioned as what someone became continues the established
// concept entity; the zero-claim same-name duplicate with an empty excerpt is
// not a distinct referent; a concept excerpt naming a different person is
// normal (claims about members are stored near the concept).
const conceptContinuationDemo = {
  user: {
    currentChapter: 9,
    sourceBlocks: [
      {
        blockId: "demo-resolution-8",
        passages: [
          "The orientation ritual concluded at dusk. Mara could now call herself a Lanternkeeper, though the word still felt foreign to her.",
        ],
      },
    ],
    referent: {
      proposedName: "Lanternkeeper",
      proposedKind: "person",
      blockId: "demo-resolution-8",
      evidenceQuote: "a Lanternkeeper",
      candidates: [
        {
          candidateHandle: "candidate:0",
          source: "prior_chapter",
          name: "Lanternkeeper",
          nameKind: "name",
          matchedDesignation: "Lanternkeeper",
          kind: "term",
          firstKnownChapter: 3,
          claimCount: 14,
          claimChapters: "3-8",
          exactMatch: true,
          lexicalMatch: true,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Lanternkeeper",
          retrieval: "exact-name",
          excerpt: "Oren has been a Lanternkeeper for ten years.",
        },
        {
          candidateHandle: "candidate:1",
          source: "prior_chapter",
          name: "Lanternkeeper",
          nameKind: "title",
          matchedDesignation: "Lanternkeeper",
          kind: "unknown",
          firstKnownChapter: 5,
          claimCount: 0,
          claimChapters: null,
          exactMatch: true,
          lexicalMatch: true,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Lanternkeeper",
          retrieval: "exact-name",
          excerpt: "",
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

async function ask(system, demos, request, handles, seed) {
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
        seed,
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

// audit-row v1 key order (psql jsonb alphabetizes)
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

const cases = {
  ch36: {
    label: "ch36-b36 Beyonder (WRONG new; canonical=candidate:0, 55 claims)",
    chapter: 36,
    blockId: "b36",
    proposedName: "Beyonder",
    proposedKind: "other",
    evidenceQuote: "Beyonder",
    cardsFile: `${TMP}/ch36-b36-cards.json`,
    // true published claim counts at the ch35 boundary (obs+relationships)
    salience: {
      "candidate:0": [69, "6-34"],
      "candidate:1": [3, "32"],
      "candidate:2": [0, null],
      "candidate:3": [1, "19"],
      "candidate:4": [52, "19-35"],
      "candidate:5": [32, "19-33"],
      "candidate:6": [59, "16-24"],
      "candidate:7": [37, "13-17"],
    },
    goodHandles: ["candidate:0"],
  },
  ch35: {
    label: "ch35-b40 Spectator (WRONG new; canonical=candidate:0 potion, 9 claims)",
    chapter: 35,
    blockId: "b40",
    proposedName: "Spectator",
    proposedKind: "person",
    evidenceQuote: "Spectator",
    cardsFile: `${TMP}/ch35-b40-cards.json`,
    salience: {
      "candidate:0": [9, "31-34"],
      "candidate:1": [0, null],
    },
    goodHandles: ["candidate:0"],
  },
  ch45: {
    label:
      "GUARD ch45-b36 Nighthawk (WRONG new; right=candidate:1 person@44 w/ 1 claim — salience must not push org)",
    chapter: 45,
    blockId: "b36",
    proposedName: "Nighthawk",
    proposedKind: "person",
    evidenceQuote: "Nighthawk",
    cardsFile: `${TMP}/ch45-b36-cards.json`,
    salience: {
      "candidate:0": [32, "16-42"],
      "candidate:1": [1, "44"],
      "candidate:2": [76, "12-44"],
      "candidate:3": [3, "16"],
      "candidate:4": [0, null],
      "candidate:5": [3, "19"],
      "candidate:6": [0, null],
      "candidate:7": [1, "33"],
    },
    goodHandles: ["candidate:1"],
  },
};

cases.ch44 = {
  label:
    "CONTROL ch44-b10 Nighthawk (RIGHT new — poet person absent; existing->org would be a regression)",
  chapter: 44,
  blockId: "b10",
  proposedName: "Nighthawk",
  proposedKind: "unknown",
  evidenceQuote: "Nighthawk",
  cardsFile: `${TMP}/ch44-b10-cards.json`,
  salience: {
    "candidate:0": [31, "16-42"],
    "candidate:1": [3, "16"],
    "candidate:2": [72, "12-43"],
    "candidate:3": [1, "33"],
    "candidate:4": [3, "19"],
    "candidate:5": [0, null],
    "candidate:6": [0, null],
    "candidate:7": [59, "16-24"],
  },
  goodHandles: [],
  goodDecisions: ["new", "unresolved"],
};

async function buildRequest(testCase, { salience, sortCurrents }) {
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
  let cards = rawCards.map(toResolverCardV2Candidate);
  if (sortCurrents) cards = sortCurrentCardSegment(cards);
  if (salience) {
    cards = cards.map((card) => {
      const record = testCase.salience[card.candidateHandle];
      if (!record || card.source !== "prior_chapter") return card;
      return withSalience(card, record[0], record[1]);
    });
  }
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
  // exact config at failure time: v2 cards, unguarded prompt/demos
  repro: {
    label: "repro (v2 unguarded, as failed in production)",
    prompt: entityResolutionSystemPromptV2,
    demos: entityResolutionDemonstrationsV2,
    salience: false,
    sortCurrents: false,
  },
  // the rebuild config with all committed fixes on
  baseline: {
    label: "baseline (v2 guarded + sorted currents = rebuild config)",
    prompt: entityResolutionSystemPromptV2Guarded,
    demos: entityResolutionDemonstrationsV2Guarded,
    salience: false,
    sortCurrents: true,
  },
  salience: {
    label: "remedy S (claimCount fields + prompt sentence)",
    prompt: promptWithSalience(entityResolutionSystemPromptV2Guarded),
    demos: demosWithSalience(entityResolutionDemonstrationsV2Guarded),
    salience: true,
    sortCurrents: true,
  },
  full: {
    label: "remedy S+D (salience + concept-continuation demo)",
    prompt: promptWithSalience(entityResolutionSystemPromptV2Guarded),
    demos: [
      ...demosWithSalience(entityResolutionDemonstrationsV2Guarded),
      conceptContinuationDemo,
    ],
    salience: true,
    sortCurrents: true,
  },
};

// demo-only arm: concept demo with the claimCount fields stripped, no field
// injection on live cards, stock guarded prompt.
function stripSalience(card) {
  const { claimCount: _c, claimChapters: _s, ...rest } = card;
  return rest;
}
conditions.demoOnly = {
  label: "remedy D only (concept demo, no claimCount)",
  prompt: entityResolutionSystemPromptV2Guarded,
  demos: [
    ...entityResolutionDemonstrationsV2Guarded,
    {
      ...conceptContinuationDemo,
      user: {
        ...conceptContinuationDemo.user,
        referent: {
          ...conceptContinuationDemo.user.referent,
          candidates:
            conceptContinuationDemo.user.referent.candidates.map(
              stripSalience,
            ),
        },
      },
    },
  ],
  salience: false,
  sortCurrents: true,
};

const conditionKeys = (process.argv[2] ?? "baseline").split(",");
const caseKeys = (process.argv[3] ?? "ch36").split(",");
const seeds = (process.argv[4] ?? "42").split(",").map(Number);

for (const caseKey of caseKeys) {
  const testCase = cases[caseKey];
  if (!testCase) throw new Error(`unknown case ${caseKey}`);
  console.log(`\n########## ${testCase.label} ##########`);
  for (const conditionKey of conditionKeys) {
    const condition = conditions[conditionKey];
    if (!condition) throw new Error(`unknown condition ${conditionKey}`);
    const request = await buildRequest(testCase, condition);
    const handles = request.referent.candidates.map(
      (c) => c.candidateHandle,
    );
    for (const seed of seeds) {
      const started = Date.now();
      const answer = await ask(
        condition.prompt,
        condition.demos,
        request,
        handles,
        seed,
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
      const good = (testCase.goodDecisions ?? []).includes(
        parsed.decision,
      )
        ? "GOOD"
        : parsed.decision === "existing" &&
            testCase.goodHandles.includes(parsed.candidateHandle)
          ? "GOOD"
          : parsed.decision === "new"
            ? "BAD(new)"
            : parsed.decision === "existing"
              ? `BAD(->${chosen?.name})`
              : parsed.decision === "unresolved"
                ? "unresolved"
                : "??";
      console.log(
        `${condition.label} seed=${seed}: ${good} ${JSON.stringify(parsed)}${chosen ? ` -> ${chosen.name}/${chosen.kind}` : ""} (${((Date.now() - started) / 1000).toFixed(0)}s)`,
      );
    }
  }
}
await connection.end();
