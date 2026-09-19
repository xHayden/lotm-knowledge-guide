import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { resolve, relative } from "node:path";
import { promisify } from "node:util";
import type { APIRoute } from "astro";
import { readIngestRun } from "../../../../scripts/ingest-run.mjs";
import { createLogTail } from "../../../lib/maintenance/log-tail";
import { readMaintenanceStatus, type MaintenanceStatus } from "../../../lib/maintenance/status";
import { publicTelemetryLine } from "../../../lib/maintenance/telemetry";

const execFileAsync = promisify(execFile);
const root = process.cwd();
const fallbackLogPath = resolve(root, ".data/logs/ingest.log");
const pidPath = resolve(root, ".data/ingest.pid");

async function readWorkerPid(): Promise<number | null> {
  try {
    const raw = (await readFile(pidPath, "utf8")).trim();
    const pid = /^\d+$/.test(raw) ? Number(raw) : NaN;
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  } catch { return null; }
}

function workerIsAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException)?.code === "EPERM"; }
}

async function workerStartedAtMs(pid: number): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync("ps", ["-p", String(pid), "-o", "lstart="], { timeout: 2_000 });
    const parsed = Date.parse(stdout.trim());
    return Number.isFinite(parsed) ? parsed : null;
  } catch { return null; }
}

/** Read-only, content-free observation. Never use the unbound legacy log pointer. */
export const GET: APIRoute = async ({ request }) => {
  const encoder = new TextEncoder();
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let abort = () => {};
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const tail = createLogTail();
      let lastStatusAt = 0;
      let lastDatabaseAt = 0;
      let database: MaintenanceStatus | null = null;
      let backlog = true;
      let startPid: number | null = null;
      let startMs: number | null = null;
      const send = (event: string, data: unknown) => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)); }
        catch { closed = true; }
      };
      abort = () => {
        closed = true;
        if (timer) clearTimeout(timer);
        request.signal.removeEventListener("abort", abort);
        try { controller.close(); } catch { /* Already cancelled. */ }
      };
      request.signal.addEventListener("abort", abort, { once: true });
      if (request.signal.aborted) { abort(); return; }
      // EventSource replays from byte zero on reconnect: reset before replay,
      // even if neither the worker nor its file has changed.
      send("reset", { reason: "connected" });
      const loop = async () => {
        if (closed) return;
        let more = false;
        try {
          const pid = await readWorkerPid();
          const run = await readIngestRun(root, pid);
          const logPath = run?.logPath ?? fallbackLogPath;
          const batch = await tail.read(logPath, `${pid}:${run?.startedAtMs ?? "unknown"}`);
          more = batch.more;
          if (batch.reset) { send("reset", { reason: "run_or_log_changed" }); backlog = true; }
          const lines = batch.lines.flatMap(line => {
            const safe = publicTelemetryLine(line);
            return safe === null ? [] : [safe];
          });
          if (lines.length) send("lines", { backlog, atMs: Date.now(), lines });
          if (Date.now() - lastStatusAt >= 2_000 || batch.reset) {
            const alive = pid !== null && workerIsAlive(pid);
            if (alive && pid !== startPid) { startMs = await workerStartedAtMs(pid); startPid = pid; }
            if (Date.now() - lastDatabaseAt >= 5_000 || batch.reset) {
              database = await readMaintenanceStatus(); lastDatabaseAt = Date.now();
            }
            const stats = await stat(logPath).catch(() => null);
            send("status", {
              serverTimeMs: Date.now(), workerPid: pid, workerAlive: alive,
              workerStartedAtMs: alive ? run?.startedAtMs ?? startMs : null,
              targetChapter: run?.targetChapter ?? null,
              logPath: relative(root, logPath), runBound: run !== null, database,
              log: { exists: stats !== null, size: stats?.size ?? 0,
                mtimeMs: stats?.mtimeMs ?? null, birthtimeMs: stats?.birthtimeMs ?? null },
            });
            lastStatusAt = Date.now();
          }
          if (backlog && !more) { backlog = false; send("ready", { atMs: Date.now() }); }
        } catch {
          // A read failure is visible; it must not stop or modify the worker.
          send("unavailable", { atMs: Date.now() });
        }
        if (!closed) timer = setTimeout(loop, more ? 0 : 700);
      };
      await loop();
    },
    cancel() { abort(); },
  });
  return new Response(body, { headers: {
    "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive", "X-Accel-Buffering": "no",
  } });
};
