/**
 * The loose-reference index of the private decision trail (`packs/loose-refs.sqlite`).
 *
 * A pack may remove the loose copy of a blob only while no loose file of any session
 * references it. Blobs are shared across sessions, and tools at older commits read
 * `blobs/` and `sessions/` directly, so a session that is still loose must stay
 * readable as loose files. This index answers "which loose files reference this blob?"
 * without rereading the archive on every seal.
 *
 * It is derived from the loose files and can be deleted at any time; the next pack or
 * seal rebuilds it, a bounded amount per seal. Freshness is mechanical. A record file
 * never changes once renamed into place, so each file is read once, by name. A session
 * whose signature (inode, size and nanosecond mtime of its records folder and manifest)
 * matches its last complete scan is not listed again. The signature is taken before the
 * listing, so a file added during a scan changes it for the next one.
 *
 * Links are exactly those a pack follows: a record's payload, a response payload's raw
 * body, and the manifest's code files. Only pack, unpack and the seal use the index,
 * under the archive lock; readers never do. The writer (`audit.ts`) is unchanged.
 */
import { existsSync, readFileSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openTrailStore, trailSqlite } from "./trail-store.mjs";

export const trailRefsName = "loose-refs.sqlite";
/** Index schema version (`PRAGMA user_version`). Any other version is discarded and rebuilt. */
const refsVersion = 1;
const hexHash = /^[0-9a-f]{64}$/;
const sessionName = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The manifest's row name; record rows are their file names (`<uuid>.json`). */
export const trailManifestName = "session.json";
/** Files read per transaction during a scan; progress is committed batch by batch. */
const batchFiles = 500;

type Store = ReturnType<typeof openTrailStore>;
/** Bounds one refresh. A cold build may take several; each resumes where the last stopped. */
export type TrailIndexBudget = { milliseconds?: number; files?: number };
export type TrailIndexProgress = { complete: boolean; read: number; milliseconds: number };

function missing(error: unknown) {
  const code = (error as NodeJS.ErrnoException)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

function children(path: string) {
  try { return readdirSync(path); } catch (error) { if (missing(error)) return []; throw error; }
}

/** Mechanical blob links of a manifest's `code` value: every `{hash, bytes}` reference. */
export function codeReferences(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  const ref = value as { hash?: unknown; bytes?: unknown };
  if (typeof ref.hash === "string" && hexHash.test(ref.hash) && Number.isInteger(ref.bytes) && (ref.bytes as number) >= 0) return [ref.hash];
  return Object.values(value).flatMap(codeReferences);
}

export function manifestReferences(bytes: Buffer): string[] {
  let code: unknown = null;
  try { code = JSON.parse(bytes.toString("utf8")).code; } catch { /* Kept exactly; no code links followed. */ }
  return codeReferences(code);
}

/**
 * Blobs a record file links: its payload and, for a response, the payload's raw body. A
 * payload the reader cannot rule out (an unreadable pack) throws: an index that might miss
 * a link must not authorize a removal.
 */
export function recordReferences(store: Store, bytes: Buffer): string[] {
  let record: { type?: unknown; payload?: { hash?: unknown } } | null = null;
  try { record = JSON.parse(bytes.toString("utf8")); } catch { return []; }
  const payload = record?.payload?.hash;
  if (typeof payload !== "string" || !hexHash.test(payload)) return [];
  if (record?.type !== "response") return [payload];
  let raw: unknown = null;
  const body = store.readBlob(payload);
  try { raw = JSON.parse(body?.toString("utf8") ?? "null")?.raw?.hash; } catch { /* An unparseable payload links nothing further. */ }
  return typeof raw === "string" && hexHash.test(raw) ? [payload, raw] : [payload];
}

function signature(path: string) {
  try {
    const stat = statSync(path, { bigint: true });
    return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}`;
  } catch (error) { if (missing(error)) return "-"; throw error; }
}

function packHashes(hashes: string[]) { return Buffer.concat(hashes.map((hash) => Buffer.from(hash, "hex"))); }

function unpackHashes(bytes: Uint8Array) {
  const hashes: Buffer[] = [];
  for (let offset = 0; offset + 32 <= bytes.length; offset += 32) hashes.push(Buffer.from(bytes.subarray(offset, offset + 32)));
  return hashes;
}

function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try { const result = run(); db.exec("COMMIT"); return result; } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function schema(db: DatabaseSync) {
  db.exec("PRAGMA busy_timeout = 10000");
  // Takes effect only on a new, empty file: rows of packed sessions are deleted, and their pages go back to the filesystem.
  db.exec("PRAGMA auto_vacuum = INCREMENTAL");
  db.exec(`CREATE TABLE IF NOT EXISTS sessions(session TEXT PRIMARY KEY, signature TEXT NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS files(id INTEGER PRIMARY KEY, session TEXT NOT NULL, name TEXT NOT NULL, hashes BLOB NOT NULL, UNIQUE(session, name));
    CREATE TABLE IF NOT EXISTS refs(hash BLOB NOT NULL, file INTEGER NOT NULL, PRIMARY KEY(hash, file)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS pending(hash BLOB PRIMARY KEY) WITHOUT ROWID;`);
  db.exec(`PRAGMA user_version = ${refsVersion}`);
}

/** Open (or create) the index. A damaged or other-version file is derived data: it is discarded and rebuilt. */
function openIndex(directory: string): DatabaseSync {
  const path = join(directory, "packs", trailRefsName);
  const { DatabaseSync } = trailSqlite();
  if (existsSync(path)) {
    try {
      // Writable, so SQLite rolls back a transaction that a killed packer left in the journal.
      const db = new DatabaseSync(path);
      try {
        const version = Number(db.prepare("PRAGMA user_version").get()!.user_version);
        if (version === refsVersion) { schema(db); return db; }
      } catch { /* Unreadable: rebuilt below. */ }
      db.close();
    } catch { /* Unopenable: rebuilt below. */ }
    for (const suffix of ["", "-journal", "-wal", "-shm"]) {
      try { unlinkSync(`${path}${suffix}`); } catch (error) { if (!missing(error)) throw error; }
    }
  }
  const db = new DatabaseSync(path);
  try { schema(db); } catch (error) { db.close(); throw error; }
  return db;
}

/** The index, open for one operation under the archive lock. */
export function openTrailRefs(directory: string) {
  const db = openIndex(directory);
  const sessionsFolder = join(directory, "sessions");
  const dropRef = db.prepare("DELETE FROM refs WHERE hash = ? AND file = ?");
  const dropFile = db.prepare("DELETE FROM files WHERE id = ?");
  const forgetFile = (id: number, hashes: Uint8Array) => {
    for (const hash of unpackHashes(hashes)) dropRef.run(hash, id);
    dropFile.run(id);
  };
  const forgetSession = (session: string) => transaction(db, () => {
    for (const row of db.prepare("SELECT id, hashes FROM files WHERE session = ?").all(session)) forgetFile(Number(row.id), row.hashes as Uint8Array);
    db.prepare("DELETE FROM sessions WHERE session = ?").run(session);
  });

  return {
    /**
     * Bring the index up to date with the loose files. Committed batch by batch, so a refresh
     * that runs out of budget (or is killed) resumes where it stopped. `complete` is true only
     * when every session folder on disk matches its last complete scan.
     */
    refresh(store: Store, budget: TrailIndexBudget = {}): TrailIndexProgress {
      const started = performance.now();
      let read = 0;
      const exhausted = () => (budget.files !== undefined && read >= budget.files)
        || (budget.milliseconds !== undefined && performance.now() - started >= budget.milliseconds);
      const progress = (complete: boolean) => ({ complete, read, milliseconds: Math.round(performance.now() - started) });
      const onDisk = children(sessionsFolder).filter((name) => sessionName.test(name)).sort();
      const present = new Set(onDisk);
      // Sessions removed from disk (sealed whole, or deleted), including ones never fully scanned.
      const known = new Set([
        ...db.prepare("SELECT session FROM sessions").all().map((row) => String(row.session)),
        ...db.prepare("SELECT DISTINCT session FROM files").all().map((row) => String(row.session)),
      ]);
      for (const session of known) if (!present.has(session)) forgetSession(session);
      const scanned = new Map(db.prepare("SELECT session, signature FROM sessions").all().map((row) => [String(row.session), String(row.signature)]));
      const insertFile = db.prepare("INSERT INTO files(session, name, hashes) VALUES (?, ?, ?)");
      const insertRef = db.prepare("INSERT OR IGNORE INTO refs(hash, file) VALUES (?, ?)");
      for (const session of onDisk) {
        const folder = join(sessionsFolder, session);
        // Taken before listing: a file added after this point changes the signature again.
        const current = `${signature(join(folder, "records"))}|${signature(join(folder, trailManifestName))}`;
        if (scanned.get(session) === current) continue;
        if (exhausted()) return progress(false);
        const names = children(join(folder, "records")).filter((name) => name.endsWith(".json") && !name.startsWith("."));
        const listed = new Set(names);
        const indexed = new Map(db.prepare("SELECT id, name, hashes FROM files WHERE session = ?").all(session)
          .map((row) => [String(row.name), { id: Number(row.id), hashes: row.hashes as Uint8Array }]));
        transaction(db, () => {
          for (const [name, row] of indexed) if (name === trailManifestName || !listed.has(name)) forgetFile(row.id, row.hashes);
        });
        const add = (name: string, hashes: string[]) => {
          const id = Number(insertFile.run(session, name, packHashes(hashes)).lastInsertRowid);
          for (const hash of hashes) insertRef.run(Buffer.from(hash, "hex"), id);
        };
        // The manifest is re-read on every rescan: one file, and it is the only one that could be rewritten.
        let manifest: Buffer | null = null;
        try { manifest = readFileSync(join(folder, trailManifestName)); } catch (error) { if (!missing(error)) throw error; }
        if (manifest) transaction(db, () => add(trailManifestName, [...new Set(manifestReferences(manifest))]));
        const pending = names.filter((name) => !indexed.has(name));
        for (let start = 0; start < pending.length; start += batchFiles) {
          if (exhausted()) return progress(false);
          const batch: Array<{ name: string; hashes: string[] }> = [];
          for (const name of pending.slice(start, start + batchFiles)) {
            let bytes: Buffer;
            try { bytes = readFileSync(join(folder, "records", name)); } catch (error) { if (missing(error)) continue; throw error; }
            batch.push({ name, hashes: [...new Set(recordReferences(store, bytes))] });
          }
          transaction(db, () => { for (const file of batch) add(file.name, file.hashes); });
          read += batch.length;
        }
        db.prepare("INSERT INTO sessions(session, signature) VALUES (?, ?) ON CONFLICT(session) DO UPDATE SET signature = excluded.signature").run(session, current);
      }
      return progress(true);
    },
    /** Loose files that reference `hash` (as of the last refresh). */
    referrers(hash: string): Array<{ session: string; name: string }> {
      return db.prepare("SELECT f.session AS session, f.name AS name FROM refs r JOIN files f ON f.id = r.file WHERE r.hash = ?")
        .all(Buffer.from(hash, "hex")).map((row) => ({ session: String(row.session), name: String(row.name) }));
    },
    /** Drop files this operation removed itself, so later units of the same pack do not count them. */
    forgetFiles(session: string, names: string[]) {
      transaction(db, () => {
        const find = db.prepare("SELECT id, hashes FROM files WHERE session = ? AND name = ?");
        for (const name of names) { const row = find.get(session, name); if (row) forgetFile(Number(row.id), row.hashes as Uint8Array); }
      });
    },
    /**
     * Blobs whose loose copy a pack removed, or is about to remove, and has not yet re-checked
     * against writers that take no lock. Written before the removal, cleared after the re-check:
     * an interrupted pack leaves them for the next one.
     */
    addPending(hashes: string[]) { transaction(db, () => { const add = db.prepare("INSERT OR IGNORE INTO pending(hash) VALUES (?)"); for (const hash of hashes) add.run(Buffer.from(hash, "hex")); }); },
    pending(): string[] { return db.prepare("SELECT hash FROM pending").all().map((row) => Buffer.from(row.hash as Uint8Array).toString("hex")); },
    clearPending(hashes: string[]) { transaction(db, () => { const drop = db.prepare("DELETE FROM pending WHERE hash = ?"); for (const hash of hashes) drop.run(Buffer.from(hash, "hex")); }); },
    counts() {
      return { files: Number(db.prepare("SELECT count(*) AS n FROM files").get()!.n), refs: Number(db.prepare("SELECT count(*) AS n FROM refs").get()!.n),
        sessions: Number(db.prepare("SELECT count(*) AS n FROM sessions").get()!.n), pending: Number(db.prepare("SELECT count(*) AS n FROM pending").get()!.n) };
    },
    close() {
      // Best effort: a failed vacuum must not mask the error that ended the operation.
      try { db.exec("PRAGMA incremental_vacuum"); } catch { /* A later close returns the pages. */ } finally { db.close(); }
    },
  };
}

export type TrailRefs = ReturnType<typeof openTrailRefs>;
