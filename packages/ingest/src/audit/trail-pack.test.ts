import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import fc from "fast-check";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { constants as zlib, zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { auditRecord, auditScope, auditWriterIdentity } from "@lotm/llm/audit";
import { exportAuditBundle, listAuditSessions, reconstructAuditRequest, verifyAuditBundle } from "@lotm/llm/audit-bundle";
import { openTrailStore, readTrailBlob, trailSqlite } from "@lotm/llm/trail-store";
import {
  indexTrailReferences, packTrailSession, recompressTrailPacks, reindexTrailPacks, sealAuditChapters, trailRecompressSettings,
  trailWriterState, unpackTrailSession, type TrailPackStep, type TrailRecompressStep, type TrailUnpackStep,
} from "@lotm/llm/trail-pack";

// Every byte below is invented test content; no source or model output is used.
// No pause before the post-removal re-check; the race tests drive writers through hooks instead.
process.env.TRAIL_PACK_RECHECK_MS = "0";
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const temporary: string[] = [];
const children: ChildProcess[] = [];
afterEach(() => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
  for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function scratch() {
  const root = mkdtempSync(join(tmpdir(), "lotm-trail-pack-"));
  temporary.push(root);
  return root;
}

/** A pid that has certainly exited: a child that ran to completion and was reaped. */
function exitedPid() {
  const pid = spawnSync(process.execPath, ["-e", ""]).pid;
  if (!pid) throw new Error("no pid");
  return pid;
}

function livePid() {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  children.push(child);
  return child.pid!;
}

type FixtureRecord = { chapter: number | null; type: string; payload: Uint8Array; raw?: Uint8Array; partial?: Uint8Array };
type Writer = { pid: number; host: string } | null;

/** Write a loose trail exactly as the writer lays it out (records -> payload blobs -> raw blobs). */
function writeSession(directory: string, records: FixtureRecord[], writer: Writer, sessionId = randomUUID(),
  code: Uint8Array = Buffer.from(`export const invented = "${sessionId}";\n`)) {
  const session = join(directory, "sessions", sessionId);
  mkdirSync(join(session, "records"), { recursive: true, mode: 0o700 });
  mkdirSync(join(directory, "blobs"), { recursive: true, mode: 0o700 });
  const blob = (bytes: Uint8Array) => {
    const hash = sha(bytes);
    const path = join(directory, "blobs", hash);
    if (!existsSync(path)) writeFileSync(path, bytes, { mode: 0o600 });
    return { hash, bytes: bytes.length };
  };
  const content = blob(code);
  writeFileSync(join(session, "session.json"), JSON.stringify({ format: "lotm-decision-trail-v1", sessionId,
    startedAt: new Date().toISOString(), node: process.version, ...(writer ? { writer } : {}),
    code: { revision: "invented", files: [{ path: "invented.ts", content }] } }), { mode: 0o600 });
  const ids: string[] = [];
  records.forEach((record, sequence) => {
    const id = randomUUID();
    ids.push(id);
    let payload: { hash: string; bytes: number };
    if (record.type === "response") {
      const raw = blob(record.raw ?? new Uint8Array());
      payload = blob(Buffer.from(JSON.stringify({ requestId: id, status: 200, complete: true, raw })));
    } else payload = blob(record.payload);
    writeFileSync(join(session, "records", `${id}.json`), JSON.stringify({ format: "lotm-decision-trail-v1", id, sequence,
      parentId: null, context: record.chapter === null ? {} : { chapter: record.chapter }, at: new Date().toISOString(),
      type: record.type, payload }), { mode: 0o600 });
    if (record.partial) writeFileSync(join(session, `${id}.response.partial`), record.partial, { mode: 0o600 });
  });
  return { sessionId, ids };
}

/** Every loose file outside packs/: relative path -> bytes, mode and mtime. */
function looseTree(directory: string) {
  const files = new Map<string, { bytes: Buffer; mode: number; mtimeMs: number }>();
  const walk = (relative: string) => {
    for (const entry of readdirSync(join(directory, relative), { withFileTypes: true })) {
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (path === "packs") continue;
      if (entry.isDirectory()) walk(path);
      else {
        const stat = statSync(join(directory, path));
        files.set(path, { bytes: readFileSync(join(directory, path)), mode: stat.mode & 0o777, mtimeMs: Math.round(stat.mtimeMs) });
      }
    }
  };
  walk("");
  return files;
}

function expectReadable(directory: string, expected: Map<string, { bytes: Buffer }>) {
  const store = openTrailStore(directory);
  try {
    for (const [path, file] of expected) {
      const bytes = store.readFile(path);
      expect(bytes, path).not.toBeNull();
      expect(sha(bytes!), path).toBe(sha(file.bytes));
    }
  } finally { store.close(); }
}

const objectBytes = fc.uint8Array({ minLength: 0, maxLength: 3000 });
const fixtureRecord = fc.record({
  chapter: fc.option(fc.integer({ min: 0, max: 3 }), { nil: null }),
  type: fc.constantFrom("request", "response", "operation_start", "operation_succeeded"),
  payload: objectBytes,
  raw: objectBytes,
  partial: fc.option(objectBytes, { nil: undefined }),
});

describe("decision trail packs", { timeout: 120_000 }, () => {
  it("round-trips random objects: every packed object reads back byte-identical", async () => {
    await fc.assert(fc.asyncProperty(fc.array(fixtureRecord, { minLength: 1, maxLength: 40 }), fc.boolean(), async (records, byChapter) => {
      const directory = join(scratch(), "trail");
      const { sessionId } = writeSession(directory, records, { pid: exitedPid(), host: auditWriterIdentity().host });
      const before = looseTree(directory);
      if (byChapter) {
        for (const chapter of [0, 1, 2, 3]) await packTrailSession({ directory, sessionId, chapter, authority: { kind: "finished" } });
      }
      const report = await packTrailSession({ directory, sessionId, authority: { kind: "finished" } });
      expect(report.conflicts).toEqual([]);
      expect([...looseTree(directory).keys()]).toEqual([]); // Whole session sealed: no loose file left.
      expectReadable(directory, before);
      // Idempotent: a second run is a no-op.
      const again = await packTrailSession({ directory, sessionId, authority: { kind: "finished" } });
      expect(again.packs).toEqual([]);
      expect(again.removedLoose).toBe(0);
    }), { numRuns: 12 });
  });

  it("keeps an object larger than a block in its own block and reads it exactly", async () => {
    const directory = join(scratch(), "trail");
    const large = Buffer.alloc((1 << 20) + 12345);
    for (let index = 0; index < large.length; index += 1) large[index] = (index * 2654435761) >>> 24;
    const { sessionId } = writeSession(directory, [
      { chapter: 1, type: "request", payload: Buffer.from("small invented request") },
      { chapter: 1, type: "response", payload: new Uint8Array(), raw: large },
      { chapter: 1, type: "request", payload: Buffer.from("another invented request") },
    ], { pid: exitedPid(), host: auditWriterIdentity().host });
    const before = looseTree(directory);
    await packTrailSession({ directory, sessionId, chapter: 1, authority: { kind: "finished" } });
    expectReadable(directory, before);
  });

  it("reads loose and packed archives identically, including export, verify and request reconstruction", async () => {
    const root = scratch();
    const loose = join(root, "loose");
    const records: FixtureRecord[] = [];
    for (let index = 0; index < 30; index += 1) {
      const chapter = index < 3 ? null : 1 + (index % 3);
      records.push({ chapter, type: "request", payload: Buffer.from(JSON.stringify({ method: "POST", endpoint: "https://fixture.invalid/chat",
        body: `{"invented":${index},"z":"key order kept"}`, bodyHash: sha(`{"invented":${index},"z":"key order kept"}`), bodyCoverage: "exact_utf8" })) });
      if (index % 4 !== 0) records.push({ chapter, type: "response", payload: new Uint8Array(), raw: Buffer.from(`invented raw ${index}`) });
      else records.push({ chapter, type: "operation_start", payload: Buffer.from(JSON.stringify({ operation: "invented", input: index })),
        partial: index % 8 === 0 ? Buffer.from(`interrupted invented stream ${index}`) : undefined });
    }
    const writer = { pid: exitedPid(), host: auditWriterIdentity().host };
    const { sessionId } = writeSession(loose, records, writer);
    writeSession(loose, [{ chapter: 2, type: "request", payload: Buffer.from(JSON.stringify({ note: "other invented session" })) }], writer);
    const packed = join(root, "packed");
    cpSync(loose, packed, { recursive: true, preserveTimestamps: true });
    await packTrailSession({ directory: packed, sessionId, chapter: 2, authority: { kind: "finished" } });
    await packTrailSession({ directory: packed, sessionId, authority: { kind: "finished" } });
    expect(existsSync(join(packed, "sessions", sessionId))).toBe(false);

    const a = openTrailStore(loose); const b = openTrailStore(packed);
    try {
      expect(b.listSessions()).toEqual(a.listSessions());
      for (const session of a.listSessions()) {
        expect(b.listRecordIds(session)).toEqual(a.listRecordIds(session));
        expect(b.readSessionManifest(session)!.equals(a.readSessionManifest(session)!)).toBe(true);
        for (const id of a.listRecordIds(session)) {
          expect(b.readRecord(session, id)!.equals(a.readRecord(session, id)!)).toBe(true);
          expect(b.readPartialResponse(session, id)).toEqual(a.readPartialResponse(session, id));
        }
      }
      for (const hash of readdirSync(join(loose, "blobs"))) expect(b.readBlob(hash)!.equals(a.readBlob(hash)!)).toBe(true);
    } finally { a.close(); b.close(); }
    expect(await listAuditSessions(packed)).toEqual(await listAuditSessions(loose));

    for (const chapter of [undefined, 2]) {
      const fromLoose = await exportAuditBundle({ directory: loose, out: join(root, `bundle-loose-${chapter}`), chapter });
      const fromPacked = await exportAuditBundle({ directory: packed, out: join(root, `bundle-packed-${chapter}`), chapter });
      expect(fromPacked).toEqual(fromLoose);
      const manifest = (dir: string) => ({ ...JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")), createdAt: null });
      expect(manifest(join(root, `bundle-packed-${chapter}`))).toEqual(manifest(join(root, `bundle-loose-${chapter}`)));
      expect(await verifyAuditBundle(join(root, `bundle-packed-${chapter}`))).toEqual(await verifyAuditBundle(join(root, `bundle-loose-${chapter}`)));
      const request = fromLoose.requests.find((entry) => entry.exactBody)!;
      expect(await reconstructAuditRequest(join(root, `bundle-packed-${chapter}`), request.id))
        .toEqual(await reconstructAuditRequest(join(root, `bundle-loose-${chapter}`), request.id));
    }
  });

  it("refuses sessions that may still be written and changes nothing", async () => {
    const root = scratch();
    const directory = join(root, "trail");
    const host = auditWriterIdentity().host;
    const live = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("live") }], { pid: livePid(), host });
    const remote = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("remote") }], { pid: exitedPid(), host: "0000000000000000" });
    const legacy = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("legacy") }], null);
    const own = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("own") }], { pid: process.pid, host });
    // Recorded under a host hash this machine no longer has (macOS renames hosts with the network).
    const renamedLive = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("renamed live") }], { pid: livePid(), host: "0000000000000000" });
    const renamedSelf = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("renamed self") }], { pid: process.pid, host: "0000000000000000" });
    const before = looseTree(directory);
    await expect(packTrailSession({ directory, sessionId: live.sessionId, authority: { kind: "finished" } })).rejects.toThrow("TRAIL_PACK_SESSION_LIVE");
    await expect(packTrailSession({ directory, sessionId: live.sessionId, chapter: 1, authority: { kind: "finished" } })).rejects.toThrow("TRAIL_PACK_SESSION_LIVE");
    await expect(packTrailSession({ directory, sessionId: remote.sessionId, authority: { kind: "finished" } })).rejects.toThrow("writer_on_another_host");
    await expect(packTrailSession({ directory, sessionId: legacy.sessionId, authority: { kind: "finished" } })).rejects.toThrow("legacy_session_without_writer_identity");
    // A session this process writes is never packed by the "finished" path, and another
    // session's chapters are never sealed through this process's writer authority.
    await expect(packTrailSession({ directory, sessionId: own.sessionId, authority: { kind: "finished" } })).rejects.toThrow("TRAIL_PACK_SESSION_LIVE");
    await expect(packTrailSession({ directory, sessionId: own.sessionId, throughChapter: 1, authority: { kind: "writer_self" } })).rejects.toThrow("TRAIL_PACK_NOT_SESSION_WRITER");
    await expect(unpackTrailSession({ directory, sessionId: live.sessionId })).rejects.toThrow("TRAIL_UNPACK_SESSION_LIVE");

    // Legacy sessions: a run pid file is accepted only when its process exited, it matches
    // the session start, and the session has been quiet for ten minutes.
    const pidFile = join(root, "pid");
    writeFileSync(pidFile, `${livePid()}\n`);
    expect(trailWriterState(directory, legacy.sessionId, { writerPidFile: pidFile }).state).toBe("running");
    writeFileSync(pidFile, `${exitedPid()}\n`);
    expect(trailWriterState(directory, legacy.sessionId, { writerPidFile: pidFile }).reason).toBe("session_modified_within_ten_minutes");
    const later = Date.now() + 11 * 60_000;
    expect(trailWriterState(directory, legacy.sessionId, { writerPidFile: pidFile, now: later }).state).toBe("exited");
    const old = (Date.now() - 86_400_000) / 1000;
    utimesSync(pidFile, old, old);
    expect(trailWriterState(directory, legacy.sessionId, { writerPidFile: pidFile, now: later }).reason).toBe("writer_pid_file_does_not_match_session_start");

    // A renamed host: refused by default; with the operator's same-host assertion the pid decides.
    expect(trailWriterState(directory, remote.sessionId, { sameHost: true })).toMatchObject({ state: "exited",
      evidence: { kind: "recorded_writer_exited", recordedHost: "0000000000000000", sameHostAsserted: true } });
    expect(trailWriterState(directory, renamedLive.sessionId, { sameHost: true }).state).toBe("running");
    expect(trailWriterState(directory, renamedSelf.sessionId, { sameHost: true }).state).toBe("running"); // An assertion never makes "self".
    await expect(packTrailSession({ directory, sessionId: renamedLive.sessionId, authority: { kind: "finished", sameHost: true } })).rejects.toThrow("TRAIL_PACK_SESSION_LIVE");

    expect(looseTree(directory)).toEqual(before);
    expect(existsSync(join(directory, "packs")) ? readdirSync(join(directory, "packs")).filter((name) => name.endsWith(".trailpack")) : []).toEqual([]);
  });

  // Two ways a written pack can disagree with the loose files: unreadable media, and a pack
  // that is internally consistent (its own digest matches) but holds different bytes.
  const corruptions = {
    unreadable_block: (db: import("node:sqlite").DatabaseSync) => { db.prepare("UPDATE blocks SET data = ?").run(Buffer.from("not a zstd frame")); },
    consistent_but_wrong: (db: import("node:sqlite").DatabaseSync) => {
      const object = db.prepare("SELECT key, block, offset, size FROM objects WHERE sha256 IS NOT NULL AND size > 0 LIMIT 1").get()!;
      const data = db.prepare("SELECT data FROM blocks WHERE id = ?").get(object.block)!.data as Uint8Array;
      const block = Buffer.from(zstdDecompressSync(data));
      block[Number(object.offset)] ^= 0xff;
      const changed = block.subarray(Number(object.offset), Number(object.offset) + Number(object.size));
      db.prepare("UPDATE blocks SET data = ? WHERE id = ?").run(zstdCompressSync(block), object.block);
      db.prepare("UPDATE objects SET sha256 = ? WHERE key = ?").run(createHash("sha256").update(changed).digest(), object.key);
    },
  };
  it.each(Object.keys(corruptions) as Array<keyof typeof corruptions>)("removes no loose file when the written pack does not match it (%s)", async (kind) => {
    const directory = join(scratch(), "trail");
    const { sessionId } = writeSession(directory, [
      { chapter: 1, type: "request", payload: Buffer.from("invented A") },
      { chapter: 1, type: "response", payload: new Uint8Array(), raw: Buffer.from("invented B") },
    ], { pid: exitedPid(), host: auditWriterIdentity().host });
    const before = looseTree(directory);
    const corrupt = () => {
      // Simulated damage between registration and verification.
      const folder = join(directory, "packs", sessionId);
      const file = readdirSync(folder).find((name) => name.endsWith(".trailpack"))!;
      const { DatabaseSync } = trailSqlite();
      const db = new DatabaseSync(join(folder, file));
      try { corruptions[kind](db); } finally { db.close(); }
    };
    await expect(packTrailSession({ directory, sessionId, chapter: 1, authority: { kind: "finished" },
      hooks: { step: (step) => { if (step === "catalog_registered") corrupt(); } } })).rejects.toThrow("TRAIL_PACK_VERIFY_FAILED");
    expect(looseTree(directory)).toEqual(before);
    // The failed pack is retired; a clean rerun seals and verifies.
    expect(readdirSync(join(directory, "packs", sessionId)).filter((name) => name.endsWith(".trailpack"))).toEqual([]);
    await packTrailSession({ directory, sessionId, chapter: 1, authority: { kind: "finished" } });
    expectReadable(directory, before);
  });

  const packSteps: TrailPackStep[] = ["selected", "pack_written", "pack_synced", "pack_renamed", "catalog_registered", "verified", "loose_removing", "loose_removed", "rechecked"];
  it.each(packSteps)("survives an interruption at %s: loose or packed, never lost; a rerun completes", async (step) => {
    const directory = join(scratch(), "trail");
    const records = Array.from({ length: 24 }, (_, index): FixtureRecord => ({ chapter: index % 2 ? 1 : 2,
      type: index % 3 ? "request" : "response", payload: Buffer.from(`invented ${index}`), raw: Buffer.from(`raw ${index}`) }));
    const { sessionId } = writeSession(directory, records, { pid: exitedPid(), host: auditWriterIdentity().host });
    const before = looseTree(directory);
    await expect(packTrailSession({ directory, sessionId, authority: { kind: "finished" },
      hooks: { step: (name) => { if (name === step) throw new Error("SIMULATED_INTERRUPTION"); } } })).rejects.toThrow("SIMULATED_INTERRUPTION");
    expectReadable(directory, before);
    await packTrailSession({ directory, sessionId, authority: { kind: "finished" } });
    expectReadable(directory, before);
    expect([...looseTree(directory).keys()]).toEqual([]);
    expect(readdirSync(join(directory, "packs", sessionId)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it.each(["pack_written", "catalog_registered", "loose_removing"] as const)("survives a real SIGKILL at %s", async (step) => {
    const root = scratch();
    const directory = join(root, "trail");
    const records = Array.from({ length: 40 }, (_, index): FixtureRecord => ({ chapter: 1 + (index % 2), type: "request", payload: Buffer.from(`invented ${index}`) }));
    const { sessionId } = writeSession(directory, records, { pid: exitedPid(), host: auditWriterIdentity().host });
    const before = looseTree(directory);
    const packer = fileURLToPath(new URL("../../../llm/src/trail-pack.ts", import.meta.url));
    const script = join(root, "kill.mts");
    writeFileSync(script, `import { packTrailSession } from ${JSON.stringify(packer)};
const [directory, sessionId, step] = process.argv.slice(2);
await packTrailSession({ directory, sessionId, authority: { kind: "finished" },
  hooks: { step: (name) => { if (name === step) process.kill(process.pid, "SIGKILL"); } } });\n`);
    const child = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "--import", "tsx", script, directory, sessionId, step],
      { cwd: fileURLToPath(new URL("../../", import.meta.url)), encoding: "utf8" });
    expect(child.signal).toBe("SIGKILL");
    expectReadable(directory, before);
    // The kernel released the dead packer's lock; the next run sweeps its temporaries.
    await packTrailSession({ directory, sessionId, authority: { kind: "finished" } });
    expectReadable(directory, before);
    expect([...looseTree(directory).keys()]).toEqual([]);
  });

  const unpackSteps: TrailUnpackStep[] = ["restored", "restore_verified", "pack_retired", "catalog_unregistered"];
  it.each(unpackSteps)("unpack interrupted at %s loses nothing; a rerun restores the exact loose layout", async (step) => {
    const directory = join(scratch(), "trail");
    const records = Array.from({ length: 20 }, (_, index): FixtureRecord => ({ chapter: index % 3 ? 4 : null,
      type: index % 2 ? "request" : "response", payload: Buffer.from(`invented ${index}`), raw: Buffer.from(`raw ${index}`),
      partial: index === 5 ? Buffer.from("invented partial") : undefined }));
    const { sessionId } = writeSession(directory, records, { pid: exitedPid(), host: auditWriterIdentity().host });
    const before = looseTree(directory);
    await packTrailSession({ directory, sessionId, authority: { kind: "finished" } });
    await expect(unpackTrailSession({ directory, sessionId,
      hooks: { step: (name) => { if (name === step) throw new Error("SIMULATED_INTERRUPTION"); } } })).rejects.toThrow("SIMULATED_INTERRUPTION");
    expectReadable(directory, before);
    await unpackTrailSession({ directory, sessionId });
    expect(looseTree(directory)).toEqual(before); // Paths, bytes, modes and millisecond mtimes.
    const store = openTrailStore(directory);
    try { expect(store.sessionPacks(sessionId)).toEqual([]); } finally { store.close(); }
  });

  it("shares a blob across sessions without loss when either pack is unpacked", async () => {
    const directory = join(scratch(), "trail");
    const writer = { pid: exitedPid(), host: auditWriterIdentity().host };
    const shared = Buffer.from("an invented payload two sessions both recorded");
    const first = writeSession(directory, [{ chapter: 1, type: "request", payload: shared }], writer);
    const second = writeSession(directory, [{ chapter: 1, type: "request", payload: shared }], writer);
    const before = looseTree(directory);
    await packTrailSession({ directory, sessionId: first.sessionId, authority: { kind: "finished" } });
    writeFileSync(join(directory, "blobs", sha(shared)), shared, { mode: 0o600 }); // The writer may re-create a sealed blob.
    const report = await packTrailSession({ directory, sessionId: second.sessionId, authority: { kind: "finished" } });
    expect(report.alreadyPacked).toBe(1);
    expectReadable(directory, before);
    await unpackTrailSession({ directory, sessionId: first.sessionId });
    expectReadable(directory, before);
    await unpackTrailSession({ directory, sessionId: second.sessionId });
    expect(looseTree(directory)).toEqual(before); // The shared blob returns from the first pack, original mtime included.
  });

  it("serves the memo blob seam (readAuditBlob contract) from loose files and packs, across a later seal", async () => {
    const directory = join(scratch(), "trail");
    const answer = Buffer.from("an invented stored answer");
    const { sessionId } = writeSession(directory, [{ chapter: 1, type: "request", payload: answer }],
      { pid: exitedPid(), host: auditWriterIdentity().host });
    const hash = sha(answer);
    // A long-lived reader that first ran before any pack existed (as the memo does in-process).
    expect(readTrailBlob(hash, directory)).toEqual(answer);
    expect(readTrailBlob("not-a-hash", directory)).toBeNull();
    expect(readTrailBlob(sha("never written"), directory)).toBeNull();
    await packTrailSession({ directory, sessionId, authority: { kind: "finished" } });
    expect(existsSync(join(directory, "blobs", hash))).toBe(false);
    expect(readTrailBlob(hash, directory)).toEqual(answer);
    // A damaged loose copy is a miss unless a verified pack holds the named bytes.
    writeFileSync(join(directory, "blobs", hash), "damaged");
    expect(readTrailBlob(hash, directory)).toEqual(answer);
    const orphan = sha("an invented orphan");
    writeFileSync(join(directory, "blobs", orphan), "different bytes");
    expect(readTrailBlob(orphan, directory)).toBeNull();
  });

  it("reads through a lost catalog and rebuilds it from the self-describing packs", async () => {
    const directory = join(scratch(), "trail");
    const { sessionId } = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("invented") }],
      { pid: exitedPid(), host: auditWriterIdentity().host });
    const before = looseTree(directory);
    await packTrailSession({ directory, sessionId, authority: { kind: "finished" } });
    rmSync(join(directory, "packs", "catalog.sqlite"));
    // The catalog only routes: without it every pack is probed directly, so nothing is hidden.
    const store = openTrailStore(directory);
    try {
      expect(store.listSessions()).toEqual([sessionId]);
      expect(store.sessionPacks(sessionId).map((pack) => pack.id)).toEqual([null, null]);
    } finally { store.close(); }
    expectReadable(directory, before);
    expect(reindexTrailPacks(directory)).toEqual({ registered: 2, unreadablePacks: [] });
    const rebuilt = openTrailStore(directory);
    try { expect(rebuilt.sessionPacks(sessionId).every((pack) => typeof pack.id === "number")).toBe(true); } finally { rebuilt.close(); }
    expectReadable(directory, before);
  });

  it("seals the writer's own committed chapters in process only with TRAIL_PACK=1; unset or 0 keeps loose files", async () => {
    const directory = join(scratch(), "trail");
    const sessionId = randomUUID();
    const scope = { directory, enabled: true, sessionId };
    for (const chapter of [1, 2]) {
      auditScope({ ...scope, context: { chapter } }, () => { for (let index = 0; index < 5; index += 1) auditRecord("invented", { chapter, index }); });
    }
    auditScope(scope, () => auditRecord("invented_process_level", { note: "no chapter" }));
    const before = looseTree(directory);
    const previous = process.env.TRAIL_PACK;
    try {
      delete process.env.TRAIL_PACK;
      expect(await auditScope(scope, () => sealAuditChapters(2))).toBeNull();
      expect(looseTree(directory)).toEqual(before);
      process.env.TRAIL_PACK = "0";
      expect(await auditScope(scope, () => sealAuditChapters(2))).toBeNull();
      expect(looseTree(directory)).toEqual(before);
      process.env.TRAIL_PACK = "1";
      const report = await auditScope(scope, () => sealAuditChapters(1));
      expect(report!.packs.map((pack) => pack.chapter)).toEqual([1]);
      // The writer keeps writing chapter 2 after chapter 1 is sealed.
      auditScope({ ...scope, context: { chapter: 2 } }, () => auditRecord("invented_late", { chapter: 2 }));
      expect((await auditScope(scope, () => sealAuditChapters(2)))!.packs.map((pack) => pack.chapter)).toEqual([2]);
    } finally { if (previous === undefined) delete process.env.TRAIL_PACK; else process.env.TRAIL_PACK = previous; }
    expectReadable(directory, before);
    const left = [...looseTree(directory).keys()];
    // session.json, the process-level record and its payload stay loose until the session is finished.
    expect(left.filter((path) => path.startsWith("sessions/")).length).toBe(2);
    expect(trailWriterState(directory, sessionId).state).toBe("self");
  });
});

/** Tamper with a pack in place (test-only): open it writable and run `change`. */
function alterPack(directory: string, sessionId: string, change: (db: import("node:sqlite").DatabaseSync) => void, file?: string) {
  const folder = join(directory, "packs", sessionId);
  const name = file ?? readdirSync(folder).find((entry) => entry.endsWith(".trailpack"))!;
  const { DatabaseSync } = trailSqlite();
  const db = new DatabaseSync(join(folder, name));
  try { change(db); } finally { db.close(); }
}

/** Union of two loose trees captured at different times. */
function union(...trees: Array<Map<string, { bytes: Buffer; mode: number; mtimeMs: number }>>) {
  return new Map(trees.flatMap((tree) => [...tree]));
}

// Review findings B1 (archive-wide lock), S1 (atomic lock), S2 (lost catalog) and S3 (digest check).
// R1, R2 and R3 each lost or hid data at c6a7f97 and must keep failing without the fix.
describe("decision trail packs: one archive, one lock, one complete catalog", { timeout: 120_000 }, () => {
  const finished = { kind: "finished" } as const;
  const exitedWriter = () => ({ pid: exitedPid(), host: auditWriterIdentity().host });

  it("R1: another session's pack cannot strip the loose copy an unverified pack still relies on", async () => {
    const directory = join(scratch(), "trail");
    const writer = exitedWriter();
    const shared = Buffer.from("an invented payload that two sessions both recorded");
    const a = writeSession(directory, [{ chapter: 1, type: "request", payload: shared }], writer);
    const b = writeSession(directory, [{ chapter: 1, type: "request", payload: shared }], writer);
    const before = looseTree(directory);
    const concurrent: unknown[] = [];
    // A has registered the pack that holds the shared blob but not verified it yet; B runs now.
    const outcome = await packTrailSession({ directory, sessionId: a.sessionId, authority: finished, hooks: { step: async (step) => {
      if (step !== "catalog_registered" || concurrent.length) return;
      concurrent.push(await packTrailSession({ directory, sessionId: b.sessionId, authority: finished })
        .then(() => "completed", (error: Error) => error.message));
    } } }).then(() => "completed", (error: Error) => error.message);
    expectReadable(directory, before); // c6a7f97: B removed the loose blob, A's verify failed and retired the only pack holding it.
    expect(concurrent).toEqual(["TRAIL_PACK_BUSY"]);
    expect(outcome).toBe("completed");
    await packTrailSession({ directory, sessionId: b.sessionId, authority: finished }); // The refused pack runs once the archive is free.
    expectReadable(directory, before);
    expect([...looseTree(directory).keys()]).toEqual([]);
  });

  it("R2: a pack cannot strip a shared loose blob between an unpack's verification and its retirement", async () => {
    const directory = join(scratch(), "trail");
    const writer = exitedWriter();
    const shared = Buffer.from("an invented payload sealed by one session and recorded again by another");
    const b = writeSession(directory, [{ chapter: 1, type: "request", payload: shared }], writer);
    const sealed = looseTree(directory);
    await packTrailSession({ directory, sessionId: b.sessionId, authority: finished });
    const a = writeSession(directory, [{ chapter: 1, type: "request", payload: shared }], writer); // Re-creates the sealed blob loose.
    const expected = union(sealed, looseTree(directory));
    const concurrent: unknown[] = [];
    // The unpack found the shared blob already loose and verified it; A's pack runs before the unpack retires B's pack.
    await unpackTrailSession({ directory, sessionId: b.sessionId, chapter: 1, hooks: { step: async (step) => {
      if (step !== "restore_verified" || concurrent.length) return;
      concurrent.push(await packTrailSession({ directory, sessionId: a.sessionId, authority: finished })
        .then(() => "completed", (error: Error) => error.message));
    } } });
    expectReadable(directory, expected); // c6a7f97: A removed the loose blob (verified in B's pack), then the unpack retired that pack.
    expect(concurrent).toEqual(["TRAIL_PACK_BUSY"]);
    await packTrailSession({ directory, sessionId: a.sessionId, authority: finished });
    expectReadable(directory, expected);
  });

  it("R3: a packer that finds no catalog indexes every existing pack before it relies on the new one", async () => {
    const directory = join(scratch(), "trail");
    const writer = exitedWriter();
    // Export parses payloads, so these invented ones are JSON.
    const a = writeSession(directory, [{ chapter: 1, type: "operation_start", payload: Buffer.from(JSON.stringify({ invented: "A" })) }], writer);
    const b = writeSession(directory, [{ chapter: 2, type: "operation_start", payload: Buffer.from(JSON.stringify({ invented: "B" })) }], writer);
    const before = looseTree(directory);
    await packTrailSession({ directory, sessionId: a.sessionId, authority: finished });
    rmSync(join(directory, "packs", "catalog.sqlite"));
    await packTrailSession({ directory, sessionId: b.sessionId, authority: finished });
    // c6a7f97: the new catalog held only B, so A vanished from listings and exports without an error.
    expect((await listAuditSessions(directory)).map((session) => session.id).sort()).toEqual([a.sessionId, b.sessionId].sort());
    expectReadable(directory, before);
    const bundle = await exportAuditBundle({ directory, out: join(scratch(), "bundle"), chapter: 1 });
    expect(bundle).toMatchObject({ integrity: "verified", records: 1, gaps: [`operation_unfinished:${a.ids[0]}`] });
    const store = openTrailStore(directory);
    try {
      for (const session of [a.sessionId, b.sessionId]) expect(store.sessionPacks(session).every((pack) => typeof pack.id === "number")).toBe(true);
    } finally { store.close(); }
  });

  it("R3: a catalog restored from an older backup never hides newer packs, and the next packer relists them", async () => {
    const root = scratch();
    const directory = join(root, "trail");
    const writer = exitedWriter();
    const a = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("invented A") }], writer);
    const b = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("invented B") }], writer);
    const c = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("invented C") }], writer);
    const before = looseTree(directory);
    await packTrailSession({ directory, sessionId: a.sessionId, authority: finished });
    cpSync(join(directory, "packs", "catalog.sqlite"), join(root, "catalog-backup.sqlite"));
    await packTrailSession({ directory, sessionId: b.sessionId, authority: finished });
    cpSync(join(root, "catalog-backup.sqlite"), join(directory, "packs", "catalog.sqlite")); // Restored: it predates B's packs.
    // c6a7f97: B's records and blobs were silently missing for every reader.
    expect((await listAuditSessions(directory)).map((session) => session.id).sort()).toEqual([a.sessionId, b.sessionId, c.sessionId].sort());
    expectReadable(directory, before);
    await packTrailSession({ directory, sessionId: c.sessionId, authority: finished });
    const store = openTrailStore(directory);
    try { expect(store.sessionPacks(b.sessionId).every((pack) => typeof pack.id === "number")).toBe(true); } finally { store.close(); }
    expectReadable(directory, before);
  });

  it("a long-lived reader (the memo seam) follows a rebuilt catalog to packs sealed after the rebuild", async () => {
    const directory = join(scratch(), "trail");
    const writer = exitedWriter();
    const first = Buffer.from("an invented answer sealed before the rebuild");
    const later = Buffer.from("an invented answer sealed after the rebuild");
    const a = writeSession(directory, [{ chapter: 1, type: "request", payload: first }], writer);
    await packTrailSession({ directory, sessionId: a.sessionId, authority: finished });
    expect(readTrailBlob(sha(first), directory)).toEqual(first); // Opens the process-wide store and its catalog.
    reindexTrailPacks(directory); // Renames a new catalog into place.
    const b = writeSession(directory, [{ chapter: 1, type: "request", payload: later }], writer);
    await packTrailSession({ directory, sessionId: b.sessionId, authority: finished });
    expect(readTrailBlob(sha(later), directory)).toEqual(later);
    expect(readTrailBlob(sha(first), directory)).toEqual(first);
  });

  it("keeps a pack whose verification failed while a loose copy it holds has vanished", async () => {
    const directory = join(scratch(), "trail");
    const payload = Buffer.from("an invented payload deleted behind the packer's back");
    const { sessionId } = writeSession(directory, [{ chapter: 1, type: "request", payload }], exitedWriter());
    const before = looseTree(directory);
    await expect(packTrailSession({ directory, sessionId, chapter: 1, authority: finished, hooks: { step: (step) => {
      if (step === "catalog_registered") rmSync(join(directory, "blobs", sha(payload)));
    } } })).rejects.toThrow("TRAIL_PACK_VERIFY_FAILED");
    expectReadable(directory, before); // The new pack is now the only copy, so it was not retired.
    expect(readdirSync(join(directory, "packs", sessionId)).filter((name) => name.endsWith(".trailpack"))).toHaveLength(1);
    await packTrailSession({ directory, sessionId, chapter: 1, authority: finished }); // A rerun converges.
    expectReadable(directory, before);
  });

  it("S1: the archive lock is an OS lock: busy while its holder lives, free once it is killed", async () => {
    const root = scratch();
    const directory = join(root, "trail");
    const writer = exitedWriter();
    const held = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("invented held") }], writer);
    const other = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("invented other") }], writer);
    const before = looseTree(directory);
    const ready = join(root, "ready");
    const packer = fileURLToPath(new URL("../../../llm/src/trail-pack.ts", import.meta.url));
    const script = join(root, "hold.mts");
    writeFileSync(script, `import { writeFileSync } from "node:fs";
import { packTrailSession } from ${JSON.stringify(packer)};
const [directory, sessionId, ready] = process.argv.slice(2);
await packTrailSession({ directory, sessionId, authority: { kind: "finished" }, hooks: { step: async (name) => {
  if (name !== "selected") return;
  // Parked on a promise nothing can resolve, so the holder's suspended chain is garbage: collect it before
  // reporting ready. The lock must not depend on that chain staying reachable.
  setInterval(() => {}, 1000);
  setTimeout(() => { globalThis.gc!(); setTimeout(() => writeFileSync(ready, "held"), 100); }, 0);
  await new Promise(() => {});
} } });\n`);
    const child = spawn(process.execPath, ["--expose-gc", "--disable-warning=ExperimentalWarning", "--import", "tsx", script, directory, held.sessionId, ready],
      { cwd: fileURLToPath(new URL("../../", import.meta.url)), stdio: "ignore" });
    children.push(child);
    const exited = new Promise((resolve) => child.once("exit", resolve));
    for (let waited = 0; !existsSync(ready); waited += 50) {
      if (waited > 60_000 || child.exitCode !== null) throw new Error("holder did not take the lock");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    // Another process holds the archive: every operation on any session is refused at once.
    await expect(packTrailSession({ directory, sessionId: other.sessionId, authority: finished })).rejects.toThrow("TRAIL_PACK_BUSY");
    await expect(unpackTrailSession({ directory, sessionId: other.sessionId })).rejects.toThrow("TRAIL_PACK_BUSY");
    expect(() => reindexTrailPacks(directory)).toThrow("TRAIL_PACK_BUSY");
    child.kill("SIGKILL");
    await exited;
    // The kernel released the dead holder's lock: nothing stale to detect, steal or race for.
    await packTrailSession({ directory, sessionId: other.sessionId, authority: finished });
    await packTrailSession({ directory, sessionId: held.sessionId, authority: finished });
    expectReadable(directory, before);
    expect([...looseTree(directory).keys()]).toEqual([]);
  });

  it("skips the in-process seal while another operation holds the archive: no wait, no failure", async () => {
    vi.stubEnv("TRAIL_PACK", "1");
    onTestFinished(() => { vi.unstubAllEnvs(); });
    const directory = join(scratch(), "trail");
    const sessionId = randomUUID();
    const scope = { directory, enabled: true, sessionId };
    auditScope({ ...scope, context: { chapter: 1 } }, () => { for (let index = 0; index < 3; index += 1) auditRecord("invented", { index }); });
    const other = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("invented other") }], exitedWriter());
    const before = looseTree(directory);
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    let sealed: unknown = "not run";
    try {
      await packTrailSession({ directory, sessionId: other.sessionId, chapter: 1, authority: finished, hooks: { step: async (step) => {
        if (step === "selected" && sealed === "not run") sealed = await auditScope(scope, () => sealAuditChapters(1));
      } } });
      expect(sealed).toBeNull();
      expect(stderr.mock.calls.map(([text]) => String(text)).join("")).toContain("MODEL_AUDIT_PACK_SKIPPED: TRAIL_PACK_BUSY");
    } finally { stderr.mockRestore(); }
    expect([...looseTree(directory).keys()].filter((path) => path.includes(sessionId)).length).toBeGreaterThan(3); // Still loose.
    // The next seal includes the skipped chapter.
    expect((await auditScope(scope, () => sealAuditChapters(1)))!.packs.map((pack) => pack.chapter)).toEqual([1]);
    expectReadable(directory, before);
  });

  it("S3: rejects packed bytes that differ from the index digest even inside a valid zstd frame", async () => {
    const directory = join(scratch(), "trail");
    const payload = Buffer.from("an invented request payload");
    const { sessionId, ids } = writeSession(directory, [{ chapter: 1, type: "request", payload }], exitedWriter());
    await packTrailSession({ directory, sessionId, chapter: 1, authority: finished });
    alterPack(directory, sessionId, (db) => {
      // Flip one byte of every object, blob (digest = key) and record (stored digest) alike, and
      // recompress: each block is a valid, checksummed zstd frame; the index is untouched.
      for (const object of db.prepare("SELECT block, offset FROM objects WHERE size > 0").all()) {
        const block = Buffer.from(zstdDecompressSync(db.prepare("SELECT data FROM blocks WHERE id = ?").get(object.block)!.data as Uint8Array));
        block[Number(object.offset)] ^= 0xff;
        db.prepare("UPDATE blocks SET data = ? WHERE id = ?").run(zstdCompressSync(block, { params: { [zlib.ZSTD_c_checksumFlag]: 1 } }), object.block);
      }
      expect(Number(db.prepare("SELECT count(*) AS n FROM objects WHERE sha256 IS NULL").get()!.n)).toBeGreaterThan(0);
      expect(Number(db.prepare("SELECT count(*) AS n FROM objects WHERE sha256 IS NOT NULL").get()!.n)).toBeGreaterThan(0);
    });
    const store = openTrailStore(directory);
    try {
      expect(() => store.readBlob(sha(payload))).toThrow("TRAIL_PACK_OBJECT_CORRUPT");
      expect(() => store.readRecord(sessionId, ids[0]!)).toThrow("TRAIL_PACK_OBJECT_CORRUPT");
      expect(() => store.readSessionRecords(sessionId)).toThrow("TRAIL_PACK_OBJECT_CORRUPT");
    } finally { store.close(); }
    expect(readTrailBlob(sha(payload), directory)).toBeNull();
    await expect(unpackTrailSession({ directory, sessionId })).rejects.toThrow("TRAIL_UNPACK_CORRUPT");
  });

  it("S-A: an unreadable pack leaves misses uncertain only for its own session's paths and for blobs", async () => {
    const directory = join(scratch(), "trail");
    const writer = exitedWriter();
    const body = `{"invented":"request"}`;
    const healthy = writeSession(directory, [
      { chapter: 1, type: "request", payload: Buffer.from(JSON.stringify({ method: "POST", endpoint: "https://fixture.invalid/chat", body, bodyHash: sha(body), bodyCoverage: "exact_utf8" })) },
      { chapter: 1, type: "response", payload: new Uint8Array(), raw: Buffer.from("invented raw") },
    ], writer);
    const damaged = writeSession(directory, [{ chapter: 1, type: "operation_start", payload: Buffer.from(JSON.stringify({ invented: "damaged" })) }], writer);
    const before = looseTree(directory);
    for (const session of [healthy, damaged]) await packTrailSession({ directory, sessionId: session.sessionId, authority: finished });
    writeFileSync(join(directory, "packs", damaged.sessionId, "chapter-0009.1.trailpack"), "not a pack", { mode: 0o600 });
    const store = openTrailStore(directory);
    try {
      // e0fef57: this miss (an export looks one up per request) threw for every session.
      expect(store.readPartialResponse(healthy.sessionId, healthy.ids[0]!)).toBeNull();
      expect(store.readSessionRecords(healthy.sessionId).map((record) => record.id)).toEqual([...healthy.ids].sort());
      // Fail-closed within scope: the damaged session's misses, and any blob miss, stay uncertain.
      expect(() => store.readPartialResponse(damaged.sessionId, damaged.ids[0]!)).toThrow("TRAIL_PACK_UNREADABLE");
      expect(() => store.readSessionRecords(damaged.sessionId)).toThrow("TRAIL_PACK_UNREADABLE");
      expect(() => store.readBlob(sha("never written"))).toThrow("TRAIL_PACK_UNREADABLE");
    } finally { store.close(); }
    expectReadable(directory, before);
    // Listing and export report the damaged session explicitly instead of stopping.
    const listed = await listAuditSessions(directory);
    expect(listed.find((entry) => entry.id === damaged.sessionId)).toEqual({ id: damaged.sessionId, session: null, records: null, unreadable: "TRAIL_PACK_UNREADABLE" });
    expect(listed.find((entry) => entry.id === healthy.sessionId)?.records).toBe(2);
    const bundle = await exportAuditBundle({ directory, out: join(scratch(), "bundle"), chapter: 1 });
    expect(bundle).toMatchObject({ integrity: "verified", coverage: "incomplete", records: 2 });
    expect(bundle.gaps).toContain(`session_unreadable:${damaged.sessionId}`);
  });

  it("S-B: a catalog left mid-transaction by a dead writer is bypassed until a writer repairs it", async () => {
    const directory = join(scratch(), "trail");
    const writer = exitedWriter();
    const first = Buffer.from("an invented answer sealed before the crash");
    const later = Buffer.from("an invented answer sealed after the repair");
    const a = writeSession(directory, [{ chapter: 1, type: "request", payload: first }], writer);
    const before = looseTree(directory);
    await packTrailSession({ directory, sessionId: a.sessionId, authority: finished });
    expect(readTrailBlob(sha(first), directory)).toEqual(first); // A long-lived reader (the memo seam) opens the catalog.
    const catalog = join(directory, "packs", "catalog.sqlite");
    // A catalog writer killed inside a transaction leaves a hot journal behind.
    const crash = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "-e", `const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(${JSON.stringify(catalog)});
db.exec("PRAGMA cache_size = 1; BEGIN IMMEDIATE; DELETE FROM routes; DELETE FROM packs;");
process.kill(process.pid, "SIGKILL");`]);
    expect(crash.signal).toBe("SIGKILL");
    expect(existsSync(`${catalog}-journal`)).toBe(true);
    const { DatabaseSync } = trailSqlite();
    expect(() => new DatabaseSync(catalog, { readOnly: true }).prepare("SELECT file FROM packs").all()).toThrow("attempt to write a readonly database");
    // e0fef57: every reader threw that raw error, and readTrailBlob returned null for packed blobs.
    expectReadable(directory, before);
    expect((await listAuditSessions(directory)).map((entry) => entry.id)).toEqual([a.sessionId]);
    expect(readTrailBlob(sha(first), directory)).toEqual(first);
    // The next writer rolls the journal back; readers return to the catalog's routes.
    const b = writeSession(directory, [{ chapter: 1, type: "request", payload: later }], writer);
    await packTrailSession({ directory, sessionId: b.sessionId, authority: finished });
    expect(existsSync(`${catalog}-journal`)).toBe(false);
    expect(readTrailBlob(sha(later), directory)).toEqual(later);
    const store = openTrailStore(directory);
    try { expect(store.sessionPacks(a.sessionId).every((pack) => typeof pack.id === "number")).toBe(true); } finally { store.close(); }
  });

  it("reindex continues past an unreadable pack, reports it and leaves it in place", async () => {
    const directory = join(scratch(), "trail");
    const { sessionId } = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("invented") }], exitedWriter());
    const before = looseTree(directory);
    await packTrailSession({ directory, sessionId, authority: finished });
    const damaged = join(directory, "packs", sessionId, "chapter-0009.1.trailpack");
    writeFileSync(damaged, "not a pack", { mode: 0o600 });
    expect(reindexTrailPacks(directory)).toEqual({ registered: 2, unreadablePacks: [`${sessionId}/chapter-0009.1.trailpack`] });
    expect(readFileSync(damaged, "utf8")).toBe("not a pack");
    expectReadable(directory, before);
    // A miss cannot be ruled out while a pack is unreadable, so the reader says so instead of guessing.
    const store = openTrailStore(directory);
    try { expect(() => store.readBlob(sha("never written"))).toThrow("TRAIL_PACK_UNREADABLE"); } finally { store.close(); }
  });
});

/**
 * A reader at an older commit: plain file reads of one session's manifest, records, payloads,
 * response raw bodies and code files, with no trail store. Returns every path it could not read.
 */
function oldStyleUnreadable(directory: string, sessionId: string) {
  const unreadable: string[] = [];
  const read = (path: string) => { try { return readFileSync(join(directory, path)); } catch { unreadable.push(path); return null; } };
  const blob = (ref: { hash?: string } | undefined) => ref?.hash ? read(`blobs/${ref.hash}`) : null;
  const manifest = read(`sessions/${sessionId}/session.json`);
  if (manifest) for (const file of JSON.parse(manifest.toString("utf8")).code.files) blob(file.content);
  for (const name of readdirSync(join(directory, "sessions", sessionId, "records"))) {
    const record = JSON.parse(read(`sessions/${sessionId}/records/${name}`)!.toString("utf8"));
    const payload = blob(record.payload);
    if (payload && record.type === "response") blob(JSON.parse(payload.toString("utf8")).raw);
  }
  return unreadable;
}

/** What a writer that takes no lock does: write the blob unless it exists, then the record. */
function writeRecord(directory: string, sessionId: string, chapter: number, type: string, payload: Uint8Array, writeBlob = true) {
  const hash = sha(payload);
  if (writeBlob && !existsSync(join(directory, "blobs", hash))) writeFileSync(join(directory, "blobs", hash), payload, { mode: 0o600 });
  const id = randomUUID();
  writeFileSync(join(directory, "sessions", sessionId, "records", `${id}.json`), JSON.stringify({ format: "lotm-decision-trail-v1", id,
    sequence: 99, parentId: null, context: { chapter }, at: new Date().toISOString(), type, payload: { hash, bytes: payload.length } }), { mode: 0o600 });
  return id;
}

// Route (b): a pack removes the loose copy of a blob only while no loose file of any session
// references it. Each test below fails when the guard it names is removed.
describe("decision trail packs: every loose session stays readable as loose files", { timeout: 120_000 }, () => {
  const finished = { kind: "finished" } as const;
  const exitedWriter = () => ({ pid: exitedPid(), host: auditWriterIdentity().host });

  it("keeps the payloads, response bodies and code files a loose session shares; an old-style reader still reads it", async () => {
    const directory = join(scratch(), "trail");
    const writer = exitedWriter();
    const request = Buffer.from("an invented request two sessions both sent");
    const raw = Buffer.from("an invented raw answer two sessions both received");
    const code = Buffer.from("export const invented = \"source both sessions ran\";\n");
    const records = (note: string): FixtureRecord[] => [
      { chapter: 1, type: "request", payload: request },
      { chapter: 1, type: "response", payload: new Uint8Array(), raw },
      { chapter: 2, type: "request", payload: Buffer.from(`an invented request only ${note} sent`) },
      // Shared by two chapters of one session: the later unit of the same pack removes it.
      { chapter: 1, type: "request", payload: Buffer.from(`an invented request ${note} sent in two chapters`) },
      { chapter: 2, type: "request", payload: Buffer.from(`an invented request ${note} sent in two chapters`) },
    ];
    const a = writeSession(directory, records("A"), writer, randomUUID(), code);
    const b = writeSession(directory, records("B"), writer, randomUUID(), code);
    const before = looseTree(directory);
    const report = await packTrailSession({ directory, sessionId: a.sessionId, authority: finished });
    // Guards: the reference filter, response raw links, manifest code links.
    expect(oldStyleUnreadable(directory, b.sessionId)).toEqual([]);
    expect(report.keptShared).toBe(3); // Counted when the pack ends: not the blob its own later chapter released.
    expect(existsSync(join(directory, "blobs", sha("an invented request only A sent")))).toBe(false); // Unshared blobs still go.
    expect(existsSync(join(directory, "blobs", sha("an invented request A sent in two chapters")))).toBe(false);
    expect(existsSync(join(directory, "sessions", a.sessionId))).toBe(false);
    expectReadable(directory, before);
    // Once no loose file needs them, the next pack removes the shared copies too.
    const second = await packTrailSession({ directory, sessionId: b.sessionId, authority: finished });
    expect(second.keptShared).toBe(0);
    expect([...looseTree(directory).keys()]).toEqual([]);
    expectReadable(directory, before);
  });

  it("sees loose files written after the index was built: a new session, and a new record in a scanned one", async () => {
    const directory = join(scratch(), "trail");
    const writer = exitedWriter();
    const early = Buffer.from("an invented request recorded again by a session created later");
    const late = Buffer.from("an invented request recorded again in a session scanned earlier");
    const a = writeSession(directory, [{ chapter: 1, type: "request", payload: early }, { chapter: 1, type: "request", payload: late }], writer);
    const scanned = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("an invented unrelated request") }], writer);
    const other = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("an invented request of a third session") }], writer);
    await packTrailSession({ directory, sessionId: other.sessionId, authority: finished }); // Builds the index.
    const created = writeSession(directory, [{ chapter: 1, type: "request", payload: early }], writer);
    writeRecord(directory, scanned.sessionId, 1, "request", late);
    const before = looseTree(directory);
    await packTrailSession({ directory, sessionId: a.sessionId, authority: finished });
    expect(oldStyleUnreadable(directory, created.sessionId)).toEqual([]);
    expect(oldStyleUnreadable(directory, scanned.sessionId)).toEqual([]);
    expectReadable(directory, before);
  });

  it("re-checks removed blobs against a writer that takes no lock and writes a removed blob back", async () => {
    const directory = join(scratch(), "trail");
    const writer = exitedWriter();
    const payload = Buffer.from("an invented request a racing writer is about to record");
    const a = writeSession(directory, [{ chapter: 1, type: "request", payload }], writer);
    const racing = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("an invented earlier request") }], writer);
    const original = statSync(join(directory, "blobs", sha(payload))).mtimeMs;
    const before = looseTree(directory);
    // The writer found the blob loose before the pack removed it, so it records only the reference.
    const report = await packTrailSession({ directory, sessionId: a.sessionId, authority: finished, hooks: { step: (step) => {
      if (step === "loose_removed") writeRecord(directory, racing.sessionId, 2, "request", payload, false);
    } } });
    expect(report.recheckRestored).toBe(1);
    expect(oldStyleUnreadable(directory, racing.sessionId)).toEqual([]);
    expect(Math.round(statSync(join(directory, "blobs", sha(payload))).mtimeMs)).toBe(Math.round(original)); // Written back as packed.
    expectReadable(directory, before);
  });

  it("removes session files before blobs: an interrupted pack leaves no loose record pointing at a removed blob", async () => {
    const directory = join(scratch(), "trail");
    const records = Array.from({ length: 12 }, (_, index): FixtureRecord => ({ chapter: 1 + (index % 2),
      type: index % 3 ? "request" : "response", payload: Buffer.from(`invented ${index}`), raw: Buffer.from(`raw ${index}`) }));
    const { sessionId } = writeSession(directory, records, exitedWriter());
    const before = looseTree(directory);
    await expect(packTrailSession({ directory, sessionId, chapter: 1, authority: finished,
      hooks: { step: (step) => { if (step === "loose_removing") throw new Error("SIMULATED_INTERRUPTION"); } } })).rejects.toThrow("SIMULATED_INTERRUPTION");
    expect(oldStyleUnreadable(directory, sessionId)).toEqual([]);
    expectReadable(directory, before);
    // The interrupted removals were recorded as pending, so the next pack (any session's) finishes them.
    await packTrailSession({ directory, sessionId, authority: finished });
    expect([...looseTree(directory).keys()]).toEqual([]);
    expectReadable(directory, before);
  });

  it("unpack makes a session fully loose-readable again, including blobs another session's pack holds", async () => {
    const directory = join(scratch(), "trail");
    const writer = exitedWriter();
    const shared = Buffer.from("an invented request sealed in the other session's pack");
    const a = writeSession(directory, [{ chapter: 1, type: "request", payload: shared }], writer);
    const b = writeSession(directory, [{ chapter: 1, type: "request", payload: shared },
      { chapter: 1, type: "response", payload: new Uint8Array(), raw: Buffer.from("an invented raw answer only B received") }], writer);
    const before = looseTree(directory);
    await packTrailSession({ directory, sessionId: a.sessionId, authority: finished }); // Keeps the shared blob: B is loose.
    const onlyB = looseTree(directory);
    await packTrailSession({ directory, sessionId: b.sessionId, authority: finished }); // Removes it: A's pack holds it.
    expect(existsSync(join(directory, "blobs", sha(shared)))).toBe(false);
    const report = await unpackTrailSession({ directory, sessionId: b.sessionId });
    expect(report.sharedRestored).toBe(1);
    expect(report.missingBlobs).toEqual([]);
    expect(oldStyleUnreadable(directory, b.sessionId)).toEqual([]);
    expect(looseTree(directory)).toEqual(onlyB); // Bytes, modes and millisecond mtimes, the shared blob included.
    expectReadable(directory, before);
  });

  it("bounds a cold index build per call and resumes it where it stopped", async () => {
    const directory = join(scratch(), "trail");
    const writer = exitedWriter();
    const sessions = Array.from({ length: 3 }, (_, session) => writeSession(directory,
      Array.from({ length: 4 }, (_, index): FixtureRecord => ({ chapter: 1, type: "request", payload: Buffer.from(`invented ${session}.${index}`) })), writer));
    const before = looseTree(directory);
    const target = sessions[0]!.sessionId;
    await expect(packTrailSession({ directory, sessionId: target, authority: finished, indexBudget: { files: 5 } })).rejects.toThrow("TRAIL_INDEX_INCOMPLETE");
    expect(looseTree(directory)).toEqual(before); // Nothing is packed or removed on an incomplete index.
    const { DatabaseSync } = trailSqlite();
    const index = new DatabaseSync(join(directory, "packs", "loose-refs.sqlite"), { readOnly: true });
    let kept: number;
    try { kept = Number(index.prepare("SELECT count(*) AS n FROM files WHERE name != 'session.json'").get()!.n); } finally { index.close(); }
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(12);
    const report = await packTrailSession({ directory, sessionId: target, authority: finished, indexBudget: { files: 100 } });
    expect(report.index).toMatchObject({ complete: true, read: 12 - kept }); // No record file is read twice.
    expectReadable(directory, before);
  });

  it("returns the index pages of packed sessions to the filesystem", async () => {
    const directory = join(scratch(), "trail");
    const { sessionId } = writeSession(directory, Array.from({ length: 400 }, (_, index): FixtureRecord => ({ chapter: 1 + (index % 4),
      type: "request", payload: Buffer.from(`invented request ${index}`) })), exitedWriter());
    const pages = () => {
      const { DatabaseSync } = trailSqlite();
      const index = new DatabaseSync(join(directory, "packs", "loose-refs.sqlite"), { readOnly: true });
      try { return { total: Number(index.prepare("PRAGMA page_count").get()!.page_count), free: Number(index.prepare("PRAGMA freelist_count").get()!.freelist_count) }; }
      finally { index.close(); }
    };
    await indexTrailReferences(directory);
    const built = pages();
    await packTrailSession({ directory, sessionId, authority: finished });
    const after = pages();
    expect(after.free).toBe(0);
    expect(after.total).toBeLessThan(built.total / 2);
  });

  it("skips the in-process seal while the index is incomplete, keeps its progress, and catches up later", async () => {
    vi.stubEnv("TRAIL_PACK", "1");
    onTestFinished(() => { vi.unstubAllEnvs(); });
    const directory = join(scratch(), "trail");
    const sessionId = randomUUID();
    const scope = { directory, enabled: true, sessionId };
    auditScope({ ...scope, context: { chapter: 1 } }, () => { for (let index = 0; index < 3; index += 1) auditRecord("invented", { index }); });
    writeSession(directory, Array.from({ length: 6 }, (_, index): FixtureRecord => ({ chapter: 1, type: "request", payload: Buffer.from(`invented ${index}`) })), exitedWriter());
    const before = looseTree(directory);
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      expect(await auditScope(scope, () => sealAuditChapters(1, undefined, { indexBudget: { files: 1 } }))).toBeNull();
      expect(stderr.mock.calls.map(([text]) => String(text)).join("")).toContain("MODEL_AUDIT_PACK_SKIPPED: TRAIL_INDEX_INCOMPLETE");
    } finally { stderr.mockRestore(); }
    expect(looseTree(directory)).toEqual(before);
    expect((await auditScope(scope, () => sealAuditChapters(1)))!.packs.map((pack) => pack.chapter)).toEqual([1]);
    expectReadable(directory, before);
  });
});

describe("decision trail packs: offline recompression", { timeout: 120_000 }, () => {
  const finished = { kind: "finished" } as const;
  // Small blocks, so invented fixtures span many blocks and some objects need a block of their own.
  const small = { level: 19, blockBytes: 4096, width: 3 };
  const uuidFolder = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  /** Chapters 1-3 and chapterless records; some payloads and raw bodies exceed a small block. */
  const invented = (count: number) => Array.from({ length: count }, (_, index): FixtureRecord => ({
    chapter: index % 4 === 3 ? null : 1 + (index % 3), type: index % 3 ? "request" : "response",
    payload: Buffer.from(`invented payload ${index} `.repeat(40 + index * 7)), raw: Buffer.from(`invented raw ${index} `.repeat(300)),
    partial: index === 4 ? Buffer.from("an invented interrupted stream") : undefined }));

  /** A finished session sealed into packs; `before` is its loose tree as written. */
  async function packedSession(records: FixtureRecord[]) {
    const directory = join(scratch(), "trail");
    const { sessionId, ids } = writeSession(directory, records, { pid: exitedPid(), host: auditWriterIdentity().host });
    const before = looseTree(directory);
    await packTrailSession({ directory, sessionId, authority: finished });
    return { directory, sessionId, ids, before };
  }

  /** Each pack file of a session: name -> SHA-256 of the file. */
  function packFiles(directory: string, sessionId: string) {
    const folder = join(directory, "packs", sessionId);
    return new Map(readdirSync(folder).filter((name) => name.endsWith(".trailpack") && !name.startsWith("."))
      .map((name) => [name, sha(readFileSync(join(folder, name)))]));
  }

  const leftovers = (directory: string, sessionId: string) => readdirSync(join(directory, "packs", sessionId)).filter((name) => name.startsWith("."));

  function packMeta(directory: string, sessionId: string, name: string) {
    const { DatabaseSync } = trailSqlite();
    const db = new DatabaseSync(join(directory, "packs", sessionId, name), { readOnly: true });
    try { return Object.fromEntries(db.prepare("SELECT key, value FROM meta").all().map((row) => [String(row.key), String(row.value)])); }
    finally { db.close(); }
  }

  /** The catalog lists exactly the pack files on disk, with their size and mtime, and one route per object. */
  function expectCatalogMatchesDisk(directory: string) {
    const onDisk = readdirSync(join(directory, "packs")).filter((name) => uuidFolder.test(name)).flatMap((session) =>
      readdirSync(join(directory, "packs", session)).filter((name) => name.endsWith(".trailpack") && !name.startsWith(".")).map((name) => `${session}/${name}`));
    const { DatabaseSync } = trailSqlite();
    const catalog = new DatabaseSync(join(directory, "packs", "catalog.sqlite"), { readOnly: true });
    try {
      const rows = catalog.prepare("SELECT id, file, objects, stored_bytes, mtime_ms FROM packs").all();
      expect(rows.map((row) => String(row.file)).sort()).toEqual(onDisk.sort());
      for (const row of rows) {
        const stat = statSync(join(directory, "packs", String(row.file)));
        expect([Number(row.stored_bytes), Number(row.mtime_ms)], String(row.file)).toEqual([stat.size, Math.round(stat.mtimeMs)]);
        expect(Number(catalog.prepare("SELECT count(*) AS n FROM routes WHERE pack = ?").get(row.id)!.n)).toBe(Number(row.objects));
      }
    } finally { catalog.close(); }
  }

  it("round-trips random packs: the same objects, an exact unpack, and v1 blocks any reader decodes", async () => {
    const bytes = fc.uint8Array({ minLength: 0, maxLength: 9000 });
    const record = fc.record({ chapter: fc.option(fc.integer({ min: 0, max: 2 }), { nil: null }),
      type: fc.constantFrom("request", "response", "operation_start"), payload: bytes, raw: bytes, partial: fc.option(bytes, { nil: undefined }) });
    await fc.assert(fc.asyncProperty(fc.array(record, { minLength: 1, maxLength: 30 }), fc.constantFrom(1, 3, 19), async (records, level) => {
      const { directory, sessionId, before } = await packedSession(records);
      const files = packFiles(directory, sessionId);
      const settings = { ...small, level };
      const report = await recompressTrailPacks({ directory, sessionId, settings });
      expect(report.packs.map((pack) => basename(pack.file)).sort()).toEqual([...files.keys()].sort());
      expectReadable(directory, before);
      expectCatalogMatchesDisk(directory);
      expect(leftovers(directory, sessionId)).toEqual([]);
      for (const name of files.keys()) {
        expect(packMeta(directory, sessionId, name)).toMatchObject({ format: "lotm-trail-pack-v1", level: String(level), block_bytes: "4096" });
        alterPack(directory, sessionId, (db) => {
          // The unchanged reader's decode: one standard frame per block, default decoder limits.
          for (const block of db.prepare("SELECT raw_size, data FROM blocks").all()) {
            expect(zstdDecompressSync(block.data as Uint8Array).length).toBe(Number(block.raw_size));
          }
        }, name);
      }
      const again = await recompressTrailPacks({ directory, sessionId, settings });
      expect(again.packs).toEqual([]);
      expect(again.alreadyRecompressed.length).toBe(files.size);
      await unpackTrailSession({ directory, sessionId });
      expect(looseTree(directory)).toEqual(before); // Paths, bytes, modes and millisecond mtimes.
    }), { numRuns: 10 });
  });

  it("leaves export, verify output and request reconstruction byte-identical (default settings)", async () => {
    const root = scratch();
    const records: FixtureRecord[] = [];
    for (let index = 0; index < 24; index += 1) {
      const chapter = index < 3 ? null : 1 + (index % 3);
      const body = `{"invented":${index},"z":"key order kept","pad":"${"x".repeat(index * 40)}"}`;
      records.push({ chapter, type: "request", payload: Buffer.from(JSON.stringify({ method: "POST", endpoint: "https://fixture.invalid/chat",
        body, bodyHash: sha(body), bodyCoverage: "exact_utf8" })) });
      records.push({ chapter, type: "response", payload: new Uint8Array(), raw: Buffer.from(`invented raw ${index}`) });
    }
    const { directory, sessionId } = await packedSession(records);
    const exportAll = async (label: string) => {
      const results = [];
      for (const chapter of [undefined, 2]) {
        const out = join(root, `bundle-${label}-${chapter}`);
        const exported = await exportAuditBundle({ directory, out, chapter });
        const manifest = { ...JSON.parse(readFileSync(join(out, "manifest.json"), "utf8")), createdAt: null };
        const request = exported.requests.find((entry) => entry.exactBody)!;
        results.push({ exported, manifest, verify: JSON.stringify(await verifyAuditBundle(out), null, 2),
          request: await reconstructAuditRequest(out, request.id) });
      }
      return results;
    };
    const before = await exportAll("before");
    const report = await recompressTrailPacks({ directory, sessionId });
    expect(report.packs.length).toBe(4);
    expect(packMeta(directory, sessionId, "chapter-0001.1.trailpack")).toMatchObject({
      level: String(trailRecompressSettings.level), block_bytes: String(trailRecompressSettings.blockBytes) });
    expect(await exportAll("after")).toEqual(before);
  });

  // A new pack that disagrees with the old one in any way the reader would notice.
  const reframe = (db: import("node:sqlite").DatabaseSync, where: string) => {
    const object = db.prepare(`SELECT key, block, offset, size FROM objects WHERE ${where} AND size > 0 LIMIT 1`).get()!;
    const block = Buffer.from(zstdDecompressSync(db.prepare("SELECT data FROM blocks WHERE id = ?").get(object.block)!.data as Uint8Array));
    block[Number(object.offset)] ^= 0xff;
    db.prepare("UPDATE blocks SET data = ? WHERE id = ?").run(zstdCompressSync(block, { params: { [zlib.ZSTD_c_checksumFlag]: 1 } }), object.block);
    return { key: object.key as Uint8Array, bytes: block.subarray(Number(object.offset), Number(object.offset) + Number(object.size)) };
  };
  const temporaryCorruptions = {
    unreadable_block: (db: import("node:sqlite").DatabaseSync) => { db.prepare("UPDATE blocks SET data = ? WHERE id = 0").run(Buffer.from("not a zstd frame")); },
    blob_bytes: (db: import("node:sqlite").DatabaseSync) => { reframe(db, "sha256 IS NULL"); },
    record_bytes_with_matching_digest: (db: import("node:sqlite").DatabaseSync) => {
      const changed = reframe(db, "sha256 IS NOT NULL");
      db.prepare("UPDATE objects SET sha256 = ? WHERE key = ?").run(createHash("sha256").update(changed.bytes).digest(), changed.key);
    },
    digest_column: (db: import("node:sqlite").DatabaseSync) => { db.prepare("UPDATE objects SET sha256 = zeroblob(32) WHERE key = (SELECT key FROM objects WHERE sha256 IS NOT NULL LIMIT 1)").run(); },
    object_dropped: (db: import("node:sqlite").DatabaseSync) => { db.prepare("DELETE FROM objects WHERE key = (SELECT key FROM objects LIMIT 1)").run(); },
    mode: (db: import("node:sqlite").DatabaseSync) => { db.prepare("UPDATE objects SET mode = 420 WHERE key = (SELECT key FROM objects LIMIT 1)").run(); },
    mtime: (db: import("node:sqlite").DatabaseSync) => { db.prepare("UPDATE objects SET mtime_ms = mtime_ms + 1 WHERE key = (SELECT key FROM objects LIMIT 1)").run(); },
    identity_meta: (db: import("node:sqlite").DatabaseSync) => { db.prepare("UPDATE meta SET value = '7' WHERE key = 'part'").run(); },
  };
  it.each(Object.keys(temporaryCorruptions) as Array<keyof typeof temporaryCorruptions>)(
    "replaces nothing when the new pack differs from the old one (%s)", async (kind) => {
      const { directory, sessionId, before } = await packedSession(invented(16));
      const files = packFiles(directory, sessionId);
      const steps: string[] = [];
      await expect(recompressTrailPacks({ directory, sessionId, settings: small, hooks: { step: (step) => {
        steps.push(step);
        if (step !== "recompress_synced") return;
        const temporary = leftovers(directory, sessionId).find((name) => name.endsWith(".tmp"))!;
        alterPack(directory, sessionId, temporaryCorruptions[kind], temporary);
      } } })).rejects.toThrow("TRAIL_RECOMPRESS_VERIFY_FAILED");
      expect(steps).toEqual(["recompress_written", "recompress_synced"]); // Refused before the replacement, not undone after it.
      expect(packFiles(directory, sessionId)).toEqual(files);
      expect(leftovers(directory, sessionId)).toEqual([]);
      expectCatalogMatchesDisk(directory);
      expectReadable(directory, before);
      // A clean rerun recompresses every pack.
      expect((await recompressTrailPacks({ directory, sessionId, settings: small })).packs.length).toBe(files.size);
      expectReadable(directory, before);
    });

  const recompressSteps: TrailRecompressStep[] = ["recompress_written", "recompress_synced", "recompress_verified", "recompress_replaced",
    "recompress_registered", "recompress_reader_verified"];
  it.each(recompressSteps)("survives an interruption at %s: the name holds the old or the verified new pack; a rerun completes", async (step) => {
    const { directory, sessionId, before } = await packedSession(invented(16));
    const files = packFiles(directory, sessionId);
    await expect(recompressTrailPacks({ directory, sessionId, settings: small,
      hooks: { step: (name) => { if (name === step) throw new Error("SIMULATED_INTERRUPTION"); } } })).rejects.toThrow("SIMULATED_INTERRUPTION");
    expectReadable(directory, before);
    const report = await recompressTrailPacks({ directory, sessionId, settings: small });
    expect(report.packs.length + report.alreadyRecompressed.length).toBe(files.size);
    expect(leftovers(directory, sessionId)).toEqual([]); // The rerun swept the temporary and the link to the old file.
    expectCatalogMatchesDisk(directory);
    expectReadable(directory, before);
    for (const name of files.keys()) expect(packMeta(directory, sessionId, name).block_bytes).toBe("4096");
    await unpackTrailSession({ directory, sessionId });
    expect(looseTree(directory)).toEqual(before);
  });

  it.each(["recompress_synced", "recompress_replaced"] as const)("survives a real SIGKILL at %s", async (step) => {
    const root = scratch();
    const { directory, sessionId, before } = await packedSession(invented(16));
    const packer = fileURLToPath(new URL("../../../llm/src/trail-pack.ts", import.meta.url));
    const script = join(root, "kill.mts");
    writeFileSync(script, `import { recompressTrailPacks } from ${JSON.stringify(packer)};
const [directory, sessionId, step] = process.argv.slice(2);
await recompressTrailPacks({ directory, sessionId, settings: ${JSON.stringify(small)},
  hooks: { step: (name) => { if (name === step) process.kill(process.pid, "SIGKILL"); } } });\n`);
    const child = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "--import", "tsx", script, directory, sessionId, step],
      { cwd: fileURLToPath(new URL("../../", import.meta.url)), encoding: "utf8" });
    expect(child.signal).toBe("SIGKILL");
    expect(leftovers(directory, sessionId).length).toBeGreaterThan(0);
    expectReadable(directory, before);
    await recompressTrailPacks({ directory, sessionId, settings: small });
    expect(leftovers(directory, sessionId)).toEqual([]);
    expectCatalogMatchesDisk(directory);
    expectReadable(directory, before);
  });

  it("puts the old pack back when the new file does not read back through the catalog", async () => {
    const { directory, sessionId, before } = await packedSession(invented(16));
    const files = packFiles(directory, sessionId);
    await expect(recompressTrailPacks({ directory, sessionId, settings: small, hooks: { step: (step) => {
      // Damage after the replacement: only the read-back through a fresh reader can see it.
      if (step === "recompress_registered") alterPack(directory, sessionId, (db) => { db.prepare("UPDATE blocks SET data = ?").run(Buffer.from("not a zstd frame")); }, "chapter-0001.1.trailpack");
    } } })).rejects.toThrow("TRAIL_RECOMPRESS_VERIFY_FAILED");
    expect(packFiles(directory, sessionId)).toEqual(files);
    expect(leftovers(directory, sessionId)).toEqual([]);
    expectCatalogMatchesDisk(directory);
    expectReadable(directory, before);
  });

  it("refuses an old pack whose objects fail their digests and changes nothing", async () => {
    const { directory, sessionId } = await packedSession(invented(8));
    alterPack(directory, sessionId, (db) => { reframe(db, "sha256 IS NULL"); }, "chapter-0001.1.trailpack");
    const files = packFiles(directory, sessionId);
    await expect(recompressTrailPacks({ directory, sessionId, settings: small })).rejects.toThrow("TRAIL_RECOMPRESS_SOURCE_CORRUPT");
    expect(packFiles(directory, sessionId)).toEqual(files);
    expect(leftovers(directory, sessionId)).toEqual([]);
  });

  it("recompresses one chapter on request, rejects settings old readers could not decode, and keeps long-lived readers correct", async () => {
    const { directory, sessionId, before } = await packedSession(invented(16));
    const payload = Buffer.from(`invented raw 0 `.repeat(300)); // A raw response body sealed in chapter 1.
    expect(readTrailBlob(sha(payload), directory)).toEqual(payload); // The process-wide memo store opens the old pack.
    const store = openTrailStore(directory);
    expect(store.readBlob(sha(payload))).toEqual(payload);
    await expect(recompressTrailPacks({ directory, sessionId, settings: { ...small, blockBytes: 128 << 20 } })).rejects.toThrow("TRAIL_RECOMPRESS_SETTINGS_INVALID");
    await expect(recompressTrailPacks({ directory, sessionId, settings: { ...small, level: 0 } })).rejects.toThrow("TRAIL_RECOMPRESS_SETTINGS_INVALID");
    const report = await recompressTrailPacks({ directory, sessionId, chapter: 1, settings: small });
    expect(report.packs.map((pack) => basename(pack.file))).toEqual(["chapter-0001.1.trailpack"]);
    expect(packMeta(directory, sessionId, "chapter-0002.1.trailpack").level).toBe("3");
    try {
      expect(store.readBlob(sha(payload))).toEqual(payload);
      for (const [path, file] of before) expect(sha(store.readFile(path)!), path).toBe(sha(file.bytes));
    } finally { store.close(); }
    expect(readTrailBlob(sha(payload), directory)).toEqual(payload);
    expect(reindexTrailPacks(directory)).toEqual({ registered: 4, unreadablePacks: [] });
    expectReadable(directory, before);
  });
});
