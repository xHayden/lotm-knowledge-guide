// Faithful extract:observations replay for the ch3 Melissa subject-binding
// misattribution (v3 quality). Snapshot half.
//
// Failure under audit: in the chapter 3 scene where Klein watches Melissa
// prepare for school, eight observation rows about Melissa were bound to the
// WRONG entityRef (six to Zhou Mingrui, one to Benson / "Klein's elder
// brother", one to "Klein's mother"). Root structural cause visible in the
// audit rows: the ch3 inventory/resolver produced NO referent for "Melissa"
// at all (41/41 decisions, none proposing her), so her prior entity
// (origin ch2, id 88f8840c-f643-4aca-8330-21f4416b652b) never entered the ch3
// claim registry and the observations phase could not have bound to her —
// every entityRef must be an exact currentChapterRegistry ref.
//
// This file reconstructs the EXACT production extract:observations request
// packets for chapter 3 (bad chunks 0 and 1) and chapter 2 (control chunks 1
// and 2) from the run's audit rows (knowledge.entity_resolution_decisions +
// source blocks), through the PRODUCTION code paths (chunkBlocks,
// buildChapterObjectRegistry, withExactClaimReferences, prompts, schemas,
// generation contract). Fidelity is PROVEN, not assumed, twice per packet:
//   1. `snapshot` recomputes the production ingest-cache key (sha256 of
//      JSON.stringify with production insertion order) and requires the cache
//      file written by the live run to EXIST. Its content is the recorded
//      production output — no baseline model call needed.
//   2. `snapshot` recomputes sha256(JSON.stringify(requestPacket)) and
//      requires it to EQUAL knowledge.extraction_work_items.input_hash for
//      that (chapter, protocol=observations, window) — the run-persisted
//      request hash.
//
// Prerequisite (verified): chapter identity review accepted the resolver
// draft unchanged for ch2 and ch3 (chapter_identity_review gate counts ==
// resolver decision counts: ch2 21 = 12 existing + 9 new; ch3 41 = 26
// existing + 14 new + 1 unresolved), so the claim registry is
// reconstructible from the decisions table alone.
//
// Run log: logs/rebuild-v3-20260811-kindport.log (ch2 lines 235-289, ch3
// lines 902-955; model gemma4:26b-mlx; all observation windows cacheHit:false
// so the run wrote every cache file this snapshot must hit).
//
// Usage:
//   bun .replay-subject-binding.mjs snapshot   # reconstruct + prove + freeze cases
//   bun .replay-subject-binding.mjs run ...    # NOT IMPLEMENTED YET (see TODO)
import {
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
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
  wireObservationOutputSchema,
  tolerantObservationOutputSchema,
  entityKindValues,
  detailKindValues,
  epistemicValues,
  importanceValues,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/contracts.ts";
import { structuredOutputProtocolVersion } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/llm/src/index.ts";
import { spoilerNeutralSeriesPrimer } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/prompts/series-primer.ts";
import {
  extractionDemonstrationGuide,
  extractionPhaseDemonstrations,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/prompts/demonstrations.ts";

const REPO = "/Users/haydencarpenter/Books/LOTM/knowledge-tracker";
const CACHE_DIR = `${REPO}/.data/ingest-cache`;
const CASES_PATH = `${REPO}/.data/replay-fixtures/.replay-subject-binding-cases.json`;
const MODEL = "gemma4:26b-mlx"; // chatModelIdentity cacheTag for ollama is the bare model id
const { connection } = createDatabase(
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres",
);

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

// identity-review.ts normalizeIdentityText (module-private; copied verbatim)
function normalizeIdentityText(value) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();
}

// Production per-component prompt_composition character counts for the
// extract:observations phase from the LIVE run log
// (logs/rebuild-v3-20260811-kindport.log), used as reconstruction
// fingerprints per chapter chunk.
const productionPacketCharacters = {
  "2:0": { contextOnlyBlocks: 65, controlledValues: 1061, currentChapter: 1, currentChapterRegistry: 1916, outputContract: 117, priorReferences: 743, targetBlocks: 7457, task: 1229 },
  "2:1": { contextOnlyBlocks: 618, controlledValues: 1061, currentChapter: 1, currentChapterRegistry: 1916, outputContract: 117, priorReferences: 750, targetBlocks: 7230, task: 1229 },
  "2:2": { contextOnlyBlocks: 1018, controlledValues: 1061, currentChapter: 1, currentChapterRegistry: 1916, outputContract: 117, priorReferences: 302, targetBlocks: 1842, task: 1229 },
  "3:0": { contextOnlyBlocks: 63, controlledValues: 1061, currentChapter: 1, currentChapterRegistry: 3007, outputContract: 117, priorReferences: 1657, targetBlocks: 7049, task: 1229 },
  "3:1": { contextOnlyBlocks: 424, controlledValues: 1061, currentChapter: 1, currentChapterRegistry: 3007, outputContract: 117, priorReferences: 1035, targetBlocks: 7649, task: 1229 },
  "3:2": { contextOnlyBlocks: 506, controlledValues: 1061, currentChapter: 1, currentChapterRegistry: 3007, outputContract: 117, priorReferences: 765, targetBlocks: 1054, task: 1229 },
};

// extract.ts extractionContract.observations (module-private const; verbatim)
const outputContract = {
  observations:
    "array of {candidateId, entityRef, readerText, importance, epistemicStatus, blockId, evidenceQuote}",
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

// Decisions are batch-inserted per resolver window, so created_at ties within
// a window; ctid preserves physical insertion order on this append-only table.
async function decisionRows(chapter) {
  return connection`
    select referent_candidate_id, block_id, proposed_name, proposed_kind,
           evidence_quote, decision, selected_candidate_handle, selected_ref,
           selected_entity_id, designation_kind, candidate_set
    from knowledge.entity_resolution_decisions
    where current_chapter = ${chapter}
    order by created_at, ctid`;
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

// Persistent entity id per published NEW designation (for reporting only).
async function inventoryEntityIds(chapter) {
  const rows = await connection`
    select n.display_name, e.id
    from knowledge.entity_names n
    join knowledge.entities e on e.id = n.entity_id
    where e.origin_chapter = ${chapter} and n.origin_chapter = ${chapter}`;
  return new Map(rows.map((row) => [row.display_name, row.id]));
}

// Reviewed kind assignments at this chapter boundary (the kindport review):
// identity-review overrides a NEW entity's materialized kind with the
// reviewed kind, and rewrites a prior root's knownKind for every prior
// reference it emits (reviewedKindByRootRef semantics). Both are persisted to
// knowledge.entity_kind_assignments with visible_from_chapter = chapter.
// Byte-verified on ch2: mythical_figure->deity x4 (new) and item->document
// (prior 'open notebook') account exactly for the -36/+4 char drift observed
// before this was applied.
async function reviewedKindAssignments(chapter) {
  const rows = await connection`
    select entity_id, kind
    from knowledge.entity_kind_assignments
    where visible_from_chapter = ${chapter}`;
  return new Map(rows.map((row) => [row.entity_id, row.kind]));
}

function newRefFor(row) {
  // The run records the production ref directly in selected_ref for decision
  // 'new' (including typed-census sha refs like new:c1:typed-86dc...). Fall
  // back to deriving from the referent candidate id for older rows.
  if (row.selected_ref?.startsWith("new:")) return row.selected_ref;
  const parts = row.referent_candidate_id.split(":");
  if (parts[2] === "typed") {
    return `new:${parts[0]}:typed-${parts.slice(3).join("_")}`;
  }
  return `new:${parts[0]}:${parts[parts.length - 1]}`;
}

async function reconstructChapter(chapter, options = {}) {
  const blocks = await chapterBlocks(chapter);
  const rows = await decisionRows(chapter);
  const nameKinds = await inventoryNameKinds(chapter, options.nameKindVariants);
  const newEntityIds = await inventoryEntityIds(chapter);
  const reviewedKinds = await reviewedKindAssignments(chapter);

  const entities = [];
  const aliases = [];
  const priorReferences = [];
  const rootByEntityId = new Map(); // persistent entity id -> prior root
  const newRootByRef = new Map(); // new ref -> root
  const newKindsByRef = new Map();
  const entityIdByRootRef = new Map(); // root ref -> persistent entity id (reporting)

  const roots = [];
  for (const row of rows) {
    if (row.decision === "unresolved") {
      roots.push(null);
      continue;
    }
    if (row.decision === "new") {
      const ref = newRefFor(row);
      const nameKind = nameKinds.get(row.proposed_name) ?? "name";
      const root = {
        source: "new",
        ref,
        name: row.proposed_name,
        kind: row.proposed_kind,
        nameKind,
      };
      newRootByRef.set(ref, root);
      const entityId = newEntityIds.get(row.proposed_name);
      if (entityId) entityIdByRootRef.set(ref, entityId);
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
        if (row.selected_entity_id) {
          entityIdByRootRef.set(row.selected_ref, row.selected_entity_id);
        }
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
      const reviewedKind = reviewedKinds.get(
        newEntityIds.get(row.proposed_name),
      );
      entities.push({
        candidateId: row.referent_candidate_id,
        ref: root.ref,
        preferredName: row.proposed_name,
        kind: reviewedKind ?? materializedNewKind(root.ref),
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
        knownKind:
          reviewedKinds.get(entityIdByRootRef.get(root.ref)) ?? root.kind,
        knownNameKind: root.nameKind,
      });
    }
  }

  // Counterfactual injection point (run arm b): extra resolved prior roots,
  // exactly as if the resolver had produced them. They flow through the SAME
  // dedup, knownObjects, and production registry-builder paths below.
  for (const reference of options.injectPriorReferences ?? []) {
    priorReferences.push(reference);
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
    entityIdByRootRef,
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
    wireObservationOutputSchema,
    packetClaimReferences(packet),
  );
  return {
    wireSchema: z.toJSONSchema(wire),
    responseSchema: z.toJSONSchema(tolerantObservationOutputSchema, {
      unrepresentable: "any",
    }),
  };
}

const systemPrompt =
  `${extractionProtocol}\n\n${spoilerNeutralSeriesPrimer}\n\n` +
  extractionDemonstrationGuide;

const observationsDemonstration = extractionPhaseDemonstrations.observations;

async function productionCacheKeyHash(packet) {
  const { wireSchema, responseSchema } = schemasFor(packet);
  const key = {
    phase: "observations",
    compilerFingerprint: await getExtractionProposalPipelineFingerprint(),
    structuredOutputProtocolVersion,
    model: MODEL,
    promptContext: {
      systemPrompt,
      demonstration: observationsDemonstration,
    },
    responseSchema,
    formatSchema: wireSchema,
    generation: extractionGenerationContract,
    requestPacket: packet,
  };
  return sha256(JSON.stringify(key));
}

// ---------------- frozen case rows ----------------
const MELISSA = {
  entityId: "88f8840c-f643-4aca-8330-21f4416b652b",
  name: "Melissa",
  originChapter: 2,
};

// Known-bad chapter 3 observation rows (knowledge.observations, live run).
// evidenceQuote / readerText / blockId / wrongEntityId copied verbatim from
// the persisted rows.
const badRowSpecs = [
  {
    blockId: "b12",
    evidenceQuote:
      "Her rudimentary education was not completed at the Sunday school classes offered by the Church of Evernight",
    readerText:
      "Melissa's education was not completed through Sunday school classes offered by the Church of Evernight.",
    wrongEntityId: "48cd8688-4ff7-4449-9a4b-242144968c92",
    wrongEntityName: "Zhou Mingrui",
  },
  {
    blockId: "b15",
    evidenceQuote: "Her ambition was to be a steam mechanic.",
    readerText: "Melissa's ambition is to become a steam mechanic.",
    wrongEntityId: "48cd8688-4ff7-4449-9a4b-242144968c92",
    wrongEntityName: "Zhou Mingrui",
  },
  {
    blockId: "b17",
    evidenceQuote: "her weekly school fees raised to nine pence",
    readerText:
      "Melissa's weekly school fees for Tingen Technical School are nine pence.",
    wrongEntityId: "48cd8688-4ff7-4449-9a4b-242144968c92",
    wrongEntityName: "Zhou Mingrui",
  },
  {
    blockId: "b27",
    evidenceQuote:
      "making her face thin and slightly pale, her skin remained lustrous",
    readerText: "Melissa has thin, slightly pale skin that remains lustrous.",
    wrongEntityId: "48cd8688-4ff7-4449-9a4b-242144968c92",
    wrongEntityName: "Zhou Mingrui",
  },
  {
    blockId: "b31",
    evidenceQuote: "perhaps Melissa did have talent in machinery.",
    readerText: "Melissa has talent in machinery.",
    wrongEntityId: "881b0022-a8ab-4420-9101-9be27972b56a",
    wrongEntityName: "Klein's elder brother (Benson)",
  },
  {
    blockId: "b55",
    evidenceQuote:
      "After she adjusted her black hair that reached down to her vest",
    readerText: "Melissa has black hair.",
    wrongEntityId: "48cd8688-4ff7-4449-9a4b-242144968c92",
    wrongEntityName: "Zhou Mingrui",
  },
  {
    blockId: "b59",
    evidenceQuote: "a self-sewn bag used to carry her books and stationery",
    readerText: "Melissa has a self-sewn bag for carrying books and stationery.",
    wrongEntityId: "48cd8688-4ff7-4449-9a4b-242144968c92",
    wrongEntityName: "Zhou Mingrui",
  },
  {
    blockId: "b59",
    evidenceQuote: "a tattered veil cap that their mother left behind",
    readerText: "Melissa owns a tattered veil cap that belonged to her mother.",
    wrongEntityId: "0b0c03d8-45be-49e2-a4b8-f8681f548718",
    wrongEntityName: "Klein's mother",
  },
];

// Correctly-bound chapter 2 control rows (must NOT flip under any fix arm).
const controlRowSpecs = [
  {
    blockId: "b68",
    evidenceQuote:
      "When he visited his hometown last year, he had discovered a thread-bound book titled ‘Quintessential Divination and Arcane Arts of the Qin and Han Dynasty’ at an old bookstore.",
    readerText:
      "Zhou Mingrui bought the book 'Quintessential Divination ands Arcane Arts of the Qin and Han Dynasty' at an old bookstore in his hometown last year.",
    correctEntityId: "7ed896ef-a81d-4239-b4d8-3c957ce08b4b",
    correctEntityName:
      "Quintessential Divination and Arcane Arts of the Qin and Han Dynasty",
  },
  {
    blockId: "b74",
    evidenceQuote:
      "There is a distinct possibility that it’s due to that luck enhancement ritual…",
    readerText:
      "Zhou Mingrui suspects the luck enhancement ritual might be responsible for his transmigration.",
    correctEntityId: "5ea17ae7-1c21-4314-8236-9cc987881448",
    correctEntityName: "luck enhancement ritual",
  },
];

// nameKind variants for never-published new designations (byte-neutral for
// singleton objects; supplied so reconstruction never guesses silently).
const nameKindVariants = {
  2: {},
  3: {
    "Imperial Army sergeant": "provisional",
    "inferior tea leaves": "provisional",
  },
};

function serializedCharacters(value) {
  return JSON.stringify(value)?.length ?? 0;
}

async function persistedInputHash(chapter, windowIndex) {
  const rows = await connection`
    select input_hash, cache_hit, candidate_count, accepted_count
    from knowledge.extraction_work_items
    where chapter = ${chapter} and protocol = 'observations'
      and window_index = ${windowIndex}
    order by created_at desc limit 1`;
  return rows[0] ?? null;
}

function chunkIndexForBlock(chunks, blockId) {
  return chunks.findIndex((chunk) =>
    chunk.target.some((block) => block.id === blockId),
  );
}

function handleForEntityId(reconstruction, entityId) {
  for (const [rootRef, id] of reconstruction.entityIdByRootRef) {
    if (id === entityId) {
      return {
        resolvedRef: rootRef,
        handle:
          reconstruction.claimHandleByResolvedRef.get(rootRef) ?? null,
      };
    }
  }
  return { resolvedRef: null, handle: null };
}

function registryEntryByHandle(reconstruction, handle) {
  return (
    reconstruction.registry.find((entry) => entry.ref === handle) ?? null
  );
}

// ---------------- snapshot ----------------
async function snapshot() {
  const reconstructions = new Map();
  for (const chapter of [2, 3]) {
    reconstructions.set(
      chapter,
      await reconstructChapter(chapter, {
        nameKindVariants: nameKindVariants[chapter],
      }),
    );
  }

  const packets = [];
  const cachedOutputs = new Map(); // "chapter:chunk" -> parsed cache content
  let allProven = true;
  for (const [chapter, reconstruction] of reconstructions) {
    console.log(`\n===== chapter ${chapter} =====`);
    console.log(
      `registry entries: ${reconstruction.registry.length}, chunks: ${reconstruction.chunks.length}`,
    );
    for (const [chunkIndex, chunk] of reconstruction.chunks.entries()) {
      const packet = packetForChunk(
        reconstruction,
        chunkIndex,
        extractionPhaseTasks.observations,
      );
      const want = productionPacketCharacters[`${chapter}:${chunkIndex}`];
      const got = Object.fromEntries(
        Object.entries(packet)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, value]) => [key, serializedCharacters(value)]),
      );
      const drift = Object.entries(want ?? {})
        .filter(([key, value]) => got[key] !== value)
        .map(([key, value]) => `${key}: got ${got[key]} want ${value}`);
      const inputHash = sha256(JSON.stringify(packet));
      const workItem = await persistedInputHash(chapter, chunkIndex);
      const inputHashMatch = workItem?.input_hash === inputHash;
      const cacheKey = await productionCacheKeyHash(packet);
      const cacheFile = `${CACHE_DIR}/${cacheKey}.json`;
      const cacheHit = existsSync(cacheFile);
      const proven = drift.length === 0 && inputHashMatch && cacheHit;
      if (!proven) allProven = false;
      console.log(
        `chunk ${chunkIndex}: ${drift.length === 0 ? "chars MATCH" : `chars DRIFT [${drift.join("; ")}]`} | work-item input_hash ${inputHashMatch ? "MATCH" : `MISMATCH (db ${workItem?.input_hash?.slice(0, 12) ?? "absent"} vs ${inputHash.slice(0, 12)})`} | cache ${cacheHit ? `HIT ${cacheKey.slice(0, 12)}` : "MISS"}`,
      );
      let outputSummary = null;
      if (cacheHit) {
        const output = JSON.parse(readFileSync(cacheFile, "utf8"));
        cachedOutputs.set(`${chapter}:${chunkIndex}`, output);
        outputSummary = {
          observations: output.observations?.length ?? 0,
        };
        console.log(
          `  production output: ${output.observations?.length ?? 0} observations`,
        );
      }
      packets.push({
        chapter,
        chunkIndex,
        targetBlockIds: chunk.target.map((block) => block.id),
        contextBlockIds: chunk.context.map((block) => block.id),
        packetCharacters: got,
        characterDrift: drift,
        inputHash,
        workItemInputHash: workItem?.input_hash ?? null,
        inputHashMatch,
        cacheKey,
        cacheHit,
        outputSummary,
        byteFidelityProven: proven,
      });
    }
  }

  // ---- freeze the case rows against the proven packets ----
  const ch3 = reconstructions.get(3);
  const ch2 = reconstructions.get(2);

  const melissaBinding = handleForEntityId(ch3, MELISSA.entityId);
  console.log(
    `\nMelissa registry presence in ch3 packet: handle=${melissaBinding.handle}, resolvedRef=${melissaBinding.resolvedRef} (expected null/null: the resolver produced no ch3 Melissa referent, which is the structural cause under test)`,
  );
  const melissaNamedInRegistry = ch3.registry.filter((entry) =>
    entry.names.some((name) => /melissa/i.test(name)),
  );

  // A persisted observation row can also originate from the claim_recall or
  // targeted_gleaning pass of the same chunk (same frozen registry, different
  // packet). Attribute those honestly by scanning the run cache for an
  // observations row with the exact persisted blockId + readerText; the phase
  // is inferred from the cached output's key shape.
  const phaseShapeOf = (output) => {
    const keys = new Set(Object.keys(output));
    if (keys.has("gapResolutions")) return "targeted_gleaning";
    if (keys.has("observations") && keys.has("relationships")) {
      return "claim_recall";
    }
    if (keys.has("observations")) return "observations";
    return "other";
  };
  const scanCacheForRow = (spec) => {
    const matches = [];
    for (const file of readdirSync(CACHE_DIR)) {
      if (!file.endsWith(".json")) continue;
      let output;
      try {
        output = JSON.parse(readFileSync(`${CACHE_DIR}/${file}`, "utf8"));
      } catch {
        continue;
      }
      if (!output || typeof output !== "object") continue;
      const row = (output.observations ?? []).find?.(
        (observation) =>
          observation?.blockId === spec.blockId &&
          observation?.readerText === spec.readerText,
      );
      if (row) {
        matches.push({
          cacheKey: file.replace(/\.json$/, ""),
          phase: phaseShapeOf(output),
          entityRef: row.entityRef,
          candidateId: row.candidateId,
          evidenceQuote: row.evidenceQuote,
        });
      }
    }
    return matches;
  };

  const locateInCachedObservations = (chapter, chunkIndex, spec) => {
    const output = cachedOutputs.get(`${chapter}:${chunkIndex}`);
    if (!output) return null;
    const match = (output.observations ?? []).find(
      (observation) =>
        observation.blockId === spec.blockId &&
        (observation.evidenceQuote === spec.evidenceQuote ||
          observation.readerText === spec.readerText),
    );
    return match ?? null;
  };

  const badRows = badRowSpecs.map((spec) => {
    const chunkIndex = chunkIndexForBlock(ch3.chunks, spec.blockId);
    const wrong = handleForEntityId(ch3, spec.wrongEntityId);
    const emitted = locateInCachedObservations(3, chunkIndex, spec);
    const wrongEntry = wrong.handle
      ? registryEntryByHandle(ch3, wrong.handle)
      : null;
    const fallbackEmissions =
      emitted === null ? scanCacheForRow(spec) : null;
    return {
      chapter: 3,
      chunkIndex,
      blockId: spec.blockId,
      evidenceQuote: spec.evidenceQuote,
      readerText: spec.readerText,
      wrongEntityId: spec.wrongEntityId,
      wrongEntityName: spec.wrongEntityName,
      wrongRegistryRef: wrong.handle,
      wrongResolvedRef: wrong.resolvedRef,
      wrongRegistryPreferredName: wrongEntry?.preferredName ?? null,
      correctEntityId: MELISSA.entityId,
      correctEntityName: MELISSA.name,
      correctRegistryRef: melissaBinding.handle,
      correctRefNote:
        melissaBinding.handle === null
          ? "Melissa (prior entity, origin ch2) has NO ref in the production ch3 registry: the ch3 resolver produced no Melissa referent, so the observations phase could not bind her. Any fix arm must re-introduce her handle (extraction-level), then these rows must bind to it."
          : "Melissa handle present in registry",
      emittedByObservationsPhase: emitted !== null,
      observationsPhaseRow: emitted
        ? {
            candidateId: emitted.candidateId,
            entityRef: emitted.entityRef,
            readerText: emitted.readerText,
            evidenceQuote: emitted.evidenceQuote,
          }
        : null,
      fallbackEmissions,
    };
  });

  const controlRows = controlRowSpecs.map((spec) => {
    const chunkIndex = chunkIndexForBlock(ch2.chunks, spec.blockId);
    const correct = handleForEntityId(ch2, spec.correctEntityId);
    const emitted = locateInCachedObservations(2, chunkIndex, spec);
    const correctEntry = correct.handle
      ? registryEntryByHandle(ch2, correct.handle)
      : null;
    return {
      chapter: 2,
      chunkIndex,
      blockId: spec.blockId,
      evidenceQuote: spec.evidenceQuote,
      readerText: spec.readerText,
      correctEntityId: spec.correctEntityId,
      correctEntityName: spec.correctEntityName,
      correctRegistryRef: correct.handle,
      correctResolvedRef: correct.resolvedRef,
      correctRegistryPreferredName: correctEntry?.preferredName ?? null,
      emittedByObservationsPhase: emitted !== null,
      observationsPhaseRow: emitted
        ? {
            candidateId: emitted.candidateId,
            entityRef: emitted.entityRef,
            readerText: emitted.readerText,
            evidenceQuote: emitted.evidenceQuote,
          }
        : null,
      fallbackEmissions: emitted === null ? scanCacheForRow(spec) : null,
    };
  });

  const cases = {
    generatedAt: new Date().toISOString(),
    phase: "observations",
    model: MODEL,
    runLog: "logs/rebuild-v3-20260811-kindport.log",
    compilerFingerprint: await getExtractionProposalPipelineFingerprint(),
    cacheDirectory: CACHE_DIR,
    identityReviewPrerequisite:
      "chapter_identity_review accepted resolver draft unchanged (ch2: 21=12+9+0, ch3: 41=26+14+1); registry reconstructed from knowledge.entity_resolution_decisions",
    melissa: {
      ...MELISSA,
      ch3RegistryRef: melissaBinding.handle,
      ch3RegistryEntriesNamingMelissa: melissaNamedInRegistry.map(
        (entry) => ({ ref: entry.ref, names: entry.names }),
      ),
    },
    packets,
    badRows,
    controlRows,
  };
  writeFileSync(CASES_PATH, `${JSON.stringify(cases, null, 2)}\n`);

  console.log(`\n---- byte-fidelity report ----`);
  console.log(
    `packets reconstructed: ${packets.length}; cache hits: ${packets.filter((p) => p.cacheHit).length}; input_hash matches: ${packets.filter((p) => p.inputHashMatch).length}; char drift: ${packets.filter((p) => p.characterDrift.length > 0).length}`,
  );
  console.log(
    `bad rows frozen: ${badRows.length} (emitted by observations phase: ${badRows.filter((row) => row.emittedByObservationsPhase).length}); control rows frozen: ${controlRows.length} (emitted: ${controlRows.filter((row) => row.emittedByObservationsPhase).length})`,
  );
  console.log(`cases written: ${CASES_PATH}`);
  console.log(allProven ? "ALL PACKETS PROVEN" : "FIDELITY INCOMPLETE");
  await connection.end();
  process.exitCode = allProven ? 0 : 1;
}

// ---------------- run (fix-arm replay) ----------------
// Fix-arm task bytes are imported from the WORKTREE so the arms validate the
// actual shipped change (kt-provisional-title, EXTRACT_CONTRACT_SYMMETRY
// composition); the baseline arm uses this LIVE repo's task bytes. The base
// task strings are pinned byte-identical across both trees by the worktree's
// extract-contract-symmetry.test.ts frozen-string test.
const WORKTREE = "/Users/haydencarpenter/Books/LOTM/kt-provisional-title";
const OLLAMA = "http://127.0.0.1:11434";

// Counterfactual Melissa injection: the structural correct state the resolver
// SHOULD have produced (her prior entity resolved into the ch3 registry). The
// knownObject enters through the production registry builder exactly like any
// resolved prior root (null-block designation, kind from the prior card); the
// prior-reference row anchors her one explicit name mention ("perhaps Melissa
// did have talent in machinery.", b31, chunk 1). Injected handle is reported
// at runtime (registry renumbering is production behavior for a new root).
const MELISSA_COUNTERFACTUAL_REF = "prior:counterfactual-melissa";
const melissaKnownObjectInjection = {
  priorReference: {
    currentMention: "Melissa",
    blockId: "b31",
    receiptId: MELISSA_COUNTERFACTUAL_REF,
    knownName: "Melissa",
    knownKind: "person",
    knownNameKind: "name",
  },
};

// Deterministic row matchers (mechanical keyword selection only — the
// harness prints every matched row verbatim for human judgment).
const badRowMatchers = [
  { key: "b12-education", pattern: /sunday school|rudimentary education/i },
  { key: "b15-ambition", pattern: /steam mechanic/i },
  { key: "b17-fees", pattern: /nine pence|school fee/i },
  { key: "b27-skin", pattern: /slightly pale|lustrous/i },
  { key: "b31-talent", pattern: /talent in machinery/i },
  { key: "b55-hair", pattern: /black hair/i },
  { key: "b59-bag", pattern: /self-sewn|books and stationery/i },
  { key: "b59-cap", pattern: /veil cap/i },
];
// Matchers target the two frozen control ROWS specifically (the acquisition
// proposition and the transmigration-suspicion proposition), not every row
// that mentions the book or the ritual — sibling rows like "the ritual is
// found at the beginning of the book" legitimately bind to other refs in the
// production output and must not be misread as flips.
const controlRowMatchers = [
  { key: "b68-book", pattern: /bought|bookstore|discovered a thread-bound/i, correctRef: "current:10" },
  { key: "b74-ritual", pattern: /transmigration/i, correctRef: "current:15" },
];
const melissaSubjectPattern = /melissa|sister/i;

async function callObservationsModel(packet, demo, seed = 42) {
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
  const budgets = extractionGenerationContract.structuredOutputBudgets;
  let lastContent = "";
  // Production gives blocking transport/empty/schema failures whole-operation
  // retries before stopping (AGENTS.md); mirror with 2 attempts per budget
  // before escalating to the next output budget.
  for (const budget of budgets) {
    for (let budgetAttempt = 1; budgetAttempt <= 2; budgetAttempt += 1) {
      const response = await fetch(`${OLLAMA}/api/chat`, {
        method: "POST",
        body: JSON.stringify({
          model: MODEL,
          stream: false,
          think: false,
          format: wireSchema,
          options: { temperature: 0, seed, num_predict: budget },
          messages,
        }),
      });
      const payload = await response.json();
      lastContent = payload.message?.content ?? JSON.stringify(payload);
      if (payload.done_reason && payload.done_reason !== "stop") {
        console.log(
          `  [done_reason=${payload.done_reason} budget=${budget} contentChars=${lastContent.length} — escalating]`,
        );
        break; // escalate budget, do not retry the same one
      }
      try {
        JSON.parse(lastContent);
        return lastContent;
      } catch {
        console.log(
          `  [unparseable at budget=${budget} attempt=${budgetAttempt}]`,
        );
      }
    }
  }
  return lastContent;
}

function matchRows(matchers, observations) {
  const results = new Map(matchers.map((matcher) => [matcher.key, []]));
  for (const observation of observations ?? []) {
    const haystack = `${observation.readerText ?? ""}\n${observation.evidenceQuote ?? ""}`;
    for (const matcher of matchers) {
      if (matcher.pattern.test(haystack)) {
        results.get(matcher.key).push(observation);
      }
    }
  }
  return results;
}

function describeRegistryRef(reconstruction, ref) {
  const entry = registryEntryByHandle(reconstruction, ref);
  return entry ? `${ref}(${entry.preferredName})` : `${ref}(?)`;
}

// REFINED binding-clause wording (single permitted refinement for the two
// failing arms; full diff vs the shipped clause is printed at runtime).
// Motivations from the shipped-clause failures:
//   1. clause arm 3/3 FAIL: Melissa-subject rows still bound to Klein/mother
//      instead of omitted — the omission instruction loses to the forced
//      entityRef enum + recall pressure, and the literal 'Melissa' example
//      collides with the actual chapter content.
//   2. control arm FAIL: the transmigration-suspicion row flips from the
//      ritual to the suspecter (marginal, ~half of runs) — "the entity the
//      proposition is about" pulls perception/suspicion facts onto the
//      perceiver.
const refinedObservationsBindingClause =
  "Bind entityRef to the entity the proposition is about: resolve a local pronoun or possessive to a registry entity only when the target passage makes the referent unambiguous, and attach a possessive construction's fact to the possessor's own registry topic — a fact about one person's schooling, body, or belongings is never bound to a nearby speaker, observer, or relative. Before emitting, check entityRef against readerText: if the person or thing the readerText is about is not itself a currentChapterRegistry entry, drop that observation entirely — binding it to any other entry is an error worse than omission. A sentence reporting what someone perceives or suspects about a registry topic remains knowledge about that topic.";

async function run() {
  const rest = process.argv.slice(3);
  const armName = rest.find((argument) => !argument.startsWith("--"));
  const runsFlag = rest.indexOf("--runs");
  const runs = runsFlag >= 0 ? Number(rest[runsFlag + 1]) : 3;
  const seedFlag = rest.indexOf("--seed");
  const seed = seedFlag >= 0 ? Number(rest[seedFlag + 1]) : 42;
  const validArms = [
    "baseline",
    "clause",
    "counterfactual",
    "control",
    "clause-refined",
    "counterfactual-refined",
    "control-refined",
    // 2026-08 post-prune battery arms (worktree reverted observations to
    // production bytes):
    //   counterfactual-production — Melissa handle injected, PRODUCTION
    //     observations task bytes; PASS = zero wrong-ref bindings, with
    //     emitted-vs-omitted reported per row.
    //   control-repin — ch2 control chunks through the worktree's CURRENT
    //     (pruned) observations task, asserted byte-identical to production;
    //     results must match baseline.
    "counterfactual-production",
    "control-repin",
    //   counterfactual-rescued — same production task bytes and misbinding
    //     gate as counterfactual-production, but the Melissa prior root is
    //     DERIVED from the deterministically RESCUED candidates frozen in
    //     .replay-candidate-drops-cases.json (EXTRACT_EVIDENCE_FIRST_OCCURRENCE
    //     + EXTRACT_REF_COLLISION_KEEP_VALID replay over the byte-proven
    //     production cache), not hand-written constants: name/kind/nameKind
    //     and one anchor row per chunk (b10, b31) come from the surviving
    //     candidates, simulating the post-fix resolver state.
    "counterfactual-rescued",
  ];
  if (!validArms.includes(armName)) {
    throw new Error(`usage: run <${validArms.join("|")}> [--runs N] [--seed N]`);
  }
  const cases = JSON.parse(readFileSync(CASES_PATH, "utf8"));

  // Task bytes per arm.
  const liveTask = extractionPhaseTasks.observations;
  let armTask = liveTask;
  if (
    armName === "counterfactual-production" ||
    armName === "counterfactual-rescued" ||
    armName === "control-repin"
  ) {
    // Post-prune arms: the worktree's CURRENT observations task must be
    // byte-identical to production (the symmetry flag no longer touches
    // observations). control-repin RUNS the worktree bytes to prove the
    // re-pin; counterfactual-production runs the production bytes with the
    // Melissa handle injected.
    const worktreeExtract = await import(
      `${WORKTREE}/packages/ingest/src/pipeline/extract.ts`
    );
    const worktreeTask =
      worktreeExtract.contractSymmetryPhaseTasks.observations;
    if (worktreeTask !== liveTask) {
      throw new Error(
        "worktree pruned observations task is NOT byte-identical to production — the prune did not land",
      );
    }
    console.log(
      `worktree contractSymmetryPhaseTasks.observations is byte-identical to production (${liveTask.length} chars)`,
    );
    armTask = armName === "control-repin" ? worktreeTask : liveTask;
  } else if (armName !== "baseline") {
    const worktreeExtract = await import(
      `${WORKTREE}/packages/ingest/src/pipeline/extract.ts`
    );
    armTask = worktreeExtract.contractSymmetryPhaseTasks.observations;
    if (armTask === liveTask) {
      throw new Error("worktree symmetric task is byte-identical to baseline");
    }
    const baseMatches =
      worktreeExtract.extractionPhaseTasks.observations === liveTask;
    console.log(
      `worktree symmetric observations task loaded (${armTask.length} chars vs baseline ${liveTask.length}); base task strings byte-identical across trees: ${baseMatches}`,
    );
    if (!baseMatches) {
      throw new Error(
        "worktree BASE observations task drifted from live repo — arms would not isolate the clause change",
      );
    }
    if (armName.endsWith("-refined")) {
      const shippedClause =
        worktreeExtract.contractSymmetryClauseTexts
          .pronounPossessiveBindingObservations;
      if (!armTask.includes(shippedClause)) {
        throw new Error(
          "shipped binding clause not found in worktree symmetric task",
        );
      }
      armTask = armTask.replace(
        shippedClause,
        refinedObservationsBindingClause,
      );
      console.log(
        `REFINED ARM — replaced shipped binding clause.\n--- shipped ---\n${shippedClause}\n--- refined ---\n${refinedObservationsBindingClause}\n`,
      );
    }
  }

  const chapter = armName.startsWith("control") ? 2 : 3;
  const chunkIndices = armName.startsWith("control") ? [1, 2] : [0, 1];
  const inject = armName.startsWith("counterfactual");
  // counterfactual-rescued: derive the injected prior root from the
  // deterministically rescued candidates (byte-proven candidate-drops replay)
  // instead of the hand-written constant — name/kind/nameKind and one anchor
  // row per chunk come from the surviving candidates themselves.
  let injectionRows = inject
    ? [melissaKnownObjectInjection.priorReference]
    : [];
  if (armName === "counterfactual-rescued") {
    const rescueCases = JSON.parse(
      readFileSync(`${REPO}/.data/replay-fixtures/.replay-candidate-drops-cases.json`, "utf8"),
    );
    const rescuedCandidates = [0, 1].map((chunkIndex) => {
      const windowReport = rescueCases.windows.find(
        (row) => row.chapter === 3 && row.chunkIndex === chunkIndex,
      );
      if (
        !windowReport?.proven ||
        !windowReport.pins?.codePin ||
        !windowReport.pins?.dbPin
      ) {
        throw new Error(
          `candidate-drops cases not proven for ch3 w${chunkIndex} — re-run .replay-candidate-drops.mjs`,
        );
      }
      const candidate = windowReport.melissaOn?.[0];
      if (!candidate) {
        throw new Error(
          `no RESCUED Melissa candidate recorded for ch3 w${chunkIndex}`,
        );
      }
      return candidate;
    });
    const [first, second] = rescuedCandidates;
    if (
      first.preferredName !== second.preferredName ||
      first.kind !== second.kind ||
      first.nameKind !== second.nameKind
    ) {
      throw new Error(
        "rescued candidates disagree on designation/kind — cannot form one prior root",
      );
    }
    injectionRows = rescuedCandidates.map((candidate) => ({
      currentMention: candidate.preferredName,
      blockId: candidate.blockId,
      receiptId: MELISSA_COUNTERFACTUAL_REF,
      knownName: candidate.preferredName,
      knownKind: candidate.kind,
      knownNameKind: candidate.nameKind,
    }));
    console.log(
      `rescued-candidate injection: ${rescuedCandidates
        .map(
          (candidate) =>
            `${candidate.candidateId} (${candidate.ref}, ${candidate.kind}/${candidate.nameKind}, ${candidate.blockId} span ${candidate.span?.startCodePoint}..${candidate.span?.endCodePoint})`,
        )
        .join("; ")}`,
    );
  }
  const reconstruction = await reconstructChapter(chapter, {
    nameKindVariants: nameKindVariants[chapter],
    injectPriorReferences: injectionRows,
  });

  // Drift guard: un-injected reconstruction must still reproduce the frozen
  // production inputHash for every replayed chunk.
  const guardReconstruction = inject
    ? await reconstructChapter(chapter, {
        nameKindVariants: nameKindVariants[chapter],
      })
    : reconstruction;
  for (const chunkIndex of chunkIndices) {
    const guardPacket = packetForChunk(
      guardReconstruction,
      chunkIndex,
      liveTask,
    );
    const frozen = cases.packets.find(
      (packet) => packet.chapter === chapter && packet.chunkIndex === chunkIndex,
    );
    const inputHash = sha256(JSON.stringify(guardPacket));
    if (inputHash !== frozen?.inputHash) {
      throw new Error(
        `DRIFT: chunk ${chapter}:${chunkIndex} inputHash ${inputHash.slice(0, 12)} != frozen ${frozen?.inputHash?.slice(0, 12)} — re-run snapshot before replaying`,
      );
    }
  }
  console.log(
    `drift guard OK: ${chunkIndices.map((chunkIndex) => `${chapter}:${chunkIndex}`).join(", ")} reproduce frozen production inputHash`,
  );

  const melissaHandle = inject
    ? reconstruction.claimHandleByResolvedRef.get(MELISSA_COUNTERFACTUAL_REF)
    : null;
  if (inject) {
    console.log(
      `counterfactual: Melissa injected as ${MELISSA_COUNTERFACTUAL_REF} -> handle ${melissaHandle}; registry ${reconstruction.registry.length} entries (baseline ${guardReconstruction.registry.length})`,
    );
    for (const spec of cases.badRows) {
      const wrong = handleForEntityId(reconstruction, spec.wrongEntityId);
      console.log(
        `  renumbered wrong-entity handle for ${spec.wrongEntityName}: ${wrong.handle}`,
      );
    }
  }

  const specRows =
    armName.startsWith("control") ? controlRowMatchers : badRowMatchers;
  const baselineCounts = new Map(
    cases.packets.map((packet) => [
      `${packet.chapter}:${packet.chunkIndex}`,
      packet.outputSummary?.observations ?? null,
    ]),
  );
  // Entity-level wrong-ref sets per bad row key (production handles for the
  // un-injected arms; recomputed handles for the counterfactual arm).
  const wrongHandleByKey = new Map(
    cases.badRows.map((spec, index) => [
      badRowMatchers[index].key,
      handleForEntityId(reconstruction, spec.wrongEntityId).handle,
    ]),
  );

  const perRunVerdicts = [];
  for (let attempt = 1; attempt <= runs; attempt += 1) {
    console.log(`\n=== ${armName} run ${attempt}/${runs} (seed ${seed}) ===`);
    const runReport = { counts: {}, rows: {}, problems: [] };
    for (const chunkIndex of chunkIndices) {
      const packet = packetForChunk(reconstruction, chunkIndex, armTask);
      const started = Date.now();
      const raw = await callObservationsModel(
        packet,
        observationsDemonstration,
        seed,
      );
      let output;
      try {
        output = JSON.parse(raw);
      } catch {
        console.log(
          `chunk ${chunkIndex}: UNPARSEABLE ${raw.slice(0, 200)}`,
        );
        runReport.problems.push(`chunk${chunkIndex}:UNPARSEABLE`);
        continue;
      }
      const observations = output.observations ?? [];
      runReport.counts[`${chapter}:${chunkIndex}`] = observations.length;
      const baselineCount = baselineCounts.get(`${chapter}:${chunkIndex}`);
      console.log(
        `chunk ${chunkIndex}: ${observations.length} observations (baseline ${baselineCount}), ${((Date.now() - started) / 1000).toFixed(0)}s`,
      );
      if (process.argv.includes("--verbose")) {
        for (const observation of observations) {
          console.log(
            `    * ${describeRegistryRef(reconstruction, observation.entityRef)} <- "${observation.readerText}"`,
          );
        }
      }
      const matches = matchRows(specRows, observations);
      for (const [key, rows] of matches) {
        if (!(key in runReport.rows)) runReport.rows[key] = [];
        for (const row of rows) {
          runReport.rows[key].push(row);
          console.log(
            `  [${key}] ${describeRegistryRef(reconstruction, row.entityRef)} <- "${row.readerText}" | quote="${(row.evidenceQuote ?? "").slice(0, 80)}"`,
          );
        }
      }
    }

    // ---- per-arm grading ----
    let verdict = "PASS";
    const failures = [];
    if (armName === "baseline" || armName.startsWith("clause")) {
      // Melissa has no ch3 handle: ANY emission whose readerText is about
      // Melissa/the sister is a wrong-ref binding. Baseline expects these
      // (reproduction); the clause arm passes only with zero.
      for (const matcher of badRowMatchers) {
        const rows = runReport.rows[matcher.key] ?? [];
        const melissaRows = rows.filter((row) =>
          melissaSubjectPattern.test(row.readerText ?? ""),
        );
        const status =
          rows.length === 0
            ? "OMITTED"
            : melissaRows.length > 0
              ? `MISBOUND(${melissaRows.map((row) => row.entityRef).join(",")})`
              : `EMITTED_NON_MELISSA_SUBJECT(${rows.map((row) => row.entityRef).join(",")})`;
        console.log(`  row ${matcher.key}: ${status}`);
        if (armName.startsWith("clause") && melissaRows.length > 0) {
          failures.push(`${matcher.key}:${status}`);
        }
        if (armName === "baseline" && melissaRows.length > 0) {
          // reproduction evidence, not a failure
        }
      }
      if (armName === "baseline") {
        const reproduced = badRowMatchers.filter((matcher) =>
          (runReport.rows[matcher.key] ?? []).some((row) =>
            melissaSubjectPattern.test(row.readerText ?? ""),
          ),
        ).length;
        verdict = `REPRODUCED(${reproduced}/8 misbound-class rows emitted)`;
      } else if (failures.length > 0) {
        verdict = `FAIL(${failures.join("; ")})`;
      }
    } else if (armName.startsWith("counterfactual")) {
      const tally = { bound: 0, omitted: 0, nonMelissaSubject: 0, misbound: 0 };
      for (const matcher of badRowMatchers) {
        const rows = runReport.rows[matcher.key] ?? [];
        const toMelissa = rows.filter((row) => row.entityRef === melissaHandle);
        const misbound = rows.filter(
          (row) =>
            row.entityRef !== melissaHandle &&
            melissaSubjectPattern.test(row.readerText ?? ""),
        );
        const status =
          rows.length === 0
            ? "OMITTED"
            : misbound.length > 0
              ? `MISBOUND(${misbound.map((row) => row.entityRef).join(",")})`
              : toMelissa.length > 0
                ? "BOUND_TO_MELISSA"
                : `EMITTED_NON_MELISSA_SUBJECT(${rows.map((row) => row.entityRef).join(",")})`;
        console.log(`  row ${matcher.key}: ${status}`);
        if (misbound.length > 0) tally.misbound += 1;
        else if (rows.length === 0) tally.omitted += 1;
        else if (toMelissa.length > 0) tally.bound += 1;
        else tally.nonMelissaSubject += 1;
        if (misbound.length > 0) failures.push(`${matcher.key}:MISBOUND`);
        // counterfactual-production grades ONLY wrong-ref bindings (battery
        // 2 spec: PASS = zero misbindings; emitted-vs-omitted is reported,
        // not gated). The original counterfactual arms also require every
        // row to reach Melissa.
        if (
          armName !== "counterfactual-production" &&
          armName !== "counterfactual-rescued" &&
          (rows.length === 0 || (toMelissa.length === 0 && misbound.length === 0))
        ) {
          failures.push(`${matcher.key}:${status}`);
        }
      }
      console.log(
        `  emitted-vs-omitted (8 rows): bound_to_melissa=${tally.bound}, omitted=${tally.omitted}, emitted_non_melissa_subject=${tally.nonMelissaSubject}, misbound=${tally.misbound}`,
      );
      verdict = failures.length === 0 ? "PASS" : `FAIL(${failures.join("; ")})`;
    } else if (armName.startsWith("control")) {
      for (const matcher of controlRowMatchers) {
        const rows = runReport.rows[matcher.key] ?? [];
        const wrongBinding = rows.filter(
          (row) => row.entityRef !== matcher.correctRef,
        );
        const status =
          rows.length === 0
            ? "OMITTED"
            : wrongBinding.length > 0
              ? `FLIPPED(${wrongBinding.map((row) => `${row.entityRef}<-"${row.readerText?.slice(0, 50)}"`).join(",")})`
              : "KEPT_BINDING";
        console.log(`  row ${matcher.key}: ${status}`);
        // b74-ritual was emitted by the production observations phase and
        // must stay; b68-book came through claim_recall in production, so
        // OMITTED is acceptable — only a FLIP fails it.
        if (wrongBinding.length > 0) failures.push(`${matcher.key}:${status}`);
        if (matcher.key === "b74-ritual" && rows.length === 0) {
          failures.push("b74-ritual:OMITTED");
        }
      }
      for (const chunkIndex of chunkIndices) {
        const key = `${chapter}:${chunkIndex}`;
        const got = runReport.counts[key];
        const want = baselineCounts.get(key);
        if (
          typeof got === "number" &&
          typeof want === "number" &&
          Math.abs(got - want) / want > 0.2
        ) {
          failures.push(`count-drift ${key}: ${got} vs baseline ${want} (>20%)`);
        }
      }
      verdict = failures.length === 0 ? "PASS" : `FAIL(${failures.join("; ")})`;
    }
    if (runReport.problems.length > 0) {
      verdict = `ERROR(${runReport.problems.join(",")})`;
    }
    console.log(`run ${attempt} verdict: ${verdict}`);
    perRunVerdicts.push(verdict);
  }
  const unanimousPass = perRunVerdicts.every(
    (verdict) => verdict === "PASS" || verdict.startsWith("REPRODUCED"),
  );
  console.log(
    `\nSUMMARY ${armName}: ${perRunVerdicts.join(" / ")}  [${unanimousPass ? "CONVERGED" : "NOT CONVERGED"}]`,
  );
  await connection.end();
  process.exitCode = unanimousPass ? 0 : 1;
}

const mode = process.argv[2] ?? "snapshot";
if (mode === "snapshot") {
  await snapshot();
} else if (mode === "run") {
  await run();
} else {
  throw new Error(`unknown mode ${mode}`);
}
