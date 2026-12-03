import { z } from "zod";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import { cachedJsonArtifact } from "../lib/cache";
import { moduleSourceFingerprint, sha256 } from "../lib/hash";
import {
  entityResolutionDemonstrations,
  entityResolutionDemonstrationsV2,
  entityResolutionDemonstrationsV2Guarded,
  entityResolutionDemonstrationsV2GuardedSalient,
  resolverConceptContinuationDemonstration,
  resolverCurrentContinuationDemonstration,
  toResolverCardV2Candidate as toResolverCardV2,
} from "../prompts/demonstrations";
import {
  extractionOutputSchema,
  type ExtractionOutput,
} from "./contracts";
import {
  Historian,
  type ResolutionCandidateCard,
  type ReviewedIdentityCardContext,
  type ReviewedIdentityDistinctionLink,
  type ResolutionDecisionAuditInput,
} from "./historian";
import {
  chatModelIdentity,
  isRetryableModelFailure,
  retryTransientModelOperation,
  structuredAgentChat,
  structuredAgentContextWindow,
  structuredOutputProtocolVersion,
} from "./ollama";
import { identityBatchedWindowsEnabled } from "./identity-batched-windows";

const resolutionCacheDirectory = new URL(
  "../../../../.data/identity-resolution-cache/",
  import.meta.url,
);

export async function getIdentityResolutionPipelineFingerprint() {
  const fingerprints = await Promise.all([
    moduleSourceFingerprint(import.meta.url),
    moduleSourceFingerprint(new URL("./historian.ts", import.meta.url)),
  ]);
  return sha256(fingerprints.join("\0"));
}

export const resolvedDesignationKindSchema = z.enum([
  "name",
  "alias",
  "title",
  "translation",
  "provisional",
]);
export type ResolvedDesignationKind = z.infer<
  typeof resolvedDesignationKindSchema
>;

const entityResolutionWireDecisionSchema = z.object({
  decision: z.enum(["existing", "new", "unresolved"]),
  candidateHandle: z.string().min(1).nullable(),
  designationKind: resolvedDesignationKindSchema.nullable(),
});

export const entityResolutionDecisionSchema =
  entityResolutionWireDecisionSchema.extend({
    referentId: z.string().min(1),
  });

export const entityResolutionOutputSchema =
  entityResolutionWireDecisionSchema;

/**
 * The per-referent generation schema. `candidateHandle` is constrained to the
 * exact handles shown for this one referent, so constrained decoding cannot
 * emit an out-of-set handle — the Chapter 5 `candidate:42` hallucination that
 * hard-stopped the book becomes unrepresentable rather than a post-generation
 * rejection. When a referent has no candidates at all, only `new`/`unresolved`
 * are representable and the handle must be null. Trusted
 * `resolutionDecisionSetIsValid` still enforces the existing→non-null and
 * new/unresolved→null contract as defence in depth. Following the same
 * runtime-enum convention as `withExactClaimReferences` (extract) and the
 * chapter reviewer's `referentHandleSchema` (identity-review).
 */
export function entityResolutionOutputSchemaForHandles(
  candidateHandles: readonly string[],
) {
  const unique = [...new Set(candidateHandles)];
  const handleSchema =
    unique.length > 0
      ? z.enum(unique as [string, ...string[]]).nullable()
      : z.null();
  return z.object({
    decision: z.enum(["existing", "new", "unresolved"]),
    candidateHandle: handleSchema,
    designationKind: resolvedDesignationKindSchema.nullable(),
  }) as unknown as typeof entityResolutionWireDecisionSchema;
}

export type EntityResolutionDecision = z.infer<
  typeof entityResolutionDecisionSchema
>;

export interface CurrentResolutionEntry {
  ref: string;
  preferredName: string;
  kind: string;
  nameKind?: ResolvedDesignationKind;
  blockId?: string;
  evidenceQuote?: string;
  /**
   * Bounded local prose around the earlier mention. Same-chapter candidates
   * cannot use historian tools yet, so this is the evidence the resolver needs
   * to distinguish a continuing referent from a homonym.
   */
  sourceContext: string;
}

export interface ResolvedPriorReference {
  currentMention: string;
  blockId: string;
  receiptId: string;
  knownName: string;
  knownKind: string;
  knownNameKind: ResolvedDesignationKind;
}

/**
 * One source-local referent plus the resolver's proposed assignment. The
 * chapter review consumes these original work items before claims are
 * generated, so it can correct both a false create and a false extend without
 * reconstructing the referent from already-remapped aliases.
 */
export interface ResolutionReviewAssignment {
  entity: ExtractionOutput["entities"][number];
  context: string;
  priorCandidateSetId: string;
  priorCandidates: ResolutionCandidateCard[];
  reviewedDistinctions?: ReviewedIdentityDistinctionLink[];
  initialDecision: EntityResolutionDecision;
  initialTarget: {
    ref: string;
    preferredName: string;
    kind: string;
    nameKind?: ResolvedDesignationKind;
  } | null;
  initialPriorReference: ResolvedPriorReference | null;
}

export interface ModelCandidateCard {
  candidateHandle: string;
  source: "prior_chapter" | "current_chapter";
  name: string;
  nameKind: ResolvedDesignationKind;
  matchedDesignation: string | null;
  kind: string;
  firstKnownChapter: number | null;
  /** Trusted claim-record salience; present only on prior cards within the
   * RESOLVER_CONCEPT_CONTINUATION arm. */
  claimCount?: number;
  claimChapters?: string | null;
  exactMatch: boolean;
  lexicalMatch: boolean;
  nameContainment: boolean;
  sameEvidence: boolean;
  semanticDistance: number | null;
  excerpt: string;
  knownDesignations?: string[];
  reviewedIdentityContext?: ReviewedIdentityCardContext;
}

export interface PreparedReferent {
  entity: ExtractionOutput["entities"][number];
  context: string;
  priorCandidateSetId: string;
  priorCandidates: ResolutionCandidateCard[];
  reviewedDistinctions?: ReviewedIdentityDistinctionLink[];
  currentCandidates: Map<string, CurrentResolutionEntry>;
  cards: ModelCandidateCard[];
}

const candidateExpansionArgumentsSchema = z.object({
  candidateHandle: z.string().min(1),
  query: z.string().trim().min(1).max(200).optional(),
});

const neighborExpansionArgumentsSchema =
  candidateExpansionArgumentsSchema.extend({
    direction: z
      .enum(["incoming", "outgoing", "both"])
      .default("both"),
    predicates: z
      .array(z.string().trim().min(1).max(100))
      .max(8)
      .default([]),
  });

function jsonSchemaParameters(schema: z.ZodType) {
  const { $schema: _schema, ...parameters } = z.toJSONSchema(schema);
  return parameters;
}

const resolverToolDefinitions = [
  {
    type: "function" as const,
    function: {
      name: "get_candidate_facts",
      description:
        "Read compact Chapter N-1 facts for one prior_chapter candidate already shown for the current referent. Use only when the candidate cards do not establish whether the mention continues that entity.",
      parameters: jsonSchemaParameters(
        candidateExpansionArgumentsSchema,
      ),
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_candidate_neighbors",
      description:
        "Read compact Chapter N-1 relationships for one prior_chapter candidate already shown for the current referent. Use only when local role, family, possession, affiliation, or location context can distinguish candidates.",
      parameters: jsonSchemaParameters(
        neighborExpansionArgumentsSchema,
      ),
    },
  },
] as const;

export const entityResolutionSystemPrompt = `
You resolve source-local referent candidates before any facts are extracted.
All prior-corpus candidates were retrieved through a Chapter N-1 scoped tool.
Never use model memory as corpus state.

Return exactly one decision for the single supplied referent:

- existing: the local passage establishes that this is the same durable
  referent as one supplied candidate.
- new: the passage establishes a durable referent and none of its shown
  candidates is that referent.
- unresolved: the candidate identity is ambiguous or the passage is
  insufficient. Preserve it as private unresolved work. It does not enter the
  claim registry and does not create a reader-visible entity. Never attach its
  proposed facts to a different available entity merely to avoid deferral.

For existing decisions, also classify the current designation:
- name: a newly learned proper, personal, or official name that should replace
  an earlier vague heading;
- alias: a shortened or alternate name that should remain searchable without
  replacing the established heading;
- title: an adopted role, card, persona, or honorific;
- translation: an explicit translation; or
- provisional: a stable relational or contextual designation used while no
  proper name is known. A property or descriptive predicate is not a
  designation and should make the referent unresolved when it is the only
  proposed heading.

designationKind must be non-null only for existing decisions. It must be null
for new and unresolved decisions because a newly created entity keeps its
source-local heading, while unresolved work is not published.

An exact name, shared word, kind, theme, or co-occurrence is candidate evidence,
not identity proof. A shortened name can continue a fuller name when the local
passage supports continuity. A new proper name can continue a relationally
described person. In a relational apposition such as "her elder brother,
Oren," Oren continues the elder-brother object, never the person denoted by
"her." Contextual place or item descriptions can continue an earlier referent
when ownership, location, participants, or ongoing action establish it.
A continuous viewpoint, consciousness, or actor may acquire a personal name,
embodied identity, title, or persona; when the supplied narrative explicitly
links that continuity, extend the same persistent character object and store
the new designation. A character's momentary confusion is not by itself proof,
but it also does not override an otherwise explicit narrative bridge. True
homonyms and merely related people remain distinct. Unsupported or merely
speculated identity is unresolved or a later relationship, never a merge.

Candidate signal fields explain why trusted retrieval included a candidate.
exactMatch, lexicalMatch, nameContainment, and sameEvidence are retrieval
signals only. In particular, containment can describe related but different
things, and exact names can be homonyms. For a prior candidate, name is the
canonical reader topic while matchedDesignation is the earlier source
designation found by lexical retrieval. exactMatch applies to that matched
designation, not necessarily to the canonical name. A canonical name that
differs from an exactly matched designation is expected after an established
identity merge; it is not contradictory candidate evidence. Decide from the
supplied source.

For existing, candidateHandle must be one handle shown for the current
referent. For new and unresolved it must be null. Use the optional candidate
fact and neighbor tools only for difficult prior_chapter candidates. Tool
context helps identity resolution but is never evidence for a new Chapter N
fact. Return JSON only in this shape:
{"decision":"new","candidateHandle":null,"designationKind":null}
`.trim();

// Card v2 variant: identical contract, but the candidate-fields paragraph
// teaches the v2 card shape (matched designation leads on exact cards; the
// reader heading is demoted to context; categorical retrieval labels replace
// raw semantic distances). Selected by RESOLVER_CARD_V2; v1 stays for A/B.
export const entityResolutionSystemPromptV2 = entityResolutionSystemPrompt.replace(
  /Candidate signal fields explain[^]*?Decide from the\nsupplied source\./,
  `Candidate signal fields explain why trusted retrieval included a candidate.
retrieval, exactMatch, lexicalMatch, nameContainment, and sameEvidence are
retrieval signals only. retrieval says how the candidate was found: exact-name
means a stored designation of that entity exactly matches this mention;
name-overlap means partial name overlap; context-similarity means only the
surrounding prose resembles this mention's context — nearby wording is never by
itself identity evidence; same-chapter marks a candidate from the current
chapter. For a prior candidate with retrieval exact-name, name is the stored
designation that matched this mention, while readerHeading is that entity's
current reader heading — a heading can lag behind or reflect a different
designation after an established identity merge, so a divergent readerHeading
is context, never by itself evidence for or against identity. nameKind
describes that entity's stored designation record and may correspond to the
readerHeading rather than the shown name. An exact name can still be a
homonym. Decide from the supplied source.`,
);

// Same-chapter guard variant (replay-validated remedy A): zero-shared-
// designation merges require an in-passage identity statement.
export const entityResolutionSystemPromptV2Guarded =
  entityResolutionSystemPromptV2.replace(
    "An exact name can still be a\nhomonym. Decide from the supplied source.",
    "An exact name can still be a\nhomonym. Choosing existing for a candidate that shares no designation with the mention requires that the supplied passage itself states the identity — a renaming, an explicit identification, or an explicit narrative bridge. Appearing in the same chapter or scene is never that statement. Decide from the supplied source.",
  );

// Concept-continuation variant (RESOLVER_CONCEPT_CONTINUATION, layered on the
// guarded arm only): explains the trusted claim-record salience fields the
// historian adds to prior candidate cards. Replay-validated ONLY together
// with those fields and the concept-continuation demonstration — the
// sentence, fields, and demonstration ship as one arm.
// The current-card clause is the joint-gate interaction fix: production shows
// claim records on PRIOR cards only, so without it the established-topic
// framing read an exact-name current-chapter card (never carrying claimCount)
// as unestablished and re-minted the referent (ch29 Mrs. Rochelle regression,
// combined arm; replay-validated by .replay-joint-gate.mjs).
export const entityResolutionSystemPromptV2Concept =
  entityResolutionSystemPromptV2Guarded.replace(
    "Decide from the supplied source.",
    "claimCount and claimChapters follow the same rule. claimCount and claimChapters report how many published claims a prior candidate has accumulated and over which chapters — a mechanical record count, not a judgment. When several candidates match the mention equally, they identify which one is the established topic; a same-name candidate with zero claims is usually an accidental duplicate of the established topic rather than a distinct referent. Only prior_chapter cards carry claim records; current_chapter cards never do, so a missing claimCount on a current_chapter card says nothing about whether the mention continues that same-chapter referent. Like every retrieval signal they are context, never identity proof. Decide from the supplied source.",
  );

// Conjunction guard variant (replay-validated 6/6 cases at 3/3 unanimous,
// including the ch16 "Justice and The Hanged Man" failure and all persona/
// cover-name controls; one control even improved): a conjoined mention names
// two referents jointly and is a designation of neither.
export const entityResolutionSystemPromptV2ConceptConjunction =
  entityResolutionSystemPromptV2Concept.replace(
    "Decide from the supplied source.",
    "A mention that conjoins two designations with 'and' names two referents jointly; it is not a designation of either one — return unresolved for a conjoined mention. Decide from the supplied source.",
  );

/**
 * Replay-validated remedy C': stable-sort ONLY the current-card segment of the
 * SHOWN cards by signal strength, priors untouched and still first. In live
 * packets the current segment is registry-ordered, so the chapter-title
 * character always leads with the fattest excerpt while exact-name current
 * cards sit tens of indexes deep — the attention-marginal condition behind the
 * audited wrong merges. Presentation order only: handles, prepared.cards, and
 * the audit candidate_set are untouched.
 */
export function sortCurrentCardSegment<
  T extends {
    source: string;
    exactMatch: boolean;
    lexicalMatch: boolean;
    nameContainment: boolean;
    sameEvidence: boolean;
  },
>(cards: readonly T[]): T[] {
  const priors = cards.filter((card) => card.source === "prior_chapter");
  const currents = cards.filter(
    (card) => card.source !== "prior_chapter",
  );
  const score = (card: T) =>
    (card.exactMatch ? 4 : 0) +
    (card.lexicalMatch ? 2 : 0) +
    (card.nameContainment ? 1 : 0) +
    (card.sameEvidence ? 1 : 0);
  return [
    ...priors,
    ...[...currents].sort((left, right) => score(right) - score(left)),
  ];
}

function normalizeIdentityText(value: string) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();
}

function usefulTokens(value: string) {
  return new Set(
    normalizeIdentityText(value)
      .split(" ")
      .filter((token) => [...token].length >= 3),
  );
}

function nameContainment(left: string, right: string) {
  const normalizedLeft = normalizeIdentityText(left);
  const normalizedRight = normalizeIdentityText(right);
  return (
    normalizedLeft.length > 0 &&
    normalizedRight.length > 0 &&
    normalizedLeft !== normalizedRight &&
    (normalizedLeft.includes(normalizedRight) ||
      normalizedRight.includes(normalizedLeft))
  );
}

export function selectCurrentResolutionCandidates(
  entity: ExtractionOutput["entities"][number],
  registry: readonly CurrentResolutionEntry[],
) {
  const normalizedName = normalizeIdentityText(entity.preferredName);
  const entityTokens = usefulTokens(entity.preferredName);
  const entriesByRef = new Map<string, CurrentResolutionEntry[]>();
  for (const candidate of registry) {
    const entries = entriesByRef.get(candidate.ref) ?? [];
    entries.push(candidate);
    entriesByRef.set(candidate.ref, entries);
  }

  // Current-chapter continuity is a semantic decision, so trusted code must
  // not hide a valid object merely because two of its designations share no
  // tokens (for example a personal name and a title). The chapter registry is
  // already bounded and source ordered; expose every distinct earlier object
  // and retain lexical/evidence fields only as non-authoritative signals.
  return [...entriesByRef.values()].map((entries) => {
    const candidate = entries.at(-1)!;
    const exact = entries.some(
      (entry) =>
        normalizeIdentityText(entry.preferredName) === normalizedName,
    );
    const containment = entries.some((entry) =>
      nameContainment(
        entity.preferredName,
        entry.preferredName,
      ),
    );
    const lexical = entries.some((entry) => {
      const candidateTokens = usefulTokens(entry.preferredName);
      return (
        normalizeIdentityText(entry.preferredName) ===
          normalizedName ||
        [...entityTokens].some((token) =>
          candidateTokens.has(token),
        )
      );
    });
    const sameEvidence = entries.some((entry) => {
      const sameBlock =
        Boolean(entity.blockId) &&
        entity.blockId === entry.blockId;
      const candidateEvidence = entry.evidenceQuote;
      return (
        sameBlock &&
        Boolean(entity.evidenceQuote) &&
        typeof candidateEvidence === "string" &&
        candidateEvidence.length > 0 &&
        (entity.evidenceQuote === candidateEvidence ||
          entity.evidenceQuote.includes(candidateEvidence) ||
          candidateEvidence.includes(entity.evidenceQuote))
      );
    });
    return {
      candidate,
      exact,
      lexical,
      containment,
      sameEvidence,
      knownDesignations: [
        ...new Set(entries.map((entry) => entry.preferredName)),
      ],
      sourceContexts: [
        ...new Set(entries.map((entry) => entry.sourceContext)),
      ],
    };
  });
}

export function resolutionDecisionSetIsValid(
  referents: readonly {
    referentId: string;
    candidateHandles: readonly string[];
  }[],
  decisions: readonly EntityResolutionDecision[],
) {
  if (decisions.length !== referents.length) return false;
  const decisionsByReferent = new Map<
    string,
    EntityResolutionDecision[]
  >();
  for (const decision of decisions) {
    const values =
      decisionsByReferent.get(decision.referentId) ?? [];
    values.push(decision);
    decisionsByReferent.set(decision.referentId, values);
  }
  return referents.every((referent) => {
    const values = decisionsByReferent.get(referent.referentId);
    if (values?.length !== 1) return false;
    const [decision] = values;
    if (!decision) return false;
    if (decision.decision === "existing") {
      return (
        decision.candidateHandle !== null &&
        decision.designationKind !== null &&
        referent.candidateHandles.includes(
          decision.candidateHandle,
        )
      );
    }
    return (
      decision.candidateHandle === null &&
      decision.designationKind === null
    );
  });
}

function sourceOrder(
  entities: readonly ExtractionOutput["entities"][number][],
  blocks: readonly SourceBlock[],
) {
  const blockOrder = new Map(
    blocks.map((block) => [block.id, block.order]),
  );
  const blockText = new Map(
    blocks.map((block) => [block.id, block.text]),
  );
  return [...entities].sort(
    (left, right) =>
      (blockOrder.get(left.blockId) ?? Number.MAX_SAFE_INTEGER) -
        (blockOrder.get(right.blockId) ?? Number.MAX_SAFE_INTEGER) ||
      (blockText.get(left.blockId)?.indexOf(left.evidenceQuote) ?? -1) -
        (blockText.get(right.blockId)?.indexOf(right.evidenceQuote) ?? -1) ||
      left.candidateId.localeCompare(right.candidateId),
  );
}

export function sourceContextForEntity(
  block: SourceBlock,
  evidenceQuote: string,
  blocks: readonly SourceBlock[],
) {
  const maximumContextLength = 2_000;
  const blockIndex = blocks.findIndex(
    (candidate) => candidate.id === block.id,
  );
  if (blockIndex < 0) {
    return block.text.slice(0, maximumContextLength);
  }
  const targetEvidenceIndex = block.text.indexOf(evidenceQuote);
  const neighborhood = blocks.slice(
    Math.max(0, blockIndex - 3),
    blockIndex + 4,
  );
  const headers = neighborhood.map(
    (candidate) =>
      `[${candidate.id === block.id ? "target" : "adjacent"} ${candidate.id.slice(0, 80)}]\n`,
  );
  const separatorLength = Math.max(0, neighborhood.length - 1) * 2;
  const textBudget = Math.max(
    0,
    maximumContextLength -
      separatorLength -
      headers.reduce((sum, header) => sum + header.length, 0),
  );
  const adjacentCount = Math.max(0, neighborhood.length - 1);
  const targetBudget =
    adjacentCount === 0
      ? textBudget
      : Math.min(
          900,
          Math.max(500, Math.floor(textBudget * 0.45)),
        );
  const adjacentBudget =
    adjacentCount === 0
      ? 0
      : Math.floor(
          Math.max(0, textBudget - targetBudget) /
            adjacentCount,
        );
  const centeredTargetExcerpt = (limit: number) => {
    if (limit <= 0) return "";
    if (targetEvidenceIndex < 0) {
      return block.text.slice(0, limit);
    }
    const quoteLength = Math.min(evidenceQuote.length, limit);
    const before = Math.floor((limit - quoteLength) * 0.4);
    const start = Math.max(0, targetEvidenceIndex - before);
    return block.text.slice(start, start + limit);
  };
  return neighborhood
    .map((candidate, index) => {
      const excerpt =
        candidate.id === block.id
          ? centeredTargetExcerpt(targetBudget)
          : candidate.text.slice(0, adjacentBudget);
      return `${headers[index]}${excerpt}`;
    })
    .join("\n\n");
}

export function currentCandidateSourceContext(
  context: string,
  evidenceQuote: string,
) {
  // The same words can occur in an adjacent block before the actual source
  // occurrence. Prefer the explicitly labelled target section so the bounded
  // excerpt cannot drift to the wrong character or object.
  const targetMarker = context.indexOf("[target ");
  const evidenceIndex =
    targetMarker >= 0
      ? context.indexOf(evidenceQuote, targetMarker)
      : context.indexOf(evidenceQuote);
  if (evidenceIndex < 0) return context.slice(0, 2_000);
  const start = Math.max(0, evidenceIndex - 800);
  return context.slice(
    start,
    Math.min(
      context.length,
      evidenceIndex + evidenceQuote.length + 1_200,
    ),
  );
}

function currentResolutionEntry(
  entity: ExtractionOutput["entities"][number],
  context: string,
  ref = entity.ref,
): CurrentResolutionEntry {
  return {
    ref,
    preferredName: entity.preferredName,
    kind: entity.kind,
    nameKind: entity.nameKind ?? "provisional",
    blockId: entity.blockId,
    evidenceQuote: entity.evidenceQuote,
    sourceContext: currentCandidateSourceContext(
      context,
      entity.evidenceQuote,
    ),
  };
}

/**
 * Deduplicates the merged synthetic + extracted alias attestations for the
 * accepted entities. The dedup key is (entityRef, normalized name, nameKind),
 * NOT the normalized name alone: the same surface string attested with a
 * different designation kind — "Sailor" as a title versus "Sailor" as a name —
 * is a distinct attestation, and collapsing on name alone silently dropped the
 * second kind. Purely mechanical (exact string equality on model-emitted
 * values); no cache-key input is involved.
 */
export function dedupeResolvedAliases(
  aliases: ExtractionOutput["aliases"],
  acceptedRefs: ReadonlySet<string>,
): ExtractionOutput["aliases"] {
  const aliasKeys = new Set<string>();
  return aliases.filter((alias) => {
    if (!acceptedRefs.has(alias.entityRef)) return false;
    const key = `${alias.entityRef}\0${normalizeIdentityText(
      alias.name,
    )}\0${alias.nameKind}`;
    if (aliasKeys.has(key)) return false;
    aliasKeys.add(key);
    return true;
  });
}

function resolveMappedRef(
  reference: string,
  remap: ReadonlyMap<string, string>,
) {
  let resolved = reference;
  const seen = new Set<string>();
  while (remap.has(resolved) && !seen.has(resolved)) {
    seen.add(resolved);
    const next = remap.get(resolved);
    if (!next || next === resolved) break;
    resolved = next;
  }
  return resolved;
}

function stripFactEntityId(
  result: unknown,
  candidateHandle: string,
) {
  if (!result || typeof result !== "object") return result;
  const { entityRef: _entityRef, ...record } =
    result as Record<string, unknown>;
  return { ...record, candidateHandle };
}

function stripNeighborEntityIds(
  result: unknown,
  candidateHandle: string,
) {
  if (!result || typeof result !== "object") return result;
  const record = result as Record<string, unknown>;
  const neighbors = Array.isArray(record.neighbors)
    ? record.neighbors.map((neighbor) => {
        if (!neighbor || typeof neighbor !== "object") return neighbor;
        const neighborRecord = neighbor as Record<string, unknown>;
        const stripEndpoint = (endpoint: unknown) => {
          if (!endpoint || typeof endpoint !== "object") return endpoint;
          const { entityRef: _entityRef, ...safe } =
            endpoint as Record<string, unknown>;
          return safe;
        };
        return {
          ...neighborRecord,
          subject: stripEndpoint(neighborRecord.subject),
          object: stripEndpoint(neighborRecord.object),
        };
      })
    : [];
  const { entityRef: _entityRef, ...safe } = record;
  return { ...safe, candidateHandle, neighbors };
}

function protocolReferents(
  referents: readonly PreparedReferent[],
) {
  return referents.map((referent) => ({
    referentId: referent.entity.candidateId,
    candidateHandles: referent.cards.map(
      (candidate) => candidate.candidateHandle,
    ),
  }));
}

/** One request assembly for production and recorded-failure replays. */
export function buildEntityResolutionModelInput(input: {
  config: IngestionConfig;
  chapter: number;
  referent: Pick<PreparedReferent, "entity" | "context" | "cards" | "reviewedDistinctions">;
}) {
  // Constrain the generated handle to this referent's exact candidate set so an
  // out-of-set handle cannot be produced; the membership check below remains as
  // defence in depth.
  const decisionSchema = entityResolutionOutputSchemaForHandles(
    input.referent.cards.map((card) => card.candidateHandle),
  );
  // Card v2 selects a coherent (card shape, prompt, demonstrations) triple —
  // mixing shapes is the confusion class weak models fail hardest on. The
  // same-chapter guard layers on the v2 arm only (replay-validated A+B+C'
  // triple: prompt sentence + demonstration + current-segment ordering).
  const cardV2 = input.config.RESOLVER_CARD_V2 !== "0";
  const sameChapterGuard =
    cardV2 && input.config.RESOLVER_SAME_CHAPTER_GUARD !== "0";
  // Two further arms layer on the guarded arm only (each replay-validated on
  // that baseline): the concept-continuation arm swaps in the salience prompt
  // plus the salience-modeled demo set and appends its demonstration (the
  // historian adds the matching claimCount/claimChapters card fields under
  // the same flag); the current-continuation arm appends one demonstration.
  // The cache key already includes the selected prompt, demonstrations, and
  // shown cards, so every arm combination keys its own entries automatically.
  const conceptContinuation =
    sameChapterGuard &&
    input.config.RESOLVER_CONCEPT_CONTINUATION !== "0";
  const currentContinuationDemo =
    sameChapterGuard &&
    input.config.RESOLVER_CURRENT_CONTINUATION_DEMO !== "0";
  // Conjunction guard (replay-validated 6/6 at 3/3 on the concept arm): a
  // conjoined "X and Y" mention is not a designation of either conjunct.
  const conjunctionGuard =
    conceptContinuation &&
    input.config.RESOLVER_CONJUNCTION_GUARD !== "0";
  let systemPrompt = conjunctionGuard
    ? entityResolutionSystemPromptV2ConceptConjunction
    : conceptContinuation
      ? entityResolutionSystemPromptV2Concept
      : sameChapterGuard
        ? entityResolutionSystemPromptV2Guarded
        : cardV2
          ? entityResolutionSystemPromptV2
          : entityResolutionSystemPrompt;
  const baseDemonstrations = sameChapterGuard
    ? [
        ...(conceptContinuation
          ? entityResolutionDemonstrationsV2GuardedSalient
          : entityResolutionDemonstrationsV2Guarded),
        ...(currentContinuationDemo
          ? [resolverCurrentContinuationDemonstration]
          : []),
        ...(conceptContinuation
          ? [resolverConceptContinuationDemonstration]
          : []),
      ]
    : cardV2
      ? entityResolutionDemonstrationsV2
      : entityResolutionDemonstrations;
  // Routing uses the inventory model's enum, not a lexical identity rule.
  // The model compares evidence before deciding; code never scores that prose.
  // Applying this contract to people regressed legitimate title continuations
  // in replay, so non-items retain their byte-identical request contract.
  const itemContinuity =
    input.config.RESOLVER_ITEM_CONTINUITY !== "0" &&
    input.referent.entity.kind === "item";
  const itemSourceEvidence = itemContinuity &&
    input.config.RESOLVER_ITEM_SOURCE_EVIDENCE !== "0";
  const outputSchema = itemContinuity
    ? z.object({
        currentReferent: z.string().describe(
          itemSourceEvidence
            ? "Quote the exact current-source passage attesting this object, including its locally stated possessor or actor. Use current source, not a candidate excerpt or merely the proposed noun."
            : "Identify the bearer of the current source occurrence using only its passage: who or what, including owner or role holder when established.",
        ),
        candidateComparison: z.string().describe(
          "Compare that bearer with the best candidate using that candidate source context. State the source-supported continuity or distinction, or explicitly say evidence is insufficient. A shared label alone is not continuity.",
        ),
        ...decisionSchema.shape,
      })
    : decisionSchema;
  if (itemContinuity) {
    systemPrompt =
      systemPrompt.replace(
        '{"decision":"new","candidateHandle":null,"designationKind":null}',
        itemSourceEvidence
          ? '{"currentReferent":"Exact current-source evidence including its local possessor or actor.","candidateComparison":"The source-supported comparison.","decision":"new","candidateHandle":null,"designationKind":null}'
          : '{"currentReferent":"The source-local referent.","candidateComparison":"The source-supported comparison.","decision":"new","candidateHandle":null,"designationKind":null}',
      ) +
      "\n\nReturn one JSON object. Include currentReferent and candidateComparison as JSON string fields before the decision fields; do not write unquoted labels or prose outside JSON." +
      "\n\nFor physical items, compare the current object with the candidate object using both source contexts. Two people carrying their respective items are not one item merely because both items share a type or name. Continuing possession or a source-supported transfer can identify one continuing object; do not invent a transfer to explain away different possessors.";
  }
  const demonstrations = itemContinuity
    ? baseDemonstrations.map((demonstration) => ({
        ...demonstration,
        assistant: {
          // Copy the authored example's target passage exactly. This is
          // demonstration assembly, not code deciding the live item's owner.
          currentReferent: itemSourceEvidence
            ? demonstration.user.sourceBlocks
                .filter((block) => block.blockId === demonstration.user.referent.blockId)
                .flatMap((block) => block.passages)
                .join("\n\n")
            : demonstration.user.referent.proposedName,
          candidateComparison:
            demonstration.assistant.decision === "existing"
              ? "The source establishes the same continuing referent."
              : demonstration.assistant.decision === "new"
                ? "The source establishes a distinct referent, not the shown candidate."
                : "The evidence does not establish a unique identity.",
          ...demonstration.assistant,
        },
      }))
    : baseDemonstrations;
  const visibleCards = input.config.IDENTITY_REVIEW_PERSISTENT_CONTEXT === "0"
    ? input.referent.cards.map(({ reviewedIdentityContext: _context, ...card }) => card)
    : input.referent.cards;
  const request = {
    currentChapter: input.chapter,
    sourceBlocks: [
      {
        blockId: input.referent.entity.blockId,
        passages: [input.referent.context],
      },
    ],
    referent: {
      proposedName: input.referent.entity.preferredName,
      proposedKind: input.referent.entity.kind,
      blockId: input.referent.entity.blockId,
      evidenceQuote: input.referent.entity.evidenceQuote,
      candidates: cardV2
        ? sameChapterGuard
          ? sortCurrentCardSegment(
              visibleCards.map(toResolverCardV2),
            )
          : visibleCards.map(toResolverCardV2)
        : visibleCards,
    },
    ...(input.config.IDENTITY_REVIEW_PERSISTENT_CONTEXT !== "0" &&
    input.referent.reviewedDistinctions?.length
      ? { priorReviewedDistinctions: input.referent.reviewedDistinctions }
      : {}),
  };
  const messages = [
    { role: "system" as const, content: systemPrompt },
    ...demonstrations.flatMap((demonstration) => [
      {
        role: "user" as const,
        content: JSON.stringify(demonstration.user),
      },
      {
        role: "assistant" as const,
        content: JSON.stringify(demonstration.assistant),
      },
    ]),
    { role: "user" as const, content: JSON.stringify(request) },
  ];
  return {
    outputSchema, systemPrompt, demonstrations, request, messages,
    tools: resolverToolDefinitions,
  };
}

export async function resolveWithModel(input: {
  config: IngestionConfig;
  historian: Historian;
  chapter: number;
  referent: PreparedReferent;
}) {
  const expectedReferents = protocolReferents([input.referent]);
  const { outputSchema, systemPrompt, demonstrations, request, messages, tools } =
    buildEntityResolutionModelInput(input);
  const bindDecision = (
    output: z.infer<typeof entityResolutionWireDecisionSchema>,
  ): EntityResolutionDecision => ({
    referentId: input.referent.entity.candidateId,
    decision: output.decision,
    candidateHandle: output.candidateHandle,
    designationKind: output.designationKind,
  });
  const outputIsValid = (
    output: z.infer<typeof entityResolutionOutputSchema>,
  ) => resolutionDecisionSetIsValid(expectedReferents, [bindDecision(output)]);
  const cached = await cachedJsonArtifact({
    directory: resolutionCacheDirectory,
    key: {
      phase: "entity_resolution",
      agentToolBatchRepair: process.env.AGENT_TOOL_BATCH_REPAIR !== "0",
      historianQueryBeforeLimit: input.config.HISTORIAN_QUERY_BEFORE_LIMIT !== "0",
      compilerFingerprint:
        await getIdentityResolutionPipelineFingerprint(),
      structuredOutputProtocolVersion,
      model: chatModelIdentity(input.config).cacheTag,
      contextWindow: structuredAgentContextWindow,
      prompt: systemPrompt,
      demonstrations,
      schema: z.toJSONSchema(outputSchema),
      request,
    },
    schema: outputSchema,
    accept: outputIsValid,
    shouldCache: outputIsValid,
    generate: async () => {
      try {
        return await retryTransientModelOperation(
          async (retryIndex) => {
            const agentTrace: unknown[] = [];
            try {
              const output = await structuredAgentChat(
                input.config,
                outputSchema,
                messages,
                tools,
                async (name, rawArguments) => {
                  const raw =
                    name === "get_candidate_facts"
                      ? candidateExpansionArgumentsSchema.parse(
                          rawArguments,
                        )
                      : neighborExpansionArgumentsSchema.parse(
                          rawArguments,
                        );
                  const prior = input.referent.priorCandidates.find(
                    (candidate) =>
                      candidate.candidateHandle ===
                      raw.candidateHandle,
                  );
                  if (!prior) {
                    return {
                      status:
                        "candidate_not_prior_or_not_in_referent_set",
                    };
                  }
                  const entityId =
                    input.historian.resolutionCandidateEntityId(
                      input.referent.priorCandidateSetId,
                      raw.candidateHandle,
                    );
                  if (!entityId) {
                    return { status: "candidate_not_found" };
                  }
                  if (name === "get_candidate_facts") {
                    return stripFactEntityId(
                      await input.historian.call(
                        "get_prior_entity_facts",
                        {
                          entityRef: entityId,
                          query: raw.query,
                          limit: 8,
                        },
                        "model",
                      ),
                      raw.candidateHandle,
                    );
                  }
                  const neighborArguments =
                    neighborExpansionArgumentsSchema.parse(raw);
                  return stripNeighborEntityIds(
                    await input.historian.call(
                      "get_prior_neighbors",
                      {
                        entityRef: entityId,
                        direction: neighborArguments.direction,
                        predicates: neighborArguments.predicates,
                        limit: 8,
                      },
                      "model",
                    ),
                    raw.candidateHandle,
                  );
                },
                {
                  operation: "entity_resolution",
                  maxCallsPerToolSignature: 2,
                  numContext: structuredAgentContextWindow,
                  seed: 42 + retryIndex,
                  onTrace: (event) => agentTrace.push(event),
                },
              );
              // The model owns only semantic choice fields. Trusted code binds
              // the sole referent ID and validates candidate membership and
              // designation-kind nullability inside the retry boundary.
              if (!outputIsValid(output)) {
                throw new Error(
                  "OLLAMA_STRUCTURED_SCHEMA_INVALID:ENTITY_RESOLUTION_DECISION_INVALID",
                );
              }
              return output;
            } catch (error) {
              process.stdout.write(
                `${JSON.stringify({
                  stage: "entity_resolution_attempt_failed",
                  chapter: input.chapter,
                  referentId: input.referent.entity.candidateId,
                  retryIndex,
                  failureCode:
                    error instanceof Error
                      ? error.message
                      : "UNKNOWN",
                  agentTrace,
                })}\n`,
              );
              throw error;
            }
          },
          {
            operation: "entity_resolution",
          },
        );
      } catch (error) {
        process.stdout.write(
          `${JSON.stringify({
            stage: "entity_resolution_failed",
            chapter: input.chapter,
            referentId: input.referent.entity.candidateId,
            failureCode:
              error instanceof Error ? error.message : "UNKNOWN",
          })}\n`,
        );
        throw error;
      }
    },
  });
  return {
    output: bindDecision(cached.value),
    cacheHit: cached.cacheHit,
  };
}

export async function resolveInventoryEntities(input: {
  config: IngestionConfig;
  historian: Historian;
  chapter: number;
  blocks: SourceBlock[];
  output: ExtractionOutput;
  currentRegistry: readonly CurrentResolutionEntry[];
  priorReferenceOffset: number;
}) {
  const orderedEntities = sourceOrder(
    input.output.entities,
    input.blocks,
  );
  const blockById = new Map(
    input.blocks.map((block) => [block.id, block]),
  );
  const prepared: PreparedReferent[] = [];
  const earlierCandidates: CurrentResolutionEntry[] = [];

  for (const entity of orderedEntities) {
    const block = blockById.get(entity.blockId);
    if (!block) continue;
    const context = sourceContextForEntity(
      block,
      entity.evidenceQuote,
      input.blocks,
    );
    const priorSet = await input.historian.findResolutionCandidates({
      mention: entity.preferredName,
      context,
      kind: entity.kind,
      // Keep a broad, bounded tool result available to the chapter reviewer.
      // Identity aliases can be lexically unrelated (Zhou/Klein,
      // Roselle/Emperor Caesar), so a four-card semantic cutoff made the
      // correct prior object impossible to select downstream.
      limit: 8,
    });
    const currentMatches = selectCurrentResolutionCandidates(
      entity,
      [...input.currentRegistry, ...earlierCandidates],
    );
    const currentCandidates = new Map<
      string,
      CurrentResolutionEntry
    >();
    const currentCards = currentMatches.map(
      (
        {
          candidate,
          exact,
          lexical,
          containment,
          sameEvidence,
          knownDesignations,
          sourceContexts,
        },
        index,
      ) => {
        const candidateHandle = `current:${index}`;
        currentCandidates.set(candidateHandle, candidate);
        return {
          candidateHandle,
          source: "current_chapter" as const,
          name: candidate.preferredName,
          nameKind: candidate.nameKind ?? "provisional",
          matchedDesignation: null,
          kind: candidate.kind,
          firstKnownChapter: input.chapter,
          exactMatch: exact,
          lexicalMatch: lexical,
          nameContainment: containment,
          sameEvidence,
          semanticDistance: null,
          excerpt: sourceContexts.join("\n\n").slice(0, 2_000),
          knownDesignations,
        };
      },
    );
    prepared.push({
      entity,
      context,
      priorCandidateSetId: priorSet.candidateSetId,
      priorCandidates: priorSet.candidates,
      ...(priorSet.reviewedDistinctions
        ? { reviewedDistinctions: priorSet.reviewedDistinctions }
        : {}),
      currentCandidates,
      cards: [
        ...priorSet.candidates.map((candidate) => ({
          ...candidate,
          source: "prior_chapter" as const,
          nameContainment: nameContainment(
            entity.preferredName,
            candidate.matchedDesignation ?? candidate.name,
          ),
          sameEvidence: false,
        })),
        ...currentCards,
      ],
    });
    earlierCandidates.push(currentResolutionEntry(entity, context));
  }

  if (prepared.length === 0) {
    return {
      output: input.output,
      priorReferences: [] as ResolvedPriorReference[],
      currentEntries: [] as CurrentResolutionEntry[],
      decisions: [] as EntityResolutionDecision[],
      reviewAssignments: [] as ResolutionReviewAssignment[],
      cacheHit: false,
      unresolvedCount: 0,
    };
  }

  const modelResults: Awaited<
    ReturnType<typeof resolveWithModel>
  >[] = [];
  const modelStateByReferent = new Map<
    string,
    { cacheHit: boolean }
  >();
  // One referent is one semantic component. Its request, tool boundary, and
  // response contract are singular rather than a one-item batch.
  // IDENTITY_BATCHED_WINDOWS: the chapter identity owner decides every
  // referent in windows; this per-referent proposal is not requested. Retrieval
  // above is unchanged and supplies each referent's candidates. The draft is an
  // explicit unresolved proposal audited as resolver_unavailable.
  const resolverSkipped = identityBatchedWindowsEnabled(input.config);
  for (const referent of prepared) {
    let result: Awaited<ReturnType<typeof resolveWithModel>>;
    if (resolverSkipped) {
      result = {
        output: {
          referentId: referent.entity.candidateId,
          decision: "unresolved",
          candidateHandle: null,
          designationKind: null,
        } satisfies EntityResolutionDecision,
        cacheHit: true,
      };
      modelResults.push(result);
      modelStateByReferent.set(referent.entity.candidateId, { cacheHit: true });
      continue;
    }
    try {
      result = await resolveWithModel({
        config: input.config,
        historian: input.historian,
        chapter: input.chapter,
        referent,
      });
    } catch (error) {
      // The per-referent resolver is a non-authoritative proposal stage. When a
      // single referent exhausts its retries on a transient/protocol model
      // failure, degrade only that referent to an unresolved draft rather than
      // hard-stopping the whole chapter — and every chapter after it. The
      // authoritative chapter identity reviewer still adjudicates this draft
      // with full context and can regroup it as new/existing; this is not a
      // fabricated semantic `defer`. A genuine trusted-invariant failure is not
      // retryable and still fails fast. The degrade is not cached, so a re-run
      // retries the model for that referent.
      if (!isRetryableModelFailure(error)) throw error;
      process.stdout.write(
        `${JSON.stringify({
          stage: "entity_resolution_degraded_to_unresolved",
          chapter: input.chapter,
          referentId: referent.entity.candidateId,
          failureCode:
            error instanceof Error ? error.message : "UNKNOWN",
        })}\n`,
      );
      result = {
        output: {
          referentId: referent.entity.candidateId,
          decision: "unresolved",
          candidateHandle: null,
          designationKind: null,
        } satisfies EntityResolutionDecision,
        cacheHit: false,
      };
    }
    modelResults.push(result);
    modelStateByReferent.set(referent.entity.candidateId, {
      cacheHit: result.cacheHit,
    });
  }
  const initialDecisions = modelResults.map(
    (result) => result.output,
  );
  const decisionsByReferent = new Map<
    string,
    EntityResolutionDecision[]
  >();
  for (const decision of initialDecisions) {
    const values = decisionsByReferent.get(decision.referentId) ?? [];
    values.push(decision);
    decisionsByReferent.set(decision.referentId, values);
  }
  const remap = new Map<string, string>();
  const droppedRefs = new Set<string>();
  const acceptedEntities: ExtractionOutput["entities"] = [];
  const syntheticAliases: ExtractionOutput["aliases"] = [];
  const priorReferences: ResolvedPriorReference[] = [];
  const currentEntries: CurrentResolutionEntry[] = [];
  const normalizedDecisions: EntityResolutionDecision[] = [];
  const reviewAssignments: ResolutionReviewAssignment[] = [];
  const auditInputs: ResolutionDecisionAuditInput[] = [];
  let nextPriorIndex = input.priorReferenceOffset;

  for (const referent of prepared) {
    const modelState = modelStateByReferent.get(
      referent.entity.candidateId,
    ) ?? { cacheHit: false };
    const decisions =
      decisionsByReferent.get(referent.entity.candidateId) ?? [];
    const decision =
      decisions.length === 1 ? decisions[0] : undefined;
    if (!decision) {
      throw new Error("ENTITY_RESOLUTION_DECISION_MISSING");
    }
    let reasonCode: ResolutionDecisionAuditInput["reasonCode"] =
      resolverSkipped ? "resolver_unavailable" : "model_decision";
    const addAudit = (
      normalizedDecision: EntityResolutionDecision,
      selectedRef: string | null,
      selectedEntityId: string | null,
    ) => {
      // Per-decision signals line: the audit table stores the INTERNAL v1-shaped
      // cards (the request-time v2 transform deliberately leaves them alone), so
      // this is the only place that proves which card shape the MODEL saw, and
      // it powers the M1/M2 acceptance queries without shape archaeology.
      const exactPrior = referent.cards.find(
        (card) => card.source === "prior_chapter" && card.exactMatch,
      );
      const selectedCard =
        normalizedDecision.decision === "existing"
          ? referent.cards.find(
              (card) =>
                card.candidateHandle ===
                normalizedDecision.candidateHandle,
            )
          : undefined;
      process.stdout.write(
        `${JSON.stringify({
          stage: "entity_resolution_decision_signals",
          chapter: input.chapter,
          proposedName: referent.entity.preferredName,
          decision: normalizedDecision.decision,
          cardShape:
            input.config.RESOLVER_CARD_V2 !== "0" ? "v2" : "v1",
          exactPriorPresent: Boolean(exactPrior),
          headingDivergentExactPresent: Boolean(
            exactPrior &&
              exactPrior.matchedDesignation &&
              exactPrior.name !== exactPrior.matchedDesignation,
          ),
          selectedExact: selectedCard?.exactMatch ?? null,
          selectedSource: selectedCard?.source ?? null,
          bypassedExactForContextOnly: Boolean(
            exactPrior &&
              selectedCard &&
              !selectedCard.exactMatch &&
              !selectedCard.lexicalMatch,
          ),
          // The current-card wrong-merge discriminator (13-row signature, 6/13
          // wrong on the audited corpus — telemetry only, never a gate).
          selectedZeroOverlapCurrentWithExactPrior: Boolean(
            exactPrior &&
              selectedCard &&
              selectedCard.source === "current_chapter" &&
              !selectedCard.exactMatch &&
              !selectedCard.lexicalMatch &&
              !selectedCard.nameContainment &&
              !selectedCard.sameEvidence,
          ),
          selectedChainsToExactPrior: Boolean(
            exactPrior &&
              selectedEntityId &&
              input.historian.resolutionCandidateEntityId(
                referent.priorCandidateSetId,
                exactPrior.candidateHandle,
              ) === selectedEntityId,
          ),
        })}\n`,
      );
      auditInputs.push({
        candidateSetId: referent.priorCandidateSetId,
        blockId: referent.entity.blockId,
        referentCandidateId: referent.entity.candidateId,
        proposedName: referent.entity.preferredName,
        proposedKind: referent.entity.kind,
        evidenceQuote: referent.entity.evidenceQuote,
        candidateSet: referent.cards,
        decision: normalizedDecision.decision,
        designationKind: normalizedDecision.designationKind,
        reasonCode,
        selectedCandidateHandle:
          normalizedDecision.decision === "existing"
            ? normalizedDecision.candidateHandle
            : null,
        selectedRef,
        selectedEntityId,
        resolverCacheHit: modelState.cacheHit,
      });
    };
    const addReviewAssignment = (
      normalizedDecision: EntityResolutionDecision,
      initialTarget: ResolutionReviewAssignment["initialTarget"],
      initialPriorReference: ResolvedPriorReference | null = null,
    ) => {
      reviewAssignments.push({
        entity: referent.entity,
        context: referent.context,
        priorCandidateSetId: referent.priorCandidateSetId,
        priorCandidates: referent.priorCandidates,
        ...(referent.reviewedDistinctions
          ? { reviewedDistinctions: referent.reviewedDistinctions }
          : {}),
        initialDecision: normalizedDecision,
        initialTarget,
        initialPriorReference,
      });
    };

    if (decision.decision === "new") {
      remap.set(referent.entity.ref, referent.entity.ref);
      acceptedEntities.push(referent.entity);
      currentEntries.push(
        currentResolutionEntry(
          referent.entity,
          referent.context,
        ),
      );
      const normalizedDecision = {
        ...decision,
        candidateHandle: null,
      } satisfies EntityResolutionDecision;
      normalizedDecisions.push(normalizedDecision);
      addAudit(normalizedDecision, referent.entity.ref, null);
      addReviewAssignment(normalizedDecision, null);
      continue;
    }

    if (
      decision.decision === "existing" &&
      decision.candidateHandle
    ) {
      const current = referent.currentCandidates.get(
        decision.candidateHandle,
      );
      if (current) {
        const targetRef = resolveMappedRef(current.ref, remap);
        const designationKind = decision.designationKind;
        if (designationKind && !droppedRefs.has(targetRef)) {
          remap.set(referent.entity.ref, targetRef);
          currentEntries.push(
            currentResolutionEntry(
              referent.entity,
              referent.context,
              targetRef,
            ),
          );
          if (targetRef.startsWith("prior:")) {
            priorReferences.push({
              currentMention: referent.entity.preferredName,
              blockId: referent.entity.blockId,
              receiptId: targetRef,
              knownName: current.preferredName,
              knownKind: current.kind,
              knownNameKind:
                current.nameKind ?? "provisional",
            });
          }
          if (
            normalizeIdentityText(referent.entity.preferredName) !==
            normalizeIdentityText(current.preferredName)
          ) {
            syntheticAliases.push({
              candidateId: `${referent.entity.candidateId}:resolved-alias`,
              entityRef: targetRef,
              name: referent.entity.preferredName,
              nameKind: designationKind,
              blockId: referent.entity.blockId,
              evidenceQuote: referent.entity.evidenceQuote,
            });
          }
          normalizedDecisions.push(decision);
          addAudit(
            decision,
            targetRef,
            input.historian.resolveReference(targetRef) ?? null,
          );
          addReviewAssignment(decision, {
            ref: targetRef,
            preferredName: current.preferredName,
            kind: current.kind,
            nameKind: current.nameKind,
          });
          continue;
        }
        reasonCode = "selected_target_unavailable";
      }

      const prior = referent.priorCandidates.find(
        (candidate) =>
          candidate.candidateHandle === decision.candidateHandle,
      );
      if (prior) {
        const block = blockById.get(referent.entity.blockId);
        const receiptId =
          block &&
          (await input.historian.issueResolutionReceipt({
            candidateSetId: referent.priorCandidateSetId,
            candidateHandle: decision.candidateHandle,
            blockId: referent.entity.blockId,
            blockStartCodePoint: block.startCodePoint,
            blockText: block.text,
            currentMention: referent.entity.evidenceQuote,
          }));
        const designationKind = decision.designationKind;
        if (receiptId && designationKind) {
          const localReceiptId = `prior:${nextPriorIndex}`;
          nextPriorIndex += 1;
          input.historian.bindReferenceAlias(
            localReceiptId,
            receiptId,
          );
          remap.set(referent.entity.ref, localReceiptId);
          priorReferences.push({
            currentMention: referent.entity.preferredName,
            blockId: referent.entity.blockId,
            receiptId: localReceiptId,
            knownName: prior.name,
            knownKind: prior.kind,
            knownNameKind: prior.nameKind,
          });
          const initialPriorReference = priorReferences.at(-1)!;
          currentEntries.push(
            currentResolutionEntry(
              referent.entity,
              referent.context,
              localReceiptId,
            ),
          );
          if (
            normalizeIdentityText(referent.entity.preferredName) !==
            normalizeIdentityText(prior.name)
          ) {
            syntheticAliases.push({
              candidateId: `${referent.entity.candidateId}:resolved-alias`,
              entityRef: localReceiptId,
              name: referent.entity.preferredName,
              nameKind: designationKind,
              blockId: referent.entity.blockId,
              evidenceQuote: referent.entity.evidenceQuote,
            });
          }
          normalizedDecisions.push(decision);
          addAudit(
            decision,
            localReceiptId,
            input.historian.resolveReference(localReceiptId) ?? null,
          );
          addReviewAssignment(
            decision,
            {
              ref: localReceiptId,
              preferredName: prior.name,
              kind: prior.kind,
              nameKind: prior.nameKind,
            },
            initialPriorReference,
          );
          continue;
        }
        reasonCode = designationKind
          ? "selected_target_unavailable"
          : "decision_contract_invalid";
      } else if (reasonCode === "model_decision") {
        reasonCode = "selected_candidate_invalid";
      }
    }

    // An unresolved source-local referent is private repair work, not an
    // affirmative entity creation. Publishing it here contaminates the next
    // Historian boundary and forces routine post-publication duplicate repair.
    droppedRefs.add(referent.entity.ref);
    const unresolvedDecision = {
      referentId: referent.entity.candidateId,
      decision: "unresolved",
      candidateHandle: null,
      designationKind: null,
    } satisfies EntityResolutionDecision;
    normalizedDecisions.push(unresolvedDecision);
    addAudit(unresolvedDecision, null, null);
    addReviewAssignment(unresolvedDecision, null);
  }

  await input.historian.recordResolutionDecisions(auditInputs);

  const remapRef = (reference: string) =>
    resolveMappedRef(reference, remap);
  const acceptedRefs = new Set([
    ...acceptedEntities.map((entity) => entity.ref),
    ...currentEntries.map((entry) => entry.ref),
    ...input.currentRegistry.map((entry) => entry.ref),
  ]);
  const aliases = dedupeResolvedAliases(
    [...syntheticAliases, ...input.output.aliases].map((alias) => ({
      ...alias,
      entityRef: remapRef(alias.entityRef),
    })),
    acceptedRefs,
  );
  const output = extractionOutputSchema.parse({
    entities: acceptedEntities,
    aliases,
    observations: [],
    relationships: [],
    details: [],
  });
  const unresolvedCount = normalizedDecisions.filter(
    (decision) => decision.decision === "unresolved",
  ).length;
  const allCallsCacheHit = modelResults.every(
    (result) => result.cacheHit,
  );
  process.stdout.write(
    `${JSON.stringify({
      stage: "entity_resolution",
      chapter: input.chapter,
      referents: prepared.length,
      existing:
        normalizedDecisions.filter(
          (decision) => decision.decision === "existing",
        ).length,
      created:
        normalizedDecisions.filter(
          (decision) => decision.decision === "new",
        ).length,
      unresolved: unresolvedCount,
      componentCount: prepared.length,
      cacheHit: allCallsCacheHit,
      decisionHash: sha256(JSON.stringify(normalizedDecisions)),
    })}\n`,
  );
  return {
    output,
    priorReferences,
    currentEntries,
    decisions: normalizedDecisions,
    reviewAssignments,
    cacheHit: allCallsCacheHit,
    unresolvedCount,
  };
}
