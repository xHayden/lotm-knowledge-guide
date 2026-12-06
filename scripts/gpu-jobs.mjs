#!/usr/bin/env node
// One-GPU job runner: a durable job directory, the shared `lockf -k` GPU lock, an
// AC-power gate, a stall watch and a launchd agent for reboots. See docs/pipeline.md,
// "GPU job runner".
//
//   node scripts/gpu-jobs.mjs add [--replace] [--force] [--no-preflight] <manifest.json>
//                             list | status | lint [<id>...] | bump <id> <priority> | cancel <id> | run [--drain]
//
// The runner never holds the GPU lock itself. Every wait (power, busy pids,
// closed-loop runs, `after`, the lock) happens before a job's `lockf` child exists,
// and that child holds the lock only while the job runs. A job must therefore not
// wait for other GPU work: express ordering with `after`. A job's optional preflight
// runs outside the lock too, so it must make no model calls.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  accessSync, appendFileSync, closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, readdirSync,
  readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, writeSync,
} from "node:fs";
import { constants as os } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { cpuSeconds, stallTracker } from "./gpu-jobs-stall.mjs";

const env = process.env;
const ROOT = env.GPU_JOBS_ROOT ?? mainCheckout(); // tests point this at a temporary directory
const DIR = join(ROOT, ".data/gpu-jobs");
// The GPU lock (`lockf -k`). Harnesses that take a lock themselves must use the
// same file: set GPU_JOBS_LOCK to the path they hard-code while they are in use.
// The runner recreates the lock's directory if it is missing (e.g. after a reboot).
const LOCK = env.GPU_JOBS_LOCK ?? join(DIR, "gpu.lock");
const POWER_CMD = env.GPU_JOBS_POWER_CMD ?? "pmset -g ps";
const POLL_MS = Number(env.GPU_JOBS_POLL_MS) || 30_000;
const BUSY_FILE = join(DIR, "external-busy");
const RUNNER_PATH = join(DIR, "runner.path"); // PATH of the last runner: what job commands resolve on
const MAX_RESTARTS = 3; // an idempotent job interrupted this often fails instead of looping
// A queued preflight that last passed longer ago than this (in hours) is re-run
// before launch; one that never passed (add --no-preflight) always is. A manifest's
// preflight.staleHours overrides it.
const STALE_HOURS = Number(env.GPU_JOBS_PREFLIGHT_STALE_HOURS || 6);
const PREFLIGHT_TIMEOUT_MINUTES = 10;
const MAX_PREFLIGHT_TIMEOUT_MINUTES = 24 * 60; // setTimeout overflows past ~35,791 min
// A running job whose log does not grow, and whose process group and the model server
// spend no CPU, for this many minutes is stalled. A manifest's stall.minutes overrides it.
const STALL_MINUTES = Number(env.GPU_JOBS_STALL_MINUTES || 120);
// The local model server's processes. A job waiting on a model call is idle itself;
// the server's CPU is that call's only sign of progress.
const MODEL_PROCESS = new RegExp(env.GPU_JOBS_MODEL_PROCESS || "\\bollama (runner|serve)\\b");
// Credentials a preflight does not inherit from the caller's or runner's environment
// or the job's env; its own preflight.env may still name one explicitly.
const CREDENTIAL = /(^|_)(API_KEY|TOKEN|SECRET)$|^AI_GATEWAY_/i;
const STATES = ["queued", "running", "done", "failed"];
const ARCHIVE = "failed-archive"; // add --replace moves the earlier failed record here
const FIELDS = ["id", "priority", "cwd", "command", "env", "requiresCommit", "after", "idempotent",
  "estimateMinutes", "nice", "note", "preflight", "stall"];
const PREFLIGHT_FIELDS = ["command", "cwd", "env", "timeoutMinutes", "staleHours"];
const STALL_FIELDS = ["minutes", "action"];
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
const minutesAgo = (ms) => Math.round((Date.now() - ms) / 60_000);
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
  const out = execFileSync("ps", ["-axww", "-o", "pid=,pgid=,time=,command="], { encoding: "utf8", maxBuffer: 64 << 20 });
  return out.split("\n").map((line) => /^\s*(\d+)\s+(\d+)\s+([\d:.-]+)\s(.*)$/.exec(line)).filter(Boolean)
    .map(([, pid, pgid, cpu, command]) => ({ pid: Number(pid), pgid: Number(pgid), cpu: cpuSeconds(cpu), command }));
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
  if (!existsSync(pin.repo)) return `requiresCommit repo ${pin.repo} does not exist`;
  const head = git(pin.repo, "rev-parse", "HEAD");
  if (head?.startsWith(pin.sha.toLowerCase())) return null;
  return `requiresCommit: ${pin.repo} is at ${head?.slice(0, 12) ?? "no readable HEAD"}, expected ${pin.sha}`;
}

const launchProblem = (job) => (existsSync(job.cwd) ? commitProblem(job.requiresCommit) : `cwd ${job.cwd} does not exist`);

// The PATH the runner gives jobs, as recorded by `run`; before any runner has, this process's.
function runnerPath() {
  try {
    return { path: readFileSync(RUNNER_PATH, "utf8").trim(), source: "the runner's PATH" };
  } catch {
    return { path: env.PATH ?? "", source: "this shell's PATH (no runner has recorded one)" };
  }
}

const executable = (path) => {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
};
// execvp's lookup, which `nice` performs for the job's command.
const resolves = (name, cwd, path) => (name.includes("/") ? executable(resolve(cwd, name))
  : path.split(":").some((dir) => executable(join(resolve(cwd, dir || "."), name))));

let rootReal;
// A worktree of this repository (the main checkout included) reads its config from .env.local.
function worktreeWithoutEnv(cwd) {
  const common = git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
  if (!common) return null;
  try {
    rootReal ??= realpathSync(ROOT);
    if (realpathSync(dirname(common)) !== rootReal) return null;
  } catch {
    return null;
  }
  const top = git(cwd, "rev-parse", "--show-toplevel");
  return top && !existsSync(join(top, ".env.local")) ? `${top} is a worktree of this repository without .env.local` : null;
}

// Static launch checks for `add` and `lint`. Nothing is executed; launch() and the
// preflight check again later.
function lint(job) {
  const problems = [commitProblem(job.requiresCommit)];
  const pre = job.preflight;
  for (const cwd of new Set([job.cwd, pre?.cwd ?? job.cwd])) {
    problems.push(existsSync(cwd) ? worktreeWithoutEnv(cwd) : `cwd ${cwd} does not exist`);
  }
  if (pre && !timeoutOk(pre.timeoutMinutes)) {
    problems.push(`preflight timeoutMinutes ${pre.timeoutMinutes} is not > 0 and <= ${MAX_PREFLIGHT_TIMEOUT_MINUTES}`);
  }
  const commands = [["command", job.command, job.cwd, job.env]];
  if (pre) commands.push(["preflight", pre.command, pre.cwd ?? job.cwd, { ...job.env, ...pre.env }]);
  for (const [label, command, cwd, jobEnv] of commands) {
    const { path, source } = jobEnv?.PATH === undefined ? runnerPath() : { path: jobEnv.PATH, source: "the manifest's env PATH" };
    if (existsSync(cwd) && !resolves(command[0], cwd, path)) {
      problems.push(`${label} executable ${command[0]} is not on ${source} (${path}) or not executable`);
    }
  }
  return problems.filter(Boolean);
}

const timeoutOk = (minutes) => minutes === undefined
  || (typeof minutes === "number" && minutes > 0 && minutes <= MAX_PREFLIGHT_TIMEOUT_MINUTES);

const tail = (text, lines = 20) => text.trimEnd().split("\n").slice(-lines).map((line) => `  | ${line}`).join("\n");

// Runs a job's preflight: no GPU lock, its own process group under nice, killed at
// its timeout. Its environment is this process's (the caller's shell at `add`, the
// runner's before a launch) with the runner's PATH and the job's env, minus
// credentials, then the preflight's env; never GPU_LOCK_HELD. Output is appended to
// logs/<id>.preflight.log. Returns null on exit 0, else why it failed.
async function runPreflight(job, why) {
  const pre = job.preflight;
  const cwd = pre.cwd ?? job.cwd;
  const minutes = pre.timeoutMinutes ?? PREFLIGHT_TIMEOUT_MINUTES;
  const path = marker(job.id, "preflight.log");
  const log = openSync(path, "a", 0o600);
  writeSync(log, `\n=== gpu-jobs ${job.id} preflight (${why}) at ${now()}; cwd ${cwd}\n`);
  const from = fstatSync(log).size;
  if (!existsSync(cwd)) {
    writeSync(log, `gpu-jobs: preflight cwd ${cwd} is missing; not run\n`);
    closeSync(log);
    return { outcome: `cwd missing (${cwd})`, output: readFileSync(path).subarray(from).toString("utf8"), path };
  }
  const inherited = { ...env, PATH: runnerPath().path, ...job.env };
  for (const name of Object.keys(inherited)) if (CREDENTIAL.test(name)) delete inherited[name];
  const childEnv = { ...inherited, ...pre.env, GPU_JOB_ID: job.id, GPU_JOB_PREFLIGHT: "1" };
  delete childEnv.GPU_LOCK_HELD;
  const child = spawn("nice", ["-n", "10", ...pre.command], { cwd, detached: true, stdio: ["ignore", log, log], env: childEnv });
  closeSync(log);
  const killGroup = () => {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {}
  };
  let timedOut = false;
  const timer = setTimeout(() => ((timedOut = true), killGroup()), minutes * 60_000);
  // Never leave a preflight behind; exit as the signal would have (128 + its number).
  const interrupted = (signal) => (killGroup(), process.exit(128 + os.signals[signal]));
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  for (const signal of signals) process.once(signal, interrupted);
  const { code, signal, error } = await new Promise((settle) => {
    child.once("exit", (code, signal) => settle({ code, signal }));
    child.once("error", (error) => settle({ error }));
  });
  clearTimeout(timer);
  for (const signal of signals) process.off(signal, interrupted);
  killGroup(); // a preflight leaves nothing running behind it
  const output = readFileSync(path).subarray(from).toString("utf8");
  if (error) return { outcome: `could not start: ${error.message}`, output, path };
  if (timedOut) return { outcome: `timed out after ${minutes} min`, output, path };
  if (code === 0) return null;
  return { outcome: signal ? `killed by ${signal}` : `exit ${code}`, output, path };
}

// When this runner last passed a queued record's preflight. Keyed by the record, not
// the id, so a job queued again with add --replace starts from its own preflightAt.
const passed = new Map();
const recordKey = (job) => `${job.id} ${job.enqueuedAt}`;
// A preflight that never passed (add --no-preflight) is stale from the start.
function preflightBase(job) {
  const at = passed.get(recordKey(job)) ?? Date.parse(job.preflightAt ?? "");
  return Number.isNaN(at) ? -Infinity : at;
}

function preflightIsStale(job) {
  if (!job.preflight || launchProblem(job)) return false; // launch() fails it with the static reason
  return Date.now() - preflightBase(job) > (job.preflight.staleHours ?? STALE_HOURS) * 3_600_000;
}

// Re-runs a stale preflight just before launch. A failure moves the job to failed/
// without claiming it, so it is not a GPU attempt. Returns whether it passed.
async function refreshPreflight(job) {
  const base = preflightBase(job);
  const since = base === -Infinity ? "never passed" : `last passed ${((Date.now() - base) / 3_600_000).toFixed(1)} h ago`;
  say(`${job.id} preflight ${since}; running it before launch`);
  const failure = await runPreflight(job, `before launch; ${since}`);
  if (!failure) {
    passed.set(recordKey(job), Date.now());
    say(`${job.id} preflight passed`);
    return true;
  }
  const reason = `preflight: ${failure.outcome}`;
  const note = `preflight before launch failed; see logs/${job.id}.preflight.log`;
  if (move(job.id, "queued", "failed", (j) => ({ ...j, endedAt: now(), reason, notes: noted(j, note) }))) {
    say(`${job.id} -> failed (${reason}; not a GPU attempt)\n${tail(failure.output, 10)}`);
  }
  return false;
}

// Adds fields and a note to a running record in place. Only the runner writes running/.
function annotate(id, fields, note) {
  try {
    const job = JSON.parse(readFileSync(fileOf("running", id), "utf8"));
    writeJson(fileOf("running", id), { ...job, ...fields, notes: noted(job, note) });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

// Watches one running job, whose process group is pgid, for a stall (see
// gpu-jobs-stall.mjs). Call it with each poll's processes. A stall is reported in the
// runner's log and the running record. With stall.action "kill", the job is cancelled
// as `cancel` does it (a cancel marker, then SIGTERM to its process group), so it fails
// with the stall as its reason and is never requeued. Anything left in the group a
// poll later gets SIGKILL.
function stallWatch(job, pgid) {
  const action = job.stall?.action ?? "warn";
  // More than four polls apart, plus a minute, means the runner itself was not running.
  const observe = stallTracker({ limitMs: (job.stall?.minutes ?? STALL_MINUTES) * 60_000, maxGapMs: 4 * POLL_MS + 60_000 });
  let cancelled = false;
  return (procs) => {
    if (cancelled) return;
    const watched = procs.filter((p) => p.pgid === pgid || MODEL_PROCESS.test(p.command));
    const logBytes = statSync(marker(job.id, "log"), { throwIfNoEntry: false })?.size ?? 0;
    const { quietMs, change } = observe({ at: Date.now(), logBytes, cpu: new Map(watched.map((p) => [p.pid, p.cpu])) });
    if (change === "resumed") {
      say(`${job.id} is making progress again; stall warning cleared`);
      annotate(job.id, { stalledSince: undefined }, "stall warning cleared: progress resumed");
    }
    if (change !== "stalled") return;
    const why = `no log output, job CPU or model-server CPU for ${Math.round(quietMs / 6_000) / 10} min`;
    annotate(job.id, { stalledSince: iso(Date.now() - quietMs) }, `stalled: ${why}`);
    if (action === "warn") return say(`${job.id} stalled: ${why}; still running (stall action warn)`);
    cancelled = true;
    writeFileSync(marker(job.id, "cancel"), `stalled: ${why} (stall action kill)\n`);
    say(`${job.id} stalled: ${why}; cancelling it (stall action kill)`);
    const signal = (name) => {
      try {
        process.kill(-pgid, name);
      } catch {}
    };
    signal("SIGTERM");
    setTimeout(() => {
      if (!processes().some((p) => p.pgid === pgid)) return;
      signal("SIGKILL");
      say(`${job.id} process group ${pgid} outlived SIGTERM; killed`);
    }, POLL_MS);
  };
}

async function launch(job) {
  const problem = launchProblem(job);
  if (problem) {
    move(job.id, "queued", "failed", (j) => ({ ...j, endedAt: now(), reason: problem }));
    say(`${job.id} -> failed (${problem})`);
    return null;
  }
  const head = git(job.cwd, "rev-parse", "HEAD");
  const dirtyPaths = head ? (git(job.cwd, "status", "--porcelain") ?? "").split("\n").filter(Boolean).length : null;
  const facts = { powerStart: power(), head, dirtyPaths, claimedAt: now(),
    ...(passed.has(recordKey(job)) ? { preflightAt: iso(passed.get(recordKey(job))) } : {}) };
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
  const stall = stallWatch(claimed, child.pid);
  const watch = setInterval(() => {
    const procs = processes();
    const inner = procs.find((p) => p.pgid === child.pid && p.pid !== child.pid
      && /^\S*lockf /.test(p.command) && p.command.includes(` ${LOCK} `));
    if (inner && inner.pid === suspect) {
      writeFileSync(marker(job.id, "cancel"), `self-deadlock: pid ${inner.pid} in the job waits for the GPU lock `
        + "the job already holds; set the harness's lock-held variable in env\n");
      process.kill(-child.pid, "SIGTERM");
    }
    suspect = inner?.pid ?? null;
    stall(procs);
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
  if (!(STALE_HOURS >= 0)) die(`GPU_JOBS_PREFLIGHT_STALE_HOURS must be a number of hours >= 0`);
  if (!(STALL_MINUTES > 0)) die(`GPU_JOBS_STALL_MINUTES must be a number of minutes > 0`);
  writeFileSync(join(DIR, "runner.pid"), `${process.pid}\n`);
  writeFileSync(RUNNER_PATH, `${env.PATH ?? ""}\n`); // `add` lints commands against this PATH
  say(`runner ${process.pid} started (jobs ${DIR}, lock ${LOCK})`);
  let liveId = null;
  let last = "";
  const pause = async (message) => {
    if (message !== last) say(message);
    last = message;
    await sleep(POLL_MS);
  };
  const adopted = new Map(); // stall watchers for running jobs this runner did not launch
  for (;;) {
    reconcile(liveId);
    liveId = null;
    const running = jobs("running");
    if (running.length) {
      const procs = processes();
      for (const job of running.filter((j) => j.pid)) {
        const key = `${job.id} ${job.attempt}`;
        if (!adopted.has(key)) adopted.set(key, stallWatch(job, job.pid));
        adopted.get(key)(procs);
      }
      await pause(`waiting for running job ${running[0].id}`);
      continue;
    }
    adopted.clear();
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
    if (preflightIsStale(next)) {
      if (!(await refreshPreflight(next))) continue; // the job is in failed/; plan the next one
      const after = gate(); // the preflight took time
      if (after) {
        await pause(`${next.id} waits: ${after}`);
        continue;
      }
    }
    liveId = await launch(next);
  }
}

// add's id rule: a new id, or with --replace one whose earlier job failed or was cancelled.
function idConflict(id, replace) {
  const state = where(id);
  if (!state || (replace && state === "failed")) return null;
  if (state === "failed") return `id ${id} already exists in failed/; add --replace archives it`;
  return `id ${id} already exists in ${state}/${replace ? "; --replace replaces only a failed or cancelled job" : ""}`;
}

// Moves a failed (or cancelled) record to failed-archive/ so its id can be queued again.
function archive(id) {
  const old = JSON.parse(readFileSync(fileOf("failed", id), "utf8"));
  const name = `${id}.${now().replace(/[-:]/g, "")}.json`;
  mkdirSync(join(DIR, ARCHIVE), { recursive: true, mode: 0o700 });
  renameSync(fileOf("failed", id), join(DIR, ARCHIVE, name));
  const note = `replaces failed job (${old.reason ?? "no reason"}), archived as ${ARCHIVE}/${name}`;
  if (existsSync(marker(id, "log"))) appendFileSync(marker(id, "log"), `\n=== gpu-jobs ${id} ${note}\n`);
  return `${now()} ${note}`;
}

async function add(...args) {
  const flags = new Set(args.filter((arg) => arg.startsWith("--")));
  const paths = args.filter((arg) => !arg.startsWith("--"));
  const badFlags = [...flags].filter((flag) => !["--replace", "--force", "--no-preflight"].includes(flag));
  if (paths.length !== 1 || badFlags.length) die("usage: add [--replace] [--force] [--no-preflight] <manifest.json>");
  const [path] = paths;
  const replace = flags.has("--replace");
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
    const conflict = idConflict(m.id, replace);
    check(!conflict, conflict);
  }
  check(optional("priority", Number.isInteger), "priority must be an integer");
  check(typeof m.cwd === "string" && isAbsolute(m.cwd), "cwd must be an absolute path");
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
  const atLeast = (value, min) => value === undefined || (typeof value === "number" && value >= min);
  const preflightOk = (pre) => pre && typeof pre === "object" && !Array.isArray(pre)
    && Object.keys(pre).every((key) => PREFLIGHT_FIELDS.includes(key))
    && strings(pre.command) && pre.command.length > 0
    && (pre.cwd === undefined || (typeof pre.cwd === "string" && isAbsolute(pre.cwd)))
    && (pre.env === undefined || envOk(pre.env))
    && timeoutOk(pre.timeoutMinutes) && atLeast(pre.staleHours, 0);
  check(optional("preflight", preflightOk), "preflight must be {command: [strings], cwd?: absolute path, "
    + `env?: {name: string}, timeoutMinutes?: > 0 and <= ${MAX_PREFLIGHT_TIMEOUT_MINUTES}, staleHours?: >= 0}`);
  const stallOk = (stall) => stall && typeof stall === "object" && !Array.isArray(stall)
    && Object.keys(stall).every((key) => STALL_FIELDS.includes(key))
    && (stall.minutes === undefined || (Number.isFinite(stall.minutes) && stall.minutes > 0))
    && (stall.action === undefined || ["warn", "kill"].includes(stall.action));
  check(optional("stall", stallOk), 'stall must be {minutes?: > 0, action?: "warn" or "kill"}');
  if (errors.length) die(`${path}: ${errors.join("; ")}`);
  const notes = [];
  const problems = lint(m);
  if (problems.length && !flags.has("--force")) die(`${path}: ${problems.join("; ")}. Not queued (--force queues anyway)`);
  if (problems.length) {
    console.error(`gpu-jobs: --force: queueing ${m.id} despite: ${problems.join("; ")}`);
    notes.push(`${now()} added with --force despite: ${problems.join("; ")}`);
  }
  let preflightAt;
  if (m.preflight && flags.has("--no-preflight")) {
    console.error(`gpu-jobs: --no-preflight: queueing ${m.id} without running its preflight`);
    notes.push(`${now()} added with --no-preflight: preflight not run at add`);
  } else if (m.preflight) {
    const failure = await runPreflight(m, "add");
    if (failure) die(`${m.id}: preflight ${failure.outcome}; not queued. Last lines of ${failure.path}:\n${tail(failure.output)}`);
    preflightAt = now();
  }
  const conflict = idConflict(m.id, replace); // again: the preflight took time
  if (conflict) die(`${path}: ${conflict}`);
  if (where(m.id) === "failed") notes.push(archive(m.id));
  const seq = 1 + Math.max(0, ...STATES.flatMap((state) => jobs(state).map((job) => job.seq ?? 0)));
  const defaults = { priority: 0, env: {}, after: [], idempotent: false };
  writeJson(fileOf("queued", m.id), { ...defaults, ...m, seq, enqueuedAt: now(), ...(preflightAt && { preflightAt }), notes });
  console.log(`queued ${m.id} (priority ${m.priority ?? 0})${preflightAt ? "; preflight passed" : ""}`);
}

// Re-lints queued jobs (all, or the named ids). Read-only; exits 1 if any has a problem.
function lintQueued(...ids) {
  const queued = jobs("queued");
  const missing = ids.filter((id) => !queued.some((job) => job.id === id));
  if (missing.length) die(`not queued: ${missing.join(", ")}`);
  let failing = 0;
  for (const job of queued.filter((j) => !ids.length || ids.includes(j.id))) {
    const problems = lint(job);
    failing += problems.length ? 1 : 0;
    console.log(`${job.id}: ${problems.length ? problems.join("; ") : "ok"}`);
  }
  if (failing) process.exit(1);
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
    const notes = [left === null ? "" : `~${left}m left`, job.stalledSince ? `stalled ${minutesAgo(Date.parse(job.stalledSince))}m` : ""];
    rows.push(["running", job.priority, job.id, estimate(job), startCell, notes.filter(Boolean).join("; ")]);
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
  for (const job of jobs("running")) {
    const started = mtime(marker(job.id, "started"));
    const logged = mtime(marker(job.id, "log"));
    const stalled = job.stalledSince ? `; stalled: no progress since ${job.stalledSince} (stall action ${job.stall?.action ?? "warn"})` : "";
    console.log(`running  ${job.id}  ${started ? `started ${minutesAgo(started)}m ago` : "starting"}, log quiet ${logged ? `${minutesAgo(logged)}m` : "-"}${stalled}`);
  }
  for (const job of recent) {
    console.log(`recent   ${job.endedAt}  ${job.id}  ${where(job.id)}${job.reason ? `  (${job.reason})` : ""}`);
  }
}

const [command, ...args] = process.argv.slice(2);
for (const state of [...STATES, "logs"]) mkdirSync(join(DIR, state), { recursive: true, mode: 0o700 });
const commands = { add, list, status, lint: lintQueued, bump, cancel, run: () => run(args.includes("--drain")) };
if (!Object.hasOwn(commands, command ?? "")) {
  die("usage: gpu-jobs add [--replace] [--force] [--no-preflight] <manifest.json> | list | status | lint [<id>...]"
    + " | bump <id> <priority> | cancel <id> | run [--drain]");
}
await commands[command](...args);
