import {
  and,
  asc,
  desc,
  eq,
  inArray,
  lte,
} from "drizzle-orm";
import type { Database } from "../client";
import type { EntityKind } from "../domain";
import {
  entities,
  entityNames,
  entityPresentations,
  evidenceSpans,
  relationshipObservations,
  sourceBlocks,
} from "../schema";
import type { ReaderTopic } from "./contracts";
import {
  activeClaimSql,
  identityPredicateSql,
} from "./eligibility";
import {
  selectReaderDesignation,
  type EligibleReaderDesignation,
} from "./policies";
import type { ReaderScope } from "./scope";

const PUBLISHED = "published" as const;
export const readerIdentityComponentStatusValues = ["confirmed"] as const;

export function readerTitleFallback(value: string) {
  const normalized = value.normalize("NFKC").replace(/\s+/g, " ").trim();
  const [first = "", ...rest] = [...normalized];
  return `${first.toLocaleUpperCase()}${rest.join("")}`;
}

function escapeRegularExpression(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function canonicalizeIdentityReferenceText(
  text: string,
  canonicalName: string,
  secondaryNames: readonly string[],
) {
  const protectedCanonical = "\uE100CANONICAL\uE101";
  let output = text.replace(
    new RegExp(
      `(?<![\\p{Letter}\\p{Number}])${escapeRegularExpression(canonicalName)}(?![\\p{Letter}\\p{Number}])`,
      "giu",
    ),
    protectedCanonical,
  );
  for (
    const name of [...new Set(secondaryNames)]
      .filter(
        (candidate) =>
          candidate.trim() &&
          candidate.toLocaleLowerCase() !==
            canonicalName.toLocaleLowerCase(),
      )
      .sort((left, right) => right.length - left.length)
  ) {
    output = output.replace(
      new RegExp(
        `(?<![\\p{Letter}\\p{Number}])${escapeRegularExpression(name)}(?![\\p{Letter}\\p{Number}])`,
        "giu",
      ),
      (match, offset: number, source: string) => {
        const before = source
          .slice(Math.max(0, offset - 100), offset)
          .toLocaleLowerCase();
        const introducesDesignation =
          /\b(?:became|become|called|known as|identity of|named|self-proclaimed|style(?:d)? as|title(?:d)? as)\b[^.!?]{0,80}$/iu.test(
            before,
          );
        return introducesDesignation ? match : protectedCanonical;
      },
    );
  }
  return output.replaceAll(protectedCanonical, canonicalName);
}

export function canonicalizeKnownIdentityReferences(
  text: string,
  replacements: ReadonlyMap<string, string>,
) {
  const secondaryNamesByCanonical = new Map<string, string[]>();
  for (const [secondaryName, canonicalName] of replacements) {
    const names = secondaryNamesByCanonical.get(canonicalName) ?? [];
    names.push(secondaryName);
    secondaryNamesByCanonical.set(canonicalName, names);
  }
  let output = text;
  for (const [canonicalName, secondaryNames] of [
    ...secondaryNamesByCanonical,
  ].sort(
    ([left], [right]) => right.length - left.length,
  )) {
    output = canonicalizeIdentityReferenceText(
      output,
      canonicalName,
      secondaryNames,
    );
  }
  return output;
}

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
  const selected = selectReaderDesignation(
    bookSlug,
    chapter,
    componentDesignations.map((designation) => ({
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
      slug: entityNames.slug,
      firstKnownChapter: entityNames.visibleFromChapter,
      nameKind: entityNames.nameKind,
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

  // Only source-backed identity edges may form a reader identity component.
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
    const designationResolution =
      selectReaderIdentityPolicyWithinComponent(
        scope.bookSlug,
        scope.chapter,
        members,
        componentDesignations,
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
        slug: entityNames.slug,
        name: entityNames.displayName,
        firstKnownChapter: entityNames.visibleFromChapter,
        kind: entities.internalKindHint,
        nameKind: entityNames.nameKind,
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

export async function readerIdentityReferenceReplacements(
  db: Database,
  scope: ReaderScope,
) {
  const names = await loadEligibleDesignations(db, scope);
  const presented = await presentReaderTopics(
    db,
    scope,
    names.map((name) => ({
      entityId: name.entityId,
      slug: name.slug,
      name: name.displayName,
      firstKnownChapter: name.firstKnownChapter,
    })),
  );
  const replacements = new Map<string, string>();
  names.forEach((name) => {
    const topic = presented.bySourceEntityId.get(name.entityId);
    if (topic && topic.name !== name.displayName) {
      replacements.set(name.displayName, topic.name);
    }
  });
  return replacements;
}
