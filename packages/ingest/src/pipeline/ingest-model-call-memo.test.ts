import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { embedTexts } from "@lotm/llm";
import { auditScope } from "@lotm/llm/audit";
import {
  fileModelCallMemoStore,
  modelCallLineageNamespace,
  type ModelCallMemoStore,
  type OllamaRuntimeReport,
} from "@lotm/llm/memo";
import { modelCallMemoLineage, runChapterWithModelCallMemo } from "./ingest";

const databaseUrl = "postgresql://reader:secret@127.0.0.1:54322/copy_a";
const config = {
  OLLAMA_BASE_URL: "http://ollama.invalid",
  OLLAMA_EMBEDDING_MODEL: "test-embedding",
  OLLAMA_EMBEDDING_DIMENSIONS: 2,
};
const runtime: OllamaRuntimeReport = {
  version: "0.0.1-test",
  models: [{ name: "test-embedding", digest: "b".repeat(64) }],
  settings: {},
  settingsSource: "process_environment",
  server: "/test/bin/ollama",
};

let directory: string;
let store: ModelCallMemoStore;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "ingest-memo-"));
  store = fileModelCallMemoStore({ root: join(directory, "memo"), blobDirectory: join(directory, "trail") });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

describe("model-call memo lineage", () => {
  it("derives the namespace read-only from the database incarnation and book row", async () => {
    const execute = vi.fn(async () => [{ database: "copy_a", oid: "16384" }]);
    const memo = await modelCallMemoLineage({ execute } as never, databaseUrl, "book-1");
    expect(execute).toHaveBeenCalledOnce();
    expect(memo?.namespace).toBe(modelCallLineageNamespace({
      server: "127.0.0.1:54322", database: "copy_a", databaseOid: "16384", bookId: "book-1",
    }));
    expect(JSON.stringify(memo)).not.toContain("secret");
  });

  it("names inherited namespaces only when asked", async () => {
    const execute = vi.fn(async () => [{ database: "copy_a", oid: "16384" }]);
    expect((await modelCallMemoLineage({ execute } as never, databaseUrl, "book-1"))?.inherit).toEqual([]);
    vi.stubEnv("MODEL_CALL_MEMO_INHERIT", "lineage-parent-one");
    expect((await modelCallMemoLineage({ execute } as never, databaseUrl, "book-1"))?.inherit)
      .toEqual(["lineage-parent-one"]);
  });

  it("does not query when the memo is off, and fails closed without an identity", async () => {
    const execute = vi.fn(async () => [] as Array<{ database: string; oid: string }>);
    vi.stubEnv("MODEL_CALL_MEMO", "0");
    await expect(modelCallMemoLineage({ execute } as never, databaseUrl, "book-1")).resolves.toBeNull();
    expect(execute).not.toHaveBeenCalled();
    vi.stubEnv("MODEL_CALL_MEMO", "shadow");
    await expect(modelCallMemoLineage({ execute } as never, databaseUrl, "book-1"))
      .rejects.toThrow("INGEST_DATABASE_IDENTITY_UNAVAILABLE");
  });
});

describe("per-chapter memo scope", () => {
  const embedReply = () => new Response(JSON.stringify({ embeddings: [[0.5, 0.25]], prompt_eval_count: 2 }),
    { status: 200, headers: { "content-type": "application/json" } });
  const memo = () => ({ namespace: "lineage-wiring-test", store, mode: "serve" as const, probe: async () => runtime });
  const chapter = (number: number, failure?: Error) => auditScope({ context: { chapter: number } }, () =>
    runChapterWithModelCallMemo(memo(), async () => {
      const vectors = await embedTexts(config, ["an invented harbor"]);
      if (failure) throw failure;
      return vectors;
    }));

  it("keeps a chapter's answers after a kill or transport failure, not after any other failure", async () => {
    const live = vi.fn(async () => embedReply());
    vi.stubGlobal("fetch", live);
    await chapter(3);
    await expect(chapter(4, new Error("INGEST_CHAPTER_FAILED:PUBLICATION_INVARIANT"))).rejects.toThrow();
    await expect(chapter(5, new Error("INGEST_CHAPTER_FAILED:OLLAMA_STRUCTURED_TIMEOUT",
      { cause: new Error("OLLAMA_STRUCTURED_TIMEOUT") }))).rejects.toThrow();
    expect(live).toHaveBeenCalledTimes(3);

    const resumed = vi.fn(async () => embedReply());
    vi.stubGlobal("fetch", resumed);
    await chapter(3);
    expect(resumed).not.toHaveBeenCalled();
    await chapter(5);
    expect(resumed).not.toHaveBeenCalled();
    await chapter(4);
    expect(resumed).toHaveBeenCalledOnce();
  });

  it("is a plain call without a lineage", async () => {
    await expect(runChapterWithModelCallMemo(null, async () => "ran")).resolves.toBe("ran");
  });
});

/**
 * Structural: `ingestChapterRange` needs a database, and under Vitest the memo
 * stays off without an explicit store, so no behavioral test reaches this
 * call site. Pin it: every chapter runs inside its audit context under the
 * lineage memo derived once for the range.
 */
describe("ingestChapterRange wiring", () => {
  it("runs each chapter under the lineage memo, inside the chapter's audit context", () => {
    const source = readFileSync(new URL("./ingest.ts", import.meta.url), "utf8");
    const body = source.slice(source.indexOf("export async function ingestChapterRange("));
    const lineage = /const (\w+) = await modelCallMemoLineage\(db, config\.DATABASE_URL, book\.id\);/u.exec(body);
    expect(lineage).not.toBeNull();
    const chapterScope = /await auditScope\(\{ context: \{[^}]*\bchapter,[^}]*\} \}, \(\) => runChapterWithModelCallMemo\((\w+), /u
      .exec(body.replace(/\s+/gu, " "));
    expect(chapterScope?.[1]).toBe(lineage?.[1]);
  });
});
