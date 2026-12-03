#!/usr/bin/env node
// Private history archive: database dumps, paid-run evidence and Git history
// in one dated directory under .data/run-archives/, so past decisions can be
// retraced after the live database or .data experiments are reset.
//
// What it does (non-destructive to the live corpus):
//   1. pg_dump (custom format, application schemas only) of the live
//      `postgres` database and every `lotm_*` database in the local Supabase
//      container: the current corpus plus earlier restored corpora.
//   2. Restore-tests the live dump and the furthest-reaching legacy dump into
//      a temporary scratch database, compares exact per-table row counts with
//      the source database, then drops the scratch database.
//   3. Clones (APFS copy-on-write, so near-zero extra disk) the private model
//      audit trail, run logs, Jev audits, experiment outputs and caches.
//   4. Writes a Git bundle of every ref, the spend ledger, a manifest and
//      SHA256SUMS.
//
// The archive holds copyrighted source text and private model traces. It is
// git-ignored; never publish it. Copy-on-write clones protect against
// deleting or resetting the originals, not against disk loss: copy the whole
// directory to external storage for a real backup.
//
// Usage: node scripts/archive-history.mjs [--label NAME]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.umask(0o077);
const root = fileURLToPath(new URL("../", import.meta.url));
const container = "supabase_db_knowledge-tracker";
const schemas = ["source", "knowledge", "reader", "drizzle"];
const labelIndex = process.argv.indexOf("--label");
const label = labelIndex === -1 ? "history" : process.argv[labelIndex + 1];
assert.match(label, /^[a-z0-9-]+$/);

const run = (command, args, options = {}) =>
  execFileSync(command, args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, ...options });
const psql = (database, sql, { readOnly = true } = {}) =>
  run("docker", [
    "exec", ...(readOnly ? ["-e", "PGOPTIONS=-c default_transaction_read_only=on"] : []),
    container, "psql", "-U", "postgres", "-d", database, "-At", "-F", "|", "-v", "ON_ERROR_STOP=1", "-c", sql,
  ]).trim();
const sha256 = (file) => {
  const hash = createHash("sha256");
  const fd = fs.openSync(file, "r");
  const buffer = Buffer.alloc(8 * 1024 * 1024);
  try {
    for (let read; (read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0;) hash.update(buffer.subarray(0, read));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
};
const log = (value) => console.log(JSON.stringify(value));

assert.ok(!fs.existsSync(path.join(root, ".data/ingest.pid")) ||
  !isRunning(Number(fs.readFileSync(path.join(root, ".data/ingest.pid"), "utf8"))),
  "An ingestion worker is running; archive a quiescent database");
function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const stamp = new Date().toISOString().slice(0, 10).replaceAll("-", "");
fs.mkdirSync(path.join(root, ".data/run-archives"), { recursive: true });
const out = fs.mkdtempSync(path.join(root, `.data/run-archives/${label}-${stamp}-`));
fs.chmodSync(out, 0o700);
const manifest = {
  format: "lotm-history-archive-v1",
  createdAt: new Date().toISOString(),
  out: path.relative(root, out),
  git: {
    head: run("git", ["rev-parse", "HEAD"]).trim(),
    branch: run("git", ["rev-parse", "--abbrev-ref", "HEAD"]).trim(),
    status: run("git", ["status", "--porcelain"]).trim().split("\n").filter(Boolean),
  },
  databases: [],
  restoreTests: [],
  clones: [],
  limits: [
    "Application schemas only (source, knowledge, reader, drizzle); Supabase auth/storage excluded.",
    "Copy-on-write clones share disk blocks with the originals; this is not an off-machine backup.",
    "Spend ledger covers the private model-audit trail (September 2026 onward); earlier runs and .data/jev-audit batteries are documented in docs/.",
  ],
};

// 1. Database dumps.
const databases = ["postgres", ...psql("postgres",
  "select datname from pg_database where datname like 'lotm\\_%' and datname not like 'lotm\\_archive\\_verify\\_%' order by 1")
  .split("\n").filter(Boolean)];
fs.mkdirSync(path.join(out, "databases"));
for (const database of databases) {
  // Each field is read separately: older corpora predate some tables.
  const field = (sql) => {
    try {
      return psql(database, sql) || null;
    } catch {
      return null;
    }
  };
  const boundary = field("select published_through_chapter || '|' || reader_through_chapter from source.books order by published_through_chapter desc limit 1");
  const summary = {
    publishedThroughChapter: boundary ? Number(boundary.split("|")[0]) : null,
    readerThroughChapter: boundary ? Number(boundary.split("|")[1]) : null,
    entities: Number(field("select count(*) from knowledge.entities") ?? NaN) || null,
    lastEntityCreatedAt: field("select max(created_at) from knowledge.entities"),
    digestModels: field("select string_agg(distinct model, ',') from reader.entity_digests")?.split(",") ?? [],
  };
  const file = path.join(out, "databases", `${database}.dump`);
  log({ phase: "dump", database });
  const fd = fs.openSync(file, "wx", 0o600);
  try {
    run("docker", ["exec", container, "pg_dump", "-U", "postgres", "-d", database, "--format=custom",
      "--no-owner", "--no-acl", ...schemas.flatMap((schema) => ["--schema", schema])],
    { stdio: ["ignore", fd, "pipe"] });
  } finally {
    fs.closeSync(fd);
  }
  manifest.databases.push({ database, file: path.relative(out, file), bytes: fs.statSync(file).size,
    sha256: sha256(file), ...summary });
}

// 2. Restore tests: exact per-table row counts, source vs restored copy.
const tableCounts = (database) => Object.fromEntries(psql(database, `
  select table_schema || '.' || table_name,
    (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
  from information_schema.tables
  where table_schema in (${schemas.map((schema) => `'${schema}'`).join(",")}) and table_type = 'BASE TABLE'
  order by 1`).split("\n").filter(Boolean).map((line) => line.split("|")));
const legacy = manifest.databases
  .filter((entry) => entry.database !== "postgres" && entry.publishedThroughChapter)
  .sort((a, b) => b.publishedThroughChapter - a.publishedThroughChapter)[0];
for (const entry of [manifest.databases.find((item) => item.database === "postgres"), legacy].filter(Boolean)) {
  const scratch = `lotm_archive_verify_${Date.now()}`;
  log({ phase: "restore_test", database: entry.database, scratch });
  const result = { database: entry.database, scratch, passed: false };
  try {
    run("docker", ["exec", container, "createdb", "-U", "postgres", scratch]);
    psql(scratch, "create schema if not exists extensions; create extension if not exists pgcrypto with schema extensions; create extension if not exists vector with schema extensions; create extension if not exists unaccent with schema extensions;", { readOnly: false });
    const input = fs.openSync(path.join(out, entry.file), "r");
    try {
      run("docker", ["exec", "-i", container, "pg_restore", "-U", "postgres", "-d", scratch,
        "--no-owner", "--no-acl", "--exit-on-error"], { stdio: [input, "pipe", "pipe"] });
    } finally {
      fs.closeSync(input);
    }
    const expected = tableCounts(entry.database);
    const actual = tableCounts(scratch);
    const mismatches = Object.keys({ ...expected, ...actual })
      .filter((table) => expected[table] !== actual[table])
      .map((table) => ({ table, expected: expected[table] ?? null, actual: actual[table] ?? null }));
    Object.assign(result, {
      tables: Object.keys(expected).length,
      rows: Object.values(expected).reduce((sum, count) => sum + Number(count), 0),
      mismatches,
      passed: mismatches.length === 0,
    });
  } catch (error) {
    result.error = String(error.stderr || error.message).slice(0, 2000);
  } finally {
    try {
      run("docker", ["exec", container, "dropdb", "-U", "postgres", "--if-exists", scratch]);
    } catch (error) {
      result.dropError = String(error.message).slice(0, 500);
    }
  }
  manifest.restoreTests.push(result);
  log({ phase: "restore_test_done", ...result, mismatches: result.mismatches?.length });
}

// 3. Copy-on-write clones of private evidence.
const skip = new Set(["run-archives", "omlx-benchmark-venv", "uv-benchmark-cache", "ingest.pid", "supervisor.pid"]);
const sources = [
  ...fs.readdirSync(path.join(root, ".data")).filter((name) => !skip.has(name)).map((name) => `.data/${name}`),
  "logs",
];
fs.mkdirSync(path.join(out, "data"));
for (const source of sources) {
  const from = path.join(root, source);
  if (!fs.existsSync(from)) continue;
  const to = source === "logs" ? path.join(out, "repo-logs") : path.join(out, "data", path.basename(source));
  run("/bin/cp", ["-cRp", from, to]);
  manifest.clones.push({ from: source, to: path.relative(out, to) });
}
log({ phase: "clones_done", count: manifest.clones.length });

// 4. Git history, spend ledger, manifest, checksums.
run("git", ["bundle", "create", path.join(out, "repository.bundle"), "--all"], { stdio: ["ignore", "pipe", "pipe"] });
run("node", [path.join(root, "scripts/model-spend-ledger.mjs"), "--out", path.join(out, "ledger")],
  { stdio: ["ignore", "pipe", "pipe"] });
manifest.ledger = JSON.parse(fs.readFileSync(path.join(out, "ledger/ledger.json"), "utf8")).totals;
fs.writeFileSync(path.join(out, "MANIFEST.json"), JSON.stringify(manifest, null, 2), { flag: "wx" });
const checksummed = [
  ...manifest.databases.map((entry) => entry.file),
  "repository.bundle", "MANIFEST.json", "ledger/ledger.json", "ledger/ledger.csv", "ledger/ledger.md",
];
fs.writeFileSync(path.join(out, "SHA256SUMS"),
  checksummed.map((file) => `${sha256(path.join(out, file))}  ${file}`).join("\n") + "\n", { flag: "wx" });
log({
  state: "archived", out: manifest.out,
  databases: manifest.databases.map(({ database, publishedThroughChapter, bytes }) => ({ database, publishedThroughChapter, bytes })),
  restoreTests: manifest.restoreTests.map(({ database, passed, tables, rows, error }) => ({ database, passed, tables, rows, error })),
  spend: manifest.ledger && { charged: manifest.ledger.reportedCostUsd, market: manifest.ledger.marketCostUsd },
});
