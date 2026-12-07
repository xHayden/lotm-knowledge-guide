/**
 * buildReaderArticle keeps a fact unless it restates a fact kept before it in
 * story order. With READER_FACT_DEDUPE_MECHANICAL off, "restates" is the
 * wording rule and the indexed loop must keep exactly the facts the pairwise
 * loop kept. With it on, a fact is dropped only for a kept fact with equal
 * normalized wording or an overlapping evidence span. Invented subject and
 * wording.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type {
  ReaderEntityPage,
  ReaderObservation,
  ReaderStructuredDetail,
} from "@lotm/db";
import {
  normalizedFactWording,
  substantiallyDuplicatesFact,
} from "@lotm/editorial";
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
const evidencedClaim = fc.record({
  text,
  chapter: fc.integer({ min: 1, max: 4 }),
  sequence: fc.integer({ min: 0, max: 30 }),
  importance: fc.constantFrom("critical", "notable", "context" as const),
  evidenceBlockId: fc.constantFrom("block-a", "block-b", "block-c"),
  evidenceStart: fc.integer({ min: 0, max: 40 }),
  length: fc.integer({ min: 1, max: 20 }),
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
  it("records exactly the facts the pairwise loop keeps with the flag off", () => {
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
          const article = buildReaderArticle(page(observations, details, summary), {
            connectionRecord,
            mechanicalFactDedupe: false,
          });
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

  it("drops a fact only for a kept fact of equal wording or overlapping evidence", () => {
    fc.assert(
      fc.property(fc.array(evidencedClaim, { maxLength: 40 }), (claims) => {
        const observations = claims.map(({ length, ...row }, index): ReaderObservation => ({
          ...row, id: `o${index}`, quote: null, sourceParagraph: 1, status: "observed",
          evidenceEnd: row.evidenceStart + length,
        }));
        const article = buildReaderArticle(page(observations, [], null), {
          mechanicalFactDedupe: true,
        });
        const recorded = new Set(
          article.chapterRecord.flatMap((group) => group.facts.map((fact) => fact.id)),
        );
        const story = [...observations].sort(
          (left, right) => left.chapter - right.chapter || left.sequence - right.sequence,
        );
        const kept: ReaderObservation[] = [];
        for (const fact of story) {
          const sameWording = kept.some(
            (existing) =>
              normalizedFactWording(existing.text) === normalizedFactWording(fact.text),
          );
          const overlapping = kept.filter(
            (existing) =>
              existing.evidenceBlockId === fact.evidenceBlockId &&
              existing.evidenceStart! < fact.evidenceEnd! &&
              fact.evidenceStart! < existing.evidenceEnd!,
          );
          const restated =
            sameWording ||
            overlapping.some((existing) => substantiallyDuplicatesFact(existing.text, fact.text));
          expect(recorded.has(fact.id)).toBe(!restated);
          // No wording rule applies without shared evidence.
          if (!sameWording && overlapping.length === 0) expect(recorded.has(fact.id)).toBe(true);
          if (!restated) kept.push(fact);
        }
      }),
      { numRuns: 300 },
    );
  }, 60_000);
});
