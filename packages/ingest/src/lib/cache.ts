import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { z } from "zod";
import { sha256Json } from "./hash";
import { auditOperation, auditRecord, auditCacheOrigin } from "@lotm/llm/audit";
import { modelCallMemoOldCacheMiss, recordModelCallMemoOldCacheHit } from "@lotm/llm/memo";

export async function cachedJsonArtifact<Output>(input: {
  directory: URL;
  key: unknown;
  schema: z.ZodType<Output>;
  generate: () => Promise<Output>;
  accept?: (value: Output) => boolean;
  shouldCache?: (value: Output) => boolean;
}) {
  const cacheKey = sha256Json(input.key);
  return auditOperation("artifact_cache", { key: input.key, cacheKey }, async () => {
    const cacheFile = new URL(`${cacheKey}.json`, input.directory);
    try {
      const cached = input.schema.safeParse(
        JSON.parse(await readFile(cacheFile, "utf8")),
      );
      if (
        cached.success &&
        (!input.accept || input.accept(cached.data))
      ) {
        auditRecord("cache_hit", { cacheKey, origin: auditCacheOrigin(cacheFile), value: cached.data });
        // Shadow comparison only: the memo sees no request behind this hit.
        recordModelCallMemoOldCacheHit(cacheKey);
        return { value: cached.data, cacheHit: true };
      }
    } catch {
      // Missing, unreadable, and invalid private entries are cold misses.
    }

    const generated = input.schema.parse(
      await modelCallMemoOldCacheMiss(cacheKey, () => input.generate()),
    );
    if (!input.shouldCache || input.shouldCache(generated)) {
      await mkdir(input.directory, { recursive: true, mode: 0o700 });
      await writeFile(cacheFile, JSON.stringify(generated), { mode: 0o600 });
      auditCacheOrigin(cacheFile, true);
    }
    return { value: generated, cacheHit: false };
  });
}
