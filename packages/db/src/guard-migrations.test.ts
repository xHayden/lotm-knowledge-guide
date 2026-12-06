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

// The class behind 20261205204313: a BEFORE row trigger that fires on DELETE
// and returns NEW returns null there, which silently skips the delete. Every
// such trigger in the migration chain (latest function definition, triggers
// not dropped since) must either return OLD on DELETE or never return NEW.
describe("BEFORE DELETE row triggers", () => {
  const files = readdirSync(folder).filter((file) => file.endsWith(".sql")).sort();
  const functions = new Map<string, string>();
  const triggers = new Map<string, { events: string; fn: string }>();
  for (const file of files) {
    const sql = readFileSync(`${folder}/${file}`, "utf8");
    for (const match of sql.matchAll(/create or replace function ([\w.]+)\(\)([\s\S]*?)\$\$;/gi)) {
      functions.set(match[1]!.toLowerCase(), match[2]!);
    }
    for (const match of sql.matchAll(
      /create trigger (\w+)\s+before\s+([\w\s]+?)\s+on\s+([\w.]+)\s+for each row execute (?:function|procedure) ([\w.]+)\(/gi,
    )) {
      triggers.set(`${match[1]!.toLowerCase()} on ${match[3]!.toLowerCase()}`, {
        events: match[2]!.toLowerCase(), fn: match[4]!.toLowerCase(),
      });
    }
    for (const match of sql.matchAll(/drop trigger (?:if exists )?(\w+) on ([\w.]+)/gi)) {
      triggers.delete(`${match[1]!.toLowerCase()} on ${match[2]!.toLowerCase()}`);
    }
  }
  const onDelete = [...triggers].filter(([, trigger]) => /\bdelete\b/.test(trigger.events));

  it("finds the guarded tables' delete triggers", () => {
    expect(onDelete.length).toBeGreaterThanOrEqual(10);
  });

  it("each lets an allowed delete through", () => {
    for (const [name, trigger] of onDelete) {
      const body = functions.get(trigger.fn);
      expect(body, `${name}: ${trigger.fn} has no definition`).toBeDefined();
      const deleteSafe = !/return new\b/i.test(body!) ||
        /if tg_op = 'DELETE' then\s+return old;\s+end if;/i.test(body!);
      expect(deleteSafe, `${name}: ${trigger.fn} returns NEW on DELETE`).toBe(true);
    }
  });
});
