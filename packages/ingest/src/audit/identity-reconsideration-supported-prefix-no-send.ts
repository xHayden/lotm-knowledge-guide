/** Audit-only forced continuation of one recorded reconsideration. Never delegates fetch. */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { auditScope } from "@lotm/llm/audit";
import { reconsiderIdentityComponents, type ReconsiderationInput } from
  "../pipeline/identity-review-reconsideration";
import { privateIdentityArchivePath } from "./identity-reconsideration-archive";
import { makeCases } from "./identity-reconsideration-gateway-replay";

const workspace = fileURLToPath(new URL("../../../../", import.meta.url));
const gatewayUrl = "https://ai-gateway.vercel.sh/v1/chat/completions";
const archiveRelative = ".data/identity-reconsideration-20260930/gateway-replay/meaning-contract-v1/runs/46a863c4-6099-49f1-b50f-5aaa830d5d5e";
const caseFile = "ch19-r32-1-2.json";
const caseHash = "726dc4db903d747b9bfae1a8c1101fb58c0d892daa446d24ecbe09b9f4920d1b";
const sessionId = "3272cc1d-5e19-4709-b4c4-3043ad1acff1";
const requestSequences = [227, 232, 245, 250] as const;
const originalBodyHashes = [
  "e391f9ddcd5869999eb04ef942b40e9c8a82664ffab6004e8a6d955a970dde61",
  "2677ea98ac4e91a12052d44ed4ef7dabd8d5d17de75cefc7b5e97799b373e40b",
  "aa7d7a14b9952a22eacc3899d615a8eebff992bf9d1fcd09100b9b4d6893c9b8",
  "0ab3ff8e2bd3b5c2bde8c05d3bd4b489b5a79d916a49eb6cce7ab3e8f86d1bd2",
] as const;
const stopAfterFifth = "SUPPORTED_PREFIX_FIFTH_CAPTURED_NO_SEND";
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

type Ref = { hash: string; bytes: number };
type RecordRow = { id: string; sequence: number; type: string; payload: Ref };
type ArchivedExchange = { requestRecordId: string; responseRecordId: string;
  requestPayloadHash: string; responsePayloadHash: string; body: string;
  bodyHash: string; raw: Uint8Array; rawHash: string; status: number; statusText: string };
type ArchivedCase = { caseId: string; arm: string; repeat: number; sessionId: string;
  outcome: string; httpRequests: number; trace: unknown[];
  historianInvocations: unknown[]; historianGaps: unknown[];
  httpReceipts: Array<{ responseHash: string; responseBytes: number }> };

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
function firstDifferentByte(left: string, right: string) {
  const a = Buffer.from(left), b = Buffer.from(right);
  for (let index = 0; index < Math.min(a.length, b.length); index++)
    if (a[index] !== b[index]) return index;
  return Math.min(a.length, b.length);
}

export class NoSendPrefixGap extends Error {
  constructor(readonly coordinate: string, readonly expectedHash: string | null,
    readonly actualHash: string | null) {
    super(`SUPPORTED_PREFIX_GAP:${coordinate}:expected=${expectedHash}:actual=${actualHash}`);
  }
}

async function readBlob(root: string, ref: Ref) {
  assert(/^[a-f0-9]{64}$/.test(ref.hash) && Number.isSafeInteger(ref.bytes) && ref.bytes >= 0,
    "SUPPORTED_PREFIX_BLOB_REF_INVALID");
  const bytes = await readFile(resolve(root, "model-audit/blobs", ref.hash));
  assert(bytes.length === ref.bytes && sha(bytes) === ref.hash,
    `SUPPORTED_PREFIX_BLOB_CORRUPT:${ref.hash}`);
  return bytes;
}

/** The source is a complete *replay* transcript, including its three historian-query gaps. */
export async function loadNoSendPrefixArchive() {
  const root = await privateIdentityArchivePath(archiveRelative);
  const caseBytes = await readFile(resolve(root, caseFile));
  assert(sha(caseBytes) === caseHash, "SUPPORTED_PREFIX_CASE_HASH_CHANGED");
  const recorded = JSON.parse(caseBytes.toString("utf8")) as ArchivedCase;
  assert(recorded.caseId === "ch19-r32" && recorded.arm === "1" && recorded.repeat === 2 &&
    recorded.sessionId === sessionId && recorded.outcome === "completed" &&
    recorded.httpRequests === 4 && recorded.httpReceipts.length === 4 &&
    recorded.historianGaps.length === 3 && recorded.trace.length === 9,
  "SUPPORTED_PREFIX_CASE_SCOPE_CHANGED");
  assert(recorded.trace[7] && object(recorded.trace[7], "SUPPORTED_PREFIX_ORIGINAL_FEEDBACK_MISSING")
    .progressKey === "OLLAMA_STRUCTURED_SCHEMA_INVALID:IDENTITY_RECONSIDERATION_SAME_OBJECT_FINAL_CONFLICT",
  "SUPPORTED_PREFIX_ORIGINAL_FEEDBACK_CHANGED");
  const recordsDir = resolve(root, `model-audit/sessions/${sessionId}/records`);
  const rows = await Promise.all((await readdir(recordsDir)).filter((name) => name.endsWith(".json"))
    .map(async (name) => JSON.parse(await readFile(resolve(recordsDir, name), "utf8")) as RecordRow));
  const bySequence = new Map<number, RecordRow>();
  for (const row of rows) {
    assert(!bySequence.has(row.sequence), `SUPPORTED_PREFIX_RECORD_SEQUENCE_DUPLICATE:${row.sequence}`);
    bySequence.set(row.sequence, row);
  }
  const exchanges: ArchivedExchange[] = [];
  for (const [index, sequence] of requestSequences.entries()) {
    const request = bySequence.get(sequence), response = bySequence.get(sequence + 1);
    assert(request?.type === "request" && response?.type === "response",
      `SUPPORTED_PREFIX_RECORD_PAIR_MISSING:${sequence}`);
    const sent = object(JSON.parse((await readBlob(root, request.payload)).toString("utf8")),
      `SUPPORTED_PREFIX_REQUEST_PAYLOAD_INVALID:${sequence}`);
    const received = object(JSON.parse((await readBlob(root, response.payload)).toString("utf8")),
      `SUPPORTED_PREFIX_RESPONSE_PAYLOAD_INVALID:${sequence + 1}`);
    assert(sent.method === "POST" && sent.endpoint === gatewayUrl && typeof sent.body === "string" &&
      sent.bodyHash === sha(sent.body) && sent.bodyHash === originalBodyHashes[index] &&
      received.requestId === request.id &&
      received.complete === true && received.status === 200 && received.statusText === "OK",
    `SUPPORTED_PREFIX_RECORD_PAIR_INVALID:${sequence}`);
    const rawRef = object(received.raw, `SUPPORTED_PREFIX_RAW_REF_MISSING:${sequence + 1}`) as Ref;
    const raw = await readBlob(root, rawRef);
    assert(recorded.httpReceipts[index]?.responseHash === rawRef.hash &&
      recorded.httpReceipts[index]?.responseBytes === raw.length,
    `SUPPORTED_PREFIX_RAW_RECEIPT_CHANGED:${sequence + 1}`);
    exchanges.push({ requestRecordId: request.id, responseRecordId: response.id,
      requestPayloadHash: request.payload.hash, responsePayloadHash: response.payload.hash,
      body: sent.body, bodyHash: sent.bodyHash as string, raw, rawHash: rawRef.hash,
      status: received.status as number, statusText: received.statusText as string });
  }
  return { recorded, exchanges, lineage: { archive: archiveRelative, caseFile,
    caseHash, sessionId, requestSequences, requestRecordIds: exchanges.map((item) => item.requestRecordId),
    responseRecordIds: exchanges.map((item) => item.responseRecordId),
    requestPayloadHashes: exchanges.map((item) => item.requestPayloadHash),
    responsePayloadHashes: exchanges.map((item) => item.responsePayloadHash),
    requestBodyHashes: exchanges.map((item) => item.bodyHash),
    rawResponseHashes: exchanges.map((item) => item.rawHash) } };
}

/** Installs a hard network boundary: four exact archived responses, then capture and stop. */
export function installNoSendPrefixFetch(exchanges: readonly Pick<ArchivedExchange,
  "body" | "raw" | "status" | "statusText">[]) {
  assert(exchanges.length === 4, "SUPPORTED_PREFIX_EXCHANGE_COUNT_INVALID");
  const previous = globalThis.fetch;
  let count = 0;
  let served = 0;
  let gap: NoSendPrefixGap | null = null;
  let fifthBody: string | null = null;
  globalThis.fetch = (async (resource: RequestInfo | URL, init?: RequestInit) => {
    const url = resource instanceof Request ? resource.url : String(resource);
    if (url !== gatewayUrl || init?.method !== "POST" || typeof init.body !== "string")
      throw new Error("SUPPORTED_PREFIX_FETCH_FORBIDDEN");
    count++;
    if (count <= 4) {
      const expected = exchanges[count - 1]!;
      if (init.body !== expected.body) {
        gap = new NoSendPrefixGap(`request:${count}:byte:${firstDifferentByte(expected.body, init.body)}`,
          sha(expected.body), sha(init.body));
        throw gap;
      }
      const body = new ArrayBuffer(expected.raw.byteLength);
      new Uint8Array(body).set(expected.raw);
      const response = new Response(body, { status: expected.status, statusText: expected.statusText,
        headers: { "content-type": "application/json" } });
      served++;
      return response;
    }
    if (count === 5) {
      fifthBody = init.body;
      throw new Error(stopAfterFifth);
    }
    throw new Error("SUPPORTED_PREFIX_EXTRA_FETCH_FORBIDDEN");
  }) as typeof fetch;
  return { restore: () => { globalThis.fetch = previous; },
    summary: () => ({ count, served, fifthBody, gap }) };
}

function traceFromStdout(chunks: readonly string[]) {
  for (const line of chunks.join("").split("\n")) {
    try {
      const value = JSON.parse(line);
      if (value?.stage === "chapter_identity_reconsideration_attempt_failed" &&
        Array.isArray(value.agentTrace)) return value.agentTrace as unknown[];
    } catch { /* Other progress lines are not this controller's trace. */ }
  }
  throw new Error("SUPPORTED_PREFIX_CONTROLLER_TRACE_MISSING");
}

function verifyContinuation(recorded: ArchivedCase, trace: unknown[], fifthBody: string) {
  for (let index = 0; index < recorded.trace.length; index++)
    if (JSON.stringify(trace[index]) !== JSON.stringify(recorded.trace[index]))
      throw new NoSendPrefixGap(`trace:${index}`, sha(JSON.stringify(recorded.trace[index])),
        trace[index] === undefined ? null : sha(JSON.stringify(trace[index])));
  assert(trace.length === recorded.trace.length + 1,
    "SUPPORTED_PREFIX_CONTINUATION_TRACE_LENGTH_CHANGED");
  const feedback = object(trace.at(-1), "SUPPORTED_PREFIX_FEEDBACK_MISSING");
  assert(feedback.phase === "control" && feedback.turn === 4 &&
    feedback.action === "continue_required_work" &&
    feedback.progressKey === "IDENTITY_RECONSIDERATION_POSITIVE_SUPPORT_MISSING" &&
    typeof feedback.feedback === "string" &&
    feedback.feedback.includes("Add a source-backed same_object judgment") &&
    feedback.feedback.includes("or revise the object partition"),
  "SUPPORTED_PREFIX_POSITIVE_SUPPORT_FEEDBACK_MISSING");
  const request = object(JSON.parse(fifthBody), "SUPPORTED_PREFIX_FIFTH_REQUEST_INVALID");
  const messages = request.messages;
  assert(Array.isArray(messages) && messages.length >= 2,
    "SUPPORTED_PREFIX_FIFTH_HISTORY_MISSING");
  const last = object(messages.at(-1), "SUPPORTED_PREFIX_FIFTH_FEEDBACK_MISSING");
  const previous = object(messages.at(-2), "SUPPORTED_PREFIX_FOURTH_FINAL_MISSING");
  const originalFinal = object(recorded.trace.at(-1), "SUPPORTED_PREFIX_ARCHIVED_FINAL_MISSING");
  assert(last.role === "user" && last.content === feedback.feedback &&
    previous.role === "assistant" && previous.content === originalFinal.content &&
    !Object.hasOwn(request, "tools") && Object.hasOwn(request, "response_format"),
  "SUPPORTED_PREFIX_FIFTH_HISTORY_CHANGED");
  return feedback;
}

/** One offline controller operation; success means fifth request was captured, not sent. */
export async function runNoSendSupportedPrefixProbe(outPath?: string) {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error("SUPPORTED_PREFIX_FETCH_BEFORE_ARCHIVE_FORBIDDEN"); }) as typeof fetch;
  let interceptor: ReturnType<typeof installNoSendPrefixFetch> | null = null;
  try {
    const archived = await loadNoSendPrefixArchive();
    const dataset = await makeCases("supported");
    const codeFiles = {
      probe: fileURLToPath(import.meta.url),
      stage: fileURLToPath(new URL("../pipeline/identity-review-reconsideration.ts", import.meta.url)),
      fixtureBuilder: fileURLToPath(new URL("./identity-reconsideration-gateway-replay.ts", import.meta.url)),
      frozenPrefix: fileURLToPath(new URL("./identity-reconsideration-prefix.ts", import.meta.url)),
      frozenHistorian: fileURLToPath(new URL("./identity-reconsideration-local-teacher.ts", import.meta.url)),
      archiveLoader: fileURLToPath(new URL("./identity-reconsideration-archive.ts", import.meta.url)),
      chatAdapter: fileURLToPath(new URL("../pipeline/ollama.ts", import.meta.url)),
      llmTransport: fileURLToPath(new URL("../../../llm/src/index.ts", import.meta.url)),
    };
    const codeHashes = Object.fromEntries(await Promise.all(Object.entries(codeFiles)
      .map(async ([name, path]) => [name, sha(await readFile(path))])));
    const specimen = dataset.cases[0];
    assert(specimen?.id === "ch19-r32", "SUPPORTED_PREFIX_INPUT_SCOPE_CHANGED");
    specimen.historian.invocations.length = 0;
    specimen.historian.gaps.length = 0;
    const input: ReconsiderationInput = { ...specimen.input, config: { ...specimen.input.config,
      LLM_CHAT_PROVIDER: "vercel-ai-gateway", AI_GATEWAY_API_KEY: "no-send-audit-placeholder",
      AI_GATEWAY_MODEL: "openai/gpt-6-luna", AI_GATEWAY_REASONING_EFFORT: "none",
      AI_GATEWAY_STREAM: "0", IDENTITY_REVIEW_PERSISTENT_CONTEXT: "1",
      CONTENT_FINAL_PHASE_RESERVE: "1" } };
    const out = await privateIdentityArchivePath(outPath ??
      `.data/identity-reconsideration-20261001/supported-prefix-no-send/${randomUUID()}`);
    await mkdir(dirname(out), { recursive: true, mode: 0o700 });
    await mkdir(out, { mode: 0o700 });
    const stdout: string[] = [];
    const previousWrite = process.stdout.write.bind(process.stdout);
    let failure: unknown = null;
    interceptor = installNoSendPrefixFetch(archived.exchanges);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      stdout.push(String(chunk)); return true;
    }) as typeof process.stdout.write;
    try {
      await auditScope({ enabled: false }, () => reconsiderIdentityComponents(input,
        "inline", "bounded", "partition_supported"));
      failure = new Error("SUPPORTED_PREFIX_CONTROLLER_UNEXPECTED_SUCCESS");
    } catch (error) { failure = error; }
    finally { process.stdout.write = previousWrite; }
    const summary = interceptor.summary();
    const base = { purpose: "audit_only_forced_archived_prefix_no_send",
      coverage: "constructed_controller_continuation_from_original_recorded_replay_prefix",
      naturalGenerationUnderSupportedArm: false, realSourceSemanticGold: false,
      networkRequestsSent: 0, archivedResponsesServed: summary.served,
      fifthRequestCaptured: summary.fifthBody !== null, lineage: archived.lineage,
      inputHashes: dataset.hashes, codeHashes, archiveIntegrity: dataset.archiveIntegrity,
      archiveCoverage: dataset.archiveCoverage, provenanceGaps: dataset.provenanceGaps,
      historianQueryGaps: specimen.historian.gaps };
    let result: Record<string, unknown>;
    try {
      if (summary.gap) throw summary.gap;
      if (!causeHas(failure, stopAfterFifth) || summary.count !== 5 || !summary.fifthBody)
        throw failure;
      const trace = traceFromStdout(stdout);
      if (JSON.stringify(specimen.historian.invocations) !==
        JSON.stringify(archived.recorded.historianInvocations))
        throw new NoSendPrefixGap("historian:invocations",
          sha(JSON.stringify(archived.recorded.historianInvocations)),
          sha(JSON.stringify(specimen.historian.invocations)));
      if (JSON.stringify(specimen.historian.gaps) !== JSON.stringify(archived.recorded.historianGaps))
        throw new NoSendPrefixGap("historian:query_gaps",
          sha(JSON.stringify(archived.recorded.historianGaps)),
          sha(JSON.stringify(specimen.historian.gaps)));
      const feedback = verifyContinuation(archived.recorded, trace, summary.fifthBody);
      result = { ...base, status: "fifth_captured_no_send", fifthRequestHash: sha(summary.fifthBody),
        fifthRequestBody: summary.fifthBody, feedback, trace,
        historianInvocations: specimen.historian.invocations };
    } catch (error) {
      result = { ...base, status: "prefix_gap", coordinate: error instanceof NoSendPrefixGap
        ? error.coordinate : error instanceof Error ? error.message : String(error),
        expectedHash: error instanceof NoSendPrefixGap ? error.expectedHash : null,
        actualHash: error instanceof NoSendPrefixGap ? error.actualHash : null,
        observedRequestCount: summary.count, fifthRequestHash: summary.fifthBody ? sha(summary.fifthBody) : null };
    }
    await writeFile(resolve(out, "result.json"), JSON.stringify(result), { flag: "wx", mode: 0o600 });
    return { out, status: result.status, coordinate: result.coordinate ?? null,
      fifthRequestHash: result.fifthRequestHash ?? null, lineage: archived.lineage };
  } finally {
    interceptor?.restore();
    globalThis.fetch = previousFetch;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: "string" } } });
  runNoSendSupportedPrefixProbe(values.out)
    .then((result) => { process.stdout.write(`${JSON.stringify(result)}\n`);
      if (result.status !== "fifth_captured_no_send") process.exitCode = 1; })
    .catch((error) => { process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
      process.exitCode = 1; });
}
