// Faithful claims-phase (relationships_details) replay for the adopted-persona
// same_identity_as contract fix (v3 title/persona class, fix 2a/2b).
//
// Reconstructs the EXACT production request packet for a chapter chunk from
// the fresh-rebuild audit rows (knowledge.entity_resolution_decisions +
// source blocks), through the PRODUCTION code paths (chunkBlocks,
// buildChapterObjectRegistry, withExactClaimReferences, prompts, schemas,
// generation contract). Fidelity is PROVEN, not assumed: `build` recomputes
// the production ingest-cache key (sha256 of JSON.stringify with production
// insertion order) and requires the cache file written by the running rebuild
// to EXIST for the baseline packet. That file's content is the recorded
// baseline output — no baseline model call needed.
//
// Prerequisite (verified for ch5/6/7 from the rebuild log): the chapter
// identity review accepted the resolver draft unchanged
// (chapter_identity_review counts == resolver decision counts), so the claim
// registry is reconstructible from the decisions table alone.
//
// Usage:
//   bun .replay-persona-claims.mjs build              # reconstruct + verify all cases
//   bun .replay-persona-claims.mjs run <case> [--arm fixed|baseline] [--runs N]
// Cases: ch7-adoption (FIX), ch6-fool (FIX), ch5-cards (CONTROL),
//        ch6-epithet (CONTROL)
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { z } from "zod";
import { createDatabase } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/index.ts";
import {
  chunkBlocks,
  buildChapterObjectRegistry,
  withExactClaimReferences,
  extractionPhaseTasks,
  extractionProtocol,
  extractionGenerationContract,
  getExtractionProposalPipelineFingerprint,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/extract.ts";
import {
  wireRelationshipDetailOutputSchema,
  tolerantRelationshipDetailOutputSchema,
  entityKindValues,
  detailKindValues,
  epistemicValues,
  importanceValues,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/contracts.ts";
import {
  chatModelIdentity,
  structuredOutputProtocolVersion,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/llm/src/index.ts";
import { spoilerNeutralSeriesPrimer } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/prompts/series-primer.ts";
import {
  extractionDemonstrationGuide,
  extractionPhaseDemonstrations,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/prompts/demonstrations.ts";

const REPO = "/Users/haydencarpenter/Books/LOTM/knowledge-tracker";
const CACHE_DIR = `${REPO}/.data/ingest-cache`;
const OLLAMA = "http://127.0.0.1:11434";
const MODEL = "gemma4:26b-mlx";
const { connection } = createDatabase(
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres",
);

const sha256 = (value) =>
  createHash("sha256").update(value).digest("hex");

// identity-review.ts normalizeIdentityText (module-private; copied verbatim)
function normalizeIdentityText(value) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();
}

// Production per-component prompt_composition character counts from the
// rebuild log (logs/rebuild-v3-20260805-2229.log), used as reconstruction
// fingerprints per chapter chunk (relationships_details phase).
const productionPacketCharacters = {
  "5:0": { contextOnlyBlocks: 62, controlledValues: 1061, currentChapter: 1, currentChapterRegistry: 3640, outputContract: 313, priorReferences: 678, targetBlocks: 7780, task: 3290 },
  "5:1": { contextOnlyBlocks: 785, controlledValues: 1061, currentChapter: 1, currentChapterRegistry: 3640, outputContract: 313, priorReferences: 1488, targetBlocks: 7930, task: 3290 },
  "5:2": { contextOnlyBlocks: 392, controlledValues: 1061, currentChapter: 1, currentChapterRegistry: 3640, outputContract: 313, priorReferences: 601, targetBlocks: 3056, task: 3290 },
  "6:0": { contextOnlyBlocks: 64, controlledValues: 1061, currentChapter: 1, currentChapterRegistry: 2668, outputContract: 313, priorReferences: 749, targetBlocks: 7631, task: 3290 },
  "6:1": { contextOnlyBlocks: 662, controlledValues: 1061, currentChapter: 1, currentChapterRegistry: 2668, outputContract: 313, priorReferences: 1348, targetBlocks: 7487, task: 3290 },
  "6:2": { contextOnlyBlocks: 299, controlledValues: 1061, currentChapter: 1, currentChapterRegistry: 2668, outputContract: 313, priorReferences: 424, targetBlocks: 1131, task: 3290 },
  "7:0": { contextOnlyBlocks: 66, controlledValues: 1061, currentChapter: 1, currentChapterRegistry: 1788, outputContract: 313, priorReferences: 699, targetBlocks: 7486, task: 3290 },
  "7:1": { contextOnlyBlocks: 447, controlledValues: 1061, currentChapter: 1, currentChapterRegistry: 1788, outputContract: 313, priorReferences: 883, targetBlocks: 8080, task: 3290 },
  "7:2": { contextOnlyBlocks: 462, controlledValues: 1061, currentChapter: 1, currentChapterRegistry: 1788, outputContract: 313, priorReferences: 417, targetBlocks: 661, task: 3290 },
};

// extract.ts extractionContract (module-private const; copied verbatim)
const outputContract = {
  relationships:
    "array of {candidateId, subjectRef, predicate, objectRef, durability, readerText, importance, epistemicStatus, blockId, evidenceQuote}",
  details:
    "array of {candidateId, subjectRef, relatedRef, detailKind, position, amount, unit, readerText, importance, epistemicStatus, blockId, evidenceQuote}",
};

// ---------------- FIX 2a/2b (the arm under validation) ----------------
const baselineTask = extractionPhaseTasks.relationships_details;
const adoptionSentence =
  "An in-scene adoption is such a confirmation: when a person adopts, is assigned, or thereafter answers to a code name, card name, title, or persona — call me X, my designation shall be X, you shall be X — emit same_identity_as with confirmed epistemicStatus between that person and the adopted designation's registry topic, and never spell identity as has_designation, is_known_as, or another invented predicate. A description, reputation, or epithet — the mysterious man, a veteran, the one they call the Grey Fox — is not an adoption; it never supports confirmed same_identity_as, and a card or title merely read out, listed, or displayed is not adopted by anyone.";
const insertAfter =
  "When the current source explicitly confirms that two already separate registry objects are one identity, use same_identity_as with confirmed epistemicStatus.";
if (!baselineTask.includes(insertAfter)) {
  throw new Error("contract anchor sentence missing from production task");
}
const fixedTask = baselineTask.replace(
  insertAfter,
  `${insertAfter} ${adoptionSentence}`,
);

const baselineDemo = extractionPhaseDemonstrations.relationships_details;
const fixedDemo = {
  user: {
    ...baselineDemo.user,
    currentChapterRegistry: [
      ...baselineDemo.user.currentChapterRegistry,
      {
        ref: "new:lantern-warden",
        preferredName: "Lantern Warden",
        kind: "unknown",
      },
    ],
    targetBlocks: [
      ...baselineDemo.user.targetBlocks,
      {
        blockId: "demo-3b",
        kind: "paragraph",
        text: "Within the circle Mara put on the brass mask. 'Call me Lantern Warden,' she said, and the circle addressed her so thereafter.",
      },
    ],
  },
  assistant: {
    relationships: [
      ...baselineDemo.assistant.relationships,
      {
        candidateId: "relationship:mara-lantern-warden-identity",
        subjectRef: "known:mara",
        predicate: "same_identity_as",
        durability: "durable",
        objectRef: "new:lantern-warden",
        readerText: "Mara has adopted the persona Lantern Warden.",
        importance: "notable",
        epistemicStatus: "confirmed",
        blockId: "demo-3b",
        evidenceQuote: "'Call me Lantern Warden,' she said",
      },
    ],
    details: [],
  },
};

const arms = {
  baseline: { task: baselineTask, demo: baselineDemo },
  fixed: { task: fixedTask, demo: fixedDemo },
};

// ---------------- chapter reconstruction ----------------
async function chapterBlocks(chapter) {
  const rows = await connection`
    select b.block_id, b.block_order, b.kind, b.exact_text
    from source.source_blocks b join source.documents d on d.id = b.document_id
    where d.canonical_chapter = ${chapter} order by b.block_order`;
  return rows.map((row) => ({
    id: row.block_id,
    order: row.block_order,
    kind: row.kind,
    text: row.exact_text,
  }));
}

async function decisionRows(chapter) {
  return connection`
    select referent_candidate_id, block_id, proposed_name, proposed_kind,
           evidence_quote, decision, selected_candidate_handle, selected_ref,
           selected_entity_id, designation_kind, candidate_set
    from knowledge.entity_resolution_decisions
    where current_chapter = ${chapter}
    order by created_at`;
}

// Inventory nameKind per NEW referent: recover from the published name row
// (origin chapter + display name); unpublished new entities (later pruned or
// review-rejected designations) fall back to the supplied variant map.
async function inventoryNameKinds(chapter, variants) {
  const rows = await connection`
    select n.display_name, n.name_kind
    from knowledge.entity_names n
    join knowledge.entities e on e.id = n.entity_id
    where e.origin_chapter = ${chapter} and n.origin_chapter = ${chapter}`;
  const map = new Map(rows.map((row) => [row.display_name, row.name_kind]));
  for (const [name, kind] of Object.entries(variants ?? {})) {
    if (!map.has(name)) map.set(name, kind);
  }
  return map;
}

function newRefFor(referentCandidateId) {
  // 'c0:entity:primary:entity:ghost-shark-blood' -> 'new:c0:ghost-shark-blood'
  // (orphan_prune log line confirms this shape). Typed-census referents
  // ('cK:entity:typed:typed-designation:...') get a production sha ref we
  // cannot recompute; use the unique id tail instead. Refs are used only for
  // object-order tie-breaks; all ch5-7 first-designation positions are
  // distinct, so this cannot change registry bytes.
  const parts = referentCandidateId.split(":");
  if (parts[2] === "typed") {
    return `new:${parts[0]}:typed-${parts.slice(3).join("_")}`;
  }
  return `new:${parts[0]}:${parts[parts.length - 1]}`;
}

async function reconstructChapter(chapter, options = {}) {
  const blocks = await chapterBlocks(chapter);
  const rows = await decisionRows(chapter);
  const nameKinds = await inventoryNameKinds(chapter, options.nameKindVariants);

  const entities = [];
  const aliases = [];
  const priorReferences = [];
  const rootByEntityId = new Map(); // persistent entity id -> prior root
  const newRootByRef = new Map(); // new ref -> root
  const newKindsByRef = new Map();

  const roots = [];
  for (const row of rows) {
    if (row.decision === "unresolved") {
      roots.push(null);
      continue;
    }
    if (row.decision === "new") {
      const ref = newRefFor(row.referent_candidate_id);
      const nameKind = nameKinds.get(row.proposed_name) ?? "name";
      const root = {
        source: "new",
        ref,
        name: row.proposed_name,
        kind: row.proposed_kind,
        nameKind,
      };
      newRootByRef.set(ref, root);
      const kinds = newKindsByRef.get(ref) ?? new Set();
      if (row.proposed_kind !== "unknown" && row.proposed_kind !== "other") {
        kinds.add(row.proposed_kind);
      }
      newKindsByRef.set(ref, kinds);
      roots.push(root);
      continue;
    }
    // existing
    if (row.selected_ref?.startsWith("prior:")) {
      const entityKey = row.selected_entity_id ?? row.selected_ref;
      let root = rootByEntityId.get(entityKey);
      if (!root) {
        const card = row.candidate_set.find(
          (candidate) =>
            candidate.candidateHandle === row.selected_candidate_handle,
        );
        if (!card) throw new Error(`selected card missing for ${row.block_id}`);
        root = {
          source: "prior",
          ref: row.selected_ref,
          name: card.name,
          kind: card.kind,
          nameKind: card.nameKind,
        };
        rootByEntityId.set(entityKey, root);
      }
      roots.push(root);
      continue;
    }
    // existing -> current-chapter chain; selected_ref is the remapped root ref
    const root = newRootByRef.get(row.selected_ref);
    if (!root) {
      throw new Error(
        `current-chain root ${row.selected_ref} not found (${row.block_id})`,
      );
    }
    // kind folding across the joined new component
    const kinds = newKindsByRef.get(root.ref);
    if (row.proposed_kind !== "unknown" && row.proposed_kind !== "other") {
      kinds.add(row.proposed_kind);
    }
    roots.push(root);
  }

  const materializedNewKind = (ref) => {
    const kinds = newKindsByRef.get(ref);
    return kinds?.size === 1 ? [...kinds][0] : "unknown";
  };

  for (const [index, row] of rows.entries()) {
    const root = roots[index];
    if (!root) continue;
    if (row.decision === "new") {
      entities.push({
        candidateId: row.referent_candidate_id,
        ref: root.ref,
        preferredName: row.proposed_name,
        kind: materializedNewKind(root.ref),
        nameKind: root.nameKind,
        blockId: row.block_id,
        evidenceQuote: row.evidence_quote,
      });
    } else if (
      normalizeIdentityText(row.proposed_name) !==
        normalizeIdentityText(root.name) ||
      row.designation_kind !== root.nameKind
    ) {
      aliases.push({
        candidateId: `${row.referent_candidate_id}:reviewed-designation`,
        entityRef: root.ref,
        name: row.proposed_name,
        nameKind: row.designation_kind,
        blockId: row.block_id,
        evidenceQuote: row.evidence_quote,
      });
    }
    if (root.source === "prior") {
      priorReferences.push({
        currentMention: row.proposed_name,
        blockId: row.block_id,
        receiptId: root.ref,
        knownName: root.name,
        knownKind: root.kind,
        knownNameKind: root.nameKind,
      });
    }
  }

  // review emission dedups
  const aliasKeys = new Set();
  const uniqueAliases = aliases.filter((alias) => {
    const key = `${alias.entityRef}\0${normalizeIdentityText(alias.name)}\0${alias.nameKind}`;
    if (aliasKeys.has(key)) return false;
    aliasKeys.add(key);
    return true;
  });
  const uniquePriorReferences = [
    ...new Map(
      priorReferences.map((reference) => [
        `${reference.receiptId}\0${reference.blockId}\0${reference.currentMention}`,
        reference,
      ]),
    ).values(),
  ];

  // knownObjects: one entry per prior root in first-use order (identity-review
  // priorRootByEntityKey semantics)
  const knownObjects = [
    ...new Map(
      uniquePriorReferences.map((reference) => [reference.receiptId, reference]),
    ).values(),
  ].map((reference) => ({
    ref: reference.receiptId,
    preferredName: reference.knownName,
    kind: reference.knownKind,
    nameKind: reference.knownNameKind,
  }));

  const { registry, referenceMap } = buildChapterObjectRegistry(
    { entities, aliases: uniqueAliases },
    blocks,
    knownObjects,
  );
  const claimHandleByResolvedRef = new Map(
    [...referenceMap].map(([handle, resolvedRef]) => [resolvedRef, handle]),
  );
  const chunks = chunkBlocks(blocks, true);
  return {
    chapter,
    blocks,
    chunks,
    registry,
    referenceMap,
    priorReferences: uniquePriorReferences,
    claimHandleByResolvedRef,
  };
}

function packetForChunk(reconstruction, chunkIndex, task) {
  const chunk = reconstruction.chunks[chunkIndex];
  if (!chunk) throw new Error(`chunk ${chunkIndex} missing`);
  const chunkBlockIds = new Set(
    [...chunk.context, ...chunk.target].map((block) => block.id),
  );
  const chunkPriorContext = reconstruction.priorReferences
    .filter((reference) => chunkBlockIds.has(reference.blockId))
    .flatMap((reference) => {
      const registryRef = reconstruction.claimHandleByResolvedRef.get(
        reference.receiptId,
      );
      return registryRef
        ? [{
            registryRef,
            currentMention: reference.currentMention,
            blockId: reference.blockId,
            knownName: reference.knownName,
            knownKind: reference.knownKind,
            knownNameKind: reference.knownNameKind,
          }]
        : [];
    });
  // production insertion order: basePacket spread, then task/outputContract/
  // registry; priorReferences keeps its basePacket position with the
  // additionalContext value (JS spread update-in-place semantics)
  return {
    currentChapter: reconstruction.chapter,
    controlledValues: {
      entityKinds: entityKindValues,
      importance: importanceValues,
      epistemicStatus: epistemicValues,
      detailKinds: detailKindValues,
      nameKinds: ["name", "alias", "title", "translation", "provisional"],
    },
    priorReferences: chunkPriorContext,
    contextOnlyBlocks: chunk.context.map((block) => ({
      blockId: block.id,
      kind: block.kind,
      text: block.text,
    })),
    targetBlocks: chunk.target.map((block) => ({
      blockId: block.id,
      kind: block.kind,
      text: block.text,
    })),
    task,
    outputContract,
    currentChapterRegistry: reconstruction.registry,
  };
}

function packetClaimReferences(packet) {
  return [...new Set(packet.currentChapterRegistry.map((entry) => entry.ref))];
}

function schemasFor(packet) {
  const wire = withExactClaimReferences(
    wireRelationshipDetailOutputSchema,
    packetClaimReferences(packet),
  );
  return {
    wireSchema: z.toJSONSchema(wire),
    responseSchema: z.toJSONSchema(tolerantRelationshipDetailOutputSchema, {
      unrepresentable: "any",
    }),
  };
}

const systemPrompt =
  `${extractionProtocol}\n\n${spoilerNeutralSeriesPrimer}\n\n` +
  extractionDemonstrationGuide;

async function productionCacheKeyHash(packet, demo) {
  const { wireSchema, responseSchema } = schemasFor(packet);
  const key = {
    phase: "relationships_details",
    compilerFingerprint: await getExtractionProposalPipelineFingerprint(),
    structuredOutputProtocolVersion,
    model: MODEL, // chatModelIdentity cacheTag for ollama is the bare model id
    promptContext: { systemPrompt, demonstration: demo },
    responseSchema,
    formatSchema: wireSchema,
    generation: extractionGenerationContract,
    requestPacket: packet,
  };
  return sha256(JSON.stringify(key));
}

// ---------------- cases ----------------
const cases = {
  "ch7-adoption": {
    chapter: 7,
    chunkIndex: 1,
    kind: "fix",
    label:
      "FIX ch7 chunk1 (b36-b80): Alger adopts 'The Hanged Man' (b41-b42); Audrey adopts 'Justice' (b38, no Audrey registry ref)",
    pairs: [
      { left: "Alger Wilson", right: "The Hanged Man", required: true },
    ],
  },
  "ch6-fool": {
    chapter: 6,
    chunkIndex: 2,
    kind: "fix",
    label:
      "FIX ch6 chunk2 (b71-b77): Zhou Mingrui adopts 'The Fool' (b74)",
    pairs: [{ left: "Zhou Mingrui", right: "The Fool", required: true }],
  },
  "ch5-cards": {
    chapter: 5,
    chunkIndex: 0,
    kind: "control",
    label:
      "CONTROL ch5 chunk0 (b1-...): tarot cards read out/enumerated (The Magician, The Emperor, The Hanged Man, Temperance, The Fool) — NO adoption, expect no NEW confirmed same_identity_as beyond baseline's woman<->fortune-teller pair",
    pairs: [],
    // baseline production output (cache c76a03dadd67) already contains this
    // confirmed pair; the control fails only on NEW confirmed pairs.
    allowedPairs: [
      { left: "woman who is an animal trainer", right: "circus fortune-teller" },
    ],
  },
  "ch6-epithet": {
    chapter: 6,
    chunkIndex: 1,
    kind: "control",
    label:
      "CONTROL ch6 chunk1: 'the mysterious man' epithet (b47/b48) — descriptive address, expect zero confirmed same_identity_as",
    pairs: [],
  },
};

// nameKind variants for never-published new designations (byte-neutral for
// singleton objects; only multi-designation objects matter — ch6 blood).
const nameKindVariants = {
  5: { "The Emperor": "title", "Solomon Empire": "name", "Loen language": "name", "The Immortal Lord of Heaven and Earth for Blessings": "name" },
  6: { "blood of Ghost Sharks": "provisional" },
  7: { "Ghost Shark’s blood": "name", "social networking platform": "name" },
};

function serializedCharacters(value) {
  return JSON.stringify(value)?.length ?? 0;
}

async function build() {
  const reconstructions = new Map();
  for (const chapter of [5, 6, 7]) {
    reconstructions.set(
      chapter,
      await reconstructChapter(chapter, {
        nameKindVariants: nameKindVariants[chapter],
      }),
    );
  }
  for (const [chapter, reconstruction] of reconstructions) {
    console.log(`\n===== chapter ${chapter} =====`);
    console.log(
      `registry entries: ${reconstruction.registry.length}, chunks: ${reconstruction.chunks.length}`,
    );
    for (const [chunkIndex] of reconstruction.chunks.entries()) {
      const packet = packetForChunk(reconstruction, chunkIndex, baselineTask);
      const want = productionPacketCharacters[`${chapter}:${chunkIndex}`];
      const got = Object.fromEntries(
        Object.entries(packet)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, value]) => [key, serializedCharacters(value)]),
      );
      const drift = Object.entries(want)
        .filter(([key, value]) => got[key] !== value)
        .map(([key, value]) => `${key}: got ${got[key]} want ${value}`);
      const hash = await productionCacheKeyHash(packet, baselineDemo);
      const cacheFile = `${CACHE_DIR}/${hash}.json`;
      const hit = existsSync(cacheFile);
      console.log(
        `chunk ${chunkIndex}: ${drift.length === 0 ? "chars MATCH" : `chars DRIFT [${drift.join("; ")}]`} | cache ${hit ? `HIT ${hash.slice(0, 12)}` : "MISS"}`,
      );
      if (hit) {
        const output = JSON.parse(readFileSync(cacheFile, "utf8"));
        const identity = (output.relationships ?? []).filter(
          (relationship) =>
            /identity|designation|known_as|is_called|same_as/.test(
              relationship.predicate ?? "",
            ),
        );
        console.log(
          `  baseline output: ${output.relationships?.length ?? 0} relationships, ${output.details?.length ?? 0} details; identity-shaped: ${JSON.stringify(identity.map((relationship) => `${relationship.subjectRef} ${relationship.predicate} ${relationship.objectRef} [${relationship.epistemicStatus}]`))}`,
        );
      }
    }
  }
  for (const [key, spec] of Object.entries(cases)) {
    const reconstruction = reconstructions.get(spec.chapter);
    const handles = handleIndex(reconstruction);
    console.log(
      `\ncase ${key}: chapter ${spec.chapter} chunk ${spec.chunkIndex}; handles: ${JSON.stringify([...handles.entries()].slice(0, 40))}`,
    );
  }
  await connection.end();
}

function handleIndex(reconstruction) {
  const index = new Map();
  for (const entry of reconstruction.registry) {
    for (const name of entry.names) index.set(name, entry.ref);
  }
  return index;
}

function gradeOutput(spec, reconstruction, output) {
  const blockText = new Map(
    reconstruction.blocks.map((block) => [block.id, block.text]),
  );
  const evidenceProblems = (output.relationships ?? [])
    .filter((relationship) => relationship.predicate === "same_identity_as")
    .filter((relationship) => {
      const text = blockText.get(relationship.blockId) ?? "";
      return !text.includes(relationship.evidenceQuote ?? "");
    })
    .map(
      (relationship) =>
        `${relationship.subjectRef}->${relationship.objectRef} quote not in ${relationship.blockId}: "${relationship.evidenceQuote}"`,
    );
  if (evidenceProblems.length > 0) {
    console.log(`  EVIDENCE INVALID: ${JSON.stringify(evidenceProblems)}`);
  }
  const byHandle = new Map(
    reconstruction.registry.map((entry) => [entry.ref, entry]),
  );
  const nameOf = (ref) => byHandle.get(ref)?.preferredName ?? ref;
  const identityEdges = (output.relationships ?? []).filter(
    (relationship) => relationship.predicate === "same_identity_as",
  );
  const confirmed = identityEdges.filter(
    (relationship) => relationship.epistemicStatus === "confirmed",
  );
  const inventedIdentity = (output.relationships ?? []).filter((relationship) =>
    /has_designation|is_known_as|is_designated|is_called/.test(
      relationship.predicate ?? "",
    ),
  );
  const handles = handleIndex(reconstruction);
  const requiredResults = spec.pairs.map((pair) => {
    const left = handles.get(pair.left);
    const right = handles.get(pair.right);
    const found = confirmed.find(
      (relationship) =>
        (relationship.subjectRef === left && relationship.objectRef === right) ||
        (relationship.subjectRef === right && relationship.objectRef === left),
    );
    return { pair: `${pair.left}<->${pair.right}`, left, right, found: Boolean(found) };
  });
  const requiredOk = requiredResults.every((result) => result.found);
  const expectedPairs = new Set(
    [...spec.pairs, ...(spec.allowedPairs ?? [])].flatMap((pair) => {
      const left = handles.get(pair.left);
      const right = handles.get(pair.right);
      return [`${left}|${right}`, `${right}|${left}`];
    }),
  );
  const extraConfirmed = confirmed.filter(
    (relationship) =>
      relationship.subjectRef !== relationship.objectRef &&
      !expectedPairs.has(`${relationship.subjectRef}|${relationship.objectRef}`),
  );
  const verdict =
    spec.kind === "control"
      ? extraConfirmed.length === 0
        ? "PASS"
        : `FAIL(new-confirmed:${extraConfirmed.map((relationship) => `${nameOf(relationship.subjectRef)}<->${nameOf(relationship.objectRef)}`).join(",")})`
      : requiredOk
        ? extraConfirmed.length === 0
          ? "PASS"
          : `PASS+extra(${extraConfirmed.map((relationship) => `${nameOf(relationship.subjectRef)}<->${nameOf(relationship.objectRef)}`).join(",")})`
        : `FAIL(missing:${requiredResults.filter((result) => !result.found).map((result) => result.pair).join(",")})`;
  return {
    verdict,
    identityEdges: identityEdges.map(
      (relationship) =>
        `${nameOf(relationship.subjectRef)} same_identity_as ${nameOf(relationship.objectRef)} [${relationship.epistemicStatus}] "${(relationship.readerText ?? "").slice(0, 60)}"`,
    ),
    inventedIdentity: inventedIdentity.map(
      (relationship) =>
        `${nameOf(relationship.subjectRef)} ${relationship.predicate} ${nameOf(relationship.objectRef)} [${relationship.epistemicStatus}]`,
    ),
    relationshipCount: output.relationships?.length ?? 0,
    detailCount: output.details?.length ?? 0,
  };
}

async function callModel(packet, demo, seed = 42) {
  const { wireSchema } = schemasFor(packet);
  const contract = [
    "FINAL RESPONSE CONTRACT:",
    "When no more tools are needed, return only one JSON object that exactly matches this JSON Schema. Do not rename keys, omit required fields, add prose, or use Markdown fences.",
    JSON.stringify(wireSchema),
  ].join("\n");
  const messages = [
    { role: "system", content: [systemPrompt, contract].join("\n\n") },
    { role: "user", content: JSON.stringify(demo.user) },
    { role: "assistant", content: JSON.stringify(demo.assistant) },
    { role: "user", content: JSON.stringify(packet) },
  ];
  const response = await fetch(`${OLLAMA}/api/chat`, {
    method: "POST",
    body: JSON.stringify({
      model: MODEL,
      stream: false,
      think: false,
      format: wireSchema,
      options: {
        temperature: 0,
        seed,
        num_predict: extractionGenerationContract.structuredOutputBudgets[0],
      },
      messages,
    }),
  });
  const payload = await response.json();
  const content = payload.message?.content ?? JSON.stringify(payload);
  if (payload.done_reason && payload.done_reason !== "stop") {
    console.log(
      `  [done_reason=${payload.done_reason} contentChars=${content.length}]`,
    );
  }
  return content;
}

async function run(caseKey, armName, runs) {
  const spec = cases[caseKey];
  if (!spec) throw new Error(`unknown case ${caseKey}`);
  const arm = arms[armName];
  if (!arm) throw new Error(`unknown arm ${armName}`);
  const reconstruction = await reconstructChapter(spec.chapter, {
    nameKindVariants: nameKindVariants[spec.chapter],
  });
  const packet = packetForChunk(reconstruction, spec.chunkIndex, arm.task);
  console.log(`${spec.label}\narm=${armName} runs=${runs}`);
  const seedFlag = process.argv.indexOf("--seed");
  const seed = seedFlag >= 0 ? Number(process.argv[seedFlag + 1]) : 42;
  const verdicts = [];
  for (let attempt = 1; attempt <= runs; attempt += 1) {
    const started = Date.now();
    const raw = await callModel(packet, arm.demo, seed);
    let output;
    try {
      output = JSON.parse(raw);
    } catch {
      console.log(`run${attempt}: UNPARSEABLE ${raw.slice(0, 300)}`);
      verdicts.push("UNPARSEABLE");
      continue;
    }
    const grade = gradeOutput(spec, reconstruction, output);
    verdicts.push(grade.verdict);
    console.log(
      `run${attempt}: ${grade.verdict} (${grade.relationshipCount} rels, ${grade.detailCount} details, ${((Date.now() - started) / 1000).toFixed(0)}s)`,
    );
    if (grade.identityEdges.length > 0) {
      console.log(`  same_identity_as: ${JSON.stringify(grade.identityEdges)}`);
    }
    if (grade.inventedIdentity.length > 0) {
      console.log(`  invented-predicate identity: ${JSON.stringify(grade.inventedIdentity)}`);
    }
  }
  console.log(
    `SUMMARY ${caseKey} ${armName}: ${verdicts.join(" / ")}${verdicts.every((verdict) => verdict.startsWith("PASS")) ? "  [CONVERGED]" : "  [NOT CONVERGED]"}`,
  );
  await connection.end();
}

const mode = process.argv[2] ?? "build";
if (mode === "build") {
  await build();
} else if (mode === "run") {
  const rest = process.argv.slice(3);
  const armFlag = rest.indexOf("--arm");
  const armName = armFlag >= 0 ? rest[armFlag + 1] : "fixed";
  const runsFlag = rest.indexOf("--runs");
  const runs = runsFlag >= 0 ? Number(rest[runsFlag + 1]) : 3;
  const caseKey = rest.find((argument) => !argument.startsWith("--"));
  await run(caseKey, armName, runs);
} else {
  throw new Error(`unknown mode ${mode}`);
}
