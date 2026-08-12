// Prose-link segmentation for LinkedText: pure, deterministic string
// mechanics (retrieval + ordering only — no language judgment), extracted from
// the component so the linking behavior is unit-testable.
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
): ProseSegment[] {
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
  return text
    .split(matcher)
    .filter((segment) => segment.length > 0)
    .map((segment) => {
      const key = segment.toLocaleLowerCase();
      if (shield.has(key)) return { text: segment, topic: null };
      return { text: segment, topic: linkable.get(key) ?? null };
    });
}
