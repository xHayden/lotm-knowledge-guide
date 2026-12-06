import {
  reviewedIdentityOccurrences,
  reviewedIdentitySourceSets,
  type Database,
} from "@lotm/db";
import { sql } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";

/**
 * Read-only schema detection for audit commands. A run database created before
 * a later migration lacks that migration's tables and columns; an audit section
 * that needs them reports this marker instead of failing the whole command.
 */
export const notPresentInSchema = "not present in this schema" as const;

/** Column names per `schema.table`, as the connected database holds them. */
export type AuditSchema = ReadonlyMap<string, ReadonlySet<string>>;

export async function loadAuditSchema(db: Pick<Database, "execute">): Promise<AuditSchema> {
  const rows = await db.execute<{ table_schema: string; table_name: string; column_name: string }>(sql`
    select table_schema, table_name, column_name from information_schema.columns
    where table_schema in ('source', 'knowledge', 'reader')`);
  const schema = new Map<string, Set<string>>();
  for (const row of rows) {
    const key = `${row.table_schema}.${row.table_name}`;
    const columns = schema.get(key) ?? new Set<string>();
    columns.add(row.column_name);
    schema.set(key, columns);
  }
  return schema;
}

/** Whether every column this checkout reads from `table` exists, apart from `ignoredColumns`. */
export function tableAvailability(
  schema: AuditSchema,
  table: PgTable,
  ignoredColumns: readonly string[] = [],
) {
  const config = getTableConfig(table);
  const relation = `${config.schema ?? "public"}.${config.name}`;
  const present = schema.get(relation);
  if (!present) return { relation, available: false, missing: [relation] };
  const missing = config.columns.map((column) => column.name)
    .filter((name) => !ignoredColumns.includes(name) && !present.has(name))
    .map((name) => `${relation}.${name}`);
  return { relation, available: missing.length === 0, missing };
}

const sourceSetHashColumns = ["shown_sources_hash", "inspected_sources_hash"] as const;

/**
 * How a database stores reviewed-identity source lists. Migration 40
 * (`reviewed_identity_source_sets`) moved them into shared, hash-addressed sets;
 * an older database holds only the per-row copies. Null when the occurrence
 * table itself is absent or incomplete.
 */
export function reviewedIdentitySourceStorage(schema: AuditSchema) {
  const occurrences = tableAvailability(schema, reviewedIdentityOccurrences, sourceSetHashColumns);
  if (!occurrences.available) return { storage: null, missing: occurrences.missing };
  const sets = tableAvailability(schema, reviewedIdentitySourceSets);
  const hashes = tableAvailability(schema, reviewedIdentityOccurrences);
  return sets.available && hashes.available
    ? { storage: "source_sets" as const, missing: [] }
    : { storage: "per_row_copies" as const, missing: [...sets.missing, ...hashes.missing] };
}
