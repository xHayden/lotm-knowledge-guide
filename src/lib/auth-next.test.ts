import { describe, expect, it } from "vitest";
import { decodeAuthNext, encodeAuthNext } from "./auth-next";

const secret = "test-secret";

describe("auth-next round trip", () => {
  it("carries a same-site path across the round trip", () => {
    const encoded = encodeAuthNext("/chat", secret);
    expect(encoded).toBeTruthy();
    expect(decodeAuthNext(encoded!, secret)).toBe("/chat");
  });

  it("carries query strings intact", () => {
    const encoded = encodeAuthNext("/e/klein?chapter=3", secret);
    expect(decodeAuthNext(encoded!, secret)).toBe("/e/klein?chapter=3");
  });

  it("refuses everything that is not a same-site path", () => {
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      "chat",
      "",
      "/sign-in",
      "/sign-in?next=/chat",
      "/auth/callback",
      `/${"a".repeat(600)}`,
    ]) {
      expect(encodeAuthNext(bad, secret)).toBeNull();
    }
  });

  it("fails closed on tampering", () => {
    const encoded = encodeAuthNext("/chat", secret)!;
    const [v, payload] = encoded.split(".");
    const forgedPayload = Buffer.from("/corrections", "utf8").toString("base64url");
    expect(decodeAuthNext(`${v}.${forgedPayload}.${encoded.split(".")[2]}`, secret)).toBeNull();
    expect(decodeAuthNext(`${v}.${payload}.forged`, secret)).toBeNull();
    expect(decodeAuthNext(encoded, "other-secret")).toBeNull();
    expect(decodeAuthNext(`${encoded}.extra`, secret)).toBeNull();
    expect(decodeAuthNext(undefined, secret)).toBeNull();
  });
});
