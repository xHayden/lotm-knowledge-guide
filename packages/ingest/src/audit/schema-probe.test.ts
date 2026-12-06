import { describe, expect, it } from "vitest";
import { reviewedIdentityDuplicates, reviewedIdentityOccurrences, reviewedIdentitySourceSets } from "@lotm/db";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { reviewedIdentitySourceStorage, tableAvailability, type AuditSchema } from "./schema-probe";

const columns = (table: PgTable, without: readonly string[] = []) => {
  const config = getTableConfig(table);
  return [`${config.schema}.${config.name}`,
    new Set(config.columns.map((column) => column.name).filter((name) => !without.includes(name)))] as const;
};
const hashes = ["shown_sources_hash", "inspected_sources_hash"];

describe("audit schema probe", () => {
  it("reads a database created after migration 40 through shared source sets", () => {
    const schema: AuditSchema = new Map([columns(reviewedIdentityOccurrences), columns(reviewedIdentitySourceSets)]);
    expect(reviewedIdentitySourceStorage(schema)).toEqual({ storage: "source_sets", missing: [] });
  });

  it("reads per-row source lists when migration 40 is absent, and names what is missing", () => {
    const schema: AuditSchema = new Map([columns(reviewedIdentityOccurrences, hashes)]);
    expect(reviewedIdentitySourceStorage(schema)).toEqual({ storage: "per_row_copies", missing: [
      "knowledge.reviewed_identity_source_sets",
      "knowledge.reviewed_identity_occurrences.shown_sources_hash",
      "knowledge.reviewed_identity_occurrences.inspected_sources_hash",
    ] });
  });

  it("reports an absent or incomplete table instead of assuming it", () => {
    expect(reviewedIdentitySourceStorage(new Map())).toEqual({ storage: null,
      missing: ["knowledge.reviewed_identity_occurrences"] });
    const partial: AuditSchema = new Map([columns(reviewedIdentityDuplicates, ["other_prior_provenance"])]);
    expect(tableAvailability(partial, reviewedIdentityDuplicates)).toEqual({
      relation: "knowledge.reviewed_identity_duplicates", available: false,
      missing: ["knowledge.reviewed_identity_duplicates.other_prior_provenance"],
    });
    expect(tableAvailability(partial, reviewedIdentityDuplicates, ["other_prior_provenance"]).available).toBe(true);
  });
});
