// @ts-check
/**
 * The single read accessor for the private decision trail (`.data/model-audit/`
 * and exported bundles). It returns the exact bytes of a trail file whether the
 * file is still loose or has been sealed into a per-chapter pack.
 *
 * Plain ESM on purpose: TypeScript (tsx/vitest) and plain `node` scripts such
 * as `scripts/model-spend-ledger.mjs` import the same code. Types live in
 * `trail-store.d.mts`.
 *
 * Layout, relative to the trail directory:
 *   blobs/<sha256>                              content-addressed, shared by sessions
 *   sessions/<session>/session.json             process manifest (code snapshot refs)
 *   sessions/<session>/records/<record>.json    immutable records
 *   sessions/<session>/<request>.response.partial  interrupted stream capture
 *   packs/catalog.sqlite                        derived routing table (rebuildable)
 *   packs/<session>/<unit>.<part>.trailpack     self-describing SQLite pack
 *
 * A pack stores 1 MiB zstd-3 blocks (frame checksums on) and an index from a
 * compact object key to (block, offset, size, sha256, mode, mtime); a blob's
 * digest is its key unless its loose bytes did not match their name. The catalog
 * routes a 48-bit hash of the loose relative path to the packs that hold it.
 * Loose files are read first, so the writer's crash semantics are unchanged and
 * a pack only ever adds a second route to the same bytes. Packed bytes are
 * returned only after their SHA-256 matches the pack index.
 *
 * Read-only: this module never writes, repairs, or deletes trail state.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";

export const trailPackFormat = "lotm-trail-pack-v1";
export const trailPackExtension = ".trailpack";
export const trailCatalogName = "catalog.sqlite";

const hexHash = /^[0-9a-f]{64}$/;
const canonicalUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const safeName = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const BLOCK_CACHE_BYTES = 64 * 1024 * 1024;
const OPEN_PACK_LIMIT = 64;

/** Loose relative paths. Names are validated so a lookup can never leave the trail. */
export const trailPaths = {
  /** @param {string} hash */
  blob(hash) {
    if (!hexHash.test(hash)) throw new Error("TRAIL_BLOB_HASH_INVALID");
    return `blobs/${hash}`;
  },
  /** @param {string} sessionId */
  session(sessionId) { return `sessions/${name(sessionId)}/session.json`; },
  /** @param {string} sessionId @param {string} recordId */
  record(sessionId, recordId) { return `sessions/${name(sessionId)}/records/${name(recordId)}.json`; },
  /** @param {string} sessionId @param {string} requestId */
  partial(sessionId, requestId) { return `sessions/${name(sessionId)}/${name(requestId)}.response.partial`; },
};

/** @param {string} value */
function name(value) {
  if (!safeName.test(value) || value.includes("..")) throw new Error("TRAIL_NAME_INVALID");
  return value;
}

/** 48-bit routing key of a loose relative path (non-unique; packs confirm the exact path). */
export function trailRouteKey(/** @type {string} */ path) {
  return createHash("sha256").update(path).digest().readUIntBE(0, 6);
}

/**
 * Compact in-pack key for a loose relative path of `sessionId`'s pack.
 * Blob: the 32 hash bytes. Record: 0x01 + 16 UUID bytes. Manifest: 0x02.
 * Partial: 0x03 + 16 UUID bytes. Anything else (a non-canonical name): 0x04 + UTF-8 path.
 * @param {string} path @param {string} sessionId @returns {Buffer}
 */
export function trailObjectKey(path, sessionId) {
  if (path.startsWith("blobs/") && hexHash.test(path.slice(6))) return Buffer.from(path.slice(6), "hex");
  const prefix = `sessions/${sessionId}/`;
  if (path.startsWith(prefix)) {
    const rest = path.slice(prefix.length);
    if (rest === "session.json") return Buffer.from([2]);
    const record = /^records\/(.+)\.json$/.exec(rest);
    if (record && canonicalUuid.test(record[1])) return Buffer.concat([Buffer.from([1]), uuidBytes(record[1])]);
    const partial = /^(.+)\.response\.partial$/.exec(rest);
    if (partial && canonicalUuid.test(partial[1])) return Buffer.concat([Buffer.from([3]), uuidBytes(partial[1])]);
  }
  return Buffer.concat([Buffer.from([4]), Buffer.from(path, "utf8")]);
}

/** Inverse of trailObjectKey. @param {Uint8Array} key @param {string} sessionId */
export function trailObjectPath(key, sessionId) {
  const bytes = Buffer.from(key.buffer, key.byteOffset, key.byteLength);
  if (bytes.length === 32) return `blobs/${bytes.toString("hex")}`;
  switch (bytes[0]) {
    case 1: return `sessions/${sessionId}/records/${uuidString(bytes.subarray(1))}.json`;
    case 2: return `sessions/${sessionId}/session.json`;
    case 3: return `sessions/${sessionId}/${uuidString(bytes.subarray(1))}.response.partial`;
    case 4: return bytes.subarray(1).toString("utf8");
    default: throw new Error("TRAIL_PACK_KEY_INVALID");
  }
}

/** @param {string} value */
function uuidBytes(value) { return Buffer.from(value.replaceAll("-", ""), "hex"); }
/** @param {Buffer} bytes */
function uuidString(bytes) {
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** node:sqlite is loaded only when packs exist, so loose-only readers never see its experimental warning. */
export function trailSqlite() {
  const sqlite = process.getBuiltinModule?.("node:sqlite");
  if (!sqlite) throw new Error("TRAIL_PACK_SQLITE_UNAVAILABLE");
  return sqlite;
}

/** @param {Uint8Array} bytes */
export function trailSha256(bytes) { return createHash("sha256").update(bytes).digest(); }

/** @param {unknown} error */
function missing(error) {
  const code = /** @type {NodeJS.ErrnoException} */ (error)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/**
 * Open the read accessor for a trail directory (the live archive or an exported
 * bundle). Synchronous and cheap; pack handles open lazily and are cached.
 * @param {string} directory
 */
export function openTrailStore(directory) {
  const packsDirectory = join(directory, "packs");
  const catalogPath = join(packsDirectory, trailCatalogName);
  /** @type {import("node:sqlite").DatabaseSync | null} */
  let catalog = null;
  /** @type {Map<number, { db: import("node:sqlite").DatabaseSync, session: string, lookup: import("node:sqlite").StatementSync, block: import("node:sqlite").StatementSync, keys: import("node:sqlite").StatementSync, records: import("node:sqlite").StatementSync }>} */
  const packs = new Map();
  /** @type {Map<string, Buffer>} */
  const blocks = new Map();
  let cachedBytes = 0;

  function openCatalog() {
    if (catalog) return catalog;
    if (!existsSync(catalogPath)) {
      if (existsSync(packsDirectory) && unregisteredPacksExist()) throw new Error("TRAIL_CATALOG_MISSING");
      return null;
    }
    const { DatabaseSync } = trailSqlite();
    catalog = new DatabaseSync(catalogPath, { readOnly: true });
    catalog.exec("PRAGMA busy_timeout = 10000");
    return catalog;
  }

  function unregisteredPacksExist() {
    for (const entry of readdirSync(packsDirectory, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (readdirSync(join(packsDirectory, entry.name)).some((file) => file.endsWith(trailPackExtension))) return true;
    }
    return false;
  }

  /** @param {number} id @param {string} file @param {string} session */
  function openPack(id, file, session) {
    const cached = packs.get(id);
    if (cached) { packs.delete(id); packs.set(id, cached); return cached; }
    const path = join(packsDirectory, file);
    // An unpack retires the file before its catalog row; that stale row is a miss, not an error.
    if (!existsSync(path)) return null;
    const { DatabaseSync } = trailSqlite();
    let db;
    try { db = new DatabaseSync(path, { readOnly: true }); } catch { if (!existsSync(path)) return null; throw new Error("TRAIL_PACK_UNREADABLE"); }
    db.exec("PRAGMA busy_timeout = 10000");
    const pack = { db, session,
      lookup: db.prepare("SELECT key, block, offset, size, sha256 FROM objects WHERE key = ?"),
      block: db.prepare("SELECT data FROM blocks WHERE id = ?"),
      keys: db.prepare("SELECT key FROM objects WHERE key >= ? AND key < ? ORDER BY key"),
      // Record keys (0x01 canonical, 0x04 verbatim) in storage order, so each block is decoded once.
      records: db.prepare("SELECT key, block, offset, size, sha256 FROM objects WHERE (key >= x'01' AND key < x'02') OR (key >= x'04' AND key < x'05') ORDER BY block, offset") };
    packs.set(id, pack);
    if (packs.size > OPEN_PACK_LIMIT) {
      const [oldest, entry] = /** @type {[number, { db: import("node:sqlite").DatabaseSync }]} */ (packs.entries().next().value);
      packs.delete(oldest); entry.db.close();
      for (const key of [...blocks.keys()]) if (key.startsWith(`${oldest}:`)) dropBlock(key);
    }
    return pack;
  }

  /** @param {string} key */
  function dropBlock(key) {
    const bytes = blocks.get(key);
    if (bytes) { cachedBytes -= bytes.length; blocks.delete(key); }
  }

  /** @param {number} packId @param {NonNullable<ReturnType<typeof openPack>>} pack @param {number} id */
  function blockBytes(packId, pack, id) {
    const key = `${packId}:${id}`;
    const cached = blocks.get(key);
    if (cached) { blocks.delete(key); blocks.set(key, cached); return cached; }
    const row = pack.block.get(id);
    if (!row) return null;
    const data = /** @type {Uint8Array} */ (row.data);
    let bytes;
    try { bytes = zstdDecompressSync(Buffer.from(data.buffer, data.byteOffset, data.byteLength)); }
    catch { return null; } // A frame checksum failure is corruption, reported by the caller.
    blocks.set(key, bytes); cachedBytes += bytes.length;
    while (cachedBytes > BLOCK_CACHE_BYTES && blocks.size > 1) dropBlock(/** @type {string} */ (blocks.keys().next().value));
    return bytes;
  }

  /**
   * @param {number} packId @param {NonNullable<ReturnType<typeof openPack>>} pack @param {string} path
   * @returns {Buffer | null | "corrupt"}
   */
  function fromPack(packId, pack, path) {
    const row = pack.lookup.get(trailObjectKey(path, pack.session));
    return row ? objectBytes(packId, pack, row) : null;
  }

  /**
   * @param {number} packId @param {NonNullable<ReturnType<typeof openPack>>} pack
   * @param {Record<string, unknown>} row @returns {Buffer | "corrupt"}
   */
  function objectBytes(packId, pack, row) {
    const block = blockBytes(packId, pack, Number(row.block));
    const offset = Number(row.offset), size = Number(row.size);
    if (!block || offset + size > block.length) return "corrupt";
    const bytes = Buffer.from(block.subarray(offset, offset + size));
    // A null digest means the key is the blob's SHA-256 (the writer's content address).
    const expected = /** @type {Uint8Array} */ (row.sha256 ?? row.key);
    return trailSha256(bytes).equals(expected) ? bytes : "corrupt";
  }

  /** @type {Map<string, import("node:sqlite").StatementSync>} */
  const statements = new Map();
  /** @param {import("node:sqlite").DatabaseSync} db @param {string} sql */
  function statement(db, sql) {
    let prepared = statements.get(sql);
    if (!prepared) { prepared = db.prepare(sql); statements.set(sql, prepared); }
    return prepared;
  }

  /** @param {string} path */
  function candidates(path) {
    const db = openCatalog();
    if (!db) return [];
    return /** @type {Array<{ id: number, file: string, session: string }>} */ (/** @type {unknown} */ (statement(db,
      "SELECT p.id AS id, p.file AS file, p.session AS session FROM routes r JOIN packs p ON p.id = r.pack WHERE r.key = ? ORDER BY p.id",
    ).all(trailRouteKey(path))));
  }

  /** Exact bytes of a loose relative path from packs only, or null. Throws on corruption. @param {string} path */
  function readPacked(path) {
    let corrupt = false;
    for (const candidate of candidates(path)) {
      const pack = openPack(candidate.id, candidate.file, candidate.session);
      if (!pack) continue;
      const bytes = fromPack(candidate.id, pack, path);
      if (bytes === "corrupt") { corrupt = true; continue; }
      if (bytes) return bytes;
    }
    if (corrupt) throw new Error("TRAIL_PACK_OBJECT_CORRUPT");
    return null;
  }

  /** Exact bytes of a loose relative path, loose file first. @param {string} path */
  function readFile(path) {
    try { return readFileSync(join(directory, path)); } catch (error) { if (!missing(error)) throw error; }
    return readPacked(path);
  }

  /** @param {string} sessionId */
  function sessionPacks(sessionId) {
    const db = openCatalog();
    if (!db) return [];
    return /** @type {Array<{ id: number, file: string, session: string, chapter: number | null, part: number }>} */ (/** @type {unknown} */ (statement(db,
      "SELECT id, file, session, chapter, part FROM packs WHERE session = ? ORDER BY chapter IS NULL, chapter, part, id",
    ).all(sessionId)));
  }

  /** @param {string} path */
  function looseChildren(path) {
    try { return readdirSync(join(directory, path)); } catch (error) { if (missing(error)) return []; throw error; }
  }

  return {
    directory,
    /** @param {string} hash */
    readBlob(hash) { return readFile(trailPaths.blob(hash)); },
    /** @param {string} sessionId */
    readSessionManifest(sessionId) { return readFile(trailPaths.session(sessionId)); },
    /** @param {string} sessionId @param {string} recordId */
    readRecord(sessionId, recordId) { return readFile(trailPaths.record(sessionId, recordId)); },
    /** @param {string} sessionId @param {string} requestId */
    readPartialResponse(sessionId, requestId) { return readFile(trailPaths.partial(sessionId, requestId)); },
    listSessions() {
      const names = new Set(looseChildren("sessions").filter((entry) => !entry.startsWith(".")));
      const db = openCatalog();
      if (db) for (const row of statement(db, "SELECT DISTINCT session FROM packs").all()) names.add(String(row.session));
      return [...names].sort();
    },
    /** Record IDs (file names without `.json`), loose and packed, sorted. @param {string} sessionId */
    listRecordIds(sessionId) {
      const prefix = `sessions/${name(sessionId)}/records/`;
      const ids = new Set(looseChildren(prefix).filter((entry) => entry.endsWith(".json")).map((entry) => entry.slice(0, -5)));
      for (const row of sessionPacks(sessionId)) {
        const pack = openPack(row.id, row.file, row.session);
        if (!pack) continue;
        // Record keys start with 0x01 (canonical) or 0x04 (verbatim path); a 32-byte blob
        // key can share that first byte, so every key is decoded before it is trusted.
        for (const [lower, upper] of [[1, 2], [4, 5]]) {
          for (const entry of pack.keys.all(Buffer.from([lower]), Buffer.from([upper]))) {
            const path = trailObjectPath(/** @type {Uint8Array} */ (entry.key), sessionId);
            if (path.startsWith(prefix) && path.endsWith(".json") && !path.slice(prefix.length).includes("/")) ids.add(path.slice(prefix.length, -5));
          }
        }
      }
      return [...ids].sort();
    },
    /**
     * Every record of one session with its exact bytes, sorted by ID. Packed records are
     * read in storage order (one decode per block) rather than one lookup per record.
     * @param {string} sessionId
     */
    readSessionRecords(sessionId) {
      const prefix = `sessions/${name(sessionId)}/records/`;
      /** @type {Map<string, Buffer>} */
      const records = new Map();
      for (const entry of looseChildren(prefix)) {
        if (!entry.endsWith(".json")) continue;
        try { records.set(entry.slice(0, -5), readFileSync(join(directory, prefix, entry))); }
        catch (error) { if (!missing(error)) throw error; } // Sealed meanwhile: its pack is registered first.
      }
      for (const row of sessionPacks(sessionId)) {
        const pack = openPack(row.id, row.file, row.session);
        if (!pack) continue;
        for (const object of pack.records.all()) {
          const path = trailObjectPath(/** @type {Uint8Array} */ (object.key), sessionId);
          if (!path.startsWith(prefix) || !path.endsWith(".json") || path.slice(prefix.length).includes("/")) continue;
          const id = path.slice(prefix.length, -5);
          if (records.has(id)) continue;
          const bytes = objectBytes(row.id, pack, object);
          if (bytes === "corrupt") throw new Error("TRAIL_PACK_OBJECT_CORRUPT");
          records.set(id, bytes);
        }
      }
      return [...records].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)).map(([id, bytes]) => ({ id, bytes }));
    },
    hasCaptureIncompleteMarker() { return existsSync(join(directory, "capture-incomplete")); },
    readFile,
    readPacked,
    sessionPacks,
    close() {
      for (const pack of packs.values()) pack.db.close();
      packs.clear(); blocks.clear(); cachedBytes = 0;
      statements.clear(); catalog?.close(); catalog = null;
    },
  };
}

/** @type {Map<string, ReturnType<typeof openTrailStore>>} */
const blobStores = new Map();

/**
 * Drop-in for the model-call memo's `readAuditBlob(hash, directory)` contract:
 * the bytes of `blobs/<hash>`, loose or packed, only when their SHA-256 is
 * `hash`. An invalid name, a missing object, or corruption is null (a miss),
 * never an error. One store per directory stays open for the process.
 * @param {string} hash @param {string} directory @returns {Buffer | null}
 */
export function readTrailBlob(hash, directory) {
  if (typeof hash !== "string" || !hexHash.test(hash)) return null;
  const path = trailPaths.blob(hash);
  try {
    const loose = readFileSync(join(directory, path));
    if (trailSha256(loose).toString("hex") === hash) return loose;
  } catch { /* Sealed, never written, or unreadable: the packs decide. */ }
  let store = blobStores.get(directory);
  if (!store) { store = openTrailStore(directory); blobStores.set(directory, store); }
  try {
    const packed = store.readPacked(path);
    return packed && trailSha256(packed).toString("hex") === hash ? packed : null;
  } catch { return null; }
}
