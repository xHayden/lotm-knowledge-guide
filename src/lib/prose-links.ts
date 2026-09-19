// Prose is not an occurrence-to-entity binding. A topic's designation matching
// a word cannot authorize a hyperlink or a name replacement ("doctor" in
// Fors's biography matched Daxter's designation). Current producers provide
// no bound mention spans, so the default preserves the complete prose as text.
// The lexical segmenter below exists only for the explicit rollback arm.
//
// The alternation is sorted longest-first so the regex always prefers the
// longest attested name at a match position ("Lord of Storms" beats "Lord").
// The page's OWN designation strings participate in that alternation as
// NON-LINKING shield segments: upstream link-topic filtering removes self
// topics from the linkable set, which used to remove them from the alternation
// too — deleting the longest-match protection on the entity's own page, so a
// bare "Lord" (Aguesid's published title designation) hyperlinked part of
// "Lord of Storms" inside that god's own article. With the shield the self
// name wins the position and renders as plain text.

import type { ReaderTopic } from "@lotm/db";

export interface ProseSegment {
  text: string;
  /** Link target, or null for plain text (no match, or a self-name shield). */
  topic: ReaderTopic | null;
}

// Double/typographic-double quotes only: straight and curly SINGLE quotes are
// possessive/elision apostrophes in this corpus ("Klein's") and must not flip
// parity. Editorial prose never contains double quotes by contract, so this
// guard matters only for evidence-adjacent prose.
const QUOTE_CHARACTERS = /["“”]/gu;

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Split prose into segments, attaching the matching link topic to each linked
 * segment. `selfNames` are the page's own designation strings: they join the
 * alternation (so a longer self name always wins the match position) but never
 * link, and on an exact-name collision with a topic the shield wins — an
 * entity's own page must never link that name away.
 */
export function buildProseSegments(
  text: string,
  topics: ReaderTopic[],
  selfNames: readonly string[] = [],
  /**
   * READER_CANONICAL_MENTIONS: entityId -> the entity's CURRENT
   * boundary-visible heading. Stored prose is frozen at generation time, so a
   * summary keeps saying "Zhou Mingrui" after the corpus has moved to "Klein
   * Moretti" — and can even mix both namings mid-paragraph. When provided, a
   * LINKED segment whose matched designation differs from the canonical
   * heading renders the heading as its display text (href unchanged, stored
   * prose unchanged; a pure read-time presentation swap, spoiler-safe because
   * the heading at this boundary is by definition visible). Never swaps
   * inside double-quoted spans (verbatim source) or unlinked text. Absent or
   * null = legacy display byte-for-byte.
   */
  canonicalNames: ReadonlyMap<string, string> | null = null,
  /** Rollback only: READER_BOUND_MENTIONS_ONLY=0 permits legacy inference. */
  allowUnboundMentions = false,
): ProseSegment[] {
  if (!allowUnboundMentions) return [{ text, topic: null }];
  const linkable = new Map<string, ReaderTopic>();
  for (const topic of topics) {
    const key = topic.name.trim().toLocaleLowerCase();
    if (key.length > 1 && !linkable.has(key)) linkable.set(key, topic);
  }
  const shield = new Set<string>();
  for (const name of selfNames) {
    const key = name.trim().toLocaleLowerCase();
    if (key.length > 1) shield.add(key);
  }
  const names = [...new Set([...shield, ...linkable.keys()])].sort(
    (left, right) => right.length - left.length,
  );
  if (names.length === 0) return [{ text, topic: null }];
  const matcher = new RegExp(
    `(?<![\\p{Letter}\\p{Number}])(${names
      .map(escapeRegExp)
      .join("|")})(?![\\p{Letter}\\p{Number}])`,
    "giu",
  );
  let quoteParity = 0;
  return text
    .split(matcher)
    .filter((segment) => segment.length > 0)
    .map((segment) => {
      const insideQuotes = quoteParity % 2 === 1;
      quoteParity += (segment.match(QUOTE_CHARACTERS) ?? []).length;
      const key = segment.toLocaleLowerCase();
      if (shield.has(key)) return { text: segment, topic: null };
      const topic = linkable.get(key) ?? null;
      if (!topic) return { text: segment, topic: null };
      const canonical = canonicalNames?.get(topic.entityId);
      if (
        canonical &&
        !insideQuotes &&
        canonical.toLocaleLowerCase() !== key
      ) {
        return { text: canonical, topic };
      }
      return { text: segment, topic };
    });
}
