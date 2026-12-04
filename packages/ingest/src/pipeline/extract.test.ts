import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  tolerantEntityAliasOutputSchema,
  wireClaimOutputSchema,
  wireTargetedGleaningOutputSchema,
  type ExtractionOutput,
} from "./contracts";
import {
  chunkBlocks,
  claimsForRecall,
  claimsForModelRecall,
  claimReferencesAreSupplied,
  deduplicateValidatedClaims,
  deterministicEntityFilterOptions,
  expandContiguousEvidenceQuote,
  extractionBudgetRetryPolicy,
  extractionPacketComponentCharacters,
  extractionPhaseTasks,
  relationshipsDetailsPersonaTask,
  extractionTargetCharacters,
  filterPriorReferencesForBlocks,
  filterIndependentEntityDiscoveries,
  filterResolvedSelfRelationships,
  gapResolutionIdsAreComplete,
  withExactGapResolutionIds,
  isAdaptiveExtractionFailure,
  mergeExactCurrentChapterEntities,
  namespaceSplitCandidates,
  normalizeEntityAliasWireOutput,
  normalizeWireOutput,
  partitionExtractionRequestForSplit,
  promoteInventoryDesignationsToReferents,
  prepareSelfRelationshipsForReview,
  pruneOrphanEntities,
  remapExtractionReferences,
  stripTerminalNamePunctuation,
  sourceLocalAliasTargetsAreSupplied,
  splitExtractionTargetBlocks,
  withExactClaimReferences,
} from "./extract";
import {
  extractionPhaseDemonstrations,
  relationshipsDetailsPersonaDemonstration,
} from "../prompts/demonstrations";
import type { Historian } from "./historian";

const evidence = {
  blockId: "chapter-2:block-1",
  evidenceQuote: "luck enhancement ritual",
};

describe("extraction prompt telemetry", () => {
  it("keeps both recorded Ch62 Lanevus designations across independent passes", () => {
    const candidate = { candidateId: "entity:lanevus", ref: "new:lanevus", kind: "person", blockId: "b52" };
    const primary = { entities: [{ ...candidate, preferredName: "Mister Lanevus", nameKind: "title", evidenceQuote: "Mister Lanevus" }], aliases: [] };
    const recall = { entities: [{ ...candidate, preferredName: "Lanevus", nameKind: "name", evidenceQuote: "Lanevus" }], aliases: [] };
    const surviving = (enabled: boolean) => {
      const a = tolerantEntityAliasOutputSchema.parse(namespaceSplitCandidates(primary, "primary", enabled));
      const b = tolerantEntityAliasOutputSchema.parse(namespaceSplitCandidates(recall, "recall", enabled));
      const normalized = normalizeEntityAliasWireOutput({ entities: [...a.entities, ...b.entities], aliases: [] });
      return filterIndependentEntityDiscoveries(promoteInventoryDesignationsToReferents(normalized.output),
        [{ id: "b52", kind: "paragraph", order: 0, text: "Mister Lanevus", startCodePoint: 0, endCodePoint: 14 }],
        { mayReference: () => false } as unknown as Historian, new Set(),
        { entityEvidenceFirstOccurrence: true, refCollisionKeepValid: true }).output.entities;
    };
    expect(surviving(false)).toHaveLength(0);
    expect(surviving(true).map((e) => e.ref)).toEqual(["new:primary:lanevus", "new:recall:lanevus"]);
    expect(surviving(true).map((e) => e.preferredName)).toEqual(["Mister Lanevus", "Lanevus"]);
  });

  it("scopes declared handles and every intra-packet reference, but not external refs or prose", () => {
    const packet = {
      entities: [{ candidateId: "e", ref: "new:a" }, { candidateId: "e2", ref: "new:a" }],
      aliases: [{ candidateId: "a", entityRef: "new:a" }],
      observations: [{ candidateId: "o", entityRef: "e", readerText: "new:a" }],
      relationships: [{ candidateId: "r", subjectRef: "new:a", objectRef: "new:external" }],
      details: [{ candidateId: "d", subjectRef: "prior:1", relatedRef: "new:a" }],
      gapResolutions: [{ gapId: "e", disposition: "referent_proposed" }],
    };
    expect(namespaceSplitCandidates(packet, "split")).toEqual({
      entities: [{ candidateId: "split:e", ref: "new:split:a" }, { candidateId: "split:e2", ref: "new:split:a" }],
      aliases: [{ candidateId: "split:a", entityRef: "new:split:a" }],
      observations: [{ candidateId: "split:o", entityRef: "split:e", readerText: "new:a" }],
      relationships: [{ candidateId: "split:r", subjectRef: "new:split:a", objectRef: "new:external" }],
      details: [{ candidateId: "split:d", subjectRef: "prior:1", relatedRef: "new:split:a" }],
      gapResolutions: packet.gapResolutions,
    });
    // Nested splits keep handle and target paired. They never pick a winner
    // for an ambiguous duplicate WITHIN a packet.
    const nested = namespaceSplitCandidates(namespaceSplitCandidates(packet, "a"), "primary") as typeof packet;
    expect(nested.entities.map((e) => e.ref)).toEqual(["new:primary:a:a", "new:primary:a:a"]);
    expect(nested.aliases[0]?.entityRef).toBe(nested.entities[0]?.ref);
    expect(namespaceSplitCandidates({ observations: packet.observations }, "claims")).toMatchObject({
      observations: [{ candidateId: "claims:o", entityRef: "e" }],
    });
  });

  it("uses the same ref whitespace normalization as the wire normalizer and leaves the rollback arm exact", () => {
    const packet = { entities: [{ candidateId: "new:a", ref: " new:a " }], aliases: [{ candidateId: "alias", entityRef: "new:a" }] };
    expect(namespaceSplitCandidates(packet, "primary")).toEqual({ entities: [{ candidateId: "primary:new:a", ref: "new:primary:a" }],
      aliases: [{ candidateId: "primary:alias", entityRef: "new:primary:a" }] });
    expect(namespaceSplitCandidates(packet, "primary", false)).toEqual({ entities: [{ candidateId: "primary:new:a", ref: " new:a " }],
      aliases: [{ candidateId: "primary:alias", entityRef: "primary:new:a" }] });
  });

  it("classifies provisional and primary designations during inventory", () => {
    expect(extractionPhaseTasks.entities_aliases).toContain(
      "provisional",
    );
    expect(extractionPhaseTasks.entities_aliases).toContain(
      "proper, personal, or official name",
    );
  });

  it("reports component sizes without logging component content", () => {
    expect(
      extractionPacketComponentCharacters({
        targetBlocks: [{ text: "private source text" }],
        priorReferences: [{ knownName: "Prior topic" }],
      }),
    ).toEqual({
      priorReferences: 29,
      targetBlocks: 32,
    });
  });

  it("keeps only receipt context that intersects the current window", () => {
    expect(
      filterPriorReferencesForBlocks(
        [
          { blockId: "chapter-2:block-1", receiptId: "prior:0" },
          { blockId: "chapter-2:block-9", receiptId: "prior:1" },
        ],
        [{ id: "chapter-2:block-1" }, { id: "chapter-2:block-2" }],
      ),
    ).toEqual([
      { blockId: "chapter-2:block-1", receiptId: "prior:0" },
    ]);
  });

  it("requires one response for every supplied gap ID", () => {
    expect(
      gapResolutionIdsAreComplete(
        ["gap:1", "gap:2"],
        ["gap:2", "gap:1"],
      ),
    ).toBe(true);
    expect(
      gapResolutionIdsAreComplete(
        ["gap:1", "gap:2"],
        ["gap:1", "gap:1"],
      ),
    ).toBe(false);
    expect(
      gapResolutionIdsAreComplete(
        ["gap:1", "gap:2"],
        ["gap:1", "gap:foreign"],
      ),
    ).toBe(false);
  });

  it("requires every generated claim ref to come from the supplied registry", () => {
    expect(
      claimReferencesAreSupplied(
        {
          observations: [{ entityRef: "current:0" }],
          relationships: [{
            subjectRef: "current:0",
            objectRef: "prior:0",
          }],
          details: [{
            subjectRef: "current:0",
            relatedRef: null,
          }],
        },
        ["current:0", "prior:0"],
      ),
    ).toBe(true);
    expect(
      claimReferencesAreSupplied(
        {
          observations: [{ entityRef: "invented:klein" }],
        },
        ["current:0", "prior:0"],
      ),
    ).toBe(false);
  });

  it("puts the exact supplied claim refs in the model-visible schema", () => {
    const schema = withExactClaimReferences(
      wireClaimOutputSchema,
      ["current:0", "current:1", "current:0"],
    );
    const candidate = {
      candidateId: "observation:1",
      entityRef: "current:0",
      readerText: "A supported fact.",
      importance: "context" as const,
      epistemicStatus: "confirmed" as const,
      blockId: "chapter-1:block-1",
      evidenceQuote: "A supported fact.",
    };
    const validPacket = {
      observations: [candidate],
      relationships: [{
        ...candidate,
        subjectRef: "current:0",
        predicate: "knows",
        objectRef: "current:1",
      }],
      details: [{
        ...candidate,
        subjectRef: "current:0",
        relatedRef: null,
        detailKind: "ritual_step" as const,
        position: 1,
        amount: null,
        unit: null,
      }],
    };
    const jsonSchema = z.toJSONSchema(schema);
    const countReferenceEnums = (value: unknown): number => {
      if (Array.isArray(value)) {
        return value.reduce(
          (total, child) => total + countReferenceEnums(child),
          0,
        );
      }
      if (!value || typeof value !== "object") return 0;
      const record = value as Record<string, unknown>;
      const own =
        JSON.stringify(record.enum) ===
        JSON.stringify(["current:0", "current:1"])
          ? 1
          : 0;
      return (
        own +
        Object.values(record).reduce<number>(
          (total, child) => total + countReferenceEnums(child),
          0,
        )
      );
    };

    expect(countReferenceEnums(jsonSchema)).toBe(5);
    expect(schema.safeParse(validPacket).success).toBe(true);
    const foreignPackets = [
      {
        ...validPacket,
        observations: [{
          ...validPacket.observations[0],
          entityRef: "invented:klein",
        }],
      },
      {
        ...validPacket,
        relationships: [{
          ...validPacket.relationships[0],
          subjectRef: "invented:klein",
        }],
      },
      {
        ...validPacket,
        relationships: [{
          ...validPacket.relationships[0],
          objectRef: "invented:klein",
        }],
      },
      {
        ...validPacket,
        details: [{
          ...validPacket.details[0],
          subjectRef: "invented:klein",
        }],
      },
      {
        ...validPacket,
        details: [{
          ...validPacket.details[0],
          relatedRef: "invented:klein",
        }],
      },
    ];
    for (const foreignPacket of foreignPackets) {
      const rejected = schema.safeParse(foreignPacket);
      expect(rejected.success).toBe(false);
      if (rejected.success) continue;
      expect(
        rejected.error.issues.some(
          (issue) => issue.code === "custom",
        ),
      ).toBe(false);
    }

    const emptyRegistrySchema = withExactClaimReferences(
      wireClaimOutputSchema,
      [],
    );
    expect(
      emptyRegistrySchema.safeParse({
        observations: [],
        relationships: [],
        details: [],
      }).success,
    ).toBe(true);
    expect(
      JSON.stringify(
        z.toJSONSchema(emptyRegistrySchema),
      ),
    ).toContain('"maxItems":0');
    expect(
      emptyRegistrySchema.safeParse({
        observations: [candidate],
        relationships: [],
        details: [],
      }).success,
    ).toBe(false);
  });

  it("puts expected gap IDs and cardinality in the model-visible schema", () => {
    const schema = withExactGapResolutionIds(
      withExactClaimReferences(
        wireTargetedGleaningOutputSchema,
        ["current:0"],
      ),
      ["gap:1", "gap:2"],
    );
    const valid = {
      gapResolutions: [
        {
          gapId: "gap:1",
          disposition: "no_material_claim" as const,
          rationale: "The mention is incidental.",
        },
        {
          gapId: "gap:2",
          disposition: "claim_proposed" as const,
          rationale: "The output contains the supported claim.",
        },
      ],
      observations: [],
      relationships: [],
      details: [],
    };
    const jsonSchema = JSON.stringify(z.toJSONSchema(schema));

    expect(jsonSchema).toContain('"enum":["gap:1","gap:2"]');
    expect(jsonSchema).toContain('"minItems":2');
    expect(jsonSchema).toContain('"maxItems":2');
    expect(schema.safeParse(valid).success).toBe(true);
    expect(
      schema.safeParse({
        ...valid,
        gapResolutions: [
          valid.gapResolutions[0],
          valid.gapResolutions[0],
        ],
      }).success,
    ).toBe(false);
  });
});

describe("validated claim identity", () => {
  it("collapses duplicate pass outputs after resolving their references", () => {
    const output: ExtractionOutput = {
      entities: [],
      aliases: [],
      observations: [
        {
          candidateId: "primary:manual-script",
          entityRef: "prior:manual-a",
          readerText: "The Field Manual uses vertical script.",
          importance: "context",
          epistemicStatus: "confirmed",
          confidence: 1,
          ...evidence,
        },
        {
          candidateId: "recall:manual-script",
          entityRef: "prior:manual-b",
          readerText: "The Field Manual uses vertical script!",
          importance: "notable",
          epistemicStatus: "confirmed",
          confidence: 1,
          ...evidence,
        },
      ],
      relationships: [
        {
          candidateId: "primary:mara-manual",
          subjectRef: "prior:mara-a",
          predicate: "bought",
          objectRef: "prior:manual-a",
          readerText: "Mara bought the Field Manual.",
          importance: "notable",
          epistemicStatus: "confirmed",
          confidence: 1,
          ...evidence,
        },
        {
          candidateId: "recall:mara-manual",
          subjectRef: "prior:mara-b",
          predicate: "BOUGHT",
          objectRef: "prior:manual-b",
          readerText: "Mara bought the Field Manual!",
          importance: "notable",
          epistemicStatus: "confirmed",
          confidence: 1,
          ...evidence,
        },
        {
          candidateId: "recall:mara-found-manual",
          subjectRef: "prior:mara-b",
          predicate: "found",
          objectRef: "prior:manual-b",
          readerText: "Mara found the Field Manual.",
          importance: "notable",
          epistemicStatus: "confirmed",
          confidence: 1,
          ...evidence,
        },
      ],
      details: [],
    };
    const entityIds = new Map([
      ["prior:mara-a", "entity:mara"],
      ["prior:mara-b", "entity:mara"],
      ["prior:manual-a", "entity:manual"],
      ["prior:manual-b", "entity:manual"],
    ]);

    const deduplicated = deduplicateValidatedClaims(
      output,
      (reference) => entityIds.get(reference),
    );

    expect(deduplicated.observations).toHaveLength(1);
    expect(
      deduplicated.relationships.map((claim) => claim.predicate),
    ).toEqual(["bought", "found"]);
  });

  it("preserves distinct epistemic states for the same wording", () => {
    const output: ExtractionOutput = {
      entities: [],
      aliases: [],
      observations: [
        {
          candidateId: "claimed",
          entityRef: "new:manual",
          readerText: "The Field Manual is authentic.",
          importance: "notable",
          epistemicStatus: "claimed",
          confidence: 1,
          ...evidence,
        },
        {
          candidateId: "confirmed",
          entityRef: "new:manual",
          readerText: "The Field Manual is authentic.",
          importance: "notable",
          epistemicStatus: "confirmed",
          confidence: 1,
          ...evidence,
        },
      ],
      relationships: [],
      details: [],
    };

    expect(deduplicateValidatedClaims(output).observations).toHaveLength(2);
  });
});

describe("bounded claim recall", () => {
  it("passes typed existing claims with their exact evidence", () => {
    expect(
      claimsForRecall({
        entities: [],
        aliases: [],
        observations: [
          {
            candidateId: "observation:manual-script",
            entityRef: "known:manual",
            readerText: "The Field Manual uses vertical script.",
            importance: "context",
            epistemicStatus: "confirmed",
            confidence: 1,
            blockId: "chapter-2:block-1",
            evidenceQuote: "Its vertical script made it difficult to read.",
          },
        ],
        relationships: [
          {
            candidateId: "relationship:mara-manual",
            subjectRef: "known:mara",
            predicate: "bought",
            objectRef: "known:manual",
            readerText: "Mara bought the Field Manual.",
            importance: "notable",
            epistemicStatus: "confirmed",
            confidence: 1,
            blockId: "chapter-2:block-1",
            evidenceQuote: "Mara bought the Field Manual.",
          },
        ],
        details: [],
      }),
    ).toEqual([
      {
        claimType: "observation",
        candidateId: "observation:manual-script",
        blockId: "chapter-2:block-1",
        readerText: "The Field Manual uses vertical script.",
        evidenceQuote: "Its vertical script made it difficult to read.",
        entityRef: "known:manual",
      },
      {
        claimType: "relationship",
        candidateId: "relationship:mara-manual",
        blockId: "chapter-2:block-1",
        readerText: "Mara bought the Field Manual.",
        evidenceQuote: "Mara bought the Field Manual.",
        subjectRef: "known:mara",
        predicate: "bought",
        objectRef: "known:manual",
      },
    ]);
  });

  it("expands ordered unique evidence fragments into one exact span", () => {
    const source =
      "Mara found a thread-bound Field Manual at the market. She carried it home. Its vertical script was difficult to read.";

    expect(
      expandContiguousEvidenceQuote(
        source,
        "a thread-bound Field Manual at the market. ... Its vertical script was difficult to read.",
      ),
    ).toBe(
      "a thread-bound Field Manual at the market. She carried it home. Its vertical script was difficult to read.",
    );
  });

  it("does not expand ambiguous or unordered evidence fragments", () => {
    const source =
      "The manual was old. The manual was useful. Mara read it.";

    expect(
      expandContiguousEvidenceQuote(
        source,
        "The manual ... Mara read it.",
      ),
    ).toBe("The manual ... Mara read it.");
    expect(
      expandContiguousEvidenceQuote(
        source,
        "Mara read it. ... The manual was old.",
      ),
    ).toBe("Mara read it. ... The manual was old.");
  });

  it("repairs only source-exact separator formatting", () => {
    const source =
      "The orientation ritual was written in the Field Manual, so she bought it.";

    expect(
      expandContiguousEvidenceQuote(
        source,
        "The orientation_ritual was written in the Field Manual",
      ),
    ).toBe(
      "The orientation ritual was written in the Field Manual",
    );
    expect(
      expandContiguousEvidenceQuote(source, "so, she bought it."),
    ).toBe("so she bought it.");
    expect(
      expandContiguousEvidenceQuote(
        source,
        "The ritual was written in the Field Manual",
      ),
    ).toBe("The ritual was written in the Field Manual");
  });

  it("projects a unique case-only evidence mismatch to exact source text", () => {
    const source =
      "When she arrived, she found the Field Manual. She bought it.";

    expect(
      expandContiguousEvidenceQuote(
        source,
        "She found the Field Manual. She bought it.",
      ),
    ).toBe("she found the Field Manual. She bought it.");
    expect(
      expandContiguousEvidenceQuote(
        "She arrived. She arrived.",
        "she arrived.",
      ),
    ).toBe("she arrived.");
  });
});

describe("adaptive extraction windows", () => {
  it("uses a corpus-scale normal window before adaptive subdivision", () => {
    expect(extractionTargetCharacters).toBe(6_000);
  });

  it("sends a budget stop with a fallback straight to it unless EXTRACT_SPLIT_BEFORE_RETRY=0", () => {
    const budget = new Error("OLLAMA_STRUCTURED_OUTPUT_BUDGET_EXHAUSTED");
    const transport = new Error("OLLAMA_CHAT_TIMEOUT");
    const invalid = new Error("OLLAMA_STRUCTURED_JSON_INVALID");
    const policy = extractionBudgetRetryPolicy({}, true);
    expect(policy?.(budget)).toBe(false);
    // Every other retryable failure keeps its whole-operation retries.
    expect(policy?.(transport)).toBe(true);
    expect(policy?.(invalid)).toBe(true);
    expect(policy?.(new Error("EXTRACT_EVIDENCE_NOT_EXACT"))).toBe(false);
    // No fallback (last budget, no split): the default classifier, retries kept.
    expect(extractionBudgetRetryPolicy({}, false)).toBeUndefined();
    // Rollback restores retry-then-split.
    expect(extractionBudgetRetryPolicy({ EXTRACT_SPLIT_BEFORE_RETRY: "0" }, true)).toBeUndefined();
  });

  it("balances multiple blocks without changing their IDs", () => {
    const blocks = [
      { blockId: "a", kind: "paragraph" as const, text: "a".repeat(180) },
      { blockId: "b", kind: "paragraph" as const, text: "b".repeat(180) },
      { blockId: "c", kind: "paragraph" as const, text: "c".repeat(180) },
    ];
    const split = splitExtractionTargetBlocks(blocks);

    expect(split).not.toBeNull();
    expect(split?.flat().map((block) => block.blockId)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(split?.[0]).not.toHaveLength(0);
    expect(split?.[1]).not.toHaveLength(0);
  });

  it("splits one oversized block while preserving its evidence ID", () => {
    const split = splitExtractionTargetBlocks([
      {
        blockId: "chapter-4:block-5",
        kind: "paragraph",
        text: `${"left ".repeat(80)}${"right ".repeat(80)}`,
      },
    ]);

    expect(split?.[0][0]?.blockId).toBe("chapter-4:block-5");
    expect(split?.[1][0]?.blockId).toBe("chapter-4:block-5");
    expect(
      `${split?.[0][0]?.text} ${split?.[1][0]?.text}`.replace(/\s+/g, " "),
    ).toContain("left");
  });

  it("partitions block-scoped work for exact child contracts", () => {
    const blocks = [
      { blockId: "a", kind: "paragraph" as const, text: "a".repeat(180) },
      { blockId: "b", kind: "paragraph" as const, text: "b".repeat(180) },
      { blockId: "c", kind: "paragraph" as const, text: "c".repeat(180) },
    ];
    const split = splitExtractionTargetBlocks(blocks);
    expect(split).not.toBeNull();
    if (!split) return;

    const partitioned = partitionExtractionRequestForSplit(
      {
        targetBlocks: blocks,
        referentGaps: blocks.map((block) => ({
          gapId: `referent:${block.blockId}`,
          blockId: block.blockId,
        })),
        coverageGaps: blocks.map((block) => ({
          gapId: `coverage:${block.blockId}`,
          blockId: block.blockId,
        })),
        existingClaims: blocks.map((block) => ({
          candidateId: `claim:${block.blockId}`,
          blockId: block.blockId,
        })),
        priorReferences: blocks.map((block) => ({
          registryRef: `current:${block.blockId}`,
          blockId: block.blockId,
        })),
      },
      split,
    );
    expect(partitioned).not.toBeNull();
    if (!partitioned) return;

    const [left, right] = partitioned;
    expect(left.referentGaps.map((gap) => gap.blockId)).toEqual(
      split[0].map((block) => block.blockId),
    );
    expect(right.coverageGaps.map((gap) => gap.blockId)).toEqual(
      split[1].map((block) => block.blockId),
    );
    expect(left.existingClaims.map((claim) => claim.blockId)).toEqual(
      split[0].map((block) => block.blockId),
    );
    expect(right.priorReferences.map((reference) => reference.blockId)).toEqual(
      split[1].map((block) => block.blockId),
    );
    const leftGapIds = left.referentGaps.map((gap) => gap.gapId);
    const rightGapIds = right.referentGaps.map((gap) => gap.gapId);
    expect(
      gapResolutionIdsAreComplete(leftGapIds, [...leftGapIds]),
    ).toBe(true);
    expect(
      gapResolutionIdsAreComplete(rightGapIds, [...rightGapIds]),
    ).toBe(true);
    expect(
      gapResolutionIdsAreComplete(leftGapIds, [
        ...leftGapIds,
        ...rightGapIds,
      ]),
    ).toBe(false);
  });

  it("does not split one evidence block across its bounded work item", () => {
    const blocks = [
      {
        blockId: "chapter-4:block-5",
        kind: "paragraph" as const,
        text: `${"left ".repeat(80)}${"right ".repeat(80)}`,
      },
    ];
    const split = splitExtractionTargetBlocks(blocks);
    expect(split).not.toBeNull();
    if (!split) return;

    expect(
      partitionExtractionRequestForSplit(
        {
          targetBlocks: blocks,
          referentGaps: [
            {
              gapId: "referent:chapter-4:block-5",
              blockId: "chapter-4:block-5",
            },
          ],
        },
        split,
      ),
    ).toBeNull();
  });

  it("subdivides only a repeatedly exhausted bounded response", () => {
    expect(
      isAdaptiveExtractionFailure(
        new Error("OLLAMA_STRUCTURED_OUTPUT_BUDGET_EXHAUSTED"),
      ),
    ).toBe(true);
    expect(
      isAdaptiveExtractionFailure(
        new Error("OLLAMA_STRUCTURED_JSON_INVALID"),
      ),
    ).toBe(false);
    expect(
      isAdaptiveExtractionFailure(
        new Error(
          "OLLAMA_STRUCTURED_SCHEMA_INVALID:ROOT:INVALID_TYPE",
        ),
      ),
    ).toBe(false);
    expect(
      isAdaptiveExtractionFailure(
        new Error("OLLAMA_REQUEST_FAILED"),
      ),
    ).toBe(false);
  });
});

describe("current-chapter entity canonicalization", () => {
  it("maps dense claim-stage references back to frozen source-local refs", () => {
    const output: ExtractionOutput = {
      entities: [],
      aliases: [],
      observations: [
        {
          candidateId: "observation:feysac",
          entityRef: "current:1",
          readerText:
            "The Feysac language is considered the source of all languages.",
          importance: "context",
          epistemicStatus: "observed",
          confidence: 1,
          blockId: "chapter-1:block-1",
          evidenceQuote: "Feysac language",
        },
      ],
      relationships: [
        {
          candidateId: "relationship:learned",
          subjectRef: "current:0",
          predicate: "learned",
          objectRef: "current:1",
          readerText: "Klein Moretti learned the Feysac language.",
          importance: "context",
          epistemicStatus: "observed",
          confidence: 1,
          blockId: "chapter-1:block-1",
          evidenceQuote: "Klein had learned the Feysac language",
        },
      ],
      details: [],
    };

    expect(
      remapExtractionReferences(
        output,
        new Map([
          ["current:0", "new:c0:klein-moretti"],
          ["current:1", "new:c1:feysac-language"],
        ]),
      ),
    ).toMatchObject({
      observations: [
        { entityRef: "new:c1:feysac-language" },
      ],
      relationships: [
        {
          subjectRef: "new:c0:klein-moretti",
          objectRef: "new:c1:feysac-language",
        },
      ],
    });
  });

  it("presents prior claims to recall through the same opaque registry handle", () => {
    const output: ExtractionOutput = {
      entities: [],
      aliases: [],
      observations: [{
        candidateId: "observation:prior-klein",
        entityRef: "prior:0",
        readerText: "Klein Moretti woke in the room.",
        importance: "context",
        epistemicStatus: "observed",
        confidence: 1,
        ...evidence,
      }],
      relationships: [],
      details: [],
    };

    expect(
      claimsForModelRecall(
        output,
        new Map([["prior:0", "current:0"]]),
      ),
    ).toEqual([
      expect.objectContaining({ entityRef: "current:0" }),
    ]);
  });

  it("keeps an entity corroborated by primary and recall passes", () => {
    const quote = "Klein Moretti woke beside the desk.";
    const output: ExtractionOutput = {
      entities: [
        {
          candidateId: "primary:klein",
          ref: "new:klein-moretti",
          preferredName: "Klein Moretti",
          kind: "person",
          blockId: "chapter-1:block-1",
          evidenceQuote: "Klein Moretti",
        },
        {
          candidateId: "recall:klein",
          ref: "new:klein-moretti",
          preferredName: "Klein Moretti",
          kind: "person",
          blockId: "chapter-1:block-1",
          evidenceQuote: "Klein Moretti",
        },
      ],
      aliases: [],
      observations: [
        {
          candidateId: "observation:klein-woke",
          entityRef: "new:klein-moretti",
          readerText: "Klein Moretti woke beside the desk.",
          importance: "context",
          epistemicStatus: "observed",
          confidence: 1,
          blockId: "chapter-1:block-1",
          evidenceQuote: quote,
        },
      ],
      relationships: [],
      details: [],
    };
    const filtered = filterIndependentEntityDiscoveries(
      output,
      [
        {
          id: "chapter-1:block-1",
          order: 0,
          kind: "paragraph",
          text: quote,
          startCodePoint: 0,
          endCodePoint: quote.length,
        },
      ],
      { mayReference: () => false } as unknown as Historian,
    );

    expect(filtered.output.entities).toHaveLength(1);
    expect(filtered.output.entities[0]?.preferredName).toBe("Klein Moretti");
    expect(filtered.output.observations).toHaveLength(1);
    expect(filtered.rejectedCount).toBe(1);
  });

  it("rejects an invalid discovery without string-rewiring its claims", () => {
    const quote = "Klein Moretti lives in Lantern Kingdom.";
    const output: ExtractionOutput = {
      entities: [
        {
          candidateId: "primary:kingdom",
          ref: "new:kingdom-primary",
          preferredName: "Lantern Kingdom",
          kind: "place",
          blockId: "wrong-block",
          evidenceQuote: "Lantern Kingdom",
        },
        {
          candidateId: "recall:kingdom",
          ref: "new:kingdom-recall",
          preferredName: "Lantern Kingdom",
          kind: "place",
          blockId: "chapter-1:block-1",
          evidenceQuote: "Lantern Kingdom",
        },
      ],
      aliases: [],
      observations: [
        {
          candidateId: "observation:kingdom",
          entityRef: "new:kingdom-primary",
          readerText: "Lantern Kingdom is where Klein Moretti lives.",
          importance: "notable",
          epistemicStatus: "confirmed",
          confidence: 1,
          blockId: "chapter-1:block-1",
          evidenceQuote: quote,
        },
      ],
      relationships: [],
      details: [],
    };
    const filtered = filterIndependentEntityDiscoveries(
      output,
      [
        {
          id: "chapter-1:block-1",
          order: 0,
          kind: "paragraph",
          text: quote,
          startCodePoint: 0,
          endCodePoint: quote.length,
        },
      ],
      { mayReference: () => false } as unknown as Historian,
    );

    expect(filtered.output.entities).toEqual([
      expect.objectContaining({
        candidateId: "recall:kingdom",
        ref: "new:kingdom-recall",
      }),
    ]);
    expect(filtered.output.observations).toEqual([]);
  });

  it("merges a wider and narrower quote of the same source occurrence", () => {
    // The ch5 shape: a primary pass quoted "the Hall family" and a recall
    // pass quoted "Hall family" at the same occurrence — one occurrence, one
    // referent, one entity.
    const text =
      "Their fortunes rose after the Hall family took over the docks.";
    const output: ExtractionOutput = {
      entities: [
        {
          candidateId: "primary:hall",
          ref: "new:hall-primary",
          preferredName: "Hall family",
          kind: "organization",
          blockId: "chapter-5:block-86",
          evidenceQuote: "the Hall family",
        },
        {
          candidateId: "recall:hall",
          ref: "new:hall-recall",
          preferredName: "Hall family",
          kind: "organization",
          blockId: "chapter-5:block-86",
          evidenceQuote: "Hall family",
        },
      ],
      aliases: [],
      observations: [
        {
          candidateId: "observation:hall-docks",
          entityRef: "new:hall-recall",
          readerText: "The Hall family took over the docks.",
          importance: "notable",
          epistemicStatus: "observed",
          confidence: 1,
          blockId: "chapter-5:block-86",
          evidenceQuote: "the Hall family took over the docks",
        },
      ],
      relationships: [],
      details: [],
    };

    const filtered = filterIndependentEntityDiscoveries(
      output,
      [
        {
          id: "chapter-5:block-86",
          order: 0,
          kind: "paragraph",
          text,
          startCodePoint: 0,
          endCodePoint: text.length,
        },
      ],
      { mayReference: () => false } as unknown as Historian,
    );

    expect(filtered.output.entities).toEqual([
      expect.objectContaining({
        ref: "new:hall-primary",
        evidenceQuote: "the Hall family",
      }),
    ]);
    expect(filtered.output.observations).toEqual([
      expect.objectContaining({ entityRef: "new:hall-primary" }),
    ]);
  });

  it("keeps two distinct occurrences of the same name separate", () => {
    // Neither quote contains the other: potentially two referents sharing a
    // name, which only the semantic resolver may unify.
    const text =
      "Old Hall family land bordered the river. The new Hall family estate stood apart.";
    const block = {
      id: "chapter-5:block-90",
      order: 0,
      kind: "paragraph" as const,
      text,
      startCodePoint: 0,
      endCodePoint: text.length,
    };
    const entity = (suffix: string, evidenceQuote: string) => ({
      candidateId: `primary:hall-${suffix}`,
      ref: `new:hall-${suffix}`,
      preferredName: "Hall family",
      kind: "organization" as const,
      blockId: block.id,
      evidenceQuote,
    });
    const merged = mergeExactCurrentChapterEntities(
      {
        entities: [
          entity("river", "Old Hall family land"),
          entity("estate", "new Hall family estate"),
        ],
        aliases: [],
        observations: [],
        relationships: [],
        details: [],
      },
      undefined,
      [block],
    );

    expect(merged.entities).toHaveLength(2);
  });

  it("does not widen a containment merge across ambiguous occurrences", () => {
    // "Hall family" appears twice, so the narrow quote cannot be pinned to
    // one occurrence — no merge without a mechanical same-occurrence proof.
    const text =
      "the Hall family prospered while a lesser Hall family faded.";
    const block = {
      id: "chapter-5:block-91",
      order: 0,
      kind: "paragraph" as const,
      text,
      startCodePoint: 0,
      endCodePoint: text.length,
    };
    const merged = mergeExactCurrentChapterEntities(
      {
        entities: [
          {
            candidateId: "primary:hall",
            ref: "new:hall-primary",
            preferredName: "Hall family",
            kind: "organization",
            blockId: block.id,
            evidenceQuote: "the Hall family prospered",
          },
          {
            candidateId: "recall:hall",
            ref: "new:hall-recall",
            preferredName: "Hall family",
            kind: "organization",
            blockId: block.id,
            evidenceQuote: "Hall family",
          },
        ],
        aliases: [],
        observations: [],
        relationships: [],
        details: [],
      },
      undefined,
      [block],
    );

    expect(merged.entities).toHaveLength(2);
  });

  it("keeps a contextual relational name when the source uses a pronoun", () => {
    const quote =
      "Their father was a sergeant in the Imperial Army and died during a colonial conflict.";
    const output: ExtractionOutput = {
      entities: [
        {
          candidateId: "entity:mara-father",
          ref: "new:mara-father",
          preferredName: "Mara's father",
          kind: "person",
          blockId: "chapter-1:block-1",
          evidenceQuote: "Their father",
        },
      ],
      aliases: [],
      observations: [
        {
          candidateId: "observation:mara-father-service",
          entityRef: "new:mara-father",
          readerText:
            "Mara's father served as an Imperial Army sergeant and died during a colonial conflict.",
          importance: "notable",
          epistemicStatus: "confirmed",
          confidence: 1,
          blockId: "chapter-1:block-1",
          evidenceQuote: quote,
        },
      ],
      relationships: [],
      details: [],
    };

    const filtered = filterIndependentEntityDiscoveries(
      output,
      [
        {
          id: "chapter-1:block-1",
          order: 0,
          kind: "paragraph",
          text: quote,
          startCodePoint: 0,
          endCodePoint: quote.length,
        },
      ],
      { mayReference: () => false } as unknown as Historian,
    );

    expect(filtered.output.entities).toEqual([
      expect.objectContaining({
        preferredName: "Mara's father",
      }),
    ]);
    expect(filtered.output.observations).toHaveLength(1);
  });

  it("recovers a misspelled entity evidence pointer from its exact unique source name", () => {
    const quote =
      "Roselle Gustav established the modern Intis Republic.";
    const output: ExtractionOutput = {
      entities: [
        {
          candidateId: "entity:roselle-gustav",
          ref: "new:roselle-gustav",
          preferredName: "Roselle Gustav",
          kind: "person",
          blockId: "chapter-4:block-1",
          evidenceQuote: "Roselleg Gustav",
        },
      ],
      aliases: [],
      observations: [],
      relationships: [],
      details: [],
    };

    const filtered = filterIndependentEntityDiscoveries(
      output,
      [
        {
          id: "chapter-4:block-1",
          order: 0,
          kind: "paragraph",
          text: quote,
          startCodePoint: 0,
          endCodePoint: quote.length,
        },
      ],
      { mayReference: () => false } as unknown as Historian,
    );

    expect(filtered.output.entities).toEqual([
      expect.objectContaining({
        preferredName: "Roselle Gustav",
        evidenceQuote: "Roselle Gustav",
      }),
    ]);
    expect(filtered.rejectedCount).toBe(0);
  });

  it("repairs evidence before merging corroborated entity passes", () => {
    const introduction =
      "The Intis Republic's Consul was Roselle Gustav.";
    const title =
      "He became the self-proclaimed Emperor Caesar.";
    const output: ExtractionOutput = {
      entities: [
        {
          candidateId: "entity:primary:roselle-gustav",
          ref: "new:roselle-gustav",
          preferredName: "Roselle Gustav",
          kind: "person",
          blockId: "chapter-4:block-1",
          evidenceQuote: "Roselle Gustav",
        },
        {
          candidateId: "entity:recall:roselle-gustav",
          ref: "new:roselle-gustav",
          preferredName: "Roselle Gustav",
          kind: "person",
          blockId: "chapter-4:block-1",
          evidenceQuote: "Roselleg Gustav",
        },
        {
          candidateId: "entity:recall:emperor-caesar",
          ref: "new:emperor-caesar",
          preferredName: "Emperor Caesar",
          kind: "person",
          blockId: "chapter-4:block-2",
          evidenceQuote: "Emperor Caesar",
        },
      ],
      aliases: [
        {
          candidateId: "alias:primary:emperor-caesar",
          entityRef: "new:roselle-gustav",
          name: "Emperor Caesar",
          nameKind: "title",
          blockId: "chapter-4:block-2",
          evidenceQuote: "Emperors Caesar",
        },
        {
          candidateId: "alias:recall:emperor-caesar",
          entityRef: "new:roselle-gustav",
          name: "Emperor Caesar",
          nameKind: "title",
          blockId: "chapter-4:block-2",
          evidenceQuote: "Emperor Caesar",
        },
      ],
      observations: [],
      relationships: [],
      details: [],
    };
    const block = (id: string, order: number, text: string) => ({
      id,
      order,
      kind: "paragraph" as const,
      text,
      startCodePoint: 0,
      endCodePoint: text.length,
    });

    const filtered = filterIndependentEntityDiscoveries(
      output,
      [
        block("chapter-4:block-1", 0, introduction),
        block("chapter-4:block-2", 1, title),
      ],
      { mayReference: () => false } as unknown as Historian,
    );

    expect(filtered.output.entities).toEqual([
      expect.objectContaining({
        candidateId: "entity:primary:roselle-gustav",
        preferredName: "Roselle Gustav",
        evidenceQuote: "Roselle Gustav",
      }),
      expect.objectContaining({
        candidateId: "entity:recall:emperor-caesar",
        preferredName: "Emperor Caesar",
      }),
    ]);
    expect(filtered.output.aliases).toEqual([
      expect.objectContaining({
        candidateId: "alias:primary:emperor-caesar",
        entityRef: "new:roselle-gustav",
        name: "Emperor Caesar",
        evidenceQuote: "Emperor Caesar",
      }),
    ]);
    expect(filtered.rejectedCount).toBe(2);
  });

  it("does not recover name evidence from an absent or repeated designation", () => {
    const repeated =
      "Roselle Gustav wrote a diary. Roselle Gustav changed Intis.";
    const absent = "The emperor changed Intis.";
    const output = (blockId: string): ExtractionOutput => ({
      entities: [
        {
          candidateId: `entity:${blockId}`,
          ref: `new:${blockId}`,
          preferredName: "Roselle Gustav",
          kind: "person",
          blockId,
          evidenceQuote: "Roselleg Gustav",
        },
      ],
      aliases: [],
      observations: [],
      relationships: [],
      details: [],
    });
    const block = (id: string, text: string) => ({
      id,
      order: 0,
      kind: "paragraph" as const,
      text,
      startCodePoint: 0,
      endCodePoint: text.length,
    });

    expect(
      filterIndependentEntityDiscoveries(
        output("repeated"),
        [block("repeated", repeated)],
        { mayReference: () => false } as unknown as Historian,
      ).output.entities,
    ).toEqual([]);
    expect(
      filterIndependentEntityDiscoveries(
        output("absent"),
        [block("absent", absent)],
        { mayReference: () => false } as unknown as Historian,
      ).output.entities,
    ).toEqual([]);
  });

  it("merges exact names across extraction windows and kind guesses", () => {
    const output: ExtractionOutput = {
      entities: [
        {
          candidateId: "entity:unknown",
          ref: "new:ritual-unknown",
          preferredName: "luck enhancement ritual",
          kind: "unknown",
          ...evidence,
        },
        {
          candidateId: "entity:ritual",
          ref: "new:ritual-specific",
          preferredName: " Luck   Enhancement Ritual ",
          kind: "ritual",
          ...evidence,
        },
      ],
      aliases: [],
      observations: [
        {
          candidateId: "observation:1",
          entityRef: "new:ritual-unknown",
          readerText:
            "The luck enhancement ritual may be connected to Zhou Mingrui's situation.",
          importance: "notable",
          epistemicStatus: "deduced",
          confidence: 1,
          ...evidence,
        },
      ],
      relationships: [
        {
          candidateId: "relationship:duplicate-artifact",
          subjectRef: "new:ritual-unknown",
          predicate: "associated_with",
          objectRef: "new:ritual-specific",
          readerText:
            "Two duplicate ritual records were incorrectly connected.",
          importance: "context",
          epistemicStatus: "observed",
          confidence: 1,
          ...evidence,
        },
      ],
      details: [
        {
          candidateId: "detail:1",
          subjectRef: "new:ritual-specific",
          relatedRef: null,
          detailKind: "ritual_step",
          position: 1,
          amount: null,
          unit: null,
          readerText:
            "The luck enhancement ritual begins with a spoken invocation.",
          importance: "notable",
          epistemicStatus: "observed",
          confidence: 1,
          ...evidence,
        },
      ],
    };

    const merged = mergeExactCurrentChapterEntities(output);

    expect(merged.entities).toHaveLength(1);
    expect(merged.entities[0]).toMatchObject({
      ref: "new:ritual-specific",
      kind: "ritual",
    });
    expect(merged.observations[0]?.entityRef).toBe(
      "new:ritual-specific",
    );
    expect(merged.details[0]?.subjectRef).toBe(
      "new:ritual-specific",
    );
    expect(merged.relationships).toEqual([]);
  });

  it("keeps a corroborated entity but removes conflicting kind guesses", () => {
    const output: ExtractionOutput = {
      entities: [
        {
          candidateId: "primary:kingdom",
          ref: "new:kingdom-primary",
          preferredName: "Lantern Kingdom",
          kind: "organization",
          ...evidence,
        },
        {
          candidateId: "recall:kingdom",
          ref: "new:kingdom-recall",
          preferredName: "Lantern Kingdom",
          kind: "place",
          ...evidence,
        },
      ],
      aliases: [],
      observations: [],
      relationships: [],
      details: [],
    };

    expect(mergeExactCurrentChapterEntities(output).entities).toEqual([
      expect.objectContaining({
        preferredName: "Lantern Kingdom",
        kind: "unknown",
      }),
    ]);
  });

  it("keeps identical names from different source occurrences separate", () => {
    const output: ExtractionOutput = {
      entities: [
        {
          candidateId: "entity:naya-1",
          ref: "new:naya-1",
          preferredName: "Naya",
          kind: "person",
          blockId: "chapter-1:block-1",
          evidenceQuote: "Naya entered the room.",
        },
        {
          candidateId: "entity:naya-2",
          ref: "new:naya-2",
          preferredName: "Naya",
          kind: "person",
          blockId: "chapter-1:block-2",
          evidenceQuote: "Naya opened the door.",
        },
      ],
      aliases: [],
      observations: [],
      relationships: [],
      details: [],
    };

    expect(mergeExactCurrentChapterEntities(output).entities).toHaveLength(2);
  });

  it("drops an alias identical to the preferred name", () => {
    const output: ExtractionOutput = {
      entities: [
        {
          candidateId: "entity:benson",
          ref: "new:benson",
          preferredName: "Benson",
          kind: "person",
          nameKind: "name",
          ...evidence,
        },
      ],
      aliases: [
        {
          candidateId: "alias:benson",
          entityRef: "new:benson",
          name: " Benson ",
          nameKind: "name",
          ...evidence,
        },
      ],
      observations: [],
      relationships: [],
      details: [],
    };

    expect(mergeExactCurrentChapterEntities(output).aliases).toEqual([]);
  });

  it("keeps a same-text designation when it upgrades the heading kind", () => {
    const output: ExtractionOutput = {
      entities: [
        {
          candidateId: "entity:klein-provisional",
          ref: "new:klein",
          preferredName: "Klein Moretti",
          kind: "person",
          nameKind: "provisional",
          ...evidence,
        },
      ],
      aliases: [
        {
          candidateId: "alias:klein-name",
          entityRef: "new:klein",
          name: "Klein Moretti",
          nameKind: "name",
          ...evidence,
        },
      ],
      observations: [],
      relationships: [],
      details: [],
    };

    expect(
      mergeExactCurrentChapterEntities(output).aliases,
    ).toEqual([
      expect.objectContaining({
        entityRef: "new:klein",
        name: "Klein Moretti",
        nameKind: "name",
      }),
    ]);
  });

  it("does not treat a descriptive modifier as identity proof", () => {
    const output: ExtractionOutput = {
      entities: [
        {
          candidateId: "entity:desk",
          ref: "new:desk",
          preferredName: "desk",
          kind: "other",
          ...evidence,
        },
        {
          candidateId: "entity:wooden-desk",
          ref: "new:wooden-desk",
          preferredName: "wooden desk",
          kind: "other",
          ...evidence,
        },
      ],
      aliases: [],
      observations: [
        {
          candidateId: "observation:wooden-desk",
          entityRef: "new:wooden-desk",
          readerText: "The wooden desk stands in front of him.",
          importance: "context",
          epistemicStatus: "observed",
          confidence: 1,
          ...evidence,
        },
      ],
      relationships: [],
      details: [],
    };

    const merged = mergeExactCurrentChapterEntities(output);

    expect(merged.entities).toHaveLength(2);
    expect(merged.observations[0]?.entityRef).toBe(
      "new:wooden-desk",
    );
    expect(merged.aliases).toEqual([]);
  });
});

describe("heading paratext guard", () => {
  const heading = {
    id: "chapter-42:block-0",
    order: 0,
    kind: "heading" as const,
    text: "Chapter 42: Butler Klee",
    startCodePoint: 0,
    endCodePoint: 23,
  };
  const bodyText = "My name is Klee, a butler of the manor.";
  const body = {
    id: "chapter-42:block-62",
    order: 1,
    kind: "paragraph" as const,
    text: bodyText,
    startCodePoint: 23,
    endCodePoint: 23 + bodyText.length,
  };

  it("routes heading blocks into chunk context, never target", () => {
    const chunks = chunkBlocks([heading, body], true);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.target.map((block) => block.id)).toEqual([
      body.id,
    ]);
    // The heading text stays visible as continuity context.
    expect(chunks[0]?.context.map((block) => block.id)).toEqual([
      heading.id,
    ]);
  });

  it("keeps headings as ordinary targets when the guard is off", () => {
    const chunks = chunkBlocks([heading, body], false);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.target.map((block) => block.id)).toEqual([
      heading.id,
      body.id,
    ]);
    expect(chunks[0]?.context).toEqual([]);
  });

  it("yields no entity candidates targeting a heading while body candidates survive", () => {
    // A candidate citing the context-only heading block is deterministically
    // rejected (non-target citation); the body introduction stands alone, so
    // no titles-only entity can become the canonical resolver target.
    const [chunk] = chunkBlocks([heading, body], true);
    const output: ExtractionOutput = {
      entities: [
        {
          candidateId: "primary:klee-heading",
          ref: "new:klee-heading",
          preferredName: "Klee",
          kind: "person",
          blockId: heading.id,
          evidenceQuote: "Butler Klee",
        },
        {
          candidateId: "primary:klee",
          ref: "new:klee",
          preferredName: "Klee",
          kind: "person",
          blockId: body.id,
          evidenceQuote: "My name is Klee",
        },
      ],
      aliases: [],
      observations: [],
      relationships: [],
      details: [],
    };

    const filtered = filterIndependentEntityDiscoveries(
      output,
      chunk?.target ?? [],
      { mayReference: () => false } as unknown as Historian,
    );

    expect(filtered.output.entities).toEqual([
      expect.objectContaining({ ref: "new:klee" }),
    ]);
    expect(filtered.rejectedCount).toBe(1);
  });
});

describe("resolved relationship identity", () => {
  const selfRelationship: ExtractionOutput["relationships"][number] = {
    candidateId: "relationship:self",
    subjectRef: "new:captain",
    predicate: "adopted_title",
    objectRef: "new:captain",
    readerText: "Mara adopted the title Captain.",
    importance: "notable",
    epistemicStatus: "claimed",
    confidence: 0.7,
    blockId: "b1",
    evidenceQuote: "Mara adopted the title Captain.",
  };
  const proposals = (
    relationships: ExtractionOutput["relationships"],
  ): ExtractionOutput => ({ entities: [], aliases: [], observations: [], relationships, details: [] });

  it("routes exact new and prior self refs without losing or accepting the fact", () => {
    const prior = { ...selfRelationship, candidateId: "relationship:prior", subjectRef: "prior:0", objectRef: "prior:0" };
    const output = proposals([selfRelationship, prior]);
    const original = structuredClone(output);
    const prepared = prepareSelfRelationshipsForReview(output, () => undefined);
    const { subjectRef, objectRef: _objectRef, predicate: _predicate, ...annotation } = selfRelationship;

    expect(prepared.relationships).toEqual([]);
    expect(prepared.observations).toEqual([
      { ...annotation, entityRef: subjectRef },
      { ...annotation, candidateId: prior.candidateId, entityRef: prior.subjectRef },
    ]);
    expect(output).toEqual(original);
  });

  it("routes distinct prior receipts only when they resolve to the exact same ID", () => {
    const same = { ...selfRelationship, subjectRef: "prior:0", objectRef: "prior:7" };
    const distinct = { ...same, candidateId: "relationship:distinct", objectRef: "prior:8" };
    const unknown = { ...same, candidateId: "relationship:unknown", objectRef: "prior:missing" };
    const resolved = new Map([["prior:0", "entity-a"], ["prior:7", "entity-a"], ["prior:8", "entity-b"]]);
    const prepared = prepareSelfRelationshipsForReview(proposals([same, distinct, unknown]), (ref) => resolved.get(ref));

    expect(prepared.observations).toEqual([expect.objectContaining({ candidateId: same.candidateId, entityRef: same.subjectRef })]);
    expect(prepared.relationships).toEqual([distinct, unknown]);
  });

  it("uses frozen alias bindings without inferring identity from names or prose", () => {
    const aliasEdge = { ...selfRelationship, subjectRef: "claim:person", objectRef: "claim:title" };
    const frozen = remapExtractionReferences(proposals([aliasEdge]), new Map([
      ["claim:person", "new:captain"], ["claim:title", "new:captain"],
    ]));
    const prepared = prepareSelfRelationshipsForReview(frozen, () => undefined);
    expect(prepared.observations).toEqual([expect.objectContaining({ candidateId: aliasEdge.candidateId, entityRef: "new:captain", readerText: aliasEdge.readerText })]);

    // Even identical reader wording cannot route distinct frozen objects.
    const distinct = { ...selfRelationship, objectRef: "new:other-captain" };
    expect(prepareSelfRelationshipsForReview(proposals([distinct]), () => undefined)).toEqual(proposals([distinct]));
  });

  it("keeps the database's explicit self predicates on both new and prior objects", () => {
    const relationships = ["same_as", "self_reference"].flatMap((predicate) => [
      { ...selfRelationship, candidateId: `new:${predicate}`, predicate },
      { ...selfRelationship, candidateId: `prior:${predicate}`, predicate, subjectRef: "prior:0", objectRef: "prior:7" },
    ]);
    const output = proposals(relationships);
    expect(prepareSelfRelationshipsForReview(output, () => "entity-a")).toEqual(output);
  });

  it("preserves existing candidates and restores the exact legacy filter when disabled", () => {
    const prior = { ...selfRelationship, candidateId: "relationship:prior", subjectRef: "prior:0", objectRef: "prior:7" };
    const output: ExtractionOutput = {
      ...proposals([selfRelationship, prior]),
      observations: [{ candidateId: "observation:existing", entityRef: "new:captain", readerText: "Mara entered.", importance: "context", epistemicStatus: "observed", confidence: 1, ...evidence }],
    };
    const resolved = (ref: string) => ref.startsWith("prior:") ? "entity-a" : undefined;
    const prepared = prepareSelfRelationshipsForReview(output, resolved);
    expect(prepared.observations[0]).toEqual(output.observations[0]);
    expect(prepared.observations.map((candidate) => candidate.candidateId)).toEqual(["observation:existing", selfRelationship.candidateId, prior.candidateId]);
    expect(prepareSelfRelationshipsForReview(output, resolved, false)).toEqual(filterResolvedSelfRelationships(output, resolved));
    expect(prepareSelfRelationshipsForReview(output, resolved, false).relationships).toEqual([selfRelationship]);
  });

  it("drops a self-edge expressed through two historian receipts", () => {
    const output: ExtractionOutput = {
      entities: [],
      aliases: [],
      observations: [],
      relationships: [
        {
          candidateId: "relationship:self",
          subjectRef: "prior:0",
          predicate: "observed",
          objectRef: "prior:7",
          readerText: "The two references resolve to the same topic.",
          importance: "context",
          epistemicStatus: "observed",
          confidence: 1,
          ...evidence,
        },
        {
          candidateId: "relationship:distinct",
          subjectRef: "prior:0",
          predicate: "observed",
          objectRef: "prior:8",
          readerText: "The references resolve to different topics.",
          importance: "context",
          epistemicStatus: "observed",
          confidence: 1,
          ...evidence,
        },
      ],
      details: [],
    };
    const resolved = new Map([
      ["prior:0", "entity-a"],
      ["prior:7", "entity-a"],
      ["prior:8", "entity-b"],
    ]);

    const filtered = filterResolvedSelfRelationships(
      output,
      (reference) => resolved.get(reference),
    );

    expect(filtered.relationships.map((item) => item.candidateId)).toEqual([
      "relationship:distinct",
    ]);
  });
});

describe("tolerant local reference repair", () => {
  it("keeps grounded new entities when Gemma returns null refs", () => {
    const normalized = normalizeWireOutput({
      entities: [
        {
          candidateId: "gas_meter_1",
          ref: null,
          preferredName: "gas meter",
          kind: "item",
          blockId: "b21",
          evidenceQuote: "This was a gas meter!",
        },
      ],
      aliases: [],
      observations: [],
      relationships: [],
      details: [],
    });

    expect(normalized.output.entities[0]).toMatchObject({
      candidateId: "gas_meter_1",
      ref: "new:auto:gas_meter_1",
      preferredName: "gas meter",
    });
    expect(normalized.rejectedCount).toBe(0);
  });

  it("binds a null alias ref to its same-name new entity", () => {
    const normalized = normalizeWireOutput({
      entities: [
        {
          candidateId: "benson",
          ref: null,
          preferredName: "Benson",
          kind: "person",
          blockId: "b14",
          evidenceQuote: "Benson",
        },
      ],
      aliases: [
        {
          candidateId: "benson-alias",
          entityRef: null,
          name: "Benson",
          nameKind: "name",
          blockId: "b14",
          evidenceQuote: "Benson",
        },
      ],
      observations: [],
      relationships: [],
      details: [],
    });

    expect(normalized.output.aliases[0]?.entityRef).toBe(
      "new:auto:benson",
    );
  });

  it("maps an alias target candidate ID to the entity's declared ref", () => {
    const normalized = normalizeWireOutput({
      entities: [
        {
          candidateId: "entity:roselle-gustav",
          ref: "new:roselle-gustav",
          preferredName: "Roselle Gustav",
          kind: "person",
          blockId: "b90",
          evidenceQuote: "Roselle Gustav",
        },
      ],
      aliases: [
        {
          candidateId: "entity:emperor-caesar",
          entityRef: "entity:roselle-gustav",
          name: "Emperor Caesar",
          nameKind: "title",
          blockId: "b92",
          evidenceQuote: "Emperor Caesar",
        },
      ],
      observations: [],
      relationships: [],
      details: [],
    });

    expect(normalized.output.aliases).toEqual([
      expect.objectContaining({
        entityRef: "new:roselle-gustav",
        name: "Emperor Caesar",
        nameKind: "title",
      }),
    ]);
    expect(normalized.rejectedCount).toBe(0);
  });

  it("accepts only same-packet entity targets for legacy inventory aliases", () => {
    const entities = [{
      candidateId: "entity:klein",
      ref: "new:klein",
    }];
    expect(sourceLocalAliasTargetsAreSupplied({
      entities,
      aliases: [
        { entityRef: "new:klein" },
        { entityRef: "entity:klein" },
      ],
    })).toBe(true);
    expect(sourceLocalAliasTargetsAreSupplied({
      entities,
      aliases: [{ entityRef: "prior:unseen" }],
    })).toBe(false);
  });

  it("promotes every legacy alias to an independently reviewed referent", () => {
    const promoted = promoteInventoryDesignationsToReferents({
      entities: [{
        candidateId: "entity:klein",
        ref: "new:klein",
        preferredName: "Klein Moretti",
        kind: "person",
        nameKind: "name",
        blockId: "b14",
        evidenceQuote: "Klein Moretti",
      }],
      aliases: [{
        candidateId: "alias:benson",
        entityRef: "new:klein",
        name: "Benson",
        nameKind: "name",
        blockId: "b14",
        evidenceQuote: "Benson",
      }],
      observations: [],
      relationships: [],
      details: [],
    });

    expect(promoted.aliases).toEqual([]);
    expect(promoted.entities).toHaveLength(2);
    expect(promoted.entities[1]).toMatchObject({
      candidateId: "alias:benson:designation",
      preferredName: "Benson",
      kind: "unknown",
      nameKind: "name",
      blockId: "b14",
      evidenceQuote: "Benson",
    });
    expect(promoted.entities[1]?.ref).toMatch(
      /^new:designation-[a-f0-9]{20}$/u,
    );
    expect(promoted.entities[1]?.ref).not.toBe("new:klein");
  });

  it("preserves candidate references through phase and wire namespacing", () => {
    const namespaced = namespaceSplitCandidates(
      {
        entities: [
          {
            candidateId: "entity:roselle-gustav",
            ref: "new:roselle-gustav",
            preferredName: "Roselle Gustav",
            kind: "person",
            blockId: "b90",
            evidenceQuote: "Roselle Gustav",
          },
        ],
        aliases: [
          {
            candidateId: "entity:emperor-caesar",
            entityRef: "entity:roselle-gustav",
            name: "Emperor Caesar",
            nameKind: "title",
            blockId: "b92",
            evidenceQuote: "Emperor Caesar",
          },
        ],
      },
      "recall",
    );
    const parsed = tolerantEntityAliasOutputSchema.parse(namespaced);
    const normalized = normalizeEntityAliasWireOutput(parsed);

    expect(normalized.output.entities[0]).toMatchObject({
      candidateId: "entity:recall:entity:roselle-gustav",
      ref: "new:recall:roselle-gustav",
    });
    expect(normalized.output.aliases[0]).toMatchObject({
      candidateId: "alias:recall:entity:emperor-caesar",
      entityRef: "new:recall:roselle-gustav",
      name: "Emperor Caesar",
    });
    expect(normalized.rejectedCount).toBe(0);
  });

  it("repairs only structural ref formatting, never semantic ownership", () => {
    const normalized = normalizeWireOutput(
      {
        entities: [],
        aliases: [],
        observations: [
          {
            candidateId: "obs:tingen",
            entityRef: "new:c2:auto:entity:new_tingen_city",
            readerText: "Tingen City contains an apartment.",
            importance: "context",
            epistemicStatus: "claimed",
            confidence: 1,
            ...evidence,
          },
          {
            candidateId: "obs:penny",
            entityRef: "prior:wrong",
            readerText:
              "The copper penny is the basic currency of the Loen Kingdom.",
            importance: "notable",
            epistemicStatus: "observed",
            confidence: 1,
            ...evidence,
          },
        ],
        relationships: [],
        details: [],
      },
      [
        {
          ref: "new:c2:auto:entity:new:tingen_city",
          preferredName: "Tingen City",
        },
        {
          ref: "new:c2:auto:entity:new:copper_penny",
          preferredName: "copper penny",
        },
        {
          ref: "prior:wrong",
          preferredName: "dressing mirror",
        },
      ],
    );

    expect(
      normalized.output.observations.map((item) => item.entityRef),
    ).toEqual([
      "new:c2:auto:entity:new:tingen_city",
      "prior:wrong",
    ]);
  });

  it("preserves exact refs supported by a shortened designation", () => {
    const normalized = normalizeWireOutput(
      {
        entities: [],
        aliases: [],
        observations: [],
        relationships: [
          {
            candidateId: "relationship:ritual-book",
            subjectRef: "current:ritual",
            predicate: "is_described_in",
            objectRef: "current:book",
            readerText:
              "The Orientation Ritual is described in the Field Manual.",
            importance: "notable",
            epistemicStatus: "confirmed",
            confidence: 1,
            ...evidence,
          },
        ],
        details: [],
      },
      [
        {
          ref: "current:ritual",
          preferredName: "Orientation Ritual",
        },
        {
          ref: "current:book",
          preferredName: "Field Manual of Lantern Orientation",
        },
      ],
    );

    expect(normalized.output.relationships[0]).toMatchObject({
      subjectRef: "current:ritual",
      objectRef: "current:book",
    });
  });
});

describe("reader-topic publication", () => {
  it("keeps typed owners and endpoints, not prose-only mentions", () => {
    const output: ExtractionOutput = {
      entities: [
        {
          candidateId: "entity:empty",
          ref: "new:empty",
          preferredName: "isolated noun",
          kind: "term",
          ...evidence,
        },
        {
          candidateId: "entity:explained",
          ref: "new:explained",
          preferredName: "gas meter",
          kind: "item",
          ...evidence,
        },
        {
          candidateId: "entity:related-only",
          ref: "new:related-only",
          preferredName: "siblings’ father",
          kind: "person",
          ...evidence,
        },
        {
          candidateId: "entity:language-related-only",
          ref: "new:language-related-only",
          preferredName: "Feysac",
          kind: "language",
          ...evidence,
        },
        {
          candidateId: "entity:contextual",
          ref: "new:contextual",
          preferredName: "Lantern Archive",
          kind: "organization",
          ...evidence,
        },
      ],
      aliases: [
        {
          candidateId: "alias:empty",
          entityRef: "new:empty",
          name: "empty alias",
          nameKind: "alias",
          ...evidence,
        },
      ],
      observations: [
        {
          candidateId: "observation:gas",
          entityRef: "new:explained",
          readerText:
            "The gas meter from the Lantern Archive contains exposed gears.",
          importance: "context",
          epistemicStatus: "observed",
          confidence: 1,
          ...evidence,
        },
      ],
      relationships: [],
      details: [
        {
          candidateId: "detail:watch-picture",
          subjectRef: "new:explained",
          relatedRef: "new:related-only",
          detailKind: "ownership",
          position: null,
          amount: null,
          unit: null,
          readerText:
            "The gas meter contains a picture of the siblings’ father.",
          importance: "context",
          epistemicStatus: "observed",
          confidence: 1,
          ...evidence,
        },
        {
          candidateId: "detail:language-origin",
          subjectRef: "new:explained",
          relatedRef: "new:language-related-only",
          detailKind: "definition",
          position: null,
          amount: null,
          unit: null,
          readerText:
            "The ancient language of Feysac is spoken on the Northern Continent.",
          importance: "context",
          epistemicStatus: "observed",
          confidence: 1,
          ...evidence,
        },
      ],
    };

    const pruned = pruneOrphanEntities(output);

    expect(pruned.entities.map((item) => item.ref)).toEqual([
      "new:explained",
      "new:related-only",
      "new:language-related-only",
    ]);
    expect(pruned.aliases).toEqual([]);
    expect(pruned.details[0]?.relatedRef).toBe("new:related-only");
    expect(pruned.details[1]?.relatedRef).toBe(
      "new:language-related-only",
    );
  });

  it("retains a properly-named entity with no surviving claims but prunes a bare provisional one", () => {
    const output = {
      entities: [
        {
          candidateId: "entity:named-god",
          ref: "new:named-god",
          preferredName: "Eternal Blazing Sun",
          kind: "deity" as const,
          nameKind: "name" as const,
          ...evidence,
        },
        {
          candidateId: "entity:provisional",
          ref: "new:provisional",
          preferredName: "the figure in the doorway",
          kind: "person" as const,
          nameKind: "provisional" as const,
          ...evidence,
        },
      ],
      aliases: [],
      observations: [],
      relationships: [],
      details: [],
    };

    const pruned = pruneOrphanEntities(output);

    // The named deity survives even with zero supporting claims (component
    // review accepted the name); the bare provisional referent is still pruned.
    expect(pruned.entities.map((item) => item.ref)).toEqual([
      "new:named-god",
    ]);
  });
});

describe("stripTerminalNamePunctuation", () => {
  it.each([
    // The two real corpus victims: sentence periods captured with the name.
    ["Sailor.", "Sailor"],
    ["Spectator.", "Spectator"],
    ["Sequence Nine.", "Sequence Nine"],
    ["Where is the ritual?", "Where is the ritual"],
    ["Klein Moretti,", "Klein Moretti"],
  ])("strips terminal punctuation: %s -> %s", (input, expected) => {
    expect(stripTerminalNamePunctuation(input)).toBe(expected);
  });

  it.each([
    "D.C.", // dotted initialism stays as captured
    "J.", // single-letter initial stays
    "Klein Moretti", // no terminal punctuation
    "Mr. Fool", // internal abbreviation period untouched
  ])("keeps %s unchanged", (input) => {
    expect(stripTerminalNamePunctuation(input)).toBe(input);
  });
});

describe("relationship edge demotion", () => {
  const wire = (relationship: Record<string, unknown>) => ({
    entities: [],
    aliases: [],
    details: [],
    observations: [],
    relationships: [relationship],
  });
  const bowEdge = {
    candidateId: "relationship:bow",
    subjectRef: "new:roselle",
    predicate: "made_to_bow_to",
    objectRef: "new:loen",
    readerText: "Roselle made several nations bow to the Intis Republic.",
    importance: "notable",
    epistemicStatus: "confirmed",
    blockId: "b1",
    evidenceQuote: "made the Loen Kingdom bow down to the Intis Republic",
  };

  it("demotes a matrix-fused causative edge to an observation on the subject", () => {
    // The corpus case: the edge is inverted (subject is the causer) and the
    // true target is not an endpoint — the fact survives as prose, the wrong
    // edge is never asserted.
    const normalized = normalizeWireOutput(wire(bowEdge));
    expect(normalized.output.relationships).toEqual([]);
    expect(normalized.output.observations).toHaveLength(1);
    expect(normalized.output.observations[0]).toMatchObject({
      entityRef: "new:roselle",
      readerText:
        "Roselle made several nations bow to the Intis Republic.",
    });
  });

  it("demotes a model-labeled episodic relationship (the model judges, code executes)", () => {
    const normalized = normalizeWireOutput(
      wire({ ...bowEdge, predicate: "walked_to", durability: "episodic" }),
    );
    expect(normalized.output.relationships).toEqual([]);
    expect(normalized.output.observations).toHaveLength(1);
  });

  it("keeps durable edges and honors the A/B flags", () => {
    expect(
      normalizeWireOutput(wire({ ...bowEdge, predicate: "is_brother_of" }))
        .output.relationships,
    ).toHaveLength(1);
    expect(
      normalizeWireOutput(wire(bowEdge), [], {
        demoteMatrixFusedRelationships: false,
      }).output.relationships,
    ).toHaveLength(1);
    expect(
      normalizeWireOutput(
        wire({ ...bowEdge, predicate: "walked_to", durability: "episodic" }),
        [],
        { demoteEpisodicRelationships: false },
      ).output.relationships,
    ).toHaveLength(1);
  });

  it("normalizes the durability label and accounts for demote-then-drop", () => {
    // A repair-path "Episodic " still demotes; any other value keeps the edge.
    expect(
      normalizeWireOutput(
        wire({ ...bowEdge, predicate: "walked_to", durability: " Episodic " }),
      ).output.relationships,
    ).toEqual([]);
    expect(
      normalizeWireOutput(
        wire({ ...bowEdge, predicate: "walked_to", durability: "weekly" }),
      ).output.relationships,
    ).toHaveLength(1);
    // A demoted record that fails observation validation is dropped and counted.
    const broken = normalizeWireOutput(
      wire({ ...bowEdge, readerText: null }),
    );
    expect(broken.output.relationships).toEqual([]);
    expect(broken.output.observations).toEqual([]);
    expect(broken.rejectedCount).toBe(1);
  });

  it("reports the demoted count for cross-protocol work-item accounting", () => {
    // The extraction_work_items_counts_valid constraint requires
    // acceptedCount <= candidateCount per protocol; a rerouted candidate must
    // move its count with it (live ch36 failure otherwise).
    expect(normalizeWireOutput(wire(bowEdge)).demotedRelationshipCount).toBe(1);
    expect(
      normalizeWireOutput(wire({ ...bowEdge, predicate: "is_brother_of" }))
        .demotedRelationshipCount,
    ).toBe(0);
  });
});

describe("persona-adoption identity contract", () => {
  it("splices the adoption sentence into a genuinely different task", () => {
    expect(relationshipsDetailsPersonaTask).not.toBe(
      extractionPhaseTasks.relationships_details,
    );
    expect(relationshipsDetailsPersonaTask).toContain(
      "An in-scene adoption is such a confirmation",
    );
    expect(relationshipsDetailsPersonaTask).toContain(
      "never spell identity as has_designation",
    );
  });

  it("persona demo teaches the adoption shape without touching the baseline", () => {
    const added =
      relationshipsDetailsPersonaDemonstration.assistant.relationships.at(
        -1,
      );
    expect(added?.predicate).toBe("same_identity_as");
    expect(added?.epistemicStatus).toBe("confirmed");
    expect(added?.durability).toBe("durable");
    expect(
      relationshipsDetailsPersonaDemonstration.assistant.relationships
        .length,
    ).toBe(
      extractionPhaseDemonstrations.relationships_details.assistant
        .relationships.length + 1,
    );
  });
});

describe("deterministic entity filter flags (byte-proven ch3 Melissa drops)", () => {
  const historian = { mayReference: () => false } as unknown as Historian;

  // EXTRACT_EVIDENCE_FIRST_OCCURRENCE — the ch3 chunk 0 cached shape: the
  // recall response DID emit a well-formed Melissa candidate, but its
  // one-word designation quote occurs TWICE in target block b10, so
  // hasUniqueExactEvidence rejected it deterministically.
  const ambiguousBlockText =
    "At the table, Melissa lowered her book. Benson laughed while Melissa glanced at Klein.";
  const ambiguousQuoteOutput = (): ExtractionOutput => ({
    entities: [
      {
        candidateId: "recall:melissa",
        ref: "new:melissa",
        preferredName: "Melissa",
        kind: "person",
        blockId: "chapter-3:b10",
        evidenceQuote: "Melissa",
      },
    ],
    aliases: [],
    observations: [
      {
        // Claims-phase evidence is NOT disambiguated: a fact-supporting
        // quote's position can matter, so an ambiguous claim quote still
        // rejects even while the entity-designation quote is repaired.
        candidateId: "observation:melissa-book",
        entityRef: "new:melissa",
        readerText: "Melissa lowered her book.",
        importance: "context",
        epistemicStatus: "observed",
        confidence: 1,
        blockId: "chapter-3:b10",
        evidenceQuote: "Melissa",
      },
    ],
    relationships: [],
    details: [],
  });
  const ambiguousBlocks = [
    {
      id: "chapter-3:b10",
      order: 0,
      kind: "paragraph" as const,
      text: ambiguousBlockText,
      startCodePoint: 0,
      endCodePoint: ambiguousBlockText.length,
    },
  ];

  it("selects the FIRST occurrence of a twice-occurring designation quote under the flag", () => {
    const filtered = filterIndependentEntityDiscoveries(
      ambiguousQuoteOutput(),
      ambiguousBlocks,
      historian,
      new Set(),
      deterministicEntityFilterOptions({}),
    );
    expect(filtered.output.entities).toHaveLength(1);
    const entity = filtered.output.entities[0]!;
    expect(entity.candidateId).toBe("recall:melissa");
    expect(entity.ref).toBe("new:melissa");
    // The repaired quote still attests the designation and locates uniquely
    // at the FIRST occurrence.
    expect(entity.evidenceQuote.startsWith("Melissa")).toBe(true);
    expect(ambiguousBlockText.indexOf(entity.evidenceQuote)).toBe(
      ambiguousBlockText.indexOf("Melissa"),
    );
    expect(
      ambiguousBlockText.indexOf(
        entity.evidenceQuote,
        ambiguousBlockText.indexOf(entity.evidenceQuote) + 1,
      ),
    ).toBe(-1);
    // The ambiguous claims-phase quote is untouched and still rejected.
    expect(filtered.output.observations).toEqual([]);
  });

  it('"0" restores rejection of the ambiguous designation quote', () => {
    const filtered = filterIndependentEntityDiscoveries(
      ambiguousQuoteOutput(),
      ambiguousBlocks,
      historian,
      new Set(),
      deterministicEntityFilterOptions({
        EXTRACT_EVIDENCE_FIRST_OCCURRENCE: "0",
      }),
    );
    expect(filtered.output.entities).toEqual([]);
    expect(filtered.output.observations).toEqual([]);
  });

  // EXTRACT_REF_COLLISION_KEEP_VALID — the ch3 chunk 1 cached shape: the
  // VALID recall candidate (unique evidence in target block b31) was killed
  // by refCounts===1 because an INVALID primary candidate citing
  // context-only block b25 shared ref new:melissa.
  const collisionBlockText =
    "Melissa nodded and promised to lock the door.";
  const collisionOutput = (): ExtractionOutput => ({
    entities: [
      {
        candidateId: "primary:melissa",
        ref: "new:melissa",
        preferredName: "Melissa",
        kind: "person",
        // Context-only block: not among the target blocks, so this
        // candidate deterministically fails the exact-evidence check.
        blockId: "chapter-3:b25",
        evidenceQuote: "With Melissa",
      },
      {
        candidateId: "recall:melissa",
        ref: "new:melissa",
        preferredName: "Melissa",
        kind: "person",
        blockId: "chapter-3:b31",
        evidenceQuote: "Melissa",
      },
    ],
    aliases: [],
    observations: [],
    relationships: [],
    details: [],
  });
  const collisionBlocks = [
    {
      id: "chapter-3:b31",
      order: 0,
      kind: "paragraph" as const,
      text: collisionBlockText,
      startCodePoint: 0,
      endCodePoint: collisionBlockText.length,
    },
  ];

  it("keeps the valid candidate when its ref collides only with an invalid one, under the flag", () => {
    const filtered = filterIndependentEntityDiscoveries(
      collisionOutput(),
      collisionBlocks,
      historian,
      new Set(),
      deterministicEntityFilterOptions({}),
    );
    expect(filtered.output.entities).toEqual([
      expect.objectContaining({
        candidateId: "recall:melissa",
        ref: "new:melissa",
        evidenceQuote: "Melissa",
      }),
    ]);
    expect(filtered.rejectedCount).toBe(1);
  });

  it('"0" restores the current behavior: the collision drops the valid candidate too', () => {
    const filtered = filterIndependentEntityDiscoveries(
      collisionOutput(),
      collisionBlocks,
      historian,
      new Set(),
      deterministicEntityFilterOptions({
        EXTRACT_REF_COLLISION_KEEP_VALID: "0",
      }),
    );
    expect(filtered.output.entities).toEqual([]);
    expect(filtered.rejectedCount).toBe(2);
  });

  it("still drops BOTH members when two VALID candidates collide on one ref", () => {
    const text =
      "Melissa nodded once. Later the town of Melissa appeared on the map.";
    const filtered = filterIndependentEntityDiscoveries(
      {
        entities: [
          {
            candidateId: "primary:melissa-person",
            ref: "new:melissa",
            preferredName: "Melissa",
            kind: "person",
            blockId: "chapter-3:b40",
            evidenceQuote: "Melissa nodded",
          },
          {
            candidateId: "recall:melissa-town",
            ref: "new:melissa",
            preferredName: "Melissa",
            kind: "place",
            blockId: "chapter-3:b40",
            evidenceQuote: "town of Melissa",
          },
        ],
        aliases: [],
        observations: [],
        relationships: [],
        details: [],
      },
      [
        {
          id: "chapter-3:b40",
          order: 0,
          kind: "paragraph" as const,
          text,
          startCodePoint: 0,
          endCodePoint: text.length,
        },
      ],
      historian,
      new Set(),
      deterministicEntityFilterOptions({}),
    );
    expect(filtered.output.entities).toEqual([]);
  });
});
