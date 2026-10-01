import { books, documents, entities, ingestionRuns, reviewedIdentityDistinctions, reviewedIdentityOccurrences, sourceBlocks, type Database } from "@lotm/db";
import { and, eq, getTableColumns, inArray, lte, or, sql } from "drizzle-orm";
import { z } from "zod";

const distinctionJudgmentSourceSchema = z.object({
  sourceBlockId: z.string().min(1),
  sourceBlockDatabaseId: z.string().min(1),
  textHash: z.string().min(1),
}).strict();
const distinctionJudgmentContextSchema = z.object({
  currentMeaning: z.string().trim().min(1),
  shownCompleteCurrentSources: z.array(distinctionJudgmentSourceSchema),
  inspectedCompleteCurrentSources: z.array(distinctionJudgmentSourceSchema),
}).strict();

/** Legacy rows use their linked occurrence; revised rows preserve judgment-local context. */
export function preferredDistinctionJudgmentContext<Row extends {
  candidateBinding: { candidateHandle: string; judgmentContext?: unknown };
  currentMeaning: string;
  shownCompleteCurrentSources: unknown;
  inspectedCompleteCurrentSources: unknown;
}>(row: Row) {
  const candidate = row.candidateBinding.judgmentContext;
  if (candidate === undefined) return row;
  const parsed = distinctionJudgmentContextSchema.safeParse(candidate);
  if (!parsed.success) throw new Error("IDENTITY_CONTEXT_JUDGMENT_CONTEXT_INVALID", { cause: parsed.error });
  return {
    ...row,
    currentMeaning: parsed.data.currentMeaning,
    shownCompleteCurrentSources: parsed.data.shownCompleteCurrentSources,
    inspectedCompleteCurrentSources: parsed.data.inspectedCompleteCurrentSources,
  };
}

type Input = {
  bookId: string;
  boundaryChapter: number;
  /** Exposed prior IDs only; each component includes its N-1 confirmed members. */
  entityIds: readonly string[];
  memberEntityIdsByCandidateId: ReadonlyMap<string, readonly string[]>;
};
export type ReviewedIdentityOccurrenceRow = typeof reviewedIdentityOccurrences.$inferSelect & { sourceBlockText: string };
type Entry = { availability: "recorded" | "legacy_unavailable"; occurrenceCount: number; origin: ReviewedIdentityOccurrenceRow | null; latest: ReviewedIdentityOccurrenceRow | null };

/** Private, chapter-gated operational history, never a binding identity rule. */
export async function loadReviewedIdentityContextForCandidates(db: Database, input: Input) {
  if (!Number.isInteger(input.boundaryChapter) || input.boundaryChapter < 0)
    throw new Error("IDENTITY_CONTEXT_BOUNDARY_INVALID");
  const entityIds = [...new Set(input.entityIds)];
  if (entityIds.length !== input.entityIds.length || entityIds.length > 8)
    throw new Error("IDENTITY_CONTEXT_CANDIDATE_LIMIT");
  const byEntityId = new Map<string, Entry>(entityIds.map((id) => [id, {
    availability: "legacy_unavailable", occurrenceCount: 0, origin: null, latest: null,
  }]));
  if (entityIds.length === 0) return { byEntityId, distinctions: [] as DistinctionWithCandidates[] };
  if (input.boundaryChapter === 0) throw new Error("IDENTITY_CONTEXT_PRIOR_AT_ZERO");

  const components = new Map<string, readonly string[]>();
  const keyByCandidateId = new Map<string, string>();
  const keyByMemberId = new Map<string, string>();
  for (const candidateId of entityIds) {
    const supplied = input.memberEntityIdsByCandidateId.get(candidateId);
    if (!supplied?.length || !supplied.includes(candidateId))
      throw new Error("IDENTITY_CONTEXT_COMPONENT_MISSING");
    const members = [...new Set(supplied)].sort();
    const key = members.join("|");
    for (const memberId of members) {
      const otherKey = keyByMemberId.get(memberId);
      if (otherKey && otherKey !== key)
        throw new Error("IDENTITY_CONTEXT_COMPONENT_OVERLAP_INCONSISTENT");
      keyByMemberId.set(memberId, key);
    }
    components.set(key, members);
    keyByCandidateId.set(candidateId, key);
  }
  const [book] = await db.select({ publishedThroughChapter: books.publishedThroughChapter })
    .from(books).where(eq(books.id, input.bookId));
  if (!book || book.publishedThroughChapter < input.boundaryChapter)
    throw new Error("IDENTITY_CONTEXT_BOOK_BOUNDARY_UNPUBLISHED");
  const memberIds = [...keyByMemberId.keys()];
  const registered = await db.select({ id: entities.id, bookId: entities.bookId, originChapter: entities.originChapter })
    .from(entities).where(inArray(entities.id, memberIds));
  if (registered.length !== memberIds.length || registered.some((row) =>
    row.bookId !== input.bookId || row.originChapter > input.boundaryChapter))
    throw new Error("IDENTITY_CONTEXT_COMPONENT_ENTITY_INVALID");

  // One scoped read ranks origin/latest per N-1 confirmed component. Duplicate
  // exposed IDs in one component intentionally receive the same history.
  const occurrence = reviewedIdentityOccurrences;
  const componentCase = sql<string>`case ${occurrence.entityId} ${sql.join(
    memberIds.map((id) => sql`when ${id}::uuid then ${keyByMemberId.get(id)!}`), sql` `,
  )} end`;
  const rankedOccurrences = db.select({
    ...getTableColumns(occurrence), sourceBlockText: sql<string>`${sourceBlocks.exactText}`.as("source_block_text"),
    componentKey: componentCase.as("component_key"),
    occurrenceCount: sql<number>`count(*) over (partition by ${componentCase})`.as("occurrence_count"),
    originRank: sql<number>`row_number() over (partition by ${componentCase} order by ${occurrence.visibleFromChapter} asc, ${sourceBlocks.order} asc, ${occurrence.startCodePoint} asc, ${occurrence.id} asc)`.as("origin_rank"),
    latestRank: sql<number>`row_number() over (partition by ${componentCase} order by ${occurrence.visibleFromChapter} desc, ${sourceBlocks.order} desc, ${occurrence.startCodePoint} desc, ${occurrence.id} desc)`.as("latest_rank"),
  }).from(occurrence)
    .innerJoin(ingestionRuns, eq(ingestionRuns.id, occurrence.ingestionRunId))
    .innerJoin(documents, eq(documents.id, occurrence.sourceDocumentId))
    .innerJoin(sourceBlocks, eq(sourceBlocks.id, occurrence.sourceBlockId))
    .where(and(eq(occurrence.bookId, input.bookId), inArray(occurrence.entityId, memberIds),
      lte(occurrence.visibleFromChapter, input.boundaryChapter),
      eq(ingestionRuns.bookId, input.bookId), eq(ingestionRuns.chapter, occurrence.visibleFromChapter),
      eq(ingestionRuns.state, "succeeded"), eq(documents.bookId, input.bookId),
      eq(documents.canonicalChapter, occurrence.visibleFromChapter),
      eq(documents.contentHash, occurrence.sourceContentHash),
      eq(sourceBlocks.documentId, occurrence.sourceDocumentId),
      eq(sourceBlocks.textHash, occurrence.sourceBlockTextHash)))
    .as("ranked_identity_occurrences");
  const occurrenceRows = await db.select().from(rankedOccurrences)
    .where(or(eq(rankedOccurrences.originRank, 1), eq(rankedOccurrences.latestRank, 1)));
  const entryByComponent = new Map<string, Entry>();
  for (const key of components.keys()) entryByComponent.set(key, {
    availability: "legacy_unavailable", occurrenceCount: 0, origin: null, latest: null,
  });
  for (const row of occurrenceRows) {
    const { componentKey, occurrenceCount, originRank, latestRank, ...record } = row;
    const entry = entryByComponent.get(componentKey);
    if (!entry) throw new Error("IDENTITY_CONTEXT_COMPONENT_QUERY_INVALID");
    entry.availability = "recorded";
    entry.occurrenceCount = Number(occurrenceCount);
    if (Number(originRank) === 1) entry.origin = record;
    if (Number(latestRank) === 1) entry.latest = record;
  }
  for (const candidateId of entityIds)
    byEntityId.set(candidateId, entryByComponent.get(keyByCandidateId.get(candidateId)!)!);

  // One scoped query returns only the latest record for each stored raw pair.
  // Select the latest among a logical component pair without fetching a full
  // 1k-chapter history or making one round trip per exposed candidate pair.
  const latestByPair = new Map<string, NonNullable<Awaited<ReturnType<typeof loadLatestDistinctions>>>[number]>();
  for (const row of await loadLatestDistinctions(db, input, memberIds)) {
    const leftKey = keyByMemberId.get(row.leftEntityId);
    const rightKey = keyByMemberId.get(row.rightEntityId);
    if (!leftKey || !rightKey || leftKey === rightKey) continue;
    const pairKey = [leftKey, rightKey].sort().join("\u0001");
    const prior = latestByPair.get(pairKey);
    if (!prior || row.visibleFromChapter > prior.visibleFromChapter ||
      (row.visibleFromChapter === prior.visibleFromChapter && row.sourceBlockOrder > prior.sourceBlockOrder) ||
      (row.visibleFromChapter === prior.visibleFromChapter && row.sourceBlockOrder === prior.sourceBlockOrder &&
        (row.originStartCodePoint > prior.originStartCodePoint ||
          (row.originStartCodePoint === prior.originStartCodePoint &&
            (row.comparisonIndex > prior.comparisonIndex ||
              (row.comparisonIndex === prior.comparisonIndex && row.id > prior.id))))))
      latestByPair.set(pairKey, row);
  }
  const distinctions: DistinctionWithCandidates[] = [];
  for (let i = 0; i < entityIds.length; i++) for (let j = i + 1; j < entityIds.length; j++) {
    const first = entityIds[i]!, second = entityIds[j]!;
    const firstKey = keyByCandidateId.get(first)!, secondKey = keyByCandidateId.get(second)!;
    if (firstKey === secondKey) continue;
    const pairKey = [firstKey, secondKey].sort().join("\u0001");
    const row = latestByPair.get(pairKey);
    if (!row) continue;
    const { rawPairRank: _rank, sourceBlockOrder: _order, ...record } = row;
    distinctions.push({ ...record,
      leftCandidateId: firstKey === keyByMemberId.get(row.leftEntityId) ? first : second,
      rightCandidateId: firstKey === keyByMemberId.get(row.rightEntityId) ? first : second,
    });
  }
  return { byEntityId, distinctions };
}

async function loadLatestDistinctions(db: Database, input: Input, memberIds: readonly string[]) {
  const distinction = reviewedIdentityDistinctions;
  const occurrence = reviewedIdentityOccurrences;
  const ranked = db.select({
    ...getTableColumns(distinction), currentMeaning: occurrence.reviewedMeaning,
    originOccurrenceCandidateId: occurrence.candidateId,
    originSourceBlockId: occurrence.sourceBlockId,
    originSourceBlockText: sql<string>`${sourceBlocks.exactText}`.as("origin_source_block_text"),
    originExactText: sql<string>`${occurrence.exactText}`.as("origin_exact_text"),
    originExactTextHash: occurrence.exactTextHash,
    originStartCodePoint: occurrence.startCodePoint,
    originEndCodePoint: occurrence.endCodePoint,
    shownCompleteCurrentSources: occurrence.shownCompleteCurrentSources,
    inspectedCompleteCurrentSources: occurrence.inspectedCompleteCurrentSources,
    sourceBlockOrder: sourceBlocks.order,
    rawPairRank: sql<number>`row_number() over (partition by ${distinction.leftEntityId}, ${distinction.rightEntityId} order by ${distinction.visibleFromChapter} desc, ${sourceBlocks.order} desc, ${occurrence.startCodePoint} desc, ${distinction.comparisonIndex} desc, ${distinction.id} desc)`.as("raw_pair_rank"),
  }).from(distinction)
    .innerJoin(occurrence, eq(occurrence.id, distinction.originOccurrenceId))
    .innerJoin(ingestionRuns, eq(ingestionRuns.id, distinction.ingestionRunId))
    .innerJoin(documents, eq(documents.id, occurrence.sourceDocumentId))
    .innerJoin(sourceBlocks, eq(sourceBlocks.id, occurrence.sourceBlockId))
    .where(and(eq(distinction.bookId, input.bookId),
      inArray(distinction.leftEntityId, memberIds),
      inArray(distinction.rightEntityId, memberIds),
      lte(distinction.visibleFromChapter, input.boundaryChapter),
      eq(ingestionRuns.bookId, input.bookId), eq(ingestionRuns.chapter, distinction.visibleFromChapter),
      eq(ingestionRuns.state, "succeeded"), eq(occurrence.bookId, distinction.bookId),
      eq(occurrence.entityId, distinction.subjectEntityId),
      eq(occurrence.ingestionRunId, distinction.ingestionRunId),
      eq(occurrence.visibleFromChapter, distinction.visibleFromChapter),
      eq(documents.bookId, input.bookId), eq(documents.canonicalChapter, distinction.visibleFromChapter),
      eq(documents.contentHash, occurrence.sourceContentHash),
      eq(sourceBlocks.documentId, occurrence.sourceDocumentId),
      eq(sourceBlocks.textHash, occurrence.sourceBlockTextHash)))
    .as("ranked_identity_distinctions");
  const rows = await db.select().from(ranked).where(eq(ranked.rawPairRank, 1));
  return rows.map(preferredDistinctionJudgmentContext);
}

type DistinctionWithCandidates = Omit<Awaited<ReturnType<typeof loadLatestDistinctions>>[number], "rawPairRank" | "sourceBlockOrder"> & {
  leftCandidateId: string; rightCandidateId: string;
};
export type ReviewedIdentityDistinctionRow = DistinctionWithCandidates;

export type ReviewedIdentityCandidateContext = Awaited<ReturnType<typeof loadReviewedIdentityContextForCandidates>>;
