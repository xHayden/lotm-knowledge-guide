import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { structuredAgentChat, type OllamaRuntimeConfig } from "./index";

afterEach(() => vi.unstubAllGlobals());

describe.each(["ollama", "vercel-ai-gateway"] as const)("%s private transport causes", (provider) => {
  const config: OllamaRuntimeConfig = {
    LLM_CHAT_PROVIDER: provider, OLLAMA_BASE_URL: "http://fixture.invalid",
    OLLAMA_EXTRACTION_MODEL: "fixture", OLLAMA_VISION_MODEL: "fixture",
    OLLAMA_EMBEDDING_MODEL: "fixture", OLLAMA_EMBEDDING_DIMENSIONS: 8,
    AI_GATEWAY_API_KEY: "private-fixture-key", AI_GATEWAY_MODEL: "fixture/model",
  };
  const ask = () => structuredAgentChat(config, z.object({ done: z.boolean() }),
    [{ role: "user", content: "Private fixture source" }], [], async () => null);

  it.each(["network", "timeout", "invalid_json"] as const)("retains %s cause without expanding the diagnostic code", async (mode) => {
    const cause = mode === "timeout" ? new DOMException("private timeout detail", "TimeoutError") : new Error("private transport detail");
    const fetchMock = mode === "invalid_json"
      ? vi.fn().mockResolvedValue({ ok: true, json: async () => { throw cause; } })
      : vi.fn().mockRejectedValue(cause);
    vi.stubGlobal("fetch", fetchMock);
    const error = await ask().catch((error: unknown) => error) as Error;
    expect(error).toBeInstanceOf(Error);
    expect(error.cause).toBe(cause);
    expect(error.message).toMatch(mode === "timeout" ? /_TIMEOUT$/ : mode === "network" ? /_NETWORK_FAILURE$/ : /_RESPONSE_INVALID$/);
    expect(error.message).not.toContain("private");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retains HTTP status but not response bodies or request credentials", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("private response body", { status: 503, statusText: "Unavailable" })));
    const error = await ask().catch((error: unknown) => error) as Error;
    expect(error.message).toMatch(/_REQUEST_FAILED$/);
    expect(error.cause).toEqual({ status: 503, statusText: "Unavailable" });
    expect(JSON.stringify(error.cause)).not.toContain("private");
  });
});
