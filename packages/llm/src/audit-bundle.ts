import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { auditFormat, auditHash, modelAuditRoot } from "./audit";
import { openTrailStore, type TrailStore } from "./trail-store.mjs";

const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const idSchema = z.uuid();
const blobSchema = z.object({ hash: hashSchema, bytes: z.number().int().nonnegative() });
const recordSchema = z.object({
  format: z.literal(auditFormat), id: idSchema, parentId: idSchema.nullable(),
  sequence: z.number().int().nonnegative().optional(),
  context: z.record(z.string(), z.unknown()), at: z.string(), type: z.string(), payload: blobSchema,
});
type RecordEntry = z.infer<typeof recordSchema>;
const bundleSchema = z.object({
  format: z.literal("lotm-audit-bundle-v1"), createdAt: z.string(),
  selection: z.object({ chapter: z.number().optional(), book: z.string().optional(), sessionId: idSchema.optional() }),
  sessions: z.array(z.object({ id: idSchema, content: blobSchema })),
  records: z.array(z.object({ id: idSchema, sessionId: idSchema, content: blobSchema })),
  attachments: z.array(z.object({ name: z.string(), content: blobSchema })),
  blobs: z.array(hashSchema), gaps: z.array(z.string()),
});

/** Blob links have one mechanical representation; text, paths and URLs are never followed. */
function references(value: unknown): Array<z.infer<typeof blobSchema>> {
  if (!value || typeof value !== "object") return [];
  const ref = blobSchema.safeParse(value);
  if (ref.success) return [ref.data];
  return Object.values(value).flatMap(references);
}

/**
 * The reader's refusal to read a session's own packs: one of them cannot be opened, or
 * holds bytes that fail their digest. That session is uncertain, not empty; other
 * sessions are unaffected, so a listing or export reports it rather than stopping.
 */
function packedSessionUnreadable(error: unknown) {
  return error instanceof Error && (error.message === "TRAIL_PACK_UNREADABLE" || error.message === "TRAIL_PACK_OBJECT_CORRUPT") ? error.message : null;
}

type ListedSession =
  | { id: string; session: { startedAt?: string; code?: { revision?: string } } & Record<string, unknown>; records: number; unreadable?: undefined }
  | { id: string; session: null; records: null; unreadable: string };

/** Loose and packed sessions alike, read through the single trail accessor. */
export async function listAuditSessions(directory = modelAuditRoot): Promise<ListedSession[]> {
  const store = openTrailStore(directory);
  try {
    return store.listSessions().filter((id) => idSchema.safeParse(id).success).map((id): ListedSession => {
      try {
        const manifest = store.readSessionManifest(id);
        if (!manifest) throw new Error("AUDIT_SESSION_MANIFEST_UNAVAILABLE");
        return { id, session: JSON.parse(manifest.toString("utf8")), records: store.listRecordIds(id).length };
      } catch (error) {
        const unreadable = packedSessionUnreadable(error);
        if (!unreadable) throw error;
        return { id, session: null, records: null, unreadable };
      }
    });
  } finally { store.close(); }
}

type ExportInput = {
  directory?: string; out: string; chapter?: number; book?: string; sessionId?: string;
  attachments?: Array<{ name: string; value: unknown }>;
};

/** Read-only source, new private destination; no model, database or cache is needed. */
export async function exportAuditBundle(input: ExportInput) {
  const store = openTrailStore(input.directory ?? modelAuditRoot);
  try { await writeAuditBundle(store, input); } finally { store.close(); }
  return verifyAuditBundle(input.out);
}

/** Loose and packed records alike: every trail read goes through the accessor. */
async function writeAuditBundle(store: TrailStore, input: ExportInput) {
  const directory = input.directory ?? modelAuditRoot;
  if (input.sessionId) idSchema.parse(input.sessionId);
  if (input.chapter !== undefined && (!Number.isSafeInteger(input.chapter) || input.chapter < 1)) throw new Error("AUDIT_CHAPTER_INVALID");
  const selection = { chapter: input.chapter, book: input.book, sessionId: input.sessionId };
  const entries = new Map<string, { sessionId: string; record: RecordEntry; bytes: Buffer }>();
  const sessions = await listAuditSessions(directory);
  const gaps: string[] = [];
  for (const session of sessions) {
    // A session whose own packs cannot be read may hold selected records, ancestors or
    // cache origins: the bundle says so explicitly instead of treating it as empty.
    let stored: Array<{ id: string; bytes: Buffer }>;
    try {
      if (session.session === null) throw new Error(session.unreadable);
      stored = store.readSessionRecords(session.id);
    } catch (error) {
      if (!packedSessionUnreadable(error)) throw error;
      gaps.push(`session_unreadable:${session.id}`);
      continue;
    }
    for (const { bytes } of stored) {
      const record = recordSchema.parse(JSON.parse(bytes.toString("utf8")));
      if (entries.has(record.id)) throw new Error("AUDIT_DUPLICATE_RECORD");
      entries.set(record.id, { sessionId: session.id, record, bytes });
    }
  }
  const selected = new Set([...entries.values()].filter(({ sessionId, record }) =>
    (!input.sessionId || sessionId === input.sessionId)
    && (input.chapter === undefined || record.context.chapter === input.chapter)
    && (!input.book || record.context.book === input.book || record.context.bookId === input.book),
  ).map(({ record }) => record.id));
  if (store.hasCaptureIncompleteMarker()) gaps.push("archive_reported_capture_failure");
  if (!selected.size) gaps.push("no_matching_records");
  const byParent = new Map<string, string[]>();
  for (const { record } of entries.values()) {
    if (record.parentId) {
      const children = byParent.get(record.parentId) ?? [];
      children.push(record.id);
      byParent.set(record.parentId, children);
    }
  }
  const rawPayload = async (record: RecordEntry) => {
    try {
      const bytes = store.readBlob(record.payload.hash);
      if (!bytes || auditHash(bytes) !== record.payload.hash) throw new Error("AUDIT_BLOB_CORRUPT");
      return JSON.parse(bytes.toString("utf8"));
    } catch { gaps.push(`payload_unavailable:${record.id}`); return null; }
  };
  // Include ancestry and the exact generating cache operation, never unrelated siblings.
  for (const next of selected) {
    const entry = entries.get(next);
    if (!entry) { gaps.push(`record_unavailable:${next}`); continue; }
    if (entry.record.parentId) selected.add(entry.record.parentId);
    if (entry.record.type === "operation_start") {
      for (const child of byParent.get(next) ?? []) {
        if (["operation_succeeded", "operation_failed"].includes(entries.get(child)!.record.type)) selected.add(child);
      }
    }
    if (entry.record.type === "cache_hit") {
      const payload = await rawPayload(entry.record);
      const origin = z.object({ sessionId: idSchema, recordId: idSchema }).safeParse(payload?.origin);
      if (!origin.success) { gaps.push(`cache_origin_unavailable:${next}`); continue; }
      if (entries.get(origin.data.recordId)?.sessionId !== origin.data.sessionId) {
        gaps.push(`cache_origin_unavailable:${next}`); continue;
      }
      const descendants = new Set([origin.data.recordId]);
      for (const id of descendants) for (const child of byParent.get(id) ?? []) descendants.add(child);
      for (const id of descendants) selected.add(id);
    }
  }
  await mkdir(input.out, { mode: 0o700 }); // Exclusive: never overwrite an audit.
  await mkdir(join(input.out, "blobs"), { mode: 0o700 });
  const copied = new Set<string>();
  const put = async (bytes: Buffer) => {
    const hash = auditHash(bytes);
    if (!copied.has(hash)) {
      await writeFile(join(input.out, "blobs", hash), bytes, { flag: "wx", mode: 0o600 });
      copied.add(hash);
    }
    return { hash, bytes: bytes.length };
  };
  const copy = async (ref: z.infer<typeof blobSchema>) => {
    if (copied.has(ref.hash)) return;
    try {
      const bytes = store.readBlob(ref.hash);
      if (!bytes || auditHash(bytes) !== ref.hash || bytes.length !== ref.bytes) throw new Error("AUDIT_BLOB_CORRUPT");
      await put(bytes);
    } catch { gaps.push(`blob_unavailable:${ref.hash}`); }
  };
  const records = [];
  const additionalAttachments = [...(input.attachments ?? [])];
  const includedSessions = new Set<string>();
  for (const id of selected) {
    const entry = entries.get(id);
    if (!entry) continue;
    includedSessions.add(entry.sessionId);
    records.push({ id, sessionId: entry.sessionId, content: await put(entry.bytes) });
    await copy(entry.record.payload);
    // Only response events carry raw transport blob references. Arbitrary model
    // text/tool data containing hash-shaped objects must not cause file traversal.
    if (entry.record.type === "response") {
      const payload = await rawPayload(entry.record);
      const raw = blobSchema.safeParse(payload?.raw);
      if (raw.success) await copy(raw.data);
    }
    if (entry.record.type === "request") {
      const bytes = store.readPartialResponse(entry.sessionId, id);
      // Interrupted streams are explicitly incomplete, never an invented response.
      if (bytes) additionalAttachments.push({ name: `incomplete-response:${id}`, value: { requestId: id, complete: false, base64: bytes.toString("base64") } });
    }
  }
  const manifests = [];
  for (const id of includedSessions) {
    const bytes = store.readSessionManifest(id);
    if (!bytes) throw new Error("AUDIT_SESSION_MANIFEST_UNAVAILABLE");
    const manifest = JSON.parse(bytes.toString("utf8"));
    for (const ref of references(manifest.code)) await copy(ref);
    manifests.push({ id, content: await put(bytes) });
  }
  const attachments = [];
  for (const attachment of additionalAttachments) attachments.push({ name: attachment.name,
    content: await put(Buffer.from(JSON.stringify(attachment.value))) });
  const bundle = bundleSchema.parse({ format: "lotm-audit-bundle-v1", createdAt: new Date().toISOString(),
    selection, sessions: manifests, records, attachments, blobs: [...copied].sort(), gaps: [...new Set(gaps)] });
  await writeFile(join(input.out, "manifest.json"), JSON.stringify(bundle, null, 2), { flag: "wx", mode: 0o600 });
}

/** Verify integrity and coverage from the bundle alone. Success is not a semantic-quality verdict. */
export async function verifyAuditBundle(directory: string) {
  const bundle = bundleSchema.parse(JSON.parse(await readFile(join(directory, "manifest.json"), "utf8")));
  const gaps = [...bundle.gaps];
  const invalid = new Set<string>();
  const sizes = new Map<string, number>();
  const store = openTrailStore(directory);
  for (const hash of bundle.blobs) {
    try {
      const bytes = store.readBlob(hash);
      if (!bytes) throw new Error("AUDIT_BLOB_UNAVAILABLE");
      if (auditHash(bytes) !== hash) invalid.add(hash);
      sizes.set(hash, bytes.length);
    }
    catch { invalid.add(hash); }
  }
  const read = async (ref: z.infer<typeof blobSchema>): Promise<Record<string, any> | null> => {
    if (!sizes.has(ref.hash) || invalid.has(ref.hash)) { gaps.push(`blob_unavailable:${ref.hash}`); return null; }
    const bytes = store.readBlob(ref.hash)!;
    if (bytes.length !== ref.bytes) { gaps.push(`blob_size_invalid:${ref.hash}`); return null; }
    return JSON.parse(bytes.toString("utf8"));
  };
  const records = [];
  for (const entry of bundle.records) {
    const record = recordSchema.safeParse(await read(entry.content));
    if (!record.success || record.data.id !== entry.id) { gaps.push(`record_invalid:${entry.id}`); continue; }
    records.push({ record: record.data, payload: await read(record.data.payload) });
  }
  for (const session of bundle.sessions) {
    const manifest = await read(session.content);
    if (!manifest?.code?.files?.length) gaps.push(`code_provenance_unavailable:${session.id}`);
    for (const ref of references(manifest?.code)) {
      if (sizes.get(ref.hash) !== ref.bytes || invalid.has(ref.hash)) gaps.push(`code_unavailable:${ref.hash}`);
    }
  }
  for (const attachment of bundle.attachments) await read(attachment.content);
  const known = new Set(records.map(({ record }) => record.id));
  const finished = new Set(records.filter(({ record }) => ["operation_succeeded", "operation_failed"].includes(record.type)).map(({ record }) => record.parentId));
  const responses = new Map(records.filter(({ record, payload }) => record.type === "response" && payload).map(({ payload }) => [payload!.requestId, payload!]));
  const failures = new Set(records.filter(({ record }) => record.type === "request_failed").map(({ payload }) => payload?.requestId));
  const requests = [];
  for (const { record, payload } of records) {
    if (record.parentId && !known.has(record.parentId)) gaps.push(`parent_unavailable:${record.id}`);
    if (record.type === "operation_start" && !finished.has(record.id)) gaps.push(`operation_unfinished:${record.id}`);
    if (record.type !== "request") continue;
    const exact = typeof payload?.body === "string" && auditHash(payload.body) === payload.bodyHash;
    if (!exact) gaps.push(`request_body_unavailable:${record.id}`);
    const response = responses.get(record.id);
    const raw = blobSchema.safeParse(response?.raw);
    if (response && (!raw.success || sizes.get(raw.data.hash) !== raw.data.bytes || invalid.has(raw.data.hash))) gaps.push(`response_body_unavailable:${record.id}`);
    if (response && !response.complete) gaps.push(`response_incomplete:${record.id}`);
    if (!response && !failures.has(record.id)) gaps.push(`request_unfinished:${record.id}`);
    requests.push({ id: record.id, context: record.context, endpoint: payload?.endpoint, exactBody: exact,
      outcome: failures.has(record.id) ? "failed" : response?.complete ? "response_recorded" : "unfinished" });
  }
  store.close();
  return { integrity: invalid.size ? "invalid" : "verified", invalidBlobs: [...invalid],
    coverage: gaps.length ? "incomplete" : "recorded", gaps: [...new Set(gaps)],
    sessions: bundle.sessions.length, records: records.length, requests };
}

/** Reconstruct the exact serialized request without re-stringifying JSON or contacting a model. */
export async function reconstructAuditRequest(directory: string, requestId: string) {
  idSchema.parse(requestId);
  const bundle = bundleSchema.parse(JSON.parse(await readFile(join(directory, "manifest.json"), "utf8")));
  const entry = bundle.records.find((record) => record.id === requestId);
  if (!entry) throw new Error("AUDIT_REQUEST_UNAVAILABLE");
  const store = openTrailStore(directory);
  const read = async (ref: z.infer<typeof blobSchema>) => {
    const bytes = store.readBlob(ref.hash);
    if (!bytes || auditHash(bytes) !== ref.hash || bytes.length !== ref.bytes) throw new Error("AUDIT_BLOB_CORRUPT");
    return JSON.parse(bytes.toString("utf8"));
  };
  const record = recordSchema.parse(await read(entry.content));
  if (record.type !== "request") throw new Error("AUDIT_RECORD_NOT_REQUEST");
  const payload = await read(record.payload);
  store.close();
  if (typeof payload.body !== "string" || auditHash(payload.body) !== payload.bodyHash) throw new Error("AUDIT_REQUEST_BODY_UNAVAILABLE");
  return { method: payload.method as string, endpoint: payload.endpoint as string,
    body: payload.body as string, bodyHash: payload.bodyHash as string };
}
