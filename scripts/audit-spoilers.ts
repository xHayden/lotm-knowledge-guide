// Spoiler differential over a run database, read-only.
//
//   pnpm audit:spoilers -- --template <run database> --chapters 1:8 [--out DIR]
//
// For each chapter N, every covered reader surface computed on the full corpus
// must equal the same surface on the corpus truncated to chapters <= N. The
// command clones <run database> with CREATE DATABASE ... TEMPLATE, runs both
// arms in always-rolled-back transactions on the clone, and drops the clone in
// a finally block. It never connects to the template, refuses the live
// `postgres` and template databases, makes no model call, and has no
// ingestion, publication, repair or reader authority.
//
// The JSON report holds surface names, chapters, probe keys (entity IDs,
// slugs, name-row IDs, fixed labels) and content hashes; no corpus text.
// Slugs are derived from names, so it goes under the ignored
// `.data/spoiler-audits/` by default. Standard output carries counts only.
// Exit status: 0 no difference, 1 differences, 2 refused or failed.
// See docs/pipeline.md#spoiler-differential for coverage and its gaps.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { createDatabase, resolveReaderScope } from "@lotm/db";
import runtimeDefaults from "../config/runtime-defaults.json" with { type: "json" };
import {
  dropSpoilerClone,
  spoilerCloneName,
  spoilerCloneUrls,
  spoilerTemplateRefusal,
  withSpoilerClone,
} from "./spoiler-audit/clone";
import {
  parseSpoilerAuditArguments,
  runSpoilerDifferential,
  type ChapterDifferential,
} from "./spoiler-audit/differential";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The endpoint the other audit commands use: DATABASE_URL, then .env.local/.env, then the default. */
function baseDatabaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  for (const file of [".env.local", ".env"]) {
    try {
      const match = readFileSync(resolve(repoRoot, file), "utf8").match(/^DATABASE_URL=(.+)$/mu);
      if (match?.[1]) return match[1].trim().replace(/^["']|["']$/gu, "");
    } catch {
      // Optional files.
    }
  }
  return runtimeDefaults.databaseUrl;
}

/** READER_* flag values in effect; anything not flag-shaped is reported only as set. */
function readerFlags() {
  return Object.fromEntries(
    Object.entries(process.env)
      .filter(([name]) => name.startsWith("READER_"))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, value]) => [name, /^[A-Za-z0-9_.-]{1,16}$/u.test(value ?? "") ? value : "(set)"]),
  );
}

function summary(result: ChapterDifferential, residue: Record<string, number> | undefined) {
  const bySurface = new Map<string, number>();
  for (const difference of result.differences) {
    bySurface.set(difference.surface, (bySurface.get(difference.surface) ?? 0) + 1);
  }
  const sizes = Object.entries(result.sizes).map(([surface, size]) => `${surface}=${size}`).join(" ");
  const surfaces = [...bySurface].map(([surface, count]) => `${surface}:${count}`).join(",");
  const left = Object.keys(residue ?? {}).length;
  return `ch${result.chapter}: differences=${result.differences.length}${surfaces ? ` (${surfaces})` : ""} values[${sizes}] residueColumns=${left} ${Math.round(result.elapsedMs / 1000)}s`;
}

async function main(): Promise<number> {
  const started = new Date();
  const options = parseSpoilerAuditArguments(process.argv.slice(2));
  const refusal = spoilerTemplateRefusal(options.template);
  if (refusal) throw new Error(`SPOILER_AUDIT_TEMPLATE_REFUSED: ${refusal}`);
  const bookSlug = process.env.BOOK_SLUG ?? runtimeDefaults.bookSlug;
  const clone = spoilerCloneName(started, process.pid);
  const { cloneUrl, adminUrl } = spoilerCloneUrls(baseDatabaseUrl(), clone);
  const out = options.out
    ? isAbsolute(options.out)
      ? options.out
      : resolve(process.env.INIT_CWD ?? process.cwd(), options.out)
    : resolve(repoRoot, ".data", "spoiler-audits", `${options.template}-${started.toISOString().replace(/[-:]/gu, "").slice(0, 15)}`);

  // The reader's app pool (src/lib/database.ts) opens at import; point it at a
  // closed port so any surface that bypassed the arm transaction fails loudly
  // instead of reading another database.
  process.env.DATABASE_URL = "postgresql://audit-spoilers-no-app-pool@127.0.0.1:9/audit_spoilers_no_app_pool";
  const { readerSpoilerAudit } = await import("./spoiler-audit/reader-surfaces");

  const admin = createDatabase(adminUrl, { maxConnections: 1 }).connection;
  const interrupted = (signal: NodeJS.Signals) => {
    console.error(`spoiler audit: ${signal}; dropping the clone`);
    void dropSpoilerClone(admin, clone)
      .catch(() => console.error(`SPOILER_AUDIT_CLONE_NOT_DROPPED: ${clone}`))
      .finally(() => process.exit(130));
  };
  process.once("SIGINT", interrupted);
  process.once("SIGTERM", interrupted);
  try {
    return await withSpoilerClone(admin, options.template, clone, async () => {
      const { db, connection } = createDatabase(cloneUrl, { maxConnections: 1 });
      try {
        const [connected] = await connection.unsafe<{ name: string }[]>("select current_database() as name");
        if (connected?.name !== clone) throw new Error("SPOILER_AUDIT_NOT_ON_CLONE");
        const last = options.chapters.at(-1) as number;
        const boundary = await resolveReaderScope(db, bookSlug, last);
        if (!boundary) throw new Error(`SPOILER_AUDIT_BOOK_UNAVAILABLE: ${bookSlug}`);
        if (boundary.chapter < last) {
          throw new Error(`SPOILER_AUDIT_CHAPTER_BEYOND_READER_BOUNDARY: the template is reader-ready through Chapter ${boundary.chapter}`);
        }
        const audit = await readerSpoilerAudit(db, bookSlug, options.chapters);
        console.log(`spoiler audit: ${options.template}, chapters ${options.chapters.join(",")}, clone ${clone}`);
        const results = await runSpoilerDifferential(audit.plan, (result) =>
          console.log(summary(result, audit.residue.get(result.chapter))),
        );
        const differenceCount = results.reduce((sum, result) => sum + result.differences.length, 0);
        const elapsedSeconds = Math.round((Date.now() - started.getTime()) / 1000);
        mkdirSync(out, { recursive: true });
        const reportPath = resolve(out, "report.json");
        writeFileSync(
          reportPath,
          `${JSON.stringify(
            {
              command: "audit:spoilers",
              reportVersion: 1,
              template: options.template,
              bookSlug,
              chapters: options.chapters,
              startedAt: started.toISOString(),
              elapsedSeconds,
              readerFlags: readerFlags(),
              truncation: audit.truncation,
              probes: audit.probeCounts(),
              differenceCount,
              results: results.map((result) => ({ ...result, residue: audit.residue.get(result.chapter) ?? {} })),
            },
            null,
            2,
          )}\n`,
        );
        console.log(`differences=${differenceCount} over ${results.length} chapters in ${elapsedSeconds}s; report ${reportPath}`);
        return differenceCount === 0 ? 0 : 1;
      } finally {
        await connection.end();
      }
    });
  } finally {
    await admin.end();
  }
}

main().then(
  (status) => process.exit(status),
  (error: unknown) => {
    // Messages are this command's own codes or the server's; never a URL.
    console.error(error instanceof Error ? error.message : "SPOILER_AUDIT_FAILED");
    process.exit(2);
  },
);
