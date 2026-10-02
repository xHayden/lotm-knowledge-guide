import type { EntityKind } from "@lotm/db";
import type { IngestionConfig } from "../config";
import {
  maximumComponentKindSupportingEvidenceSpans,
} from "./component-kind-review-contracts";
import {
  focusedEvidenceCompletenessInstruction,
  focusedEvidenceReferenceInstruction,
  focusedEvidenceUniqueVerbatimQuoteInstruction,
} from "./focused-evidence-contracts";

const maximumComponentKindEvidenceSpans =
  maximumComponentKindSupportingEvidenceSpans + 1;

export const componentKindJointEvidenceInstruction =
  "The ordered evidence set must jointly identify the designation and " +
  "establish the changed category. When the primary citation identifies the " +
  "designation but does not itself establish the category, include an exact " +
  "supporting span that does. Use the smallest sufficient evidence set and " +
  "omit supporting citations that the decision does not need.";

export const componentKindReviewSystemPrompt = `
Review only the object kind of this accepted identity component. Its identity,
member designations, and root are immutable. Candidate kinds are hints, not
evidence or a closed choice set. Use only the supplied source blocks.

Return only the response-schema fields: kind, optional evidence, and rationale.
The input field priorOrInitialKind is context. When the source does not
establish a change, put its value in kind, but never return the
priorOrInitialKind key. Do not emit a disposition or another input field. When
kind changes, evidence must have one primary citation plus at most
${maximumComponentKindSupportingEvidenceSpans} supporting citations
(${maximumComponentKindEvidenceSpans} total). Every evidence entry has one
explicit role. ${focusedEvidenceReferenceInstruction}
${focusedEvidenceUniqueVerbatimQuoteInstruction}
${focusedEvidenceCompletenessInstruction} ${componentKindJointEvidenceInstruction}

Classify what the accepted designation denotes, not a nearby noun. An
individual character, including one known by a title or persona, is person; an
office is not automatically its holder. A physical object is item. A venue,
building, territory, nation, or land is place; an institution or organized
group is organization. A plural class is not an individual person: a designation naming a category
whose members are individual people — become-a-X or meet-a-X wording marks
such a category — is term, not person. A worshiped
divine being is deity.
When wording says a Sequence potion is named X, X names the Sequence rank and
is sequence; potion is for an explicitly designated mixture, dose, or vial. An
explicitly named formula is recipe. A substance is material unless the source
establishes it as a required ingredient; a measured amount near formula
discussion alone is insufficient. term is not a generic fallback. Use another
ontology kind only when the source establishes it precisely.
An accepted specific priorOrInitialKind stays unless the cited evidence itself
establishes a different category for this designation: a conflicting candidate
hint is not evidence, and lineage wording such as a branch of X keeps X in its
own established category (a branch of a language is a language).
`.trim();

const potionScopeInstruction =
  "A reference to the formula for an established potion does not establish a change of that potion into a Sequence rank or recipe. Keep the accepted object at its own referent scope: sequence requires supplied source establishing the rank, not an inference from a potion name or later-story knowledge. If this is only a formula-for association, preserve priorOrInitialKind.\n";
const acceptedMeaningOpening =
  "Review only the object kind of this accepted identity component. The accepted partition already establishes that its listed members denote one object. Do not re-review their co-reference. Determine that object's kind from the supplied source blocks for any accepted member. Its member designations and root are immutable.";
const legacyOpening =
  "Review only the object kind of this accepted identity component. Its identity,\nmember designations, and root are immutable.";

export function selectComponentKindReviewPrompt(
  config: Pick<IngestionConfig, "COMPONENT_KIND_POTION_SCOPE" | "COMPONENT_KIND_ACCEPTED_MEANING">,
  priorOrInitialKind: EntityKind,
  hasAcceptedMeaning = false,
) {
  // Select relevant context using the existing schema enum, not source words.
  // The model may still reclassify a potion when source establishes the rank
  // or recipe. The potion-scope selection leaves other kinds unchanged;
  // accepted meanings may separately change the opening for any kind.
  const base = config.COMPONENT_KIND_POTION_SCOPE !== "0" &&
    priorOrInitialKind === "potion"
    ? componentKindReviewSystemPrompt.replace(
        "An accepted specific priorOrInitialKind stays",
        `${potionScopeInstruction}An accepted specific priorOrInitialKind stays`,
      )
    : componentKindReviewSystemPrompt;
  return hasAcceptedMeaning && config.COMPONENT_KIND_ACCEPTED_MEANING !== "0"
    ? base.replace(legacyOpening, acceptedMeaningOpening)
    : base;
}
