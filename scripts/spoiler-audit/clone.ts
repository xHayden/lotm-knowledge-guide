/**
 * The spoiler audit's throwaway database: `CREATE DATABASE <clone> TEMPLATE
 * <run database>`, used, then dropped in a finally block. The audit never
 * connects to the template itself, and it refuses the live `postgres` and the
 * template databases by the shared guard's name rule.
 *
 * The maintenance session connects to the endpoint's `postgres` database only
 * to read `pg_database` and issue CREATE/DROP DATABASE (cluster catalog
 * statements; no table of that database is written). Connecting there rather
 * than to `template1` keeps other agents' plain CREATE DATABASE working, and
 * rather than to the template, which CREATE DATABASE requires be unused.
 */
import {
  liveDatabaseNameRefusal,
  localTestDatabaseUrl,
} from "@lotm/db/test-support/live-database";

export const SPOILER_CLONE_PREFIX = "lotm_audit_spoilers_";

/** The maintenance session: postgres.js `sql.unsafe` or a test fake. */
export interface AdminSession {
  unsafe(statement: string, parameters?: string[]): Promise<ReadonlyArray<Record<string, unknown>>>;
}

/** Why `template` cannot be cloned for the audit, or null. */
export function spoilerTemplateRefusal(template: string): string | null {
  const refusal = liveDatabaseNameRefusal(template);
  if (refusal) return refusal;
  return template.startsWith(SPOILER_CLONE_PREFIX) ? "the template is itself a spoiler-audit clone" : null;
}

/** A clone name unique per second and process, inside the plain-identifier limit. */
export function spoilerCloneName(now: Date, pid: number): string {
  const stamp = now.toISOString().replace(/[-:T]/gu, "").slice(0, 14);
  return `${SPOILER_CLONE_PREFIX}${stamp}_${pid}`;
}

function assertCloneName(clone: string) {
  if (!clone.startsWith(SPOILER_CLONE_PREFIX) || liveDatabaseNameRefusal(clone)) {
    throw new Error("SPOILER_AUDIT_CLONE_NAME_REFUSED");
  }
}

/**
 * The clone's URL and the maintenance URL, both on `baseUrl`'s endpoint. The
 * shared guard refuses a non-local endpoint, a query string (postgres.js would
 * send `?database=` as a startup parameter) and a protected clone name. Never
 * print either value: they carry the credentials.
 */
export function spoilerCloneUrls(baseUrl: string, clone: string) {
  assertCloneName(clone);
  const cloneUrl = localTestDatabaseUrl(clone, baseUrl);
  const admin = new URL(cloneUrl);
  admin.pathname = "/postgres";
  return { cloneUrl, adminUrl: admin.toString() };
}

/** Drops a spoiler-audit clone; refuses any other name. FORCE ends sessions still on it. */
export async function dropSpoilerClone(admin: AdminSession, clone: string): Promise<void> {
  assertCloneName(clone);
  await admin.unsafe(`drop database if exists "${clone}" with (force)`);
}

/** Clones `template`, runs `body`, and always drops the clone afterwards. */
export async function withSpoilerClone<T>(
  admin: AdminSession,
  template: string,
  clone: string,
  body: () => Promise<T>,
): Promise<T> {
  const refusal = spoilerTemplateRefusal(template);
  if (refusal) throw new Error(`SPOILER_AUDIT_TEMPLATE_REFUSED: ${refusal}`);
  assertCloneName(clone);
  const existing = await admin.unsafe(
    "select datname from pg_catalog.pg_database where datname in ($1, $2)",
    [template, clone],
  );
  if (!existing.some((row) => row.datname === template)) {
    throw new Error(`SPOILER_AUDIT_TEMPLATE_NOT_FOUND: ${template}`);
  }
  if (existing.some((row) => row.datname === clone)) {
    throw new Error(`SPOILER_AUDIT_CLONE_EXISTS: ${clone}`);
  }
  // Both names passed the plain-identifier rule above, so quoting is exact.
  await admin.unsafe(`create database "${clone}" template "${template}"`);
  let bodyError: unknown = null;
  try {
    return await body();
  } catch (error) {
    bodyError = error;
    throw error;
  } finally {
    try {
      await dropSpoilerClone(admin, clone);
    } catch (dropError) {
      // Hide neither failure: the body's error stays first, and a clone left
      // behind is named even after a successful audit.
      const note = `SPOILER_AUDIT_CLONE_NOT_DROPPED: ${clone}`;
      throw new Error(bodyError ? `${messageOf(bodyError)}; ${note}` : `${note}: ${messageOf(dropError)}`);
    }
  }
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "unknown failure";
}
