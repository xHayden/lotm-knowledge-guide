/**
 * The decoder arms of `parseStructuredContent` (index.ts). Each flag changes
 * what an answer text decodes to. Each is on by default, and only "0" turns it
 * off, exactly as the decoder reads it.
 *
 * Stage caches store decoded answers, not answer text, so ingestion's
 * `cachedJsonArtifact` appends a non-default arm to the
 * `structuredOutputProtocolVersion` of their keys. The default arm appends
 * nothing: existing keys and cache entries are unchanged. The model-call memo
 * stores response bytes and decodes them again on every use, so it needs no
 * arm.
 *
 * index.ts does not import this list because identity review's cache key
 * fingerprints that file: editing it makes that cache cold.
 * structured-decoder.test.ts pins the list to the STRUCTURED_REJECT_* flags
 * index.ts reads.
 */
export const structuredDecoderFlags = [
  "STRUCTURED_REJECT_REPEATED_FRAGMENTS",
  "STRUCTURED_REJECT_MULTIPLE_VALUES",
] as const;

/** Null in the default arm; otherwise the flags set to "0", in list order. */
export function structuredDecoderArm(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  const off = structuredDecoderFlags.filter((name) => env[name] === "0");
  return off.length === 0 ? null : off.map((name) => `${name}=0`).join(",");
}
