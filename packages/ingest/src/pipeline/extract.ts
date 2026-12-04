import { z } from "zod";
import { auditRecord } from "@lotm/llm/audit";
import {
  correctEntityKind,
  isDescriptorDesignation,
  stripTerminalNamePunctuation,
} from "@lotm/db";

export { stripTerminalNamePunctuation };
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import { cachedJsonArtifact } from "../lib/cache";
import { moduleSourceFingerprint, sha256 } from "../lib/hash";
import { spoilerNeutralSeriesPrimer } from "../prompts/series-primer";
import {
  extractionDemonstrationGuide,
  extractionPhaseDemonstrations,
  relationshipsDetailsPersonaDemonstration,
} from "../prompts/demonstrations";
import {
  extractionOutputSchema,
  detailKindValues,
  entityKindValues,
  epistemicValues,
  importanceValues,
  tolerantClaimOutputSchema,
  tolerantEntityAliasOutputSchema,
  tolerantEntityRecallParseSchema,
  tolerantObservationOutputSchema,
  tolerantRelationshipDetailOutputSchema,
  tolerantTargetedGleaningParseSchema,
  tolerantWireExtractionOutputSchema,
  wireClaimOutputSchema,
  wireEntityAliasOutputSchema,
  wireEntityRecallOutputSchema,
  wireExtractionOutputSchema,
  wireObservationOutputSchema,
  wireRelationshipDetailOutputSchema,
  wireTargetedGleaningOutputSchema,
  type ExtractionOutput,
  type TolerantWireExtractionOutput,
} from "./contracts";
import {
  Historian,
  projectReviewedIdentityCardContext,
} from "./historian";
import {
  firstOccurrenceUniqueQuote,
  hasUniqueExactEvidence,
  locateExactEvidenceSpan,
} from "./evidence";
import {
  chatModelIdentity,
  isRetryableModelFailure,
  structuredChat,
  structuredOutputProtocolVersion,
} from "./ollama";
import {
  chapterCoverageManifestSchema,
  completedCoverageWorkItem,
  inventoryDeterministicMentions,
  normalizeMention,
  reconcileMentionCoverage,
  selectReferentCoverageGaps,
  selectTargetedCoverageGaps,
  type CoverageWorkItem,
  type TargetedCoverageGap,
} from "./coverage";
import { inventoryTypedDesignationCandidates } from "./designations";
import {
  resolveInventoryEntities,
  type CurrentResolutionEntry,
  type ResolvedPriorReference,
  type ResolutionReviewAssignment,
} from "./identity-resolution";
import { reviewChapterAssignments, type ReviewedMentionBinding } from "./identity-review";
import { identityComparisonReviewEnabled } from "./identity-review-comparisons";
import { identityOwnsMentions, reviewExtractionComponents } from "./component-review";

const extractionContract = {
  entities:
    "array of {candidateId, ref, preferredName, kind, nameKind, blockId, evidenceQuote}",
  aliases:
    "legacy compatibility only; return an empty array because every source designation must be emitted as its own entity candidate for identity review",
  observations:
    "array of {candidateId, entityRef, readerText, importance, epistemicStatus, blockId, evidenceQuote}",
  relationships:
    "array of {candidateId, subjectRef, predicate, objectRef, durability, readerText, importance, epistemicStatus, blockId, evidenceQuote}",
  details:
    "array of {candidateId, subjectRef, relatedRef, detailKind, position, amount, unit, readerText, importance, epistemicStatus, blockId, evidenceQuote}",
} as const;
const extractionCacheDirectory = new URL(
  "../../../../.data/ingest-cache/",
  import.meta.url,
);
export const extractionTargetCharacters = 6_000;
export const extractionGenerationContract = {
  think: false,
  // Size the first attempt for the complete bounded response. Replaying an
  // undersized 8K attempt before every 16K attempt doubled prompt ingestion
  // and made budget exhaustion part of normal control flow.
  structuredOutputBudgets: [16_384],
  structuredRepairAttempts: 2,
  adaptiveTargetSplitDepth: 3,
} as const;
export const extractionProtocol = `
You are a strict JSON extraction function. Return only the top-level array keys
listed in outputContract. Never use ontology categories, entity kinds, prose
labels, or claim categories as object keys. Empty arrays are valid. Follow the
supplied outputContract exactly and omit no required field.
`.trim();

export const extractionPhaseTasks = {
  entities_aliases:
    "Extract source-local designation candidates from targetBlocks. Do not decide whether two designations identify the same object or whether either is already known; a dedicated tool-grounded identity review owns those decisions. Emit every source-attested designation as its own entity candidate with its own new: ref, including a vague relational description followed by a name, a short form, a title, a persona, or another alternate designation. For example, 'Mara's father, Elias' produces independent candidates for 'Mara's father' and 'Elias'; aliases must remain empty. Use one admission rule: emit a candidate when the passage establishes a distinct, durable story or world referent and at least one useful supported fact can attach to it. This includes people known only through a stable relational designation such as Mara’s father or Mara’s younger sister, and distinctive contextual objects such as the notebook on Mara’s desk or a particular revolver. It also includes every explicitly named member of an enumeration — for example each named god in 'the seven orthodox gods: the A, the B, and the C' — as its own entity candidate with that name, even when the same name also appears as the object of a relationship. It excludes pronouns, non-referential ontology labels, undifferentiated classes and ad-hoc collectives such as 'the couple' or 'the siblings' (emit the individual members instead), body parts, transient seats or positions, conversational roles, room fragments, units or points of time and calendar terms, currency denominations, incidental quantities of a common substance or food, activities games or products named only in passing, references to the viewpoint character's pre-transmigration modern world such as the internet, and incidental objects with no useful fact. Classify each designation with nameKind: name only for a newly learned proper, personal, or official name; alias for a shortened or alternate name; title for a role, card, persona, honorific, or epithet; translation only for an explicit translation; and provisional for a stable relational or contextual heading used because no proper name is yet known. A descriptive predicate such as recent graduate, wounded man, or person with a headache is knowledge about a referent, never a designation. Suspicion that two people or things may be identical is a relationship, never an identity decision. contextOnlyBlocks are continuity context and cannot be cited. The entity kind is reader-visible knowledge: use unknown unless the local passage explicitly establishes the category or an ordinary form such as a named city or titled book makes it unambiguous. A name recited in a ritual does not by itself establish a deity, mythical figure, authority, or object of worship. A nation, kingdom, empire, or republic is a place; a Beyonder pathway or a Sequence persona such as Spectator or Sailor is a sequence or the bearer's identity, never a potion; a language or tongue is a language. Do not reuse currentChapterRegistry or priorReferences. Every candidate has a unique candidateId and an exact contiguous quote from its target block.",
  entities_recall:
    "Resolve every listed referentGap as bounded source-local recall work. Return exactly one gapResolution per gap: referent_proposed when your entities output contains a durable designation candidate accounting for the occurrence, or no_durable_referent when the occurrence is only sentence framing, a pronoun, an undifferentiated class or ad-hoc collective, a currency denomination, a calendar or time term, an incidental food or substance, a pre-transmigration modern-world reference, an incidental object with no useful fact, a transient position, or another non-topic. The deterministic gap strings are recall cues, never proof that a topic exists. Apply the same admission rule as primary inventory: a distinct durable referent with at least one useful supported fact gets a candidate. Recover named referents, relationally identified people, named places and organizations, documents, rituals, currencies, persistent distinctive objects, and every source-attested designation. Emit each designation as its own entity candidate and leave aliases empty; do not decide whether designations share an identity or are already known because the resolver and chapter review run afterward. Classify each designation: name for a proper, personal, or official name; alias for a shortened or alternate form; title for a role, card, persona, honorific, or epithet; translation for an explicit translation; and provisional for a stable relational or contextual heading used before a proper name is known. A descriptive predicate is not a designation. Suspected identity is a relationship, not an identity decision. contextOnlyBlocks cannot be cited. Use unknown rather than inventing a kind, except that a nation or kingdom is a place, a Sequence persona is a sequence, and a language is a language. Every candidate gets its own new: ref, unique candidateId, and exact contiguous target-block quote.",
  observations:
    "Extract only atomic reader-facing observations from targetBlocks. For every registry topic, enumerate each distinct durable source-stated property separately; an adjective inside a named noun phrase can establish form or material, and format, script, appearance, classification, purpose, and stable condition are separate claims. Do not treat an acquisition or other relationship claim as covering those attributes. Prefer durable reader knowledge over transient scene choreography. Do not create entities, aliases, relationships, or structured details. contextOnlyBlocks cannot be cited. Every entityRef must be an exact ref from currentChapterRegistry. priorReferences only annotate which registryRef continues a prior-corpus object; no other priorReferences field is selectable as a claim ref. readerText must be a concise, self-contained natural-language proposition that names its subject, explains the locally established relevance, and preserves uncertainty; never return a dangling quote fragment, pronoun-dependent clause, compound list of unrelated facts, or commentary about what the text establishes, calls, or refers to. Every candidate has a unique candidateId and an exact contiguous quote from its target block.",
  relationships_details:
    "Extract only atomic relationships and structured details from targetBlocks. Do not create entities, aliases, or general observations. contextOnlyBlocks cannot be cited. Every subjectRef, objectRef, and relatedRef must be an exact ref from currentChapterRegistry. priorReferences only annotate which registryRef continues a prior-corpus object; no other priorReferences field is selectable as a claim ref. A relationship is valid only when the local passage actually asserts the predicate between those exact two endpoints; co-occurrence or a place name inside a description is not a relationship to the whole place. Explicit kinship, membership, employment, residence, ownership, education, and organizational-role statements are relationships and must not be omitted merely because another phase can express them as observations. Resolve a local pronoun or possessive to a registry entity only when the target passage makes the referent unambiguous; an apposition such as 'his elder brother, Benson' supports a Benson-to-viewpoint-character kinship edge. For example, an apartment being in a city does not mean its landlord owns the city. When the passage says one entity caused another to relate to a third — 'A made/forced/caused/had B <verb> C' — do not fuse the matrix verb (made, forced, caused, had, let) into the predicate; emit the embedded relationship between the two real endpoints (B <verb> C, e.g. an empire that was made to bow to a republic becomes empire bowed_to republic) and name the causer in readerText only. Never fill an endpoint with a registry entity that is not the actual participant: when the true endpoint is an undifferentiated class such as 'several nations' rather than a specific registry topic, omit the edge and leave the fact to an observation. When a character asks, suspects, guesses, or claims that two entities may be identical, use the exact predicate same_identity_as with the matching uncertain epistemicStatus and uncertainty in readerText; never turn it into an alias or confirmed identity. When the current source explicitly confirms that two already separate registry objects are one identity, use same_identity_as with confirmed epistemicStatus. Such topics remain separate but connected until source evidence confirms identity. readerText must be a concise, self-contained natural-language proposition that names the relevant subject and explains its locally established role; never return a dangling quote fragment, pronoun-dependent clause, or commentary about what the text establishes, calls, or refers to. Express a supported same-name relationship naturally, for example 'Technical School is another name for Tingen Technical School.' Every candidate has a unique candidateId and an exact contiguous quote from its target block. All nullable fields must be present. Label every relationship's durability: durable for a state or standing relation that outlasts the scene (kinship, membership, employment, residence, ownership, location, capability, identity); episodic for a one-off action, motion, perception, speech act, or momentary emotion (saw, walked_to, asked_question_to, regretted). An episodic event is better expressed as an observation on the actor; when emitted as a relationship it must still carry durability episodic.",
  claim_recall:
    "Perform one independent, bounded completeness pass over every targetBlock. Compare the source against existingClaims and return only missing durable atomic reader knowledge about registry topics. This is proposition recall, not mention coverage: inspect every sentence even when every name is already covered. Recover stable descriptions, form or appearance, acquisition and ownership context, named relationships, and explicit links between registry topics. A single passage can support several distinct atomic facts; one existing claim never covers other propositions in the same sentence or paragraph. Prefer explicit relationships when the source connects two registry topics. Do not duplicate an existing adequately evidenced claim, create entities or aliases, narrate transient scene choreography, summarize the whole scene, or use outside knowledge. Every reference must be an exact currentChapterRegistry ref. priorReferences is provenance context keyed by registryRef, not an additional reference namespace. Each candidate needs a unique candidateId and one exact contiguous evidenceQuote from its target block. The quote may span adjacent sentences within that block when all are needed, but never splice text with ellipses. The quote itself must support every asserted action, relation, attribute, amount, location, and certainty; neighboring blocks may only resolve a pronoun or shortened designation. All nullable detail fields must be present. Empty arrays are valid only when no durable proposition is missing.",
  targeted_gleaning:
    "Perform one bounded claim-recall pass for the listed coverageGaps. Return exactly one gapResolution for every listed gap. Use claim_proposed when one or more output claims account for it; use no_material_claim only when the occurrence adds no durable reader knowledge, and explain that choice briefly. Each gap is a source designation strongly matched by trusted code to one or more frozen registry refs. A required unresolved_partial_designation must be accounted for by a supported claim when it conveys one. A known_entity_occurrence is best-effort recall work and may produce no claim when it is merely incidental; inspect it for missing claims even when existingClaims already contain a different fact from the same sentence. Existing claims are typed and include their exact evidence. A claim is not complete merely because its readerText sounds right: if its evidenceQuote does not itself support the asserted action, relation, or contextual attribute, recover a properly evidenced candidate. For example, found or discovered does not by itself support bought, purchased, or owns. An observation that mentions two registry topics is not an explicit graph edge: if the source states a durable relation and no equivalently detailed, adequately evidenced relationship claim is listed, emit the missing relationship even when an observation already paraphrases it. Do not duplicate an existing adequately evidenced claim of the same type. Inspect only targetBlocks and propose only missing atomic reader-facing observations, relationships, or structured details that materially explain what the passage says about or through that designation. Prefer an explicit relationship between two listed registry topics when the passage supplies one, such as a person buying a named book or a ritual being described in it. Do not create entities or aliases, summarize the scene, or use outside knowledge. Every reference must be an exact currentChapterRegistry ref. priorReferences is provenance context keyed by registryRef, not an additional reference namespace. Every candidate must have a unique candidateId and one exact contiguous evidenceQuote from its target block; it may span adjacent sentences in that block when both are needed, but never splice clauses with ellipses. Empty claim arrays are valid only when every corresponding gap is explicitly adjudicated no_material_claim. All nullable detail fields must be present.",
} as const;

// Replay-validated persona-adoption identity contract (3/3 unanimous on the
// real ch6 Fool and ch7 Hanged Man adoption scenes with byte-proven production
// packets; epithet and card-enumeration controls clean). Teaches that an
// in-scene adoption IS the confirmation same_identity_as requires, and bans the
// invented predicates (has_designation) that made adopted personas invisible to
// the reader identity union. Gated by EXTRACT_PERSONA_IDENTITY_CONTRACT.
const personaAdoptionSentence =
  "An in-scene adoption is such a confirmation: when a person adopts, is assigned, or thereafter answers to a code name, card name, title, or persona — call me X, my designation shall be X, you shall be X — emit same_identity_as with confirmed epistemicStatus between that person and the adopted designation's registry topic, and never spell identity as has_designation, is_known_as, or another invented predicate. A description, reputation, or epithet — the mysterious man, a veteran, the one they call the Grey Fox — is not an adoption; it never supports confirmed same_identity_as, and a card or title merely read out, listed, or displayed is not adopted by anyone.";
const personaAnchorSentence =
  "When the current source explicitly confirms that two already separate registry objects are one identity, use same_identity_as with confirmed epistemicStatus.";
export const relationshipsDetailsPersonaTask =
  extractionPhaseTasks.relationships_details.replace(
    personaAnchorSentence,
    `${personaAnchorSentence} ${personaAdoptionSentence}`,
  );

// ---------------------------------------------------------------------------
// Extraction task-string contract symmetry (EXTRACT_CONTRACT_SYMMETRY,
// default ON; "0" restores every task string byte-identically, pinned by
// extract-contract-symmetry.test.ts against the frozen copies in
// extract-contract-symmetry.frozen.json). The 2026-08 contract audit found
// each guard clause below present in exactly one sibling task while the
// recall claim channels emitting the same claim shapes lacked it; ch3
// published misbound Melissa observations (facts about Melissa bound to
// Klein/Benson/mother refs) partly through the unguarded
// claim_recall/targeted_gleaning lanes. Every clause below is a SEPARATE
// spliced or appended sentence applied in its own statement, so a future
// per-clause bisection removes exactly one line. Wording mirrors the
// validated sibling clauses or the audit's suggested texts; no new styles.
//
// SCOPE PRUNED BY THE 2026-08 REPLAY BATTERY: this flag now touches ONLY
// claim_recall and targeted_gleaning, whose clause sets passed their ch5
// enumeration controls 3/3 in both lanes. The observations,
// relationships_details, and entities_recall splices originally shipped here
// were REVERTED to production bytes after the battery: the observations
// binding-clause arm FAILED 3/3 (with the referent absent from the registry
// the model rebinds rather than omits — the forced entityRef enum plus recall
// pressure defeats the omission instruction; the counterfactual arm with the
// referent's handle present had ZERO misbindings, so registry presence is the
// load-bearing fix), and the observations sufficiency/span clauses caused
// multi-fact row CONSOLIDATION (-31% gross count, an atomicity regression)
// plus a nondeterministic control flip on the transmigration-suspicion row.
//
// TODO(conjoined-participant distribution): "one predicate asserted of 'A and
// B' yields one atomic claim per named participant" is a UNIFORM gap across
// all claim tasks (not a sibling asymmetry) and needs its own validated
// design and replay battery before any wording ships; deliberately NOT part
// of this symmetry flag.

/**
 * Guarded exact-anchor replacement. A silent no-op or double splice would
 * ship a task string missing (or duplicating) a validated clause, so a
 * missing or ambiguous anchor throws at module load, where any test or
 * import immediately surfaces it.
 */
function replaceTaskSentence(
  task: string,
  anchor: string,
  replacement: string,
): string {
  const first = task.indexOf(anchor);
  if (first === -1 || first !== task.lastIndexOf(anchor)) {
    throw new Error(
      `EXTRACT_CONTRACT_SYMMETRY_ANCHOR_${first === -1 ? "MISSING" : "AMBIGUOUS"}: ${anchor.slice(0, 72)}`,
    );
  }
  return task.replace(anchor, replacement);
}
function spliceAfterSentence(
  task: string,
  anchor: string,
  sentence: string,
): string {
  return replaceTaskSentence(task, anchor, `${anchor} ${sentence}`);
}

// Tier 1 (evidence-backed) clauses.
//
// pronoun/possessive binding: the fact attaches to the entity it is ABOUT.
// Phrased around the proposition's subject-of-fact rather than the sentence's
// grammatical subject, so legitimate rows like the ch2 "Zhou suspects the
// ritual requires..." observation bound to the ritual do not flip.
const recallBindingClause =
  "When a sentence's subject is a pronoun or possessive, first resolve it: the claim's entityRef or subjectRef must be the registry entity the proposition is about, chosen only when the passage makes the referent unambiguous — a fact stated about 'Melissa's bag' belongs to Melissa (or the bag's topic), never to whoever is speaking or observing. When the entity a fact is about is ambiguous or has no registry ref, omit the candidate rather than bind a different entity.";
const gleaningBindingGapSentence =
  "A gap on a designation never licenses attaching another referent's fact to it: if the only recoverable proposition belongs to a different registry entity, bind it to that entity and adjudicate the gap no_material_claim rather than misbinding.";
// "actual participant" endpoint wording extended to structured-detail
// subjectRef/relatedRef (the sibling endpoint sentence is worded for edges
// only, leaving detail endpoints unconstrained — ch3 7befc3e6 bound the
// seven-gods list to the brass revolver).
const detailParticipantClause =
  "A structured detail's subjectRef and relatedRef obey the same participant rule: each must be an actual participant in the stated fact, never a nearby speaker, observer, or merely co-occurring registry topic; when the true participant has no registry ref, omit the detail rather than bind a different entity.";
// readerText self-containment for the recall channels (audit's suggested
// text, condensed from the observations sibling sentence).
const recallSelfContainmentClause =
  "readerText must be a concise, self-contained natural-language proposition that names its subject and preserves uncertainty; never return a dangling quote fragment, pronoun-dependent clause, compound list of unrelated facts, or commentary about what the text establishes, calls, or refers to.";
// suspected-identity: mirrored VERBATIM from relationships_details (the
// symmetry test asserts the mirror stays byte-identical to the sibling's
// sentence).
const suspectedIdentityClause =
  "When a character asks, suspects, guesses, or claims that two entities may be identical, use the exact predicate same_identity_as with the matching uncertain epistemicStatus and uncertainty in readerText; never turn it into an alias or confirmed identity.";
// persona-adoption contract mirrored into the recall channels: the sibling's
// confirmed-identity anchor sentence, the replay-validated
// personaAdoptionSentence VERBATIM, and the sibling's closing
// separate-but-connected sentence. The original relationships_details splice
// keeps its own EXTRACT_PERSONA_IDENTITY_CONTRACT flag; these mirrors ride
// the symmetry flag.
const recallPersonaContractClause = `${personaAnchorSentence} ${personaAdoptionSentence} Such topics remain separate but connected until source evidence confirms identity.`;

// Tier 2 (principled mirror) clauses.
//
// durability definitions: mirrored VERBATIM from relationships_details, whose
// wire schema otherwise defaults recall-phase relationships to durable and
// makes the episodic-demotion guard unreachable.
const durabilityDefinitionsClause =
  "Label every relationship's durability: durable for a state or standing relation that outlasts the scene (kinship, membership, employment, residence, ownership, location, capability, identity); episodic for a one-off action, motion, perception, speech act, or momentary emotion (saw, walked_to, asked_question_to, regretted). An episodic event is better expressed as an observation on the actor; when emitted as a relationship it must still carry durability episodic.";
const recallEpistemicUncertaintyClause =
  "readerText and epistemicStatus must preserve the source's certainty: a guess, rumor, question, or single character's claim keeps its uncertain phrasing and the matching epistemicStatus; the quote must support the asserted certainty; never restate speculation as settled fact.";
// undifferentiated-class endpoint guard, with the ending adapted for phases
// that can emit the observation themselves ("express the fact as an
// observation" instead of "leave the fact to an observation").
const recallEndpointGuardClause =
  "Never fill an endpoint with a registry entity that is not the actual participant: when the true endpoint is an undifferentiated class such as 'several nations' rather than a specific registry topic, omit the edge and express the fact as an observation on the real subject.";
const gleaningEndpointGapSentence =
  "A gap on a name inside a class phrase may be adjudicated no_material_claim when the passage asserts nothing about that specific topic.";
// cause-fusion guard (audit text: adds let/ordered/compelled, the spellings
// the mechanical matrixFusedPredicatePattern backstop misses).
const recallCauseFusionClause =
  "When the passage says one entity caused another to relate to a third — 'A made/forced/caused/had/let/ordered/compelled B <verb> C' — do not fuse the matrix verb into the predicate; emit the embedded relationship between the two real endpoints (B <verb> C) and name the causer in readerText only.";

// Insertion anchor: an existing full sentence shared by both recall task
// strings.
const recallPriorReferencesAnchor =
  "priorReferences is provenance context keyed by registryRef, not an additional reference namespace.";

// claim_recall: binding follows the reference-namespace sentence; the
// remaining mirrors append in contract order — readerText contracts first
// (self-containment, uncertainty), then the identity contract (suspected,
// persona), then the relationship guards (endpoint, detail participant,
// cause fusion, durability).
let symmetricClaimRecall: string = extractionPhaseTasks.claim_recall;
symmetricClaimRecall = spliceAfterSentence(symmetricClaimRecall, recallPriorReferencesAnchor, recallBindingClause);
symmetricClaimRecall = `${symmetricClaimRecall} ${recallSelfContainmentClause}`;
symmetricClaimRecall = `${symmetricClaimRecall} ${recallEpistemicUncertaintyClause}`;
symmetricClaimRecall = `${symmetricClaimRecall} ${suspectedIdentityClause}`;
symmetricClaimRecall = `${symmetricClaimRecall} ${recallPersonaContractClause}`;
symmetricClaimRecall = `${symmetricClaimRecall} ${recallEndpointGuardClause}`;
symmetricClaimRecall = `${symmetricClaimRecall} ${detailParticipantClause}`;
symmetricClaimRecall = `${symmetricClaimRecall} ${recallCauseFusionClause}`;
symmetricClaimRecall = `${symmetricClaimRecall} ${durabilityDefinitionsClause}`;

// targeted_gleaning: identical mirrors, with the gleaning-specific gap
// adjuncts riding their parent clauses (one ranked clause each, so they
// bisect as a unit with them).
let symmetricTargetedGleaning: string = extractionPhaseTasks.targeted_gleaning;
symmetricTargetedGleaning = spliceAfterSentence(symmetricTargetedGleaning, recallPriorReferencesAnchor, `${recallBindingClause} ${gleaningBindingGapSentence}`);
symmetricTargetedGleaning = `${symmetricTargetedGleaning} ${recallSelfContainmentClause}`;
symmetricTargetedGleaning = `${symmetricTargetedGleaning} ${recallEpistemicUncertaintyClause}`;
symmetricTargetedGleaning = `${symmetricTargetedGleaning} ${suspectedIdentityClause}`;
symmetricTargetedGleaning = `${symmetricTargetedGleaning} ${recallPersonaContractClause}`;
symmetricTargetedGleaning = `${symmetricTargetedGleaning} ${recallEndpointGuardClause} ${gleaningEndpointGapSentence}`;
symmetricTargetedGleaning = `${symmetricTargetedGleaning} ${detailParticipantClause}`;
symmetricTargetedGleaning = `${symmetricTargetedGleaning} ${recallCauseFusionClause}`;
symmetricTargetedGleaning = `${symmetricTargetedGleaning} ${durabilityDefinitionsClause}`;

/**
 * Symmetry-arm task strings. Only the recall claim channels differ between
 * arms after the 2026-08 replay battery (recall clause sets exactly as
 * battery-tested, PASS 3/3 with controls):
 *
 * - entities_aliases is the donor sibling and was never spliced.
 * - entities_recall REVERTED to production bytes: the enumeration/ritual-kind
 *   mirrors were never separately replayed, and the proposal-without-candidate
 *   ch3 failure is now closed mechanically by the EXTRACT_RECALL_PROPOSAL_
 *   VERIFIED correspondence validation instead of prompt wording.
 * - observations REVERTED to production bytes: the battery FAILED the binding
 *   clause 3/3 (with the referent missing from the registry the model rebinds
 *   instead of omitting; with the referent's handle injected there were ZERO
 *   misbindings — registry presence is the load-bearing fix), and the
 *   sufficiency/span clauses consolidated multi-fact rows (-31% gross count)
 *   and flipped a control row nondeterministically. TODO(observations-demo
 *   distractor): the one untested prompt lever for the misbinding class is
 *   the audit's demo-level change — a two-person registry demonstration with
 *   a possessive block bound to the possessor — which needs its own replay
 *   battery before it ships.
 * - relationships_details REVERTED to production bytes (its splices rode the
 *   same unvalidated primary-phase arm).
 */
export const contractSymmetryPhaseTasks = {
  entities_aliases: extractionPhaseTasks.entities_aliases,
  entities_recall: extractionPhaseTasks.entities_recall,
  observations: extractionPhaseTasks.observations,
  relationships_details: extractionPhaseTasks.relationships_details,
  claim_recall: symmetricClaimRecall,
  targeted_gleaning: symmetricTargetedGleaning,
} as const;

/**
 * The applied symmetry clauses by name, for the symmetry test's exact-once
 * placement assertions and for a future per-clause bisection (each name maps
 * to exactly one composition statement above).
 */
export const contractSymmetryClauseTexts = {
  pronounPossessiveBindingRecall: recallBindingClause,
  pronounPossessiveBindingGleaningGap: gleaningBindingGapSentence,
  structuredDetailParticipant: detailParticipantClause,
  readerTextSelfContainmentRecall: recallSelfContainmentClause,
  suspectedIdentity: suspectedIdentityClause,
  personaAdoptionContractRecall: recallPersonaContractClause,
  durabilityDefinitions: durabilityDefinitionsClause,
  epistemicUncertaintyRecall: recallEpistemicUncertaintyClause,
  undifferentiatedClassEndpointRecall: recallEndpointGuardClause,
  undifferentiatedClassEndpointGleaningGap: gleaningEndpointGapSentence,
  causeFusionRecall: recallCauseFusionClause,
} as const;

/**
 * Task-string selection for one extraction phase under the layered task
 * flags. Pure string selection, no judgment: EXTRACT_CONTRACT_SYMMETRY "0"
 * restores every base string byte-identically (only the recall claim
 * channels differ between arms), and the relationships_details persona
 * splice keeps its own independent EXTRACT_PERSONA_IDENTITY_CONTRACT flag.
 */
export function extractionTaskForPhase(
  phase: keyof typeof extractionPhaseTasks,
  config: {
    EXTRACT_CONTRACT_SYMMETRY?: "0" | "1";
    EXTRACT_PERSONA_IDENTITY_CONTRACT?: "0" | "1";
  },
): string {
  if (
    phase === "relationships_details" &&
    config.EXTRACT_PERSONA_IDENTITY_CONTRACT !== "0"
  ) {
    return relationshipsDetailsPersonaTask;
  }
  return config.EXTRACT_CONTRACT_SYMMETRY !== "0"
    ? contractSymmetryPhaseTasks[phase]
    : extractionPhaseTasks[phase];
}

export function isAdaptiveExtractionFailure(error: unknown) {
  return (
    error instanceof Error &&
    error.message === "OLLAMA_STRUCTURED_OUTPUT_BUDGET_EXHAUSTED"
  );
}

/**
 * EXTRACT_SPLIT_BEFORE_RETRY (default on): an output-budget stop that still
 * has a fallback (a larger budget or a target split) is not re-rolled; the
 * fallback is cheaper. At temperature 0 a re-roll repeats the stop byte for
 * byte (Chapter 3, December 3: four 16,384-token stops, then the split
 * succeeded). Without a fallback the stop keeps its whole-operation retries.
 * Undefined keeps the default retry classifier.
 */
export function extractionBudgetRetryPolicy(
  config: Pick<IngestionConfig, "EXTRACT_SPLIT_BEFORE_RETRY">,
  budgetHasFallback: boolean,
) {
  if (!budgetHasFallback || config.EXTRACT_SPLIT_BEFORE_RETRY === "0") {
    return undefined;
  }
  return (error: unknown) =>
    !isAdaptiveExtractionFailure(error) && isRetryableModelFailure(error);
}

// A terminal EXTRACT_PHASE_<PHASE>:<reason> whose reason is a structured-output
// failure the model could not be coaxed past (bad/unrecoverable JSON, residual
// shape mismatch, repair/budget exhaustion). Only EXTRACT_FAIL_CLOSED=0 turns
// these into an empty pass. A transport fault or a programming bug
// does NOT match, so it still propagates and is not silently masked.
const degradableExtractionReasonPattern =
  /_(?:JSON_INVALID|SCHEMA_INVALID|REPAIR_EXHAUSTED|RESPONSE_EMPTY|RESPONSE_INVALID|OUTPUT_BUDGET_EXHAUSTED)(?::|$)/u;
export function isDegradableExtractionFailure(code: string): boolean {
  return (
    code.startsWith("EXTRACT_PHASE_") &&
    degradableExtractionReasonPattern.test(code)
  );
}


export async function getExtractionProposalPipelineFingerprint() {
  return moduleSourceFingerprint(import.meta.url);
}

export async function getExtractionPipelineFingerprint() {
  const fingerprints = await Promise.all([
    getExtractionProposalPipelineFingerprint(),
    moduleSourceFingerprint(
      new URL("./component-review.ts", import.meta.url),
    ),
    moduleSourceFingerprint(
      new URL("./identity-review.ts", import.meta.url),
    ),
    moduleSourceFingerprint(new URL("./identity-review-naming.ts", import.meta.url)),
  ]);
  return sha256(fingerprints.join("\0"));
}

function serializedCharacters(value: unknown) {
  return JSON.stringify(value)?.length ?? 0;
}

export function extractionPacketComponentCharacters(
  requestPacket: unknown,
) {
  if (
    !requestPacket ||
    typeof requestPacket !== "object" ||
    Array.isArray(requestPacket)
  ) {
    return { requestPacket: serializedCharacters(requestPacket) };
  }
  return Object.fromEntries(
    Object.entries(requestPacket as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, value]) => [key, serializedCharacters(value)]),
  );
}

export function filterPriorReferencesForBlocks<
  Reference extends { blockId: string },
>(
  references: readonly Reference[],
  blocks: readonly { id: string }[],
) {
  const blockIds = new Set(blocks.map((block) => block.id));
  return references.filter((reference) =>
    blockIds.has(reference.blockId),
  );
}

async function cachedPhaseExtraction<Output>(
  config: IngestionConfig,
  phase: string,
  requestPacket: unknown,
  cacheSchema: z.ZodType<Output>,
  formatSchema: z.ZodType<unknown>,
  promptContext: Record<string, unknown>,
  generationContract: unknown,
  extract: () => Promise<Output>,
) {
  const cached = await cachedJsonArtifact({
    directory: extractionCacheDirectory,
    key: {
      phase,
      // Proposal generation and terminal component review have independent
      // caches and contracts. A reviewer-only correction must not discard
      // completed, valid proposal packets before that reviewer runs again.
      compilerFingerprint:
        await getExtractionProposalPipelineFingerprint(),
      structuredOutputProtocolVersion,
      model: chatModelIdentity(config).cacheTag,
      promptContext,
      // cacheSchema is the tolerant PARSE schema, which now carries
      // preprocess/transform wrappers (schema-tolerance primitives) that Zod
      // cannot render to JSON Schema. Represent the unrepresentable parts as {}
      // for the cache key; the surrounding structure and the compiler
      // fingerprint still invalidate the cache on any real schema change.
      responseSchema: z.toJSONSchema(cacheSchema, { unrepresentable: "any" }),
      formatSchema: z.toJSONSchema(formatSchema),
      generation: generationContract,
      scopeInventoryRefs: config.EXTRACT_SCOPED_INVENTORY_REFS !== "0",
      failClosed: config.EXTRACT_FAIL_CLOSED !== "0",
      requestPacket,
    },
    schema: cacheSchema,
    generate: extract,
  });
  process.stdout.write(
    `${JSON.stringify({
      stage: "prompt_composition",
      phase,
      cacheHit: cached.cacheHit,
      staticCharacters: {
        ...extractionPacketComponentCharacters(promptContext),
        responseSchema: serializedCharacters(
          z.toJSONSchema(cacheSchema, { unrepresentable: "any" }),
        ),
        formatSchema: serializedCharacters(
          z.toJSONSchema(formatSchema),
        ),
      },
      packetCharacters:
        extractionPacketComponentCharacters(requestPacket),
    })}\n`,
  );
  return { output: cached.value, cacheHit: cached.cacheHit };
}

type ExtractionPhaseSchemaContract<Output> =
  | {
      tolerantSchema: z.ZodType<Output>;
      wireSchema: z.ZodType<unknown>;
      schemasForPacket?: never;
    }
  | {
      tolerantSchema?: never;
      wireSchema?: never;
      schemasForPacket: (
        packet: Record<string, unknown>,
      ) => {
        tolerantSchema: z.ZodType<Output>;
        wireSchema: z.ZodType<unknown>;
      };
    };

export function gapResolutionIdsAreComplete(
  expectedIds: readonly string[],
  actualIds: readonly string[],
) {
  return (
    actualIds.length === expectedIds.length &&
    new Set(actualIds).size === expectedIds.length &&
    expectedIds.every((gapId) => actualIds.includes(gapId))
  );
}

export function withExactGapResolutionIds<
  Schema extends z.ZodObject,
>(
  schema: Schema,
  expectedIds: readonly string[],
) {
  const uniqueIds = [...new Set(expectedIds)];
  const gapIdSchema: z.ZodType =
    uniqueIds.length > 0
      ? z.enum(uniqueIds as [string, ...string[]])
      : z.string();
  const gapResolutionArray = schema.shape
    .gapResolutions as z.ZodArray<z.ZodObject>;
  const visibleSchema = schema.safeExtend({
    gapResolutions: z
      .array(
        gapResolutionArray.element.extend({
          gapId: gapIdSchema,
        }),
      )
      .length(expectedIds.length),
  });
  return visibleSchema.superRefine((output, context) => {
    if (
      gapResolutionIdsAreComplete(
        expectedIds,
        (
          output as {
            gapResolutions: Array<{ gapId: string }>;
          }
        ).gapResolutions.map(
          (resolution: { gapId: string }) => resolution.gapId,
        ),
      )
    ) {
      return;
    }
    context.addIssue({
      code: "custom",
      path: ["gapResolutions"],
      message:
        "Return exactly one gap resolution for every supplied gapId and no others.",
    });
  }) as unknown as Schema;
}

type SourceLocalAliasOutput = {
  entities: Array<{ candidateId: string; ref: string }>;
  aliases: Array<{ entityRef: string }>;
};

/**
 * Legacy inventory aliases may point only at an entity emitted in the same
 * source-local packet. This is a protocol check, not an identity decision.
 */
export function sourceLocalAliasTargetsAreSupplied(
  output: SourceLocalAliasOutput,
) {
  const supplied = new Set(
    output.entities.flatMap((entity) => [
      entity.ref,
      entity.candidateId,
    ]),
  );
  return output.aliases.every((alias) =>
    supplied.has(alias.entityRef),
  );
}

function withExactSourceLocalAliasTargets<
  Output extends SourceLocalAliasOutput,
>(schema: z.ZodType<Output>) {
  return schema.superRefine((output, context) => {
    if (sourceLocalAliasTargetsAreSupplied(output)) return;
    context.addIssue({
      code: "custom",
      path: ["aliases"],
      message:
        "Every alias entityRef must exactly match an entity ref or candidateId emitted in this packet.",
    });
  });
}

function packetGapIds(
  packet: Record<string, unknown>,
  worklistKey: "referentGaps" | "coverageGaps",
) {
  return z
    .array(z.object({ gapId: z.string().min(1) }))
    .parse(packet[worklistKey])
    .map((gap) => gap.gapId);
}

// ---------------------------------------------------------------------------
// Recall-proposal correspondence TELEMETRY (EXTRACT_RECALL_PROPOSAL_VERIFIED;
// "0" silences it). DEMOTED from wire-schema enforcement by the 2026-08
// replay battery: enforcement failed its battery 0/3 — over-captured
// sentence-initial census gap strings ("When Zhou Mingrui", "Regarding the
// Loen Kingdom") can never be accounted by a well-formed candidate, the model
// measurably never takes the no_durable_referent escape on them, so the
// repair ladder exhausted terminally and the whole recall pass degraded to
// empty, losing REAL candidates — strictly worse than production. The
// byte-proven ch3 cache also contradicts the enforcement premise: both ch3
// recall responses DID emit a well-formed Melissa candidate; her registry
// absence was caused downstream by two deterministic drops now gated by
// EXTRACT_EVIDENCE_FIRST_OCCURRENCE and EXTRACT_REF_COLLISION_KEEP_VALID.
// The correspondence predicate survives as post-parse observability only: it
// runs on the ACCEPTED (already parsed and schema-validated) recall output,
// logs one {stage:"recall_proposal_unaccounted"} line per referent_proposed
// gap no emitted candidate accounts for mechanically, and never fails
// validation, never repairs, never changes any output.

interface RecallProposalGapMention {
  gapId: string;
  exactText: string;
}

const readCandidateString = (
  candidate: unknown,
  key: string,
): string | null => {
  if (candidate === null || typeof candidate !== "object") return null;
  const value = (candidate as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
};

/**
 * One record per referent_proposed resolution whose gap no emitted candidate
 * accounts for mechanically: an entity whose normalized preferredName (or an
 * alias row whose normalized name) exactly equals the gap's normalized
 * mention text, or an entity whose normalized evidenceQuote contains the
 * normalized mention text on token boundaries. Defensive reads because this
 * runs on the tolerant parse output, whose item fields the model may have
 * mistyped; an unreadable field simply cannot prove correspondence.
 */
export function unaccountedReferentProposals(
  output: unknown,
  gaps: readonly RecallProposalGapMention[],
): Array<{ gapId: string; mentionText: string }> {
  if (output === null || typeof output !== "object") return [];
  const shaped = output as {
    entities?: unknown;
    aliases?: unknown;
    gapResolutions?: unknown;
  };
  const entities = Array.isArray(shaped.entities) ? shaped.entities : [];
  const aliases = Array.isArray(shaped.aliases) ? shaped.aliases : [];
  const resolutions = Array.isArray(shaped.gapResolutions)
    ? shaped.gapResolutions
    : [];
  const gapsById = new Map(gaps.map((gap) => [gap.gapId, gap]));
  const accountedFor = (normalizedMention: string) => {
    // Nothing mechanical to compare: never fail a gap this boundary cannot
    // judge.
    if (!normalizedMention) return true;
    for (const entity of entities) {
      const preferredName = readCandidateString(entity, "preferredName");
      if (
        preferredName !== null &&
        normalizeMention(preferredName) === normalizedMention
      ) {
        return true;
      }
      const evidenceQuote = readCandidateString(entity, "evidenceQuote");
      if (
        evidenceQuote !== null &&
        ` ${normalizeMention(evidenceQuote)} `.includes(
          ` ${normalizedMention} `,
        )
      ) {
        return true;
      }
    }
    for (const alias of aliases) {
      const name = readCandidateString(alias, "name");
      if (name !== null && normalizeMention(name) === normalizedMention) {
        return true;
      }
    }
    return false;
  };
  const unaccounted: Array<{ gapId: string; mentionText: string }> = [];
  for (const resolution of resolutions) {
    if (
      readCandidateString(resolution, "disposition") !== "referent_proposed"
    ) {
      continue;
    }
    const gapId = readCandidateString(resolution, "gapId");
    if (gapId === null) continue;
    const gap = gapsById.get(gapId);
    // Unknown gapIds are withExactGapResolutionIds' contract, not this one's.
    if (!gap) continue;
    if (accountedFor(normalizeMention(gap.exactText))) continue;
    unaccounted.push({ gapId: gap.gapId, mentionText: gap.exactText });
  }
  return unaccounted;
}

/**
 * TELEMETRY ONLY (EXTRACT_RECALL_PROPOSAL_VERIFIED; "0" silences it): one
 * {stage:"recall_proposal_unaccounted"} log line per referent_proposed gap
 * the accepted recall output does not account for mechanically. Runs
 * post-parse on the merged chunk output; never throws, never repairs, never
 * changes any output.
 */
export function reportUnaccountedRecallProposals(
  config: { EXTRACT_RECALL_PROPOSAL_VERIFIED?: "0" | "1" },
  context: { chapter: number; window: number },
  output: unknown,
  gaps: readonly RecallProposalGapMention[],
): void {
  if (config.EXTRACT_RECALL_PROPOSAL_VERIFIED === "0") return;
  for (const { gapId, mentionText } of unaccountedReferentProposals(
    output,
    gaps,
  )) {
    console.error(
      JSON.stringify({
        stage: "recall_proposal_unaccounted",
        chapter: context.chapter,
        window: context.window,
        gapId,
        mentionText,
      }),
    );
  }
}

type ClaimReferenceOutput = {
  observations?: Array<{ entityRef: string }>;
  relationships?: Array<{
    subjectRef: string;
    objectRef: string;
  }>;
  details?: Array<{
    subjectRef: string;
    relatedRef: string | null;
  }>;
};

export function claimReferencesAreSupplied(
  output: ClaimReferenceOutput,
  suppliedReferences: readonly string[],
) {
  const supplied = new Set(suppliedReferences);
  const used = [
    ...(output.observations ?? []).map(
      (observation) => observation.entityRef,
    ),
    ...(output.relationships ?? []).flatMap((relationship) => [
      relationship.subjectRef,
      relationship.objectRef,
    ]),
    ...(output.details ?? []).flatMap((detail) => [
      detail.subjectRef,
      ...(detail.relatedRef === null ? [] : [detail.relatedRef]),
    ]),
  ];
  return used.every((reference) => supplied.has(reference));
}

function packetClaimReferences(packet: Record<string, unknown>) {
  const registry = z
    .array(z.object({ ref: z.string().min(1) }))
    .parse(packet.currentChapterRegistry);
  return [...new Set(registry.map((entry) => entry.ref))];
}

export function withExactClaimReferences<
  Schema extends z.ZodObject,
>(
  schema: Schema,
  suppliedReferences: readonly string[],
) {
  const uniqueReferences = [...new Set(suppliedReferences)];
  const referenceSchema: z.ZodType =
    uniqueReferences.length > 0
      ? z.enum(
          uniqueReferences as [string, ...string[]],
        )
      : z.string();
  const claimArray = <Element extends z.ZodType>(
    element: Element,
  ) =>
    uniqueReferences.length > 0
      ? z.array(element)
      : z.array(element).length(0);
  const overrides: Record<string, z.ZodType> = {};
  if ("observations" in schema.shape) {
    overrides.observations = claimArray(
      wireExtractionOutputSchema.shape.observations.element.extend({
        entityRef: referenceSchema,
      }),
    );
  }
  if ("relationships" in schema.shape) {
    overrides.relationships = claimArray(
      wireExtractionOutputSchema.shape.relationships.element.extend({
        subjectRef: referenceSchema,
        objectRef: referenceSchema,
      }),
    );
  }
  if ("details" in schema.shape) {
    overrides.details = claimArray(
      wireExtractionOutputSchema.shape.details.element.extend({
        subjectRef: referenceSchema,
        relatedRef: referenceSchema.nullable(),
      }),
    );
  }
  return schema.safeExtend(overrides) as unknown as Schema;
}

function normalizedToken(value: string) {
  return value.trim().toLocaleLowerCase().replace(/[\s-]+/g, "_");
}

function normalizedClaimIdentityText(value: string) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();
}

function uniqueClaimsBy<T>(
  values: readonly T[],
  identity: (value: T) => string,
) {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = identity(value);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Collapse repeated realizations of the same validated, same-chapter claim
 * after every extraction pass has run. Candidate IDs identify model attempts;
 * they are deliberately not claim identity.
 */
export function deduplicateValidatedClaims(
  output: ExtractionOutput,
  resolveReference: (reference: string) => string | undefined = () =>
    undefined,
  preserveReviewedDesignations = false,
) {
  const referenceIdentity = (reference: string) =>
    resolveReference(reference) ?? reference;
  const text = (value: string | null) =>
    value === null ? "" : normalizedClaimIdentityText(value);
  return extractionOutputSchema.parse({
    entities: output.entities,
    aliases: preserveReviewedDesignations ? output.aliases : uniqueClaimsBy(
      output.aliases,
      (claim) =>
        `${referenceIdentity(claim.entityRef)}\0${claim.nameKind}\0${text(claim.name)}`,
    ),
    observations: uniqueClaimsBy(
      output.observations,
      (claim) =>
        `${referenceIdentity(claim.entityRef)}\0${claim.epistemicStatus}\0${text(claim.readerText)}`,
    ),
    relationships: uniqueClaimsBy(
      output.relationships,
      (claim) =>
        `${referenceIdentity(claim.subjectRef)}\0${text(claim.predicate)}\0${referenceIdentity(claim.objectRef)}\0${claim.epistemicStatus}\0${text(claim.readerText)}`,
    ),
    details: uniqueClaimsBy(
      output.details,
      (claim) =>
        `${referenceIdentity(claim.subjectRef)}\0${referenceIdentity(claim.relatedRef ?? "")}\0${claim.detailKind}\0${claim.position ?? ""}\0${text(claim.amount)}\0${text(claim.unit)}\0${claim.epistemicStatus}\0${text(claim.readerText)}`,
    ),
  });
}

export function remapExtractionReferences(
  output: ExtractionOutput,
  referenceMap: ReadonlyMap<string, string>,
): ExtractionOutput {
  const remap = (reference: string) =>
    referenceMap.get(reference) ?? reference;
  return extractionOutputSchema.parse({
    entities: output.entities,
    aliases: output.aliases.map((alias) => ({
      ...alias,
      entityRef: remap(alias.entityRef),
    })),
    observations: output.observations.map((observation) => ({
      ...observation,
      entityRef: remap(observation.entityRef),
    })),
    relationships: output.relationships.map((relationship) => ({
      ...relationship,
      subjectRef: remap(relationship.subjectRef),
      objectRef: remap(relationship.objectRef),
    })),
    details: output.details.map((detail) => ({
      ...detail,
      subjectRef: remap(detail.subjectRef),
      relatedRef: detail.relatedRef
        ? remap(detail.relatedRef)
        : null,
    })),
  });
}

export function buildChapterObjectRegistry(
  output: Pick<ExtractionOutput, "entities" | "aliases">,
  blocks: readonly SourceBlock[],
  knownObjects: readonly {
    ref: string;
    preferredName: string;
    kind?: string;
    nameKind?: ResolvedPriorReference["knownNameKind"];
  }[] = [],
  mentionBindings: readonly ReviewedMentionBinding[] = [],
) {
  const blockOrder = new Map(
    blocks.map((block) => [block.id, block.order]),
  );
  const blockText = new Map(
    blocks.map((block) => [block.id, block.text]),
  );
  type Designation = {
    text: string;
    nameKind: string;
    blockId: string | null;
    evidenceQuote: string;
    candidateId: string;
  };
  const designationsByRef = new Map<string, Designation[]>();
  const kindByRef = new Map<string, string>();
  const append = (ref: string, designation: Designation) => {
    const values = designationsByRef.get(ref) ?? [];
    values.push(designation);
    designationsByRef.set(ref, values);
  };
  for (const [index, object] of knownObjects.entries()) {
    kindByRef.set(object.ref, object.kind ?? "prior-known");
    append(object.ref, {
      text: object.preferredName,
      nameKind: object.nameKind ?? "provisional",
      blockId: null,
      evidenceQuote: "",
      candidateId: `known-object:${index}`,
    });
  }
  for (const entity of output.entities) {
    kindByRef.set(entity.ref, entity.kind);
    append(entity.ref, {
      text: entity.preferredName,
      nameKind: entity.nameKind ?? "provisional",
      blockId: entity.blockId,
      evidenceQuote: entity.evidenceQuote,
      candidateId: entity.candidateId,
    });
  }
  for (const alias of output.aliases) {
    if (!kindByRef.has(alias.entityRef)) {
      kindByRef.set(alias.entityRef, "prior-known");
    }
    append(alias.entityRef, {
      text: alias.name,
      nameKind: alias.nameKind,
      blockId: alias.blockId,
      evidenceQuote: alias.evidenceQuote,
      candidateId: alias.candidateId,
    });
  }
  const compareSource = (left: Designation, right: Designation) =>
    (left.blockId === null
      ? -1
      : (blockOrder.get(left.blockId) ?? Number.MAX_SAFE_INTEGER)) -
      (right.blockId === null
        ? -1
        : (blockOrder.get(right.blockId) ??
          Number.MAX_SAFE_INTEGER)) ||
    (left.blockId === null
      ? -1
      : (blockText
          .get(left.blockId)
          ?.indexOf(left.evidenceQuote) ?? -1)) -
      (right.blockId === null
        ? -1
        : (blockText
            .get(right.blockId)
            ?.indexOf(right.evidenceQuote) ?? -1)) ||
    left.candidateId.localeCompare(right.candidateId);
  const firstSourceDesignation = (values: Designation[]) =>
    [...values]
      .filter((designation) => designation.blockId !== null)
      .sort(compareSource)[0] ??
    [...values].sort(compareSource)[0]!;
  const objectRefs = [...designationsByRef].sort(
    ([leftRef, leftDesignations], [rightRef, rightDesignations]) =>
      compareSource(
        firstSourceDesignation(leftDesignations),
        firstSourceDesignation(rightDesignations),
      ) || leftRef.localeCompare(rightRef),
  );
  const referenceMap = new Map<string, string>();
  const registry = objectRefs.map(([objectRef, values], index) => {
    const designations = [...values].sort(compareSource);
    const primary = designations.filter(
      (designation) => designation.nameKind === "name",
    );
    const selected =
      (primary.length > 0 ? primary : designations).at(-1);
    const ref = `current:${index}`;
    referenceMap.set(ref, objectRef);
    return {
      ref,
      preferredName: selected?.text ?? objectRef,
      names: [
        ...new Set(
          designations.map((designation) => designation.text),
        ),
      ],
      kind: kindByRef.get(objectRef) ?? "unknown",
      ...(mentionBindings.some(m => m.entityRef === objectRef && m.designation === null) ? {
        contextualMentions: mentionBindings
          .filter(m => m.entityRef === objectRef && m.designation === null)
          .map(({ text, blockId, evidenceQuote }) => ({ text, blockId, evidenceQuote })),
      } : {}),
    };
  });
  return { registry, referenceMap };
}

// Matrix-fused causative predicates ("made_to_bow_to"): the subject is the
// causer, the predicate reads passively, and the true target is usually not an
// endpoint at all — the edge is WRONG, not merely non-durable. Validated
// against the full 244-predicate corpus inventory: matches exactly the fused
// class, zero false positives ("had_mother_who_was_believer_of" and
// "causes_risk_of" do not match).
export const matrixFusedPredicatePattern =
  /^(?:was_|is_|are_|were_)?(?:made|forced|caused|let|had)_to_/u;

export function normalizeWireOutput(
  output: TolerantWireExtractionOutput,
  referenceRegistry: ReadonlyArray<{
    ref: string;
    preferredName: string;
  }> = [],
  options: {
    /** Demote matrix-fused causative edges to observations (default on). */
    demoteMatrixFusedRelationships?: boolean;
    /** Demote model-labeled episodic edges to observations (default on). */
    demoteEpisodicRelationships?: boolean;
  } = {},
) {
  const enumValue = <T extends string>(
    value: string,
    allowed: readonly T[],
    fallback: T | null = null,
  ) => {
    const normalized = normalizedToken(value);
    return (
      allowed.find((candidate) => candidate === normalized) ??
      fallback
    );
  };

  const repairedEntityRefs = new Map<string, string>();
  const entities = output.entities.flatMap((entity) => {
    const candidateId =
      typeof entity.candidateId === "string"
        ? entity.candidateId.trim()
        : "";
    const preferredName = stripTerminalNamePunctuation(
      typeof entity.preferredName === "string"
        ? entity.preferredName
        : "",
    );
    const suppliedRef =
      typeof entity.ref === "string" ? entity.ref.trim() : "";
    const repairedRef =
      suppliedRef ||
      `new:auto:${normalizedToken(candidateId || preferredName)}`;
    const modelNameKind =
      typeof entity.nameKind === "string"
        ? enumValue(
            entity.nameKind,
            [
              "name",
              "alias",
              "title",
              "translation",
              "provisional",
            ] as const,
            "provisional",
          )
        : "provisional";
    // A descriptor emitted as a real name ("mysterious person" tagged `name`)
    // is downgraded to provisional so it is never a reader-facing name. The
    // designation stays for coreference; only its classification changes.
    const nameKind =
      (modelNameKind === "name" || modelNameKind === "alias") &&
      isDescriptorDesignation(preferredName)
        ? "provisional"
        : modelNameKind;
    // Unknown is intentionally less specific than any invented classification;
    // then a deterministic, zero-cost correction fixes lexically-clear kinds
    // (nations -> place, denominations -> currency, "X language" -> language,
    // "Sequence N" -> sequence). See @lotm/db entity-kind-signals.
    const modelKind =
      typeof entity.kind === "string"
        ? enumValue(entity.kind, entityKindValues, "unknown")
        : "unknown";
    const parsed = extractionOutputSchema.shape.entities.element.safeParse({
      ...entity,
      preferredName,
      ref: repairedRef,
      nameKind,
      kind: correctEntityKind([preferredName], modelKind),
    });
    if (!parsed.success) return [];
    repairedEntityRefs.set(parsed.data.candidateId, parsed.data.ref);
    return [parsed.data];
  });
  const aliases = output.aliases.flatMap((alias) => {
    const nameKind = enumValue(
      typeof alias.nameKind === "string" ? alias.nameKind : "",
      [
        "name",
        "alias",
        "title",
        "translation",
        "provisional",
      ] as const,
    );
    if (!nameKind) return [];
    const suppliedEntityRef =
      typeof alias.entityRef === "string" ? alias.entityRef.trim() : "";
    const candidateId =
      typeof alias.candidateId === "string"
        ? alias.candidateId.trim()
        : "";
    const aliasName = stripTerminalNamePunctuation(
      typeof alias.name === "string" ? alias.name : "",
    );
    const matchingEntityRefs = entities
      .filter(
        (entity) =>
          normalizedToken(entity.preferredName) ===
          normalizedToken(aliasName),
      )
      .map((entity) => entity.ref);
    // Some local models point aliases at the target entity's candidate ID
    // instead of its declared ref. Both are explicit wire identifiers, so
    // normalize that protocol mistake before considering weaker fallbacks.
    const repairedEntityRef =
      repairedEntityRefs.get(suppliedEntityRef) ??
      (suppliedEntityRef || undefined) ??
      repairedEntityRefs.get(candidateId) ??
      (matchingEntityRefs.length === 1
        ? matchingEntityRefs[0]
        : undefined);
    const parsed = extractionOutputSchema.shape.aliases.element.safeParse({
      ...alias,
      name: aliasName,
      entityRef: repairedEntityRef,
      nameKind,
    });
    return parsed.success ? [parsed.data] : [];
  });
  const knownReferences = [
    ...referenceRegistry,
    ...entities.map((entity) => ({
      ref: entity.ref,
      preferredName: entity.preferredName,
    })),
  ];
  const referenceIdentity = (value: string) =>
    value.toLocaleLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, "");
  const repairReference = (value: unknown) => {
    const supplied = typeof value === "string" ? value.trim() : "";
    const structuralMatches = knownReferences.filter(
      (reference) =>
        referenceIdentity(reference.ref) === referenceIdentity(supplied),
    );
    if (structuralMatches.length === 1) {
      return structuralMatches[0]!.ref;
    }
    return supplied;
  };
  // Split relationship candidates that must not become graph edges, BEFORE the
  // branches run, so the demoted fact joins the observations input. Demote,
  // never drop: the wrong-direction/scene-event edge is not asserted, but the
  // fact survives as prose on the subject and still passes component review as
  // an observation candidate. The mechanical regex is the backstop the review
  // provably needs (the corpus rows postdate the anti-fusion prompt wording);
  // the episodic branch only executes the model's own durability label.
  const demotedRelationshipObservations: Array<
    Record<string, unknown>
  > = [];
  const demotedPredicates: string[] = [];
  const keptWireRelationships = output.relationships.filter(
    (relationship) => {
      const predicate =
        typeof relationship.predicate === "string"
          ? relationship.predicate.trim()
          : "";
      const matrixFused =
        options.demoteMatrixFusedRelationships !== false &&
        matrixFusedPredicatePattern.test(predicate);
      // Trim/case-normalized so a repair-path "Episodic" still demotes; any
      // other value fails toward KEEPING the edge (tolerant default).
      const episodic =
        options.demoteEpisodicRelationships !== false &&
        typeof relationship.durability === "string" &&
        relationship.durability.trim().toLocaleLowerCase() ===
          "episodic";
      if (!matrixFused && !episodic) return true;
      demotedPredicates.push(predicate);
      demotedRelationshipObservations.push({
        candidateId: relationship.candidateId,
        entityRef: relationship.subjectRef,
        readerText: relationship.readerText,
        importance: relationship.importance,
        epistemicStatus: relationship.epistemicStatus,
        blockId: relationship.blockId,
        evidenceQuote: relationship.evidenceQuote,
      });
      return false;
    },
  );
  if (demotedRelationshipObservations.length > 0) {
    process.stdout.write(
      `${JSON.stringify({
        stage: "relationship_demoted_to_observation",
        state: "warn",
        count: demotedRelationshipObservations.length,
        // The matched predicates keep every demotion auditable — a future
        // over-matching predicate shows up here instead of vanishing silently.
        predicates: demotedPredicates,
      })}\n`,
    );
  }
  const observations = [
    ...output.observations,
    ...demotedRelationshipObservations,
  ].flatMap((observation) => {
    const importance = enumValue(
      typeof observation.importance === "string"
        ? observation.importance
        : "",
      importanceValues,
    );
    const epistemicStatus = enumValue(
      typeof observation.epistemicStatus === "string"
        ? observation.epistemicStatus
        : "",
      epistemicValues,
    );
    if (!importance || !epistemicStatus) return [];
    const parsed =
      extractionOutputSchema.shape.observations.element.safeParse({
        ...observation,
        entityRef: repairReference(observation.entityRef),
        importance,
        epistemicStatus,
        confidence: 1,
      });
    return parsed.success ? [parsed.data] : [];
  });
  const relationships = keptWireRelationships.flatMap((relationship) => {
    const importance = enumValue(
      typeof relationship.importance === "string"
        ? relationship.importance
        : "",
      importanceValues,
    );
    const epistemicStatus = enumValue(
      typeof relationship.epistemicStatus === "string"
        ? relationship.epistemicStatus
        : "",
      epistemicValues,
    );
    if (!importance || !epistemicStatus) return [];
    const parsed =
      extractionOutputSchema.shape.relationships.element.safeParse({
        ...relationship,
        subjectRef: repairReference(relationship.subjectRef),
        objectRef: repairReference(relationship.objectRef),
        importance,
        epistemicStatus,
        confidence: 1,
      });
    return parsed.success ? [parsed.data] : [];
  });
  const details = output.details.flatMap((detail) => {
    const detailKind = enumValue(
      typeof detail.detailKind === "string" ? detail.detailKind : "",
      detailKindValues,
    );
    const importance = enumValue(
      typeof detail.importance === "string" ? detail.importance : "",
      importanceValues,
    );
    const epistemicStatus = enumValue(
      typeof detail.epistemicStatus === "string"
        ? detail.epistemicStatus
        : "",
      epistemicValues,
    );
    if (!detailKind || !importance || !epistemicStatus) return [];
    const parsed = extractionOutputSchema.shape.details.element.safeParse({
        ...detail,
        subjectRef: repairReference(detail.subjectRef),
        relatedRef:
          detail.relatedRef === null
            ? null
            : repairReference(detail.relatedRef),
        confidence: 1,
        position:
          detail.position === null
            ? null
            : Math.max(0, Math.trunc(Number(detail.position) || 0)),
        amount:
          detail.amount === null ? null : String(detail.amount).trim(),
        detailKind,
        importance,
        epistemicStatus,
      });
    return parsed.success ? [parsed.data] : [];
  });
  const normalized = extractionOutputSchema.parse({
    entities,
    aliases,
    observations,
    relationships,
    details,
  });
  const wireCount =
    output.entities.length +
    output.aliases.length +
    output.observations.length +
    output.relationships.length +
    output.details.length;
  return {
    output: normalized,
    rejectedCount: wireCount - candidates(normalized).length,
    // Relationships rerouted to observations by the edge guards. Work-item
    // accounting must move these candidates ACROSS protocols with them, or the
    // observations item's acceptedCount can exceed its candidateCount and
    // violate the extraction_work_items_counts_valid check constraint
    // (observed live: ch36 with 6 demotions).
    demotedRelationshipCount: demotedRelationshipObservations.length,
  };
}

export function normalizeEntityAliasWireOutput(
  output: z.infer<typeof tolerantEntityAliasOutputSchema>,
) {
  const entityCandidateIds = new Set(
    output.entities.flatMap((candidate) =>
      typeof candidate.candidateId === "string"
        ? [candidate.candidateId]
        : [],
    ),
  );
  const wireOutput: TolerantWireExtractionOutput = {
    entities: output.entities.map((candidate) => ({
      ...candidate,
      candidateId: `entity:${String(candidate.candidateId ?? "")}`,
    })),
    aliases: output.aliases.map((candidate) => {
      const entityRef =
        typeof candidate.entityRef === "string" &&
        entityCandidateIds.has(candidate.entityRef)
          ? `entity:${candidate.entityRef}`
          : candidate.entityRef;
      return {
        ...candidate,
        candidateId: `alias:${String(candidate.candidateId ?? "")}`,
        entityRef,
      };
    }),
    observations: [],
    relationships: [],
    details: [],
  };
  return normalizeWireOutput(wireOutput);
}

/**
 * The inventory alias field is retained only as a tolerant wire-compatibility
 * surface. Before semantic resolution, promote every such designation to an
 * independent source-local referent. No model-produced alias can therefore
 * attach a name to an object before the complete chapter identity review.
 */
export function promoteInventoryDesignationsToReferents(
  output: ExtractionOutput,
): ExtractionOutput {
  const entitiesByRef = new Map(
    output.entities.map((entity) => [entity.ref, entity]),
  );
  const promoted = output.aliases.map((alias) => {
    if (!entitiesByRef.has(alias.entityRef)) {
      throw new Error(
        "EXTRACT_SOURCE_LOCAL_ALIAS_TARGET_MISSING",
      );
    }
    const identity = [
      alias.candidateId,
      alias.entityRef,
      alias.blockId,
      alias.nameKind,
      alias.name,
      alias.evidenceQuote,
    ].join("\0");
    return {
      candidateId: `${alias.candidateId}:designation`,
      ref: `new:designation-${sha256(identity).slice(0, 20)}`,
      preferredName: alias.name,
      // The legacy alias's proposed owner is precisely the unreviewed
      // semantic claim being removed. Its ontology cannot safely inherit
      // through that claim either.
      kind: "unknown" as const,
      nameKind: alias.nameKind,
      blockId: alias.blockId,
      evidenceQuote: alias.evidenceQuote,
    };
  });
  return extractionOutputSchema.parse({
    ...output,
    entities: [...output.entities, ...promoted],
    aliases: [],
  });
}

// A weak local model routinely emits a malformed candidate — a relationship with
// a null objectRef, an out-of-enum value — that carries no valid claim.
// normalizeWireOutput already validates and drops such items per-item; rather
// than hard-failing the whole chapter on any drop (which a strong model rarely
// triggers but a local one triggers constantly), warn and continue with the
// salvaged valid candidates. This mirrors the editorial warn-not-fail gates.
function reportWireNormalizationLoss<
  Value extends { rejectedCount: number },
>(phase: string, value: Value) {
  if (value.rejectedCount > 0) {
    console.error(
      JSON.stringify({
        stage: "wire_normalization",
        state: "warn",
        phase,
        droppedCandidates: value.rejectedCount,
      }),
    );
  }
  return value;
}

function normalizeEvidence(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

export function expandContiguousEvidenceQuote(
  source: string,
  evidenceQuote: string,
) {
  if (hasUniqueExactEvidence(source, evidenceQuote)) {
    return evidenceQuote;
  }
  const lowerSource = source.toLocaleLowerCase();
  const lowerQuote = evidenceQuote.toLocaleLowerCase();
  if (
    lowerSource.length === source.length &&
    lowerQuote.length === evidenceQuote.length
  ) {
    const caseInsensitiveStart = lowerSource.indexOf(lowerQuote);
    if (
      caseInsensitiveStart >= 0 &&
      caseInsensitiveStart === lowerSource.lastIndexOf(lowerQuote)
    ) {
      const exactSourceSlice = source.slice(
        caseInsensitiveStart,
        caseInsensitiveStart + evidenceQuote.length,
      );
      if (
        exactSourceSlice.toLocaleLowerCase() === lowerQuote &&
        hasUniqueExactEvidence(source, exactSourceSlice)
      ) {
        return exactSourceSlice;
      }
    }
  }
  const formattingVariants = [
    evidenceQuote.replace(
      /(?<=\p{Letter})_(?=\p{Letter})/gu,
      " ",
    ),
    evidenceQuote.replace(/,\s+/gu, " "),
    evidenceQuote
      .replace(/(?<=\p{Letter})_(?=\p{Letter})/gu, " ")
      .replace(/,\s+/gu, " "),
  ];
  for (const variant of formattingVariants) {
    if (
      variant !== evidenceQuote &&
      hasUniqueExactEvidence(source, variant)
    ) {
      return variant;
    }
  }
  const fragments = evidenceQuote
    .split(/\s*(?:\.\.\.|…)\s*/u)
    .map((fragment) => fragment.trim())
    .filter(Boolean);
  if (
    fragments.length < 2 ||
    fragments.some((fragment) => fragment.length < 8)
  ) {
    return evidenceQuote;
  }
  const positions = fragments.map((fragment) => {
    const start = source.indexOf(fragment);
    return start >= 0 && start === source.lastIndexOf(fragment)
      ? start
      : -1;
  });
  if (positions.some((position) => position < 0)) {
    return evidenceQuote;
  }
  for (let index = 1; index < positions.length; index += 1) {
    const previousEnd =
      (positions[index - 1] ?? -1) +
      (fragments[index - 1]?.length ?? 0);
    if ((positions[index] ?? -1) < previousEnd) {
      return evidenceQuote;
    }
  }
  const start = positions[0] ?? -1;
  const lastFragment = fragments.at(-1);
  const lastPosition = positions.at(-1) ?? -1;
  if (start < 0 || lastPosition < 0 || !lastFragment) {
    return evidenceQuote;
  }
  const expanded = source.slice(
    start,
    lastPosition + lastFragment.length,
  );
  return expanded.length <= 600 &&
    hasUniqueExactEvidence(source, expanded)
    ? expanded
    : evidenceQuote;
}

/**
 * Deterministic-filter behavior flags, derived once from the environment
 * config at the extraction call sites. Both default ON; each "0" restores the
 * previous behavior for A/B.
 */
export type DeterministicEntityFilterOptions = {
  /** EXTRACT_EVIDENCE_FIRST_OCCURRENCE (entity-designation candidates only). */
  entityEvidenceFirstOccurrence?: boolean;
  /** EXTRACT_REF_COLLISION_KEEP_VALID (refCounts over valid entities only). */
  refCollisionKeepValid?: boolean;
};

export function deterministicEntityFilterOptions(config: {
  EXTRACT_EVIDENCE_FIRST_OCCURRENCE?: "0" | "1";
  EXTRACT_REF_COLLISION_KEEP_VALID?: "0" | "1";
}): DeterministicEntityFilterOptions {
  return {
    entityEvidenceFirstOccurrence:
      config.EXTRACT_EVIDENCE_FIRST_OCCURRENCE !== "0",
    refCollisionKeepValid: config.EXTRACT_REF_COLLISION_KEEP_VALID !== "0",
  };
}

function repairContiguousEvidenceQuotes(
  output: ExtractionOutput,
  blocks: SourceBlock[],
  options: DeterministicEntityFilterOptions = {},
) {
  const blockText = new Map(
    blocks.map((block) => [block.id, block.text]),
  );
  const repair = <
    Candidate extends { blockId: string; evidenceQuote: string },
  >(
    candidate: Candidate,
    sourceBackedName?: string,
  ) => {
    const source = blockText.get(candidate.blockId);
    if (!source) return candidate;
    const repairedEvidence = expandContiguousEvidenceQuote(
      source,
      candidate.evidenceQuote,
    );
    if (
      hasUniqueExactEvidence(source, repairedEvidence) ||
      !sourceBackedName
    ) {
      return { ...candidate, evidenceQuote: repairedEvidence };
    }
    // A name candidate already declares the source designation it is
    // introducing. If the model misspells only its evidence pointer, recover
    // that pointer from one exact, unique occurrence of the declared name.
    // This is deliberately not fuzzy matching and does not repair prose
    // claims, ownership, or identity.
    const exactNameEvidence = expandContiguousEvidenceQuote(
      source,
      sourceBackedName,
    );
    return {
      ...candidate,
      evidenceQuote: hasUniqueExactEvidence(source, exactNameEvidence)
        ? exactNameEvidence
        : repairedEvidence,
    };
  };
  // EXTRACT_EVIDENCE_FIRST_OCCURRENCE ("0" restores rejection): an ENTITY
  // candidate whose designation-attesting quote occurs multiple times in its
  // target block selects the FIRST occurrence deterministically (the quote is
  // expanded forward until it locates uniquely) instead of being rejected by
  // hasUniqueExactEvidence — span choice for a designation-attesting quote is
  // mechanical bookkeeping, because every occurrence attests the designation
  // equally. Integrates exactly like the name-based pointer repair above:
  // a deterministic evidence-pointer rewrite, never a semantic judgment.
  // Scoped STRICTLY to entity-designation candidates — claims-phase evidence
  // (observations/relationships/details, and the claim channels routed
  // through this repair) is NOT changed, because a fact-supporting quote's
  // position can matter to what the claim asserts.
  const disambiguateEntityEvidence = <
    Candidate extends { blockId: string; evidenceQuote: string },
  >(
    candidate: Candidate,
  ) => {
    if (!options.entityEvidenceFirstOccurrence) return candidate;
    const source = blockText.get(candidate.blockId);
    if (!source || hasUniqueExactEvidence(source, candidate.evidenceQuote)) {
      return candidate;
    }
    const firstOccurrence = firstOccurrenceUniqueQuote(
      source,
      candidate.evidenceQuote,
    );
    return firstOccurrence === null
      ? candidate
      : { ...candidate, evidenceQuote: firstOccurrence };
  };
  return extractionOutputSchema.parse({
    entities: output.entities.map((entity) =>
      disambiguateEntityEvidence(repair(entity, entity.preferredName)),
    ),
    aliases: output.aliases.map((alias) => repair(alias, alias.name)),
    observations: output.observations.map((observation) =>
      repair(observation),
    ),
    relationships: output.relationships.map((relationship) =>
      repair(relationship),
    ),
    details: output.details.map((detail) => repair(detail)),
  });
}

function reportProgress(event: Record<string, number | string>) {
  auditRecord("extraction_progress", event);
  process.stdout.write(`${JSON.stringify(event)}\n`);
}

function candidates(output: ExtractionOutput) {
  return [
    ...output.entities,
    ...output.aliases,
    ...output.observations,
    ...output.relationships,
    ...output.details,
  ];
}

function removedCandidateIds(
  before: ExtractionOutput,
  after: ExtractionOutput,
) {
  const afterIds = new Set(
    candidates(after).map((candidate) => candidate.candidateId),
  );
  return candidates(before)
    .map((candidate) => candidate.candidateId)
    .filter((candidateId) => !afterIds.has(candidateId));
}

export function claimsForRecall(output: ExtractionOutput) {
  return [
    ...output.observations.map((candidate) => ({
      claimType: "observation" as const,
      candidateId: candidate.candidateId,
      blockId: candidate.blockId,
      readerText: candidate.readerText,
      evidenceQuote: candidate.evidenceQuote,
      entityRef: candidate.entityRef,
    })),
    ...output.relationships.map((candidate) => ({
      claimType: "relationship" as const,
      candidateId: candidate.candidateId,
      blockId: candidate.blockId,
      readerText: candidate.readerText,
      evidenceQuote: candidate.evidenceQuote,
      subjectRef: candidate.subjectRef,
      predicate: candidate.predicate,
      objectRef: candidate.objectRef,
    })),
    ...output.details.map((candidate) => ({
      claimType: "detail" as const,
      candidateId: candidate.candidateId,
      blockId: candidate.blockId,
      readerText: candidate.readerText,
      evidenceQuote: candidate.evidenceQuote,
      subjectRef: candidate.subjectRef,
      relatedRef: candidate.relatedRef,
    })),
  ];
}

export function claimsForModelRecall(
  output: ExtractionOutput,
  claimHandleByResolvedRef: ReadonlyMap<string, string>,
) {
  return claimsForRecall(
    remapExtractionReferences(
      output,
      claimHandleByResolvedRef,
    ),
  );
}

function filterDeterministicallySupported(
  output: ExtractionOutput,
  blocks: SourceBlock[],
  historian: Historian,
  currentChapterRefs: ReadonlySet<string> = new Set(),
  options: DeterministicEntityFilterOptions = {},
) {
  const evidenceRepaired = repairContiguousEvidenceQuotes(
    output,
    blocks,
    options,
  );
  const blockText = new Map(
    blocks.map((block) => [block.id, block.text]),
  );
  const allCandidates = candidates(evidenceRepaired);
  const candidateIdCounts = new Map<string, number>();
  for (const candidate of allCandidates) {
    candidateIdCounts.set(
      candidate.candidateId,
      (candidateIdCounts.get(candidate.candidateId) ?? 0) + 1,
    );
  }
  const candidateHasUniqueId = (candidateId: string) =>
    candidateIdCounts.get(candidateId) === 1;
  const candidateHasExactEvidence = (candidate: {
    blockId: string;
    evidenceQuote: string;
  }) => {
    const source = blockText.get(candidate.blockId);
    return (
      source !== undefined &&
      hasUniqueExactEvidence(source, candidate.evidenceQuote)
    );
  };

  const entityPassesDeterministicChecks = (
    entity: ExtractionOutput["entities"][number],
  ) =>
    candidateHasUniqueId(entity.candidateId) &&
    candidateHasExactEvidence(entity) &&
    entity.ref.startsWith("new:");
  // EXTRACT_REF_COLLISION_KEEP_VALID ("0" restores current behavior): the
  // refCounts===1 cross-phase enforcement below used to drop EVERY candidate
  // sharing a ref — including a VALID candidate colliding only with
  // candidates that already fail the deterministic checks (context-only
  // citation, unlocatable quote, duplicate candidateId). Validity is already
  // deterministically computed, so when colliding candidates are
  // distinguishable by it, count only the valid ones and let the valid
  // member survive under the ref. Two VALID candidates colliding still both
  // drop, exactly as today. Pure mechanics: only which member survives
  // changes, never any judgment.
  const refCounts = new Map<string, number>();
  for (const entity of evidenceRepaired.entities) {
    if (
      options.refCollisionKeepValid &&
      !entityPassesDeterministicChecks(entity)
    ) {
      continue;
    }
    refCounts.set(entity.ref, (refCounts.get(entity.ref) ?? 0) + 1);
  }
  const safeEntities = evidenceRepaired.entities.filter(
    (entity) =>
      entityPassesDeterministicChecks(entity) &&
      refCounts.get(entity.ref) === 1,
  );
  const newRefs = new Set(safeEntities.map((entity) => entity.ref));

  const referenceIsKnown = (reference: string) =>
    newRefs.has(reference) ||
    currentChapterRefs.has(reference) ||
    historian.mayReference(reference);

  const filtered = extractionOutputSchema.parse({
    entities: safeEntities,
    aliases: evidenceRepaired.aliases.filter(
      (alias) =>
        candidateHasUniqueId(alias.candidateId) &&
        candidateHasExactEvidence(alias) &&
        referenceIsKnown(alias.entityRef),
    ),
    observations: evidenceRepaired.observations.filter(
      (observation) =>
        candidateHasUniqueId(observation.candidateId) &&
        candidateHasExactEvidence(observation) &&
        referenceIsKnown(observation.entityRef),
    ),
    relationships: evidenceRepaired.relationships.filter(
      (relationship) =>
        candidateHasUniqueId(relationship.candidateId) &&
        candidateHasExactEvidence(relationship) &&
        referenceIsKnown(relationship.subjectRef) &&
        referenceIsKnown(relationship.objectRef),
    ),
    details: evidenceRepaired.details.filter(
      (detail) =>
        candidateHasUniqueId(detail.candidateId) &&
        candidateHasExactEvidence(detail) &&
        referenceIsKnown(detail.subjectRef) &&
        (detail.relatedRef === null ||
          referenceIsKnown(detail.relatedRef)),
    ),
  });
  return {
    output: filtered,
    rejectedCount: allCandidates.length - candidates(filtered).length,
  };
}

export function filterIndependentEntityDiscoveries(
  output: ExtractionOutput,
  blocks: SourceBlock[],
  historian: Historian,
  currentChapterRefs: ReadonlySet<string> = new Set(),
  options: DeterministicEntityFilterOptions = {},
) {
  // Evidence repair must precede duplicate-emission cleanup. Otherwise two
  // passes describing the same source occurrence can retain different raw
  // evidence strings, evade the exact-occurrence merge, and then both be
  // rejected as duplicate refs after their evidence is repaired.
  const evidenceRepaired = repairContiguousEvidenceQuotes(
    output,
    blocks,
    options,
  );
  const blockText = new Map(
    blocks.map((block) => [block.id, block.text]),
  );
  const candidateIdCounts = new Map<string, number>();
  for (const candidate of candidates(evidenceRepaired)) {
    candidateIdCounts.set(
      candidate.candidateId,
      (candidateIdCounts.get(candidate.candidateId) ?? 0) + 1,
    );
  }
  const evidenceEligibleEntityIds = new Set(
    evidenceRepaired.entities
      .filter((entity) => {
        const source = blockText.get(entity.blockId);
        return (
          candidateIdCounts.get(entity.candidateId) === 1 &&
          source !== undefined &&
          hasUniqueExactEvidence(source, entity.evidenceQuote) &&
          entity.ref.startsWith("new:")
        );
      })
      .map((entity) => entity.candidateId),
  );
  const merged = mergeExactCurrentChapterEntities(
    evidenceRepaired,
    evidenceEligibleEntityIds,
    blocks,
  );
  const filtered = filterDeterministicallySupported(
    merged,
    blocks,
    historian,
    currentChapterRefs,
    options,
  );
  return {
    output: filtered.output,
    rejectedCount:
      candidates(output).length -
      candidates(merged).length +
      filtered.rejectedCount,
  };
}

export function mergeExactCurrentChapterEntities(
  output: ExtractionOutput,
  evidenceEligibleEntityIds?: ReadonlySet<string>,
  blocks?: readonly SourceBlock[],
) {
  const groups = new Map<
    string,
    {
      blockId: string;
      identity: string;
      evidenceQuote: string;
      entities: ExtractionOutput["entities"];
    }
  >();
  const refMap = new Map<string, string>();
  for (const entity of output.entities) {
    // This is duplicate-emission cleanup, not entity resolution. Only two
    // passes describing the same exact source occurrence may be collapsed.
    // Equal names at different source occurrences can be true homonyms and
    // must go through the semantic resolver.
    const identity = normalizedClaimIdentityText(entity.preferredName);
    const key = [entity.blockId, identity, entity.evidenceQuote].join("\0");
    const group = groups.get(key) ?? {
      blockId: entity.blockId,
      identity,
      evidenceQuote: entity.evidenceQuote,
      entities: [],
    };
    group.entities.push(entity);
    groups.set(key, group);
  }
  // Same-occurrence containment post-pass: two passes may quote the same
  // source occurrence at different widths ("the Hall family" vs "Hall
  // family"), evading the exact-quote key above. When both quotes locate
  // uniquely in the block and the shorter one's occurrence lies inside the
  // longer one's span, they describe one occurrence — one occurrence denotes
  // one referent, so this is still duplicate-emission cleanup, never
  // cross-occurrence widening.
  if (blocks) {
    const blocksById = new Map(blocks.map((block) => [block.id, block]));
    const clusters = new Map<string, string[]>();
    for (const [key, group] of groups) {
      const clusterKey = `${group.blockId}\0${group.identity}`;
      const keys = clusters.get(clusterKey) ?? [];
      keys.push(key);
      clusters.set(clusterKey, keys);
    }
    for (const keys of clusters.values()) {
      if (keys.length < 2) continue;
      const located = keys.flatMap((key) => {
        const group = groups.get(key);
        const block = group ? blocksById.get(group.blockId) : undefined;
        const span =
          group && block
            ? locateExactEvidenceSpan(block, group.evidenceQuote)
            : null;
        return group && span ? [{ key, group, span }] : [];
      });
      // Widest quote first so nested quotes collapse into their container.
      located.sort(
        (left, right) =>
          right.span.endCodePoint -
          right.span.startCodePoint -
          (left.span.endCodePoint - left.span.startCodePoint),
      );
      for (let inner = located.length - 1; inner > 0; inner -= 1) {
        const contained = located[inner];
        if (!contained || !groups.has(contained.key)) continue;
        const container = located.find(
          (candidate, index) =>
            index < inner &&
            groups.has(candidate.key) &&
            candidate.group.evidenceQuote.includes(
              contained.group.evidenceQuote,
            ) &&
            candidate.span.startCodePoint <=
              contained.span.startCodePoint &&
            contained.span.endCodePoint <= candidate.span.endCodePoint,
        );
        if (!container) continue;
        container.group.entities.push(...contained.group.entities);
        groups.delete(contained.key);
      }
    }
  }
  const exactEntities = [...groups.values()].map(({ entities: values }) => {
    const eligibleValues = evidenceEligibleEntityIds
      ? values.filter((entity) =>
          evidenceEligibleEntityIds.has(entity.candidateId),
        )
      : values;
    const candidateValues =
      eligibleValues.length > 0 ? eligibleValues : values;
    const specificKinds = [
      ...new Set(
        candidateValues
          .map((entity) => entity.kind)
          .filter((kind) => kind !== "unknown" && kind !== "other"),
      ),
    ];
    const canonical =
      (specificKinds.length === 1
        ? candidateValues.find(
            (entity) => entity.kind === specificKinds[0],
          )
        : candidateValues.find(
            (entity) =>
              entity.kind === "unknown" || entity.kind === "other",
          )) ?? candidateValues[0];
    if (!canonical) {
      throw new Error("EXTRACT_ENTITY_GROUP_EMPTY");
    }
    for (const entity of values) refMap.set(entity.ref, canonical.ref);
    return {
      ...canonical,
      // Two independent passes agreeing on the referent but disagreeing on
      // its ontology is evidence for the entity, not either classification.
      // Preserve the entity conservatively and let later grounded knowledge
      // refine it instead of arbitrarily selecting the first model guess.
      kind:
        specificKinds.length > 1 ? "unknown" : canonical.kind,
      preferredName: canonical.preferredName.replace(/\s+/g, " ").trim(),
    };
  });
  const entities = exactEntities.filter(
    (entity) => (refMap.get(entity.ref) ?? entity.ref) === entity.ref,
  );
  const mapRef = (reference: string) => {
    let resolved = reference;
    const seen = new Set<string>();
    while (refMap.has(resolved) && !seen.has(resolved)) {
      seen.add(resolved);
      const next = refMap.get(resolved);
      if (!next || next === resolved) break;
      resolved = next;
    }
    return resolved;
  };
  const aliasKeys = new Set<string>();
  const preferredDesignationsByRef = new Map(
    entities.map((entity) => [
      entity.ref,
      {
        normalizedName: entity.preferredName
          .replace(/\s+/g, " ")
          .trim()
          .toLocaleLowerCase(),
        nameKind: entity.nameKind ?? "provisional",
      },
    ]),
  );
  return extractionOutputSchema.parse({
    entities,
    aliases: output.aliases
      .map((alias) => ({ ...alias, entityRef: mapRef(alias.entityRef) }))
      .filter((alias) => {
        const normalizedAlias = alias.name
          .replace(/\s+/g, " ")
          .trim()
          .toLocaleLowerCase();
        const preferred = preferredDesignationsByRef.get(
          alias.entityRef,
        );
        if (
          preferred?.normalizedName === normalizedAlias &&
          preferred.nameKind === alias.nameKind
        ) {
          return false;
        }
        const key = `${alias.entityRef}\0${alias.nameKind}\0${alias.name
          .replace(/\s+/g, " ")
          .trim()
          .toLocaleLowerCase()}`;
        if (aliasKeys.has(key)) return false;
        aliasKeys.add(key);
        return true;
      }),
    observations: output.observations.map((observation) => ({
      ...observation,
      entityRef: mapRef(observation.entityRef),
    })),
    relationships: output.relationships
      .map((relationship) => ({
        ...relationship,
        subjectRef: mapRef(relationship.subjectRef),
        objectRef: mapRef(relationship.objectRef),
      }))
      .filter(
        (relationship) =>
          relationship.subjectRef !== relationship.objectRef ||
          ["same_as", "self_reference"].includes(relationship.predicate),
      ),
    details: output.details.map((detail) => ({
      ...detail,
      subjectRef: mapRef(detail.subjectRef),
      relatedRef:
        detail.relatedRef === null ? null : mapRef(detail.relatedRef),
    })),
  });
}

export function filterResolvedSelfRelationships(
  output: ExtractionOutput,
  resolvePriorReference: (reference: string) => string | undefined,
) {
  return extractionOutputSchema.parse({
    ...output,
    relationships: output.relationships.filter((relationship) => {
      const subjectId = resolvePriorReference(relationship.subjectRef);
      const objectId = resolvePriorReference(relationship.objectRef);
      return !subjectId || !objectId || subjectId !== objectId;
    }),
  });
}

export function prepareSelfRelationshipsForReview(
  output: ExtractionOutput,
  resolvePriorReference: (reference: string) => string | undefined,
  routeAsObservations = true,
) {
  if (!routeAsObservations) {
    return filterResolvedSelfRelationships(output, resolvePriorReference);
  }
  const observations = [...output.observations];
  const relationships = output.relationships.filter((relationship) => {
    // These exact predicates are the database's explicitly allowed self edges.
    if (["same_as", "self_reference"].includes(relationship.predicate)) {
      return true;
    }
    const subjectId = resolvePriorReference(relationship.subjectRef);
    const objectId = resolvePriorReference(relationship.objectRef);
    if (
      relationship.subjectRef !== relationship.objectRef &&
      (!subjectId || !objectId || subjectId !== objectId)
    ) {
      return true;
    }
    // Identity is already frozen. Exact endpoint equality only routes the
    // unsupported graph shape; the existing owner still judges this unchanged
    // fact's support, ownership and epistemic status as an observation.
    const { subjectRef, objectRef: _objectRef, predicate: _predicate, ...annotation } = relationship;
    observations.push({ ...annotation, entityRef: subjectRef });
    return false;
  });
  return extractionOutputSchema.parse({ ...output, observations, relationships });
}

export function chunkBlocks(
  blocks: SourceBlock[],
  headingContextOnly = false,
) {
  const chunks: Array<{
    context: SourceBlock[];
    target: SourceBlock[];
  }> = [];
  let target: SourceBlock[] = [];
  let targetCharacters = 0;
  // Heading paratext guard (EXTRACT_HEADING_CONTEXT_ONLY): a chapter title is
  // display scaffolding, not narrative assertion, yet as a target block it can
  // mint an entity whose only evidence is the title ("Chapter 42: Butler
  // Klee") that later becomes the canonical resolver target. Headings ride
  // along as context for the chunk covering the following body blocks, so the
  // text stays visible but can never be cited (deterministically enforced by
  // filterDeterministicallySupported, which rejects non-target citations).
  let headings: SourceBlock[] = [];

  const pushChunk = () => {
    const previous = chunks.at(-1)?.target ?? [];
    chunks.push({
      context: [...previous.slice(-3), ...headings],
      target,
    });
    headings = [];
    target = [];
    targetCharacters = 0;
  };

  for (const block of blocks) {
    if (headingContextOnly && block.kind === "heading") {
      headings.push(block);
      continue;
    }
    if (
      target.length > 0 &&
      targetCharacters + block.text.length > extractionTargetCharacters
    ) {
      pushChunk();
    }
    target.push(block);
    targetCharacters += block.text.length;
  }
  if (target.length > 0) {
    pushChunk();
  }
  // Trailing paratext with no following body block stays visible on the last
  // chunk instead of vanishing.
  if (headings.length > 0) {
    chunks.at(-1)?.context.push(...headings);
  }
  return chunks;
}

type ExtractionPacketBlock = {
  blockId: string;
  kind: SourceBlock["kind"];
  text: string;
};

const blockScopedExtractionWorklistKeys = [
  "referentGaps",
  "coverageGaps",
  "existingClaims",
  "priorReferences",
] as const;

export function splitExtractionTargetBlocks(
  blocks: ExtractionPacketBlock[],
): [ExtractionPacketBlock[], ExtractionPacketBlock[]] | null {
  const totalCharacters = blocks.reduce(
    (total, block) => total + block.text.length,
    0,
  );
  if (totalCharacters < 240) return null;
  if (blocks.length === 1) {
    const [block] = blocks;
    if (!block) return null;
    const midpoint = Math.floor(block.text.length / 2);
    const before = block.text.lastIndexOf(" ", midpoint);
    const after = block.text.indexOf(" ", midpoint);
    const splitAt =
      before > block.text.length * 0.3
        ? before
        : after > 0 && after < block.text.length * 0.7
          ? after
          : midpoint;
    const left = block.text.slice(0, splitAt).trim();
    const right = block.text.slice(splitAt).trim();
    if (!left || !right) return null;
    return [
      [{ ...block, text: left }],
      [{ ...block, text: right }],
    ];
  }
  const target = totalCharacters / 2;
  let running = 0;
  let splitIndex = 1;
  for (let index = 0; index < blocks.length - 1; index += 1) {
    running += blocks[index]?.text.length ?? 0;
    if (
      Math.abs(target - running) <
      Math.abs(
        target -
          (running + (blocks[index + 1]?.text.length ?? 0)),
      )
    ) {
      splitIndex = index + 1;
      break;
    }
    splitIndex = index + 1;
  }
  return [blocks.slice(0, splitIndex), blocks.slice(splitIndex)];
}

/**
 * Keep bounded worklists aligned with the source blocks available to an
 * adaptive child request. A single source block cannot be divided safely when
 * a block-scoped work item exists: both text fragments would retain the same
 * evidence ID, so assigning the work to either fragment would lose context and
 * assigning it to both would violate exactly-once adjudication.
 */
export function partitionExtractionRequestForSplit<
  Packet extends Record<string, unknown> & {
    targetBlocks: ExtractionPacketBlock[];
  },
>(
  packet: Packet,
  split: [ExtractionPacketBlock[], ExtractionPacketBlock[]],
): [Packet, Packet] | null {
  const leftBlockIds = new Set(split[0].map((block) => block.blockId));
  const rightBlockIds = new Set(split[1].map((block) => block.blockId));
  const overlappingBlockIds = new Set(
    [...leftBlockIds].filter((blockId) => rightBlockIds.has(blockId)),
  );
  const hasOverlappingWork = blockScopedExtractionWorklistKeys.some((key) => {
    const worklist = packet[key];
    return (
      Array.isArray(worklist) &&
      worklist.some(
        (item) =>
          item !== null &&
          typeof item === "object" &&
          typeof (item as { blockId?: unknown }).blockId === "string" &&
          overlappingBlockIds.has(
            (item as { blockId: string }).blockId,
          ),
      )
    );
  });
  if (hasOverlappingWork) return null;

  const childPacket = (
    targetBlocks: ExtractionPacketBlock[],
    blockIds: Set<string>,
  ) =>
    Object.fromEntries(
      Object.entries(packet).map(([key, value]) => {
        if (key === "targetBlocks") return [key, targetBlocks];
        if (
          blockScopedExtractionWorklistKeys.includes(
            key as (typeof blockScopedExtractionWorklistKeys)[number],
          ) &&
          Array.isArray(value)
        ) {
          return [
            key,
            value.filter(
              (item) =>
                item !== null &&
                typeof item === "object" &&
                typeof (item as { blockId?: unknown }).blockId ===
                  "string" &&
                blockIds.has((item as { blockId: string }).blockId),
            ),
          ];
        }
        return [key, value];
      }),
    ) as Packet;

  return [
    childPacket(split[0], leftBlockIds),
    childPacket(split[1], rightBlockIds),
  ];
}

export function namespaceSplitCandidates(
  value: unknown,
  splitPath: string,
  scopeEntityRefs = true,
): unknown {
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  const candidateIds = new Map<string, string>();
  // Handles are local to the model invocation, not to a spelling or a person.
  // Scope only refs DECLARED by this packet; registry/prior refs in claim-only
  // packets must remain unchanged. Repeated refs inside ONE packet remain
  // repeated: namespacing cannot adjudicate an ambiguous model response.
  const entityRefs = new Map<string, string>();
  if (scopeEntityRefs && Array.isArray(record.entities)) {
    for (const entity of record.entities) {
      const ref = entity?.ref;
      if (typeof ref === "string" && ref.trim().startsWith("new:")) {
        const normalizedRef = ref.trim();
        const scoped = `new:${splitPath}:${normalizedRef.slice(4)}`;
        entityRefs.set(ref, scoped);
        entityRefs.set(normalizedRef, scoped);
      }
    }
  }
  for (const items of Object.values(record)) {
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const candidateId = (item as Record<string, unknown>).candidateId;
      if (typeof candidateId === "string") {
        candidateIds.set(candidateId, `${splitPath}:${candidateId}`);
      }
    }
  }
  const referenceKeys = new Set([
    "entityRef",
    "subjectRef",
    "objectRef",
    "relatedRef",
  ]);
  return Object.fromEntries(
    Object.entries(record).map(([key, items]) => [
      key,
      Array.isArray(items)
        ? items.map((item) => {
            if (!item || typeof item !== "object") return item;
            return Object.fromEntries(
              Object.entries(item as Record<string, unknown>).map(
                ([field, fieldValue]) => {
                  if (
                    field === "candidateId" &&
                    typeof fieldValue === "string"
                  ) {
                    return [
                      field,
                      candidateIds.get(fieldValue) ?? fieldValue,
                    ];
                  }
                  if (
                    (referenceKeys.has(field) || (scopeEntityRefs && key === "entities" && field === "ref")) &&
                    typeof fieldValue === "string"
                  ) {
                    return [
                      field,
                      entityRefs.get(fieldValue) ?? entityRefs.get(fieldValue.trim()) ?? candidateIds.get(fieldValue) ?? fieldValue,
                    ];
                  }
                  return [field, fieldValue];
                },
              ),
            );
          })
        : items,
    ]),
  );
}

function mergeSplitPhaseOutputs(
  left: unknown,
  right: unknown,
) {
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  return Object.fromEntries(
    [...new Set([...Object.keys(leftRecord), ...Object.keys(rightRecord)])].map(
      (key) => [
        key,
        [
          ...(Array.isArray(leftRecord[key]) ? leftRecord[key] : []),
          ...(Array.isArray(rightRecord[key]) ? rightRecord[key] : []),
        ],
      ],
    ),
  );
}

function namespaceChunkOutput(output: ExtractionOutput, chunkIndex: number) {
  const refMap = new Map(
    output.entities.map((entity) => [
      entity.ref,
      `new:c${chunkIndex}:${entity.ref.replace(/^new:/, "")}`,
    ]),
  );
  const mapRef = (reference: string) => refMap.get(reference) ?? reference;
  const candidateId = (value: string) => `c${chunkIndex}:${value}`;

  return extractionOutputSchema.parse({
    entities: output.entities.map((entity) => ({
      ...entity,
      candidateId: candidateId(entity.candidateId),
      ref: mapRef(entity.ref),
    })),
    aliases: output.aliases.map((alias) => ({
      ...alias,
      candidateId: candidateId(alias.candidateId),
      entityRef: mapRef(alias.entityRef),
    })),
    observations: output.observations.map((observation) => ({
      ...observation,
      candidateId: candidateId(observation.candidateId),
      entityRef: mapRef(observation.entityRef),
    })),
    relationships: output.relationships.map((relationship) => ({
      ...relationship,
      candidateId: candidateId(relationship.candidateId),
      subjectRef: mapRef(relationship.subjectRef),
      objectRef: mapRef(relationship.objectRef),
    })),
    details: output.details.map((detail) => ({
      ...detail,
      candidateId: candidateId(detail.candidateId),
      subjectRef: mapRef(detail.subjectRef),
      relatedRef:
        detail.relatedRef === null ? null : mapRef(detail.relatedRef),
    })),
  });
}

export function pruneOrphanEntities(output: ExtractionOutput, preserveReviewedMentions = false) {
  // A model-approved source mention is useful even without a surviving fact.
  // Only the explicit legacy arm treats missing facts as an entity veto.
  if (preserveReviewedMentions) return output;
  // This is only an empty-page guard. Any distinct referent participating in
  // one surviving supported fact stays, including a related-only person whose
  // current chapter designation is relational rather than a proper name.
  const directlyUsedRefs = new Set([
    ...output.observations.map((item) => item.entityRef),
    ...output.relationships.flatMap((item) => [
      item.subjectRef,
      item.objectRef,
    ]),
    ...output.details.map((item) => item.subjectRef),
  ]);
  const relatedOnlyRefs = new Set(
    output.details.flatMap((item) =>
      item.relatedRef === null ? [] : [item.relatedRef],
    ),
  );
  const keptRefs = new Set(
    output.entities
      .filter(
        (entity) =>
          directlyUsedRefs.has(entity.ref) ||
          relatedOnlyRefs.has(entity.ref) ||
          // Retain a component-review-accepted entity that carries a proper
          // source-attested designation (a real name/alias/title/translation,
          // not a bare provisional relational heading) even when all its
          // supporting observations and edges were rejected. Component review
          // owns claim acceptance; this structural guard must not silently
          // override it and delete a named, attested entity — that is what
          // dropped named gods, organizations, and people (e.g. the Church of
          // the Eternal Blazing Sun, whose only edge was rejected). Such an
          // entity publishes as a searchable, mention-only page rather than
          // vanishing. Bare provisional referents with no surviving fact are
          // still pruned.
          (entity.nameKind != null && entity.nameKind !== "provisional"),
      )
      .map((entity) => entity.ref),
  );
  return extractionOutputSchema.parse({
    ...output,
    entities: output.entities.filter((entity) =>
      keptRefs.has(entity.ref),
    ),
    aliases: output.aliases.filter(
      (alias) =>
        !alias.entityRef.startsWith("new:") ||
        keptRefs.has(alias.entityRef),
    ),
    details: output.details.map((detail) => ({
      ...detail,
      relatedRef:
        detail.relatedRef?.startsWith("new:") &&
        !keptRefs.has(detail.relatedRef)
          ? null
          : detail.relatedRef,
    })),
  });
}

export async function extractChapter(input: {
  config: IngestionConfig;
  historian: Historian;
  chapter: number;
  blocks: SourceBlock[];
}) {
  const accumulated: ExtractionOutput = {
    entities: [],
    aliases: [],
    observations: [],
    relationships: [],
    details: [],
  };
  const coverageWorkItems: CoverageWorkItem[] = [];
  const headingContextOnly =
    input.config.EXTRACT_HEADING_CONTEXT_ONLY !== "0";
  // Heading paratext is context-only under the guard: never a gap/recall cue
  // and never an extraction target (chunkBlocks routes it into chunk context).
  const targetableBlocks = headingContextOnly
    ? input.blocks.filter((block) => block.kind !== "heading")
    : input.blocks;
  const typedDesignationCandidates =
    inventoryTypedDesignationCandidates(input.blocks);
  const typedEntityCandidates = typedDesignationCandidates.map(
    (candidate) => ({
      candidateId: `typed-designation:${candidate.candidateKey}`,
      ref: `new:typed-${sha256(candidate.candidateKey).slice(0, 20)}`,
      preferredName: candidate.designation,
      kind: candidate.kind,
      blockId: candidate.blockId,
      evidenceQuote: candidate.evidenceQuote,
    }),
  );
  const coverageScaffold = [
    ...inventoryDeterministicMentions(input.blocks),
    ...typedDesignationCandidates.map((candidate) => ({
      blockId: candidate.blockId,
      startCodePoint: candidate.startCodePoint,
      endCodePoint: candidate.endCodePoint,
      exactText: candidate.designation,
      exactTextHash: sha256(candidate.designation),
      normalizedText: candidate.designation
        .normalize("NFKC")
        .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
        .trim()
        .toLocaleLowerCase(),
      detector: "corpus_candidate" as const,
      disposition: "unresolved" as const,
      reasonCode: "TYPED_DESIGNATION_CANDIDATE",
      candidateIds: [],
    })),
  ];
  const referentCoverageGaps = selectReferentCoverageGaps({
    blocks: targetableBlocks,
    scaffold: coverageScaffold,
  });
  const noDurableReferentGapIds: string[] = [];
  const targetedCoverageGaps: TargetedCoverageGap[] = [];
  const noMaterialClaimGapIds: string[] = [];
  const currentChapterRefs = new Set<string>();
  const currentChapterRegistry: Array<{
    ref: string;
    preferredName: string;
    kind: string;
  }> = [];
  const currentResolutionRegistry: CurrentResolutionEntry[] = [];
  const resolutionReviewAssignments: ResolutionReviewAssignment[] = [];
  let totalCandidateCount = 0;
  let deterministicRejectedCount = 0;
  const priorReferences: ResolvedPriorReference[] = [];

  const chunks = chunkBlocks(input.blocks, headingContextOnly);
  const priorReferencesForBlocks = (
    blocks: readonly { id: string }[],
  ) => filterPriorReferencesForBlocks(priorReferences, blocks);
  const priorReferencesForChunk = (
    chunk: (typeof chunks)[number],
  ) =>
    priorReferencesForBlocks([
      ...chunk.context,
      ...chunk.target,
    ]);
  const inputConfig = input.config;
  const edgeDemotionOptions = {
    demoteMatrixFusedRelationships:
      inputConfig.RELATIONSHIP_MATRIX_DEMOTION !== "0",
    demoteEpisodicRelationships:
      inputConfig.RELATIONSHIP_DURABILITY_DEMOTION !== "0",
  };
  const basePacketFor = (chunk: (typeof chunks)[number]) => ({
      currentChapter: input.chapter,
      controlledValues: {
        entityKinds: entityKindValues,
        importance: importanceValues,
        epistemicStatus: epistemicValues,
        detailKinds: detailKindValues,
        nameKinds: [
          "name",
          "alias",
          "title",
          "translation",
          "provisional",
        ],
      },
      priorReferences: priorReferencesForChunk(chunk),
      contextOnlyBlocks: chunk.context.map((block) => ({
        blockId: block.id,
        kind: block.kind,
        text: block.text,
      })),
      targetBlocks: chunk.target.map((block) => ({
        blockId: block.id,
        kind: block.kind,
        text: block.text,
      })),
    });
  const runPhase = async <Output>(
    chunk: (typeof chunks)[number],
    phaseInput: {
      phase: string;
      task: string;
      outputContract: Record<string, string>;
      currentRegistry: typeof currentChapterRegistry;
      additionalContext?: Record<string, unknown>;
    } & ExtractionPhaseSchemaContract<Output>,
  ) => {
      const basePacket = basePacketFor(chunk);
      const requestPacket = {
        ...basePacket,
        task: phaseInput.task,
        outputContract: phaseInput.outputContract,
        currentChapterRegistry: phaseInput.currentRegistry,
        ...phaseInput.additionalContext,
      };
      const demonstration =
        phaseInput.phase === "relationships_details" &&
        inputConfig.EXTRACT_PERSONA_IDENTITY_CONTRACT !== "0"
          ? relationshipsDetailsPersonaDemonstration
          : extractionPhaseDemonstrations[
              phaseInput.phase as keyof typeof extractionPhaseDemonstrations
            ];
      const systemPrompt =
        `${extractionProtocol}\n\n` +
        `${spoilerNeutralSeriesPrimer}\n\n` +
        extractionDemonstrationGuide;
      const schemasForPacket = (packet: Record<string, unknown>) => {
        if (phaseInput.schemasForPacket) {
          return phaseInput.schemasForPacket(packet);
        }
        return {
          tolerantSchema: phaseInput.tolerantSchema,
          wireSchema: phaseInput.wireSchema,
        };
      };
      const initialSchemas = schemasForPacket(requestPacket);
      let result: { output: Output; cacheHit: boolean };
      try {
        result = await cachedPhaseExtraction(
        inputConfig,
        phaseInput.phase,
        requestPacket,
        initialSchemas.tolerantSchema,
        initialSchemas.wireSchema,
        {
          systemPrompt,
          demonstration,
        },
        extractionGenerationContract,
        async () => {
          const extractWithBudget = (
            packet: typeof requestPacket,
            numPredict: number,
            budgetHasFallback: boolean,
          ) => {
            const packetSchemas = schemasForPacket(packet);
            return structuredChat(
              inputConfig,
              packetSchemas.tolerantSchema,
              [
                {
                  role: "system",
                  content: systemPrompt,
                },
                ...(demonstration
                  ? [
                      {
                        role: "user" as const,
                        content: JSON.stringify(demonstration.user),
                      },
                      {
                        role: "assistant" as const,
                        content: JSON.stringify(demonstration.assistant),
                      },
                    ]
                  : []),
                { role: "user", content: JSON.stringify(packet) },
              ],
              {
                operation: `extract:${phaseInput.phase}`,
                think: extractionGenerationContract.think,
                numPredict,
                maxRepairs:
                  extractionGenerationContract.structuredRepairAttempts,
                timeoutMaxRetries: inputConfig.EXTRACT_FAIL_CLOSED !== "0" ? 3 : undefined,
                isRetryable: extractionBudgetRetryPolicy(
                  inputConfig,
                  budgetHasFallback,
                ),
                formatSchema: packetSchemas.wireSchema,
              },
            );
          };
          const splitPacketsFor = (
            packet: typeof requestPacket,
            depth: number,
          ) => {
            const split =
              depth <
              extractionGenerationContract.adaptiveTargetSplitDepth
                ? splitExtractionTargetBlocks(packet.targetBlocks)
                : null;
            return split
              ? partitionExtractionRequestForSplit(packet, split)
              : null;
          };
          const extractAdaptively = async (
            packet: typeof requestPacket,
            splitPath: string,
            depth: number,
          ): Promise<Output> => {
            let lastError: unknown;
            const splitPackets = splitPacketsFor(packet, depth);
            const budgets = extractionGenerationContract.structuredOutputBudgets;
            for (const [budgetIndex, budget] of budgets.entries()) {
              try {
                return await extractWithBudget(
                  packet,
                  budget,
                  budgetIndex < budgets.length - 1 || splitPackets !== null,
                );
              } catch (error) {
                lastError = error;
                if (!isAdaptiveExtractionFailure(error)) {
                  throw error;
                }
                if (
                  error instanceof Error &&
                  error.message !==
                    "OLLAMA_STRUCTURED_OUTPUT_BUDGET_EXHAUSTED"
                ) {
                  break;
                }
              }
            }
            if (!splitPackets) throw lastError;
            const left = await extractAdaptively(
              splitPackets[0],
              `${splitPath}a`,
              depth + 1,
            );
            const right = await extractAdaptively(
              splitPackets[1],
              `${splitPath}b`,
              depth + 1,
            );
            return schemasForPacket(packet).tolerantSchema.parse(
              mergeSplitPhaseOutputs(
                namespaceSplitCandidates(left, `${splitPath}a`, inputConfig.EXTRACT_SCOPED_INVENTORY_REFS !== "0"),
                namespaceSplitCandidates(right, `${splitPath}b`, inputConfig.EXTRACT_SCOPED_INVENTORY_REFS !== "0"),
              ),
            );
          };
          try {
            return await extractAdaptively(requestPacket, "split", 0);
          } catch (error) {
            const reason =
              error instanceof Error &&
              /^[A-Z0-9_:.-]+$/.test(error.message)
                ? error.message
                : "FAILED";
            throw new Error(
              `EXTRACT_PHASE_${phaseInput.phase.toLocaleUpperCase()}:${reason}`,
              { cause: error },
            );
          }
        },
      );
      } catch (error) {
        if (inputConfig.EXTRACT_FAIL_CLOSED !== "0") throw error;
        const failureCode =
          error instanceof Error ? error.message : "UNKNOWN";
        // Explicit legacy arm only. An empty fallback loses proposals; coverage
        // telemetry is not proof that those proposals will be recovered later.
        // Successful generation alone is cached, never this fabricated output.
        const degraded = initialSchemas.tolerantSchema.safeParse({});
        if (!isDegradableExtractionFailure(failureCode) || !degraded.success) {
          throw error;
        }
        process.stdout.write(
          `${JSON.stringify({
            stage: "extract_phase_degraded",
            chapter: input.chapter,
            phase: phaseInput.phase,
            failureCode,
            fallback: "empty_pass_output",
          })}\n`,
        );
        result = { output: degraded.data, cacheHit: false };
      }
      return { ...result, requestPacket };
    };
  for (const [chunkIndex, chunk] of chunks.entries()) {
    reportProgress({
      chapter: input.chapter,
      stage: "extract",
      pass: "inventory",
      window: chunkIndex + 1,
      windows: chunks.length,
      state: "running",
    });
    const entityPhase = await runPhase(chunk, {
      phase: "entities_aliases",
      task: extractionTaskForPhase("entities_aliases", inputConfig),
      outputContract: {
        entities: extractionContract.entities,
        aliases: extractionContract.aliases,
      },
      currentRegistry: [],
      // Parse the same strict wire contract supplied to the model. Accepting
      // arbitrary records here used to turn malformed model output into
      // silently missing referents during normalization. Legacy aliases must
      // stay source-local so they can be promoted into reviewable referents.
      schemasForPacket: () => {
        const schema = withExactSourceLocalAliasTargets(
          wireEntityAliasOutputSchema,
        );
        return {
          tolerantSchema: tolerantEntityAliasOutputSchema,
          wireSchema: schema,
        };
      },
      additionalContext: { priorReferences: [] },
    });
    const chunkReferentGaps = referentCoverageGaps.filter((gap) =>
      chunk.target.some((block) => block.id === gap.blockId),
    );
    const entityRecallPhase = await runPhase(chunk, {
      phase: "entities_recall",
      task: extractionTaskForPhase("entities_recall", inputConfig),
      outputContract: {
        gapResolutions:
          "Exactly one { gapId, disposition: referent_proposed | no_durable_referent, rationale } for every supplied referent gap.",
        entities: extractionContract.entities,
        aliases: extractionContract.aliases,
      },
      currentRegistry: [],
      schemasForPacket: (packet) => {
        const schema = withExactSourceLocalAliasTargets(
          withExactGapResolutionIds(
            wireEntityRecallOutputSchema,
            packetGapIds(packet, "referentGaps"),
          ),
        );
        return {
          tolerantSchema: tolerantEntityRecallParseSchema,
          wireSchema: schema,
        };
      },
      additionalContext: {
        priorReferences: [],
        referentGaps: chunkReferentGaps,
      },
    });
    // Post-parse proposal/candidate correspondence TELEMETRY
    // (EXTRACT_RECALL_PROPOSAL_VERIFIED; "0" silences it) — observability
    // only, never validation, never repair.
    reportUnaccountedRecallProposals(
      inputConfig,
      { chapter: input.chapter, window: chunkIndex },
      entityRecallPhase.output,
      chunkReferentGaps,
    );
    const referentGapResolutions =
      entityRecallPhase.output.gapResolutions;
    noDurableReferentGapIds.push(
      ...referentGapResolutions
        .filter(
          (resolution) =>
            resolution.disposition === "no_durable_referent",
        )
        .map((resolution) => resolution.gapId),
    );
    const primaryCandidateCount =
      entityPhase.output.entities.length + entityPhase.output.aliases.length;
    const recallCandidateCount =
      entityRecallPhase.output.entities.length +
      entityRecallPhase.output.aliases.length;
    coverageWorkItems.push(
      completedCoverageWorkItem({
        windowIndex: chunkIndex,
        protocol: "entity_inventory",
        targetBlockIds: chunk.target.map((block) => block.id),
        contextBlockIds: chunk.context.map((block) => block.id),
        request: entityPhase.requestPacket,
        output: entityPhase.output,
        cacheHit: entityPhase.cacheHit,
        candidateCount: primaryCandidateCount,
        acceptedCount: primaryCandidateCount,
      }),
      completedCoverageWorkItem({
        windowIndex: chunkIndex,
        protocol: "entity_recall",
        targetBlockIds: chunk.target.map((block) => block.id),
        contextBlockIds: chunk.context.map((block) => block.id),
        request: entityRecallPhase.requestPacket,
        output: {
          ...entityRecallPhase.output,
          gapResolutions: referentGapResolutions,
          unresolvedGapIds: [],
        },
        cacheHit: entityRecallPhase.cacheHit,
        candidateCount: recallCandidateCount,
        acceptedCount: recallCandidateCount,
        auditPayload: {
          referentGaps: chunkReferentGaps,
          gapResolutions: referentGapResolutions,
          unresolvedGapIds: [],
          rejectedResolutionCount: 0,
        },
      }),
    );
    const combinedEntityPhase = tolerantEntityAliasOutputSchema.parse(
      mergeSplitPhaseOutputs(
        mergeSplitPhaseOutputs(
          namespaceSplitCandidates(entityPhase.output, "primary", inputConfig.EXTRACT_SCOPED_INVENTORY_REFS !== "0"),
          namespaceSplitCandidates(entityRecallPhase.output, "recall", inputConfig.EXTRACT_SCOPED_INVENTORY_REFS !== "0"),
        ),
        namespaceSplitCandidates(
          {
            entities: typedEntityCandidates.filter((candidate) =>
              chunk.target.some(
                (block) => block.id === candidate.blockId,
              ),
            ),
            aliases: [],
          },
          "typed",
          inputConfig.EXTRACT_SCOPED_INVENTORY_REFS !== "0",
        ),
      ),
    );
    const normalizedEntityChunk = reportWireNormalizationLoss(
      "entities_aliases",
      normalizeEntityAliasWireOutput(combinedEntityPhase),
    );
    const reviewableEntityChunk =
      promoteInventoryDesignationsToReferents(
        normalizedEntityChunk.output,
      );
    const sourceLocalEntities =
      filterIndependentEntityDiscoveries(
      reviewableEntityChunk,
      chunk.target,
      input.historian,
      currentChapterRefs,
      deterministicEntityFilterOptions(inputConfig),
    );
    totalCandidateCount +=
      candidates(normalizedEntityChunk.output).length +
      normalizedEntityChunk.rejectedCount;
    const sourceLocalOutput = namespaceChunkOutput(
      sourceLocalEntities.output,
      chunkIndex,
    );
    const resolution = await resolveInventoryEntities({
      config: input.config,
      historian: input.historian,
      chapter: input.chapter,
      // Identity continuity often lives in the paragraphs surrounding the
      // designation ("the man in the top hat" before a proper name, or a
      // viewpoint transition before a new embodied name). Evidence remains
      // target-block exact, but the resolver receives bounded adjacent story
      // context from the complete chapter.
      blocks: input.blocks,
      output: sourceLocalOutput,
      currentRegistry: currentResolutionRegistry,
      priorReferenceOffset: priorReferences.length,
    });
    priorReferences.push(...resolution.priorReferences);
    resolutionReviewAssignments.push(
      ...resolution.reviewAssignments,
    );
    const knownEntityRefs = new Set([
      ...currentChapterRefs,
      ...resolution.output.entities.map((entity) => entity.ref),
    ]);
    const deterministicEntities = filterDeterministicallySupported(
      resolution.output,
      chunk.target,
      input.historian,
      knownEntityRefs,
      deterministicEntityFilterOptions(inputConfig),
    );
    const acceptedNewRefs = new Set(
      deterministicEntities.output.entities.map((entity) => entity.ref),
    );
    currentResolutionRegistry.push(
      ...resolution.currentEntries.filter(
        (entry) =>
          !entry.ref.startsWith("new:") ||
          acceptedNewRefs.has(entry.ref),
      ),
    );
    deterministicRejectedCount +=
      normalizedEntityChunk.rejectedCount +
      sourceLocalEntities.rejectedCount +
      deterministicEntities.rejectedCount;
    const chunkEntityOutput = deterministicEntities.output;
    coverageWorkItems.push(
      completedCoverageWorkItem({
        windowIndex: chunkIndex,
        protocol: "entity_merge",
        targetBlockIds: chunk.target.map((block) => block.id),
        contextBlockIds: chunk.context.map((block) => block.id),
        request: {
          primaryOutputHash: coverageWorkItems.at(-2)?.outputHash,
          recallOutputHash: coverageWorkItems.at(-1)?.outputHash,
          typedDesignationCandidateKeys:
            typedDesignationCandidates
              .filter((candidate) =>
                chunk.target.some(
                  (block) => block.id === candidate.blockId,
                ),
              )
              .map((candidate) => candidate.candidateKey)
              .sort(),
          resolutionDecisionHash: sha256(
            JSON.stringify(resolution.decisions),
          ),
        },
        output: {
          ...chunkEntityOutput,
          resolutionDecisions: resolution.decisions,
        },
        cacheHit:
          entityPhase.cacheHit &&
          entityRecallPhase.cacheHit &&
          resolution.cacheHit,
        candidateCount:
          Math.max(
            candidates(normalizedEntityChunk.output).length +
              normalizedEntityChunk.rejectedCount,
            candidates(chunkEntityOutput).length,
          ),
        acceptedCount: candidates(chunkEntityOutput).length,
      }),
    );
    for (const entity of chunkEntityOutput.entities) {
      currentChapterRefs.add(entity.ref);
      currentChapterRegistry.push({
        ref: entity.ref,
        preferredName: entity.preferredName,
        kind: entity.kind,
      });
    }
    accumulated.entities.push(...chunkEntityOutput.entities);
    accumulated.aliases.push(...chunkEntityOutput.aliases);
    reportProgress({
      chapter: input.chapter,
      stage: "extract",
      pass: "inventory",
      window: chunkIndex + 1,
      windows: chunks.length,
      state: "validated",
      rejected:
        normalizedEntityChunk.rejectedCount +
        sourceLocalEntities.rejectedCount +
        deterministicEntities.rejectedCount,
      cache:
        entityPhase.cacheHit &&
        entityRecallPhase.cacheHit &&
        resolution.cacheHit
          ? "hit"
          : "miss",
    });
  }

  // The per-referent resolver is a proposal stage. Review its complete
  // chapter partition while the original source-local referents still exist,
  // then freeze that partition exactly once before any claim can be authored
  // against it. This is where both false splits (Zhou/Klein) and false joins
  // (Benson/Klein) can still be repaired without rewriting downstream facts.
  const initialPriorReferenceCount = priorReferences.length;
  const identityReview = await reviewChapterAssignments({
    config: input.config,
    historian: input.historian,
    chapter: input.chapter,
    blocks: input.blocks,
    assignments: resolutionReviewAssignments,
    priorReferenceOffset: initialPriorReferenceCount,
  });
  accumulated.entities.splice(
    0,
    accumulated.entities.length,
    ...identityReview.output.entities,
  );
  accumulated.aliases.splice(
    0,
    accumulated.aliases.length,
    ...identityReview.output.aliases,
  );
  priorReferences.splice(
    0,
    priorReferences.length,
    ...identityReview.priorReferences,
  );
  currentChapterRefs.clear();
  for (const entity of accumulated.entities) {
    currentChapterRefs.add(entity.ref);
  }
  reportProgress({
    chapter: input.chapter,
    stage: "validate",
    gate: "chapter_identity_review",
    referents: identityReview.referentCount,
    existing: identityReview.review.decisions.filter(
      (decision) => decision.decision === "existing",
    ).length,
    created: identityReview.review.decisions.filter(
      (decision) => decision.decision === "new",
    ).length,
    unresolved: identityReview.review.decisions.filter(
      (decision) => decision.decision === "unresolved",
    ).length,
  });

  // Claims see one object record with every designation learned during
  // inventory. A later proper name no longer lives in a detached alias array
  // while claims continue to see only the original vague heading.
  const {
    registry: claimRegistry,
    referenceMap: claimReferenceMap,
  } = buildChapterObjectRegistry(
    accumulated,
    input.blocks,
    [
      ...new Map(
        priorReferences.map((reference) => [
          reference.receiptId,
          {
            ref: reference.receiptId,
            preferredName: reference.knownName,
            kind: reference.knownKind,
            nameKind: reference.knownNameKind,
          },
        ]),
      ).values(),
    ],
    identityReview.mentionBindings,
  );
  const reviewedClaimContext = new Map<string, ReturnType<typeof projectReviewedIdentityCardContext>>();
  const reviewedClaimDistinctions = new Map<string, Array<{
    otherRef: string;
    chapter: number;
    recordId: string;
    status: "historical_review_not_binding";
  }>>();
  const reviewedCurrentByRef = new Map<string, Array<{
    referentHandle: string;
    reviewedMeaning: string;
    exactSource: string;
    blockId: string;
    exactSourceHash: string;
  }>>();
  const persistentReviewContext =
    input.config.IDENTITY_REVIEW_PERSISTENT_CONTEXT !== "0" &&
    identityComparisonReviewEnabled(input.config);
  if (persistentReviewContext) {
    const comparisonByHandle = new Map(identityReview.acceptedComparisons.map(
      (comparison) => [comparison.referentHandle, comparison],
    ));
    for (const binding of identityReview.mentionBindings) {
      const comparison = comparisonByHandle.get(binding.referentHandle);
      if (!comparison) throw new Error("IDENTITY_CONTEXT_CURRENT_REVIEW_MISSING");
      const values = reviewedCurrentByRef.get(binding.entityRef) ?? [];
      values.push({
        referentHandle: binding.referentHandle,
        reviewedMeaning: comparison.currentMeaning,
        exactSource: binding.evidenceQuote,
        blockId: binding.blockId,
        exactSourceHash: sha256(binding.evidenceQuote),
      });
      reviewedCurrentByRef.set(binding.entityRef, values);
    }
    const selected = [...new Map(priorReferences.map((reference) => [
      reference.receiptId, reference,
    ])).values()].flatMap((reference) => {
      const entityId = input.historian.resolveReference(reference.receiptId);
      return entityId ? [{ ...reference, entityId }] : [];
    });
    const ids = [...new Set(selected.map((reference) => reference.entityId))];
    for (let start = 0; start < ids.length; start += 8) {
      const context = await input.historian.loadReviewedIdentityContextForEntities(
        ids.slice(start, start + 8),
      );
      for (const [id, entry] of context?.byEntityId ?? [])
        reviewedClaimContext.set(id, projectReviewedIdentityCardContext(entry));
    }
    // Exact designation equality only ROUTES a small comparison context;
    // neither matching words nor a historical distinction adjudicates identity.
    const selectedByName = new Map<string, typeof selected>();
    for (const reference of selected) {
      const key = reference.knownName.normalize("NFKC").toLocaleLowerCase();
      const group = selectedByName.get(key) ?? [];
      if (!group.some((member) => member.entityId === reference.entityId))
        group.push(reference);
      selectedByName.set(key, group);
    }
    for (const group of selectedByName.values()) {
      if (group.length < 2) continue;
      for (const subject of group) {
        const compared = [subject, ...group.filter((other) =>
          other.entityId !== subject.entityId,
        ).slice(0, 7)];
        const context = await input.historian.loadReviewedIdentityContextForEntities(
          compared.map((reference) => reference.entityId),
        );
        for (const record of context?.distinctions ?? []) {
          if (record.leftCandidateId !== subject.entityId &&
              record.rightCandidateId !== subject.entityId) continue;
          const otherId = record.leftCandidateId === subject.entityId
            ? record.rightCandidateId : record.leftCandidateId;
          const otherRef = compared.find((reference) => reference.entityId === otherId)?.receiptId;
          if (!otherRef) continue;
          const links = reviewedClaimDistinctions.get(subject.receiptId) ?? [];
          if (!links.some((link) => link.recordId === record.id))
            links.push({
              otherRef,
              chapter: record.visibleFromChapter,
              recordId: record.id,
              status: "historical_review_not_binding",
            });
          reviewedClaimDistinctions.set(subject.receiptId, links);
        }
      }
    }
  }
  const chapterComponentRegistry = claimRegistry.map((entry) => {
    const resolvedRef = claimReferenceMap.get(entry.ref) ?? entry.ref;
    const priorId = persistentReviewContext
      ? input.historian.resolveReference(resolvedRef)
      : undefined;
    const priorContext = priorId ? reviewedClaimContext.get(priorId) : undefined;
    const distinctions = persistentReviewContext
      ? reviewedClaimDistinctions.get(resolvedRef)
      : undefined;
    const currentValues = persistentReviewContext
      ? reviewedCurrentByRef.get(resolvedRef)
      : undefined;
    return {
      ...entry,
      ref: resolvedRef,
      ...(priorContext ? { reviewedIdentityContext: priorContext } : {}),
      ...(distinctions?.length
        ? { reviewedIdentityDistinctions: distinctions }
        : {}),
      ...(currentValues?.length ? { currentChapterReviewedIdentity: {
        mentionCount: currentValues.length,
        origin: currentValues[0]!,
        latest: currentValues.length > 1 ? currentValues.at(-1)! : null,
        historyScope: "current_chapter_origin_and_latest_only" as const,
      } } : {}),
    };
  });
  const claimHandleByResolvedRef = new Map(
    [...claimReferenceMap].map(([handle, resolvedRef]) => [
      resolvedRef,
      handle,
    ]),
  );
  const claimPriorContextForChunk = (
    chunk: (typeof chunks)[number],
  ) =>
    priorReferencesForChunk(chunk).flatMap((reference) => {
      const registryRef = claimHandleByResolvedRef.get(
        reference.receiptId,
      );
      return registryRef
        ? [{
            registryRef,
            currentMention: reference.currentMention,
            blockId: reference.blockId,
            knownName: reference.knownName,
            knownKind: reference.knownKind,
            knownNameKind: reference.knownNameKind,
          }]
        : [];
    });

  for (const [chunkIndex, chunk] of chunks.entries()) {
    const chunkPriorContext = claimPriorContextForChunk(chunk);
    reportProgress({
      chapter: input.chapter,
      stage: "extract",
      pass: "claims",
      window: chunkIndex + 1,
      windows: chunks.length,
      state: "running",
    });
    const observationPhase = await runPhase(chunk, {
      phase: "observations",
      task: extractionTaskForPhase("observations", inputConfig),
      outputContract: {
        observations: extractionContract.observations,
      },
      currentRegistry: claimRegistry,
      additionalContext: {
        priorReferences: chunkPriorContext,
      },
      schemasForPacket: (packet) => {
        const schema = withExactClaimReferences(
          wireObservationOutputSchema,
          packetClaimReferences(packet),
        );
        return {
          tolerantSchema: tolerantObservationOutputSchema,
          wireSchema: schema,
        };
      },
    });
    const relationshipPhase = await runPhase(chunk, {
      phase: "relationships_details",
      task: extractionTaskForPhase("relationships_details", inputConfig),
      outputContract: {
        relationships: extractionContract.relationships,
        details: extractionContract.details,
      },
      currentRegistry: claimRegistry,
      additionalContext: {
        priorReferences: chunkPriorContext,
      },
      schemasForPacket: (packet) => {
        const schema = withExactClaimReferences(
          wireRelationshipDetailOutputSchema,
          packetClaimReferences(packet),
        );
        return {
          tolerantSchema: tolerantRelationshipDetailOutputSchema,
          wireSchema: schema,
        };
      },
    });
    const observationCandidateCount =
      observationPhase.output.observations.length;
    const relationshipCandidateCount =
      relationshipPhase.output.relationships.length +
      relationshipPhase.output.details.length;
    const wireClaimOutput: TolerantWireExtractionOutput = {
      entities: [],
      aliases: [],
      observations: observationPhase.output.observations.map((candidate) => ({
        ...candidate,
        candidateId: `observation:${String(candidate.candidateId ?? "")}`,
      })),
      relationships: relationshipPhase.output.relationships.map(
        (candidate) => ({
          ...candidate,
          candidateId: `relationship:${String(candidate.candidateId ?? "")}`,
        }),
      ),
      details: relationshipPhase.output.details.map((candidate) => ({
        ...candidate,
        candidateId: `detail:${String(candidate.candidateId ?? "")}`,
      })),
    };
    const normalizedChunk = reportWireNormalizationLoss(
      "claims",
      normalizeWireOutput(
        wireClaimOutput,
        claimRegistry,
        edgeDemotionOptions,
      ),
    );
    const rawChunkOutput = remapExtractionReferences(
      normalizedChunk.output,
      claimReferenceMap,
    );
    totalCandidateCount +=
      candidates(rawChunkOutput).length + normalizedChunk.rejectedCount;
    const deterministic = filterDeterministicallySupported(
      rawChunkOutput,
      chunk.target,
      input.historian,
      currentChapterRefs,
    );
    deterministicRejectedCount +=
      normalizedChunk.rejectedCount + deterministic.rejectedCount;
    const chunkOutput = namespaceChunkOutput(
      deterministic.output,
      chunkIndex,
    );
    coverageWorkItems.push(
      completedCoverageWorkItem({
        windowIndex: chunkIndex,
        protocol: "observations",
        targetBlockIds: chunk.target.map((block) => block.id),
        contextBlockIds: chunk.context.map((block) => block.id),
        request: observationPhase.requestPacket,
        output: {
          observations: chunkOutput.observations,
        },
        cacheHit: observationPhase.cacheHit,
        // Demoted relationships are genuine observation candidates for this
        // window — counting them here keeps acceptedCount <= candidateCount
        // (the DB check constraint) when the edge guards reroute candidates.
        candidateCount:
          observationCandidateCount +
          normalizedChunk.demotedRelationshipCount,
        acceptedCount: chunkOutput.observations.length,
      }),
      completedCoverageWorkItem({
        windowIndex: chunkIndex,
        protocol: "relationships_details",
        targetBlockIds: chunk.target.map((block) => block.id),
        contextBlockIds: chunk.context.map((block) => block.id),
        request: relationshipPhase.requestPacket,
        output: {
          relationships: chunkOutput.relationships,
          details: chunkOutput.details,
        },
        cacheHit: relationshipPhase.cacheHit,
        candidateCount: relationshipCandidateCount,
        acceptedCount:
          chunkOutput.relationships.length + chunkOutput.details.length,
      }),
    );
    accumulated.observations.push(...chunkOutput.observations);
    accumulated.relationships.push(...chunkOutput.relationships);
    accumulated.details.push(...chunkOutput.details);

    const claimRecallPhase = await runPhase(chunk, {
      phase: "claim_recall",
      task: extractionTaskForPhase("claim_recall", inputConfig),
      outputContract: {
        observations: extractionContract.observations,
        relationships: extractionContract.relationships,
        details: extractionContract.details,
      },
      currentRegistry: claimRegistry,
      schemasForPacket: (packet) => {
        const claimSchema = withExactClaimReferences(
          wireClaimOutputSchema,
          packetClaimReferences(packet),
        );
        return {
          tolerantSchema: tolerantClaimOutputSchema,
          wireSchema: claimSchema,
        };
      },
      additionalContext: {
        priorReferences: chunkPriorContext,
        existingClaims: claimsForModelRecall(
          chunkOutput,
          claimHandleByResolvedRef,
        ),
      },
    });
    const claimRecallCandidateCount =
      claimRecallPhase.output.observations.length +
      claimRecallPhase.output.relationships.length +
      claimRecallPhase.output.details.length;
    const normalizedClaimRecall = reportWireNormalizationLoss(
      "claim_recall",
      normalizeWireOutput(
        {
          entities: [],
          aliases: [],
          observations: claimRecallPhase.output.observations.map(
            (candidate) => ({
              ...candidate,
              candidateId: `claim-recall-observation:${String(candidate.candidateId ?? "")}`,
            }),
          ),
          relationships: claimRecallPhase.output.relationships.map(
            (candidate) => ({
              ...candidate,
              candidateId: `claim-recall-relationship:${String(candidate.candidateId ?? "")}`,
            }),
          ),
          details: claimRecallPhase.output.details.map((candidate) => ({
            ...candidate,
            candidateId: `claim-recall-detail:${String(candidate.candidateId ?? "")}`,
          })),
        },
        claimRegistry,
        edgeDemotionOptions,
      ),
    );
    const remappedClaimRecall = remapExtractionReferences(
      normalizedClaimRecall.output,
      claimReferenceMap,
    );
    const deterministicClaimRecall = filterDeterministicallySupported(
      remappedClaimRecall,
      chunk.target,
      input.historian,
      currentChapterRefs,
    );
    const claimRecallRejectedCount =
      normalizedClaimRecall.rejectedCount +
      deterministicClaimRecall.rejectedCount;
    const claimRecallOutput = namespaceChunkOutput(
      deterministicClaimRecall.output,
      chunkIndex,
    );
    accumulated.observations.push(...claimRecallOutput.observations);
    accumulated.relationships.push(...claimRecallOutput.relationships);
    accumulated.details.push(...claimRecallOutput.details);
    totalCandidateCount +=
      candidates(remappedClaimRecall).length +
      normalizedClaimRecall.rejectedCount;
    deterministicRejectedCount += claimRecallRejectedCount;
    coverageWorkItems.push(
      completedCoverageWorkItem({
        windowIndex: chunkIndex,
        protocol: "claim_recall",
        targetBlockIds: chunk.target.map((block) => block.id),
        contextBlockIds: chunk.context.map((block) => block.id),
        request: claimRecallPhase.requestPacket,
        output: {
          observations: claimRecallOutput.observations,
          relationships: claimRecallOutput.relationships,
          details: claimRecallOutput.details,
        },
        cacheHit: claimRecallPhase.cacheHit,
        candidateCount: claimRecallCandidateCount,
        acceptedCount:
          claimRecallOutput.observations.length +
          claimRecallOutput.relationships.length +
          claimRecallOutput.details.length,
      }),
    );

    const preliminaryCoverage = reconcileMentionCoverage({
      blocks: input.blocks,
      scaffold: coverageScaffold,
      output: accumulated,
      priorReferences,
      referentGaps: referentCoverageGaps,
      noDurableReferentGapIds,
      // Structural flag source so COVERAGE_CLAIM_DESIGNATION_MATCH reads from
      // the same config ensureProvenanceVersions records (the process.env
      // fallback remains for callers without a config object).
      config: inputConfig,
    });
    const coverageGaps = selectTargetedCoverageGaps({
      blocks: chunk.target,
      scaffold: preliminaryCoverage,
      registry: claimRegistry,
    });
    targetedCoverageGaps.push(...coverageGaps);
    const gapBlockIds = new Set(
      coverageGaps.map((gap) => gap.blockId),
    );
    const existingClaims = claimsForModelRecall(
      extractionOutputSchema.parse({
        entities: [],
        aliases: [],
        observations: [
          ...chunkOutput.observations,
          ...claimRecallOutput.observations,
        ],
        relationships: [
          ...chunkOutput.relationships,
          ...claimRecallOutput.relationships,
        ],
        details: [
          ...chunkOutput.details,
          ...claimRecallOutput.details,
        ],
      }),
      claimHandleByResolvedRef,
    );
    let gleanedOutput = extractionOutputSchema.parse({
      entities: [],
      aliases: [],
      observations: [],
      relationships: [],
      details: [],
    });
    let gleaningCacheHit = false;
    let gleaningCandidateCount = 0;
    let gleaningRejectedCount = 0;
    let gleaningResolutions: Array<{
      gapId: string;
      disposition: "claim_proposed" | "no_material_claim";
      rationale: string;
    }> = [];
    let gleaningRequest: unknown = {
      coverageGaps: [],
      existingClaims,
    };
    if (coverageGaps.length > 0) {
      const gleaningChunk = {
        context: chunk.context,
        target: chunk.target.filter((block) =>
          gapBlockIds.has(block.id),
        ),
      };
      const gleaningPhase = await runPhase(gleaningChunk, {
        phase: "targeted_gleaning",
        task: extractionTaskForPhase("targeted_gleaning", inputConfig),
        outputContract: {
          gapResolutions:
            "Exactly one { gapId, disposition: claim_proposed | no_material_claim, rationale } for each supplied coverage gap.",
          observations: extractionContract.observations,
          relationships: extractionContract.relationships,
          details: extractionContract.details,
        },
        currentRegistry: claimRegistry,
        schemasForPacket: (packet) => {
          const schema = withExactGapResolutionIds(
            withExactClaimReferences(
              wireTargetedGleaningOutputSchema,
              packetClaimReferences(packet),
            ),
            packetGapIds(packet, "coverageGaps"),
          );
          return {
            tolerantSchema: tolerantTargetedGleaningParseSchema,
            wireSchema: schema,
          };
        },
        additionalContext: {
          priorReferences:
            claimPriorContextForChunk(gleaningChunk),
          coverageGaps,
          existingClaims,
        },
      });
      gleaningRequest = gleaningPhase.requestPacket;
      gleaningCacheHit = gleaningPhase.cacheHit;
      gleaningCandidateCount =
        gleaningPhase.output.observations.length +
        gleaningPhase.output.relationships.length +
        gleaningPhase.output.details.length;
      gleaningResolutions = gleaningPhase.output.gapResolutions;
      noMaterialClaimGapIds.push(
        ...gleaningResolutions
          .filter(
            (resolution) =>
              resolution.disposition === "no_material_claim",
          )
          .map((resolution) => resolution.gapId),
      );
      const normalizedGleaning = reportWireNormalizationLoss(
        "targeted_gleaning",
        normalizeWireOutput(
          {
            entities: [],
            aliases: [],
            observations: gleaningPhase.output.observations.map(
              (candidate) => ({
                ...candidate,
                candidateId: `gleaning-observation:${String(candidate.candidateId ?? "")}`,
              }),
            ),
            relationships: gleaningPhase.output.relationships.map(
              (candidate) => ({
                ...candidate,
                candidateId: `gleaning-relationship:${String(candidate.candidateId ?? "")}`,
              }),
            ),
            details: gleaningPhase.output.details.map((candidate) => ({
              ...candidate,
              candidateId: `gleaning-detail:${String(candidate.candidateId ?? "")}`,
            })),
          },
          claimRegistry,
          edgeDemotionOptions,
        ),
      );
      const remappedGleaning = remapExtractionReferences(
        normalizedGleaning.output,
        claimReferenceMap,
      );
      const deterministicGleaning = filterDeterministicallySupported(
        remappedGleaning,
        gleaningChunk.target,
        input.historian,
        currentChapterRefs,
      );
      gleaningRejectedCount +=
        normalizedGleaning.rejectedCount +
        deterministicGleaning.rejectedCount;
      gleanedOutput = namespaceChunkOutput(
        deterministicGleaning.output,
        chunkIndex,
      );
      accumulated.observations.push(...gleanedOutput.observations);
      accumulated.relationships.push(...gleanedOutput.relationships);
      accumulated.details.push(...gleanedOutput.details);
      totalCandidateCount +=
        candidates(remappedGleaning).length +
        normalizedGleaning.rejectedCount;
      deterministicRejectedCount += gleaningRejectedCount;
    }
    coverageWorkItems.push(
      completedCoverageWorkItem({
        windowIndex: chunkIndex,
        protocol: "targeted_gleaning",
        targetBlockIds: [...gapBlockIds],
        contextBlockIds: chunk.context.map((block) => block.id),
        request: gleaningRequest,
        output: {
          gapResolutions: gleaningResolutions,
          observations: gleanedOutput.observations,
          relationships: gleanedOutput.relationships,
          details: gleanedOutput.details,
        },
        cacheHit: gleaningCacheHit,
        candidateCount: gleaningCandidateCount,
        acceptedCount:
          gleanedOutput.observations.length +
          gleanedOutput.relationships.length +
          gleanedOutput.details.length,
      }),
    );
    reportProgress({
      chapter: input.chapter,
      stage: "extract",
      pass: "claims",
      window: chunkIndex + 1,
      windows: chunks.length,
      state: "validated",
      rejected:
        normalizedChunk.rejectedCount +
        deterministic.rejectedCount +
        claimRecallRejectedCount,
      cache:
        observationPhase.cacheHit &&
        relationshipPhase.cacheHit &&
        claimRecallPhase.cacheHit
          ? "hit"
          : "miss",
    });
  }
  reportProgress({
    chapter: input.chapter,
    stage: "validate",
    state: "running",
  });
  const preserveReviewedMentions = identityOwnsMentions(input.config);
  const routeSelfRelationships = input.config.SELF_RELATIONSHIP_AS_OBSERVATION !== "0";
  const canonicalizationInput = routeSelfRelationships
    ? prepareSelfRelationshipsForReview(
        accumulated,
        (reference) => input.historian.resolveReference(reference),
      )
    : accumulated;
  const standaloneObservationCandidateIds = new Set<string>();
  if (routeSelfRelationships) {
    auditRecord("extraction_transform", {
      stage: "self_relationship_observation_route",
      before: accumulated,
      after: canonicalizationInput,
    });
    const retainedRelationshipIds = new Set(
      canonicalizationInput.relationships.map((candidate) => candidate.candidateId),
    );
    const routedCandidateIds = accumulated.relationships
      .filter((candidate) => !retainedRelationshipIds.has(candidate.candidateId))
      .map((candidate) => candidate.candidateId);
    for (const candidateId of routedCandidateIds) {
      standaloneObservationCandidateIds.add(candidateId);
    }
    if (routedCandidateIds.length > 0) {
      reportProgress({
        chapter: input.chapter,
        stage: "validate",
        gate: "self_relationship_observation_route",
        routedCandidateIds: JSON.stringify(routedCandidateIds),
      });
    }
  }
  // Identity is frozen. Duplicate-emission cleanup belongs before that owner,
  // not after it; do not rename, regroup, or discard its accepted mentions.
  const canonicalized = preserveReviewedMentions
    ? canonicalizationInput
    : mergeExactCurrentChapterEntities(canonicalizationInput);
  auditRecord("extraction_transform", { stage: "canonicalize", before: canonicalizationInput, after: canonicalized });
  const resolvedSelfFiltered = routeSelfRelationships
    ? canonicalized
    : prepareSelfRelationshipsForReview(
        canonicalized,
        (reference) => input.historian.resolveReference(reference),
        false,
      );
  const selfRelationshipRemovedIds = removedCandidateIds(
    canonicalized,
    resolvedSelfFiltered,
  );
  if (selfRelationshipRemovedIds.length > 0) {
    reportProgress({
      chapter: input.chapter,
      stage: "validate",
      gate: "resolved_self_relationship",
      removedCandidateIds: JSON.stringify(
        selfRelationshipRemovedIds,
      ),
    });
  }
  deterministicRejectedCount +=
    candidates(canonicalized).length -
    candidates(resolvedSelfFiltered).length;
  // Exact same-chapter claim duplicates (the post-review key below: resolved
  // refs, status and normalized wording) collapse before review, so each
  // distinct claim is reviewed once. The first emission survives. Measured in
  // run e: ~19% of review slots were such copies, mostly claim_recall
  // re-emissions. CLAIM_DEDUPE_BEFORE_REVIEW=0 reviews every copy again.
  const reviewInput = input.config.CLAIM_DEDUPE_BEFORE_REVIEW !== "0"
    ? deduplicateValidatedClaims(
        resolvedSelfFiltered,
        (reference) => input.historian.resolveReference(reference),
        preserveReviewedMentions,
      )
    : resolvedSelfFiltered;
  const preReviewDuplicateIds = removedCandidateIds(resolvedSelfFiltered, reviewInput);
  if (preReviewDuplicateIds.length > 0) {
    reportProgress({
      chapter: input.chapter,
      stage: "validate",
      gate: "same_chapter_claim_identity_before_review",
      removedCandidateIds: JSON.stringify(preReviewDuplicateIds),
    });
  }
  deterministicRejectedCount += preReviewDuplicateIds.length;
  const allSurvivingCandidates = candidates(reviewInput);
  auditRecord("component_review_input", {
    output: reviewInput,
    registry: chapterComponentRegistry,
    standaloneObservationCandidateIds: [...standaloneObservationCandidateIds],
  });
  const expectedIds = new Set(
    allSurvivingCandidates.map((candidate) => candidate.candidateId),
  );
  const componentReview = await reviewExtractionComponents({
    config: input.config,
    historian: input.historian,
    chapter: input.chapter,
    blocks: input.blocks,
    output: reviewInput,
    registry: chapterComponentRegistry,
    reviewedIdentity: identityReview.output,
    standaloneObservationCandidateIds,
  });
  const reviewed = componentReview.output;
  auditRecord("component_review_output", componentReview);
  const componentRejectedCandidateIds = removedCandidateIds(
    reviewInput,
    reviewed,
  );
  if (componentRejectedCandidateIds.length > 0) {
    reportProgress({
      chapter: input.chapter,
      stage: "validate",
      gate: "component_review",
      removedCandidateIds: JSON.stringify(
        componentRejectedCandidateIds,
      ),
    });
  }
  deterministicRejectedCount +=
    componentRejectedCandidateIds.length;
  reportProgress({
    chapter: input.chapter,
    stage: "validate",
    state: "validated",
    candidates: expectedIds.size,
    accepted: candidates(reviewed).length,
    components: componentReview.componentCount,
  });
  const deduplicated = deduplicateValidatedClaims(
    reviewed,
    (reference) => input.historian.resolveReference(reference),
    preserveReviewedMentions,
  );
  const duplicateCandidateIds = removedCandidateIds(
    reviewed,
    deduplicated,
  );
  if (duplicateCandidateIds.length > 0) {
    reportProgress({
      chapter: input.chapter,
      stage: "validate",
      gate: "same_chapter_claim_identity",
      removedCandidateIds: JSON.stringify(duplicateCandidateIds),
    });
  }
  deterministicRejectedCount += duplicateCandidateIds.length;
  const validated = pruneOrphanEntities(
    deduplicated,
    preserveReviewedMentions,
  );
  auditRecord("extraction_transform", { stage: "post_review_cleanup", reviewed, deduplicated, validated });
  // Observability: the orphan guard used to delete entities with no reporting,
  // hiding component-review-accepted names that lost their claims. Surface
  // every dropped entity ref so the audit pass can see what the structural
  // cleanup removed after review.
  const prunedEntityRefs = deduplicated.entities
    .filter(
      (entity) =>
        !validated.entities.some((kept) => kept.ref === entity.ref),
    )
    .map((entity) => entity.ref);
  if (prunedEntityRefs.length > 0) {
    reportProgress({
      chapter: input.chapter,
      stage: "validate",
      gate: "orphan_prune",
      removedCandidateIds: JSON.stringify(prunedEntityRefs),
    });
  }
  coverageWorkItems.push(
    completedCoverageWorkItem({
      windowIndex: 0,
      protocol: "semantic_validation",
      targetBlockIds: input.blocks.map((block) => block.id),
      contextBlockIds: [],
      request: {
        candidateIds: [...expectedIds].sort(),
        identityReferentCount: identityReview.referentCount,
      },
      output: {
        acceptedCandidateIds: [
          ...componentReview.acceptedCandidateIds,
        ].sort(),
        componentCount: componentReview.componentCount,
        identityDecisions: identityReview.review.decisions,
      },
      cacheHit:
        componentReview.cacheHit && identityReview.cacheHit,
      candidateCount: expectedIds.size,
      acceptedCount: candidates(reviewed).length,
      auditPayload: {
        componentCount: componentReview.componentCount,
        identityOwnedCandidateIds: componentReview.identityOwnedCandidateIds,
        identityReview: {
          referentCount: identityReview.referentCount,
          decisions: identityReview.review.decisions,
          ...(identityReview.namingDecisions.length ? { namingDecisions: identityReview.namingDecisions } : {}),
          toolTrace: identityReview.toolTrace,
          ...(identityReview.mentionBindings.length ? { mentionBindings: identityReview.mentionBindings } : {}),
        },
        reviews: componentReview.reviews,
        jevShadow: componentReview.jevShadow,
        rejectedCandidateIds:
          componentRejectedCandidateIds.sort(),
      },
    }),
  );
  const coverage = chapterCoverageManifestSchema.parse({
    chapter: input.chapter,
    workItems: coverageWorkItems,
    mentions: reconcileMentionCoverage({
      blocks: input.blocks,
      scaffold: coverageScaffold,
      output: validated,
      priorReferences,
      resolvedMentions: identityReview.mentionBindings,
      referentGaps: referentCoverageGaps,
      noDurableReferentGapIds,
      targetedGaps: targetedCoverageGaps,
      noMaterialClaimGapIds,
      // Structural flag source so COVERAGE_CLAIM_DESIGNATION_MATCH reads from
      // the same config ensureProvenanceVersions records (the process.env
      // fallback remains for callers without a config object).
      config: inputConfig,
    }),
  });
  return {
    acceptedCount: candidates(validated).length,
    candidateCount: totalCandidateCount,
    deterministicRejectedCount,
    output: validated,
    coverage,
    componentRegistry: chapterComponentRegistry,
    mentionBindings: identityReview.mentionBindings,
    reviewedIdentityContext:
      input.config.IDENTITY_REVIEW_PERSISTENT_CONTEXT !== "0" &&
      identityComparisonReviewEnabled(input.config) &&
      input.config.IDENTITY_OWNS_MENTIONS !== "0"
        ? {
            finalDecisions: identityReview.review.decisions,
            acceptedComparisons: identityReview.acceptedComparisons,
            reviewInputHash: identityReview.reviewInputHash,
            priorDuplicateSignals: identityReview.priorDuplicateSignals,
          }
        : null,
    // Evidence-backed reviewed kind changes for publication. A new-object
    // assignment requires its materialized entity. Identity-owned mentions
    // survive claim review by default; the legacy flag arm can still prune
    // them. A prior refinement stands on its own evidence.
    kindAssignments: identityReview.kindAssignments.filter(
      (assignment) =>
        assignment.source === "prior_refinement" ||
        validated.entities.some(
          (entity) => entity.ref === assignment.entityRef,
        ),
    ),
  };
}
