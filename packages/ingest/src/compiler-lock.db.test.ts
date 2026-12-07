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
 * forwarder, closes either side of the lock's connection on its own,
 * refuses new connections, stalls one attempt mid-statement, or never relays
 * the server's close. The lock's sessions carry
 * `lotm-writer-lock:<child pid>:<random>`, the children's other sessions
 * their own application_name, and only the children's own sessions in the
 * checked scratch database are terminated.
 *
 * Opt-in: set COMPILER_LOCK_TEST_DATABASE to a scratch database on the local
 * endpoint (an empty one is enough; nothing is written). The shared guard
 * (`@lotm/db/test-support/live-database`) refuses `postgres`, run databases
 * and any database that already holds knowledge or a search document. The
 * "hold" case takes 32 to 77 seconds, "abandoned" about 20, "silent_close"
 * and "hung" about 11.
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
// - "abandoned" lets the first attempt after a drop send its try-lock, which
//   the server grants, then stalls that connection both ways (no reply, and
//   neither Terminate nor close reaches the server) for 15 seconds, past the
//   attempt's 10-second limit. The abandoned session is this process's own:
//   it was once read as another writer and stopped a lone compiler;
// - "hung" never relays the server's close to the lock's connection, so the
//   lock session hangs instead of dying: the loss goes unseen, and the final
//   unlock must not keep the finished process alive;
// - "keep" leaves the session alone.
const APPLICATION_NAME = "lotm_compiler_lock_test";
const childSource = `
import net from "node:net";
import postgres from ${JSON.stringify(postgresModule)};
import { WRITER_LOCK_APPLICATION_PREFIX, withCompilerWriteLock } from ${JSON.stringify(lockModule)};

const [url, mode, wait] = process.argv.slice(2);
const key = "lotm:compiler-writer:invented-teardown-book";
const admin = postgres(url, { max: 1, onnotice: () => {} });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const report = (line) => process.stdout.write(JSON.stringify(line) + "\\n");

const target = new URL(url);
const pairs = [];
let closeQuietly = false;
let stallNext = false;
const accept = (client) => {
  if (closeQuietly) {
    client.on("error", () => {});
    client.once("data", () => client.end());
    return;
  }
  const server = net.connect(Number(target.port || 5432), target.hostname);
  const pair = { client, server, hung: mode === "hung" && pairs.length === 0 };
  pairs.push(pair);
  client.on("error", () => {});
  server.on("error", () => {});
  if (stallNext) {
    // A parameterized statement goes out as Parse, then Bind and Execute once
    // the server has described it: stall after the try-lock's Execute.
    stallNext = false;
    let armed = false;
    let stalled = false;
    client.on("data", (data) => {
      if (stalled) return;
      server.write(data);
      if (armed) {
        stalled = true;
        setTimeout(() => { client.destroy(); server.destroy(); }, 15_000);
      } else if (data.includes("pg_try_advisory_lock")) {
        armed = true;
      }
    });
    server.on("data", (data) => { if (!stalled) client.write(data); });
    return;
  }
  if (pair.hung) {
    // Bytes both ways, and the client's close, but never the server's close.
    client.on("data", (data) => server.write(data));
    server.on("data", (data) => client.write(data));
    client.on("close", () => server.destroy());
    return;
  }
  client.pipe(server);
  server.pipe(client);
};
// A client's half-close is passed on by pipe(), never answered by the proxy
// itself: a hung connection must stay open until its own side destroys it.
const listen = () => net.createServer({ allowHalfOpen: true }, accept);
let proxy = listen();
await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
const proxyPort = proxy.address().port;
const proxied = new URL(url);
proxied.hostname = "127.0.0.1";
proxied.port = String(proxyPort);
const viaProxy = ["hold", "unreachable", "silent_close", "abandoned", "hung"].includes(mode);
const config = { DATABASE_URL: viaProxy ? proxied.toString() : url, BOOK_SLUG: "invented-teardown-book" };

const holders = () => admin\`
  with k as (select hashtextextended(\${key}, 0) as v)
  select l.pid, a.application_name from pg_locks l cross join k
  left join pg_stat_activity a on a.pid = l.pid
  where l.locktype = 'advisory' and l.granted and l.objsubid = 1
    and l.database = (select oid from pg_database where datname = current_database())
    and l.classid::bigint = (k.v >> 32) & 4294967295
    and l.objid::bigint = k.v & 4294967295
\`;
// Only this child's own lock sessions in this database.
const ownLockSessions = WRITER_LOCK_APPLICATION_PREFIX + process.pid + ":%";
const terminate = async (pid) => {
  await admin\`
    select pg_terminate_backend(pid) from pg_stat_activity
    where pid = \${pid} and datname = current_database() and application_name like \${ownLockSessions}
  \`;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const live = await admin\`select 1 from pg_stat_activity where pid = \${pid}\`;
    if (live.length === 0) break;
    await sleep(50);
  }
};
const secondWriter = () => withCompilerWriteLock(config, async () => "ran")
  .then((value) => value, (error) => error.message);
// Waits until a session other than the lost ones holds the lock.
const heldAgain = async (lostPids, limitMs) => {
  const until = Date.now() + limitMs;
  for (;;) {
    const [next] = await holders();
    if (next && !lostPids.includes(next.pid)) return { held: true, newSession: true };
    if (Date.now() > until) return { held: next !== undefined, newSession: false };
    await sleep(50);
  }
};

let taskEndedAt = 0;
const result = await withCompilerWriteLock(config, async () => {
  const [holder] = await holders();
  report({ observed: "holder", held: holder !== undefined });
  report({ observed: "second_writer", outcome: await secondWriter() });
  if (mode === "drop") {
    await terminate(holder.pid);
    report({ observed: "held_again", ...(await heldAgain([holder.pid], 5_000)) });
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
    report({ observed: "held_again", ...(await heldAgain([holder.pid], 45_000)) });
    report({ observed: "second_writer_after", outcome: await secondWriter() });
  }
  if (mode === "unreachable") {
    proxy.close();
    const [lockPair] = pairs;
    lockPair.client.destroy();
    lockPair.server.destroy();
    await sleep(3_000);
    proxy = listen();
    await new Promise((resolve) => proxy.listen(proxyPort, "127.0.0.1", resolve));
    report({ observed: "held_again", ...(await heldAgain([holder.pid], 10_000)) });
    report({ observed: "second_writer_after", outcome: await secondWriter() });
  }
  if (mode === "silent_close") {
    closeQuietly = true;
    const [lockPair] = pairs;
    lockPair.client.destroy();
    lockPair.server.destroy();
    await sleep(11_000);
    closeQuietly = false;
    report({ observed: "held_again", ...(await heldAgain([holder.pid], 10_000)) });
    report({ observed: "second_writer_after", outcome: await secondWriter() });
  }
  if (mode === "abandoned") {
    stallNext = true;
    await terminate(holder.pid);
    // Granted the lock, the first attempt stalls and is abandoned at its limit.
    await sleep(12_000);
    const during = await holders();
    report({
      observed: "during_abandoned",
      heldByOwnAttempt: during.length === 1
        && during[0].pid !== holder.pid
        && String(during[0].application_name).startsWith(WRITER_LOCK_APPLICATION_PREFIX + process.pid + ":"),
      secondWriter: await secondWriter(),
    });
    report({ observed: "held_again", ...(await heldAgain([holder.pid, during[0]?.pid], 45_000)) });
    report({ observed: "second_writer_after", outcome: await secondWriter() });
  }
  if (mode === "hung") {
    await terminate(holder.pid);
    taskEndedAt = Date.now();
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
if (mode === "hung") report({ observed: "release_waited", ms: Date.now() - taskEndedAt });
report({ observed: "after_release", held: (await holders()).length > 0 });
await admin.end();
for (const pair of pairs) {
  // Only the lock's own end may free the hung connection, or this process
  // would exit for the wrong reason.
  if (pair.hung) pair.client.unref();
  else pair.client.destroy();
  pair.server.destroy();
}
proxy.close();
`;

const directories: string[] = [];
afterAll(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

function runChild(
  url: string,
  mode: "drop" | "steal" | "hold" | "unreachable" | "silent_close" | "abandoned" | "hung" | "keep",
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

  it("waits, and does not stop, while an attempt it abandoned after the server granted it still holds the lock", () => {
    const { status, stderr, lines } = runChild(url, "abandoned");
    expect(stderr).toBe("");
    expect(status).toBe(0);
    expect(lockLines(lines)).toEqual([
      { state: "session_lost", reason: undefined },
      { state: "relock_waiting", reason: "database_unreachable" },
      { state: "relock_waiting", reason: "held_by_lost_session" },
      { state: "relocked", reason: undefined },
    ]);
    expect(lines.find((line) => line.reason === "database_unreachable")).toMatchObject({ attempts: 1 });
    expect(observations(lines)).toEqual([
      { observed: "holder", held: true },
      { observed: "second_writer", outcome: REFUSED },
      { observed: "during_abandoned", heldByOwnAttempt: true, secondWriter: REFUSED },
      { observed: "held_again", held: true, newSession: true },
      { observed: "second_writer_after", outcome: REFUSED },
      { observed: "returned", result: "task_complete" },
      { observed: "after_release", held: false },
    ]);
  }, 150_000);

  it("bounds the final unlock when the lock session hangs, and the task's result still wins", () => {
    const { status, stderr, lines } = runChild(url, "hung");
    expect(stderr).toBe("");
    // Exits on its own: neither the unlock nor the hung connection keeps it alive.
    expect(status).toBe(0);
    expect(lockLines(lines)).toEqual([{ state: "unlock_failed", reason: undefined }]);
    expect(lines.find((line) => line.state === "unlock_failed")).toMatchObject({ error: "CONNECTION_DESTROYED" });
    expect(observations(lines)).toEqual([
      { observed: "holder", held: true },
      { observed: "second_writer", outcome: REFUSED },
      { observed: "returned", result: "task_complete" },
      { observed: "release_waited", ms: expect.any(Number) },
      { observed: "after_release", held: false },
    ]);
    const waited = lines.find((line) => line.observed === "release_waited")?.ms as number;
    expect(waited).toBeGreaterThanOrEqual(9_000);
    expect(waited).toBeLessThan(15_000);
  }, 150_000);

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
