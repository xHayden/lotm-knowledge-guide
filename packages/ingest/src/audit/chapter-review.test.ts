import { describe, expect, it } from "vitest";
import {
  type ChapterReviewFinding,
  validateReviewFindings,
} from "./chapter-review";

const entityId = "00000000-0000-4000-8000-000000000001";
const claimId = "00000000-0000-4000-8000-000000000002";

function finding(
  overrides: Partial<ChapterReviewFinding> = {},
): ChapterReviewFinding {
  return {
    issueType: "claim_ownership",
    severity: "high",
    summary: "The claim has the wrong subject.",
    rationale: "The exact source names another subject.",
    recommendedAction: "reassign_claim",
    confidence: 0.95,
    entityIds: [entityId],
    claimIds: [claimId],
    evidence: [{ blockId: "b1", quote: "Mara opened the door." }],
    ...overrides,
  };
}

describe("validateReviewFindings", () => {
  it("accepts only exposed references and exact inspected evidence", () => {
    const [result] = validateReviewFindings({
      findings: [finding()],
      exposedEntityIds: new Set([entityId]),
      exposedClaimIds: new Set([claimId]),
      inspectedSourceBlockIds: new Set(["b1"]),
      sourceByBlockId: new Map([
        ["b1", "At dawn, Mara opened the door."],
      ]),
    });

    expect(result).toEqual({
      finding: finding(),
      valid: true,
      problems: [],
    });
  });

  it("rejects invented references and uninspected evidence", () => {
    const [result] = validateReviewFindings({
      findings: [finding()],
      exposedEntityIds: new Set(),
      exposedClaimIds: new Set(),
      inspectedSourceBlockIds: new Set(),
      sourceByBlockId: new Map([["b1", "Different source."]]),
    });

    expect(result?.valid).toBe(false);
    expect(result?.problems).toEqual([
      `ENTITY_NOT_EXPOSED:${entityId}`,
      `CLAIM_NOT_EXPOSED:${claimId}`,
      "SOURCE_BLOCK_NOT_INSPECTED:b1",
    ]);
  });

  it("requires exact source evidence for every finding", () => {
    const [result] = validateReviewFindings({
      findings: [
        finding({
          issueType: "duplicate_entity",
          recommendedAction: "merge_entities",
          claimIds: [],
          evidence: [],
        }),
      ],
      exposedEntityIds: new Set([entityId]),
      exposedClaimIds: new Set(),
      inspectedSourceBlockIds: new Set(),
      sourceByBlockId: new Map(),
    });

    expect(result?.valid).toBe(false);
    expect(result?.problems).toEqual(["SOURCE_EVIDENCE_REQUIRED"]);
  });
});
