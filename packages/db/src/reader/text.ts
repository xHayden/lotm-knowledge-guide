function escapeRegularExpression(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function normalizeReaderText(value: string) {
  return value.normalize("NFKC").replace(/[‘’]/g, "'");
}

export function normalizeReaderSearchText(value: string) {
  return normalizeReaderText(value)
    .toLocaleLowerCase()
    .replace(/[^\p{Letter}\p{Number}']+/gu, " ")
    .trim();
}

export function normalizeReaderTopicKey(value: string) {
  return value
    .normalize("NFKC")
    .replace(/\s+/gu, " ")
    .trim()
    .toLocaleLowerCase();
}

export function readerTextMentionPattern(name: string) {
  return `(^|[^[:alnum:]])${escapeRegularExpression(name)}([^[:alnum:]]|$)`;
}

/**
 * The same matches as `names.map(readerTextMentionPattern)` under Postgres
 * `~* any(...)`, in at most 16 patterns. Each pattern is one alternation of up
 * to 32 escaped names (more past 512 names) between the same token
 * boundaries, and an alternation matches a text exactly when one of its
 * branches does, so which texts match is unchanged. Postgres keeps only 32
 * compiled regular expressions per backend: with one pattern per name, a page
 * with more than 32 names recompiled every pattern on every row it tested
 * (legacy Chapter 290, the protagonist's 35 names over 9,976 observations:
 * 7.8 s, against 0.14 s as one alternation, with the same rows).
 */
export function readerTextMentionPatterns(names: readonly string[]) {
  const size = Math.max(32, Math.ceil(names.length / 16));
  const patterns: string[] = [];
  for (let start = 0; start < names.length; start += size) {
    const branches = names
      .slice(start, start + size)
      .map(escapeRegularExpression)
      .join("|");
    patterns.push(`(^|[^[:alnum:]])(?:${branches})([^[:alnum:]]|$)`);
  }
  return patterns;
}

export function readerTextContainsName(text: string, name: string) {
  const escaped = escapeRegularExpression(normalizeReaderText(name));
  return new RegExp(
    `(^|[^\\p{Letter}\\p{Number}])${escaped}([^\\p{Letter}\\p{Number}]|$)`,
    "iu",
  ).test(normalizeReaderText(text));
}

function parsedCityName(name: string) {
  const normalized = name.replace(/\s+/g, " ").trim();
  const cityOf = normalized.match(/^City of (.+)$/iu);
  if (cityOf?.[1]) return cityOf[1];
  const trailingCity = normalized.match(/^(.+) City$/iu);
  return trailingCity?.[1] ?? null;
}

export function placeLinkNameVariants(name: string) {
  const base = parsedCityName(name);
  if (!base) return [];
  return [base, `City of ${base}`, `${base} City`].filter(
    (variant) => normalizeReaderTopicKey(variant) !== normalizeReaderTopicKey(name),
  );
}
