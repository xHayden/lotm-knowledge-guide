import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";

const mocks = vi.hoisted(() => ({
  readRun: vi.fn(), status: vi.fn(), readFile: vi.fn(), readTail: vi.fn(),
}));
vi.mock("../../../scripts/ingest-run.mjs", () => ({ readIngestRun: mocks.readRun }));
vi.mock("./status", () => ({ readMaintenanceStatus: mocks.status }));
vi.mock("./log-tail", () => ({ createLogTail: () => ({ read: mocks.readTail }) }));
vi.mock("node:fs/promises", () => ({
  readFile: mocks.readFile,
  stat: vi.fn(async () => ({ size: 10, mtimeMs: 1000, birthtimeMs: 1000 })),
}));
vi.mock("node:child_process", () => ({ execFile: (_command: unknown, _args: unknown, _options: unknown, callback: Function) => callback(null, "2026-09-19 12:00:00", "") }));
import { GET } from "../../pages/api/maintenance/stream";

const controllers: AbortController[] = [];
async function connect() {
  const abort = new AbortController(); controllers.push(abort);
  const response = await GET({ request: new Request("http://localhost/api/maintenance/stream", { signal: abort.signal }) } as Parameters<typeof GET>[0]) as Response;
  const reader = response.body!.getReader();
  return { reader, abort };
}
async function nextStatus(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const decoder = new TextDecoder(); let prefix = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error("STREAM_ENDED_BEFORE_STATUS");
    const frame = decoder.decode(value);
    if (frame.startsWith("event: status")) return { status: JSON.parse(frame.split("data: ")[1]), prefix };
    prefix += frame;
  }
}
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-09-19T18:00:00Z"));
  vi.spyOn(process, "kill").mockReturnValue(true);
  mocks.readFile.mockResolvedValue("123");
  mocks.readRun.mockResolvedValue({ pid: 123, logPath: resolve(".data/logs/ingest.log"), startedAtMs: 1000, targetChapter: 50 });
  mocks.readTail.mockResolvedValue({ reset: false, more: false, lines: ['{"stage":"model_usage","chapter":1,"inputTokens":12,"messages":["private source"]}'] });
  mocks.status.mockResolvedValue({ available: true, book: { readerReady: 0, published: 0, parsed: 1430, expected: 1430 }, runs: [], models: [] });
});
afterEach(() => {
  controllers.splice(0).forEach(controller => controller.abort());
  vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.clearAllMocks();
});

describe("maintenance stream", () => {
  it("resets before each connection's replay, carries the bound target, and excludes private payloads", async () => {
    for (let index = 0; index < 2; index++) {
      const { reader, abort } = await connect();
      const { status, prefix } = await nextStatus(reader);
      expect(prefix.startsWith('event: reset\ndata: {"reason":"connected"}')).toBe(true);
      expect(prefix).toContain("model_usage"); expect(prefix).not.toContain("private source");
      expect(status).toMatchObject({ workerPid: 123, workerAlive: true, targetChapter: 50, runBound: true });
      abort.abort();
    }
  });

  it("uses the canonical log and unknown target without a matching run binding, never the legacy pointer", async () => {
    mocks.readRun.mockResolvedValue(null);
    const { reader } = await connect(); const { status } = await nextStatus(reader);
    expect(status).toMatchObject({ logPath: ".data/logs/ingest.log", targetChapter: null, runBound: false });
    expect(mocks.readTail).toHaveBeenCalledWith(resolve(".data/logs/ingest.log"), "123:unknown");
    expect(mocks.readFile.mock.calls.every(([path]) => path === resolve(".data/ingest.pid"))).toBe(true);
  });

  it("refreshes durable boundaries and reports a database outage without old rows, then cancels polling", async () => {
    const { reader, abort } = await connect(); await nextStatus(reader);
    mocks.status.mockResolvedValue({ available: false, book: null, runs: [], models: [] });
    await vi.advanceTimersByTimeAsync(7000);
    let current;
    for (let index = 0; index < 3; index++) current = (await nextStatus(reader)).status;
    expect(current.database).toEqual({ available: false, book: null, runs: [], models: [] });
    const calls = mocks.readTail.mock.calls.length;
    abort.abort(); await vi.advanceTimersByTimeAsync(7000);
    expect(mocks.readTail.mock.calls.length).toBe(calls);
  });
});
