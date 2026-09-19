import {
  createDatabase,
  resolveReaderScope,
} from "@lotm/db";
import runtimeDefaults from "../../config/runtime-defaults.json";

const env: Record<string, string | undefined> =
  (import.meta as { env?: Record<string, string | undefined> }).env ??
  process.env;

const databaseUrl = env.DATABASE_URL ?? runtimeDefaults.databaseUrl;

type LocalDatabaseConnection = ReturnType<typeof createDatabase>;
const databaseGlobal = globalThis as typeof globalThis & {
  __lotmDatabaseConnection?: LocalDatabaseConnection;
};
const connection =
  databaseGlobal.__lotmDatabaseConnection ??
  createDatabase(databaseUrl, { maxConnections: 4 });
databaseGlobal.__lotmDatabaseConnection = connection;

export const db = connection.db;

const bookSlug = () => env.BOOK_SLUG ?? runtimeDefaults.bookSlug;

/**
 * The reader scope, or null while no chapter has been certified reader-ready.
 *
 * `reader_through_chapter` only advances once a chapter's article projections
 * clear the strict audit, so during a first ingest the claims for a chapter can
 * exist while the reader boundary is still 0. That is the safety model working
 * — nothing partially ingested is ever served — but it is a normal state to be
 * in, not an error.
 */
export async function tryReaderScope(requestedChapter: number) {
  try {
    return await resolveReaderScope(db, bookSlug(), requestedChapter);
  } catch {
    return null;
  }
}

export async function readerScope(requestedChapter: number) {
  const scope = await tryReaderScope(requestedChapter);
  // Reader pages are only reachable once the middleware has confirmed the
  // corpus is ready, so reaching here without a scope is a genuine fault.
  if (!scope) throw new Error("READER_BOOK_UNAVAILABLE");
  return scope;
}

export async function isReaderCorpusReady() {
  // The local corpus may be reset while Astro keeps running. Keep the database
  // boundary authoritative instead of adding cache invalidation for this one
  // inexpensive middleware check. A transient query failure is operationally
  // the same as "not ready" for public routing: middleware must send the
  // reader to the resilient maintenance page, never Astro's error overlay.
  return (await tryReaderScope(1)) !== null;
}
