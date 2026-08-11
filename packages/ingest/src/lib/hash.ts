import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

export function sha256(value: string | Buffer) {
  return createHash("sha256").update(value).digest("hex");
}

export function sha256Json(value: unknown) {
  return sha256(JSON.stringify(value));
}

const moduleFingerprints = new Map<string, Promise<string>>();

export function moduleSourceFingerprint(moduleUrl: string | URL) {
  const key = moduleUrl.toString();
  let fingerprint = moduleFingerprints.get(key);
  if (!fingerprint) {
    const source =
      typeof moduleUrl === "string" && moduleUrl.startsWith("file:")
        ? new URL(moduleUrl)
        : moduleUrl;
    fingerprint = readFile(source, "utf8").then(sha256);
    moduleFingerprints.set(key, fingerprint);
  }
  return fingerprint;
}

function moduleSourceReadTarget(moduleUrl: string | URL) {
  return typeof moduleUrl === "string" && moduleUrl.startsWith("file:")
    ? new URL(moduleUrl)
    : moduleUrl;
}

/**
 * Fingerprints an explicit, ordered source-dependency manifest.
 *
 * Both each dependency's identity and its current contents participate in the
 * digest. Entries are intentionally neither sorted nor deduplicated: adding,
 * moving, or reordering a semantic-stage leaf must invalidate its cache key.
 * Unlike `moduleSourceFingerprint`, this reads every leaf on every call so a
 * long-lived process cannot retain a composite fingerprint after a source
 * file changes.
 */
export async function compositeModuleSourceFingerprint(
  dependencies: readonly (string | URL)[],
) {
  if (dependencies.length === 0) {
    throw new Error("SOURCE_FINGERPRINT_MANIFEST_EMPTY");
  }

  const manifest = await Promise.all(
    dependencies.map(async (dependency, index) => ({
      index,
      source: dependency.toString(),
      sha256: sha256(
        await readFile(moduleSourceReadTarget(dependency), "utf8"),
      ),
    })),
  );

  return sha256Json({
    format: "ordered-module-source-manifest-v1",
    dependencies: manifest,
  });
}
