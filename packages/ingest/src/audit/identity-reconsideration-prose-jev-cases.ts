/** Private, audit-only Jev cases from frozen identity-review outcomes. Never dispatches. */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { JEV_MAX_REQUEST_BYTES, jevRequestBytes } from "./jev";
import { hashAuditValue, type JevPacket } from "./jev-packets";
import { privateIdentityArchivePath } from "./identity-reconsideration-archive";
import { makeCases } from "./identity-reconsideration-gateway-replay";
import { reconsiderationResponseSchema } from "../pipeline/identity-review-reconsideration";

const runDir = ".data/identity-reconsideration-20261001/row-feedback-gateway-replay/e6bb22f0-ad28-43c2-bcbf-c0f7f4ef36f4/runs/c5068670-26bc-4c46-97a5-7dbcf2e875fa";
const manifestPath = ".data/identity-reconsideration-20261001/row-feedback-gateway-replay/e6bb22f0-ad28-43c2-bcbf-c0f7f4ef36f4/manifest.json";
const manifestHash = "4934605ba1c37fc9e3a9cc4ace23638f7c91349a7d6fcf1f32a834b8bb757dd7";
const specs = [
  ["ch19-r32-row_coordinates-0.json", "a281dbd62af5a1fb30dded2473369091542846555fd5001a81678aba8745f199", "r30:2", 0],
  ["ch19-r32-row_coordinates-2.json", "2fb23188293fde1f16d7ef7281ea0f8666e8c8056f80689423c1921d420f45ea", "r30:2", 0],
  ["s1-existing-2.json", "4cc985fb08fa0c818499a41a5d0177a07e05845dd2ae5c3e48db2b1409316f7f", "r1:0", 0],
  ["s2-row_coordinates-1.json", "9ac30ba5669818f3b0bc4c06b4bf59647b1af7bc62796dd126df5cba34c0326f", "r1:0", 0],
  ["s0-row_coordinates-0.json", "f62b7ae309ba21aeb2b9748e3ee3dc1f06935b2ebd3bf523d756add4da35729f", "r1:0", 0],
  ["s1-row_coordinates-0.json", "1f3fb96c28596488f98370bcbac280e78a54e131bfdc70852f7a33db6244e36b", "r1:0", 0],
  ["s2-row_coordinates-2.json", "dba4c5b3d0856550bc552c4fb3a1c4fd83d2341ae08261b14427ef12f05949ab", "r1:0", 1],
  ["s3-row_coordinates-0.json", "4abcd2b5895de411f27685e67070455012e1490c3a9d1474ecbc25e96eba861d", "r1:0", 0],
  ["ch19-r32-row_coordinates-0.json", "a281dbd62af5a1fb30dded2473369091542846555fd5001a81678aba8745f199", "r31:2", 0],
] as const;
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
function requireThat(value: unknown, code: string): asserts value {
  if (!value) throw new Error(`PROSE_JEV_${code}`);
}

const questions: NonNullable<JevPacket["evaluationQuestions"]> = {
  source_grounding: { type: "choice",
    instructions: "Assess source-facing material assertions in the selected replacement's candidateMeaning and rationale against the supplied source. Distinguish who acted on whom and which thing was stored. Do not score assertions about mechanical endpoint/member/prior coverage here; the next question owns those. Do not infer from a familiar designation alone.",
    criteria: { supported: "The material assertions are supported by the supplied source.", contradicted: "At least one material assertion contradicts the supplied source.", insufficient: "The supplied evidence does not decide a material assertion." } },
  endpoint_explanation: { type: "choice",
    instructions: "Assess whether the selected replacement's explanation accurately describes its own subject and right-hand endpoint and the member/prior coverage of that selected endpoint. Compare its coverage wording with the exact original binding, proposed objects, and sibling replacements. A selected replacement need not individually cover the whole original endpoint when siblings cover other members.",
    criteria: { aligned: "The explanation matches this selected endpoint and its own coverage.", misaligned: "The explanation misstates this selected endpoint, its subject, or its own coverage.", insufficient: "The supplied bindings or explanation do not decide this." } },
  other_material_defect: { type: "choice",
    instructions: "Is another material semantic defect in the selected replacement established by the supplied evidence, beyond the two questions above? Do not infer a missing record from incomplete context.",
    criteria: { present: "Another material defect is demonstrated.", absent: "No other material defect is demonstrated.", insufficient: "The supplied context is inadequate to decide." } },
};

type Dataset = Awaited<ReturnType<typeof makeCases>>;
type ReplayCase = Dataset["cases"][number];
type Run = { caseId: string; outcome: string; response: unknown; trace: Array<{ phase?: string; toolName?: string; arguments?: unknown; result?: unknown }>;
  historianGaps: unknown[]; auditSessionId: string };
type Spec = readonly [string, string, string, number];

function describe(item: ReplayCase["input"]["current"]) {
  return { referentHandle: item.handle, designation: item.assignment.entity.preferredName,
    blockId: item.assignment.entity.blockId, evidenceQuote: item.assignment.entity.evidenceQuote };
}

export function buildProsePacket(replay: ReplayCase, run: Run, spec: Spec): JevPacket {
  const [, runHash, rowId, replacementIndex] = spec;
  requireThat(run.caseId === replay.id && run.outcome === "completed", "RUN_CASE_OR_OUTCOME");
  const response = reconsiderationResponseSchema.parse(run.response);
  const row = replay.scope.rows.find((candidate) => candidate.id === rowId);
  const action = response.rowActions.find((candidate) => candidate.rowId === rowId);
  requireThat(row && action?.action === "replace", "ROW_OR_ACTION_MISSING");
  const selected = action.replacements[replacementIndex];
  requireThat(selected, "REPLACEMENT_MISSING");
  const blockById = new Map(replay.input.blocks.map((block) => [block.id, block]));
  const itemByHandle = new Map(replay.input.groups.flatMap((group) => group.members.map((member) => [member.item.handle, member.item] as const)));
  itemByHandle.set(replay.input.current.handle, replay.input.current);
  const subject = itemByHandle.get(row.record.referentHandle);
  requireThat(subject, "SUBJECT_MISSING");
  const members = row.binding.referentHandles.map((handle) => {
    const item = itemByHandle.get(handle);
    requireThat(item, `ORIGINAL_MEMBER_MISSING:${handle}`);
    return describe(item);
  });
  for (const item of [describe(subject), ...members])
    requireThat(blockById.get(item.blockId)?.text.includes(item.evidenceQuote), `SOURCE_QUOTE_MISMATCH:${item.referentHandle}`);
  for (const id of selected.evidenceBlockIds)
    requireThat(blockById.has(id), `REPLACEMENT_SOURCE_MISSING:${id}`);
  const prior = row.binding.priorTarget ? replay.scope.inspectablePriorOptions.find(({ target }) =>
    target.candidateSetId === row.binding.priorTarget?.candidateSetId &&
    target.candidateHandle === row.binding.priorTarget?.candidateHandle) : null;
  requireThat(!row.binding.priorTarget || prior, "ORIGINAL_PRIOR_RECEIPT_MISSING");
  const priorKeys = new Set([prior?.key, selected.endpoint.kind === "prior" ? selected.endpoint.id : null,
    selected.endpoint.kind === "object" ? response.objects.find((object) => object.objectId === selected.endpoint.id)?.priorKey : null].filter((key): key is string => !!key));
  const relevantPriorResults = run.trace.filter((event) => event.phase === "tool_result" && event.toolName === "inspect_prior_target" &&
    priorKeys.has((event.arguments as { priorKey?: string } | undefined)?.priorKey ?? ""));
  const selectedObject = selected.endpoint.kind === "object" ? response.objects.find((object) => object.objectId === selected.endpoint.id) : null;
  requireThat(selected.endpoint.kind !== "object" || selectedObject, "PROPOSED_OBJECT_MISSING");
  const selectedPriorKey = selected.endpoint.kind === "prior" ? selected.endpoint.id : selectedObject?.priorKey;
  const selectedPriorAnchor = selected.endpoint.kind === "prior" ? selected.endpoint.anchorReferentHandle : selectedObject?.anchorReferentHandle;
  const selectedPrior = selectedPriorKey ? replay.scope.inspectablePriorOptions.find((option) =>
    option.key === selectedPriorKey && option.anchor.handle === selectedPriorAnchor) : null;
  requireThat(!selectedPriorKey || selectedPrior, "SELECTED_PRIOR_RECEIPT_MISSING");
  const proposedMembers = selectedObject?.members.map((handle) => {
    const item = itemByHandle.get(handle);
    requireThat(item, `PROPOSED_MEMBER_MISSING:${handle}`);
    return describe(item);
  }) ?? [];
  for (const item of proposedMembers)
    requireThat(blockById.get(item.blockId)?.text.includes(item.evidenceQuote), `PROPOSED_QUOTE_MISMATCH:${item.referentHandle}`);
  const id = `j-${sha(`${runHash}:${rowId}:${replacementIndex}`).slice(0, 16)}`;
  const packet: JevPacket = { id, mode: "decision_experiment", chapter: replay.input.chapter,
    entityIds: [], focus: "Assess the selected identity comparison wording against the complete supplied chapter source and exact row/endpoint bindings.",
    records: [],
    context: {
      sourceBlocks: replay.input.blocks.map(({ id: blockId, text }) => ({ id: blockId, text })),
      target: {
        subject: describe(subject), frozenOccurrenceMeaning: row.record.currentMeaning,
        originalRowSubjectMeaning: row.record.rowSubjectMeanings?.[row.judgment.candidateHandle] ?? row.record.currentMeaning,
        originalJudgment: row.judgment, originalBinding: row.binding,
        originalEndpointMembers: members,
        originalPriorReceipt: prior ? { priorKey: prior.key, anchor: describe(prior.anchor),
          candidateSetId: prior.target.candidateSetId, candidateHandle: prior.target.candidateHandle,
          name: prior.target.name, excerpt: prior.target.excerpt } : null,
        originalExposure: { shownBlockIds: row.judgment.shownCompleteCurrentSourceBlockIds ?? row.record.shownCompleteCurrentSourceBlockIds,
          inspectedBlockIds: row.judgment.inspectedCompleteCurrentSourceBlockIds ?? row.record.inspectedCompleteCurrentSourceBlockIds },
        proposedObjects: response.objects,
        proposedMeanings: response.meanings,
        rowAction: action, selectedReplacementIndex: replacementIndex,
        selectedEndpointMembers: proposedMembers,
        selectedEndpointObject: selectedObject,
        selectedEndpointPriorReceipt: selectedPrior ? { priorKey: selectedPrior.key,
          anchor: describe(selectedPrior.anchor), candidateSetId: selectedPrior.target.candidateSetId,
          candidateHandle: selectedPrior.target.candidateHandle, name: selectedPrior.target.name,
          excerpt: selectedPrior.target.excerpt } : null,
      },
      actualSourceInspectionBlockIds: [...new Set(run.trace.filter((event) => event.phase === "tool_result" &&
        event.toolName === "inspect_chapter_source").flatMap((event) => (event.arguments as { blockIds?: string[] } | undefined)?.blockIds ?? []))],
      relevantPriorInspectionResults: relevantPriorResults,
      originalRunRetrievalGaps: run.historianGaps,
    },
    limitations: ["This is one selected replacement in a complete row action, not an adjudication of the full accepted partition.",
      "All frozen chapter source blocks are supplied. Prior inspection results are supplied only for the selected/original endpoint keys; unrelated prior history is outside this packet.",
      "A judgment's uncertainty and source support are distinct; do not infer semantics from identifiers or from the earlier judgment alone."],
    evaluationQuestions: questions };
  requireThat(jevRequestBytes(packet) <= JEV_MAX_REQUEST_BYTES, `PACKET_OVERSIZED:${id}:${jevRequestBytes(packet)}`);
  return packet;
}

export async function buildProseCases() {
  const manifestBytes = await readFile(await privateIdentityArchivePath(manifestPath));
  requireThat(sha(manifestBytes) === manifestHash, "SOURCE_MANIFEST_CHANGED");
  const sourceManifest = JSON.parse(manifestBytes.toString("utf8")) as {
    fixtureHashes: Record<string, string>; sourceBlockHashes: unknown;
    codeHashes: Record<string, string> };
  const dataset = await makeCases("chapter_evidence");
  requireThat(JSON.stringify(dataset.hashes) === JSON.stringify(sourceManifest.fixtureHashes) &&
    JSON.stringify(dataset.sourceBlockHashes) === JSON.stringify(sourceManifest.sourceBlockHashes),
  "DATASET_OR_SOURCE_CHANGED");
  const currentHelpers = Object.fromEntries(await Promise.all(Object.entries({
    baseGatewayHarness: "./identity-reconsideration-gateway-replay.ts",
    localControls: "./identity-reconsideration-local-controls.ts",
    frozenPrefix: "./identity-reconsideration-prefix.ts",
    frozenHistorian: "./identity-reconsideration-local-teacher.ts",
    archiveLoader: "./identity-reconsideration-archive.ts",
    stage: "../pipeline/identity-review-reconsideration.ts",
  }).map(async ([name, relative]) => [name,
    sha(await readFile(fileURLToPath(new URL(relative, import.meta.url))))])));
  requireThat(Object.entries(currentHelpers).every(([name, hash]) => sourceManifest.codeHashes[name] === hash),
    "SOURCE_HELPER_CHANGED");
  const root = await privateIdentityArchivePath(runDir);
  const cases: Array<{ packet: JevPacket; expected: Record<string, string> }> = [];
  const lineage: Array<Record<string, unknown>> = [];
  for (const spec of specs) {
    const [filename, expectedHash, rowId, replacementIndex] = spec;
    const bytes = await readFile(resolve(root, filename));
    requireThat(sha(bytes) === expectedHash, `RUN_HASH_CHANGED:${filename}`);
    const run = JSON.parse(bytes.toString("utf8")) as Run;
    const replay = dataset.cases.find((candidate) => candidate.id === run.caseId);
    requireThat(replay, `CASE_MISSING:${filename}`);
    const packet = buildProsePacket(replay, run, spec);
    cases.push({ packet, expected: {} });
    lineage.push({ packetId: packet.id, caseId: run.caseId, runFile: filename, runHash: expectedHash,
      auditSessionId: run.auditSessionId, rowId, replacementIndex, packetHash: hashAuditValue(packet),
      requestBytes: jevRequestBytes(packet), historianGaps: run.historianGaps });
  }
  requireThat(new Set(cases.map(({ packet }) => packet.id)).size === specs.length, "DUPLICATE_PACKET_ID");
  return { cases, lineage, datasetHashes: dataset.hashes, sourceBlockHashes: dataset.sourceBlockHashes,
    sourceCodeHashes: sourceManifest.codeHashes,
    archiveIntegrity: dataset.archiveIntegrity, archiveCoverage: dataset.archiveCoverage,
    archiveProvenanceGaps: dataset.provenanceGaps };
}

/** One immutable no-send preparation. The cases file is the only --cases input. */
export async function prepareProseCases(out: string) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("PROSE_JEV_NETWORK_FORBIDDEN"); };
  try {
    const built = await buildProseCases();
    const sourceHash = sha(await readFile(fileURLToPath(import.meta.url)));
    const jevCodeHash = sha(await readFile(fileURLToPath(new URL("./jev.ts", import.meta.url))));
    const jevPacketsCodeHash = sha(await readFile(fileURLToPath(new URL("./jev-packets.ts", import.meta.url))));
    const jevCliCodeHash = sha(await readFile(fileURLToPath(new URL("./jev-cli.ts", import.meta.url))));
    const casesText = JSON.stringify({ cases: built.cases });
    const lineageText = JSON.stringify({ packets: built.lineage, datasetHashes: built.datasetHashes,
      sourceBlockHashes: built.sourceBlockHashes, archiveIntegrity: built.archiveIntegrity,
      archiveCoverage: built.archiveCoverage, archiveProvenanceGaps: built.archiveProvenanceGaps,
      sourceCodeHashes: built.sourceCodeHashes });
    const manifest = { version: 1, authority: "private_read_only_diagnostic", traffic: "not_dispatched",
      model: "typesafe-ai/jev", repeatsRequired: 3, packetCount: built.cases.length,
      sourceManifestHash: manifestHash,
      codeHashes: { exporter: sourceHash, jev: jevCodeHash, jevPackets: jevPacketsCodeHash,
        jevCli: jevCliCodeHash, ...built.sourceCodeHashes },
      casesHash: sha(casesText), lineageHash: sha(lineageText),
      requestBytes: built.lineage.map(({ packetId, requestBytes }) => ({ packetId, requestBytes })),
      expectedInModelCases: "empty", manualLabels: "separate_private_post_review_only" };
    const target = await privateIdentityArchivePath(out);
    await mkdir(target, { recursive: false, mode: 0o700 });
    await writeFile(resolve(target, "cases.json"), casesText, { flag: "wx", mode: 0o600 });
    await writeFile(resolve(target, "lineage.json"), lineageText, { flag: "wx", mode: 0o600 });
    await writeFile(resolve(target, "manifest.json"), JSON.stringify(manifest), { flag: "wx", mode: 0o600 });
    return { out: target, manifest, manifestHash: sha(JSON.stringify(manifest)) };
  } finally { globalThis.fetch = originalFetch; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: "string" } } });
  prepareProseCases(values.out ?? `.data/jev-audit/reconsideration-prose-${randomUUID()}`)
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => { console.error(error); process.exitCode = 1; });
}
