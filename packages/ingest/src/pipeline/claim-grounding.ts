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

// Legacy claim-grounding gate, enabled only when
// COMPONENT_REVIEW_OWNS_GROUNDING=0. The default path preserves the existing
// source-aware component owner's accepted claims without a second judgment.
// Two-stage claim-grounding gate, slotted in ingest.ts between extractChapter
// and publishChapter. Stage 1 is a deterministic suspicion detector with ZERO
// authority: it only SELECTS claims whose reader_text carries a capitalized
// designation attested neither by the claim's own evidence quote nor by its
// cited subjects, and ROUTES them to Stage 2. Stage 2 is a batched model
// adjudication (the model judges; determinism never rejects language on its
// own). Stage 3 is a batched model REPAIR for rejected claims whose revisions
// are re-checked by the same deterministic detector; a claim is NEVER dropped:
// an unrepairable rejection now stops before publication by default, preserving
// proposals and cached judgments. Only CLAIM_GROUNDING_BLOCK_UNRESOLVED=0
// publishes the original with clamped confidence. The gate lives in its own
// module wired only through ingest.ts so the extraction, component-review, and
// editorial caches (which key on their module fingerprints) stay byte-for-byte
// valid.
//
// CLAIM_GROUNDING_SUBJECT_CHECK arm (default ON): the forward detector above
// is structurally blind to INVERSE misbinding — a claim whose readerText is
// fully covered by its own quote but filed under the WRONG entity has zero
// uncovered phrases (the audited ch3 Melissa class published at confidence 1
// with no adjudication). A second deterministic router therefore flags claims
// whose readerText LEADS, in subject position or possessive lead, with another
// registry/prior entity's exact attested designation while never naming the
// bound entity, and routes them to a neutral subject-binding model verdict
// ("is this fact about the bound subject?"). A misbound verdict blocks default
// publication — never a drop or deterministic rebinding.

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

export function claimGroundingGateEnabled(config: IngestionConfig): boolean {
  return config.COMPONENT_REVIEW_OWNS_GROUNDING === "0"
    && config.CLAIM_GROUNDING_GATE !== "0";
}

/**
 * CLAIM_GROUNDING_SUBJECT_CHECK (registered in config.ts by a parallel change
 * on this branch): the gate's inverse-binding arm. Read defensively so this
 * module compiles and behaves identically whether or not the registration has
 * landed. Default ON; "0" restores the pre-subject-check REQUEST byte-for-
 * byte — router off, legacy repair prompt, unchanged packets and log lines.
 * Cache keys are NOT restored on either arm: they include this module's
 * compilerFingerprint, which any edit to this file rotates, so every
 * claim_grounding cache entry regenerates regardless of the flag; with temp-0
 * generation measurably nondeterministic on marginal packets, the "0" arm is
 * request-identical, not corpus-identical.
 */
export function claimGroundingSubjectCheckEnabled(
  config: IngestionConfig,
): boolean {
  return (
    (config as Record<string, unknown>)
      .CLAIM_GROUNDING_SUBJECT_CHECK !== "0"
  );
}

export const claimGroundingSubjectMismatchReasonCode =
  "CLAIM_GROUNDING_SUBJECT_MISMATCH";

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
 * Every attested designation of every claim-citable reference, for the
 * inverse-binding (subject-check) router: same-chapter entities and aliases of
 * ALL name kinds plus the prior attested names of the cited prior references.
 * Unlike whitelist variant D (which must EXCLUDE same-chapter co-suspect
 * titles from coverage), this index only decides WHOSE designation a
 * readerText leads with — ownership routing, never coverage — so it is
 * deliberately generous: a claim that names its bound entity under any
 * attested designation is never routed.
 *
 * Production reach note: the prior side covers only prior references cited by
 * this chapter's claims (ingest.ts loadPriorAttestedNamesByRef). A misbound
 * claim whose true subject is neither in the chapter registry nor cited by any
 * claim is mechanically out of this router's reach; the audited ch3 Melissa
 * class becomes reachable exactly when the extraction inventory fixes put the
 * named subject back in the chapter registry (or a claim cites her prior ref).
 */
export function attestedDesignationsByRef(
  output: ExtractionOutput,
  priorNamesByRef: ReadonlyMap<string, readonly string[]>,
): Map<string, readonly string[]> {
  const namesByRef = new Map<string, string[]>();
  const append = (reference: string, name: string) => {
    const names = namesByRef.get(reference) ?? [];
    if (!names.includes(name)) names.push(name);
    namesByRef.set(reference, names);
  };
  for (const entity of output.entities) {
    append(entity.ref, entity.preferredName);
  }
  for (const alias of output.aliases) {
    append(alias.entityRef, alias.name);
  }
  for (const [reference, names] of priorNamesByRef) {
    for (const name of names) append(reference, name);
  }
  return namesByRef;
}

interface DesignationIndexEntry {
  display: string;
  normalized: string;
  refs: Set<string>;
}

function buildDesignationIndex(
  designationsByRef: ReadonlyMap<string, readonly string[]>,
): DesignationIndexEntry[] {
  const byNormalized = new Map<string, DesignationIndexEntry>();
  for (const [reference, names] of designationsByRef) {
    for (const name of names) {
      const normalized = normalizeForContainment(name);
      if (normalized.length < 2) continue;
      const entry = byNormalized.get(normalized) ?? {
        display: name,
        normalized,
        refs: new Set<string>(),
      };
      entry.refs.add(reference);
      byNormalized.set(normalized, entry);
    }
  }
  return [...byNormalized.values()];
}

function isDesignationBoundary(character: string | undefined) {
  return character === undefined || !/[\p{L}\p{N}]/u.test(character);
}

// Word-boundary substring containment on normalized strings, so "Klein"
// matches "Klein's" but never "Kleiner". Mechanical string membership only.
function containsDesignation(
  normalizedText: string,
  normalizedName: string,
): boolean {
  let from = 0;
  while (true) {
    const at = normalizedText.indexOf(normalizedName, from);
    if (at === -1) return false;
    if (
      isDesignationBoundary(
        at === 0 ? undefined : normalizedText[at - 1],
      ) &&
      isDesignationBoundary(normalizedText[at + normalizedName.length])
    ) {
      return true;
    }
    from = at + 1;
  }
}

export interface SubjectMismatchSelection {
  claimIndex: number;
  /** The other entity's attested designation the readerText leads with. */
  namedSubject: string;
  /** Every attested designation of the claim's cited (bound) references. */
  boundSubjectNames: string[];
}

/**
 * Inverse-binding router (CLAIM_GROUNDING_SUBJECT_CHECK): deterministic
 * SELECT/ROUTE only, mechanical string membership with zero language
 * judgment. A claim is flagged when
 *   (a) its readerText LEADS with an exact attested designation of a
 *       reference that is NOT among its cited refs (subject position or
 *       possessive lead: the designation is a prefix of the text ending at a
 *       non-alphanumeric boundary, so "Melissa's ambition…" and "Melissa has…"
 *       both lead with "Melissa"); the LONGEST matching designation wins, so
 *       "Klein's elder brother supports…" routes on the relational
 *       designation's owner rather than on the "Klein" prefix inside it; and
 *   (b) no attested designation of any cited ref appears (word-boundary
 *       containment) in the remainder after that lead — a claim that names
 *       its bound entity anywhere else is never routed ("Zhou Mingrui
 *       suspects the luck enhancement ritual…" bound to the ritual stays).
 * Nothing is rejected here; a flagged claim earns a batched model
 * adjudication with a neutral subject question. The model judges.
 */
export function selectSubjectMismatchClaims(input: {
  claims: readonly GroundableClaim[];
  designationsByRef: ReadonlyMap<string, readonly string[]>;
}): SubjectMismatchSelection[] {
  const index = buildDesignationIndex(input.designationsByRef);
  const selections: SubjectMismatchSelection[] = [];
  for (const [claimIndex, claim] of input.claims.entries()) {
    const cited = new Set(claim.citedRefs);
    const normalizedText = normalizeForContainment(claim.readerText);
    let lead: DesignationIndexEntry | null = null;
    for (const entry of index) {
      if (!normalizedText.startsWith(entry.normalized)) continue;
      if (
        !isDesignationBoundary(normalizedText[entry.normalized.length])
      ) {
        continue;
      }
      if (!lead || entry.normalized.length > lead.normalized.length) {
        lead = entry;
      }
    }
    if (!lead) continue;
    if ([...lead.refs].some((reference) => cited.has(reference))) {
      continue;
    }
    const boundSubjectNames: string[] = [];
    for (const reference of new Set(claim.citedRefs)) {
      for (const name of
        input.designationsByRef.get(reference) ?? []) {
        if (!boundSubjectNames.includes(name)) {
          boundSubjectNames.push(name);
        }
      }
    }
    const remainder = normalizedText.slice(lead.normalized.length);
    const boundNamedElsewhere = boundSubjectNames.some((name) => {
      const normalized = normalizeForContainment(name);
      return (
        normalized.length >= 2 &&
        containsDesignation(remainder, normalized)
      );
    });
    if (boundNamedElsewhere) continue;
    selections.push({
      claimIndex,
      namedSubject: lead.display,
      boundSubjectNames,
    });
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

/**
 * Subject-check arm replacement for the legacy repair prompt (the legacy
 * constant above is kept byte-for-byte for the "0" arm). Two audited defects
 * are closed: (1) "referring to subjects only with supplied subjectNames"
 * instructed the model to rewrite a CORRECT subject name into the wrong bound
 * entity's name whenever a misbound pronoun-quote claim was flagged —
 * amplifying misbinding into fluent falsehood; a subject mismatch is now
 * grounds for rejection, not rewriting (an unchanged proposition keeps its
 * uncovered phrase, fails the deterministic re-check, and publishes original
 * text with clamped confidence — never a rewrite, never a drop). (2) The
 * "Preserve uncertainty exactly" contract its editorial siblings carry
 * (snapshots.ts editorialProtocol) was missing, so repairs could strip
 * hedging while epistemic_status still said rumored.
 */
export const claimGroundingSubjectAwareRepairSystemPrompt =
  'You repair reader-facing claims whose wording was not grounded in their own evidence. Input claims is an array; each has a claimIndex, a proposition (the current reader-facing statement), a quote (the exact source passage that is that claim\'s only evidence), and subjectNames (designations already attested for the claim\'s cited subjects). For EVERY input claim return exactly one revision {claimIndex, readerText}: rewrite the proposition so every statement in it follows from the quote, naming each subject with wording taken from the quote, or with a supplied subjectName only where the quote refers to that same subject by a pronoun, as the speaker, or generically. A subject mismatch is grounds for rejection, not rewriting: if the quote or the proposition plainly attributes the fact to a named subject who is not among subjectNames, never substitute a subjectName for that name — return the proposition unchanged instead. Preserve the supported factual content of the original proposition; remove only the names, titles, honorifics, and qualifiers that follow from neither the quote nor subjectNames. Preserve uncertainty exactly: a guess, rumor, suspicion, or single character\'s claim keeps its hedged phrasing, and speculation is never restated as settled fact. Each revision is one concise natural-language statement, never commentary about evidence or extraction, and never a direct quotation in quotation marks. Example: proposition "Leumi, the Lord of the Storms, holds incisive views regarding society, humanities, economics, and politics." with quote "his views regarding society, humanities, economics, and politics remain incisive" and subjectNames ["Leumi"] => {"claimIndex":0,"readerText":"Leumi\'s views regarding society, humanities, economics, and politics remain incisive."}. Return exactly {revisions:[{claimIndex,readerText}]} with one entry per input claim.';

/**
 * Neutral subject-binding verdict for router-flagged claims. The question is
 * presented without a preferred answer and with one worked example in EACH
 * direction (demonstration-namespace names, never corpus names, so replay
 * batteries stay untainted): a claim may lead with another participant's name
 * and still be knowledge about the bound subject (suspicions about a topic,
 * acquisitions of an object), and a claim whose facts belong entirely to the
 * named subject is misbound. The model judges; trusted code only records.
 */
export const claimGroundingSubjectVerifierSystemPrompt =
  'You are a subject-binding verifier for an ordered array of atomic reader-facing claims. Each claim is filed under one bound subject and will publish on that subject\'s encyclopedia page. Input claims is an array; each has a claimIndex, a proposition (the complete reader-facing statement), a quote (the exact source passage that is that claim\'s only evidence), boundSubjectNames (the attested designations of the bound subject it is filed under), and namedSubject (an attested designation of a different registry entity that the proposition\'s wording leads with). For EVERY input claim return exactly one verdict {claimIndex, aboutBoundSubject}, preserving that claimIndex; return one verdict per input claim and no extras. Judge each claim independently and decide one question: does the proposition, read with its quote, state knowledge about the bound subject? A proposition may lead with another participant\'s name and still be about the bound subject. Example: proposition "Mara suspects the sealed ledger records the harbor debts." with quote "she suspected the sealed ledger recorded the harbor debts" and boundSubjectNames ["sealed ledger"] and namedSubject "Mara" => aboutBoundSubject true, because a suspicion about the ledger is knowledge about the ledger. A proposition whose facts belong entirely to the named subject and state nothing about the bound subject is misbound. Example: proposition "Mara\'s ambition is to become a cartographer." with quote "Her ambition was to become a cartographer." and boundSubjectNames ["Oren"] and namedSubject "Mara" => aboutBoundSubject false, because the ambition is Mara\'s and states nothing about Oren. Do not judge prose style, do not judge whether the quote supports the wording, and never use outside knowledge. Return exactly {verdicts:[{claimIndex,aboutBoundSubject}]} with one entry per input claim.';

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

export const claimGroundingSubjectVerdictBatchFormatSchema = z.object({
  verdicts: z.array(
    z.object({
      claimIndex: z.number().int().nonnegative(),
      aboutBoundSubject: z.boolean(),
    }),
  ),
});

export const claimGroundingSubjectVerdictBatchSchema = z.preprocess(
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
        if (typeof entry.aboutBoundSubject === "string") {
          const normalized = entry.aboutBoundSubject
            .trim()
            .toLocaleLowerCase();
          return {
            ...entry,
            aboutBoundSubject:
              normalized === "true" || normalized === "yes",
          };
        }
        return entry;
      }),
    };
  },
  claimGroundingSubjectVerdictBatchFormatSchema,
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

// Generated index coverage is protocol, not a verdict about the claims. Keep
// this inside the whole-operation retry boundary; a missing answer must never
// fabricate an unsupported/about-the-wrong-subject judgment.
export function assertClaimGroundingIndexes(
  expected: readonly number[],
  decisions: readonly { claimIndex: number }[],
) {
  const expectedSet = new Set(expected);
  const actual = new Set(decisions.map((decision) => decision.claimIndex));
  if (
    expectedSet.size !== expected.length ||
    decisions.length !== expected.length ||
    actual.size !== expected.length ||
    [...actual].some((index) => !expectedSet.has(index))
  ) {
    throw new Error("OLLAMA_STRUCTURED_SCHEMA_INVALID:CLAIM_GROUNDING_INDEX_COVERAGE");
  }
}

export interface ClaimGroundingPacket {
  claimIndex: number;
  proposition: string;
  quote: string;
  subjectNames: readonly string[];
}

export interface ClaimSubjectPacket {
  claimIndex: number;
  proposition: string;
  quote: string;
  boundSubjectNames: readonly string[];
  namedSubject: string;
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
    validateOutput?: (output: Output) => void;
  },
) {
  return structuredChat(config, schema, messages, {
    operation: options.operation,
    think: false,
    numPredict: options.numPredict,
    maxRepairs: claimGroundingStructuredRepairAttempts,
    formatSchema: options.formatSchema,
    timeoutMs: claimGroundingRequestTimeoutMs,
    timeoutMaxRetries: config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0" ? 3 : undefined,
    validateOutput: config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0" ? options.validateOutput : undefined,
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
  // Selected per-arm: the "0" arm passes the legacy constants, keeping the
  // model-facing request bytes identical to the prior build. Cache keys are
  // NOT preserved: compilerFingerprint below hashes this module's source, so
  // any edit to this file rotates every cache entry on both arms.
  prompts: { verifierPrompt: string; repairPrompt: string },
) {
  return cachedJsonArtifact({
    directory: claimGroundingCacheDirectory,
    key: {
      phase: "claim_grounding",
      failClosed: config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0",
      compilerFingerprint: await claimGroundingModuleFingerprint(),
      structuredOutputProtocolVersion,
      model: chatModelIdentity(config).cacheTag,
      verifierPrompt: prompts.verifierPrompt,
      repairPrompt: prompts.repairPrompt,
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
            config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0"
              ? claimGroundingVerdictBatchFormatSchema
              : claimGroundingVerdictBatchSchema,
            [
              {
                role: "system",
                content: prompts.verifierPrompt,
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
              validateOutput: (output) => assertClaimGroundingIndexes(
                batch.map((packet) => packet.claimIndex), output.verdicts,
              ),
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
            config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0"
              ? claimGroundingRevisionBatchFormatSchema
              : claimGroundingRevisionBatchSchema,
            [
              {
                role: "system",
                content: prompts.repairPrompt,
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
              validateOutput: (output) => assertClaimGroundingIndexes(
                batch.map((packet) => packet.claimIndex), output.revisions,
              ),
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
        if (config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0") throw error;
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

const claimGroundingSubjectOutcomeSchema = z.object({
  degraded: z.boolean(),
  verdicts: z.array(
    z.object({
      claimIndex: z.number().int().nonnegative(),
      aboutBoundSubject: z.boolean(),
    }),
  ),
});

/**
 * Batched neutral subject-binding adjudication for router-flagged claims.
 * Mirrors the grounding channel's mechanics exactly: its own cache artifact
 * (the "0" arm therefore leaves every existing claim_grounding key
 * byte-identical), per-batch exact-cardinality fail-closed binding, and
 * degrade-to-accept-all on unrecoverable model failure (the no-gate status
 * quo — a degraded batch can never clamp or drop anything).
 */
async function adjudicateSubjectFlaggedClaims(
  config: IngestionConfig,
  chapter: number,
  packets: readonly ClaimSubjectPacket[],
) {
  return cachedJsonArtifact({
    directory: claimGroundingCacheDirectory,
    key: {
      phase: "claim_grounding_subject",
      failClosed: config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0",
      compilerFingerprint: await claimGroundingModuleFingerprint(),
      structuredOutputProtocolVersion,
      model: chatModelIdentity(config).cacheTag,
      subjectPrompt: claimGroundingSubjectVerifierSystemPrompt,
      verdictSchema: z.toJSONSchema(
        claimGroundingSubjectVerdictBatchFormatSchema,
      ),
      packets,
    },
    schema: claimGroundingSubjectOutcomeSchema,
    // A degraded outcome records a live model failure, not knowledge. Leave it
    // uncached so a re-run retries the model.
    shouldCache: (value) => !value.degraded,
    generate: async () => {
      try {
        const verdicts: Array<{
          claimIndex: number;
          aboutBoundSubject: boolean;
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
            config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0"
              ? claimGroundingSubjectVerdictBatchFormatSchema
              : claimGroundingSubjectVerdictBatchSchema,
            [
              {
                role: "system",
                content: claimGroundingSubjectVerifierSystemPrompt,
              },
              {
                role: "user",
                content: JSON.stringify({ claims: batch }),
              },
            ],
            {
              operation: "claim_grounding_subject_batch",
              formatSchema: claimGroundingSubjectVerdictBatchFormatSchema,
              numPredict: Math.max(1_024, 256 + batch.length * 48),
              validateOutput: (output) => assertClaimGroundingIndexes(
                batch.map((packet) => packet.claimIndex), output.verdicts,
              ),
            },
          );
          const bound = bindClaimGroundingVerdicts(
            batch.map((packet) => packet.claimIndex),
            result.verdicts.map((verdict) => ({
              claimIndex: verdict.claimIndex,
              supported: verdict.aboutBoundSubject,
            })),
          );
          verdicts.push(
            ...batch.map((packet) => ({
              claimIndex: packet.claimIndex,
              aboutBoundSubject: bound.get(packet.claimIndex) === true,
            })),
          );
        }
        return { degraded: false, verdicts };
      } catch (error) {
        if (config.SEMANTIC_REVIEW_FAIL_CLOSED !== "0") throw error;
        const failureCode =
          error instanceof Error ? error.message : "UNKNOWN";
        if (!isDegradableClaimGroundingFailure(failureCode)) {
          throw error;
        }
        process.stdout.write(
          `${JSON.stringify({
            stage: "claim_grounding_subject_degraded",
            chapter,
            flagged: packets.length,
            failureCode,
            fallback: "accept_all",
          })}\n`,
        );
        return { degraded: true, verdicts: [] };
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
  // Input is the component owner's accepted, structurally checked output.
  // Do not re-judge, rewrite, or confidence-clamp it after that review.
  if (!claimGroundingGateEnabled(input.config)) {
    return { output: input.output, audits: [] };
  }
  const subjectCheckEnabled = claimGroundingSubjectCheckEnabled(
    input.config,
  );
  const claims = groundableClaims(input.output);
  const selections = selectSuspiciousClaims({
    claims,
    priorNamesByRef: input.priorNamesByRef,
    sameChapterNamesByRef: sameChapterCanonicalNamesByRef(input.output),
  });
  const subjectSelections = subjectCheckEnabled
    ? selectSubjectMismatchClaims({
        claims,
        designationsByRef: attestedDesignationsByRef(
          input.output,
          input.priorNamesByRef,
        ),
      })
    : [];
  const report = (input2: {
    rejected: number;
    revised: number;
    clamped: number;
    cacheHit: boolean;
    subjectFlagged?: number;
    subjectMismatched?: number;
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
  if (selections.length === 0 && subjectSelections.length === 0) {
    report({ rejected: 0, revised: 0, clamped: 0, cacheHit: true });
    return { output: input.output, audits: [] };
  }

  // Subject-binding channel first: a misbound verdict vetoes any grounding
  // revision of the same claim, because rewording a wrong-page fact still
  // publishes it on the wrong page.
  const subjectMismatchCandidateIds = new Set<string>();
  let subjectCacheHit = true;
  if (subjectSelections.length > 0) {
    const subjectPackets: ClaimSubjectPacket[] = subjectSelections.map(
      (selection) => {
        const claim = claims[selection.claimIndex]!;
        return {
          claimIndex: selection.claimIndex,
          proposition: claim.readerText,
          quote: claim.evidenceQuote,
          boundSubjectNames: selection.boundSubjectNames,
          namedSubject: selection.namedSubject,
        };
      },
    );
    const subjectOutcome = await adjudicateSubjectFlaggedClaims(
      input.config,
      input.chapter,
      subjectPackets,
    );
    subjectCacheHit = subjectOutcome.cacheHit;
    if (!subjectOutcome.value.degraded) {
      const aboutByIndex = bindClaimGroundingVerdicts(
        subjectSelections.map((selection) => selection.claimIndex),
        subjectOutcome.value.verdicts.map((verdict) => ({
          claimIndex: verdict.claimIndex,
          supported: verdict.aboutBoundSubject,
        })),
      );
      for (const selection of subjectSelections) {
        if (aboutByIndex.get(selection.claimIndex) === true) continue;
        subjectMismatchCandidateIds.add(
          claims[selection.claimIndex]!.candidateId,
        );
      }
    }
  }

  const revisedReaderTextByCandidateId = new Map<string, string>();
  const clampedCandidateIds = new Set<string>();
  const audits: ClaimGroundingAudit[] = [];
  let rejected = 0;
  let groundingCacheHit = true;
  if (selections.length > 0) {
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
      {
        verifierPrompt: claimGroundingVerifierSystemPrompt,
        repairPrompt: subjectCheckEnabled
          ? claimGroundingSubjectAwareRepairSystemPrompt
          : claimGroundingRepairSystemPrompt,
      },
    );
    groundingCacheHit = outcome.cacheHit;
    if (outcome.value.degraded && !subjectCheckEnabled) {
      // claim_grounding_degraded was already logged inside the generator; the
      // chapter publishes exactly as extracted (accept-all is the no-gate
      // status quo, a strictly monotone-safe fallback).
      return { output: input.output, audits: [] };
    }
    if (!outcome.value.degraded) {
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
      for (const selection of selections) {
        if (supportedByIndex.get(selection.claimIndex) === true) continue;
        const claim = claims[selection.claimIndex]!;
        if (subjectMismatchCandidateIds.has(claim.candidateId)) {
          // The subject channel owns this claim's outcome (clamp + audit
          // below); a grounding repair must not reword a misbound fact.
          continue;
        }
        rejected += 1;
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
    }
  }

  // Subject-mismatch application: clamp and mark, exactly one audit row per
  // claim (the grounding loop above skipped these). Never a drop, never a
  // rebinding — the adjudication ledger is the reversible record.
  const claimKindByCandidateId = new Map(
    claims.map((claim) => [claim.candidateId, claim.claimKind]),
  );
  for (const candidateId of subjectMismatchCandidateIds) {
    clampedCandidateIds.add(candidateId);
    audits.push({
      candidateId,
      claimKind: claimKindByCandidateId.get(candidateId)!,
      reasonCode: claimGroundingSubjectMismatchReasonCode,
    });
  }

  report({
    rejected,
    revised: revisedReaderTextByCandidateId.size,
    clamped: clampedCandidateIds.size,
    cacheHit: groundingCacheHit && subjectCacheHit,
    ...(subjectCheckEnabled
      ? {
          subjectFlagged: subjectSelections.length,
          subjectMismatched: subjectMismatchCandidateIds.size,
        }
      : {}),
  });
  if (
    clampedCandidateIds.size > 0 &&
    input.config.CLAIM_GROUNDING_BLOCK_UNRESOLVED !== "0"
  ) {
    // A valid rejection is not a transient failure. Do not retry the chapter,
    // erase a claim, or turn low confidence into permission to publish. The
    // source, proposal artifacts, and cached judgments remain for repair.
    // Keep the bounded code public and the exact candidate routes in its cause.
    throw new Error("CLAIM_GROUNDING_REVIEW_REQUIRED", {
      cause: { chapter: input.chapter, audits },
    });
  }
  return {
    output: applyClaimGroundingDecisions(
      input.output,
      revisedReaderTextByCandidateId,
      clampedCandidateIds,
    ),
    audits,
  };
}
