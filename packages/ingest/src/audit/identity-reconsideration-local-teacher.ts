/** Local-only, source-private diagnostic of the production focused owner. */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { auditRecord, auditScope } from "@lotm/llm/audit";
import { getConfig } from "../config";
import type { Historian } from "../pipeline/historian";
import { buildReconsiderationScope, reconsiderIdentityComponents, type ReconsiderationInput,
  type ReconsiderationPresentation } from "../pipeline/identity-review-reconsideration";
import { loadIdentityReconsiderationArchive, privateIdentityArchivePath } from "./identity-reconsideration-archive";
import { reconstructAcceptedPrefix, type FrozenIdentityFixture } from "./identity-reconsideration-prefix";

const workspace = fileURLToPath(new URL("../../../../", import.meta.url));
const baseUrl = "http://127.0.0.1:11434";
const model = "gemma4:31b-mlx";
const digest = "637cc0ff15709212de4aa694be67e3af5e80533ca538c86ad69c53c511e40840";
const frozenBundle = ".data/identity-reconsideration-20260930/ch19-archived-trail";
const frozenFixture = ".data/identity-reconsideration-20260930/ch19-fixture-v3/fixture.json";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const prepareStop = "LOCAL_TEACHER_PREPARED_FIRST_CHAT_NO_SEND";
const chatCapStop = "LOCAL_TEACHER_CHAT_REQUEST_CAP_EXHAUSTED";
function hasErrorCause(error: unknown, message: string) {
  for (let current = error, depth = 0; current instanceof Error && depth < 8;
    current = current.cause, depth++)
    if (current.message === message) return true;
  return false;
}

function captureLocalChat(maxChatRequests: number, prepare: boolean) {
  const originalFetch = globalThis.fetch;
  let intercepted = 0;
  let dispatched = 0;
  let firstBody: string | null = null;
  globalThis.fetch = (async (resource: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(resource instanceof Request ? resource.url : String(resource));
    if (url.href !== `${baseUrl}/api/chat`) throw new Error("LOCAL_TEACHER_CHAT_TARGET_FORBIDDEN");
    if (intercepted >= maxChatRequests) throw new Error(chatCapStop);
    intercepted++;
    if (firstBody === null && typeof init?.body === "string") firstBody = init.body;
    if (prepare) throw new Error(prepareStop);
    dispatched++;
    return originalFetch(resource, init);
  }) as typeof fetch;
  return {
    restore: () => { globalThis.fetch = originalFetch; },
    summary: () => ({ intercepted, dispatched, firstBody }),
  };
}

type Evidence = {
  recordId: string;
  candidateSetId: string;
  candidateHandle: string;
  entityRef: string;
  originalQuery: string;
  facts: any;
  neighbors: any;
  reviewedIdentityHistory: any;
};

export function archivedPriorEvidence(archive: Awaited<ReturnType<typeof loadIdentityReconsiderationArchive>>) {
  const byReceipt = new Map<string, Evidence[]>();
  const turnsByOperation = new Map(archive.turns.map((turn) => [turn.operationId, turn]));
  const operationOf = (start: string | null) => {
    let id = start;
    while (id) {
      const turn = turnsByOperation.get(id);
      if (turn) return turn;
      id = archive.records.get(id)?.record.parentId ?? null;
    }
    return null;
  };
  for (const { record, payload } of archive.records.values()) {
    if (record.type !== "agent_event" || payload?.phase !== "tool_result" ||
      payload?.toolName !== "inspect_prior_target") continue;
    const turn = operationOf(record.parentId);
    const binding = turn?.input.candidateBindings.find((candidate: any) =>
      candidate.candidateHandle === payload.arguments?.candidateHandle);
    const target = binding?.priorTarget;
    const entityRef = payload.result?.facts?.entityRef;
    if (!target || !entityRef || entityRef !== payload.result?.neighbors?.entityRef)
      throw new Error(`LOCAL_TEACHER_ARCHIVED_PRIOR_BINDING_INVALID:${record.id}`);
    // A coalesced candidate's retained group receipt can differ from this
    // member's own original receipt (r29/p47 does). Both are explicit in the
    // archived binding, and the recorded tool result identifies this option.
    for (const receipt of [target, binding.priorCardSource].filter(Boolean)) {
      const key = `${receipt.candidateSetId}:${receipt.candidateHandle}`;
      const evidence: Evidence = {
        recordId: record.id, candidateSetId: receipt.candidateSetId,
        candidateHandle: receipt.candidateHandle, entityRef,
        originalQuery: payload.arguments.query, facts: payload.result.facts,
        neighbors: payload.result.neighbors,
        reviewedIdentityHistory: payload.result.reviewedIdentityHistory,
      };
      if (!byReceipt.get(key)?.some((row) => row.recordId === record.id))
        byReceipt.set(key, [...(byReceipt.get(key) ?? []), evidence]);
    }
  }
  for (const [key, rows] of byReceipt)
    if (new Set(rows.map((row) => row.entityRef)).size !== 1)
      throw new Error(`LOCAL_TEACHER_ARCHIVED_PRIOR_ENTITY_CONFLICT:${key}`);
  return byReceipt;
}

export function frozenHistorian(byReceipt: Map<string, Evidence[]>) {
  const byEntity = new Map<string, Evidence[]>();
  for (const rows of byReceipt.values()) for (const row of rows)
    if (!byEntity.get(row.entityRef)?.some((existing) => existing.recordId === row.recordId))
      byEntity.set(row.entityRef, [...(byEntity.get(row.entityRef) ?? []), row]);
  const gaps: Array<Record<string, unknown>> = [];
  const invocations: Array<Record<string, unknown>> = [];
  const key = (setId: string, handle: string) => `${setId}:${handle}`;
  const contextFrom = (row: Evidence) => {
    const history = row.reviewedIdentityHistory;
    if (!history || history.availability === "legacy_unavailable") return null;
    const occurrence = (source: any) => source ? {
      id: source.recordId, visibleFromChapter: source.chapter,
      occurrenceText: source.occurrenceText, reviewedMeaning: source.reviewedMeaning,
      sourceDocumentId: source.source?.documentId,
      sourceBlockId: source.source?.blockDatabaseId,
      sourceBlockText: source.source?.blockText,
      exactText: source.source?.exactText,
      exactTextHash: source.source?.exactTextHash,
    } : null;
    return {
      entry: { availability: history.availability, origin: occurrence(history.origin),
        latest: occurrence(history.latest) },
      distinctions: history.distinctions ?? [],
      historyScope: history.historyScope,
      olderHistoryPageAvailable: history.olderHistoryPageAvailable ?? false,
    };
  };
  const historian = {
    resolutionCandidateEntityId: (setId: string, handle: string) => {
      const rows = byReceipt.get(key(setId, handle));
      if (!rows?.length) {
        gaps.push({ kind: "unrecorded_candidate_entity_binding", candidateSetId: setId,
          candidateHandle: handle });
        return null;
      }
      return rows[0]!.entityRef;
    },
    reviewedIdentityContextForCandidate: (setId: string, handle: string) => {
      const rows = byReceipt.get(key(setId, handle));
      if (!rows?.length) {
        gaps.push({ kind: "unrecorded_candidate_history", candidateSetId: setId,
          candidateHandle: handle });
        return null;
      }
      return contextFrom(rows[0]!);
    },
    call: async (name: string, args: { entityRef: string; query?: string }) => {
      if (name !== "get_prior_entity_facts" && name !== "get_prior_neighbors")
        throw new Error(`LOCAL_TEACHER_HISTORIAN_TOOL_FORBIDDEN:${name}`);
      const rows = byEntity.get(args.entityRef) ?? [];
      const exact = rows.find((row) => row.originalQuery === args.query);
      const same = rows.length && rows.every((row) =>
        JSON.stringify(name === "get_prior_entity_facts" ? row.facts : row.neighbors) ===
        JSON.stringify(name === "get_prior_entity_facts" ? rows[0]!.facts : rows[0]!.neighbors));
      const chosen = exact ?? (same ? rows[0] : null);
      const mismatch = name === "get_prior_entity_facts" && !exact;
      const provenance = { mode: chosen ? (mismatch ? "archived_snapshot_query_mismatch" : "archived_result") :
        "archived_lookup_unavailable", requestedQuery: args.query ?? null,
        archiveEventIds: rows.map((row) => row.recordId),
        archivedQueries: rows.map((row) => row.originalQuery) };
      if (!chosen) gaps.push({ kind: "archived_lookup_unavailable", name, entityRef: args.entityRef,
        query: args.query ?? null, archiveEventIds: provenance.archiveEventIds });
      else if (mismatch) gaps.push({ kind: "archived_query_mismatch", name, entityRef: args.entityRef,
        query: args.query ?? null, archiveEventIds: provenance.archiveEventIds });
      const result = chosen
        ? { ...(name === "get_prior_entity_facts" ? chosen.facts : chosen.neighbors),
          auditOfflineEvidence: provenance }
        : { status: "offline_archived_lookup_unavailable", entityRef: args.entityRef,
          auditOfflineEvidence: provenance };
      invocations.push({ name, args, result });
      auditRecord("local_teacher_frozen_historian_lookup", { name, args, result });
      return result;
    },
  } as unknown as Historian;
  return { historian, gaps, invocations };
}

async function localModelStatus() {
  const [tags, ps] = await Promise.all([
    fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(10_000) }),
    fetch(`${baseUrl}/api/ps`, { signal: AbortSignal.timeout(10_000) }),
  ]);
  if (!tags.ok || !ps.ok) throw new Error("LOCAL_TEACHER_OLLAMA_PREFLIGHT_FAILED");
  const installed = (await tags.json() as any).models?.find((entry: any) => entry.name === model);
  if (installed?.digest !== digest) throw new Error("LOCAL_TEACHER_MODEL_DIGEST_MISMATCH");
  return { installed: { name: installed.name, digest: installed.digest, size: installed.size },
    loadedBefore: (await ps.json() as any).models?.map((entry: any) => ({ name: entry.name,
      digest: entry.digest, size_vram: entry.size_vram })) ?? [] };
}

async function main() {
  const { values } = parseArgs({ options: {
    out: { type: "string" }, presentation: { type: "string" },
    "max-chat-requests": { type: "string" }, prepare: { type: "boolean" },
  } });
  const requestedPresentation = values.presentation ?? "inline";
  if (requestedPresentation !== "inline" && requestedPresentation !== "shared_history")
    throw new Error("LOCAL_TEACHER_PRESENTATION_INVALID");
  const presentation: ReconsiderationPresentation = requestedPresentation;
  const maxChatRequests = Number(values["max-chat-requests"] ?? "8");
  if (!Number.isInteger(maxChatRequests) || maxChatRequests < 1 || maxChatRequests > 8)
    throw new Error("LOCAL_TEACHER_CHAT_REQUEST_CAP_INVALID");
  const prepare = values.prepare ?? false;
  const out = await privateIdentityArchivePath(values.out ??
    `.data/identity-reconsideration-20260930/local-teacher/${randomUUID()}`);
  await mkdir(out, { recursive: true, mode: 0o700 });
  const archive = await loadIdentityReconsiderationArchive(frozenBundle);
  const fixtureBytes = await readFile(resolve(workspace, frozenFixture));
  const fixture = JSON.parse(fixtureBytes.toString("utf8")) as FrozenIdentityFixture;
  const prefix = reconstructAcceptedPrefix(fixture);
  const prior = frozenHistorian(archivedPriorEvidence(archive));
  const proposal = fixture.r32ProvisionalProposal;
  if (!proposal || proposal.eventId !== "70310b91-4c26-4874-ab4a-653114ee1b5d")
    throw new Error("LOCAL_TEACHER_TRIGGER_PROPOSAL_MISSING");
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
  if (!selected) throw new Error("LOCAL_TEACHER_SELECTED_GROUP_MISSING");
  const config = { ...getConfig(), LLM_CHAT_PROVIDER: "ollama" as const,
    OLLAMA_BASE_URL: baseUrl, OLLAMA_EXTRACTION_MODEL: model,
    IDENTITY_REVIEW_PERSISTENT_CONTEXT: "1" as const,
    CONTENT_FINAL_PHASE_RESERVE: "1" as const };
  if (config.LLM_CHAT_PROVIDER !== "ollama" || config.OLLAMA_BASE_URL !== baseUrl ||
    config.OLLAMA_EXTRACTION_MODEL !== model) throw new Error("LOCAL_TEACHER_PROVIDER_NOT_PINNED");
  const input: ReconsiderationInput = {
    config, chapter: 19, current: prefix.items[32]!, blocks: prefix.blocks,
    currentMember: { item: prefix.items[32]!, kind: proposal.result.designationKind,
      designationText: null },
    groups: prefix.groups, selectedGroups: new Set([selected]),
    selectedPriorKeys: new Set(["p46"]),
    comparisons: [...prefix.comparisons, triggerRecord], historian: prior.historian,
    priorObjectHandle: (target) => target.handle,
  };
  const scope = buildReconsiderationScope(input);
  const modelStatus = prepare ? { preflight: "skipped_no_send_prepare" } : await localModelStatus();
  const teacherSourceHash = sha((await readFile(fileURLToPath(import.meta.url))).toString("utf8"));
  const stageSourceHash = sha((await readFile(fileURLToPath(new URL(
    "../pipeline/identity-review-reconsideration.ts", import.meta.url)))).toString("utf8"));
  const metadata = {
    purpose: "local_teacher_diagnostic_not_production_gate",
    provider: "ollama", baseUrl, model, modelDigest: digest, modelStatus, chapter: 19,
    presentation, maxChatRequests, prepare,
    teacherSourceHash, stageSourceHash,
    fixtureHash: sha(fixtureBytes.toString("utf8")),
    archiveIntegrity: archive.verification.integrity,
    archiveCoverage: archive.verification.coverage,
    sourceBlockHashes: prefix.blocks.map((block) => ({ id: block.id, sha256: sha(block.text) })),
    acceptedPrefix: "r0-r31", trigger: "r32_last_archived_unaccepted_proposal",
    triggerEventId: proposal.eventId, provenanceGaps: prefix.provenanceGaps,
    affectedHandles: scope.affected.map((item) => item.handle),
    revisableRows: scope.rows.length, shownBlocks: scope.shownBlocks.length,
    originalPriorOptions: scope.priorOptions.length,
    limitations: ["Archived prior lookups are frozen query-specific snapshots, not a live historian",
      "An archived snapshot shown for a different query is explicitly marked",
      "The r32 triggering proposal failed historically and is not semantic gold",
      "Local 31B proposals do not validate the hosted production Luna stage"],
  };
  await writeFile(resolve(out, "metadata.json"), JSON.stringify(metadata), { flag: "wx", mode: 0o600 });
  const sessionId = randomUUID();
  let outcome: "succeeded" | "failed" | "prepared" = "succeeded";
  let failureCode: string | null = null;
  let result: Awaited<ReturnType<typeof reconsiderIdentityComponents>> | null = null;
  const originalWrite = process.stdout.write.bind(process.stdout);
  const logs: string[] = [];
  // The production owner prints full private trace on failure. Keep it private.
  process.stdout.write = ((chunk: string | Uint8Array) => {
    logs.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  const chat = captureLocalChat(maxChatRequests, prepare);
  try {
    result = await auditScope({ enabled: true, directory: resolve(out, "model-audit"),
      sessionId, context: { book: "LOTM", chapter: 19,
        command: "identity-reconsideration-local-teacher" } }, async () => {
      auditRecord("local_teacher_run_metadata", metadata);
      return reconsiderIdentityComponents(input, presentation);
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : String(error);
    if (prepare && hasErrorCause(error, prepareStop) && chat.summary().firstBody !== null)
      outcome = "prepared";
    else { outcome = "failed"; failureCode = hasErrorCause(error, chatCapStop) ? chatCapStop : code; }
  } finally {
    chat.restore();
    process.stdout.write = originalWrite;
  }
  const chatSummary = chat.summary();
  if (prepare && chatSummary.firstBody !== null)
    await writeFile(resolve(out, "prepared-first-wire.json"), JSON.stringify({
      presentation, body: chatSummary.firstBody, bodyHash: sha(chatSummary.firstBody),
      bodyBytes: Buffer.byteLength(chatSummary.firstBody), dispatched: chatSummary.dispatched,
    }), { flag: "wx", mode: 0o600 });
  const report = { outcome, failureCode, sessionId,
    presentation, maxChatRequests, chatRequestsIntercepted: chatSummary.intercepted,
    chatRequestsDispatched: chatSummary.dispatched,
    firstChatBodyHash: chatSummary.firstBody === null ? null : sha(chatSummary.firstBody),
    firstChatBodyBytes: chatSummary.firstBody === null ? null : Buffer.byteLength(chatSummary.firstBody),
    response: result?.response ?? null, trace: result?.trace ?? null,
    applied: result ? { groups: result.groups, comparisons: result.comparisons,
      distinct: result.distinct, revisionRoutedReferentHandles: result.revisionRoutedReferentHandles,
      shownBlockIds: result.shownBlockIds, inspectedBlockIds: result.inspectedBlockIds } : null,
    historianInvocations: prior.invocations, historianGaps: prior.gaps,
    privateStdout: logs };
  await writeFile(resolve(out, "result.json"), JSON.stringify(report), { flag: "wx", mode: 0o600 });
  process.stdout.write(`${JSON.stringify({ out, outcome, failureCode, sessionId,
    model, digest, presentation, maxChatRequests,
    chatRequestsDispatched: chatSummary.dispatched,
    firstChatBodyHash: report.firstChatBodyHash,
    affectedReferents: scope.affected.length,
    rows: scope.rows.length, sourceBlocks: scope.shownBlocks.length,
    historianInvocations: prior.invocations.length, historianGaps: prior.gaps.length,
    traceEvents: result?.trace.length ?? null })}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((error) => { process.stderr.write(`${error instanceof Error ? error.message : error}\n`); process.exitCode = 1; });
