import { afterEach, describe, expect, it } from "vitest";
import fc from "fast-check";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { auditRecord, auditScope, auditWriterIdentity } from "@lotm/llm/audit";
import { exportAuditBundle, listAuditSessions, reconstructAuditRequest, verifyAuditBundle } from "@lotm/llm/audit-bundle";
import { openTrailStore, readTrailBlob, trailSqlite } from "@lotm/llm/trail-store";
import {
  packTrailSession, reindexTrailPacks, sealAuditChapters, trailWriterState, unpackTrailSession,
  type TrailPackStep, type TrailUnpackStep,
} from "@lotm/llm/trail-pack";

// Every byte below is invented test content; no source or model output is used.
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
function writeSession(directory: string, records: FixtureRecord[], writer: Writer, sessionId = randomUUID()) {
  const session = join(directory, "sessions", sessionId);
  mkdirSync(join(session, "records"), { recursive: true, mode: 0o700 });
  mkdirSync(join(directory, "blobs"), { recursive: true, mode: 0o700 });
  const blob = (bytes: Uint8Array) => {
    const hash = sha(bytes);
    const path = join(directory, "blobs", hash);
    if (!existsSync(path)) writeFileSync(path, bytes, { mode: 0o600 });
    return { hash, bytes: bytes.length };
  };
  const code = blob(Buffer.from(`export const invented = "${sessionId}";\n`));
  writeFileSync(join(session, "session.json"), JSON.stringify({ format: "lotm-decision-trail-v1", sessionId,
    startedAt: new Date().toISOString(), node: process.version, ...(writer ? { writer } : {}),
    code: { revision: "invented", files: [{ path: "invented.ts", content: code }] } }), { mode: 0o600 });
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

  const packSteps: TrailPackStep[] = ["selected", "pack_written", "pack_synced", "pack_renamed", "catalog_registered", "verified", "loose_removing", "loose_removed"];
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
    // The dead packer's lock is stale and its temporaries are swept by the next run.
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

  it("rebuilds a lost catalog from the self-describing packs", async () => {
    const directory = join(scratch(), "trail");
    const { sessionId } = writeSession(directory, [{ chapter: 1, type: "request", payload: Buffer.from("invented") }],
      { pid: exitedPid(), host: auditWriterIdentity().host });
    const before = looseTree(directory);
    await packTrailSession({ directory, sessionId, authority: { kind: "finished" } });
    rmSync(join(directory, "packs", "catalog.sqlite"));
    expect(() => openTrailStore(directory).listSessions()).toThrow("TRAIL_CATALOG_MISSING");
    expect(reindexTrailPacks(directory).registered).toBe(2);
    expectReadable(directory, before);
  });

  it("seals the writer's own committed chapters in process, and TRAIL_PACK=0 keeps loose files", async () => {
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
      process.env.TRAIL_PACK = "0";
      expect(await auditScope(scope, () => sealAuditChapters(2))).toBeNull();
      expect(looseTree(directory)).toEqual(before);
      delete process.env.TRAIL_PACK;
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
