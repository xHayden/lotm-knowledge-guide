import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  focusedEvidenceExactQuoteSchema,
  focusedEvidenceScopes,
  focusedEvidenceSourceRef,
  focusedEvidenceSources,
  maximumFocusedEvidenceQuoteLength,
  resolveFocusedEvidenceWireCitation,
  scopedFocusedEvidenceWireCitationSchema,
} from "./focused-evidence-contracts";

function member(referentHandle: string, blockIds: string[]) {
  return {
    referentHandle,
    sourceBlocks: blockIds.map((blockId) => ({ blockId })),
  };
}

function jsonSchemaCitationRefs(value: unknown) {
  const refs: string[][] = [];
  const visit = (candidate: unknown) => {
    if (!candidate || typeof candidate !== "object") return;
    if (Array.isArray(candidate)) {
      candidate.forEach(visit);
      return;
    }
    const record = candidate as Record<string, unknown>;
    const properties = record.properties as
      Record<string, Record<string, unknown>> | undefined;
    const values = properties?.citationRef?.enum;
    if (Array.isArray(values)) {
      refs.push(
        values.filter((value): value is string => typeof value === "string"),
      );
    }
    Object.values(record).forEach(visit);
  };
  visit(value);
  return refs;
}

describe("focused evidence ownership grammar", () => {
  it("keeps the prompt-visible quote ceiling aligned with the schema", () => {
    expect(
      focusedEvidenceExactQuoteSchema.safeParse(
        "x".repeat(maximumFocusedEvidenceQuoteLength),
      ).success,
    ).toBe(true);
    expect(
      focusedEvidenceExactQuoteSchema.safeParse(
        "x".repeat(maximumFocusedEvidenceQuoteLength + 1),
      ).success,
    ).toBe(false);
  });

  it("derives ordered opaque references from one canonical scope", () => {
    const scopes = focusedEvidenceScopes([
      member("r0", ["b0", "shared", "b0"]),
      member("r1", ["shared", "b1"]),
    ]);
    expect(focusedEvidenceSources(scopes)).toEqual([
      { citationRef: "e0", referentHandle: "r0", blockId: "b0" },
      { citationRef: "e1", referentHandle: "r0", blockId: "shared" },
      { citationRef: "e2", referentHandle: "r1", blockId: "shared" },
      { citationRef: "e3", referentHandle: "r1", blockId: "b1" },
    ]);
  });

  it("makes crossed ownership unrepresentable while preserving shared blocks", () => {
    const sources = focusedEvidenceSources(
      focusedEvidenceScopes([
        member("r0", ["b0", "shared"]),
        member("r1", ["shared", "b1"]),
      ]),
    );
    const schema = scopedFocusedEvidenceWireCitationSchema(sources);
    const citation = (citationRef: string) => ({
      citationRef,
      exactQuote: "exact source",
    });
    expect(schema.safeParse(citation("e0")).success).toBe(true);
    expect(schema.safeParse(citation("e1")).success).toBe(true);
    expect(schema.safeParse(citation("e2")).success).toBe(true);
    expect(schema.safeParse(citation("e3")).success).toBe(true);
    expect(schema.safeParse(citation("e4")).success).toBe(false);
    expect(
      schema.safeParse({
        ...citation("e0"),
        referentHandle: "r1",
        blockId: "b1",
      }).success,
    ).toBe(false);
    expect(resolveFocusedEvidenceWireCitation(sources, citation("e2"))).toEqual(
      {
        referentHandle: "r1",
        blockId: "shared",
        exactQuote: "exact source",
      },
    );
    expect(
      resolveFocusedEvidenceWireCitation(sources, citation("forged")),
    ).toBeNull();
    expect(focusedEvidenceSourceRef(sources, "r0", "shared")).toBe("e1");
    expect(() => focusedEvidenceSourceRef(sources, "r0", "b1")).toThrow(
      "FOCUSED_EVIDENCE_SOURCE_MISSING",
    );
    expect(jsonSchemaCitationRefs(z.toJSONSchema(schema))).toEqual([
      ["e0", "e1", "e2", "e3"],
    ]);
  });

  it("keeps references atomic across two seven-block member windows", () => {
    const first = Array.from({ length: 7 }, (_, index) => `b${32 + index}`);
    const second = Array.from({ length: 7 }, (_, index) => `b${59 + index}`);
    const sources = focusedEvidenceSources(
      focusedEvidenceScopes([member("r6", first), member("r30", second)]),
    );

    expect(sources[3]).toEqual({
      citationRef: "e3",
      referentHandle: "r6",
      blockId: "b35",
    });
    expect(sources[10]).toEqual({
      citationRef: "e10",
      referentHandle: "r30",
      blockId: "b62",
    });
    expect(
      resolveFocusedEvidenceWireCitation(sources, {
        citationRef: "e10",
        exactQuote: "source text",
      }),
    ).toEqual({
      referentHandle: "r30",
      blockId: "b62",
      exactQuote: "source text",
    });
  });

  it("keeps the single-member response grammar strict", () => {
    const schema = scopedFocusedEvidenceWireCitationSchema(
      focusedEvidenceSources(focusedEvidenceScopes([member("r0", ["b0"])])),
    );
    expect(
      schema.safeParse({
        citationRef: "e0",
        exactQuote: "exact source",
      }).success,
    ).toBe(true);
    expect(
      schema.safeParse({
        citationRef: "e1",
        exactQuote: "exact source",
      }).success,
    ).toBe(false);
  });
});
