import { ingestionRuns } from "@lotm/db";
import { and, eq } from "drizzle-orm";

/**
 * Where-clause for a failure write after a publication attempt. A transaction
 * can commit (run state `succeeded`) and still surface an error to the client,
 * for example when the connection drops before the commit acknowledgement.
 * Guarding the failure update on `running` keeps that committed run's state:
 * the reader and every later identity card select succeeded runs, so
 * overwriting it with `failed` would silently drop the chapter's reviewed
 * identity data.
 */
export function stillRunningRun(runId: string) {
  return and(eq(ingestionRuns.id, runId), eq(ingestionRuns.state, "running"));
}
