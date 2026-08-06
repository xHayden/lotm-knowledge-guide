import { describe, expect, it } from "vitest";
import {
  wireClaimOutputSchema,
  wireEntityAliasOutputSchema,
  wireObservationOutputSchema,
  wireRelationshipDetailOutputSchema,
  wireTargetedGleaningOutputSchema,
} from "../pipeline/contracts";
import {
  editorialDemonstrationGuide,
  entityResolutionDemonstrations,
  entityResolutionDemonstrationsV2,
  entityResolutionDemonstrationsV2Guarded,
  relationshipsDetailsPersonaDemonstration,
  entityResolutionDemonstrationsV2GuardedSalient,
  extractionPhaseDemonstrations,
  identityDemonstrationGuide,
  presentationDemonstrationGuide,
  resolverConceptContinuationDemonstration,
  resolverCurrentContinuationDemonstration,
} from "./demonstrations";

describe("spoiler-neutral prompt demonstrations", () => {
  it("matches every phase's output envelope", () => {
    expect(
      wireEntityAliasOutputSchema.safeParse(
        extractionPhaseDemonstrations.entities_aliases.assistant,
      ).success,
    ).toBe(true);
    expect(
      wireObservationOutputSchema.safeParse(
        extractionPhaseDemonstrations.observations.assistant,
      ).success,
    ).toBe(true);
    expect(
      wireRelationshipDetailOutputSchema.safeParse(
        extractionPhaseDemonstrations.relationships_details.assistant,
      ).success,
    ).toBe(true);
    expect(
      wireClaimOutputSchema.safeParse(
        extractionPhaseDemonstrations.claim_recall.assistant,
      ).success,
    ).toBe(true);
    expect(
      wireTargetedGleaningOutputSchema.safeParse(
        extractionPhaseDemonstrations.targeted_gleaning.assistant,
      ).success,
    ).toBe(true);
  });

  it("contains no known corpus-specific designations", () => {
    const serialized = JSON.stringify({
      extractionPhaseDemonstrations,
      entityResolutionDemonstrations,
      entityResolutionDemonstrationsV2,
      entityResolutionDemonstrationsV2Guarded,
      relationshipsDetailsPersonaDemonstration,
      entityResolutionDemonstrationsV2GuardedSalient,
      resolverConceptContinuationDemonstration,
      resolverCurrentContinuationDemonstration,
      editorialDemonstrationGuide,
      presentationDemonstrationGuide,
      identityDemonstrationGuide,
    });
    expect(serialized).not.toMatch(
      /\b(?:Klein|Benson|Melissa|Roselle|Zhou Mingrui|Loen|Intis|Beyonder)\b/iu,
    );
  });
});
