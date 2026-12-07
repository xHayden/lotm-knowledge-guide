import { randomBytes } from "node:crypto";
import { writeSync } from "node:fs";
import { createDatabase } from "@lotm/db";
import type { IngestionConfig } from "./config";

export function compilerWriteLockKey(bookSlug: string) {
  return `lotm:compiler-writer:${bookSlug}`;
}

/** Every writer-lock session's `application_name` starts with this. */
export const WRITER_LOCK_APPLICATION_PREFIX = "lotm-writer-lock:";

/**
 * The `application_name` of every session one call opens for the lock: the
 * OS process id and 12 random hex digits, at most 37 bytes (Postgres keeps
 * 63). The holder check tells this process's own sessions from another
 * writer's by it, not by server process id: a server restart reuses those.
 */
function writerLockApplicationName() {
  return `${WRITER_LOCK_APPLICATION_PREFIX}${process.pid}:${randomBytes(6).toString("hex")}`;
}

/** Waits between attempts to take a lost lock again: doubling, then capped. */
const RELOCK_FIRST_DELAY_MS = 500;
const RELOCK_MAX_DELAY_MS = 30_000;
/** While waiting, one line per change of reason and one at least this often. */
const RELOCK_HEARTBEAT_MS = 5 * 60_000;
/**
 * An attempt not finished by then is abandoned and counts as unreachable. The
 * final unlock has the same limit.
 */
const RELOCK_ATTEMPT_LIMIT_MS = 10_000;

type Pool = ReturnType<typeof createDatabase>["connection"];
type LockSession = {
  connection: Pool;
  reserved?: Awaited<ReturnType<Pool["reserve"]>>;
  closed: boolean;
};
type WaitReason = "held_by_lost_session" | "database_unreachable";
/** A session holding the lock: `live` when the server still lists it, `ours` when it is this call's. */
type Holder = { pid: number | null; live: boolean; ours: boolean };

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
 * lost this way. The closed connection must not be used again: postgres.js
 * 3.4.9 sends a reserved handle's query to the closed socket and throws from a
 * timer, outside any promise. In run g that killed the process with exit 1
 * after the corpus was complete.
 *
 * A loss while the task runs is logged, and the lock is taken again on a new
 * connection, never waiting for it. Every session this call opens carries
 * one `application_name`, unique to it. If a session without that name
 * holds the lock, a second compiler may be writing, so this process ends at
 * once with `COMPILER_WRITER_LOCK_LOST` and sends nothing more. Only ending
 * the process also stops the task's own work, and a run can stop anywhere:
 * every point is a restart boundary, as for a kill. While the lock is held
 * only by this call's own sessions (the lost one, or an attempt it abandoned,
 * that the server has not ended yet), no one else can take it; while the
 * database cannot be reached, the rest of the run fails on its own if that
 * lasts. Neither is a reason to stop, so both are retried with no deadline
 * until the lock is taken, another writer holds it, or the task finishes.
 *
 * The final unlock is bounded by the attempt limit, and its failure is
 * logged, never returned: the task's own result or error wins, and every
 * pool is still ended.
 */
export async function withCompilerWriteLock<T>(
  config: IngestionConfig,
  task: () => Promise<T>,
  options: { wait?: boolean } = {},
) {
  const lockKey = compilerWriteLockKey(config.BOOK_SLUG);
  const applicationName = writerLockApplicationName();
  const sessions: LockSession[] = [];
  let held: LockSession | undefined;
  let relocking: Promise<void> | undefined;
  let wakeRelock: (() => void) | undefined;
  let finished = false;

  function open() {
    const session = { closed: false } as LockSession;
    session.connection = createDatabase(config.DATABASE_URL, {
      maxConnections: 1,
      idleTimeoutSeconds: 0,
      maxLifetimeSeconds: null,
      applicationName,
      onClose: () => {
        session.closed = true;
        if (held !== session) return;
        held = undefined;
        log("session_lost");
        if (finished) return;
        relocking = relock().catch(() => stopRun({ reason: "relock_error" }));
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

  // postgres.js 3.4.9 never settles a connection whose endpoint accepts and
  // then closes cleanly (a port forwarder with nothing behind it): it
  // reconnects in a loop. A session that hangs instead of closing never
  // answers. Ending the pool settles both, and nothing more is sent to it.
  function abandonAfterLimit(session: LockSession) {
    return setTimeout(() => {
      session.closed = true;
      void session.connection.end({ timeout: 0 });
    }, RELOCK_ATTEMPT_LIMIT_MS);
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

  // Resolves after `ms`, or as soon as the task finishes.
  function pause(ms: number) {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      wakeRelock = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  async function relock() {
    const started = Date.now();
    let attempts = 0;
    let delay = RELOCK_FIRST_DELAY_MS;
    let logged: { reason: WaitReason; at: number } | undefined;
    while (!finished) {
      attempts += 1;
      let waiting: WaitReason | undefined;
      const session = open();
      const limit = abandonAfterLimit(session);
      try {
        session.reserved = await session.connection.reserve();
        const [row] = await session.reserved<{ acquired: boolean }[]>`
          select pg_try_advisory_lock(
            hashtextextended(${lockKey}, 0)
          ) as acquired
        `;
        if (row?.acquired && !session.closed) {
          held = session;
          log("relocked", { attempts, waitedMs: Date.now() - started });
          return;
        }
        if (!row?.acquired) {
          const holders = await session.reserved<Holder[]>`
            with target as (select hashtextextended(${lockKey}, 0) as key)
            select l.pid, a.pid is not null as live,
              coalesce(a.application_name = ${applicationName}, false) as ours
            from pg_locks l
            cross join target
            left join pg_stat_activity a on a.pid = l.pid
            where l.locktype = 'advisory' and l.granted and l.objsubid = 1
              and l.database = (select oid from pg_database where datname = current_database())
              and l.classid::bigint = (target.key >> 32) & 4294967295
              and l.objid::bigint = target.key & 4294967295
          `;
          // A holder without our name is another writer, whatever its process
          // id. One with no server process is a prepared transaction's.
          const other = holders.find((holder) => holder.pid === null || (holder.live && !holder.ours));
          if (other) {
            // Nothing is awaited first: an await would let the task write.
            stopRun({ reason: "held_by_another_session", holderPid: other.pid });
            await close(session);
            return;
          }
          // Only our own sessions: the lost one, or an attempt abandoned at its
          // limit after the server granted it the lock.
          if (holders.some((holder) => holder.ours)) waiting = "held_by_lost_session";
          // Otherwise the holder ended between the two statements, so try again soon.
        }
      } catch {
        waiting = "database_unreachable";
      } finally {
        clearTimeout(limit);
      }
      await close(session);
      // Waiting can last hours: keep no ended attempt.
      sessions.splice(sessions.indexOf(session), 1);
      if (finished) return;
      if (!waiting) {
        await pause(RELOCK_FIRST_DELAY_MS);
        continue;
      }
      const now = Date.now();
      if (logged?.reason !== waiting || now - logged.at >= RELOCK_HEARTBEAT_MS) {
        log("relock_waiting", { reason: waiting, attempts, waitedMs: now - started });
        logged = { reason: waiting, at: now };
      }
      await pause(delay);
      delay = Math.min(delay * 2, RELOCK_MAX_DELAY_MS);
    }
  }

  // The server also releases the lock when the session ends, which the pool's
  // end after this brings about.
  async function unlock(session: LockSession) {
    const limit = abandonAfterLimit(session);
    try {
      await session.reserved!`
        select pg_advisory_unlock(
          hashtextextended(${lockKey}, 0)
        )
      `;
    } catch (error) {
      const { code, message } = (error ?? {}) as { code?: string; message?: string };
      log("unlock_failed", { error: code ?? message ?? String(error) });
    } finally {
      clearTimeout(limit);
    }
  }

  try {
    const first = open();
    first.reserved = await first.connection.reserve();
    if (options.wait) {
      await first.reserved`
        select pg_advisory_lock(
          hashtextextended(${lockKey}, 0)
        )
      `;
    } else {
      const [row] = await first.reserved<{ acquired: boolean }[]>`
        select pg_try_advisory_lock(
          hashtextextended(${lockKey}, 0)
        ) as acquired
      `;
      if (!row?.acquired) {
        throw new Error("COMPILER_WRITER_ALREADY_RUNNING");
      }
    }
    held = first;
    return await task();
  } finally {
    finished = true;
    // A pause ends now; an attempt under way ends within its limit.
    wakeRelock?.();
    await relocking;
    const session = held;
    held = undefined;
    if (session?.reserved && !session.closed) await unlock(session);
    await Promise.all(sessions.map(close));
  }
}
