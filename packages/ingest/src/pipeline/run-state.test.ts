import { PgDialect } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import { stillRunningRun } from "./run-state";

it("only lets a failure write touch a run that has not committed", () => {
  const query = new PgDialect().sqlToQuery(stillRunningRun("run-1")!);
  expect(query.sql).toBe('("knowledge"."ingestion_runs"."id" = $1 and "knowledge"."ingestion_runs"."state" = $2)');
  expect(query.params).toEqual(["run-1", "running"]);
});
