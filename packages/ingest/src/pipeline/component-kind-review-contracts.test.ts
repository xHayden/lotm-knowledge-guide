import { describe, expect, it } from "vitest";
import { z } from "zod";
import { componentKindReviewWireDecisionSchema } from "./component-kind-review-contracts";
import { parseStructuredContent } from "./ollama";

const primaryEvidenceCitation = {
  role: "primary" as const,
  referentHandle: "r1",
  blockId: "b1",
  exactQuote: "Hound Pub",
};

const supportingEvidenceCitation = {
  ...primaryEvidenceCitation,
  role: "supporting" as const,
  exactQuote: "Besik Street",
};

const evidencedDecision = {
  kind: "place" as const,
  rationale: "The source establishes a venue.",
  evidence: [primaryEvidenceCitation],
};

describe("component kind review wire contract", () => {
  it("accepts one strict final-kind object with optional evidence", () => {
    for (const kind of ["unknown", "other", "place"] as const) {
      expect(
        componentKindReviewWireDecisionSchema.safeParse({
          kind,
          rationale: "The final kind follows the supplied source.",
        }).success,
      ).toBe(true);
    }
    expect(
      componentKindReviewWireDecisionSchema.safeParse({
        kind: "unknown",
        evidence: [],
        rationale: "An unchanged kind may use an explicit empty list.",
      }).success,
    ).toBe(true);
    expect(
      componentKindReviewWireDecisionSchema.safeParse({
        ...evidencedDecision,
        disposition: "set",
      }).success,
    ).toBe(false);
    expect(
      componentKindReviewWireDecisionSchema.safeParse({
        kind: "venue",
        rationale: "Not an ontology kind.",
      }).success,
    ).toBe(false);
  });

  it("parses one primary with zero, one, multiple, or eight supports", () => {
    expect(
      parseStructuredContent(
        componentKindReviewWireDecisionSchema,
        JSON.stringify(evidencedDecision),
      ),
    ).toEqual(evidencedDecision);
    const oneSupport = {
      ...evidencedDecision,
      evidence: [primaryEvidenceCitation, supportingEvidenceCitation],
    };
    expect(
      parseStructuredContent(
        componentKindReviewWireDecisionSchema,
        JSON.stringify(oneSupport),
      ),
    ).toEqual(oneSupport);
    const multipleSupport = {
      ...evidencedDecision,
      evidence: [
        primaryEvidenceCitation,
        supportingEvidenceCitation,
        { ...supportingEvidenceCitation, exactQuote: "Wright" },
      ],
    };
    expect(
      parseStructuredContent(
        componentKindReviewWireDecisionSchema,
        JSON.stringify(multipleSupport),
      ),
    ).toEqual(multipleSupport);
    const maximumEvidence = {
      ...evidencedDecision,
      evidence: [
        primaryEvidenceCitation,
        ...Array.from({ length: 8 }, (_, index) => ({
          ...supportingEvidenceCitation,
          exactQuote: `Support ${index}`,
        })),
      ],
    };
    expect(
      parseStructuredContent(
        componentKindReviewWireDecisionSchema,
        JSON.stringify(maximumEvidence),
      ),
    ).toEqual(maximumEvidence);
  });

  it("emits one flat schema with an optional bounded explicit-role list", () => {
    const jsonSchema = z.toJSONSchema(componentKindReviewWireDecisionSchema) as {
      oneOf?: unknown;
      properties?: Record<string, Record<string, unknown>>;
      required?: string[];
    };

    expect(jsonSchema).not.toHaveProperty("oneOf");
    expect(jsonSchema.properties).not.toHaveProperty("disposition");
    expect(Object.keys(jsonSchema.properties ?? {})).toEqual([
      "kind",
      "evidence",
      "rationale",
    ]);
    expect(jsonSchema.required).toEqual(
      expect.arrayContaining(["kind", "rationale"]),
    );
    expect(jsonSchema.required).not.toContain("evidence");
    expect(jsonSchema.properties?.evidence).toMatchObject({
      type: "array",
      maxItems: 9,
    });
    expect(jsonSchema.properties?.evidence).not.toHaveProperty("minItems");
    const items = jsonSchema.properties?.evidence?.items as
      | { properties?: Record<string, unknown>; required?: string[] }
      | undefined;
    expect(items?.properties?.role).toMatchObject({
      type: "string",
      enum: ["primary", "supporting"],
    });
    expect(items?.required).toEqual(
      expect.arrayContaining(["role", "referentHandle", "blockId", "exactQuote"]),
    );
    expect(jsonSchema.properties?.evidence).not.toHaveProperty("default");
    expect(jsonSchema.properties).not.toHaveProperty("primaryEvidence");
    expect(jsonSchema.properties).not.toHaveProperty("supportingEvidence");
  });

  it.each([
    {
      label: "missing kind",
      value: { rationale: "No final kind was returned." },
    },
    {
      label: "wrong-typed evidence",
      value: { ...evidencedDecision, evidence: primaryEvidenceCitation },
    },
    {
      label: "invalid evidence role",
      value: {
        ...evidencedDecision,
        evidence: [{ ...primaryEvidenceCitation, role: "anchor" }],
      },
    },
    {
      label: "too much evidence",
      value: {
        ...evidencedDecision,
        evidence: [
          primaryEvidenceCitation,
          ...Array.from({ length: 9 }, (_, index) => ({
            ...supportingEvidenceCitation,
            exactQuote: `Evidence ${index}`,
          })),
        ],
      },
    },
    {
      label: "legacy disposition",
      value: { ...evidencedDecision, disposition: "set" },
    },
    {
      label: "legacy evidence fields",
      value: {
        ...evidencedDecision,
        primaryEvidence: primaryEvidenceCitation,
        supportingEvidence: [],
      },
    },
    {
      label: "legacy nested evidence",
      value: {
        ...evidencedDecision,
        evidence: {
          primary: primaryEvidenceCitation,
          supporting: [supportingEvidenceCitation],
        },
      },
    },
    {
      label: "legacy positional evidence",
      value: {
        ...evidencedDecision,
        evidence: [
          {
            referentHandle: "r1",
            blockId: "b1",
            exactQuote: "Hound Pub",
          },
        ],
      },
    },
  ])("rejects $label", ({ value }) => {
    expect(componentKindReviewWireDecisionSchema.safeParse(value).success).toBe(
      false,
    );
  });
});
