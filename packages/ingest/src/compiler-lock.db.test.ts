/**
 * The compiler-writer lock against a live Postgres.
 *
 * Run g logged `status: complete` for Chapter 8 and then exited 1. The lock's
 * dedicated session had dropped while the run worked, and the final unlock was
 * written to its closed socket: postgres.js throws that from a timer, outside
 * any promise, so the process dies after the corpus is complete. A lost
 * session is now locked again on a new connection, retried while only the
 * lost session holds the lock or the database cannot be reached, and the run
 * stops at once if another session holds it. Each case runs the lock in a
 * child process, because what a supervisor reads is the exit code.
 *
 * Sessions are dropped two ways. `pg_terminate_backend` ends the server's
 * side first. A TCP proxy inside the child, standing in for Docker's port
 * forwarder, closes either side of the lock's connection on its own or
 * refuses new connections. The children connect under their own
 * application_name, and only their own sessions in the checked scratch
 * database are terminated.
 *
 * Opt-in: set COMPILER_LOCK_TEST_DATABASE to a scratch database on the local
 * endpoint (an empty one is enough; nothing is written). The shared guard
 * (`@lotm/db/test-support/live-database`) refuses `postgres`, run databases
 * and any database that already holds knowledge or a search document. The
 * "hold" case takes 32 to 77 seconds, "silent_close" about 11.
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
// observation. Modes:
// - "drop" kills the lock's session while the task runs;
// - "steal" first queues another session for the lock (as a waiting compiler
//   would), so that session holds it when the lock is taken again;
// - "hold" closes only the client's side of the lock's connection, so the
//   server keeps the lost session (and its lock) for 31 seconds, past the
//   former 30-second give-up, before that side closes too;
// - "unreachable" refuses new connections for 3 seconds while both sides of
//   the lock's connection close;
// - "silent_close" does the same, but accepts each new connection and closes
//   it cleanly once the client speaks (as a port forwarder with nothing behind
//   it may), for 11 seconds: postgres.js then reconnects in a loop and never
//   settles, so the first attempt must be abandoned at its 10-second limit;
// - "keep" leaves the session alone.
const APPLICATION_NAME = "lotm_compiler_lock_test";
const childSource = `
import net from "node:net";
import postgres from ${JSON.stringify(postgresModule)};
import { withCompilerWriteLock } from ${JSON.stringify(lockModule)};

const [url, mode, wait] = process.argv.slice(2);
const key = "lotm:compiler-writer:invented-teardown-book";
const admin = postgres(url, { max: 1, onnotice: () => {} });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const report = (line) => process.stdout.write(JSON.stringify(line) + "\\n");

const target = new URL(url);
const pairs = [];
let closeQuietly = false;
const accept = (client) => {
  if (closeQuietly) {
    client.on("error", () => {});
    client.once("data", () => client.end());
    return;
  }
  const server = net.connect(Number(target.port || 5432), target.hostname);
  pairs.push({ client, server });
  client.on("error", () => {});
  server.on("error", () => {});
  client.pipe(server);
  server.pipe(client);
};
let proxy = net.createServer(accept);
await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
const proxyPort = proxy.address().port;
const proxied = new URL(url);
proxied.hostname = "127.0.0.1";
proxied.port = String(proxyPort);
const viaProxy = mode === "hold" || mode === "unreachable" || mode === "silent_close";
const config = { DATABASE_URL: viaProxy ? proxied.toString() : url, BOOK_SLUG: "invented-teardown-book" };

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
// Waits until a session other than the lost one holds the lock.
const heldAgain = async (lostPid, limitMs) => {
  const until = Date.now() + limitMs;
  for (;;) {
    const [next] = await holders();
    if (next && next.pid !== lostPid) return { held: true, newSession: true };
    if (Date.now() > until) return { held: next !== undefined, newSession: false };
    await sleep(50);
  }
};

const result = await withCompilerWriteLock(config, async () => {
  const [holder] = await holders();
  report({ observed: "holder", held: holder !== undefined });
  report({ observed: "second_writer", outcome: await secondWriter() });
  if (mode === "drop") {
    await terminate(holder.pid);
    report({ observed: "held_again", ...(await heldAgain(holder.pid, 5_000)) });
    report({ observed: "second_writer_after", outcome: await secondWriter() });
  }
  if (mode === "hold") {
    const [lockPair] = pairs;
    lockPair.client.destroy();
    await sleep(15_000);
    const [during] = await holders();
    report({
      observed: "during_hold",
      heldByLostSession: during?.pid === holder.pid,
      secondWriter: await secondWriter(),
    });
    await sleep(16_000);
    lockPair.server.destroy();
    report({ observed: "held_again", ...(await heldAgain(holder.pid, 45_000)) });
    report({ observed: "second_writer_after", outcome: await secondWriter() });
  }
  if (mode === "unreachable") {
    proxy.close();
    const [lockPair] = pairs;
    lockPair.client.destroy();
    lockPair.server.destroy();
    await sleep(3_000);
    proxy = net.createServer(accept);
    await new Promise((resolve) => proxy.listen(proxyPort, "127.0.0.1", resolve));
    report({ observed: "held_again", ...(await heldAgain(holder.pid, 10_000)) });
    report({ observed: "second_writer_after", outcome: await secondWriter() });
  }
  if (mode === "silent_close") {
    closeQuietly = true;
    const [lockPair] = pairs;
    lockPair.client.destroy();
    lockPair.server.destroy();
    await sleep(11_000);
    closeQuietly = false;
    report({ observed: "held_again", ...(await heldAgain(holder.pid, 10_000)) });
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
for (const { client, server } of pairs) {
  client.destroy();
  server.destroy();
}
proxy.close();
`;

const directories: string[] = [];
afterAll(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

function runChild(
  url: string,
  mode: "drop" | "steal" | "hold" | "unreachable" | "silent_close" | "keep",
  wait = false,
) {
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
      timeout: 120_000,
    },
  );
  const lines = child.stdout
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { status: child.status, stderr: child.stderr, lines };
}

// The lock's own lines and the child's observations interleave by timing, so
// each sequence is checked on its own.
const lockLines = (lines: Record<string, unknown>[]) =>
  lines.filter((line) => line.stage === "compiler_lock").map(({ state, reason }) => ({ state, reason }));
const observations = (lines: Record<string, unknown>[]) => lines.filter((line) => line.observed !== undefined);
const REFUSED = "COMPILER_WRITER_ALREADY_RUNNING";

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
    expect(lockLines(lines)).toEqual([
      { state: "session_lost", reason: undefined },
      { state: "relocked", reason: undefined },
    ]);
    expect(observations(lines)).toEqual([
      { observed: "holder", held: true },
      { observed: "second_writer", outcome: REFUSED },
      { observed: "held_again", held: true, newSession: true },
      { observed: "second_writer_after", outcome: REFUSED },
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
      { observed: "second_writer", outcome: REFUSED },
      { observed: "other_session", pid: expect.any(Number) },
      expect.objectContaining({ stage: "compiler_lock", state: "session_lost" }),
    ]);
  });

  it("keeps retrying while only the lost session holds the lock, then re-locks when that session ends", () => {
    const { status, stderr, lines } = runChild(url, "hold");
    expect(stderr).toBe("");
    expect(status).toBe(0);
    // One waiting line for about seven attempts: no heartbeat within 5 minutes.
    expect(lockLines(lines)).toEqual([
      { state: "session_lost", reason: undefined },
      { state: "relock_waiting", reason: "held_by_lost_session" },
      { state: "relocked", reason: undefined },
    ]);
    expect(observations(lines)).toEqual([
      { observed: "holder", held: true },
      { observed: "second_writer", outcome: REFUSED },
      { observed: "during_hold", heldByLostSession: true, secondWriter: REFUSED },
      { observed: "held_again", held: true, newSession: true },
      { observed: "second_writer_after", outcome: REFUSED },
      { observed: "returned", result: "task_complete" },
      { observed: "after_release", held: false },
    ]);
  }, 150_000);

  it("keeps retrying without exiting while the database cannot be reached", () => {
    const { status, stderr, lines } = runChild(url, "unreachable");
    expect(stderr).toBe("");
    expect(status).toBe(0);
    expect(lockLines(lines)).toEqual([
      { state: "session_lost", reason: undefined },
      { state: "relock_waiting", reason: "database_unreachable" },
      { state: "relocked", reason: undefined },
    ]);
    expect(observations(lines)).toEqual([
      { observed: "holder", held: true },
      { observed: "second_writer", outcome: REFUSED },
      { observed: "held_again", held: true, newSession: true },
      { observed: "second_writer_after", outcome: REFUSED },
      { observed: "returned", result: "task_complete" },
      { observed: "after_release", held: false },
    ]);
  }, 60_000);

  it("abandons an attempt that never settles and re-locks once connections work again", () => {
    const { status, stderr, lines } = runChild(url, "silent_close");
    expect(stderr).toBe("");
    expect(status).toBe(0);
    expect(lockLines(lines)).toEqual([
      { state: "session_lost", reason: undefined },
      { state: "relock_waiting", reason: "database_unreachable" },
      { state: "relocked", reason: undefined },
    ]);
    expect(lines.find((line) => line.state === "relock_waiting")).toMatchObject({ attempts: 1 });
    expect(observations(lines)).toEqual([
      { observed: "holder", held: true },
      { observed: "second_writer", outcome: REFUSED },
      { observed: "held_again", held: true, newSession: true },
      { observed: "second_writer_after", outcome: REFUSED },
      { observed: "returned", result: "task_complete" },
      { observed: "after_release", held: false },
    ]);
  }, 60_000);

  it("holds, refuses a second writer and releases when the session survives", () => {
    const { status, stderr, lines } = runChild(url, "keep");
    expect(stderr).toBe("");
    expect(status).toBe(0);
    expect(lines).toEqual([
      { observed: "holder", held: true },
      { observed: "second_writer", outcome: REFUSED },
      { observed: "returned", result: "task_complete" },
      { observed: "after_release", held: false },
    ]);
  });
});
