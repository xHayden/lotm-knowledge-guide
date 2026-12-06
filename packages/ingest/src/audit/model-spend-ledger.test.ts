import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { auditScope, auditedFetch } from "@lotm/llm/audit";

const script = fileURLToPath(new URL("../../../../scripts/model-spend-ledger.mjs", import.meta.url));
const temporary: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const directory of temporary.splice(0)) await rm(directory, { recursive: true, force: true });
});

describe("model spend ledger", { timeout: 60_000 }, () => {
  it("counts a model-call memo's served response as no spend and no tokens", async () => {
    const root = await mkdtemp(join(tmpdir(), "lotm-spend-ledger-")); temporary.push(root);
    const directory = join(root, "trail"), out = join(root, "ledger");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      model: "fixture", message: { role: "assistant", content: "{}" }, prompt_eval_count: 10, eval_count: 2,
    }))));
    const body = JSON.stringify({ model: "fixture", messages: [{ role: "user", content: "invented source" }] });
    await auditScope({ directory, enabled: true, sessionId: randomUUID(), context: { chapter: 3 } }, async () => {
      await (await auditedFetch("http://127.0.0.1:11434/api/chat", { method: "POST", body }, { memo: { served: false } })).text();
      await (await auditedFetch("http://127.0.0.1:11434/api/chat", { method: "POST", body }, { memo: { served: true } })).text();
    });
    await promisify(execFile)(process.execPath, [script, "--audit-root", directory, "--out", out]);
    const ledger = JSON.parse(await readFile(join(out, "ledger.json"), "utf8"));
    expect(ledger.totals.memoServedResponses).toBe(1);
    expect(ledger.totals.byModel["fixture@127.0.0.1:11434"]).toMatchObject({
      responses: 1, promptTokens: 10, completionTokens: 2,
    });
  });
});
