// Tests for scripts/gpu-jobs.mjs. Every test uses its own temporary root, a
// fake lock file, a fake power probe and tiny shell jobs: never the real GPU
// lock, the real job directory or the real closed-loop runs.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { getPriority, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const SCRIPT = fileURLToPath(new URL("./gpu-jobs.mjs", import.meta.url));
const AC = "Now drawing from 'AC Power'\n";
const BATTERY = "Now drawing from 'Battery Power'\n";
let root;
let env;
const cleanup = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gpu-jobs-test-"));
  writeFileSync(join(root, "power"), AC);
  env = {
    ...process.env,
    GPU_JOBS_ROOT: root,
    GPU_JOBS_LOCK: join(root, "lock", "gpu.lock"),
    GPU_JOBS_POWER_CMD: `cat '${join(root, "power")}'`,
    GPU_JOBS_POLL_MS: "25",
  };
});
afterEach(() => {
  for (const child of cleanup.splice(0)) child.kill("SIGKILL");
  // Jobs run detached, so a failing test could leave a job group behind. Holders
  // spawned here share this process's group, which must survive.
  const own = Number(execFileSync("ps", ["-o", "pgid=", "-p", String(process.pid)], { encoding: "utf8" }).trim());
  for (const line of execFileSync("ps", ["-axww", "-o", "pgid=,command="], { encoding: "utf8" }).split("\n")) {
    const pgid = Number(line.trim().split(/\s+/)[0]);
    if (pgid > 1 && pgid !== own && line.includes(root)) spawnSync("kill", ["-KILL", `-${pgid}`]);
  }
  rmSync(root, { recursive: true, force: true });
});

const jobsDir = () => join(root, ".data/gpu-jobs");
// Run the suite itself under nice (`pnpm test:gpu-jobs`); the runner is not re-niced
// here, so a job's niceness is exactly this process's plus its increment.
const cli = (...args) => execFileSync("node", [SCRIPT, ...args], { env, encoding: "utf8", stdio: "pipe" });
function cliError(...args) {
  const result = spawnSync("node", [SCRIPT, ...args], { env, encoding: "utf8" });
  expect(result.status).not.toBe(0);
  return result.stderr;
}
function manifest(id, fields = {}) {
  const path = join(root, `${id.replace(/[^\w.-]/g, "_")}.manifest.json`);
  writeFileSync(path, JSON.stringify({ id, cwd: root, command: ["/bin/sh", "-c", 'echo "$GPU_JOB_ID" >> order.txt'], ...fields }));
  return path;
}
const addJob = (id, fields) => cli("add", manifest(id, fields));
const record = (state, id) => JSON.parse(readFileSync(join(jobsDir(), state, `${id}.json`), "utf8"));
const order = () => (existsSync(join(root, "order.txt")) ? readFileSync(join(root, "order.txt"), "utf8").trim().split("\n") : []);
const startedMarker = (id) => join(jobsDir(), "logs", `${id}.started`);
const startedAt = (state, id) => Date.parse(record(state, id).startedAt);
const floorMtime = (path) => Math.floor(statSync(path).mtimeMs);

function runner(...args) {
  const child = spawn("node", [SCRIPT, "run", ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  child.output = () => output;
  child.done = new Promise((resolve) => child.once("exit", (code) => resolve({ code, output })));
  cleanup.push(child);
  return child;
}
const drain = () => runner("--drain").done;
async function waitFor(check, ms = 8000) {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${check}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
// Writes `released` as its last act, so the file predates the process's exit.
function holder(seconds, ...extraArgs) {
  const released = join(root, `released-${Math.random().toString(36).slice(2)}`);
  const child = spawn("/bin/sh", ["-c", `sleep ${seconds}; : > '${released}'`, ...extraArgs]);
  cleanup.push(child);
  return { child, released };
}
// Simulates a crash or reboot: kill the runner and the job's whole process group
// once the job body has run (the started marker precedes the body).
async function crash(run, id) {
  await waitFor(() => order().includes(id) && existsSync(join(jobsDir(), "running", `${id}.json`)) && record("running", id).pid);
  process.kill(-record("running", id).pid, "SIGKILL");
  run.kill("SIGKILL");
  await run.done;
}

describe.skipIf(process.platform !== "darwin")("gpu-jobs", { timeout: 20_000 }, () => {
  test("runs higher priority first, FIFO within a priority, under nice, and records the run", async () => {
    const recordNice = ["/bin/sh", "-c", 'echo "$GPU_JOB_ID" >> order.txt; ps -o nice= -p $$ > "nice-$GPU_JOB_ID"'];
    addJob("low", { priority: 1, nice: 4, command: recordNice });
    addJob("high-a", { priority: 5 });
    addJob("high-b", { priority: 5, command: recordNice });
    addJob("mid", { priority: 3 });
    expect(cli("list")).toMatch(/high-a[\s\S]*high-b[\s\S]*mid[\s\S]*low/);
    expect((await drain()).code).toBe(0);
    expect(order()).toEqual(["high-a", "high-b", "mid", "low"]);
    const niceOf = (id) => Number(readFileSync(join(root, `nice-${id}`), "utf8").trim());
    expect(niceOf("high-b")).toBe(Math.min(20, getPriority() + 10)); // default increment
    expect(niceOf("low")).toBe(Math.min(20, getPriority() + 4)); // manifest "nice"
    const mid = record("done", "mid");
    expect(mid).toMatchObject({ exitCode: 0, attempt: 1, powerStart: "ac", powerEnd: "ac", head: null });
    expect(Date.parse(mid.endedAt)).toBeGreaterThanOrEqual(Date.parse(mid.startedAt));
    expect(readFileSync(join(jobsDir(), "logs", "mid.log"), "utf8")).toMatch(/=== gpu-jobs mid attempt 1/);
  });

  test("bump reorders queued jobs, and list shows the new order with ETA hints", async () => {
    for (const id of ["job-a", "job-b", "job-c"]) addJob(id, { estimateMinutes: 5 });
    cli("bump", "job-c", "10");
    expect(cli("list")).toMatch(/job-c\s+5m\s+\+0m[\s\S]*job-a\s+5m\s+\+5m[\s\S]*job-b\s+5m\s+\+10m/);
    await drain();
    expect(order()).toEqual(["job-c", "job-a", "job-b"]);
    expect(record("done", "job-c").notes.join("\n")).toMatch(/priority 0 -> 10/);
    expect(cliError("bump", "job-c", "1")).toMatch(/not queued \(done\)/);
    expect(cliError("bump", "job-a", "high")).toMatch(/integer priority/);
  });

  test("refuses to start on battery, re-checks, and starts once AC returns", async () => {
    writeFileSync(join(root, "power"), BATTERY);
    addJob("timed");
    const run = runner("--drain");
    await waitFor(() => /timed waits: power source is battery/.test(run.output()));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(order()).toEqual([]);
    expect(record("queued", "timed").id).toBe("timed");
    expect(cli("status")).toMatch(/power\s+battery/);
    writeFileSync(join(root, "power"), AC);
    expect((await run.done).code).toBe(0);
    expect(record("done", "timed").powerStart).toBe("ac");
  });

  test("waits while a pid, or a pid file, listed as externally busy is alive", async () => {
    addJob("after-busy");
    const byPid = holder(0.3);
    const byFile = holder(0.6);
    writeFileSync(join(root, "queue-15.pid"), `${byFile.child.pid}\n`);
    writeFileSync(join(jobsDir(), "external-busy"), `# old queue scripts\n${byPid.child.pid} gpu-queue-14\n${join(root, "queue-15.pid")}\n`);
    const { output } = await drain();
    expect(output).toMatch(new RegExp(`external busy pid ${byPid.child.pid}`));
    expect(startedAt("done", "after-busy")).toBeGreaterThanOrEqual(floorMtime(byFile.released));
  });

  test("never starts while a closed-loop ingest is active, and ignores unrelated pids", async () => {
    addJob("after-ingest");
    const ingest = holder(0.4, "fake-ingest");
    const unrelated = spawn("sleep", ["5"]);
    const previousBoot = spawn("/bin/sh", ["-c", "sleep 5; :", "old-ingest"]); // live, but its pid file predates boot
    cleanup.push(unrelated, previousBoot);
    const runs = [["run-live", ingest.child.pid], ["run-stale", unrelated.pid], ["run-before-boot", previousBoot.pid]];
    for (const [run, pid] of runs) {
      mkdirSync(join(root, ".data/closed-loop-runs", run), { recursive: true });
      writeFileSync(join(root, ".data/closed-loop-runs", run, "pid"), `${pid}\n`);
    }
    utimesSync(join(root, ".data/closed-loop-runs/run-before-boot/pid"), 0, 0);
    const { output } = await drain();
    expect(output).toMatch(/closed-loop run run-live is active/);
    expect(output).not.toMatch(/run-stale|run-before-boot/);
    expect(startedAt("done", "after-ingest")).toBeGreaterThanOrEqual(floorMtime(ingest.released));
  });

  test("a failed or cancelled job skips its dependents but never independent jobs", async () => {
    addJob("broken", { priority: 9, command: ["/bin/sh", "-c", "exit 3"] });
    addJob("needs-broken", { priority: 9, after: ["broken"] });
    addJob("needs-needs", { priority: 9, after: ["needs-broken"] });
    addJob("independent", { priority: 1 });
    addJob("needs-independent", { priority: 1, after: ["independent"] });
    addJob("dropped", { priority: 5 });
    addJob("needs-dropped", { priority: 5, after: ["dropped"] });
    cli("cancel", "dropped");
    await drain();
    expect(order()).toEqual(["independent", "needs-independent"]);
    expect(record("failed", "broken")).toMatchObject({ exitCode: 3, reason: "exit 3" });
    expect(record("failed", "needs-broken").reason).toBe("skipped: after-dependency broken failed");
    expect(record("failed", "needs-needs").reason).toBe("skipped: after-dependency needs-broken failed");
    expect(record("failed", "dropped").reason).toBe("cancelled");
    expect(record("failed", "needs-dropped").reason).toBe("skipped: after-dependency dropped failed");
  });

  test("after a crash, an interrupted idempotent job is requeued and a non-idempotent one fails", async () => {
    const body = 'echo "$GPU_JOB_ID" >> order.txt; [ -f "resume-$GPU_JOB_ID" ] || sleep 30';
    addJob("resumable", { priority: 2, idempotent: true, command: ["/bin/sh", "-c", body] });
    addJob("one-shot", { priority: 1, command: ["/bin/sh", "-c", body] });
    await crash(runner(), "resumable");
    writeFileSync(join(root, "resume-resumable"), "");
    await crash(runner(), "one-shot");
    const { output } = await drain();
    expect(order()).toEqual(["resumable", "resumable", "one-shot"]);
    const resumable = record("done", "resumable");
    expect(resumable).toMatchObject({ exitCode: 0, attempt: 2, restarts: 1 });
    expect(resumable.notes.join("\n")).toMatch(/restarted: attempt 1 .* was interrupted/);
    expect(record("failed", "one-shot").reason).toMatch(/interrupted while running.*not idempotent/);
    expect(output).toMatch(/one-shot -> failed/);
  });

  test("an idempotent job interrupted three times fails instead of looping", async () => {
    addJob("flaky", { idempotent: true });
    const queued = record("queued", "flaky");
    rmSync(join(jobsDir(), "queued", "flaky.json"));
    writeFileSync(join(jobsDir(), "running", "flaky.json"), JSON.stringify({ ...queued, attempt: 4, restarts: 3 }));
    writeFileSync(startedMarker("flaky"), ""); // started, no exit marker, no process: a crash
    await drain();
    expect(order()).toEqual([]);
    expect(record("failed", "flaky").reason).toMatch(/interrupted while running.*already restarted 3 times/);
  });

  test("a job that outlives its runner is adopted with its real exit code", async () => {
    addJob("orphan", { command: ["/bin/sh", "-c", "sleep 0.5; exit 4"] });
    const first = runner();
    await waitFor(() => existsSync(startedMarker("orphan")));
    first.kill("SIGKILL");
    await first.done;
    const { output } = await drain();
    expect(output).toMatch(/waiting for running job orphan/);
    const orphan = record("failed", "orphan");
    expect(orphan).toMatchObject({ exitCode: 4, reason: "exit 4", attempt: 1, powerEnd: null });
    expect(orphan.notes.join("\n")).toMatch(/adopted/);
  });

  test("cancel stops a running job and records it as failed", async () => {
    addJob("long", { command: ["/bin/sh", "-c", "sleep 30"] });
    const run = runner("--drain");
    await waitFor(() => existsSync(startedMarker("long")));
    expect(cli("cancel", "long")).toMatch(/SIGTERM sent/);
    expect((await run.done).code).toBe(0);
    expect(record("failed", "long").reason).toBe("cancelled");
  });

  test("interoperates with an external lockf holder of the same lock file", async () => {
    addJob("gpu-a", { command: ["/bin/sh", "-c", 'echo "$GPU_JOB_ID" >> order.txt; sleep 0.4'] });
    mkdirSync(join(root, "lock"));
    const released = join(root, "released");
    cleanup.push(spawn("lockf", ["-k", env.GPU_JOBS_LOCK, "/bin/sh", "-c", `sleep 0.4; : > '${released}'`]));
    const probe = () => spawnSync("lockf", ["-k", "-s", "-t", "0", env.GPU_JOBS_LOCK, "true"]).status;
    await waitFor(() => probe() === 75);
    const run = runner("--drain");
    await waitFor(() => /GPU lock .* is held/.test(run.output()));
    await waitFor(() => existsSync(startedMarker("gpu-a")));
    expect(probe()).toBe(75); // the runner's job now holds the same lock against outside harnesses
    expect((await run.done).code).toBe(0);
    expect(startedAt("done", "gpu-a")).toBeGreaterThanOrEqual(floorMtime(released));
    expect(existsSync(env.GPU_JOBS_LOCK)).toBe(true); // -k: the shared lock file is never unlinked
  });

  test("a job that takes the shared lock itself is failed as a self-deadlock, not left hanging", async () => {
    addJob("relocks", { command: ["lockf", "-k", env.GPU_JOBS_LOCK, "true"] });
    addJob("next");
    await drain();
    expect(record("failed", "relocks").reason).toMatch(/^self-deadlock: pid \d+ in the job waits for the GPU lock/);
    expect(order()).toEqual(["next"]);
  });

  test("add rejects malformed manifests, duplicate ids and unknown dependencies; a second runner exits", async () => {
    addJob("one", { requiresCommit: { repo: root, sha: "abcdef0" } });
    expect(cliError("add", manifest("one"))).toMatch(/already exists in queued/);
    expect(cliError("add", manifest("two", { priorty: 3 }))).toMatch(/unknown fields: priorty/);
    expect(cliError("add", manifest("three", { after: ["nope"] }))).toMatch(/after names unknown jobs: nope/);
    expect(cliError("add", manifest("four", { cwd: "relative" }))).toMatch(/cwd must be an existing absolute directory/);
    expect(cliError("add", manifest("bad/id"))).toMatch(/id must be/);
    const first = runner();
    await waitFor(() => /runner \d+ started/.test(first.output()));
    expect((await runner("--drain").done).output).toMatch(/already active; exiting/);
    // move() claims by rename before it rewrites, so wait for the rewritten record.
    await waitFor(() => existsSync(join(jobsDir(), "failed", "one.json")) && record("failed", "one").reason);
    expect(record("failed", "one").reason).toMatch(/requiresCommit: .* is at no readable HEAD, expected abcdef0/);
  });
});
