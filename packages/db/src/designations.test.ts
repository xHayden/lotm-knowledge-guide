import { describe, expect, it } from "vitest";
import {
  hasProperNounToken,
  isCollectiveDescriptor,
  isCommonWordNoise,
  isDescriptorDesignation,
} from "./designations";

describe("isDescriptorDesignation", () => {
  // The real anaphora observed in the corpus (Klein's junk aliases + collectives).
  it.each([
    "the mysterious man",
    "mysterious man",
    "mysterious gentleman",
    "the mysterious guy",
    "mysterious person",
    "the perpetrator",
    "the man",
    "the couple",
    "the siblings’ father",
    "Mara's father",
    "Klein's younger sister",
    "Sir",
    "Mister",
    "Mr.",
    "Madam",
    // Proper-noun-containing descriptors the earlier heuristic missed (all leaked
    // into the corpus as name_kind='name').
    "graduate of the history department from Khoy University",
    "graduate of Khoy University from Constant",
    "head of the secret organization",
    "the founder of the Nighthawks",
    "believer of the Lord of the Storms",
    "brother of Aguesid",
    "notebook from the Fourth Epoch",
    "most renowned spirit medium of Awwa County",
    "the original Klein",
    "the former Emperor",
  ])("flags description/anaphora: %s", (text) => {
    expect(isDescriptorDesignation(text)).toBe(true);
  });

  // The traps the adversarial review caught: real names must survive, including
  // card titles (proper token), orgs/places led by a determiner, honorific+name
  // combinations, and proper names that merely defaulted to nameKind.
  it.each([
    "The Fool",
    "The Hanged Man",
    "The World",
    "Mr. Fool",
    "Honorable Mr. Fool",
    "Klein Moretti",
    "Klein",
    "Zhou Mingrui",
    "Sefirah Castle",
    "the Nighthawks",
    "the Aurora Order",
    "the Beagle",
    "the Church",
    "Loen Kingdom",
    "keyboard folklorist",
    "the notebook", // determiner-led but head is not a generic person noun
    "the Gray Fog",
    // Uppercase-headed "X of Y" titles/names must survive the new connective rule.
    "God of Craftsmanship",
    "Lord of the Storms",
    "City of Tingen",
    "Church of Evernight",
    "Keeper of the Sea",
    "Admiral of the Imperial Navy",
    "Sequence Nine",
    // Lowercase concept terms with NO connective must survive (the whole reason
    // the connective is required).
    "spirit vision",
    "gray fog",
    // A CAPITALISED modifier word is part of a proper name, not a description of
    // one — rule 4 requires the modifier itself to be lowercase. "Original
    // Creator" is a real LOTM deity name that will enter the corpus.
    "Original Creator",
    "The Original",
    "Original Sin",
    "Elder Modo",
    "The Elder",
    "Late Emperor Russell",
  ])("keeps real name: %s", (text) => {
    expect(isDescriptorDesignation(text)).toBe(false);
  });

  it("canary: a lowercase-cased named artifact with a connective is a KNOWN accepted false positive of rule 5", () => {
    // Extraction currently preserves title casing for named things (all real
    // "X of Y" names in the corpus are uppercase-headed). If extraction ever
    // starts emitting lowercase-cased artifact names, this canary forces a
    // deliberate decision instead of a silent misclassification.
    expect(isDescriptorDesignation("axe of hurricane")).toBe(true);
  });

  it("ignores the nameKind argument (provisional is the default, not a signal)", () => {
    // A real proper name that defaulted to provisional stays; a description
    // tagged 'name' is still filtered.
    expect(isDescriptorDesignation("Sefirah Castle", "provisional")).toBe(false);
    expect(isDescriptorDesignation("mysterious person", "name")).toBe(true);
  });
});

describe("isCollectiveDescriptor", () => {
  it.each(["the couple", "the siblings", "the men", "the pair", "the family"])(
    "flags collective: %s",
    (text) => {
      expect(isCollectiveDescriptor(text)).toBe(true);
      // A collective is also a descriptor.
      expect(isDescriptorDesignation(text)).toBe(true);
    },
  );

  it.each(["the man", "Klein", "the Moretti family", "the Nighthawks"])(
    "is not collective: %s",
    (text) => {
      expect(isCollectiveDescriptor(text)).toBe(false);
    },
  );

  it.each(["Klein and Benson", "Welch and Naya", "Welch & Naya"])(
    "flags a two-name conjunction collective: %s",
    (text) => {
      expect(isCollectiveDescriptor(text)).toBe(true);
    },
  );

  it.each([
    "Wilker Clothing and Hats",
    "Church of the God of Steam and Machinery",
    "Body of Heart and Mind",
  ])("keeps a single named thing that merely contains 'and': %s", (text) => {
    expect(isCollectiveDescriptor(text)).toBe(false);
  });
});

describe("hasProperNounToken", () => {
  it.each([
    "Tingen",
    "Loen Kingdom",
    "Sefirah Castle",
    "the Nighthawks",
    "Internet",
    "Hail Mary",
  ])("finds a proper noun: %s", (text) => {
    expect(hasProperNounToken(text)).toBe(true);
  });

  // A leading capital alone (sentence/rendering casing of a common word) does
  // not count as a proper noun.
  it.each([
    "communal bathroom",
    "entire edifice",
    "memories",
    "the couple",
    "the man",
  ])("is a generic common-noun phrase: %s", (text) => {
    expect(hasProperNounToken(text)).toBe(false);
  });
});

describe("isCommonWordNoise", () => {
  it.each([
    "July",
    "week",
    "year",
    "month",
    "Sunday",
    "five pence",
    "seven pence",
    "gold pound",
    "copper penny",
    "copper pence",
    "halfpence",
    "quarter-pence",
    "soli",
  ])("flags delete-class noise: %s", (text) => {
    expect(isCommonWordNoise(text)).toBe(true);
  });

  it.each([
    "currency system",
    "Loen currency",
    "Klein",
    "Tingen",
    "Smyrin Bakery",
    "Pound Street", // 'pound' present but 'street' is not a coin/qualifier
    "Sequence 9",
    "The Fool",
    "May", // deliberately excluded from the time lexicon
  ])("keeps real entity: %s", (text) => {
    expect(isCommonWordNoise(text)).toBe(false);
  });
});
