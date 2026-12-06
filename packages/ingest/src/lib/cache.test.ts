import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { cachedJsonArtifact } from "./cache";

// Invented keys. The stage key has the shape every semantic stage key shares:
// a top-level structuredOutputProtocolVersion. The Jev shadow key has none.
const stageKey = {
  phase: "invented_stage",
  compilerFingerprint: "0".repeat(64),
  structuredOutputProtocolVersion: "prompt-grounded-json-schema-v1",
  model: "invented-model:1b",
  request: { blocks: ["Mara lit the brass lamp at the quay."] },
};
const jevShapedKey = {
  version: "invented-shadow-v1",
  model: "invented/evaluator",
  book: "invented-book",
  request: { questions: ["q0"] },
};
// sha256(JSON.stringify(key)), computed before decoder arms were keyed. The
// default arm must keep these bytes so existing stage caches stay warm.
const stageKeyFile =
  "0fe0d78bc443aabd998417a18caf77ca2181a4f83b563b60fcb204c1e5016f94.json";
const jevShapedKeyFile =
  "209633b229d78f7209c9b644c28c212ea02b18c0e75b5f8841dd35ebd4a04084.json";

const valueSchema = z.object({ answer: z.string() });
const defaultArms: Array<Record<string, string>> = [
  {},
  { STRUCTURED_REJECT_REPEATED_FRAGMENTS: "1" },
  { STRUCTURED_REJECT_MULTIPLE_VALUES: "1" },
  { STRUCTURED_REJECT_REPEATED_FRAGMENTS: "1", STRUCTURED_REJECT_MULTIPLE_VALUES: "1" },
];
const nonDefaultArms: Array<Record<string, string>> = [
  { STRUCTURED_REJECT_REPEATED_FRAGMENTS: "0" },
  { STRUCTURED_REJECT_MULTIPLE_VALUES: "0" },
  { STRUCTURED_REJECT_REPEATED_FRAGMENTS: "0", STRUCTURED_REJECT_MULTIPLE_VALUES: "0" },
];

const directories: string[] = [];
async function cacheDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "lotm-stage-cache-"));
  directories.push(directory);
  return { path: directory, url: pathToFileURL(`${directory}/`) };
}

function setArm(arm: Record<string, string>) {
  vi.unstubAllEnvs();
  // Unset both first, so the ambient environment cannot choose the arm.
  vi.stubEnv("STRUCTURED_REJECT_REPEATED_FRAGMENTS", undefined);
  vi.stubEnv("STRUCTURED_REJECT_MULTIPLE_VALUES", undefined);
  for (const [name, value] of Object.entries(arm)) vi.stubEnv(name, value);
}

async function entryFileFor(key: unknown, arm: Record<string, string>) {
  setArm(arm);
  const directory = await cacheDirectory();
  await cachedJsonArtifact({
    directory: directory.url,
    key,
    schema: valueSchema,
    generate: async () => ({ answer: "invented" }),
  });
  return readdir(directory.path);
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("stage cache identity across structured-decoder arms", () => {
  it("keeps the default arm's key bytes, so existing entries stay warm", async () => {
    for (const arm of defaultArms) {
      expect(await entryFileFor(stageKey, arm)).toEqual([stageKeyFile]);
    }
  });

  it("gives each non-default decoder arm its own key", async () => {
    const files = [];
    for (const arm of nonDefaultArms) {
      const entries = await entryFileFor(stageKey, arm);
      expect(entries).toHaveLength(1);
      files.push(entries[0]);
    }
    expect(new Set([stageKeyFile, ...files]).size).toBe(nonDefaultArms.length + 1);
  });

  it("never answers one arm from an entry decoded under the other", async () => {
    const directory = await cacheDirectory();
    const read = (answer: string) =>
      cachedJsonArtifact({
        directory: directory.url,
        key: stageKey,
        schema: valueSchema,
        generate: async () => ({ answer }),
      });

    setArm({});
    expect(await read("decoded-with-flags-on")).toEqual({
      value: { answer: "decoded-with-flags-on" }, cacheHit: false,
    });
    setArm({ STRUCTURED_REJECT_MULTIPLE_VALUES: "0" });
    expect(await read("decoded-with-multiple-values-off")).toEqual({
      value: { answer: "decoded-with-multiple-values-off" }, cacheHit: false,
    });
    setArm({});
    expect(await read("unused")).toEqual({
      value: { answer: "decoded-with-flags-on" }, cacheHit: true,
    });
    setArm({ STRUCTURED_REJECT_MULTIPLE_VALUES: "0" });
    expect(await read("unused")).toEqual({
      value: { answer: "decoded-with-multiple-values-off" }, cacheHit: true,
    });
  });

  it("leaves a key without a protocol version (the Jev shadow cache) unchanged in every arm", async () => {
    for (const arm of [...defaultArms, ...nonDefaultArms]) {
      expect(await entryFileFor(jevShapedKey, arm)).toEqual([jevShapedKeyFile]);
    }
  });
});
