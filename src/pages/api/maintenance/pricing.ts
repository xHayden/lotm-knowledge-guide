import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";
import type { APIRoute } from "astro";
import { defaultAIGatewayBaseUrl } from "@lotm/llm";
import type { ModelPrice, PricingMap } from "@/lib/maintenance/telemetry";

/**
 * USD prices per million tokens, keyed by the model tag that appears in
 * `model_usage` log lines. Gateway models come from the gateway's live
 * catalog so estimates track what the account is actually billed;
 * `config/model-pricing.json` covers local models and offline fallback.
 * Estimates only — this never influences any pipeline decision.
 */

const pricingConfigPath = resolve(process.cwd(), "config/model-pricing.json");
const envFilePath = resolve(process.cwd(), ".env.local");
const gatewayCacheTtlMs = 60 * 60 * 1_000;

/**
 * A long-lived dev server can predate recently added `.env.local` entries in
 * `import.meta.env`, so the current file on disk is the authority — the same
 * file the compiler itself loads.
 */
async function gatewayApiKey(): Promise<string | null> {
  try {
    const raw = await readFile(envFilePath, "utf8");
    const match = raw.match(/^AI_GATEWAY_API_KEY=("?)(.+)\1$/m);
    const fromFile = match?.[2]?.trim();
    if (fromFile) return fromFile;
  } catch {
    // Fall through to the process environment.
  }
  return (
    (import.meta.env.AI_GATEWAY_API_KEY as string | undefined)?.trim() ||
    process.env.AI_GATEWAY_API_KEY?.trim() ||
    null
  );
}

let gatewayCache: { atMs: number; prices: PricingMap } | null = null;

async function configPrices(): Promise<PricingMap> {
  try {
    const raw = JSON.parse(await readFile(pricingConfigPath, "utf8")) as {
      models?: Record<string, { input?: unknown; output?: unknown }>;
    };
    const prices: PricingMap = {};
    for (const [model, price] of Object.entries(raw.models ?? {})) {
      if (
        typeof price?.input === "number" &&
        typeof price?.output === "number" &&
        price.input >= 0 &&
        price.output >= 0
      ) {
        prices[model] = {
          input: price.input,
          output: price.output,
          source: "config",
        };
      }
    }
    return prices;
  } catch {
    return {};
  }
}

function perMillion(value: unknown): number | null {
  const perToken =
    typeof value === "string" ? Number.parseFloat(value) : value;
  return typeof perToken === "number" &&
    Number.isFinite(perToken) &&
    perToken >= 0
    ? perToken * 1_000_000
    : null;
}

async function gatewayPrices(apiKey: string): Promise<PricingMap> {
  if (gatewayCache && Date.now() - gatewayCache.atMs < gatewayCacheTtlMs) {
    return gatewayCache.prices;
  }
  const response = await fetch(`${defaultAIGatewayBaseUrl}/models`, {
    headers: { authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("GATEWAY_MODELS_REQUEST_FAILED");
  const payload = (await response.json()) as {
    data?: Array<{
      id?: unknown;
      pricing?: { input?: unknown; output?: unknown };
    }>;
  };
  const prices: PricingMap = {};
  for (const model of payload.data ?? []) {
    if (typeof model.id !== "string") continue;
    const input = perMillion(model.pricing?.input);
    const output = perMillion(model.pricing?.output);
    if (input === null || output === null) continue;
    prices[model.id] = {
      input,
      output,
      source: "vercel-ai-gateway",
    } satisfies ModelPrice;
  }
  gatewayCache = { atMs: Date.now(), prices };
  return prices;
}

export const GET: APIRoute = async () => {
  const prices = await configPrices();
  let gatewayAvailable = false;
  const apiKey = await gatewayApiKey();
  if (apiKey) {
    try {
      Object.assign(prices, await gatewayPrices(apiKey));
      gatewayAvailable = true;
    } catch {
      // Fall back to the config file; estimates degrade, nothing breaks.
    }
  }
  return new Response(
    JSON.stringify({
      generatedAtMs: Date.now(),
      source: gatewayAvailable ? "gateway+config" : "config",
      prices,
    }),
    { headers: { "Content-Type": "application/json" } },
  );
};
