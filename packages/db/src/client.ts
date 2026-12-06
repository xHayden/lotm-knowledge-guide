import net from "node:net";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";
import runtimeDefaults from "../../../config/runtime-defaults.json" with {
  type: "json",
};

/** postgres.js's own default, stated here because two other bounds use it. */
const CONNECT_TIMEOUT_SECONDS = 30;
/** How long `end()` waits for unfinished queries before it closes their connections. */
const END_TIMEOUT_SECONDS = 30;
/** A connection that receives nothing for this long makes its pool check the endpoint. */
const SILENCE_CHECK_SECONDS = 60;

/** Postgres's SSLRequest: a server answers it with one byte, before any login. */
const SSL_REQUEST = Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]);

type Endpoint = { host: string[]; port: number[]; path?: string | false };

function connectionFailure(code: string) {
  return Object.assign(new Error(code), { code });
}

function connect(endpoint: Endpoint) {
  const host = endpoint.host[0] ?? "localhost";
  const port = endpoint.port[0] ?? 5432;
  const socket = endpoint.path ? net.connect(endpoint.path) : net.connect(port, host);
  // postgres.js names the endpoint in its errors from these.
  return Object.assign(socket, { host, port });
}

/** Whether a new connection to the endpoint gets any answer within `timeoutMs`. */
function endpointAnswers(endpoint: Endpoint, timeoutMs: number) {
  return new Promise<boolean>((resolve) => {
    const socket = connect(endpoint);
    const settle = (answered: boolean) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(answered);
    };
    const timer = setTimeout(() => settle(false), timeoutMs);
    timer.unref();
    socket.unref();
    socket.on("error", () => settle(false));
    socket.once("close", () => settle(false));
    socket.once("connect", () => socket.write(SSL_REQUEST));
    socket.once("data", () => settle(true));
  });
}

/**
 * The sockets of one pool, with two bounds postgres.js 3.4.9 lacks.
 *
 * When an endpoint accepts connections and closes them before sending
 * anything, postgres.js reconnects a waiting query in a loop, hundreds of
 * times a second, and every close cancels `connect_timeout`. Docker's port
 * forwarder does this while Postgres is not listening in a running container,
 * for example while it starts or stops. Once such closes have gone on for the
 * connect timeout, the next one fails the waiting query with
 * `DATABASE_CONNECT_UNANSWERED`. (A query cancellation's connection also
 * closes unanswered; the pipeline sends none.)
 *
 * A query whose endpoint stops answering (a paused or wedged Docker VM) waits
 * forever: TCP keep-alive reaches only the forwarder, which still answers. A
 * connection that has received nothing for `silenceMs` may also be running a
 * long statement or waiting for a lock, so it is not ended for that alone:
 * the pool opens a new connection to the endpoint, and only if that gets no
 * answer within the connect timeout are the silent connections ended, failing
 * their queries with `DATABASE_ENDPOINT_UNRESPONSIVE`.
 */
function poolSockets(connectTimeoutMs: number, silenceMs: number) {
  let unansweredSince: number | null = null;
  let lastUnansweredAt = 0;
  let latest: net.Socket | undefined;
  /** Each socket's bytesRead at the last check; -1 until its first. */
  const live = new Map<net.Socket, number>();
  let watcher: NodeJS.Timeout | undefined;
  let checking = false;

  async function check(endpoint: Endpoint) {
    const silent = new Map<net.Socket, number>();
    for (const [socket, read] of live) {
      if (socket.destroyed) live.delete(socket);
      else if (socket.bytesRead === read) silent.set(socket, read);
      else live.set(socket, socket.bytesRead);
    }
    if (live.size === 0) {
      clearInterval(watcher);
      watcher = undefined;
    }
    if (silent.size === 0 || checking) return;
    checking = true;
    try {
      if (await endpointAnswers(endpoint, connectTimeoutMs)) return;
    } finally {
      checking = false;
    }
    for (const [socket, read] of silent) {
      // One that heard back during the check is not stuck.
      if (socket.bytesRead === read) socket.destroy(connectionFailure("DATABASE_ENDPOINT_UNRESPONSIVE"));
    }
  }

  return (endpoint: Endpoint) => {
    if (latest && latest.bytesRead > 0) unansweredSince = null;
    const socket = connect(endpoint);
    latest = socket;
    socket.once("end", () => {
      if (socket.bytesRead > 0) return;
      const now = Date.now();
      // A gap longer than the timeout starts a new run of unanswered closes.
      if (unansweredSince === null || now - lastUnansweredAt > connectTimeoutMs) unansweredSince = now;
      lastUnansweredAt = now;
      if (now - unansweredSince < connectTimeoutMs) return;
      unansweredSince = null;
      // postgres.js does not reconnect a query it has rejected.
      socket.destroy(connectionFailure("DATABASE_CONNECT_UNANSWERED"));
    });
    live.set(socket, -1);
    watcher ??= setInterval(() => void check(endpoint), silenceMs).unref();
    return socket;
  };
}

/**
 * A postgres.js pool and its Drizzle client.
 *
 * Every wait on the database is bounded, so an outage fails the operation
 * instead of stalling it: connecting and a query whose endpoint stopped
 * answering (see `poolSockets`), and `end()`. postgres.js 3.4.9's own `end()`
 * never settles once a connection has closed under a query, so this pool's
 * `end()` waits at most 30 seconds unless given a timeout, then closes what
 * is left.
 */
export function createDatabase(
  databaseUrl = process.env.DATABASE_URL,
  options: {
    maxConnections?: number;
    idleTimeoutSeconds?: number;
    maxLifetimeSeconds?: number | null;
    /** Called whenever one of the pool's connections closes, for any reason. */
    onClose?: (connectionId: number) => void;
    connectTimeoutSeconds?: number;
    /** How long a connection may receive nothing before the pool checks the endpoint. */
    silenceCheckSeconds?: number;
  } = {},
) {
  const connectTimeoutSeconds = options.connectTimeoutSeconds ?? CONNECT_TIMEOUT_SECONDS;
  const settings = {
    prepare: false,
    max: options.maxConnections ?? 10,
    idle_timeout: options.idleTimeoutSeconds ?? 20,
    max_lifetime:
      options.maxLifetimeSeconds === undefined
        ? 30 * 60
        : options.maxLifetimeSeconds,
    connect_timeout: connectTimeoutSeconds,
    onclose: options.onClose,
    // In postgres.js's README, though not in its types.
    socket: poolSockets(
      connectTimeoutSeconds * 1000,
      (options.silenceCheckSeconds ?? SILENCE_CHECK_SECONDS) * 1000,
    ),
  };
  const connection = postgres(databaseUrl ?? runtimeDefaults.databaseUrl, settings);
  const end = connection.end;
  connection.end = ({ timeout = END_TIMEOUT_SECONDS } = {}) => end({ timeout });

  return {
    connection,
    db: drizzle(connection, { schema }),
  };
}

export type Database = ReturnType<typeof createDatabase>["db"];
