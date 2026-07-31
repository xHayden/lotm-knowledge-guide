import {
  books,
  createDatabase,
  entities,
  entityNames,
  observations,
  relationshipObservations,
  structuredObservations,
} from "@lotm/db";
import { and, eq, inArray, lte, or } from "drizzle-orm";
import type { IngestionConfig } from "../config";

const divinationBookTitle =
  "Quintessential Divination and Arcane Arts of the Qin and Han Dynasty";
const ritualName = "luck enhancement ritual";
const exactContinuityNames = [
  "Klein Moretti",
  "Zhou Mingrui",
  "Khoy University",
  "Loen Kingdom",
] as const;

type CanaryClaim = {
  readerText: string;
  evidenceText: string | null;
};

export function evaluateDivinationBookCanary(input: {
  titleEntityCount: number;
  descriptiveClaims: CanaryClaim[];
  acquisitionRelationships: CanaryClaim[];
  ritualRelationships: CanaryClaim[];
  exactContinuityCounts: Record<string, number>;
  shortenedContinuity: {
    kleinReusesKleinMoretti: boolean;
    tingenCityReusesCityOfTingen: boolean;
  };
}) {
  const descriptiveText = input.descriptiveClaims
    .map((claim) => claim.readerText)
    .join(" ");
  const checks = [
    {
      id: "chapter-2-divination-book-single-topic",
      passed: input.titleEntityCount === 1,
      detail: `matchingTopics=${input.titleEntityCount}`,
    },
    {
      id: "chapter-2-divination-book-thread-bound",
      passed: /\bthread-bound\b/iu.test(descriptiveText),
      detail: `descriptiveClaims=${input.descriptiveClaims.length}`,
    },
    {
      id: "chapter-2-divination-book-vertical-script",
      passed: /\bvertical script\b/iu.test(descriptiveText),
      detail: `descriptiveClaims=${input.descriptiveClaims.length}`,
    },
    {
      id: "chapter-2-divination-book-acquisition-edge",
      passed: input.acquisitionRelationships.length === 1,
      detail: `matchingEdges=${input.acquisitionRelationships.length}`,
    },
    {
      id: "chapter-2-divination-book-ritual-edge",
      passed: input.ritualRelationships.length === 1,
      detail: `matchingEdges=${input.ritualRelationships.length}`,
    },
    {
      id: "chapter-2-exact-prior-names-single-topic",
      passed: exactContinuityNames.every(
        (name) => input.exactContinuityCounts[name] === 1,
      ),
      detail: exactContinuityNames
        .map(
          (name) =>
            `${name}=${input.exactContinuityCounts[name] ?? 0}`,
        )
        .join(","),
    },
    {
      id: "chapter-2-shortened-prior-names-reused",
      passed:
        input.shortenedContinuity.kleinReusesKleinMoretti &&
        input.shortenedContinuity
          .tingenCityReusesCityOfTingen,
      detail:
        `Klein=${input.shortenedContinuity.kleinReusesKleinMoretti},` +
        `Tingen City=${input.shortenedContinuity.tingenCityReusesCityOfTingen}`,
    },
  ];
  const surfacedClaims = [
    ...input.descriptiveClaims,
    ...input.acquisitionRelationships,
    ...input.ritualRelationships,
  ];
  checks.push({
    id: "chapter-2-divination-book-evidence-present",
    passed:
      surfacedClaims.length > 0 &&
      surfacedClaims.every(
        (claim) => (claim.evidenceText?.trim().length ?? 0) > 0,
      ),
    detail: `surfacedClaims=${surfacedClaims.length}`,
  });
  return checks;
}

export async function auditCorpusCanaries(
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
    if (!book) throw new Error("CANARY_AUDIT_BOOK_UNAVAILABLE");
    const through = Math.min(
      requestedThrough ?? book.publishedThroughChapter,
      book.publishedThroughChapter,
    );
    if (through < 2) {
      return {
        through,
        checks: [],
        passed: true,
        skipped: ["chapter-2-divination-book"],
      };
    }

    const titleRows = await db
      .select({ entityId: entityNames.entityId })
      .from(entityNames)
      .innerJoin(entities, eq(entities.id, entityNames.entityId))
      .where(
        and(
          eq(entities.bookId, book.id),
          eq(entityNames.displayName, divinationBookTitle),
          eq(entityNames.publicationState, "published"),
          lte(entityNames.visibleFromChapter, through),
        ),
      );
    const bookEntityIds = [
      ...new Set(titleRows.map((row) => row.entityId)),
    ];
    const ritualRows = await db
      .select({ entityId: entityNames.entityId })
      .from(entityNames)
      .innerJoin(entities, eq(entities.id, entityNames.entityId))
      .where(
        and(
          eq(entities.bookId, book.id),
          eq(entityNames.normalizedName, ritualName),
          eq(entityNames.publicationState, "published"),
          lte(entityNames.visibleFromChapter, through),
        ),
      );
    const ritualEntityIds = [
      ...new Set(ritualRows.map((row) => row.entityId)),
    ];
    const continuityRows = await db
      .select({
        displayName: entityNames.displayName,
        entityId: entityNames.entityId,
      })
      .from(entityNames)
      .innerJoin(entities, eq(entities.id, entityNames.entityId))
      .where(
        and(
          eq(entities.bookId, book.id),
          inArray(entityNames.displayName, [
            ...exactContinuityNames,
            "Klein",
            "Tingen City",
            "City of Tingen",
          ]),
          eq(entityNames.publicationState, "published"),
          lte(entityNames.visibleFromChapter, through),
        ),
      );
    const entityIdsForName = (name: string) =>
      new Set(
        continuityRows
          .filter((row) => row.displayName === name)
          .map((row) => row.entityId),
      );
    const exactContinuityCounts = Object.fromEntries(
      exactContinuityNames.map((name) => [
        name,
        entityIdsForName(name).size,
      ]),
    );
    const sameSingleEntity = (left: string, right: string) => {
      const leftIds = entityIdsForName(left);
      const rightIds = entityIdsForName(right);
      return (
        leftIds.size === 1 &&
        rightIds.size === 1 &&
        [...leftIds][0] === [...rightIds][0]
      );
    };

    const descriptiveClaims: CanaryClaim[] = [];
    const acquisitionRelationships: CanaryClaim[] = [];
    const ritualRelationships: CanaryClaim[] = [];
    if (bookEntityIds.length > 0) {
      const [observationRows, detailRows, relationshipRows] =
        await Promise.all([
          db
            .select({
              readerText: observations.readerText,
              evidenceText: observations.evidenceText,
            })
            .from(observations)
            .where(
              and(
                inArray(observations.entityId, bookEntityIds),
                eq(observations.publicationState, "published"),
                lte(observations.visibleFromChapter, through),
              ),
            ),
          db
            .select({
              readerText: structuredObservations.readerText,
              evidenceText: structuredObservations.evidenceText,
            })
            .from(structuredObservations)
            .where(
              and(
                or(
                  inArray(
                    structuredObservations.subjectEntityId,
                    bookEntityIds,
                  ),
                  inArray(
                    structuredObservations.relatedEntityId,
                    bookEntityIds,
                  ),
                ),
                eq(
                  structuredObservations.publicationState,
                  "published",
                ),
                lte(
                  structuredObservations.visibleFromChapter,
                  through,
                ),
              ),
            ),
          db
            .select({
              subjectEntityId:
                relationshipObservations.subjectEntityId,
              objectEntityId:
                relationshipObservations.objectEntityId,
              predicate: relationshipObservations.predicate,
              readerText: relationshipObservations.readerText,
              evidenceText: relationshipObservations.evidenceText,
            })
            .from(relationshipObservations)
            .where(
              and(
                or(
                  inArray(
                    relationshipObservations.subjectEntityId,
                    bookEntityIds,
                  ),
                  inArray(
                    relationshipObservations.objectEntityId,
                    bookEntityIds,
                  ),
                ),
                eq(
                  relationshipObservations.publicationState,
                  "published",
                ),
                lte(
                  relationshipObservations.visibleFromChapter,
                  through,
                ),
              ),
            ),
        ]);
      descriptiveClaims.push(...observationRows, ...detailRows);
      for (const relationship of relationshipRows) {
        const claim = {
          readerText:
            relationship.readerText ?? relationship.predicate,
          evidenceText: relationship.evidenceText,
        };
        if (
          /\b(?:bought|purchased|acquired|owns?|possesses?)\b/iu.test(
            `${relationship.predicate} ${claim.readerText}`,
          )
        ) {
          acquisitionRelationships.push(claim);
        }
        const endpoints = new Set([
          relationship.subjectEntityId,
          relationship.objectEntityId,
        ]);
        if (
          ritualEntityIds.some((entityId) => endpoints.has(entityId)) &&
          /\b(?:describ|contain|include|appear|written)\w*/iu.test(
            `${relationship.predicate} ${claim.readerText}`,
          )
        ) {
          ritualRelationships.push(claim);
        }
      }
    }

    const checks = evaluateDivinationBookCanary({
      titleEntityCount: bookEntityIds.length,
      descriptiveClaims,
      acquisitionRelationships,
      ritualRelationships,
      exactContinuityCounts,
      shortenedContinuity: {
        kleinReusesKleinMoretti: sameSingleEntity(
          "Klein",
          "Klein Moretti",
        ),
        tingenCityReusesCityOfTingen: sameSingleEntity(
          "Tingen City",
          "City of Tingen",
        ),
      },
    });
    return {
      through,
      checks,
      passed: checks.every((check) => check.passed),
      skipped: [],
    };
  } finally {
    await connection.end();
  }
}
