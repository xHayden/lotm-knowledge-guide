import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installRowFeedbackPrefixFetch, loadPinnedRowFeedbackPrefixes,
  RowFeedbackReplayGap } from "./identity-reconsideration-row-feedback-gateway-replay";

const gateway = "https://ai-gateway.vercel.sh/v1/chat/completions";
const archive = fileURLToPath(new URL("../../../../.data/identity-reconsideration-20261001/chapter-evidence-gateway-replay/be73cedd-97c6-425e-ae8d-eaf9b1971447/runs/d349ed18-5d1c-43c8-895c-0520c3638bbb/ch19-r32-1-0.json", import.meta.url));
type Prefix = NonNullable<Parameters<typeof installRowFeedbackPrefixFetch>[0]>;
const prefix = { spec: { caseId: "public" }, exchanges: [{ body: "archived-one",
  bodyHash: "not-used-on-match", raw: Buffer.from("archived raw"),
  status: 200, statusText: "OK" }] } as unknown as Prefix;

afterEach(() => vi.unstubAllGlobals());

describe("row-feedback prefix transport boundary", () => {
  it("preparation serves only exact archived bytes, captures the next body and never delegates", async () => {
    const native = vi.fn(() => { throw new Error("NATIVE_NETWORK_REACHED"); });
    vi.stubGlobal("fetch", native);
    const wrapper = installRowFeedbackPrefixFetch(prefix, null, true);
    try {
      await expect(fetch("https://example.invalid")).rejects.toThrow("ROW_FEEDBACK_NON_GATEWAY_FETCH_FORBIDDEN");
      expect(await (await fetch(gateway, { method: "POST", body: "archived-one" })).text())
        .toBe("archived raw");
      await expect(fetch(gateway, { method: "POST", body: "first-real-body" }))
        .rejects.toThrow("ROW_FEEDBACK_FIRST_CONTINUATION_CAPTURED_NO_SEND");
      await expect(fetch(gateway, { method: "POST", body: "second-real-body" }))
        .rejects.toThrow("ROW_FEEDBACK_PREPARE_EXTRA_FETCH_FORBIDDEN");
      expect(wrapper.summary()).toEqual({ injected: 1, actualStarted: 1,
        captured: "first-real-body", gap: null });
      expect(native).not.toHaveBeenCalled();
    } finally { wrapper.restore(); }
  });

  it("reports exact prefix mismatch and never delegates a tampered request", async () => {
    const native = vi.fn(() => { throw new Error("NATIVE_NETWORK_REACHED"); });
    vi.stubGlobal("fetch", native);
    const wrapper = installRowFeedbackPrefixFetch(prefix, null, true);
    try {
      await expect(fetch(gateway, { method: "POST", body: "Xrchived-one" }))
        .rejects.toMatchObject({ coordinate: "prefix:public:request:1:byte:0" });
      expect(wrapper.summary()).toEqual(expect.objectContaining({ injected: 0,
        actualStarted: 0, gap: expect.any(RowFeedbackReplayGap) }));
      await expect(fetch(gateway, { method: "POST", body: "archived-one" }))
        .rejects.toMatchObject({ coordinate: "prefix:public:request:1:byte:0" });
      expect(native).not.toHaveBeenCalled();
    } finally { wrapper.restore(); }
  });

  it("execution delegates only after the exact prefix and reviewed first live body", async () => {
    const delegated = vi.fn(async () => new Response("live", { status: 200 }));
    vi.stubGlobal("fetch", delegated);
    const wrapper = installRowFeedbackPrefixFetch(prefix, "reviewed-first", false);
    try {
      await fetch(gateway, { method: "POST", body: "archived-one" });
      expect(delegated).not.toHaveBeenCalled();
      await expect(fetch(gateway, { method: "POST", body: "wrong-first" }))
        .rejects.toMatchObject({ coordinate: "continuation:first_request:byte:0" });
      expect(delegated).not.toHaveBeenCalled();
    } finally { wrapper.restore(); }
    const second = installRowFeedbackPrefixFetch(prefix, "reviewed-first", false);
    try {
      await fetch(gateway, { method: "POST", body: "archived-one" });
      expect(await (await fetch(gateway, { method: "POST", body: "reviewed-first" })).text())
        .toBe("live");
      expect(delegated).toHaveBeenCalledTimes(1);
      expect(second.summary()).toEqual({ injected: 1, actualStarted: 1,
        captured: "reviewed-first", gap: null });
    } finally { second.restore(); }
  });
});

if (existsSync(archive)) {
  it("loads pinned real and s2 raw prefixes without any fetch", async () => {
    const native = vi.fn(() => { throw new Error("NATIVE_NETWORK_REACHED"); });
    vi.stubGlobal("fetch", native);
    const loaded = await loadPinnedRowFeedbackPrefixes();
    expect(loaded.map((entry) => [entry.spec.caseId, entry.exchanges.length]))
      .toEqual([["ch19-r32", 7], ["s2", 6]]);
    expect(loaded[0]!.oldFeedback.progressKey)
      .toContain("CANDIDATE_BINDING_CONFLICT");
    expect(loaded[1]!.oldFeedback.progressKey)
      .toContain("OLD_ENDPOINT_NOT_REJUDGED");
    expect(loaded.map((entry) => entry.lineage.archivedNextRequestSequence))
      .toEqual([189, 707]);
    expect(native).not.toHaveBeenCalled();
  });
} else {
  it.skip("private continuation archives unavailable: explicit coverage gap", () => {});
}
