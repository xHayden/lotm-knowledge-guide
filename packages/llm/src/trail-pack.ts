/**
 * Seals finished parts of the private decision trail into per-chapter packs.
 *
 * The loose writer (`audit.ts`) is unchanged: records and blobs are written as
 * fsynced files while a chapter runs. After a chapter commits, its records and
 * the blobs they reference are copied into one SQLite pack of 1 MiB zstd-3
 * blocks (see `trail-store.mjs` for the format), the pack is fsynced and renamed
 * into place, registered in the derived catalog, and every object is read back
 * through the catalog and compared by SHA-256 with the loose file. Only then are
 * the loose files removed. A kill at any step leaves the loose files, the pack,
 * or both; never neither. `unpackTrailSession` restores the exact loose layout.
 *
 * A session that may still grow is never packed by another process: the
 * session manifest names its writer (pid and hashed host), and a pack is made
 * only by that writer itself (its committed chapters) or after it has exited.
 * Legacy sessions without a writer identity need a run pid file that matches
 * the session start; otherwise packing refuses.
 */
import { randomUUID } from "node:crypto";
import {
  chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync,
  renameSync, rmdirSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { chmod, open, readFile, rename, unlink, utimes } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { constants as zlib, zstdCompress, zstdDecompressSync } from "node:zlib";
import type { DatabaseSync } from "node:sqlite";
import { auditSessionLocation, auditWriterIdentity } from "./audit";
import {
  openTrailStore, trailCatalogName, trailObjectKey, trailObjectPath, trailPackExtension, trailPackFormat,
  trailPaths, trailRouteKey, trailSha256, trailSqlite,
} from "./trail-store.mjs";

const compress = promisify(zstdCompress);
export const trailPackBlockBytes = 1 << 20;
export const trailPackLevel = 3;
const hexHash = /^[0-9a-f]{64}$/;
const sessionName = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type TrailPackAuthority = { kind: "writer_self" } | { kind: "finished"; writerPidFile?: string };
export type TrailPackStep = "selected" | "pack_written" | "pack_synced" | "pack_renamed" | "catalog_registered"
  | "verified" | "loose_removing" | "loose_removed";
export type TrailUnpackStep = "restored" | "restore_verified" | "pack_retired" | "catalog_unregistered";
export type TrailPackHooks = { step?: (step: TrailPackStep | TrailUnpackStep) => void | Promise<void> };
export type TrailWriterState = {
  state: "self" | "running" | "exited" | "unknown";
  reason: string;
  evidence?: Record<string, unknown>;
};
type LooseObject = { path: string; size: number; mode: number; mtimeMs: number };
type LooseRecord = { id: string; path: string; chapter: number | null; sequence: number; payload: string | null; type: string | null };
export type TrailPackReport = {
  sessionId: string;
  evidence: Record<string, unknown>;
  packs: Array<{ file: string; chapter: number | null; part: number; objects: number; rawBytes: number; storedBytes: number }>;
  alreadyPacked: number;
  removedLoose: number;
  conflicts: string[];
  milliseconds: { select: number; write: number; verify: number; remove: number; total: number };
};

function processRunning(pid: number) {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

function missing(error: unknown) {
  const code = (error as NodeJS.ErrnoException)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

function children(path: string) {
  try { return readdirSync(path); } catch (error) { if (missing(error)) return []; throw error; }
}

async function concurrently<T>(items: T[], width: number, run: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) await run(items[next++]!);
  }));
}

function fsyncPath(path: string) {
  const fd = openSync(path, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function looseStat(directory: string, path: string): LooseObject | null {
  try {
    const stat = statSync(join(directory, path));
    return stat.isFile() ? { path, size: stat.size, mode: stat.mode & 0o777, mtimeMs: Math.round(stat.mtimeMs) } : null;
  } catch (error) { if (missing(error)) return null; throw error; }
}

/**
 * Whether a session can still grow, decided only from mechanical evidence.
 * `unknown` always means "refuse": another host, an unreadable manifest, or a
 * legacy session whose pid file is absent or does not match the session.
 */
export function trailWriterState(directory: string, sessionId: string, options: { writerPidFile?: string; now?: number } = {}): TrailWriterState {
  const store = openTrailStore(directory);
  let manifest: { startedAt?: unknown; writer?: { pid?: unknown; host?: unknown } };
  try {
    const bytes = store.readSessionManifest(sessionId);
    if (!bytes) return { state: "unknown", reason: "session_manifest_unavailable" };
    try { manifest = JSON.parse(bytes.toString("utf8")); } catch { return { state: "unknown", reason: "session_manifest_unparseable" }; }
  } finally { store.close(); }
  const writer = manifest.writer;
  const self = auditWriterIdentity();
  if (writer && typeof writer.pid === "number" && Number.isSafeInteger(writer.pid) && writer.pid > 0 && typeof writer.host === "string") {
    if (writer.host !== self.host) return { state: "unknown", reason: "writer_on_another_host" };
    if (writer.pid === self.pid) return { state: "self", reason: "writer_is_this_process", evidence: { kind: "writer_self", pid: writer.pid } };
    return processRunning(writer.pid)
      ? { state: "running", reason: "writer_process_running" }
      : { state: "exited", reason: "writer_process_exited", evidence: { kind: "recorded_writer_exited", pid: writer.pid } };
  }
  if (!options.writerPidFile) return { state: "unknown", reason: "legacy_session_without_writer_identity" };
  let text: string; let pidFileMtime: number;
  try { text = readFileSync(options.writerPidFile, "utf8"); pidFileMtime = statSync(options.writerPidFile).mtimeMs; }
  catch { return { state: "unknown", reason: "writer_pid_file_unreadable" }; }
  const pid = Number(text.trim());
  if (!Number.isSafeInteger(pid) || pid <= 0) return { state: "unknown", reason: "writer_pid_file_invalid" };
  if (processRunning(pid)) return { state: "running", reason: "writer_pid_file_process_running" };
  // The pid file must belong to this session: one process, one session, created at launch.
  const startedAt = typeof manifest.startedAt === "string" ? Date.parse(manifest.startedAt) : Number.NaN;
  if (!Number.isFinite(startedAt) || startedAt < pidFileMtime - 60_000 || startedAt > pidFileMtime + 600_000) {
    return { state: "unknown", reason: "writer_pid_file_does_not_match_session_start" };
  }
  // A launcher pid can die before an orphaned child writer; a quiet session is required too.
  const prefix = `sessions/${sessionId}`;
  let newest = 0;
  for (const name of children(join(directory, prefix, "records"))) newest = Math.max(newest, looseStat(directory, `${prefix}/records/${name}`)?.mtimeMs ?? 0);
  for (const name of children(join(directory, prefix))) newest = Math.max(newest, looseStat(directory, `${prefix}/${name}`)?.mtimeMs ?? 0);
  if ((options.now ?? Date.now()) - newest < 600_000) return { state: "unknown", reason: "session_modified_within_ten_minutes" };
  return { state: "exited", reason: "legacy_writer_pid_file_exited",
    evidence: { kind: "legacy_writer_pid_file", pid, pidFile: options.writerPidFile, pidFileMtime: new Date(pidFileMtime).toISOString() } };
}

function openCatalogWriter(directory: string) {
  const packs = join(directory, "packs");
  mkdirSync(packs, { recursive: true, mode: 0o700 });
  const path = join(packs, trailCatalogName);
  const created = !existsSync(path);
  const { DatabaseSync } = trailSqlite();
  const db = new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout = 10000");
  // AUTOINCREMENT: a retired pack's id is never reused, so a reader's cached handle cannot alias a new pack.
  db.exec(`CREATE TABLE IF NOT EXISTS packs(id INTEGER PRIMARY KEY AUTOINCREMENT, file TEXT NOT NULL UNIQUE, session TEXT NOT NULL,
      chapter INTEGER, part INTEGER NOT NULL, objects INTEGER NOT NULL, raw_bytes INTEGER NOT NULL,
      stored_bytes INTEGER NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS packs_by_session ON packs(session, chapter, part);
    CREATE TABLE IF NOT EXISTS routes(key INTEGER NOT NULL, pack INTEGER NOT NULL, PRIMARY KEY(key, pack)) WITHOUT ROWID;`);
  if (created) chmodSync(path, 0o600);
  return db;
}

function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try { const result = run(); db.exec("COMMIT"); return result; } catch (error) { db.exec("ROLLBACK"); throw error; }
}

/** Register a pack file from its own index; adoption, fresh packs and reindex share this. */
function registerPack(catalog: DatabaseSync, directory: string, file: string) {
  const path = join(directory, "packs", file);
  const { DatabaseSync } = trailSqlite();
  const pack = new DatabaseSync(path, { readOnly: true });
  let meta: Record<string, string>; let keys: Uint8Array[]; let rawBytes: number;
  try {
    meta = Object.fromEntries(pack.prepare("SELECT key, value FROM meta").all().map((row) => [String(row.key), String(row.value)]));
    if (meta.format !== trailPackFormat || !sessionName.test(meta.session ?? "")) throw new Error("TRAIL_PACK_FORMAT_UNKNOWN");
    keys = pack.prepare("SELECT key FROM objects").all().map((row) => row.key as Uint8Array);
    rawBytes = Number(pack.prepare("SELECT coalesce(sum(size), 0) AS bytes FROM objects").get()!.bytes);
  } finally { pack.close(); }
  const chapter = meta.chapter === "" ? null : Number(meta.chapter);
  return transaction(catalog, () => {
    const existing = catalog.prepare("SELECT id FROM packs WHERE file = ?").get(file);
    const id = existing ? Number(existing.id) : Number(catalog.prepare(
      "INSERT INTO packs(file, session, chapter, part, objects, raw_bytes, stored_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(file, meta.session!, chapter, Number(meta.part), keys.length, rawBytes, statSync(path).size, meta.created_at!).lastInsertRowid);
    const route = catalog.prepare("INSERT OR IGNORE INTO routes(key, pack) VALUES (?, ?)");
    for (const key of keys) route.run(trailRouteKey(trailObjectPath(key, meta.session!)), id);
    return { id, session: meta.session!, chapter, part: Number(meta.part), objects: keys.length, rawBytes, storedBytes: statSync(path).size };
  });
}

function unregisterPack(catalog: DatabaseSync, id: number, keys: number[] | null) {
  transaction(catalog, () => {
    if (keys) { const drop = catalog.prepare("DELETE FROM routes WHERE key = ? AND pack = ?"); for (const key of keys) drop.run(key, id); }
    else catalog.prepare("DELETE FROM routes WHERE pack = ?").run(id); // The file is gone; a full scan is rare and acceptable.
    catalog.prepare("DELETE FROM packs WHERE id = ?").run(id);
  });
}

/** Under the session lock: remove temporaries and reconcile the catalog with the session's pack files. */
function reconcileSession(catalog: DatabaseSync, directory: string, sessionId: string) {
  const folder = join(directory, "packs", sessionId);
  for (const name of children(folder)) if (name.startsWith(".") && name.endsWith(".tmp")) unlinkSync(join(folder, name));
  const registered = new Map(catalog.prepare("SELECT id, file FROM packs WHERE session = ?").all(sessionId).map((row) => [String(row.file), Number(row.id)]));
  for (const name of children(folder)) {
    const file = `${sessionId}/${name}`;
    if (name.endsWith(trailPackExtension) && !registered.has(file)) registerPack(catalog, directory, file);
  }
  for (const [file, id] of registered) if (!existsSync(join(directory, "packs", file))) unregisterPack(catalog, id, null);
}

async function withSessionLock<T>(directory: string, sessionId: string, run: () => Promise<T>): Promise<T> {
  const folder = join(directory, "packs", sessionId);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const lock = join(folder, ".lock");
  const holder = JSON.stringify(auditWriterIdentity());
  for (let attempt = 0; ; attempt += 1) {
    try {
      const fd = openSync(lock, "wx", 0o600);
      try { writeFileSync(fd, holder); fsyncSync(fd); } finally { closeSync(fd); }
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || attempt > 0) throw new Error("TRAIL_PACK_BUSY");
      let previous: { pid?: number; host?: string } = {};
      try { previous = JSON.parse(readFileSync(lock, "utf8")); } catch { /* A torn lock is stale only if its writer is gone; unknown means busy. */ }
      const stale = previous.host === auditWriterIdentity().host && typeof previous.pid === "number" && !processRunning(previous.pid);
      if (!stale) throw new Error("TRAIL_PACK_BUSY");
      unlinkSync(lock);
    }
  }
  try { return await run(); } finally { try { unlinkSync(lock); } catch { /* Already gone. */ } }
}

/** Mechanical blob links, exactly those the writer creates: payload, response raw, manifest code refs. */
function codeReferences(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  const ref = value as { hash?: unknown; bytes?: unknown };
  if (typeof ref.hash === "string" && hexHash.test(ref.hash) && Number.isInteger(ref.bytes) && (ref.bytes as number) >= 0) return [ref.hash];
  return Object.values(value).flatMap(codeReferences);
}

function looseRecords(directory: string, sessionId: string): LooseRecord[] {
  const folder = `sessions/${sessionId}/records`;
  const records: LooseRecord[] = [];
  for (const name of children(join(directory, folder))) {
    if (!name.endsWith(".json")) continue;
    const path = `${folder}/${name}`;
    let bytes: Buffer;
    try { bytes = readFileSync(join(directory, path)); } catch (error) { if (missing(error)) continue; throw error; }
    let record: { sequence?: unknown; type?: unknown; context?: { chapter?: unknown }; payload?: { hash?: unknown } } | null = null;
    try { record = JSON.parse(bytes.toString("utf8")); } catch { /* Unparseable bytes stay exact; they join the session remainder. */ }
    const chapter = record?.context?.chapter;
    const payload = record?.payload?.hash;
    records.push({ id: name.slice(0, -5), path,
      chapter: typeof chapter === "number" && Number.isSafeInteger(chapter) && chapter >= 0 ? chapter : null,
      sequence: typeof record?.sequence === "number" ? record.sequence : Number.MAX_SAFE_INTEGER,
      payload: typeof payload === "string" && hexHash.test(payload) ? payload : null,
      type: typeof record?.type === "string" ? record.type : null });
  }
  return records.sort((left, right) => left.sequence - right.sequence || left.id.localeCompare(right.id));
}

type Unit = { name: string; chapter: number | null; records: LooseRecord[]; remainder: boolean };

/** Ordered loose paths of a unit: each record followed by the blobs it references, for compression locality. */
function unitPaths(store: ReturnType<typeof openTrailStore>, sessionId: string, unit: Unit) {
  const paths: string[] = [];
  const seen = new Set<string>();
  const add = (path: string) => { if (!seen.has(path)) { seen.add(path); paths.push(path); } };
  if (unit.remainder) {
    add(trailPaths.session(sessionId));
    const manifest = store.readSessionManifest(sessionId);
    let code: unknown = null;
    try { code = manifest ? JSON.parse(manifest.toString("utf8")).code : null; } catch { /* Kept exactly; no code links followed. */ }
    for (const hash of codeReferences(code)) add(trailPaths.blob(hash));
  }
  for (const record of unit.records) {
    add(record.path);
    if (!record.payload) continue;
    add(trailPaths.blob(record.payload));
    if (record.type !== "response") continue;
    try {
      const raw = JSON.parse(store.readBlob(record.payload)?.toString("utf8") ?? "null")?.raw?.hash;
      if (typeof raw === "string" && hexHash.test(raw)) add(trailPaths.blob(raw));
    } catch { /* An unreadable payload links nothing further. */ }
  }
  return paths;
}

async function writePack(directory: string, sessionId: string, unit: Unit, part: number, objects: LooseObject[],
  evidence: Record<string, unknown>, hooks: TrailPackHooks | undefined) {
  const folder = join(directory, "packs", sessionId);
  const name = `${unit.name}.${part}${trailPackExtension}`;
  const temporary = join(folder, `.${name}.${randomUUID()}.tmp`);
  const { DatabaseSync } = trailSqlite();
  const db = new DatabaseSync(temporary);
  try {
    db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA page_size = 4096;");
    db.exec(`CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE blocks(id INTEGER PRIMARY KEY, raw_size INTEGER NOT NULL, data BLOB NOT NULL);
      CREATE TABLE objects(key BLOB PRIMARY KEY, block INTEGER NOT NULL, offset INTEGER NOT NULL, size INTEGER NOT NULL,
        sha256 BLOB, mode INTEGER NOT NULL, mtime_ms INTEGER NOT NULL) WITHOUT ROWID;`);
    db.exec("BEGIN");
    const meta = db.prepare("INSERT INTO meta(key, value) VALUES (?, ?)");
    for (const [key, value] of Object.entries({ format: trailPackFormat, session: sessionId, chapter: unit.chapter ?? "",
      part, created_at: new Date().toISOString(), codec: "zstd", level: trailPackLevel, block_bytes: trailPackBlockBytes,
      node: process.version, evidence: JSON.stringify(evidence) })) meta.run(key, String(value));
    const insertBlock = db.prepare("INSERT INTO blocks(id, raw_size, data) VALUES (?, ?, ?)");
    const insertObject = db.prepare("INSERT INTO objects(key, block, offset, size, sha256, mode, mtime_ms) VALUES (?, ?, ?, ?, ?, ?, ?)");
    let block: Buffer[] = []; let blockSize = 0; let blockId = 0;
    const index: Array<[Buffer, number, number, number, Buffer | null, number, number]> = [];
    const flush = async () => {
      if (!block.length) return;
      const raw = Buffer.concat(block);
      const frame = await compress(raw, { params: { [zlib.ZSTD_c_compressionLevel]: trailPackLevel, [zlib.ZSTD_c_checksumFlag]: 1 } });
      insertBlock.run(blockId, raw.length, frame);
      blockId += 1; block = []; blockSize = 0;
    };
    for (const object of objects) {
      const bytes = readFileSync(join(directory, object.path));
      if (bytes.length !== object.size) throw new Error("TRAIL_PACK_LOOSE_CHANGED");
      if (bytes.length >= trailPackBlockBytes) await flush(); // A large object gets its own block.
      const key = trailObjectKey(object.path, sessionId);
      const sha256 = trailSha256(bytes);
      // A blob's key is its SHA-256; store a digest only when the loose bytes do not match their name.
      index.push([key, blockId, blockSize, bytes.length, key.length === 32 && sha256.equals(key) ? null : sha256, object.mode, object.mtimeMs]);
      block.push(bytes); blockSize += bytes.length;
      if (blockSize >= trailPackBlockBytes) await flush();
    }
    await flush();
    // Key-ordered inserts fill index pages completely (random order leaves them about 70% full).
    for (const row of index.sort((left, right) => Buffer.compare(left[0], right[0]))) insertObject.run(...row);
    db.exec("COMMIT");
  } finally { db.close(); }
  await hooks?.step?.("pack_written");
  chmodSync(temporary, 0o600);
  fsyncPath(temporary);
  await hooks?.step?.("pack_synced");
  renameSync(temporary, join(folder, name));
  fsyncPath(folder);
  await hooks?.step?.("pack_renamed");
  return `${sessionId}/${name}`;
}

function nextPart(directory: string, sessionId: string, unitName: string) {
  let part = 0;
  for (const name of children(join(directory, "packs", sessionId))) {
    const match = new RegExp(`^${unitName}\\.(\\d+)\\${trailPackExtension}$`).exec(name);
    if (match) part = Math.max(part, Number(match[1]));
  }
  return part + 1;
}

/**
 * Pack one session-chapter (`chapter`), the writer's own committed chapters
 * (`throughChapter`, writer_self only), or a whole finished session (neither).
 * Idempotent: objects already in a registered pack are verified and their loose
 * copies removed; nothing is packed twice by the same session.
 */
export async function packTrailSession(input: {
  directory: string; sessionId: string; chapter?: number; throughChapter?: number;
  authority: TrailPackAuthority; hooks?: TrailPackHooks;
}): Promise<TrailPackReport> {
  const started = performance.now();
  const { directory, sessionId, hooks } = input;
  if (!sessionName.test(sessionId)) throw new Error("TRAIL_SESSION_ID_INVALID");
  if (input.chapter !== undefined && input.throughChapter !== undefined) throw new Error("TRAIL_PACK_SELECTION_INVALID");
  const whole = input.chapter === undefined && input.throughChapter === undefined;
  const writer = trailWriterState(directory, sessionId, input.authority.kind === "finished" ? { writerPidFile: input.authority.writerPidFile } : {});
  if (input.authority.kind === "writer_self") {
    if (whole || writer.state !== "self" || auditSessionLocation().sessionId !== sessionId) throw new Error("TRAIL_PACK_NOT_SESSION_WRITER");
  } else if (writer.state !== "exited") {
    throw new Error(writer.state === "running" || writer.state === "self" ? "TRAIL_PACK_SESSION_LIVE" : `TRAIL_PACK_SESSION_STATE_UNKNOWN:${writer.reason}`);
  }
  const evidence = { ...writer.evidence, reason: writer.reason };
  const report: TrailPackReport = { sessionId, evidence, packs: [], alreadyPacked: 0, removedLoose: 0, conflicts: [],
    milliseconds: { select: 0, write: 0, verify: 0, remove: 0, total: 0 } };
  const catalog = openCatalogWriter(directory);
  try {
    await withSessionLock(directory, sessionId, async () => {
      reconcileSession(catalog, directory, sessionId);
      let clock = performance.now();
      const records = looseRecords(directory, sessionId);
      const units = new Map<string, Unit>();
      for (const record of records) {
        const selected = record.chapter !== null && (input.chapter !== undefined ? record.chapter === input.chapter
          : input.throughChapter !== undefined ? record.chapter <= input.throughChapter : true);
        if (!selected && !(whole && record.chapter === null)) continue;
        const name = record.chapter === null ? "session" : `chapter-${String(record.chapter).padStart(4, "0")}`;
        const unit = units.get(name) ?? { name, chapter: record.chapter, records: [], remainder: record.chapter === null };
        unit.records.push(record);
        units.set(name, unit);
      }
      if (whole && !units.has("session")) units.set("session", { name: "session", chapter: null, records: [], remainder: true });
      // The remainder carries session.json and partial captures, so it is sealed last.
      const ordered = [...units.values()].sort((left, right) => Number(left.remainder) - Number(right.remainder) || (left.chapter ?? 0) - (right.chapter ?? 0));
      report.milliseconds.select += performance.now() - clock;
      for (const unit of ordered) {
        clock = performance.now();
        const store = openTrailStore(directory);
        const added: LooseObject[] = []; const already: LooseObject[] = [];
        try {
          const paths = unitPaths(store, sessionId, unit);
          if (unit.remainder) for (const name of children(join(directory, "sessions", sessionId))) {
            if (name.endsWith(".response.partial")) paths.push(`sessions/${sessionId}/${name}`);
          }
          for (const path of paths) {
            const loose = looseStat(directory, path);
            if (!loose) continue; // Already sealed (or never captured): nothing loose to move.
            let packed: Buffer | null = null;
            try { packed = store.readPacked(path); } catch { packed = null; } // A corrupt copy is superseded below.
            if (!packed) { added.push(loose); continue; }
            if (trailSha256(packed).equals(trailSha256(readFileSync(join(directory, path))))) already.push(loose);
            else report.conflicts.push(path); // Never remove bytes that differ from every packed copy.
          }
        } finally { store.close(); }
        await hooks?.step?.("selected");
        report.milliseconds.select += performance.now() - clock;
        if (!added.length && !already.length) continue;
        clock = performance.now();
        let written: { id: number; file: string } | null = null;
        if (added.length) {
          const part = nextPart(directory, sessionId, unit.name);
          const file = await writePack(directory, sessionId, unit, part, added, evidence, hooks);
          const registered = registerPack(catalog, directory, file);
          written = { id: registered.id, file };
          report.packs.push({ file, chapter: unit.chapter, part, objects: registered.objects, rawBytes: registered.rawBytes, storedBytes: registered.storedBytes });
          await hooks?.step?.("catalog_registered");
        }
        report.milliseconds.write += performance.now() - clock;
        clock = performance.now();
        // Verify before delete: every object must read back through the catalog, from a fresh
        // reader, with the SHA-256 of the loose file as it is on disk now. This is the only gate.
        const verifier = openTrailStore(directory);
        try {
          for (const object of [...added, ...already]) {
            let packed: Buffer | null = null;
            try { packed = verifier.readPacked(object.path); } catch { packed = null; }
            const loose = readFileSync(join(directory, object.path));
            if (!packed || !trailSha256(packed).equals(trailSha256(loose))) throw new Error("TRAIL_PACK_VERIFY_FAILED");
          }
        } catch (error) {
          // Nothing of this unit was removed, so the pack that failed is redundant: retire it.
          if (written) {
            unregisterPack(catalog, written.id, null);
            try { unlinkSync(join(directory, "packs", written.file)); } catch { /* Reconcile drops it later. */ }
            report.packs.pop();
          }
          throw error;
        } finally { verifier.close(); }
        await hooks?.step?.("verified");
        report.milliseconds.verify += performance.now() - clock;
        clock = performance.now();
        const removable = [...added, ...already];
        const parents = new Set(removable.map((object) => join(directory, object.path, "..")));
        const remove = (objects: LooseObject[]) => concurrently(objects, 32, async (object) => {
          try { await unlink(join(directory, object.path)); report.removedLoose += 1; } catch (error) { if (!missing(error)) throw error; }
        });
        const half = Math.floor(removable.length / 2);
        await remove(removable.slice(0, half));
        await hooks?.step?.("loose_removing");
        await remove(removable.slice(half));
        for (const parent of parents) fsyncPath(parent);
        report.alreadyPacked += already.length;
        await hooks?.step?.("loose_removed");
        report.milliseconds.remove += performance.now() - clock;
      }
      if (whole) {
        for (const folder of [join(directory, "sessions", sessionId, "records"), join(directory, "sessions", sessionId)]) {
          try { rmdirSync(folder); } catch (error) { if (!missing(error) && (error as NodeJS.ErrnoException).code !== "ENOTEMPTY") throw error; }
        }
      }
    });
  } finally { catalog.close(); }
  report.milliseconds.total = performance.now() - started;
  return report;
}

/** Restore the exact loose files (bytes, mode, mtime to the millisecond) of a session's packs, then retire the packs. */
export async function unpackTrailSession(input: { directory: string; sessionId: string; chapter?: number | null; hooks?: TrailPackHooks }) {
  const { directory, sessionId, hooks } = input;
  if (!sessionName.test(sessionId)) throw new Error("TRAIL_SESSION_ID_INVALID");
  const writer = trailWriterState(directory, sessionId);
  if (writer.state === "running") throw new Error("TRAIL_UNPACK_SESSION_LIVE");
  const report = { sessionId, packs: [] as string[], restored: 0, alreadyLoose: 0 };
  const catalog = openCatalogWriter(directory);
  try {
    await withSessionLock(directory, sessionId, async () => {
      reconcileSession(catalog, directory, sessionId);
      const rows = catalog.prepare("SELECT id, file, chapter FROM packs WHERE session = ? ORDER BY chapter IS NULL DESC, chapter DESC, part DESC").all(sessionId)
        .filter((row) => input.chapter === undefined || (row.chapter === null ? null : Number(row.chapter)) === input.chapter);
      const { DatabaseSync } = trailSqlite();
      for (const row of rows) {
        const file = String(row.file);
        const packPath = join(directory, "packs", file);
        const pack = new DatabaseSync(packPath, { readOnly: true });
        const objects: Array<{ path: string; sha256: Buffer; mode: number; mtimeMs: number }> = [];
        const folders = new Set<string>();
        try {
          const blocks = pack.prepare("SELECT data FROM blocks WHERE id = ?");
          const rows = pack.prepare("SELECT key, block, offset, size, sha256, mode, mtime_ms FROM objects ORDER BY block, offset").all();
          for (let start = 0; start < rows.length;) {
            // One block at a time: decode and check every object, then restore them concurrently
            // (concurrent fsyncs share filesystem commits; one-by-one costs ~10 ms per file).
            const blockId = Number(rows[start]!.block);
            let end = start;
            while (end < rows.length && Number(rows[end]!.block) === blockId) end += 1;
            const data = blocks.get(blockId)?.data as Uint8Array | undefined;
            if (!data) throw new Error("TRAIL_UNPACK_CORRUPT");
            let block: Buffer;
            try { block = zstdDecompressSync(Buffer.from(data.buffer, data.byteOffset, data.byteLength)); } catch { throw new Error("TRAIL_UNPACK_CORRUPT"); }
            const restore = rows.slice(start, end).map((object) => {
              const bytes = block.subarray(Number(object.offset), Number(object.offset) + Number(object.size));
              const sha256 = Buffer.from((object.sha256 ?? object.key) as Uint8Array);
              if (bytes.length !== Number(object.size) || !trailSha256(bytes).equals(sha256)) throw new Error("TRAIL_UNPACK_CORRUPT");
              const restored = { path: trailObjectPath(object.key as Uint8Array, sessionId), sha256, mode: Number(object.mode), mtimeMs: Number(object.mtime_ms) };
              objects.push(restored);
              return { ...restored, bytes };
            });
            start = end;
            await concurrently(restore, 32, async (object) => {
              const target = join(directory, object.path);
              if (existsSync(target)) {
                if (!trailSha256(await readFile(target)).equals(object.sha256)) throw new Error("TRAIL_UNPACK_CONFLICT");
                report.alreadyLoose += 1;
                return;
              }
              const folder = join(target, "..");
              if (!folders.has(folder)) { mkdirSync(folder, { recursive: true, mode: 0o700 }); folders.add(folder); }
              const temporary = `${target}.${randomUUID()}.tmp`;
              const handle = await open(temporary, "wx", object.mode || 0o600);
              try { await handle.writeFile(object.bytes); await handle.sync(); } finally { await handle.close(); }
              await chmod(temporary, object.mode || 0o600);
              await rename(temporary, target);
              await utimes(target, object.mtimeMs / 1000, object.mtimeMs / 1000);
              report.restored += 1;
            });
          }
        } finally { pack.close(); }
        for (const parent of new Set(objects.map((object) => join(directory, object.path, "..")))) if (existsSync(parent)) fsyncPath(parent);
        await hooks?.step?.("restored");
        for (const object of objects) {
          if (!trailSha256(readFileSync(join(directory, object.path))).equals(object.sha256)) throw new Error("TRAIL_UNPACK_VERIFY_FAILED");
        }
        await hooks?.step?.("restore_verified");
        // Retire the file before unregistering it: a crash in between leaves a stale row
        // (tolerated by readers, dropped by the next reconcile), never an adoptable pack.
        const retired = join(directory, "packs", sessionId, `.${file.split("/")[1]}.unpacked.${randomUUID()}.tmp`);
        renameSync(packPath, retired);
        fsyncPath(join(directory, "packs", sessionId));
        await hooks?.step?.("pack_retired");
        unregisterPack(catalog, Number(row.id), objects.map((object) => trailRouteKey(object.path)));
        await hooks?.step?.("catalog_unregistered");
        unlinkSync(retired);
        report.packs.push(file);
      }
    });
  } finally { catalog.close(); }
  try { rmdirSync(join(directory, "packs", sessionId)); } catch { /* Other packs or a concurrent lock remain. */ }
  return report;
}

/** Rebuild the derived catalog from the self-describing pack files. */
export function reindexTrailPacks(directory: string) {
  const catalog = openCatalogWriter(directory);
  try {
    const report = { registered: 0, droppedStale: 0 };
    const known = new Map(catalog.prepare("SELECT id, file FROM packs").all().map((row) => [String(row.file), Number(row.id)]));
    for (const session of children(join(directory, "packs"))) {
      if (!sessionName.test(session)) continue;
      for (const name of children(join(directory, "packs", session))) {
        if (!name.endsWith(trailPackExtension)) continue;
        registerPack(catalog, directory, `${session}/${name}`);
        report.registered += 1;
      }
    }
    for (const [file, id] of known) {
      if (!existsSync(join(directory, "packs", file))) { unregisterPack(catalog, id, null); report.droppedStale += 1; }
    }
    return report;
  } finally { catalog.close(); }
}

/**
 * In-process seal after a chapter commits: the writer packs its own session's
 * loose records of chapters <= `throughChapter`. `TRAIL_PACK=0` keeps loose
 * files only. Fail-soft: a failed seal never fails a committed chapter, and
 * every loose file it removed was first verified in a registered pack.
 */
export async function sealAuditChapters(throughChapter: number, hooks?: TrailPackHooks) {
  if (process.env.TRAIL_PACK === "0") return null;
  const location = auditSessionLocation();
  if (!location.enabled || !existsSync(join(location.directory, trailPaths.session(location.sessionId)))) return null;
  try {
    return await packTrailSession({ directory: location.directory, sessionId: location.sessionId, throughChapter,
      authority: { kind: "writer_self" }, hooks });
  } catch (error) {
    const code = error instanceof Error && /^[A-Z_:a-z0-9]+$/.test(error.message) ? error.message : "TRAIL_PACK_FAILED";
    process.stderr.write(`MODEL_AUDIT_PACK_FAILED: ${code}; the trail remains readable\n`);
    return null;
  }
}
