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
 * `recompressTrailPacks` later rewrites finished packs with 4 MiB zstd-19 blocks,
 * replacing each file only after the new one is verified against the old.
 *
 * Blobs are shared across sessions, and tools at older commits read `blobs/`
 * directly. A pack therefore removes the loose copy of a blob only while no loose
 * file of any session references it (`trail-refs.ts`), removes a unit's session
 * files before its blobs, and re-checks the removed blobs afterwards against
 * writers, which take no lock.
 *
 * A session that may still grow is never packed by another process: the
 * session manifest names its writer (pid and hashed host), and a pack is made
 * only by that writer itself (its committed chapters) or after it has exited.
 * Legacy sessions without a writer identity need a run pid file that matches
 * the session start; otherwise packing refuses.
 *
 * Blob dedupe and pack retirement act on objects that several sessions share,
 * so every pack, unpack, reindex and seal holds one archive-wide lock.
 */
import { randomUUID } from "node:crypto";
import {
  chmodSync, closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync,
  renameSync, rmdirSync, statSync, unlinkSync,
} from "node:fs";
import { chmod, open, readFile, rename, unlink, utimes } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { constants as zlib, zstdCompress, zstdDecompressSync, type ZstdOptions } from "node:zlib";
import type { DatabaseSync } from "node:sqlite";
import { auditSessionLocation, auditWriterIdentity } from "./audit";
import {
  openTrailStore, trailCatalogName, trailObjectKey, trailObjectPath, trailPackExtension, trailPackFormat,
  trailPaths, trailRouteKey, trailSha256, trailSqlite,
} from "./trail-store.mjs";
import {
  codeReferences, manifestReferences, openTrailRefs, recordReferences, trailManifestName,
  type TrailIndexBudget, type TrailIndexProgress, type TrailRefs,
} from "./trail-refs";

const compress = promisify(zstdCompress);
/**
 * How a pack's blocks are cut and compressed, and how many compress at once. These are writer
 * parameters, not format: a block is one standard zstd frame whatever its size or level, and
 * every `lotm-trail-pack-v1` reader decodes it with default decoder limits (a frame's window is
 * the smaller of its block and its level's window, which never exceeds zstd's default 128 MiB).
 * `trailPackMaxBlockBytes` bounds what a reader decodes and caches to reach one object.
 */
export type TrailPackSettings = { level: number; blockBytes: number; width: number };
export const trailPackBlockBytes = 1 << 20;
export const trailPackLevel = 3;
export const trailPackMaxBlockBytes = 64 << 20;
/** The in-process seal: fast enough to run after every chapter. */
const trailSealSettings: TrailPackSettings = { level: trailPackLevel, blockBytes: trailPackBlockBytes, width: 1 };
/** Offline recompression of finished packs (`recompressTrailPacks`). */
export const trailRecompressSettings: TrailPackSettings = { level: 19, blockBytes: 4 << 20, width: 4 };
const hexHash = /^[0-9a-f]{64}$/;
const sessionName = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * `sameHost`: the operator asserts that a session recorded under another host hash was
 * written on this machine (macOS renames hosts with the network); its pid is still checked.
 */
export type TrailPackAuthority = { kind: "writer_self" } | { kind: "finished"; writerPidFile?: string; sameHost?: boolean };
export type TrailPackStep = "selected" | "pack_written" | "pack_synced" | "pack_renamed" | "catalog_registered"
  | "verified" | "loose_removing" | "loose_removed" | "rechecked";
export type TrailUnpackStep = "restored" | "restore_verified" | "pack_retired" | "catalog_unregistered" | "references_restored";
export type TrailRecompressStep = "recompress_written" | "recompress_synced" | "recompress_verified" | "recompress_replaced"
  | "recompress_registered" | "recompress_reader_verified";
export type TrailPackHooks = { step?: (step: TrailPackStep | TrailUnpackStep | TrailRecompressStep) => void | Promise<void> };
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
  /** Pack files the catalog could not index; they stay on disk and are reported, never removed. */
  unreadablePacks: string[];
  /** Packed blobs whose loose copy this pack left, because a loose file of another session or unit still references it. */
  keptShared: number;
  keptSharedBytes: number;
  /** Removed blobs written back after the re-check found a new loose reference (a writer raced the removal). */
  recheckRestored: number;
  /** The loose-reference refresh that preceded every removal decision. */
  index: TrailIndexProgress | null;
  milliseconds: { select: number; write: number; verify: number; remove: number; total: number };
};

/**
 * Pause before re-checking removed blobs. Writers take no lock: one that found a blob
 * loose just before a pack removed it writes its record a few milliseconds later. The
 * re-check catches any record that lands within this pause (`TRAIL_PACK_RECHECK_MS`).
 */
export const trailRecheckDelayMs = 1000;
/** Loose-reference indexing budget of one in-process seal; a cold index is built over several seals. */
export const trailSealIndexBudgetMs = 30_000;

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
export function trailWriterState(directory: string, sessionId: string, options: { writerPidFile?: string; now?: number; sameHost?: boolean } = {}): TrailWriterState {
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
    const hostAssumed = writer.host !== self.host;
    if (hostAssumed && !options.sameHost) return { state: "unknown", reason: "writer_on_another_host" };
    if (writer.pid === self.pid && !hostAssumed) return { state: "self", reason: "writer_is_this_process", evidence: { kind: "writer_self", pid: writer.pid } };
    return processRunning(writer.pid)
      ? { state: "running", reason: "writer_process_running" }
      : { state: "exited", reason: "writer_process_exited",
        evidence: { kind: "recorded_writer_exited", pid: writer.pid, ...(hostAssumed ? { recordedHost: writer.host, sameHostAsserted: true } : {}) } };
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

export const trailLockName = "archive.lock";

/**
 * Take the archive-wide lock, or throw TRAIL_PACK_BUSY at once; never wait. Pack,
 * unpack, reindex and the in-process seal all hold it, because blob dedupe and pack
 * retirement act on objects that several sessions share: under per-session locks, two
 * operations on different sessions could each delete the other's only copy of a blob.
 *
 * It is an OS file lock: SQLite's exclusive transaction on packs/archive.lock. The
 * kernel releases it however its holder exits, so there is no stale lock to detect or
 * steal, and no window in which two takers both win. Nothing may open that file except
 * through this function: closing any other descriptor of it would drop a POSIX lock.
 */
/**
 * Archive locks this process holds. Collecting a connection closes it and drops its lock, and
 * an operation's suspended chain can become unreachable (a hook parked on a promise that
 * nothing resolves). The lock is released only by its release function.
 */
const heldLocks = new Set<DatabaseSync>();

function lockTrailArchive(directory: string): () => void {
  const packs = join(directory, "packs");
  mkdirSync(packs, { recursive: true, mode: 0o700 });
  const path = join(packs, trailLockName);
  const { DatabaseSync } = trailSqlite();
  const lock = new DatabaseSync(path);
  try {
    lock.exec("PRAGMA busy_timeout = 0; PRAGMA journal_mode = OFF; BEGIN EXCLUSIVE");
  } catch (error) {
    lock.close();
    const code = (error as { errcode?: number }).errcode;
    if (code === 5 || code === 6) throw new Error("TRAIL_PACK_BUSY"); // SQLITE_BUSY, SQLITE_LOCKED
    throw error;
  }
  heldLocks.add(lock);
  const release = () => { try { lock.exec("ROLLBACK"); } finally { heldLocks.delete(lock); lock.close(); } };
  try { chmodSync(path, 0o600); } catch (error) { release(); throw error; }
  return release;
}

async function withTrailArchiveLock<T>(directory: string, run: () => Promise<T>): Promise<T> {
  const release = lockTrailArchive(directory);
  try { return await run(); } finally { release(); }
}

/** Catalog schema version (`PRAGMA user_version`). Any other version is rebuilt from the packs. */
const catalogVersion = 1;

function catalogSchema(db: DatabaseSync) {
  db.exec("PRAGMA busy_timeout = 10000");
  // AUTOINCREMENT: a retired pack's id is never reused, so a reader's cached handle cannot alias a new pack.
  // stored_bytes and mtime_ms identify the file a row describes. A pack's objects never change after its rename;
  // recompression replaces its file under the same name, and its row with it.
  db.exec(`CREATE TABLE IF NOT EXISTS packs(id INTEGER PRIMARY KEY AUTOINCREMENT, file TEXT NOT NULL UNIQUE, session TEXT NOT NULL,
      chapter INTEGER, part INTEGER NOT NULL, objects INTEGER NOT NULL, raw_bytes INTEGER NOT NULL,
      stored_bytes INTEGER NOT NULL, mtime_ms INTEGER NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS packs_by_session ON packs(session, chapter, part);
    CREATE TABLE IF NOT EXISTS routes(key INTEGER NOT NULL, pack INTEGER NOT NULL, PRIMARY KEY(key, pack)) WITHOUT ROWID;`);
}

function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try { const result = run(); db.exec("COMMIT"); return result; } catch (error) { db.exec("ROLLBACK"); throw error; }
}

type PackIdentity = { size: number; mtimeMs: number };

function packIdentity(path: string): PackIdentity {
  const stat = statSync(path);
  return { size: stat.size, mtimeMs: Math.round(stat.mtimeMs) };
}

/** Every pack file on disk (catalog file name -> identity). Temporaries start with "." and are not packs. */
function packFiles(directory: string) {
  const files = new Map<string, PackIdentity>();
  for (const session of children(join(directory, "packs"))) {
    if (!sessionName.test(session)) continue;
    for (const name of children(join(directory, "packs", session))) {
      if (name.startsWith(".") || !name.endsWith(trailPackExtension)) continue;
      files.set(`${session}/${name}`, packIdentity(join(directory, "packs", session, name)));
    }
  }
  return files;
}

/** Under the archive lock no operation is in flight, so every temporary belongs to a dead one. */
function sweepTemporaries(directory: string) {
  const packs = join(directory, "packs");
  for (const name of children(packs)) if (/^\..+\.tmp(-journal)?$/.test(name)) unlinkSync(join(packs, name)); // Catalog rebuilds.
  for (const session of children(packs)) {
    if (!sessionName.test(session)) continue;
    // Unwritten packs, and packs an unpack retired after verifying every restored file.
    for (const name of children(join(packs, session))) if (name.startsWith(".") && name.endsWith(".tmp")) unlinkSync(join(packs, session, name));
  }
}

type PackIndex = { session: string; chapter: number | null; part: number; createdAt: string; keys: Uint8Array[]; rawBytes: number; identity: PackIdentity };

/** A pack's own description. Throws for a file that is not a readable pack. */
function readPackIndex(directory: string, file: string): PackIndex {
  const path = join(directory, "packs", file);
  const identity = packIdentity(path);
  const { DatabaseSync } = trailSqlite();
  const pack = new DatabaseSync(path, { readOnly: true });
  try {
    const meta = Object.fromEntries(pack.prepare("SELECT key, value FROM meta").all().map((row) => [String(row.key), String(row.value)]));
    if (meta.format !== trailPackFormat || !sessionName.test(meta.session ?? "")) throw new Error("TRAIL_PACK_FORMAT_UNKNOWN");
    const keys = pack.prepare("SELECT key FROM objects").all().map((row) => row.key as Uint8Array);
    const rawBytes = Number(pack.prepare("SELECT coalesce(sum(size), 0) AS bytes FROM objects").get()!.bytes);
    return { session: meta.session!, chapter: meta.chapter === "" ? null : Number(meta.chapter), part: Number(meta.part),
      createdAt: meta.created_at!, keys, rawBytes, identity };
  } finally { pack.close(); }
}

/** Register a pack from its own index; fresh packs, reconciliation and rebuilds share this. */
function registerPack(catalog: DatabaseSync, directory: string, file: string, index = readPackIndex(directory, file)) {
  return transaction(catalog, () => insertPackRow(catalog, file, index));
}

function insertPackRow(catalog: DatabaseSync, file: string, index: PackIndex) {
  const id = Number(catalog.prepare(
    "INSERT INTO packs(file, session, chapter, part, objects, raw_bytes, stored_bytes, mtime_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(file, index.session, index.chapter, index.part, index.keys.length, index.rawBytes, index.identity.size, index.identity.mtimeMs, index.createdAt).lastInsertRowid);
  const route = catalog.prepare("INSERT OR IGNORE INTO routes(key, pack) VALUES (?, ?)");
  for (const key of index.keys) route.run(trailRouteKey(trailObjectPath(key, index.session)), id);
  return { id, objects: index.keys.length, rawBytes: index.rawBytes, storedBytes: index.identity.size };
}

function unregisterPack(catalog: DatabaseSync, id: number, keys: number[] | null) {
  transaction(catalog, () => deletePackRow(catalog, id, keys));
}

function deletePackRow(catalog: DatabaseSync, id: number, keys: number[] | null) {
  if (keys) { const drop = catalog.prepare("DELETE FROM routes WHERE key = ? AND pack = ?"); for (const key of keys) drop.run(key, id); }
  else catalog.prepare("DELETE FROM routes WHERE pack = ?").run(id); // The file is gone or replaced; a full scan is rare and acceptable.
  catalog.prepare("DELETE FROM packs WHERE id = ?").run(id);
}

/**
 * A file replaced under a listed name: its old row and routes go, and a new row (a new id, so
 * a reader's cached handle on the old file never aliases the new one) comes from the file's own
 * index, in one transaction. Readers never see the name unrouted.
 */
function replacePackRow(catalog: DatabaseSync, directory: string, id: number, file: string) {
  const index = readPackIndex(directory, file);
  return transaction(catalog, () => {
    deletePackRow(catalog, id, index.keys.map((key) => trailRouteKey(trailObjectPath(key, index.session))));
    return insertPackRow(catalog, file, index);
  });
}

/**
 * Build a complete catalog from every readable pack in a private file, then rename it
 * into place: readers see the old catalog or the complete new one, never a partial one.
 */
function rebuildCatalog(directory: string, unreadable: string[]) {
  const packs = join(directory, "packs");
  const temporary = join(packs, `.${trailCatalogName}.${randomUUID()}.tmp`);
  const { DatabaseSync } = trailSqlite();
  let registered = 0;
  try {
    const db = new DatabaseSync(temporary);
    try {
      catalogSchema(db);
      for (const file of packFiles(directory).keys()) {
        let index: PackIndex;
        try { index = readPackIndex(directory, file); } catch { unreadable.push(file); continue; }
        registerPack(db, directory, file, index);
        registered += 1;
      }
      db.exec(`PRAGMA user_version = ${catalogVersion}`);
    } finally { db.close(); }
    chmodSync(temporary, 0o600);
    fsyncPath(temporary);
    // A journal left by a writer that died on the old catalog would be replayed onto the new one.
    for (const suffix of ["-journal", "-wal", "-shm"]) {
      try { unlinkSync(join(packs, `${trailCatalogName}${suffix}`)); } catch (error) { if (!missing(error)) throw error; }
    }
    renameSync(temporary, join(packs, trailCatalogName));
    fsyncPath(packs);
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* Never created, or swept later. */ }
    throw error;
  }
  return registered;
}

/**
 * Open the catalog under the archive lock and make it describe exactly the pack files on
 * disk before any decision relies on it. A missing, damaged or older-version catalog is
 * rebuilt from every pack. An existing one (perhaps restored from an older backup) gains
 * the packs it does not list, re-registers a file replaced under a listed name, and drops
 * rows whose file is gone. Unreadable packs are reported, never removed.
 */
function openCatalogWriter(directory: string, unreadable: string[]) {
  const packs = join(directory, "packs");
  mkdirSync(packs, { recursive: true, mode: 0o700 });
  sweepTemporaries(directory);
  const path = join(packs, trailCatalogName);
  const { DatabaseSync } = trailSqlite();
  let current = false;
  if (existsSync(path)) {
    try {
      // Writable, so SQLite rolls back a transaction a dead writer left in the catalog's journal.
      const probe = new DatabaseSync(path);
      try { current = Number(probe.prepare("PRAGMA user_version").get()!.user_version) === catalogVersion; } finally { probe.close(); }
    } catch { current = false; } // Derived and unreadable: rebuilt from the packs.
  }
  if (!current) rebuildCatalog(directory, unreadable);
  const catalog = new DatabaseSync(path);
  try {
    catalogSchema(catalog);
    if (current) {
      const onDisk = packFiles(directory);
      const listed = new Set<string>();
      for (const row of catalog.prepare("SELECT id, file, stored_bytes, mtime_ms FROM packs").all()) {
        const file = String(row.file);
        const disk = onDisk.get(file);
        if (disk && disk.size === Number(row.stored_bytes) && disk.mtimeMs === Number(row.mtime_ms)) listed.add(file);
        else unregisterPack(catalog, Number(row.id), null);
      }
      for (const file of onDisk.keys()) {
        if (listed.has(file)) continue;
        let index: PackIndex;
        try { index = readPackIndex(directory, file); } catch { unreadable.push(file); continue; }
        registerPack(catalog, directory, file, index);
      }
    }
  } catch (error) { catalog.close(); throw error; }
  return catalog;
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

/** Write, fsync and rename one pack. Returns its file and the SHA-256 of every object as it was read. */
async function writePack(directory: string, sessionId: string, unit: Unit, part: number, objects: LooseObject[],
  evidence: Record<string, unknown>, hooks: TrailPackHooks | undefined) {
  const folder = join(directory, "packs", sessionId);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const name = `${unit.name}.${part}${trailPackExtension}`;
  const temporary = join(folder, `.${name}.${randomUUID()}.tmp`);
  const digests = new Map<string, Buffer>();
  try {
    const meta = { format: trailPackFormat, session: sessionId, chapter: unit.chapter ?? "", part,
      created_at: new Date().toISOString(), evidence: JSON.stringify(evidence) };
    await writePackFile(temporary, meta, trailSealSettings, (function* () {
      for (const object of objects) {
        const bytes = readFileSync(join(directory, object.path));
        if (bytes.length !== object.size) throw new Error("TRAIL_PACK_LOOSE_CHANGED");
        const key = trailObjectKey(object.path, sessionId);
        const sha256 = trailSha256(bytes);
        digests.set(object.path, sha256);
        // A blob's key is its SHA-256; store a digest only when the loose bytes do not match their name.
        yield { key, bytes, sha256: key.length === 32 && sha256.equals(key) ? null : sha256, mode: object.mode, mtimeMs: object.mtimeMs };
      }
    })());
    await hooks?.step?.("pack_written");
    chmodSync(temporary, 0o600);
    fsyncPath(temporary);
    await hooks?.step?.("pack_synced");
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* Never created. */ }
    throw error;
  }
  renameSync(temporary, join(folder, name));
  fsyncPath(folder);
  await hooks?.step?.("pack_renamed");
  return { file: `${sessionId}/${name}`, digests };
}

/** One object as a pack stores it. `sha256` is null when the key is the blob's own digest. */
type PackObject = { key: Buffer; bytes: Buffer; sha256: Buffer | null; mode: number; mtimeMs: number };

/**
 * Write a complete pack file: `meta`, then `objects` in the order given, cut into blocks of
 * `settings.blockBytes`, each one standard zstd frame with its checksum. A large object gets a
 * block of its own. Up to `settings.width` blocks compress at once; they are stored in order.
 */
async function writePackFile(temporary: string, meta: Record<string, string | number>, settings: TrailPackSettings, objects: Iterable<PackObject>) {
  const { DatabaseSync } = trailSqlite();
  const db = new DatabaseSync(temporary);
  const queue: Array<{ id: number; rawSize: number; frame: Promise<Buffer> }> = [];
  try {
    db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA page_size = 4096;");
    db.exec(`CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE blocks(id INTEGER PRIMARY KEY, raw_size INTEGER NOT NULL, data BLOB NOT NULL);
      CREATE TABLE objects(key BLOB PRIMARY KEY, block INTEGER NOT NULL, offset INTEGER NOT NULL, size INTEGER NOT NULL,
        sha256 BLOB, mode INTEGER NOT NULL, mtime_ms INTEGER NOT NULL) WITHOUT ROWID;`);
    db.exec("BEGIN");
    const insertMeta = db.prepare("INSERT INTO meta(key, value) VALUES (?, ?)");
    for (const [key, value] of Object.entries({ ...meta, codec: "zstd", level: settings.level, block_bytes: settings.blockBytes,
      node: process.version })) insertMeta.run(key, String(value));
    const insertBlock = db.prepare("INSERT INTO blocks(id, raw_size, data) VALUES (?, ?, ?)");
    const insertObject = db.prepare("INSERT INTO objects(key, block, offset, size, sha256, mode, mtime_ms) VALUES (?, ?, ?, ?, ?, ?, ?)");
    const params = { [zlib.ZSTD_c_compressionLevel]: settings.level, [zlib.ZSTD_c_checksumFlag]: 1 };
    let block: Buffer[] = []; let blockSize = 0; let blockId = 0;
    const index: Array<[Buffer, number, number, number, Buffer | null, number, number]> = [];
    const store = async (keep: number) => {
      while (queue.length > keep) { const next = queue.shift()!; insertBlock.run(next.id, next.rawSize, await next.frame); }
    };
    const flush = async () => {
      if (!block.length) return;
      const raw = Buffer.concat(block);
      // The pledged size puts the content size in the frame header and caps the window at the
      // block (Node 22.15+ honours it; its types do not declare it yet).
      const frame = compress(raw, { params, pledgedSrcSize: raw.length } as ZstdOptions);
      frame.catch(() => { /* Awaited in order by store(); this only keeps a later rejection handled. */ });
      queue.push({ id: blockId, rawSize: raw.length, frame });
      blockId += 1; block = []; blockSize = 0;
      await store(Math.max(1, settings.width) - 1);
    };
    for (const object of objects) {
      if (object.bytes.length >= settings.blockBytes) await flush(); // A large object gets its own block.
      index.push([object.key, blockId, blockSize, object.bytes.length, object.sha256, object.mode, object.mtimeMs]);
      block.push(object.bytes); blockSize += object.bytes.length;
      if (blockSize >= settings.blockBytes) await flush();
    }
    await flush();
    await store(0);
    // Key-ordered inserts fill index pages completely (random order leaves them about 70% full).
    for (const row of index.sort((left, right) => Buffer.compare(left[0], right[0]))) insertObject.run(...row);
    db.exec("COMMIT");
  } finally {
    await Promise.allSettled(queue.map((entry) => entry.frame)); // No compression outlives a failed write.
    db.close();
  }
}

function looseMatches(directory: string, path: string, digest: Buffer) {
  try { return trailSha256(readFileSync(join(directory, path))).equals(digest); } catch { return false; }
}

function nextPart(directory: string, sessionId: string, unitName: string) {
  let part = 0;
  for (const name of children(join(directory, "packs", sessionId))) {
    const match = new RegExp(`^${unitName}\\.(\\d+)\\${trailPackExtension}$`).exec(name);
    if (match) part = Math.max(part, Number(match[1]));
  }
  return part + 1;
}

/** The file mode and millisecond mtime a pack recorded for an object, from the first pack the catalog routes it to. */
function packedObjectMeta(directory: string, catalog: DatabaseSync, path: string) {
  const { DatabaseSync } = trailSqlite();
  const routes = catalog.prepare("SELECT p.file AS file, p.session AS session FROM routes r JOIN packs p ON p.id = r.pack WHERE r.key = ? ORDER BY p.id")
    .all(trailRouteKey(path));
  for (const route of routes) {
    let pack: DatabaseSync;
    try { pack = new DatabaseSync(join(directory, "packs", String(route.file)), { readOnly: true }); } catch { continue; }
    try {
      const object = pack.prepare("SELECT mode, mtime_ms FROM objects WHERE key = ?").get(trailObjectKey(path, String(route.session)));
      if (object) return { mode: Number(object.mode) || 0o600, mtimeMs: Number(object.mtime_ms) };
    } catch { /* An unreadable pack describes nothing. */ } finally { pack.close(); }
  }
  return null;
}

/**
 * Make a blob loose again from whichever pack holds it: verified bytes, with the mode and
 * mtime the pack recorded. "present" if it is loose already; "missing" if no pack holds it.
 * The caller fsyncs `blobs/`.
 */
async function restoreLooseBlob(directory: string, catalog: DatabaseSync, store: ReturnType<typeof openTrailStore>, hash: string) {
  const path = trailPaths.blob(hash);
  const target = join(directory, path);
  if (existsSync(target)) return "present" as const;
  const bytes = store.readPacked(path);
  if (!bytes) return "missing" as const;
  const meta = packedObjectMeta(directory, catalog, path);
  mkdirSync(join(directory, "blobs"), { recursive: true, mode: 0o700 });
  const temporary = `${target}.${randomUUID()}.tmp`;
  const handle = await open(temporary, "wx", meta?.mode ?? 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  await chmod(temporary, meta?.mode ?? 0o600);
  if (meta) await utimes(temporary, meta.mtimeMs / 1000, meta.mtimeMs / 1000);
  // A writer may have re-created it meanwhile: the content address makes both copies identical.
  await rename(temporary, target);
  return "restored" as const;
}

const blobFolder = "blobs/";
const hashOf = (object: LooseObject) => object.path.slice(blobFolder.length);

/**
 * Blobs that an earlier pack removed, or was about to remove, when it was interrupted before
 * its re-check. Still loose and referenced by no loose file: removed now (against a verified
 * packed copy) and re-checked with this pack's own removals. Still needed, or with no packed
 * copy left: kept and settled.
 */
async function settleLeftoverPending(directory: string, refs: TrailRefs, report: TrailPackReport) {
  const leftover = refs.pending();
  if (!leftover.length) return;
  const store = openTrailStore(directory);
  try {
    const settled: string[] = []; const remove: string[] = [];
    for (const hash of leftover) {
      let loose: Buffer;
      try { loose = readFileSync(join(directory, trailPaths.blob(hash))); } catch (error) { if (missing(error)) continue; throw error; }
      if (refs.referrers(hash).length) { settled.push(hash); continue; }
      let packed: Buffer | null = null;
      try { packed = store.readPacked(trailPaths.blob(hash)); } catch { packed = null; }
      if (packed && trailSha256(packed).equals(trailSha256(loose))) remove.push(hash);
      else settled.push(hash);
    }
    refs.clearPending(settled);
    await concurrently(remove, 32, async (hash) => {
      try { await unlink(join(directory, trailPaths.blob(hash))); report.removedLoose += 1; } catch (error) { if (!missing(error)) throw error; }
    });
    if (remove.length) fsyncPath(join(directory, "blobs"));
  } finally { store.close(); }
}

/**
 * The re-check. Writers take no lock and skip a blob they find loose, so one that checked a
 * blob just before this pack removed it may record a reference to it now. After a pause,
 * refresh the index and write back every removed blob that a loose file references.
 */
async function recheckRemovedBlobs(directory: string, catalog: DatabaseSync, refs: TrailRefs, report: TrailPackReport, delayMs: number) {
  const pending = refs.pending();
  if (!pending.length) return false;
  if (delayMs > 0) await delay(delayMs);
  const store = openTrailStore(directory);
  try {
    refs.refresh(store);
    let restored = 0;
    for (const hash of pending) {
      if (!refs.referrers(hash).length) continue;
      const outcome = await restoreLooseBlob(directory, catalog, store, hash);
      if (outcome === "missing") throw new Error("TRAIL_PACK_RECHECK_MISSING"); // Pending stays; a rerun retries.
      if (outcome === "restored") restored += 1;
    }
    if (restored) fsyncPath(join(directory, "blobs"));
    report.recheckRestored += restored;
  } finally { store.close(); }
  refs.clearPending(pending);
  return true;
}

/**
 * Pack one session-chapter (`chapter`), the writer's own committed chapters
 * (`throughChapter`, writer_self only), or a whole finished session (neither).
 * Idempotent: objects already in a registered pack are verified and their loose
 * copies removed; nothing is packed twice by the same session. A blob that a loose
 * file of another session or unit references keeps its loose copy.
 *
 * `indexBudget` bounds the loose-reference refresh that must complete before any
 * removal; when it runs out, nothing is packed (`TRAIL_INDEX_INCOMPLETE`) and the
 * progress is kept for the next call. Unbounded by default.
 */
export async function packTrailSession(input: {
  directory: string; sessionId: string; chapter?: number; throughChapter?: number;
  authority: TrailPackAuthority; hooks?: TrailPackHooks; indexBudget?: TrailIndexBudget; recheckDelayMs?: number;
}): Promise<TrailPackReport> {
  const started = performance.now();
  const { directory, sessionId, hooks } = input;
  if (!sessionName.test(sessionId)) throw new Error("TRAIL_SESSION_ID_INVALID");
  if (input.chapter !== undefined && input.throughChapter !== undefined) throw new Error("TRAIL_PACK_SELECTION_INVALID");
  const whole = input.chapter === undefined && input.throughChapter === undefined;
  const writer = trailWriterState(directory, sessionId, input.authority.kind === "finished"
    ? { writerPidFile: input.authority.writerPidFile, sameHost: input.authority.sameHost } : {});
  if (input.authority.kind === "writer_self") {
    if (whole || writer.state !== "self" || auditSessionLocation().sessionId !== sessionId) throw new Error("TRAIL_PACK_NOT_SESSION_WRITER");
  } else if (writer.state !== "exited") {
    throw new Error(writer.state === "running" || writer.state === "self" ? "TRAIL_PACK_SESSION_LIVE" : `TRAIL_PACK_SESSION_STATE_UNKNOWN:${writer.reason}`);
  }
  const evidence = { ...writer.evidence, reason: writer.reason };
  const recheckDelay = input.recheckDelayMs ?? Number(process.env.TRAIL_PACK_RECHECK_MS ?? trailRecheckDelayMs);
  const report: TrailPackReport = { sessionId, evidence, packs: [], alreadyPacked: 0, removedLoose: 0, conflicts: [],
    unreadablePacks: [], keptShared: 0, keptSharedBytes: 0, recheckRestored: 0, index: null,
    milliseconds: { select: 0, write: 0, verify: 0, remove: 0, total: 0 } };
  await withTrailArchiveLock(directory, async () => {
    const catalog = openCatalogWriter(directory, report.unreadablePacks);
    let refs: TrailRefs | null = null;
    // Blobs kept loose so far, by hash. A later unit of the same pack may remove one.
    const kept = new Map<string, number>();
    try {
      let clock = performance.now();
      refs = openTrailRefs(directory);
      // No removal may rely on an index that has not seen every loose file.
      const indexer = openTrailStore(directory);
      try { report.index = refs.refresh(indexer, input.indexBudget); } finally { indexer.close(); }
      if (!report.index.complete) throw new Error("TRAIL_INDEX_INCOMPLETE");
      await settleLeftoverPending(directory, refs, report);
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
        let written: { id: number; file: string; digests: Map<string, Buffer> } | null = null;
        if (added.length) {
          const part = nextPart(directory, sessionId, unit.name);
          const { file, digests } = await writePack(directory, sessionId, unit, part, added, evidence, hooks);
          const registered = registerPack(catalog, directory, file);
          written = { id: registered.id, file, digests };
          report.packs.push({ file, chapter: unit.chapter, part, objects: registered.objects, rawBytes: registered.rawBytes, storedBytes: registered.storedBytes });
          await hooks?.step?.("catalog_registered");
        }
        report.milliseconds.write += performance.now() - clock;
        clock = performance.now();
        // Verify before delete: every object must read back from a fresh reader (catalog routes,
        // then unlisted packs) with the SHA-256 of the loose file as it is on disk now. This is
        // the only gate; a loose file that vanished meanwhile fails it.
        const verifier = openTrailStore(directory);
        try {
          for (const object of [...added, ...already]) {
            let packed: Buffer | null = null;
            try { packed = verifier.readPacked(object.path); } catch { packed = null; }
            let loose: Buffer | null = null;
            try { loose = readFileSync(join(directory, object.path)); } catch (error) { if (!missing(error)) throw error; }
            if (!packed || !loose || !trailSha256(packed).equals(trailSha256(loose))) throw new Error("TRAIL_PACK_VERIFY_FAILED");
          }
        } catch (error) {
          // Nothing of this unit was removed. The failed pack is retired only while every object
          // it holds is still loose with the bytes it was written from; otherwise it may be the
          // last copy of something, so it stays registered and a rerun converges.
          if (written && [...written.digests].every(([path, digest]) => looseMatches(directory, path, digest))) {
            unregisterPack(catalog, written.id, [...written.digests.keys()].map(trailRouteKey));
            try { unlinkSync(join(directory, "packs", written.file)); } catch { /* Reconcile drops it later. */ }
            report.packs.pop();
          }
          throw error;
        } finally { verifier.close(); }
        await hooks?.step?.("verified");
        report.milliseconds.verify += performance.now() - clock;
        clock = performance.now();
        const removable = [...added, ...already];
        const files = removable.filter((object) => !object.path.startsWith(blobFolder));
        // This unit's own session files leave with it; every other loose file still counts.
        const leaving = new Set(files.map((object) => basename(object.path)));
        const blobs = removable.filter((object) => {
          if (!object.path.startsWith(blobFolder)) return false;
          const needed = refs!.referrers(hashOf(object)).some((file) => file.session !== sessionId || !leaving.has(file.name));
          if (needed) kept.set(hashOf(object), object.size); else kept.delete(hashOf(object));
          return !needed;
        });
        const remove = (objects: LooseObject[]) => concurrently(objects, 32, async (object) => {
          try { await unlink(join(directory, object.path)); report.removedLoose += 1; } catch (error) { if (!missing(error)) throw error; }
        });
        // Recorded first, so an interruption leaves these blobs for the next pack to settle.
        refs.addPending(blobs.map(hashOf));
        // Session files before blobs: no loose file is ever left pointing at a removed blob.
        await remove(files);
        for (const parent of new Set(files.map((object) => join(directory, object.path, "..")))) fsyncPath(parent);
        refs.forgetFiles(sessionId, [...leaving]);
        await hooks?.step?.("loose_removing");
        await remove(blobs);
        if (blobs.length) fsyncPath(join(directory, "blobs"));
        report.alreadyPacked += already.length;
        await hooks?.step?.("loose_removed");
        report.milliseconds.remove += performance.now() - clock;
      }
      report.keptShared = kept.size;
      report.keptSharedBytes = [...kept.values()].reduce((sum, size) => sum + size, 0);
      clock = performance.now();
      if (await recheckRemovedBlobs(directory, catalog, refs, report, recheckDelay)) await hooks?.step?.("rechecked");
      report.milliseconds.remove += performance.now() - clock;
      if (whole) {
        for (const folder of [join(directory, "sessions", sessionId, "records"), join(directory, "sessions", sessionId)]) {
          try { rmdirSync(folder); } catch (error) { if (!missing(error) && (error as NodeJS.ErrnoException).code !== "ENOTEMPTY") throw error; }
        }
      }
    } finally { refs?.close(); catalog.close(); }
  });
  report.milliseconds.total = performance.now() - started;
  return report;
}

/**
 * Refresh the loose-reference index without packing (`--index`): a pack that follows
 * removes nothing until this has seen every loose file, so building it ahead of a run keeps
 * the first in-process seals from being skipped.
 */
export async function indexTrailReferences(directory: string) {
  return withTrailArchiveLock(directory, async () => {
    const refs = openTrailRefs(directory);
    const store = openTrailStore(directory);
    try { return { ...refs.refresh(store), ...refs.counts() }; } finally { store.close(); refs.close(); }
  });
}

/**
 * Restore the exact loose files (bytes, mode, mtime to the millisecond) of a session's packs,
 * then retire the packs. Then make loose again every blob that the session's loose files
 * reference and another session's pack holds, so the session reads completely as loose
 * files (`sharedRestored`). A referenced blob that no pack holds is reported, not invented.
 */
export async function unpackTrailSession(input: { directory: string; sessionId: string; chapter?: number | null; hooks?: TrailPackHooks }) {
  const { directory, sessionId, hooks } = input;
  if (!sessionName.test(sessionId)) throw new Error("TRAIL_SESSION_ID_INVALID");
  const writer = trailWriterState(directory, sessionId);
  if (writer.state === "running") throw new Error("TRAIL_UNPACK_SESSION_LIVE");
  const report = { sessionId, packs: [] as string[], restored: 0, alreadyLoose: 0, unreadablePacks: [] as string[],
    sharedRestored: 0, missingBlobs: [] as string[] };
  await withTrailArchiveLock(directory, async () => {
    const catalog = openCatalogWriter(directory, report.unreadablePacks);
    try {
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
      // Shared blobs stayed in the pack that sealed them first, often another session's.
      const store = openTrailStore(directory);
      try {
        const hashes = new Set<string>();
        const folder = join(directory, "sessions", sessionId);
        try { for (const hash of manifestReferences(readFileSync(join(folder, trailManifestName)))) hashes.add(hash); }
        catch (error) { if (!missing(error)) throw error; }
        for (const name of children(join(folder, "records"))) {
          if (!name.endsWith(".json") || name.startsWith(".")) continue;
          let bytes: Buffer;
          try { bytes = readFileSync(join(folder, "records", name)); } catch (error) { if (missing(error)) continue; throw error; }
          for (const hash of recordReferences(store, bytes)) hashes.add(hash);
        }
        for (const hash of hashes) {
          const outcome = await restoreLooseBlob(directory, catalog, store, hash);
          if (outcome === "restored") report.sharedRestored += 1;
          else if (outcome === "missing") report.missingBlobs.push(hash);
        }
        if (report.sharedRestored) fsyncPath(join(directory, "blobs"));
      } finally { store.close(); }
      await hooks?.step?.("references_restored");
    } finally { catalog.close(); }
    try { rmdirSync(join(directory, "packs", sessionId)); } catch { /* Other packs remain. */ }
  });
  return report;
}

/**
 * Rebuild the derived catalog from the self-describing pack files, under the archive
 * lock. An unreadable pack is skipped and reported; it stays on disk untouched.
 */
export function reindexTrailPacks(directory: string) {
  const release = lockTrailArchive(directory);
  try {
    sweepTemporaries(directory);
    const unreadablePacks: string[] = [];
    const registered = rebuildCatalog(directory, unreadablePacks);
    return { registered, unreadablePacks };
  } finally { release(); }
}

export type TrailRecompressReport = {
  sessionId: string;
  settings: { level: number; blockBytes: number };
  packs: Array<{ file: string; chapter: number | null; part: number; objects: number; rawBytes: number;
    storedBefore: number; storedAfter: number; milliseconds: number }>;
  /** Packs already written with these settings; left as they are. */
  alreadyRecompressed: string[];
  unreadablePacks: string[];
  storedBefore: number;
  storedAfter: number;
  milliseconds: number;
};

type ExpectedObject = { size: number; stored: Buffer | null; digest: Buffer; mode: number; mtimeMs: number };
/** Meta a recompression must carry over unchanged. */
const identityMeta = ["format", "session", "chapter", "part", "created_at", "evidence"] as const;

function packMeta(pack: DatabaseSync) {
  return Object.fromEntries(pack.prepare("SELECT key, value FROM meta").all().map((row) => [String(row.key), String(row.value)]));
}

/**
 * Every object of an old pack in storage order, each checked against the old index digest as
 * it is decoded. Fills `expected` with what the new pack must hold.
 */
function* oldPackObjects(pack: DatabaseSync, expected: Map<string, ExpectedObject>): Generator<PackObject> {
  const blocks = pack.prepare("SELECT data FROM blocks WHERE id = ?");
  let current = -1; let block = Buffer.alloc(0);
  for (const row of pack.prepare("SELECT key, block, offset, size, sha256, mode, mtime_ms FROM objects ORDER BY block, offset").all()) {
    if (Number(row.block) !== current) {
      current = Number(row.block);
      const data = blocks.get(current)?.data as Uint8Array | undefined;
      if (!data) throw new Error("TRAIL_RECOMPRESS_SOURCE_CORRUPT");
      try { block = zstdDecompressSync(Buffer.from(data.buffer, data.byteOffset, data.byteLength)); } catch { throw new Error("TRAIL_RECOMPRESS_SOURCE_CORRUPT"); }
    }
    const offset = Number(row.offset); const size = Number(row.size);
    const bytes = block.subarray(offset, offset + size);
    const key = Buffer.from(row.key as Uint8Array);
    const stored = row.sha256 ? Buffer.from(row.sha256 as Uint8Array) : null;
    const digest = stored ?? key;
    if (bytes.length !== size || !trailSha256(bytes).equals(digest)) throw new Error("TRAIL_RECOMPRESS_SOURCE_CORRUPT");
    const object = { size, stored, digest, mode: Number(row.mode), mtimeMs: Number(row.mtime_ms) };
    expected.set(key.toString("hex"), object);
    yield { key, bytes, sha256: stored, mode: object.mode, mtimeMs: object.mtimeMs };
  }
}

/**
 * Decode a recompressed pack on its own and compare it with the old one, object by object: the
 * same identity meta, the same key set, and for each key the same size, mode, mtime and stored
 * digest, with bytes whose SHA-256 is the old digest. Any difference is TRAIL_RECOMPRESS_VERIFY_FAILED.
 */
function compareRecompressedPack(path: string, oldMeta: Record<string, string>, expected: Map<string, ExpectedObject>) {
  const { DatabaseSync } = trailSqlite();
  const fail = () => new Error("TRAIL_RECOMPRESS_VERIFY_FAILED");
  let pack: DatabaseSync;
  try { pack = new DatabaseSync(path, { readOnly: true }); } catch { throw fail(); }
  try {
    const meta = packMeta(pack);
    if (identityMeta.some((key) => meta[key] !== oldMeta[key])) throw fail();
    const rows = pack.prepare("SELECT key, block, offset, size, sha256, mode, mtime_ms FROM objects ORDER BY block, offset").all();
    if (rows.length !== expected.size) throw fail(); // Keys are unique in both, so equal counts and all found is the same set.
    const blocks = pack.prepare("SELECT data FROM blocks WHERE id = ?");
    let current = -1; let block = Buffer.alloc(0);
    for (const row of rows) {
      const want = expected.get(Buffer.from(row.key as Uint8Array).toString("hex"));
      const stored = row.sha256 ? Buffer.from(row.sha256 as Uint8Array) : null;
      if (!want || Number(row.size) !== want.size || Number(row.mode) !== want.mode || Number(row.mtime_ms) !== want.mtimeMs
        || (stored === null) !== (want.stored === null) || (stored && !stored.equals(want.stored!))) throw fail();
      if (Number(row.block) !== current) {
        current = Number(row.block);
        const data = blocks.get(current)?.data as Uint8Array | undefined;
        if (!data) throw fail();
        // The reader's own decode: a plain zstd frame with default decoder limits.
        block = zstdDecompressSync(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
      }
      const bytes = block.subarray(Number(row.offset), Number(row.offset) + want.size);
      if (bytes.length !== want.size || !trailSha256(bytes).equals(want.digest)) throw fail();
    }
  } catch { throw fail(); } finally { pack.close(); }
}

function validSettings(settings: TrailPackSettings) {
  return Number.isInteger(settings.level) && settings.level >= 1 && settings.level <= 22
    && Number.isInteger(settings.blockBytes) && settings.blockBytes >= 4096 && settings.blockBytes <= trailPackMaxBlockBytes
    && Number.isInteger(settings.width) && settings.width >= 1;
}

/**
 * Rewrite a session's packs (or one chapter's) with larger blocks and a higher zstd level
 * (`trailRecompressSettings`), through the same rule as a seal: nothing is replaced until the
 * new copy is verified. A pack never changes after its rename, so every registered pack is
 * finished; a running writer only adds new packs. For each pack:
 *
 * 1. decode every object of the old pack and check it against the old index digest;
 * 2. write the same objects, in the same order and with the same keys, digests, modes and
 *    mtimes, into a temporary file beside it, and fsync it;
 * 3. decode the temporary file independently and compare it object by object with the old
 *    index. A difference removes the temporary file and changes nothing;
 * 4. keep a hard link to the old file, rename the new one over the name, fsync the folder,
 *    and replace the catalog row in one transaction;
 * 5. read every object back through a fresh reader. A failure puts the old file back.
 *
 * The pack keeps its name, `lotm-trail-pack-v1` format, identity meta and object set; only the
 * blocks change, so readers at any commit read it. A kill at any step leaves the name holding
 * the old pack or the verified new one; the next operation under the lock sweeps the temporary
 * and the link, and reconciles a catalog row left describing the old file. A pack already
 * written with these settings is skipped, so a rerun converges.
 */
export async function recompressTrailPacks(input: {
  directory: string; sessionId: string; chapter?: number | null; hooks?: TrailPackHooks; settings?: TrailPackSettings;
}): Promise<TrailRecompressReport> {
  const started = performance.now();
  const { directory, sessionId, hooks } = input;
  const settings = input.settings ?? trailRecompressSettings;
  if (!sessionName.test(sessionId)) throw new Error("TRAIL_SESSION_ID_INVALID");
  if (!validSettings(settings)) throw new Error("TRAIL_RECOMPRESS_SETTINGS_INVALID");
  const report: TrailRecompressReport = { sessionId, settings: { level: settings.level, blockBytes: settings.blockBytes },
    packs: [], alreadyRecompressed: [], unreadablePacks: [], storedBefore: 0, storedAfter: 0, milliseconds: 0 };
  await withTrailArchiveLock(directory, async () => {
    const catalog = openCatalogWriter(directory, report.unreadablePacks);
    const { DatabaseSync } = trailSqlite();
    try {
      const rows = catalog.prepare("SELECT id, file, chapter, part FROM packs WHERE session = ? ORDER BY chapter IS NULL, chapter, part").all(sessionId)
        .filter((row) => input.chapter === undefined || (row.chapter === null ? null : Number(row.chapter)) === input.chapter);
      for (const row of rows) {
        const clock = performance.now();
        const file = String(row.file);
        const packPath = join(directory, "packs", file);
        const folder = join(directory, "packs", sessionId);
        const name = basename(file);
        const storedBefore = statSync(packPath).size;
        const expected = new Map<string, ExpectedObject>();
        const temporary = join(folder, `.${name}.${randomUUID()}.tmp`);
        let rawBytes = 0;
        const old = new DatabaseSync(packPath, { readOnly: true });
        try {
          const oldMeta = packMeta(old);
          if (oldMeta.format !== trailPackFormat) throw new Error("TRAIL_PACK_FORMAT_UNKNOWN");
          if (oldMeta.level === String(settings.level) && oldMeta.block_bytes === String(settings.blockBytes)) {
            report.alreadyRecompressed.push(file);
            continue;
          }
          const carried = Object.fromEntries(Object.entries(oldMeta).filter(([key]) => !["codec", "level", "block_bytes", "node"].includes(key)));
          const meta = { ...carried, recompressed_at: new Date().toISOString(),
            recompressed_from: JSON.stringify({ level: Number(oldMeta.level), block_bytes: Number(oldMeta.block_bytes), stored_bytes: storedBefore }) };
          try {
            await writePackFile(temporary, meta, settings, oldPackObjects(old, expected));
            await hooks?.step?.("recompress_written");
            chmodSync(temporary, 0o600);
            fsyncPath(temporary);
            await hooks?.step?.("recompress_synced");
            compareRecompressedPack(temporary, oldMeta, expected);
            await hooks?.step?.("recompress_verified");
          } catch (error) {
            try { unlinkSync(temporary); } catch { /* Never created. */ }
            throw error;
          }
        } finally { old.close(); }
        for (const object of expected.values()) rawBytes += object.size;
        // The old file stays reachable until the new one has been read back through the catalog.
        const previous = join(folder, `.${name}.${randomUUID()}.replaced.tmp`);
        try {
          linkSync(packPath, previous);
          renameSync(temporary, packPath);
        } catch (error) {
          for (const path of [temporary, previous]) { try { unlinkSync(path); } catch { /* Not created, or already renamed. */ } }
          throw error;
        }
        fsyncPath(folder);
        await hooks?.step?.("recompress_replaced");
        const registered = replacePackRow(catalog, directory, Number(row.id), file);
        await hooks?.step?.("recompress_registered");
        const reader = openTrailStore(directory);
        try {
          for (const [key, object] of expected) {
            let bytes: Buffer | null = null;
            try { bytes = reader.readPacked(trailObjectPath(Buffer.from(key, "hex"), sessionId)); } catch { bytes = null; }
            if (!bytes || !trailSha256(bytes).equals(object.digest)) throw new Error("TRAIL_RECOMPRESS_VERIFY_FAILED");
          }
        } catch (error) {
          renameSync(previous, packPath);
          fsyncPath(folder);
          replacePackRow(catalog, directory, registered.id, file);
          throw error;
        } finally { reader.close(); }
        await hooks?.step?.("recompress_reader_verified");
        unlinkSync(previous);
        fsyncPath(folder);
        report.packs.push({ file, chapter: row.chapter === null ? null : Number(row.chapter), part: Number(row.part), objects: expected.size,
          rawBytes, storedBefore, storedAfter: registered.storedBytes, milliseconds: Math.round(performance.now() - clock) });
        report.storedBefore += storedBefore;
        report.storedAfter += registered.storedBytes;
      }
    } finally { catalog.close(); }
  });
  report.milliseconds = Math.round(performance.now() - started);
  return report;
}

/**
 * In-process seal after a chapter commits: the writer packs its own session's
 * loose records of chapters <= `throughChapter`, only when `TRAIL_PACK=1`
 * (opt-in). Unset or `0` keeps loose files. Fail-soft: a failed seal never fails a
 * committed chapter, and every loose file it removed was first verified in a
 * registered pack. It never waits for the archive lock: while another operation
 * holds it, the seal is skipped, and a later chapter's seal includes these chapters.
 * The loose-reference refresh gets `trailSealIndexBudgetMs` per seal; a cold index
 * that needs longer is built over several seals, each skipped (and kept) meanwhile.
 */
export async function sealAuditChapters(throughChapter: number, hooks?: TrailPackHooks,
  options: { indexBudget?: TrailIndexBudget; recheckDelayMs?: number } = {}) {
  if (process.env.TRAIL_PACK !== "1") return null;
  const location = auditSessionLocation();
  if (!location.enabled || !existsSync(join(location.directory, trailPaths.session(location.sessionId)))) return null;
  try {
    return await packTrailSession({ directory: location.directory, sessionId: location.sessionId, throughChapter,
      authority: { kind: "writer_self" }, hooks, indexBudget: options.indexBudget ?? { milliseconds: trailSealIndexBudgetMs },
      recheckDelayMs: options.recheckDelayMs });
  } catch (error) {
    const code = error instanceof Error && /^[A-Z_:a-z0-9]+$/.test(error.message) ? error.message : "TRAIL_PACK_FAILED";
    process.stderr.write(code === "TRAIL_PACK_BUSY"
      ? "MODEL_AUDIT_PACK_SKIPPED: TRAIL_PACK_BUSY; another pack, unpack or reindex holds the archive, and a later seal includes these chapters\n"
      : code === "TRAIL_INDEX_INCOMPLETE"
        ? "MODEL_AUDIT_PACK_SKIPPED: TRAIL_INDEX_INCOMPLETE; the loose-reference index is still being built (its progress is kept), and a later seal includes these chapters\n"
        : `MODEL_AUDIT_PACK_FAILED: ${code}; the trail remains readable\n`);
    return null;
  }
}
