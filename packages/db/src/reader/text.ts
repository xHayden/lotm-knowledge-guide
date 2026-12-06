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
