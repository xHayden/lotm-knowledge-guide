import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/pg-proxy";
import type { Database } from "@lotm/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { identityReviewTestConfig } from "./identity-review-test-support";

/**
 * A pg-proxy database that keeps one fact: each ingestion run's state. An
 * UPDATE of ingestion_runs applies only where its WHERE clause holds, so a
 * guarded failure write cannot touch a run that already committed.
 */
function runStateDatabase() {
  const runState = new Map<string, string>();
  const db = drizzle(async (sql, params) => {
    if (sql.startsWith("select") && sql.includes('from "source"."books"')) return { rows: [["book-id", 1]] };
    if (sql.startsWith("select") && sql.includes('from "source"."documents"')) return { rows: [["document-1"]] };
    if (sql.startsWith("select") && sql.includes('from "source"."asset_placements"')) return { rows: [["placement-1"]] };
    if (sql.startsWith('insert into "knowledge"."ingestion_runs"')) {
      runState.set("run-1", "running");
      return { rows: [["run-1"]] };
    }
    if (sql.startsWith('update "knowledge"."ingestion_runs"')) {
      const param = (pattern: RegExp) => {
        const match = sql.match(pattern);
        return match ? params[Number(match[1]) - 1] : undefined;
      };
      const next = param(/set .*?"state" = \$(\d+)/);
      const id = param(/"ingestion_runs"\."id" = \$(\d+)/) as string;
      const requiredState = param(/"ingestion_runs"\."state" = \$(\d+)/);
      if (next !== undefined && (requiredState === undefined || runState.get(id) === requiredState)) {
        runState.set(id, String(next));
      }
      return { rows: [] };
    }
    return { rows: [] };
  }) as unknown as Database;
  return { db, runState };
}

const harness = vi.hoisted(() => ({ current: null as null | { db: unknown } }));
vi.mock("@lotm/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@lotm/db")>()),
  createDatabase: () => ({ db: harness.current!.db, connection: { end: async () => {} } }),
}));
vi.mock("./images", () => ({
  publishChapterImages: async () => ({ annotations: [], dependencies: [], adjudications: [] }),
}));

const { publishImportedImages } = await import("./ingest");

// 56b5740: a publication transaction can commit (run `succeeded`) and still
// raise on the client, e.g. when the connection drops before the commit
// acknowledgement. The catch block then marked the run `failed` by id alone,
// and every reader query and later identity card that selects succeeded runs
// silently lost that chapter.
describe("a failure write after a publication attempt", () => {
  beforeEach(() => {
    harness.current = null;
  });

  it("cannot relabel a run whose publication committed before the acknowledgement was lost", async () => {
    const fake = runStateDatabase();
    // The transaction body runs and commits; then the client sees an error.
    (fake.db as unknown as { transaction: unknown }).transaction =
      async (run: (transaction: Database) => Promise<unknown>) => {
        await run(fake.db);
        throw new Error("Connection terminated unexpectedly");
      };
    harness.current = fake;

    await expect(publishImportedImages(identityReviewTestConfig, 1)).rejects.toThrow(/^INGEST_IMAGE_BACKFILL_FAILED/);
    expect(fake.runState.get("run-1")).toBe("succeeded");
  });

  it("still marks a run failed when nothing committed", async () => {
    const fake = runStateDatabase();
    (fake.db as unknown as { transaction: unknown }).transaction = async () => {
      throw new Error("deadlock detected");
    };
    harness.current = fake;

    await expect(publishImportedImages(identityReviewTestConfig, 1)).rejects.toThrow(/^INGEST_IMAGE_BACKFILL_FAILED/);
    expect(fake.runState.get("run-1")).toBe("failed");
  });
});

// The same rule for every failure write in the pipeline, including the
// chapter and snapshot paths that are too large to drive here: an update that
// sets an ingestion run to "failed" must require it to still be running.
describe("every pipeline failure write to an ingestion run", () => {
  const folder = fileURLToPath(new URL(".", import.meta.url));
  const sources = readdirSync(folder)
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .map((file) => ({ file, text: readFileSync(`${folder}/${file}`, "utf8") }));

  /** The argument text of the first `.where(` call at or after `from`. */
  const whereArgument = (text: string, from: number) => {
    const start = text.indexOf(".where(", from) + ".where(".length;
    let depth = 1;
    let index = start;
    while (depth > 0 && index < text.length) {
      if (text[index] === "(") depth += 1;
      if (text[index] === ")") depth -= 1;
      index += 1;
    }
    return text.slice(start, index - 1);
  };

  it("is guarded on the run still being in the running state", () => {
    const failureWrites: string[] = [];
    for (const { file, text } of sources) {
      for (const match of text.matchAll(/\.update\(ingestionRuns\)/g)) {
        const setStart = text.indexOf(".set(", match.index);
        const where = whereArgument(text, match.index);
        if (!text.slice(setStart, text.indexOf(".where(", match.index)).includes('state: "failed"')) continue;
        failureWrites.push(file);
        expect(
          where.includes("stillRunningRun(") || where.includes('eq(ingestionRuns.state, "running")'),
          `${file}: ${where.replace(/\s+/g, " ")}`,
        ).toBe(true);
      }
    }
    expect(failureWrites.length).toBeGreaterThanOrEqual(3);
  });
});
