/**
 * Read-only bridge between a recorded batched identity review (the private
 * decision trail, .data/model-audit) and a frozen chapter input
 * (identity-batched freeze). It reads the recorded per-window trace (request
 * hash, window referents, accepted output, first wire request) and rebuilds
 * each window's request with the production builder from the frozen input,
 * the recorded request arm and the recorded accepted outputs of the earlier
 * windows. No model calls, no database.
 *
 * A match proves the freeze reproduces production's request bytes for that
 * window; it says nothing about model output, which is not deterministic.
 */
import { createHash } from "node:crypto";
import { openTrailStore } from "@lotm/llm/trail-store";
import {
  buildWindowMessages,
  planWindows,
  type BatchedWindowOutput,
  type FrozenChapter,
  type RequestArm,
} from "../pipeline/identity-batched-core";
import { batchedWindowSettings } from "../pipeline/identity-batched-windows";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

type TrailRecord = {
  id: string;
  sequence: number;
  parentId?: string | null;
  type: string;
  context?: { chapter?: number; ingestionRunId?: string };
  payload?: { hash: string };
};

export type RecordedWindow = {
  index: number;
  label: string;
  referents: string[];
  requestSha256: string;
  output: BatchedWindowOutput;
  /** The window's first wire request (retry 0, before repair turns), when the call was observed. */
  firstRequest: { recordId: string; blobHash: string } | null;
  /** Usage receipts of every observed call for this window: repair turns and retries included. */
  calls: Array<{ inputTokens: number; outputTokens: number; durationMs: number }>;
};

export type RecordedBatchedReview = {
  chapter: number;
  ingestionRunId: string;
  operationId: string;
  cacheHit: boolean;
  /** As the run recorded it; runs before request arms recorded none (the v8 conversation). */
  arm: RequestArm | null;
  windows: RecordedWindow[];
};

/**
 * Every successful chapter-assignment review of a session that ran the
 * batched windows, in trail order. A cache hit replays a stored trace; it is
 * listed with cacheHit true and no wire requests.
 */
export async function readRecordedBatchedReviews(input: { auditRoot: string; sessionId: string }) {
  // Loose or packed alike: the trail accessor is the only reader of trail files.
  const store = openTrailStore(input.auditRoot);
  const stored = store.readSessionRecords(input.sessionId);
  if (!stored.length && !store.readSessionManifest(input.sessionId)) throw new Error("IDENTITY_REPLAY_SESSION_UNAVAILABLE");
  const records = stored.map(({ bytes }) => JSON.parse(bytes.toString("utf8")) as TrailRecord);
  records.sort((left, right) => left.sequence - right.sequence);
  const children = new Map<string, TrailRecord[]>();
  for (const record of records) {
    if (!record.parentId) continue;
    const list = children.get(record.parentId) ?? [];
    list.push(record);
    children.set(record.parentId, list);
  }
  const blobs = new Map<string, unknown>();
  const blob = async (hash: string) => {
    if (!blobs.has(hash)) {
      const bytes = store.readBlob(hash);
      if (!bytes) throw new Error("IDENTITY_REPLAY_BLOB_UNAVAILABLE");
      blobs.set(hash, JSON.parse(bytes.toString("utf8")));
    }
    return blobs.get(hash) as Record<string, unknown>;
  };
  const endOf = (id: string) => (children.get(id) ?? [])
    .find((record) => record.type === "operation_succeeded" || record.type === "operation_failed");

  const reviews: RecordedBatchedReview[] = [];
  for (const record of records) {
    if (record.type !== "operation_start" || !record.payload) continue;
    const start = await blob(record.payload.hash) as { operation?: string; input?: { key?: { phase?: string } } };
    if (start.operation !== "artifact_cache" || start.input?.key?.phase !== "chapter_assignment_review") continue;
    const end = endOf(record.id);
    if (end?.type !== "operation_succeeded" || !end.payload) continue;
    const result = await blob(end.payload.hash) as {
      output: { cacheHit: boolean; value: { toolTrace: Array<{ toolName: string; arguments: Record<string, unknown>; result: Record<string, unknown> }> } };
    };
    const trace = result.output.value.toolTrace;
    const handles = trace.find((step) => step.toolName === "identity_batched_handles");
    if (!handles) continue; // the per-referent comparison owner, not batched windows
    // First wire request of each window: the earliest identity_batched_window
    // operation under this cache operation whose first request names it.
    const firstRequests = new Map<number, RecordedWindow["firstRequest"]>();
    const calls = new Map<number, RecordedWindow["calls"]>();
    for (const child of children.get(record.id) ?? []) {
      if (child.type !== "operation_start" || !child.payload) continue;
      if ((await blob(child.payload.hash) as { operation?: string }).operation !== "identity_batched_window") continue;
      const request = (children.get(child.id) ?? []).find((item) => item.type === "request");
      if (!request?.payload) continue;
      const wire = await blob(request.payload.hash) as { body?: string };
      const messages = (JSON.parse(wire.body ?? "{}") as { messages?: Array<{ content: string }> }).messages ?? [];
      // The window being decided is the last window message: earlier ones are
      // history (full arm), later user turns are repair feedback.
      const window = messages.map((message) => message.content).findLast((content) => content.startsWith('{"window"'));
      const label = window ? (JSON.parse(window) as { window?: string }).window : undefined;
      const index = label ? Number(label.split(" of ")[0]) - 1 : -1;
      if (index < 0) continue;
      if (!firstRequests.has(index)) firstRequests.set(index, { recordId: request.id, blobHash: request.payload.hash });
      for (const usage of (children.get(child.id) ?? []).filter((item) => item.type === "model_usage" && item.payload)) {
        const receipt = await blob(usage.payload!.hash) as { inputTokens?: number; outputTokens?: number; durationMs?: number };
        calls.set(index, [...(calls.get(index) ?? []), {
          inputTokens: receipt.inputTokens ?? 0, outputTokens: receipt.outputTokens ?? 0, durationMs: receipt.durationMs ?? 0,
        }]);
      }
    }
    const windows = trace.filter((step) => step.toolName === "identity_batched_window").map((step, index): RecordedWindow => ({
      index,
      label: String(step.arguments.window),
      referents: step.arguments.referents as string[],
      requestSha256: String(step.arguments.requestSha256),
      output: step.result.output as BatchedWindowOutput,
      firstRequest: firstRequests.get(index) ?? null,
      calls: calls.get(index) ?? [],
    }));
    reviews.push({
      chapter: Number(record.context?.chapter),
      ingestionRunId: String(record.context?.ingestionRunId),
      operationId: record.id,
      cacheHit: result.output.cacheHit,
      arm: (handles.arguments.arm as RequestArm | undefined) ?? null,
      windows,
    });
  }
  return reviews;
}

export type RebuiltWindow = {
  index: number;
  label: string;
  referentsMatch: boolean;
  requestSha256: string;
  recordedSha256: string;
  equal: boolean;
};

/**
 * Rebuilds each recorded window's request from the frozen chapter with the
 * production planner and builder. Earlier windows contribute their recorded
 * accepted outputs, as production's history did; `arm` is the request arm
 * production ran (pass the recorded arm, adjusted for flags the run's code
 * predates).
 */
export function rebuildRecordedWindows(chapter: FrozenChapter, review: RecordedBatchedReview, arm: RequestArm): RebuiltWindow[] {
  const windows = planWindows(chapter.referents, batchedWindowSettings.windowSize);
  const history: Array<{ index: number; content: string }> = [];
  return review.windows.map((recorded) => {
    const planned = windows[recorded.index];
    const referentsMatch = windows.length === review.windows.length &&
      JSON.stringify(planned) === JSON.stringify(recorded.referents);
    const requestSha256 = planned ? sha256(JSON.stringify(buildWindowMessages(chapter, windows, recorded.index, history, arm))) : "";
    history.push({ index: recorded.index, content: JSON.stringify(recorded.output) });
    return {
      index: recorded.index,
      label: recorded.label,
      referentsMatch,
      requestSha256,
      recordedSha256: recorded.requestSha256,
      equal: referentsMatch && requestSha256 === recorded.requestSha256,
    };
  });
}
