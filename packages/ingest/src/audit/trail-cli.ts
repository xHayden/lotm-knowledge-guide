import { mkdir, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { exportAuditBundle, listAuditSessions, reconstructAuditRequest, verifyAuditBundle } from "@lotm/llm/audit-bundle";
import { modelAuditRoot } from "@lotm/llm/audit";
import { indexTrailReferences, packTrailSession, recompressTrailPacks, reindexTrailPacks, unpackTrailSession } from "@lotm/llm/trail-pack";
import { auditTrainingData } from "./training-data";
import { readExtractionProposals } from "./trail-proposals";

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

/** Private outputs never land inside the live archive or the archive being read. */
function outsideArchives(out: string, trail: string) {
  for (const archive of new Set([modelAuditRoot, trail])) {
    if (relative(archive, out) === "" || !relative(archive, out).startsWith("..")) throw new Error("AUDIT_EXPORT_OUTSIDE_LIVE_ARCHIVE_REQUIRED");
  }
}

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2).filter((arg) => arg !== "--"), options: {
    list: { type: "boolean" }, chapter: { type: "string" }, book: { type: "string" }, session: { type: "string" },
    out: { type: "string" }, verify: { type: "string" }, request: { type: "string" },
    "with-corpus": { type: "boolean" }, "training-inventory": { type: "boolean" }, help: { type: "boolean" },
    trail: { type: "string" }, pack: { type: "string" }, unpack: { type: "string" }, reindex: { type: "boolean" }, index: { type: "boolean" },
    recompress: { type: "string" },
    "writer-pid-file": { type: "string" }, "writer-same-host": { type: "boolean" }, proposals: { type: "boolean" },
  } });
  // The archive to read (and, for --pack/--unpack/--reindex, to seal). Default: the live trail.
  const trail = values.trail ? resolve(values.trail) : modelAuditRoot;
  if (values.trail && !(await stat(trail).catch(() => null))?.isDirectory()) throw new Error("AUDIT_TRAIL_DIRECTORY_REQUIRED");
  if (values.help) {
    console.log("Private read-only decision trail (no model calls):\n--list\n--chapter N [--book SLUG_OR_ID] [--session UUID] [--with-corpus] --out .data/audit-bundles/NAME\n--verify .data/audit-bundles/NAME\n--verify .data/audit-bundles/NAME --request UUID --out .data/replay/NAME\nRequest reconstruction writes exact body.json plus metadata.json, never sends it. Credentials are not included.\nWithout --with-corpus, export/verify/reconstruction needs no database. Bundles may explicitly report missing historical origins or unfinished work.");
    console.log("--verify BUNDLE --training-inventory --out .data/training-audits/NAME: private mechanical candidate inventory; no model calls, labels, training, or corpus writes.");
    console.log("--proposals --session UUID_OR_PREFIX --chapter N [--trail DIR]: what each extraction pass of the chapter proposed (inventory entities, referent and coverage gaps with dispositions, each claim's ref binding), as JSON on stdout. Evidence quotes are withheld; no model or database calls.");
    console.log("--pack SESSION [--chapter N] [--writer-pid-file RUN/pid] [--writer-same-host]: seal a finished session (or one chapter) into verified packs; refuses a session that may still be written. A blob that any loose file still references keeps its loose copy. --writer-same-host asserts that a session recorded under another host hash was written on this machine (a renamed Mac); its pid is still checked.\n--unpack SESSION [--chapter N]: restore the exact loose files of the session's packs and retire them, then make loose every blob the session's loose files reference, so it reads completely as loose files.\n--reindex: rebuild packs/catalog.sqlite from the pack files; unreadable packs are reported and left in place.\n--index: build or refresh packs/loose-refs.sqlite, the loose-reference index every pack consults before removing a blob; run it before a run with TRAIL_PACK=1 so the first seals are not skipped.\n--recompress SESSION [--chapter N]: rewrite the session's packs (or one chapter's) with 4 MiB zstd-19 blocks; each new pack is verified object by object against the old one before it replaces it under the same name. Already recompressed packs are skipped.\n--trail DIR: read or seal another archive copy instead of .data/model-audit.\nPack, unpack, recompress, reindex and the ingest seal share one archive lock: a held lock is TRAIL_PACK_BUSY.");
    return;
  }
  const chapterOption = values.chapter === undefined ? undefined : Number(values.chapter);
  if (chapterOption !== undefined && (!Number.isSafeInteger(chapterOption) || chapterOption < 0)) throw new Error("AUDIT_CHAPTER_INVALID");
  if (values.proposals) {
    if (!values.session || chapterOption === undefined || chapterOption < 1) throw new Error("AUDIT_PROPOSALS_SESSION_AND_CHAPTER_REQUIRED");
    console.log(JSON.stringify(readExtractionProposals({ trailDirectory: trail, session: values.session, chapter: chapterOption }), null, 2));
    return;
  }
  if (values.pack) {
    const report = await packTrailSession({ directory: trail, sessionId: values.pack, chapter: chapterOption,
      authority: { kind: "finished", writerPidFile: values["writer-pid-file"] && resolve(values["writer-pid-file"]), sameHost: values["writer-same-host"] } });
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (values.recompress) {
    console.log(JSON.stringify(await recompressTrailPacks({ directory: trail, sessionId: values.recompress, chapter: chapterOption }), null, 2));
    return;
  }
  if (values.unpack) {
    console.log(JSON.stringify(await unpackTrailSession({ directory: trail, sessionId: values.unpack, chapter: chapterOption }), null, 2));
    return;
  }
  if (values.index) {
    console.log(JSON.stringify(await indexTrailReferences(trail), null, 2));
    return;
  }
  if (values.reindex) {
    const report = reindexTrailPacks(trail);
    console.log(JSON.stringify(report, null, 2));
    if (report.unreadablePacks.length) throw new Error("TRAIL_PACK_UNREADABLE");
    return;
  }
  if (values.list) {
    const sessions = await listAuditSessions(trail);
    console.log(JSON.stringify(sessions.map((entry) => entry.session === null
      ? { id: entry.id, unreadable: entry.unreadable }
      : { id: entry.id, records: entry.records, startedAt: entry.session.startedAt, revision: entry.session.code?.revision }), null, 2));
    return;
  }
  if (values.verify) {
    const directory = await privatePath(values.verify);
    if (values["training-inventory"]) {
      if (!values.out || values.request) throw new Error("TRAINING_INVENTORY_OUTPUT_REQUIRED_NO_REQUEST");
      const result = await auditTrainingData(directory);
      const out = await privatePath(values.out);
      outsideArchives(out, trail);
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
  outsideArchives(out, trail);
  await mkdir(dirname(out), { recursive: true, mode: 0o700 });
  const result = await exportAuditBundle({ directory: trail, out, chapter, book: values.book, sessionId: values.session, attachments });
  console.log(JSON.stringify({ bundle: basename(out), out, ...result }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error && /^[A-Z_]+(:[a-z_]+)?$/.test(error.message) ? error.message : "AUDIT_TRAIL_FAILED");
  process.exitCode = 1;
});
