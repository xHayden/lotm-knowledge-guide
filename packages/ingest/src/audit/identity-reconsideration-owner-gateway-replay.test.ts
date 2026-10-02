/** Explicit opt-in audit replay. Normal test runs skip all private/model work. */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, inject, it, vi } from "vitest";
import { auditRecord, auditScope } from "@lotm/llm/audit";
import { getConfig } from "../config";
import type { IngestionConfig } from "../config";
import type { Historian } from "../pipeline/historian";
import { buildDraftChapterAssignmentDecisions, type ChapterAssignmentReviewItem } from "../pipeline/identity-review";
import { reviewIdentityComparisons } from "../pipeline/identity-review-comparisons";
import { loadIdentityReconsiderationArchive, privateIdentityArchivePath } from "./identity-reconsideration-archive";
import { reconstructAcceptedPrefix, type FrozenIdentityFixture } from "./identity-reconsideration-prefix";
import { archivedPriorEvidence, frozenHistorian } from "./identity-reconsideration-local-teacher";
import { makeCases } from "./identity-reconsideration-gateway-replay";

const seam = vi.hoisted(() => ({
  arm: "production" as "production" | "candidate",
  allowedReconsiderationHandles: ["r32"],
  chat: null as null | ((actual: (...args: any[]) => Promise<any>, args: any[]) => Promise<any>),
  reconsider: null as null | ((input: any, result: any) => void),
}));
vi.mock("../pipeline/ollama", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../pipeline/ollama")>();
  return { ...actual, structuredAgentChat: (...args: any[]) =>
    seam.chat ? seam.chat(actual.structuredAgentChat as (...args: any[]) => Promise<any>, args)
      : (actual.structuredAgentChat as (...args: any[]) => Promise<any>)(...args) };
});
vi.mock("../pipeline/identity-review-reconsideration", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../pipeline/identity-review-reconsideration")>();
  return { ...actual, reconsiderIdentityComponents: async (input: any, ...args: any[]) => {
    if (!seam.allowedReconsiderationHandles.includes(input.current?.handle))
      throw new Error("OWNER_REPLAY_EARLY_RECONSIDERATION");
    const result = seam.arm === "candidate"
      ? await actual.reconsiderIdentityComponents(input, "inline", "open",
        "partition_supported_chapter_evidence", "row_coordinates")
      : await (actual.reconsiderIdentityComponents as any)(input, ...args);
    seam.reconsider?.(input, result);
    return result;
  } };
});

const workspace = fileURLToPath(new URL("../../../../", import.meta.url));
const fixturePath = ".data/identity-reconsideration-20260930/ch19-fixture-v3/fixture.json";
const archivePath = ".data/identity-reconsideration-20260930/ch19-archived-trail";
const fixtureHash = "dbefa7b7a53ddf014cb0ad2b26332e2add2c0239c1da521d43fcae7c852d6035";
const gatewayUrl = "https://ai-gateway.vercel.sh/v1/chat/completions";
const model = "openai/gpt-6-luna";
const stopPrepare = "OWNER_REPLAY_FIRST_R32_REQUEST_CAPTURED_NO_SEND";
const stopBoundary = "OWNER_REPLAY_R33_BOUNDARY_CAPTURED_NO_SEND";
const maxHttpCeiling = 192;
const isolatedFile = "src/audit/identity-reconsideration-owner-gateway-replay.test.ts";
declare module "vitest" {
  export interface ProvidedContext {
    ownerGatewayIsolatedRunner: { version: number; file: string; testTimeout: number };
  }
}
const sha = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
function isolatedRunner() {
  const marker = inject("ownerGatewayIsolatedRunner");
  check(marker?.version === 1 && marker.file === isolatedFile && marker.testTimeout === 3_600_000,
  "EXPLICIT_ISOLATED_TEST_CONFIG_REQUIRED");
  return marker;
}
function check(value: unknown, code: string): asserts value {
  if (!value) throw new Error(`OWNER_REPLAY_${code}`);
}
type Ref = { hash: string; bytes: number };
type Exchange = { turn: string; requestId: string; responseId: string; sequence: number;
  body: string; bodyHash: string; raw: Uint8Array; rawHash: string; status: number; statusText: string };
type Prefix = { handle: string; exchanges: Exchange[]; trace: any[]; result: any;
  tools: Array<{ phase: string; toolName: string; arguments: unknown; result: unknown }> };
type Loaded = { fixture: FrozenIdentityFixture & { parentInput: FrozenIdentityFixture["parentInput"] & {
  draftDecisions: any[]; designationScope?: boolean } };
  archive: Awaited<ReturnType<typeof loadIdentityReconsiderationArchive>>;
  prefix: Prefix[]; firstR32Body: string; archiveManifestHash: string; sourceBlockHashes: unknown[];
  rawLineage: Array<{ turn: string; requestId: string; responseId: string; sequence: number;
    bodyHash: string; rawHash: string; rawBytes: number }> };

async function loadFrozenPrefix(): Promise<Loaded> {
  const [fixtureBytes, archiveManifestBytes, archive] = await Promise.all([
    readFile(resolve(workspace, fixturePath)),
    readFile(resolve(workspace, archivePath, "manifest.json")),
    loadIdentityReconsiderationArchive(archivePath),
  ]);
  check(sha(fixtureBytes) === fixtureHash && archive.verification.integrity === "verified" &&
    archive.verification.coverage === "recorded" && archive.verification.gaps.length === 0,
  "ARCHIVE_INTEGRITY_INVALID");
  const fixture = JSON.parse(fixtureBytes.toString("utf8")) as Loaded["fixture"];
  check(fixture.turns.length === 33 && fixture.parentInput.assignments.length === 58 &&
    fixture.parentInput.source.length === 62 && archive.turns.length === 33,
  "FROZEN_SCOPE_CHANGED");
  const responseByRequest = new Map([...archive.records.values()]
    .filter(({ record }) => record.type === "response")
    .map((entry) => [entry.payload.requestId as string, entry]));
  const rawLineage: Loaded["rawLineage"] = [];
  const prefix: Prefix[] = [];
  for (let index = 0; index < 32; index++) {
    const turn = archive.turns[index]!;
    const original = fixture.turns[index]!;
    check(turn.handle === `r${index}` && original.handle === turn.handle && original.output,
      `TURN_MISSING:${index}`);
    const exchanges: Exchange[] = [];
    for (const request of turn.requests) {
      const requestPayload = archive.records.get(request.id)?.payload;
      const response = responseByRequest.get(request.id);
      const rawRef = response?.payload.raw as Ref | undefined;
      check(requestPayload?.endpoint === gatewayUrl && typeof requestPayload.body === "string" &&
        response?.payload.complete === true && rawRef && /^[a-f0-9]{64}$/.test(rawRef.hash),
      `RAW_EXCHANGE_MISSING:${turn.handle}:${request.id}`);
      const raw = await readFile(resolve(archive.bundle, "blobs", rawRef.hash));
      check(sha(requestPayload.body) === request.bodyHash &&
        Buffer.byteLength(requestPayload.body) === request.bodyBytes &&
        raw.length === rawRef.bytes && sha(raw) === rawRef.hash,
      `RAW_EXCHANGE_HASH_CHANGED:${turn.handle}:${request.id}`);
      exchanges.push({ turn: turn.handle, requestId: request.id, responseId: response.record.id,
        sequence: request.sequence, body: requestPayload.body, bodyHash: request.bodyHash,
        raw, rawHash: rawRef.hash, status: response.payload.status,
        statusText: response.payload.statusText });
      rawLineage.push({ turn: turn.handle, requestId: request.id, responseId: response.record.id,
        sequence: request.sequence, bodyHash: request.bodyHash, rawHash: rawRef.hash,
        rawBytes: raw.length });
    }
    check(exchanges.length === (original as any).requests.length &&
      exchanges[0]?.bodyHash === (original as any).initialWire.bodyHash,
    `EXCHANGE_COUNT_CHANGED:${turn.handle}`);
    const trace = (original.output as any).trace as any[];
    check(Array.isArray(trace) && trace.filter((event) => event.phase === "assistant").length === exchanges.length,
      `ASSISTANT_COUNT_CHANGED:${turn.handle}`);
    prefix.push({ handle: turn.handle, exchanges, trace, result: original.output!.result,
      tools: trace.filter((event) => event.phase === "tool_result") });
  }
  check(rawLineage.length === 159, "PREFIX_REQUEST_COUNT_CHANGED");
  const r32First = archive.records.get(archive.turns[32]!.requests[0]!.id)?.payload.body;
  check(typeof r32First === "string", "R32_FIRST_REQUEST_MISSING");
  return { fixture, archive, prefix, firstR32Body: r32First,
    archiveManifestHash: sha(archiveManifestBytes), rawLineage,
    sourceBlockHashes: fixture.parentInput.source.map((block) => ({ id: block.id, hash: sha(block.text) })) };
}

function restoreOriginalCatalog(loaded: Loaded) {
  const reconstructed = reconstructAcceptedPrefix(loaded.fixture);
  const { items } = reconstructed;
  check(items.length === 58, "CATALOG_LENGTH_CHANGED");
  for (const [index, item] of items.entries()) {
    const currentTargets = items.filter((candidate) => candidate !== item).map((candidate) => [candidate.handle, {
      kind: "current_referent", handle: candidate.handle, referentHandle: candidate.handle,
      name: candidate.assignment.entity.preferredName,
      nameKind: candidate.assignment.entity.nameKind ?? "provisional",
      objectKind: candidate.assignment.entity.kind,
    }] as const);
    item.targets = new Map([...currentTargets, ...item.targets] as any) as ChapterAssignmentReviewItem["targets"];
    if (index > 32) continue; // Future prior receipts are not in the archive.
    const shown = index < 32 ? loaded.prefix[index]!.exchanges[0]!.body : loaded.firstR32Body;
    const packet = JSON.parse(JSON.parse(shown).messages[1].content);
    const own = loaded.fixture.turns[index]!.input.candidateBindings;
    const originalHandle = (candidateHandle: string) => {
      const binding = own.find((candidate) => candidate.candidateHandle === candidateHandle);
      check(binding?.priorCardSource?.referentHandle === item.handle,
        `DISTINCTION_RECEIPT_UNAVAILABLE:${item.handle}`);
      return binding.priorCardSource.candidateHandle;
    };
    item.assignment.reviewedDistinctions = (packet.priorReviewedDistinctions?.pairs ?? []).map((pair: any) => ({
      leftCandidateHandle: originalHandle(pair.leftCandidate),
      rightCandidateHandle: originalHandle(pair.rightCandidate),
      chapter: pair.chapter, recordId: pair.recordId, status: pair.status,
    }));
  }
  return reconstructed;
}

class ReplayGap extends Error {
  constructor(readonly coordinate: string, readonly expected: string | null,
    readonly actual: string | null) {
    super(`OWNER_REPLAY_GAP:${coordinate}:expected=${expected}:actual=${actual}`);
  }
}
function equal(coordinate: string, expected: unknown, actual: unknown) {
  const left = JSON.stringify(expected), right = JSON.stringify(actual);
  if (left !== right) throw new ReplayGap(coordinate,
    left === undefined ? null : sha(left), right === undefined ? null : sha(right));
}
function matchingRequest(body: string) {
  let parsed: any;
  try { parsed = JSON.parse(body); } catch { throw new ReplayGap("request:json", null, sha(body)); }
  if (!(parsed.model === model && parsed.reasoning?.effort === "none" &&
    parsed.providerOptions?.gateway?.disallowPromptTraining === true &&
    parsed.temperature === 0 && parsed.stream === false))
    throw new ReplayGap("request:transport_contract", sha(JSON.stringify({ model,
      reasoning: "none", temperature: 0, stream: false, disallowPromptTraining: true })),
    sha(body));
  return parsed;
}
function gatewayConfig(input: IngestionConfig, prepare: boolean, historical: boolean): IngestionConfig {
  return { ...input, LLM_CHAT_PROVIDER: "vercel-ai-gateway", AI_GATEWAY_MODEL: model,
    AI_GATEWAY_REASONING_EFFORT: "none", AI_GATEWAY_STREAM: "0",
    AI_GATEWAY_API_KEY: prepare ? "offline-capture-only" : input.AI_GATEWAY_API_KEY,
    IDENTITY_REVIEW_COMPARISONS: "1", IDENTITY_REVIEW_RECONSIDERATION: "1",
    SEMANTIC_REVIEW_FAIL_CLOSED: "1", IDENTITY_REVIEW_EXACT_WORD_COMPARISONS: "1",
    IDENTITY_REVIEW_COMPACT_DIFFERENCES: "1", IDENTITY_REVIEW_TOOL_SCOPES: "1",
    IDENTITY_REVIEW_PERSISTENT_CONTEXT: "1", CONTENT_FINAL_PHASE_RESERVE: "1",
    // DS0 is the current rollback-compatible builder for the archived packet;
    // the historical parent recorded DS=true. This is not a current-default gate.
    IDENTITY_REVIEW_DESIGNATION_SCOPE: historical ? "0" : "1" } as IngestionConfig;
}

type Specimen = { id: string; kind: "real" | "control"; input: Parameters<typeof reviewIdentityComparisons>[0];
  historianInvocations: unknown[]; historianGaps: unknown[]; expectedGroups: unknown };
function realSpecimen(loaded: Loaded, prepare: boolean): Specimen {
  const reconstructed = restoreOriginalCatalog(loaded);
  const frozen = frozenHistorian(archivedPriorEvidence(loaded.archive));
  return { id: "ch19-r32", kind: "real", expectedGroups: null,
    historianInvocations: frozen.invocations, historianGaps: frozen.gaps,
    input: { config: gatewayConfig(getConfig(), prepare, true), chapter: 19,
      items: reconstructed.items, blocks: reconstructed.blocks,
      draftDecisions: loaded.fixture.parentInput.draftDecisions,
      historian: frozen.historian, priorObjectHandle: (target) => target.handle } };
}
function controlSpecimens(prepare: boolean) {
  return makeCases("chapter_evidence").then((dataset) => ({ dataset,
    specimens: dataset.cases.filter((entry) => entry.id !== "ch19-r32").map((entry): Specimen => {
      const items = [...new Map(entry.input.groups.flatMap((group) => group.members.map((member) =>
        [member.item.handle, member.item] as const)).concat([[entry.input.current.handle,
          entry.input.current] as const])).values()].sort((a, b) => a.handle.localeCompare(b.handle));
      check(items.length === 2 && items[0]?.handle === "r0" && items[1]?.handle === "r1",
        `CONTROL_ITEMS_CHANGED:${entry.id}`);
      return { id: entry.id, kind: "control", expectedGroups: entry.expectedGroups,
        historianInvocations: entry.historian.invocations, historianGaps: entry.historian.gaps,
        input: { config: gatewayConfig(entry.input.config, prepare, false), chapter: entry.input.chapter,
          items, blocks: entry.input.blocks, draftDecisions: buildDraftChapterAssignmentDecisions(items),
          historian: entry.input.historian, priorObjectHandle: entry.input.priorObjectHandle } };
    }) }));
}

type Traffic = { actual: number; receipts: Array<Record<string, unknown>> };
async function runOne(specimen: Specimen, loaded: Loaded, arm: "production" | "candidate",
  prepare: boolean, traffic: Traffic, firstReviewedBody: string | null,
  auditDirectory?: string) {
  seam.arm = arm;
  seam.allowedReconsiderationHandles = specimen.kind === "real" ? ["r32"] :
    specimen.input.items.map((item) => item.handle);
  specimen.historianInvocations.length = 0;
  specimen.historianGaps.length = 0;
  const originalFetch = globalThis.fetch;
  const originalWrite = process.stdout.write.bind(process.stdout);
  const stdout: string[] = [];
  let prefixIndex = 0, prefixRequestIndex = 0, prefixToolIndex = 0;
  let activePrefix: Prefix | null = null;
  let gap: ReplayGap | null = null;
  let firstBody: string | null = null;
  let boundary: Record<string, unknown> | null = null;
  let reconsidered: any = null;
  let prefixInjected = 0;
  const trafficBefore = traffic.actual;
  const receiptsBefore = traffic.receipts.length;
  const latch = (error: ReplayGap): never => { gap ??= error; throw gap; };
  const verify = (coordinate: string, expected: unknown, actual: unknown) => {
    try { equal(coordinate, expected, actual); }
    catch (error) { if (error instanceof ReplayGap) latch(error); throw error; }
  };
  seam.reconsider = (_input, result) => { reconsidered = result; };
  seam.chat = async (actual, args) => {
    const [config, schema, messages, tools, execute, options] = args;
    const packet = JSON.parse(messages[1]?.content ?? "null");
    const handle = packet?.currentReferent?.referentHandle;
    if (specimen.kind === "real" && options?.operation === "identity_review" && handle === "r33") {
      if (reconsidered) {
        const acceptedGroups = reconsidered.groups.map((group: any) => group.members.map((member: any) => ({
          designation: member.item.assignment.entity.preferredName,
          blockId: member.item.assignment.entity.blockId,
          evidenceQuote: member.item.assignment.entity.evidenceQuote,
        })));
        const shownGroups = packet.candidates.filter((candidate: any) =>
          Array.isArray(candidate.currentChapterObject)).map((candidate: any) => candidate.currentChapterObject);
        verify("r33:accepted_groups_applied", acceptedGroups, shownGroups);
      }
      boundary = { messages, tools, seed: options.seed, maxTurns: options.maxTurns,
        currentReferent: packet.currentReferent, candidates: packet.candidates,
        reviewedSourceBlockIds: packet.reviewedSourceBlocks.map((block: any) => block.id),
        chapterCatalogCount: packet.chapterCatalog.length,
        acceptedGroupsApplied: reconsidered ? true : null,
        reconsiderationTriggered: !!reconsidered };
      throw new Error(stopBoundary);
    }
    if (specimen.kind !== "real" || options?.operation !== "identity_review" ||
      typeof handle !== "string" || !/^r([0-9]|[12][0-9]|3[01])$/.test(handle))
      return actual(...args);
    const frozen = loaded.prefix[prefixIndex];
    if (!frozen || frozen.handle !== handle || activePrefix)
      return latch(new ReplayGap(`prefix:turn:${prefixIndex}`, frozen?.handle ?? null, handle));
    verify(`prefix:seed:${handle}`, 42, options.seed);
    verify(`prefix:limits:${handle}`, { maxTurns: 16, maxCallsPerToolSignature: 2,
      contentFinal: true }, { maxTurns: options.maxTurns,
      maxCallsPerToolSignature: options.maxCallsPerToolSignature,
      contentFinal: options.contentFinal });
    activePrefix = frozen;
    prefixRequestIndex = 0;
    prefixToolIndex = 0;
    const trace: unknown[] = [];
    try {
      const result = await actual(config, schema, messages, tools,
        async (name: string, toolArgs: unknown) => {
          const expected = frozen.tools[prefixToolIndex++];
          if (!expected) return latch(new ReplayGap(`prefix:tool_extra:${handle}:${name}`, null,
            sha(JSON.stringify(toolArgs))));
          verify(`prefix:tool_name:${handle}:${prefixToolIndex}`, expected.toolName, name);
          verify(`prefix:tool_args:${handle}:${prefixToolIndex}`, expected.arguments, toolArgs);
          if (name === "inspect_prior_target") return expected.result; // archived private historian result
          const produced = await execute(name, toolArgs);
          verify(`prefix:tool_result:${handle}:${prefixToolIndex}`, expected.result, produced);
          return produced;
        }, { ...options, onTrace: (event: unknown) => { trace.push(event); options.onTrace?.(event); } });
      verify(`prefix:result:${handle}`, frozen.result, result);
      verify(`prefix:trace:${handle}`, frozen.trace, trace);
      verify(`prefix:request_count:${handle}`, frozen.exchanges.length, prefixRequestIndex);
      verify(`prefix:tool_count:${handle}`, frozen.tools.length, prefixToolIndex);
      prefixIndex++;
      return result;
    } finally { activePrefix = null; }
  };
  globalThis.fetch = (async (resource: RequestInfo | URL, init?: RequestInit) => {
    if (gap) throw gap;
    const url = new URL(resource instanceof Request ? resource.url : String(resource));
    if (url.href !== gatewayUrl || init?.method !== "POST" || typeof init.body !== "string")
      return latch(new ReplayGap("fetch:non_gateway", gatewayUrl, url.href));
    const body = init.body;
    try { matchingRequest(body); }
    catch (error) { if (error instanceof ReplayGap) latch(error); throw error; }
    if (activePrefix) {
      const expected = activePrefix.exchanges[prefixRequestIndex++];
      if (!expected) return latch(new ReplayGap(`prefix:extra_request:${activePrefix.handle}`, null, sha(body)));
      if (body !== expected.body) return latch(new ReplayGap(`prefix:request:${activePrefix.handle}:${prefixRequestIndex}`,
        expected.bodyHash, sha(body)));
      prefixInjected++;
      auditRecord("owner_gateway_archived_prefix_injected", {
        caseId: specimen.id, arm, turn: activePrefix.handle, ordinal: prefixRequestIndex,
        requestId: expected.requestId, responseId: expected.responseId,
        bodyHash: expected.bodyHash, rawHash: expected.rawHash,
        injectedHistoricalResponseNotNetworkUsage: true });
      return new Response(Buffer.from(expected.raw), { status: expected.status,
        statusText: expected.statusText, headers: { "content-type": "application/json" } });
    }
    if (specimen.kind === "real" && prefixIndex !== 32)
      return latch(new ReplayGap("fresh_request_before_prefix_complete", "32", String(prefixIndex)));
    if (firstBody === null) {
      firstBody = body;
      if (!prepare && firstReviewedBody !== body)
        return latch(new ReplayGap(`first_fresh_request:${specimen.id}:${arm}`,
          firstReviewedBody === null ? null : sha(firstReviewedBody), sha(body)));
    }
    if (prepare) throw new Error(stopPrepare);
    if (traffic.actual >= maxHttpCeiling) throw new Error("OWNER_REPLAY_ACTUAL_HTTP_CAP_REACHED");
    traffic.actual++;
    try {
      const response = await originalFetch(resource, init);
      const raw = await response.clone().text();
      let parsed: any = null;
      try { parsed = JSON.parse(raw); } catch { /* raw hash is still retained */ }
      traffic.receipts.push({ caseId: specimen.id, arm, attempt: traffic.actual,
        requestHash: sha(body), status: response.status, responseHash: sha(raw),
        responseBytes: Buffer.byteLength(raw), usage: parsed?.usage ?? null,
        providerMetadata: parsed?.providerMetadata ?? parsed?.provider_metadata ?? null,
        cost: parsed?.cost ?? null, id: parsed?.id ?? null });
      return response;
    } catch (error) {
      traffic.receipts.push({ caseId: specimen.id, arm, attempt: traffic.actual,
        requestHash: sha(body), failure: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }) as typeof fetch;
  process.stdout.write = ((chunk: string | Uint8Array) => { stdout.push(String(chunk)); return true; }) as typeof process.stdout.write;
  let review: Awaited<ReturnType<typeof reviewIdentityComparisons>> | null = null;
  let failure: unknown = null;
  try {
    review = await auditScope(auditDirectory
      ? { enabled: true, directory: auditDirectory, sessionId: randomUUID(),
        context: { command: "identity-reconsideration-owner-gateway-replay", chapter: 19,
          book: specimen.kind === "real" ? "LOTM_frozen_prefix" : "synthetic_control" } }
      : { enabled: false }, async () => {
        if (auditDirectory) auditRecord("owner_gateway_replay_operation", {
          caseId: specimen.id, arm, prefixResponsesHistoricalNonTraffic: specimen.kind === "real" ? 159 : 0,
          actualGatewayReceiptsAreSoleNewTrafficAndCostAuthority: true });
        return reviewIdentityComparisons(specimen.input);
      });
  } catch (error) { failure = error; }
  finally {
    seam.chat = null;
    seam.reconsider = null;
    globalThis.fetch = originalFetch;
    process.stdout.write = originalWrite;
  }
  if (gap) throw gap;
  if (specimen.kind === "real") {
    equal(`prefix:all_turns:${arm}`, 32, prefixIndex);
    equal(`prefix:all_raw:${arm}`, 159, prefixInjected);
  }
  if (prepare) check(firstBody !== null && traffic.actual === trafficBefore,
    `PREPARE_DID_NOT_CAPTURE:${specimen.id}:${arm}`);
  return { caseId: specimen.id, kind: specimen.kind, arm,
    outcome: failure instanceof Error ? failure.message : failure ? String(failure) : "completed",
    firstBody, firstBodyHash: firstBody === null ? null : sha(firstBody),
    prefixInjectedHistoricalResponses: prefixInjected,
    actualHttpRequests: traffic.actual - trafficBefore,
    actualGatewayReceipts: traffic.receipts.slice(receiptsBefore),
    actualGatewayReceiptsAreSoleNewTrafficAndCostAuthority: true,
    r33Boundary: boundary, reconsidered: reconsidered ? { response: reconsidered.response,
      groups: reconsidered.groups.map((group: any) => ({ members: group.members.map((member: any) => member.item.handle),
        priorKey: group.prior?.key ?? null, createNew: group.createNew })),
      acceptedComparisons: reconsidered.comparisons, trace: reconsidered.trace } : null,
    review, historianInvocations: [...specimen.historianInvocations],
    historianGaps: [...specimen.historianGaps], privateStdout: stdout };
}

function decisionGroups(specimen: Specimen, review: Awaited<ReturnType<typeof reviewIdentityComparisons>> | null) {
  if (!review) return null;
  const decisions = new Map(review.review.decisions.map((row) => [row.referentHandle, row]));
  const priors = new Set(specimen.input.items.flatMap((item) => [...item.targets.values()]
    .filter((target) => target.kind === "prior_candidate").map((target) => target.handle)));
  const rootOf = (handle: string, seen = new Set<string>()): string => {
    if (seen.has(handle)) throw new Error(`OWNER_REPLAY_DECISION_CYCLE:${handle}`);
    seen.add(handle);
    const row = decisions.get(handle);
    check(row, `DECISION_MISSING:${handle}`);
    if (row.decision === "unresolved") return `unresolved:${handle}`;
    if (row.decision === "new") return `new:${handle}`;
    const target = row.targetHandle;
    check(target, `DECISION_TARGET_MISSING:${handle}`);
    return priors.has(target) ? `prior:${target}` : rootOf(target, seen);
  };
  const groups = new Map<string, string[]>();
  for (const item of specimen.input.items) {
    const key = rootOf(item.handle);
    groups.set(key, [...(groups.get(key) ?? []), item.handle]);
  }
  return [...groups.entries()].map(([key, members]) => ({
    priorKey: key.startsWith("prior:") ? key.slice(6) : null,
    createNew: key.startsWith("new:"), members: members.sort(),
  })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

async function currentCodeHashes() {
  const paths = {
    harness: fileURLToPath(import.meta.url),
    isolatedVitestConfig: fileURLToPath(new URL("./vitest.identity-owner-gateway.config.ts", import.meta.url)),
    owner: fileURLToPath(new URL("../pipeline/identity-review-comparisons.ts", import.meta.url)),
    identityReview: fileURLToPath(new URL("../pipeline/identity-review.ts", import.meta.url)),
    identityResolution: fileURLToPath(new URL("../pipeline/identity-resolution.ts", import.meta.url)),
    reconsideration: fileURLToPath(new URL("../pipeline/identity-review-reconsideration.ts", import.meta.url)),
    config: fileURLToPath(new URL("../config.ts", import.meta.url)),
    chatAdapter: fileURLToPath(new URL("../pipeline/ollama.ts", import.meta.url)),
    archiveLoader: fileURLToPath(new URL("./identity-reconsideration-archive.ts", import.meta.url)),
    prefixBuilder: fileURLToPath(new URL("./identity-reconsideration-prefix.ts", import.meta.url)),
    localHistorian: fileURLToPath(new URL("./identity-reconsideration-local-teacher.ts", import.meta.url)),
    controlBuilder: fileURLToPath(new URL("./identity-reconsideration-local-controls.ts", import.meta.url)),
    baseGatewayHarness: fileURLToPath(new URL("./identity-reconsideration-gateway-replay.ts", import.meta.url)),
    llmTransport: fileURLToPath(new URL("../../../llm/src/index.ts", import.meta.url)),
    llmAudit: fileURLToPath(new URL("../../../llm/src/audit.ts", import.meta.url)),
  };
  return Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([name, path]) =>
    [name, sha(await readFile(path))])));
}

async function prepare() {
  const runner = isolatedRunner();
  const out = process.env.IDENTITY_R32_OWNER_OUT;
  check(out, "OUT_REQUIRED");
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error("OWNER_REPLAY_PREPARE_FETCH_FORBIDDEN"); }) as typeof fetch;
  try {
  const loaded = await loadFrozenPrefix();
  const { dataset, specimens: controls } = await controlSpecimens(true);
  const traffic: Traffic = { actual: 0, receipts: [] };
  const prepared: Array<{ caseId: string; kind: string; productionFirstBodyHash: string;
    candidateFirstBodyHash: string; firstBody: string; prefixInjectedEachArm: number }> = [];
  for (const specimen of [realSpecimen(loaded, true), ...controls]) {
    const production = await runOne(specimen, loaded, "production", true, traffic, null);
    const candidate = await runOne(specimen.kind === "real" ? realSpecimen(loaded, true) : specimen,
      loaded, "candidate", true, traffic, null);
    check(production.firstBody && candidate.firstBody &&
      production.firstBody === candidate.firstBody && traffic.actual === 0 &&
      production.actualHttpRequests === 0 && candidate.actualHttpRequests === 0,
    `FIRST_WIRE_OR_NO_SEND:${specimen.id}`);
    if (specimen.kind === "real") {
      check(production.firstBody === loaded.firstR32Body &&
        production.prefixInjectedHistoricalResponses === 159 &&
        candidate.prefixInjectedHistoricalResponses === 159,
      "R32_FIRST_WIRE_OR_PREFIX_CHANGED");
    }
    prepared.push({ caseId: specimen.id, kind: specimen.kind,
      productionFirstBodyHash: sha(production.firstBody), candidateFirstBodyHash: sha(candidate.firstBody),
      firstBody: production.firstBody, prefixInjectedEachArm: production.prefixInjectedHistoricalResponses });
  }
  const codeHashes = await currentCodeHashes();
  const manifest = { version: 1, authority: "audit_only_fresh_comparison_owner",
    traffic: "not_dispatched", plannedOperations: 30, repeatsPerArm: 3,
    arms: { production: "partition/existing", candidate: "partition_supported_chapter_evidence/row_coordinates" },
    model, reasoning: "none", temperature: 0, maxActualHttpRequests: maxHttpCeiling,
    isolatedRunner: runner,
    actualGatewayReceiptsAreSoleNewTrafficAndCostAuthority: true,
    historicalPrefix: { turnRange: "r0-r31", catalogItems: 58, sourceBlocks: 62,
      injectedResponsesPerRealOperation: 159, originalArchiveManifestHash: loaded.archiveManifestHash,
      fixtureHash, requestResponseLineage: loaded.rawLineage,
      historicalParentDesignationScope: loaded.fixture.parentInput.designationScope ?? null,
      currentRollbackCompatibleDesignationScope: "0",
      futurePriorReceiptsUnavailable: true,
      freshR32Historian: "frozen archived snapshot/query coverage; query mismatches remain explicit gaps",
      originalArchiveNotWholeFreshChapter: true },
    controls: { ids: controls.map((entry) => entry.id), run: "fresh r0/r1 full comparison owner",
      namingScope: "current default DS1", oldComparisonHistoryInjected: false,
      reconsiderationMayNotTrigger: true,
      scoring: "entity groups only; relations and prose require separate source review" },
    controlDatasetHashes: dataset.hashes, controlSourceBlockHashes: dataset.sourceBlockHashes,
    sourceBlockHashes: loaded.sourceBlockHashes, codeHashes, prepared };
  const path = await privateIdentityArchivePath(out);
  await mkdir(path, { recursive: true, mode: 0o700 });
  await writeFile(resolve(path, "manifest.json"), JSON.stringify(manifest), { flag: "wx", mode: 0o600 });
  return { out: path, manifestHash: sha(JSON.stringify(manifest)),
    firstR32Hash: sha(loaded.firstR32Body), prefixPairs: loaded.rawLineage.length,
    controls: controls.map((entry) => entry.id), actualHttpRequests: traffic.actual,
    isolatedRunner: runner };
  } finally { globalThis.fetch = nativeFetch; }
}

async function execute() {
  const runner = isolatedRunner();
  const out = process.env.IDENTITY_R32_OWNER_OUT;
  const reviewed = process.env.IDENTITY_R32_OWNER_REVIEWED_MANIFEST_HASH;
  const explicitCap = Number(process.env.IDENTITY_R32_OWNER_MAX_HTTP_REQUESTS);
  check(out && /^[a-f0-9]{64}$/.test(reviewed ?? "") && explicitCap === maxHttpCeiling,
    "EXECUTE_REVIEW_HASH_OR_CAP_REQUIRED");
  const path = await privateIdentityArchivePath(out);
  const manifestText = await readFile(resolve(path, "manifest.json"), "utf8");
  check(sha(manifestText) === reviewed, "REVIEWED_MANIFEST_CHANGED");
  const manifest = JSON.parse(manifestText);
  const loaded = await loadFrozenPrefix();
  const { dataset, specimens: controls } = await controlSpecimens(false);
  check(manifest.traffic === "not_dispatched" && manifest.model === model &&
    JSON.stringify(manifest.isolatedRunner) === JSON.stringify(runner) &&
    manifest.maxActualHttpRequests === maxHttpCeiling &&
    manifest.historicalPrefix.originalArchiveManifestHash === loaded.archiveManifestHash &&
    JSON.stringify(manifest.controlDatasetHashes) === JSON.stringify(dataset.hashes) &&
    JSON.stringify(manifest.sourceBlockHashes) === JSON.stringify(loaded.sourceBlockHashes) &&
    JSON.stringify(manifest.codeHashes) === JSON.stringify(await currentCodeHashes()),
  "EXECUTE_SOURCE_OR_CONFIG_CHANGED");
  const runOut = await privateIdentityArchivePath(`${out}/runs/${randomUUID()}`);
  await mkdir(runOut, { recursive: true, mode: 0o700 });
  const traffic: Traffic = { actual: 0, receipts: [] };
  const summaries: unknown[] = [];
  for (const specimen of [realSpecimen(loaded, false), ...controls]) {
    const prepared = manifest.prepared.find((entry: any) => entry.caseId === specimen.id);
    check(prepared && prepared.productionFirstBodyHash === sha(prepared.firstBody) &&
      prepared.candidateFirstBodyHash === sha(prepared.firstBody),
    `PREPARED_CASE_MISSING:${specimen.id}`);
    for (let repeat = 0; repeat < 3; repeat++) for (const arm of ["production", "candidate"] as const) {
      if (traffic.actual >= maxHttpCeiling) break;
      const fresh = specimen.kind === "real" ? realSpecimen(loaded, false) : specimen;
      const record = await runOne(fresh, loaded, arm, false, traffic, prepared.firstBody,
        resolve(runOut, "model-audit"));
      const controlGroups = fresh.kind === "control" ? decisionGroups(fresh, record.review) : null;
      const outcome = { ...record, repeat, controlActualGroups: controlGroups,
        controlExpectedGroups: fresh.expectedGroups,
        controlEntityGroupExactMatch: controlGroups === null || fresh.expectedGroups === null ? null :
          JSON.stringify(controlGroups) === JSON.stringify(fresh.expectedGroups),
        originalArchiveIsFrozenPrefixNotWholeFreshChapter: true };
      await writeFile(resolve(runOut, `${specimen.id}-${arm}-${repeat}.json`),
        JSON.stringify(outcome), { flag: "wx", mode: 0o600 });
      summaries.push({ caseId: specimen.id, arm, repeat, outcome: record.outcome,
        actualHttpRequests: record.actualHttpRequests, prefixInjectedHistoricalResponses:
          record.prefixInjectedHistoricalResponses, r33BoundaryCaptured: !!record.r33Boundary,
        reconsiderationTriggered: !!record.reconsidered,
        controlEntityGroupExactMatch: outcome.controlEntityGroupExactMatch });
    }
  }
  const summary = { runOut, plannedOperations: 30, operationsAttempted: summaries.length,
    actualHttpRequests: traffic.actual, maxActualHttpRequests: maxHttpCeiling,
    actualGatewayReceiptsAreSoleNewTrafficAndCostAuthority: true,
    injectedHistoricalResponsesNotCountedAsActualTraffic: true,
    actualGatewayReceipts: traffic.receipts, summaries };
  await writeFile(resolve(runOut, "summary.json"), JSON.stringify(summary), { flag: "wx", mode: 0o600 });
  return { runOut, operationsAttempted: summaries.length, actualHttpRequests: traffic.actual,
    capReached: traffic.actual >= maxHttpCeiling };
}

const mode = process.env.IDENTITY_R32_OWNER_MODE;
describe.skipIf(mode !== "prepare" && mode !== "execute")("explicit private Chapter 19 comparison-owner replay", () => {
  it("prepares without network or executes only a separately reviewed manifest", async () => {
    const result = mode === "prepare" ? await prepare() : await execute();
    process.stdout.write(`${JSON.stringify(result)}\n`);
  });
});
