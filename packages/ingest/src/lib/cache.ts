import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { z } from "zod";
import { sha256Json } from "./hash";

export async function cachedJsonArtifact<Output>(input: {
  directory: URL;
  key: unknown;
  schema: z.ZodType<Output>;
  generate: () => Promise<Output>;
  accept?: (value: Output) => boolean;
  shouldCache?: (value: Output) => boolean;
}) {
  const cacheFile = new URL(
    `${sha256Json(input.key)}.json`,
    input.directory,
  );
  try {
    const cached = input.schema.safeParse(
      JSON.parse(await readFile(cacheFile, "utf8")),
    );
    if (
      cached.success &&
      (!input.accept || input.accept(cached.data))
    ) {
      return { value: cached.data, cacheHit: true };
    }
  } catch {
    // Missing, unreadable, and invalid private entries are cold misses.
  }

  const generated = input.schema.parse(await input.generate());
  if (!input.shouldCache || input.shouldCache(generated)) {
    await mkdir(input.directory, { recursive: true, mode: 0o700 });
    await writeFile(cacheFile, JSON.stringify(generated), { mode: 0o600 });
  }
  return { value: generated, cacheHit: false };
}
