import { createDatabase } from "@lotm/db";
import type { IngestionConfig } from "./config";

export function compilerWriteLockKey(bookSlug: string) {
  return `lotm:compiler-writer:${bookSlug}`;
}

export async function withCompilerWriteLock<T>(
  config: IngestionConfig,
  task: () => Promise<T>,
  options: { wait?: boolean } = {},
) {
  const { connection } = createDatabase(config.DATABASE_URL, {
    maxConnections: 1,
    idleTimeoutSeconds: 0,
    maxLifetimeSeconds: null,
  });
  const reserved = await connection.reserve();
  const lockKey = compilerWriteLockKey(config.BOOK_SLUG);
  let acquired = false;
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
    }
    reserved.release();
    await connection.end();
  }
}
