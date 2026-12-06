import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import runtimeDefaults from "../../../config/runtime-defaults.json" with {
  type: "json",
};
import { createDatabase } from "./client";
import { searchDocuments } from "./schema";

// Both semantic lanes are exact scans. The HNSW index on search_documents was
// never chosen by either query, and a plan that used it returned at most
// `hnsw.ef_search` (40) candidates before the chapter and claim filters
// (4 of 32 historian rows when forced). 20261206042142 drops it; any vector
// index added later needs its own recall gate.
const folder = fileURLToPath(new URL("../drizzle", import.meta.url));
const migrations = readdirSync(folder).filter((file) => file.endsWith(".sql")).sort();
const dropMigration = "20261206042142_drop_unused_embedding_hnsw";
const vectorIndexMethods = /^(hnsw|ivfflat)$/iu;

describe("search_documents vector indexes", () => {
  it("leaves no vector index on search_documents at the end of the migration chain", () => {
    const live = new Map<string, string>();
    for (const file of migrations) {
      const text = readFileSync(`${folder}/${file}`, "utf8");
      for (const match of text.matchAll(
        /create index (?:if not exists )?"(\w+)" on "knowledge"\."search_documents" using (\w+)/giu,
      )) {
        if (vectorIndexMethods.test(match[2]!)) live.set(match[1]!, file);
      }
      for (const match of text.matchAll(/drop index (?:if exists )?"knowledge"\."(\w+)"/giu)) {
        live.delete(match[1]!);
      }
    }
    expect(Object.fromEntries(live)).toEqual({});
  });

  it("journals the drop after the index's creation", () => {
    const journal = JSON.parse(readFileSync(`${folder}/meta/_journal.json`, "utf8")) as {
      entries: Array<{ tag: string }>;
    };
    const tags = journal.entries.map((entry) => entry.tag);
    expect(tags).toContain(dropMigration);
    expect(tags.indexOf(dropMigration)).toBeGreaterThan(tags.indexOf("20260726023048_initial_schema"));
    expect(migrations).toContain(`${dropMigration}.sql`);
  });

  it("declares no vector index in the schema or its latest snapshot", () => {
    const methods = getTableConfig(searchDocuments).indexes.map((index) => index.config.method ?? "btree");
    expect(methods.filter((method) => vectorIndexMethods.test(method))).toEqual([]);
    const snapshots = readdirSync(`${folder}/meta`).filter((file) => file.endsWith("_snapshot.json")).sort();
    const latest = JSON.parse(readFileSync(`${folder}/meta/${snapshots.at(-1)!}`, "utf8")) as {
      tables: Record<string, { indexes: Record<string, { method: string }> }>;
    };
    const indexes = Object.values(latest.tables["knowledge.search_documents"]!.indexes);
    expect(indexes.filter((index) => vectorIndexMethods.test(index.method))).toEqual([]);
  });
});

// Opt-in: RETRIEVAL_ORDER_TEST_DATABASE names a migrated local scratch
// database. Recreates the original index, applies the drop migration's SQL,
// and rolls both back.
const scratch = process.env.RETRIEVAL_ORDER_TEST_DATABASE;
describe.skipIf(!scratch)("drop migration against Postgres", () => {
  it("drops the original index", async () => {
    if (
      !/^[a-z0-9_]+$/u.test(scratch!) ||
      scratch === "postgres" ||
      /^lotm_(batched_closed_loop|agent)_/u.test(scratch!)
    ) {
      throw new Error("RETRIEVAL_ORDER_TEST_DATABASE_REFUSED");
    }
    const url = new URL(process.env.DATABASE_URL ?? runtimeDefaults.databaseUrl);
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
      throw new Error("RETRIEVAL_ORDER_TEST_ENDPOINT_NOT_LOCAL");
    }
    url.pathname = `/${scratch}`;
    const { connection } = createDatabase(url.toString(), { maxConnections: 1 });
    const initial = readFileSync(`${folder}/20260726023048_initial_schema.sql`, "utf8")
      .split("--> statement-breakpoint")
      .find((statement) => statement.includes('CREATE INDEX "search_documents_embedding_idx"'))!;
    const drop = readFileSync(`${folder}/${dropMigration}.sql`, "utf8").split("--> statement-breakpoint");
    const rollback = new Error("ROLLBACK");
    try {
      await connection.begin(async (sql) => {
        const vectorIndexes = () => sql`
          select indexname from pg_indexes
          where schemaname = 'knowledge' and tablename = 'search_documents'
            and indexdef ~* 'using (hnsw|ivfflat)'`;
        await sql.unsafe(`drop index if exists "knowledge"."search_documents_embedding_idx"`);
        await sql.unsafe(initial);
        expect((await vectorIndexes()).map((row) => row.indexname)).toEqual(["search_documents_embedding_idx"]);
        for (const statement of drop) await sql.unsafe(statement);
        expect(await vectorIndexes()).toEqual([]);
        throw rollback;
      }).catch((error: unknown) => {
        if (error !== rollback) throw error;
      });
    } finally {
      await connection.end();
    }
  }, 120_000);
});
