import { createDatabase } from "@lotm/db";
import type { IngestionConfig } from "./config";

export function compilerWriteLockKey(bookSlug: string) {
  return `lotm:compiler-writer:${bookSlug}`;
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
 * the process with exit 1 after the corpus was complete. A loss while the
 * lock is held is logged as it happens, because from then on no lock keeps a
 * second compiler out.
 */
export async function withCompilerWriteLock<T>(
  config: IngestionConfig,
  task: () => Promise<T>,
  options: { wait?: boolean } = {},
) {
  const lockKey = compilerWriteLockKey(config.BOOK_SLUG);
  let acquired = false;
  let sessionClosed = false;
  const { connection } = createDatabase(config.DATABASE_URL, {
    maxConnections: 1,
    idleTimeoutSeconds: 0,
    maxLifetimeSeconds: null,
    onClose: () => {
      sessionClosed = true;
      if (!acquired) return;
      acquired = false;
      process.stdout.write(
        `${JSON.stringify({
          stage: "compiler_lock",
          state: "session_lost",
          at: new Date().toISOString(),
        })}\n`,
      );
    },
  });
  const reserved = await connection.reserve();
  try {
    if (options.wait) {
      await reserved`
        select pg_advisory_lock(
          hashtextextended(${lockKey}, 0)
        )
      `;
      acquired = true;
      return await task();
    }
    const [result] = await reserved<{ acquired: boolean }[]>`
      select pg_try_advisory_lock(
        hashtextextended(${lockKey}, 0)
      ) as acquired
    `;
    acquired = result?.acquired ?? false;
    if (!acquired) {
      throw new Error("COMPILER_WRITER_ALREADY_RUNNING");
    }
    return await task();
  } finally {
    if (acquired) {
      await reserved`
        select pg_advisory_unlock(
          hashtextextended(${lockKey}, 0)
        )
      `;
      acquired = false;
    }
    if (!sessionClosed) reserved.release();
    await connection.end();
  }
}
