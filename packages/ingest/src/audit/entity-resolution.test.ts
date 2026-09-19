import { describe, expect, it } from "vitest";
import { summarizeEntityResolutionAudit } from "./entity-resolution";

describe("entity resolution audit", () => {
  it("exposes private revision provenance only with tools and for the selected run/chapter", () => {
    const row: Parameters<typeof summarizeEntityResolutionAudit>[0][number] = {
      runId: "failed-run", runState: "failed", runCreatedAt: new Date(),
      candidateToolInvocationId: "lookup", chapter: 3, referentCandidateId: "r1",
      proposedName: "Mara", proposedKind: "person", blockId: "b1", evidenceQuote: "Mara",
      candidateSet: [], decision: "new", designationKind: "name", reasonCode: "model_decision",
      selectedCandidateHandle: null, selectedRef: null, selectedEntityId: null, resolverCacheHit: false,
    };
    const revision = { runId: "failed-run", chapter: 3, state: "completed", candidateCount: 1, acceptedCount: 0,
      auditPayload: { purpose: "grounding_revision", revisions: [{ candidateId: "c1", before: { readerText: "Original." }, after: { readerText: "Fragment" } }],
        reviews: [{ toolTrace: [{ toolName: "get_component_source", arguments: { candidateIndexes: [0] }, result: { sourceBlocks: [{ text: "Private evidence." }] } }] }] },
    };
    const rows = [revision, { ...revision, runId: "older-run" }, { ...revision, chapter: 4 }];
    expect(summarizeEntityResolutionAudit([row], [], {}, rows).chapters[0]!.claimRevisionReviews).toBeUndefined();
    expect(summarizeEntityResolutionAudit([row], [], { includeToolPayloads: true }, rows).chapters[0]!.claimRevisionReviews).toEqual([revision]);
  });
  it("reports tool coverage and invalid selected handles", () => {
    const summary = summarizeEntityResolutionAudit(
      [
        {
          runId: "run-1",
          runState: "succeeded",
          runCreatedAt: new Date("2026-07-28T00:00:00Z"),
          candidateToolInvocationId: "tool-1",
          chapter: 2,
          referentCandidateId: "referent-1",
          proposedName: "Mara",
          proposedKind: "person",
          blockId: "chapter-2:block-1",
          evidenceQuote: "Mara returned.",
          candidateSet: [
            {
              candidateHandle: "candidate:0",
              source: "prior_chapter",
              name: "Mara Vale",
              kind: "person",
              firstKnownChapter: 1,
              exactMatch: false,
              lexicalMatch: true,
              semanticDistance: 0.2,
              excerpt: "Mara Vale left the room.",
            },
          ],
          decision: "existing",
          designationKind: "name",
          reasonCode: "model_decision",
          selectedCandidateHandle: "candidate:9",
          selectedRef: "prior:0",
          selectedEntityId:
            "11111111-1111-4111-8111-111111111111",
          resolverCacheHit: false,
        },
      ],
      [
        {
          id: "tool-1",
          runId: "run-1",
          boundaryChapter: 1,
          toolName: "search_prior_entities",
          origin: "orchestrator",
          arguments: {
            mention: "Mara",
            context: "Mara returned.",
          },
          result: { candidates: [] },
          resultCount: 1,
          cacheHit: false,
          createdAt: new Date("2026-07-28T00:00:01Z"),
        },
        {
          id: "tool-2",
          runId: "run-1",
          boundaryChapter: 1,
          toolName: "get_prior_entity_facts",
          origin: "model",
          arguments: { entityRef: "entity-1" },
          result: { facts: ["Mara left."] },
          resultCount: 2,
          cacheHit: false,
          createdAt: new Date("2026-07-28T00:00:02Z"),
        },
      ],
      { detailMode: "noteworthy" },
    );

    expect(summary.totals).toMatchObject({
      chaptersAudited: 1,
      referents: 1,
      existing: 1,
      invalidSelections: 1,
      candidateLookups: 1,
      factExpansions: 1,
    });
    expect(summary.chapters[0]?.lookupDecisionDifference).toBe(0);
    expect(
      summary.chapters[0]?.details[0]?.selectionIntegrity,
    ).toBe(false);
  });

  it("isolates exact and containment conflicts with their tool trace", () => {
    const summary = summarizeEntityResolutionAudit(
      [
        {
          runId: "run-2",
          runState: "succeeded",
          runCreatedAt: new Date("2026-07-28T01:00:00Z"),
          candidateToolInvocationId: "tool-3",
          chapter: 3,
          referentCandidateId: "referent-2",
          proposedName: "Dented brass lantern",
          proposedKind: "item",
          blockId: "chapter-3:block-1",
          evidenceQuote: "The dented brass lantern remained lit.",
          candidateSet: [
            {
              candidateHandle: "current:0",
              source: "current_chapter",
              name: "Brass lantern",
              kind: "item",
              firstKnownChapter: 3,
              exactMatch: false,
              lexicalMatch: true,
              semanticDistance: null,
              excerpt: "A brass lantern stood on the table.",
            },
          ],
          decision: "new",
          designationKind: null,
          reasonCode: "model_decision",
          selectedCandidateHandle: null,
          selectedRef: "new:lantern",
          selectedEntityId: null,
          resolverCacheHit: false,
        },
        {
          runId: "run-2",
          runState: "succeeded",
          runCreatedAt: new Date("2026-07-28T01:00:00Z"),
          candidateToolInvocationId: "tool-4",
          chapter: 3,
          referentCandidateId: "referent-3",
          proposedName: "Mara",
          proposedKind: "person",
          blockId: "chapter-3:block-2",
          evidenceQuote: "Another Mara entered.",
          candidateSet: [
            {
              candidateHandle: "candidate:0",
              source: "prior_chapter",
              name: "Mara",
              kind: "person",
              firstKnownChapter: 1,
              exactMatch: true,
              lexicalMatch: true,
              semanticDistance: 0,
              excerpt: "Mara left town.",
            },
          ],
          decision: "new",
          designationKind: null,
          reasonCode: "model_decision",
          selectedCandidateHandle: null,
          selectedRef: "new:mara",
          selectedEntityId: null,
          resolverCacheHit: false,
        },
      ],
      [
        {
          id: "tool-3",
          runId: "run-2",
          boundaryChapter: 2,
          toolName: "search_prior_entities",
          origin: "orchestrator",
          arguments: { mention: "Dented brass lantern" },
          result: { candidates: [] },
          resultCount: 0,
          cacheHit: false,
          createdAt: new Date("2026-07-28T01:00:01Z"),
        },
        {
          id: "tool-4",
          runId: "run-2",
          boundaryChapter: 2,
          toolName: "search_prior_entities",
          origin: "orchestrator",
          arguments: { mention: "Mara" },
          result: {
            candidates: [
              { entityRef: "entity-mara", name: "Mara" },
            ],
          },
          resultCount: 1,
          cacheHit: false,
          createdAt: new Date("2026-07-28T01:00:02Z"),
        },
        {
          id: "tool-5",
          runId: "run-2",
          boundaryChapter: 2,
          toolName: "get_prior_entity_facts",
          origin: "model",
          arguments: { entityRef: "entity-mara" },
          result: { facts: ["Mara left town."] },
          resultCount: 1,
          cacheHit: false,
          createdAt: new Date("2026-07-28T01:00:03Z"),
        },
      ],
      {
        detailMode: "suspects",
        includeToolPayloads: true,
      },
    );

    expect(summary.totals).toMatchObject({
      exactCandidateConflicts: 1,
      containmentCandidateConflicts: 1,
      suspiciousOutcomes: 2,
    });
    expect(summary.chapters[0]?.details).toHaveLength(2);
    expect(
      summary.chapters[0]?.details[0]?.auditSignals,
    ).toMatchObject({
      exactCandidateConflict: false,
      containmentCandidateConflict: true,
    });
    expect(
      summary.chapters[0]?.details[0]?.candidateLookup,
    ).toMatchObject({
      id: "tool-3",
      arguments: { mention: "Dented brass lantern" },
    });
    expect(
      summary.chapters[0]?.details[0]?.candidateExpansions,
    ).toEqual([]);
    expect(
      summary.chapters[0]?.details[1]?.candidateExpansions,
    ).toHaveLength(1);
  });
});
