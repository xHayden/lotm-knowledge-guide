import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { digestInputHash, digestWritingContract } from "./entity-digest-core";

afterEach(() => vi.unstubAllEnvs());

describe("evidence-proportional digest contract", () => {
  const input: Parameters<typeof digestInputHash>[0] = {
    name: "Mirror", kind: "item", asOfChapter: 1, summary: "",
    summaryHistory: [], chapterUpdates: [], facts: [], details: [],
    relationships: [], mentions: [], aliases: [],
  };
  it("permits a short grounded entry without changing the legacy minimum", () => {
    const short = { status: "The mirror is cracked.", portrait: "The mirror has two cracks and a plain wooden base." };
    expect(digestWritingContract(true).schema.safeParse(short).success).toBe(true);
    expect(digestWritingContract(false).schema.safeParse(short).success).toBe(false);
    expect(digestWritingContract(true).schema.safeParse({ status: "", portrait: "" }).success).toBe(false);
    expect(digestWritingContract(true).systemPrompt).toContain("a rich subject still needs a useful synthesis");
  });
  it("includes the changed contract in freshness but preserves the original hash under 0", () => {
    const original = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    expect(digestInputHash(input, false)).toBe(original);
    expect(digestInputHash(input, true)).not.toBe(original);
    expect(digestInputHash({ ...input, name: "Other mirror" }, true)).not.toBe(digestInputHash(input, true));
    vi.stubEnv("READER_DIGEST_EVIDENCE_LENGTH", "0");
    expect(digestInputHash(input)).toBe(original);
    vi.stubEnv("READER_DIGEST_EVIDENCE_LENGTH", "1");
    expect(digestInputHash(input)).toBe(digestInputHash(input, true));
  });
});
