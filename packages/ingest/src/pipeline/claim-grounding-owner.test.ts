import { afterEach, describe, expect, it, vi } from "vitest";
import { parseIngestionConfig } from "../config";
import { applyClaimGroundingGate, claimGroundingGateEnabled } from "./claim-grounding";
import { extractionOutputSchema } from "./contracts";

const cache = vi.hoisted(() => vi.fn());
vi.mock("../lib/cache", () => ({ cachedJsonArtifact: cache }));

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("component review owns accepted claims", () => {
  it.each([undefined, "1", "0"] as const)(
    "does not run a second judge by default, regardless of legacy gate %s", (gate) => {
      const config = parseIngestionConfig({
        SUPABASE_SERVICE_ROLE_KEY: "fixture",
        CLAIM_GROUNDING_GATE: gate,
      });
      expect(claimGroundingGateEnabled(config)).toBe(false);
    },
  );

  it.each([undefined, "1", "0"] as const)(
    "rollback restores the previous gate switch %s", (gate) => {
      const config = parseIngestionConfig({
        SUPABASE_SERVICE_ROLE_KEY: "fixture",
        COMPONENT_REVIEW_OWNS_GROUNDING: "0",
        CLAIM_GROUNDING_GATE: gate,
      });
      expect(claimGroundingGateEnabled(config)).toBe(gate !== "0");
    },
  );

  it.each([undefined, "1"] as const)(
    "preserves the reviewed output exactly without model or legacy-cache access (%s)", async (flag) => {
      const fetch = vi.fn();
      vi.stubGlobal("fetch", fetch);
      const config = parseIngestionConfig({
        SUPABASE_SERVICE_ROLE_KEY: "fixture",
        COMPONENT_REVIEW_OWNS_GROUNDING: flag,
      });
      const output = extractionOutputSchema.parse({
        entities: [], aliases: [], relationships: [], details: [], observations: [{
          candidateId: "reviewed:language", entityRef: "new:language",
          readerText: "The Lantern language appears on tombs.",
          evidenceQuote: "appears on tombs", blockId: "b1",
          importance: "notable", epistemicStatus: "claimed", confidence: 1,
        }],
      });
      const before = structuredClone(output);
      Object.freeze(output.observations[0]);
      Object.freeze(output.observations);
      Object.freeze(output);
      const result = await applyClaimGroundingGate({
        config, chapter: 1, output, priorNamesByRef: new Map(),
      });
      expect(result.output).toBe(output);
      expect(result.output).toEqual(before);
      expect(result.audits).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
      expect(cache).not.toHaveBeenCalled();
    },
  );
});
