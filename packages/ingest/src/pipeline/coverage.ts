import { z } from "zod";
import { auditRecord } from "@lotm/llm/audit";
import {
  coverageProtocolValues,
  mentionDetectorValues,
  mentionDispositionValues,
} from "@lotm/db";
import type { SourceBlock } from "../epub/contracts";
import { sha256, sha256Json } from "../lib/hash";
import type { ExtractionOutput } from "./contracts";
import { locateExactEvidenceSpan } from "./evidence";

export const coverageWorkItemSchema = z.object({
  windowIndex: z.number().int().nonnegative(),
  protocol: z.enum(coverageProtocolValues),
  targetBlockIds: z.array(z.string().min(1)),
  contextBlockIds: z.array(z.string().min(1)),
  inputHash: z.string().length(64),
  outputHash: z.string().length(64).nullable(),
  state: z.enum(["completed", "failed"]),
  cacheHit: z.boolean(),
  candidateCount: z.number().int().nonnegative(),
  acceptedCount: z.number().int().nonnegative(),
  diagnosticCode: z.string().min(1).nullable(),
  auditPayload: z.record(z.string(), z.unknown()).nullable(),
});

export const mentionCoverageCandidateSchema = z.object({
  blockId: z.string().min(1),
  startCodePoint: z.number().int().nonnegative(),
  endCodePoint: z.number().int().positive(),
  exactText: z.string().min(1),
  exactTextHash: z.string().length(64),
  normalizedText: z.string().min(1),
  detector: z.enum(mentionDetectorValues),
  disposition: z.enum(mentionDispositionValues),
  reasonCode: z.string().min(1),
  candidateIds: z.array(z.string().min(1)),
});

export const chapterCoverageManifestSchema = z.object({
  chapter: z.number().int().positive(),
  workItems: z.array(coverageWorkItemSchema),
  mentions: z.array(mentionCoverageCandidateSchema),
});

export type CoverageWorkItem = z.infer<typeof coverageWorkItemSchema>;
export type MentionCoverageCandidate = z.infer<
  typeof mentionCoverageCandidateSchema
>;
export type ChapterCoverageManifest = z.infer<
  typeof chapterCoverageManifestSchema
>;

export const referentCoverageGapSchema = z.object({
  gapId: z.string().min(1),
  blockId: z.string().min(1),
  startCodePoint: z.number().int().nonnegative(),
  endCodePoint: z.number().int().positive(),
  exactText: z.string().min(1),
  normalizedText: z.string().min(1),
});

export type ReferentCoverageGap = z.infer<
  typeof referentCoverageGapSchema
>;

export const targetedCoverageGapSchema = z.object({
  gapId: z.string().min(1),
  kind: z.enum([
    "unresolved_partial_designation",
    "known_entity_occurrence",
  ]),
  required: z.boolean(),
  blockId: z.string().min(1),
  startCodePoint: z.number().int().nonnegative(),
  endCodePoint: z.number().int().positive(),
  exactText: z.string().min(1),
  normalizedText: z.string().min(1),
  candidateRefs: z
    .array(
      z.object({
        ref: z.string().min(1),
        preferredName: z.string().min(1),
      }),
    )
    .min(1),
});

export type TargetedCoverageGap = z.infer<
  typeof targetedCoverageGapSchema
>;

const sentenceInitialFunctionWords = new Set([
  "a",
  "after",
  "all",
  "although",
  "an",
  "and",
  "are",
  "as",
  "at",
  "because",
  "before",
  "between",
  "but",
  "can",
  "chapter",
  "could",
  "did",
  "do",
  "does",
  "during",
  "each",
  "either",
  "everyone",
  "everything",
  "for",
  "from",
  "had",
  "has",
  "have",
  "he",
  "her",
  "hers",
  "herself",
  "his",
  "him",
  "himself",
  "however",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "itself",
  "may",
  "meanwhile",
  "might",
  "my",
  "myself",
  "neither",
  "next",
  "no",
  "not",
  "now",
  "of",
  "on",
  "once",
  "only",
  "or",
  "our",
  "ours",
  "ourselves",
  "perhaps",
  "she",
  "should",
  "since",
  "so",
  "some",
  "someone",
  "that",
  "the",
  "their",
  "theirs",
  "them",
  "themselves",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "through",
  "to",
  "under",
  "until",
  "volume",
  "was",
  "were",
  "we",
  "what",
  "whatever",
  "when",
  "whenever",
  "where",
  "whether",
  "while",
  "who",
  "whom",
  "whose",
  "why",
  "will",
  "with",
  "would",
  "yes",
  "you",
  "your",
  "yours",
  "yourself",
  "yourselves",
]);

const capitalizedMentionPattern =
  /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{M}\p{N}'’-]*(?:\s+(?:(?:of|the|and|de|von|van|la|le)\s+)?\p{Lu}[\p{L}\p{M}\p{N}'’-]*){0,5}/gu;

/**
 * Shared mention-text normalizer. Exported so the deterministic recall-
 * proposal correspondence check in extract.ts (EXTRACT_RECALL_PROPOSAL_
 * VERIFIED) judges candidate/gap string identity with exactly the normalizer
 * that produced the gap's normalizedText.
 */
export function normalizeMention(value: string) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();
}

function codePointOffset(value: string, codeUnitOffset: number) {
  return [...value.slice(0, codeUnitOffset)].length;
}

function isSentenceInitial(text: string, codeUnitOffset: number) {
  const prefix = text.slice(0, codeUnitOffset).trimEnd();
  return prefix.length === 0 || /[.!?]["'’”)\]]?$/u.test(prefix);
}

export function inventoryDeterministicMentions(
  blocks: readonly SourceBlock[],
): MentionCoverageCandidate[] {
  const mentions: MentionCoverageCandidate[] = [];
  for (const block of blocks) {
    for (const match of block.text.matchAll(capitalizedMentionPattern)) {
      if (match.index === undefined) continue;
      const exactText = match[0]
        .trim()
        .replace(/[,:;!?]+$/u, "")
        .replace(/\.$/u, "")
        .replace(/['’]s$/u, "");
      const normalizedText = normalizeMention(exactText);
      if (!normalizedText) continue;
      const normalizedWords = normalizedText.split(" ");
      const localStart = codePointOffset(block.text, match.index);
      const length = [...exactText].length;
      const excluded =
        normalizedWords.some((word) => word.length === 1) ||
        normalizedWords.every((word) =>
          sentenceInitialFunctionWords.has(word),
        );
      mentions.push({
        blockId: block.id,
        startCodePoint: block.startCodePoint + localStart,
        endCodePoint: block.startCodePoint + localStart + length,
        exactText,
        exactTextHash: sha256(exactText),
        normalizedText,
        detector: "deterministic_capitalized",
        disposition: excluded ? "excluded" : "unresolved",
        reasonCode: excluded
          ? isSentenceInitial(block.text, match.index)
            ? "SENTENCE_INITIAL_FUNCTION_WORD"
            : "CLOSED_CLASS_LANGUAGE"
          : "AWAITING_EXTRACTION_COVERAGE",
        candidateIds: [],
      });
    }
  }
  return deduplicateMentions(mentions);
}

/**
 * Turns the existing deterministic mention census into bounded semantic recall
 * work. The strings are only lookup cues: the model still decides whether a
 * durable referent exists, and ordinary extraction/validation remain the only
 * path that can publish one.
 */
export function selectReferentCoverageGaps(input: {
  blocks: readonly SourceBlock[];
  scaffold: readonly MentionCoverageCandidate[];
}): ReferentCoverageGap[] {
  const blockIds = new Set(input.blocks.map((block) => block.id));
  return input.scaffold
    .filter(
      (mention) =>
        blockIds.has(mention.blockId) &&
        mention.detector === "deterministic_capitalized" &&
        mention.disposition === "unresolved",
    )
    .map((mention) =>
      referentCoverageGapSchema.parse({
        gapId: [
          "referent-gap",
          mention.blockId,
          mention.startCodePoint,
          mention.endCodePoint,
        ].join(":"),
        blockId: mention.blockId,
        startCodePoint: mention.startCodePoint,
        endCodePoint: mention.endCodePoint,
        exactText: mention.exactText,
        normalizedText: mention.normalizedText,
      }),
    );
}

function isNameBoundary(character: string | undefined) {
  return !character || !/[\p{Letter}\p{Number}]/u.test(character);
}

function locateAllAttestedNames(block: SourceBlock, name: string) {
  const locations: Array<{
    startCodePoint: number;
    endCodePoint: number;
    exactText: string;
  }> = [];
  const sourceFolded = block.text.toLocaleLowerCase();
  const nameFolded = name.toLocaleLowerCase();
  let offset = 0;
  while (offset <= sourceFolded.length - nameFolded.length) {
    const found = sourceFolded.indexOf(nameFolded, offset);
    if (found < 0) break;
    const before = block.text[found - 1];
    const after = block.text[found + name.length];
    if (isNameBoundary(before) && isNameBoundary(after)) {
      const localStart = codePointOffset(block.text, found);
      const exactText = block.text.slice(found, found + name.length);
      const length = [...exactText].length;
      locations.push({
        startCodePoint: block.startCodePoint + localStart,
        endCodePoint: block.startCodePoint + localStart + length,
        exactText,
      });
    }
    offset = found + Math.max(nameFolded.length, 1);
  }
  return locations;
}

function rangesOverlap(
  left: Pick<MentionCoverageCandidate, "startCodePoint" | "endCodePoint">,
  right: Pick<MentionCoverageCandidate, "startCodePoint" | "endCodePoint">,
) {
  return (
    left.startCodePoint < right.endCodePoint &&
    right.startCodePoint < left.endCodePoint
  );
}

function namesOverlap(left: string, right: string) {
  const leftTokens = new Set(left.split(" "));
  const rightTokens = new Set(right.split(" "));
  const intersection = [...leftTokens].filter((token) =>
    rightTokens.has(token),
  );
  return (
    left === right ||
    (intersection.length > 0 &&
      (intersection.length === leftTokens.size ||
        intersection.length === rightTokens.size))
  );
}

function tokenSequenceContained(shorter: string[], longer: string[]) {
  if (shorter.length > longer.length) return false;
  for (
    let start = 0;
    start <= longer.length - shorter.length;
    start += 1
  ) {
    if (
      shorter.every((token, index) => token === longer[start + index])
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Select only source occurrences that are strongly linked to an already
 * frozen chapter entity. Unresolved partial designations are publication
 * blockers. Recognized entity occurrences are best-effort recall work: even
 * when one claim already cites the occurrence, a bounded second pass can
 * recover another atomic fact from the same sentence (for example, both a
 * book's format and who bought it) without making every incidental mention a
 * completeness requirement.
 *
 * This is deliberately narrower than the noisy capitalized mention scaffold:
 * it creates bounded claim-recall work without granting a second
 * entity-discovery pass authority to invent topics.
 */
export function selectTargetedCoverageGaps(input: {
  blocks: readonly SourceBlock[];
  scaffold: readonly MentionCoverageCandidate[];
  registry: readonly {
    ref: string;
    preferredName: string;
  }[];
  maximumGaps?: number;
}): TargetedCoverageGap[] {
  const blockIds = new Set(input.blocks.map((block) => block.id));
  const maximumGaps = input.maximumGaps ?? 12;
  const candidates = input.scaffold
    .filter(
      (mention) =>
        blockIds.has(mention.blockId) &&
        (mention.disposition === "unresolved" ||
          (mention.disposition === "covered" &&
            (mention.reasonCode === "MATCHED_ACCEPTED_NAME" ||
              mention.reasonCode === "MATCHED_ACCEPTED_CLAIM"))) &&
        mention.detector === "deterministic_capitalized",
    )
    .flatMap((mention) => {
      const mentionTokens = mention.normalizedText.split(" ");
      if (mentionTokens.length < 2) return [];
      const candidateRefs = input.registry.filter((candidate) => {
        const candidateTokens = normalizeMention(
          candidate.preferredName,
        ).split(" ");
        if (candidateTokens.length < mentionTokens.length) return false;
        const coverage = mentionTokens.length / candidateTokens.length;
        return (
          coverage >= 0.35 &&
          tokenSequenceContained(mentionTokens, candidateTokens)
        );
      });
      if (candidateRefs.length === 0) return [];
      const isPartialDesignation =
        mention.disposition === "unresolved" &&
        !candidateRefs.some(
          (candidate) =>
            normalizeMention(candidate.preferredName) ===
            mention.normalizedText,
        );
      return [
        targetedCoverageGapSchema.parse({
          gapId: [
            "gap",
            mention.blockId,
            mention.startCodePoint,
            mention.endCodePoint,
          ].join(":"),
          kind:
            isPartialDesignation
              ? "unresolved_partial_designation"
              : "known_entity_occurrence",
          required: isPartialDesignation,
          blockId: mention.blockId,
          startCodePoint: mention.startCodePoint,
          endCodePoint: mention.endCodePoint,
          exactText: mention.exactText,
          normalizedText: mention.normalizedText,
          candidateRefs: candidateRefs.map((candidate) => ({
            ref: candidate.ref,
            preferredName: candidate.preferredName,
          })),
        }),
      ];
    });
  const required = candidates.filter((gap) => gap.required);
  const bestEffort = candidates.filter((gap) => !gap.required);
  return [
    ...required,
    ...bestEffort.slice(0, Math.max(0, maximumGaps - required.length)),
  ];
}

function deduplicateMentions(
  mentions: readonly MentionCoverageCandidate[],
): MentionCoverageCandidate[] {
  const byKey = new Map<string, MentionCoverageCandidate>();
  for (const mention of mentions) {
    const key = [
      mention.blockId,
      mention.startCodePoint,
      mention.endCodePoint,
      mention.detector,
    ].join(":");
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, mention);
      continue;
    }
    byKey.set(key, {
      ...existing,
      disposition:
        existing.disposition === "covered" ||
        mention.disposition === "covered"
          ? "covered"
          : existing.disposition,
      reasonCode:
        existing.disposition === "covered"
          ? existing.reasonCode
          : mention.reasonCode,
      candidateIds: [
        ...new Set([...existing.candidateIds, ...mention.candidateIds]),
      ],
    });
  }
  return [...byKey.values()].sort(
    (left, right) =>
      left.startCodePoint - right.startCodePoint ||
      left.endCodePoint - right.endCodePoint ||
      left.detector.localeCompare(right.detector),
  );
}

/**
 * Effective COVERAGE_CLAIM_DESIGNATION_MATCH state (default ON; "0" restores
 * the prior covered-by-claim adjudication byte-identically). The registered
 * IngestionConfig is structurally assignable once the flag lands in
 * config.ts; absent an explicit config the flag is read from process.env,
 * which the config module's dotenv load populates from .env.local.
 */
export function coverageClaimDesignationMatchEnabled(config?: {
  COVERAGE_CLAIM_DESIGNATION_MATCH?: string;
}) {
  return (
    (config?.COVERAGE_CLAIM_DESIGNATION_MATCH ??
      process.env.COVERAGE_CLAIM_DESIGNATION_MATCH) !== "0"
  );
}

export function reconcileMentionCoverage(input: {
  blocks: readonly SourceBlock[];
  scaffold: readonly MentionCoverageCandidate[];
  output: ExtractionOutput;
  resolvedMentions?: readonly { candidateId: string; text: string; blockId: string; evidenceQuote: string }[];
  priorReferences: readonly {
    currentMention: string;
    blockId: string;
    receiptId: string;
    /** Prior-corpus canonical designation carried on the resolver receipt.
     * Optional so existing callers/tests that pass the minimal reference
     * shape keep compiling; extract.ts passes full ResolvedPriorReference
     * rows, which carry it. */
    knownName?: string;
  }[];
  targetedGaps?: readonly TargetedCoverageGap[];
  noMaterialClaimGapIds?: readonly string[];
  referentGaps?: readonly ReferentCoverageGap[];
  noDurableReferentGapIds?: readonly string[];
  /** Flag source for COVERAGE_CLAIM_DESIGNATION_MATCH. The registered
   * IngestionConfig is structurally assignable here once the flag lands in
   * config.ts; when no config is supplied the flag is read from process.env
   * (populated from .env.local by the config module's dotenv load), keeping
   * the default-ON / "0"-restores idiom available at every call site. */
  config?: { COVERAGE_CLAIM_DESIGNATION_MATCH?: string };
}) {
  const blocksById = new Map(input.blocks.map((block) => [block.id, block]));
  const acceptedMentions: MentionCoverageCandidate[] = [];
  const addAccepted = (
    candidate: {
      candidateId: string;
      blockId: string;
      evidenceQuote: string;
    },
    name: string,
    detector: "accepted_entity" | "accepted_alias",
  ) => {
    const evidenceBlock = blocksById.get(candidate.blockId);
    if (
      !evidenceBlock ||
      !locateExactEvidenceSpan(evidenceBlock, candidate.evidenceQuote)
    ) {
      return;
    }
    for (const block of input.blocks) {
      for (const location of locateAllAttestedNames(block, name)) {
        acceptedMentions.push({
          blockId: block.id,
          ...location,
          exactTextHash: sha256(location.exactText),
          normalizedText: normalizeMention(location.exactText),
          detector,
          disposition: "covered",
          reasonCode: "ACCEPTED_NAME_CANDIDATE",
          candidateIds: [candidate.candidateId],
        });
      }
    }
  };
  input.output.entities.forEach((candidate) =>
    addAccepted(candidate, candidate.preferredName, "accepted_entity"),
  );
  input.output.aliases.forEach((candidate) =>
    addAccepted(candidate, candidate.name, "accepted_alias"),
  );
  // Exact identity-owner bindings cover only their attested occurrence, never
  // every other use of the same generic word in this chapter.
  for (const mention of input.resolvedMentions ?? []) {
    const block = blocksById.get(mention.blockId);
    const evidence = block && locateExactEvidenceSpan(block, mention.evidenceQuote);
    if (!block || !evidence) continue;
    const locations = locateAllAttestedNames(block, mention.text).filter(location =>
      location.startCodePoint >= evidence.startCodePoint && location.endCodePoint <= evidence.endCodePoint,
    );
    // A broad evidence quote can mention other entities or repeat this word.
    // Only an unambiguous exact occurrence is covered; the binding is retained
    // separately even when the source cannot mechanically locate its wording.
    if (locations.length !== 1) continue;
    const location = locations[0]!;
    acceptedMentions.push({
      blockId: mention.blockId,
      ...location,
      exactTextHash: sha256(location.exactText),
      normalizedText: normalizeMention(location.exactText),
      detector: "accepted_entity",
      disposition: "covered",
      reasonCode: "REVIEWED_OCCURRENCE_BINDING",
      candidateIds: [mention.candidateId],
    });
  }
  // MATCHED_ACCEPTED_CLAIM designation check (COVERAGE_CLAIM_DESIGNATION_MATCH,
  // default ON; "0" restores the prior adjudication byte-identically). The
  // audited ch3 shape: observations ABOUT Melissa were bound to Klein/Benson/
  // Klein's-mother refs, and because reader-text overlap alone matched the
  // "Melissa" mentions, every Melissa mention was adjudicated
  // covered|MATCHED_ACCEPTED_CLAIM. Under the flag a claim may cover a mention
  // only when the mention text is an active designation (exact normalized
  // string match) of an entity the claim is actually bound to
  // (subject/object/related).
  //
  // SCOPE (verified against the code path and the live ch3 corpus): this is an
  // audit-manifest HONESTY fix plus a gleaning-gap requiredness upgrade — NOT
  // a referent-recall forcing mechanism. The referent lane is claim-
  // independent: selectReferentCoverageGaps runs on the raw pre-phase scaffold
  // before any claims exist, so a misbound claim never silenced that lane and
  // un-covering a mention here cannot re-open it (live ch3 shows entity_recall
  // adjudicated every Melissa gap referent_proposed even while her mentions
  // were falsely covered). What the check actually changes: (1) the coverage
  // manifest records the truthful REFERENT_RECALL_UNRESOLVED / targeted-lane
  // disposition instead of a false covered|MATCHED_ACCEPTED_CLAIM, and (2) a
  // registry-matched mention a misbound claim used to cover now reaches
  // selectTargetedCoverageGaps, which can emit REQUIRED gleaning work. The
  // proposal-side ch3 fix lives in extract.ts's deterministic filters
  // (EXTRACT_EVIDENCE_FIRST_OCCURRENCE / EXTRACT_REF_COLLISION_KEEP_VALID —
  // the byte-proven cache showed the recall responses DID emit the Melissa
  // candidate and post-processing dropped it; EXTRACT_RECALL_PROPOSAL_VERIFIED
  // is correspondence telemetry only). Purely mechanical string equality
  // either way: no disposition is invented; a failing mention falls through to
  // the same lanes an unmatched mention uses.
  const claimDesignationMatchEnabled = coverageClaimDesignationMatchEnabled(
    input.config,
  );
  const designationsByRef = new Map<string, Set<string>>();
  const addDesignation = (ref: string, text: string) => {
    const normalized = normalizeMention(text);
    if (!normalized) return;
    const values = designationsByRef.get(ref) ?? new Set<string>();
    values.add(normalized);
    designationsByRef.set(ref, values);
  };
  if (claimDesignationMatchEnabled) {
    for (const entity of input.output.entities) {
      addDesignation(entity.ref, entity.preferredName);
    }
    for (const alias of input.output.aliases) {
      addDesignation(alias.entityRef, alias.name);
    }
    // Prior-corpus designations resolvable at this boundary: the resolver
    // receipt's canonical known name plus every current-chapter mention the
    // resolver bound to that receipt. Claims cite prior objects by receiptId
    // after reference remapping, so these are the designation sets those
    // bound refs can prove here without database access.
    for (const reference of input.priorReferences) {
      addDesignation(reference.receiptId, reference.currentMention);
      if (reference.knownName) {
        addDesignation(reference.receiptId, reference.knownName);
      }
    }
  }
  const claimBindsMentionDesignation = (
    boundRefs: readonly string[],
    normalizedMention: string,
  ) => {
    let sawResolvableRef = false;
    for (const ref of boundRefs) {
      const designations = designationsByRef.get(ref);
      if (!designations) continue;
      sawResolvableRef = true;
      if (designations.has(normalizedMention)) return true;
    }
    // A bound ref with no designation resolvable at this boundary cannot be
    // disproven mechanically; production claims always cite refs that carry
    // at least one designation (entity preferredName, alias, or receipt
    // knownName/currentMention), so failing open here only preserves the
    // prior behavior for synthetic shapes this boundary cannot judge.
    return !sawResolvableRef;
  };
  const acceptedClaims = [
    ...input.output.observations.map((candidate) => ({
      candidate,
      boundRefs: [candidate.entityRef],
    })),
    ...input.output.relationships.map((candidate) => ({
      candidate,
      boundRefs: [candidate.subjectRef, candidate.objectRef],
    })),
    ...input.output.details.map((candidate) => ({
      candidate,
      boundRefs:
        candidate.relatedRef === null
          ? [candidate.subjectRef]
          : [candidate.subjectRef, candidate.relatedRef],
    })),
  ].flatMap(({ candidate, boundRefs }) => {
    const evidenceBlock = blocksById.get(candidate.blockId);
    const evidenceLocation = evidenceBlock
      ? locateExactEvidenceSpan(evidenceBlock, candidate.evidenceQuote)
      : null;
    return evidenceLocation
      ? [
          {
            candidateId: candidate.candidateId,
            blockId: candidate.blockId,
            normalizedReaderText: normalizeMention(candidate.readerText),
            boundRefs,
            ...evidenceLocation,
          },
        ]
      : [];
  });
  for (const reference of input.priorReferences) {
    const block = blocksById.get(reference.blockId);
    if (!block) continue;
    const location = locateExactEvidenceSpan(block, reference.currentMention);
    if (!location) continue;
    acceptedMentions.push({
      blockId: reference.blockId,
      ...location,
      exactText: reference.currentMention,
      exactTextHash: sha256(reference.currentMention),
      normalizedText: normalizeMention(reference.currentMention),
      detector: "prior_resolution",
      disposition: "covered",
      reasonCode: "PRIOR_RESOLUTION_RECEIPT",
      candidateIds: [reference.receiptId],
    });
  }
  const coveredScaffold = input.scaffold.map((mention) => {
    if (mention.disposition === "excluded") return mention;
    const nameMatches = acceptedMentions.filter(
      (accepted) =>
        accepted.blockId === mention.blockId &&
        rangesOverlap(accepted, mention) &&
        namesOverlap(accepted.normalizedText, mention.normalizedText),
    );
    const claimMatches = acceptedClaims.filter(
      (accepted) =>
        accepted.blockId === mention.blockId &&
        rangesOverlap(accepted, mention) &&
        namesOverlap(
          accepted.normalizedReaderText,
          mention.normalizedText,
        ) &&
        (!claimDesignationMatchEnabled ||
          claimBindsMentionDesignation(
            accepted.boundRefs,
            mention.normalizedText,
          )),
    );
    const matches = [
      ...nameMatches.map((match) => ({
        candidateId: match.candidateIds,
        reasonCode: "MATCHED_ACCEPTED_NAME",
      })),
      ...(mention.detector === "corpus_candidate"
        ? []
        : claimMatches.map((match) => ({
            candidateId: [match.candidateId],
            reasonCode: "MATCHED_ACCEPTED_CLAIM",
          }))),
    ];
    if (matches.length === 0) {
      const referentGap = input.referentGaps?.find(
        (gap) =>
          gap.blockId === mention.blockId &&
          gap.startCodePoint === mention.startCodePoint &&
          gap.endCodePoint === mention.endCodePoint,
      );
      if (
        referentGap &&
        input.noDurableReferentGapIds?.includes(
          referentGap.gapId,
        )
      ) {
        return {
          ...mention,
          disposition: "excluded" as const,
          reasonCode: "REFERENT_RECALL_NO_DURABLE_REFERENT",
        };
      }
      if (referentGap) {
        return {
          ...mention,
          reasonCode: "REFERENT_RECALL_UNRESOLVED",
        };
      }
      const requiredTarget = input.targetedGaps?.find(
        (gap) =>
          gap.required &&
          gap.blockId === mention.blockId &&
          gap.startCodePoint === mention.startCodePoint &&
          gap.endCodePoint === mention.endCodePoint,
      );
      if (!requiredTarget) return mention;
      const explicitlyAdjudicated = input.noMaterialClaimGapIds?.includes(
        requiredTarget.gapId,
      );
      return explicitlyAdjudicated
        ? {
            ...mention,
            disposition: "excluded" as const,
            reasonCode: "TARGETED_GLEANING_NO_MATERIAL_CLAIM",
          }
        : {
            ...mention,
            reasonCode: "TARGETED_GLEANING_UNRESOLVED",
          };
    }
    return {
      ...mention,
      disposition: "covered" as const,
      reasonCode: matches.some(
        (match) => match.reasonCode === "MATCHED_ACCEPTED_CLAIM",
      )
        ? "MATCHED_ACCEPTED_CLAIM"
        : "MATCHED_ACCEPTED_NAME",
      candidateIds: [
        ...new Set(matches.flatMap((candidate) => candidate.candidateId)),
      ],
    };
  });
  return deduplicateMentions([...coveredScaffold, ...acceptedMentions]);
}

export function completedCoverageWorkItem(input: {
  windowIndex: number;
  protocol: CoverageWorkItem["protocol"];
  targetBlockIds: string[];
  contextBlockIds: string[];
  request: unknown;
  output: unknown;
  cacheHit: boolean;
  candidateCount: number;
  acceptedCount: number;
  auditPayload?: Record<string, unknown>;
}): CoverageWorkItem {
  const item = coverageWorkItemSchema.parse({
    windowIndex: input.windowIndex,
    protocol: input.protocol,
    targetBlockIds: input.targetBlockIds,
    contextBlockIds: input.contextBlockIds,
    inputHash: sha256Json(input.request),
    outputHash: sha256Json(input.output),
    state: "completed",
    cacheHit: input.cacheHit,
    candidateCount: input.candidateCount,
    acceptedCount: input.acceptedCount,
    diagnosticCode: null,
    auditPayload: input.auditPayload ?? null,
  });
  // Incremental private checkpoint, independent of the later all-chapter DB flush.
  auditRecord("coverage_work_completed", { item, request: input.request, output: input.output });
  return item;
}
