import { afterEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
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

it("keeps Ollama's dispatcher request-local and leaves Gateway's fetch init unchanged", async () => {
  const fetchMock = vi.fn(async (url: string, _init: RequestInit) => new Response(JSON.stringify(
    url.includes("ai-gateway")
      ? { choices: [{ message: { role: "assistant", content: '{"done":true}' }, finish_reason: "stop" }] }
      : { message: { role: "assistant", content: '{"done":true}' }, done_reason: "stop" },
  )));
  vi.stubGlobal("fetch", fetchMock);
  const base: OllamaRuntimeConfig = {
    OLLAMA_BASE_URL: "http://fixture.invalid", OLLAMA_EXTRACTION_MODEL: "fixture",
    OLLAMA_VISION_MODEL: "fixture", OLLAMA_EMBEDDING_MODEL: "fixture",
    OLLAMA_EMBEDDING_DIMENSIONS: 8, AI_GATEWAY_API_KEY: "fixture-key", AI_GATEWAY_MODEL: "fixture/model",
  };
  const invoke = (provider: "ollama" | "vercel-ai-gateway") => structuredAgentChat(
    { ...base, LLM_CHAT_PROVIDER: provider }, z.object({ done: z.boolean() }),
    [{ role: "user", content: "Fixture source" }], [], async () => null,
  );
  expect(await invoke("ollama")).toEqual({ done: true });
  expect(await invoke("vercel-ai-gateway")).toEqual({ done: true });
  const localInit = fetchMock.mock.calls[0]![1] as RequestInit & { dispatcher?: { dispatch?: unknown } };
  const gatewayInit = fetchMock.mock.calls[1]![1] as RequestInit & { dispatcher?: unknown };
  expect(typeof localInit.dispatcher?.dispatch).toBe("function");
  expect(gatewayInit.dispatcher).toBeUndefined();
  expect(JSON.parse(localInit.body as string)).toMatchObject({ stream: false,
    options: { temperature: 0, seed: 42, num_predict: 12_288 } });
});

it("does not initialize or replace Node's process-global dispatcher when imported", () => {
  const loader = fileURLToPath(new URL("../../ingest/node_modules/tsx/dist/loader.mjs", import.meta.url));
  const source = pathToFileURL(fileURLToPath(new URL("./index.ts", import.meta.url))).href;
  const script = `const key=Symbol.for("undici.globalDispatcher.1"); if (globalThis[key]) throw Error("PRESET"); await import(${JSON.stringify(source)}); if (globalThis[key]) throw Error("GLOBAL_DISPATCHER_CHANGED");`;
  expect(() => execFileSync(process.execPath,
    ["--import", loader, "--input-type=module", "-e", script], { encoding: "utf8" })).not.toThrow();
});

it("survives a short competing headers deadline but honors the caller's abort deadline", async () => {
  const server = createServer(async (_request, response) => {
    await delay(1_500);
    response.writeHead(200, { "content-type": "application/json", connection: "close" });
    response.end(JSON.stringify({ message: { role: "assistant", content: '{"done":true}' }, done_reason: "stop" }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error("fixture address missing");
    const url = `http://127.0.0.1:${address.port}`;
    // @ts-expect-error The exact-pinned Undici private subpath has no declaration.
    const { default: Agent } = await import("undici/lib/dispatcher/agent.js");
    const shortHeaders = new Agent({ headersTimeout: 20, bodyTimeout: 0 });
    const nativeFetch = globalThis.fetch;
    // Emulate the observed hidden headers deadline for fetches lacking a
    // request-local dispatcher; the production path must override it.
    vi.stubGlobal("fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const scoped = (init as RequestInit & { dispatcher?: unknown } | undefined)?.dispatcher;
      return nativeFetch(input, scoped ? init : ({ ...init, dispatcher: shortHeaders } as RequestInit));
    });
    try {
      const baseline = await fetch(url, { signal: AbortSignal.timeout(2_500) })
        .catch((error: unknown) => error) as Error;
      expect((baseline.cause as { code?: string })?.code).toBe("UND_ERR_HEADERS_TIMEOUT");
      const config: OllamaRuntimeConfig = {
        OLLAMA_BASE_URL: url, OLLAMA_EXTRACTION_MODEL: "fixture", OLLAMA_VISION_MODEL: "fixture",
        OLLAMA_EMBEDDING_MODEL: "fixture", OLLAMA_EMBEDDING_DIMENSIONS: 8,
      };
      const ask = (timeoutMs: number) => structuredAgentChat(config, z.object({ done: z.boolean() }),
        [{ role: "user", content: "Fixture source" }], [], async () => null, { timeoutMs });
      expect(await ask(2_500)).toEqual({ done: true });
      const timeout = await ask(50).catch((error: unknown) => error) as Error;
      expect(timeout.message).toBe("OLLAMA_AGENT_TIMEOUT");
      expect((timeout.cause as Error).name).toMatch(/AbortError|TimeoutError/);
    } finally {
      vi.unstubAllGlobals();
      await shortHeaders.close();
    }
  } finally {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  }
});

it("classifies the recorded nested Undici headers failure as a local timeout", async () => {
  const headers = Object.assign(new Error("Headers Timeout Error"),
    { name: "HeadersTimeoutError", code: "UND_ERR_HEADERS_TIMEOUT" });
  const fetchFailure = new TypeError("fetch failed", { cause: headers });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(fetchFailure));
  const config: OllamaRuntimeConfig = {
    OLLAMA_BASE_URL: "http://fixture.invalid", OLLAMA_EXTRACTION_MODEL: "fixture",
    OLLAMA_VISION_MODEL: "fixture", OLLAMA_EMBEDDING_MODEL: "fixture",
    OLLAMA_EMBEDDING_DIMENSIONS: 8,
  };
  const error = await structuredAgentChat(config, z.object({ done: z.boolean() }),
    [{ role: "user", content: "Fixture source" }], [], async () => null)
    .catch((cause: unknown) => cause) as Error;
  expect(error.message).toBe("OLLAMA_AGENT_TIMEOUT");
  expect(error.cause).toBe(fetchFailure);
  expect((error.cause as Error).cause).toBe(headers);
  const gatewayError = await structuredAgentChat({ ...config,
    LLM_CHAT_PROVIDER: "vercel-ai-gateway", AI_GATEWAY_API_KEY: "fixture-key", AI_GATEWAY_MODEL: "fixture/model",
  }, z.object({ done: z.boolean() }),
  [{ role: "user", content: "Fixture source" }], [], async () => null)
    .catch((cause: unknown) => cause) as Error;
  expect(gatewayError.message).toBe("AI_GATEWAY_AGENT_NETWORK_FAILURE");
  expect(gatewayError.cause).toBe(fetchFailure);
});
