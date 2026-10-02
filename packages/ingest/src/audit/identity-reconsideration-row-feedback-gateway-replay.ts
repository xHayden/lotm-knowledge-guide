/** Audit-only Gateway A/B continuation. Preparation is strictly no-send. */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { auditRecord, auditScope } from "@lotm/llm/audit";
import { reconsiderIdentityComponents, type ReconsiderationInput } from
  "../pipeline/identity-review-reconsideration";
import { privateIdentityArchivePath } from "./identity-reconsideration-archive";
import { canonicalGroups, canonicalRowPairs } from "./identity-reconsideration-local-controls";
import { installGatewayOnlyFetch, makeCases } from "./identity-reconsideration-gateway-replay";

const workspace = fileURLToPath(new URL("../../../../", import.meta.url));
const gatewayUrl = "https://ai-gateway.vercel.sh/v1/chat/completions";
const model = "openai/gpt-6-luna";
const frozenStageHash = "304466ecbbe57360785bb51d6cdf8d83c312d16ee94dd1576c718af8ac848f45";
const sourceRun = ".data/identity-reconsideration-20261001/chapter-evidence-gateway-replay/be73cedd-97c6-425e-ae8d-eaf9b1971447/runs/d349ed18-5d1c-43c8-895c-0520c3638bbb";
const stopPrepared = "ROW_FEEDBACK_FIRST_CONTINUATION_CAPTURED_NO_SEND";
const maxActualHttpCeiling = 192;
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
type Arm = "existing" | "row_coordinates";
type Ref = { hash: string; bytes: number };
type RecordRow = { id: string; sequence: number; type: string; payload: Ref };
type Exchange = { body: string; bodyHash: string; raw: Uint8Array; rawHash: string;
  status: number; statusText: string; requestRecordId: string; responseRecordId: string;
  requestPayloadHash: string; responsePayloadHash: string };
type TraceEvent = { phase?: string; turn?: number; action?: string; reason?: string;
  progressKey?: string; feedback?: string; content?: string; toolCalls?: unknown[] };
type RecordedRun = { caseId: string; arm: string; repeat: number; sessionId: string;
  httpRequests: number; httpReceipts: Array<{ responseHash: string; responseBytes: number }>;
  trace: TraceEvent[]; historianInvocations: unknown[]; historianGaps: unknown[] };
type PrefixSpec = { caseId: "ch19-r32" | "s2"; caseHash: string; sessionId: string;
  sequences: readonly number[]; requestPayloadHashes: readonly string[];
  nextRequestSequence: number; nextRequestPayloadHash: string;
  feedbackTurn: number; feedbackKey: string };
type LoadedPrefix = { spec: PrefixSpec; recorded: RecordedRun; exchanges: Exchange[];
  beforeFeedback: TraceEvent[]; oldFeedback: TraceEvent; oldNextBody: string;
  lineage: Record<string, unknown> };
type ReplayCase = Awaited<ReturnType<typeof makeCases>>["cases"][number];

const prefixes: readonly PrefixSpec[] = [
  { caseId: "ch19-r32",
    caseHash: "8e9498200629a4ed1b72c3aa9c321bea0211739f9a24ff78b525e45cdeb86b60",
    sessionId: "70700971-8396-4021-91bb-e1d26285f303",
    sequences: [140, 151, 158, 165, 172, 179, 184],
    requestPayloadHashes: [
      "b741a5cbc7b06e43127d22de9c3df609cef94f2e84cf2070426f54a903f87fd6",
      "68736e7aaca07cb33bd0d6167dc9902b8015013fba7672ef818ec15d578dd068",
      "ff64b26d317e3b849918c90bee31105d06cbd81626fdcbe1d0390024481195bc",
      "eb3e8ce3afc1b833009df1bc27fd12f776d228a10c4bb54c6c8c67b19393a81e",
      "6c204ef85fa71627391093225799cec298430e7af947c6ea150054d7be35f4a5",
      "74b751df3db59b52cd1ec2b9a7cf07a23bb91b7025a9993a3a048d631cb469ec",
      "3f94a1ae37e03ea420e1851b761d1d7deb8208508e05b7ca67ba309aa306e688",
    ], nextRequestSequence: 189,
    nextRequestPayloadHash: "a6a4b94e4802a2fc639c43dd80a06fb14e8090d0556737695f222ae4f3da3231",
    feedbackTurn: 7,
    feedbackKey: "OLLAMA_STRUCTURED_SCHEMA_INVALID:IDENTITY_RECONSIDERATION_CANDIDATE_BINDING_CONFLICT" },
  { caseId: "s2",
    caseHash: "ef4cef71f8c3e731dbb47adea612d448b47ba7e72cdf82d6c7b8df129f9f40f8",
    sessionId: "8109f86b-e3f6-47a1-b63f-7998044f9d3f",
    sequences: [669, 674, 681, 688, 695, 702],
    requestPayloadHashes: [
      "5c0c6070c959e504d1e1e82485ff7263bc25a3b337044aa2438d9e87acebe687",
      "4e4e51bb7869d49a1750ef69ec9137c239703e8a5ee6d06d3424117767ea9bb4",
      "0c1585544c117c3b4175864e55d2155eb037706ad9960ccac34285e56e2f0797",
      "e6f0c7b790ef2e1b3ee88ad02b97756c1b0a11aa1354e859d79f392df4a0374a",
      "42a975b28484939b85f5c83a57ce1025c1d199fd2a4144ea84197a2405c00210",
      "0c9f26443282d6636d58366189d41f2212d6e03baa75c6246e49ed0d6f9340be",
    ], nextRequestSequence: 707,
    nextRequestPayloadHash: "0e9a9fe99e9fc4548f2032db8b93154173b2b076ae2b549410cb7a2c7c51d89a",
    feedbackTurn: 6,
    feedbackKey: "OLLAMA_STRUCTURED_SCHEMA_INVALID:IDENTITY_RECONSIDERATION_OLD_ENDPOINT_NOT_REJUDGED:r1:0:r:r0" },
];

function assert(value: unknown, code: string): asserts value {
  if (!value) throw new Error(code);
}
function object(value: unknown, code: string): Record<string, unknown> {
  assert(value !== null && typeof value === "object" && !Array.isArray(value), code);
  return value as Record<string, unknown>;
}
function causeHas(error: unknown, message: string) {
  for (let next = error, depth = 0; next instanceof Error && depth < 12; next = next.cause, depth++)
    if (next.message === message) return true;
  return false;
}
function differentByte(expected: string, actual: string) {
  const a = Buffer.from(expected), b = Buffer.from(actual);
  for (let index = 0; index < Math.min(a.length, b.length); index++)
    if (a[index] !== b[index]) return index;
  return Math.min(a.length, b.length);
}
export class RowFeedbackReplayGap extends Error {
  constructor(readonly coordinate: string, readonly expectedHash: string | null,
    readonly actualHash: string | null) {
    super(`ROW_FEEDBACK_REPLAY_GAP:${coordinate}:expected=${expectedHash}:actual=${actualHash}`);
  }
}
function equalAt(coordinate: string, expected: unknown, actual: unknown) {
  const left = JSON.stringify(expected), right = JSON.stringify(actual);
  if (left !== right) throw new RowFeedbackReplayGap(coordinate,
    left === undefined ? null : sha(left), right === undefined ? null : sha(right));
}
async function blob(root: string, ref: Ref) {
  assert(/^[a-f0-9]{64}$/.test(ref.hash) && Number.isSafeInteger(ref.bytes),
    "ROW_FEEDBACK_ARCHIVE_BLOB_REF_INVALID");
  const bytes = await readFile(resolve(root, "model-audit/blobs", ref.hash));
  assert(bytes.length === ref.bytes && sha(bytes) === ref.hash,
    `ROW_FEEDBACK_ARCHIVE_BLOB_CORRUPT:${ref.hash}`);
  return bytes;
}

export async function loadRowFeedbackPrefix(spec: PrefixSpec): Promise<LoadedPrefix> {
  const root = await privateIdentityArchivePath(sourceRun);
  const caseFile = `${spec.caseId}-1-0.json`;
  const caseBytes = await readFile(resolve(root, caseFile));
  assert(sha(caseBytes) === spec.caseHash, `ROW_FEEDBACK_CASE_HASH_CHANGED:${spec.caseId}`);
  const recorded = JSON.parse(caseBytes.toString("utf8")) as RecordedRun;
  assert(recorded.caseId === spec.caseId && recorded.arm === "1" && recorded.repeat === 0 &&
    recorded.sessionId === spec.sessionId && recorded.httpRequests >= spec.sequences.length &&
    recorded.httpReceipts.length >= spec.sequences.length &&
    !recorded.trace.some((event) => event.phase === "tool_result" &&
      (event.turn ?? 0) > spec.feedbackTurn),
  `ROW_FEEDBACK_ARCHIVE_SCOPE_CHANGED:${spec.caseId}`);
  const feedbackIndex = recorded.trace.findIndex((event) => event.phase === "control" &&
    event.turn === spec.feedbackTurn && event.progressKey === spec.feedbackKey);
  assert(feedbackIndex >= 1 && recorded.trace[feedbackIndex - 1]?.phase === "assistant" &&
    recorded.trace[feedbackIndex - 1]?.turn === spec.feedbackTurn &&
    typeof recorded.trace[feedbackIndex]?.feedback === "string",
  `ROW_FEEDBACK_ARCHIVED_FEEDBACK_MISSING:${spec.caseId}`);
  const beforeFeedback = recorded.trace.slice(0, feedbackIndex);
  const oldFeedback = recorded.trace[feedbackIndex]!;
  const recordsDir = resolve(root, `model-audit/sessions/${spec.sessionId}/records`);
  const records = await Promise.all((await readdir(recordsDir)).filter((file) => file.endsWith(".json"))
    .map(async (file) => JSON.parse(await readFile(resolve(recordsDir, file), "utf8")) as RecordRow));
  const bySequence = new Map<number, RecordRow>();
  for (const row of records) {
    assert(!bySequence.has(row.sequence), `ROW_FEEDBACK_RECORD_SEQUENCE_DUPLICATE:${row.sequence}`);
    bySequence.set(row.sequence, row);
  }
  const exchanges: Exchange[] = [];
  for (const [index, sequence] of spec.sequences.entries()) {
    const request = bySequence.get(sequence), response = bySequence.get(sequence + 1);
    assert(request?.type === "request" && response?.type === "response" &&
      request.payload.hash === spec.requestPayloadHashes[index],
    `ROW_FEEDBACK_RECORD_PAIR_CHANGED:${spec.caseId}:${sequence}`);
    const sent = object(JSON.parse((await blob(root, request.payload)).toString("utf8")),
      `ROW_FEEDBACK_REQUEST_PAYLOAD_INVALID:${sequence}`);
    const received = object(JSON.parse((await blob(root, response.payload)).toString("utf8")),
      `ROW_FEEDBACK_RESPONSE_PAYLOAD_INVALID:${sequence + 1}`);
    assert(sent.endpoint === gatewayUrl && sent.method === "POST" && sent.bodyCoverage === "exact_utf8" &&
      typeof sent.body === "string" && sent.bodyHash === sha(sent.body) &&
      received.requestId === request.id && received.complete === true && received.status === 200,
    `ROW_FEEDBACK_RECORD_PAIR_INVALID:${spec.caseId}:${sequence}`);
    const rawRef = object(received.raw, `ROW_FEEDBACK_RAW_MISSING:${sequence + 1}`) as unknown as Ref;
    const raw = await blob(root, rawRef);
    assert(recorded.httpReceipts[index]?.responseHash === rawRef.hash &&
      recorded.httpReceipts[index]?.responseBytes === raw.length,
    `ROW_FEEDBACK_RAW_RECEIPT_CHANGED:${spec.caseId}:${sequence + 1}`);
    exchanges.push({ body: sent.body, bodyHash: sent.bodyHash as string,
      raw, rawHash: rawRef.hash, status: received.status as number,
      statusText: received.statusText as string, requestRecordId: request.id,
      responseRecordId: response.id, requestPayloadHash: request.payload.hash,
      responsePayloadHash: response.payload.hash });
  }
  const nextRecord = bySequence.get(spec.nextRequestSequence);
  assert(nextRecord?.type === "request" && nextRecord.payload.hash === spec.nextRequestPayloadHash,
    `ROW_FEEDBACK_ARCHIVED_NEXT_REQUEST_CHANGED:${spec.caseId}`);
  const nextPayload = object(JSON.parse((await blob(root, nextRecord.payload)).toString("utf8")),
    `ROW_FEEDBACK_ARCHIVED_NEXT_PAYLOAD_INVALID:${spec.caseId}`);
  assert(nextPayload.endpoint === gatewayUrl && nextPayload.method === "POST" &&
    nextPayload.bodyCoverage === "exact_utf8" && typeof nextPayload.body === "string" &&
    nextPayload.bodyHash === sha(nextPayload.body),
  `ROW_FEEDBACK_ARCHIVED_NEXT_BODY_INVALID:${spec.caseId}`);
  return { spec, recorded, exchanges, beforeFeedback, oldFeedback,
    oldNextBody: nextPayload.body,
    lineage: { caseId: spec.caseId, sourceRun, caseFile, caseHash: spec.caseHash,
      sessionId: spec.sessionId, requestSequences: spec.sequences,
      requestRecordIds: exchanges.map((item) => item.requestRecordId),
      responseRecordIds: exchanges.map((item) => item.responseRecordId),
      requestPayloadHashes: exchanges.map((item) => item.requestPayloadHash),
      responsePayloadHashes: exchanges.map((item) => item.responsePayloadHash),
      requestBodyHashes: exchanges.map((item) => item.bodyHash),
      rawResponseHashes: exchanges.map((item) => item.rawHash),
      archivedNextRequestSequence: spec.nextRequestSequence,
      archivedNextRequestPayloadHash: spec.nextRequestPayloadHash,
      archivedNextRequestBodyHash: nextPayload.bodyHash,
      historianQueryGaps: recorded.historianGaps } };
}

export const loadPinnedRowFeedbackPrefixes = () => Promise.all(prefixes.map(loadRowFeedbackPrefix));

function gatewayInput(input: ReconsiderationInput, prepare: boolean): ReconsiderationInput {
  return { ...input, config: { ...input.config,
    LLM_CHAT_PROVIDER: "vercel-ai-gateway", AI_GATEWAY_MODEL: model,
    AI_GATEWAY_REASONING_EFFORT: "none", AI_GATEWAY_STREAM: "0",
    IDENTITY_REVIEW_PERSISTENT_CONTEXT: "1", CONTENT_FINAL_PHASE_RESERVE: "1",
    ...(prepare ? { AI_GATEWAY_API_KEY: "audit-no-send-placeholder" } : {}) } };
}

/** The underlying fetch is either a hard no-send blocker or the existing capped Gateway guard. */
export function installRowFeedbackPrefixFetch(prefix: LoadedPrefix | null,
  expectedFirstLiveBody: string | null, prepare: boolean) {
  const delegate = globalThis.fetch;
  let injected = 0;
  let actualStarted = 0;
  let captured: string | null = null;
  let gap: RowFeedbackReplayGap | null = null;
  globalThis.fetch = (async (resource: RequestInfo | URL, init?: RequestInit) => {
    if (gap) throw gap;
    const url = resource instanceof Request ? resource.url : String(resource);
    if (url !== gatewayUrl || init?.method !== "POST" || typeof init.body !== "string")
      throw new Error("ROW_FEEDBACK_NON_GATEWAY_FETCH_FORBIDDEN");
    if (prefix && injected < prefix.exchanges.length) {
      const exchange = prefix.exchanges[injected]!;
      if (init.body !== exchange.body) {
        gap = new RowFeedbackReplayGap(`prefix:${prefix.spec.caseId}:request:${injected + 1}:byte:${differentByte(exchange.body, init.body)}`,
          exchange.bodyHash, sha(init.body));
        throw gap;
      }
      const body = new ArrayBuffer(exchange.raw.byteLength);
      new Uint8Array(body).set(exchange.raw);
      const response = new Response(body, { status: exchange.status,
        statusText: exchange.statusText, headers: { "content-type": "application/json" } });
      auditRecord("gateway_forced_prefix_injected_response", {
        caseId: prefix.spec.caseId, ordinal: injected + 1,
        originalRequestRecordId: exchange.requestRecordId,
        originalResponseRecordId: exchange.responseRecordId,
        originalRequestPayloadHash: exchange.requestPayloadHash,
        originalResponsePayloadHash: exchange.responsePayloadHash,
        requestBodyHash: exchange.bodyHash, rawResponseHash: exchange.rawHash,
        actualGatewayTraffic: false, actualGatewayCost: false,
      });
      injected++;
      return response;
    }
    if (prepare && actualStarted > 0)
      throw new Error("ROW_FEEDBACK_PREPARE_EXTRA_FETCH_FORBIDDEN");
    if (actualStarted === 0) {
      captured = init.body;
      if (expectedFirstLiveBody !== null && init.body !== expectedFirstLiveBody) {
        gap = new RowFeedbackReplayGap(`continuation:first_request:byte:${differentByte(expectedFirstLiveBody, init.body)}`,
          sha(expectedFirstLiveBody), sha(init.body));
        throw gap;
      }
    }
    actualStarted++;
    if (prepare) throw new Error(stopPrepared);
    return delegate(resource, init);
  }) as typeof fetch;
  return { restore: () => { globalThis.fetch = delegate; },
    summary: () => ({ injected, actualStarted, captured, gap }) };
}

function failureTrace(chunks: readonly string[]) {
  for (const line of chunks.join("").split("\n")) {
    try {
      const value = JSON.parse(line);
      if (value?.stage === "chapter_identity_reconsideration_attempt_failed" &&
        Array.isArray(value.agentTrace)) return value.agentTrace as TraceEvent[];
    } catch { /* Preserve raw private stdout only for executed operations. */ }
  }
  return [];
}
function verifyPrefixAfterCall(prefix: LoadedPrefix | null, trace: TraceEvent[],
  invocations: unknown[], gaps: unknown[], injected: number) {
  if (!prefix) {
    assert(injected === 0, "ROW_FEEDBACK_CONTROL_PREFIX_UNEXPECTED");
    return null;
  }
  assert(injected === prefix.exchanges.length,
    `ROW_FEEDBACK_PREFIX_RESPONSE_COUNT_CHANGED:${prefix.spec.caseId}`);
  for (const [index, event] of prefix.beforeFeedback.entries())
    equalAt(`trace:${prefix.spec.caseId}:${index}`, event, trace[index]);
  equalAt(`historian:${prefix.spec.caseId}:invocations`, prefix.recorded.historianInvocations, invocations);
  equalAt(`historian:${prefix.spec.caseId}:query_gaps`, prefix.recorded.historianGaps, gaps);
  const observed = trace[prefix.beforeFeedback.length];
  assert(observed?.phase === "control" && observed.turn === prefix.spec.feedbackTurn &&
    observed.action === prefix.oldFeedback.action && observed.reason === prefix.oldFeedback.reason &&
    observed.progressKey === prefix.oldFeedback.progressKey && typeof observed.feedback === "string",
  `ROW_FEEDBACK_CHANGED_CONTROL_MISSING:${prefix.spec.caseId}`);
  return observed;
}

function compareFirstContinuations(oldBody: string, newBody: string,
  oldFeedback: string, newFeedback: string) {
  const oldQuoted = JSON.stringify(oldFeedback), newQuoted = JSON.stringify(newFeedback);
  assert(oldFeedback !== newFeedback && oldBody.split(oldQuoted).length === 2 &&
    newBody.split(newQuoted).length === 2 &&
    oldBody.replace(oldQuoted, newQuoted) === newBody,
  "ROW_FEEDBACK_FIRST_WIRES_DIFFER_BEYOND_LAST_FEEDBACK");
  const oldRequest = object(JSON.parse(oldBody), "ROW_FEEDBACK_OLD_WIRE_INVALID");
  const newRequest = object(JSON.parse(newBody), "ROW_FEEDBACK_NEW_WIRE_INVALID");
  const oldMessages = oldRequest.messages, newMessages = newRequest.messages;
  assert(Array.isArray(oldMessages) && Array.isArray(newMessages) &&
    object(oldMessages.at(-1), "ROW_FEEDBACK_OLD_LAST_MESSAGE_MISSING").content === oldFeedback &&
    object(newMessages.at(-1), "ROW_FEEDBACK_NEW_LAST_MESSAGE_MISSING").content === newFeedback &&
    !Object.hasOwn(oldRequest, "tools") && !Object.hasOwn(newRequest, "tools") &&
    Object.hasOwn(oldRequest, "response_format") && Object.hasOwn(newRequest, "response_format"),
  "ROW_FEEDBACK_FIRST_CONTINUATION_PHASE_INVALID");
}

async function codeHashes() {
  const sources = {
    harness: fileURLToPath(import.meta.url),
    stage: fileURLToPath(new URL("../pipeline/identity-review-reconsideration.ts", import.meta.url)),
    baseGatewayHarness: fileURLToPath(new URL("./identity-reconsideration-gateway-replay.ts", import.meta.url)),
    localControls: fileURLToPath(new URL("./identity-reconsideration-local-controls.ts", import.meta.url)),
    frozenPrefix: fileURLToPath(new URL("./identity-reconsideration-prefix.ts", import.meta.url)),
    frozenHistorian: fileURLToPath(new URL("./identity-reconsideration-local-teacher.ts", import.meta.url)),
    archiveLoader: fileURLToPath(new URL("./identity-reconsideration-archive.ts", import.meta.url)),
    chatAdapter: fileURLToPath(new URL("../pipeline/ollama.ts", import.meta.url)),
    llmTransport: fileURLToPath(new URL("../../../llm/src/index.ts", import.meta.url)),
    llmAudit: fileURLToPath(new URL("../../../llm/src/audit.ts", import.meta.url)),
  };
  return Object.fromEntries(await Promise.all(Object.entries(sources)
    .map(async ([name, path]) => [name, sha(await readFile(path))])));
}

async function oneOperation(specimen: ReplayCase, arm: Arm, prefix: LoadedPrefix | null,
  prepare: boolean, firstBody: string | null, auditDirectory?: string) {
  specimen.historian.invocations.length = 0;
  specimen.historian.gaps.length = 0;
  const input = gatewayInput(specimen.input, prepare);
  const wrapper = installRowFeedbackPrefixFetch(prefix, firstBody, prepare);
  const stdout: string[] = [];
  const auditSessionId = auditDirectory ? randomUUID() : null;
  const originalWrite = process.stdout.write.bind(process.stdout);
  let result: Awaited<ReturnType<typeof reconsiderIdentityComponents>> | null = null;
  let failure: unknown = null;
  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdout.push(String(chunk)); return true;
  }) as typeof process.stdout.write;
  try {
    result = await auditScope(auditDirectory
      ? { enabled: true, directory: auditDirectory, sessionId: auditSessionId!,
        context: { book: "LOTM_or_synthetic_control", chapter: 19,
          command: "identity-reconsideration-row-feedback-gateway-replay" } }
      : { enabled: false }, async () => {
        if (auditDirectory) auditRecord("gateway_forced_prefix_operation", {
          caseId: specimen.id, arm, forcedPrefix: prefix?.lineage ?? null,
          injectedResponsesNotNetworkUsage: prefix?.exchanges.length ?? 0,
          firstRealRequestHash: firstBody ? sha(firstBody) : null,
          fullControllerTurnBudget: 16,
        });
        return reconsiderIdentityComponents(input, "inline", "open",
          "partition_supported_chapter_evidence", arm);
      });
  } catch (error) { failure = error; }
  finally { process.stdout.write = originalWrite; wrapper.restore(); }
  const summary = wrapper.summary();
  if (summary.gap) throw summary.gap;
  const trace = result?.trace as TraceEvent[] | undefined ?? failureTrace(stdout);
  const changedControl = verifyPrefixAfterCall(prefix, trace,
    specimen.historian.invocations, specimen.historian.gaps, summary.injected);
  if (prefix) {
    assert(trace.length >= prefix.beforeFeedback.length + 1,
      `ROW_FEEDBACK_CONTINUATION_TRACE_SHORT:${specimen.id}`);
    if (arm === "existing") equalAt(`feedback:${specimen.id}:existing`,
      prefix.oldFeedback, changedControl);
    else assert(changedControl?.feedback !== prefix.oldFeedback.feedback &&
      changedControl?.feedback?.includes("Mechanical row coordinates:") &&
      changedControl?.feedback?.includes("Revise the partition or the affected row actions"),
    `ROW_FEEDBACK_COORDINATES_NOT_PRESENT:${specimen.id}`);
  }
  if (prepare) {
    assert(causeHas(failure, stopPrepared) && summary.actualStarted === 1 && summary.captured,
      `ROW_FEEDBACK_PREPARE_DID_NOT_STOP:${specimen.id}:${arm}`);
    assert(trace.length === (prefix ? prefix.beforeFeedback.length + 1 : 0),
      `ROW_FEEDBACK_PREPARE_TRACE_LENGTH_CHANGED:${specimen.id}:${arm}`);
  } else {
    assert(summary.actualStarted >= 1,
      `ROW_FEEDBACK_EXECUTE_FIRST_REQUEST_MISSING:${specimen.id}:${arm}`);
  }
  return { body: summary.captured, changedControl, result, failure, trace, stdout,
    auditSessionId,
    injectedResponses: summary.injected, firstRealRequestStarted: summary.actualStarted,
    historianInvocations: [...specimen.historian.invocations],
    historianGaps: [...specimen.historian.gaps] };
}

export async function prepareRowFeedbackGatewayReplay(outPath?: string,
  maxActualHttpRequests = maxActualHttpCeiling) {
  assert(Number.isSafeInteger(maxActualHttpRequests) && maxActualHttpRequests >= 1 &&
    maxActualHttpRequests <= maxActualHttpCeiling, "ROW_FEEDBACK_HTTP_CAP_INVALID");
  const native = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error("ROW_FEEDBACK_PREPARE_NATIVE_FETCH_FORBIDDEN"); }) as typeof fetch;
  try {
    const dataset = await makeCases("chapter_evidence");
    assert(dataset.cases.map((item) => item.id).join(",") === "ch19-r32,s0,s1,s2,s3",
      "ROW_FEEDBACK_CASE_SET_CHANGED");
    const loaded = await loadPinnedRowFeedbackPrefixes();
    const byCase = new Map(loaded.map((item) => [item.spec.caseId, item]));
    const hashes = await codeHashes();
    assert(hashes.stage === frozenStageHash, "ROW_FEEDBACK_STAGE_SOURCE_CHANGED");
    const out = await privateIdentityArchivePath(outPath ??
      `.data/identity-reconsideration-20261001/row-feedback-gateway-replay/${randomUUID()}`);
    await mkdir(dirname(out), { recursive: true, mode: 0o700 });
    await mkdir(out, { mode: 0o700 });
    const prepared = [];
    for (const specimen of dataset.cases) {
      const prefix = byCase.get(specimen.id as PrefixSpec["caseId"]) ?? null;
      const old = await oneOperation(specimen, "existing", prefix, true, null);
      const changed = await oneOperation(specimen, "row_coordinates", prefix, true, null);
      assert(old.body && changed.body, `ROW_FEEDBACK_FIRST_BODY_MISSING:${specimen.id}`);
      if (prefix && old.body !== prefix.oldNextBody)
        throw new RowFeedbackReplayGap(`archived_next_request:${specimen.id}:byte:${differentByte(prefix.oldNextBody, old.body)}`,
          sha(prefix.oldNextBody), sha(old.body));
      if (prefix) compareFirstContinuations(old.body, changed.body,
        old.changedControl!.feedback!, changed.changedControl!.feedback!);
      else assert(old.body === changed.body,
        `ROW_FEEDBACK_FRESH_CONTROL_FIRST_WIRE_CHANGED:${specimen.id}`);
      for (const [arm, run] of [["existing", old], ["row_coordinates", changed]] as const)
        await writeFile(resolve(out, `${specimen.id}-${arm}-first-request.json`), run.body!,
          { flag: "wx", mode: 0o600 });
      prepared.push({ caseId: specimen.id, prefix: prefix?.lineage ?? null,
        existingFirstHash: sha(old.body), coordinatesFirstHash: sha(changed.body),
        identicalFirstWire: old.body === changed.body,
        onlyLastRepairFeedbackChanged: prefix ? true : null,
        existingFeedback: old.changedControl?.feedback ?? null,
        coordinatesFeedback: changed.changedControl?.feedback ?? null,
        expectedGroups: specimen.expectedGroups, expectedRowPairs: specimen.expectedRowPairs,
        originalHistorianGaps: prefix?.recorded.historianGaps ?? [] });
    }
    const manifest = { purpose: "audit_only_forced_prefix_row_feedback_ab",
      arms: { existing: "existing", candidate: "row_coordinates" },
      contract: "partition_supported_chapter_evidence", presentation: "inline", meaningContract: "open",
      model, reasoning: "none", maxTurnsPerOperation: 16,
      repetitionsPerCaseArm: 3, plannedOperations: 30,
      maxActualHttpRequests, traffic: "not_dispatched",
      forcedPrefixResponsesCountedAsSends: false,
      actualGatewayReceiptsAreSoleNewTrafficAndCostAuthority: true,
      realCaseSemanticGold: false, syntheticControlProseDisposition: "manual_source_review",
      sourcePrivacy: "private_source_and_tool_traces_never_publish",
      originalArchive: sourceRun, archiveIntegrity: dataset.archiveIntegrity,
      archiveCoverage: dataset.archiveCoverage, fixtureHashes: dataset.hashes,
      sourceBlockHashes: dataset.sourceBlockHashes,
      originalProvenanceGaps: dataset.provenanceGaps,
      codeHashes: hashes, prepared };
    const manifestText = JSON.stringify(manifest);
    await writeFile(resolve(out, "manifest.json"), manifestText, { flag: "wx", mode: 0o600 });
    return { out, manifestHash: sha(manifestText), prepared: prepared.map((row) => ({
      caseId: row.caseId, existingFirstHash: row.existingFirstHash,
      coordinatesFirstHash: row.coordinatesFirstHash,
      onlyLastRepairFeedbackChanged: row.onlyLastRepairFeedbackChanged })),
      plannedOperations: 30, maxActualHttpRequests, requestsSent: 0 };
  } finally { globalThis.fetch = native; }
}

export async function executeRowFeedbackGatewayReplay(outPath: string,
  reviewedManifestHash: string, maxActualHttpRequests = maxActualHttpCeiling) {
  assert(Number.isSafeInteger(maxActualHttpRequests) && maxActualHttpRequests >= 1 &&
    maxActualHttpRequests <= maxActualHttpCeiling, "ROW_FEEDBACK_HTTP_CAP_INVALID");
  const out = await privateIdentityArchivePath(outPath);
  const manifestText = await readFile(resolve(out, "manifest.json"), "utf8");
  assert(sha(manifestText) === reviewedManifestHash, "ROW_FEEDBACK_REVIEWED_MANIFEST_CHANGED");
  const manifest = JSON.parse(manifestText);
  assert(manifest.traffic === "not_dispatched" && manifest.plannedOperations === 30 &&
    manifest.maxActualHttpRequests === maxActualHttpRequests && manifest.model === model &&
    manifest.contract === "partition_supported_chapter_evidence" &&
    JSON.stringify(manifest.codeHashes) === JSON.stringify(await codeHashes()),
  "ROW_FEEDBACK_REVIEWED_SOURCE_CHANGED");
  assert(manifest.codeHashes.stage === frozenStageHash, "ROW_FEEDBACK_STAGE_SOURCE_CHANGED");
  const native = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error("ROW_FEEDBACK_VERIFY_NATIVE_FETCH_FORBIDDEN"); }) as typeof fetch;
  let dataset: Awaited<ReturnType<typeof makeCases>>;
  let loaded: LoadedPrefix[];
  try {
    dataset = await makeCases("chapter_evidence");
    loaded = await loadPinnedRowFeedbackPrefixes();
    assert(JSON.stringify(dataset.hashes) === JSON.stringify(manifest.fixtureHashes) &&
      dataset.archiveIntegrity === manifest.archiveIntegrity &&
      dataset.archiveCoverage === manifest.archiveCoverage &&
      JSON.stringify(dataset.provenanceGaps) === JSON.stringify(manifest.originalProvenanceGaps),
    "ROW_FEEDBACK_REVIEWED_INPUT_CHANGED");
    const byCase = new Map(loaded.map((item) => [item.spec.caseId, item]));
    for (const specimen of dataset.cases) {
      const prefix = byCase.get(specimen.id as PrefixSpec["caseId"]) ?? null;
      const row = manifest.prepared.find((entry: { caseId: string }) => entry.caseId === specimen.id);
      assert(row && JSON.stringify(row.prefix) === JSON.stringify(prefix?.lineage ?? null),
        `ROW_FEEDBACK_REVIEWED_PREFIX_CHANGED:${specimen.id}`);
      for (const arm of ["existing", "row_coordinates"] as const) {
        const body = await readFile(resolve(out, `${specimen.id}-${arm}-first-request.json`), "utf8");
        assert(sha(body) === (arm === "existing" ? row.existingFirstHash : row.coordinatesFirstHash),
          `ROW_FEEDBACK_REVIEWED_FIRST_BODY_CHANGED:${specimen.id}:${arm}`);
        const prepared = await oneOperation(specimen, arm, prefix, true, null);
        assert(prepared.body === body,
          `ROW_FEEDBACK_REVIEWED_FIRST_REQUEST_CHANGED:${specimen.id}:${arm}`);
      }
    }
  } finally { globalThis.fetch = native; }
  assert(typeof dataset.cases[0]?.input.config.AI_GATEWAY_API_KEY === "string",
    "ROW_FEEDBACK_GATEWAY_KEY_MISSING");
  const runOut = await privateIdentityArchivePath(`${out}/runs/${randomUUID()}`);
  await mkdir(runOut, { recursive: true, mode: 0o700 });
  const gateway = installGatewayOnlyFetch(false, maxActualHttpRequests);
  const results: unknown[] = [];
  try {
    const byCase = new Map(loaded.map((item) => [item.spec.caseId, item]));
    for (const specimen of dataset.cases) for (const arm of ["existing", "row_coordinates"] as const)
      for (let repeat = 0; repeat < 3; repeat++) {
        if (gateway.summary().attempts >= maxActualHttpRequests) break;
        const prefix = byCase.get(specimen.id as PrefixSpec["caseId"]) ?? null;
        const body = await readFile(resolve(out, `${specimen.id}-${arm}-first-request.json`), "utf8");
        const before = gateway.summary().attempts;
        const attempt = await oneOperation(specimen, arm, prefix, false, body,
          resolve(runOut, "model-audit"));
        const actualGroups = attempt.result ? canonicalGroups(attempt.result.groups) : null;
        const actualRowPairs = attempt.result ? canonicalRowPairs(specimen.input,
          attempt.result.groups, attempt.result.comparisons) : null;
        const record = { caseId: specimen.id, arm, repeat,
          auditSessionId: attempt.auditSessionId,
          outcome: attempt.result ? "completed" : attempt.failure instanceof Error
            ? attempt.failure.message : String(attempt.failure),
          forcedPrefix: prefix?.lineage ?? null, injectedResponses: attempt.injectedResponses,
          injectedResponsesNotActualTraffic: true,
          actualGatewayReceiptsAreSoleNewTrafficAndCostAuthority: true,
          actualHttpRequests: gateway.summary().attempts - before,
          actualGatewayReceipts: gateway.summary().receipts.slice(before),
          firstActualRequestHash: attempt.body ? sha(attempt.body) : null,
          trace: attempt.trace, historianInvocations: attempt.historianInvocations,
          historianGaps: attempt.historianGaps, privateStdout: attempt.stdout,
          response: attempt.result?.response ?? null, actualGroups, actualRowPairs,
          expectedGroups: specimen.expectedGroups, expectedRowPairs: specimen.expectedRowPairs,
          groupExactMatch: specimen.expectedGroups === null ? null :
            JSON.stringify(actualGroups) === JSON.stringify(specimen.expectedGroups),
          directedRelationExactMatch: specimen.expectedRowPairs === null ? null :
            JSON.stringify(actualRowPairs) === JSON.stringify(specimen.expectedRowPairs),
          endpointProseReview: "pending_manual_source_review" };
        await writeFile(resolve(runOut, `${specimen.id}-${arm}-${repeat}.json`),
          JSON.stringify(record), { flag: "wx", mode: 0o600 });
        results.push({ caseId: specimen.id, arm, repeat, outcome: record.outcome,
          injectedResponses: record.injectedResponses,
          actualHttpRequests: record.actualHttpRequests,
          groupExactMatch: record.groupExactMatch,
          directedRelationExactMatch: record.directedRelationExactMatch });
      }
  } finally { gateway.restore(); }
  const summary = { runOut, reviewedManifestHash, plannedOperations: 30,
    operationsAttempted: results.length, maxActualHttpRequests,
    actualHttpRequests: gateway.summary().attempts,
    forcedPrefixResponsesCountedAsSends: false,
    actualGatewayReceiptsAreSoleNewTrafficAndCostAuthority: true, results };
  await writeFile(resolve(runOut, "summary.json"), JSON.stringify(summary),
    { flag: "wx", mode: 0o600 });
  return summary;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    execute: { type: "boolean" }, out: { type: "string" },
    "reviewed-manifest-hash": { type: "string" },
    "max-http-requests": { type: "string" },
  } });
  const cap = Number(values["max-http-requests"] ?? String(maxActualHttpCeiling));
  const task = values.execute
    ? values.out && values["reviewed-manifest-hash"]
      ? executeRowFeedbackGatewayReplay(values.out, values["reviewed-manifest-hash"], cap)
      : Promise.reject(new Error("ROW_FEEDBACK_REVIEWED_MANIFEST_REQUIRED"))
    : values["reviewed-manifest-hash"]
      ? Promise.reject(new Error("ROW_FEEDBACK_PREPARE_REVIEW_HASH_UNEXPECTED"))
      : prepareRowFeedbackGatewayReplay(values.out, cap);
  task.then((result) => { process.stdout.write(`${JSON.stringify(result)}\n`); })
    .catch((error) => { process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
      process.exitCode = 1; });
}
