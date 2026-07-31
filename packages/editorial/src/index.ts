export const maximumEditorialSummaryLength = 900;
export const editorialPolicyModuleUrl = import.meta.url;

export function stripInternalCitationMarkers(text: string) {
  return text
    .replace(
      /\s*\[(?:\d+(?:\s*[,;]\s*\d+)*)\](?=\s|[.!?,;:]|$)/gu,
      "",
    )
    .replace(/\s+/gu, " ")
    .trim();
}

export function hasInternalCitationMarkers(text: string) {
  return stripInternalCitationMarkers(text) !== text.trim();
}

export function stripAttestedQuotationMarks(
  text: string,
  attestedPhrases: readonly string[],
) {
  const normalizedAttestations = attestedPhrases.map((phrase) =>
    phrase.normalize("NFKC").replace(/\s+/gu, " ").toLocaleLowerCase(),
  );
  const isAttested = (phrase: string) => {
    const normalized = phrase
      .normalize("NFKC")
      .replace(/\s+/gu, " ")
      .trim()
      .toLocaleLowerCase();
    return (
      normalized.length >= 2 &&
      normalizedAttestations.some((attestation) =>
        attestation.includes(normalized),
      )
    );
  };
  return text.replace(
    /“([^“”\n]{2,180})”|‘([^‘’\n]{2,180})’|"([^"\n]{2,180})"/gu,
    (quoted, doubleCurly, singleCurly, doubleStraight) => {
      const phrase = [doubleCurly, singleCurly, doubleStraight].find(
        (candidate): candidate is string =>
          typeof candidate === "string",
      );
      return phrase && isAttested(phrase) ? phrase : quoted;
    },
  );
}

function normalizedWords(text: string) {
  return new Set(
    text
      .toLocaleLowerCase()
      .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
      .split(/\s+/)
      .filter((word) => word.length > 2),
  );
}

function normalizedLexeme(word: string) {
  if (word.endsWith("ies") && word.length > 4) {
    return `${word.slice(0, -3)}y`;
  }
  if (word.endsWith("s") && !word.endsWith("ss") && word.length > 3) {
    return word.slice(0, -1);
  }
  return word;
}

export function mentionsTopicName(text: string, name: string) {
  const textWords = new Set(
    [...normalizedWords(text)].map(normalizedLexeme),
  );
  const nameWords = [...normalizedWords(name)].map(normalizedLexeme);
  return (
    nameWords.length > 0 &&
    nameWords.every((word) => textWords.has(word))
  );
}

export function containmentSimilarity(left: string, right: string) {
  const a = normalizedWords(left);
  const b = normalizedWords(right);
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / Math.max(a.size, b.size);
}

export function subsumptionSimilarity(left: string, right: string) {
  const a = normalizedWords(left);
  const b = normalizedWords(right);
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / Math.min(a.size, b.size);
}

export function readerSentences(text: string) {
  const honorificPeriod = "\uE000";
  return text
    .replace(
      /\b(Mr|Mrs|Ms|Dr|Prof|Rev|Capt|Sgt|Lt|Gen|Col|St)\./giu,
      `$1${honorificPeriod}`,
    )
    .split(/(?<=[.!?])\s+(?=[“"'A-Z0-9])/u)
    .map((sentence) =>
      sentence.replaceAll(honorificPeriod, ".").trim(),
    )
    .filter((sentence) => sentence.length >= 20);
}

export function hasWeakEditorialLead(
  text: string,
  name: string,
  claimCount: number,
) {
  if (claimCount < 4) return false;
  const [firstSentence = ""] = readerSentences(text);
  return !mentionsTopicName(firstSentence, name);
}

function escapeRegularExpression(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function statementDefinesSubject(text: string, name: string) {
  const escaped = escapeRegularExpression(name);
  return new RegExp(
    [
      `^(?:the\\s+)?${escaped}`,
      "(?:,\\s*(?:(?:an?|the)\\s+[^,]{1,120}|(?:(?:also\\s+)?known\\s+as|the\\s+identity\\s+of)\\s+[^,]{1,120}|(?:who|which)\\s+(?:is|are|was|were)\\s+[^,]{1,120}),)?\\s+",
      "(?:",
      "(?:is|are|refers to|served as|became|contains)\\b",
      "|(?:was|were)\\s+(?:(?:an?|the)\\b|known\\b|located\\b|based\\b|founded\\b|born\\b)",
      ")",
    ].join(""),
    "iu",
  ).test(text.trim());
}

export function hasDefinitionFirstEditorialLead(
  text: string,
  name: string,
  eligibleStatements: readonly string[],
) {
  const definitionAvailable = eligibleStatements.some((statement) =>
    statementDefinesSubject(statement, name),
  );
  if (!definitionAvailable) return true;
  const [firstSentence = ""] = readerSentences(text);
  return statementDefinesSubject(firstSentence, name);
}

export function hasRepetitiveArticleProse(text: string) {
  const sentences = readerSentences(text);
  for (let left = 0; left < sentences.length; left += 1) {
    for (let right = left + 1; right < sentences.length; right += 1) {
      const first = sentences[left] as string;
      const second = sentences[right] as string;
      const similarity = subsumptionSimilarity(first, second);
      if (similarity > 0.78) return true;
    }
  }
  return false;
}

export function hasDirectQuotation(text: string) {
  return /["“”‘]/u.test(text);
}

export function hasEditorialMetaProse(text: string) {
  return (
    /\bonly (?:one|a single) detail is known\b/iu.test(text) ||
    /\bwhat (?:is|was) (?:currently )?known\b/iu.test(text) ||
    /\bthis chapter (?:establishes|suggests|mentions|reveals|tells us)\b/iu.test(
      text,
    ) ||
    /\bthe (?:text|passage|quote|chapter) (?:says|states|mentions)\b/iu.test(
      text,
    ) ||
    /\b(?:the|this) text (?:describes|explicitly|establishes|indicates|records|reveals)\b/iu.test(
      text,
    ) ||
    /\bexplicitly states\b/iu.test(text) ||
    /\b(?:current|this) chapter (?:establishes|connects|identifies|shows)\b/iu.test(
      text,
    ) ||
    /\bat this point,?\s+(?:the )?readers? (?:learn|know)s?\b/iu.test(
      text,
    ) ||
    /\b(?:the )?readers? (?:learn|know)s? that\b/iu.test(text) ||
    /\bcandidate profile\b/iu.test(text) ||
    /\bestablish(?:es|ing) (?:a|the) (?:rename|evolution|identity|connection|relationship)\b/iu.test(
      text,
    )
  );
}

function containsAttestedName(text: string, name: string) {
  const normalize = (value: string) =>
    value
      .normalize("NFKC")
      .toLocaleLowerCase()
      .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
      .trim();
  const normalizedText = normalize(text);
  const normalizedName = normalize(name);
  return (
    normalizedName.length > 0 &&
    ` ${normalizedText} `.includes(` ${normalizedName} `)
  );
}

export function renderDirectIdentityProposition(input: {
  canonicalName: string;
  attestedAlternateNames: readonly string[];
  sourceText: string;
  identityKind?:
    | "same_referent"
    | "renamed_designation"
    | "evolving_state_name"
    | null;
}) {
  const canonicalKey = input.canonicalName
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();
  const alternate = [
    ...new Set(
      input.attestedAlternateNames
        .map((name) => name.trim())
        .filter(Boolean),
    ),
  ]
    .filter(
      (name) =>
        name
          .normalize("NFKC")
          .toLocaleLowerCase()
          .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
          .trim() !== canonicalKey,
    )
    .filter((name) => containsAttestedName(input.sourceText, name))
    .sort((left, right) => right.length - left.length)[0];
  if (!alternate) return null;
  return input.identityKind === "renamed_designation" ||
    input.identityKind === "evolving_state_name"
    ? `${alternate} is an earlier designation for ${input.canonicalName}.`
    : `${alternate} is another name for ${input.canonicalName}.`;
}

export function hasEpisodicEditorialLead(
  text: string,
  name: string,
  claimCount: number,
  subjectKind = "unknown",
) {
  if (claimCount < 3) return false;
  const [firstSentence = ""] = readerSentences(text);
  const escaped = escapeRegularExpression(name);
  const passiveTransientStates =
    subjectKind === "place"
      ? "covered|present|held|carried|seen|observed|mentioned"
      : "covered|located|present|held|carried|seen|observed|mentioned|found";
  return new RegExp(
    [
      `^(?:the\\s+)?${escaped}\\s+`,
      "(?:",
      `(?:is|was)\\s+(?:${passiveTransientStates})\\b`,
      "|(?:saw|observed|held|clenched|visited|walked|went|opened|closed|wore|purchased)\\b",
      ")",
    ].join(""),
    "iu",
  ).test(firstSentence.trim());
}

const factIgnoredWords = new Set([
  "the",
  "a",
  "an",
  "this",
  "that",
  "was",
  "were",
  "is",
  "are",
  "has",
  "had",
]);

function factTokens(text: string) {
  return new Set(
    text
      .toLocaleLowerCase()
      .replace(/[‘’“”"'.,:;!?()[\]—–_-]/g, " ")
      .split(/\s+/g)
      .filter((token) => token && !factIgnoredWords.has(token)),
  );
}

export function substantiallyDuplicatesFact(
  left: string,
  right: string,
) {
  const a = factTokens(left);
  const b = factTokens(right);
  if (a.size === 0 || b.size === 0) return false;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / Math.min(a.size, b.size) >= 0.72;
}
