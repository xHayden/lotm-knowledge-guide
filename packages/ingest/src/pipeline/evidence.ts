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

/**
 * Deterministically select the FIRST occurrence of a quote that appears more
 * than once in its source block, by expanding the quote forward — one code
 * point at a time from the first occurrence — until the expansion locates
 * uniquely. The full suffix starting at the first occurrence is always unique
 * (any later occurrence of it would have to extend past the end of the
 * source), so the expansion terminates; a 600-character cap (mirroring the
 * contiguous-evidence repair) returns null instead of an absurd quote, and
 * the caller falls back to rejection. A quote that is already unique is
 * returned unchanged; a quote that never occurs returns null.
 *
 * EXTRACT_EVIDENCE_FIRST_OCCURRENCE scope: entity-DESIGNATION candidates
 * only. Every occurrence of a designation-attesting quote attests the
 * designation equally, so span choice is mechanical bookkeeping. Claims-phase
 * evidence is never routed here — a fact-supporting quote's position can
 * matter to what the claim asserts.
 */
export function firstOccurrenceUniqueQuote(
  source: string,
  quote: string,
): string | null {
  if (!quote) return null;
  const start = source.indexOf(quote);
  if (start < 0) return null;
  if (hasUniqueExactEvidence(source, quote)) return quote;
  let end = start + quote.length;
  while (end < source.length) {
    const codePoint = source.codePointAt(end);
    end += codePoint !== undefined && codePoint > 0xffff ? 2 : 1;
    const expanded = source.slice(start, end);
    if (expanded.length > 600) return null;
    if (hasUniqueExactEvidence(source, expanded)) return expanded;
  }
  return null;
}
