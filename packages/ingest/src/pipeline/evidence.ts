export interface EvidenceTextBlock {
  text: string;
  startCodePoint: number;
}

export interface ExactEvidenceLocation {
  startCodePoint: number;
  endCodePoint: number;
}

/**
 * Locate one exact contiguous quote and convert JavaScript code-unit offsets
 * to the code-point offsets stored by the source schema.
 */
export function locateExactEvidenceSpan(
  block: EvidenceTextBlock,
  quote: string,
): ExactEvidenceLocation | null {
  if (!quote) return null;
  const first = block.text.indexOf(quote);
  if (
    first < 0 ||
    block.text.indexOf(quote, first + quote.length) >= 0
  ) {
    return null;
  }
  const localStart = [...block.text.slice(0, first)].length;
  const quoteLength = [...quote].length;
  return {
    startCodePoint: block.startCodePoint + localStart,
    endCodePoint: block.startCodePoint + localStart + quoteLength,
  };
}

export function hasUniqueExactEvidence(source: string, quote: string) {
  return locateExactEvidenceSpan(
    { text: source, startCodePoint: 0 },
    quote,
  ) !== null;
}
