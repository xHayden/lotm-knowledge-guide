// Deterministic byte-replay of the two proven ch3 Melissa drops through the
// WORKTREE's post-processing (no model involved — the entire path under test
// is deterministic, so a single run per arm is exact, not sampled).
//
// Production bytes, anchored:
//   - window 0 primary  (entity_inventory): cache 80a43428…, sha256(JSON) ==
//     knowledge.extraction_work_items.output_hash bc5ea377… (ch3 w0)
//   - window 1 primary  (entity_inventory): cache 786a8222…, sha256(JSON) ==
//     output_hash 413ee25d… (ch3 w1)
//   - window 0/1 recall (entity_recall): cache ca548690… / 094cc58a…, the
//     same files .replay-recall-proposal.mjs byte-proved against
//     input_hash + cache key (frozen in .replay-recall-proposal-cases.json)
//   - target blocks: knowledge.extraction_work_items.target_block_ids joined
//     to source.source_blocks exact_text (canonical_chapter 3)
//
// Arms (flags exercised through the worktree's public seams):
//   drop-arm  { EXTRACT_EVIDENCE_FIRST_OCCURRENCE:"0",
//               EXTRACT_REF_COLLISION_KEEP_VALID:"0" }
//     must REPRODUCE production: no Melissa entity survives either window
//     (w0: b10 contains "Melissa" twice -> hasUniqueExactEvidence rejects the
//      merged candidate; w1: invalid context-only b25 primary shares
//      new:melissa with the valid b31 recall candidate -> refCounts===1 drops
//      both).
//   fix-arm   defaults (both ON)
//     must KEEP exactly one Melissa entity per window: w0 under a
//     first-occurrence-unique quote in b10, w1 the valid b31 recall
//     candidate.
//
// Run: node .replay-melissa-deterministic-drops.mjs
// (reads the production cache + read-only DB; writes nothing)

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const worktree = "/Users/haydencarpenter/Books/LOTM/kt-provisional-title";
const cacheDir =
  "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/.data/ingest-cache";

const {
  deterministicEntityFilterOptions,
  filterIndependentEntityDiscoveries,
  namespaceSplitCandidates,
  normalizeEntityAliasWireOutput,
  promoteInventoryDesignationsToReferents,
} = await import(
  `${worktree}/packages/ingest/src/pipeline/extract.ts`
);
const { tolerantEntityAliasOutputSchema } = await import(
  `${worktree}/packages/ingest/src/pipeline/contracts.ts`
);

const sha256Json = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

const psql = (sql) =>
  execFileSync(
    "psql",
    ["-h", "127.0.0.1", "-p", "55322", "-U", "postgres", "-d", "postgres", "-Atc", sql],
    { env: { ...process.env, PGPASSWORD: "postgres" }, encoding: "utf8" },
  ).trim();

const windows = [
  {
    window: 0,
    primaryCache: "80a4342849b9b8de25b132aa320d03aaf3f84bce4d1ea7cd10e887a3306d018d",
    primaryOutputHash:
      "bc5ea377112bd39532dd43212ea6c345130ee5c6d3ccb4f47f44c840ad616a52",
    recallCache: "ca5486907e287699f05ed8303e1cf8f0f838d92b43c92290988df3c2464addb6",
    melissaBlock: "b10",
  },
  {
    window: 1,
    primaryCache: "786a822233bc8b2b17176d8da3677d2b06a3199102daae7c884c4f4745960584",
    primaryOutputHash:
      "413ee25de73cfa881ffde27f1ae2c06413617d3d42a7ad194c3df716cb2ce430",
    recallCache: "094cc58ac8588162f515c99af10eaf534639ddb636ff7d8387d594881f53532c",
    melissaBlock: "b31",
  },
];

const historian = { mayReference: () => false };
let failures = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures += 1;
  console.log(
    `${ok ? "PASS" : "FAIL"} ${label} -> ${JSON.stringify(actual)}${ok ? "" : ` (expected ${JSON.stringify(expected)})`}`,
  );
};

for (const spec of windows) {
  const primary = JSON.parse(
    readFileSync(`${cacheDir}/${spec.primaryCache}.json`, "utf8"),
  );
  check(
    `w${spec.window} primary byte anchor (sha256 == work-item output_hash)`,
    sha256Json(primary),
    spec.primaryOutputHash,
  );
  const recall = JSON.parse(
    readFileSync(`${cacheDir}/${spec.recallCache}.json`, "utf8"),
  );

  const targetIds = psql(
    `select array_to_string(target_block_ids, ',')
     from knowledge.extraction_work_items
     where chapter = 3 and window_index = ${spec.window}
       and protocol = 'entity_inventory'`,
  ).split(",");
  const blocks = psql(
    `select sb.block_id || E'\\t' || sb.block_order || E'\\t' || sb.kind || E'\\t' ||
            sb.start_code_point || E'\\t' || sb.end_code_point || E'\\t' ||
            translate(encode(convert_to(sb.exact_text, 'UTF8'), 'base64'), E'\\n', '')
     from source.source_blocks sb
     join source.documents d on d.id = sb.document_id
     where d.canonical_chapter = 3 and sb.block_id = any(string_to_array('${targetIds.join(",")}', ','))
     order by sb.block_order`,
  )
    .split("\n")
    .map((line) => {
      const [id, order, kind, start, end, text64] = line.split("\t");
      return {
        id,
        order: Number(order),
        kind,
        text: Buffer.from(text64.replace(/\s/g, ""), "base64").toString("utf8"),
        startCodePoint: Number(start),
        endCodePoint: Number(end),
      };
    });
  check(`w${spec.window} target blocks loaded`, blocks.length, targetIds.length);

  // Production combine: primary + recall namespaced, wire-normalized,
  // inventory designations promoted (the "typed" third lane held only
  // registry-matched designations — Melissa had no registry entry, which is
  // this bug — and is empty for the scoped Melissa assertion).
  const combined = tolerantEntityAliasOutputSchema.parse(
    Object.fromEntries(
      ["entities", "aliases"].map((key) => [
        key,
        [
          ...namespaceSplitCandidates(primary, "primary")[key],
          ...namespaceSplitCandidates(recall, "recall")[key],
        ],
      ]),
    ),
  );
  const reviewable = promoteInventoryDesignationsToReferents(
    normalizeEntityAliasWireOutput(combined).output,
  );

  for (const arm of [
    {
      name: "drop-arm (both flags \"0\" — production behavior)",
      options: deterministicEntityFilterOptions({
        EXTRACT_EVIDENCE_FIRST_OCCURRENCE: "0",
        EXTRACT_REF_COLLISION_KEEP_VALID: "0",
      }),
      expectMelissa: 0,
    },
    {
      name: "fix-arm (defaults, both flags ON)",
      options: deterministicEntityFilterOptions({}),
      expectMelissa: 1,
    },
  ]) {
    const filtered = filterIndependentEntityDiscoveries(
      reviewable,
      blocks,
      historian,
      new Set(),
      arm.options,
    );
    const melissa = filtered.output.entities.filter(
      (entity) => entity.preferredName === "Melissa",
    );
    check(
      `w${spec.window} ${arm.name}: surviving Melissa entities`,
      melissa.length,
      arm.expectMelissa,
    );
    if (arm.expectMelissa === 1 && melissa.length === 1) {
      const entity = melissa[0];
      check(
        `w${spec.window} fix-arm: Melissa block/ref`,
        { blockId: entity.blockId, ref: entity.ref },
        { blockId: spec.melissaBlock, ref: "new:melissa" },
      );
      const source = blocks.find((block) => block.id === entity.blockId);
      const first = source.text.indexOf("Melissa");
      check(
        `w${spec.window} fix-arm: quote locates uniquely at the FIRST "Melissa" occurrence`,
        {
          startsWithMelissa: entity.evidenceQuote.startsWith("Melissa"),
          at: source.text.indexOf(entity.evidenceQuote),
          unique:
            source.text.indexOf(
              entity.evidenceQuote,
              source.text.indexOf(entity.evidenceQuote) + 1,
            ) === -1,
        },
        { startsWithMelissa: true, at: first, unique: true },
      );
      console.log(
        `      w${spec.window} surviving quote: ${JSON.stringify(entity.evidenceQuote)} (candidateId ${entity.candidateId})`,
      );
    }
  }
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
