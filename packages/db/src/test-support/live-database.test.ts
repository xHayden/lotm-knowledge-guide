import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import runtimeDefaults from "../../../../config/runtime-defaults.json" with {
  type: "json",
};
import {
  assertScratchDatabase,
  checkedLocalTestDatabaseUrl,
  localTestDatabaseUrl,
  openScratchDatabase,
  testDatabaseNameRefusal,
} from "./live-database";

const base = "postgresql://invented:invented-secret@127.0.0.1:5432/postgres";

describe("opt-in test database name policy", () => {
  it.each([
    "postgres",
    "template0",
    "template1",
    "_supabase",
    "lotm_batched_closed_loop_20261203",
    "lotm_batched_closed_loop_20261206h",
    "lotm_batched_closed_loop",
    "lotm_legacy_controller_20260925_sol1",
    "lotm_legacy_replacement_20260925_sol1",
    "lotm_restore_1790040765674",
    "lotm_restored_copy",
    "lotm_ctx_replay_20261205_a0",
  ])("refuses the protected database %s", (name) => {
    expect(testDatabaseNameRefusal(name)).not.toBeNull();
  });

  it.each([
    "",
    "Postgres",
    "POSTGRES",
    "lotm agent",
    "lotm-agent",
    "lotm_agent/../postgres",
    "1lotm",
    "lotm_é",
    "a".repeat(64),
    base,
  ])("refuses a value that is not a plain lowercase name (%j)", (name) => {
    expect(testDatabaseNameRefusal(name)).toBe("the database name is not a plain lowercase identifier");
  });

  // Run clones such as lotm_agent_f_* pass by name; the content check refuses them.
  it.each([
    "lotm_agent_testguards_20261206",
    "lotm_agent_f_20261206",
    "lotm_identity_context_scratch_20260925_sol1",
    "lotm_slug_probe",
    "scratch",
    "a".repeat(63),
  ])("allows the scratch name %s", (name) => {
    expect(testDatabaseNameRefusal(name)).toBeNull();
  });
});

describe("opt-in test database URLs", () => {
  it("moves a local base URL to the scratch database and keeps its credentials", () => {
    const url = new URL(localTestDatabaseUrl("lotm_agent_scratch", base));
    expect(url.pathname).toBe("/lotm_agent_scratch");
    expect(url.password).toBe("invented-secret");
    expect(new URL(localTestDatabaseUrl("scratch", base.replace("127.0.0.1", "localhost"))).hostname).toBe(
      "localhost",
    );
  });

  it("refuses a protected name before it reads the base URL", () => {
    expect(() => localTestDatabaseUrl("postgres", base)).toThrow(/^TEST_DATABASE_REFUSED: /u);
    expect(() => localTestDatabaseUrl("lotm_restore_1", "not a url")).toThrow(/protected lotm_restore/u);
  });

  it.each([
    "postgresql://invented:invented-secret@db.example.com:5432/postgres",
    "postgresql://invented:invented-secret@10.0.0.5:5432/postgres",
    "postgresql://invented:invented-secret@[::1]:5432/postgres",
  ])("refuses a remote or unlisted endpoint (%s)", (remote) => {
    expect(() => localTestDatabaseUrl("scratch", remote)).toThrow("TEST_DATABASE_REFUSED: the database endpoint is not local");
    expect(() => checkedLocalTestDatabaseUrl(remote.replace(/\/postgres$/u, "/scratch"))).toThrow(
      "TEST_DATABASE_REFUSED: the database endpoint is not local",
    );
  });

  it("checks a complete URL's host and database name and returns it unchanged", () => {
    const scratch = base.replace(/\/postgres$/u, "/lotm_agent_scratch");
    expect(checkedLocalTestDatabaseUrl(scratch)).toBe(scratch);
    for (const name of ["postgres", "lotm_batched_closed_loop_20261206h", "lotm_legacy_x", "", "a/b"]) {
      expect(() => checkedLocalTestDatabaseUrl(base.replace(/\/postgres$/u, `/${name}`))).toThrow(
        /^TEST_DATABASE_REFUSED: /u,
      );
    }
  });

  it("never echoes an unparsable value, which may carry a password", () => {
    const secret = "invented-secret";
    for (const value of [`${secret}`, `postgresql://u:${secret}@`, `//u:${secret}@127.0.0.1/x`]) {
      let message = "";
      try {
        checkedLocalTestDatabaseUrl(value);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/^TEST_DATABASE_REFUSED: /u);
      expect(message).not.toContain(secret);
    }
    let message = "";
    try {
      localTestDatabaseUrl("scratch", `postgresql://u:${secret}@remote.example/postgres`);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).not.toContain(secret);
  });
});

// Opt-in: RETRIEVAL_ORDER_TEST_DATABASE names a migrated local scratch
// database. The content check sees the fixture rows inside a transaction that
// is always rolled back.
const scratch = process.env.RETRIEVAL_ORDER_TEST_DATABASE;
describe.skipIf(!scratch)("opt-in test database content check (live)", () => {
  it("accepts an empty scratch database and refuses it once it holds a source document", async () => {
    const { connection } = await openScratchDatabase(
      localTestDatabaseUrl(scratch!, process.env.DATABASE_URL ?? runtimeDefaults.databaseUrl),
    );
    const rollback = new Error("EXPECTED_GUARD_FIXTURE_ROLLBACK");
    try {
      await expect(assertScratchDatabase(connection)).resolves.toBeUndefined();
      await expect(
        connection.begin(async (sql) => {
          const bookId = randomUUID();
          await sql`insert into source.books (id, slug, title)
            values (${bookId}, ${`guard-${bookId}`}, 'Invented guard fixture')`;
          await expect(assertScratchDatabase(sql)).resolves.toBeUndefined();
          await sql`insert into source.documents
              (book_id, spine_index, source_path, kind, canonical_chapter, content_hash, normalized_text, parse_state)
            values (${bookId}, 1, 'invented-1', 'chapter', 1, ${"0".repeat(64)}, 'An invented line.', 'parsed')`;
          await expect(assertScratchDatabase(sql)).rejects.toThrow(
            `TEST_DATABASE_REFUSED: ${scratch} already holds rows in source.documents`,
          );
          throw rollback;
        }),
      ).rejects.toBe(rollback);
      await expect(assertScratchDatabase(connection)).resolves.toBeUndefined();
    } finally {
      await connection.end();
    }
  });
});
