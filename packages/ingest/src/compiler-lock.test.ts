import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IngestionConfig } from "./config";
import { compilerWriteLockKey, withCompilerWriteLock } from "./compiler-lock";

// Fake pools in place of postgres.js, over a one-lock fake server. Each pool
// records every statement sent through its reserved handle, every release and
// every end, and exposes its onclose callback so a test can drop the session
// mid-task. Pool i's session is server process 100 + i. `holder` is the
// server's view of who holds the lock, so a test decides what the server
// still holds after a drop; `unreachable` makes every new connection fail,
// and `hang` makes it never settle until its pool is ended. No database.
type FakePool = {
  pid: number;
  onClose?: (connectionId: number) => void;
  abort?: (error: Error) => void;
  statements: string[];
  releases: number;
  ends: number;
};
const fake = vi.hoisted(() => ({
  pools: [] as FakePool[],
  holder: undefined as number | undefined,
  unreachable: false,
  hang: false,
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
          fake.holder ??= pool.pid;
          return Promise.resolve([{ acquired: fake.holder === pool.pid, pid: pool.pid }]);
        }
        if (/pg_advisory_lock/u.test(statement)) {
          fake.holder = pool.pid;
          return Promise.resolve([{ pid: pool.pid }]);
        }
        if (/pg_advisory_unlock/u.test(statement) && fake.holder === pool.pid) fake.holder = undefined;
        if (/pg_locks/u.test(statement)) return Promise.resolve(fake.holder === undefined ? [] : [{ pid: fake.holder }]);
        return Promise.resolve([]);
      },
      { release: () => { pool.releases += 1; } },
    );
    return {
      connection: {
        reserve: async () => {
          if (fake.unreachable) throw new Error("connect ECONNREFUSED");
          if (fake.hang) await new Promise((_, reject) => { pool.abort = reject; });
          return reserved;
        },
        end: async () => {
          pool.ends += 1;
          pool.abort?.(new Error("CONNECTION_DESTROYED"));
        },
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
/** The first session's connection closes; the server then holds the lock for `holder`. */
function drop(holder: number | undefined) {
  fake.holder = holder;
  fake.pools[0]!.onClose?.(1);
}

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
// when it happens and the lock is taken again on a new session; only another
// session holding it stops the process. (compiler-lock.db.test.ts covers the
// same paths against a real backend, opt-in only.)
describe("compiler writer lock: a session lost while the lock is held", () => {
  let output: string[];
  let exit: ReturnType<typeof vi.fn>;
  const logged = () => output.join("").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const stopLines = () => fake.written.filter(([fd]) => fd === 1).map(([, line]) => JSON.parse(line));

  beforeEach(() => {
    fake.pools = [];
    fake.holder = undefined;
    fake.unreachable = false;
    fake.hang = false;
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
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  for (const wait of [false, true]) {
    it(`takes the lock again on a new session and never touches the dead one (${wait ? "wait" : "try"} acquisition)`, async () => {
      const result = await withCompilerWriteLock(config, async () => {
        drop(undefined);
        await vi.waitFor(() => expect(output.join("")).toContain("relocked"));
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
      expect(fake.holder).toBeUndefined();
      expect(logged()).toEqual([
        expect.objectContaining({ stage: "compiler_lock", state: "session_lost" }),
        expect.objectContaining({ stage: "compiler_lock", state: "relocked", attempts: 1 }),
      ]);
      expect(exit).not.toHaveBeenCalled();
    });
  }

  it("stops the process at once when another session holds the lock", async () => {
    await withCompilerWriteLock(config, async () => {
      drop(900);
      await vi.waitFor(() => expect(exit).toHaveBeenCalled());
      return "task finished";
    });

    expect(exit).toHaveBeenCalledWith(1);
    expect(fake.written.filter(([fd]) => fd === 2)).toEqual([[2, "COMPILER_WRITER_LOCK_LOST\n"]]);
    expect(stopLines()).toEqual([expect.objectContaining({
      stage: "compiler_lock",
      state: "relock_failed",
      reason: "held_by_another_session",
      holderPid: 900,
    })]);
    expect(fake.pools).toHaveLength(2);
    expect(fake.pools.flatMap(unlocks)).toEqual([]);
    expect(logged()).toEqual([expect.objectContaining({ state: "session_lost" })]);
  });

  // The former code gave up after 30 seconds and exited. No one else can take
  // a lock the lost session still holds, so waiting protects the run.
  it("keeps retrying while only the lost session holds it, then re-locks when that session ends", async () => {
    vi.useFakeTimers();
    let attemptsWhileHeld = 0;
    await withCompilerWriteLock(config, async () => {
      drop(100);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(exit).not.toHaveBeenCalled();
      expect(fake.holder).toBe(100);
      attemptsWhileHeld = fake.pools.length - 1;
      fake.holder = undefined; // the server ends the lost session
      await vi.advanceTimersByTimeAsync(30_000);
      return "task finished";
    });

    expect(exit).not.toHaveBeenCalled();
    // Backoff to 30 s: about 25 attempts in 10 minutes, but one line per
    // change of reason plus a heartbeat every 5 minutes.
    expect(attemptsWhileHeld).toBeGreaterThan(20);
    expect(logged().map(({ state, reason }) => [state, reason])).toEqual([
      ["session_lost", undefined],
      ["relock_waiting", "held_by_lost_session"],
      ["relock_waiting", "held_by_lost_session"],
      ["relocked", undefined],
    ]);
    expect(unlocks(fake.pools.at(-1)!)).toHaveLength(1);
    expect(fake.holder).toBeUndefined();
  });

  it("keeps retrying while the database is unreachable, logging each change of reason at once", async () => {
    vi.useFakeTimers();
    await withCompilerWriteLock(config, async () => {
      drop(100);
      await vi.advanceTimersByTimeAsync(5_000);
      fake.unreachable = true;
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(exit).not.toHaveBeenCalled();
      fake.unreachable = false;
      fake.holder = undefined;
      await vi.advanceTimersByTimeAsync(30_000);
      return "task finished";
    });

    expect(exit).not.toHaveBeenCalled();
    const lines = logged();
    expect(lines.map(({ state, reason }) => [state, reason])).toEqual([
      ["session_lost", undefined],
      ["relock_waiting", "held_by_lost_session"],
      ["relock_waiting", "database_unreachable"],
      ["relock_waiting", "database_unreachable"],
      ["relocked", undefined],
    ]);
    // The change of reason is logged at the next attempt, 7.5 s in, not at a heartbeat.
    expect(lines[2]).toMatchObject({ waitedMs: 7_500 });
  });

  it("stops at once when another session takes the lock while it waits", async () => {
    vi.useFakeTimers();
    await withCompilerWriteLock(config, async () => {
      drop(100);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(exit).not.toHaveBeenCalled();
      fake.holder = 900; // the lost session ends and a waiting compiler is granted the lock
      await vi.advanceTimersByTimeAsync(30_000);
      return "task finished";
    });

    expect(exit).toHaveBeenCalledWith(1);
    expect(stopLines()).toEqual([expect.objectContaining({ reason: "held_by_another_session", holderPid: 900 })]);
    expect(fake.pools.flatMap(unlocks)).toEqual([]);
  });

  it("stops retrying as soon as the task finishes", async () => {
    vi.useFakeTimers();
    let attempts = 0;
    await withCompilerWriteLock(config, async () => {
      drop(100);
      // The next attempt is now 30 s away; finishing must not wait for it.
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      attempts = fake.pools.length;
      return "task finished";
    });

    expect(fake.pools).toHaveLength(attempts);
    expect(fake.holder).toBe(100);
    expect(fake.pools.flatMap(unlocks)).toEqual([]);
    expect(exit).not.toHaveBeenCalled();
  });

  // postgres.js never settles a connection whose endpoint accepts and then
  // closes cleanly; an attempt must not wait on it forever.
  it("abandons an attempt that never settles, counts it as unreachable and tries again", async () => {
    vi.useFakeTimers();
    await withCompilerWriteLock(config, async () => {
      fake.hang = true;
      drop(undefined);
      await vi.advanceTimersByTimeAsync(9_000);
      expect(output.join("")).not.toContain("relock_waiting");
      await vi.advanceTimersByTimeAsync(1_000);
      expect(output.join("")).toContain("database_unreachable");
      fake.hang = false;
      await vi.advanceTimersByTimeAsync(1_000);
      return "task finished";
    });

    expect(exit).not.toHaveBeenCalled();
    expect(logged().map(({ state, reason }) => [state, reason])).toEqual([
      ["session_lost", undefined],
      ["relock_waiting", "database_unreachable"],
      ["relocked", undefined],
    ]);
    expect(unlocks(fake.pools[2]!)).toHaveLength(1);
  });

  it("waits for an unsettled attempt at most its limit once the task finishes", async () => {
    vi.useFakeTimers();
    let settled = false;
    const run = withCompilerWriteLock(config, async () => {
      fake.hang = true;
      drop(undefined);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      return "task finished";
    }).then((value) => {
      settled = true;
      return value;
    });
    await vi.advanceTimersByTimeAsync(9_000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(settled).toBe(true);
    await expect(run).resolves.toBe("task finished");

    // No attempt after the finish, and nothing logged for the abandoned one.
    expect(fake.pools).toHaveLength(2);
    expect(fake.pools.flatMap(unlocks)).toEqual([]);
    expect(logged().map(({ state }) => state)).toEqual(["session_lost"]);
    expect(exit).not.toHaveBeenCalled();
  });

  it("still unlocks and releases when the session survives (control)", async () => {
    for (const wait of [false, true]) {
      fake.pools = [];
      await expect(withCompilerWriteLock(config, async () => "task finished", { wait })).resolves.toBe("task finished");
      expect(fake.pools).toHaveLength(1);
      expect(unlocks(fake.pools[0]!)).toHaveLength(1);
      expect(fake.pools[0]!.releases).toBe(1);
      expect(fake.pools[0]!.ends).toBe(1);
      expect(fake.holder).toBeUndefined();
    }
    expect(output.join("")).toBe("");
    expect(exit).not.toHaveBeenCalled();
  });

  it("refuses a second writer without stopping anything", async () => {
    fake.holder = 900;
    await expect(withCompilerWriteLock(config, async () => "ran")).rejects.toThrow("COMPILER_WRITER_ALREADY_RUNNING");
    expect(fake.pools[0]!.releases).toBe(1);
    expect(fake.pools[0]!.ends).toBe(1);
    expect(exit).not.toHaveBeenCalled();
  });
});
