// Deterministic candidate-drop replay for the ch3 Melissa registry absence
// (v3 quality). Sibling of .replay-recall-proposal.mjs, sharing its byte-proof
// methodology, but with ZERO model calls: the model outputs are the CACHED
// production responses (entities_aliases primary + entities_recall), and the
// replayed code is the deterministic post-processing between those responses
// and the resolver — merge (namespaceSplitCandidates + mergeSplitPhaseOutputs
// + typed candidates), normalizeEntityAliasWireOutput,
// promoteInventoryDesignationsToReferents, and
// filterIndependentEntityDiscoveries (repairContiguousEvidenceQuotes /
// hasUniqueExactEvidence / first-occurrence, mergeExactCurrentChapterEntities,
// filterDeterministicallySupported ref-collision) — namespaced with
// namespaceChunkOutput into the resolver-bound candidate set.
//
// Fixes under proof (worktree kt-provisional-title, both default ON):
//   EXTRACT_EVIDENCE_FIRST_OCCURRENCE — an ENTITY candidate whose
//     designation-attesting quote occurs multiple times in its target block
//     selects the FIRST occurrence deterministically instead of dying in
//     hasUniqueExactEvidence (the byte-proven ch3 chunk-0 Melissa drop: b10
//     contains "Melissa" twice).
//   EXTRACT_REF_COLLISION_KEEP_VALID — refCounts===1 counts only candidates
//     that already pass the deterministic checks, so a VALID candidate no
//     longer dies from colliding with an invalid one (the byte-proven ch3
//     chunk-1 Melissa drop: valid recall candidate at b31 killed by a
//     context-only-citing primary candidate sharing ref new:melissa).
//
// Proof obligations per window (ch2 w0-2, ch3 w0-2):
//   1. BYTE FIDELITY: reconstructed entities_aliases AND entities_recall
//      request packets hash-match knowledge.extraction_work_items.input_hash
//      (protocols entity_inventory / entity_recall) and their recomputed
//      production cache keys HIT cache files written by the live run.
//   2. REGRESSION PIN (flags "0"): the worktree chain with both flags "0"
//      produces a resolver-bound entity set BYTE-IDENTICAL to the LIVE repo's
//      production code on the same cached outputs, and that set's candidateIds
//      EQUAL the production entity_resolution_decisions rows for the window —
//      including Melissa's absence from ch3 (she is dropped exactly as
//      production dropped her).
//   3. RESCUE (flags ON): Melissa's candidate SURVIVES into the resolver-bound
//      set in BOTH ch3 chunks (ref/span reported per chunk).
//   4. BLAST RADIUS: every survival-status delta ON-vs-"0" is enumerated with
//      designation, mechanism attribution (single-flag arms), and direction —
//      rescued-real deltas are wins; any production-kept candidate dropped by
//      the flags is a blocker.
//
// Usage: bun .replay-candidate-drops.mjs
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { z } from "zod";
import { createDatabase } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/index.ts";
import {
  chunkBlocks,
  extractionPhaseTasks,
  extractionProtocol,
  extractionGenerationContract,
  getExtractionProposalPipelineFingerprint,
  withExactGapResolutionIds,
  normalizeEntityAliasWireOutput as liveNormalizeEntityAliasWireOutput,
  promoteInventoryDesignationsToReferents as livePromoteInventoryDesignationsToReferents,
  filterIndependentEntityDiscoveries as liveFilterIndependentEntityDiscoveries,
  namespaceSplitCandidates as liveNamespaceSplitCandidates,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/extract.ts";
import {
  inventoryDeterministicMentions,
  selectReferentCoverageGaps,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/coverage.ts";
import { inventoryTypedDesignationCandidates } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/designations.ts";
import { locateExactEvidenceSpan } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/evidence.ts";
import {
  wireEntityAliasOutputSchema,
  tolerantEntityAliasOutputSchema,
  wireEntityRecallOutputSchema,
  tolerantEntityRecallParseSchema,
  extractionOutputSchema,
  entityKindValues,
  detailKindValues,
  epistemicValues,
  importanceValues,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/contracts.ts";
import { sha256Json } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/lib/hash.ts";
import { structuredOutputProtocolVersion } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/llm/src/index.ts";
import { spoilerNeutralSeriesPrimer } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/prompts/series-primer.ts";
import {
  extractionDemonstrationGuide,
  extractionPhaseDemonstrations,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/prompts/demonstrations.ts";

const REPO = "/Users/haydencarpenter/Books/LOTM/knowledge-tracker";
const WORKTREE = "/Users/haydencarpenter/Books/LOTM/kt-provisional-title";
const CACHE_DIR = `${REPO}/.data/ingest-cache`;
const CASES_PATH = `${REPO}/.data/replay-fixtures/.replay-candidate-drops-cases.json`;
const MODEL = "gemma4:26b-mlx";
const { connection } = createDatabase(
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres",
);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

// ---------------- verbatim module-private production pieces ----------------
// extract.ts extractionContract (module-private const; verbatim)
const extractionContract = {
  entities:
    "array of {candidateId, ref, preferredName, kind, nameKind, blockId, evidenceQuote}",
  aliases:
    "legacy compatibility only; return an empty array because every source designation must be emitted as its own entity candidate for identity review",
};
const recallOutputContract = {
  gapResolutions:
    "Exactly one { gapId, disposition: referent_proposed | no_durable_referent, rationale } for every supplied referent gap.",
  entities: extractionContract.entities,
  aliases: extractionContract.aliases,
};
// extract.ts sourceLocalAliasTargetsAreSupplied + withExactSourceLocalAliasTargets
function sourceLocalAliasTargetsAreSupplied(output) {
  const supplied = new Set(
    output.entities.flatMap((entity) => [entity.ref, entity.candidateId]),
  );
  return output.aliases.every((alias) => supplied.has(alias.entityRef));
}
function withExactSourceLocalAliasTargets(schema) {
  return schema.superRefine((output, context) => {
    if (sourceLocalAliasTargetsAreSupplied(output)) return;
    context.addIssue({
      code: "custom",
      path: ["aliases"],
      message:
        "Every alias entityRef must exactly match an entity ref or candidateId emitted in this packet.",
    });
  });
}
// extract.ts mergeSplitPhaseOutputs (module-private; verbatim, identical in
// live and worktree)
function mergeSplitPhaseOutputs(left, right) {
  const leftRecord = left;
  const rightRecord = right;
  return Object.fromEntries(
    [...new Set([...Object.keys(leftRecord), ...Object.keys(rightRecord)])].map(
      (key) => [
        key,
        [
          ...(Array.isArray(leftRecord[key]) ? leftRecord[key] : []),
          ...(Array.isArray(rightRecord[key]) ? rightRecord[key] : []),
        ],
      ],
    ),
  );
}
// extract.ts namespaceChunkOutput (module-private; verbatim, identical in
// live and worktree)
function namespaceChunkOutput(output, chunkIndex) {
  const refMap = new Map(
    output.entities.map((entity) => [
      entity.ref,
      `new:c${chunkIndex}:${entity.ref.replace(/^new:/, "")}`,
    ]),
  );
  const mapRef = (reference) => refMap.get(reference) ?? reference;
  const candidateId = (value) => `c${chunkIndex}:${value}`;
  return extractionOutputSchema.parse({
    entities: output.entities.map((entity) => ({
      ...entity,
      candidateId: candidateId(entity.candidateId),
      ref: mapRef(entity.ref),
    })),
    aliases: output.aliases.map((alias) => ({
      ...alias,
      candidateId: candidateId(alias.candidateId),
      entityRef: mapRef(alias.entityRef),
    })),
    observations: output.observations.map((observation) => ({
      ...observation,
      candidateId: candidateId(observation.candidateId),
      entityRef: mapRef(observation.entityRef),
    })),
    relationships: output.relationships.map((relationship) => ({
      ...relationship,
      candidateId: candidateId(relationship.candidateId),
      subjectRef: mapRef(relationship.subjectRef),
      objectRef: mapRef(relationship.objectRef),
    })),
    details: output.details.map((detail) => ({
      ...detail,
      candidateId: candidateId(detail.candidateId),
      subjectRef: mapRef(detail.subjectRef),
      relatedRef:
        detail.relatedRef === null ? null : mapRef(detail.relatedRef),
    })),
  });
}
// extractChapter typedEntityCandidates mapping (verbatim, identical in live
// and worktree)
function typedEntityCandidatesOf(typedDesignationCandidates) {
  return typedDesignationCandidates.map((candidate) => ({
    candidateId: `typed-designation:${candidate.candidateKey}`,
    ref: `new:typed-${sha256(candidate.candidateKey).slice(0, 20)}`,
    preferredName: candidate.designation,
    kind: candidate.kind,
    blockId: candidate.blockId,
    evidenceQuote: candidate.evidenceQuote,
  }));
}

// ---------------- production packet reconstruction ----------------
async function chapterBlocks(chapter) {
  const rows = await connection`
    select b.block_id, b.block_order, b.kind, b.exact_text,
           b.start_code_point, b.end_code_point
    from source.source_blocks b join source.documents d on d.id = b.document_id
    where d.canonical_chapter = ${chapter} order by b.block_order`;
  return rows.map((row) => ({
    id: row.block_id,
    order: row.block_order,
    kind: row.kind,
    text: row.exact_text,
    startCodePoint: row.start_code_point,
    endCodePoint: row.end_code_point,
  }));
}

async function reconstructChapter(chapter) {
  const blocks = await chapterBlocks(chapter);
  const targetableBlocks = blocks.filter((block) => block.kind !== "heading");
  const typedDesignationCandidates =
    inventoryTypedDesignationCandidates(blocks);
  const coverageScaffold = [
    ...inventoryDeterministicMentions(blocks),
    ...typedDesignationCandidates.map((candidate) => ({
      blockId: candidate.blockId,
      startCodePoint: candidate.startCodePoint,
      endCodePoint: candidate.endCodePoint,
      exactText: candidate.designation,
      exactTextHash: sha256(candidate.designation),
      normalizedText: candidate.designation
        .normalize("NFKC")
        .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
        .trim()
        .toLocaleLowerCase(),
      detector: "corpus_candidate",
      disposition: "unresolved",
      reasonCode: "TYPED_DESIGNATION_CANDIDATE",
      candidateIds: [],
    })),
  ];
  const referentCoverageGaps = selectReferentCoverageGaps({
    blocks: targetableBlocks,
    scaffold: coverageScaffold,
  });
  const chunks = chunkBlocks(blocks, true);
  return {
    chapter,
    blocks,
    chunks,
    referentCoverageGaps,
    typedEntityCandidates: typedEntityCandidatesOf(typedDesignationCandidates),
  };
}

function basePacketPieces(reconstruction, chunkIndex) {
  const chunk = reconstruction.chunks[chunkIndex];
  if (!chunk) throw new Error(`chunk ${chunkIndex} missing`);
  return {
    currentChapter: reconstruction.chapter,
    controlledValues: {
      entityKinds: entityKindValues,
      importance: importanceValues,
      epistemicStatus: epistemicValues,
      detailKinds: detailKindValues,
      nameKinds: ["name", "alias", "title", "translation", "provisional"],
    },
    priorReferences: [],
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
  };
}

// entities_aliases production packet: runPhase spread order with
// additionalContext { priorReferences: [] } updating priorReferences in place.
function primaryPacketForChunk(reconstruction, chunkIndex) {
  return {
    ...basePacketPieces(reconstruction, chunkIndex),
    task: extractionPhaseTasks.entities_aliases,
    outputContract: {
      entities: extractionContract.entities,
      aliases: extractionContract.aliases,
    },
    currentChapterRegistry: [],
  };
}

// entities_recall production packet (referentGaps appended by the
// additionalContext spread).
function recallPacketForChunk(reconstruction, chunkIndex) {
  const chunk = reconstruction.chunks[chunkIndex];
  const chunkReferentGaps = reconstruction.referentCoverageGaps.filter(
    (gap) => chunk.target.some((block) => block.id === gap.blockId),
  );
  return {
    ...basePacketPieces(reconstruction, chunkIndex),
    task: extractionPhaseTasks.entities_recall,
    outputContract: recallOutputContract,
    currentChapterRegistry: [],
    referentGaps: chunkReferentGaps,
  };
}

const systemPrompt =
  `${extractionProtocol}\n\n${spoilerNeutralSeriesPrimer}\n\n` +
  extractionDemonstrationGuide;

async function productionCacheKey(phase, packet) {
  let wire;
  let tolerant;
  let demonstration;
  if (phase === "entities_aliases") {
    wire = withExactSourceLocalAliasTargets(wireEntityAliasOutputSchema);
    tolerant = tolerantEntityAliasOutputSchema;
    demonstration = extractionPhaseDemonstrations.entities_aliases;
  } else {
    const gapIds = packet.referentGaps.map((gap) => gap.gapId);
    wire = withExactSourceLocalAliasTargets(
      withExactGapResolutionIds(wireEntityRecallOutputSchema, gapIds),
    );
    tolerant = tolerantEntityRecallParseSchema;
    demonstration = extractionPhaseDemonstrations.entities_recall;
  }
  return sha256Json({
    phase,
    compilerFingerprint: await getExtractionProposalPipelineFingerprint(),
    structuredOutputProtocolVersion,
    model: MODEL,
    promptContext: { systemPrompt, demonstration },
    responseSchema: z.toJSONSchema(tolerant, { unrepresentable: "any" }),
    formatSchema: z.toJSONSchema(wire),
    generation: extractionGenerationContract,
    requestPacket: packet,
  });
}

async function persistedWorkItem(chapter, protocol, windowIndex) {
  const rows = await connection`
    select input_hash, candidate_count, accepted_count
    from knowledge.extraction_work_items
    where chapter = ${chapter} and protocol = ${protocol}
      and window_index = ${windowIndex}
    order by created_at desc limit 1`;
  return rows[0] ?? null;
}

// Production resolver-bound candidate set: one entity_resolution_decisions
// row per entity candidate handed to the resolver, candidateIds carrying the
// c{chunk}: namespace. Latest ingestion run for the chapter.
async function productionResolverRows(chapter, chunkIndex) {
  const rows = await connection`
    select referent_candidate_id, proposed_name, block_id, decision,
           selected_ref
    from knowledge.entity_resolution_decisions
    where current_chapter = ${chapter}
      and ingestion_run_id = (
        select ingestion_run_id from knowledge.entity_resolution_decisions
        where current_chapter = ${chapter}
        order by created_at desc limit 1)
      and referent_candidate_id like ${`c${chunkIndex}:%`}
    order by referent_candidate_id`;
  return rows;
}

// ---------------- fidelity + cached-output loading ----------------
async function provenCachedOutput(chapter, chunkIndex, phase, packet) {
  const protocol =
    phase === "entities_aliases" ? "entity_inventory" : "entity_recall";
  const inputHash = sha256(JSON.stringify(packet));
  const workItem = await persistedWorkItem(chapter, protocol, chunkIndex);
  const inputHashMatch = workItem?.input_hash === inputHash;
  const cacheKey = await productionCacheKey(phase, packet);
  const cacheFile = `${CACHE_DIR}/${cacheKey}.json`;
  const cacheHit = existsSync(cacheFile);
  let output = null;
  if (cacheHit) {
    const tolerant =
      phase === "entities_aliases"
        ? tolerantEntityAliasOutputSchema
        : tolerantEntityRecallParseSchema;
    output = tolerant.parse(JSON.parse(readFileSync(cacheFile, "utf8")));
  }
  return {
    phase,
    protocol,
    inputHash,
    workItemInputHash: workItem?.input_hash ?? null,
    inputHashMatch,
    cacheKey,
    cacheHit,
    proven: inputHashMatch && cacheHit,
    output,
  };
}

// ---------------- post-processing chains ----------------
const historianStub = { mayReference: () => false };

async function worktreeChain() {
  const wt = await import(
    `${WORKTREE}/packages/ingest/src/pipeline/extract.ts`
  );
  const wtContracts = await import(
    `${WORKTREE}/packages/ingest/src/pipeline/contracts.ts`
  );
  return { wt, wtContracts };
}

function combineChunkOutputs(
  namespaceSplit,
  tolerantAliasSchema,
  primaryOutput,
  recallOutput,
  typedForChunk,
) {
  return tolerantAliasSchema.parse(
    mergeSplitPhaseOutputs(
      mergeSplitPhaseOutputs(
        namespaceSplit(primaryOutput, "primary"),
        namespaceSplit(recallOutput, "recall"),
      ),
      namespaceSplit({ entities: typedForChunk, aliases: [] }, "typed"),
    ),
  );
}

// The exact production data flow between cached phase outputs and the
// resolver, parameterized by which repo's functions run it and (for the
// worktree) the deterministic filter options.
function resolverBoundSet(fns, inputs, options) {
  const combined = combineChunkOutputs(
    fns.namespaceSplitCandidates,
    fns.tolerantEntityAliasOutputSchema,
    inputs.primaryOutput,
    inputs.recallOutput,
    inputs.typedForChunk,
  );
  const normalized = fns.normalizeEntityAliasWireOutput(combined);
  const reviewable = fns.promoteInventoryDesignationsToReferents(
    normalized.output,
  );
  const sourceLocal =
    options === undefined
      ? fns.filterIndependentEntityDiscoveries(
          reviewable,
          inputs.targetBlocks,
          historianStub,
          new Set(),
        )
      : fns.filterIndependentEntityDiscoveries(
          reviewable,
          inputs.targetBlocks,
          historianStub,
          new Set(),
          options,
        );
  return namespaceChunkOutput(sourceLocal.output, inputs.chunkIndex);
}

function entitySummaries(output) {
  return output.entities.map((entity) => ({
    candidateId: entity.candidateId,
    ref: entity.ref,
    preferredName: entity.preferredName,
    kind: entity.kind,
    blockId: entity.blockId,
    evidenceQuote: entity.evidenceQuote,
  }));
}

const isMelissa = (entity) =>
  /melissa/i.test(entity.preferredName) || /melissa/i.test(entity.ref);

function spanOf(blocksById, entity) {
  const block = blocksById.get(entity.blockId);
  if (!block) return null;
  return locateExactEvidenceSpan(block, entity.evidenceQuote);
}

// ---------------- main ----------------
async function main() {
  const { wt, wtContracts } = await worktreeChain();
  const liveFns = {
    namespaceSplitCandidates: liveNamespaceSplitCandidates,
    tolerantEntityAliasOutputSchema,
    normalizeEntityAliasWireOutput: liveNormalizeEntityAliasWireOutput,
    promoteInventoryDesignationsToReferents:
      livePromoteInventoryDesignationsToReferents,
    filterIndependentEntityDiscoveries: liveFilterIndependentEntityDiscoveries,
  };
  const wtFns = {
    namespaceSplitCandidates: wt.namespaceSplitCandidates,
    tolerantEntityAliasOutputSchema:
      wtContracts.tolerantEntityAliasOutputSchema,
    normalizeEntityAliasWireOutput: wt.normalizeEntityAliasWireOutput,
    promoteInventoryDesignationsToReferents:
      wt.promoteInventoryDesignationsToReferents,
    filterIndependentEntityDiscoveries: wt.filterIndependentEntityDiscoveries,
  };
  const flagsOn = wt.deterministicEntityFilterOptions({});
  const flagsOff = wt.deterministicEntityFilterOptions({
    EXTRACT_EVIDENCE_FIRST_OCCURRENCE: "0",
    EXTRACT_REF_COLLISION_KEEP_VALID: "0",
  });
  const firstOccurrenceOnly = wt.deterministicEntityFilterOptions({
    EXTRACT_REF_COLLISION_KEEP_VALID: "0",
  });
  const keepValidOnly = wt.deterministicEntityFilterOptions({
    EXTRACT_EVIDENCE_FIRST_OCCURRENCE: "0",
  });

  const windows = [
    [2, 0],
    [2, 1],
    [2, 2],
    [3, 0],
    [3, 1],
    [3, 2],
  ];
  const reconstructions = new Map();
  for (const [chapter] of windows) {
    if (!reconstructions.has(chapter)) {
      reconstructions.set(chapter, await reconstructChapter(chapter));
    }
  }

  const report = [];
  let allProven = true;
  let anyBlocker = false;
  let pinFailures = 0;

  for (const [chapter, chunkIndex] of windows) {
    const reconstruction = reconstructions.get(chapter);
    const chunk = reconstruction.chunks[chunkIndex];
    const blocksById = new Map(
      reconstruction.blocks.map((block) => [block.id, block]),
    );
    console.log(`\n===== chapter ${chapter} chunk ${chunkIndex} =====`);
    const primary = await provenCachedOutput(
      chapter,
      chunkIndex,
      "entities_aliases",
      primaryPacketForChunk(reconstruction, chunkIndex),
    );
    const recall = await provenCachedOutput(
      chapter,
      chunkIndex,
      "entities_recall",
      recallPacketForChunk(reconstruction, chunkIndex),
    );
    for (const phaseProof of [primary, recall]) {
      console.log(
        `${phaseProof.phase}: input_hash ${phaseProof.inputHashMatch ? "MATCH" : `MISMATCH (db ${phaseProof.workItemInputHash?.slice(0, 12) ?? "absent"} vs ${phaseProof.inputHash.slice(0, 12)})`} | cache ${phaseProof.cacheHit ? `HIT ${phaseProof.cacheKey.slice(0, 12)}` : "MISS"}`,
      );
      if (!phaseProof.proven) allProven = false;
    }
    if (!primary.proven || !recall.proven) {
      report.push({ chapter, chunkIndex, proven: false });
      continue;
    }
    const inputs = {
      chunkIndex,
      primaryOutput: primary.output,
      recallOutput: recall.output,
      typedForChunk: reconstruction.typedEntityCandidates.filter(
        (candidate) =>
          chunk.target.some((block) => block.id === candidate.blockId),
      ),
      targetBlocks: chunk.target,
    };

    const liveSet = resolverBoundSet(liveFns, inputs, undefined);
    const offSet = resolverBoundSet(wtFns, inputs, flagsOff);
    const onSet = resolverBoundSet(wtFns, inputs, flagsOn);
    const firstOccSet = resolverBoundSet(wtFns, inputs, firstOccurrenceOnly);
    const keepValidSet = resolverBoundSet(wtFns, inputs, keepValidOnly);

    // Pin A: flags "0" is byte-identical to the live production code.
    const liveBytes = JSON.stringify(entitySummaries(liveSet));
    const offBytes = JSON.stringify(entitySummaries(offSet));
    const codePin = liveBytes === offBytes;
    if (!codePin) pinFailures += 1;
    console.log(
      `pin A (flags "0" === live production code, byte-identical resolver-bound entities): ${codePin ? "MATCH" : "MISMATCH"}`,
    );

    // Pin B: flags "0" candidateIds equal the recorded production
    // resolver-bound set (entity_resolution_decisions).
    const decisionRows = await productionResolverRows(chapter, chunkIndex);
    const decisionIds = new Set(
      decisionRows.map((row) => row.referent_candidate_id),
    );
    const offIds = new Set(
      offSet.entities.map((entity) => entity.candidateId),
    );
    const missingFromReplay = [...decisionIds].filter(
      (id) => !offIds.has(id),
    );
    const extraInReplay = [...offIds].filter((id) => !decisionIds.has(id));
    const dbPin =
      missingFromReplay.length === 0 && extraInReplay.length === 0;
    if (!dbPin) pinFailures += 1;
    console.log(
      `pin B (flags "0" candidateIds === production entity_resolution_decisions ${decisionIds.size} rows): ${dbPin ? "MATCH" : `MISMATCH missingFromReplay=${JSON.stringify(missingFromReplay)} extraInReplay=${JSON.stringify(extraInReplay)}`}`,
    );

    // Deltas ON vs "0" with mechanism attribution.
    const onIds = new Set(onSet.entities.map((entity) => entity.candidateId));
    const firstOccIds = new Set(
      firstOccSet.entities.map((entity) => entity.candidateId),
    );
    const keepValidIds = new Set(
      keepValidSet.entities.map((entity) => entity.candidateId),
    );
    const mechanism = (candidateId) => {
      const byFirst = firstOccIds.has(candidateId) !== offIds.has(candidateId);
      const byKeep = keepValidIds.has(candidateId) !== offIds.has(candidateId);
      if (byFirst && byKeep) return "both flags independently";
      if (byFirst) return "EXTRACT_EVIDENCE_FIRST_OCCURRENCE";
      if (byKeep) return "EXTRACT_REF_COLLISION_KEEP_VALID";
      return "flag interaction (combination only)";
    };
    const rescued = onSet.entities
      .filter((entity) => !offIds.has(entity.candidateId))
      .map((entity) => ({
        direction: "RESCUED (dropped in production, survives with flags ON)",
        candidateId: entity.candidateId,
        ref: entity.ref,
        preferredName: entity.preferredName,
        kind: entity.kind,
        blockId: entity.blockId,
        evidenceQuote: entity.evidenceQuote,
        span: spanOf(blocksById, entity),
        mechanism: mechanism(entity.candidateId),
      }));
    const droppedRegressions = offSet.entities
      .filter((entity) => !onIds.has(entity.candidateId))
      .map((entity) => ({
        direction:
          "BLOCKER (kept in production, dropped with flags ON)",
        candidateId: entity.candidateId,
        ref: entity.ref,
        preferredName: entity.preferredName,
        kind: entity.kind,
        blockId: entity.blockId,
        evidenceQuote: entity.evidenceQuote,
        mechanism: mechanism(entity.candidateId),
      }));
    if (droppedRegressions.length > 0) anyBlocker = true;
    console.log(
      `survival deltas ON vs "0": ${rescued.length} rescued, ${droppedRegressions.length} dropped-regressions | entities ${offSet.entities.length} -> ${onSet.entities.length}`,
    );
    for (const delta of [...rescued, ...droppedRegressions]) {
      console.log(
        `  ${delta.direction}: ${delta.candidateId} "${delta.preferredName}" (${delta.kind}) at ${delta.blockId} via ${delta.mechanism}; quote ${JSON.stringify(delta.evidenceQuote).slice(0, 100)}`,
      );
    }

    // Melissa assertions.
    const melissaOn = onSet.entities.filter(isMelissa).map((entity) => ({
      candidateId: entity.candidateId,
      ref: entity.ref,
      preferredName: entity.preferredName,
      kind: entity.kind,
      nameKind: entity.nameKind ?? null,
      blockId: entity.blockId,
      evidenceQuote: entity.evidenceQuote,
      span: spanOf(blocksById, entity),
    }));
    const melissaOff = offSet.entities.filter(isMelissa);
    const melissaInDecisions = decisionRows.filter((row) =>
      /melissa/i.test(row.proposed_name),
    );
    const offMatchesProduction =
      melissaOff.length > 0 === melissaInDecisions.length > 0;
    console.log(
      `melissa: flags ON -> ${melissaOn.length ? melissaOn.map((entity) => `${entity.candidateId} ${entity.ref} ${entity.blockId}[${entity.span?.startCodePoint}..${entity.span?.endCodePoint}]`).join("; ") : "ABSENT"} | flags "0" -> ${melissaOff.length ? "present" : "absent"} (${offMatchesProduction ? "matches production" : "PRODUCTION MISMATCH"}) | production decisions -> ${melissaInDecisions.length ? "present" : "absent"}`,
    );

    report.push({
      chapter,
      chunkIndex,
      proven: true,
      fidelity: {
        primary: {
          inputHash: primary.inputHash,
          cacheKey: primary.cacheKey,
        },
        recall: { inputHash: recall.inputHash, cacheKey: recall.cacheKey },
      },
      pins: { codePin, dbPin, decisionCount: decisionIds.size },
      counts: {
        productionSurvivors: offSet.entities.length,
        flagsOnSurvivors: onSet.entities.length,
      },
      rescued,
      droppedRegressions,
      melissaOn,
      melissaOffPresent: melissaOff.length > 0,
      melissaInProductionDecisions: melissaInDecisions.length > 0,
      melissaOffMatchesProduction: offMatchesProduction,
    });
  }

  writeFileSync(
    CASES_PATH,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        model: MODEL,
        compilerFingerprint: await getExtractionProposalPipelineFingerprint(),
        windows: report,
      },
      null,
      2,
    )}\n`,
  );

  const ch3w0 = report.find((row) => row.chapter === 3 && row.chunkIndex === 0);
  const ch3w1 = report.find((row) => row.chapter === 3 && row.chunkIndex === 1);
  const melissaSurvivesBoth =
    (ch3w0?.melissaOn.length ?? 0) > 0 && (ch3w1?.melissaOn.length ?? 0) > 0;
  const melissaPinnedDropped =
    report
      .filter((row) => row.chapter === 3)
      .every(
        (row) => !row.melissaOffPresent && !row.melissaInProductionDecisions,
      ) && report.every((row) => row.melissaOffMatchesProduction !== false);
  console.log(`\n---- verdict ----`);
  console.log(`byte fidelity: ${allProven ? "ALL PROVEN" : "INCOMPLETE"}`);
  console.log(
    `pins: ${pinFailures === 0 ? "ALL MATCH" : `${pinFailures} FAILURES`}`,
  );
  console.log(
    `melissa survives (ON) in ch3 w0+w1: ${melissaSurvivesBoth ? "YES" : "NO"}`,
  );
  console.log(
    `melissa dropped at flags "0" exactly as production: ${melissaPinnedDropped ? "YES" : "NO"}`,
  );
  console.log(`blockers (kept-in-production dropped by flags): ${anyBlocker ? "PRESENT" : "none"}`);
  console.log(`cases written: ${CASES_PATH}`);
  await connection.end();
  process.exitCode =
    allProven &&
    pinFailures === 0 &&
    melissaSurvivesBoth &&
    melissaPinnedDropped &&
    !anyBlocker
      ? 0
      : 1;
}

await main();
