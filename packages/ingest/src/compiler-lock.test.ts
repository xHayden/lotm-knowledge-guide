import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IngestionConfig } from "./config";
import { compilerWriteLockKey, withCompilerWriteLock } from "./compiler-lock";

// A fake pool in place of postgres.js: it records every statement sent through
// the reserved handle, every release and every end, and exposes the pool's
// onclose callback so a test can drop the session mid-task. No database.
const pool = vi.hoisted(() => ({
  onClose: undefined as ((connectionId: number) => void) | undefined,
  statements: [] as string[],
  releases: 0,
  ends: 0,
}));

vi.mock("@lotm/db", () => ({
  createDatabase: (_url: string, options: { onClose?: (connectionId: number) => void } = {}) => {
    pool.onClose = options.onClose;
    const reserved = Object.assign(
      (strings: TemplateStringsArray) => {
        const statement = strings.join("$").replace(/\s+/gu, " ").trim();
        pool.statements.push(statement);
        return Promise.resolve(/pg_try_advisory_lock/u.test(statement) ? [{ acquired: true }] : []);
      },
      { release: () => { pool.releases += 1; } },
    );
    return {
      connection: {
        reserve: async () => reserved,
        end: async () => { pool.ends += 1; },
      },
    };
  },
}));

const config = { BOOK_SLUG: "invented-book", DATABASE_URL: "postgres://127.0.0.1:1/unused" } as IngestionConfig;
const unlocks = () => pool.statements.filter((statement) => statement.includes("pg_advisory_unlock"));

describe("compiler writer lock", () => {
  it("uses one stable writer namespace per book", () => {
    expect(compilerWriteLockKey("book-a")).toBe(
      "lotm:compiler-writer:book-a",
    );
    expect(compilerWriteLockKey("book-a")).not.toBe(
      compilerWriteLockKey("book-b"),
    );
  });
});

// 133d095: run g's lock session closed while the lock was held. The finally
// block then sent pg_advisory_unlock through the dead reserved handle, which
// postgres.js turns into an uncaught exception that killed a completed run.
// A lost session must be neither unlocked nor released, and its loss is
// logged when it happens. (compiler-lock.db.test.ts covers the same path
// against a real backend, opt-in only.)
describe("compiler writer lock: a session lost while the lock is held", () => {
  let output: string[];

  beforeEach(() => {
    pool.onClose = undefined;
    pool.statements = [];
    pool.releases = 0;
    pool.ends = 0;
    output = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      output.push(String(chunk));
      return true;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  for (const wait of [false, true]) {
    it(`sends no unlock and no release through the dead handle (${wait ? "wait" : "try"} acquisition)`, async () => {
      const result = await withCompilerWriteLock(config, async () => {
        // The server closes the lock's session while the task runs.
        pool.onClose?.(1);
        return "task finished";
      }, { wait });

      expect(result).toBe("task finished");
      expect(pool.statements).toHaveLength(1);
      expect(pool.statements[0]).toContain(wait ? "pg_advisory_lock" : "pg_try_advisory_lock");
      expect(unlocks()).toEqual([]);
      expect(pool.releases).toBe(0);
      expect(pool.ends).toBe(1);
      const logged = output.join("").split("\n").filter(Boolean).map((line) => JSON.parse(line));
      expect(logged).toEqual([expect.objectContaining({ stage: "compiler_lock", state: "session_lost" })]);
    });
  }

  it("still unlocks and releases when the session survives (control)", async () => {
    for (const wait of [false, true]) {
      pool.statements = [];
      pool.releases = 0;
      pool.ends = 0;
      await expect(withCompilerWriteLock(config, async () => "task finished", { wait })).resolves.toBe("task finished");
      expect(unlocks()).toHaveLength(1);
      expect(pool.releases).toBe(1);
      expect(pool.ends).toBe(1);
    }
    expect(output.join("")).not.toContain("session_lost");
  });
});
