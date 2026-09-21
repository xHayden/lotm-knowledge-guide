import { describe, expect, it } from "vitest";
import type { IngestionConfig } from "../config";
import {
  componentReviewPersonaContractSentence,
  componentReviewIdentityEndpointSentence,
  componentReviewSubjectBindingSentence,
  componentReviewSystemPromptFor,
} from "./component-review";
import { relationshipsDetailsPersonaTask } from "./extract";

const bothOff = {
  CLAIM_GROUNDING_SUBJECT_CHECK: "0",
  COMPONENT_REVIEW_PERSONA_CONTRACT: "0",
} as unknown as IngestionConfig;
const personaOff = {
  COMPONENT_REVIEW_PERSONA_CONTRACT: "0",
} as unknown as IngestionConfig;
const subjectOff = {
  CLAIM_GROUNDING_SUBJECT_CHECK: "0",
  COMPONENT_REVIEW_IDENTITY_ENDPOINTS: "0",
} as unknown as IngestionConfig;
const bothOn = { COMPONENT_REVIEW_IDENTITY_ENDPOINTS: "0" } as IngestionConfig;

// The legacy extraction contract's shared fragments its rollback mirror keeps
// byte-identical (extract.ts personaAdoptionSentence is module-private, but
// relationshipsDetailsPersonaTask embeds it verbatim).
const adoptionTriggerFragment =
  "when a person adopts, is assigned, or thereafter answers to a code name, card name, title, or persona — call me X, my designation shall be X, you shall be X —";
const epithetGuardFragment =
  "A description, reputation, or epithet — the mysterious man, a veteran, the one they call the Grey Fox — is not an adoption; it never supports confirmed same_identity_as, and a card or title merely read out, listed, or displayed is not adopted by anyone.";

describe("component review persona-adoption contract", () => {
  it.each(["0", "1"] as const)("replaces only the unsafe adoption clause with identity context %s", (identityContext) => {
    const config = { COMPONENT_REVIEW_IDENTITY_CONTEXT: identityContext } as IngestionConfig;
    const previous = componentReviewSystemPromptFor({ ...config, COMPONENT_REVIEW_IDENTITY_ENDPOINTS: "0" });
    const current = componentReviewSystemPromptFor(config);
    expect(current).toBe(previous.replace(componentReviewPersonaContractSentence, componentReviewIdentityEndpointSentence));
    expect(current).toContain("BOTH primary and secondary endpoints");
    expect(current).not.toContain("adoption utterance is itself confirmed durable identity");
    expect(componentReviewSystemPromptFor({ ...config, COMPONENT_REVIEW_PERSONA_CONTRACT: "0" }))
      .not.toContain(componentReviewIdentityEndpointSentence);
  });

  it("keeps the pre-contract prompt byte-identical under the 0 arm", () => {
    const prompt = componentReviewSystemPromptFor(personaOff);
    expect(prompt).toContain(
      "belongs in an observation rather than a graph relationship.",
    );
    expect(prompt).not.toContain("in-scene adoption");
    // The independent subject-check arm is unaffected by this flag.
    expect(prompt).toContain("manifest subject");
    expect(componentReviewSystemPromptFor(bothOff)).not.toContain(
      "manifest subject",
    );
  });

  it("preserves the legacy adoption sentence in the endpoint rollback arm", () => {
    const legacy = componentReviewSystemPromptFor(personaOff);
    const extended = componentReviewSystemPromptFor(bothOn);
    // The ONLY difference between arms is the persona-contract sentence
    // spliced directly after the momentary-event clause it excepts.
    expect(extended).toBe(
      legacy.replace(
        "belongs in an observation rather than a graph relationship.",
        `belongs in an observation rather than a graph relationship.${componentReviewPersonaContractSentence}`,
      ),
    );
    expect(extended).not.toBe(legacy);
  });

  it("composes independently with the subject-binding flag", () => {
    const subjectOnly = componentReviewSystemPromptFor(personaOff);
    const personaOnly = componentReviewSystemPromptFor(subjectOff);
    const both = componentReviewSystemPromptFor(bothOn);
    expect(personaOnly).toContain(
      componentReviewPersonaContractSentence.trim(),
    );
    expect(personaOnly).not.toContain("manifest subject");
    expect(both).toContain(componentReviewPersonaContractSentence.trim());
    expect(both).toContain(
      componentReviewSubjectBindingSentence.trim(),
    );
    expect(subjectOnly).not.toContain("in-scene adoption");
  });

  it("keeps the legacy extraction contract fragments verbatim for rollback", () => {
    // Fix-reversal guard: the reviewer's sentence must stay in sync with the
    // claims-phase persona contract it mirrors. Both the adoption trigger
    // list and the epithet/read-out guard are byte-identical between the
    // extraction task and the review sentence, so a rewording on either side
    // fails here and forces a joint revalidation.
    expect(relationshipsDetailsPersonaTask).toContain(
      adoptionTriggerFragment,
    );
    expect(relationshipsDetailsPersonaTask).toContain(
      epithetGuardFragment,
    );
    expect(componentReviewPersonaContractSentence).toContain(
      adoptionTriggerFragment,
    );
    expect(componentReviewPersonaContractSentence).toContain(
      epithetGuardFragment,
    );
  });

  it("adapts emit authority to review authority", () => {
    // The extraction sentence instructs the model to EMIT the edge; the
    // reviewer only accepts or rejects, so its mirror must state that the
    // adoption utterance is the exact support the momentary-event and
    // quote-entailment clauses would otherwise deny, including the audited
    // ch6 cross-block shape (addressing formula adjacent to the spoken name).
    expect(componentReviewPersonaContractSentence).toContain(
      "exact support for a same_identity_as relationship with confirmed epistemicStatus",
    );
    expect(componentReviewPersonaContractSentence).toContain(
      "adjacent dialogue blocks",
    );
    expect(componentReviewPersonaContractSentence).not.toContain("emit ");
  });
});
