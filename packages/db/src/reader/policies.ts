import { z } from "zod";
import { sql } from "drizzle-orm";
import { entityNames, ingestionRuns, modelVersions } from "../schema";
import {
  isCollectiveDescriptor,
  isDescriptorDesignation,
} from "../designations";
import type { ResolutionDesignationKind } from "../domain";

const normalizedDesignationKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[\p{Letter}\p{Number}]+(?: [\p{Letter}\p{Number}]+)*$/u);

const readerIdentityMemberSchema = z.object({
  key: normalizedDesignationKeySchema,
  notBeforeChapter: z.number().int().positive().default(1),
});

/**
 * Kept as a compatibility type while routine curated identity policies are
 * removed from callers. Production policy data is deliberately empty.
 */
export const readerIdentityPolicySchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  bookSlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  members: z.array(readerIdentityMemberSchema).min(2),
  preferredDesignationKeys: z
    .array(normalizedDesignationKeySchema)
    .min(1),
  canonicalizeReaderReferences: z.boolean().default(false),
});

export type ReaderIdentityPolicy = z.infer<
  typeof readerIdentityPolicySchema
>;

export interface EligibleReaderDesignation {
  id: string;
  entityId: string;
  normalizedName: string;
  displayName: string;
  slug: string;
  firstKnownChapter: number;
  nameKind?: ResolutionDesignationKind;
  namingReviewed?: boolean;
  sourceOrder?: number;
  evidenceStartCodePoint?: number;
  /** Chapter-visible kind of the entity that carries this designation. */
  entityKind?: string;
}

export interface ResolvedReaderIdentityPolicy {
  policyId: string;
  canonicalName: EligibleReaderDesignation;
  memberEntityIds: string[];
  memberDesignations: EligibleReaderDesignation[];
  canonicalizeReaderReferences: boolean;
}

/**
 * Named-book identity policies are no longer an authority. Keep the empty read
 * API temporarily so audit and recovery callers can migrate without adding a
 * second semantic fallback.
 */
export function getReaderIdentityPolicies(_bookSlug: string) {
  return [] as ReaderIdentityPolicy[];
}

export function normalizeReaderDesignationKey(value: string) {
  return value
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase();
}

export function readerIdentityPolicyFingerprint(_bookSlug: string) {
  return "designation-hierarchy-reviewed-v2";
}

/** Only runs that completed the separate naming owner may bypass the legacy
 * lexical selector. Missing/old provenance remains on the historical path. */
export function reviewedDesignationSql() {
  return sql<boolean>`exists (
    select 1 from ${ingestionRuns} naming_run
    join ${modelVersions} naming_model on naming_model.id = naming_run.model_version_id
    where naming_run.id = ${entityNames.extractionRunId}
      and naming_run.book_id = ${entityNames.bookId}
      and naming_model.configuration -> 'identityReviewObjectNaming' = 'true'::jsonb
  )`;
}

export interface ReaderDesignationCandidate {
  id: string;
  text: string;
  chapter: number;
  nameKind?: string;
  namingReviewed?: boolean;
  sourceOrder?: number;
  evidenceStartCodePoint?: number;
}

function compareByLatestSource<
  T extends ReaderDesignationCandidate,
>(left: T, right: T) {
  return (
    right.chapter - left.chapter ||
    (right.sourceOrder ?? -1) - (left.sourceOrder ?? -1) ||
    (right.evidenceStartCodePoint ?? -1) -
      (left.evidenceStartCodePoint ?? -1) ||
    right.id.localeCompare(left.id)
  );
}

/** A primary `name` that may head a page: reviewed by the naming owner, or
 * (legacy rows) not a descriptor. The same test the heading selector uses. */
export function isProperPrimaryDesignation(name: {
  text: string;
  nameKind?: string;
  namingReviewed?: boolean;
}) {
  return (
    (name.nameKind ?? "name") === "name" &&
    (name.namingReviewed === true ||
      (!isDescriptorDesignation(name.text) &&
        !isCollectiveDescriptor(name.text)))
  );
}

/**
 * One chapter-safe heading selector for every caller.
 *
 * The latest primary source-attested `name` wins. Alias, title, translation,
 * and provisional rows remain searchable but cannot replace an established
 * primary name. If no primary exists, the latest eligible designation is the
 * fallback. Callers must supply source order when multiple designations are
 * introduced in one chapter.
 */
export function selectReaderDesignation<
  T extends ReaderDesignationCandidate,
>(
  _bookSlug: string,
  chapter: number,
  suppliedNames: readonly T[],
): {
  policyId: null;
  sourceName: T;
} | null {
  const eligible = suppliedNames.filter(
    (name) => name.chapter <= chapter,
  );
  const primary = eligible.filter(
    (name) => (name.nameKind ?? "name") === "name",
  );
  // A real proper name must outrank a descriptor before recency is consulted, so
  // "graduate of the history department from Khoy University" (a descriptor that
  // leaked in as name_kind='name') never wins the heading over "Klein Moretti".
  // Applied at read time, this also corrects rows persisted before the write-side
  // descriptor guard, with no re-run. Falls back to the full primary pool only
  // when every primary name is a descriptor.
  const properPrimary = primary.filter(isProperPrimaryDesignation);
  const pool =
    properPrimary.length > 0
      ? properPrimary
      : primary.length > 0
        ? primary
        : eligible;
  const sourceName = [...pool].sort(compareByLatestSource)[0];
  return sourceName ? { policyId: null, sourceName } : null;
}

/**
 * Presentations may no longer invent or curate an identity heading. This
 * compatibility helper delegates to the same source designation selector.
 */
export function selectReaderPresentationDirective<
  T extends {
    id: string;
    text: string;
    chapter: number;
    kind?: string;
    sourceOrder?: number;
    evidenceStartCodePoint?: number;
  },
>(
  bookSlug: string,
  chapter: number,
  suppliedNames: readonly T[],
): {
  policyId: "designation-hierarchy";
  sourceName: T;
} | null {
  const selected = selectReaderDesignation(
    bookSlug,
    chapter,
    suppliedNames.map((name) => ({
      ...name,
      nameKind: name.kind,
    })),
  );
  if (!selected) return null;
  const sourceName = suppliedNames.find(
    (name) => name.id === selected.sourceName.id,
  );
  return sourceName
    ? { policyId: "designation-hierarchy", sourceName }
    : null;
}

/**
 * Confirmed identity components are source events, not policy membership.
 * Component canonicalization is handled generically from eligible
 * designations in reader/identity.ts.
 */
export function selectReaderIdentityPolicy(
  _bookSlug: string,
  _seedEntityId: string,
  _chapter: number,
  _suppliedNames: readonly EligibleReaderDesignation[],
): ResolvedReaderIdentityPolicy | null {
  return null;
}
