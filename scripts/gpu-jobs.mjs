#!/usr/bin/env node
// One-GPU job runner: a durable job directory, the shared `lockf -k` GPU lock, an
// AC-power gate and a launchd agent for reboots. See docs/pipeline.md, "GPU job runner".
//
//   node scripts/gpu-jobs.mjs add <manifest.json> | list | status
//                             bump <id> <priority> | cancel <id> | run [--drain]
//
// The runner never holds the GPU lock itself. Every wait (power, busy pids,
// closed-loop runs, `after`, the lock) happens before a job's `lockf` child exists,
// and that child holds the lock only while the job runs. A job must therefore not
// wait for other GPU work: express ordering with `after`.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync,
  writeFileSync, writeSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

// The lock the existing harnesses hard-code (`lockf -k`). It lives in a session
// scratchpad, so the runner recreates its directory after a reboot.
const SHARED_LOCK = "/private/tmp/claude-501/-Users-haydencarpenter-Books-LOTM-knowledge-tracker/"
  + "1f62af56-d42f-4a48-af47-ccc6d305069e/scratchpad/gpu.lock";
const env = process.env;
const ROOT = env.GPU_JOBS_ROOT ?? mainCheckout(); // tests point this at a temporary directory
const DIR = join(ROOT, ".data/gpu-jobs");
const LOCK = env.GPU_JOBS_LOCK ?? SHARED_LOCK;
const POWER_CMD = env.GPU_JOBS_POWER_CMD ?? "pmset -g ps";
const POLL_MS = Number(env.GPU_JOBS_POLL_MS) || 30_000;
const BUSY_FILE = join(DIR, "external-busy");
const MAX_RESTARTS = 3; // an idempotent job interrupted this often fails instead of looping
const STATES = ["queued", "running", "done", "failed"];
const FIELDS = ["id", "priority", "cwd", "command", "env", "requiresCommit", "after", "idempotent",
  "estimateMinutes", "nice", "note"];
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
// $1 = started marker, $2 = exit marker. The started marker appears only once lockf
// holds the lock, which separates "lock busy" (lockf exit 75) from a job that exits
// 75. The exit marker outlives the runner, so an adopted job keeps its exit code.
const WRAPPER = 's=$1 e=$2; shift 2; : > "$s"; "$@"; rc=$?; echo "$rc" > "$e"; exit "$rc"';

function mainCheckout() {
  // Every worktree's copy of this script shares the main checkout's queue.
  const here = dirname(fileURLToPath(import.meta.url));
  const args = ["-C", here, "rev-parse", "--path-format=absolute", "--git-common-dir"];
  const git = spawnSync("git", args, { encoding: "utf8" });
  return git.status === 0 ? dirname(git.stdout.trim()) : resolve(here, "..");
}

const now = () => new Date().toISOString();
const iso = (ms) => new Date(ms).toISOString();
const say = (message) => console.log(`[${now()}] ${message}`);
const die = (message) => (console.error(`gpu-jobs: ${message}`), process.exit(1));
const fileOf = (state, id) => join(DIR, state, `${id}.json`);
const marker = (id, kind) => join(DIR, "logs", `${id}.${kind}`); // log | started | exit | cancel
const noted = (job, note) => [...(job.notes ?? []), `${now()} ${note}`];
const mtime = (path) => statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? null;
const where = (id) => STATES.find((state) => existsSync(fileOf(state, id))) ?? null;

function writeJson(path, value) {
  writeFileSync(`${path}.tmp-${process.pid}`, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${path}.tmp-${process.pid}`, path);
}

const unreadable = new Set();
function jobs(state) {
  const names = readdirSync(join(DIR, state)).filter((name) => name.endsWith(".json") && !name.startsWith("."));
  return names.flatMap((name) => {
    try {
      return [JSON.parse(readFileSync(join(DIR, state, name), "utf8"))];
    } catch (error) {
      if (error.code !== "ENOENT" && !unreadable.has(name)) say(`ignoring unreadable ${state}/${name}: ${error.message}`);
      unreadable.add(name);
      return [];
    }
  });
}

// Renaming is the claim: whichever process moves the file first owns the move. The
// record is rewritten after the rename, so a crash in between leaves the job in its
// new directory with its old fields, never lost.
function move(id, from, to, update = (job) => job) {
  try {
    renameSync(fileOf(from, id), fileOf(to, id));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  const job = update(JSON.parse(readFileSync(fileOf(to, id), "utf8")));
  writeJson(fileOf(to, id), job);
  return job;
}

function processes() {
  const out = execFileSync("ps", ["-axww", "-o", "pid=,pgid=,command="], { encoding: "utf8", maxBuffer: 64 << 20 });
  return out.split("\n").map((line) => /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(line)).filter(Boolean)
    .map(([, pid, pgid, command]) => ({ pid: Number(pid), pgid: Number(pgid), command }));
}

function power() {
  const out = spawnSync("/bin/sh", ["-c", POWER_CMD], { encoding: "utf8" }).stdout ?? "";
  return /'AC Power'/.test(out) ? "ac" : /'Battery Power'/.test(out) ? "battery" : "unknown";
}

function git(cwd, ...args) {
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}

let bootMs;
const booted = () => (bootMs ??=
  Number(/sec = (\d+)/.exec(execFileSync("sysctl", ["-n", "kern.boottime"], { encoding: "utf8" }))[1]) * 1000);

// A pid file written before this boot names a pid from an earlier boot.
function pidFile(path) {
  try {
    return mtime(path) > booted() ? Number(readFileSync(path, "utf8").trim()) : 0;
  } catch {
    return 0;
  }
}

function busyReasons(procs) {
  const alive = new Map(procs.map(({ pid, command }) => [pid, command]));
  const reasons = [];
  const lines = existsSync(BUSY_FILE) ? readFileSync(BUSY_FILE, "utf8").split("\n") : [];
  // Each entry is a pid or a pid-file path; text after it, or after "#", is a label.
  for (const entry of lines.map((line) => line.replace(/#.*/, "").trim().split(/\s+/)[0]).filter(Boolean)) {
    const pid = /^\d+$/.test(entry) ? (mtime(BUSY_FILE) > booted() ? Number(entry) : 0) : pidFile(resolve(DIR, entry));
    if (pid > 0 && alive.has(pid)) reasons.push(`external busy pid ${pid} (${alive.get(pid).slice(0, 60)})`);
  }
  // The replay harnesses' test: a live pid, from a pid file, whose command is an ingest.
  const runs = join(ROOT, ".data/closed-loop-runs");
  const ingests = [[".data/ingest.pid", join(ROOT, ".data/ingest.pid")]];
  if (existsSync(runs)) for (const run of readdirSync(runs)) ingests.push([`closed-loop run ${run}`, join(runs, run, "pid")]);
  for (const [label, path] of ingests) {
    const pid = pidFile(path);
    if (pid > 0 && /ingest|launch\.sh|pnpm/.test(alive.get(pid) ?? "")) reasons.push(`${label} is active (pid ${pid})`);
  }
  return reasons;
}

function lockBusy() {
  mkdirSync(dirname(LOCK), { recursive: true, mode: 0o700 });
  const { status } = spawnSync("lockf", ["-k", "-s", "-t", "0", LOCK, "true"]);
  if (status === 0) return null;
  return status === 75 ? `GPU lock ${LOCK} is held` : `lock probe failed (lockf exit ${status})`;
}

// Why the next job may not start now, or null. Nothing here holds the lock.
function gate() {
  const source = power();
  if (source !== "ac") return `power source is ${source}; waiting for AC`;
  const busy = busyReasons(processes());
  return busy.length ? busy.join("; ") : lockBusy();
}

// The order the runner will take queued jobs: priority, then FIFO, honouring `after`.
function plan(queued, finished) {
  const pending = [...queued].sort((a, b) => b.priority - a.priority || a.seq - b.seq);
  const ready = new Set(finished);
  const order = [];
  while (pending.length) {
    const index = pending.findIndex((job) => job.after.every((id) => ready.has(id)));
    if (index < 0) return [...order, ...pending]; // blocked on a dependency that is not done
    const [job] = pending.splice(index, 1);
    order.push(job);
    ready.add(job.id);
  }
  return order;
}

function skipDependents() {
  const failed = new Set(jobs("failed").map((job) => job.id));
  for (let changed = true; changed; ) {
    changed = false;
    for (const job of jobs("queued")) {
      const dependency = job.after.find((id) => failed.has(id));
      const reason = `skipped: after-dependency ${dependency} failed`;
      if (!dependency || !move(job.id, "queued", "failed", (j) => ({ ...j, endedAt: now(), reason }))) continue;
      say(`${job.id} ${reason}`);
      failed.add(job.id);
      changed = true;
    }
  }
}

const jobProcesses = (id, procs) => procs.filter(({ command }) => command.includes(` ${marker(id, "started")} `));

// Settle every job in running/ whose processes are gone. Runs at startup (crash and
// reboot recovery) and after each job, so both paths share one rule.
function reconcile(liveId) {
  const procs = processes();
  for (const job of jobs("running")) {
    if (jobProcesses(job.id, procs).length) continue; // still running: ours, or adopted from a dead runner
    const started = mtime(marker(job.id, "started"));
    const ended = mtime(marker(job.id, "exit"));
    const live = job.id === liveId;
    const restarts = job.restarts ?? 0;
    const finish = (state, fields, note) => {
      const base = { startedAt: started && iso(started), endedAt: now(), powerEnd: null };
      move(job.id, "running", state, (j) => ({ ...j, ...base, ...fields, ...(note ? { notes: noted(j, note) } : {}) }));
      say(`${job.id} -> ${state}${fields.reason ? ` (${fields.reason})` : ""}`);
    };
    if (ended) {
      const exitCode = Number(readFileSync(marker(job.id, "exit"), "utf8").trim());
      const fields = { exitCode, endedAt: iso(ended), ...(exitCode === 0 ? {} : { reason: `exit ${exitCode}` }) };
      if (live) finish(exitCode === 0 ? "done" : "failed", { ...fields, powerEnd: power() });
      else finish(exitCode === 0 ? "done" : "failed", fields, "finished without a watching runner; adopted, powerEnd unknown");
    } else if (existsSync(marker(job.id, "cancel"))) {
      finish("failed", { reason: readFileSync(marker(job.id, "cancel"), "utf8").trim() || "cancelled" });
    } else if (!started) {
      move(job.id, "running", "queued", (j) => ({ ...j, attempt: j.attempt - 1 })); // never got the lock, never ran
    } else if (job.idempotent && restarts < MAX_RESTARTS) {
      const note = `restarted: attempt ${job.attempt} (started ${iso(started)}) was interrupted`;
      move(job.id, "running", "queued", (j) => ({ ...j, restarts: restarts + 1, notes: noted(j, note) }));
      say(`${job.id} requeued after an interrupted attempt (idempotent)`);
    } else {
      const why = job.idempotent ? `already restarted ${restarts} times` : "not idempotent, so not restarted";
      finish("failed", { reason: `interrupted while running (runner, machine or process group stopped); ${why}` });
    }
  }
}

function commitProblem(pin) {
  if (!pin) return null;
  const head = git(pin.repo, "rev-parse", "HEAD");
  if (head?.startsWith(pin.sha.toLowerCase())) return null;
  return `requiresCommit: ${pin.repo} is at ${head?.slice(0, 12) ?? "no readable HEAD"}, expected ${pin.sha}`;
}

async function launch(job) {
  const problem = existsSync(job.cwd) ? commitProblem(job.requiresCommit) : `cwd ${job.cwd} does not exist`;
  if (problem) {
    move(job.id, "queued", "failed", (j) => ({ ...j, endedAt: now(), reason: problem }));
    say(`${job.id} -> failed (${problem})`);
    return null;
  }
  const head = git(job.cwd, "rev-parse", "HEAD");
  const dirtyPaths = head ? (git(job.cwd, "status", "--porcelain") ?? "").split("\n").filter(Boolean).length : null;
  const facts = { powerStart: power(), head, dirtyPaths, claimedAt: now() };
  const claimed = move(job.id, "queued", "running", (j) => ({ ...j, ...facts, attempt: (j.attempt ?? 0) + 1 }));
  if (!claimed) return null;
  for (const kind of ["started", "exit", "cancel"]) rmSync(marker(job.id, kind), { force: true });
  const log = openSync(marker(job.id, "log"), "a", 0o600);
  writeSync(log, `\n=== gpu-jobs ${job.id} attempt ${claimed.attempt} at ${now()}; head ${head ?? "-"}; power ${facts.powerStart}\n`);
  // detached: the job gets its own process group, so it survives a runner restart
  // (and is adopted), and `cancel` can signal the whole job.
  const wrapped = [marker(job.id, "started"), marker(job.id, "exit"), "caffeinate", "-i", "nice", "-n", String(claimed.nice ?? 10)];
  const child = spawn("lockf", ["-k", "-s", "-t", "0", LOCK, "/bin/sh", "-c", WRAPPER, "gpu-job", ...wrapped, ...claimed.command], {
    cwd: claimed.cwd,
    detached: true,
    stdio: ["ignore", log, log],
    env: { ...env, ...claimed.env, GPU_JOB_ID: claimed.id, GPU_LOCK_HELD: "1" },
  });
  closeSync(log);
  if (child.pid) writeJson(fileOf("running", job.id), { ...claimed, pid: child.pid });
  say(`${job.id} launched (attempt ${claimed.attempt}, pid ${child.pid ?? "-"})`);
  // A harness that takes the shared lock itself, inside the job, waits forever for the
  // lock its own job holds. Seen in two consecutive polls, that is a deadlock.
  let suspect = null;
  const watch = setInterval(() => {
    const inner = processes().find((p) => p.pgid === child.pid && p.pid !== child.pid
      && /^\S*lockf /.test(p.command) && p.command.includes(` ${LOCK} `));
    if (inner && inner.pid === suspect) {
      writeFileSync(marker(job.id, "cancel"), `self-deadlock: pid ${inner.pid} in the job waits for the GPU lock `
        + "the job already holds; set the harness's lock-held variable in env\n");
      process.kill(-child.pid, "SIGTERM");
    }
    suspect = inner?.pid ?? null;
  }, POLL_MS);
  const error = await new Promise((settle) => {
    child.once("exit", () => settle(null));
    child.once("error", settle);
  });
  clearInterval(watch);
  if (error) move(job.id, "running", "failed", (j) => ({ ...j, endedAt: now(), reason: `could not start lockf: ${error.message}` }));
  return job.id;
}

function activeRunner() {
  const path = join(DIR, "runner.pid");
  const pid = existsSync(path) ? Number(readFileSync(path, "utf8").trim()) : 0;
  return pid && processes().some((p) => p.pid === pid && p.command.includes("gpu-jobs.mjs run")) ? pid : null;
}

async function run(drain) {
  const other = activeRunner();
  if (other) return say(`runner ${other} is already active; exiting`);
  writeFileSync(join(DIR, "runner.pid"), `${process.pid}\n`);
  say(`runner ${process.pid} started (jobs ${DIR}, lock ${LOCK})`);
  let liveId = null;
  let last = "";
  const pause = async (message) => {
    if (message !== last) say(message);
    last = message;
    await sleep(POLL_MS);
  };
  for (;;) {
    reconcile(liveId);
    liveId = null;
    const running = jobs("running");
    if (running.length) {
      await pause(`waiting for running job ${running[0].id}`);
      continue;
    }
    skipDependents();
    const done = new Set(jobs("done").map((job) => job.id));
    const next = plan(jobs("queued"), done)[0];
    if (!next?.after.every((id) => done.has(id))) {
      if (drain) return say("queue drained");
      await pause("idle: no runnable job");
      continue;
    }
    const why = gate();
    if (why) {
      await pause(`${next.id} waits: ${why}`);
      continue;
    }
    last = "";
    liveId = await launch(next);
  }
}

function add(path) {
  if (!path) die("usage: add <manifest.json>");
  let m;
  try {
    m = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    die(`${path}: ${error.message}`);
  }
  if (!m || typeof m !== "object" || Array.isArray(m)) die(`${path}: manifest must be a JSON object`);
  const errors = [];
  const check = (ok, message) => (ok || errors.push(message), ok);
  const optional = (key, test) => m[key] === undefined || test(m[key]);
  const unknown = Object.keys(m).filter((key) => !FIELDS.includes(key));
  check(!unknown.length, `unknown fields: ${unknown.join(", ")}`);
  if (check(ID.test(m.id ?? ""), "id must be 1-100 characters of [A-Za-z0-9._-]")) {
    check(!where(m.id), `id ${m.id} already exists in ${where(m.id)}/`);
  }
  check(optional("priority", Number.isInteger), "priority must be an integer");
  check(typeof m.cwd === "string" && isAbsolute(m.cwd) && existsSync(m.cwd), "cwd must be an existing absolute directory");
  const strings = (value) => Array.isArray(value) && value.every((part) => typeof part === "string");
  check(strings(m.command) && m.command.length > 0, "command must be a non-empty array of strings");
  const envOk = (value) => value && typeof value === "object" && !Array.isArray(value) && strings(Object.values(value));
  check(optional("env", envOk), "env must map names to strings");
  const pinOk = (pin) => typeof pin?.repo === "string" && /^[0-9a-f]{7,40}$/i.test(pin?.sha ?? "");
  check(optional("requiresCommit", pinOk), "requiresCommit must be {repo, sha} with a 7-40 character hex sha");
  if (check(optional("after", strings), "after must be an array of job ids")) {
    const missing = (m.after ?? []).filter((id) => !ID.test(id) || !where(id));
    check(!missing.length, `after names unknown jobs: ${missing.join(", ")}`); // only existing jobs: no cycles
  }
  check(optional("idempotent", (value) => typeof value === "boolean"), "idempotent must be true or false");
  check(optional("estimateMinutes", (value) => typeof value === "number" && value > 0), "estimateMinutes must be positive");
  check(optional("nice", (value) => Number.isInteger(value) && value >= 0 && value <= 20), "nice must be an integer 0-20");
  if (errors.length) die(`${path}: ${errors.join("; ")}`);
  const seq = 1 + Math.max(0, ...STATES.flatMap((state) => jobs(state).map((job) => job.seq ?? 0)));
  const defaults = { priority: 0, env: {}, after: [], idempotent: false };
  writeJson(fileOf("queued", m.id), { ...defaults, ...m, seq, enqueuedAt: now(), notes: [] });
  console.log(`queued ${m.id} (priority ${m.priority ?? 0})`);
}

function bump(id, value) {
  if (!ID.test(id ?? "") || !/^-?\d+$/.test(value ?? "")) die("usage: bump <id> <integer priority>");
  const priority = Number(value);
  const claim = join(DIR, "queued", `.${id}.bump`); // hidden from the runner while it is rewritten
  try {
    renameSync(fileOf("queued", id), claim);
  } catch {
    die(`${id} is not queued (${where(id) ?? "unknown"})`);
  }
  const job = JSON.parse(readFileSync(claim, "utf8"));
  writeJson(claim, { ...job, priority, notes: noted(job, `priority ${job.priority} -> ${priority}`) });
  renameSync(claim, fileOf("queued", id));
  console.log(`${id}: priority ${job.priority} -> ${priority}`);
}

function cancel(id) {
  if (!ID.test(id ?? "")) die("usage: cancel <id>");
  if (move(id, "queued", "failed", (job) => ({ ...job, endedAt: now(), reason: "cancelled" }))) return console.log(`${id} cancelled`);
  if (!existsSync(fileOf("running", id))) die(`${id} is not queued or running (${where(id) ?? "unknown"})`);
  writeFileSync(marker(id, "cancel"), "cancelled\n");
  const leader = jobProcesses(id, processes()).find(({ pid, pgid }) => pid === pgid);
  try {
    if (leader) process.kill(-leader.pid, "SIGTERM");
  } catch {}
  const sent = leader ? `, SIGTERM sent to process group ${leader.pid}` : "";
  console.log(`${id}: cancel requested${sent}; the runner records it as failed`);
}

function list() {
  const running = jobs("running");
  const finished = [...jobs("done"), ...running].map((job) => job.id);
  const clock = (minutes) => new Date(Date.now() + minutes * 60_000).toTimeString().slice(0, 5);
  const estimate = (job) => (job.estimateMinutes ? `${job.estimateMinutes}m` : "?");
  const rows = [["STATE", "PRI", "ID", "EST", "START", "NOTES"]];
  let offset = 0;
  let exact = true;
  for (const job of running) {
    const started = mtime(marker(job.id, "started"));
    const elapsed = started ? Math.round((Date.now() - started) / 60_000) : 0;
    const left = job.estimateMinutes ? Math.max(0, Math.round(job.estimateMinutes - elapsed)) : null;
    const startCell = started ? `${elapsed}m ago` : "starting";
    rows.push(["running", job.priority, job.id, estimate(job), startCell, left === null ? "" : `~${left}m left`]);
    offset += left ?? 0;
    exact &&= left !== null;
  }
  for (const job of plan(jobs("queued"), finished)) {
    const blocked = job.after.filter((id) => !finished.includes(id));
    const eta = `${exact ? "" : ">="}+${offset}m (${clock(offset)})`;
    rows.push(["queued", job.priority, job.id, estimate(job), eta, blocked.length ? `after ${blocked.join(",")}` : ""]);
    offset += job.estimateMinutes ?? 0;
    exact &&= Boolean(job.estimateMinutes);
  }
  if (rows.length === 1) return console.log("no queued or running jobs");
  const widths = rows[0].map((_, i) => Math.max(...rows.map((row) => String(row[i]).length)));
  for (const row of rows) console.log(row.map((cell, i) => String(cell).padEnd(widths[i])).join("  ").trimEnd());
}

function status() {
  const runner = activeRunner();
  const recent = [...jobs("done"), ...jobs("failed")]
    .sort((a, b) => String(b.endedAt).localeCompare(String(a.endedAt))).slice(0, 5);
  console.log(`runner   ${runner ? `active (pid ${runner})` : "not running"}`);
  console.log(`power    ${power()}`);
  console.log(`gate     ${gate() ?? "clear"}`);
  console.log(`jobs     ${STATES.map((state) => `${state} ${jobs(state).length}`).join(", ")}`);
  for (const job of recent) {
    console.log(`recent   ${job.endedAt}  ${job.id}  ${where(job.id)}${job.reason ? `  (${job.reason})` : ""}`);
  }
}

const [command, ...args] = process.argv.slice(2);
for (const state of [...STATES, "logs"]) mkdirSync(join(DIR, state), { recursive: true, mode: 0o700 });
const commands = { add, list, status, bump, cancel, run: () => run(args.includes("--drain")) };
if (!Object.hasOwn(commands, command ?? "")) {
  die("usage: gpu-jobs add <manifest.json> | list | status | bump <id> <priority> | cancel <id> | run [--drain]");
}
await commands[command](...args);
