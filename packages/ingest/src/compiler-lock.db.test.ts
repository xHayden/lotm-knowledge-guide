/**
 * The compiler-writer lock against a live Postgres.
 *
 * Run g logged `status: complete` for Chapter 8 and then exited 1. The lock's
 * dedicated session had dropped while the run worked, and the final unlock was
 * written to its closed socket: postgres.js throws that from a timer, outside
 * any promise, so the process dies after the corpus is complete. A lost
 * session is now locked again on a new connection, and the run stops at once
 * if another session holds the lock. Each case runs the lock in a child
 * process, because what a supervisor reads is the exit code. The session is
 * dropped with `pg_terminate_backend`, which reaches the same client close
 * path as a dropped socket. The children connect under their own
 * application_name, and only their own sessions in the checked scratch
 * database are terminated.
 *
 * Opt-in: set COMPILER_LOCK_TEST_DATABASE to a scratch database on the local
 * endpoint (an empty one is enough; nothing is written). The shared guard
 * (`@lotm/db/test-support/live-database`) refuses `postgres`, run databases
 * and any database that already holds knowledge or a search document.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { localTestDatabaseUrl, openScratchDatabase } from "@lotm/db/test-support/live-database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import runtimeDefaults from "../../../config/runtime-defaults.json" with {
  type: "json",
};

const scratch = process.env.COMPILER_LOCK_TEST_DATABASE;

const lockModule = fileURLToPath(new URL("./compiler-lock.ts", import.meta.url));
const postgresModule = pathToFileURL(
  createRequire(import.meta.url).resolve("postgres"),
).href;

// The child holds the lock for an invented book and prints one JSON line per
// observation. "drop" kills the lock's session while the task runs; "steal"
// first queues another session for the lock (as a waiting compiler would), so
// that session holds it when the lock is taken again.
const APPLICATION_NAME = "lotm_compiler_lock_test";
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
// Only this child's own session in this database (PGAPPNAME names the child).
const terminate = async (pid) => {
  await admin\`
    select pg_terminate_backend(pid) from pg_stat_activity
    where pid = \${pid} and datname = current_database() and application_name = \${process.env.PGAPPNAME}
  \`;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const live = await admin\`select 1 from pg_stat_activity where pid = \${pid}\`;
    if (live.length === 0) break;
    await sleep(50);
  }
};
const secondWriter = () => withCompilerWriteLock(config, async () => "ran")
  .then((value) => value, (error) => error.message);

const result = await withCompilerWriteLock(config, async () => {
  const [holder] = await holders();
  report({ observed: "holder", held: holder !== undefined });
  report({ observed: "second_writer", outcome: await secondWriter() });
  if (mode === "drop") {
    await terminate(holder.pid);
    let next;
    for (let attempt = 0; attempt < 100 && !next; attempt += 1) {
      [next] = await holders();
      if (!next) await sleep(50);
    }
    report({ observed: "held_again", held: next !== undefined, newSession: next?.pid !== holder.pid });
    report({ observed: "second_writer_after", outcome: await secondWriter() });
  }
  if (mode === "steal") {
    const other = postgres(url, { max: 1, onnotice: () => {} });
    const [{ pid: otherPid }] = await other\`select pg_backend_pid() as pid\`;
    report({ observed: "other_session", pid: otherPid });
    const taken = other\`select pg_advisory_lock(hashtextextended(\${key}, 0))\`.then(() => "taken");
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const queued = await admin\`select 1 from pg_locks where pid = \${otherPid} and not granted\`;
      if (queued.length > 0) break;
      await sleep(20);
    }
    await terminate(holder.pid);
    // The task keeps working; the process must stop before this loop ends.
    for (let tick = 0; tick < 100; tick += 1) {
      await sleep(50);
      report({ observed: "working" });
    }
    report({ observed: "other_session_lock", outcome: await taken });
    await other.end();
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

function runChild(url: string, mode: "drop" | "steal" | "keep", wait = false) {
  const directory = mkdtempSync(join(tmpdir(), "lotm-compiler-lock-"));
  directories.push(directory);
  const script = join(directory, "hold.mts");
  writeFileSync(script, childSource);
  const child = spawnSync(
    process.execPath,
    ["--disable-warning=ExperimentalWarning", "--import", "tsx", script, url, mode, wait ? "wait" : "try"],
    {
      cwd: fileURLToPath(new URL("../", import.meta.url)),
      env: { ...process.env, PGAPPNAME: APPLICATION_NAME },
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
  const url = scratch
    ? localTestDatabaseUrl(scratch, process.env.DATABASE_URL ?? runtimeDefaults.databaseUrl)
    : "";
  // The children get only the URL, so the connected database is checked here.
  beforeAll(async () => {
    await (await openScratchDatabase(url)).connection.end();
  });

  it.each([false, true])("takes the lock again on a new session when its session drops (wait: %s)", (wait) => {
    const { status, stderr, lines } = runChild(url, "drop", wait);
    expect(stderr).not.toContain("TypeError");
    expect(status).toBe(0);
    // The lock's own lines and the child's observations interleave by timing.
    expect(lines.filter((line) => line.stage === "compiler_lock")).toEqual([
      expect.objectContaining({ state: "session_lost" }),
      expect.objectContaining({ state: "relocked" }),
    ]);
    expect(lines.filter((line) => line.observed !== undefined)).toEqual([
      { observed: "holder", held: true },
      { observed: "second_writer", outcome: "COMPILER_WRITER_ALREADY_RUNNING" },
      { observed: "held_again", held: true, newSession: true },
      { observed: "second_writer_after", outcome: "COMPILER_WRITER_ALREADY_RUNNING" },
      { observed: "returned", result: "task_complete" },
      { observed: "after_release", held: false },
    ]);
  });

  it("stops the run at once when another session holds the lock after the drop", () => {
    const { status, stderr, lines } = runChild(url, "steal");
    expect(status).toBe(1);
    expect(stderr).toBe("COMPILER_WRITER_LOCK_LOST\n");
    const other = lines.find((line) => line.observed === "other_session");
    // Nothing follows the stop: the task never returns and logs no more work.
    expect(lines.at(-1)).toEqual(expect.objectContaining({
      stage: "compiler_lock",
      state: "relock_failed",
      reason: "held_by_another_session",
      holderPid: other?.pid,
    }));
    expect(lines.filter((line) => line.observed !== "working").slice(0, -1)).toEqual([
      { observed: "holder", held: true },
      { observed: "second_writer", outcome: "COMPILER_WRITER_ALREADY_RUNNING" },
      { observed: "other_session", pid: expect.any(Number) },
      expect.objectContaining({ stage: "compiler_lock", state: "session_lost" }),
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
