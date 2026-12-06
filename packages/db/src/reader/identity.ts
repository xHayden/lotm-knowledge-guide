import {
  and,
  asc,
  desc,
  eq,
  inArray,
  lte,
  sql,
} from "drizzle-orm";
import type { Database } from "../client";
import { stripTerminalNamePunctuation } from "../designations";
import type { EntityKind } from "../domain";
import {
  artifactSlugs,
  entities,
  entityNames,
  entityPresentations,
  evidenceSpans,
  ingestionRuns,
  relationshipObservations,
  reviewedIdentityDuplicates,
  sourceBlocks,
} from "../schema";
import type { ReaderTopic } from "./contracts";
import {
  activeClaimSql,
  identityPredicateSql,
} from "./eligibility";
import { visibleEntityKindSql } from "./entity-kinds";
import {
  isProperPrimaryDesignation,
  selectReaderDesignation,
  reviewedDesignationSql,
  type EligibleReaderDesignation,
} from "./policies";
import type { ReaderScope } from "./scope";

const PUBLISHED = "published" as const;
export const readerIdentityComponentStatusValues = ["confirmed"] as const;

export function readerTitleFallback(value: string) {
  // Read-side display hygiene: rows persisted before the write-side fix still
  // carry captured sentence punctuation ("Sailor."); strip it here so existing
  // corpora render clean without a re-run.
  const normalized = stripTerminalNamePunctuation(
    value.normalize("NFKC").replace(/\s+/g, " ").trim(),
  );
  const [first = "", ...rest] = [...normalized];
  return `${first.toLocaleUpperCase()}${rest.join("")}`;
}

// V2 removed the identity prose rewriters (canonicalizeIdentityReferenceText,
// canonicalizeKnownIdentityReferences, readerIdentityReferenceReplacements).
// Reader prose keeps its source-attested designations; navigation to the
// canonical object is handled by the entity-ID-keyed linking layer, not by
// case-insensitive string replacement, which corrupted article text.

export interface ReaderIdentitySeed {
  entityId: string;
  name: string;
  kind?: EntityKind;
}

export interface ReaderIdentityResolution {
  canonicalEntityId: string;
  memberEntityIds: readonly string[];
  canonicalName: EligibleReaderDesignation | null;
  secondaryNames: readonly string[];
  canonicalizeReaderReferences: boolean;
}

export function selectReaderIdentityPolicyWithinComponent(
  bookSlug: string,
  chapter: number,
  memberEntityIds: readonly string[],
  designations: readonly EligibleReaderDesignation[],
) {
  const memberSet = new Set(memberEntityIds);
  const componentDesignations = designations.filter((name) =>
    memberSet.has(name.entityId),
  );
  // A persona joins its bearer's page (Hayden, Dec 6 2026), so the persona's
  // own name must not head that page. When a person-kind member has a visible
  // primary name that could head a page on its own, persona names (entity kind
  // "identity") leave the heading pool; they stay on the page as secondary
  // names. Kinds are the chapter-visible kinds the model assigned; a component
  // without such a person keeps the plain hierarchy.
  // READER_PERSONA_HEADING=0 restores the plain latest-name hierarchy.
  const bearerHasPrimary =
    process.env.READER_PERSONA_HEADING !== "0" &&
    componentDesignations.some(
      (designation) =>
        designation.entityKind === "person" &&
        designation.firstKnownChapter <= chapter &&
        isProperPrimaryDesignation({
          ...designation,
          text: designation.displayName,
        }),
    );
  const headingPool = bearerHasPrimary
    ? componentDesignations.filter(
        (designation) => designation.entityKind !== "identity",
      )
    : componentDesignations;
  const selected = selectReaderDesignation(
    bookSlug,
    chapter,
    headingPool.map((designation) => ({
      ...designation,
      text: designation.displayName,
      chapter: designation.firstKnownChapter,
    })),
  );
  if (!selected) return null;
  const canonicalName =
    componentDesignations.find(
      (designation) => designation.id === selected.sourceName.id,
    ) ?? selected.sourceName;
  return {
    policyId: "designation-hierarchy",
    canonicalName,
    memberEntityIds: [...memberEntityIds],
    memberDesignations: componentDesignations,
    canonicalizeReaderReferences: memberEntityIds.length > 1,
  };
}

export class ReaderIdentityIndex {
  constructor(
    private readonly resolutionByEntityId: ReadonlyMap<
      string,
      ReaderIdentityResolution
    >,
  ) {}

  resolve(entityId: string): ReaderIdentityResolution {
    return (
      this.resolutionByEntityId.get(entityId) ?? {
        canonicalEntityId: entityId,
        memberEntityIds: [entityId],
        canonicalName: null,
        secondaryNames: [],
        canonicalizeReaderReferences: false,
      }
    );
  }

  canonicalEntityId(entityId: string) {
    return this.resolve(entityId).canonicalEntityId;
  }
}

async function loadEligibleDesignations(
  db: Database,
  scope: ReaderScope,
  entityIds?: readonly string[],
) {
  if (entityIds?.length === 0) return [];
  return db
    .select({
      id: entityNames.id,
      entityId: entityNames.entityId,
      normalizedName: entityNames.normalizedName,
      displayName: entityNames.displayName,
      // The curated designation wins the heading, and with it the URL, so the
      // public slug has to be resolved here too — not only on the canonical
      // name query. Coalesced for the same reason: an unprojected corpus keeps
      // linking by internal slug rather than emitting nothing.
      slug: sql<string>`coalesce(${artifactSlugs.slug}, ${entityNames.slug})`,
      firstKnownChapter: entityNames.visibleFromChapter,
      nameKind: entityNames.nameKind,
      namingReviewed: reviewedDesignationSql(),
      sourceOrder: sourceBlocks.order,
      evidenceStartCodePoint: evidenceSpans.startCodePoint,
      entityKind: visibleEntityKindSql(scope),
    })
    .from(entityNames)
    .innerJoin(entities, eq(entities.id, entityNames.entityId))
    .innerJoin(
      evidenceSpans,
      eq(evidenceSpans.id, entityNames.evidenceSpanId),
    )
    .innerJoin(
      sourceBlocks,
      eq(sourceBlocks.id, evidenceSpans.sourceBlockId),
    )
    .leftJoin(artifactSlugs, eq(artifactSlugs.entityNameId, entityNames.id))
    .where(
      and(
        eq(entityNames.bookId, scope.bookId),
        eq(entityNames.publicationState, PUBLISHED),
        lte(entityNames.visibleFromChapter, scope.chapter),
        activeClaimSql("entity_name", entityNames.id),
        entityIds
          ? inArray(entityNames.entityId, [...entityIds])
          : undefined,
      ),
    )
    .orderBy(
      asc(entityNames.visibleFromChapter),
      asc(sourceBlocks.order),
      asc(evidenceSpans.startCodePoint),
      asc(entityNames.createdAt),
      asc(entityNames.id),
    );
}

/** Reviewed duplicate pairs visible at the scope's chapter (succeeded runs). */
export async function loadReviewedIdentityDuplicatePairs(
  db: Database,
  scope: ReaderScope,
) {
  return db
    .select({
      leftEntityId: reviewedIdentityDuplicates.leftEntityId,
      rightEntityId: reviewedIdentityDuplicates.rightEntityId,
    })
    .from(reviewedIdentityDuplicates)
    .innerJoin(
      ingestionRuns,
      eq(ingestionRuns.id, reviewedIdentityDuplicates.ingestionRunId),
    )
    .where(
      and(
        eq(reviewedIdentityDuplicates.bookId, scope.bookId),
        lte(reviewedIdentityDuplicates.visibleFromChapter, scope.chapter),
        eq(ingestionRuns.bookId, scope.bookId),
        eq(ingestionRuns.chapter, reviewedIdentityDuplicates.visibleFromChapter),
        eq(ingestionRuns.state, "succeeded"),
      ),
    )
    .orderBy(
      asc(reviewedIdentityDuplicates.visibleFromChapter),
      asc(reviewedIdentityDuplicates.leftEntityId),
      asc(reviewedIdentityDuplicates.rightEntityId),
    );
}

export async function resolveReaderIdentityIndex(
  db: Database,
  scope: ReaderScope,
  seeds: readonly ReaderIdentitySeed[],
) {
  const identityRows = await db
    .select({
      subjectEntityId: relationshipObservations.subjectEntityId,
      objectEntityId: relationshipObservations.objectEntityId,
      chapter: relationshipObservations.visibleFromChapter,
      createdAt: relationshipObservations.createdAt,
    })
    .from(relationshipObservations)
    .where(
      and(
        eq(relationshipObservations.bookId, scope.bookId),
        eq(relationshipObservations.publicationState, PUBLISHED),
        lte(relationshipObservations.visibleFromChapter, scope.chapter),
        identityPredicateSql(relationshipObservations.predicate),
        // A claimed, rumored, deduced, or disputed identity remains a graph
        // relationship. Only a source-confirmed identity may collapse reader
        // articles and redirect aliases.
        inArray(
          relationshipObservations.epistemicStatus,
          readerIdentityComponentStatusValues,
        ),
        activeClaimSql("relationship", relationshipObservations.id),
      ),
    )
    .orderBy(
      desc(relationshipObservations.visibleFromChapter),
      desc(relationshipObservations.createdAt),
      desc(relationshipObservations.id),
    );

  const parent = new Map<string, string>();
  const find = (value: string): string => {
    const known = parent.get(value);
    if (!known) {
      parent.set(value, value);
      return value;
    }
    if (known === value) return value;
    const root = find(known);
    parent.set(value, root);
    return root;
  };
  const union = (left: string, right: string) => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) parent.set(rightRoot, leftRoot);
  };

  seeds.forEach((seed) => find(seed.entityId));
  for (const row of identityRows) {
    union(row.subjectEntityId, row.objectEntityId);
  }
  // The identity owner's reviewed duplicate verdicts (two published priors
  // judged one entity) union like confirmed identity claims, from their
  // chapter on, for runs that succeeded. Equal names still never union.
  // READER_IDENTITY_DUPLICATES=0 ignores them for A/B.
  if (process.env.READER_IDENTITY_DUPLICATES !== "0") {
    for (const row of await loadReviewedIdentityDuplicatePairs(db, scope)) {
      union(row.leftEntityId, row.rightEntityId);
    }
  }

  // The ledger owns identity. Equal designations never authorize a union,
  // including when this projection supplies historian candidates/neighbors:
  // only source-backed confirmed identity edges and the identity owner's
  // reviewed duplicate verdicts may form a reader identity component.
  // Editorial policies choose
  // a preferred designation *within* an established component; they must
  // never reveal that two otherwise disconnected designations are one topic.
  const membersByRoot = new Map<string, string[]>();
  for (const entityId of parent.keys()) {
    const root = find(entityId);
    const members = membersByRoot.get(root) ?? [];
    members.push(entityId);
    membersByRoot.set(root, members);
  }

  const resolutionByEntityId = new Map<
    string,
    ReaderIdentityResolution
  >();
  const componentDesignations = await loadEligibleDesignations(
    db,
    scope,
    [...parent.keys()],
  );
  // Grouped once by component, in the statement's order, rather than scanned
  // per component: the same lists, linear in the seeds. Both endpoints of
  // every identity row share a component, so a component's first row is the
  // first row inside it.
  const designationsByRoot = new Map<string, typeof componentDesignations>();
  for (const designation of componentDesignations) {
    const root = find(designation.entityId);
    const designations = designationsByRoot.get(root) ?? [];
    designations.push(designation);
    designationsByRoot.set(root, designations);
  }
  const edgeCanonicalByRoot = new Map<string, string>();
  for (const row of identityRows) {
    const root = find(row.subjectEntityId);
    if (!edgeCanonicalByRoot.has(root)) {
      edgeCanonicalByRoot.set(root, row.subjectEntityId);
    }
  }
  for (const [root, members] of membersByRoot) {
    const designationResolution =
      selectReaderIdentityPolicyWithinComponent(
        scope.bookSlug,
        scope.chapter,
        members,
        designationsByRoot.get(root) ?? [],
      );
    const edgeCanonical = edgeCanonicalByRoot.get(root);
    const canonicalEntityId =
      designationResolution?.canonicalName.entityId ??
      edgeCanonical ??
      members[0]!;
    const resolution: ReaderIdentityResolution = {
      canonicalEntityId,
      memberEntityIds: [...members],
      canonicalName: designationResolution?.canonicalName ?? null,
      secondaryNames:
        designationResolution?.memberDesignations.map(
          (designation) => designation.displayName,
        ) ?? [],
      canonicalizeReaderReferences:
        designationResolution?.canonicalizeReaderReferences ?? false,
    };
    members.forEach((member) =>
      resolutionByEntityId.set(member, resolution),
    );
  }

  return new ReaderIdentityIndex(resolutionByEntityId);
}

export interface PresentedReaderTopics {
  topics: ReaderTopic[];
  bySourceEntityId: Map<string, ReaderTopic>;
  identity: ReaderIdentityIndex;
}

export async function presentReaderTopics(
  db: Database,
  scope: ReaderScope,
  inputTopics: readonly ReaderTopic[],
): Promise<PresentedReaderTopics> {
  const identity = await resolveReaderIdentityIndex(
    db,
    scope,
    inputTopics.map((topic) => ({
      entityId: topic.entityId,
      name: topic.sourceName ?? topic.name,
      kind: topic.kind,
    })),
  );
  const canonicalEntityIds = [
    ...new Set(
      inputTopics.map((topic) =>
        identity.canonicalEntityId(topic.entityId),
      ),
    ),
  ];
  if (canonicalEntityIds.length === 0) {
    return {
      topics: [],
      bySourceEntityId: new Map(),
      identity,
    };
  }

  const [canonicalNames, presentations] = await Promise.all([
    db
      .select({
        entityId: entityNames.entityId,
        id: entityNames.id,
        // Every reader topic list funnels through here, so resolving the
        // public URL once at this join is what makes `/klein-moretti` appear
        // everywhere the guide links a topic. The projection is left-joined and
        // coalesced: a corpus whose slugs have not been projected yet keeps
        // linking by the internal slug instead of emitting dead hrefs.
        slug: sql<string>`coalesce(${artifactSlugs.slug}, ${entityNames.slug})`,
        name: entityNames.displayName,
        firstKnownChapter: entityNames.visibleFromChapter,
        kind: visibleEntityKindSql(scope),
        nameKind: entityNames.nameKind,
        namingReviewed: reviewedDesignationSql(),
        sourceOrder: sourceBlocks.order,
        evidenceStartCodePoint: evidenceSpans.startCodePoint,
      })
      .from(entityNames)
      .innerJoin(entities, eq(entities.id, entityNames.entityId))
      .innerJoin(
        evidenceSpans,
        eq(evidenceSpans.id, entityNames.evidenceSpanId),
      )
      .innerJoin(
        sourceBlocks,
        eq(sourceBlocks.id, evidenceSpans.sourceBlockId),
      )
      .leftJoin(
        artifactSlugs,
        eq(artifactSlugs.entityNameId, entityNames.id),
      )
      .where(
        and(
          eq(entityNames.bookId, scope.bookId),
          inArray(entityNames.entityId, canonicalEntityIds),
          eq(entityNames.publicationState, PUBLISHED),
          lte(entityNames.visibleFromChapter, scope.chapter),
          activeClaimSql("entity_name", entityNames.id),
        ),
      )
      .orderBy(
        asc(entityNames.entityId),
        asc(entityNames.visibleFromChapter),
        asc(sourceBlocks.order),
        asc(evidenceSpans.startCodePoint),
        asc(entityNames.id),
      ),
    db
      .selectDistinctOn([entityPresentations.entityId], {
        entityId: entityPresentations.entityId,
        title: entityPresentations.title,
        description: entityPresentations.shortDescription,
      })
      .from(entityPresentations)
      .where(
        and(
          eq(entityPresentations.bookId, scope.bookId),
          inArray(entityPresentations.entityId, canonicalEntityIds),
          eq(entityPresentations.publicationState, PUBLISHED),
          lte(entityPresentations.visibleFromChapter, scope.chapter),
          activeClaimSql(
            "entity_presentation",
            entityPresentations.id,
          ),
        ),
      )
      .orderBy(
        entityPresentations.entityId,
        desc(entityPresentations.visibleFromChapter),
        desc(entityPresentations.createdAt),
        desc(entityPresentations.id),
      ),
  ]);
  const canonicalNamesByEntity = new Map<
    string,
    typeof canonicalNames
  >();
  for (const name of canonicalNames) {
    const names = canonicalNamesByEntity.get(name.entityId) ?? [];
    names.push(name);
    canonicalNamesByEntity.set(name.entityId, names);
  }
  const canonicalNameById = new Map(
    [...canonicalNamesByEntity].flatMap(([entityId, names]) => {
      const selected = selectReaderDesignation(
        scope.bookSlug,
        scope.chapter,
        names.map((name) => ({
          ...name,
          text: name.name,
          chapter: name.firstKnownChapter,
        })),
      );
      return selected
        ? [[entityId, selected.sourceName] as const]
        : [];
    }),
  );
  const presentationById = new Map(
    presentations.map((presentation) => [
      presentation.entityId,
      presentation,
    ]),
  );

  const bySourceEntityId = new Map<string, ReaderTopic>();
  const topics = inputTopics.flatMap((topic) => {
    const resolution = identity.resolve(topic.entityId);
    const storedName = canonicalNameById.get(
      resolution.canonicalEntityId,
    );
    if (!storedName) return [];
    const curatedName = resolution.canonicalName;
    const sourceName = curatedName?.displayName ?? storedName.name;
    const presentation = presentationById.get(
      resolution.canonicalEntityId,
    );
    const presented: ReaderTopic = {
      entityId: resolution.canonicalEntityId,
      slug: curatedName?.slug ?? storedName.slug,
      sourceName,
      name: readerTitleFallback(sourceName),
      description: presentation?.description ?? topic.description,
      firstKnownChapter:
        curatedName?.firstKnownChapter ??
        storedName.firstKnownChapter,
      kind: storedName.kind,
      nameKind:
        curatedName?.nameKind ?? storedName.nameKind,
    };
    bySourceEntityId.set(topic.entityId, presented);
    return [presented];
  });
  return { topics, bySourceEntityId, identity };
}
