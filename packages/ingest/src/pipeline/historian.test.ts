import { describe, expect, it } from "vitest";
import { historianToolNameValues } from "@lotm/db";
import {
  historianToolArgumentSchemas,
  historianToolDefinitions,
  lexicalRecallTokens,
  selectMatchedPriorDesignation,
} from "./historian";

describe("historian tool registry", () => {
  it("keeps runtime definitions exhaustive with the canonical name tuple", () => {
    expect(historianToolNameValues).toEqual([
      "search_prior_entities",
      "get_prior_entity_facts",
      "get_prior_neighbors",
    ]);
    expect(
      historianToolDefinitions.map((tool) => tool.function.name).sort(),
    ).toEqual([...historianToolNameValues].sort());
    expect(
      JSON.stringify(
        historianToolDefinitions.map(
          (tool) => tool.function.parameters,
        ),
      ),
    ).not.toContain('"chapter"');
  });

  it("derives every runtime parameter contract from the typed registry", () => {
    expect(
      historianToolArgumentSchemas.search_prior_entities.parse({
        mention: "Mara",
        context: "Mara checked the same map again.",
      }),
    ).toEqual({
      mention: "Mara",
      context: "Mara checked the same map again.",
      limit: 8,
    });
    expect(
      historianToolArgumentSchemas.get_prior_neighbors.parse({
        entityRef: "11111111-1111-4111-8111-111111111111",
      }),
    ).toEqual({
      entityRef: "11111111-1111-4111-8111-111111111111",
      direction: "both",
      predicates: [],
      limit: 8,
    });
  });

  it("keeps trusted search limits inside the typed tool contract", () => {
    expect(
      historianToolArgumentSchemas.search_prior_entities.safeParse({
        mention: "Mara",
        context: "Mara checked the same map again.",
        limit: 9,
      }).success,
    ).toBe(false);
  });

  it("drops stopword tokens from substring recall when the exact lane is on", () => {
    // "the" substring-matches "norTHErn"/"moTHEr" and, chapter-ordered, can
    // permanently crowd an exact designation out of the bounded window (the
    // audited ch13 "The Hanged Man" hole).
    expect(lexicalRecallTokens("The Hanged Man", true)).toEqual({
      normalizedMention: "the hanged man",
      usefulTokens: ["hanged", "man"],
    });
  });

  it("restores the previous token behavior when the lane is off", () => {
    expect(lexicalRecallTokens("The Hanged Man", false)).toEqual({
      normalizedMention: "the hanged man",
      usefulTokens: ["the", "hanged", "man"],
    });
  });

  it("never filters the normalized mention used for exact designation equality", () => {
    // A stopword-led title must still equal its stored normalized designation.
    expect(lexicalRecallTokens("The Fool", true)).toEqual({
      normalizedMention: "the fool",
      usefulTokens: ["fool"],
    });
  });

  it("retains the exact source designation behind a canonical candidate", () => {
    expect(
      selectMatchedPriorDesignation(
        [
          {
            entityId: "canonical-member",
            name: "Klein Moretti",
            normalizedName: "klein moretti",
          },
          {
            entityId: "alias-member",
            name: "Zhou Mingrui",
            normalizedName: "zhou mingrui",
          },
        ],
        "alias-member",
        "zhou mingrui",
      ),
    ).toEqual({
      exactMatch: true,
      matchedDesignation: "Zhou Mingrui",
    });
  });
});
