import { z } from "zod";
import { describe, expect, it } from "vitest";
import {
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
