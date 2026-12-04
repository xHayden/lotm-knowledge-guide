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
  preferredNormalizedNames?: ReadonlySet<string>,
) {
  const memberSet = new Set(memberEntityIds);
  const componentDesignations = designations.filter((name) =>
    memberSet.has(name.entityId),
  );
  // Legacy name-union rollback only: restrict the heading pool to the SHARED
  // union-key designation(s). Name equality does not prove identity. Without
  // this legacy restriction, latest-proper-primary recency
  // lets a chimera member's foreign designation win the merged heading
  // ("Unit Five" heading the merged Klein page). Falls back to the full pool
  // only if no key designation is chapter-visible (cannot happen for a union
  // that actually fired, but stay safe). Edge-formed components pass no keys
  // and keep the existing policy byte-identically.
  const preferredPool =
    preferredNormalizedNames && preferredNormalizedNames.size > 0
      ? componentDesignations.filter((designation) =>
          preferredNormalizedNames.has(designation.normalizedName),
        )
      : [];
  const headingPool =
    preferredPool.length > 0 ? preferredPool : componentDesignations;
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
    })
    .from(entityNames)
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

const NAME_UNION_STOPWORDS = new Set(["the", "a", "an", "of", "and"]);

export interface NameUnionRow {
  entityId: string;
  normalizedName: string;
  displayName: string;
  visibleFromChapter: number;
  kind: string | null;
}

/**
 * Legacy name-union heuristic, retained ONLY for explicit rollback through
 * READER_LEDGER_IDENTITY_ONLY=0. It violates the identity authority boundary:
 * matching names/kinds do not establish a shared referent, and future rows can
 * change an earlier chapter's component membership. These historical guards
 * are not proof of identity or spoiler safety:
 *   G1 no apostrophe — kills possessive descriptors mislabeled as names
 *      ("klein's sister" would fuse the real Melissa into the Klein absorber);
 *   G2 no article lead — kills title-shaped names ("the hanged man": genuine
 *      title-transfer identity stays model territory via identity edges);
 *   G3 anchor guard — a row counts only when it shares a non-stopword token
 *      with the entity's EARLIEST name rows, killing late-arriving poison
 *      ("klein moretti" added at ch20 to an entity born as "Ince Zangwill");
 *   G4 superset guard — a row is void when a sibling row's tokens strictly
 *      contain it ("2 Daffodil Street" blocks the house⊕street merge).
 * Guards are computed over ALL active rows; pair visibility is chapter-gated
 * by the caller, which does not prevent future-dependent suppression.
 * Returns groups of member entity ids with each member's earliest eligible-row
 * chapter (a pair becomes visible at the max of the two).
 */
export function computeNameUnionGroups(rows: readonly NameUnionRow[]) {
  const tokens = (value: string) =>
    value.split(/\s+/u).filter((token) => token.length > 0);
  const rowsByEntity = new Map<string, NameUnionRow[]>();
  for (const row of rows) {
    const list = rowsByEntity.get(row.entityId) ?? [];
    list.push(row);
    rowsByEntity.set(row.entityId, list);
  }
  const anchorTokensByEntity = new Map<string, Set<string>>();
  for (const [entityId, entityRows] of rowsByEntity) {
    const earliest = Math.min(
      ...entityRows.map((row) => row.visibleFromChapter),
    );
    const anchor = new Set<string>();
    for (const row of entityRows) {
      if (row.visibleFromChapter !== earliest) continue;
      for (const token of tokens(row.normalizedName)) {
        if (!NAME_UNION_STOPWORDS.has(token)) anchor.add(token);
      }
    }
    anchorTokensByEntity.set(entityId, anchor);
  }
  const eligible = rows.filter((row) => {
    const rowTokens = tokens(row.normalizedName);
    if (rowTokens.length < 2) return false;
    // G1: possessive descriptors mislabeled as names.
    if (/['’]/u.test(row.displayName) || /['’]/u.test(row.normalizedName)) {
      return false;
    }
    // G2: article-led title-shaped names.
    if (/^(?:the|a|an)\s/u.test(row.normalizedName)) return false;
    // G3: anchor guard.
    const anchor = anchorTokensByEntity.get(row.entityId) ?? new Set();
    if (
      !rowTokens.some(
        (token) =>
          !NAME_UNION_STOPWORDS.has(token) && anchor.has(token),
      )
    ) {
      return false;
    }
    // G4: superset guard.
    const rowTokenSet = new Set(rowTokens);
    const siblings = rowsByEntity.get(row.entityId) ?? [];
    for (const sibling of siblings) {
      if (sibling === row) continue;
      const siblingTokens = new Set(tokens(sibling.normalizedName));
      if (
        siblingTokens.size > rowTokenSet.size &&
        [...rowTokenSet].every((token) => siblingTokens.has(token))
      ) {
        return false;
      }
    }
    return true;
  });
  const groups = new Map<
    string,
    Map<string, number>
  >();
  for (const row of eligible) {
    const key = `${row.normalizedName}\0${row.kind ?? "unknown"}`;
    const members = groups.get(key) ?? new Map<string, number>();
    const known = members.get(row.entityId);
    if (known === undefined || row.visibleFromChapter < known) {
      members.set(row.entityId, row.visibleFromChapter);
    }
    groups.set(key, members);
  }
  return [...groups.entries()]
    .filter(([, members]) => members.size > 1)
    .map(([key, members]) => ({
      // Legacy heuristic key, not evidence of identity.
      normalizedName: key.split("\0")[0]!,
      members: [...members.entries()]
        .map(([entityId, chapter]) => ({ entityId, chapter }))
        .sort((left, right) =>
          left.entityId.localeCompare(right.entityId),
        ),
    }));
}

async function loadNameUnionRows(
  db: Database,
  scope: ReaderScope,
): Promise<NameUnionRow[]> {
  return db
    .select({
      entityId: entityNames.entityId,
      normalizedName: entityNames.normalizedName,
      displayName: entityNames.displayName,
      visibleFromChapter: entityNames.visibleFromChapter,
      kind: visibleEntityKindSql(scope),
    })
    .from(entityNames)
    .innerJoin(entities, eq(entities.id, entityNames.entityId))
    .where(
      and(
        eq(entityNames.bookId, scope.bookId),
        eq(entityNames.publicationState, PUBLISHED),
        eq(entityNames.nameKind, "name"),
        activeClaimSql("entity_name", entityNames.id),
      ),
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
  options?: { nameUnion?: boolean },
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
  // including when this projection supplies historian candidates/neighbors.
  // The default-on gate also overrides an explicit legacy nameUnion:true.
  // Its rollback restores the previous option/env behavior without changing
  // any entity, designation, claim, or confirmed identity edge.
  const nameUnionEnabled =
    process.env.READER_LEDGER_IDENTITY_ONLY === "0" &&
    (options?.nameUnion ?? process.env.READER_NAME_UNION !== "0");
  const unionKeysByEntity = new Map<string, Set<string>>();
  if (nameUnionEnabled) {
    const nameRows = await loadNameUnionRows(db, scope);
    for (const group of computeNameUnionGroups(nameRows)) {
      const visible = group.members.filter(
        (member) => member.chapter <= scope.chapter,
      );
      if (visible.length < 2) continue;
      for (const member of visible) {
        const keys = unionKeysByEntity.get(member.entityId) ?? new Set();
        keys.add(group.normalizedName);
        unionKeysByEntity.set(member.entityId, keys);
      }
      for (let index = 1; index < visible.length; index += 1) {
        union(visible[0]!.entityId, visible[index]!.entityId);
      }
    }
  }

  // With the default ledger-only policy, only source-backed confirmed identity
  // edges and the identity owner's reviewed duplicate verdicts may form a
  // reader identity component.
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
  for (const members of membersByRoot.values()) {
    const memberSet = new Set(members);
    const componentUnionKeys = new Set<string>();
    for (const member of members) {
      for (const key of unionKeysByEntity.get(member) ?? []) {
        componentUnionKeys.add(key);
      }
    }
    const designationResolution =
      selectReaderIdentityPolicyWithinComponent(
        scope.bookSlug,
        scope.chapter,
        members,
        componentDesignations,
        componentUnionKeys,
      );
    const edgeCanonical = identityRows.find(
      (row) =>
        memberSet.has(row.subjectEntityId) &&
        memberSet.has(row.objectEntityId),
    )?.subjectEntityId;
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
