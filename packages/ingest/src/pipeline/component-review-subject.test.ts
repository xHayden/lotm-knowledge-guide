import { describe, expect, it } from "vitest";
import type { IngestionConfig } from "../config";
import {
  componentReviewSubjectBindingSentence,
  componentReviewSystemPromptFor,
} from "./component-review";

const flagOff = {
  CLAIM_GROUNDING_SUBJECT_CHECK: "0",
} as unknown as IngestionConfig;
const flagOn = {} as IngestionConfig;

describe("component review subject-binding clause", () => {
  it("keeps the legacy prompt byte-identical under the 0 arm", () => {
    const prompt = componentReviewSystemPromptFor(flagOff);
    expect(prompt).toContain(
      "Relationship endpoint correctness is yours",
    );
    expect(prompt).not.toContain("manifest subject");
  });

  it("adds exactly one mirrored sentence in the default arm", () => {
    const legacy = componentReviewSystemPromptFor(flagOff);
    const extended = componentReviewSystemPromptFor(flagOn);
    // The ONLY difference between arms is the subject-binding sentence
    // spliced directly after the relationship endpoint clause.
    expect(extended).toBe(
      legacy.replace(
        "a merely co-occurring topic.",
        `a merely co-occurring topic.${componentReviewSubjectBindingSentence}`,
      ),
    );
    expect(extended).not.toBe(legacy);
  });

  it("mirrors the relationship clause for observations and structured details", () => {
    // The manifest shows the bound subject's registry name beside readerText
    // for these candidate kinds; the sentence directs that comparison and
    // names the reject condition — the reviewer still judges.
    expect(componentReviewSubjectBindingSentence).toContain(
      "Observation and structured-detail subject correctness",
    );
    expect(componentReviewSubjectBindingSentence).toContain(
      "the manifest subject is the entity this fact will publish under",
    );
    expect(componentReviewSubjectBindingSentence).toContain(
      "the fact belongs to another referent",
    );
  });
});
