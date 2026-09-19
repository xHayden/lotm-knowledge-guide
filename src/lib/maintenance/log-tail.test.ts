import { afterEach, describe, expect, it } from "vitest";
import { appendFile, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogTail } from "./log-tail";
import { readIngestRun, writeIngestRun } from "../../../scripts/ingest-run.mjs";

const directories: string[] = [];
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "lotm-maintenance-"));
  directories.push(root);
  return { root, log: join(root, "ingest.log") };
}
afterEach(async () => { for (const root of directories.splice(0)) await rm(root, { recursive: true, force: true }); });

describe("current ingestion run binding", () => {
  it("binds the target and log to the recorded PID, not a stale legacy pointer", async () => {
    const { root, log } = await fixture();
    expect(await readIngestRun(root, 123)).toBeNull();
    await writeIngestRun({ root, pid: 123, logPath: log, targetChapter: 50, startedAtMs: 1000 });
    expect(await readIngestRun(root, 123)).toEqual({ pid: 123, logPath: log, targetChapter: 50, startedAtMs: 1000 });
    expect(await readIngestRun(root, 456)).toBeNull();
    expect(await readIngestRun(root, null)).toBeNull();
    expect(JSON.parse(await readFile(join(root, ".data/ingest-run.json"), "utf8")).version).toBe(1);
  });

  it("rejects corrupt metadata and a log outside the project", async () => {
    const { root } = await fixture();
    await writeIngestRun({ root, pid: 123, logPath: "/tmp/other-project.log", targetChapter: 50 });
    expect(await readIngestRun(root, 123)).toBeNull();
    await writeFile(join(root, ".data/ingest-run.json"), "{unfinished");
    expect(await readIngestRun(root, 123)).toBeNull();
  });
});

describe("bounded live log tail", () => {
  it("replays on connect, appends without duplication, and resets for a replacement larger than the old file", async () => {
    const { log } = await fixture(); const tail = createLogTail();
    await writeFile(log, "old\n");
    expect(await tail.read(log, "run1")).toEqual({ reset: true, lines: ["old"], more: false });
    expect((await tail.read(log, "run1")).lines).toEqual([]);
    await rename(log, log + ".previous");
    await writeFile(log, "new and bigger\n");
    expect(await tail.read(log, "run1")).toEqual({ reset: true, lines: ["new and bigger"], more: false });
    await appendFile(log, "next\n");
    expect((await tail.read(log, "run1")).lines).toEqual(["next"]);
    expect((await createLogTail().read(log, "run1")).lines).toEqual(["new and bigger", "next"]);
  });

  it("resets on truncation, run changes and missing/reappearing files", async () => {
    const { log } = await fixture(); const tail = createLogTail();
    await writeFile(log, "previous long line\n"); await tail.read(log, "one");
    await writeFile(log, "new\n");
    expect((await tail.read(log, "one")).reset).toBe(true);
    expect((await tail.read(log, "two")).reset).toBe(true);
    await rename(log, log + ".old");
    expect(await tail.read(log, "two")).toEqual({ reset: true, lines: [], more: false });
    await writeFile(log, "back\n");
    expect((await tail.read(log, "two")).lines).toEqual(["back"]);
  });

  it("retains split UTF-8 characters and unfinished lines across byte chunks", async () => {
    const { log } = await fixture(); const tail = createLogTail();
    await writeFile(log, Buffer.concat([Buffer.from("a".repeat(65535)), Buffer.from("界\nnext")]));
    expect(await tail.read(log, "one")).toEqual({ reset: true, lines: [], more: true });
    expect((await tail.read(log, "one")).lines).toEqual(["a".repeat(65535) + "界"]);
    await appendFile(log, " line\n");
    expect((await tail.read(log, "one")).lines).toEqual(["next line"]);
  });
});
