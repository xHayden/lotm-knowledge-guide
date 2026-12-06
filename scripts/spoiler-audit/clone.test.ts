import { describe, expect, it } from "vitest";
import { testDatabaseNameRefusal } from "@lotm/db/test-support/live-database";
import {
  SPOILER_CLONE_PREFIX,
  dropSpoilerClone,
  spoilerCloneName,
  spoilerCloneUrls,
  spoilerTemplateRefusal,
  withSpoilerClone,
  type AdminSession,
} from "./clone";

/** A maintenance session that records statements; `databases` is what pg_database holds. */
function fakeAdmin(databases: string[], options: { failDrop?: boolean } = {}) {
  const statements: string[] = [];
  const admin: AdminSession = {
    async unsafe(statement, parameters = []) {
      statements.push(statement);
      if (options.failDrop && statement.startsWith("drop database")) throw new Error("INVENTED_DROP_FAILURE");
      if (statement.startsWith("select datname")) {
        return databases.filter((name) => parameters.includes(name)).map((datname) => ({ datname }));
      }
      return [];
    },
  };
  return { admin, statements };
}

const template = "lotm_batched_closed_loop_20261205g";
const clone = spoilerCloneName(new Date("2026-12-06T12:34:56Z"), 4242);

describe("spoiler audit template and clone names", () => {
  it.each(["postgres", "template0", "template1", "Postgres", "lotm-run", "", `${SPOILER_CLONE_PREFIX}20261206_1`])(
    "refuses the template %j",
    (name) => {
      expect(spoilerTemplateRefusal(name)).not.toBeNull();
    },
  );

  it("allows a run database as the template, though test suites may not use it", () => {
    expect(spoilerTemplateRefusal(template)).toBeNull();
    expect(testDatabaseNameRefusal(template)).not.toBeNull();
  });

  it("names a clone the shared guard accepts, inside the identifier limit", () => {
    expect(clone).toBe(`${SPOILER_CLONE_PREFIX}20261206123456_4242`);
    expect(clone.length).toBeLessThanOrEqual(63);
    expect(testDatabaseNameRefusal(clone)).toBeNull();
  });

  it("builds both URLs on the local endpoint and refuses anything else without echoing it", () => {
    const base = "postgresql://invented:invented-secret@127.0.0.1:55322/postgres";
    const { cloneUrl, adminUrl } = spoilerCloneUrls(base, clone);
    expect(new URL(cloneUrl).pathname).toBe(`/${clone}`);
    expect(new URL(adminUrl).pathname).toBe("/postgres");
    for (const [url, name] of [
      ["postgresql://invented:invented-secret@db.example.com:5432/postgres", clone],
      [`${base}?database=postgres`, clone],
      [base, template],
      [base, "postgres"],
    ] as const) {
      let message = "";
      try {
        spoilerCloneUrls(url, name);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).not.toBe("");
      expect(message).not.toContain("invented-secret");
    }
  });
});

describe("spoiler audit clone lifecycle", () => {
  it("creates the clone from the template, runs the body, then drops only the clone", async () => {
    const { admin, statements } = fakeAdmin([template, "postgres"]);
    await expect(withSpoilerClone(admin, template, clone, async () => "ran")).resolves.toBe("ran");
    expect(statements.slice(1)).toEqual([
      `create database "${clone}" template "${template}"`,
      `drop database if exists "${clone}" with (force)`,
    ]);
  });

  it("drops the clone when the body fails, and keeps the failure", async () => {
    const { admin, statements } = fakeAdmin([template]);
    await expect(
      withSpoilerClone(admin, template, clone, async () => {
        throw new Error("INVENTED_ARM_FAILURE");
      }),
    ).rejects.toThrow("INVENTED_ARM_FAILURE");
    expect(statements.at(-1)).toBe(`drop database if exists "${clone}" with (force)`);
  });

  it("names a clone it could not drop, and keeps the body's failure first", async () => {
    const afterSuccess = fakeAdmin([template], { failDrop: true });
    await expect(withSpoilerClone(afterSuccess.admin, template, clone, async () => 0)).rejects.toThrow(
      `SPOILER_AUDIT_CLONE_NOT_DROPPED: ${clone}: INVENTED_DROP_FAILURE`,
    );
    const afterFailure = fakeAdmin([template], { failDrop: true });
    await expect(
      withSpoilerClone(afterFailure.admin, template, clone, async () => {
        throw new Error("INVENTED_ARM_FAILURE");
      }),
    ).rejects.toThrow(`INVENTED_ARM_FAILURE; SPOILER_AUDIT_CLONE_NOT_DROPPED: ${clone}`);
  });

  it("refuses the live database before any statement", async () => {
    const { admin, statements } = fakeAdmin(["postgres"]);
    let ran = false;
    await expect(
      withSpoilerClone(admin, "postgres", clone, async () => {
        ran = true;
      }),
    ).rejects.toThrow(/^SPOILER_AUDIT_TEMPLATE_REFUSED/u);
    expect(statements).toEqual([]);
    expect(ran).toBe(false);
  });

  it("creates nothing when the template is missing or the clone name is taken", async () => {
    const missing = fakeAdmin([]);
    await expect(withSpoilerClone(missing.admin, template, clone, async () => 0)).rejects.toThrow(
      /^SPOILER_AUDIT_TEMPLATE_NOT_FOUND/u,
    );
    const taken = fakeAdmin([template, clone]);
    await expect(withSpoilerClone(taken.admin, template, clone, async () => 0)).rejects.toThrow(
      /^SPOILER_AUDIT_CLONE_EXISTS/u,
    );
    for (const { statements } of [missing, taken]) {
      expect(statements.filter((statement) => /^(create|drop) /u.test(statement))).toEqual([]);
    }
  });

  it("never drops a database that is not a spoiler-audit clone", async () => {
    const { admin, statements } = fakeAdmin([template]);
    for (const name of [template, "postgres", "lotm_agent_f_20261206"]) {
      await expect(dropSpoilerClone(admin, name)).rejects.toThrow("SPOILER_AUDIT_CLONE_NAME_REFUSED");
      await expect(withSpoilerClone(admin, template, name, async () => 0)).rejects.toThrow(
        "SPOILER_AUDIT_CLONE_NAME_REFUSED",
      );
    }
    expect(statements).toEqual([]);
  });
});
