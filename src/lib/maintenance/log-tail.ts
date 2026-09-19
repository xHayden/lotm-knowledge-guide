import { open } from "node:fs/promises";
import { StringDecoder } from "node:string_decoder";

/** Bounded, byte-exact reads. Replacement at the same path resets even if larger. */
export function createLogTail() {
  let identity: string | null = null;
  let offset = 0;
  let remainder = "";
  let decoder = new StringDecoder("utf8");
  return {
    async read(path: string, runIdentity: string) {
      let handle;
      try { handle = await open(path, "r"); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        const reset = identity !== null;
        identity = null; offset = 0; remainder = ""; decoder = new StringDecoder("utf8");
        return { reset, lines: [] as string[], more: false };
      }
      try {
        const stats = await handle.stat();
        const nextIdentity = `${runIdentity}:${path}:${stats.dev}:${stats.ino}`;
        const reset = identity !== nextIdentity || stats.size < offset;
        if (reset) { offset = 0; remainder = ""; decoder = new StringDecoder("utf8"); }
        identity = nextIdentity;
        const buffer = Buffer.alloc(Math.min(64 * 1024, Math.max(0, stats.size - offset)));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
        offset += bytesRead;
        remainder += decoder.write(buffer.subarray(0, bytesRead));
        const parts = remainder.split("\n");
        remainder = parts.pop() ?? "";
        return { reset, lines: parts.filter(line => line.trim()), more: offset < stats.size };
      } finally { await handle.close(); }
    },
  };
}
