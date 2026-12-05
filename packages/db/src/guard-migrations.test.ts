import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The published-row guards fire BEFORE UPDATE OR DELETE. A BEFORE row trigger
// that returns NEW on DELETE returns null and silently skips the delete; until
// 20261205204313 every unpublished delete in the guarded tables was dropped.
// This pins the latest definition of each guard function in the migration chain.
const folder = fileURLToPath(new URL("../drizzle", import.meta.url));
const latestDefinition = (name: string) => {
  let latest: string | undefined;
  for (const file of readdirSync(folder).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(`${folder}/${file}`, "utf8");
    const start = sql.indexOf(`create or replace function knowledge.${name}()`);
    if (start >= 0) latest = sql.slice(start, sql.indexOf("$$;", start));
  }
  return latest;
};

describe("published-row guard functions", () => {
  for (const name of ["prevent_published_mutation", "prevent_published_asset_mutation"]) {
    it(`${name} returns OLD for DELETE so unpublished rows can be deleted`, () => {
      const body = latestDefinition(name);
      expect(body).toBeDefined();
      expect(body).toMatch(/if tg_op = 'DELETE' then\s+return old;\s+end if;/);
      expect(body).toMatch(/raise exception/);
    });
  }
});
