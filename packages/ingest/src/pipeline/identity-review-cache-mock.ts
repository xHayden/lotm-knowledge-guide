import { vi } from "vitest";

vi.mock("../lib/cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/cache")>();
  return {
    ...actual,
    cachedJsonArtifact: async <Output>(input: {
      schema: { parse: (value: unknown) => Output };
      generate: () => Promise<Output>;
    }) => ({
      value: input.schema.parse(await input.generate()),
      cacheHit: false,
    }),
  };
});
