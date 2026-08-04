import { z } from "zod";
import { describe, expect, it } from "vitest";
import {
  tolerantClaimOutputSchema,
  tolerantEntityRecallParseSchema,
  wireEntityRecallOutputSchema,
  wireExtractionOutputSchema,
} from "./contracts";

const entity = (kind: string) => ({
  candidateId: "c1",
  ref: "r1",
  preferredName: "Eternal Blazing Sun",
  kind,
  nameKind: "name" as const,
  blockId: "b1",
  evidenceQuote: "the Eternal Blazing Sun",
});

const recallInput = (kind: string) => ({
  entities: [entity(kind)],
  aliases: [],
  gapResolutions: [
    { gapId: "g1", disposition: "no_durable_referent" as const, rationale: "n/a" },
  ],
});

describe("model-facing entity kind is tolerant", () => {
  it("coerces an out-of-enum kind to 'unknown' instead of failing the chapter", () => {
    // Regression: a stray kind like "god" used to throw
    // OLLAMA_STRUCTURED_SCHEMA_INVALID and hard-fail the whole chapter's
    // extract, because the recall phase routes both attempts through this
    // strict schema.
    const parsed = wireEntityRecallOutputSchema.parse(recallInput("god"));
    expect(parsed.entities[0]?.kind).toBe("unknown");
  });

  it("passes a valid kind through unchanged", () => {
    const parsed = wireEntityRecallOutputSchema.parse(recallInput("deity"));
    expect(parsed.entities[0]?.kind).toBe("deity");
  });

  it("still advertises the full kind enum to the model in the JSON schema", () => {
    // The model must stay guided toward valid kinds; tolerance is a parse-time
    // fallback, not a relaxation of what the model is asked to produce.
    const json = z.toJSONSchema(wireExtractionOutputSchema) as unknown as {
      properties: {
        entities: { items: { properties: { kind: { enum?: string[] } } } };
      };
    };
    const kindEnum = json.properties.entities.items.properties.kind.enum;
    expect(kindEnum).toContain("deity");
    expect(kindEnum).toContain("unknown");
    expect(kindEnum).toContain("person");
  });
});

describe("tolerant parse schemas salvage the observed SCHEMA_INVALID shapes", () => {
  // These are the exact payload shapes that hard-failed the benchmark run
  // because the local model is not grammar-constrained. Each must now parse
  // (salvaged) instead of throwing OLLAMA_STRUCTURED_SCHEMA_INVALID.

  it("repairs a mistyped gapResolution key (RATIONLE -> rationale)", () => {
    const parsed = tolerantEntityRecallParseSchema.parse({
      entities: [],
      aliases: [],
      gapResolutions: [
        { gapId: "g1", disposition: "no_durable_referent", RATIONLE: "incidental" },
      ],
    });
    expect(parsed.gapResolutions[0]?.rationale).toBe("incidental");
    expect(parsed.gapResolutions[0]?.disposition).toBe("no_durable_referent");
  });

  it("coerces an out-of-enum disposition to the no-op value (gap left unresolved)", () => {
    const parsed = tolerantEntityRecallParseSchema.parse({
      entities: [],
      aliases: [],
      gapResolutions: [{ gapId: "g1", disposition: "??", rationale: "x" }],
    });
    expect(parsed.gapResolutions[0]?.disposition).toBe("no_durable_referent");
  });

  it("treats an omitted claim array as empty rather than failing", () => {
    // The model returned observations but omitted `relationships` entirely.
    const parsed = tolerantClaimOutputSchema.parse({
      observations: [{ candidateId: "c1", readerText: "x" }],
      details: [],
    });
    expect(parsed.relationships).toEqual([]);
    expect(parsed.observations).toHaveLength(1);
  });

  it("unwraps an object emitted as a single-element array, drops a non-object item", () => {
    const parsed = tolerantClaimOutputSchema.parse({
      observations: [[{ candidateId: "c1" }], "garbage", { candidateId: "c2" }],
      relationships: [],
      details: [],
    });
    // the [ {...} ] wrapper is unwrapped and kept; the bare string is dropped.
    expect(parsed.observations).toHaveLength(2);
    expect(parsed.observations).toContainEqual({ candidateId: "c1" });
    expect(parsed.observations).toContainEqual({ candidateId: "c2" });
  });

  it("keeps the wire schema strict so model guidance is unchanged", () => {
    // rationale must still be required in the JSON schema handed to the model.
    const json = z.toJSONSchema(wireEntityRecallOutputSchema) as unknown as {
      properties: {
        gapResolutions: { items: { required?: string[] } };
      };
    };
    expect(json.properties.gapResolutions.items.required).toContain("rationale");
  });
});
