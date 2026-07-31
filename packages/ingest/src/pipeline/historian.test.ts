import { describe, expect, it } from "vitest";
import { historianToolNameValues } from "@lotm/db";
import {
  historianToolArgumentSchemas,
  historianToolDefinitions,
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
