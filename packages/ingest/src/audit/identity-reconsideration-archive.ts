/**
 * Freeze an offline Chapter 19 identity fixture from the private decision trail.
 * This never opens a database, invokes a model, or interprets source semantics.
 * Run from packages/ingest with `node --import tsx
 * src/audit/identity-reconsideration-archive.ts --bundle .data/.../ch19-archived-trail
 * --out .data/.../ch19-fixture`.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { reconstructAuditRequest, verifyAuditBundle } from "@lotm/llm/audit-bundle";

const workspace = fileURLToPath(new URL("../../../../", import.meta.url));
const privateRoot = resolve(workspace, ".data");
const parentId = "200d8bc9-9230-49c9-baa7-b54ea69cd1af";
const failedTurnId = "83a7b5b6-117f-445e-9816-9fe87ae8f117";
const knownRequestId = "029b7bc1-b40f-4295-ade1-b61e7b3a8329";

type Ref = { hash: string; bytes: number };
type AuditRecord = {
  id: string; parentId: string | null; sequence: number; type: string;
  payload: Ref;
};
type LoadedRecord = { record: AuditRecord; payload: any };

function assert(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Error(code);
}
function sha(bytes: Buffer | string) {
  return createHash("sha256").update(bytes).digest("hex");
}
export async function privateIdentityArchivePath(path: string) {
  const full = resolve(workspace, path);
  const part = relative(privateRoot, full);
  assert(part !== "" && !part.startsWith("..") && !isAbsolute(part), "IDENTITY_ARCHIVE_PRIVATE_PATH_REQUIRED");
  // Existing ancestors must not escape .data through a symlink.
  let ancestor = full;
  for (;;) {
    try {
      const real = await realpath(ancestor);
      const rel = relative(await realpath(privateRoot), real);
      assert(!rel.startsWith("..") && !isAbsolute(rel), "IDENTITY_ARCHIVE_PATH_ESCAPE");
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      assert(ancestor !== workspace, "IDENTITY_ARCHIVE_PATH_ESCAPE");
      ancestor = dirname(ancestor);
    }
  }
  return full;
}

export async function loadIdentityReconsiderationArchive(bundlePath: string) {
  const bundle = await privateIdentityArchivePath(bundlePath);
  const verification = await verifyAuditBundle(bundle);
  assert(verification.integrity === "verified", "IDENTITY_ARCHIVE_INTEGRITY_INVALID");
  assert(verification.coverage === "recorded" && verification.gaps.length === 0,
    "IDENTITY_ARCHIVE_COVERAGE_INCOMPLETE");
  const manifest = JSON.parse(await readFile(resolve(bundle, "manifest.json"), "utf8")) as {
    records: Array<{ id: string; content: Ref }>;
    sessions: Array<{ id: string; content: Ref }>;
  };
  const blob = async (ref: Ref) => {
    assert(/^[a-f0-9]{64}$/.test(ref.hash), "IDENTITY_ARCHIVE_BLOB_REF_INVALID");
    const bytes = await readFile(resolve(bundle, "blobs", ref.hash));
    assert(bytes.length === ref.bytes && sha(bytes) === ref.hash, "IDENTITY_ARCHIVE_BLOB_CORRUPT");
    return JSON.parse(bytes.toString("utf8"));
  };
  const records = new Map<string, LoadedRecord>();
  for (const entry of manifest.records) {
    const record = await blob(entry.content) as AuditRecord;
    assert(record.id === entry.id, "IDENTITY_ARCHIVE_RECORD_ID_MISMATCH");
    records.set(record.id, { record, payload: await blob(record.payload) });
  }
  const child = (id: string, type?: string) => [...records.values()]
    .filter(({ record }) => record.parentId === id && (!type || record.type === type))
    .sort((left, right) => left.record.sequence - right.record.sequence);
  const descendants = (id: string) => {
    const all: LoadedRecord[] = [];
    const queue = [id];
    for (const next of queue) for (const entry of child(next)) {
      all.push(entry);
      queue.push(entry.record.id);
    }
    return all.sort((left, right) => left.record.sequence - right.record.sequence);
  };
  const parent = records.get(parentId);
  assert(parent?.record.type === "operation_start", "IDENTITY_ARCHIVE_PARENT_MISSING");
  const key = parent.payload?.input?.key;
  assert(Array.isArray(key?.assignments) && key.assignments.length === 58,
    "IDENTITY_ARCHIVE_PARENT_ASSIGNMENTS_MISSING");
  assert(Array.isArray(key?.source) && key.source.length === 62,
    "IDENTITY_ARCHIVE_PARENT_SOURCE_MISSING");
  const turns = child(parentId, "operation_start")
    .filter(({ payload }) => payload?.operation === "chapter_identity_comparison")
    .map(({ record, payload }) => {
      const handle = payload.input?.referentHandle as string;
      const outcome = child(record.id).find(({ record: row }) =>
        row.type === "operation_succeeded" || row.type === "operation_failed");
      assert(outcome, `IDENTITY_ARCHIVE_TURN_OUTCOME_MISSING:${handle}`);
      return {
        handle, operationId: record.id, sequence: record.sequence,
        input: payload.input,
        outcome: outcome.record.type,
        output: outcome.record.type === "operation_succeeded" ? outcome.payload.output : null,
        error: outcome.record.type === "operation_failed" ? outcome.payload.error : null,
        descendantRecordIds: descendants(record.id).map(({ record: row }) => row.id),
        requests: descendants(record.id).filter(({ record: row }) => row.type === "request")
          .map(({ record: row, payload: request }) => ({
            id: row.id, sequence: row.sequence, bodyHash: request.bodyHash,
            bodyBytes: Buffer.byteLength(request.body),
          })),
      };
    });
  assert(turns.length === 33 && turns.every((turn, index) => turn.handle === `r${index}`),
    "IDENTITY_ARCHIVE_TURN_ORDER_INVALID");
  assert(turns.slice(0, 32).every((turn) => turn.outcome === "operation_succeeded") &&
    turns[32]?.operationId === failedTurnId && turns[32].outcome === "operation_failed",
  "IDENTITY_ARCHIVE_PREFIX_OUTCOME_INVALID");
  const r32Attempts = child(failedTurnId, "operation_start")
    .filter(({ payload }) => payload?.operation === "chapter_identity_review");
  assert(r32Attempts.length === 4, "IDENTITY_ARCHIVE_FAILURE_ATTEMPTS_INVALID");
  const r32Proposals = descendants(failedTurnId).filter(({ record, payload }) =>
    record.type === "agent_event" && payload?.phase === "assistant" &&
    payload.content && !payload.toolCalls?.length).flatMap(({ record, payload }) => {
      try {
        const result = JSON.parse(payload.content);
        return Array.isArray(result.comparisons) &&
          ["c8", "c22"].every((handle) => result.comparisons.some((row: any) =>
            row.candidateHandle === handle && row.relationship === "same_object"))
          ? [{ eventId: record.id, attemptId: record.parentId!, sequence: record.sequence, result }]
          : [];
      } catch { return []; }
    }).sort((left, right) => left.sequence - right.sequence);
  const r32ProvisionalProposal = r32Proposals.at(-1);
  assert(r32ProvisionalProposal, "IDENTITY_ARCHIVE_R32_PROPOSAL_MISSING");
  const r32InspectedSourceIds = [...new Set(child(r32ProvisionalProposal.attemptId, "agent_event")
    .filter(({ record, payload }) => record.sequence < r32ProvisionalProposal.sequence &&
      payload?.phase === "tool_result")
    .flatMap(({ payload }) => (payload.result?.sourceBlocks ?? []).map((block: any) => block.id)))];
  assert(turns[32]!.requests.some((request) => request.id === knownRequestId),
    "IDENTITY_ARCHIVE_R32_REQUEST_MISSING");
  for (const turn of turns) {
    const first = turn.requests[0];
    assert(first, `IDENTITY_ARCHIVE_TURN_REQUEST_MISSING:${turn.handle}`);
    const wire = await reconstructAuditRequest(bundle, first.id);
    const body = JSON.parse(wire.body);
    const packet = JSON.parse(body.messages?.find((message: any) => message.role === "user")?.content ?? "null");
    assert(Array.isArray(packet?.reviewedSourceBlocks),
      `IDENTITY_ARCHIVE_SHOWN_SOURCE_MISSING:${turn.handle}`);
    Object.assign(turn, {
      shownCompleteCurrentSourceBlockIds: packet.reviewedSourceBlocks.map((block: any) => block.id),
      initialWire: { id: first.id, bodyHash: wire.bodyHash, bytes: Buffer.byteLength(wire.body),
        model: body.model, temperature: body.temperature, seedPresent: "seed" in body },
    });
  }
  const focusedWires = [];
  for (const turn of [turns[11]!, turns[29]!, turns[32]!]) {
    for (const request of turn.requests) {
      const wire = await reconstructAuditRequest(bundle, request.id);
      const body = JSON.parse(wire.body);
      assert(body.model === "openai/gpt-6-luna" && body.temperature === 0 && !("seed" in body),
        `IDENTITY_ARCHIVE_REQUEST_MODEL_PARAMETERS_UNEXPECTED:${turn.handle}`);
      focusedWires.push({ turn: turn.handle, id: request.id, bodyHash: wire.bodyHash,
        bytes: Buffer.byteLength(wire.body) });
    }
  }
  assert(key.model === "vercel-ai-gateway:openai/gpt-6-luna:reasoning-none",
    "IDENTITY_ARCHIVE_MODEL_UNEXPECTED");
  // These are provenance assertions, not a semantic gold rebind to either prior.
  for (const index of [11, 29]) {
    const candidates = key.assignments[index].manifest?.priorCorpusTargets ?? [];
    assert(candidates.some((candidate: any) => candidate.targetHandle === "p46") &&
      candidates.some((candidate: any) => candidate.targetHandle === "p47"),
    `IDENTITY_ARCHIVE_ORIGINAL_CANDIDATES_MISSING:r${index}`);
    const selected = turns[index]!.output?.result?.comparisons ?? [];
    const bindings = turns[index]!.input?.candidateBindings ?? [];
    const relation = (prior: string) => selected.find((row: any) =>
      bindings.some((binding: any) => binding.candidateHandle === row.candidateHandle &&
        binding.priorTarget?.objectHandle === prior))?.relationship;
    assert(relation("p47") === "same_object" && relation("p46") === "uncertain",
      `IDENTITY_ARCHIVE_PRIOR_DECISION_UNEXPECTED:r${index}`);
  }
  const r32Bindings = turns[32]!.input.candidateBindings;
  assert(r32Bindings.some((binding: any) => binding.candidateHandle === "c8" &&
    binding.priorTarget?.objectHandle === "p47" &&
    ["r11", "r29"].every((handle) => binding.referentHandles.includes(handle))) &&
    r32Bindings.some((binding: any) => binding.candidateHandle === "c22" &&
      binding.priorTarget?.objectHandle === "p46"),
    "IDENTITY_ARCHIVE_CONFLICT_BINDINGS_UNEXPECTED");
  const request = await reconstructAuditRequest(bundle, knownRequestId);
  assert(sha(request.body) === request.bodyHash, "IDENTITY_ARCHIVE_ORDERED_REQUEST_INVALID");
  const requestBody = JSON.parse(request.body);
  assert(requestBody.model === "openai/gpt-6-luna" && requestBody.temperature === 0 &&
    !("seed" in requestBody), "IDENTITY_ARCHIVE_REQUEST_MODEL_PARAMETERS_UNEXPECTED");
  return {
    bundle, verification, sessionIds: manifest.sessions.map((session) => session.id),
    parentInput: key, turns, focusedWires, r32AttemptIds: r32Attempts.map(({ record }) => record.id),
    r32ProvisionalProposal: { ...r32ProvisionalProposal, inspectedCompleteCurrentSourceBlockIds: r32InspectedSourceIds },
    request, records,
  };
}

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2).filter((arg) => arg !== "--"),
    options: { bundle: { type: "string" }, out: { type: "string" } } });
  assert(values.bundle, "IDENTITY_ARCHIVE_BUNDLE_REQUIRED");
  const loaded = await loadIdentityReconsiderationArchive(values.bundle);
  const summary = {
    integrity: loaded.verification.integrity, coverage: loaded.verification.coverage,
    gaps: loaded.verification.gaps, sessionIds: loaded.sessionIds,
    parentId, assignments: loaded.parentInput.assignments.length,
    sourceBlocks: loaded.parentInput.source.length,
    acceptedPrefixTurns: loaded.turns.slice(0, 32).length,
    failedTurn: loaded.turns[32]!.handle, attempts: loaded.r32AttemptIds.length,
    model: loaded.parentInput.model,
    r32RequestId: knownRequestId, r32BodyHash: loaded.request.bodyHash,
    r32RequestBytes: Buffer.byteLength(loaded.request.body),
  };
  if (values.out) {
    const out = await privateIdentityArchivePath(values.out);
    await mkdir(out, { mode: 0o700 });
    await writeFile(resolve(out, "fixture.json"), JSON.stringify({
      archiveBundle: relative(out, loaded.bundle), summary,
      parentInput: loaded.parentInput,
      turns: loaded.turns,
      focusedWires: loaded.focusedWires,
      r32AttemptIds: loaded.r32AttemptIds,
      r32ProvisionalProposal: loaded.r32ProvisionalProposal,
      interpretation: "Archived accepted-prefix/controller inputs only; no model or corrected-prefix gold verdict.",
    }), { flag: "wx", mode: 0o600 });
    await writeFile(resolve(out, "r32-request-body.json"), loaded.request.body,
      { flag: "wx", mode: 0o600 });
  }
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((error) => { process.stderr.write(`${error instanceof Error ? error.message : error}\n`); process.exitCode = 1; });
