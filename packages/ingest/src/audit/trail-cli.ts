import { mkdir, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { exportAuditBundle, listAuditSessions, reconstructAuditRequest, verifyAuditBundle } from "@lotm/llm/audit-bundle";
import { modelAuditRoot } from "@lotm/llm/audit";
import { auditTrainingData } from "./training-data";

const workspace = fileURLToPath(new URL("../../../../", import.meta.url));
const privateRoot = resolve(workspace, ".data");
async function privatePath(value: string) {
  const path = resolve(workspace, value);
  const rel = relative(privateRoot, path);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("AUDIT_PATH_MUST_BE_PRIVATE_SUBDIRECTORY");
  // A lexically private path must not escape through a symlink into public/.
  const canonicalRoot = resolve(await realpath(workspace), ".data");
  let ancestor = path;
  for (;;) {
    try {
      const actual = await realpath(ancestor);
      const inside = relative(canonicalRoot, actual);
      if (inside.startsWith("..") || isAbsolute(inside)) throw new Error("AUDIT_PATH_MUST_BE_PRIVATE_SUBDIRECTORY");
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      if (ancestor === privateRoot) break; // A not-yet-created .data directory.
      ancestor = dirname(ancestor);
    }
  }
  return path;
}

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2).filter((arg) => arg !== "--"), options: {
    list: { type: "boolean" }, chapter: { type: "string" }, book: { type: "string" }, session: { type: "string" },
    out: { type: "string" }, verify: { type: "string" }, request: { type: "string" },
    "with-corpus": { type: "boolean" }, "training-inventory": { type: "boolean" }, help: { type: "boolean" },
  } });
  if (values.help) {
    console.log("Private read-only decision trail (no model calls):\n--list\n--chapter N [--book SLUG_OR_ID] [--session UUID] [--with-corpus] --out .data/audit-bundles/NAME\n--verify .data/audit-bundles/NAME\n--verify .data/audit-bundles/NAME --request UUID --out .data/replay/NAME\nRequest reconstruction writes exact body.json plus metadata.json, never sends it. Credentials are not included.\nWithout --with-corpus, export/verify/reconstruction needs no database. Bundles may explicitly report missing historical origins or unfinished work.");
    console.log("--verify BUNDLE --training-inventory --out .data/training-audits/NAME: private mechanical candidate inventory; no model calls, labels, training, or corpus writes.");
    return;
  }
  if (values.list) {
    const sessions = await listAuditSessions();
    console.log(JSON.stringify(sessions.map(({ id, records, session }) => ({ id, records, startedAt: session.startedAt, revision: session.code?.revision })), null, 2));
    return;
  }
  if (values.verify) {
    const directory = await privatePath(values.verify);
    if (values["training-inventory"]) {
      if (!values.out || values.request) throw new Error("TRAINING_INVENTORY_OUTPUT_REQUIRED_NO_REQUEST");
      const result = await auditTrainingData(directory);
      const out = await privatePath(values.out);
      if (relative(modelAuditRoot, out) === "" || !relative(modelAuditRoot, out).startsWith("..")) throw new Error("AUDIT_EXPORT_OUTSIDE_LIVE_ARCHIVE_REQUIRED");
      await mkdir(dirname(out), { recursive: true, mode: 0o700 });
      await mkdir(out, { mode: 0o700 });
      await writeFile(resolve(out, "inventory.json"), JSON.stringify(result, null, 2), { flag: "wx", mode: 0o600 });
      console.log(JSON.stringify({ out, ...result.summary }, null, 2));
      return;
    }
    if (values.request) {
      if (!values.out) throw new Error("AUDIT_OUTPUT_REQUIRED");
      const request = await reconstructAuditRequest(directory, values.request);
      const out = await privatePath(values.out);
      await mkdir(dirname(out), { recursive: true, mode: 0o700 });
      await mkdir(out, { mode: 0o700 });
      await writeFile(resolve(out, "body.json"), request.body, { flag: "wx", mode: 0o600 });
      await writeFile(resolve(out, "metadata.json"), JSON.stringify({ ...request, body: undefined }), { flag: "wx", mode: 0o600 });
      console.log(JSON.stringify({ status: "reconstructed_not_sent", out, bodyHash: request.bodyHash }));
    } else {
      const result = await verifyAuditBundle(directory);
      console.log(JSON.stringify(result, null, 2));
      if (result.integrity !== "verified") process.exitCode = 1;
    }
    return;
  }
  if (values["training-inventory"]) throw new Error("TRAINING_INVENTORY_VERIFY_REQUIRED");
  if (values.request) throw new Error("AUDIT_VERIFY_BUNDLE_REQUIRED");
  if (!values.out) throw new Error("AUDIT_OUTPUT_REQUIRED");
  const chapter = values.chapter === undefined ? undefined : Number(values.chapter);
  if (chapter !== undefined && (!Number.isSafeInteger(chapter) || chapter < 1)) throw new Error("AUDIT_CHAPTER_INVALID");
  const attachments: Array<{ name: string; value: unknown }> = [];
  if (values["with-corpus"]) {
    if (chapter === undefined) throw new Error("AUDIT_CORPUS_CHAPTER_REQUIRED");
    const { getConfig } = await import("../config");
    const { loadJevCorpus, loadJevChapterTrace } = await import("./jev-corpus");
    const config = getConfig();
    if (values.book) config.BOOK_SLUG = values.book;
    const corpus = await loadJevCorpus(config, chapter);
    const trace = await loadJevChapterTrace(config, corpus.book.id, chapter);
    attachments.push({ name: "corpus_at_export", value: corpus }, { name: "database_trace_at_export", value: trace });
  }
  const out = await privatePath(values.out);
  if (relative(modelAuditRoot, out) === "" || !relative(modelAuditRoot, out).startsWith("..")) throw new Error("AUDIT_EXPORT_OUTSIDE_LIVE_ARCHIVE_REQUIRED");
  await mkdir(dirname(out), { recursive: true, mode: 0o700 });
  const result = await exportAuditBundle({ out, chapter, book: values.book, sessionId: values.session, attachments });
  console.log(JSON.stringify({ bundle: basename(out), out, ...result }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : "AUDIT_TRAIL_FAILED");
  process.exitCode = 1;
});
