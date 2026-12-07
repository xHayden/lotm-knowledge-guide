/**
 * The pipeline pool's bounds against a live Postgres, through a TCP proxy that
 * stands in for Docker's port forwarder (as in `compiler-lock.db.test.ts`).
 *
 * postgres.js 3.4.9 waits forever in three shapes, each seen through the
 * proxy and through OrbStack's forwarder in front of a container (December 6):
 * - an endpoint that accepts connections and closes them before answering
 *   (the forwarder while Postgres starts or stops) makes a waiting query
 *   reconnect in a loop;
 * - a query whose endpoint stops answering (a paused container) waits as
 *   long as the pause, since keep-alive reaches only the forwarder;
 * - `end()` never settles once a connection has closed under a query.
 * The controls are the legitimate waits nearest to each: a short window of
 * unanswered connections, a long statement and an idle reserved connection
 * on an endpoint that still answers.
 *
 * Two more cases cover a transaction whose connection is closed under it,
 * which unpatched postgres.js 3.4.9 gets wrong (`patches/postgres@3.4.9.patch`):
 * - closed during a statement, it wrote its rollback to the closed socket and
 *   threw from a timer, ending the process;
 * - closed between statements while a queued query reconnected the
 *   connection, the callback's next statement ran on the new session outside
 *   the transaction and was committed.
 *
 * Two cases from the December 6 review: a transaction whose COMMIT reply is
 * lost was committed although the client sees `CONNECTION_CLOSED` (the
 * documented contract), and a process stalled past the endpoint check's
 * timeout once took an answer that had already arrived for silence.
 *
 * Opt-in: set DATABASE_CLIENT_TEST_DATABASE to a scratch database on the
 * local endpoint. The shared guard (`./test-support/live-database`) refuses
 * `postgres`, run databases and any database that holds knowledge. The suite
 * creates and drops one table, `public.lotm_client_bounds_rows`, and ends
 * only its own sessions in that database. It takes about 60 seconds, most of
 * it the 30-second bound on `end()`.
 */
import net from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDatabase } from "./client";
import { localTestDatabaseUrl, openScratchDatabase } from "./test-support/live-database";
import runtimeDefaults from "../../../config/runtime-defaults.json" with {
  type: "json",
};

const scratch = process.env.DATABASE_CLIENT_TEST_DATABASE;
const APPLICATION_NAME = "lotm_db_client_test";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Pair = { client: net.Socket; server: net.Socket; holed: boolean };
type Mode = "pass" | "close_unanswered" | "black_hole";

/**
 * Forwards to the database; can close new connections unanswered, stop
 * forwarding, or lose the reply to one statement.
 */
async function startProxy(target: URL) {
  const pairs: Pair[] = [];
  let mode: Mode = "pass";
  let cutAfter: string | undefined;
  const server = net.createServer((client) => {
    client.on("error", () => {});
    if (mode === "close_unanswered") {
      client.once("data", () => client.end());
      return;
    }
    if (mode === "black_hole") {
      client.on("data", () => {});
      pairs.push({ client, server: new net.Socket(), holed: true });
      return;
    }
    const upstream = net.connect(Number(target.port || 5432), target.hostname);
    upstream.on("error", () => {});
    const pair = { client, server: upstream, holed: false };
    pairs.push(pair);
    client.on("data", (data) => {
      if (pair.holed) return;
      upstream.write(data);
      if (cutAfter !== undefined && data.includes(cutAfter)) {
        // The statement reaches the server, its reply never comes back, and
        // the client's side is closed: a forwarder that loses the connection.
        pair.holed = true;
        setTimeout(() => client.end(), 300);
      }
    });
    upstream.on("data", (data) => { if (!pair.holed) client.write(data); });
    client.on("end", () => upstream.end());
    upstream.on("end", () => client.end());
    client.on("close", () => upstream.destroy());
    upstream.on("close", () => client.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = new URL(target);
  url.hostname = "127.0.0.1";
  url.port = String((server.address() as net.AddressInfo).port);
  return {
    url: url.toString(),
    setMode(next: Mode) {
      mode = next;
      if (next === "black_hole") for (const pair of pairs) pair.holed = true;
    },
    /** Loses the reply to the next statement whose bytes contain `marker`, then closes the client's side. */
    cutReplyAfter(marker: string) {
      cutAfter = marker;
    },
    /** Closes both sides of every open connection, as a restarting server does. */
    closeAll() {
      for (const pair of pairs.splice(0)) {
        pair.client.end();
        pair.server.end();
      }
    },
    stop() {
      for (const pair of pairs.splice(0)) {
        pair.client.destroy();
        pair.server.destroy();
      }
      server.close();
    },
  };
}

async function timed<T>(promise: Promise<T>) {
  const started = Date.now();
  try {
    return { value: await promise, ms: Date.now() - started };
  } catch (error) {
    return { error: error as { code?: string }, ms: Date.now() - started };
  }
}

describe.skipIf(!scratch)("database pool bounds on a live endpoint", () => {
  const target = new URL(
    scratch ? localTestDatabaseUrl(scratch, process.env.DATABASE_URL ?? runtimeDefaults.databaseUrl) : "postgres://localhost/none",
  );
  let admin: ReturnType<typeof createDatabase>["connection"];
  let proxy: Awaited<ReturnType<typeof startProxy>>;
  const pools: ReturnType<typeof createDatabase>["connection"][] = [];
  const pool = (options: Parameters<typeof createDatabase>[1] = {}) => {
    const created = createDatabase(proxy.url, { connectTimeoutSeconds: 2, silenceCheckSeconds: 1, ...options });
    pools.push(created.connection);
    return created;
  };

  const previousApplicationName = process.env.PGAPPNAME;
  beforeAll(async () => {
    // postgres.js names every session after this, so cleanup can find its own.
    process.env.PGAPPNAME = APPLICATION_NAME;
    admin = (await openScratchDatabase(target.toString())).connection;
    await admin`create table if not exists public.lotm_client_bounds_rows (tag text not null)`;
  });
  afterEach(async () => {
    proxy?.stop();
    await Promise.all(pools.splice(0).map((connection) => connection.end({ timeout: 0 })));
  });
  afterAll(async () => {
    if (previousApplicationName === undefined) delete process.env.PGAPPNAME;
    else process.env.PGAPPNAME = previousApplicationName;
    if (!admin) return;
    await admin`drop table if exists public.lotm_client_bounds_rows`;
    await admin`
      select pg_terminate_backend(pid) from pg_stat_activity
      where datname = current_database() and application_name = ${APPLICATION_NAME}
        and pid <> pg_backend_pid()
    `;
    await admin.end();
  });

  it("fails a waiting query once the endpoint has closed connections unanswered for the connect timeout", async () => {
    proxy = await startProxy(target);
    proxy.setMode("close_unanswered");
    const { connection } = pool();
    const failed = await timed(connection`select 1 as one`);
    expect(failed.error?.code).toBe("DATABASE_CONNECT_UNANSWERED");
    expect(failed.ms).toBeGreaterThanOrEqual(2_000);
    expect(failed.ms).toBeLessThan(4_000);
    proxy.setMode("pass");
    expect(await connection`select 1 as one`).toEqual([{ one: 1 }]);
  }, 15_000);

  it("still waits through a shorter run of unanswered connections (control)", async () => {
    proxy = await startProxy(target);
    proxy.setMode("close_unanswered");
    const { connection } = pool();
    setTimeout(() => proxy.setMode("pass"), 500);
    const answered = await timed(connection`select 1 as one`);
    expect(answered.value).toEqual([{ one: 1 }]);
  }, 15_000);

  it("fails a query whose endpoint stops answering", async () => {
    proxy = await startProxy(target);
    const { connection } = pool();
    await connection`select 1`;
    const query = timed(connection`select pg_sleep(1)`);
    await sleep(300);
    proxy.setMode("black_hole");
    const failed = await query;
    expect(failed.error?.code).toBe("DATABASE_ENDPOINT_UNRESPONSIVE");
    // Silent for one to two checks, then a 2-second check of the endpoint.
    expect(failed.ms).toBeLessThan(6_000);
  }, 15_000);

  it("commits nothing when a transaction's endpoint stops answering", async () => {
    proxy = await startProxy(target);
    const { db, connection } = pool();
    await connection`select 1`;
    const tag = `black-hole-${process.pid}-${Date.now()}`;
    const transaction = timed(db.transaction(async (tx) => {
      await tx.execute(`insert into public.lotm_client_bounds_rows values ('${tag}')`);
      await tx.execute("select pg_sleep(1)");
      await tx.execute(`insert into public.lotm_client_bounds_rows values ('${tag}')`);
    }));
    await sleep(300);
    proxy.setMode("black_hole");
    const failed = await transaction;
    expect(failed.error).toBeDefined();
    expect(failed.ms).toBeLessThan(6_000);
    // The server's side ends with the proxy's, and rolls back.
    proxy.stop();
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const open = await admin`
        select 1 from pg_stat_activity
        where datname = current_database() and application_name = ${APPLICATION_NAME}
          and state = 'idle in transaction'
      `;
      if (open.length === 0) break;
      await sleep(100);
    }
    expect(await admin`select count(*)::int as rows from public.lotm_client_bounds_rows where tag = ${tag}`)
      .toEqual([{ rows: 0 }]);
  }, 15_000);

  /** Waits for the server to end the suite's open transactions, then counts `tag`'s committed rows. */
  async function committedRows(tag: string) {
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const open = await admin`
        select 1 from pg_stat_activity
        where datname = current_database() and application_name = ${APPLICATION_NAME}
          and pid <> pg_backend_pid() and xact_start is not null
      `;
      if (open.length === 0) break;
      await sleep(100);
    }
    const [row] = await admin<{ rows: number }[]>`
      select count(*)::int as rows from public.lotm_client_bounds_rows where tag like ${`${tag}%`}
    `;
    return row?.rows;
  }

  /** Runs `body`, collecting any error that escapes to the process instead of a promise. */
  async function withEscapes(body: (escaped: unknown[]) => Promise<void>) {
    const escaped: unknown[] = [];
    const record = (error: unknown) => escaped.push(error);
    process.on("uncaughtExceptionMonitor", record);
    try {
      await body(escaped);
    } finally {
      process.off("uncaughtExceptionMonitor", record);
    }
  }

  it("rejects a transaction whose connection is closed during a statement, and the process goes on", async () => {
    await withEscapes(async (escaped) => {
      proxy = await startProxy(target);
      const { db, connection } = pool();
      await connection`select 1`;
      const tag = `closed-${process.pid}-${Date.now()}`;
      const transaction = timed(db.transaction(async (tx) => {
        await tx.execute(`insert into public.lotm_client_bounds_rows values ('${tag}')`);
        await tx.execute("select pg_sleep(2)");
        await tx.execute(`insert into public.lotm_client_bounds_rows values ('${tag}')`);
      }));
      await sleep(300);
      proxy.closeAll();
      const failed = await transaction;
      expect(failed.error?.code).toBe("CONNECTION_CLOSED");
      // The unpatched rollback threw on the next turn of the event loop.
      await sleep(200);
      expect(escaped).toEqual([]);
      expect(await connection`select 1 as one`).toEqual([{ one: 1 }]);
      expect(await committedRows(tag)).toBe(0);
    });
  }, 15_000);

  it("sends nothing more from a transaction once its connection is closed between statements", async () => {
    await withEscapes(async (escaped) => {
      proxy = await startProxy(target);
      // One connection, so the queued query below reconnects the transaction's own.
      const { db, connection } = pool({ maxConnections: 1 });
      await connection`select 1`;
      const tag = `between-${process.pid}-${Date.now()}`;
      // The transaction rejects when its connection closes; the callback runs on.
      let callback: Promise<void> | undefined;
      const transaction = timed(db.transaction((tx) => {
        callback = (async () => {
          await tx.execute(`insert into public.lotm_client_bounds_rows values ('${tag}-a')`);
          await sleep(800);
          await tx.execute(`insert into public.lotm_client_bounds_rows values ('${tag}-b')`);
        })();
        return callback;
      }));
      await sleep(300);
      const queued = timed(connection`select 1 as one`);
      proxy.closeAll();
      const failed = await transaction;
      expect(failed.error?.code).toBe("CONNECTION_CLOSED");
      expect((await queued).value).toEqual([{ one: 1 }]);
      // Drizzle wraps the driver's error in its own.
      const second = await timed(callback!);
      expect((second.error as { cause?: { code?: string } } | undefined)?.cause?.code).toBe("CONNECTION_CLOSED");
      await sleep(200);
      expect(escaped).toEqual([]);
      expect(await committedRows(tag)).toBe(0);
    });
  }, 15_000);

  // The server may commit a transaction whose connection closes after its
  // COMMIT was sent; the client still sees CONNECTION_CLOSED, as for one the
  // server rolled back. Observed 3 of 3 in the review. The error cannot tell
  // the two apart, so run rows, not this error, are the durable truth.
  it("reports CONNECTION_CLOSED for a transaction the server committed when its COMMIT reply is lost", async () => {
    proxy = await startProxy(target);
    const { db, connection } = pool();
    await connection`select 1`;
    const tag = `lost-reply-${process.pid}-${Date.now()}`;
    proxy.cutReplyAfter("commit");
    const transaction = await timed(db.transaction(async (tx) => {
      await tx.execute(`insert into public.lotm_client_bounds_rows values ('${tag}')`);
    }));
    expect(transaction.error?.code).toBe("CONNECTION_CLOSED");
    expect(await committedRows(tag)).toBe(1);
  }, 15_000);

  // Node runs an overdue timer before it reads sockets. A process stalled
  // past the check's timeout took an answer that had already arrived for
  // silence and ended a healthy long statement (3 of 3 in the review).
  it("reads an endpoint answer that arrived while the process was stalled past the check's timeout", async () => {
    // Direct, not through the proxy: the proxy runs in this process, which stalls.
    const { connection } = createDatabase(target.toString(), {
      maxConnections: 1,
      connectTimeoutSeconds: 1,
      silenceCheckSeconds: 1,
    });
    pools.push(connection);
    await connection`select 1`;
    const netModule = net as unknown as { connect: (...args: unknown[]) => net.Socket };
    const realConnect = netModule.connect;
    let stalls = 0;
    // The pool's own connection is open, so the next socket is the check's.
    netModule.connect = (...args: unknown[]) => {
      const socket = realConnect(...args);
      if (stalls === 0) {
        stalls += 1;
        // Queued after the check's own handler, which sends its request.
        process.nextTick(() => socket.once("connect", () => {
          const until = Date.now() + 1_500;
          while (Date.now() < until) { /* the process is stalled */ }
        }));
      }
      return socket;
    };
    try {
      const statement = await timed(connection`select pg_sleep(4) as slept`);
      expect(statement.error).toBeUndefined();
    } finally {
      netModule.connect = realConnect;
    }
    expect(stalls).toBe(1);
  }, 15_000);

  it("keeps a long statement while the endpoint answers (control)", async () => {
    proxy = await startProxy(target);
    const { connection } = pool();
    const result = await timed(connection`select pg_sleep(4.5), 1 as one`);
    expect(result.error).toBeUndefined();
    expect(result.value?.[0]?.one).toBe(1);
  }, 15_000);

  it("keeps an idle reserved connection while the endpoint answers (control)", async () => {
    proxy = await startProxy(target);
    const { connection } = pool({ idleTimeoutSeconds: 0, maxLifetimeSeconds: null });
    const reserved = await connection.reserve();
    const [before] = await reserved<{ pid: number }[]>`select pg_backend_pid() as pid`;
    await sleep(4_500);
    const [after] = await reserved<{ pid: number }[]>`select pg_backend_pid() as pid`;
    expect(after?.pid).toBe(before?.pid);
    reserved.release();
  }, 15_000);

  it("ends the pool after a connection closed under a query", async () => {
    proxy = await startProxy(target);
    const { connection } = pool();
    const query = timed(connection`select pg_sleep(2)`);
    await sleep(300);
    proxy.closeAll();
    expect((await query).error?.code).toBe("CONNECTION_CLOSED");
    const ended = await timed(connection.end());
    expect(ended.error).toBeUndefined();
    expect(ended.ms).toBeLessThan(31_000);
  }, 45_000);
});
