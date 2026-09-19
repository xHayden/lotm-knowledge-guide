import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { randomUUID } from "node:crypto";

/** Launchers own this observational PID/log/target binding, never the reader. */
export async function writeIngestRun({ root, pid, logPath, targetChapter, startedAtMs = Date.now() }) {
  const path = resolve(root, ".data/ingest-run.json");
  const temporary = `${path}.${randomUUID()}.tmp`;
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(temporary, JSON.stringify({
    version: 1, pid, logPath: relative(root, logPath), targetChapter, startedAtMs,
  }), { mode: 0o600 });
  await rename(temporary, path);
}

/** A stale manifest must never attach a previous log/target to a new PID. */
export async function readIngestRun(root, pid) {
  try {
    const value = JSON.parse(await readFile(resolve(root, ".data/ingest-run.json"), "utf8"));
    const path = typeof value.logPath === "string" ? resolve(root, value.logPath) : null;
    const rel = path && relative(root, path);
    if (value.version !== 1 || value.pid !== pid || !Number.isSafeInteger(pid) || pid < 1 ||
      !rel || isAbsolute(rel) || rel === ".." || rel.startsWith("../") ||
      !Number.isSafeInteger(value.targetChapter) || value.targetChapter < 1 ||
      !Number.isFinite(value.startedAtMs) || value.startedAtMs <= 0) return null;
    return { pid, logPath: path, targetChapter: value.targetChapter, startedAtMs: value.startedAtMs };
  } catch {
    return null;
  }
}
