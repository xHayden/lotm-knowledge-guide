import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installNoSendPrefixFetch, loadNoSendPrefixArchive, NoSendPrefixGap } from
  "./identity-reconsideration-supported-prefix-no-send";

const gateway = "https://ai-gateway.vercel.sh/v1/chat/completions";
const archive = fileURLToPath(new URL("../../../../.data/identity-reconsideration-20260930/gateway-replay/meaning-contract-v1/runs/46a863c4-6099-49f1-b50f-5aaa830d5d5e/ch19-r32-1-2.json", import.meta.url));

afterEach(() => vi.unstubAllGlobals());

describe("supported-prefix hard no-send transport", () => {
  const exchanges = ["one", "two", "three", "four"].map((body) => ({
    body, raw: Buffer.from('{"choices":[]}'), status: 200, statusText: "OK",
  }));

  it("serves only four byte-equal archived responses and captures, but never sends, the fifth", async () => {
    const native = vi.fn(() => { throw new Error("NATIVE_NETWORK_REACHED"); });
    vi.stubGlobal("fetch", native);
    const guard = installNoSendPrefixFetch(exchanges);
    try {
      await expect(fetch("https://example.invalid/")).rejects.toThrow("SUPPORTED_PREFIX_FETCH_FORBIDDEN");
      expect(guard.summary()).toEqual({ count: 0, served: 0, fifthBody: null, gap: null });
      for (const exchange of exchanges) {
        const response = await fetch(gateway, { method: "POST", body: exchange.body });
        expect(await response.text()).toBe('{"choices":[]}');
      }
      await expect(fetch(gateway, { method: "POST", body: "captured-fifth" }))
        .rejects.toThrow("SUPPORTED_PREFIX_FIFTH_CAPTURED_NO_SEND");
      expect(guard.summary()).toEqual({ count: 5, served: 4, fifthBody: "captured-fifth", gap: null });
      await expect(fetch(gateway, { method: "POST", body: "sixth" }))
        .rejects.toThrow("SUPPORTED_PREFIX_EXTRA_FETCH_FORBIDDEN");
      expect(native).not.toHaveBeenCalled();
    } finally { guard.restore(); }
  });

  it("rejects a tampered first byte with an exact coordinate and no archived or native response", async () => {
    const native = vi.fn(() => { throw new Error("NATIVE_NETWORK_REACHED"); });
    vi.stubGlobal("fetch", native);
    const guard = installNoSendPrefixFetch(exchanges);
    try {
      await expect(fetch(gateway, { method: "POST", body: "Xne" }))
        .rejects.toMatchObject({ coordinate: "request:1:byte:0" } satisfies Partial<NoSendPrefixGap>);
      expect(guard.summary()).toEqual({ count: 1, served: 0, fifthBody: null,
        gap: expect.objectContaining({ coordinate: "request:1:byte:0" }) });
      expect(native).not.toHaveBeenCalled();
    } finally { guard.restore(); }
  });
});

if (existsSync(archive)) {
  it("loads four complete hash-verified raw responses from the pinned replay archive", async () => {
    const native = vi.fn(() => { throw new Error("NATIVE_NETWORK_REACHED"); });
    vi.stubGlobal("fetch", native);
    const loaded = await loadNoSendPrefixArchive();
    expect(loaded.exchanges).toHaveLength(4);
    expect(loaded.recorded.historianGaps).toHaveLength(3);
    expect(loaded.lineage.requestSequences).toEqual([227, 232, 245, 250]);
    expect(native).not.toHaveBeenCalled();
  });
} else {
  it.skip("private prefix archive unavailable: explicit coverage gap", () => {});
}
