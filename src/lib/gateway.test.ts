import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Exercise the actual Node/backfill environment branch, not Vite's static
// import.meta.env snapshot. This imports configuration only: no DB/model work.
function readConfig(env: Record<string, string | undefined>) {
  const module = new URL("./gateway.ts", import.meta.url).href;
  const loader = fileURLToPath(new URL("../../packages/ingest/node_modules/tsx/dist/loader.mjs", import.meta.url));
  return JSON.parse(execFileSync(process.execPath, ["--import", loader, "--input-type=module", "-e", `
    const {gatewayIsConfigured, gatewayModelConfig, readerWriterConfig} = await import(${JSON.stringify(module)});
    console.log(JSON.stringify({writer: readerWriterConfig(), askEnabled: gatewayIsConfigured(), askProvider: gatewayModelConfig().LLM_CHAT_PROVIDER}));
  `], {encoding: "utf8", env: {...process.env, ...env}}));
}
describe("app model ownership", () => {
  it("runs the writer locally without enabling the remote ask agent", () => {
    const result = readConfig({AI_GATEWAY_API_KEY: undefined, READER_LOCAL_WRITER: undefined, OLLAMA_EXTRACTION_MODEL: "gemma4:31b-mlx"});
    expect(result.writer).toMatchObject({LLM_CHAT_PROVIDER: "ollama", OLLAMA_EXTRACTION_MODEL: "gemma4:31b-mlx"});
    expect(result.askEnabled).toBe(false);
    expect(result.askProvider).toBe("vercel-ai-gateway");
  });
  it("keeps the ask model remote when local prose is enabled", () => {
    const result = readConfig({AI_GATEWAY_API_KEY: "test-key", READER_LOCAL_WRITER: "1"});
    expect(result.writer.LLM_CHAT_PROVIDER).toBe("ollama");
    expect(result.askEnabled).toBe(true);
    expect(result.askProvider).toBe("vercel-ai-gateway");
  });
  it("honors the app's explicit rollback without a key", () => {
    expect(readConfig({READER_LOCAL_WRITER: "0", AI_GATEWAY_API_KEY: undefined}).writer).toBeNull();
  });
});
