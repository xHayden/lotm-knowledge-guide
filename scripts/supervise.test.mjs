// Tests for scripts/supervise.mjs. Each test uses its own temporary directory
// for the log and PID file, a fake child command, fake cursor commands and a
// no-op osascript, so no notification, database, ingest run or real PID file
// is touched.
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, test } from "vitest";

const SCRIPT = fileURLToPath(new URL("./supervise.mjs", import.meta.url));
const cleanup = [];

afterEach(() => {
  for (const item of cleanup.splice(0)) item();
});

function scratch() {
  const root = mkdtempSync(join(tmpdir(), "supervise-test-"));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  mkdirSync(bin);
  // macOS notifications go through osascript; this one records and does nothing.
  writeFileSync(join(bin, "osascript"), `#!/bin/sh\necho "$@" >> '${join(root, "notifications")}'\n`);
  chmodSync(join(bin, "osascript"), 0o755);
  return { root, bin };
}

function supervise(root, bin, overrides) {
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    INGEST_CAFFEINATE: "0",
    SUPERVISE_LOG: join(root, "supervised.log"),
    SUPERVISE_PID: join(root, "child.pid"),
    SUPERVISE_TARGET: "50",
    SUPERVISE_POLL_MS: "25",
    SUPERVISE_CURSOR_CMD: "echo 3",
    SUPERVISE_READER_CURSOR_CMD: "echo 3",
    ...overrides,
  };
  for (const [name, value] of Object.entries(env)) if (value === undefined) delete env[name];
  const child = spawn("node", [SCRIPT], { env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  cleanup.push(() => child.kill("SIGKILL"));
  return { child, output: () => output };
}

async function waitFor(check, ms = 15_000) {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${check}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const events = (output, stage) => output.split("\n").filter((line) => line.startsWith("{"))
  .map((line) => JSON.parse(line)).filter((event) => event.stage === stage);

describe.skipIf(process.platform !== "darwin" && process.platform !== "linux")("supervise", { timeout: 30_000 }, () => {
  // 32d5837: a relaunch after a stuck attempt must sample the model again, not
  // replay the stuck chapter's memoised answers into the same hang. The
  // supervisor now derives a fresh MODEL_CALL_MEMO_RUNTIME_SALT from the
  // session's own salt, logs it and launches the next child with it. (The
  // relaunch waits a fixed 60 s backoff: this test stops at the decision, and
  // the next one shortens the wait in the supervisor process only.)
  test("a stuck attempt chooses a new memo runtime salt for the relaunch, derived from the session's salt", async () => {
    const { root, bin } = scratch();
    const seen = join(root, "salt-seen-by-child");
    const run = supervise(root, bin, {
      MODEL_CALL_MEMO_RUNTIME_SALT: "invented-base",
      // The child records the salt it was launched with and fails without
      // advancing the cursor: a stuck attempt.
      SUPERVISE_CMD: `printf '%s' "$MODEL_CALL_MEMO_RUNTIME_SALT" > '${seen}'; exit 1`,
    });
    await waitFor(() => events(run.output(), "supervisor_relaunch_after_stuck").length > 0);
    run.child.kill("SIGKILL");

    expect(readFileSync(seen, "utf8")).toBe("invented-base");
    const [relaunch] = events(run.output(), "supervisor_relaunch_after_stuck");
    expect(relaunch).toMatchObject({ stuckAttempts: 1, backoffSeconds: 60 });
    expect(relaunch.modelCallMemoSalt).toMatch(/^invented-base\/supervise-stuck-[0-9a-f-]{36}$/u);
    expect(existsSync(join(root, "notifications"))).toBe(false);
  });

  test("the relaunched child runs with the salt the supervisor logged", async () => {
    const { root, bin } = scratch();
    const seen = join(root, "salts-seen-by-children");
    // Test-only preload for the supervisor process: the stuck backoff (60 s
    // and longer) elapses in 10 ms. Shorter waits are unchanged.
    const preload = join(root, "fast-backoff.mjs");
    writeFileSync(preload, [
      "const original = globalThis.setTimeout;",
      "globalThis.setTimeout = (callback, ms, ...args) => original(callback, ms >= 60_000 ? 10 : ms, ...args);",
      "",
    ].join("\n"));
    const run = supervise(root, bin, {
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(preload).href}`.trim(),
      MODEL_CALL_MEMO_RUNTIME_SALT: "invented-base",
      SUPERVISE_CMD: `printf '%s\\n' "$MODEL_CALL_MEMO_RUNTIME_SALT" >> '${seen}'; exit 1`,
    });
    const launches = () => (existsSync(seen) ? readFileSync(seen, "utf8").split("\n").filter(Boolean) : []);
    await waitFor(() => launches().length >= 2);
    run.child.kill("SIGKILL");

    const [relaunch] = events(run.output(), "supervisor_relaunch_after_stuck");
    expect(relaunch.modelCallMemoSalt).toMatch(/^invented-base\/supervise-stuck-[0-9a-f-]{36}$/u);
    expect(launches().slice(0, 2)).toEqual(["invented-base", relaunch.modelCallMemoSalt]);
  });

  test("without a session salt the relaunch salt is a fresh supervise-stuck value", async () => {
    const { root, bin } = scratch();
    const run = supervise(root, bin, { MODEL_CALL_MEMO_RUNTIME_SALT: undefined, SUPERVISE_CMD: "exit 1" });
    await waitFor(() => events(run.output(), "supervisor_relaunch_after_stuck").length > 0);
    run.child.kill("SIGKILL");
    const [relaunch] = events(run.output(), "supervisor_relaunch_after_stuck");
    expect(relaunch.modelCallMemoSalt).toMatch(/^supervise-stuck-[0-9a-f-]{36}$/u);
  });
});
