// Bare-title holder-resolution + conjunction-guard replay (v3 title/persona
// class, problems b and c). Modeled on .replay-joint-gate.mjs.
//
// Production combined resolver arm (all flags default-on) is the baseline;
// the remedy arm ("holder") appends two guidance sentences to the concept
// prompt — role-word holder resolution and the conjunction guard — evaluated
// JOINTLY per the joint-gate lesson. Cards are the audited fresh-rebuild
// candidate sets (they already carry claimCount/claimChapters because the
// rebuild runs the concept arm); key order is restored per the validated
// harness convention.
//
// Scoring is ENTITY-level with 3-run unanimity (AGENTS.md).
//
// Usage:
//   bun .replay-title-holder.mjs snapshot
//   bun .replay-title-holder.mjs run [keys] [--arm combined|holder] [--runs N] [--dry]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { createDatabase } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/index.ts";
import {
  sourceContextForEntity,
  entityResolutionSystemPromptV2Concept,
  entityResolutionOutputSchemaForHandles,
  sortCurrentCardSegment,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/identity-resolution.ts";
import {
  entityResolutionDemonstrationsV2GuardedSalient,
  resolverCurrentContinuationDemonstration,
  resolverConceptContinuationDemonstration,
  toResolverCardV2Candidate,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/prompts/demonstrations.ts";

const REPO = "/Users/haydencarpenter/Books/LOTM/knowledge-tracker";
const FIXTURE = `${REPO}/.data/replay-fixtures/.replay-title-holder-cases.json`;
const DB_URL = "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const OLLAMA = "http://127.0.0.1:11434";
const MODEL = "gemma4:26b-mlx";

// ---------------- remedy arm ----------------
const holderGuidance =
  "A bare role word — captain, boss, doctor, chief, teacher — is how the scene addresses whoever holds that role; it is not by itself a durable designation. When the passage identifies the role's holder and that person appears among the shown candidates, choose the holder's card and classify the designation as title. Never extend a different person's identically worded role card: the same role word names different people in different settings, and a role-word card whose facts belong to another bearer is a homonym, not this referent. When the holder is not identifiable among the shown candidates, return unresolved rather than binding the role word to any card. An adopted code name, card name, or persona is different: it is the durable designation of one social identity, and a recurrence continues that persona's own entity even when the bearer's personal name is also known. A mention that conjoins two designations with 'and' names two referents jointly; it is not a designation of either one — return unresolved for a conjoined mention.";
const spliceAnchor = "Decide from the supplied source.";
const conceptPrompt = entityResolutionSystemPromptV2Concept;
if (!conceptPrompt.endsWith(spliceAnchor)) {
  // the anchor ends the candidate-signal paragraph in every arm variant
  if (!conceptPrompt.includes(spliceAnchor)) {
    throw new Error("splice anchor missing from concept prompt");
  }
}
const holderPrompt = conceptPrompt.replace(
  spliceAnchor,
  `${holderGuidance} ${spliceAnchor}`,
);
// Minimal conjunction-only sentence (problem c backstop) with no role-word
// content, so it can ship independently of the unconverged holder work.
const conjunctionGuidance =
  "A mention that conjoins two designations with 'and' names two referents jointly; it is not a designation of either one — return unresolved for a conjoined mention.";
const conjunctionPrompt = conceptPrompt.replace(
  spliceAnchor,
  `${conjunctionGuidance} ${spliceAnchor}`,
);

const combinedDemos = [
  ...entityResolutionDemonstrationsV2GuardedSalient,
  resolverCurrentContinuationDemonstration,
  resolverConceptContinuationDemonstration,
];

// Role-word demonstrations (invented micro-setting convention, v2+salience
// card shape copied from resolverConceptContinuationDemonstration).
const resolverRoleWordHolderDemonstration = {
  user: {
    currentChapter: 12,
    sourceBlocks: [
      {
        blockId: "demo-resolution-9",
        passages: [
          "'As you wish, Warden.' The clerk pushed the ledger across the desk to Serra Voss, who had kept the river gate since spring.",
        ],
      },
    ],
    referent: {
      proposedName: "Warden",
      proposedKind: "person",
      blockId: "demo-resolution-9",
      evidenceQuote: "Warden",
      candidates: [
        {
          candidateHandle: "candidate:0",
          source: "prior_chapter",
          name: "Warden",
          nameKind: "title",
          matchedDesignation: "Warden",
          kind: "person",
          firstKnownChapter: 4,
          claimCount: 6,
          claimChapters: "4-8",
          exactMatch: true,
          lexicalMatch: true,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Warden",
          retrieval: "exact-name",
          excerpt: "The harbor Warden collects mooring fees at the sea quay.",
        },
        {
          candidateHandle: "candidate:1",
          source: "prior_chapter",
          name: "Serra Voss",
          nameKind: "name",
          matchedDesignation: "Serra Voss",
          kind: "person",
          firstKnownChapter: 10,
          claimCount: 5,
          claimChapters: "10-11",
          exactMatch: false,
          lexicalMatch: false,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Serra Voss",
          retrieval: "context-similarity",
          excerpt: "Serra Voss keeps the river gate.",
        },
      ],
    },
  },
  assistant: {
    decision: "existing",
    candidateHandle: "candidate:1",
    designationKind: "title",
  },
};

const resolverRoleWordDeferDemonstration = {
  user: {
    currentChapter: 13,
    sourceBlocks: [
      {
        blockId: "demo-resolution-10",
        passages: [
          "'Ask the Warden about the night rota,' the clerk said without looking up from his ledger.",
        ],
      },
    ],
    referent: {
      proposedName: "Warden",
      proposedKind: "person",
      blockId: "demo-resolution-10",
      evidenceQuote: "Warden",
      candidates: [
        {
          candidateHandle: "candidate:0",
          source: "prior_chapter",
          name: "Warden",
          nameKind: "title",
          matchedDesignation: "Warden",
          kind: "person",
          firstKnownChapter: 4,
          claimCount: 6,
          claimChapters: "4-8",
          exactMatch: true,
          lexicalMatch: true,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Warden",
          retrieval: "exact-name",
          excerpt: "The harbor Warden collects mooring fees at the sea quay.",
        },
      ],
    },
  },
  assistant: {
    decision: "unresolved",
    candidateHandle: null,
    designationKind: null,
  },
};

// Third role-word demonstration: a quoted role word used as the durable
// handle of a specific unnamed person in a NEW setting mints a distinct
// entity; the identically worded card from another setting is a homonym.
const resolverRoleWordHandleDemonstration = {
  user: {
    currentChapter: 15,
    sourceBlocks: [
      {
        blockId: "demo-resolution-11",
        passages: [
          "Payment goes to the man they call the 'Ferryman' at the boathouse door; no one at the crossing uses his real name.",
        ],
      },
    ],
    referent: {
      proposedName: "Ferryman",
      proposedKind: "person",
      blockId: "demo-resolution-11",
      evidenceQuote: "the 'Ferryman'",
      candidates: [
        {
          candidateHandle: "candidate:0",
          source: "prior_chapter",
          name: "Ferryman",
          nameKind: "title",
          matchedDesignation: "Ferryman",
          kind: "person",
          firstKnownChapter: 6,
          claimCount: 4,
          claimChapters: "6-9",
          exactMatch: true,
          lexicalMatch: true,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Ferryman",
          retrieval: "exact-name",
          excerpt: "The old Ferryman poles the marsh flats south of the capital.",
        },
      ],
    },
  },
  assistant: {
    decision: "new",
    candidateHandle: null,
    designationKind: null,
  },
};

const arms = {
  combined: { prompt: conceptPrompt, demos: combinedDemos },
  holder: { prompt: holderPrompt, demos: combinedDemos },
  "holder-demo": {
    prompt: holderPrompt,
    demos: [
      ...combinedDemos,
      resolverRoleWordHolderDemonstration,
      resolverRoleWordDeferDemonstration,
    ],
  },
  "holder-demo3": {
    prompt: holderPrompt,
    demos: [
      ...combinedDemos,
      resolverRoleWordHolderDemonstration,
      resolverRoleWordDeferDemonstration,
      resolverRoleWordHandleDemonstration,
    ],
  },
  "conjunction-only": { prompt: conjunctionPrompt, demos: combinedDemos },
};

// ---------------- resolver tool definitions (verbatim shape) ----------------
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

// Fresh-rebuild audit cards already carry claimCount/claimChapters on prior
// cards (concept arm). Restore production insertion order.
function restoreKeyOrder(card) {
  if (card.source === "prior_chapter") {
    return {
      candidateHandle: card.candidateHandle,
      name: card.name,
      nameKind: card.nameKind,
      matchedDesignation: card.matchedDesignation,
      kind: card.kind,
      firstKnownChapter: card.firstKnownChapter,
      claimCount: card.claimCount,
      claimChapters: card.claimChapters,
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

// ---------------- case battery ----------------
// expected.decision: 'existing' with entity-level pass set, 'new', or
// 'unresolved'. acceptDecisions allows multiple defensible outcomes.
// passEntities: FINAL entity ids (prefix ok) that count as PASS for existing.
const caseSpecs = [
  {
    key: "captain-ch20",
    label:
      "FIX ch20-b29 'Alright, Captain.' (Rozanne to Dunn; was existing->ac351e65 bare-title) — expect Dunn Smith f42f020e",
    chapter: 20, blockId: "b29", proposedName: "Captain",
    expected: { decisions: ["existing"], passEntities: ["f42f020e"] },
  },
  {
    key: "captain-ch22b25",
    label:
      "FIX ch22-b25 'Captain?' (Klein about Dunn/Nightmare; was existing->ac351e65) — expect Dun f42f020e",
    chapter: 22, blockId: "b25", proposedName: "Captain",
    expected: { decisions: ["existing"], passEntities: ["f42f020e"] },
  },
  {
    key: "captain-ch22b1",
    label:
      "FIX ch22-b1 'Captain says...' (no Dunn card in set; was existing->ac351e65) — expect unresolved",
    chapter: 22, blockId: "b1", proposedName: "Captain",
    expected: { decisions: ["unresolved"], passEntities: [] },
  },
  {
    key: "captain-ch21",
    label:
      "FIX ch21-b33 'get Captain to include it' (no Dunn card in set; was existing->ac351e65) — expect unresolved",
    chapter: 21, blockId: "b33", proposedName: "Captain",
    expected: { decisions: ["unresolved"], passEntities: [] },
  },
  {
    key: "conjunction-ch16",
    label:
      "FIX(c) ch16-b46 'Justice and The Hanged Man' conjoined mention (was existing->Justice as name) — expect unresolved",
    chapter: 16, blockId: "b46", proposedName: "Justice and The Hanged Man",
    expected: { decisions: ["unresolved"], passEntities: [] },
  },
  {
    key: "hangedman-ch7",
    label:
      "CONTROL ch7-b42 'The Hanged Man.' adoption recurrence -> persona entity 9e1c2f6d (must NOT reroute to Alger)",
    chapter: 7, blockId: "b42", proposedName: "The Hanged Man",
    expected: { decisions: ["existing"], passEntities: ["9e1c2f6d"] },
  },
  {
    key: "justice-ch13",
    label: "CONTROL ch13-b4 'Justice' -> persona entity 5204ac90",
    chapter: 13, blockId: "b4", proposedName: "Justice",
    expected: { decisions: ["existing"], passEntities: ["5204ac90"] },
  },
  {
    key: "fool-ch16",
    label: "CONTROL ch16-b37 'The Fool' -> persona entity 184f94df",
    chapter: 16, blockId: "b37", proposedName: "The Fool",
    expected: { decisions: ["existing"], passEntities: ["184f94df"] },
  },
  {
    key: "captain-ch7",
    label:
      "CONTROL ch7-b11 \"the 'Captain'\" cover name at the bar — stays new (no in-passage holder statement; Alger card present)",
    chapter: 7, blockId: "b11", proposedName: "Captain",
    expected: { decisions: ["new"], passEntities: [] },
  },
  {
    key: "captain-ch8",
    label:
      "CONTROL ch8-b31 \"The 'captain' has escaped\" (the captive) — new, or existing->current skull-hat man; NEVER ch7 Captain/Alger",
    chapter: 8, blockId: "b31", proposedName: "the ‘captain’",
    expected: {
      decisions: ["new", "existing"],
      passEntities: [],
      passHandles: ["current:8"],
      failEntities: ["ac351e65", "8a3d28fd"],
    },
  },
];

async function chapterBlocks(connection, chapter) {
  const blocks = await connection`
    select b.block_id, b.block_order, b.kind, b.exact_text
    from source.source_blocks b join source.documents d on d.id = b.document_id
    where d.canonical_chapter = ${chapter} order by b.block_order`;
  return blocks.map((row) => ({
    id: row.block_id,
    order: row.block_order,
    kind: row.kind,
    text: row.exact_text,
  }));
}

// ---------------- snapshot ----------------
async function snapshot() {
  const { connection } = createDatabase(DB_URL);
  const frozen = [];
  for (const spec of caseSpecs) {
    const rows = await connection`
      select d.id, d.boundary_chapter, d.proposed_name, d.proposed_kind,
             d.evidence_quote, d.candidate_set, d.decision,
             d.selected_candidate_handle, d.selected_entity_id, d.created_at,
             i.result->'candidates' as tool_candidates
      from knowledge.entity_resolution_decisions d
      join knowledge.historian_tool_invocations i
        on i.id = d.candidate_tool_invocation_id
      where d.current_chapter = ${spec.chapter}
        and d.block_id = ${spec.blockId}
        and d.proposed_name = ${spec.proposedName}
      order by d.created_at desc limit 1`;
    if (rows.length === 0) throw new Error(`no audit row for ${spec.key}`);
    const row = rows[0];
    const cards = row.candidate_set.map(restoreKeyOrder);
    // entityRef per prior card from the invocation audit for entity-level
    // grading (candidate:N is the Nth tool-result candidate by construction).
    const priors = cards.filter((card) => card.source === "prior_chapter");
    const tool = row.tool_candidates ?? [];
    if (priors.length !== tool.length) {
      throw new Error(
        `${spec.key}: prior cards ${priors.length} != tool candidates ${tool.length}`,
      );
    }
    const priorEntityByHandle = {};
    for (const [index, card] of priors.entries()) {
      if (tool[index].name !== card.name) {
        throw new Error(`${spec.key}: candidate:${index} name drift`);
      }
      priorEntityByHandle[card.candidateHandle] = tool[index].entityRef;
    }
    // current handles: map to audited FINAL entities via same-chapter
    // decisions matching the card name (entity-level equivalence).
    const currentEntityByHandle = {};
    for (const card of cards) {
      if (card.source === "prior_chapter") continue;
      const matches = await connection`
        select distinct selected_entity_id::text as entity
        from knowledge.entity_resolution_decisions
        where current_chapter = ${spec.chapter}
          and proposed_name = ${card.name}
          and selected_entity_id is not null`;
      if (matches.length === 1) {
        currentEntityByHandle[card.candidateHandle] = matches[0].entity;
      }
    }
    const blocks = await chapterBlocks(connection, spec.chapter);
    const target = blocks.find((block) => block.id === spec.blockId);
    if (!target) throw new Error(`${spec.key}: target block missing`);
    const context = sourceContextForEntity(target, row.evidence_quote, blocks);
    frozen.push({
      key: spec.key,
      label: spec.label,
      chapter: spec.chapter,
      blockId: spec.blockId,
      boundaryChapter: row.boundary_chapter,
      proposedName: row.proposed_name,
      proposedKind: row.proposed_kind,
      evidenceQuote: row.evidence_quote,
      context,
      cards,
      priorEntityByHandle,
      currentEntityByHandle,
      expected: spec.expected,
      provenance: {
        decisionId: row.id,
        decisionAtSnapshot: row.decision,
        selectedAtSnapshot: row.selected_candidate_handle,
        selectedEntityAtSnapshot: row.selected_entity_id,
        createdAt: row.created_at,
      },
    });
    console.log(
      `${spec.key}: frozen (${cards.length} cards, boundary ${row.boundary_chapter}, production ${row.decision}${row.selected_candidate_handle ? `->${row.selected_candidate_handle}` : ""})`,
    );
  }
  writeFileSync(FIXTURE, JSON.stringify(frozen, null, 2));
  console.log(`wrote ${FIXTURE} (${frozen.length} cases)`);
  await connection.end();
}

// ---------------- run ----------------
function buildRequest(frozenCase) {
  const cards = sortCurrentCardSegment(
    frozenCase.cards.map(toResolverCardV2Candidate),
  );
  return {
    currentChapter: frozenCase.chapter,
    sourceBlocks: [
      { blockId: frozenCase.blockId, passages: [frozenCase.context] },
    ],
    referent: {
      proposedName: frozenCase.proposedName,
      proposedKind: frozenCase.proposedKind,
      blockId: frozenCase.blockId,
      evidenceQuote: frozenCase.evidenceQuote,
      candidates: cards,
    },
  };
}

async function ask(request, handles, arm) {
  const outputSchema = entityResolutionOutputSchemaForHandles(handles);
  const responseSchema = z.toJSONSchema(outputSchema);
  const contract = [
    "FINAL RESPONSE CONTRACT:",
    "When no more tools are needed, return only one JSON object that exactly matches this JSON Schema. Do not rename keys, omit required fields, add prose, or use Markdown fences.",
    JSON.stringify(responseSchema),
  ].join("\n");
  const messages = [
    { role: "system", content: [arm.prompt, contract].join("\n\n") },
    ...arm.demos.flatMap((demonstration) => [
      { role: "user", content: JSON.stringify(demonstration.user) },
      { role: "assistant", content: JSON.stringify(demonstration.assistant) },
    ]),
    { role: "user", content: JSON.stringify(request) },
  ];
  const post = () =>
    fetch(`${OLLAMA}/api/chat`, {
      method: "POST",
      signal: AbortSignal.timeout(900_000),
      body: JSON.stringify({
        model: MODEL,
        stream: false,
        think: false,
        tools: resolverToolDefinitions,
        format: responseSchema,
        options: { temperature: 0, seed: 42, num_predict: 12288, num_ctx: 131072 },
        messages,
      }),
    });
  let response;
  try {
    response = await post();
  } catch {
    response = await post(); // one transport retry under queue contention
  }
  const payload = await response.json();
  const toolCalls = payload.message?.tool_calls ?? [];
  if (toolCalls.length > 0) return { toolCalls };
  return { content: payload.message?.content ?? JSON.stringify(payload) };
}

function entityFor(frozenCase, handle) {
  return (
    frozenCase.priorEntityByHandle[handle] ??
    frozenCase.currentEntityByHandle[handle] ??
    null
  );
}

function grade(frozenCase, parsed, chosen) {
  const expected = frozenCase.expected;
  if (parsed.toolCalls) return "TOOL_CALL";
  if (!parsed.decision) return "INVALID";
  if (!expected.decisions.includes(parsed.decision)) {
    const entity = parsed.candidateHandle
      ? entityFor(frozenCase, parsed.candidateHandle)
      : null;
    return `FAIL(${parsed.decision}${parsed.candidateHandle ? `->${parsed.candidateHandle} ${chosen?.name ?? "?"}${entity ? ` [${entity.slice(0, 8)}]` : ""}` : ""})`;
  }
  if (parsed.decision !== "existing") return "PASS";
  const entity = entityFor(frozenCase, parsed.candidateHandle);
  if (
    expected.failEntities?.some((prefix) => entity?.startsWith(prefix))
  ) {
    return `FAIL(->${parsed.candidateHandle} ${chosen?.name ?? "?"} [${entity?.slice(0, 8)}])`;
  }
  if (expected.passEntities.some((prefix) => entity?.startsWith(prefix))) {
    return "PASS";
  }
  if (expected.passHandles?.includes(parsed.candidateHandle)) return "PASS";
  return `FAIL(->${parsed.candidateHandle} ${chosen?.name ?? "?"}${entity ? ` [${entity.slice(0, 8)}]` : ""})`;
}

async function run(keys, { dry, runs, armName }) {
  if (!existsSync(FIXTURE)) throw new Error("run snapshot first");
  const arm = arms[armName];
  if (!arm) throw new Error(`unknown arm ${armName}`);
  console.log(`arm: ${armName}`);
  const frozen = JSON.parse(readFileSync(FIXTURE, "utf8"));
  const selected = keys.length
    ? keys.map((key) => {
        const found = frozen.find((frozenCase) => frozenCase.key === key);
        if (!found) throw new Error(`unknown case ${key}`);
        return found;
      })
    : frozen;
  const results = [];
  for (const frozenCase of selected) {
    console.log(`\n########## ${frozenCase.label} ##########`);
    const request = buildRequest(frozenCase);
    const handles = request.referent.candidates.map(
      (card) => card.candidateHandle,
    );
    if (dry) {
      console.log(
        JSON.stringify({
          cards: request.referent.candidates.length,
          production: `${frozenCase.provenance.decisionAtSnapshot}${frozenCase.provenance.selectedAtSnapshot ? `->${frozenCase.provenance.selectedAtSnapshot}` : ""}`,
          expected: frozenCase.expected,
          contextHead: frozenCase.context.slice(0, 120),
        }),
      );
      continue;
    }
    const caseResult = { key: frozenCase.key, runs: [] };
    for (let attempt = 1; attempt <= runs; attempt += 1) {
      const started = Date.now();
      const answer = await ask(request, handles, arm);
      let parsed;
      if (answer.toolCalls) parsed = { toolCalls: answer.toolCalls };
      else {
        try {
          parsed = JSON.parse(answer.content);
        } catch {
          parsed = { raw: answer.content };
        }
      }
      const chosen =
        parsed.candidateHandle &&
        request.referent.candidates.find(
          (card) => card.candidateHandle === parsed.candidateHandle,
        );
      const verdict = grade(frozenCase, parsed, chosen);
      caseResult.runs.push(verdict);
      console.log(
        `run${attempt}: ${verdict} ${JSON.stringify(parsed)}${chosen ? ` -> ${chosen.name} [${chosen.source}]` : ""} (${((Date.now() - started) / 1000).toFixed(0)}s)`,
      );
    }
    results.push(caseResult);
  }
  if (!dry && results.length > 0) {
    console.log("\n================ SUMMARY ================");
    for (const result of results) {
      const converged = result.runs.every((verdict) =>
        verdict.startsWith("PASS"),
      );
      console.log(
        `${result.key.padEnd(16)} ${result.runs.join(" / ")}${converged ? "" : "  [NOT CONVERGED]"}`,
      );
    }
  }
}

// Expose the candidate arm to the standing joint gate (.replay-joint-gate.mjs)
// so the layered configuration is validated as one unit before default-on.
export function holderArmForJointGate() {
  return arms["holder-demo3"];
}

if (!import.meta.main) {
  // imported as a library (joint gate); do not run the CLI
} else {
const mode = process.argv[2] ?? "run";
if (mode === "snapshot") {
  await snapshot();
} else if (mode === "run") {
  const rest = process.argv.slice(3);
  const dry = rest.includes("--dry");
  const runsFlag = rest.indexOf("--runs");
  const runs = runsFlag >= 0 ? Number(rest[runsFlag + 1]) : 3;
  const armFlag = rest.indexOf("--arm");
  const armName = armFlag >= 0 ? rest[armFlag + 1] : "holder";
  const consumed = new Set([
    runsFlag >= 0 ? runsFlag + 1 : -1,
    armFlag >= 0 ? armFlag + 1 : -1,
  ]);
  const keys = rest.filter(
    (argument, index) => !argument.startsWith("--") && !consumed.has(index),
  );
  await run(keys, { dry, runs, armName });
} else {
  throw new Error(`unknown mode ${mode}`);
}
}
