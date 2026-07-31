import {
  books,
  createDatabase,
  extractionWorkItems,
  ingestionRuns,
  mentionCoverageItems,
} from "@lotm/db";
import { and, asc, desc, eq, inArray, lte } from "drizzle-orm";
import type { IngestionConfig } from "../config";

const windowProtocols = [
  "entity_inventory",
  "entity_recall",
  "entity_merge",
  "observations",
  "relationships_details",
  "claim_recall",
  "targeted_gleaning",
] as const;

export async function auditChapterCoverage(
  config: IngestionConfig,
  requestedThrough?: number,
) {
  const { db, connection } = createDatabase(config.DATABASE_URL);
  try {
    const [book] = await db
      .select({
        id: books.id,
        publishedThroughChapter: books.publishedThroughChapter,
      })
      .from(books)
      .where(eq(books.slug, config.BOOK_SLUG))
      .limit(1);
    if (!book) throw new Error("COVERAGE_AUDIT_BOOK_UNAVAILABLE");
    const through = Math.min(
      requestedThrough ?? book.publishedThroughChapter,
      book.publishedThroughChapter,
    );
    if (through < 1) {
      return {
        through,
        chapters: [],
        totals: {
          chaptersAudited: 0,
          expectedWorkItems: 0,
          completedWorkItems: 0,
          missingWorkItems: 0,
          mentions: 0,
          covered: 0,
          excluded: 0,
          unresolved: 0,
          targetedUnresolved: 0,
          typedDesignationUnresolved: 0,
          quarantined: 0,
        },
        unresolvedTerms: [],
      };
    }
    const workRows = await db
      .select({
        runId: extractionWorkItems.ingestionRunId,
        runCreatedAt: ingestionRuns.createdAt,
        chapter: extractionWorkItems.chapter,
        windowIndex: extractionWorkItems.windowIndex,
        protocol: extractionWorkItems.protocol,
        state: extractionWorkItems.state,
        candidateCount: extractionWorkItems.candidateCount,
        acceptedCount: extractionWorkItems.acceptedCount,
        cacheHit: extractionWorkItems.cacheHit,
        auditPayload: extractionWorkItems.auditPayload,
      })
      .from(extractionWorkItems)
      .innerJoin(
        ingestionRuns,
        eq(ingestionRuns.id, extractionWorkItems.ingestionRunId),
      )
      .where(
        and(
          eq(extractionWorkItems.bookId, book.id),
          lte(extractionWorkItems.chapter, through),
          // Coverage belongs to the extraction run. Later projection or repair
          // runs must not replace the chapter's proposal/review manifest.
          eq(ingestionRuns.stage, "extract"),
        ),
      )
      .orderBy(
        asc(extractionWorkItems.chapter),
        desc(ingestionRuns.createdAt),
        asc(extractionWorkItems.windowIndex),
      );
    const latestRunByChapter = new Map<number, string>();
    for (const row of workRows) {
      if (!latestRunByChapter.has(row.chapter)) {
        latestRunByChapter.set(row.chapter, row.runId);
      }
    }
    const selectedRunIds = [...latestRunByChapter.values()];
    const selectedWorkRows = workRows.filter(
      (row) => latestRunByChapter.get(row.chapter) === row.runId,
    );
    const mentionRows =
      selectedRunIds.length === 0
        ? []
        : await db
            .select({
              runId: mentionCoverageItems.ingestionRunId,
              chapter: mentionCoverageItems.chapter,
              exactText: mentionCoverageItems.exactText,
              normalizedText: mentionCoverageItems.normalizedText,
              detector: mentionCoverageItems.detector,
              disposition: mentionCoverageItems.disposition,
              reasonCode: mentionCoverageItems.reasonCode,
            })
            .from(mentionCoverageItems)
            .where(inArray(mentionCoverageItems.ingestionRunId, selectedRunIds))
            .orderBy(
              asc(mentionCoverageItems.chapter),
              asc(mentionCoverageItems.startCodePoint),
            );
    const chapters = [...latestRunByChapter.entries()].map(
      ([chapter, runId]) => {
        const work = selectedWorkRows.filter((row) => row.runId === runId);
        const mentions = mentionRows.filter((row) => row.runId === runId);
        const windowIndexes = [
          ...new Set(
            work
              .filter((row) => row.protocol !== "semantic_validation")
              .map((row) => row.windowIndex),
          ),
        ].sort((left, right) => left - right);
        const expectedKeys = [
          ...windowIndexes.flatMap((windowIndex) =>
            windowProtocols.map(
              (protocol) => `${windowIndex}:${protocol}`,
            ),
          ),
          "0:semantic_validation",
        ];
        const completedKeys = new Set(
          work
            .filter((row) => row.state === "completed")
            .map((row) => `${row.windowIndex}:${row.protocol}`),
        );
        const missingWorkItems = expectedKeys.filter(
          (key) => !completedKeys.has(key),
        );
        const dispositionCount = (disposition: string) =>
          mentions.filter((mention) => mention.disposition === disposition)
            .length;
        return {
          chapter,
          runId,
          windows: windowIndexes.length,
          expectedWorkItems: expectedKeys.length,
          completedWorkItems: expectedKeys.length - missingWorkItems.length,
          missingWorkItems,
          candidates: work.reduce(
            (total, row) => total + row.candidateCount,
            0,
          ),
          accepted: work.reduce(
            (total, row) => total + row.acceptedCount,
            0,
          ),
          cacheHits: work.filter((row) => row.cacheHit).length,
          reviewWorkItems: work
            .filter((row) => row.auditPayload !== null)
            .map((row) => ({
              windowIndex: row.windowIndex,
              protocol: row.protocol,
              auditPayload: row.auditPayload,
            })),
          mentions: mentions.length,
          covered: dispositionCount("covered"),
          excluded: dispositionCount("excluded"),
          unresolved: dispositionCount("unresolved"),
          targetedUnresolved: mentions.filter(
            (mention) =>
              mention.disposition === "unresolved" &&
              mention.reasonCode === "TARGETED_GLEANING_UNRESOLVED",
          ).length,
          typedDesignationUnresolved: mentions.filter(
            (mention) =>
              mention.disposition === "unresolved" &&
              mention.detector === "corpus_candidate" &&
              mention.reasonCode === "TYPED_DESIGNATION_CANDIDATE",
          ).length,
          quarantined: dispositionCount("quarantined"),
        };
      },
    );
    const unresolvedByTerm = new Map<
      string,
      { text: string; occurrences: number; chapters: Set<number> }
    >();
    for (const mention of mentionRows) {
      if (
        mention.disposition !== "unresolved" ||
        mention.detector !== "deterministic_capitalized"
      ) {
        continue;
      }
      const entry = unresolvedByTerm.get(mention.normalizedText) ?? {
        text: mention.exactText,
        occurrences: 0,
        chapters: new Set<number>(),
      };
      entry.occurrences += 1;
      entry.chapters.add(mention.chapter);
      unresolvedByTerm.set(mention.normalizedText, entry);
    }
    const unresolvedTerms = [...unresolvedByTerm.entries()]
      .map(([normalizedText, item]) => ({
        normalizedText,
        text: item.text,
        occurrences: item.occurrences,
        chapters: [...item.chapters].sort((left, right) => left - right),
      }))
      .sort(
        (left, right) =>
          right.occurrences - left.occurrences ||
          left.normalizedText.localeCompare(right.normalizedText),
      )
      .slice(0, 100);
    return {
      through,
      chapters,
      totals: {
        chaptersAudited: chapters.length,
        expectedWorkItems: chapters.reduce(
          (total, chapter) => total + chapter.expectedWorkItems,
          0,
        ),
        completedWorkItems: chapters.reduce(
          (total, chapter) => total + chapter.completedWorkItems,
          0,
        ),
        missingWorkItems: chapters.reduce(
          (total, chapter) => total + chapter.missingWorkItems.length,
          0,
        ),
        mentions: chapters.reduce(
          (total, chapter) => total + chapter.mentions,
          0,
        ),
        covered: chapters.reduce(
          (total, chapter) => total + chapter.covered,
          0,
        ),
        excluded: chapters.reduce(
          (total, chapter) => total + chapter.excluded,
          0,
        ),
        unresolved: chapters.reduce(
          (total, chapter) => total + chapter.unresolved,
          0,
        ),
        targetedUnresolved: chapters.reduce(
          (total, chapter) => total + chapter.targetedUnresolved,
          0,
        ),
        typedDesignationUnresolved: chapters.reduce(
          (total, chapter) =>
            total + chapter.typedDesignationUnresolved,
          0,
        ),
        quarantined: chapters.reduce(
          (total, chapter) => total + chapter.quarantined,
          0,
        ),
      },
      unresolvedTerms,
    };
  } finally {
    await connection.end();
  }
}
