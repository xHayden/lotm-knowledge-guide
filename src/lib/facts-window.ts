/**
 * Bound a fact list for a model prompt without creating a dead zone.
 *
 * Both earlier policies failed on the same real entity: earliest-N showed the
 * agent nothing after chapter 4 (the audited recency dead zone), and latest-N
 * would have dropped the transmigration itself — Klein's last 40 span chapters
 * 11–15 only. The window keeps three things: the head (origin facts that
 * define who someone is), every critical-importance fact, and the latest facts
 * to fill the budget — with explicit elision markers so the model knows a gap
 * exists instead of inferring the entity first appeared mid-story.
 *
 * Input order is preserved (callers pass chapter-ascending lists) and the
 * output is ascending with `{ omitted: n }` entries between non-contiguous
 * runs.
 */

export interface WindowedFact {
  chapter: number;
  text: string;
  importance?: string;
  status?: string;
}

export type FactWindowEntry<T> = T | { omitted: number };

export function factsWindow<T extends { importance?: string }>(
  facts: readonly T[],
  limit: number,
  headSize = 8,
): Array<FactWindowEntry<T>> {
  if (facts.length <= limit) return [...facts];

  const keep = new Set<number>();
  for (let index = 0; index < Math.min(headSize, facts.length); index += 1) {
    keep.add(index);
  }
  for (const [index, fact] of facts.entries()) {
    if (fact.importance === "critical") keep.add(index);
  }
  for (let index = facts.length - 1; index >= 0 && keep.size < limit; index -= 1) {
    keep.add(index);
  }

  // Criticals may push the window slightly over `limit`; that is the point —
  // a critical fact is never the one to drop for budget.
  const kept = [...keep].sort((left, right) => left - right);
  const result: Array<FactWindowEntry<T>> = [];
  let previous = -1;
  for (const index of kept) {
    if (previous >= 0 && index > previous + 1) {
      result.push({ omitted: index - previous - 1 });
    }
    result.push(facts[index] as T);
    previous = index;
  }
  return result;
}
