import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BATCHED_INPUT_FORMAT,
  buildWindowMessages,
  planWindows,
  type BatchedWindowOutput,
  type FrozenChapter,
  type RequestArm,
} from "../pipeline/identity-batched-core";
import { readRecordedBatchedReviews, rebuildRecordedWindows } from "./identity-batched-replay";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const prior = (p: string, name: string) => ({
  p, name, kind: "person", nameKind: "name", firstChapter: 1, claimCount: 2, claimChapters: null,
  designations: [], excerpts: [], history: null,
});

// 30 one-referent blocks plan as two windows (20 + 10); referents in both
// windows retrieve all three priors, so both windows show the distinctions.
function productionChapter(): FrozenChapter {
  const referents = Array.from({ length: 30 }, (_, index) => ({
    r: `r${index + 1}`, text: `Person ${index + 1}`, kind: "person", b: `b${index + 1}`, quote: `Person ${index + 1}`,
    candidates: index % 10 === 0 ? ["p1", "p2", "p3"] : [], exact: [],
  }));
  return {
    format: BATCHED_INPUT_FORMAT,
    chapter: 4,
    source: referents.map((referent) => ({ b: referent.b, text: `${referent.quote} spoke.` })),
    priors: [prior("p1", "Zhou"), prior("p2", "Lantern"), prior("p3", "Mirror")],
    distinctions: [{ a: "p3", b: "p2", ch: 3 }, { a: "p3", b: "p1", ch: 3 }, { a: "p2", b: "p1", ch: 2 }],
    referents,
  };
}

const outputFor = (window: readonly string[]): BatchedWindowOutput => ({
  decisions: window.map((r) => ({ r, m: `meaning of ${r}`, cmp: [], ifNoPrior: "new", dk: null, dt: null })),
  priorDuplicates: [],
});

let root: string | null = null;
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = null;
});

/** A minimal private trail: one batched assignment review as production records it. */
async function recordSession(chapter: FrozenChapter, arm: RequestArm) {
  root = await mkdtemp(join(tmpdir(), "batched-replay-"));
  const session = randomUUID();
  const records = join(root, "sessions", session, "records");
  await mkdir(records, { recursive: true });
  await mkdir(join(root, "blobs"));
  let sequence = 0;
  const write = async (type: string, parentId: string | null, payload: unknown) => {
    const text = JSON.stringify(payload);
    const hash = sha256(text);
    await writeFile(join(root!, "blobs", hash), text);
    const id = randomUUID();
    await writeFile(join(records, `${id}.json`), JSON.stringify({
      format: "lotm-decision-trail-v1", id, sequence: sequence++, parentId, type,
      context: { chapter: chapter.chapter, ingestionRunId: "run-1" }, payload: { hash },
    }));
    return id;
  };
  const windows = planWindows(chapter.referents, 20);
  const history: Array<{ index: number; content: string }> = [];
  const trace: unknown[] = [{ toolName: "identity_batched_handles", arguments: { arm }, result: {} }];
  const cacheOp = await write("operation_start", null, { operation: "artifact_cache", input: { key: { phase: "chapter_assignment_review" } } });
  for (const [index, window] of windows.entries()) {
    const messages = buildWindowMessages(chapter, windows, index, history, arm);
    const windowOp = await write("operation_start", cacheOp, { operation: "identity_batched_window" });
    await write("request", windowOp, { body: JSON.stringify({ model: "m", messages }) });
    await write("model_usage", windowOp, { inputTokens: 1000 + index, outputTokens: 10 * (index + 1), durationMs: 500 * (index + 1) });
    const output = outputFor(window);
    trace.push({
      toolName: "identity_batched_window",
      arguments: { arm, window: `${index + 1} of ${windows.length}`, referents: window, requestSha256: sha256(JSON.stringify(messages)) },
      result: { output, invalid: [] },
    });
    history.push({ index, content: JSON.stringify(output) });
  }
  await write("operation_succeeded", cacheOp, { operation: "artifact_cache", output: { cacheHit: false, value: { toolTrace: trace } } });
  return { auditRoot: root, sessionId: session };
}

describe("recorded batched window rebuild", () => {
  it("reproduces every recorded window request from a faithful frozen chapter", async () => {
    const arm = { decidedList: true };
    const reviews = await readRecordedBatchedReviews(await recordSession(productionChapter(), arm));
    expect(reviews).toHaveLength(1);
    const [review] = reviews;
    expect(review!.arm).toEqual(arm);
    expect(review!.windows.map((window) => [window.label, window.firstRequest !== null])).toEqual([["1 of 2", true], ["2 of 2", true]]);
    expect(rebuildRecordedWindows(productionChapter(), review!, arm).map((window) => window.equal)).toEqual([true, true]);
  });

  it("reports a frozen chapter whose distinction order or orientation differs from production's", async () => {
    const arm = { decidedList: true };
    const [review] = await readRecordedBatchedReviews(await recordSession(productionChapter(), arm));
    // The former freezer's shape: same pairs, another same-chapter order and
    // subject-first orientation. Every window showing them must mismatch.
    const reordered = { ...productionChapter(), distinctions: [{ a: "p1", b: "p3", ch: 3 }, { a: "p3", b: "p2", ch: 3 }, { a: "p2", b: "p1", ch: 2 }] };
    expect(rebuildRecordedWindows(reordered, review!, arm).map((window) => window.equal)).toEqual([false, false]);
    // A request arm production did not run is a mismatch too, never a match.
    expect(rebuildRecordedWindows(productionChapter(), review!, {}).map((window) => window.equal)).toEqual([false, false]);
  });

  it("names the decided window, not a history window, in the full conversation arm", async () => {
    // The full arm replays earlier windows as conversation turns, so the
    // second request also contains the first window's message.
    const [review] = await readRecordedBatchedReviews(await recordSession(productionChapter(), {}));
    expect(review!.arm).toEqual({});
    expect(review!.windows.map((window) => window.firstRequest !== null)).toEqual([true, true]);
    expect(new Set(review!.windows.map((window) => window.firstRequest!.recordId)).size).toBe(2);
    expect(review!.windows.map((window) => window.calls)).toEqual([
      [{ inputTokens: 1000, outputTokens: 10, durationMs: 500 }],
      [{ inputTokens: 1001, outputTokens: 20, durationMs: 1000 }],
    ]);
    expect(rebuildRecordedWindows(productionChapter(), review!, {}).map((window) => window.equal)).toEqual([true, true]);
  });
});
