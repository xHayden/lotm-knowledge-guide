// Faithful extract:entities_recall replay for the ch3 Melissa
// referent_proposed-without-candidate failure (v3 quality). Sibling of
// .replay-subject-binding.mjs, sharing its byte-proof methodology.
//
// Failure under audit: the deterministic referent-gap lane flagged "Melissa"
// 17 times across ch3 windows 0 and 1 (plus "With Melissa" in b25). The
// production entities_recall responses adjudicated EVERY one of those gaps
// referent_proposed ("Melissa is a named person.") yet emitted NO Melissa
// entity candidate in the same responses — withExactGapResolutionIds
// verifies only gapId completeness, never proposal/candidate correspondence
// — so no ch3 Melissa referent ever reached the resolver (41/41 decisions,
// none proposing her) and the observations phase had no handle to bind her
// facts to (the misbinding class frozen in .replay-subject-binding-cases).
//
// This file reconstructs the EXACT production extract:entities_recall
// request packets for ch3 windows 0+1 (bad) and ch2/ch3 control windows from
// source blocks alone, through the PRODUCTION code paths
// (inventoryDeterministicMentions + inventoryTypedDesignationCandidates ->
// selectReferentCoverageGaps -> chunkBlocks -> production packet key order).
// Fidelity is PROVEN, not assumed, per packet:
//   1. sha256(JSON.stringify(requestPacket)) must EQUAL
//      knowledge.extraction_work_items.input_hash for (chapter,
//      protocol='entity_recall', window_index).
//   2. The recomputed production ingest-cache key must HIT a cache file
//      written by the live run; its content is the recorded production
//      output (no model call needed to document the failure).
//   3. The reconstructed referentGaps worklist must equal the audit
//      payload's recorded referentGaps rows.
//
// Arms (run mode; model calls go through the LIVE repo's structuredChat —
// the literal production request path including the repair ladder):
//   baseline  — production options (no response validation): reproduce the
//               proposal-without-candidate acceptance on ch3 windows 0+1.
//   verified  — worktree entityRecallProposalValidation attached
//               (EXTRACT_RECALL_PROPOSAL_VERIFIED default-on arm): a
//               correspondence failure must route through the production
//               repair ladder (structuredChat maxRepairs=2, then
//               whole-operation retries at seed 43/44) and CONVERGE: final
//               accepted output has a real Melissa candidate
//               (normalized-name or quote-containment match) or adjudicates
//               her gaps no_durable_referent.
//   control   — verified arm on a no-failure control window (production
//               output already passes the correspondence check) to prove no
//               spurious validation failures. Default ch2:1; override with
//               --chunk C:W.
//
// Usage:
//   bun .replay-recall-proposal.mjs snapshot
//   bun .replay-recall-proposal.mjs run baseline [--runs 3]
//   bun .replay-recall-proposal.mjs run verified [--runs 3]
//   bun .replay-recall-proposal.mjs run control [--runs 3] [--chunk 2:1]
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
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/extract.ts";
import {
  inventoryDeterministicMentions,
  selectReferentCoverageGaps,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/coverage.ts";
import { inventoryTypedDesignationCandidates } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/designations.ts";
import {
  wireEntityRecallOutputSchema,
  tolerantEntityRecallParseSchema,
  entityKindValues,
  detailKindValues,
  epistemicValues,
  importanceValues,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/contracts.ts";
import { sha256Json } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/lib/hash.ts";
import {
  structuredChat,
  structuredOutputProtocolVersion,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/llm/src/index.ts";
import { spoilerNeutralSeriesPrimer } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/prompts/series-primer.ts";
import {
  extractionDemonstrationGuide,
  extractionPhaseDemonstrations,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/prompts/demonstrations.ts";

const REPO = "/Users/haydencarpenter/Books/LOTM/knowledge-tracker";
const WORKTREE = "/Users/haydencarpenter/Books/LOTM/kt-provisional-title";
const CACHE_DIR = `${REPO}/.data/ingest-cache`;
const CASES_PATH = `${REPO}/.data/replay-fixtures/.replay-recall-proposal-cases.json`;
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
// extract.ts entities_recall outputContract (verbatim from the runPhase call)
const recallOutputContract = {
  gapResolutions:
    "Exactly one { gapId, disposition: referent_proposed | no_durable_referent, rationale } for every supplied referent gap.",
  entities: extractionContract.entities,
  aliases: extractionContract.aliases,
};
// extract.ts sourceLocalAliasTargetsAreSupplied + withExactSourceLocalAliasTargets
// (module-private; copied verbatim — superRefine adds no JSON-schema bytes
// but the wrapper is applied in production order regardless)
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

// extractChapter's referent-gap derivation, verbatim data flow
// (EXTRACT_HEADING_CONTEXT_ONLY default-on: headings are context-only).
function reconstructChapterGaps(blocks) {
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
  return selectReferentCoverageGaps({
    blocks: targetableBlocks,
    scaffold: coverageScaffold,
  });
}

async function reconstructChapter(chapter) {
  const blocks = await chapterBlocks(chapter);
  const referentCoverageGaps = reconstructChapterGaps(blocks);
  const chunks = chunkBlocks(blocks, true);
  return { chapter, blocks, chunks, referentCoverageGaps };
}

// Production insertion order: basePacket spread (priorReferences keeps its
// base position with the additionalContext [] value via spread
// update-in-place), then task/outputContract/currentChapterRegistry, then
// referentGaps appended by the additionalContext spread.
function packetForChunk(reconstruction, chunkIndex, task) {
  const chunk = reconstruction.chunks[chunkIndex];
  if (!chunk) throw new Error(`chunk ${chunkIndex} missing`);
  const chunkReferentGaps = reconstruction.referentCoverageGaps.filter(
    (gap) => chunk.target.some((block) => block.id === gap.blockId),
  );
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
    task,
    outputContract: recallOutputContract,
    currentChapterRegistry: [],
    referentGaps: chunkReferentGaps,
  };
}

function schemasFor(packet) {
  const gapIds = packet.referentGaps.map((gap) => gap.gapId);
  const wire = withExactSourceLocalAliasTargets(
    withExactGapResolutionIds(wireEntityRecallOutputSchema, gapIds),
  );
  return { wire, tolerant: tolerantEntityRecallParseSchema };
}

const systemPrompt =
  `${extractionProtocol}\n\n${spoilerNeutralSeriesPrimer}\n\n` +
  extractionDemonstrationGuide;
const recallDemonstration = extractionPhaseDemonstrations.entities_recall;

// cachedPhaseExtraction key, verbatim structure (cache.ts sha256Json naming)
async function productionCacheKey(packet) {
  const { wire, tolerant } = schemasFor(packet);
  return sha256Json({
    phase: "entities_recall",
    compilerFingerprint: await getExtractionProposalPipelineFingerprint(),
    structuredOutputProtocolVersion,
    model: MODEL,
    promptContext: { systemPrompt, demonstration: recallDemonstration },
    responseSchema: z.toJSONSchema(tolerant, { unrepresentable: "any" }),
    formatSchema: z.toJSONSchema(wire),
    generation: extractionGenerationContract,
    requestPacket: packet,
  });
}

async function persistedWorkItem(chapter, windowIndex) {
  const rows = await connection`
    select input_hash, candidate_count, accepted_count, audit_payload
    from knowledge.extraction_work_items
    where chapter = ${chapter} and protocol = 'entity_recall'
      and window_index = ${windowIndex}
    order by created_at desc limit 1`;
  return rows[0] ?? null;
}

const MELISSA_GAP_PATTERN = /melissa/; // on normalizedText

function melissaGapsOf(packet) {
  return packet.referentGaps.filter((gap) =>
    MELISSA_GAP_PATTERN.test(gap.normalizedText),
  );
}

// ---------------- worktree validation import ----------------
async function worktreeValidation() {
  const worktreeExtract = await import(
    `${WORKTREE}/packages/ingest/src/pipeline/extract.ts`
  );
  return {
    entityRecallProposalValidation:
      worktreeExtract.entityRecallProposalValidation,
    referentProposalCorrespondenceFailures:
      worktreeExtract.referentProposalCorrespondenceFailures,
    RecallProposalCorrespondenceError:
      worktreeExtract.RecallProposalCorrespondenceError,
  };
}

// Deterministic gap-outcome classification against a recall output (uses the
// worktree's own correspondence predicate so "accounted" here is exactly the
// shipped check's judgment).
function classifyGapOutcomes(worktree, output, gaps) {
  const resolutionByGap = new Map(
    (output.gapResolutions ?? []).map((resolution) => [
      resolution.gapId,
      resolution,
    ]),
  );
  return gaps.map((gap) => {
    const resolution = resolutionByGap.get(gap.gapId);
    const failures = worktree.referentProposalCorrespondenceFailures(
      { ...output, gapResolutions: resolution ? [resolution] : [] },
      [gap],
    );
    const outcome = !resolution
      ? "MISSING_RESOLUTION"
      : resolution.disposition === "no_durable_referent"
        ? "no_durable_referent"
        : failures.length === 0
          ? "candidate_accounted"
          : "hallucinated_proposal";
    return { gapId: gap.gapId, exactText: gap.exactText, outcome };
  });
}

// ---------------- snapshot ----------------
async function snapshot() {
  const worktree = await worktreeValidation();
  const packets = [];
  let allProven = true;
  for (const chapter of [2, 3]) {
    const reconstruction = await reconstructChapter(chapter);
    console.log(
      `\n===== chapter ${chapter}: ${reconstruction.chunks.length} chunks, ${reconstruction.referentCoverageGaps.length} referent gaps =====`,
    );
    for (const [chunkIndex] of reconstruction.chunks.entries()) {
      const packet = packetForChunk(
        reconstruction,
        chunkIndex,
        extractionPhaseTasks.entities_recall,
      );
      const inputHash = sha256(JSON.stringify(packet));
      const workItem = await persistedWorkItem(chapter, chunkIndex);
      const inputHashMatch = workItem?.input_hash === inputHash;
      const auditGaps = workItem?.audit_payload?.referentGaps ?? null;
      const gapsMatchAudit =
        Array.isArray(auditGaps) &&
        auditGaps.length === packet.referentGaps.length &&
        auditGaps.every(
          (gap, index) =>
            gap.gapId === packet.referentGaps[index].gapId &&
            gap.exactText === packet.referentGaps[index].exactText,
        );
      const cacheKey = await productionCacheKey(packet);
      const cacheFile = `${CACHE_DIR}/${cacheKey}.json`;
      const cacheHit = existsSync(cacheFile);
      const proven = inputHashMatch && cacheHit && gapsMatchAudit;
      if (!proven) allProven = false;
      console.log(
        `chunk ${chunkIndex}: gaps ${packet.referentGaps.length} (${gapsMatchAudit ? "MATCH audit rows" : "AUDIT MISMATCH"}) | work-item input_hash ${inputHashMatch ? "MATCH" : `MISMATCH (db ${workItem?.input_hash?.slice(0, 12) ?? "absent"} vs ${inputHash.slice(0, 12)})`} | cache ${cacheHit ? `HIT ${cacheKey.slice(0, 12)}` : "MISS"}`,
      );
      let cachedSummary = null;
      if (cacheHit) {
        const output = JSON.parse(readFileSync(cacheFile, "utf8"));
        const dispositions = { referent_proposed: 0, no_durable_referent: 0 };
        for (const resolution of output.gapResolutions ?? []) {
          dispositions[resolution.disposition] =
            (dispositions[resolution.disposition] ?? 0) + 1;
        }
        const correspondenceFailures =
          worktree.referentProposalCorrespondenceFailures(
            output,
            packet.referentGaps,
          );
        const melissaGaps = melissaGapsOf(packet);
        const melissaOutcomes = classifyGapOutcomes(
          worktree,
          output,
          melissaGaps,
        );
        cachedSummary = {
          entities: output.entities?.length ?? 0,
          aliases: output.aliases?.length ?? 0,
          entityNames: (output.entities ?? []).map(
            (entity) => entity.preferredName,
          ),
          gapResolutions: dispositions,
          correspondenceFailureCount: correspondenceFailures.length,
          correspondenceFailures,
          melissaGapCount: melissaGaps.length,
          melissaOutcomes,
        };
        console.log(
          `  production output: ${cachedSummary.entities} entities [${cachedSummary.entityNames.join(", ")}], ${cachedSummary.aliases} aliases, resolutions ${JSON.stringify(dispositions)}`,
        );
        console.log(
          `  correspondence failures (worktree check on production output): ${correspondenceFailures.length}`,
        );
        if (melissaGaps.length > 0) {
          for (const outcome of melissaOutcomes) {
            console.log(
              `    melissa gap ${outcome.gapId} ("${outcome.exactText}"): ${outcome.outcome}`,
            );
          }
        }
      }
      packets.push({
        chapter,
        chunkIndex,
        gapCount: packet.referentGaps.length,
        melissaGapIds: melissaGapsOf(packet).map((gap) => gap.gapId),
        inputHash,
        workItemInputHash: workItem?.input_hash ?? null,
        inputHashMatch,
        gapsMatchAudit,
        cacheKey,
        cacheHit,
        cachedSummary,
        byteFidelityProven: proven,
      });
    }
  }
  const cases = {
    generatedAt: new Date().toISOString(),
    phase: "entities_recall",
    model: MODEL,
    runLog: "logs/rebuild-v3-20260811-kindport.log",
    compilerFingerprint: await getExtractionProposalPipelineFingerprint(),
    cacheDirectory: CACHE_DIR,
    packets,
  };
  writeFileSync(CASES_PATH, `${JSON.stringify(cases, null, 2)}\n`);
  console.log(`\n---- byte-fidelity report ----`);
  console.log(
    `packets: ${packets.length}; input_hash matches: ${packets.filter((packet) => packet.inputHashMatch).length}; cache hits: ${packets.filter((packet) => packet.cacheHit).length}; audit-gap matches: ${packets.filter((packet) => packet.gapsMatchAudit).length}`,
  );
  console.log(`cases written: ${CASES_PATH}`);
  console.log(allProven ? "ALL PACKETS PROVEN" : "FIDELITY INCOMPLETE");
  await connection.end();
  process.exitCode = allProven ? 0 : 1;
}

// ---------------- run (arms) ----------------
const OLLAMA_CONFIG = {
  OLLAMA_BASE_URL: "http://127.0.0.1:11434",
  OLLAMA_EXTRACTION_MODEL: MODEL,
};

async function run() {
  const rest = process.argv.slice(3);
  const armName = rest.find((argument) => !argument.startsWith("--"));
  const runsFlag = rest.indexOf("--runs");
  const runs = runsFlag >= 0 ? Number(rest[runsFlag + 1]) : 3;
  const chunkFlag = rest.indexOf("--chunk");
  const controlChunk =
    chunkFlag >= 0 ? rest[chunkFlag + 1] : "2:1";
  const validArms = ["baseline", "verified", "control"];
  if (!validArms.includes(armName)) {
    throw new Error(`usage: run <${validArms.join("|")}> [--runs N] [--chunk C:W]`);
  }
  const cases = JSON.parse(readFileSync(CASES_PATH, "utf8"));
  const worktree = await worktreeValidation();

  const targets =
    armName === "control" || chunkFlag >= 0
      ? [controlChunk.split(":").map(Number)]
      : [
          [3, 0],
          [3, 1],
        ];
  const reconstructions = new Map();
  for (const [chapter] of targets) {
    if (!reconstructions.has(chapter)) {
      reconstructions.set(chapter, await reconstructChapter(chapter));
    }
  }

  // Drift guard: reconstruction must reproduce the frozen production
  // inputHash for every replayed chunk.
  const packetsByKey = new Map();
  for (const [chapter, chunkIndex] of targets) {
    const packet = packetForChunk(
      reconstructions.get(chapter),
      chunkIndex,
      extractionPhaseTasks.entities_recall,
    );
    const frozen = cases.packets.find(
      (candidate) =>
        candidate.chapter === chapter && candidate.chunkIndex === chunkIndex,
    );
    const inputHash = sha256(JSON.stringify(packet));
    if (inputHash !== frozen?.inputHash || !frozen.byteFidelityProven) {
      throw new Error(
        `DRIFT: ${chapter}:${chunkIndex} inputHash ${inputHash.slice(0, 12)} vs frozen ${frozen?.inputHash?.slice(0, 12)} (proven=${frozen?.byteFidelityProven}) — re-run snapshot`,
      );
    }
    packetsByKey.set(`${chapter}:${chunkIndex}`, packet);
  }
  console.log(
    `drift guard OK: ${targets.map(([chapter, chunkIndex]) => `${chapter}:${chunkIndex}`).join(", ")} reproduce frozen production inputHash`,
  );
  if (armName === "control") {
    const frozen = cases.packets.find(
      (candidate) =>
        candidate.chapter === targets[0][0] &&
        candidate.chunkIndex === targets[0][1],
    );
    if ((frozen?.cachedSummary?.correspondenceFailureCount ?? -1) !== 0) {
      throw new Error(
        `control chunk ${controlChunk} is not a clean control: production output has ${frozen?.cachedSummary?.correspondenceFailureCount} correspondence failures`,
      );
    }
  }

  const perRunVerdicts = [];
  for (let attempt = 1; attempt <= runs; attempt += 1) {
    console.log(`\n=== ${armName} run ${attempt}/${runs} ===`);
    const failures = [];
    let baselineAcceptedInvalid = 0;
    for (const [chapter, chunkIndex] of targets) {
      const packet = packetsByKey.get(`${chapter}:${chunkIndex}`);
      const { wire, tolerant } = schemasFor(packet);
      const melissaGaps = melissaGapsOf(packet);
      // Production options, byte-identical message array; the verified arm
      // attaches the WORKTREE validateOutput/repairFeedback pair (logging
      // wrapper around the real validateOutput changes no behavior).
      const validationEvents = [];
      let packetValidation;
      if (armName !== "baseline") {
        const validation = worktree.entityRecallProposalValidation(packet, {});
        packetValidation = {
          validateOutput: (output) => {
            try {
              validation.validateOutput(output);
            } catch (error) {
              validationEvents.push(
                error instanceof worktree.RecallProposalCorrespondenceError
                  ? error.failures
                  : [String(error)],
              );
              throw error;
            }
          },
          repairFeedback: validation.repairFeedback,
        };
      }
      const messages = [
        { role: "system", content: systemPrompt },
        { role: "user", content: JSON.stringify(recallDemonstration.user) },
        {
          role: "assistant",
          content: JSON.stringify(recallDemonstration.assistant),
        },
        { role: "user", content: JSON.stringify(packet) },
      ];
      const started = Date.now();
      let output = null;
      let terminalError = null;
      try {
        output = await structuredChat(OLLAMA_CONFIG, tolerant, messages, {
          operation: "extract:entities_recall",
          think: extractionGenerationContract.think,
          numPredict: extractionGenerationContract.structuredOutputBudgets[0],
          maxRepairs: extractionGenerationContract.structuredRepairAttempts,
          formatSchema: wire,
          ...(packetValidation ?? {}),
        });
      } catch (error) {
        terminalError = error instanceof Error ? error.message : String(error);
      }
      const seconds = ((Date.now() - started) / 1000).toFixed(0);
      if (terminalError !== null) {
        console.log(
          `chunk ${chapter}:${chunkIndex}: TERMINAL ${terminalError} after ${validationEvents.length} validation failures, ${seconds}s`,
        );
        const lastEvent = validationEvents.at(-1);
        for (const failure of lastEvent ?? []) {
          console.log(`  final unrepaired: ${failure.slice(0, 160)}`);
        }
        failures.push(`${chapter}:${chunkIndex}:TERMINAL:${terminalError}`);
        continue;
      }
      const residualFailures =
        worktree.referentProposalCorrespondenceFailures(
          output,
          packet.referentGaps,
        );
      const dispositionCounts = { referent_proposed: 0, no_durable_referent: 0 };
      for (const resolution of output.gapResolutions ?? []) {
        dispositionCounts[resolution.disposition] =
          (dispositionCounts[resolution.disposition] ?? 0) + 1;
      }
      console.log(
        `chunk ${chapter}:${chunkIndex}: ${output.entities?.length ?? 0} entities [${(output.entities ?? []).map((entity) => entity.preferredName).join(", ")}], resolutions ${JSON.stringify(dispositionCounts)}, validation failures en route ${validationEvents.length}, residual correspondence failures ${residualFailures.length}, ${seconds}s`,
      );
      const melissaOutcomes = classifyGapOutcomes(
        worktree,
        output,
        melissaGaps,
      );
      for (const outcome of melissaOutcomes) {
        console.log(
          `  melissa gap ${outcome.gapId} ("${outcome.exactText}"): ${outcome.outcome}`,
        );
      }
      if (armName === "baseline") {
        // Reproduction: the production failure class is a referent_proposed
        // adjudication with no accounting candidate, silently ACCEPTED (no
        // validation). In the recorded production outputs ch3:0 carried the
        // "With Melissa"/"Benson and Klein" instances and ch3:1 carried
        // "When Zhou Mingrui"/"Regarding the Loen Kingdom" — the class, not
        // one specific gap, is what baseline must reproduce as accepted.
        console.log(
          `  baseline reproduction: ${residualFailures.length} proposal-without-candidate resolutions ACCEPTED without repair`,
        );
        for (const failure of residualFailures) {
          console.log(`    accepted-invalid: ${failure.slice(0, 120)}`);
        }
        baselineAcceptedInvalid += residualFailures.length;
      } else {
        // Verified/control: acceptance implies zero correspondence failures;
        // grade convergence and (for ch3) the melissa outcome class.
        if (residualFailures.length > 0) {
          failures.push(
            `${chapter}:${chunkIndex}:RESIDUAL_CORRESPONDENCE(${residualFailures.length})`,
          );
        }
        const unresolved = melissaOutcomes.filter(
          (outcome) =>
            outcome.outcome === "hallucinated_proposal" ||
            outcome.outcome === "MISSING_RESOLUTION",
        );
        if (unresolved.length > 0) {
          failures.push(
            `${chapter}:${chunkIndex}:MELISSA_UNRESOLVED(${unresolved.map((outcome) => outcome.gapId).join(",")})`,
          );
        }
        if (armName === "control" && validationEvents.length > 0) {
          failures.push(
            `${chapter}:${chunkIndex}:SPURIOUS_VALIDATION(${validationEvents.length})`,
          );
        }
        if (armName === "verified") {
          console.log(
            `  verified outcome: ${validationEvents.length === 0 ? "first response passed validation" : `${validationEvents.length} validation failure(s) repaired through the ladder`}`,
          );
        }
      }
    }
    if (armName === "baseline" && baselineAcceptedInvalid === 0) {
      failures.push(
        "NOT_REPRODUCED(0 accepted proposal-without-candidate resolutions across replayed chunks)",
      );
    }
    const verdict =
      failures.length === 0
        ? armName === "baseline"
          ? `REPRODUCED(${baselineAcceptedInvalid} accepted-invalid)`
          : "PASS"
        : `FAIL(${failures.join("; ")})`;
    console.log(`run ${attempt} verdict: ${verdict}`);
    perRunVerdicts.push(verdict);
  }
  const unanimous = perRunVerdicts.every(
    (verdict) => verdict === "PASS" || verdict.startsWith("REPRODUCED"),
  );
  console.log(
    `\nSUMMARY ${armName}: ${perRunVerdicts.join(" / ")}  [${unanimous ? "CONVERGED" : "NOT CONVERGED"}]`,
  );
  await connection.end();
  process.exitCode = unanimous ? 0 : 1;
}

const mode = process.argv[2] ?? "snapshot";
if (mode === "snapshot") {
  await snapshot();
} else if (mode === "run") {
  await run();
} else {
  throw new Error(`unknown mode ${mode}`);
}
