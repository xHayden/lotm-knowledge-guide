/**
 * `createDatabase`'s bounded `end()` against a fake endpoint, no database.
 *
 * postgres.js 3.4.9's `end({ timeout })` ends its connections by
 * half-closing them, so a connection whose peer never closes its side (a
 * forwarder that has lost the server) stayed open and kept a finished
 * process alive. The writer lock's final unlock relies on this bound (see
 * `compiler-lock.db.test.ts`, "hung").
 */
import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createDatabase } from "./client";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("createDatabase end()", () => {
  let server: net.Server | undefined;
  afterEach(() => {
    server?.close();
    server = undefined;
  });

  it("destroys a connection whose peer never closes once end() has timed out", async () => {
    const accepted: net.Socket[] = [];
    let peerClosed = false;
    // Accepts, reads and never answers or closes: the client's half-close is ignored.
    server = net.createServer({ allowHalfOpen: true }, (socket) => {
      accepted.push(socket);
      socket.on("data", () => {});
      socket.on("error", () => {});
      socket.on("close", () => { peerClosed = true; });
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as net.AddressInfo;
    // An invented role and database: the fake endpoint never reads them.
    const { connection } = createDatabase(`postgres://invented:invented@127.0.0.1:${port}/invented`, {
      maxConnections: 1,
      connectTimeoutSeconds: 30,
    });

    const query = connection`select 1`.catch((error: { code?: string }) => error.code);
    for (let attempt = 0; attempt < 100 && accepted.length === 0; attempt += 1) await sleep(10);
    expect(accepted).toHaveLength(1);

    await connection.end({ timeout: 0 });
    expect(await query).toBe("CONNECTION_DESTROYED");
    // A half-closed client still reads what the peer sends; a destroyed one
    // resets the connection, so the peer's next write fails and it closes.
    for (let attempt = 0; attempt < 50 && !peerClosed; attempt += 1) {
      accepted[0]!.write("N");
      await sleep(10);
    }
    expect(peerClosed).toBe(true);
  });
});
