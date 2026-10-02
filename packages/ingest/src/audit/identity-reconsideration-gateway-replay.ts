/** Private, read-only, Gateway-only full-controller A/B replay. */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { auditRecord, auditScope } from "@lotm/llm/audit";
import { getConfig } from "../config";
import { buildReconsiderationScope, reconsiderIdentityComponents,
  reconsiderationResponseSchema, applyReconsideration,
  type ReconsiderationInput } from "../pipeline/identity-review-reconsideration";
import { loadIdentityReconsiderationArchive, privateIdentityArchivePath } from "./identity-reconsideration-archive";
import { reconstructAcceptedPrefix, type FrozenIdentityFixture } from "./identity-reconsideration-prefix";
import { archivedPriorEvidence, frozenHistorian } from "./identity-reconsideration-local-teacher";
import { buildInput, canonicalGroups, canonicalRowPairs, validateHistoryOverlay,
  type CasesFile, type ExpectedFile, type HistoryOverlay } from "./identity-reconsideration-local-controls";

const workspace = fileURLToPath(new URL("../../../../", import.meta.url));
const gatewayUrl = "https://ai-gateway.vercel.sh/v1/chat/completions";
const model = "openai/gpt-6-luna";
const fixturePath = ".data/identity-reconsideration-20260930/ch19-fixture-v3/fixture.json";
const archivePath = ".data/identity-reconsideration-20260930/ch19-archived-trail";
const casesPath = ".data/identity-reconsideration-20260930/local-controls-flat-v1/cases.json";
const expectedPath = ".data/identity-reconsideration-20260930/local-controls-flat-v1/expected-valid-responses.json";
const overlayPath = ".data/identity-reconsideration-20260930/local-controls-history-v1/history-overlay.json";
const deltaControlPath = ".data/identity-reconsideration-20261001/delta-controls-v1/s3.json";
const supportedBaselinePath = ".data/identity-reconsideration-20261001/supported-gateway-replay/7dee6690-06b2-4104-b4a2-7b702b48257f/manifest.json";
const supportedBaselineHash = "c217d919c098684a8fba0629cc426f2444f109243618d02285b49e217d07a9f9";
const oldIdentityClause = "Identity means the same referent in this occurrence.";
const chapterEvidenceClause = "Identity means the same referent, judged for each occurrence using all supplied or inspected source through this chapter, including later source that identifies an earlier occurrence.";
const expectedHashes = {
  fixture: "dbefa7b7a53ddf014cb0ad2b26332e2add2c0239c1da521d43fcae7c852d6035",
  cases: "e7d32d7ba0e6ebc0347bf7956a7416a4cc68256f20cd3b5c88c26cdbd9225617",
  overlay: "d3d0b7dc97fdcc076649331da334aef7d2362e2b2e54f0253096aa00f332c432",
};
const deltaExpectedHashes = {
  expected: "e3bcea6ee1e10d0634314a002deca4286546922ef1a2a28ba1b2274870460c5e",
  supplemental: "5b4abd7b946ef8f51cbd7bcf73b5e61a175fb29ba6460adb8556fc3cfd188a0c",
};
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const stopPrepare = "GATEWAY_REPLAY_PREPARED_NO_SEND";
const stopCap = "GATEWAY_REPLAY_HTTP_CAP_REACHED";
type Arm = "0" | "1";
type Experiment = "meaning" | "delta" | "supported" | "chapter_evidence";
type ReplayCase = { id: string; input: ReconsiderationInput;
  scope: ReturnType<typeof buildReconsiderationScope>;
  expectedGroups: ReturnType<typeof canonicalGroups> | null;
  expectedRowPairs: string[] | null;
  historian: { invocations: unknown[]; gaps: unknown[] } };

function assert(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Error(code);
}
function causeHas(error: unknown, message: string) {
  for (let next = error, depth = 0; next instanceof Error && depth < 10; next = next.cause, depth++)
    if (next.message === message) return true;
  return false;
}
function gatewayConfig(input: ReconsiderationInput): ReconsiderationInput {
  const config = { ...input.config,
    LLM_CHAT_PROVIDER: "vercel-ai-gateway" as const,
    AI_GATEWAY_MODEL: model, AI_GATEWAY_REASONING_EFFORT: "none" as const,
    AI_GATEWAY_STREAM: "0" as const,
    IDENTITY_REVIEW_PERSISTENT_CONTEXT: "1" as const,
    CONTENT_FINAL_PHASE_RESERVE: "1" as const,
  };
  assert(config.LLM_CHAT_PROVIDER === "vercel-ai-gateway" &&
    config.AI_GATEWAY_MODEL === model && config.AI_GATEWAY_REASONING_EFFORT === "none" &&
    config.AI_GATEWAY_STREAM === "0", "GATEWAY_REPLAY_PROVIDER_NOT_PINNED");
  return { ...input, config };
}

/** Exact allowlist also protects preparation: every fetch, including accidental preflight, passes here. */
export function installGatewayOnlyFetch(prepare: boolean, maxRequests: number) {
  const original = globalThis.fetch;
  const receipts: Array<Record<string, unknown>> = [];
  let attempts = 0;
  let firstBody: string | null = null;
  globalThis.fetch = (async (resource: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(resource instanceof Request ? resource.url : String(resource));
    assert(url.href === gatewayUrl && init?.method === "POST" &&
      typeof init.body === "string", "GATEWAY_REPLAY_NON_GATEWAY_FETCH_FORBIDDEN");
    const request = JSON.parse(init.body);
    assert(request.model === model && request.reasoning?.effort === "none" &&
      request.providerOptions?.gateway?.disallowPromptTraining === true &&
      request.temperature === 0 && request.stream === false,
    "GATEWAY_REPLAY_UNPINNED_REQUEST_FORBIDDEN");
    if (firstBody === null) firstBody = init.body;
    if (prepare) throw new Error(stopPrepare);
    if (attempts >= maxRequests) throw new Error(stopCap);
    attempts++;
    try {
      const response = await original(resource, init);
      const raw = await response.clone().text();
      let payload: Record<string, unknown> | null = null;
      try { payload = JSON.parse(raw) as Record<string, unknown>; } catch { /* raw audit retains it */ }
      receipts.push({ attempt: attempts, status: response.status, responseHash: sha(raw),
        responseBytes: Buffer.byteLength(raw), usage: payload?.usage ?? null,
        providerMetadata: payload?.providerMetadata ?? payload?.provider_metadata ?? null,
        cost: payload?.cost ?? null, id: payload?.id ?? null });
      return response;
    } catch (error) {
      receipts.push({ attempt: attempts, failure: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }) as typeof fetch;
  return { restore: () => { globalThis.fetch = original; },
    summary: () => ({ attempts, firstBody, receipts }) };
}

function firstFinalMetrics(trace: readonly unknown[], affected: readonly string[]) {
  const event = trace.find((entry: any) => entry?.phase === "assistant" &&
    typeof entry.content === "string" && entry.content.length > 0 &&
    Array.isArray(entry.toolCalls) && entry.toolCalls.length === 0) as
    { content: string } | undefined;
  if (!event) return { status: "no_content_final" };
  let value: any;
  try { value = JSON.parse(event.content); }
  catch { return { status: "not_raw_json", contentHash: sha(event.content) }; }
  const supplied = Array.isArray(value?.meanings)
    ? value.meanings.map((item: any) => item?.referentHandle ?? null) : null;
  const complete = supplied !== null && supplied.length === affected.length &&
    new Set(supplied).size === affected.length &&
    affected.every((handle) => supplied.includes(handle));
  const delta = Array.isArray(value?.retainedRowIds) ? {
    retainedRows: value.retainedRowIds.length,
    replacedRows: Array.isArray(value?.replacedRows) ? value.replacedRows.length : null,
    bridgingJudgments: Array.isArray(value?.bridgingJudgments) ? value.bridgingJudgments.length : null,
    unanchoredChoices: Array.isArray(value?.unanchoredChoices) ? value.unanchoredChoices.length : null,
    meaningActions: Array.isArray(value?.meanings) ? value.meanings.map((item: any) =>
      [item?.referentHandle ?? null, item?.action ?? null]) : null,
  } : null;
  return { status: "parsed", contentHash: sha(event.content),
    meaningsComplete: complete, suppliedMeaningHandles: supplied, delta };
}

function allFinalMetrics(trace: readonly unknown[], affected: readonly string[]) {
  return trace.filter((entry: any) => entry?.phase === "assistant" &&
    typeof entry.content === "string" && entry.content.length > 0 &&
    Array.isArray(entry.toolCalls) && entry.toolCalls.length === 0)
    .map((entry) => firstFinalMetrics([entry], affected));
}

function failureTrace(stdout: readonly string[]) {
  for (const line of stdout) {
    try {
      const value = JSON.parse(line);
      if (value?.stage === "chapter_identity_reconsideration_attempt_failed" &&
        Array.isArray(value.agentTrace)) return value.agentTrace as unknown[];
    } catch { /* Trace remains in the private stdout and model audit. */ }
  }
  return [];
}

function comparableRequest(body: string) {
  const request = JSON.parse(body);
  assert(request.model === model && request.temperature === 0 &&
    request.reasoning?.effort === "none" &&
    request.providerOptions?.gateway?.disallowPromptTraining === true &&
    request.stream === false && !Object.hasOwn(request, "seed"),
  "GATEWAY_REPLAY_WIRE_CONFIG_INVALID");
  const system = request.messages.find((message: any) => message.role === "system");
  assert(typeof system?.content === "string", "GATEWAY_REPLAY_SYSTEM_MISSING");
  const boundary = "\nFINAL RESPONSE CONTRACT:\n";
  const split = system.content.indexOf(boundary);
  assert(split >= 0, "GATEWAY_REPLAY_SCHEMA_CONTRACT_MISSING");
  return { request, prompt: system.content.slice(0, split),
    contract: system.content.slice(split), user: request.messages.find((message: any) =>
      message.role === "user")?.content };
}
function compareArms(oldBody: string, newBody: string) {
  const oldWire = comparableRequest(oldBody), newWire = comparableRequest(newBody);
  const oldRequest = structuredClone(oldWire.request), newRequest = structuredClone(newWire.request);
  for (const request of [oldRequest, newRequest]) {
    request.messages.find((message: any) => message.role === "system").content = oldWire.prompt;
    delete request.response_format;
  }
  assert(JSON.stringify(oldRequest) === JSON.stringify(newRequest), "GATEWAY_REPLAY_ARMS_DIFFER_BEYOND_SCHEMA");
  assert(oldWire.user === newWire.user && oldWire.prompt === newWire.prompt &&
    oldWire.contract !== newWire.contract,
  "GATEWAY_REPLAY_SCHEMA_ARM_DELTA_MISSING");
  // The initial tool-enabled request has no response_format; the exact schema
  // is in its system contract. The transport adds response_format after tools close.
  for (const wire of [oldWire, newWire]) {
    const packet = JSON.parse(wire.user);
    assert(!Object.hasOwn(packet, "expected") && !Object.hasOwn(packet, "caseId"),
      "GATEWAY_REPLAY_BLIND_PACKET_INVALID");
  }
  return { oldBodyHash: sha(oldBody), newBodyHash: sha(newBody),
    packetHash: sha(oldWire.user), toolDefinitionsHash: sha(JSON.stringify(oldWire.request.tools)),
    promptHash: sha(oldWire.prompt) };
}

/** The delta packet is richer; compare the frozen evidence, not the two schemas or prompts. */
function compareDeltaArms(oldBody: string, deltaBody: string) {
  const oldWire = comparableRequest(oldBody), deltaWire = comparableRequest(deltaBody);
  const oldRequest = structuredClone(oldWire.request), deltaRequest = structuredClone(deltaWire.request);
  for (const request of [oldRequest, deltaRequest]) {
    request.messages.find((message: any) => message.role === "system").content = "<contract>";
    request.messages.find((message: any) => message.role === "user").content = "<packet>";
    delete request.response_format;
  }
  assert(JSON.stringify(oldRequest) === JSON.stringify(deltaRequest),
    "GATEWAY_REPLAY_DELTA_TRANSPORT_OR_TOOLS_CHANGED");
  const oldPacket = JSON.parse(oldWire.user), deltaPacket = JSON.parse(deltaWire.user);
  for (const packet of [oldPacket, deltaPacket])
    assert(!Object.hasOwn(packet, "expected") && !Object.hasOwn(packet, "caseId") &&
      !Object.hasOwn(packet, "acceptableOutcome"), "GATEWAY_REPLAY_BLIND_PACKET_INVALID");
  const common = (packet: any) => ({ chapter: packet.chapter,
    triggeringReferentHandle: packet.triggeringReferentHandle,
    affectedReferents: packet.affectedReferents.map((item: any) => ({
      referentHandle: item.referentHandle, designation: item.designation,
      blockId: item.blockId, evidenceQuote: item.evidenceQuote,
      originalPriorCandidates: item.originalPriorCandidates.map((candidate: any) => ({
        priorKey: candidate.priorKey, name: candidate.name, excerpt: candidate.excerpt,
        reviewedIdentityContext: candidate.reviewedIdentityContext,
      })),
    })), oldComponents: packet.oldComponents, sourceBlocks: packet.sourceBlocks,
    selectablePriorKeys: packet.selectablePriorKeys });
  assert(JSON.stringify(common(oldPacket)) === JSON.stringify(common(deltaPacket)),
    "GATEWAY_REPLAY_DELTA_SOURCE_OR_CANDIDATES_CHANGED");
  const oldRows = oldPacket.revisableRows.map((row: any) => ({ rowId: row.rowId,
    subject: row.subject, subjectMeaning: row.subjectMeaning,
    referents: row.candidateEndpoint.referents,
    prior: row.candidateEndpoint.prior,
    candidateMeaning: row.candidateMeaning, relationship: row.relationship,
    rationale: row.rationale }));
  const deltaRows = deltaPacket.revisableRows.map((row: any) => ({ rowId: row.rowId,
    subject: row.subject, subjectMeaning: row.subjectMeaning,
    referents: row.originalEndpointReferents,
    prior: row.originalPriorReceipt ? { priorKey: row.originalPriorReceipt.priorKey,
      designation: row.originalPriorReceipt.designation,
      originalAnchor: row.originalPriorReceipt.originalAnchor } : null,
    candidateMeaning: row.originalJudgment.candidateMeaning,
    relationship: row.originalJudgment.relationship,
    rationale: row.originalJudgment.rationale }));
  assert(JSON.stringify(oldRows) === JSON.stringify(deltaRows),
    "GATEWAY_REPLAY_DELTA_ORIGINAL_JUDGMENTS_CHANGED");
  assert(deltaPacket.revisableRows.every((row: any) =>
    row.originalCandidateBinding && row.originalJudgmentSourceExposure &&
    (!row.originalPriorReceipt || (row.originalPriorReceipt.candidateSetId &&
      row.originalPriorReceipt.candidateHandle))),
  "GATEWAY_REPLAY_DELTA_RECEIPT_OR_EXPOSURE_MISSING");
  return { oldBodyHash: sha(oldBody), newBodyHash: sha(deltaBody),
    oldPacketHash: sha(oldWire.user), deltaPacketHash: sha(deltaWire.user),
    oldPromptHash: sha(oldWire.prompt), deltaPromptHash: sha(deltaWire.prompt),
    oldContractHash: sha(oldWire.contract), deltaContractHash: sha(deltaWire.contract),
    toolDefinitionsHash: sha(JSON.stringify(oldWire.request.tools)),
    sourceBlocksHash: sha(JSON.stringify(oldPacket.sourceBlocks)),
    originalRowsHash: sha(JSON.stringify(oldRows)) };
}

/** Supported-partition changes controller acceptance only; every initial wire byte is frozen. */
function compareSupportedArms(oldBody: string, supportedBody: string) {
  assert(oldBody === supportedBody, "GATEWAY_REPLAY_SUPPORTED_FIRST_REQUEST_CHANGED");
  const wire = comparableRequest(oldBody);
  const packet = JSON.parse(wire.user);
  assert(!Object.hasOwn(packet, "expected") && !Object.hasOwn(packet, "caseId") &&
    !Object.hasOwn(packet, "acceptableOutcome"), "GATEWAY_REPLAY_BLIND_PACKET_INVALID");
  return { oldBodyHash: sha(oldBody), newBodyHash: sha(supportedBody),
    packetHash: sha(wire.user), promptHash: sha(wire.prompt),
    contractHash: sha(wire.contract), toolDefinitionsHash: sha(JSON.stringify(wire.request.tools)),
    identicalInitialRequestBytes: true };
}

/** The chapter-evidence arm changes exactly one owner instruction, not the response contract or evidence. */
export function compareChapterEvidenceArms(oldBody: string, newBody: string) {
  const oldWire = comparableRequest(oldBody), newWire = comparableRequest(newBody);
  assert(oldBody.split(oldIdentityClause).length === 2 &&
    newBody.split(chapterEvidenceClause).length === 2 &&
    oldBody.replace(oldIdentityClause, chapterEvidenceClause) === newBody,
  "GATEWAY_REPLAY_CHAPTER_EVIDENCE_NONPROMPT_WIRE_CHANGED");
  assert(oldWire.user === newWire.user && oldWire.contract === newWire.contract &&
    oldWire.prompt.replace(oldIdentityClause, chapterEvidenceClause) === newWire.prompt,
  "GATEWAY_REPLAY_CHAPTER_EVIDENCE_PROMPT_DELTA_INVALID");
  return { oldBodyHash: sha(oldBody), newBodyHash: sha(newBody),
    packetHash: sha(oldWire.user), oldPromptHash: sha(oldWire.prompt),
    newPromptHash: sha(newWire.prompt), contractHash: sha(oldWire.contract),
    toolDefinitionsHash: sha(JSON.stringify(oldWire.request.tools)),
    onlyIdentityClauseChanged: true };
}

export async function makeCases(experiment: Experiment): Promise<{ cases: ReplayCase[]; hashes: Record<string, string>;
  archiveIntegrity: string; archiveCoverage: string; sourceBlockHashes: unknown[];
  provenanceGaps: unknown[] }> {
  const [fixtureBytes, casesBytes, expectedBytes, overlayBytes, archive] = await Promise.all([
    readFile(resolve(workspace, fixturePath)), readFile(resolve(workspace, casesPath)),
    readFile(resolve(workspace, expectedPath)), readFile(resolve(workspace, overlayPath)),
    loadIdentityReconsiderationArchive(archivePath),
  ]);
  const hashes: Record<string, string> = { fixture: sha(fixtureBytes), cases: sha(casesBytes),
    expected: sha(expectedBytes), overlay: sha(overlayBytes) };
  for (const [name, hash] of Object.entries(expectedHashes))
    assert(hashes[name as keyof typeof hashes] === hash, `GATEWAY_REPLAY_${name.toUpperCase()}_HASH_CHANGED`);
  if (experiment !== "meaning")
    assert(hashes.expected === deltaExpectedHashes.expected, "GATEWAY_REPLAY_EXPECTED_HASH_CHANGED");
  const fixture = JSON.parse(fixtureBytes.toString("utf8")) as FrozenIdentityFixture;
  const specs = JSON.parse(casesBytes.toString("utf8")) as CasesFile;
  const expected = JSON.parse(expectedBytes.toString("utf8")) as ExpectedFile;
  const overlay = JSON.parse(overlayBytes.toString("utf8")) as HistoryOverlay;
  assert(specs.version === 1 && expected.version === 1 &&
    specs.cases.map((spec) => spec.id).join(",") === "s0,s1,s2",
  "GATEWAY_REPLAY_CASE_SCOPE_INVALID");
  validateHistoryOverlay(specs, hashes.cases, overlay);
  const prefix = reconstructAcceptedPrefix(fixture);
  const frozen = frozenHistorian(archivedPriorEvidence(archive));
  const proposal = fixture.r32ProvisionalProposal;
  assert(proposal?.eventId === "70310b91-4c26-4874-ab4a-653114ee1b5d",
    "GATEWAY_REPLAY_REAL_TRIGGER_MISSING");
  const trigger = fixture.turns[32]!;
  const triggerRecord = {
    referentHandle: "r32", currentMeaning: proposal.result.currentMeaning,
    shownCompleteCurrentSourceBlockIds: trigger.shownCompleteCurrentSourceBlockIds,
    inspectedCompleteCurrentSourceBlockIds: proposal.inspectedCompleteCurrentSourceBlockIds,
    candidateBindings: trigger.input.candidateBindings.map((binding) => ({
      candidateHandle: binding.candidateHandle, referentHandles: binding.referentHandles,
      priorTarget: binding.priorTarget ? { candidateSetId: binding.priorTarget.candidateSetId,
        candidateHandle: binding.priorTarget.candidateHandle } : null,
    })), comparisons: proposal.result.comparisons,
  };
  const selected = prefix.groups.find((group) => group.prior?.key === "p47" &&
    group.members.some((member) => member.item.handle === "r11"));
  assert(selected, "GATEWAY_REPLAY_REAL_SELECTED_GROUP_MISSING");
  const realInput: ReconsiderationInput = {
    config: getConfig(), chapter: 19, current: prefix.items[32]!, blocks: prefix.blocks,
    currentMember: { item: prefix.items[32]!, kind: proposal.result.designationKind,
      designationText: null }, groups: prefix.groups, selectedGroups: new Set([selected]),
    selectedPriorKeys: new Set(["p46"]),
    comparisons: [...prefix.comparisons, triggerRecord], historian: frozen.historian,
    priorObjectHandle: (target) => target.handle,
  };
  const realScope = buildReconsiderationScope(realInput);
  assert(realScope.affected.map((item) => item.handle).join(",") === "r11,r29,r32" &&
    realScope.rows.length === 39 && realScope.shownBlocks.length === 13 &&
    realScope.priorOptions.length === 24, "GATEWAY_REPLAY_REAL_SCOPE_CHANGED");
  const controls = specs.cases.map((spec) => {
    const built = buildInput(spec, overlay.histories[spec.id]);
    const valid = reconsiderationResponseSchema.parse(expected.responses[spec.id]);
    const applied = applyReconsideration(built.input, built.scope, valid, []);
    return { id: spec.id, input: built.input, scope: built.scope,
      expectedGroups: canonicalGroups(applied.groups),
      expectedRowPairs: canonicalRowPairs(built.input, applied.groups, applied.comparisons),
      historian: { invocations: built.invocations as unknown[], gaps: [] as unknown[] } };
  });
  if (experiment !== "meaning") {
    const supplementalBytes = await readFile(resolve(workspace, deltaControlPath));
    const supplementalHash = sha(supplementalBytes);
    assert(supplementalHash === deltaExpectedHashes.supplemental,
      "GATEWAY_REPLAY_SUPPLEMENTAL_HASH_CHANGED");
    hashes.supplemental = supplementalHash;
    const supplemental = JSON.parse(supplementalBytes.toString("utf8"));
    assert(supplemental.version === 1 && supplemental.case?.id === "s3" &&
      supplemental.authority === "source_grounded_supplemental_control_not_model_input" &&
      supplemental.acceptableOutcome?.r0 === "prior:p0" &&
      supplemental.acceptableOutcome?.r1 === "unresolved",
    "GATEWAY_REPLAY_SUPPLEMENTAL_SCOPE_INVALID");
    const spec = supplemental.case as CasesFile["cases"][number];
    const histories: NonNullable<Parameters<typeof buildInput>[1]> = {};
    for (const [index, prior] of spec.priorCorpus.entries()) {
      const recordId = `h${6 + index}`;
      histories[prior.key] = {
        recordId, entityRef: prior.entityRef, chapter: 5,
        occurrenceText: prior.name, reviewedMeaning: prior.factText,
        sourceDocumentId: `doc:${recordId}`, sourceBlockId: `block:${recordId}`,
        sourceBlockDatabaseId: `blockdb:${recordId}`,
        sourceBlockText: prior.factText, sourceBlockTextHash: sha(prior.factText),
        sourceDocumentContentHash: sha(prior.factText), exactText: prior.name,
        exactTextHash: sha(prior.name),
      };
      assert(prior.factText.includes(prior.name), "GATEWAY_REPLAY_SUPPLEMENTAL_PRIOR_SOURCE_INVALID");
    }
    const built = buildInput(spec, histories);
    const valid = reconsiderationResponseSchema.parse(supplemental.expectedPartitionResponse);
    const applied = applyReconsideration(built.input, built.scope, valid, []);
    const groups = canonicalGroups(applied.groups);
    assert(groups.some((group) => group.priorKey === "p0" && group.members.join(",") === "r0") &&
      groups.some((group) => group.priorKey === null && !group.createNew &&
        group.members.join(",") === "r1"), "GATEWAY_REPLAY_SUPPLEMENTAL_EXPECTATION_INVALID");
    controls.push({ id: spec.id, input: built.input, scope: built.scope,
      expectedGroups: groups,
      expectedRowPairs: canonicalRowPairs(built.input, applied.groups, applied.comparisons),
      historian: { invocations: built.invocations as unknown[], gaps: [] as unknown[] } });
  }
  return { cases: [{ id: "ch19-r32", input: realInput, scope: realScope,
      expectedGroups: null, expectedRowPairs: null,
      historian: { invocations: frozen.invocations, gaps: frozen.gaps } }, ...controls],
    hashes, archiveIntegrity: archive.verification.integrity,
    archiveCoverage: archive.verification.coverage,
    sourceBlockHashes: prefix.blocks.map((block) => ({ id: block.id, sha256: sha(block.text) })),
    provenanceGaps: prefix.provenanceGaps };
}

async function captureFirstWire(input: ReconsiderationInput, arm: Arm,
  experiment: Experiment = "meaning") {
  const guard = installGatewayOnlyFetch(true, 1);
  const originalWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (() => true) as typeof process.stdout.write;
  try {
    await auditScope({ enabled: false }, () => experiment === "meaning"
      ? reconsiderIdentityComponents(input, "inline", arm === "1" ? "bounded" : "open")
      : reconsiderIdentityComponents(input, "inline", "open",
        experiment === "chapter_evidence"
          ? arm === "0" ? "partition_supported" : "partition_supported_chapter_evidence"
          : arm === "0" ? "partition" : experiment === "delta" ? "delta" : "partition_supported"));
    throw new Error("GATEWAY_REPLAY_PREPARE_FETCH_MISSING");
  } catch (error) {
    if (!causeHas(error, stopPrepare)) throw error;
  } finally { guard.restore(); process.stdout.write = originalWrite; }
  const body = guard.summary().firstBody;
  assert(body, "GATEWAY_REPLAY_PREPARE_BODY_MISSING");
  return body;
}

async function main() {
  const { values } = parseArgs({ options: {
    execute: { type: "boolean" }, out: { type: "string" },
    contract: { type: "string" },
    "reviewed-manifest-hash": { type: "string" },
    "max-http-requests": { type: "string" },
  } });
  const maxRequests = Number(values["max-http-requests"] ?? "192");
  assert(Number.isSafeInteger(maxRequests) && maxRequests >= 1 && maxRequests <= 192,
    "GATEWAY_REPLAY_HTTP_CAP_INVALID");
  assert(values.contract === undefined || values.contract === "delta" ||
    values.contract === "supported" || values.contract === "chapter_evidence",
    "GATEWAY_REPLAY_CONTRACT_INVALID");
  const experiment: Experiment = values.contract === "delta" ? "delta" :
    values.contract === "supported" ? "supported" :
      values.contract === "chapter_evidence" ? "chapter_evidence" : "meaning";
  const dataset = await makeCases(experiment);
  const baselineText = experiment === "chapter_evidence"
    ? await readFile(resolve(workspace, supportedBaselinePath), "utf8") : null;
  if (baselineText !== null)
    assert(sha(baselineText) === supportedBaselineHash,
      "GATEWAY_REPLAY_SUPPORTED_BASELINE_MANIFEST_CHANGED");
  const baseline = baselineText === null ? null : JSON.parse(baselineText);
  const sourcePath = fileURLToPath(import.meta.url);
  const stagePath = fileURLToPath(new URL("../pipeline/identity-review-reconsideration.ts", import.meta.url));
  const codeHashes: Record<string, string> = {
    harness: sha(await readFile(sourcePath)), stage: sha(await readFile(stagePath)),
  };
  if (experiment !== "meaning") {
    const sources = {
      ...(experiment === "delta" ? {
        deltaCompiler: "../pipeline/identity-review-reconsideration-delta.ts",
      } : {}),
      localControls: "./identity-reconsideration-local-controls.ts",
      localTeacher: "./identity-reconsideration-local-teacher.ts",
      frozenPrefix: "./identity-reconsideration-prefix.ts",
      archiveLoader: "./identity-reconsideration-archive.ts",
      ingestChatAdapter: "../pipeline/ollama.ts",
      llmTransport: "../../../llm/src/index.ts",
      llmAudit: "../../../llm/src/audit.ts",
    };
    for (const [name, source] of Object.entries(sources))
      codeHashes[name] = sha(await readFile(fileURLToPath(new URL(source, import.meta.url))));
  }
  const out = await privateIdentityArchivePath(values.out ??
    (experiment === "delta"
      ? `.data/identity-reconsideration-20261001/delta-gateway-replay/${randomUUID()}`
      : experiment === "supported"
        ? `.data/identity-reconsideration-20261001/supported-gateway-replay/${randomUUID()}`
        : experiment === "chapter_evidence"
          ? `.data/identity-reconsideration-20261001/chapter-evidence-gateway-replay/${randomUUID()}`
        : `.data/identity-reconsideration-20260930/gateway-replay/${randomUUID()}`));
  if (!values.execute) {
    assert(!values["reviewed-manifest-hash"], "GATEWAY_REPLAY_PREPARE_REVIEW_HASH_UNEXPECTED");
    await mkdir(out, { recursive: true, mode: 0o700 });
    const prepared = [];
    for (const specimen of dataset.cases) {
      const oldBody = await captureFirstWire(gatewayConfig(specimen.input), "0", experiment);
      const newBody = await captureFirstWire(gatewayConfig(specimen.input), "1", experiment);
      const pair = experiment === "delta" ? compareDeltaArms(oldBody, newBody)
        : experiment === "supported" ? compareSupportedArms(oldBody, newBody)
        : experiment === "chapter_evidence" ? compareChapterEvidenceArms(oldBody, newBody)
        : compareArms(oldBody, newBody);
      if (baseline !== null)
        assert(baseline.prepared.find((entry: any) => entry.id === specimen.id)?.oldBodyHash === sha(oldBody),
          `GATEWAY_REPLAY_SUPPORTED_BASELINE_FIRST_WIRE_CHANGED:${specimen.id}`);
      await writeFile(resolve(out, `${specimen.id}-old-first-request.json`), oldBody,
        { flag: "wx", mode: 0o600 });
      await writeFile(resolve(out, `${specimen.id}-new-first-request.json`), newBody,
        { flag: "wx", mode: 0o600 });
      prepared.push({ id: specimen.id, ...pair,
        oldBytes: Buffer.byteLength(oldBody), newBytes: Buffer.byteLength(newBody),
        affected: specimen.scope.affected.map((item) => item.handle),
        rows: specimen.scope.rows.length, shownBlocks: specimen.scope.shownBlocks.length,
        priorOptions: specimen.scope.priorOptions.length });
    }
    const manifest = { purpose: experiment === "delta"
        ? "audit_only_partition_vs_judgment_delta" : experiment === "supported"
          ? "audit_only_partition_vs_supported_partition" : experiment === "chapter_evidence"
            ? "audit_only_supported_partition_chapter_evidence_prompt" : "bounded_read_only_full_controller_ab",
      ...(experiment !== "meaning" ? { contract: experiment,
        arms: experiment === "delta" ? { "0": "partition_open", "1": "judgment_delta" }
          : experiment === "supported" ? { "0": "partition_open", "1": "supported_partition" }
            : { "0": "supported_partition", "1": "supported_partition_chapter_evidence" },
        ...(baseline === null ? {} : { supportedBaselineManifestHash: supportedBaselineHash,
          chapterEvidencePromptChange: { oldClause: oldIdentityClause, newClause: chapterEvidenceClause } }),
        invocationScope: "one focused reconsideration call per operation; no outer turn retry envelope",
        reviewedControlCriteria: dataset.cases.filter((specimen) => specimen.expectedGroups !== null)
          .map((specimen) => ({ id: specimen.id, entityGroups: specimen.expectedGroups,
            requiredNonreflexiveRelations: specimen.expectedRowPairs?.filter((encoded) => {
              const [subject, endpoint] = JSON.parse(encoded) as [string, string];
              return subject !== endpoint;
            }) ?? [],
            ...(experiment === "supported" || experiment === "chapter_evidence" ? {
              requireExactDirectedNonreflexivePairSet: true,
              extraPairsDisposition: "manual_semantic_review",
              endpointProseDisposition: "manual_source_review",
            } : {}) })) } : {}), provider: "vercel-ai-gateway",
      model, reasoning: "none", presentation: "inline", repetitionsPerCaseArm: 3,
      plannedOperations: dataset.cases.length * 2 * 3, maxHttpRequests: maxRequests,
      traffic: "not_dispatched", hashes: dataset.hashes, codeHashes,
      archiveIntegrity: dataset.archiveIntegrity, archiveCoverage: dataset.archiveCoverage,
      sourceBlockHashes: dataset.sourceBlockHashes, provenanceGaps: dataset.provenanceGaps,
      limitations: ["The real r32 trigger is an unaccepted proposal, not semantic gold",
        "No global p46/p47 identity label is asserted",
        "The 25 future r33-r57 original receipts are unavailable",
        "Archived historian snapshots are query-specific; gaps are recorded",
        "Synthetic controls have explicit source and chapter-5 prior occurrences",
        ...(experiment !== "meaning" ? [
          "Each operation calls the focused owner once; production outer retries are not exercised",
          "The supplemental s3 source leaves its sender unresolved between two existing prior identities",
          "The s3 chapter-5 prior occurrences are constructed synthetic fixture records from frozen prior factText, not archived production",
          "The packet contains no expected response or correctness label",
          ...(experiment === "supported" || experiment === "chapter_evidence" ? [
            ...(experiment === "supported" ? [
              "Both arms have byte-identical initial requests; only controller acceptance differs",
            ] : []),
            "Strict directed nonreflexive pair equality detects extras and omissions; an extra pair needs manual semantic review before being called an error",
            "Endpoint wording and rationale require separate manual source review; relational scoring is not a semantic certificate",
          ] : []),
          ...(experiment === "chapter_evidence" ? [
            "Only the one frozen identity prompt clause changes; schema, packet, tools and transport are byte-identical",
          ] : [])] : [])],
      prepared };
    const manifestText = JSON.stringify(manifest);
    await writeFile(resolve(out, "manifest.json"), manifestText,
      { flag: "wx", mode: 0o600 });
    process.stdout.write(`${JSON.stringify({ out, manifestHash: sha(manifestText),
      plannedOperations: manifest.plannedOperations, maxHttpRequests: maxRequests,
      hashes: dataset.hashes, codeHashes, prepared })}\n`);
    return;
  }
  assert(values.out && values["reviewed-manifest-hash"],
    "GATEWAY_REPLAY_REVIEWED_PREPARATION_REQUIRED");
  const manifestText = await readFile(resolve(out, "manifest.json"), "utf8");
  assert(sha(manifestText) === values["reviewed-manifest-hash"],
    "GATEWAY_REPLAY_REVIEWED_MANIFEST_CHANGED");
  const manifest = JSON.parse(manifestText);
  assert(JSON.stringify(manifest.hashes) === JSON.stringify(dataset.hashes) &&
    JSON.stringify(manifest.codeHashes) === JSON.stringify(codeHashes) &&
    manifest.maxHttpRequests === maxRequests && manifest.model === model &&
    manifest.presentation === "inline" && manifest.traffic === "not_dispatched" &&
    (experiment === "meaning" ? !manifest.contract : manifest.contract === experiment) &&
    (baseline === null || manifest.supportedBaselineManifestHash === supportedBaselineHash),
  "GATEWAY_REPLAY_PREPARED_INPUT_CHANGED");
  for (const specimen of dataset.cases) {
    const frozen = manifest.prepared.find((entry: any) => entry.id === specimen.id);
    assert(frozen && frozen.oldBodyHash === sha(await captureFirstWire(gatewayConfig(specimen.input), "0", experiment)) &&
      frozen.newBodyHash === sha(await captureFirstWire(gatewayConfig(specimen.input), "1", experiment)),
    `GATEWAY_REPLAY_FIRST_REQUEST_CHANGED:${specimen.id}`);
  }
  assert(typeof getConfig().AI_GATEWAY_API_KEY === "string", "GATEWAY_REPLAY_API_KEY_MISSING");
  const runOut = await privateIdentityArchivePath(`${out}/runs/${randomUUID()}`);
  await mkdir(runOut, { recursive: true, mode: 0o700 });
  const guard = installGatewayOnlyFetch(false, maxRequests);
  const summaries: unknown[] = [];
  try {
    for (const specimen of dataset.cases) for (const arm of ["0", "1"] as const)
      for (let repeat = 0; repeat < 3; repeat++) {
        if (guard.summary().attempts >= maxRequests) break;
        specimen.historian.invocations.length = 0;
        specimen.historian.gaps.length = 0;
        const sessionId = randomUUID();
        const stdout: string[] = [];
        const originalWrite = process.stdout.write.bind(process.stdout);
        let result: Awaited<ReturnType<typeof reconsiderIdentityComponents>> | null = null;
        let failure: string | null = null;
        const before = guard.summary().attempts;
        process.stdout.write = ((chunk: string | Uint8Array) => {
          stdout.push(String(chunk)); return true;
        }) as typeof process.stdout.write;
        try {
          result = await auditScope({ enabled: true, directory: resolve(runOut, "model-audit"),
            sessionId, context: { book: "LOTM_or_synthetic_control", chapter: 19,
              command: "identity-reconsideration-gateway-replay" } }, async () => {
            auditRecord("gateway_replay_operation", { caseId: specimen.id, arm, repeat,
              hashes: dataset.hashes, codeHashes, model, reasoning: "none",
              presentation: "inline", experiment, maxHttpRequests: maxRequests });
            return experiment === "meaning"
              ? reconsiderIdentityComponents(gatewayConfig(specimen.input), "inline",
                arm === "1" ? "bounded" : "open")
              : reconsiderIdentityComponents(gatewayConfig(specimen.input), "inline", "open",
                experiment === "chapter_evidence"
                  ? arm === "0" ? "partition_supported" : "partition_supported_chapter_evidence"
                  : arm === "0" ? "partition" : experiment === "delta" ? "delta" : "partition_supported");
          });
        } catch (error) { failure = error instanceof Error ? error.message : String(error); }
        finally { process.stdout.write = originalWrite; }
        const actualGroups = result ? canonicalGroups(result.groups) : null;
        const actualRowPairs = result ? canonicalRowPairs(gatewayConfig(specimen.input),
          result.groups, result.comparisons) : null;
        const expectedNonReflexivePairs = specimen.expectedRowPairs?.filter((encoded) => {
          const [subject, endpoint] = JSON.parse(encoded) as [string, string];
          return subject !== endpoint;
        }) ?? null;
        const actualNonReflexivePairs = actualRowPairs?.filter((encoded) => {
          const [subject, endpoint] = JSON.parse(encoded) as [string, string];
          return subject !== endpoint;
        }) ?? null;
        const requiredPairsPresent = expectedNonReflexivePairs === null ? null :
          actualNonReflexivePairs !== null && expectedNonReflexivePairs.every((pair) =>
            actualNonReflexivePairs.includes(pair));
        const nonreflexivePairExactMatch = expectedNonReflexivePairs === null ? null :
          JSON.stringify(actualNonReflexivePairs) === JSON.stringify(expectedNonReflexivePairs);
        const missingNonreflexivePairs = expectedNonReflexivePairs?.filter((pair) =>
          !actualNonReflexivePairs?.includes(pair)) ?? null;
        const extraNonreflexivePairs = expectedNonReflexivePairs === null ||
          actualNonReflexivePairs === null ? null : actualNonReflexivePairs.filter((pair) =>
            !expectedNonReflexivePairs.includes(pair));
        const operationTrace = result?.trace ?? failureTrace(stdout);
        const finals = allFinalMetrics(operationTrace,
          specimen.scope.affected.map((item) => item.handle));
        const partitionMatch = specimen.expectedGroups === null ? null :
          JSON.stringify(actualGroups) === JSON.stringify(specimen.expectedGroups);
        const record = { caseId: specimen.id, arm, repeat, sessionId,
          outcome: failure ?? "completed", httpRequests: guard.summary().attempts - before,
          firstFinal: finals[0] ?? { status: "no_content_final" },
          lastFinal: finals.at(-1) ?? { status: "no_content_final" },
          allFinals: finals,
          partitionMatch,
          requiredPairsPresent,
          nonreflexivePairExactMatch, missingNonreflexivePairs, extraNonreflexivePairs,
          actualNonreflexivePairs: actualNonReflexivePairs,
          expectedNonreflexivePairs: expectedNonReflexivePairs,
          endpointProseReview: experiment === "supported" || experiment === "chapter_evidence"
            ? "pending_manual_source_review" : null,
          rowPairExactMatch: specimen.expectedRowPairs === null ? null :
            JSON.stringify(actualRowPairs) === JSON.stringify(specimen.expectedRowPairs),
          actualGroups, expectedGroups: specimen.expectedGroups,
          actualRowPairs, expectedRowPairs: specimen.expectedRowPairs,
          response: result?.response ?? null, trace: operationTrace,
          historianInvocations: specimen.historian.invocations,
          historianGaps: specimen.historian.gaps, privateStdout: stdout,
          httpReceipts: guard.summary().receipts.slice(before) };
        await writeFile(resolve(runOut, `${specimen.id}-${arm}-${repeat}.json`),
          JSON.stringify(record), { flag: "wx", mode: 0o600 });
        summaries.push({ caseId: specimen.id, arm, repeat, outcome: record.outcome,
          httpRequests: record.httpRequests, firstFinal: record.firstFinal,
          lastFinal: record.lastFinal, partitionMatch, requiredPairsPresent,
          nonreflexivePairExactMatch,
          missingNonreflexivePairCount: missingNonreflexivePairs?.length ?? null,
          extraNonreflexivePairCount: extraNonreflexivePairs?.length ?? null,
          historianGaps: specimen.historian.gaps.length });
      }
  } finally { guard.restore(); }
  const summary = { runOut, model, reasoning: "none", presentation: "inline",
    experiment, invocationScope: "one focused reconsideration call per operation",
    maxHttpRequests: maxRequests, requestsSent: guard.summary().attempts,
    capReached: guard.summary().attempts >= maxRequests,
    operationsAttempted: summaries.length, summaries };
  await writeFile(resolve(runOut, "summary.json"), JSON.stringify(summary),
    { flag: "wx", mode: 0o600 });
  process.stdout.write(`${JSON.stringify(summary)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((error) => { process.stderr.write(`${error instanceof Error ? error.message : error}\n`); process.exitCode = 1; });
