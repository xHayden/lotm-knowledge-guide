// Tests for scripts/gpu-jobs.mjs. Every test uses its own temporary root, a
// fake lock file, a fake power probe and tiny shell jobs: never the real GPU
// lock, the real job directory or the real closed-loop runs.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync,
} from "node:fs";
import { getPriority, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { cpuSeconds, stallTracker } from "./gpu-jobs-stall.mjs";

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
    // Never the real model server, which a live queue keeps busy: only a test's fake.
    GPU_JOBS_MODEL_PROCESS: `fake-model-${basename(root)}`,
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
// Rewrites a record in place, as a hand edit (or an earlier runner) would have left it.
const rewrite = (state, id, fields) => writeFileSync(join(jobsDir(), state, `${id}.json`), JSON.stringify({ ...record(state, id), ...fields }));
const alive = (pid) => spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim().replace(/^Z.*/, "") !== "";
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

  // 269d939: the default lock was a hard-coded session scratchpad path. Without
  // GPU_JOBS_LOCK it is now .data/gpu-jobs/gpu.lock under the runner's root. An
  // empty queue drains without probing or taking any lock, so this never
  // touches a real lock file even when the default is wrong.
  test("without GPU_JOBS_LOCK, the lock is gpu.lock in the runner's own jobs directory", async () => {
    delete env.GPU_JOBS_LOCK;
    const { code, output } = await drain();
    expect(code).toBe(0);
    expect(output).toMatch(/queue drained/);
    expect(output).toContain(`(jobs ${jobsDir()}, lock ${join(jobsDir(), "gpu.lock")})`);
  });

  test("a job that takes the shared lock itself is failed as a self-deadlock, not left hanging", async () => {
    addJob("relocks", { command: ["lockf", "-k", env.GPU_JOBS_LOCK, "true"] });
    addJob("next");
    await drain();
    expect(record("failed", "relocks").reason).toMatch(/^self-deadlock: pid \d+ in the job waits for the GPU lock/);
    expect(order()).toEqual(["next"]);
  });

  test("add rejects malformed manifests, duplicate ids and unknown dependencies; a second runner exits", async () => {
    cli("add", "--force", manifest("one", { requiresCommit: { repo: root, sha: "abcdef0" } })); // lint would refuse it
    expect(cliError("add", manifest("one"))).toMatch(/already exists in queued/);
    expect(cliError("add", manifest("two", { priorty: 3 }))).toMatch(/unknown fields: priorty/);
    expect(cliError("add", manifest("three", { after: ["nope"] }))).toMatch(/after names unknown jobs: nope/);
    expect(cliError("add", manifest("four", { cwd: "relative" }))).toMatch(/cwd must be an absolute path/);
    expect(cliError("add", manifest("bad/id"))).toMatch(/id must be/);
    expect(cliError("add", manifest("five", { preflight: { command: "true" } }))).toMatch(/preflight must be/);
    expect(cliError("add", manifest("six", { preflight: { command: ["true"], timeout: 5 } }))).toMatch(/preflight must be/);
    expect(cliError("add", "--replase", manifest("seven"))).toMatch(/usage: add \[--replace\]/);
    const first = runner();
    await waitFor(() => /runner \d+ started/.test(first.output()));
    expect((await runner("--drain").done).output).toMatch(/already active; exiting/);
    // move() claims by rename before it rewrites, so wait for the rewritten record.
    await waitFor(() => existsSync(join(jobsDir(), "failed", "one.json")) && record("failed", "one").reason);
    expect(record("failed", "one").reason).toMatch(/requiresCommit: .* is at no readable HEAD, expected abcdef0/);
  });

  test("add queues a job only after its preflight passes, in the launch environment minus GPU_LOCK_HELD", () => {
    env.GPU_LOCK_HELD = "1"; // as if `add` were called from inside a GPU job
    mkdirSync(join(root, "sub"));
    const probe = 'echo "$GPU_JOB_ID ${GPU_LOCK_HELD-unset} $GPU_JOB_PREFLIGHT $FROM_JOB $FROM_PREFLIGHT $(pwd -P)" > preflight-env';
    const jobEnv = { FROM_JOB: "job", FROM_PREFLIGHT: "job" };
    expect(addJob("checked", { env: jobEnv, preflight: { command: ["/bin/sh", "-c", probe], cwd: join(root, "sub"), env: { FROM_PREFLIGHT: "pre" } } }))
      .toMatch(/queued checked .*preflight passed/);
    expect(readFileSync(join(root, "sub", "preflight-env"), "utf8").trim())
      .toBe(`checked unset 1 job pre ${realpathSync(join(root, "sub"))}`);
    expect(Date.parse(record("queued", "checked").preflightAt)).toBeGreaterThan(0);

    const failing = ["/bin/sh", "-c", 'for i in $(seq 1 30); do echo "line $i"; done; echo "config: DATABASE_URL missing" >&2; exit 3'];
    const stderr = cliError("add", manifest("refused", { preflight: { command: failing } }));
    expect(stderr).toMatch(/refused: preflight exit 3; not queued\. Last lines of .*refused\.preflight\.log/);
    expect(stderr).toMatch(/line 30\n.*config: DATABASE_URL missing/);
    expect(stderr).not.toMatch(/line 5$/m); // only the tail
    expect(existsSync(join(jobsDir(), "queued", "refused.json"))).toBe(false);
    // The escape hatch queues it without running the preflight, and the record says so.
    const hatch = spawnSync("node", [SCRIPT, "add", "--no-preflight", manifest("refused", { preflight: { command: failing } })], { env, encoding: "utf8" });
    expect(hatch.status).toBe(0);
    expect(hatch.stderr).toMatch(/--no-preflight/);
    expect(record("queued", "refused").notes.join("\n")).toMatch(/added with --no-preflight/);
    expect(record("queued", "refused").preflightAt).toBeUndefined();
  });

  test("a preflight past its timeout is killed with its whole process group", async () => {
    const hang = `sleep 30 & echo $! > '${join(root, "bg.pid")}'; wait`;
    expect(cliError("add", manifest("hangs", { preflight: { command: ["/bin/sh", "-c", hang], timeoutMinutes: 0.005 } })))
      .toMatch(/hangs: preflight timed out after 0\.005 min; not queued/);
    const background = Number(readFileSync(join(root, "bg.pid"), "utf8"));
    await waitFor(() => !alive(background));
  });

  test("run re-runs a stale preflight before launch; its failure is not a GPU attempt, and the queue moves on", async () => {
    const preflight = { command: ["/bin/sh", "-c", 'echo "$GPU_JOB_ID" >> preflights.txt; test -f "ok-$GPU_JOB_ID"'] };
    for (const id of ["fresh", "stale", "broke"]) writeFileSync(join(root, `ok-${id}`), "");
    addJob("broke", { priority: 9, idempotent: true, preflight: { ...preflight, staleHours: 0 } });
    addJob("needs-broke", { priority: 9, after: ["broke"] });
    addJob("fresh", { priority: 3, preflight });
    addJob("stale", { priority: 2, preflight });
    addJob("plain", { priority: 1 });
    const sevenHoursAgo = new Date(Date.now() - 7 * 3_600_000).toISOString();
    rewrite("queued", "stale", { preflightAt: sevenHoursAgo }); // past the 6 h default
    rewrite("queued", "broke", { attempt: 1, restarts: 1 }); // requeued after an interrupted attempt
    rmSync(join(root, "ok-broke")); // its environment changed while it waited
    rmSync(join(root, "ok-fresh")); // not re-run: the preflight passed at add, under 6 h ago
    const { output } = await drain();
    expect(order()).toEqual(["fresh", "stale", "plain"]);
    const runs = readFileSync(join(root, "preflights.txt"), "utf8").trim().split("\n");
    expect(runs).toEqual(["broke", "fresh", "stale", "broke", "stale"]); // three at add, two before launch
    const broke = record("failed", "broke");
    expect(broke).toMatchObject({ reason: "preflight: exit 1", attempt: 1, restarts: 1 });
    expect(broke.notes.join("\n")).toMatch(/preflight before launch failed/);
    expect(existsSync(join(jobsDir(), "logs", "broke.log"))).toBe(false); // never claimed, never launched
    expect(readFileSync(join(jobsDir(), "logs", "broke.preflight.log"), "utf8")).toMatch(/preflight \(before launch; last passed/);
    expect(output).toMatch(/broke -> failed \(preflight: exit 1; not a GPU attempt\)/);
    expect(record("failed", "needs-broke").reason).toBe("skipped: after-dependency broke failed");
    expect(Date.parse(record("done", "stale").preflightAt)).toBeGreaterThan(Date.parse(sevenHoursAgo));
    expect(record("done", "stale").attempt).toBe(1);
  });

  test("a job queued with --no-preflight runs its preflight before launch, however recently it was queued", async () => {
    const failing = ["/bin/sh", "-c", 'echo "$GPU_JOB_ID" >> preflights.txt; exit 3'];
    cli("add", "--no-preflight", manifest("unchecked", { preflight: { command: failing } }));
    addJob("plain");
    const { output } = await drain();
    expect(order()).toEqual(["plain"]); // the unchecked job's command never ran
    expect(record("failed", "unchecked")).toMatchObject({ reason: "preflight: exit 3" });
    expect(record("failed", "unchecked").attempt).toBeUndefined();
    expect(readFileSync(join(root, "preflights.txt"), "utf8").trim()).toBe("unchecked");
    expect(output).toMatch(/unchecked preflight never passed; running it before launch/);
  });

  test("a job queued again with add --replace does not inherit the runner's earlier preflight pass", async () => {
    writeFileSync(join(root, "ok"), "");
    const preflight = { command: ["/bin/sh", "-c", 'echo "$GPU_JOB_ID" >> preflights.txt; test -f ok'] };
    const fails = { preflight, command: ["/bin/sh", "-c", 'echo "$GPU_JOB_ID" >> order.txt; exit 3'] };
    cli("add", "--no-preflight", manifest("again", fails));
    runner(); // one runner throughout, so its in-memory passes persist
    const failedWith = (pattern) => existsSync(join(jobsDir(), "failed", "again.json")) && pattern.test(record("failed", "again").reason ?? "");
    await waitFor(() => failedWith(/^exit 3$/)); // its preflight passed in this runner, then the job failed
    rmSync(join(root, "ok"));
    cli("add", "--replace", "--no-preflight", manifest("again", fails));
    await waitFor(() => failedWith(/^preflight: exit 1$/));
    expect(order()).toEqual(["again"]); // only the first record launched
    expect(readFileSync(join(root, "preflights.txt"), "utf8").trim().split("\n")).toEqual(["again", "again"]);
  });

  test("add refuses a preflight timeout above 24 h, even with --force, and lint reports one already queued", () => {
    expect(addJob("a-day", { preflight: { command: ["true"], timeoutMinutes: 1440 } })).toMatch(/queued a-day .*preflight passed/);
    for (const minutes of [1440.5, 35_792]) {
      for (const flags of [[], ["--force"]]) {
        expect(cliError("add", ...flags, manifest("too-long", { preflight: { command: ["true"], timeoutMinutes: minutes } })))
          .toMatch(/preflight must be .*timeoutMinutes\?: > 0 and <= 1440/);
      }
    }
    expect(existsSync(join(jobsDir(), "queued", "too-long.json"))).toBe(false);
    rewrite("queued", "a-day", { preflight: { command: ["true"], timeoutMinutes: 35_792 } }); // as queued before the bound
    const linted = spawnSync("node", [SCRIPT, "lint", "a-day"], { env, encoding: "utf8" });
    expect(linted.status).toBe(1);
    expect(linted.stdout).toBe("a-day: preflight timeoutMinutes 35792 is not > 0 and <= 1440\n");
  });

  test("a signal during add's preflight kills its process group and exits as the signal would", async () => {
    for (const [signal, code] of [["SIGHUP", 129], ["SIGTERM", 143], ["SIGINT", 130]]) {
      const pidPath = join(root, `bg-${signal}.pid`);
      const hang = `sleep 30 & echo $! > '${pidPath}'; wait`;
      const child = spawn("node", [SCRIPT, "add", manifest(`sig-${signal}`, { preflight: { command: ["/bin/sh", "-c", hang] } })],
        { env, stdio: "ignore" });
      cleanup.push(child);
      const exited = new Promise((resolve) => child.once("exit", (exitCode, exitSignal) => resolve({ exitCode, exitSignal })));
      await waitFor(() => existsSync(pidPath) && readFileSync(pidPath, "utf8").trim() !== "");
      child.kill(signal);
      expect(await exited).toEqual({ exitCode: code, exitSignal: null });
      await waitFor(() => !alive(Number(readFileSync(pidPath, "utf8"))));
      expect(existsSync(join(jobsDir(), "queued", `sig-${signal}.json`))).toBe(false);
    }
  });

  test("a preflight never inherits API keys, tokens, secrets or AI_GATEWAY_* variables; the job still does", async () => {
    Object.assign(env, { AI_GATEWAY_API_KEY: "shell-key", AI_GATEWAY_MODEL: "m", GITHUB_TOKEN: "t", COOKIE_SECRET: "s", KEPT: "kept" });
    const jobEnv = { AI_GATEWAY_API_KEY: "job-key", OPENAI_API_KEY: "o", LLM_CHAT_PROVIDER: "vercel-ai-gateway" };
    const dump = (file) => ["/bin/sh", "-c", `/usr/bin/env -0 > ${file}`];
    const preflight = { command: dump("preflight-env"), env: { OPTED_IN_TOKEN: "explicit" }, staleHours: 0 };
    const read = (file) => Object.fromEntries(readFileSync(join(root, file), "utf8").split("\0").filter(Boolean)
      .map((entry) => [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)]));
    const credential = /(^|_)(API_KEY|TOKEN|SECRET)$|^AI_GATEWAY_/i;
    const checkPreflight = () => {
      const seen = read("preflight-env");
      expect(Object.keys(seen).filter((name) => credential.test(name))).toEqual(["OPTED_IN_TOKEN"]); // only its own env's
      expect(seen).toMatchObject({ OPTED_IN_TOKEN: "explicit", KEPT: "kept", LLM_CHAT_PROVIDER: "vercel-ai-gateway", GPU_JOB_PREFLIGHT: "1" });
    };
    addJob("keyed", { env: jobEnv, command: dump("job-env"), preflight }); // at add: the caller's shell plus the job env
    checkPreflight();
    rmSync(join(root, "preflight-env"));
    await drain(); // before launch (staleHours 0): the runner's environment plus the job env
    checkPreflight();
    expect(read("job-env")).toMatchObject({ AI_GATEWAY_API_KEY: "job-key", OPENAI_API_KEY: "o", GITHUB_TOKEN: "t", COOKIE_SECRET: "s" });
  });

  test("a preflight whose cwd is gone reports a missing cwd, at add with --force and before launch", async () => {
    const forced = spawnSync("node", [SCRIPT, "add", "--force", manifest("gone", { preflight: { command: ["true"], cwd: join(root, "gone") } })],
      { env, encoding: "utf8" });
    expect(forced.status).toBe(1);
    expect(forced.stderr).toMatch(/gone: preflight cwd missing \(.*gone\); not queued/);
    mkdirSync(join(root, "pre"));
    addJob("moved", { preflight: { command: ["true"], cwd: join(root, "pre"), staleHours: 0 } });
    rmSync(join(root, "pre"), { recursive: true });
    await drain();
    const moved = record("failed", "moved");
    expect(moved.reason).toBe(`preflight: cwd missing (${join(root, "pre")})`);
    expect(order()).toEqual([]);
    expect(readFileSync(join(jobsDir(), "logs", "moved.preflight.log"), "utf8")).toMatch(/preflight cwd .*pre is missing; not run/);
  });

  test("add --replace archives a failed or cancelled job, and refuses a queued, running or done one", async () => {
    addJob("broken", { command: ["/bin/sh", "-c", "exit 3"] });
    addJob("dropped");
    addJob("finished");
    cli("cancel", "dropped");
    await drain();
    expect(cliError("add", manifest("broken"))).toMatch(/id broken already exists in failed\/; add --replace archives it/);
    cli("add", "--replace", manifest("broken"));
    cli("add", "--replace", manifest("dropped"));
    const archived = readdirSync(join(jobsDir(), "failed-archive")).sort();
    expect(archived).toEqual([expect.stringMatching(/^broken\.\d{8}T\d{6}\.\d{3}Z\.json$/), expect.stringMatching(/^dropped\./)]);
    expect(JSON.parse(readFileSync(join(jobsDir(), "failed-archive", archived[0]), "utf8"))).toMatchObject({ exitCode: 3, reason: "exit 3" });
    expect(record("queued", "broken").notes.join("\n")).toMatch(/replaces failed job \(exit 3\), archived as failed-archive\/broken\./);
    expect(record("queued", "dropped").notes.join("\n")).toMatch(/replaces failed job \(cancelled\)/);
    expect(cliError("add", "--replace", manifest("broken"))).toMatch(/already exists in queued\/; --replace replaces only a failed/);
    expect(cliError("add", "--replace", manifest("finished"))).toMatch(/already exists in done\//);
    addJob("long", { priority: 10, command: ["/bin/sh", "-c", "sleep 30"] });
    const run = runner("--drain");
    await waitFor(() => existsSync(startedMarker("long")));
    expect(cliError("add", "--replace", manifest("long"))).toMatch(/already exists in running\//);
    cli("cancel", "long");
    expect((await run.done).code).toBe(0);
    expect(order()).toEqual(["finished", "broken", "dropped"]);
    expect(record("done", "broken").attempt).toBe(1);
    expect(readFileSync(join(jobsDir(), "logs", "broken.log"), "utf8"))
      .toMatch(/broken attempt 1[\s\S]*broken replaces failed job \(exit 3\)[\s\S]*broken attempt 1/);
  });

  test("add lints statically and refuses on a problem unless --force; lint re-checks the queue", () => {
    const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
      { encoding: "utf8" }).trim();
    git(root, "init", "-q");
    git(root, "commit", "-q", "--allow-empty", "-m", "base");
    const sha = git(root, "rev-parse", "HEAD");
    // The temporary root is now this repository's main checkout, which needs .env.local.
    expect(cliError("add", manifest("main-no-env"))).toMatch(/is a worktree of this repository without \.env\.local/);
    writeFileSync(join(root, ".env.local"), "");
    // requiresCommit: the repo must exist and be at the sha.
    expect(cliError("add", manifest("pin-gone", { requiresCommit: { repo: join(root, "gone"), sha: "abcdef0" } })))
      .toMatch(/requiresCommit repo .*gone does not exist/);
    expect(cliError("add", manifest("pin-wrong", { requiresCommit: { repo: root, sha: "abcdef0" } })))
      .toMatch(/requiresCommit: .* is at [0-9a-f]{12}, expected abcdef0\. Not queued \(--force queues anyway\)/);
    addJob("pin-right", { requiresCommit: { repo: root, sha: sha.slice(0, 7) } });
    // cwd, and the preflight's cwd, must exist.
    expect(cliError("add", manifest("no-cwd", { cwd: join(root, "later") }))).toMatch(/cwd .*later does not exist/);
    expect(cliError("add", manifest("no-pre-cwd", { preflight: { command: ["true"], cwd: join(root, "gone") } })))
      .toMatch(/cwd .*gone does not exist/);
    // A worktree of this repository needs .env.local at its top level; another repository does not.
    git(root, "worktree", "add", "-q", "--detach", join(root, "wt"));
    mkdirSync(join(root, "wt", "pkg"));
    expect(cliError("add", manifest("wt-no-env", { cwd: join(root, "wt", "pkg") }))).toMatch(/wt is a worktree of this repository without \.env\.local/);
    writeFileSync(join(root, "wt", ".env.local"), "");
    addJob("wt-env", { cwd: join(root, "wt", "pkg") });
    mkdirSync(join(root, "other"));
    git(join(root, "other"), "init", "-q");
    addJob("other-repo", { cwd: join(root, "other") });
    // The command's executable must resolve on the runner's PATH, or the manifest's own PATH.
    mkdirSync(join(root, "bin"));
    writeFileSync(join(root, "bin", "gpu-jobs-test-tool"), "#!/bin/sh\n", { mode: 0o755 });
    expect(cliError("add", manifest("no-exe", { command: ["gpu-jobs-test-tool"] }))).toMatch(/command executable gpu-jobs-test-tool is not on this shell's PATH \(no runner has recorded one\)/);
    writeFileSync(join(jobsDir(), "runner.path"), `${join(root, "bin")}:/usr/bin:/bin\n`); // as `run` records it
    addJob("runner-path", { command: ["gpu-jobs-test-tool"] });
    expect(cliError("add", manifest("own-path", { command: ["gpu-jobs-test-tool"], env: { PATH: "/usr/bin:/bin" } }))).toMatch(/not on the manifest's env PATH \(\/usr\/bin:\/bin\)/);
    writeFileSync(join(root, "check.sh"), "#!/bin/sh\n", { mode: 0o644 });
    expect(cliError("add", manifest("pre-exe", { preflight: { command: ["./check.sh"] } }))).toMatch(/preflight executable \.\/check\.sh is not on the runner's PATH .*not executable/);
    // --force queues despite lint, records why, and `lint` reports it again without running anything.
    expect(cliError("add", manifest("forced", { cwd: join(root, "later") }))).toMatch(/Not queued/);
    cli("add", "--force", manifest("forced", { cwd: join(root, "later") }));
    expect(record("queued", "forced").notes.join("\n")).toMatch(/added with --force despite: cwd .*later does not exist/);
    const linted = spawnSync("node", [SCRIPT, "lint"], { env, encoding: "utf8" });
    expect(linted.status).toBe(1);
    expect(linted.stdout).toMatch(/^forced: cwd .*later does not exist$/m);
    expect(linted.stdout).toMatch(/^pin-right: ok$/m);
    expect(cli("lint", "pin-right", "wt-env")).toBe("pin-right: ok\nwt-env: ok\n");
  });

  // Stall windows here are 0.6-1.8 s against 25 ms polls. ps counts CPU in 10 ms ticks,
  // so at these polls one tick of a job's start-up is progress, and a loaded machine
  // delays a stall. So a job that must stall stays idle until the test has seen the
  // verdict, and a job that must not stall shows progress throughout.
  test("a job with no log output, job CPU or model-server CPU for its stall window is reported, not stopped", { timeout: 60_000 }, async () => {
    addJob("quiet", { stall: { minutes: 0.01 }, command: ["/bin/sh", "-c", "sleep 60"] });
    const run = runner("--drain");
    const stalls = () => (run.output().match(/quiet stalled: /g) ?? []).length;
    await waitFor(() => stalls() === 1, 20_000);
    appendFileSync(join(jobsDir(), "logs", "quiet.log"), "awake\n"); // as if the job printed a line
    await waitFor(() => stalls() === 2, 20_000);
    expect(run.output()).toMatch(new RegExp("quiet stalled: no log output, job CPU or model-server CPU for [\\d.]+ min; "
      + "still running \\(stall action warn\\)[\\s\\S]*quiet is making progress again; stall warning cleared[\\s\\S]*quiet stalled: "));
    const quiet = record("running", "quiet");
    expect(Date.parse(quiet.stalledSince)).toBeGreaterThan(Date.parse(quiet.claimedAt));
    expect(quiet.notes.map((note) => note.replace(/^\S+ /, "").replace(/for [\d.]+ min/, "for N min"))).toEqual([
      "stalled: no log output, job CPU or model-server CPU for N min",
      "stall warning cleared: progress resumed",
      "stalled: no log output, job CPU or model-server CPU for N min",
    ]);
    expect(cli("status")).toMatch(/^running  quiet  started \d+m ago, log quiet \d+m; stalled: no progress since \S+Z \(stall action warn\)$/m);
    expect(cli("list")).toMatch(/^running\s+0\s+quiet\s+\?\s+\d+m ago\s+stalled \d+m$/m);
    cli("cancel", "quiet");
    expect((await run.done).code).toBe(0);
    expect(record("failed", "quiet").reason).toBe("cancelled");
  });

  test("stall action kill cancels a stalled job: it fails with the stall as its reason, is never requeued, and SIGKILL follows", { timeout: 60_000 }, async () => {
    const pidFile = join(root, "hung.pid");
    const hang = `trap '' TERM; sleep 30 & echo $! > '${pidFile}'; wait`; // ignores SIGTERM
    addJob("hung", { priority: 2, idempotent: true, stall: { minutes: 0.01, action: "kill" }, command: ["/bin/sh", "-c", hang] });
    addJob("next", { priority: 1 });
    const { output } = await drain();
    expect(output).toMatch(/hung stalled: no log output, job CPU or model-server CPU for [\d.]+ min; cancelling it \(stall action kill\)/);
    expect(output).toMatch(/hung process group \d+ outlived SIGTERM; killed/);
    const hung = record("failed", "hung");
    expect(hung.reason).toMatch(/^stalled: no log output, job CPU or model-server CPU for [\d.]+ min \(stall action kill\)$/);
    expect(hung.attempt).toBe(1);
    expect(hung.restarts).toBeUndefined(); // idempotent, but a cancelled job is never requeued
    await waitFor(() => !alive(Number(readFileSync(pidFile, "utf8"))));
    expect(order()).toEqual(["next"]);
  });

  test("log output, job CPU and model-server CPU each count as progress; the same idle job without them is stalled", { timeout: 60_000 }, async () => {
    env.GPU_JOBS_STALL_MINUTES = "0.03"; // 1.8 s, as the default window for every job here
    const prints = "i=0; while [ $i -lt 40 ]; do echo tick; sleep 0.1; i=$((i + 1)); done";
    addJob("prints", { priority: 2, nice: 0, command: ["/bin/sh", "-c", prints] });
    addJob("computes", { priority: 1, nice: 0, command: ["/bin/sh", "-c", "yes > /dev/null & sleep 4; kill $!"] });
    let { output } = await drain();
    const model = spawn("yes", [`fake-model-${basename(root)}`], { stdio: "ignore" }); // a busy model server
    cleanup.push(model);
    addJob("waits-on-model", { command: ["/bin/sh", "-c", "sleep 6"] });
    output += (await drain()).output;
    model.kill("SIGKILL");
    expect(output).not.toMatch(/stalled/);
    for (const id of ["prints", "computes", "waits-on-model"]) expect(record("done", id).notes).toEqual([]);
    addJob("idle", { command: ["/bin/sh", "-c", "sleep 60"] }); // the control: the same job with nothing busy
    const run = runner("--drain");
    await waitFor(() => /idle stalled: .*still running \(stall action warn\)/.test(run.output()), 20_000);
    cli("cancel", "idle");
    await run.done;
    expect(record("failed", "idle").notes.join("\n")).toMatch(/stalled: no log output/);
  });

  test("a running job adopted from an earlier runner is watched for a stall too", { timeout: 60_000 }, async () => {
    addJob("adopted", { stall: { minutes: 0.01, action: "kill" }, command: ["/bin/sh", "-c", "sleep 60"] });
    const first = runner();
    await waitFor(() => existsSync(startedMarker("adopted")) && existsSync(join(jobsDir(), "running", "adopted.json"))
      && record("running", "adopted").pid, 20_000);
    first.kill("SIGKILL");
    await first.done;
    const { output } = await drain();
    expect(output).toMatch(/waiting for running job adopted[\s\S]*adopted stalled: .*cancelling it \(stall action kill\)/);
    expect(record("failed", "adopted").reason).toMatch(/^stalled: .*\(stall action kill\)$/);
  });

  test("add checks a manifest's stall, and run refuses a GPU_JOBS_STALL_MINUTES that is not > 0", async () => {
    for (const stall of [{ minutes: 0 }, { minutes: -1 }, { minutes: "5" }, { action: "stop" }, { minute: 5 }, "kill", [], null]) {
      expect(cliError("add", manifest("bad-stall", { stall }))).toMatch(/stall must be \{minutes\?: > 0, action\?: "warn" or "kill"\}/);
    }
    addJob("good-stall", { stall: { minutes: 90, action: "kill" } });
    expect(record("queued", "good-stall").stall).toEqual({ minutes: 90, action: "kill" });
    for (const minutes of ["0", "-5", "soon"]) {
      env.GPU_JOBS_STALL_MINUTES = minutes;
      const { code, output } = await drain();
      expect(code).toBe(1);
      expect(output).toMatch(/GPU_JOBS_STALL_MINUTES must be a number of minutes > 0/);
    }
    expect(record("queued", "good-stall").id).toBe("good-stall");
  });
});

describe("gpu-jobs stall tracker", () => {
  const poller = (limitMs) => {
    const observe = stallTracker({ limitMs, maxGapMs: 180_000 });
    let at = 0;
    // A fake clock: each poll comes `after` ms after the previous one.
    return (logBytes, cpu, after = 30_000) => observe({ at: (at += after), logBytes, cpu: new Map(cpu) });
  };

  test("quiet time grows only while neither the log nor any watched CPU moves, and a stall is reported once", () => {
    const poll = poller(60_000);
    expect(poll(100, [[1, 5]])).toEqual({ quietMs: 0, change: null }); // the first poll starts the clock
    expect(poll(100, [[1, 5]])).toEqual({ quietMs: 30_000, change: null });
    expect(poll(100, [[1, 5.2]])).toEqual({ quietMs: 60_000, change: "stalled" }); // 0.2 s is under 1% of 30 s
    expect(poll(100, [[1, 5.2]])).toEqual({ quietMs: 90_000, change: null }); // reported once
    expect(poll(101, [[1, 5.2]])).toEqual({ quietMs: 0, change: "resumed" }); // the log grew
    expect(poll(101, [[1, 5.2]])).toEqual({ quietMs: 30_000, change: null });
    expect(poll(101, [[1, 5.6]])).toEqual({ quietMs: 0, change: null }); // 0.4 s is over 1% of 30 s
  });

  test("a new process's CPU counts; a process that exits does not count against the rest", () => {
    const poll = poller(60_000);
    poll(0, [[1, 5]]);
    expect(poll(0, [[1, 5], [2, 0.5]]).quietMs).toBe(0); // e.g. the model server starting a runner
    expect(poll(0, [[2, 0.5]]).quietMs).toBe(30_000);
    expect(poll(0, [[2, 0.5], [3, 0.1]]).quietMs).toBe(60_000);
  });

  test("a gap between polls longer than maxGapMs (the machine slept) is neither quiet time nor progress", () => {
    const poll = poller(60_000);
    poll(0, []);
    expect(poll(0, [], 30_000)).toEqual({ quietMs: 30_000, change: null });
    expect(poll(0, [], 8 * 3_600_000)).toEqual({ quietMs: 30_000, change: null });
    expect(poll(0, [], 30_000)).toEqual({ quietMs: 60_000, change: "stalled" });
    expect(poll(0, [], 8 * 3_600_000)).toEqual({ quietMs: 60_000, change: null }); // not "resumed"
    expect(poll(1, [], 8 * 3_600_000)).toEqual({ quietMs: 0, change: "resumed" }); // its log grew meanwhile
  });

  test("cpuSeconds reads ps's cumulative CPU time", () => {
    expect(cpuSeconds("0:02.45")).toBeCloseTo(2.45);
    expect(cpuSeconds("6785:33.38")).toBeCloseTo(407_133.38); // macOS: minutes past 59
    expect(cpuSeconds("1:02:03.50")).toBeCloseTo(3723.5);
    expect(cpuSeconds("2-01:00:00")).toBe(176_400);
  });
});
