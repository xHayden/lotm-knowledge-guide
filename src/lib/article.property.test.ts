/**
 * buildReaderArticle keeps a fact unless it substantially duplicates a fact
 * kept before it in story order. The indexed loop must keep exactly the facts
 * the pairwise loop kept. Invented subject and wording.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type {
  ReaderEntityPage,
  ReaderObservation,
  ReaderStructuredDetail,
} from "@lotm/db";
import { substantiallyDuplicatesFact } from "@lotm/editorial";
import { buildReaderArticle } from "./article";

const WORDS = [
  "Oren", "Vale", "lantern", "harbor", "copper", "quill", "orchard",
  "comet", "is", "was", "the", "keeps", "a", "mirror.", "tide,",
];
const text = fc
  .array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 8 })
  .map((words) => words.join(" "));
const claim = fc.record({
  text,
  chapter: fc.integer({ min: 1, max: 4 }),
  sequence: fc.integer({ min: 0, max: 30 }),
  importance: fc.constantFrom("critical", "notable", "context" as const),
});

function page(
  observations: ReaderObservation[],
  structuredDetails: ReaderStructuredDetail[],
  summary: string | null,
): ReaderEntityPage {
  return {
    topic: { entityId: "oren", slug: "oren", name: "Oren Vale", firstKnownChapter: 1, kind: "person" },
    chapter: 4,
    overviewStatus: summary ? "generated" : "evidence_fallback",
    summary,
    summaryHistory: [],
    summaryChapter: summary ? 4 : null,
    keyPoints: [],
    aliases: [],
    observations,
    structuredDetails,
    structuredConnections: [],
    relationships: [],
    contextualMentions: [],
    chapterUpdates: [],
  };
}

describe("buildReaderArticle deduplication", () => {
  it("records exactly the facts the pairwise loop keeps", () => {
    fc.assert(
      fc.property(
        fc.array(claim, { maxLength: 40 }),
        fc.array(claim, { maxLength: 10 }),
        fc.option(text, { nil: null }),
        fc.boolean(),
        (observationClaims, detailClaims, summary, connectionRecord) => {
          const observations = observationClaims.map((row, index): ReaderObservation => ({
            ...row, id: `o${index}`, quote: null, sourceParagraph: 1, status: "observed",
          }));
          const details = detailClaims.map((row, index): ReaderStructuredDetail => ({
            ...row, id: `d${index}`, quote: null, sourceParagraph: 1, status: "observed",
            kind: "definition", position: null, amount: null, unit: null,
          }));
          const raw = [...observations, ...details].sort(
            (left, right) => left.chapter - right.chapter || left.sequence - right.sequence,
          );
          const kept: typeof raw = [];
          for (const fact of raw) {
            if (kept.some((existing) => substantiallyDuplicatesFact(existing.text, fact.text))) continue;
            kept.push(fact);
          }
          const article = buildReaderArticle(page(observations, details, summary), { connectionRecord });
          const recorded = article.chapterRecord.flatMap((group) => group.facts.map((fact) => fact.id));
          const expected = [...new Set(kept.map((fact) => fact.chapter))]
            .sort((left, right) => right - left)
            .flatMap((chapter) => kept.filter((fact) => fact.chapter === chapter).map((fact) => fact.id));
          expect(recorded).toEqual(expected);
        },
      ),
      { numRuns: 300 },
    );
  }, 60_000);
});
