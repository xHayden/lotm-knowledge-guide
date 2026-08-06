#!/usr/bin/env node
/**
 * Unattended-run supervisor: keeps a `complete` ingestion run alive across the
 * failure modes observed in practice, with zero authority over pipeline
 * decisions (mechanical process management only).
 *
 *  - CRASH / hard chapter failure: the child exits; if the published cursor
 *    ADVANCED since launch, progress was made — relaunch immediately (the run
 *    resumes at cursor+1). If the cursor did NOT move, count a stuck attempt
 *    and relaunch with backoff; after SUPERVISE_MAX_STUCK_ATTEMPTS the same
 *    chapter is a poison chapter — halt and notify rather than spin.
 *  - STALL (alive but hung, e.g. a wedged model runtime): every pipeline model
 *    call carries its own timeout (<=15 min), so log silence longer than
 *    SUPERVISE_STALL_MINUTES means a genuine hang — SIGTERM the child group,
 *    count it as a stuck attempt, relaunch.
 *  - COMPLETION: cursor >= SUPERVISE_TARGET — exit cleanly and notify.
 *
 * One supervised session appends to ONE log file so the maintenance stream and
 * pace/ETA telemetry stay continuous across relaunches. The child PID is
 * written to .data/ingest.pid so existing liveness checks keep working.
 * Overridable commands (SUPERVISE_CMD / SUPERVISE_CURSOR_CMD) exist for tests.
 */
import { spawn, execFileSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  openSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import process from "node:process";

const repoRoot = resolve(new URL("..", import.meta.url).pathname);
const target = Number(process.env.SUPERVISE_TARGET ?? "50");
const stallMinutes = Number(process.env.SUPERVISE_STALL_MINUTES ?? "20");
const maxStuckAttempts = Number(
  process.env.SUPERVISE_MAX_STUCK_ATTEMPTS ?? "3",
);
const backoffSeconds = [60, 300, 900];
const pollMs = 30_000;

const logPath = resolve(
  repoRoot,
  process.env.SUPERVISE_LOG ?? "logs/.supervised-run.log",
);
const pidPath = resolve(
  repoRoot,
  process.env.SUPERVISE_PID ?? ".data/ingest.pid",
);
mkdirSync(dirname(pidPath), { recursive: true });

function log(event, extra = {}) {
  const line = `${JSON.stringify({
    stage: `supervisor_${event}`,
    at: new Date().toISOString(),
    ...extra,
  })}\n`;
  appendFileSync(logPath, line);
  process.stdout.write(line);
}

function notify(title, message) {
  // Local, dependency-free signals only: a macOS notification plus the log
  // line above. Failure to notify never affects supervision.
  try {
    execFileSync("osascript", [
      "-e",
      `display notification ${JSON.stringify(message)} with title ${JSON.stringify(title)}`,
    ]);
  } catch {
    // Headless / non-macOS: the log line is the record.
  }
}

function readCursor() {
  const command =
    process.env.SUPERVISE_CURSOR_CMD ??
    `PGPASSWORD=postgres psql -h 127.0.0.1 -p 55322 -U postgres -d postgres -tAc "select coalesce(max(published_through_chapter),0) from source.books;"`;
  try {
    const out = execFileSync("bash", ["-c", command], {
      encoding: "utf8",
      timeout: 30_000,
    });
    const value = Number.parseInt(out.trim(), 10);
    return Number.isSafeInteger(value) ? value : null;
  } catch {
    return null;
  }
}

mkdirSync(dirname(logPath), { recursive: true });
appendFileSync(logPath, "");
const logFd = openSync(logPath, "a");

function launchChild() {
  const command =
    process.env.SUPERVISE_CMD ??
    `cd ${JSON.stringify(resolve(repoRoot, "packages/ingest"))} && exec node --import tsx src/cli.ts complete -- --to ${target}`;
  const child = spawn("bash", ["-c", command], {
    detached: true,
    stdio: ["ignore", logFd, logFd],
  });
  writeFileSync(pidPath, `${child.pid}\n`);
  return child;
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function logMtimeMs() {
  try {
    return statSync(logPath).mtimeMs;
  } catch {
    return 0;
  }
}

async function superviseOnce(stuckAttempts) {
  const startCursor = readCursor();
  log("launch", { startCursor, stuckAttempts, target });
  const child = launchChild();
  let stalled = false;

  const exited = new Promise((resolveExit) => {
    child.on("exit", (code, signal) =>
      resolveExit({ code, signal }),
    );
  });

  // Stall watchdog: no log growth for stallMinutes -> kill the child group.
  let watching = true;
  const watchdog = (async () => {
    let lastMtime = logMtimeMs();
    let quietMs = 0;
    while (watching) {
      await sleep(pollMs);
      const mtime = logMtimeMs();
      if (mtime > lastMtime) {
        lastMtime = mtime;
        quietMs = 0;
      } else {
        quietMs += pollMs;
        if (quietMs >= stallMinutes * 60_000) {
          stalled = true;
          log("stall_kill", { quietMinutes: quietMs / 60_000 });
          notify(
            "LOTM ingest stalled",
            `No log activity for ${stallMinutes}m; restarting the worker.`,
          );
          try {
            process.kill(-child.pid, "SIGTERM");
          } catch {
            try {
              child.kill("SIGTERM");
            } catch {
              // Already gone.
            }
          }
          await sleep(10_000);
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            // Already gone.
          }
          return;
        }
      }
    }
  })();

  const { code, signal } = await exited;
  watching = false;
  await watchdog;
  const endCursor = readCursor();
  log("exit", { code, signal, stalled, startCursor, endCursor });
  return { startCursor, endCursor, stalled };
}

async function main() {
  log("session_start", { target, stallMinutes, maxStuckAttempts });
  let stuckAttempts = 0;
  for (;;) {
    const { startCursor, endCursor, stalled } =
      await superviseOnce(stuckAttempts);
    if (endCursor !== null && endCursor >= target) {
      log("complete", { endCursor, target });
      notify(
        "LOTM ingest complete",
        `Published through chapter ${endCursor}.`,
      );
      return;
    }
    const advanced =
      startCursor !== null &&
      endCursor !== null &&
      endCursor > startCursor;
    if (advanced && !stalled) {
      // Progress was made before the failure — a fresh launch resumes at the
      // cursor. Reset the stuck counter.
      stuckAttempts = 0;
      log("relaunch_after_progress", { endCursor });
      await sleep(5_000);
      continue;
    }
    stuckAttempts += 1;
    if (stuckAttempts >= maxStuckAttempts) {
      log("halt", { stuckAttempts, endCursor });
      notify(
        "LOTM ingest halted",
        `Chapter ${endCursor === null ? "?" : endCursor + 1} failed ${stuckAttempts} times; supervisor stopped. Investigate before restarting.`,
      );
      process.exitCode = 1;
      return;
    }
    const backoff =
      backoffSeconds[
        Math.min(stuckAttempts - 1, backoffSeconds.length - 1)
      ];
    log("relaunch_after_stuck", { stuckAttempts, backoffSeconds: backoff });
    await sleep(backoff * 1_000);
  }
}

await main();
