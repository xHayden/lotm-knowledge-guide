import { afterEach, describe, expect, it, vi } from "vitest";
import { installGatewayOnlyFetch } from "./identity-reconsideration-gateway-replay";

const endpoint = "https://ai-gateway.vercel.sh/v1/chat/completions";
const body = () => ({
  model: "openai/gpt-6-luna",
  reasoning: { effort: "none" },
  providerOptions: { gateway: { disallowPromptTraining: true } },
  temperature: 0,
  stream: false,
});
let guard: ReturnType<typeof installGatewayOnlyFetch> | undefined;

afterEach(() => {
  guard?.restore();
  guard = undefined;
  vi.unstubAllGlobals();
});

describe("bounded Gateway replay transport", () => {
  it("prepares a pinned request without sending it", async () => {
    const network = vi.fn();
    vi.stubGlobal("fetch", network);
    guard = installGatewayOnlyFetch(true, 1);
    const requestBody = JSON.stringify(body());
    await expect(fetch(endpoint, { method: "POST", body: requestBody }))
      .rejects.toThrow("GATEWAY_REPLAY_PREPARED_NO_SEND");
    expect(guard.summary()).toEqual({ attempts: 0, firstBody: requestBody, receipts: [] });
    expect(network).not.toHaveBeenCalled();
  });

  it.each([
    ["loopback", "http://127.0.0.1:11434/api/chat", body()],
    ["other endpoint", "https://ai-gateway.vercel.sh/v1/models", body()],
    ["other model", endpoint, { ...body(), model: "another/model" }],
    ["reasoning", endpoint, { ...body(), reasoning: { effort: "high" } }],
    ["training permission", endpoint, { ...body(), providerOptions: { gateway: { disallowPromptTraining: false } } }],
    ["streaming", endpoint, { ...body(), stream: true }],
  ])("rejects %s before any network call", async (_name, url, requestBody) => {
    const network = vi.fn();
    vi.stubGlobal("fetch", network);
    guard = installGatewayOnlyFetch(false, 1);
    await expect(fetch(url as string, { method: "POST", body: JSON.stringify(requestBody) }))
      .rejects.toThrow("FORBIDDEN");
    expect(guard.summary().attempts).toBe(0);
    expect(network).not.toHaveBeenCalled();
  });

  it("caps dispatch and retains usage from the allowed response", async () => {
    const usage = { prompt_tokens: 7, completion_tokens: 3 };
    const network = vi.fn(async () => new Response(JSON.stringify({ usage, id: "fake-receipt" })));
    vi.stubGlobal("fetch", network);
    guard = installGatewayOnlyFetch(false, 1);
    const init = { method: "POST", body: JSON.stringify(body()) };
    await fetch(endpoint, init);
    await expect(fetch(endpoint, init)).rejects.toThrow("GATEWAY_REPLAY_HTTP_CAP_REACHED");
    expect(network).toHaveBeenCalledTimes(1);
    expect(guard.summary()).toMatchObject({ attempts: 1, receipts: [{ status: 200, usage }] });
    guard.restore();
    expect(globalThis.fetch).toBe(network);
  });
});
