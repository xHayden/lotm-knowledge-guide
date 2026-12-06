import { writeSync } from "node:fs";
import { createDatabase } from "@lotm/db";
import type { IngestionConfig } from "./config";

export function compilerWriteLockKey(bookSlug: string) {
  return `lotm:compiler-writer:${bookSlug}`;
}

/** How long a lost lock is retried while no other session holds it. */
const RELOCK_WINDOW_MS = 30_000;
const RELOCK_RETRY_MS = 500;

type Pool = ReturnType<typeof createDatabase>["connection"];
type LockSession = {
  connection: Pool;
  reserved?: Awaited<ReturnType<Pool["reserve"]>>;
  /** The session's server process, from `pg_backend_pid()`. */
  pid?: number;
  closed: boolean;
};

function log(state: string, detail: Record<string, unknown> = {}) {
  process.stdout.write(
    `${JSON.stringify({ stage: "compiler_lock", state, ...detail, at: new Date().toISOString() })}\n`,
  );
}

/**
 * Runs `task` while this process holds the book's compiler-writer lock.
 *
 * The lock is a session-level advisory lock, so it lasts exactly as long as
 * one dedicated connection. A run can keep that connection idle for many
 * hours, and the session can drop while it is idle. Run g's lock session was
 * lost this way. When the session closes, the server has already released the
 * lock, so nothing is left to unlock. The closed connection must also not be
 * used: postgres.js 3.4.9 sends a reserved handle's query to the closed
 * socket and throws from a timer, outside any promise. In run g that killed
 * the process with exit 1 after the corpus was complete.
 *
 * A loss while the task runs is logged, and the lock is taken again at once
 * on a new connection, without waiting for it. If another session holds it, a
 * second compiler may be writing, so this process ends at once with
 * `COMPILER_WRITER_LOCK_LOST` and sends nothing more. Only ending the process
 * also stops the task's own work, and a run can stop anywhere: every point is
 * a restart boundary, as for a kill. While the lock is held only by the lost
 * session (the server has not ended it yet), or the database cannot be
 * reached, the attempt is repeated for up to RELOCK_WINDOW_MS before the same
 * stop.
 */
export async function withCompilerWriteLock<T>(
  config: IngestionConfig,
  task: () => Promise<T>,
  options: { wait?: boolean } = {},
) {
  const lockKey = compilerWriteLockKey(config.BOOK_SLUG);
  const sessions: LockSession[] = [];
  let held: LockSession | undefined;
  let relocking: Promise<void> | undefined;
  let finished = false;

  function open() {
    const session = { closed: false } as LockSession;
    session.connection = createDatabase(config.DATABASE_URL, {
      maxConnections: 1,
      idleTimeoutSeconds: 0,
      maxLifetimeSeconds: null,
      onClose: () => {
        session.closed = true;
        if (held !== session) return;
        held = undefined;
        log("session_lost");
        if (finished) return;
        relocking = relock(session.pid).catch(() => stopRun({ reason: "relock_error" }));
      },
    }).connection;
    sessions.push(session);
    return session;
  }

  // A reserved handle must be released before its pool can end, and never
  // used once its session has closed.
  function close(session: LockSession) {
    if (!session.closed) session.reserved?.release();
    session.reserved = undefined;
    return session.connection.end();
  }

  function stopRun(detail: Record<string, unknown>) {
    if (finished) {
      log("relock_failed", detail);
      return;
    }
    // The process ends here, so both lines are written synchronously: a piped
    // stream may not flush before exit.
    const line = JSON.stringify({ stage: "compiler_lock", state: "relock_failed", ...detail, at: new Date().toISOString() });
    try { writeSync(1, `${line}\n`); } catch { /* the stop must not depend on the log */ }
    try { writeSync(2, "COMPILER_WRITER_LOCK_LOST\n"); } catch { /* as above */ }
    process.exit(1);
  }

  async function relock(lostPid: number | undefined) {
    const deadline = Date.now() + RELOCK_WINDOW_MS;
    let reason = "held_by_lost_session";
    while (!finished) {
      const session = open();
      try {
        session.reserved = await session.connection.reserve();
        const [row] = await session.reserved<{ acquired: boolean; pid: number }[]>`
          select pg_try_advisory_lock(
            hashtextextended(${lockKey}, 0)
          ) as acquired, pg_backend_pid() as pid
        `;
        session.pid = row?.pid;
        if (row?.acquired && !session.closed) {
          held = session;
          log("relocked");
          return;
        }
        if (!row?.acquired) {
          const holders = await session.reserved<{ pid: number }[]>`
            with target as (select hashtextextended(${lockKey}, 0) as key)
            select l.pid from pg_locks l, target
            where l.locktype = 'advisory' and l.granted and l.objsubid = 1
              and l.database = (select oid from pg_database where datname = current_database())
              and l.classid::bigint = (target.key >> 32) & 4294967295
              and l.objid::bigint = target.key & 4294967295
          `;
          const other = holders.find((holder) => holder.pid !== lostPid);
          if (other) {
            // Nothing is awaited first: an await would let the task write.
            stopRun({ reason: "held_by_another_session", holderPid: other.pid });
            await close(session);
            return;
          }
          reason = "held_by_lost_session";
        }
      } catch {
        reason = "database_unreachable";
      }
      await close(session);
      if (Date.now() >= deadline) return stopRun({ reason, windowMs: RELOCK_WINDOW_MS });
      await new Promise((resolve) => setTimeout(resolve, RELOCK_RETRY_MS));
    }
  }

  try {
    const first = open();
    first.reserved = await first.connection.reserve();
    if (options.wait) {
      const [row] = await first.reserved<{ pid: number }[]>`
        select pg_advisory_lock(
          hashtextextended(${lockKey}, 0)
        ), pg_backend_pid() as pid
      `;
      first.pid = row?.pid;
    } else {
      const [row] = await first.reserved<{ acquired: boolean; pid: number }[]>`
        select pg_try_advisory_lock(
          hashtextextended(${lockKey}, 0)
        ) as acquired, pg_backend_pid() as pid
      `;
      first.pid = row?.pid;
      if (!row?.acquired) {
        throw new Error("COMPILER_WRITER_ALREADY_RUNNING");
      }
    }
    held = first;
    return await task();
  } finally {
    finished = true;
    await relocking;
    const session = held;
    held = undefined;
    if (session?.reserved && !session.closed) {
      await session.reserved`
        select pg_advisory_unlock(
          hashtextextended(${lockKey}, 0)
        )
      `;
    }
    await Promise.all(sessions.map(close));
  }
}
