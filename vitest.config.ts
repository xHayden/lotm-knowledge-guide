import { configDefaults, defineConfig } from "vitest/config";

// The private, git-ignored .data/ tree (replay fixtures, run archives) holds
// its own throwaway tests against copyrighted source; a root `vitest run`
// must not collect them.
export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, ".data/**", "source/**"],
  },
});
