import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { privateIdentityArchivePath } from "./identity-reconsideration-archive";

const privateRoot = fileURLToPath(new URL("../../../../.data/", import.meta.url));
const created: string[] = [];
afterEach(async () => {
  for (const path of created.splice(0)) await rm(path, { recursive: true, force: true });
});

describe("private identity archive output", () => {
  it("rejects an existing destination symlink that leaves .data", async () => {
    const root = await mkdtemp(resolve(privateRoot, "identity-archive-path-"));
    created.push(root);
    await symlink("/private/tmp", resolve(root, "escape"));
    await expect(privateIdentityArchivePath(resolve(root, "escape")))
      .rejects.toThrow("IDENTITY_ARCHIVE_PATH_ESCAPE");
    await expect(privateIdentityArchivePath(resolve(root, "escape", "fixture")))
      .rejects.toThrow("IDENTITY_ARCHIVE_PATH_ESCAPE");
  });
});
