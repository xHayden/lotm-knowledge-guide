import { z } from "zod";
import type { IngestionConfig } from "../config";
import { cachedJsonArtifact } from "../lib/cache";
import { moduleSourceFingerprint } from "../lib/hash";
import type { ExtractionOutput } from "./contracts";
import {
  chatModelIdentity,
  structuredChat,
  structuredOutputProtocolVersion,
} from "./ollama";

// Two-stage claim-grounding gate, slotted in ingest.ts between extractChapter
// and publishChapter. Stage 1 is a deterministic suspicion detector with ZERO
// authority: it only SELECTS claims whose reader_text carries a capitalized
// designation attested neither by the claim's own evidence quote nor by its
// cited subjects, and ROUTES them to Stage 2. Stage 2 is a batched model
// adjudication (the model judges; determinism never rejects language on its
// own). Stage 3 is a batched model REPAIR for rejected claims whose revisions
// are re-checked by the same deterministic detector; a claim is NEVER dropped:
// an unrepairable rejection publishes the original text with clamped
// confidence and an audit adjudication. The gate deliberately lives in its own
// module wired only through ingest.ts so the extraction, component-review, and
// editorial caches (which key on their module fingerprints) stay byte-for-byte
// valid.

const claimGroundingCacheDirectory = new URL(
  "../../../../.data/claim-grounding-cache/",
  import.meta.url,
);
const claimGroundingRequestTimeoutMs = 2 * 60_000;
const claimGroundingStructuredRepairAttempts = 0;
export const claimGroundingBatchSize = 16;
// Publication confidence is fixed to 1 after semantic review, so a clamped
// value is unmistakably a gate mark, visible to the audit/repair passes.
export const unresolvedClaimConfidenceCeiling = 0.4;
// Matches the contracts.ts annotation readerText ceiling so an accepted
// revision can never fail publication validation.
export const maximumClaimReaderTextLength = 800;

export function claimGroundingModuleFingerprint() {
  return moduleSourceFingerprint(import.meta.url);
}

export type GroundableClaimKind =
  | "observation"
  | "relationship"
  | "structured_detail";

export interface GroundableClaim {
  candidateId: string;
  claimKind: GroundableClaimKind;
  readerText: string;
  evidenceQuote: string;
  citedRefs: readonly string[];
  confidence: number;
}

export interface ClaimGroundingAudit {
  candidateId: string;
  claimKind: GroundableClaimKind;
  reasonCode: string;
}

/**
 * The ordered publishable claim population the gate judges: every candidate
 * with reader-facing prose (observations, relationships, structured details).
 * Entity/alias candidates carry no reader_text and are out of scope. The
 * position in this combined array is the gate-local claimIndex used in model
 * packets and the cache key.
 */
export function groundableClaims(
  output: ExtractionOutput,
): GroundableClaim[] {
  return [
    ...output.observations.map((observation) => ({
      candidateId: observation.candidateId,
      claimKind: "observation" as const,
      readerText: observation.readerText,
      evidenceQuote: observation.evidenceQuote,
      citedRefs: [observation.entityRef],
      confidence: observation.confidence,
    })),
    ...output.relationships.map((relationship) => ({
      candidateId: relationship.candidateId,
      claimKind: "relationship" as const,
      readerText: relationship.readerText,
      evidenceQuote: relationship.evidenceQuote,
      citedRefs: [relationship.subjectRef, relationship.objectRef],
      confidence: relationship.confidence,
    })),
    ...output.details.map((detail) => ({
      candidateId: detail.candidateId,
      claimKind: "structured_detail" as const,
      readerText: detail.readerText,
      evidenceQuote: detail.evidenceQuote,
      citedRefs: detail.relatedRef
        ? [detail.subjectRef, detail.relatedRef]
        : [detail.subjectRef],
      confidence: detail.confidence,
    })),
  ];
}

/**
 * Same-chapter designations eligible for the whitelist: nameKind === "name"
 * ONLY (canonical names), keyed by the reference string claims cite. This is
 * whitelist variant D, proven against the corpus: same-chapter titles/aliases/
 * provisionals must be EXCLUDED because they are co-suspects of the same
 * mis-parse — the Leumi apposition error also attested "Lord of the Storms"
 * as a Leumi TITLE in the same chapter, so an all-attested-names whitelist
 * (variant A) silently masks exactly the defect class this gate exists for.
 */
export function sameChapterCanonicalNamesByRef(
  output: ExtractionOutput,
): Map<string, readonly string[]> {
  const namesByRef = new Map<string, string[]>();
  const append = (reference: string, name: string) => {
    const names = namesByRef.get(reference) ?? [];
    names.push(name);
    namesByRef.set(reference, names);
  };
  for (const entity of output.entities) {
    if (entity.nameKind === "name") {
      append(entity.ref, entity.preferredName);
    }
  }
  for (const alias of output.aliases) {
    if (alias.nameKind === "name") {
      append(alias.entityRef, alias.name);
    }
  }
  return namesByRef;
}

/**
 * The attested designations of a claim's cited subjects: PRIOR-chapter names
 * of every cited prior entity (all name kinds — they were attested before this
 * chapter's parse and cannot be co-suspects) plus same-chapter canonical
 * (nameKind === "name") designations of the cited references.
 */
export function citedSubjectNames(input: {
  citedRefs: readonly string[];
  priorNamesByRef: ReadonlyMap<string, readonly string[]>;
  sameChapterNamesByRef: ReadonlyMap<string, readonly string[]>;
}): string[] {
  const names: string[] = [];
  for (const reference of new Set(input.citedRefs)) {
    for (const name of [
      ...(input.priorNamesByRef.get(reference) ?? []),
      ...(input.sameChapterNamesByRef.get(reference) ?? []),
    ]) {
      if (name.trim().length > 0 && !names.includes(name)) {
        names.push(name);
      }
    }
  }
  return names;
}

/**
 * The claim's grounding whitelist: its own evidence quote first, then the
 * attested names of its cited subjects. Everything the detector treats as
 * "already grounded" must appear here; nothing else does.
 */
export function buildClaimWhitelist(input: {
  evidenceQuote: string;
  citedRefs: readonly string[];
  priorNamesByRef: ReadonlyMap<string, readonly string[]>;
  sameChapterNamesByRef: ReadonlyMap<string, readonly string[]>;
}): string[] {
  return [input.evidenceQuote, ...citedSubjectNames(input)];
}

// Lowercase closed-class words allowed INSIDE a capitalized phrase
// ("Lord of the Storms", "God of Steam and Machinery", "de"/"von" particles).
// A connector never starts or ends a phrase.
const phraseConnectorWords = new Set([
  "of",
  "the",
  "and",
  "de",
  "von",
  "van",
  "der",
  "den",
  "du",
  "di",
  "da",
  "la",
  "le",
  "el",
  "al",
  "zu",
  "ter",
  "bin",
  "ibn",
]);

// Closed-class words that are capitalized only because they open a sentence.
// A SINGLE-token phrase made of one of these at sentence start is mechanical
// capitalization noise ("His views…", "Both of them…", "It is…"), not a
// designation. Open-class sentence starters ("Advancing…") are deliberately
// kept: the detector routes, the model judges.
const sentenceInitialClosedClassWords = new Set([
  "a",
  "an",
  "the",
  "and",
  "but",
  "or",
  "nor",
  "so",
  "yet",
  "if",
  "as",
  "at",
  "by",
  "for",
  "from",
  "in",
  "into",
  "of",
  "on",
  "onto",
  "to",
  "upon",
  "with",
  "within",
  "without",
  "over",
  "under",
  "after",
  "before",
  "during",
  "since",
  "until",
  "unless",
  "when",
  "while",
  "where",
  "because",
  "though",
  "although",
  "however",
  "despite",
  "between",
  "among",
  "through",
  "toward",
  "towards",
  "above",
  "below",
  "near",
  "behind",
  "once",
  "then",
  "there",
  "here",
  "this",
  "that",
  "these",
  "those",
  "all",
  "some",
  "both",
  "each",
  "no",
  "not",
  "he",
  "she",
  "it",
  "they",
  "them",
  "we",
  "i",
  "you",
  "his",
  "her",
  "hers",
  "its",
  "their",
  "theirs",
  "our",
  "ours",
  "my",
  "mine",
  "your",
  "yours",
  "who",
  "whom",
  "whose",
  "what",
  "which",
]);

interface PhraseToken {
  word: string;
  capitalized: boolean;
  endsRun: boolean;
  sentenceInitial: boolean;
}

function tokenizeForPhrases(text: string): PhraseToken[] {
  const tokens: PhraseToken[] = [];
  let sentenceInitial = true;
  for (const raw of text.split(/\s+/u)) {
    if (raw.length === 0) continue;
    const stripped = raw.replace(/^[^\p{L}\p{N}]+/u, "");
    const trailing = stripped.match(/[^\p{L}\p{N}]+$/u)?.[0] ?? "";
    const word =
      trailing.length > 0
        ? stripped.slice(0, -trailing.length)
        : stripped;
    tokens.push({
      word,
      capitalized: /^\p{Lu}/u.test(word),
      // Token-final punctuation (or a punctuation-only token) breaks the
      // phrase run, so "Leumi," and "the Lord of the Storms," never fuse
      // across the apposition comma.
      endsRun: trailing.length > 0 || word.length === 0,
      sentenceInitial,
    });
    sentenceInitial =
      /[.!?…]/u.test(trailing) ||
      (word.length === 0 && sentenceInitial);
  }
  return tokens;
}

/**
 * Capitalized-phrase grammar Cap((of|the|and|de|von|…)*Cap)*: a phrase starts
 * at a capitalized token and extends through lowercase connector words to
 * further capitalized tokens, never across token-final punctuation. A single
 * sentence-initial closed-class word is excluded as capitalization noise.
 * Only mechanical string operations — no language judgment.
 */
export function extractCapitalizedPhrases(readerText: string): string[] {
  const tokens = tokenizeForPhrases(readerText);
  const phrases: string[] = [];
  let index = 0;
  while (index < tokens.length) {
    const start = tokens[index]!;
    if (!start.capitalized) {
      index += 1;
      continue;
    }
    const words = [start.word];
    let end = index;
    while (!tokens[end]!.endsRun) {
      let probe = end + 1;
      const connectors: string[] = [];
      while (
        probe < tokens.length &&
        !tokens[probe]!.capitalized &&
        !tokens[probe]!.endsRun &&
        phraseConnectorWords.has(
          tokens[probe]!.word.toLocaleLowerCase(),
        )
      ) {
        connectors.push(tokens[probe]!.word);
        probe += 1;
      }
      if (probe >= tokens.length || !tokens[probe]!.capitalized) {
        break;
      }
      words.push(...connectors, tokens[probe]!.word);
      end = probe;
    }
    if (
      !(
        words.length === 1 &&
        start.sentenceInitial &&
        sentenceInitialClosedClassWords.has(
          start.word.toLocaleLowerCase(),
        )
      )
    ) {
      phrases.push(words.join(" "));
    }
    index = end + 1;
  }
  return phrases;
}

function normalizeForContainment(value: string) {
  return value
    .normalize("NFKC")
    .replace(/[’‘]/gu, "'")
    .replace(/[“”]/gu, '"')
    .replace(/\s+/gu, " ")
    .trim()
    .toLocaleLowerCase();
}

// Symmetric possessive/plural canonicalization applied to BOTH whitelist and
// claim tokens, so "Leumi's" matches "Leumi" and "Storms" matches "Storm".
// Linguistic fidelity is irrelevant; only that both sides collapse alike.
function canonicalPhraseToken(word: string) {
  let token = normalizeForContainment(word)
    .replace(/'s$/u, "")
    .replace(/'$/u, "");
  if (token.length >= 4 && token.endsWith("s")) {
    token = token.slice(0, -1);
  }
  return token;
}

function whitelistIndex(parts: readonly string[]) {
  const blob = parts.map(normalizeForContainment).join("\n");
  const tokens = new Set<string>();
  for (const match of blob.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu)) {
    const token = canonicalPhraseToken(match[0]);
    if (token.length > 0) tokens.add(token);
  }
  return { blob, tokens };
}

/**
 * The suspicion rule: a phrase is uncovered when it is not a substring of the
 * whitelist blob AND at least one of its capitalized tokens (after possessive/
 * plural normalization) appears nowhere in the whitelist. Both conditions so a
 * benign re-ordering or inflection of whitelisted words never flags.
 */
export function uncoveredCapitalizedPhrases(
  readerText: string,
  whitelist: readonly string[],
): string[] {
  const index = whitelistIndex(whitelist);
  const uncovered: string[] = [];
  for (const phrase of extractCapitalizedPhrases(readerText)) {
    if (index.blob.includes(normalizeForContainment(phrase))) continue;
    const missingToken = phrase
      .split(" ")
      .filter((word) => /^\p{Lu}/u.test(word))
      .some((word) => !index.tokens.has(canonicalPhraseToken(word)));
    if (missingToken && !uncovered.includes(phrase)) {
      uncovered.push(phrase);
    }
  }
  return uncovered;
}

export interface SuspiciousClaimSelection {
  claimIndex: number;
  suspiciousPhrases: string[];
  subjectNames: string[];
  whitelist: string[];
}

/**
 * Stage 1: deterministic SELECT/ROUTE only. Nothing is rejected here; a
 * flagged claim merely earns a model adjudication. Unflagged claims publish
 * byte-identical to today.
 */
export function selectSuspiciousClaims(input: {
  claims: readonly GroundableClaim[];
  priorNamesByRef: ReadonlyMap<string, readonly string[]>;
  sameChapterNamesByRef: ReadonlyMap<string, readonly string[]>;
}): SuspiciousClaimSelection[] {
  const selections: SuspiciousClaimSelection[] = [];
  for (const [claimIndex, claim] of input.claims.entries()) {
    const subjectNames = citedSubjectNames({
      citedRefs: claim.citedRefs,
      priorNamesByRef: input.priorNamesByRef,
      sameChapterNamesByRef: input.sameChapterNamesByRef,
    });
    const whitelist = [claim.evidenceQuote, ...subjectNames];
    const suspiciousPhrases = uncoveredCapitalizedPhrases(
      claim.readerText,
      whitelist,
    );
    if (suspiciousPhrases.length > 0) {
      selections.push({
        claimIndex,
        suspiciousPhrases,
        subjectNames,
        whitelist,
      });
    }
  }
  return selections;
}

/**
 * Deterministic re-check a model revision must pass before it replaces
 * reader_text: non-empty, within the publication length ceiling, and with
 * zero uncovered capitalized phrases against the SAME whitelist that flagged
 * the original. Determinism never authors or strips language; the model
 * writes, this verifies a string property.
 */
export function revisionPassesGrounding(
  readerText: string,
  whitelist: readonly string[],
) {
  const trimmed = readerText.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= maximumClaimReaderTextLength &&
    uncoveredCapitalizedPhrases(trimmed, whitelist).length === 0
  );
}

export const claimGroundingVerifierSystemPrompt =
  'You are a fail-closed grounding verifier for an ordered array of atomic reader-facing claims. Input claims is an array; each has a claimIndex, a proposition (the complete reader-facing statement), a quote (the exact source passage that is that claim\'s only evidence), and subjectNames (designations already attested for the claim\'s cited subjects). For EVERY input claim return exactly one verdict {claimIndex, supported}, preserving that claimIndex; return one verdict per input claim and no extras. Judge each claim independently against its OWN quote and subjectNames only. Substituting a supplied subjectName for a pronoun, a speaker, or a generic reference in the quote is supported. Any other name, title, honorific, epithet, or qualifier that follows from neither the quote nor subjectNames is unsupported. A faithful paraphrase of the quote is supported; do not judge prose style and never use outside knowledge. Example: proposition "Leumi, the Lord of the Storms, holds incisive views regarding society." with quote "his views regarding society remain incisive" and subjectNames ["Leumi"] => unsupported, because the title "the Lord of the Storms" follows from neither the quote nor subjectNames. Proposition "Klein\'s mother was devout." with quote "His mother was a devout believer." and subjectNames ["Klein"] => supported, because Klein substitutes for the pronoun. Return exactly {verdicts:[{claimIndex,supported}]} with one entry per input claim.';

export const claimGroundingRepairSystemPrompt =
  'You repair reader-facing claims whose wording was not grounded in their own evidence. Input claims is an array; each has a claimIndex, a proposition (the current reader-facing statement), a quote (the exact source passage that is that claim\'s only evidence), and subjectNames (designations already attested for the claim\'s cited subjects). For EVERY input claim return exactly one revision {claimIndex, readerText}: rewrite the proposition so every statement in it follows from the quote, referring to subjects only with supplied subjectNames or wording taken from the quote. Preserve the supported factual content of the original proposition; remove only the names, titles, honorifics, and qualifiers that follow from neither the quote nor subjectNames. Each revision is one concise natural-language statement, never commentary about evidence or extraction, and never a direct quotation in quotation marks. Example: proposition "Leumi, the Lord of the Storms, holds incisive views regarding society, humanities, economics, and politics." with quote "his views regarding society, humanities, economics, and politics remain incisive" and subjectNames ["Leumi"] => {"claimIndex":0,"readerText":"Leumi\'s views regarding society, humanities, economics, and politics remain incisive."}. Return exactly {revisions:[{claimIndex,readerText}]} with one entry per input claim.';

export const claimGroundingVerdictBatchFormatSchema = z.object({
  verdicts: z.array(
    z.object({
      claimIndex: z.number().int().nonnegative(),
      supported: z.boolean(),
    }),
  ),
});

export const claimGroundingVerdictBatchSchema = z.preprocess(
  (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return value;
    }
    const record = value as Record<string, unknown>;
    const rawVerdicts = Array.isArray(record.verdicts)
      ? record.verdicts
      : [];
    return {
      verdicts: rawVerdicts.map((verdict) => {
        if (!verdict || typeof verdict !== "object") return verdict;
        const entry = verdict as Record<string, unknown>;
        if (typeof entry.supported === "string") {
          const normalized = entry.supported.trim().toLocaleLowerCase();
          return {
            ...entry,
            supported:
              normalized === "true" || normalized === "supported",
          };
        }
        return entry;
      }),
    };
  },
  claimGroundingVerdictBatchFormatSchema,
);

export const claimGroundingRevisionBatchFormatSchema = z.object({
  revisions: z.array(
    z.object({
      claimIndex: z.number().int().nonnegative(),
      readerText: z
        .string()
        .trim()
        .min(1)
        .max(maximumClaimReaderTextLength),
    }),
  ),
});

export const claimGroundingRevisionBatchSchema = z.preprocess(
  (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return value;
    }
    const record = value as Record<string, unknown>;
    return {
      revisions: Array.isArray(record.revisions)
        ? record.revisions
        : [],
    };
  },
  claimGroundingRevisionBatchFormatSchema,
);

/**
 * Exact-cardinality, fail-closed verdict binding: every flagged claim must
 * receive exactly one verdict and no extras; a missing, duplicate, or
 * unexpected claimIndex marks EVERY claim in the batch unsupported. Failing
 * closed here only routes to repair-or-clamp (never drop), so a broken batch
 * can cost a paraphrase, never a fact. Mirrors the editorial batch verifier's
 * cardinality rule.
 */
export function bindClaimGroundingVerdicts(
  expectedClaimIndexes: readonly number[],
  verdicts: ReadonlyArray<{ claimIndex: number; supported: boolean }>,
): Map<number, boolean> {
  const supportedByIndex = new Map(
    verdicts.map((verdict) => [verdict.claimIndex, verdict.supported]),
  );
  const expected = new Set(expectedClaimIndexes);
  const exact =
    verdicts.length === expectedClaimIndexes.length &&
    supportedByIndex.size === expectedClaimIndexes.length &&
    expected.size === expectedClaimIndexes.length &&
    [...supportedByIndex.keys()].every((claimIndex) =>
      expected.has(claimIndex),
    );
  return new Map(
    expectedClaimIndexes.map((claimIndex) => [
      claimIndex,
      exact && supportedByIndex.get(claimIndex) === true,
    ]),
  );
}

export interface ClaimGroundingPacket {
  claimIndex: number;
  proposition: string;
  quote: string;
  subjectNames: readonly string[];
}

// A terminal claim-grounding model failure the structured pipeline could not
// repair (unrecoverable JSON / shape-invalid output on this non-grammar-
// constrained engine, or an exhausted output budget). These degrade the gate
// to accept-all — the no-gate status quo — rather than hard-failing the
// chapter or mass-downgrading claims; a transport fault / bug is not
// degradable and still propagates. Mirrors the component-review degrade
// precedent.
const degradableClaimGroundingFailurePattern =
  /_(?:JSON_INVALID|SCHEMA_INVALID|REPAIR_EXHAUSTED|RESPONSE_EMPTY|RESPONSE_INVALID|OUTPUT_BUDGET_EXHAUSTED)(?::|$)/u;
function isDegradableClaimGroundingFailure(code: string): boolean {
  return degradableClaimGroundingFailurePattern.test(code);
}

// Local replica of the editorial structured-chat wrapper (snapshots.ts).
// Deliberately NOT imported from snapshots.ts: exporting it there would edit
// that module and invalidate every cached editorial artifact. Reasoning stays
// off: the gate was validated live with think disabled, and local "think: low"
// makes gemma emit runaway reasoning that exhausts numPredict.
async function claimGroundingStructuredChat<Output>(
  config: IngestionConfig,
  schema: z.ZodType<Output>,
  messages: Parameters<typeof structuredChat>[2],
  options: {
    operation: string;
    formatSchema?: z.ZodType<unknown>;
    numPredict: number;
  },
) {
  return structuredChat(config, schema, messages, {
    operation: options.operation,
    think: false,
    numPredict: options.numPredict,
    maxRepairs: claimGroundingStructuredRepairAttempts,
    formatSchema: options.formatSchema,
    timeoutMs: claimGroundingRequestTimeoutMs,
  });
}

const claimGroundingModelOutcomeSchema = z.object({
  degraded: z.boolean(),
  verdicts: z.array(
    z.object({
      claimIndex: z.number().int().nonnegative(),
      supported: z.boolean(),
    }),
  ),
  revisions: z.array(
    z.object({
      claimIndex: z.number().int().nonnegative(),
      readerText: z.string(),
    }),
  ),
});

async function adjudicateAndRepairFlaggedClaims(
  config: IngestionConfig,
  chapter: number,
  packets: readonly ClaimGroundingPacket[],
) {
  return cachedJsonArtifact({
    directory: claimGroundingCacheDirectory,
    key: {
      phase: "claim_grounding",
      compilerFingerprint: await claimGroundingModuleFingerprint(),
      structuredOutputProtocolVersion,
      model: chatModelIdentity(config).cacheTag,
      verifierPrompt: claimGroundingVerifierSystemPrompt,
      repairPrompt: claimGroundingRepairSystemPrompt,
      verdictSchema: z.toJSONSchema(
        claimGroundingVerdictBatchFormatSchema,
      ),
      revisionSchema: z.toJSONSchema(
        claimGroundingRevisionBatchFormatSchema,
      ),
      packets,
    },
    schema: claimGroundingModelOutcomeSchema,
    // A degraded outcome records a live model failure, not knowledge. Leave it
    // uncached so a re-run retries the model.
    shouldCache: (value) => !value.degraded,
    generate: async () => {
      try {
        const verdicts: Array<{
          claimIndex: number;
          supported: boolean;
        }> = [];
        for (
          let offset = 0;
          offset < packets.length;
          offset += claimGroundingBatchSize
        ) {
          const batch = packets.slice(
            offset,
            offset + claimGroundingBatchSize,
          );
          const result = await claimGroundingStructuredChat(
            config,
            claimGroundingVerdictBatchSchema,
            [
              {
                role: "system",
                content: claimGroundingVerifierSystemPrompt,
              },
              {
                role: "user",
                content: JSON.stringify({ claims: batch }),
              },
            ],
            {
              operation: "claim_grounding_verdict_batch",
              formatSchema: claimGroundingVerdictBatchFormatSchema,
              numPredict: Math.max(1_024, 256 + batch.length * 48),
            },
          );
          const bound = bindClaimGroundingVerdicts(
            batch.map((packet) => packet.claimIndex),
            result.verdicts,
          );
          verdicts.push(
            ...batch.map((packet) => ({
              claimIndex: packet.claimIndex,
              supported: bound.get(packet.claimIndex) === true,
            })),
          );
        }
        const rejectedIndexes = new Set(
          verdicts
            .filter((verdict) => !verdict.supported)
            .map((verdict) => verdict.claimIndex),
        );
        const rejectedPackets = packets.filter((packet) =>
          rejectedIndexes.has(packet.claimIndex),
        );
        const revisions: Array<{
          claimIndex: number;
          readerText: string;
        }> = [];
        for (
          let offset = 0;
          offset < rejectedPackets.length;
          offset += claimGroundingBatchSize
        ) {
          const batch = rejectedPackets.slice(
            offset,
            offset + claimGroundingBatchSize,
          );
          const result = await claimGroundingStructuredChat(
            config,
            claimGroundingRevisionBatchSchema,
            [
              {
                role: "system",
                content: claimGroundingRepairSystemPrompt,
              },
              {
                role: "user",
                content: JSON.stringify({ claims: batch }),
              },
            ],
            {
              operation: "claim_grounding_repair_batch",
              formatSchema: claimGroundingRevisionBatchFormatSchema,
              numPredict: Math.max(2_048, 256 + batch.length * 256),
            },
          );
          const batchIndexes = new Set(
            batch.map((packet) => packet.claimIndex),
          );
          for (const revision of result.revisions) {
            // The model writes; trusted code re-checks after the cache read.
            // Keep the first revision per rejected claim; stray indexes are
            // discarded.
            if (
              batchIndexes.has(revision.claimIndex) &&
              !revisions.some(
                (existing) =>
                  existing.claimIndex === revision.claimIndex,
              )
            ) {
              revisions.push(revision);
            }
          }
        }
        return { degraded: false, verdicts, revisions };
      } catch (error) {
        const failureCode =
          error instanceof Error ? error.message : "UNKNOWN";
        if (!isDegradableClaimGroundingFailure(failureCode)) {
          throw error;
        }
        process.stdout.write(
          `${JSON.stringify({
            stage: "claim_grounding_degraded",
            chapter,
            flagged: packets.length,
            failureCode,
            fallback: "accept_all",
          })}\n`,
        );
        return { degraded: true, verdicts: [], revisions: [] };
      }
    },
  });
}

/**
 * Trusted application of the gate's decisions. Never drops a claim, never
 * touches epistemic_status (it encodes the SOURCE's narrative stance, a
 * language judgment owned by the model), never strips text deterministically:
 * a rejected claim either takes its detector-clean model revision (evidence
 * span unchanged) or publishes its ORIGINAL text with clamped confidence.
 */
export function applyClaimGroundingDecisions(
  output: ExtractionOutput,
  revisedReaderTextByCandidateId: ReadonlyMap<string, string>,
  clampedCandidateIds: ReadonlySet<string>,
): ExtractionOutput {
  if (
    revisedReaderTextByCandidateId.size === 0 &&
    clampedCandidateIds.size === 0
  ) {
    return output;
  }
  const amend = <
    Claim extends {
      candidateId: string;
      readerText: string;
      confidence: number;
    },
  >(
    claim: Claim,
  ): Claim => {
    const revision = revisedReaderTextByCandidateId.get(
      claim.candidateId,
    );
    if (revision !== undefined) {
      return { ...claim, readerText: revision };
    }
    if (clampedCandidateIds.has(claim.candidateId)) {
      return {
        ...claim,
        confidence: Math.min(
          claim.confidence,
          unresolvedClaimConfidenceCeiling,
        ),
      };
    }
    return claim;
  };
  return {
    entities: output.entities,
    aliases: output.aliases,
    observations: output.observations.map(amend),
    relationships: output.relationships.map(amend),
    details: output.details.map(amend),
  };
}

export interface ClaimGroundingGateResult {
  output: ExtractionOutput;
  audits: ClaimGroundingAudit[];
}

export async function applyClaimGroundingGate(input: {
  config: IngestionConfig;
  chapter: number;
  output: ExtractionOutput;
  priorNamesByRef: ReadonlyMap<string, readonly string[]>;
}): Promise<ClaimGroundingGateResult> {
  const claims = groundableClaims(input.output);
  const selections = selectSuspiciousClaims({
    claims,
    priorNamesByRef: input.priorNamesByRef,
    sameChapterNamesByRef: sameChapterCanonicalNamesByRef(input.output),
  });
  const report = (input2: {
    rejected: number;
    revised: number;
    clamped: number;
    cacheHit: boolean;
  }) => {
    process.stdout.write(
      `${JSON.stringify({
        stage: "claim_grounding",
        chapter: input.chapter,
        claims: claims.length,
        flagged: selections.length,
        ...input2,
      })}\n`,
    );
  };
  if (selections.length === 0) {
    report({ rejected: 0, revised: 0, clamped: 0, cacheHit: true });
    return { output: input.output, audits: [] };
  }
  const packets = selections.map((selection) => {
    const claim = claims[selection.claimIndex]!;
    return {
      claimIndex: selection.claimIndex,
      proposition: claim.readerText,
      quote: claim.evidenceQuote,
      subjectNames: selection.subjectNames,
    };
  });
  const outcome = await adjudicateAndRepairFlaggedClaims(
    input.config,
    input.chapter,
    packets,
  );
  if (outcome.value.degraded) {
    // claim_grounding_degraded was already logged inside the generator; the
    // chapter publishes exactly as extracted (accept-all is the no-gate
    // status quo, a strictly monotone-safe fallback).
    return { output: input.output, audits: [] };
  }
  const supportedByIndex = bindClaimGroundingVerdicts(
    selections.map((selection) => selection.claimIndex),
    outcome.value.verdicts,
  );
  const revisionByIndex = new Map<number, string>();
  for (const revision of outcome.value.revisions) {
    if (!revisionByIndex.has(revision.claimIndex)) {
      revisionByIndex.set(revision.claimIndex, revision.readerText);
    }
  }
  const revisedReaderTextByCandidateId = new Map<string, string>();
  const clampedCandidateIds = new Set<string>();
  const audits: ClaimGroundingAudit[] = [];
  let rejected = 0;
  for (const selection of selections) {
    if (supportedByIndex.get(selection.claimIndex) === true) continue;
    rejected += 1;
    const claim = claims[selection.claimIndex]!;
    const revision = revisionByIndex
      .get(selection.claimIndex)
      ?.trim();
    if (
      revision !== undefined &&
      revisionPassesGrounding(revision, selection.whitelist)
    ) {
      revisedReaderTextByCandidateId.set(claim.candidateId, revision);
      audits.push({
        candidateId: claim.candidateId,
        claimKind: claim.claimKind,
        reasonCode: "CLAIM_GROUNDING_REVISED",
      });
    } else {
      clampedCandidateIds.add(claim.candidateId);
      audits.push({
        candidateId: claim.candidateId,
        claimKind: claim.claimKind,
        reasonCode: "CLAIM_GROUNDING_UNRESOLVED",
      });
    }
  }
  report({
    rejected,
    revised: revisedReaderTextByCandidateId.size,
    clamped: clampedCandidateIds.size,
    cacheHit: outcome.cacheHit,
  });
  return {
    output: applyClaimGroundingDecisions(
      input.output,
      revisedReaderTextByCandidateId,
      clampedCandidateIds,
    ),
    audits,
  };
}
