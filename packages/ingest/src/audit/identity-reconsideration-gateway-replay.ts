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
const expectedHashes = {
  fixture: "dbefa7b7a53ddf014cb0ad2b26332e2add2c0239c1da521d43fcae7c852d6035",
  cases: "e7d32d7ba0e6ebc0347bf7956a7416a4cc68256f20cd3b5c88c26cdbd9225617",
  overlay: "d3d0b7dc97fdcc076649331da334aef7d2362e2b2e54f0253096aa00f332c432",
};
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const stopPrepare = "GATEWAY_REPLAY_PREPARED_NO_SEND";
const stopCap = "GATEWAY_REPLAY_HTTP_CAP_REACHED";
type Arm = "0" | "1";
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
  return { status: "parsed", contentHash: sha(event.content),
    meaningsComplete: complete, suppliedMeaningHandles: supplied };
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

async function makeCases(): Promise<{ cases: ReplayCase[]; hashes: Record<string, string>;
  archiveIntegrity: string; archiveCoverage: string; sourceBlockHashes: unknown[];
  provenanceGaps: unknown[] }> {
  const [fixtureBytes, casesBytes, expectedBytes, overlayBytes, archive] = await Promise.all([
    readFile(resolve(workspace, fixturePath)), readFile(resolve(workspace, casesPath)),
    readFile(resolve(workspace, expectedPath)), readFile(resolve(workspace, overlayPath)),
    loadIdentityReconsiderationArchive(archivePath),
  ]);
  const hashes = { fixture: sha(fixtureBytes), cases: sha(casesBytes),
    expected: sha(expectedBytes), overlay: sha(overlayBytes) };
  for (const [name, hash] of Object.entries(expectedHashes))
    assert(hashes[name as keyof typeof hashes] === hash, `GATEWAY_REPLAY_${name.toUpperCase()}_HASH_CHANGED`);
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
  return { cases: [{ id: "ch19-r32", input: realInput, scope: realScope,
      expectedGroups: null, expectedRowPairs: null,
      historian: { invocations: frozen.invocations, gaps: frozen.gaps } }, ...controls],
    hashes, archiveIntegrity: archive.verification.integrity,
    archiveCoverage: archive.verification.coverage,
    sourceBlockHashes: prefix.blocks.map((block) => ({ id: block.id, sha256: sha(block.text) })),
    provenanceGaps: prefix.provenanceGaps };
}

async function captureFirstWire(input: ReconsiderationInput, arm: Arm) {
  const guard = installGatewayOnlyFetch(true, 1);
  const originalWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (() => true) as typeof process.stdout.write;
  try {
    await auditScope({ enabled: false }, () => reconsiderIdentityComponents(input, "inline",
      arm === "1" ? "bounded" : "open"));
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
    "reviewed-manifest-hash": { type: "string" },
    "max-http-requests": { type: "string" },
  } });
  const maxRequests = Number(values["max-http-requests"] ?? "192");
  assert(Number.isSafeInteger(maxRequests) && maxRequests >= 1 && maxRequests <= 192,
    "GATEWAY_REPLAY_HTTP_CAP_INVALID");
  const dataset = await makeCases();
  const sourcePath = fileURLToPath(import.meta.url);
  const stagePath = fileURLToPath(new URL("../pipeline/identity-review-reconsideration.ts", import.meta.url));
  const codeHashes = { harness: sha(await readFile(sourcePath)), stage: sha(await readFile(stagePath)) };
  const out = await privateIdentityArchivePath(values.out ??
    `.data/identity-reconsideration-20260930/gateway-replay/${randomUUID()}`);
  if (!values.execute) {
    assert(!values["reviewed-manifest-hash"], "GATEWAY_REPLAY_PREPARE_REVIEW_HASH_UNEXPECTED");
    await mkdir(out, { recursive: true, mode: 0o700 });
    const prepared = [];
    for (const specimen of dataset.cases) {
      const oldBody = await captureFirstWire(gatewayConfig(specimen.input), "0");
      const newBody = await captureFirstWire(gatewayConfig(specimen.input), "1");
      const pair = compareArms(oldBody, newBody);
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
    const manifest = { purpose: "bounded_read_only_full_controller_ab", provider: "vercel-ai-gateway",
      model, reasoning: "none", presentation: "inline", repetitionsPerCaseArm: 3,
      plannedOperations: dataset.cases.length * 2 * 3, maxHttpRequests: maxRequests,
      traffic: "not_dispatched", hashes: dataset.hashes, codeHashes,
      archiveIntegrity: dataset.archiveIntegrity, archiveCoverage: dataset.archiveCoverage,
      sourceBlockHashes: dataset.sourceBlockHashes, provenanceGaps: dataset.provenanceGaps,
      limitations: ["The real r32 trigger is an unaccepted proposal, not semantic gold",
        "No global p46/p47 identity label is asserted",
        "The 25 future r33-r57 original receipts are unavailable",
        "Archived historian snapshots are query-specific; gaps are recorded",
        "Synthetic controls have explicit source and chapter-5 prior occurrences"],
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
    manifest.presentation === "inline" && manifest.traffic === "not_dispatched",
  "GATEWAY_REPLAY_PREPARED_INPUT_CHANGED");
  for (const specimen of dataset.cases) {
    const frozen = manifest.prepared.find((entry: any) => entry.id === specimen.id);
    assert(frozen && frozen.oldBodyHash === sha(await captureFirstWire(gatewayConfig(specimen.input), "0")) &&
      frozen.newBodyHash === sha(await captureFirstWire(gatewayConfig(specimen.input), "1")),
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
              presentation: "inline", maxHttpRequests: maxRequests });
            return reconsiderIdentityComponents(gatewayConfig(specimen.input), "inline",
              arm === "1" ? "bounded" : "open");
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
        const requiredPairsPresent = expectedNonReflexivePairs === null ? null :
          actualRowPairs !== null && expectedNonReflexivePairs.every((pair) => actualRowPairs.includes(pair));
        const record = { caseId: specimen.id, arm, repeat, sessionId,
          outcome: failure ?? "completed", httpRequests: guard.summary().attempts - before,
          firstFinal: firstFinalMetrics(result?.trace ?? failureTrace(stdout),
            specimen.scope.affected.map((item) => item.handle)),
          partitionMatch: specimen.expectedGroups === null ? null :
            JSON.stringify(actualGroups) === JSON.stringify(specimen.expectedGroups),
          requiredPairsPresent,
          rowPairExactMatch: specimen.expectedRowPairs === null ? null :
            JSON.stringify(actualRowPairs) === JSON.stringify(specimen.expectedRowPairs),
          actualGroups, expectedGroups: specimen.expectedGroups,
          actualRowPairs, expectedRowPairs: specimen.expectedRowPairs,
          response: result?.response ?? null, trace: result?.trace ?? null,
          historianInvocations: specimen.historian.invocations,
          historianGaps: specimen.historian.gaps, privateStdout: stdout,
          httpReceipts: guard.summary().receipts.slice(before) };
        await writeFile(resolve(runOut, `${specimen.id}-${arm}-${repeat}.json`),
          JSON.stringify(record), { flag: "wx", mode: 0o600 });
        summaries.push({ caseId: specimen.id, arm, repeat, outcome: record.outcome,
          httpRequests: record.httpRequests, firstFinal: record.firstFinal,
          partitionMatch: record.partitionMatch, requiredPairsPresent,
          historianGaps: specimen.historian.gaps.length });
      }
  } finally { guard.restore(); }
  const summary = { runOut, model, reasoning: "none", presentation: "inline",
    maxHttpRequests: maxRequests, requestsSent: guard.summary().attempts,
    capReached: guard.summary().attempts >= maxRequests,
    operationsAttempted: summaries.length, summaries };
  await writeFile(resolve(runOut, "summary.json"), JSON.stringify(summary),
    { flag: "wx", mode: 0o600 });
  process.stdout.write(`${JSON.stringify(summary)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((error) => { process.stderr.write(`${error instanceof Error ? error.message : error}\n`); process.exitCode = 1; });
