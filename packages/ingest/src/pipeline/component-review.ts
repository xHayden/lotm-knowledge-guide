import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import { cachedJsonArtifact } from "../lib/cache";
import { moduleSourceFingerprint, sha256 } from "../lib/hash";
import {
  extractionOutputSchema,
  type ExtractionOutput,
} from "./contracts";
import { locateExactEvidenceSpan } from "./evidence";
import { type Historian, type ReviewedIdentityCardContext } from "./historian";
import type { ReviewedIdentityOccurrenceRow } from "./identity-context-data";
import { runJevClaimShadow, type JevShadowClaim } from "./jev-claim-shadow";
import {
  chatModelIdentity,
  retryTransientModelOperation,
  structuredAgentChat,
  structuredAgentContextWindow,
  structuredChat,
  structuredOutputProtocolVersion,
} from "./ollama";

const componentReviewCacheDirectory = new URL(
  "../../../../.data/component-review-cache/",
  import.meta.url,
);

export const componentReviewDispositionValues = [
  "accept",
  "reject",
  "defer",
] as const;

const componentReviewDispositionSchema = z.enum(
  componentReviewDispositionValues,
);

export const componentReviewDecisionSchema = z.tuple([
  z.number().int().nonnegative(),
  componentReviewDispositionSchema,
  z.string(),
]);

export type ComponentReviewDecision = z.infer<
  typeof componentReviewDecisionSchema
>;

const componentReviewWireDecisionSchema = z.object({
  candidateIndex: z.number().int().nonnegative(),
  disposition: componentReviewDispositionSchema,
  rationale: z.string().default(""),
});

function decisionsAreComplete(
  candidateCount: number,
  indexes: readonly number[],
) {
  return (
    indexes.length === candidateCount &&
    new Set(indexes).size === candidateCount &&
    indexes.every(
      (candidateIndex) =>
        candidateIndex >= 0 && candidateIndex < candidateCount,
    )
  );
}

export function componentReviewKeyedOutputSchema(candidateCount: number) {
  const decisions = Object.fromEntries(
    Array.from({ length: candidateCount }, (_, index) => [
      String(index),
      z.tuple([componentReviewDispositionSchema, z.string()]),
    ]),
  );
  return z.object({ decisions: z.strictObject(decisions) });
}

export function componentReviewWireOutputSchema(candidateCount: number) {
  const decisionSchema = componentReviewWireDecisionSchema.extend({
    candidateIndex: z
      .number()
      .int()
      .min(0)
      .max(Math.max(0, candidateCount - 1)),
  });
  return z
    .object({
      decisions: z
        .array(decisionSchema)
        .length(candidateCount),
    })
    .superRefine((output, context) => {
      const indexes = output.decisions.map(
        (decision) => decision.candidateIndex,
      );
      if (!decisionsAreComplete(candidateCount, indexes)) {
        context.addIssue({
          code: "custom",
          path: ["decisions"],
          message:
            "Every component candidate must receive exactly one decision.",
        });
      }
    });
}

function componentReviewOutputSchema(candidateCount: number) {
  return z
    .object({
      decisions: z
        .array(componentReviewDecisionSchema)
        .length(candidateCount),
    })
    .superRefine((output, context) => {
      if (
        !decisionsAreComplete(
          candidateCount,
          output.decisions.map(([candidateIndex]) => candidateIndex),
        )
      ) {
        context.addIssue({
          code: "custom",
          path: ["decisions"],
          message:
            "Every component candidate must receive exactly one decision.",
        });
      }
    });
}

export function normalizeComponentReviewOutput(
  candidateCount: number,
  value: unknown,
  keyed = false,
) {
  if (keyed) {
    const wire = componentReviewKeyedOutputSchema(candidateCount).parse(value);
    return componentReviewOutputSchema(candidateCount).parse({
      decisions: Object.entries(wire.decisions).map(
        ([index, [disposition, rationale]]) => [Number(index), disposition, rationale],
      ),
    });
  }
  const wire = componentReviewWireOutputSchema(candidateCount).parse(value);
  return componentReviewOutputSchema(candidateCount).parse({
    decisions: wire.decisions.map(
      ({ candidateIndex, disposition, rationale }) => [
        candidateIndex,
        disposition,
        rationale,
      ],
    ),
  });
}

const componentReviewTraceSchema = z.object({
  toolName: z.string().min(1),
  arguments: z.unknown(),
  result: z.unknown(),
});

export type ReviewCandidateKind =
  | "entity"
  | "designation"
  | "observation"
  | "relationship"
  | "structured_detail";

export interface ReviewCandidate {
  candidateId: string;
  candidateKind: ReviewCandidateKind;
  blockId: string;
  evidenceQuote: string;
  primaryRef: string;
  secondaryRef: string | null;
  value: Record<string, unknown>;
}

export interface ReviewComponent {
  handle: string;
  componentKind: "entity" | "edge";
  primaryRef: string;
  secondaryRef: string | null;
  candidates: ReviewCandidate[];
}

export interface ComponentReviewRegistryEntry {
  ref: string;
  preferredName: string;
  names?: readonly string[];
  contextualMentions?: readonly { text: string; blockId: string; evidenceQuote: string }[];
  kind: string;
  blockId?: string;
  reviewedIdentityContext?: ReviewedIdentityCardContext;
  currentChapterReviewedIdentity?: {
    mentionCount: number;
    origin: {
      referentHandle: string;
      reviewedMeaning: string;
      exactSource: string;
      blockId: string;
      exactSourceHash: string;
    };
    latest: {
      referentHandle: string;
      reviewedMeaning: string;
      exactSource: string;
      blockId: string;
      exactSourceHash: string;
    } | null;
    historyScope: "current_chapter_origin_and_latest_only";
  };
  reviewedIdentityDistinctions?: readonly {
    otherRef: string;
    chapter: number;
    recordId: string;
    status: "historical_review_not_binding";
  }[];
}

export function identityOwnsMentions(config: IngestionConfig) {
  return config.IDENTITY_OWNS_MENTIONS !== "0";
}

/** Transfer the identity owner's exact output, never infer mention validity. */
export function identityOwnedCandidateIds(
  output: ExtractionOutput,
  reviewedIdentity: Pick<ExtractionOutput, "entities" | "aliases"> | undefined,
  blocks: readonly SourceBlock[],
) {
  const mentions = { entities: output.entities, aliases: output.aliases };
  const approved = {
    entities: reviewedIdentity?.entities ?? [],
    aliases: reviewedIdentity?.aliases ?? [],
  };
  if (!isDeepStrictEqual(mentions, approved)) {
    throw new Error("COMPONENT_REVIEW_IDENTITY_HANDOFF_CHANGED");
  }
  const blockById = new Map(blocks.map((block) => [block.id, block]));
  const ids = new Set<string>();
  for (const mention of [...mentions.entities, ...mentions.aliases]) {
    const block = blockById.get(mention.blockId);
    if (!block || !locateExactEvidenceSpan(block, mention.evidenceQuote)) {
      throw new Error("COMPONENT_REVIEW_IDENTITY_EVIDENCE_INVALID");
    }
    if (ids.has(mention.candidateId)) {
      throw new Error("COMPONENT_REVIEW_IDENTITY_CANDIDATE_DUPLICATE");
    }
    ids.add(mention.candidateId);
  }
  const claims = [...output.observations, ...output.relationships, ...output.details];
  if (claims.some((claim) => ids.has(claim.candidateId))) {
    throw new Error("COMPONENT_REVIEW_IDENTITY_CANDIDATE_DUPLICATE");
  }
  return ids;
}

const componentReviewSystemPromptTemplate = (
  subjectBindingSentence: string,
  personaContractSentence: string,
  decisionExample: string,
  identityContextSentence: string,
) => `
You are the terminal semantic reviewer for one resolved knowledge component.
Candidate generation has no publication authority. You own exact source
support, claim ownership, relationship endpoints, and epistemic fit for the
supplied component. Identity review has already frozen designation identity
and kind. You may accept, reject, or defer a designation candidate, but you
must not reclassify it. Relationship endpoint correctness is yours: verify the
subject and object are the actual participants the evidence asserts, not a
causer, a collective list member, or a merely co-occurring topic.${subjectBindingSentence} A
momentary-event predicate (a one-off action, motion, perception, or speech
act) belongs in an observation rather than a graph relationship.${personaContractSentence}

The complete compact candidate manifest is supplied in the request. You must
call get_component_source for every candidate index before returning a
decision. The exact evidenceQuote
   must itself support the proposition; adjacent blocks may resolve local
   reference only.
Use prior fact or neighbor tools only when prior state is needed to distinguish
   continuity, ownership, or endpoints.

${decisionExample}${identityContextSentence}

Use accept only when the exact evidence supports the complete atomic claim,
its epistemic stance, its semantic owner, and every endpoint. A readerText must
be a self-contained proposition about its resolved subject, not a dangling
quote, pronoun-dependent fragment, or commentary about what the source
establishes, calls, or refers to.

Use reject when evidence omits or contradicts content, the fact belongs to
another referent, or an edge endpoint is wrong. Explain which condition applies
in rationale. Use defer when local evidence cannot safely resolve the
candidate. Do not use story memory or invent IDs, candidates, names, facts, or
source text. Rationale is audit metadata and may be concise.
`.trim();

/**
 * CLAIM_GROUNDING_SUBJECT_CHECK (default on): "0" removes only the
 * subject-binding sentence below from the component-review system prompt.
 */
export function claimGroundingSubjectCheckEnabled(
  config: IngestionConfig,
): boolean {
  return (
    (config as Record<string, unknown>)
      .CLAIM_GROUNDING_SUBJECT_CHECK !== "0"
  );
}

/**
 * Observation/structured-detail mirror of the relationship endpoint clause
 * (CLAIM_GROUNDING_SUBJECT_CHECK arm). The manifest already shows the bound
 * subject's registry name beside readerText for these candidate kinds; the
 * audited ch3 misbindings (Melissa facts filed under Klein/Benson/mother)
 * were all accepted because no instruction directed that comparison. One
 * sentence, mirrored phrasing — the reviewer judges, the sentence only names
 * the check. The leading space splices it after "co-occurring topic.".
 */
export const componentReviewSubjectBindingSentence =
  " Observation and structured-detail subject correctness is equally yours: the manifest subject is the entity this fact will publish under, so when the readerText or the evidence names its subject and that subject is a different registry entity than the manifest subject, the fact belongs to another referent — reject.";

/**
 * Legacy adoption contract, retained for exact request rollback. Earlier
 * validation checked adoption text without identifying the stored endpoint;
 * Chapter 6's accepted edge actually joined a person to a physical card.
 * See docs/identity-endpoint-replay-2026-09-21.md. The leading space is part
 * of the archived prompt bytes.
 */
export const componentReviewPersonaContractSentence =
  " An in-scene adoption is the exception: when a person adopts, is assigned, or thereafter answers to a code name, card name, title, or persona — call me X, my designation shall be X, you shall be X — the adoption utterance is itself confirmed durable identity, and it is exact support for a same_identity_as relationship with confirmed epistemicStatus between that person and the adopted designation's registry topic, even when the addressing formula and the spoken name sit in adjacent dialogue blocks. A description, reputation, or epithet — the mysterious man, a veteran, the one they call the Grey Fox — is not an adoption; it never supports confirmed same_identity_as, and a card or title merely read out, listed, or displayed is not adopted by anyone.";

/** Terminal endpoint judgment, not a second designation assignment. The old
 * contract above remains only for byte-identical rollback. A borrowed name
 * cannot establish identity with the object that supplied it. Replay covers
 * both historical cards and the current identity-context configuration. */
export const componentReviewIdentityEndpointSentence =
  " An in-scene naming or adoption establishes a designation of its bearer. This supports confirmed same_identity_as only when BOTH registry endpoints denote that same bearer: adopting a name borrowed from a card, organization, role, or other object does not make the person that other object. Check the actual registry topics, not merely the words in readerText. If the adopted name's registry topic instead denotes the object that supplied the name, reject that wrong-endpoint identity edge even though the adoption itself is real. When endpoint scope is unclear, inspect its prior facts; prior state identifies the endpoint but is not evidence for a new current-chapter claim. An addressing formula and spoken name in adjacent dialogue blocks can establish adoption. A name merely listed or displayed, or a reputation, description, or comparison, does not establish confirmed identity. Before accepting confirmed same_identity_as between existing registry endpoints, use get_prior_component_facts for BOTH primary and secondary endpoints to establish what each stored object denotes. Frozen names describe each object; they do not prove identity between different object handles. If either endpoint cannot be identified, defer instead of assuming its name denotes the newly adopted persona.";

/**
 * COMPONENT_REVIEW_PERSONA_CONTRACT flag read (registered in config.ts).
 * Read defensively so this module compiles and behaves identically whether
 * or not the registration has landed. Default ON; "0" removes only the
 * persona sentence from the system prompt.
 */
export function componentReviewPersonaContractEnabled(
  config: IngestionConfig,
): boolean {
  return (
    (config as Record<string, unknown>)
      .COMPONENT_REVIEW_PERSONA_CONTRACT !== "0"
  );
}

/**
 * Prompt selection for the terminal reviewer. Each flag's "0" arm reproduces
 * the prompt without its sentence byte-for-byte — the model-facing REQUEST is
 * identical — but review cache keys still rotate on any arm: the cache key
 * includes this module's compilerFingerprint (moduleSourceFingerprint of this
 * file), and any edit to this file rotates it. "0" restores request bytes,
 * not cache keys, and regeneration at temp 0 is measurably nondeterministic
 * on marginal packets, so a "0" A/B arm is request-identical rather than
 * corpus-identical. The identity-context and multi-candidate wire contracts
 * below have independent rollback arms; singleton wire requests stay unchanged.
 */
export function componentReviewSystemPromptFor(
  config: IngestionConfig,
  candidateCount = 1,
): string {
  return componentReviewSystemPromptTemplate(
    claimGroundingSubjectCheckEnabled(config)
      ? componentReviewSubjectBindingSentence
      : "",
    componentReviewPersonaContractEnabled(config)
      ? config.COMPONENT_REVIEW_IDENTITY_ENDPOINTS !== "0"
        ? componentReviewIdentityEndpointSentence
        : componentReviewPersonaContractSentence
      : "",
    config.COMPONENT_REVIEW_KEYED_DECISIONS !== "0" && candidateCount > 1
      ? 'Return one [disposition, rationale] pair for every candidate index, keyed by that index inside the decisions object:\n{"decisions":{"0":["accept","Exact source supports it."],"1":["reject","Wrong endpoint."]}}\nUse the actual candidate indexes and judge each disposition independently.'
      : 'Return one object for every candidate index inside one decisions array:\n{"decisions":[{"candidateIndex":0,"disposition":"accept","rationale":"Exact source supports it."}]}',
    config.COMPONENT_REVIEW_IDENTITY_CONTEXT !== "0"
      ? '\n\nEndpoint objectHandle and names describe the frozen identity assignment. All names on one card designate that same object, not additional participants. Judge claim ownership and BOTH relationship endpoints against these cards and the source; readerText alone does not establish that the supplied endpoints are correct.'
      : "",
  );
}

const singleCallToolAnchor = `The complete compact candidate manifest is supplied in the request. You must
call get_component_source for every candidate index before returning a
decision.`;
const singleCallPriorToolAnchor = `
Use prior fact or neighbor tools only when prior state is needed to distinguish
   continuity, ownership, or endpoints.`;

/**
 * COMPONENT_REVIEW_SINGLE_CALL prompt: the agent prompt with its two tool
 * instructions replaced, because the request already carries the source the
 * tool returned and no tools are offered. The persona/identity-endpoint
 * sentence is omitted: it governs only same_identity_as edges, which this arm
 * routes to the agent path.
 */
export function componentReviewSingleCallSystemPrompt(
  config: IngestionConfig,
  candidateCount = 1,
  layout: "request" | "chapter" = "request",
): string {
  const agentPrompt = componentReviewSystemPromptFor(
    { ...config, COMPONENT_REVIEW_PERSONA_CONTRACT: "0" } as IngestionConfig,
    // The chapter layout keeps one system prompt for the whole chapter, so
    // every request uses the keyed decision contract and its example.
    layout === "chapter" ? 2 : candidateCount,
  );
  if (!agentPrompt.includes(singleCallToolAnchor) || !agentPrompt.includes(singleCallPriorToolAnchor)) {
    throw new Error("COMPONENT_REVIEW_SINGLE_CALL_PROMPT_ANCHOR_MISSING");
  }
  return agentPrompt
    .replace(
      singleCallToolAnchor,
      layout === "chapter"
        ? `The complete chapter source is supplied once, block by block, before the
request. The request gives the compact candidate manifest and each candidate's
target blockId and exact evidenceQuote. Read each candidate's target block and
its adjacent blocks before deciding it.`
        : `The complete compact candidate manifest and the exact evidence with adjacent
source context for every candidate index are supplied in the request. Read each
candidate's source before deciding it.`,
    )
    .replace(singleCallPriorToolAnchor, "");
}

/** COMPONENT_REVIEW_SINGLE_CALL=chapter: the chapter source shared by every
 * review request of the chapter, so the runtime can reuse its prefix. */
export function componentReviewChapterSourceMessage(
  chapter: number,
  blocks: readonly SourceBlock[],
) {
  return JSON.stringify({
    chapter,
    chapterSource: blocks.map((block) => ({ blockId: block.id, kind: block.kind, text: block.text })),
  });
}

/** Output ceiling for one constrained decision set: a keyed
 * [disposition, rationale] pair is ~40-60 tokens; sized for a first-attempt
 * success with room for long rationales. */
export function componentReviewSingleCallNumPredict(candidateCount: number) {
  return Math.max(1_024, 160 * candidateCount);
}

/** Mechanical routing only: the arm flag and the model-emitted predicate
 * label. */
export function componentReviewUsesSingleCall(
  config: IngestionConfig,
  component: Pick<ReviewComponent, "candidates">,
): boolean {
  return (config.COMPONENT_REVIEW_SINGLE_CALL === "1" ||
    config.COMPONENT_REVIEW_SINGLE_CALL === "chapter") &&
    !component.candidates.some((candidate) =>
      candidate.candidateKind === "relationship" &&
      candidate.value.predicate === "same_identity_as");
}

function jsonSchemaParameters(schema: z.ZodType) {
  const { $schema: _schema, ...parameters } = z.toJSONSchema(schema);
  return parameters;
}

function candidateKindOrder(kind: ReviewCandidateKind) {
  return [
    "entity",
    "designation",
    "observation",
    "structured_detail",
    "relationship",
  ].indexOf(kind);
}

function reviewCandidates(output: ExtractionOutput) {
  const candidates: ReviewCandidate[] = [
    ...output.entities.map((candidate) => ({
      candidateId: candidate.candidateId,
      candidateKind: "entity" as const,
      blockId: candidate.blockId,
      evidenceQuote: candidate.evidenceQuote,
      primaryRef: candidate.ref,
      secondaryRef: null,
      value: candidate as unknown as Record<string, unknown>,
    })),
    ...output.aliases.map((candidate) => ({
      candidateId: candidate.candidateId,
      candidateKind: "designation" as const,
      blockId: candidate.blockId,
      evidenceQuote: candidate.evidenceQuote,
      primaryRef: candidate.entityRef,
      secondaryRef: null,
      value: candidate as unknown as Record<string, unknown>,
    })),
    ...output.observations.map((candidate) => ({
      candidateId: candidate.candidateId,
      candidateKind: "observation" as const,
      blockId: candidate.blockId,
      evidenceQuote: candidate.evidenceQuote,
      primaryRef: candidate.entityRef,
      secondaryRef: null,
      value: candidate as unknown as Record<string, unknown>,
    })),
    ...output.details.map((candidate) => ({
      candidateId: candidate.candidateId,
      candidateKind: "structured_detail" as const,
      blockId: candidate.blockId,
      evidenceQuote: candidate.evidenceQuote,
      primaryRef: candidate.subjectRef,
      secondaryRef: candidate.relatedRef,
      value: candidate as unknown as Record<string, unknown>,
    })),
    ...output.relationships.map((candidate) => ({
      candidateId: candidate.candidateId,
      candidateKind: "relationship" as const,
      blockId: candidate.blockId,
      evidenceQuote: candidate.evidenceQuote,
      primaryRef: candidate.subjectRef,
      secondaryRef: candidate.objectRef,
      value: candidate as unknown as Record<string, unknown>,
    })),
  ];
  return candidates;
}

export function buildReviewComponents(
  output: ExtractionOutput,
  blocks: readonly SourceBlock[],
  standaloneObservationCandidateIds?: ReadonlySet<string>,
  options: { groupEdgesByPair?: boolean } = {},
) {
  const blockOrder = new Map(
    blocks.map((block) => [block.id, block.order]),
  );
  const blockText = new Map(
    blocks.map((block) => [block.id, block.text]),
  );
  const entityCandidates = new Map<string, ReviewCandidate[]>();
  const standaloneCandidates: ReviewCandidate[][] = [];
  // COMPONENT_REVIEW_EDGE_GROUPS: relationships with the same ordered
  // (subject, object) pair share one edge component, so its endpoint cards and
  // prior tools stay the component's own. same_identity_as stays alone: its
  // contract inspects prior facts for both endpoints of that one edge.
  const edgeGroups = new Map<string, ReviewCandidate[]>();
  for (const candidate of reviewCandidates(output)) {
    if (
      options.groupEdgesByPair &&
      candidate.candidateKind === "relationship" &&
      candidate.value.predicate !== "same_identity_as"
    ) {
      const key = JSON.stringify([candidate.primaryRef, candidate.secondaryRef]);
      const group = edgeGroups.get(key);
      if (group) group.push(candidate);
      else {
        const created = [candidate];
        edgeGroups.set(key, created);
        standaloneCandidates.push(created);
      }
      continue;
    }
    if (
      candidate.candidateKind === "relationship" ||
      (candidate.candidateKind === "observation" &&
        standaloneObservationCandidateIds?.has(candidate.candidateId))
    ) {
      standaloneCandidates.push([candidate]);
      continue;
    }
    const values = entityCandidates.get(candidate.primaryRef) ?? [];
    values.push(candidate);
    entityCandidates.set(candidate.primaryRef, values);
  }
  const compareCandidates = (
    left: ReviewCandidate,
    right: ReviewCandidate,
  ) =>
    (blockOrder.get(left.blockId) ?? Number.MAX_SAFE_INTEGER) -
      (blockOrder.get(right.blockId) ?? Number.MAX_SAFE_INTEGER) ||
    (blockText.get(left.blockId)?.indexOf(left.evidenceQuote) ?? -1) -
      (blockText.get(right.blockId)?.indexOf(right.evidenceQuote) ?? -1) ||
    candidateKindOrder(left.candidateKind) -
      candidateKindOrder(right.candidateKind) ||
    left.candidateId.localeCompare(right.candidateId);
  const pending = [
    ...[...entityCandidates].map(([primaryRef, candidates]) => ({
      componentKind: "entity" as const,
      primaryRef,
      secondaryRef: null,
      candidates: candidates.sort(compareCandidates),
    })),
    ...standaloneCandidates.map((candidates) => ({
      componentKind: candidates[0]!.candidateKind === "relationship"
        ? "edge" as const
        : "entity" as const,
      primaryRef: candidates[0]!.primaryRef,
      secondaryRef: candidates[0]!.secondaryRef,
      candidates: candidates.length > 1 ? candidates.sort(compareCandidates) : candidates,
    })),
  ].sort((left, right) =>
    compareCandidates(left.candidates[0]!, right.candidates[0]!),
  );
  return pending.map(
    (component): ReviewComponent => ({
      ...component,
      handle: reviewComponentHandle(component.candidates),
    }),
  );
}

function reviewComponentHandle(candidates: readonly ReviewCandidate[]) {
  return `component:${sha256(
    JSON.stringify(candidates.map((candidate) => candidate.candidateId)),
  ).slice(0, 16)}`;
}

export const defaultComponentReviewMaxCandidates = 32;

/** Largest candidate count one review request may carry; null = unbounded. */
export function componentReviewMaxCandidates(config: IngestionConfig) {
  const value =
    config.COMPONENT_REVIEW_MAX_CANDIDATES ??
    defaultComponentReviewMaxCandidates;
  return value === 0 ? null : value;
}

export function componentReviewThink(
  config: IngestionConfig,
): false | "low" | "medium" | "high" {
  const value = config.COMPONENT_REVIEW_THINK;
  return value === undefined || value === "0" ? false : value;
}

/**
 * Output ceiling for the reviewer's tool-enabled working turns at the measured
 * think level. Measured (inkling, think:low, 2,433 working turns in 14
 * sessions): legitimate turns peak at 3,049 tokens (p99 1,955); every one of
 * the 14 turns that reached 12,288 was an exact periodic loop in the thinking
 * channel that began within the first 13% of its output, followed by the
 * agent's forced final turn. That final request excludes the stopped turn, so
 * a 6,144 ceiling only ends a loop sooner. Other think levels were not
 * measured and keep 12,288; COMPONENT_REVIEW_TURN_BUDGET=0 restores it.
 */
export function componentReviewTurnBudget(
  config: IngestionConfig,
): number | undefined {
  return config.COMPONENT_REVIEW_TURN_BUDGET !== "0" &&
    componentReviewThink(config) === "low"
    ? 6_144
    : undefined;
}

/**
 * Bound one review request. A component longer than `maxCandidates` is
 * reviewed as consecutive, source-ordered parts of balanced size, each with
 * its own handle. Every decision is per candidate (its own source, the frozen
 * endpoint cards, and the prior tools), so a part is a routing unit, not a
 * new judgment. Measured cause: an inkling Ch 2 protagonist component of 93
 * candidates reached ~157k prompt tokens and exhausted its output budget on
 * every attempt. Components at or under the bound are returned unchanged.
 */
export function boundReviewComponents(
  components: readonly ReviewComponent[],
  maxCandidates: number | null,
): ReviewComponent[] {
  if (maxCandidates === null) return [...components];
  return components.flatMap((component) => {
    const total = component.candidates.length;
    if (total <= maxCandidates) return [component];
    const parts = Math.ceil(total / maxCandidates);
    const size = Math.ceil(total / parts);
    return Array.from({ length: parts }, (_, part) => {
      const candidates = component.candidates.slice(
        part * size,
        (part + 1) * size,
      );
      return {
        ...component,
        candidates,
        handle: reviewComponentHandle(candidates),
      };
    });
  });
}

function endpointSummary(
  reference: string | null,
  registry: ReadonlyMap<string, ComponentReviewRegistryEntry>,
  identityContext = false,
  persistentContext = false,
) {
  if (!reference) return null;
  const entry = registry.get(reference);
  return entry
    ? {
        name: entry.preferredName,
        kind: entry.kind,
        introducedInBlock: entry.blockId ?? null,
        ...(identityContext ? {
          objectHandle: `object:${[...registry.keys()].indexOf(reference)}`,
          names: entry.names ?? [entry.preferredName],
          ...(entry.contextualMentions?.length ? { contextualMentions: entry.contextualMentions } : {}),
          ...(persistentContext && entry.reviewedIdentityContext
            ? { reviewedIdentityContext: entry.reviewedIdentityContext }
            : {}),
          ...(persistentContext && entry.currentChapterReviewedIdentity
            ? { currentChapterReviewedIdentity: entry.currentChapterReviewedIdentity }
            : {}),
          ...(persistentContext && entry.reviewedIdentityDistinctions?.length
            ? { reviewedIdentityDistinctions: entry.reviewedIdentityDistinctions.map((link) => {
                const otherIndex = [...registry.keys()].indexOf(link.otherRef);
                if (otherIndex < 0) throw new Error("COMPONENT_REVIEW_HISTORY_BINDING_MISSING");
                return {
                  otherObjectHandle: `object:${otherIndex}`,
                  chapter: link.chapter,
                  recordId: link.recordId,
                  status: link.status,
                };
              }) }
            : {}),
        } : {}),
      }
    : { status: "not_in_registry" as const };
}

function safeCandidateManifest(
  candidate: ReviewCandidate,
  candidateIndex: number,
  registry: ReadonlyMap<string, ComponentReviewRegistryEntry>,
  identityContext: boolean,
  persistentContext: boolean,
) {
  const primary = endpointSummary(candidate.primaryRef, registry, identityContext, persistentContext);
  const secondary = endpointSummary(candidate.secondaryRef, registry, identityContext, persistentContext);
  switch (candidate.candidateKind) {
    case "entity":
      return {
        candidateIndex,
        candidateKind: candidate.candidateKind,
        proposedName: candidate.value.preferredName,
        proposedKind: candidate.value.kind,
        proposedDesignationKind: candidate.value.nameKind,
        targetBlockId: candidate.blockId,
      };
    case "designation":
      return {
        candidateIndex,
        candidateKind: candidate.candidateKind,
        subject: primary,
        proposedDesignation: candidate.value.name,
        proposedDesignationKind: candidate.value.nameKind,
        targetBlockId: candidate.blockId,
      };
    case "observation":
      return {
        candidateIndex,
        candidateKind: candidate.candidateKind,
        subject: primary,
        readerText: candidate.value.readerText,
        epistemicStatus: candidate.value.epistemicStatus,
        targetBlockId: candidate.blockId,
      };
    case "relationship":
      return {
        candidateIndex,
        candidateKind: candidate.candidateKind,
        subject: primary,
        predicate: candidate.value.predicate,
        object: secondary,
        readerText: candidate.value.readerText,
        epistemicStatus: candidate.value.epistemicStatus,
        targetBlockId: candidate.blockId,
      };
    case "structured_detail":
      return {
        candidateIndex,
        candidateKind: candidate.candidateKind,
        subject: primary,
        related: secondary,
        detailKind: candidate.value.detailKind,
        position: candidate.value.position,
        amount: candidate.value.amount,
        unit: candidate.value.unit,
        readerText: candidate.value.readerText,
        epistemicStatus: candidate.value.epistemicStatus,
        targetBlockId: candidate.blockId,
      };
  }
}

function stripPersistentIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripPersistentIds);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(
        ([key]) =>
          ![
            "entityId",
            "entityRef",
            "subjectEntityId",
            "objectEntityId",
          ].includes(key),
      )
      .map(([key, child]) => [key, stripPersistentIds(child)]),
  );
}

// A terminal component-review failure the model could not be coaxed past
// (unrecoverable JSON / shape-invalid output on this non-grammar-constrained
// engine, or an agent stall/turn-budget). Only the explicit legacy
// SEMANTIC_REVIEW_FAIL_CLOSED=0 arm degrades these to accept-all.
const degradableComponentReviewReasonPattern =
  /_(?:JSON_INVALID|SCHEMA_INVALID|REPAIR_EXHAUSTED|RESPONSE_EMPTY|RESPONSE_INVALID|OUTPUT_BUDGET_EXHAUSTED|REQUIRED_WORK_STALLED|TURN_BUDGET_EXHAUSTED)(?::|$)/u;
function isDegradableComponentReviewFailure(code: string): boolean {
  return degradableComponentReviewReasonPattern.test(code);
}

async function reviewOneComponent(input: {
  config: IngestionConfig;
  historian: Historian;
  chapter: number;
  blocks: readonly SourceBlock[];
  component: ReviewComponent;
  registry: ReadonlyMap<string, ComponentReviewRegistryEntry>;
}) {
  const singleCall = componentReviewUsesSingleCall(input.config, input.component);
  const chapterLayout = singleCall && input.config.COMPONENT_REVIEW_SINGLE_CALL === "chapter";
  const keyedDecisions = input.config.COMPONENT_REVIEW_KEYED_DECISIONS !== "0" &&
    (input.component.candidates.length > 1 || chapterLayout);
  const identityContext = input.config.COMPONENT_REVIEW_IDENTITY_CONTEXT !== "0";
  const persistentContext = input.config.IDENTITY_REVIEW_PERSISTENT_CONTEXT !== "0";
  const componentReviewSystemPrompt = singleCall
    ? componentReviewSingleCallSystemPrompt(
      input.config,
      input.component.candidates.length,
      chapterLayout ? "chapter" : "request",
    )
    : componentReviewSystemPromptFor(
      input.config,
      input.component.candidates.length,
    );
  const cacheOutputSchema = componentReviewOutputSchema(
    input.component.candidates.length,
  );
  const wireOutputSchema: z.ZodType = keyedDecisions
    ? componentReviewKeyedOutputSchema(input.component.candidates.length)
    : componentReviewWireOutputSchema(input.component.candidates.length);
  const candidateCount = input.component.candidates.length;
  const sourceArgumentsSchema = z.object({
    // Tolerant of a weak model: dedup, drop out-of-range indexes, and clamp to
    // the component size, so an over-count request (e.g. all 28 candidates when
    // an earlier limit was 12) is repaired in-place instead of hard-failing the
    // chapter. The whole component fits in one call.
    candidateIndexes: z.preprocess(
      (value) =>
        Array.isArray(value)
          ? [
              ...new Set(
                value.filter(
                  (index): index is number =>
                    typeof index === "number" &&
                    Number.isInteger(index) &&
                    index >= 0 &&
                    index < candidateCount,
                ),
              ),
            ].slice(0, candidateCount)
          : value,
      z
        .array(z.number().int().min(0).max(Math.max(0, candidateCount - 1)))
        .min(1)
        .max(Math.max(1, candidateCount)),
    ),
  });
  const priorArgumentsSchema = z.object({
    endpoint: z.enum(["primary", "secondary"]).default("primary"),
    query: z.string().trim().min(1).max(200).optional(),
    direction: z
      .enum(["incoming", "outgoing", "both"])
      .default("both"),
    predicates: z
      .array(z.string().trim().min(1).max(100))
      .max(8)
      .default([]),
    limit: z.number().int().min(1).max(12).default(8),
  });
  const tools = [
    {
      type: "function" as const,
      function: {
        name: "get_component_source",
        description:
          "Read exact evidence and bounded adjacent source context for supplied candidate indexes.",
        parameters: jsonSchemaParameters(sourceArgumentsSchema),
      },
    },
    // TODO(prior-context-is-not-evidence): the 2026-08 contract audit found
    // these two prior-tool descriptions lack the "prior state is context,
    // never evidence for a new claim" sentence their historian siblings carry
    // — and THIS surface has claim authority (the reviewer accepts/rejects on
    // what these tools return, and the prompt participates in review cache
    // keys and accept decisions). Deliberately DEFERRED, not fixed here: a
    // description change on this surface is model-facing and must be
    // validated with component-review replay battery controls (accept/reject
    // fixtures nearest the prior-context shape) before it ships. Do not close
    // this TODO with an unbatteried wording edit.
    {
      type: "function" as const,
      function: {
        name: "get_prior_component_facts",
        description:
          "Read compact Chapter N-1 facts for one component endpoint when prior state is needed.",
        parameters: jsonSchemaParameters(priorArgumentsSchema),
      },
    },
    {
      type: "function" as const,
      function: {
        name: "get_prior_component_neighbors",
        description:
          "Read compact Chapter N-1 neighbors for one component endpoint when relationship context is needed.",
        parameters: jsonSchemaParameters(priorArgumentsSchema),
      },
    },
  ];
  const blockById = new Map(
    input.blocks.map((block, index) => [block.id, { block, index }]),
  );
  // One ordered projection owns both the tool result and its cache dependency.
  // Adjacent context can change a pronoun/identity judgment even when the
  // cited block is byte-identical.
  const sourceForCandidates = (sourceIndexes: readonly number[]) => {
    const contextIndexes = new Set<number>();
    for (const candidateIndex of sourceIndexes) {
      const candidate = input.component.candidates[candidateIndex]!;
      const located = blockById.get(candidate.blockId);
      if (!located) throw new Error("COMPONENT_REVIEW_SOURCE_BLOCK_MISSING");
      for (const index of [located.index - 1, located.index, located.index + 1]) {
        if (index >= 0 && index < input.blocks.length) contextIndexes.add(index);
      }
    }
    return {
      candidates: sourceIndexes.map((candidateIndex) => {
        const candidate = input.component.candidates[candidateIndex]!;
        return {
          candidateIndex, targetBlockId: candidate.blockId, evidenceQuote: candidate.evidenceQuote,
          // Keep the existing page owner beside its evidence, not just in the
          // earlier manifest. These are registry values, not inferred subjects.
          ...(identityContext || ["observation", "structured_detail"].includes(candidate.candidateKind)
            ? { subject: endpointSummary(candidate.primaryRef, input.registry, identityContext, persistentContext) }
            : {}),
          ...(identityContext && candidate.candidateKind === "relationship"
            ? { object: endpointSummary(candidate.secondaryRef, input.registry, true, persistentContext) }
            : {}),
          ...(identityContext && candidate.candidateKind === "structured_detail"
            ? { related: endpointSummary(candidate.secondaryRef, input.registry, true, persistentContext) }
            : {}),
        };
      }),
      sourceBlocks: [...contextIndexes].sort((left, right) => left - right).map((index) => {
        const block = input.blocks[index]!;
        return {
          blockId: block.id,
          role: sourceIndexes.some((candidateIndex) => input.component.candidates[candidateIndex]!.blockId === block.id)
            ? "target" : "adjacent_context",
          kind: block.kind,
          text: block.text,
        };
      }),
    };
  };
  const relevantBlocks = [
    ...new Set(
      input.component.candidates.map((candidate) => candidate.blockId),
    ),
  ].map((blockId) => blockById.get(blockId)?.block).filter(Boolean);
  const request = {
    chapter: input.chapter,
    componentHandle: input.component.handle,
    componentKind: input.component.componentKind,
    candidateCount: input.component.candidates.length,
    candidates: input.component.candidates.map((candidate, index) =>
      safeCandidateManifest(candidate, index, input.registry, identityContext, persistentContext),
    ),
    sourceBlockIds: relevantBlocks.map((block) => block!.id),
    // Single-call arm: exactly what get_component_source would have returned
    // for every candidate index, supplied up front.
    ...(chapterLayout
      ? { evidence: input.component.candidates.map((candidate, candidateIndex) => ({
        candidateIndex, targetBlockId: candidate.blockId, evidenceQuote: candidate.evidenceQuote,
      })) }
      : singleCall
      ? { source: sourceForCandidates(input.component.candidates.map((_, index) => index)) }
      : {}),
    instruction:
      (chapterLayout
        ? "Judge every candidate against its target block in the chapter source, then return one decision per candidate index, keyed by that index inside the decisions object."
        : singleCall
        ? keyedDecisions
          ? "Judge every candidate against its supplied source, then return one decision per candidate index, keyed by that index inside the decisions object."
          : "Judge every candidate against its supplied source, then return one exact named decision object per candidate index inside the decisions array."
        : keyedDecisions
        ? "Inspect every candidate's source with the scoped tool, then return one decision per candidate index, keyed by that index inside the decisions object."
        : "Inspect every candidate's source with the scoped tool, then return one exact named decision object per candidate index inside the decisions array.") +
      (input.component.candidates.some((candidate) =>
        candidate.candidateKind === "observation" || candidate.candidateKind === "structured_detail")
        ? " Check every assertion in readerText, including appositive names and titles. Membership, belief, service, or ownership is not identity with the organization, deity, or possession."
        : ""),
  };
  const cacheSchema = z.object({
    review: cacheOutputSchema,
    toolTrace: z.array(componentReviewTraceSchema),
  });
  const cached = await cachedJsonArtifact({
    directory: componentReviewCacheDirectory,
    key: {
      phase: "component_review",
      failClosed: input.config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0",
      agentToolBatchRepair: process.env.AGENT_TOOL_BATCH_REPAIR !== "0",
      historianQueryBeforeLimit: input.config.HISTORIAN_QUERY_BEFORE_LIMIT !== "0",
      ...(singleCall
        ? { singleCall: {
          think: false,
          numPredict: componentReviewSingleCallNumPredict(candidateCount),
          ...(chapterLayout ? { chapterSource: componentReviewChapterSourceMessage(input.chapter, input.blocks) } : {}),
        } }
        : componentReviewThink(input.config)
        ? {
          unconstrainedTurnThink: componentReviewThink(input.config),
          ...(componentReviewTurnBudget(input.config)
            ? { unconstrainedTurnNumPredict: componentReviewTurnBudget(input.config) }
            : {}),
        }
        : {}),
      compilerFingerprint: await moduleSourceFingerprint(import.meta.url),
      structuredOutputProtocolVersion,
      model: chatModelIdentity(input.config).cacheTag,
      contextWindow: structuredAgentContextWindow,
      systemPrompt: componentReviewSystemPrompt,
      wireSchema: z.toJSONSchema(wireOutputSchema),
      cacheSchema: z.toJSONSchema(cacheOutputSchema),
      request,
      component: input.component,
      registry: [
        ...new Set(
          input.component.candidates.flatMap((candidate) => [
            candidate.primaryRef,
            ...(candidate.secondaryRef ? [candidate.secondaryRef] : []),
          ]),
        ),
      ].map((reference) => endpointSummary(reference, input.registry, identityContext, persistentContext)),
      source: relevantBlocks,
      ...(input.config.COMPONENT_REVIEW_CONTEXT_CACHE !== "0"
        ? { sourceContext: sourceForCandidates(input.component.candidates.map((_, index) => index)) }
        : {}),
    },
    schema: cacheSchema,
    generate: async () => {
      if (singleCall) {
        // One constrained answer; structuredChat owns transport retries and
        // schema repair. The trace records the supplied source in the shape
        // of the tool result it replaces, so source-coverage and shadow
        // consumers read it unchanged.
        const allIndexes = input.component.candidates.map((_, index) => index);
        const wireReview = await structuredChat(
          input.config,
          wireOutputSchema,
          [
            // Chapter layout: the chapter source closes the system message, so
            // the prompt and chapter form one prefix shared by every review of
            // the chapter; structuredChat appends the per-request response
            // schema after it.
            { role: "system", content: chapterLayout
              ? `${componentReviewSystemPrompt}\n\n${componentReviewChapterSourceMessage(input.chapter, input.blocks)}`
              : componentReviewSystemPrompt },
            { role: "user", content: JSON.stringify(request) },
          ],
          {
            operation: "component_review",
            think: false,
            numPredict: componentReviewSingleCallNumPredict(candidateCount),
            numContext: structuredAgentContextWindow,
            timeoutMaxRetries: input.config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0" ? 3 : undefined,
          },
        );
        return {
          review: normalizeComponentReviewOutput(candidateCount, wireReview, keyedDecisions),
          toolTrace: [{
            toolName: "get_component_source",
            arguments: { candidateIndexes: allIndexes, suppliedInRequest: true },
            result: sourceForCandidates(allIndexes),
          }],
        };
      }
      try {
        return await retryTransientModelOperation(
        async (retryIndex) => {
          const sourceInspected = new Set<number>();
          const expectedIndexes = input.component.candidates.map(
            (_, index) => index,
          );
          const toolTrace: Array<z.infer<typeof componentReviewTraceSchema>> =
            [];
          const agentTrace: unknown[] = [];
          // Bound the optional prior-context research. The per-signature repeat
          // guard is evadable by varying the query, so a model can call
          // get_prior_component_facts indefinitely instead of doing the
          // required source inspection and returning decisions (observed: 305
          // fact calls, 7 source inspections, then turn-budget exhaustion). Cap
          // the total across both prior-lookup tools; once exhausted the tool
          // returns an instruction to do the required work rather than more
          // facts. This bounds the loop without fabricating any decision.
          let priorLookupCalls = 0;
          const priorLookupBudget = Math.max(
            input.component.candidates.length * 2,
            12,
          );
          const finalReadiness = ():
            | { ready: true }
            | {
                ready: false;
                feedback: string;
                progressKey: string;
              } => {
            const missingIndexes = expectedIndexes.filter(
              (index) => !sourceInspected.has(index),
            );
            if (missingIndexes.length === 0) {
              return { ready: true };
            }
            return {
              ready: false,
              progressKey: `source:${sourceInspected.size}:${missingIndexes.join(",")}`,
              feedback:
                `Required component source inspection is incomplete (${sourceInspected.size}/${expectedIndexes.length}). ` +
                `Call get_component_source with candidateIndexes [${missingIndexes
                  .slice(0, 12)
                  .join(", ")}]. Do not return decisions until every candidate index has been inspected.`,
            };
          };
          try {
            const wireReview = await structuredAgentChat(
              input.config,
              wireOutputSchema,
              [
                {
                  role: "system",
                  content: componentReviewSystemPrompt,
                },
                { role: "user", content: JSON.stringify(request) },
              ],
              tools,
              async (name, rawArguments) => {
                let result: unknown;
                if (name === "get_component_source") {
                  const parsed =
                    sourceArgumentsSchema.parse(rawArguments);
                  const sourceIndexes = [
                    ...new Set(parsed.candidateIndexes),
                  ];
                  sourceIndexes.forEach((index) =>
                    sourceInspected.add(index),
                  );
                  result = sourceForCandidates(sourceIndexes);
                } else {
                  const parsed =
                    priorArgumentsSchema.parse(rawArguments);
                  priorLookupCalls += 1;
                  const reference =
                    parsed.endpoint === "primary"
                      ? input.component.primaryRef
                      : input.component.secondaryRef;
                  const entityId = reference
                    ? input.historian.resolveReference(reference)
                    : undefined;
                  if (priorLookupCalls > priorLookupBudget) {
                    result = {
                      status: "lookup_budget_exhausted",
                      instruction:
                        "Enough prior context has been gathered. Inspect the required source with get_component_source for any candidate index not yet inspected, then return your accept/reject/defer decisions. Do not request more prior facts or neighbors.",
                    };
                  } else if (!entityId) {
                    result = { status: "no_prior_entity" };
                  } else if (
                    name === "get_prior_component_facts"
                  ) {
                    const facts = stripPersistentIds(
                      await input.historian.call(
                        "get_prior_entity_facts",
                        {
                          entityRef: entityId,
                          query: parsed.query,
                          limit: parsed.limit,
                        },
                        "model",
                      ),
                    );
                    const links = reference
                      ? input.registry.get(reference)?.reviewedIdentityDistinctions ?? []
                      : [];
                    const linkedIds = links.flatMap((link) => {
                      const linkedId = input.historian.resolveReference(link.otherRef);
                      return linkedId ? [linkedId] : [];
                    });
                    const reviewed = input.config.IDENTITY_REVIEW_PERSISTENT_CONTEXT !== "0"
                      ? await input.historian.loadReviewedIdentityContextForEntities(
                          [entityId, ...linkedIds].slice(0, 8),
                        )
                      : undefined;
                    const occurrence = (row: ReviewedIdentityOccurrenceRow | null) =>
                      row ? {
                        chapter: row.visibleFromChapter,
                        occurrenceText: row.occurrenceText,
                        reviewedMeaning: row.reviewedMeaning,
                        exactSource: row.exactText,
                        sourceBlockText: row.sourceBlockText,
                        exactTextHash: row.exactTextHash,
                      } : null;
                    const entry = reviewed?.byEntityId.get(entityId);
                    result = reviewed
                      ? {
                          facts,
                          reviewedIdentityHistory: {
                            availability: entry?.availability ?? "legacy_unavailable",
                            occurrenceCount: entry?.occurrenceCount ?? 0,
                            origin: occurrence(entry?.origin ?? null),
                            latest: entry?.latest?.id === entry?.origin?.id
                              ? null : occurrence(entry?.latest ?? null),
                            distinctions: reviewed.distinctions
                              .filter((record) => record.leftCandidateId === entityId ||
                                record.rightCandidateId === entityId)
                              .map((record) => {
                                const otherId = record.leftCandidateId === entityId
                                  ? record.rightCandidateId : record.leftCandidateId;
                                const otherRef = links.find((link) =>
                                  input.historian.resolveReference(link.otherRef) === otherId,
                                )?.otherRef;
                                if (!otherRef) throw new Error("COMPONENT_REVIEW_HISTORY_BINDING_MISSING");
                                const subjectHandle = `object:${[...input.registry.keys()].indexOf(reference!)}`;
                                const otherHandle = `object:${[...input.registry.keys()].indexOf(otherRef)}`;
                                const recordedSubjectId = record.subjectEntityId === record.leftEntityId
                                  ? record.leftCandidateId : record.rightCandidateId;
                                const recordedCandidateId = recordedSubjectId === record.leftCandidateId
                                  ? record.rightCandidateId : record.leftCandidateId;
                                return {
                                  chapter: record.visibleFromChapter,
                                  status: "historical_review_not_binding",
                                  inspectedObjectHandle: subjectHandle,
                                  otherObjectHandle: otherHandle,
                                  recordedSubject: {
                                    objectHandle: recordedSubjectId === entityId
                                      ? subjectHandle : otherHandle,
                                    reviewedMeaning: record.currentMeaning,
                                  },
                                  recordedCandidate: {
                                    objectHandle: recordedCandidateId === entityId
                                      ? subjectHandle : otherHandle,
                                    reviewedMeaning: record.candidateMeaning,
                                  },
                                  rationale: record.rationale,
                                  exactSource: record.originExactText,
                                  exactTextHash: record.originExactTextHash,
                                };
                              }),
                            historyScope: "origin_and_latest_plus_latest_bounded_namesake_pairs",
                            olderHistoryPageAvailable: false,
                          },
                        }
                      : facts;
                  } else if (
                    name === "get_prior_component_neighbors"
                  ) {
                    result = stripPersistentIds(
                      await input.historian.call(
                        "get_prior_neighbors",
                        {
                          entityRef: entityId,
                          direction: parsed.direction,
                          predicates: parsed.predicates,
                          limit: parsed.limit,
                        },
                        "model",
                      ),
                    );
                  } else {
                    throw new Error(
                      "COMPONENT_REVIEW_TOOL_UNKNOWN",
                    );
                  }
                }
                toolTrace.push({
                  toolName: name,
                  arguments: rawArguments,
                  result,
                });
                return result;
              },
              {
                operation: "component_review",
                maxCallsPerToolSignature: 2,
                numContext: structuredAgentContextWindow,
                seed: 42 + retryIndex,
                onTrace: (event) => agentTrace.push(event),
                finalReadiness,
                unconstrainedTurnThink: componentReviewThink(input.config),
                unconstrainedTurnNumPredict: componentReviewTurnBudget(input.config),
              },
            );
            if (
              expectedIndexes.some(
                (index) => !sourceInspected.has(index),
              )
            ) {
              throw new Error(
                "OLLAMA_STRUCTURED_SCHEMA_INVALID:COMPONENT_TOOL_COVERAGE_INCOMPLETE",
              );
            }
            const review = normalizeComponentReviewOutput(
              input.component.candidates.length,
              wireReview,
              keyedDecisions,
            );
            return { review, toolTrace };
          } catch (error) {
            process.stdout.write(
              `${JSON.stringify({
                stage: "component_review_attempt_failed",
                chapter: input.chapter,
                componentHandle: input.component.handle,
                retryIndex,
                failureCode:
                  error instanceof Error ? error.message : "UNKNOWN",
                agentTrace,
              })}\n`,
            );
            throw error;
          }
        },
        {
          operation: "component_review",
          timeoutMaxRetries: input.config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0" ? 3 : undefined,
        },
        );
      } catch (error) {
        if (input.config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0") throw error;
        const failureCode =
          error instanceof Error ? error.message : "UNKNOWN";
        // The component reviewer is a precision gate that only REMOVES
        // over-extractions; its candidates already passed the deterministic
        // support/evidence filters upstream. When the model cannot return a
        // valid decision set after retries (unrecoverable JSON on this
        // non-grammar-constrained engine, or an agent stall), accept every
        // candidate in the component rather than hard-failing the whole chapter.
        // This never drops a real entity — it only forgoes the optional
        // precision trim — and enforceAcceptedEntityDependencies still runs
        // downstream to keep referential integrity. Mirrors the identity-review
        // degrade. A transport fault / bug is not degradable and still
        // propagates.
        if (!isDegradableComponentReviewFailure(failureCode)) {
          throw error;
        }
        process.stdout.write(
          `${JSON.stringify({
            stage: "component_review_degraded",
            chapter: input.chapter,
            componentHandle: input.component.handle,
            candidateCount: input.component.candidates.length,
            failureCode,
            fallback: "accept_all",
          })}\n`,
        );
        const review = {
          decisions: input.component.candidates.map(
            (_, index): ComponentReviewDecision => [
              index,
              "accept",
              "component-review degraded to accept-all after the reviewer failed to return a valid decision set.",
            ],
          ),
        };
        return { review, toolTrace: [] };
      }
    },
  });
  return {
    ...cached.value,
    cacheHit: cached.cacheHit,
  };
}

function acceptedDecision(decision: ComponentReviewDecision) {
  return decision[1] === "accept";
}

/**
 * Relationships are reviewed independently from their endpoint objects. If a
 * reviewer rejects or defers a new entity, no separately accepted candidate
 * may retain that private ref. Centralize this referential cascade here so
 * publication cannot fail later with a missing entity mapping.
 */
export function enforceAcceptedEntityDependencies(
  output: ExtractionOutput,
  acceptedCandidateIds: ReadonlySet<string>,
) {
  const accepted = new Set(acceptedCandidateIds);
  const acceptedNewRefs = new Set(
    output.entities
      .filter((entity) => accepted.has(entity.candidateId))
      .map((entity) => entity.ref),
  );
  const referenceSurvives = (reference: string) =>
    !reference.startsWith("new:") ||
    acceptedNewRefs.has(reference);
  for (const alias of output.aliases) {
    if (!referenceSurvives(alias.entityRef)) {
      accepted.delete(alias.candidateId);
    }
  }
  for (const observation of output.observations) {
    if (!referenceSurvives(observation.entityRef)) {
      accepted.delete(observation.candidateId);
    }
  }
  for (const relationship of output.relationships) {
    if (
      !referenceSurvives(relationship.subjectRef) ||
      !referenceSurvives(relationship.objectRef)
    ) {
      accepted.delete(relationship.candidateId);
    }
  }
  for (const detail of output.details) {
    if (
      !referenceSurvives(detail.subjectRef) ||
      (detail.relatedRef !== null &&
        !referenceSurvives(detail.relatedRef))
    ) {
      accepted.delete(detail.candidateId);
    }
  }
  return accepted;
}

function componentRegistry(input: {
  output: ExtractionOutput;
  registry: readonly ComponentReviewRegistryEntry[];
}) {
  return new Map(
    [
      ...input.output.entities.map((entity) => ({
        ref: entity.ref,
        preferredName: entity.preferredName,
        kind: entity.kind,
        blockId: entity.blockId,
      })),
      // This registry already applies the chapter-wide designation hierarchy.
      // Let it replace an entity's initial source heading so terminal review
      // sees the same object name that claim extraction used.
      ...input.registry,
    ].map((entry) => [entry.ref, entry] as const),
  );
}

/**
 * Jev shadow packets: each reviewed part with its own review's source and
 * prior-tool trace, paired by component handle. Reviews run over the bound
 * parts (boundReviewComponents), so pairing the unbounded components with
 * reviews by position gave a split component's claims another part's trace
 * and indexes. Observational only: it cannot change any acceptance.
 */
export function componentReviewShadowClaims(input: {
  parts: readonly ReviewComponent[];
  reviews: ReadonlyArray<{
    componentHandle: string;
    toolTrace: ReadonlyArray<{ toolName: string; arguments: unknown; result: unknown }>;
  }>;
  registry: ReadonlyMap<string, ComponentReviewRegistryEntry>;
  identityContext: boolean;
  persistentContext: boolean;
}): JevShadowClaim[] {
  const reviewByHandle = new Map(input.reviews.map((review) => [review.componentHandle, review]));
  const claims: JevShadowClaim[] = [];
  for (const component of input.parts) {
    const review = reviewByHandle.get(component.handle);
    if (!review) throw new Error("COMPONENT_REVIEW_SHADOW_REVIEW_MISSING");
    const sourceBlocks = review.toolTrace
      .filter((t) => t.toolName === "get_component_source")
      .flatMap((t) =>
        (t.result as { sourceBlocks: JevShadowClaim["sourceBlocks"] }).sourceBlocks,
      )
      .map(({ blockId, kind, text }) => ({ blockId, kind, text }));
    const priorContext = review.toolTrace.filter((t) =>
      t.toolName.startsWith("get_prior_component_"),
    );
    for (const [candidateIndex, candidate] of component.candidates.entries()) {
      if (
        candidate.candidateKind === "entity" ||
        candidate.candidateKind === "designation" ||
        (candidate.candidateKind === "relationship" &&
          candidate.value.predicate === "same_identity_as")
      ) continue;
      claims.push({
        candidateId: candidate.candidateId,
        componentHandle: component.handle,
        manifest: safeCandidateManifest(candidate, candidateIndex, input.registry,
          input.identityContext, input.persistentContext),
        evidenceQuote: candidate.evidenceQuote,
        sourceBlocks,
        priorContext,
      });
    }
  }
  return claims;
}

async function reviewComponents(input: {
  config: IngestionConfig;
  historian: Historian;
  chapter: number;
  blocks: readonly SourceBlock[];
  components: readonly ReviewComponent[];
  registry: ReadonlyMap<string, ComponentReviewRegistryEntry>;
}) {
  const acceptedCandidateIds = new Set<string>();
  const reviews: Array<{
    componentHandle: string;
    componentKind: ReviewComponent["componentKind"];
    candidateIds: string[];
    decisions: ComponentReviewDecision[];
    toolTrace: Array<z.infer<typeof componentReviewTraceSchema>>;
    cacheHit: boolean;
  }> = [];
  let allCacheHits = true;
  for (const component of boundReviewComponents(
    input.components,
    componentReviewMaxCandidates(input.config),
  )) {
    const reviewed = await reviewOneComponent({
      ...input,
      component,
    });
    allCacheHits &&= reviewed.cacheHit;
    const decisionsByIndex = new Map(
      reviewed.review.decisions.map((decision) => [
        decision[0],
        decision,
      ]),
    );
    for (const [candidateIndex, candidate] of
      component.candidates.entries()) {
      const decision = decisionsByIndex.get(candidateIndex);
      if (!decision || !acceptedDecision(decision)) {
        continue;
      }
      acceptedCandidateIds.add(candidate.candidateId);
    }
    reviews.push({
      componentHandle: component.handle,
      componentKind: component.componentKind,
      candidateIds: component.candidates.map(
        (candidate) => candidate.candidateId,
      ),
      decisions: reviewed.review.decisions.map(
        ([candidateIndex, disposition, rationale]) => [
          candidateIndex,
          disposition,
          rationale.trim() || "Model supplied no rationale.",
        ],
      ),
      toolTrace: reviewed.toolTrace,
      cacheHit: reviewed.cacheHit,
    });
  }
  return { reviews, acceptedCandidateIds, cacheHit: allCacheHits };
}

export async function reviewExtractionComponents(input: {
  config: IngestionConfig;
  historian: Historian;
  chapter: number;
  blocks: readonly SourceBlock[];
  output: ExtractionOutput;
  registry: readonly ComponentReviewRegistryEntry[];
  reviewedIdentity?: Pick<ExtractionOutput, "entities" | "aliases">;
  standaloneObservationCandidateIds?: ReadonlySet<string>;
}) {
  const identityCandidateIds = identityOwnsMentions(input.config)
    ? identityOwnedCandidateIds(input.output, input.reviewedIdentity, input.blocks)
    : new Set<string>();
  const componentInput = identityOwnsMentions(input.config)
    ? { ...input.output, entities: [], aliases: [] }
    : input.output;
  const components = buildReviewComponents(
    componentInput,
    input.blocks,
    input.config.SELF_RELATIONSHIP_AS_OBSERVATION !== "0"
      ? input.standaloneObservationCandidateIds
      : undefined,
    { groupEdgesByPair: input.config.COMPONENT_REVIEW_EDGE_GROUPS === "1" },
  );
  const registry = componentRegistry(input);
  const { reviews, acceptedCandidateIds, cacheHit: allCacheHits } =
    await reviewComponents({ ...input, components, registry });
  for (const id of identityCandidateIds) acceptedCandidateIds.add(id);
  const finalAcceptedCandidateIds =
    enforceAcceptedEntityDependencies(
      input.output,
      acceptedCandidateIds,
    );
  const output = extractionOutputSchema.parse({
    entities: input.output.entities
      .filter((candidate) =>
        finalAcceptedCandidateIds.has(candidate.candidateId),
      ),
    aliases: input.output.aliases
      .filter((candidate) =>
        finalAcceptedCandidateIds.has(candidate.candidateId),
      ),
    observations: input.output.observations.filter((candidate) =>
      finalAcceptedCandidateIds.has(candidate.candidateId),
    ),
    relationships: input.output.relationships.filter((candidate) =>
      finalAcceptedCandidateIds.has(candidate.candidateId),
    ),
    details: input.output.details.filter((candidate) =>
      finalAcceptedCandidateIds.has(candidate.candidateId),
    ),
  });
  // The shadow sees accepted AND rejected claim proposals, without either
  // verdict in its model state. It cannot change finalAcceptedCandidateIds.
  let jevShadow: Awaited<ReturnType<typeof runJevClaimShadow>>;
  try {
    const shadowClaims = input.config.JEV_CLAIM_SHADOW === "1"
      ? componentReviewShadowClaims({
        parts: boundReviewComponents(components, componentReviewMaxCandidates(input.config)),
        reviews,
        registry,
        identityContext: input.config.COMPONENT_REVIEW_IDENTITY_CONTEXT !== "0",
        persistentContext: input.config.IDENTITY_REVIEW_PERSISTENT_CONTEXT !== "0",
      })
      : [];
    jevShadow = await runJevClaimShadow({
      config: input.config,
      chapter: input.chapter,
      claims: shadowClaims,
    });
  } catch {
    // Packet assembly is observational too: malformed legacy trace data must
    // not undo a completed authoritative review or fabricate Jev decisions.
    jevShadow = { status: "observer_failed", chapter: input.chapter,
      directory: undefined, candidates: 0, attemptedBytes: 0 };
  }
  if (input.config.JEV_CLAIM_SHADOW === "1") {
    process.stdout.write(`${JSON.stringify({ stage: "jev_claim_shadow", chapter: input.chapter,
      status: jevShadow.status, candidates: jevShadow.candidates,
      ...("reason" in jevShadow ? { reason: jevShadow.reason } : {}),
      ...("directory" in jevShadow ? { directory: jevShadow.directory, attemptedBytes: jevShadow.attemptedBytes } : {}),
    })}\n`);
  }
  process.stdout.write(
    `${JSON.stringify({
      stage: "component_review",
      chapter: input.chapter,
      components: components.length,
      reviewRequests: reviews.length,
      candidates: reviewCandidates(input.output).length,
      accepted: finalAcceptedCandidateIds.size,
      identityOwned: identityCandidateIds.size,
      cacheHit: allCacheHits,
      decisionHash: sha256(
        JSON.stringify(
          reviews.map((review) => review.decisions),
        ),
      ),
    })}\n`,
  );
  return {
    output,
    jevShadow,
    reviews,
    acceptedCandidateIds: finalAcceptedCandidateIds,
    identityOwnedCandidateIds: [...identityCandidateIds],
    cacheHit: allCacheHits,
    componentCount: components.length,
  };
}
