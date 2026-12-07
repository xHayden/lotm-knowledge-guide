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

function factTokens(text: string): ReadonlySet<string> {
  return new Set(
    text
      .toLocaleLowerCase()
      .replace(/[‘’“”"'.,:;!?()[\]—–_-]/g, " ")
      .split(/\s+/g)
      .filter((token) => token && !factIgnoredWords.has(token)),
  );
}

/**
 * A fact's wording with case, compatibility forms, punctuation and spacing
 * removed: its letters and digits in order. Two facts with equal normalized
 * wording are the same sentence.
 */
export function normalizedFactWording(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();
}

/** The token set `substantiallyDuplicatesFact` compares for a text. */
export type FactTokens = (text: string) => ReadonlySet<string>;

/**
 * The same token sets, each distinct text tokenized once. Deduplication
 * compares each fact with every fact kept before it, and tokenizing both
 * texts again for every pair was most of an article's build time (legacy
 * Chapter 290 protagonist: 2.8 s of 4.3 s).
 */
export function cachedFactTokens(): FactTokens {
  const cache = new Map<string, ReadonlySet<string>>();
  return (text) => {
    let tokens = cache.get(text);
    if (!tokens) {
      tokens = factTokens(text);
      cache.set(text, tokens);
    }
    return tokens;
  };
}

const factDuplicateRatio = 0.72;

function sharedFactTokens(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>,
) {
  const [smaller, larger] =
    left.size <= right.size ? [left, right] : [right, left];
  let shared = 0;
  for (const token of smaller) if (larger.has(token)) shared += 1;
  return shared;
}

export function substantiallyDuplicatesFact(
  left: string,
  right: string,
  tokens: FactTokens = factTokens,
) {
  const a = tokens(left);
  const b = tokens(right);
  if (a.size === 0 || b.size === 0) return false;
  return (
    sharedFactTokens(a, b) / Math.min(a.size, b.size) >= factDuplicateRatio
  );
}

/**
 * How many tokens of a set of `size` tokens a duplicate must share with it:
 * the smallest count that passes the ratio test above, computed with the
 * same floating-point division.
 */
function minimumSharedFactTokens(size: number) {
  let shared = Math.max(0, Math.floor(factDuplicateRatio * size) - 1);
  while (shared / size < factDuplicateRatio) shared += 1;
  return shared;
}

/**
 * How many of a set's tokens are certain to include one shared with any
 * duplicate at least its size: a duplicate misses at most
 * `size - minimumSharedFactTokens(size)` of them.
 */
function factProbeLength(size: number) {
  return size - minimumSharedFactTokens(size) + 1;
}

function appendPosting(
  postings: Map<string, number[]>,
  token: string,
  fact: number,
) {
  const facts = postings.get(token);
  if (facts) facts.push(fact);
  else postings.set(token, [fact]);
}

/**
 * The facts kept so far, indexed so that `duplicates(text)` returns exactly
 * `kept.some((fact) => substantiallyDuplicatesFact(fact, text))` without
 * comparing the text with every kept fact. In a duplicate pair, the smaller
 * token set (of `s` tokens) shares at least `minimumSharedFactTokens(s)` of
 * them, so any `factProbeLength(s)` of its tokens include a shared one. A
 * query therefore compares only with kept facts that are at least its size
 * and contain one of its first `factProbeLength` tokens, or smaller and have
 * one of their own first `factProbeLength` tokens in it, and decides each
 * with the same test. That holds for any token order; rarest first (by
 * frequency in `corpus`) only keeps the candidate lists short. Pairwise
 * deduplication was quadratic in a page's facts.
 */
export class FactDuplicateIndex {
  private readonly kept: ReadonlySet<string>[] = [];
  /** Token → kept facts containing it. */
  private readonly containing = new Map<string, number[]>();
  /** Token → kept facts with it among their first `factProbeLength` tokens. */
  private readonly probing = new Map<string, number[]>();
  private readonly frequency = new Map<string, number>();

  constructor(
    corpus: Iterable<string> = [],
    private readonly tokens: FactTokens = cachedFactTokens(),
  ) {
    for (const text of corpus) {
      for (const token of tokens(text)) {
        this.frequency.set(token, (this.frequency.get(token) ?? 0) + 1);
      }
    }
  }

  private probe(tokens: ReadonlySet<string>) {
    return [...tokens]
      .sort(
        (left, right) =>
          (this.frequency.get(left) ?? 0) - (this.frequency.get(right) ?? 0) ||
          (left < right ? -1 : left > right ? 1 : 0),
      )
      .slice(0, factProbeLength(tokens.size));
  }

  duplicates(text: string) {
    const tokens = this.tokens(text);
    const size = tokens.size;
    if (size === 0) return false;
    const compared = new Set<number>();
    const duplicate = (fact: number) => {
      if (compared.has(fact)) return false;
      compared.add(fact);
      const kept = this.kept[fact]!;
      return (
        sharedFactTokens(tokens, kept) / Math.min(size, kept.size) >=
        factDuplicateRatio
      );
    };
    for (const token of this.probe(tokens)) {
      for (const fact of this.containing.get(token) ?? []) {
        if (this.kept[fact]!.size >= size && duplicate(fact)) return true;
      }
    }
    for (const token of tokens) {
      for (const fact of this.probing.get(token) ?? []) {
        if (this.kept[fact]!.size < size && duplicate(fact)) return true;
      }
    }
    return false;
  }

  add(text: string) {
    const tokens = this.tokens(text);
    // A fact without tokens neither duplicates nor is duplicated.
    if (tokens.size === 0) return;
    const fact = this.kept.length;
    this.kept.push(tokens);
    for (const token of tokens) appendPosting(this.containing, token, fact);
    for (const token of this.probe(tokens)) {
      appendPosting(this.probing, token, fact);
    }
  }
}
