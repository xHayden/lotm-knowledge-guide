/** Types for trail-store.mjs, the single read accessor of the private decision trail. */
export declare const trailPackFormat: "lotm-trail-pack-v1";
export declare const trailPackExtension: ".trailpack";
export declare const trailCatalogName: "catalog.sqlite";

export declare const trailPaths: {
  blob(hash: string): string;
  session(sessionId: string): string;
  record(sessionId: string, recordId: string): string;
  partial(sessionId: string, requestId: string): string;
};

export declare function trailRouteKey(path: string): number;
export declare function trailObjectKey(path: string, sessionId: string): Buffer;
export declare function trailObjectPath(key: Uint8Array, sessionId: string): string;
export declare function trailSqlite(): typeof import("node:sqlite");
export declare function trailSha256(bytes: Uint8Array): Buffer;

/** A pack of one session. `id` is its catalog row, or null for a pack file the catalog does not list (probed directly). */
export type TrailSessionPack = { id: number | null; file: string; session: string; chapter: number | null; part: number };

export type TrailStore = {
  readonly directory: string;
  /** Exact bytes of `blobs/<hash>`, loose or packed; null when unavailable. */
  readBlob(hash: string): Buffer | null;
  /** Exact bytes of `sessions/<id>/session.json`; null when unavailable. */
  readSessionManifest(sessionId: string): Buffer | null;
  /** Exact bytes of `sessions/<session>/records/<record>.json`; null when unavailable. */
  readRecord(sessionId: string, recordId: string): Buffer | null;
  /** Exact bytes of an interrupted stream capture; null when none was retained. */
  readPartialResponse(sessionId: string, requestId: string): Buffer | null;
  /** Loose and packed session directory names, sorted. Callers validate IDs. */
  listSessions(): string[];
  /** Loose and packed record IDs of one session, sorted. */
  listRecordIds(sessionId: string): string[];
  /** Every record of one session with exact bytes, sorted by ID; packed ones are read in storage order. */
  readSessionRecords(sessionId: string): Array<{ id: string; bytes: Buffer }>;
  /** The archive-level `capture-incomplete` marker (always loose). */
  hasCaptureIncompleteMarker(): boolean;
  /** Exact bytes of any loose relative path: the loose file first, then packs. */
  readFile(relativePath: string): Buffer | null;
  /**
   * Exact bytes from packs only (used to verify a pack before loose files are removed):
   * catalog routes first, then every pack file the catalog does not list. Throws
   * `TRAIL_PACK_OBJECT_CORRUPT` or `TRAIL_PACK_UNREADABLE` when a miss cannot be ruled out.
   */
  readPacked(relativePath: string): Buffer | null;
  /** Listed and unlisted packs of one session, ordered by chapter then part (session remainder last). */
  sessionPacks(sessionId: string): TrailSessionPack[];
  /** Close cached SQLite handles. The store remains usable and reopens lazily. */
  close(): void;
};

/**
 * Open the read accessor for a trail directory (the live archive or an exported
 * bundle). Loose files are read first; packed bytes are SHA-256 verified before
 * they are returned, and corruption throws `TRAIL_PACK_OBJECT_CORRUPT`. The
 * catalog only routes: a pack file it does not list is probed directly, and a
 * catalog replaced on disk is reopened.
 */
export declare function openTrailStore(directory: string): TrailStore;

/**
 * Drop-in for the model-call memo's `readAuditBlob(hash, directory)`: bytes of
 * `blobs/<hash>`, loose or packed, only when their SHA-256 is `hash`; null for an
 * invalid name, a missing object, or corruption. Never throws. Memo response
 * blobs are trail `response.raw` blobs, so sealing packs them: `readAuditBlob`
 * must delegate here before or with the request-memo merge.
 */
export declare function readTrailBlob(hash: string, directory: string): Buffer | null;
