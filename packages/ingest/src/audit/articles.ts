import {
  activeClaimSql,
  books,
  createDatabase,
  createReaderScope,
  entities,
  entityNames,
  entityPresentations,
  entitySnapshots,
  getEntityPage,
  loadVisiblePreferredNameRows,
  type ReaderEntityPage,
} from "@lotm/db";
import { and, desc, eq, lte, sql } from "drizzle-orm";
import type { IngestionConfig } from "../config";
import {
  containmentSimilarity,
  hasDefinitionFirstEditorialLead,
  hasDirectQuotation,
  hasEpisodicEditorialLead,
  hasEditorialMetaProse,
  hasInternalCitationMarkers,
  hasWeakEditorialLead,
  maximumEditorialSummaryLength,
  mentionsTopicName,
  statementDefinesSubject,
  stripAttestedQuotationMarks,
  stripInternalCitationMarkers,
  subsumptionSimilarity,
} from "@lotm/editorial";
import {
  isOwnableEditorialClaim,
  pageClaims,
} from "../pipeline/snapshots";

export {
  containmentSimilarity,
  hasDefinitionFirstEditorialLead,
  hasDirectQuotation,
  hasEpisodicEditorialLead,
  hasEditorialMetaProse,
  hasInternalCitationMarkers,
  hasRepetitiveArticleProse,
  hasWeakEditorialLead,
  maximumEditorialSummaryLength,
  mentionsTopicName,
  statementDefinesSubject,
  stripAttestedQuotationMarks,
  stripInternalCitationMarkers,
  subsumptionSimilarity,
} from "@lotm/editorial";

type FailureCode =
  | "NO_EDITORIAL_SUMMARY"
  | "NO_READER_CONTEXT"
  | "SUMMARY_TOO_SHORT"
  | "SUMMARY_TOO_LONG"
  | "SUMMARY_CONTAINS_DIRECT_QUOTATION"
  | "SUMMARY_EXPOSES_GRAPH_NOTATION"
  | "SUMMARY_EDITORIAL_META"
  | "SUMMARY_MISSING_SUBJECT"
  | "SUMMARY_WEAK_LEAD"
  | "SUMMARY_EPISODIC_LEAD"
  | "SUMMARY_NOT_DEFINITION_FIRST"
  | "MISSING_CHAPTER_UPDATE"
  | "UPDATE_CITATION_OVERBROAD"
  | "UPDATE_CITATION_UNRELATED"
  | "UPDATE_NOT_STANDALONE"
  | "UPDATE_EDITORIAL_META"
  | "SPARSE_CONTEXT_UNUSED"
  | "BROKEN_RELATED_LINK"
  | "DUPLICATE_VISIBLE_NAME"
  | "DUPLICATE_ACTIVE_PRESENTATION"
  | "DUPLICATE_ACTIVE_SNAPSHOT"
  | "NON_LOOKUP_WORTHY_PERSON_TOPIC";

interface AuditFailure {
  code: FailureCode;
  entityId: string;
  chapter?: number;
  name?: string;
}

function allClaims(page: ReaderEntityPage) {
  return [
    ...page.observations,
    ...page.structuredDetails,
    ...page.relationships,
    ...page.contextualMentions,
  ];
}

export function claimsAtSummaryBoundary<T extends { chapter: number }>(
  claims: readonly T[],
  summaryChapter: number | null,
) {
  if (summaryChapter === null) return [];
  return claims.filter((claim) => claim.chapter <= summaryChapter);
}

async function mapWithConcurrency<T, R>(
  values: T[],
  concurrency: number,
  operation: (value: T) => Promise<R>,
) {
  const output = new Array<R>(values.length);
  let cursor = 0;
  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, values.length) },
      async () => {
        while (cursor < values.length) {
          const index = cursor;
          cursor += 1;
          output[index] = await operation(values[index] as T);
        }
      },
    ),
  );
  return output;
}

export async function auditReaderArticles(
  config: IngestionConfig,
  requestedThrough?: number,
  includeNames = false,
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
    if (!book) throw new Error("AUDIT_BOOK_NOT_CONFIGURED");
    const chapter = Math.min(
      requestedThrough ?? book.publishedThroughChapter,
      book.publishedThroughChapter,
    );
    const scope = createReaderScope({
      bookId: book.id,
      bookSlug: config.BOOK_SLUG,
      requestedChapter: chapter,
      publishedThroughChapter: book.publishedThroughChapter,
    });
    const visibleNames = await loadVisiblePreferredNameRows(db, scope);
    const loaded = await mapWithConcurrency(
      visibleNames,
      8,
      async (name) => ({
        source: name,
        // Mirrors the editorial projection's write-time view: name union pinned off.
        page: await getEntityPage(db, scope, name.slug, { nameUnion: false }),
      }),
    );
    const pages = new Map<string, ReaderEntityPage>();
    const sourceToCanonical = new Map<string, string>();
    for (const item of loaded) {
      if (!item.page) continue;
      pages.set(item.page.topic.entityId, item.page);
      sourceToCanonical.set(
        item.source.entityId,
        item.page.topic.entityId,
      );
    }
    const failures: AuditFailure[] = [];
    const push = (
      code: FailureCode,
      page: ReaderEntityPage,
      failureChapter?: number,
    ) =>
      failures.push({
        code,
        entityId: page.topic.entityId,
        chapter: failureChapter,
        name: includeNames ? page.topic.name : undefined,
      });

    const [duplicateSnapshots, duplicatePresentations] =
      await Promise.all([
        db
          .select({
            entityId: entitySnapshots.entityId,
            boundaryChapter: entitySnapshots.visibleFromChapter,
          })
          .from(entitySnapshots)
          .where(
            and(
              eq(entitySnapshots.bookId, book.id),
              eq(entitySnapshots.publicationState, "published"),
              lte(entitySnapshots.visibleFromChapter, chapter),
              activeClaimSql("snapshot", entitySnapshots.id),
            ),
          )
          .groupBy(
            entitySnapshots.entityId,
            entitySnapshots.visibleFromChapter,
          )
          .having(sql`count(*) > 1`),
        db
          .select({
            entityId: entityPresentations.entityId,
            boundaryChapter: entityPresentations.visibleFromChapter,
          })
          .from(entityPresentations)
          .where(
            and(
              eq(entityPresentations.bookId, book.id),
              eq(entityPresentations.publicationState, "published"),
              lte(entityPresentations.visibleFromChapter, chapter),
              activeClaimSql(
                "entity_presentation",
                entityPresentations.id,
              ),
            ),
          )
          .groupBy(
            entityPresentations.entityId,
            entityPresentations.visibleFromChapter,
          )
          .having(sql`count(*) > 1`),
      ]);
    for (const duplicate of duplicateSnapshots) {
      const page = pages.get(
        sourceToCanonical.get(duplicate.entityId) ??
          duplicate.entityId,
      );
      if (page) {
        push(
          "DUPLICATE_ACTIVE_SNAPSHOT",
          page,
          duplicate.boundaryChapter,
        );
      }
    }
    for (const duplicate of duplicatePresentations) {
      const page = pages.get(
        sourceToCanonical.get(duplicate.entityId) ??
          duplicate.entityId,
      );
      if (page) {
        push(
          "DUPLICATE_ACTIVE_PRESENTATION",
          page,
          duplicate.boundaryChapter,
        );
      }
    }

    for (const page of pages.values()) {
      const claims = allClaims(page);
      const summaryClaims = claimsAtSummaryBoundary(
        claims,
        page.summaryChapter,
      );
      const sourceName = page.topic.sourceName ?? page.topic.name;
      // The projection gate only generates an overview for entities with an
      // OWNABLE claim (own claims, subject-defining incoming relationships,
      // same-named-sibling mentions). Mirror that rule here, or every
      // correctly-ungated contextual-only entity becomes a permanently failing
      // audit entry driving a non-convergent repair loop.
      const ownableClaims = pageClaims(page, {
        safeInverse: config.EDITORIAL_SAFE_INVERSE !== "0",
      }).filter((claim) =>
        isOwnableEditorialClaim(claim, sourceName),
      );
      const quotes = claims.flatMap((claim) =>
        claim.quote ? [claim.quote] : [],
      );
      if (claims.length === 0) {
        push("NO_READER_CONTEXT", page);
      }
      if (ownableClaims.length > 0 && !page.summary) {
        push("NO_EDITORIAL_SUMMARY", page);
      }
      if (
        page.summary &&
        page.summary.length < 30
      ) {
        push("SUMMARY_TOO_SHORT", page);
      }
      if (
        page.summary &&
        page.summary.length > maximumEditorialSummaryLength
      ) {
        push("SUMMARY_TOO_LONG", page);
      }
      if (page.summary && hasDirectQuotation(page.summary)) {
        push("SUMMARY_CONTAINS_DIRECT_QUOTATION", page);
      }
      if (
        page.summary &&
        (/\s—\s[\p{Letter}\p{Number}_ ]+\s—\s/iu.test(page.summary) ||
          hasInternalCitationMarkers(page.summary))
      ) {
        push("SUMMARY_EXPOSES_GRAPH_NOTATION", page);
      }
      if (page.summary && hasEditorialMetaProse(page.summary)) {
        push("SUMMARY_EDITORIAL_META", page);
      }
      if (
        page.summary &&
        ![
          sourceName,
          page.topic.name,
          ...page.aliases.map((alias) => alias.name),
        ].some((name) =>
          mentionsTopicName(page.summary as string, name),
        )
      ) {
        push("SUMMARY_MISSING_SUBJECT", page);
      }
      if (
        page.summary &&
        hasWeakEditorialLead(
          page.summary,
          sourceName,
          summaryClaims.length,
        )
      ) {
        push("SUMMARY_WEAK_LEAD", page);
      }
      if (
        page.summary &&
        hasEpisodicEditorialLead(
          page.summary,
          sourceName,
          summaryClaims.length,
          page.topic.kind,
        )
      ) {
        push("SUMMARY_EPISODIC_LEAD", page);
      }
      if (
        page.summary &&
        !hasDefinitionFirstEditorialLead(
          page.summary,
          sourceName,
          summaryClaims.map((claim) => claim.text),
        )
      ) {
        push("SUMMARY_NOT_DEFINITION_FIRST", page);
      }
      // Chapter updates are only expected for chapters that carried an OWNABLE
      // claim — a chapter where the entity was merely name-dropped in another
      // topic's claims never produced (and must not demand) an update.
      const claimChapters = new Set(
        ownableClaims
          .filter(
            (claim) =>
              claim.chapter >= page.topic.firstKnownChapter,
          )
          .map((claim) => claim.chapter),
      );
      const updateByChapter = new Map(
        page.chapterUpdates.map((update) => [update.chapter, update]),
      );
      for (const claimChapter of claimChapters) {
        if (!updateByChapter.has(claimChapter)) {
          push("MISSING_CHAPTER_UPDATE", page, claimChapter);
        }
      }
      for (const update of page.chapterUpdates) {
        for (const item of update.items) {
          if (item.claimIds.length > 3) {
            push("UPDATE_CITATION_OVERBROAD", page, update.chapter);
          }
          if (
            item.claimIds.length === 0 ||
            !item.claimIds.some((claimId) => {
              const claim = claims.find(
                (candidate) => candidate.id === claimId,
              );
              return (
                claim &&
                subsumptionSimilarity(item.text, claim.text) >= 0.18
              );
            })
          ) {
            push("UPDATE_CITATION_UNRELATED", page, update.chapter);
          }
          if (
            /^[a-z]/.test(item.text) ||
            /^(and|but|or|which)\b/i.test(item.text)
          ) {
            push("UPDATE_NOT_STANDALONE", page, update.chapter);
          }
          if (hasEditorialMetaProse(item.text)) {
            push("UPDATE_EDITORIAL_META", page, update.chapter);
          }
        }
      }
      const directCount =
        page.observations.length + page.structuredDetails.length;
      const contextualTopics = [
        ...page.relationships.map(
          (relationship) => relationship.relatedTopic.name,
        ),
        ...page.contextualMentions.map(
          (mention) => mention.sourceTopic.name,
        ),
      ];
      if (
        page.summary &&
        directCount <= 1 &&
        contextualTopics.length > 0 &&
        !contextualTopics.some((name) =>
          mentionsTopicName(page.summary as string, name),
        )
      ) {
        push("SPARSE_CONTEXT_UNUSED", page);
      }
      for (const relationship of page.relationships) {
        const related = await getEntityPage(
          db,
          scope,
          relationship.relatedTopic.slug,
          { nameUnion: false },
        );
        if (!related) push("BROKEN_RELATED_LINK", page);
      }
    }

    const duplicateGroups = new Map<string, Set<string>>();
    for (const name of visibleNames) {
      const canonicalId =
        sourceToCanonical.get(name.entityId) ?? name.entityId;
      const key = `${name.kind}\0${name.normalizedName}`;
      const values = duplicateGroups.get(key) ?? new Set<string>();
      values.add(canonicalId);
      duplicateGroups.set(key, values);
    }
    for (const canonicalIds of duplicateGroups.values()) {
      if (canonicalIds.size < 2) continue;
      for (const entityId of canonicalIds) {
        const page = pages.get(entityId);
        if (page) push("DUPLICATE_VISIBLE_NAME", page);
      }
    }

    const personFragmentCandidates = [];
    const personNames = visibleNames.filter(
      (name) => name.kind === "person",
    );
    for (const shortName of personNames) {
      const shortTokens =
        shortName.normalizedName.match(/[\p{L}\p{N}'’.-]+/gu) ?? [];
      if (shortTokens.length !== 1) continue;
      for (const longName of personNames) {
        if (shortName.entityId === longName.entityId) continue;
        const longTokens =
          longName.normalizedName.match(/[\p{L}\p{N}'’.-]+/gu) ?? [];
        if (
          longTokens.length < 2 ||
          (shortTokens[0] !== longTokens[0] &&
            shortTokens[0] !== longTokens.at(-1))
        ) {
          continue;
        }
        const shortCanonical =
          sourceToCanonical.get(shortName.entityId) ??
          shortName.entityId;
        const longCanonical =
          sourceToCanonical.get(longName.entityId) ??
          longName.entityId;
        if (shortCanonical === longCanonical) continue;
        personFragmentCandidates.push({
          shortEntityId: shortName.entityId,
          longEntityId: longName.entityId,
          shortName: includeNames ? shortName.name : undefined,
          longName: includeNames ? longName.name : undefined,
        });
      }
    }

    const failureCounts = Object.fromEntries(
      [...new Set(failures.map((failure) => failure.code))]
        .sort()
        .map((code) => [
          code,
          failures.filter((failure) => failure.code === code).length,
        ]),
    );
    return {
      chapter,
      visibleNameRecords: visibleNames.length,
      canonicalArticles: pages.size,
      passingArticles:
        pages.size -
        new Set(failures.map((failure) => failure.entityId)).size,
      failureCounts,
      failures,
      possibleUnresolvedPersonNameFragments:
        personFragmentCandidates.length,
      identityCandidates: includeNames
        ? personFragmentCandidates
        : undefined,
    };
  } finally {
    await connection.end();
  }
}
