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
 *  - DEGRADE BUDGET: the pipeline degrades loudly but keeps going (empty-pass
 *    extraction, resolver-draft identity fallback, accept-all component and
 *    grounding fallbacks, relationship demotions, summary-quality warns). Each
 *    type gets a per-session soft budget parsed mechanically from the child
 *    log. Defaults are the measured 50/50-baseline PER-CHAPTER rates scaled by
 *    SUPERVISE_TARGET, so retargeting a session never invalidates the
 *    constants; a SUPERVISE_DEGRADE_BUDGET_* env override stays an ABSOLUTE
 *    per-session count. Exceeding one logs
 *    supervisor_degrade_budget_exceeded + notifies, then SOFT-halts: the
 *    child is stopped only after the published cursor next advances AND the
 *    reader cursor (reader_through_chapter) catches up to it — the complete
 *    loop runs reader editorial/snapshots AFTER the publish cursor advance,
 *    so cutting at cursor-advance alone truncates the chapter's snapshot
 *    batch (resume-safe, but dirty). A stop at that boundary is exactly the
 *    crash-resume path the run already survives, and the child is not
 *    relaunched.
 *
 * One supervised session appends to ONE log file so the maintenance stream and
 * pace/ETA telemetry stay continuous across relaunches. The child PID is
 * written to .data/ingest.pid so existing liveness checks keep working.
 * Overridable commands (SUPERVISE_CMD / SUPERVISE_CURSOR_CMD /
 * SUPERVISE_READER_CURSOR_CMD) and SUPERVISE_POLL_MS exist for tests.
 */
import { spawn, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  mkdirSync,
  openSync,
  readSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { StringDecoder } from "node:string_decoder";
import { writeIngestRun } from "./ingest-run.mjs";
import { keepAwakeWhile } from "./keep-awake.mjs";

const repoRoot = resolve(new URL("..", import.meta.url).pathname);
const target = Number(process.env.SUPERVISE_TARGET ?? "50");
const stallMinutes = Number(process.env.SUPERVISE_STALL_MINUTES ?? "20");
const maxStuckAttempts = Number(
  process.env.SUPERVISE_MAX_STUCK_ATTEMPTS ?? "3",
);
const backoffSeconds = [60, 300, 900];
const pollMs = Number(process.env.SUPERVISE_POLL_MS ?? "30000");
// Soft per-session degrade budgets. Defaults are the 50/50 supervised
// baseline's measured PER-CHAPTER rates (plus headroom) scaled by the session
// target, so changing SUPERVISE_TARGET never invalidates the constants. The
// previous absolute defaults were below the baseline's own totals
// (relationship 100 vs the baseline's 480/50ch; summary 40 vs 92/50ch), so a
// healthy to-50 session mathematically halted near ch10. A healthy run stays
// well under these rates; a run whose degrade rate says the model runtime or
// corpus has gone wrong trips one. Measured rates: relationship 9.6/ch
// demotions (baseline) at 10.4/ch observed → 12; summary warns 1.8-2.3/ch →
// 3; identity 0.18-0.4/ch → 0.5; componentKind 0.3/ch observed → 0.6;
// extract/grounding ~0 observed → 0.1; component 0.16 (the old 8/50
// reading).
const degradeRatesPerChapter = {
  extract: 0.1,
  identity: 0.5,
  component: 0.16,
  // Component-kind review keep-fallbacks are cheap per component, but a
  // sustained rate means the packet seam or model runtime broke.
  componentKind: 0.6,
  grounding: 0.1,
  relationship: 12,
  summary: 3,
};
// An env override keeps the original ABSOLUTE per-session semantics (a count,
// not a rate); only the built-in defaults scale with the target.
const degradeBudget = (envName, ratePerChapter) => {
  const raw = process.env[envName];
  if (raw !== undefined && raw !== "") return Number(raw);
  return Math.max(1, Math.ceil(ratePerChapter * target));
};
const degradeBudgets = {
  extract: degradeBudget(
    "SUPERVISE_DEGRADE_BUDGET_EXTRACT",
    degradeRatesPerChapter.extract,
  ),
  identity: degradeBudget(
    "SUPERVISE_DEGRADE_BUDGET_IDENTITY",
    degradeRatesPerChapter.identity,
  ),
  component: degradeBudget(
    "SUPERVISE_DEGRADE_BUDGET_COMPONENT",
    degradeRatesPerChapter.component,
  ),
  componentKind: degradeBudget(
    "SUPERVISE_DEGRADE_BUDGET_COMPONENT_KIND",
    degradeRatesPerChapter.componentKind,
  ),
  grounding: degradeBudget(
    "SUPERVISE_DEGRADE_BUDGET_GROUNDING",
    degradeRatesPerChapter.grounding,
  ),
  relationship: degradeBudget(
    "SUPERVISE_DEGRADE_BUDGET_RELATIONSHIP",
    degradeRatesPerChapter.relationship,
  ),
  summary: degradeBudget(
    "SUPERVISE_DEGRADE_BUDGET_SUMMARY",
    degradeRatesPerChapter.summary,
  ),
};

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

function readCursorValue(command) {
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

function readCursor() {
  return readCursorValue(
    process.env.SUPERVISE_CURSOR_CMD ??
      `PGPASSWORD=postgres psql -h 127.0.0.1 -p 55322 -U postgres -d postgres -tAc "select coalesce(max(published_through_chapter),0) from source.books;"`,
  );
}

// The complete loop runs reader editorial/snapshots AFTER the publish cursor
// advances, so a chapter's reader work is only known committed once
// reader_through_chapter reaches the published cursor. The soft-halt boundary
// waits on this to avoid truncating the snapshot batch mid-flight.
function readReaderCursor() {
  return readCursorValue(
    process.env.SUPERVISE_READER_CURSOR_CMD ??
      `PGPASSWORD=postgres psql -h 127.0.0.1 -p 55322 -U postgres -d postgres -tAc "select coalesce(max(reader_through_chapter),0) from source.books;"`,
  );
}

mkdirSync(dirname(logPath), { recursive: true });
appendFileSync(logPath, "");
const logFd = openSync(logPath, "a");

// Model-call memo: a relaunch after a stuck attempt must sample the model
// again, not replay the stuck chapter's recorded answers into the same hang
// or failure. A new runtime salt changes every memo key. Later relaunches in
// this session keep it, so they still resume what the salted process recorded.
let memoSalt = process.env.MODEL_CALL_MEMO_RUNTIME_SALT;

function launchChild() {
  const command =
    process.env.SUPERVISE_CMD ??
    `cd ${JSON.stringify(resolve(repoRoot, "packages/ingest"))} && exec node --import tsx src/cli.ts complete -- --to ${target}`;
  const child = spawn("bash", ["-c", command], {
    detached: true,
    stdio: ["ignore", logFd, logFd],
    env: memoSalt === undefined
      ? process.env
      : { ...process.env, MODEL_CALL_MEMO_RUNTIME_SALT: memoSalt },
  });
  writeFileSync(pidPath, `${child.pid}\n`);
  // Custom test/supervisor PID files must not replace the default run binding.
  if (pidPath === resolve(repoRoot, ".data/ingest.pid")) {
    void writeIngestRun({ root: repoRoot, pid: child.pid, logPath, targetChapter: target })
      .catch(() => process.stderr.write("INGEST_RUN_METADATA_UNAVAILABLE\n"));
  }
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

// Mechanical mapping from a child log event to a degrade counter increment.
// The supervisor counts what the pipeline already reported about itself; it
// never judges content.
function degradeIncrement(event) {
  switch (event.stage) {
    case "extract_phase_degraded":
      return { type: "extract", amount: 1 };
    case "chapter_identity_review_degraded":
      return { type: "identity", amount: 1 };
    case "component_review_degraded":
      return { type: "component", amount: 1 };
    case "component_kind_review_degraded":
      return { type: "componentKind", amount: 1 };
    case "claim_grounding_degraded":
      return { type: "grounding", amount: 1 };
    case "relationship_demoted_to_observation":
      // One line reports a whole chapter's demotions via count.
      return {
        type: "relationship",
        amount: Number.isSafeInteger(event.count) ? event.count : 1,
      };
    case "summary_quality":
      return event.state === "warn"
        ? { type: "summary", amount: 1 }
        : null;
    default:
      return null;
  }
}

/**
 * Session-scoped degrade counters over the shared log. Counting starts at the
 * session's starting byte offset (an older log on disk is a previous session's
 * record, not this session's budget) and persists across relaunches because
 * the offset and counts live for the whole session. Partial trailing lines
 * and non-JSON lines are skipped and re-read once complete.
 */
function createDegradeTracker() {
  const counts = Object.fromEntries(
    Object.keys(degradeBudgets).map((type) => [type, 0]),
  );
  let offset = 0;
  try {
    offset = statSync(logPath).size;
  } catch {
    // Fresh log; count from the beginning.
  }
  let readFd = null;
  try {
    readFd = openSync(logPath, "r");
  } catch {
    // Unreadable log: budgets simply never trip; supervision is unaffected.
  }
  const decoder = new StringDecoder("utf8");
  let pending = "";
  const breached = new Set();
  return {
    counts,
    // Reads newly appended log bytes, updates the counters, and returns the
    // budget types that newly crossed their soft threshold on this drain.
    drain() {
      if (readFd === null) return [];
      const chunk = Buffer.alloc(65_536);
      for (;;) {
        let bytes = 0;
        try {
          bytes = readSync(readFd, chunk, 0, chunk.length, offset);
        } catch {
          break;
        }
        if (bytes <= 0) break;
        offset += bytes;
        pending += decoder.write(chunk.subarray(0, bytes));
      }
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      const breaches = [];
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("{")) continue;
        let event;
        try {
          event = JSON.parse(trimmed);
        } catch {
          continue;
        }
        const increment = degradeIncrement(event);
        if (!increment) continue;
        counts[increment.type] += increment.amount;
        if (
          counts[increment.type] > degradeBudgets[increment.type] &&
          !breached.has(increment.type)
        ) {
          breached.add(increment.type);
          breaches.push({
            type: increment.type,
            count: counts[increment.type],
            budget: degradeBudgets[increment.type],
          });
        }
      }
      return breaches;
    },
  };
}

async function superviseOnce(stuckAttempts, tracker, haltState) {
  const startCursor = readCursor();
  log("launch", { startCursor, stuckAttempts, target });
  const child = launchChild();
  let stalled = false;

  const killChildGroup = async () => {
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
  };

  const recordBreaches = () => {
    for (const breach of tracker.drain()) {
      log("degrade_budget_exceeded", breach);
      notify(
        "LOTM ingest degrade budget",
        `${breach.type} degrades ${breach.count}/${breach.budget}; halting after the current chapter.`,
      );
      haltState.requested = true;
    }
  };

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
          await killChildGroup();
          return;
        }
      }
      // Degrade budgets: count the child's own degrade lines; a breach
      // requests a soft halt at the next published-chapter boundary.
      recordBreaches();
      if (haltState.requested) {
        const cursor = readCursor();
        if (cursor !== null) {
          if (haltState.cursorAtBreach === null) {
            // First reliable cursor reading since the breach anchors the
            // boundary wait.
            haltState.cursorAtBreach = cursor;
          } else if (cursor > haltState.cursorAtBreach) {
            // The in-flight chapter published, but reader editorial/snapshots
            // run AFTER the cursor advance — cutting now truncates the
            // chapter's snapshot batch (the ch10 halt left published=10,
            // reader_through=9: resume-safe, but dirty). Wait until the
            // reader cursor catches up to the published boundary. An
            // unreadable reader cursor must not turn a soft halt into a
            // never-halt: fall back to the plain published-boundary cut.
            const readerCursor = readReaderCursor();
            // A permanently lagging reader (private_ready_reader_blocked: the
            // complete loop records the block and KEEPS publishing) must not
            // turn the wait into a never-halt either: once the published
            // cursor advances a SECOND time past the breach while the reader
            // still lags, the truncation the wait exists to avoid has already
            // happened — cut at the plain published boundary.
            const readerProvablyBlocked =
              cursor > haltState.cursorAtBreach + 1;
            if (
              readerCursor !== null &&
              readerCursor < cursor &&
              !readerProvablyBlocked
            ) {
              if (!haltState.readerWaitLogged) {
                haltState.readerWaitLogged = true;
                log("budget_halt_waiting_reader", { cursor, readerCursor });
              }
            } else {
              // Stopping here is the same resume-safe cut as a crash
              // relaunch, minus the relaunch.
              log("budget_halt_boundary", {
                cursor,
                readerCursor,
                counts: tracker.counts,
              });
              await killChildGroup();
              return;
            }
          }
        }
      }
    }
  })();

  const { code, signal } = await exited;
  watching = false;
  await watchdog;
  // Final drain: a breach in the child's last log lines must be visible
  // before main decides whether to relaunch.
  recordBreaches();
  const endCursor = readCursor();
  log("exit", { code, signal, stalled, startCursor, endCursor });
  return { startCursor, endCursor, stalled };
}

async function main() {
  log("session_start", {
    target,
    stallMinutes,
    maxStuckAttempts,
    degradeBudgets,
    keepAwake: keepAwakeWhile(process.pid),
  });
  let stuckAttempts = 0;
  const tracker = createDegradeTracker();
  const haltState = {
    requested: false,
    cursorAtBreach: null,
    readerWaitLogged: false,
  };
  for (;;) {
    const { startCursor, endCursor, stalled } =
      await superviseOnce(stuckAttempts, tracker, haltState);
    if (endCursor !== null && endCursor >= target) {
      log("complete", { endCursor, target });
      notify(
        "LOTM ingest complete",
        `Published through chapter ${endCursor}.`,
      );
      return;
    }
    if (haltState.requested) {
      // Soft halt: the breach was logged and the child stopped at (or exited
      // before) the chapter boundary — never relaunch past a blown budget.
      log("halt_degrade_budget", { endCursor, counts: tracker.counts });
      notify(
        "LOTM ingest halted",
        `Degrade budget exceeded; supervisor stopped after chapter ${endCursor === null ? "?" : endCursor}. Investigate before restarting.`,
      );
      process.exitCode = 1;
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
    const base = process.env.MODEL_CALL_MEMO_RUNTIME_SALT;
    memoSalt = `${base ? `${base}/` : ""}supervise-stuck-${randomUUID()}`;
    log("relaunch_after_stuck", {
      stuckAttempts,
      backoffSeconds: backoff,
      modelCallMemoSalt: memoSalt,
    });
    await sleep(backoff * 1_000);
  }
}

await main();
