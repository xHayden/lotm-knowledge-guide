/**
 * The one guard every opt-in live-database suite passes before it touches a
 * database.
 *
 * Opt-in suites insert fixture rows (rolled back), rebuild indexes and take
 * locks, so a wrong target can damage real run data. Two layers refuse it:
 *
 * - by name: the live `postgres` database, the templates, Supabase's internal
 *   databases, and every closed-loop run, legacy, restore and context-replay
 *   database;
 * - by content, on the connection itself: any database, whatever its name,
 *   that holds a row in any table of the `source`, `knowledge` or `reader`
 *   schemas other than the seeded books and administrators. That covers
 *   knowledge (documents, entities, claims, search documents) and run
 *   bookkeeping (ingestion runs, model versions, work items), so a fresh or
 *   just-started run database is refused too. Run clones such as
 *   `lotm_agent_f_20261206` are refused here, so scratch databases may share
 *   their `lotm_agent_` prefix.
 *
 * A URL with a query string is refused: postgres.js sends unknown query
 * parameters as startup parameters, so `?database=postgres` would override the
 * checked path.
 *
 * A scratch database migrated with `pnpm db:migrate` holds only the seeded
 * book row and administrators, so it passes. An unmigrated one passes too: a
 * missing table holds nothing. When in doubt, refuse.
 */
import type postgres from "postgres";
import { createDatabase } from "../client";

const REFUSED_NAMES = new Set(["postgres", "template0", "template1"]);
const REFUSED_PREFIXES = [
  "lotm_batched_closed_loop",
  "lotm_legacy",
  "lotm_restore",
  "lotm_ctx_replay",
] as const;
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);
/** The schemas the migrations create. A row in any of their tables refuses the database... */
const APP_SCHEMAS = ["source", "knowledge", "reader"] as const;
/** ...except in these, which `pnpm db:migrate` seeds. */
const SEEDED_TABLES: ReadonlySet<string> = new Set(["source.books", "reader.admin_emails"]);

/**
 * Why `name` is not a plain identifier or is the live or a template database,
 * or null. The narrower rule for a tool that may READ a run database but never
 * the live one: `pnpm audit:spoilers` applies it to the template it clones.
 */
export function liveDatabaseNameRefusal(name: string): string | null {
  // A bare lowercase identifier that starts with a letter. This also refuses
  // `_supabase`, and never echoes a value that might be a URL with a password.
  if (!/^[a-z][a-z0-9_]{0,62}$/u.test(name)) return "the database name is not a plain lowercase identifier";
  if (REFUSED_NAMES.has(name)) return `${name} is the live or a template database`;
  return null;
}

/** Why an opt-in suite must not use the database `name`, or null when the name is allowed. */
export function testDatabaseNameRefusal(name: string): string | null {
  const refusal = liveDatabaseNameRefusal(name);
  if (refusal) return refusal;
  const prefix = REFUSED_PREFIXES.find((candidate) => name.startsWith(candidate));
  return prefix ? `${name} belongs to the protected ${prefix}* databases` : null;
}

function refuse(reason: string): never {
  throw new Error(`TEST_DATABASE_REFUSED: ${reason}`);
}

function assertAllowedName(name: string) {
  const refusal = testDatabaseNameRefusal(name);
  if (refusal) refuse(refusal);
}

function localUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    // The value may carry a password: never echo it.
    return refuse("the database URL does not parse");
  }
  if (!LOCAL_HOSTS.has(url.hostname)) refuse("the database endpoint is not local");
  // postgres.js sends unknown query parameters as startup parameters, so
  // `?database=` would override the path checked here.
  if (url.search !== "" || value.includes("?")) refuse("the database URL has a query string");
  return url;
}

/** The URL of the opt-in database `name` on `baseUrl`'s endpoint, which must be local. */
export function localTestDatabaseUrl(name: string, baseUrl: string): string {
  assertAllowedName(name);
  const url = localUrl(baseUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

/** A complete opt-in URL, returned unchanged when its endpoint is local and its name allowed. */
export function checkedLocalTestDatabaseUrl(value: string): string {
  assertAllowedName(localUrl(value).pathname.slice(1));
  return value;
}

/**
 * Refuses the database `sql` is connected to unless its own name is allowed
 * and no table in the app schemas, other than the seeded ones, holds a row.
 * Pass a transaction to see its rows.
 */
export async function assertScratchDatabase(sql: Pick<postgres.Sql, "unsafe">): Promise<void> {
  const [current] = await sql.unsafe<{ name: string }[]>("select current_database() as name");
  if (!current) refuse("the connection reported no database");
  assertAllowedName(current.name);
  // Constants and catalog names only: no value from the environment reaches
  // these statements, and format('%I') quotes every identifier.
  const schemas = APP_SCHEMAS.map((schema) => `'${schema}'`).join(", ");
  const tables = await sql.unsafe<{ relation: string }[]>(
    `select format('%I.%I', n.nspname, c.relname) as relation
       from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname in (${schemas}) and c.relkind in ('r', 'p')
      order by n.nspname, c.relname`,
  );
  for (const { relation } of tables) {
    if (SEEDED_TABLES.has(relation)) continue;
    const [row] = await sql.unsafe<{ held: boolean }[]>(`select exists (select 1 from ${relation}) as held`);
    if (row?.held !== false) refuse(`${current.name} already holds rows in ${relation}`);
  }
}

/**
 * Opens the opt-in database at `url` after the URL and the connected database
 * pass the guard. On refusal the connection is closed before the error.
 */
export async function openScratchDatabase(
  url: string,
  options: Parameters<typeof createDatabase>[1] = {},
) {
  const database = createDatabase(checkedLocalTestDatabaseUrl(url), { maxConnections: 1, ...options });
  try {
    await assertScratchDatabase(database.connection);
  } catch (error) {
    await database.connection.end();
    throw error;
  }
  return database;
}
