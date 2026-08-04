import { execFile } from "node:child_process";
import { open, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import type { APIRoute } from "astro";

const execFileAsync = promisify(execFile);

/**
 * Live tail of the compiler's run log as server-sent events, so the
 * maintenance page can watch model and agent work without touching the
 * worker. This endpoint only reads: the log file, and the PID file for
 * liveness. It never signals, restarts, or writes anything.
 *
 * Events:
 * - `status`  worker liveness plus log file stats (size, mtime, birthtime)
 * - `lines`   batch of raw log lines, oldest first; `backlog: true` on the
 *             batches replayed from before this connection opened
 * - `reset`   the log was truncated (a new run started); discard state
 */

// The active run's log path is published in logs/.current-run (a one-line
// pointer the launcher rewrites on every start/restart). Follow it so a restart
// to a new log file is picked up live instead of stranding the page on a dead
// file. Fall back to the fixed mirror path when no pointer exists.
const currentRunPointer = resolve(process.cwd(), "logs/.current-run");
const fallbackLogPath = resolve(process.cwd(), ".data/logs/ingest.log");
const pidPath = resolve(process.cwd(), ".data/ingest.pid");

async function resolveLogPath(): Promise<string> {
  try {
    const target = (await readFile(currentRunPointer, "utf8")).trim();
    if (target) return resolve(process.cwd(), target);
  } catch {
    // No pointer file yet -> use the fixed mirror path.
  }
  return fallbackLogPath;
}

const pollIntervalMs = 700;
const statusIntervalMs = 2_000;
const backlogBatchSize = 400;

async function readWorkerPid(): Promise<number | null> {
  try {
    const raw = (await readFile(pidPath, "utf8")).trim();
    const pid = Number.parseInt(raw, 10);
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function workerIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

/**
 * The log file's birthtime survives truncation on macOS, so the worker
 * process's own start time is the only trustworthy run-start clock for a
 * worker that predates this page. Resolved once per PID and cached.
 */
const workerStartCache = new Map<number, number | null>();

async function workerStartedAtMs(pid: number): Promise<number | null> {
  if (workerStartCache.has(pid)) return workerStartCache.get(pid) ?? null;
  let startedAt: number | null = null;
  try {
    const { stdout } = await execFileAsync("ps", [
      "-p",
      String(pid),
      "-o",
      "lstart=",
    ]);
    const parsed = Date.parse(stdout.trim());
    startedAt = Number.isFinite(parsed) ? parsed : null;
  } catch {
    startedAt = null;
  }
  workerStartCache.set(pid, startedAt);
  return startedAt;
}

async function logStats(logPath: string) {
  try {
    const stats = await stat(logPath);
    return {
      exists: true,
      size: stats.size,
      mtimeMs: stats.mtimeMs,
      birthtimeMs: stats.birthtimeMs,
    };
  } catch {
    return { exists: false, size: 0, mtimeMs: null, birthtimeMs: null };
  }
}

async function readSlice(
  logPath: string,
  offset: number,
  length: number,
): Promise<string> {
  if (length <= 0) return "";
  const handle = await open(logPath, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, offset);
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

export const GET: APIRoute = async ({ request }) => {
  const encoder = new TextEncoder();
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      // Bytes of the log consumed so far, plus any trailing partial line.
      let offset = 0;
      let remainder = "";
      let lastStatusAt = 0;
      // The log file this connection is currently tailing. Re-resolved each poll
      // so a mid-connection restart to a new file is followed automatically.
      let currentLogPath = await resolveLogPath();

      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(
              `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
            ),
          );
        } catch {
          closed = true;
        }
      };

      const sendStatus = async () => {
        const pid = await readWorkerPid();
        const alive = pid !== null && workerIsAlive(pid);
        send("status", {
          serverTimeMs: Date.now(),
          workerPid: pid,
          workerAlive: alive,
          workerStartedAtMs: alive ? await workerStartedAtMs(pid) : null,
          log: await logStats(currentLogPath),
        });
        lastStatusAt = Date.now();
      };

      const sendLines = (chunk: string, backlog: boolean) => {
        remainder += chunk;
        const parts = remainder.split("\n");
        remainder = parts.pop() ?? "";
        const lines = parts.filter((line) => line.trim().length > 0);
        for (let start = 0; start < lines.length; start += backlogBatchSize) {
          send("lines", {
            backlog,
            atMs: Date.now(),
            lines: lines.slice(start, start + backlogBatchSize),
          });
        }
      };

      const poll = async (initial: boolean) => {
        const resolved = await resolveLogPath();
        if (resolved !== currentLogPath) {
          // The active run rotated to a new log file (a restart). Follow it and
          // replay from the top rather than stranding on the previous file.
          currentLogPath = resolved;
          offset = 0;
          remainder = "";
          send("reset", { reason: "log_rotated" });
        }
        const stats = await logStats(currentLogPath);
        if (!stats.exists) {
          if (offset > 0 || remainder) {
            offset = 0;
            remainder = "";
            send("reset", { reason: "log_missing" });
          }
          return;
        }
        if (stats.size < offset) {
          // Each worker start truncates the log, so a shrink means a new run.
          offset = 0;
          remainder = "";
          send("reset", { reason: "log_truncated" });
        }
        if (stats.size > offset) {
          const chunk = await readSlice(
            currentLogPath,
            offset,
            stats.size - offset,
          );
          offset += Buffer.byteLength(chunk, "utf8");
          sendLines(chunk, initial);
        }
      };

      const loop = async () => {
        if (closed) return;
        try {
          await poll(false);
          if (Date.now() - lastStatusAt >= statusIntervalMs) {
            await sendStatus();
          }
        } catch {
          // A transient stat/read failure only delays the next poll.
        }
        if (!closed) timer = setTimeout(loop, pollIntervalMs);
      };

      request.signal.addEventListener("abort", () => {
        closed = true;
        if (timer) clearTimeout(timer);
        try {
          controller.close();
        } catch {
          // Already closed by the cancel path.
        }
      });

      await sendStatus();
      await poll(true);
      send("ready", { atMs: Date.now() });
      timer = setTimeout(loop, pollIntervalMs);
    },
    cancel() {
      closed = true;
      if (timer) clearTimeout(timer);
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
};
