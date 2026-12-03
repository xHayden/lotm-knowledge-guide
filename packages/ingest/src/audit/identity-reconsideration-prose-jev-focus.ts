/** One audit-only presentation arm over immutable Jev cases. No model or corpus calls. */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { JEV_MAX_REQUEST_BYTES, jevRequestBytes } from "./jev";
import { hashAuditValue, type JevPacket } from "./jev-packets";
import { privateIdentityArchivePath } from "./identity-reconsideration-archive";
import { makeCases } from "./identity-reconsideration-gateway-replay";

const origin = ".data/jev-audit/reconsideration-prose-19b35d73-2c58-41fa-af2b-642332bc9c50";
const expectedHashes = { cases: "be0b473bb152e30361f315a981078ca01ca7695beb41eee1f98a5e25eb9c7683",
  lineage: "a606693a60078ff80c79fb2a9d87d91a719c711add868a8e2b8b75f6197d6fb2",
  manifest: "489a35e224472d590a2a9b8cb90293627c48b3dc5177a8de0eb0fa7ce931e078" };
const sha = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
function check(value: unknown, code: string): asserts value {
  if (!value) throw new Error(`PROSE_JEV_FOCUS_${code}`);
}
type Case = Awaited<ReturnType<typeof makeCases>>["cases"][number];
type OriginTarget = { subject: { referentHandle: string; designation: string; blockId: string; evidenceQuote: string };
  originalBinding: { candidateHandle: string; referentHandles: string[]; priorTarget: unknown };
  originalEndpointMembers: unknown[]; originalPriorReceipt: unknown; originalExposure: unknown;
  proposedMeanings: Array<{ referentHandle: string; currentMeaning: string; evidenceBlockId: string; evidenceQuote: string }>;
  proposedObjects: Array<{ objectId: string; members: string[]; assignment: string; priorKey: string | null; anchorReferentHandle: string | null }>;
  rowAction: { rowId: string; action: string; replacements: Array<{ endpoint: { kind: string; id: string; anchorReferentHandle: string | null };
    relationship: string; candidateMeaning: string; rationale: string; evidenceBlockIds: string[] }> };
  selectedReplacementIndex: number; selectedEndpointMembers: unknown[]; selectedEndpointObject: unknown;
  selectedEndpointPriorReceipt: unknown };
type Lineage = { packetId: string; caseId: string; runFile: string; runHash: string; rowId: string;
  replacementIndex: number; packetHash: string; requestBytes: number };

const descriptor = (item: Case["input"]["current"]) => ({ referentHandle: item.handle,
  designation: item.assignment.entity.preferredName, blockId: item.assignment.entity.blockId,
  evidenceQuote: item.assignment.entity.evidenceQuote });

/** Pure, mechanically selected projection; historical judgments remain in the origin artifact. */
export function focusProsePacket(packet: JevPacket, lineage: Lineage, replay: Case): JevPacket {
  check(packet.id === lineage.packetId && hashAuditValue(packet) === lineage.packetHash &&
    replay.id === lineage.caseId && jevRequestBytes(packet) === lineage.requestBytes,
  "ORIGIN_PACKET_MISMATCH");
  const target = packet.context.target as OriginTarget;
  check(target?.rowAction?.rowId === lineage.rowId && target.rowAction.action === "replace" &&
    target.selectedReplacementIndex === lineage.replacementIndex, "ROW_COORDINATE_MISMATCH");
  const selected = target.rowAction.replacements[lineage.replacementIndex];
  check(selected && target.proposedMeanings && target.proposedObjects, "SELECTED_COMPARISON_MISSING");
  const allItems = new Map(replay.input.groups.flatMap((group) => group.members.map((member) =>
    [member.item.handle, member.item] as const)));
  allItems.set(replay.input.current.handle, replay.input.current);
  const members = (handles: string[]) => handles.map((handle) => {
    const item = allItems.get(handle);
    check(item, `MEMBER_MISSING:${handle}`);
    return descriptor(item);
  });
  const priorReceipt = (key: string | null, anchor: string | null) => {
    if (!key) return null;
    const option = replay.scope.inspectablePriorOptions.find((candidate) =>
      candidate.key === key && candidate.anchor.handle === anchor);
    check(option, `PRIOR_RECEIPT_MISSING:${key}:${anchor}`);
    return { priorKey: option.key, anchor: descriptor(option.anchor),
      candidateSetId: option.target.candidateSetId, candidateHandle: option.target.candidateHandle,
      name: option.target.name, excerpt: option.target.excerpt };
  };
  const endpoint = (replacement: typeof selected) => {
    const reference = replacement.endpoint;
    const object = reference.kind === "object" ? target.proposedObjects.find((entry) => entry.objectId === reference.id) : null;
    check(reference.kind !== "object" || object, `OBJECT_MISSING:${reference.id}`);
    check(reference.kind === "object" || reference.kind === "prior" || reference.kind === "original",
      `ENDPOINT_KIND:${reference.kind}`);
    const receipt = reference.kind === "prior" ? priorReceipt(reference.id, reference.anchorReferentHandle)
      : object ? priorReceipt(object.priorKey, object.anchorReferentHandle) : target.originalPriorReceipt;
    return { endpoint: reference, objectAssignment: object ? { objectId: object.objectId,
      assignment: object.assignment, priorKey: object.priorKey, anchorReferentHandle: object.anchorReferentHandle } : null,
      members: object ? members(object.members) : reference.kind === "original" ? target.originalEndpointMembers : [],
      priorReceipt: receipt };
  };
  const selectedEndpoint = endpoint(selected);
  check(JSON.stringify(selectedEndpoint.members) === JSON.stringify(target.selectedEndpointMembers) &&
    JSON.stringify(selectedEndpoint.priorReceipt) === JSON.stringify(target.selectedEndpointPriorReceipt),
  "SELECTED_ENDPOINT_OR_RECEIPT_MISMATCH");
  const subjectMeaning = target.proposedMeanings.filter((meaning) => meaning.referentHandle === target.subject.referentHandle);
  const subjectObjects = target.proposedObjects.filter((object) => object.members.includes(target.subject.referentHandle));
  const affectedSubject = replay.scope.affected.some((item) => item.handle === target.subject.referentHandle);
  check(subjectMeaning.length === (affectedSubject ? 1 : 0) &&
    subjectObjects.length === (affectedSubject ? 1 : 0), "SUBJECT_PROPOSAL_MISSING");
  const subjectObject = subjectObjects[0] ?? null;
  const sourceBlocks = packet.context.sourceBlocks as Array<{ id: string; text: string }>;
  const blocks = new Map(sourceBlocks.map((block) => [block.id, block.text]));
  for (const item of [target.subject, ...members(subjectObject?.members ?? [])])
    check(blocks.get(item.blockId)?.includes(item.evidenceQuote), `SOURCE_QUOTE_MISMATCH:${item.referentHandle}`);
  if (subjectMeaning[0]) check(blocks.get(subjectMeaning[0].evidenceBlockId)?.includes(subjectMeaning[0].evidenceQuote),
    "SUBJECT_MEANING_SOURCE_MISMATCH");
  for (const id of selected.evidenceBlockIds) check(blocks.has(id), `EVIDENCE_BLOCK_MISSING:${id}`);
  const questions = structuredClone(packet.evaluationQuestions);
  check(questions, "QUESTIONS_MISSING");
  for (const question of Object.values(questions))
    question.instructions = question.instructions.replaceAll("selected replacement's", "selectedComparison's")
      .replaceAll("selected replacement", "selectedComparison")
      .replace("proposed objects, and sibling replacements", "selectedComparison endpoint and siblingEndpointBindings");
  check(questions.source_grounding?.instructions.includes("selectedComparison's") &&
    questions.endpoint_explanation?.instructions.includes("siblingEndpointBindings") &&
    questions.other_material_defect?.instructions.includes("selectedComparison"), "QUESTIONS_NOT_BOUND");
  const focused: JevPacket = { ...packet,
    context: {
      selectedComparison: { candidateMeaning: selected.candidateMeaning, rationale: selected.rationale,
        relationship: selected.relationship, evidenceBlockIds: selected.evidenceBlockIds,
        subjectOccurrence: { ...target.subject, proposedCurrentMeaning: subjectMeaning[0] ?? null,
          proposedObject: subjectObject ? { objectId: subjectObject.objectId, assignment: subjectObject.assignment,
            members: members(subjectObject.members), priorReceipt: priorReceipt(subjectObject.priorKey,
              subjectObject.anchorReferentHandle) } : null }, endpoint: selectedEndpoint },
      originalBinding: { ...target.originalBinding, endpointMembers: target.originalEndpointMembers,
        priorReceipt: target.originalPriorReceipt, sourceExposure: target.originalExposure },
      siblingEndpointBindings: target.rowAction.replacements.flatMap((replacement, index) =>
        index === lineage.replacementIndex ? [] : [{ relationship: replacement.relationship, ...endpoint(replacement) }]),
      sourceBlocks: packet.context.sourceBlocks,
      actualSourceInspectionBlockIds: packet.context.actualSourceInspectionBlockIds,
      relevantPriorInspectionResults: packet.context.relevantPriorInspectionResults,
      originalRunRetrievalGaps: packet.context.originalRunRetrievalGaps,
    }, evaluationQuestions: questions };
  check(jevRequestBytes(focused) <= JEV_MAX_REQUEST_BYTES, `PACKET_OVERSIZED:${packet.id}`);
  return focused;
}

const pinnedHelpers = {
  harness: "./identity-reconsideration-row-feedback-gateway-replay.ts",
  baseGatewayHarness: "./identity-reconsideration-gateway-replay.ts",
  localControls: "./identity-reconsideration-local-controls.ts",
  frozenPrefix: "./identity-reconsideration-prefix.ts",
  frozenHistorian: "./identity-reconsideration-local-teacher.ts",
  archiveLoader: "./identity-reconsideration-archive.ts",
  stage: "../pipeline/identity-review-reconsideration.ts",
  chatAdapter: "../pipeline/ollama.ts",
  llmTransport: "../../../llm/src/index.ts",
  llmAudit: "../../../llm/src/audit.ts",
} as const;

async function currentHelperHashes() {
  return Object.fromEntries(await Promise.all(Object.entries(pinnedHelpers).map(async ([name, relative]) =>
    [name, sha(await readFile(fileURLToPath(new URL(relative, import.meta.url))))] as const)));
}

const helperDrift = (pinned: Record<string, string>, current: Record<string, string>) =>
  Object.entries(current).filter(([name, hash]) => pinned[name] !== hash).map(([name]) => name);

/**
 * Pinned helpers whose source changed after the origin lineage was written.
 * Any drift means the archived experiment can no longer be re-prepared
 * byte-for-byte; buildFocusedCases then fails closed. Read-only.
 */
export async function focusedOriginHelperDrift() {
  const root = await privateIdentityArchivePath(origin);
  const lineageBytes = await readFile(resolve(root, "lineage.json"));
  check(sha(lineageBytes) === expectedHashes.lineage, "ORIGIN_HASH_CHANGED");
  const lineage = JSON.parse(lineageBytes.toString("utf8")) as { sourceCodeHashes: Record<string, string> };
  return helperDrift(lineage.sourceCodeHashes, await currentHelperHashes());
}

export async function buildFocusedCases() {
  const root = await privateIdentityArchivePath(origin);
  const [casesBytes, lineageBytes, manifestBytes] = await Promise.all(["cases", "lineage", "manifest"]
    .map((name) => readFile(resolve(root, `${name}.json`))));
  check(sha(casesBytes) === expectedHashes.cases && sha(lineageBytes) === expectedHashes.lineage &&
    sha(manifestBytes) === expectedHashes.manifest, "ORIGIN_HASH_CHANGED");
  const originCases = JSON.parse(casesBytes.toString("utf8")) as { cases: Array<{ packet: JevPacket; expected: Record<string, string> }> };
  const originLineage = JSON.parse(lineageBytes.toString("utf8")) as { packets: Lineage[];
    datasetHashes: unknown; sourceBlockHashes: unknown; sourceCodeHashes: Record<string, string> };
  const dataset = await makeCases("chapter_evidence");
  check(JSON.stringify(dataset.hashes) === JSON.stringify(originLineage.datasetHashes) &&
    JSON.stringify(dataset.sourceBlockHashes) === JSON.stringify(originLineage.sourceBlockHashes) &&
    originCases.cases.length === 9 && originLineage.packets.length === 9, "ORIGIN_DATASET_CHANGED");
  const currentHelpers = await currentHelperHashes();
  check(helperDrift(originLineage.sourceCodeHashes, currentHelpers).length === 0,
    "ORIGIN_HELPER_CHANGED");
  const cases = originCases.cases.map(({ packet, expected }, index) => {
    const line = originLineage.packets[index]!;
    const replay = dataset.cases.find((item) => item.id === line.caseId);
    check(replay && Object.keys(expected).length === 0, `ORIGIN_CASE_INVALID:${index}`);
    return { packet: focusProsePacket(packet, line, replay), expected: {} };
  });
  return { cases, lineage: originLineage.packets.map((line, index) => ({ ...line,
    focusedPacketHash: hashAuditValue(cases[index]!.packet),
    focusedRequestBytes: jevRequestBytes(cases[index]!.packet) })), originLineage,
    currentHelperHashes: currentHelpers };
}

export async function prepareFocusedCases(out: string) {
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("PROSE_JEV_FOCUS_NETWORK_FORBIDDEN"); };
  try {
    const built = await buildFocusedCases();
    const codeHashes = { focus: sha(await readFile(fileURLToPath(import.meta.url))),
      jev: sha(await readFile(fileURLToPath(new URL("./jev.ts", import.meta.url)))),
      jevPackets: sha(await readFile(fileURLToPath(new URL("./jev-packets.ts", import.meta.url)))),
      jevCli: sha(await readFile(fileURLToPath(new URL("./jev-cli.ts", import.meta.url)))),
      ...built.currentHelperHashes };
    const casesText = JSON.stringify({ cases: built.cases });
    const lineageText = JSON.stringify({ originHashes: expectedHashes, packets: built.lineage,
      originalLineage: built.originLineage });
    const manifest = { version: 1, authority: "private_read_only_diagnostic", traffic: "not_dispatched",
      model: "typesafe-ai/jev", repeatsRequired: 3, packetCount: built.cases.length,
      originHashes: expectedHashes, codeHashes,
      originCodeHashes: built.originLineage.sourceCodeHashes,
      casesHash: sha(casesText), lineageHash: sha(lineageText),
      requestBytes: built.lineage.map(({ packetId, focusedRequestBytes }) => ({ packetId, focusedRequestBytes })),
      expectedInModelCases: "empty", scope: "one_audit_only_focused_presentation_arm" };
    const path = await privateIdentityArchivePath(out);
    await mkdir(path, { mode: 0o700 });
    await writeFile(resolve(path, "cases.json"), casesText, { flag: "wx", mode: 0o600 });
    await writeFile(resolve(path, "lineage.json"), lineageText, { flag: "wx", mode: 0o600 });
    await writeFile(resolve(path, "manifest.json"), JSON.stringify(manifest), { flag: "wx", mode: 0o600 });
    return { out: path, manifestHash: sha(JSON.stringify(manifest)), manifest };
  } finally { globalThis.fetch = nativeFetch; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: "string" } } });
  prepareFocusedCases(values.out ?? `.data/jev-audit/reconsideration-prose-focus-${randomUUID()}`)
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => { console.error(error); process.exitCode = 1; });
}
