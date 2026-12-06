import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IngestionConfig } from "./config";
import { compilerWriteLockKey, withCompilerWriteLock } from "./compiler-lock";

// Fake pools in place of postgres.js: each records every statement sent
// through its reserved handle, every release and every end, and exposes its
// onclose callback so a test can drop the session mid-task. The try-lock
// answers and the holders a refused try-lock sees are set per test. Pool i's
// session has server process 100 + i. No database.
type FakePool = { pid: number; onClose?: (connectionId: number) => void; statements: string[]; releases: number; ends: number };
const fake = vi.hoisted(() => ({
  pools: [] as FakePool[],
  tryLock: [] as boolean[],
  holders: [] as number[],
  written: [] as [number, string][],
}));

vi.mock("@lotm/db", () => ({
  createDatabase: (_url: string, options: { onClose?: (connectionId: number) => void } = {}) => {
    const pool: FakePool = { pid: 100 + fake.pools.length, onClose: options.onClose, statements: [], releases: 0, ends: 0 };
    fake.pools.push(pool);
    const reserved = Object.assign(
      (strings: TemplateStringsArray) => {
        const statement = strings.join("$").replace(/\s+/gu, " ").trim();
        pool.statements.push(statement);
        if (/pg_try_advisory_lock/u.test(statement)) {
          return Promise.resolve([{ acquired: fake.tryLock.shift() ?? true, pid: pool.pid }]);
        }
        if (/pg_advisory_lock/u.test(statement)) return Promise.resolve([{ pid: pool.pid }]);
        if (/pg_locks/u.test(statement)) return Promise.resolve(fake.holders.map((pid) => ({ pid })));
        return Promise.resolve([]);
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

// The stop path writes synchronously before it exits.
vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs")>()),
  writeSync: (fd: number, text: string) => {
    fake.written.push([fd, text]);
    return text.length;
  },
}));

const config = { BOOK_SLUG: "invented-book", DATABASE_URL: "postgres://127.0.0.1:1/unused" } as IngestionConfig;
const unlocks = (pool: FakePool) => pool.statements.filter((statement) => statement.includes("pg_advisory_unlock"));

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
// A lost session must be neither unlocked nor released. Its loss is logged
// when it happens and the lock is taken again on a new session; if another
// session holds it, the process stops. (compiler-lock.db.test.ts covers the
// same paths against a real backend, opt-in only.)
describe("compiler writer lock: a session lost while the lock is held", () => {
  let output: string[];
  let exit: ReturnType<typeof vi.fn>;
  const logged = () => output.join("").split("\n").filter(Boolean).map((line) => JSON.parse(line));

  beforeEach(() => {
    fake.pools = [];
    fake.tryLock = [];
    fake.holders = [];
    fake.written = [];
    output = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      output.push(String(chunk));
      return true;
    });
    exit = vi.fn();
    vi.spyOn(process, "exit").mockImplementation(exit as unknown as typeof process.exit);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  for (const wait of [false, true]) {
    it(`takes the lock again on a new session and never touches the dead one (${wait ? "wait" : "try"} acquisition)`, async () => {
      const result = await withCompilerWriteLock(config, async () => {
        // The server closes the lock's session while the task runs.
        fake.pools[0]!.onClose?.(1);
        return "task finished";
      }, { wait });

      expect(result).toBe("task finished");
      const [lost, relocked] = fake.pools;
      expect(lost!.statements).toHaveLength(1);
      expect(lost!.statements[0]).toContain(wait ? "pg_advisory_lock" : "pg_try_advisory_lock");
      expect(lost!.releases).toBe(0);
      expect(relocked!.statements[0]).toContain("pg_try_advisory_lock");
      expect(unlocks(relocked!)).toHaveLength(1);
      expect(relocked!.releases).toBe(1);
      expect(fake.pools.map((pool) => pool.ends)).toEqual([1, 1]);
      expect(logged()).toEqual([
        expect.objectContaining({ stage: "compiler_lock", state: "session_lost" }),
        expect.objectContaining({ stage: "compiler_lock", state: "relocked" }),
      ]);
      expect(exit).not.toHaveBeenCalled();
    });
  }

  it("stops the process at once when another session holds the lock", async () => {
    fake.tryLock = [true, false];
    fake.holders = [900];
    await withCompilerWriteLock(config, async () => {
      fake.pools[0]!.onClose?.(1);
      await vi.waitFor(() => expect(exit).toHaveBeenCalled());
      return "task finished";
    });

    expect(exit).toHaveBeenCalledWith(1);
    expect(fake.written.filter(([fd]) => fd === 2)).toEqual([[2, "COMPILER_WRITER_LOCK_LOST\n"]]);
    const stdoutLines = fake.written.filter(([fd]) => fd === 1);
    expect(stdoutLines).toHaveLength(1);
    expect(JSON.parse(stdoutLines[0]![1])).toMatchObject({
      stage: "compiler_lock",
      state: "relock_failed",
      reason: "held_by_another_session",
      holderPid: 900,
    });
    expect(fake.pools).toHaveLength(2);
    expect(fake.pools.flatMap(unlocks)).toEqual([]);
    expect(logged()).toEqual([expect.objectContaining({ state: "session_lost" })]);
  });

  it("retries while only the lost session still holds the lock, then takes it", async () => {
    fake.tryLock = [true, false, true];
    fake.holders = [100];
    await withCompilerWriteLock(config, async () => {
      fake.pools[0]!.onClose?.(1);
      // The task outlasts the retry; a finished task stops retrying.
      await vi.waitFor(() => expect(output.join("")).toContain("relocked"), { timeout: 2_000 });
      return "task finished";
    });

    expect(exit).not.toHaveBeenCalled();
    expect(fake.pools).toHaveLength(3);
    expect(fake.pools[1]!.statements.some((statement) => statement.includes("pg_locks"))).toBe(true);
    expect(fake.pools[1]!.releases).toBe(1);
    expect(unlocks(fake.pools[2]!)).toHaveLength(1);
    expect(logged().map((line) => line.state)).toEqual(["session_lost", "relocked"]);
  });

  it("still unlocks and releases when the session survives (control)", async () => {
    for (const wait of [false, true]) {
      fake.pools = [];
      await expect(withCompilerWriteLock(config, async () => "task finished", { wait })).resolves.toBe("task finished");
      expect(fake.pools).toHaveLength(1);
      expect(unlocks(fake.pools[0]!)).toHaveLength(1);
      expect(fake.pools[0]!.releases).toBe(1);
      expect(fake.pools[0]!.ends).toBe(1);
    }
    expect(output.join("")).toBe("");
    expect(exit).not.toHaveBeenCalled();
  });

  it("refuses a second writer without stopping anything", async () => {
    fake.tryLock = [false];
    await expect(withCompilerWriteLock(config, async () => "ran")).rejects.toThrow("COMPILER_WRITER_ALREADY_RUNNING");
    expect(fake.pools[0]!.releases).toBe(1);
    expect(fake.pools[0]!.ends).toBe(1);
    expect(exit).not.toHaveBeenCalled();
  });
});
