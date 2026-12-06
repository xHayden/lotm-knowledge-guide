import { describe, expect, it } from "vitest";
import type { IngestionConfig } from "../config";
import { moduleSourceFingerprint } from "../lib/hash";
import { HEADING_COLLISION_PROMPT_VERSION } from "./identity-heading-collision";
import { MEANING_REFERENCE_PROMPT_VERSION } from "./identity-meaning-reference";
import { identityReviewTestConfig } from "./identity-review-test-support";
import { identityBatchedWindowsProvenance } from "./ingest";

// 15f6aa2 named the two pair routers that re-partition a batched chapter after
// naming. The block is hashed into the extraction model's configuration, so
// its keys, their order and the false-when-off values are part of a run's
// identity.
const batched: IngestionConfig = { ...identityReviewTestConfig, IDENTITY_BATCHED_WINDOWS: "1" };
const fingerprint = (module: string) => moduleSourceFingerprint(new URL(module, import.meta.url).href);
const provenance = (flags: Partial<IngestionConfig>) => identityBatchedWindowsProvenance({ ...batched, ...flags });

describe("batched run provenance: pair routers", () => {
  it("keeps the routers last in the block, in a fixed key order", async () => {
    expect(Object.keys(await provenance({ COMPONENT_KIND_REVIEW: "0", IDENTITY_MEANING_REFERENCE_REVIEW: "1" }))).toEqual([
      "promptVersion",
      "model",
      "settings",
      "requestArm",
      "coreFingerprint",
      "runnerFingerprint",
      "priorDuplicates",
      "headingCollisionReview",
      "meaningReferenceReview",
    ]);
  });

  it("records the heading-collision review by default once COMPONENT_KIND_REVIEW=0, and false otherwise", async () => {
    const recorded = {
      promptVersion: HEADING_COLLISION_PROMPT_VERSION,
      fingerprint: await fingerprint("./identity-heading-collision.ts"),
      pairJudgmentFingerprint: await fingerprint("./identity-pair-judgment.ts"),
    };
    for (const flag of [undefined, "1"] as const) {
      const block = await provenance({ COMPONENT_KIND_REVIEW: "0", IDENTITY_HEADING_COLLISION_REVIEW: flag });
      expect(block.headingCollisionReview).toEqual(recorded);
      expect(JSON.stringify(block.headingCollisionReview)).toBe(JSON.stringify(recorded));
    }
    expect(recorded.promptVersion).toMatch(/^identity-heading-collision-v\d+$/u);
    expect(recorded.fingerprint).toMatch(/^[0-9a-f]{64}$/u);
    expect(recorded.pairJudgmentFingerprint).toMatch(/^[0-9a-f]{64}$/u);
    expect(recorded.pairJudgmentFingerprint).not.toBe(recorded.fingerprint);

    // Explicitly off, or the kind review on (unset or "1"): not run.
    for (const flags of [
      { COMPONENT_KIND_REVIEW: "0", IDENTITY_HEADING_COLLISION_REVIEW: "0" },
      { COMPONENT_KIND_REVIEW: undefined, IDENTITY_HEADING_COLLISION_REVIEW: undefined },
      { COMPONENT_KIND_REVIEW: "1", IDENTITY_HEADING_COLLISION_REVIEW: undefined },
    ] as const) {
      expect((await provenance(flags)).headingCollisionReview).toBe(false);
    }
  });

  it("records the meaning-reference review only when IDENTITY_MEANING_REFERENCE_REVIEW=1", async () => {
    const recorded = {
      promptVersion: MEANING_REFERENCE_PROMPT_VERSION,
      fingerprint: await fingerprint("./identity-meaning-reference.ts"),
    };
    const block = await provenance({ COMPONENT_KIND_REVIEW: "0", IDENTITY_MEANING_REFERENCE_REVIEW: "1" });
    expect(block.meaningReferenceReview).toEqual(recorded);
    expect(JSON.stringify(block.meaningReferenceReview)).toBe(JSON.stringify(recorded));
    expect(recorded.promptVersion).toMatch(/^identity-meaning-reference-v\d+$/u);
    expect(recorded.fingerprint).toMatch(/^[0-9a-f]{64}$/u);

    for (const flag of [undefined, "0"] as const) {
      expect((await provenance({ COMPONENT_KIND_REVIEW: "0", IDENTITY_MEANING_REFERENCE_REVIEW: flag })).meaningReferenceReview).toBe(false);
    }
  });
});
