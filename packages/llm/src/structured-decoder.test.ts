import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { parseStructuredContent } from "./index";
import { structuredDecoderArm, structuredDecoderFlags } from "./structured-decoder";

const itemSchema = z.object({ id: z.string(), n: z.number(), tags: z.array(z.string()) });
const arrayOnly = z.object({ items: z.array(itemSchema) });

// One invented answer per flag whose decoding that flag changes (the same
// shapes parse-structured.property.test.ts pins in detail).
const triggers: Record<(typeof structuredDecoderFlags)[number], string> = {
  // A repeated envelope: refused with the flag on, concatenated with it off.
  STRUCTURED_REJECT_REPEATED_FRAGMENTS: (() => {
    const once = JSON.stringify({ items: [{ id: "x", n: 1, tags: [] }] });
    return `${once}\n${once}`;
  })(),
  // Two copies apart, holding the "/[" jsonrepair trigger: refused with the
  // flag on, merged into one corrupted object with it off.
  STRUCTURED_REJECT_MULTIPLE_VALUES: (() => {
    const once = JSON.stringify({
      items: [{ id: "", n: 0, tags: ["/"] }, { id: "", n: 0, tags: ["/["] }],
    });
    return `${once} ${once}`;
  })(),
};

function decodeOutcome(content: string) {
  try {
    return { value: parseStructuredContent(arrayOnly, content) };
  } catch (error) {
    return { error: (error as Error).message.split(":")[0] };
  }
}

function withEnv<T>(values: Record<string, string | undefined>, run: () => T): T {
  vi.unstubAllEnvs();
  for (const name of structuredDecoderFlags) vi.stubEnv(name, undefined);
  for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);
  try {
    return run();
  } finally {
    vi.unstubAllEnvs();
  }
}

afterEach(() => vi.unstubAllEnvs());

describe("structured decoder arms", () => {
  it("lists exactly the STRUCTURED_REJECT_* flags the decoder reads", () => {
    const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    const read = new Set([...source.matchAll(/process\.env\.(STRUCTURED_REJECT_[A-Z_]+)/g)].map((match) => match[1]));
    expect([...read].sort()).toEqual([...structuredDecoderFlags].sort());
  });

  it("reports a flag exactly when the decoder decodes differently", () => {
    for (const flag of structuredDecoderFlags) {
      const content = triggers[flag];
      const unset = withEnv({}, () => decodeOutcome(content));
      const on = withEnv({ [flag]: "1" }, () => decodeOutcome(content));
      const off = withEnv({ [flag]: "0" }, () => decodeOutcome(content));
      expect(on).toEqual(unset);
      expect(off).not.toEqual(unset);
      expect(structuredDecoderArm({})).toBeNull();
      expect(structuredDecoderArm({ [flag]: "1" })).toBeNull();
      expect(structuredDecoderArm({ [flag]: "0" })).toBe(`${flag}=0`);
    }
  });

  it("names every flag at 0 in a fixed order, whatever the environment order", () => {
    const both = "STRUCTURED_REJECT_REPEATED_FRAGMENTS=0,STRUCTURED_REJECT_MULTIPLE_VALUES=0";
    expect(structuredDecoderArm({
      STRUCTURED_REJECT_MULTIPLE_VALUES: "0", STRUCTURED_REJECT_REPEATED_FRAGMENTS: "0",
    })).toBe(both);
    expect(structuredDecoderArm({
      STRUCTURED_REJECT_REPEATED_FRAGMENTS: "0", STRUCTURED_REJECT_MULTIPLE_VALUES: "0",
    })).toBe(both);
  });
});
