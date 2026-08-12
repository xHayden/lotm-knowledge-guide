// Deterministic designation classifiers shared by the reader projection and the
// ingest prune. Two pure predicates, no model calls, casing- and lexicon-driven
// so they are cache-stable and auditable.
//
// The point is to separate *resolution-grade* designations (everything the
// coreference machinery admits, including anaphora like "the mysterious man")
// from *presentation-grade* names (what a reader should see). Neither predicate
// keys off nameKind === "provisional": provisional is merely the DEFAULT for any
// name the model left unclassified (extract.ts), so a real proper name
// ("Sefirah Castle", "Nighthawks") is frequently provisional. Filtering on the
// tag would drop real names; these predicates inspect the *string* instead.

// Quotation marks that can WRAP a captured designation ("‘Lettuce and Meat’",
// "'Sailor'"). A wrapped capture is a rendering artifact of the source prose,
// not name content, and the leading quote defeats every raw-first-code-point
// check downstream (startsUppercase saw "‘Lettuce" and the conjunction /
// collective guards misfired). NFKC does not fold curly quotes to ASCII, so
// they are handled explicitly.
const WRAPPING_QUOTES = new Set([
  "'",
  '"',
  "‘", // ‘
  "’", // ’
  "“", // “
  "”", // ”
  "‚", // ‚
  "„", // „
  "‹", // ‹
  "›", // ›
  "«", // «
  "»", // »
]);

// Strip wrapping quotation-mark pairs from a whole designation. Pair-required
// on purpose: only when BOTH the first and last code points are quote marks is
// the string treated as wrapped, so an internal possessive ("the siblings’
// father") or an elision apostrophe is never touched.
const stripWrappingQuotes = (value: string): string => {
  let core = value;
  while (
    core.length >= 2 &&
    WRAPPING_QUOTES.has(core[0]) &&
    WRAPPING_QUOTES.has(core[core.length - 1])
  ) {
    core = core.slice(1, -1).trim();
  }
  return core;
};

// Single normalization funnel for every classifier in this module: all of them
// tokenize via collapse, so wrapping quotes are removed before ANY casing or
// lexicon rule sees the string.
const collapse = (value: string) =>
  stripWrappingQuotes(value.normalize("NFKC").replace(/\s+/gu, " ").trim());

// Strip surrounding/trailing punctuation from a token but keep an internal
// apostrophe so possessives ("mara's", "siblings'") are still detectable.
const bareToken = (token: string) =>
  token.toLocaleLowerCase().replace(/^[^\p{Letter}\p{Number}]+/u, "").replace(
    /[^\p{Letter}\p{Number}’']+$/u,
    "",
  );

const DETERMINERS = new Set([
  "the",
  "a",
  "an",
  "this",
  "that",
  "these",
  "those",
  "such",
  "said",
  "another",
  "some",
  "any",
]);

// Adjectival hedges a narrator uses to refer to an as-yet-unnamed figure.
const HEDGES = new Set([
  "mysterious",
  "strange",
  "unknown",
  "unidentified",
  "unnamed",
  "aforementioned",
  "certain",
  "peculiar",
  "odd",
  "shadowy",
  "cloaked",
  "hooded",
  "masked",
  "veiled",
  "same",
  "other",
]);

// Bare honorifics that are noise on their own. Deliberately excludes lord / lady
// / master / dame, which can be load-bearing parts of a real title.
const BARE_HONORIFICS = new Set([
  "sir",
  "mister",
  "mr",
  "mrs",
  "ms",
  "miss",
  "madam",
  "madame",
  "milord",
  "milady",
  "sire",
  "gent",
  "esquire",
]);

// Generic person / group / relational heads. When a determiner- or hedge-led
// phrase with NO proper (capitalised, non-generic) token is headed by one of
// these, it is a description, not a name.
const GENERIC_HEADS = new Set([
  // person generics
  "man",
  "men",
  "woman",
  "women",
  "person",
  "persons",
  "people",
  "gentleman",
  "gentlemen",
  "guy",
  "guys",
  "fellow",
  "fellows",
  "figure",
  "figures",
  "stranger",
  "strangers",
  "individual",
  "individuals",
  "someone",
  "somebody",
  "boy",
  "boys",
  "girl",
  "girls",
  "child",
  "children",
  "kid",
  "kids",
  "one",
  "ones",
  // ad-hoc groups
  "couple",
  "pair",
  "trio",
  "group",
  "sibling",
  "siblings",
  "family",
  "crowd",
  // role generics (anaphoric, not a conferred title)
  "perpetrator",
  "culprit",
  "victim",
  "victims",
  "suspect",
  "witness",
  "attacker",
  "assailant",
  "newcomer",
  "visitor",
  "passerby",
  "bystander",
  // relational
  "father",
  "mother",
  "dad",
  "mom",
  "mum",
  "parent",
  "parents",
  "brother",
  "sister",
  "son",
  "daughter",
  "uncle",
  "aunt",
  "cousin",
  "husband",
  "wife",
  "spouse",
  "grandfather",
  "grandmother",
  "nephew",
  "niece",
  "neighbor",
  "neighbour",
  "landlord",
  "tenant",
  "servant",
  "maid",
  "friend",
  "colleague",
  "companion",
  "acquaintance",
]);

// Relational heads eligible for the possessive rule ("<Proper>'s <relational>").
const RELATIONAL_HEADS = new Set([
  "father",
  "mother",
  "dad",
  "mom",
  "mum",
  "parent",
  "parents",
  "brother",
  "sister",
  "son",
  "daughter",
  "uncle",
  "aunt",
  "cousin",
  "husband",
  "wife",
  "spouse",
  "grandfather",
  "grandmother",
  "nephew",
  "niece",
  "neighbor",
  "neighbour",
  "landlord",
  "tenant",
  "servant",
  "maid",
  "friend",
  "colleague",
  "companion",
  "sibling",
  "siblings",
  "family",
  "boss",
  "master",
  "mistress",
]);

// Plural / ad-hoc collective heads. A collective denotes more than one
// individual, so it is never a durable single entity regardless of how many
// edges it accrues — it should decompose into its members.
const COLLECTIVE_HEADS = new Set([
  "couple",
  "pair",
  "trio",
  "duo",
  "siblings",
  "twins",
  "men",
  "women",
  "people",
  "group",
  "crowd",
  "party",
  "family",
]);

// Adjectives that reframe a proper name into a description ("the ORIGINAL Klein",
// "the FORMER Emperor"). Closed lexicon so title cards like "the Hanged Man" /
// "the Fool" (no modifier) stay names.
const DESCRIPTIVE_MODIFIERS = new Set([
  "original",
  "previous",
  "former",
  "current",
  "late",
  "real",
  "so-called",
  "self-proclaimed",
  "would-be",
  "erstwhile",
  "elder",
  "younger",
  "older",
]);

// Connectives that mark a lowercase-led ROLE/occupation description ("graduate OF
// Khoy University", "believer OF the Lord of Storms", "head OF the organization").
// Requiring a connective is what keeps a lowercase CONCEPT term with no
// connective ("gray fog", "spirit vision") a name rather than a descriptor.
const DESCRIPTOR_CONNECTIVES = new Set([
  "of",
  "from",
  "for",
  "in",
  "at",
  "aboard",
  "under",
]);

const hasUppercase = (token: string) => /\p{Uppercase}/u.test(token);

/**
 * Sentence punctuation captured along with a designation ("Sailor.",
 * "Spectator.") is not part of the name. Strip terminal punctuation, keeping an
 * initialism-final name ("D.C.", "J.") exactly as captured. Display hygiene
 * only — never applied to evidence quotes (exact-span invariant).
 */
export function stripTerminalNamePunctuation(name: string): string {
  const trimmed = name.trim();
  const match = /^(.*?)[.!?,;:…]+$/u.exec(trimmed);
  if (!match) return trimmed;
  const core = match[1].trimEnd();
  if (core.length < 2) return trimmed;
  const lastToken = core.split(/\s+/).pop() ?? "";
  if (/^\p{Lu}$/u.test(lastToken) || /\p{Lu}\.\p{Lu}?$/u.test(lastToken)) {
    return trimmed;
  }
  return core;
}

// The head of a determiner/hedge-led phrase with no proper token, or null when
// the string is not that shape. Shared by the descriptor and collective checks.
function leadGenericHead(text: string): string | null {
  const trimmed = collapse(text);
  if (!trimmed) return null;
  const rawTokens = trimmed.split(" ");
  const tokens = rawTokens.map(bareToken).filter((token) => token.length > 0);
  let cursor = 0;
  while (
    cursor < tokens.length &&
    (DETERMINERS.has(tokens[cursor]) || HEDGES.has(tokens[cursor]))
  ) {
    cursor += 1;
  }
  if (cursor === 0) return null;
  const core = tokens.slice(cursor);
  if (core.length === 0) return null;
  const rawCore = rawTokens.slice(rawTokens.length - core.length);
  const hasProperToken = rawCore.some(
    (raw, index) =>
      hasUppercase(raw) &&
      !GENERIC_HEADS.has(core[index]) &&
      !COLLECTIVE_HEADS.has(core[index]),
  );
  return hasProperToken ? null : core[0];
}

/**
 * True when a designation denotes a plural / ad-hoc collective ("the couple",
 * "the siblings", "the men") rather than one individual. Unlike a singular
 * description, a collective is not a durable entity no matter how connected it
 * is, so callers may hide it regardless of edge degree.
 */
/**
 * Two-name conjunction ("Klein and Benson", "Welch & Naya"): exactly two
 * capitalised flanks joined by and/&. The exact-three-token shape avoids false
 * positives on a single named thing that merely contains "and" ("Wilker
 * Clothing and Hats", "Church of Steam and Machinery"). Exposed separately from
 * isCollectiveDescriptor because whether an exactly-three-token "X and Y" is two
 * people or one named thing (a shop, a book, a god-name shorthand) is a language
 * judgment — article eligibility must let a genuine connection rescue it, unlike
 * a mechanical plural-head collective.
 */
export function isConjunctionPairDesignation(text: string): boolean {
  const rawTokens = collapse(text)
    .split(" ")
    .filter((token) => token.length > 0);
  return (
    rawTokens.length === 3 &&
    (bareToken(rawTokens[1]) === "and" || rawTokens[1] === "&") &&
    startsUppercase(rawTokens[0]) &&
    startsUppercase(rawTokens[2])
  );
}

export function isCollectiveDescriptor(text: string): boolean {
  const head = leadGenericHead(text);
  if (head != null && COLLECTIVE_HEADS.has(head)) return true;
  return isConjunctionPairDesignation(text);
}

const startsUppercase = (token: string) => /^\p{Uppercase}/u.test(token);

/**
 * True when a name carries a proper-noun token — a real name part like "Tingen"
 * or "Castle" — as opposed to a generic common-noun phrase ("communal bathroom",
 * "entire edifice"). A leading capital alone does NOT count, because it is often
 * just sentence/rendering casing of a common word ("Communal"); only a
 * non-initial capitalised token, or a single capitalised token, is treated as
 * proper. Combined with a `provisional` heading (the model never learned a real
 * name), the negation is a reliable "generic descriptive referent" signal.
 */
export function hasProperNounToken(text: string): boolean {
  const tokens = collapse(text)
    .split(" ")
    .filter((token) => token.length > 0);
  if (tokens.length === 0) return false;
  if (tokens.length === 1) return startsUppercase(tokens[0]);
  return tokens.slice(1).some(startsUppercase);
}

/**
 * True when a designation string is a descriptive / anaphoric reference or a
 * bare honorific rather than a real name — e.g. "the mysterious man", "the
 * couple", "the siblings' father", "Sir". It is deliberately conservative: a
 * capitalised proper token that is not itself a generic word keeps the name, so
 * card titles ("The Fool", "The Hanged Man"), organisations ("the Nighthawks"),
 * and ordinary proper names ("Sefirah Castle") are never flagged. The optional
 * nameKind is unused for the decision (see the module note) and accepted only so
 * call sites can pass rows straight through.
 */
export function isDescriptorDesignation(
  text: string,
  _nameKind?: string | null,
): boolean {
  const trimmed = collapse(text);
  if (!trimmed) return false;
  const rawTokens = trimmed.split(" ");
  const tokens = rawTokens.map(bareToken).filter((token) => token.length > 0);
  if (tokens.length === 0) return false;

  // 1. Bare honorific ("Sir", "Mr.", "Madam").
  if (tokens.length === 1 && BARE_HONORIFICS.has(tokens[0])) return true;

  // 2. Possessive-relational ("Mara's father", "the siblings' father",
  //    "Klein's younger sister"). The head is the last generic relational noun;
  //    an earlier token carries the possessive marker.
  const lastToken = tokens[tokens.length - 1];
  if (RELATIONAL_HEADS.has(lastToken)) {
    const hasPossessive = rawTokens.some((token) =>
      /[’']s?$/u.test(token.trim()),
    );
    if (hasPossessive) return true;
  }

  // 3. Determiner/hedge-led generic description with no proper token, e.g.
  //    "the mysterious man", "the couple". leadGenericHead keeps anything with a
  //    real proper token ("the Hanged Man" → "Hanged").
  const head = leadGenericHead(trimmed);
  if (head != null && (GENERIC_HEADS.has(head) || COLLECTIVE_HEADS.has(head))) {
    return true;
  }

  // Raw core tokens after any leading determiner/hedge (original casing kept).
  const rawCore: string[] = [];
  let started = false;
  for (const raw of rawTokens) {
    const bare = bareToken(raw);
    if (bare.length === 0) continue;
    if (!started && (DETERMINERS.has(bare) || HEDGES.has(bare))) continue;
    started = true;
    rawCore.push(raw);
  }
  const firstCoreRaw = rawCore[0];
  const coreBare = rawCore.map(bareToken);
  const firstCoreBare = coreBare[0];
  if (firstCoreRaw && firstCoreBare) {
    // 4. Descriptive modifier reframing a proper name: "the original Klein",
    //    "the former Emperor". The modifier must itself be lowercase in the raw
    //    text (symmetric with rule 5): a CAPITALISED modifier word is part of a
    //    proper name ("Original Creator", "Elder Modo", "The Elder", "Late
    //    Emperor Russell"), not a description of one.
    if (
      /^\p{Ll}/u.test(firstCoreRaw) &&
      DESCRIPTIVE_MODIFIERS.has(firstCoreBare)
    ) {
      return true;
    }

    // 5. Lowercase role/occupation head joined by a connective: "graduate of Khoy
    //    University", "believer of the Lord of Storms", "head of the secret
    //    organization". The connective requirement keeps a lowercase concept term
    //    with no connective ("gray fog", "spirit vision") a name, and the
    //    lowercase-head requirement keeps uppercase titles ("God of Craftsmanship",
    //    "Lord of the Storms", "City of Tingen").
    if (
      /^\p{Ll}/u.test(firstCoreRaw) &&
      coreBare.some((token) => DESCRIPTOR_CONNECTIVES.has(token))
    ) {
      return true;
    }
  }

  return false;
}

// ---------------------------------------------------------------------------
// Common-word noise (the delete-class): calendar/time words and currency
// denominations. These have "very loose context" and should never appear as an
// article, in search, or as a prose-link target. Matched against a CLOSED
// lexicon on the whole name so a real entity (which always carries some
// individuating token) is never caught.

const TIME_WORDS = new Set([
  "january",
  "february",
  "march",
  "april",
  // "may" is intentionally omitted: too collision-prone with real names/words.
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
  "day",
  "days",
  "week",
  "weeks",
  "weekend",
  "weekends",
  "fortnight",
  "month",
  "months",
  "year",
  "years",
  "hour",
  "hours",
  "minute",
  "minutes",
  "second",
  "seconds",
  "moment",
  "moments",
  "morning",
  "mornings",
  "afternoon",
  "afternoons",
  "evening",
  "evenings",
  "night",
  "nights",
  "midnight",
  "midday",
  "noon",
  "dawn",
  "dusk",
  "twilight",
  "season",
  "seasons",
  "spring",
  "summer",
  "autumn",
  "winter",
  "decade",
  "decades",
  "century",
  "centuries",
  "date",
  "dates",
  "today",
  "tomorrow",
  "yesterday",
  "tonight",
]);

const COIN_WORDS = new Set([
  "penny",
  "pennies",
  "pence",
  "halfpenny",
  "halfpence",
  "farthing",
  "farthings",
  "shilling",
  "shillings",
  "pound",
  "pounds",
  "soli",
  "sol",
  "crown",
  "crowns",
  "guinea",
  "guineas",
  "quid",
  "threepence",
  "sixpence",
  "florin",
  "florins",
  "sovereign",
  "sovereigns",
  "quarter-pence",
]);

// Leading qualifiers that may precede a coin word in a denomination name.
const COIN_QUALIFIERS = new Set([
  "copper",
  "gold",
  "silver",
  "bronze",
  "half",
  "quarter",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "dozen",
  "few",
  "several",
  "couple",
  "hundred",
  "thousand",
]);

// Words whose presence means the name is the currency SYSTEM/concept, not a
// denomination — those stay as real articles.
const CURRENCY_CONCEPT_WORDS = new Set([
  "system",
  "currency",
  "coinage",
  "monetary",
  "money",
  "standard",
  "economy",
  "denomination",
  "denominations",
]);

const LEADING_STOP = new Set(["the", "a", "an", "this", "that", "per"]);

const isNumeric = (token: string) => /^[0-9][0-9,.\-]*$/u.test(token);

function contentTokens(name: string): string[] {
  const tokens = collapse(name)
    .split(" ")
    .map(bareToken)
    .filter((token) => token.length > 0);
  let cursor = 0;
  while (
    cursor < tokens.length &&
    (LEADING_STOP.has(tokens[cursor]) || isNumeric(tokens[cursor]))
  ) {
    cursor += 1;
  }
  return tokens.slice(cursor);
}

function isTimeWordName(name: string): boolean {
  const core = contentTokens(name);
  if (core.length === 0 || core.length > 2) return false;
  return core.every((token) => TIME_WORDS.has(token) || isNumeric(token));
}

function isCurrencyDenominationName(name: string): boolean {
  const core = contentTokens(name);
  if (core.length === 0 || core.length > 3) return false;
  if (core.some((token) => CURRENCY_CONCEPT_WORDS.has(token))) return false;
  const hasCoin = core.some((token) => COIN_WORDS.has(token));
  if (!hasCoin) return false;
  return core.every(
    (token) =>
      COIN_WORDS.has(token) ||
      COIN_QUALIFIERS.has(token) ||
      isNumeric(token),
  );
}

/**
 * True when a name is a pure calendar/time word or a currency denomination
 * ("July", "week", "five pence", "gold pound") — the delete-class the owner
 * asked to remove from search and links entirely. Closed-lexicon and
 * whole-name, so it cannot catch a real entity, whose name always carries an
 * individuating token ("July's Bakery", "the Pound Street market").
 */
export function isCommonWordNoise(text: string): boolean {
  return isTimeWordName(text) || isCurrencyDenominationName(text);
}
