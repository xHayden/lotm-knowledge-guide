import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { compositeModuleSourceFingerprint } from "./hash";

const temporaryDirectories: string[] = [];

async function temporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "lotm-source-fingerprint-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("composite module source fingerprints", () => {
  it("is stable for repeated reads of the same ordered manifest", async () => {
    const directory = await temporaryDirectory();
    const first = join(directory, "first.ts");
    const second = join(directory, "second.ts");
    await writeFile(first, "export const first = 1;\n");
    await writeFile(second, "export const second = 2;\n");

    const dependencies = [pathToFileURL(first), second] as const;

    expect(await compositeModuleSourceFingerprint(dependencies)).toBe(
      await compositeModuleSourceFingerprint(dependencies),
    );
  });

  it("changes when a leaf's contents change", async () => {
    const directory = await temporaryDirectory();
    const source = join(directory, "stage.ts");
    await writeFile(source, "export const version = 1;\n");
    const before = await compositeModuleSourceFingerprint([source]);

    await writeFile(source, "export const version = 2;\n");

    expect(await compositeModuleSourceFingerprint([source])).not.toBe(before);
  });

  it("preserves dependency order and source identity", async () => {
    const directory = await temporaryDirectory();
    const first = join(directory, "first.ts");
    const second = join(directory, "second.ts");
    await writeFile(first, "export const shared = true;\n");
    await writeFile(second, "export const shared = true;\n");

    const ordered = await compositeModuleSourceFingerprint([first, second]);
    const reordered = await compositeModuleSourceFingerprint([second, first]);
    const firstOnly = await compositeModuleSourceFingerprint([first]);
    const sameBytesDifferentIdentity = await compositeModuleSourceFingerprint([
      second,
    ]);

    expect(reordered).not.toBe(ordered);
    expect(sameBytesDifferentIdentity).not.toBe(firstOnly);
  });

  it("fails closed for empty manifests and missing leaves", async () => {
    const directory = await temporaryDirectory();
    const missing = join(directory, "missing.ts");

    await expect(compositeModuleSourceFingerprint([])).rejects.toThrow(
      "SOURCE_FINGERPRINT_MANIFEST_EMPTY",
    );
    await expect(compositeModuleSourceFingerprint([missing])).rejects.toThrow();
  });
});
