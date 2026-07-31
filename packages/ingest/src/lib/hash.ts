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
