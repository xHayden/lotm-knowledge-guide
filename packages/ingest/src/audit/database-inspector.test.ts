import { describe, expect, it } from "vitest";
import type { ReaderEntityPage } from "@lotm/db";
import { projectEntityPageAudit } from "./database-inspector";

const page: ReaderEntityPage = {
  topic: { entityId: "item-1", slug: "lantern", name: "Lantern", firstKnownChapter: 1, kind: "item" },
  chapter: 2,
  overviewStatus: "evidence_fallback",
  summary: null,
  summaryChapter: null,
  summaryHistory: [],
  keyPoints: [],
  aliases: [],
  observations: [{
    id: "observation-1", chapter: 1, sequence: 0, text: "The lantern is brass.",
    quote: "a brass lantern", sourceParagraph: 3, importance: "context", status: "observed",
  }],
  structuredDetails: [{
    id: "detail-1", chapter: 2, sequence: 1, text: "The lantern has a glass window.",
    quote: "Its glass window", sourceParagraph: 4, importance: "notable", status: "observed",
    kind: "component", position: null, amount: null, unit: null,
  }],
  relationships: [],
  structuredConnections: [],
  contextualMentions: [],
  chapterUpdates: [{ snapshotId: "snapshot-1", chapter: 2, items: [{ text: "A glass window.", claimIds: ["detail-1"] }] }],
};

describe("read-only entity audit projection", () => {
  it("preserves the compact contract without details", () => {
    expect(projectEntityPageAudit(page)).toEqual({
      topic: page.topic, aliases: [], relationships: [], structuredConnections: [], contextualMentions: [],
    });
  });

  it("exposes source-backed facts and reader provenance only with details", () => {
    const before = structuredClone(page);
    const result = projectEntityPageAudit(page, true)!;
    expect(result).toMatchObject({
      chapter: 2, overviewStatus: "evidence_fallback", summary: null, summaryChapter: null,
      observations: page.observations, structuredDetails: page.structuredDetails,
      summaryHistory: [], chapterUpdates: page.chapterUpdates,
    });
    expect(page).toEqual(before);
    expect(result.observations).toBe(page.observations);
    expect(result.structuredDetails).toBe(page.structuredDetails);
  });

  it("distinguishes an unrequested entity from an unavailable page", () => {
    for (const details of [false, true]) {
      expect(projectEntityPageAudit(undefined, details)).toBeUndefined();
      expect(projectEntityPageAudit(null, details)).toBeNull();
    }
  });
});
