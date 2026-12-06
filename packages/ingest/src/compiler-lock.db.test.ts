/**
 * The compiler-writer lock against a live Postgres.
 *
 * Run g logged `status: complete` for Chapter 8 and then exited 1. The lock's
 * dedicated session had dropped while the run worked, and the final unlock was
 * written to its closed socket: postgres.js throws that from a timer, outside
 * any promise, so the process dies after the corpus is complete. Each case
 * runs the lock in a child process, because the failure is an uncaught
 * exception and what a supervisor reads is the exit code. The session is
 * dropped with `pg_terminate_backend`, which reaches the same client close
 * path as a dropped socket.
 *
 * Opt-in: set COMPILER_LOCK_TEST_DATABASE to a scratch database on the local
 * endpoint (an empty one is enough; nothing is written). `postgres` and the
 * closed-loop run databases are refused.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import runtimeDefaults from "../../../config/runtime-defaults.json" with {
  type: "json",
};

const scratch = process.env.COMPILER_LOCK_TEST_DATABASE;

function scratchUrl(name: string) {
  if (
    !/^[a-z0-9_]+$/u.test(name) ||
    name === "postgres" ||
    /^lotm_batched_closed_loop_/u.test(name)
  ) {
    throw new Error("COMPILER_LOCK_TEST_DATABASE_REFUSED");
  }
  const url = new URL(process.env.DATABASE_URL ?? runtimeDefaults.databaseUrl);
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
    throw new Error("COMPILER_LOCK_TEST_ENDPOINT_NOT_LOCAL");
  }
  url.pathname = `/${name}`;
  return url.toString();
}

const lockModule = fileURLToPath(new URL("./compiler-lock.ts", import.meta.url));
const postgresModule = pathToFileURL(
  createRequire(import.meta.url).resolve("postgres"),
).href;

// The child holds the lock for an invented book, optionally has its session
// killed from a second connection while the task runs, and prints one JSON
// line per observation.
const childSource = `
import postgres from ${JSON.stringify(postgresModule)};
import { withCompilerWriteLock } from ${JSON.stringify(lockModule)};

const [url, mode, wait] = process.argv.slice(2);
const config = { DATABASE_URL: url, BOOK_SLUG: "invented-teardown-book" };
const key = "lotm:compiler-writer:invented-teardown-book";
const admin = postgres(url, { max: 1, onnotice: () => {} });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const report = (line) => process.stdout.write(JSON.stringify(line) + "\\n");

const holders = () => admin\`
  with k as (select hashtextextended(\${key}, 0) as v)
  select l.pid from pg_locks l, k
  where l.locktype = 'advisory' and l.granted and l.objsubid = 1
    and l.database = (select oid from pg_database where datname = current_database())
    and l.classid::bigint = (k.v >> 32) & 4294967295
    and l.objid::bigint = k.v & 4294967295
\`;

const result = await withCompilerWriteLock(config, async () => {
  const [holder] = await holders();
  report({ observed: "holder", held: holder !== undefined });
  const second = await withCompilerWriteLock(config, async () => "ran")
    .then((value) => value, (error) => error.message);
  report({ observed: "second_writer", outcome: second });
  if (mode === "drop") {
    await admin\`select pg_terminate_backend(\${holder.pid})\`;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const live = await admin\`select 1 from pg_stat_activity where pid = \${holder.pid}\`;
      if (live.length === 0) break;
      await sleep(50);
    }
    // Let the client process the server's close before the task returns.
    await sleep(300);
  }
  return "task_complete";
}, { wait: wait === "wait" });
report({ observed: "returned", result });
report({ observed: "after_release", held: (await holders()).length > 0 });
await admin.end();
`;

const directories: string[] = [];
afterAll(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

function runChild(url: string, mode: "drop" | "keep", wait = false) {
  const directory = mkdtempSync(join(tmpdir(), "lotm-compiler-lock-"));
  directories.push(directory);
  const script = join(directory, "hold.mts");
  writeFileSync(script, childSource);
  const child = spawnSync(
    process.execPath,
    ["--disable-warning=ExperimentalWarning", "--import", "tsx", script, url, mode, wait ? "wait" : "try"],
    {
      cwd: fileURLToPath(new URL("../", import.meta.url)),
      encoding: "utf8",
      timeout: 30_000,
    },
  );
  const lines = child.stdout
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { status: child.status, stderr: child.stderr, lines };
}

describe.skipIf(!scratch)("compiler writer lock on a live session", () => {
  const url = scratch ? scratchUrl(scratch) : "";

  it.each([false, true])("finishes and exits 0 when its session drops during the task (wait: %s)", (wait) => {
    const { status, stderr, lines } = runChild(url, "drop", wait);
    expect(stderr).not.toContain("TypeError");
    expect(status).toBe(0);
    expect(lines).toEqual([
      { observed: "holder", held: true },
      { observed: "second_writer", outcome: "COMPILER_WRITER_ALREADY_RUNNING" },
      expect.objectContaining({ stage: "compiler_lock", state: "session_lost" }),
      { observed: "returned", result: "task_complete" },
      { observed: "after_release", held: false },
    ]);
  });

  it("holds, refuses a second writer and releases when the session survives", () => {
    const { status, stderr, lines } = runChild(url, "keep");
    expect(stderr).toBe("");
    expect(status).toBe(0);
    expect(lines).toEqual([
      { observed: "holder", held: true },
      { observed: "second_writer", outcome: "COMPILER_WRITER_ALREADY_RUNNING" },
      { observed: "returned", result: "task_complete" },
      { observed: "after_release", held: false },
    ]);
  });
});
