import { afterEach, describe, expect, it, vi } from "vitest";

// 126bf13: `identity-batched score` reported a pairwise F1 of 0 for a chapter
// past the published range as if it were a measurement. The summary now says
// how many referents the published reference binds (`referenceBound`).
//
// The CLI reads and writes its private eval directory through
// node:fs/promises; those paths are served from memory here, so nothing under
// .data/ is read or written. Every fixture is invented.

const files = vi.hoisted(() => new Map<string, string>());
const EVAL_SEGMENT = "/.data/identity-batched-eval/";

vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs/promises")>();
  const isEval = (path: unknown) => typeof path === "string" && path.includes(EVAL_SEGMENT);
  const readFile = (async (path: unknown, ...rest: unknown[]) => {
    if (!isEval(path)) return (original.readFile as (...args: unknown[]) => unknown)(path, ...rest);
    const suffix = (path as string).slice((path as string).indexOf(EVAL_SEGMENT) + EVAL_SEGMENT.length);
    const content = files.get(suffix);
    if (content === undefined) throw Object.assign(new Error(`ENOENT: ${suffix}`), { code: "ENOENT" });
    return content;
  }) as typeof original.readFile;
  const writeFile = (async (path: unknown, data: unknown, ...rest: unknown[]) => {
    if (!isEval(path)) return (original.writeFile as (...args: unknown[]) => unknown)(path, data, ...rest);
    files.set(`written:${(path as string).slice((path as string).indexOf(EVAL_SEGMENT) + EVAL_SEGMENT.length)}`, String(data));
  }) as typeof original.writeFile;
  return { ...original, default: { ...original, readFile, writeFile }, readFile, writeFile };
});

const referent = (r: string, text: string) => ({ r, text, kind: "person", b: "b1", quote: text, candidates: [], exact: [] });

function fixture(name: string, chapter: number, bound: Record<string, string | null>) {
  const referents = Object.keys(bound).map((r, index) => referent(r, `Invented Name ${index}`));
  files.set(`${name}/inputs/chapter-${chapter}.json`, JSON.stringify({
    format: "identity-batched-input-v1", chapter, source: [{ b: "b1", text: "Invented source." }], priors: [], distinctions: [], referents,
  }));
  files.set(`${name}/labels/chapter-${chapter}.json`, JSON.stringify({
    chapter,
    priorEntityIds: {},
    referents: Object.fromEntries(Object.entries(bound).map(([r, entityId]) => [r, { candidateId: `c-${r}`, entityId, designation: null }])),
    entityNames: {},
  }));
  files.set(`${name}/runs/run-1/run.json`, JSON.stringify({
    chapter, model: "invented-model", wallMs: 1,
    windows: [{ output: { decisions: [] }, calls: [{ inputTokens: 10, outputTokens: 2 }], invalid: [], failure: null }],
  }));
}

async function score(name: string) {
  const lines: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line: unknown) => { lines.push(String(line)); });
  const argv = process.argv;
  process.argv = [argv[0]!, "identity-batched-cli", "score", "--in", name, "--run", "run-1"];
  try {
    vi.resetModules();
    await import("./identity-batched-cli");
  } finally {
    process.argv = argv;
  }
  const summary = lines.map((line) => JSON.parse(line) as Record<string, unknown>).find((line) => "referenceBound" in line || "runId" in line);
  expect(summary).toBeDefined();
  expect(files.has(`written:${name}/runs/run-1/score.json`)).toBe(true);
  return summary!;
}

afterEach(() => {
  vi.restoreAllMocks();
  files.clear();
});

describe("identity-batched score: referenceBound", () => {
  it("counts the referents the published reference binds", async () => {
    fixture("invented-eval-a", 7, { r0: "entity-1", r1: null, r2: "entity-2" });
    const summary = await score("invented-eval-a");
    expect(summary.referents).toBe(3);
    expect(summary.referenceBound).toBe(2);
  });

  it("reports 0 for a chapter the reference does not bind, so its F1 is not read as a measurement", async () => {
    fixture("invented-eval-b", 21, { r0: null, r1: null });
    const summary = await score("invented-eval-b");
    expect(summary.referents).toBe(2);
    expect(summary.referenceBound).toBe(0);
  });
});
