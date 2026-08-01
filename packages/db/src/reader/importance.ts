// Deterministic reader importance: one cheap score whose only job is to show
// relevant articles before incidental ones (surface real entities, sink a
// copper penny mentioned once). NOT an evolving or model-scored narrative
// importance system.
//
// Signals combine, all deterministic:
//   - connectionCount: this entity's visible edge degree at the reader boundary
//     (chapter-gated, so spoiler-safe). Dominant term — real, central entities
//     have connections; incidental noise does not.
//   - wikiPresent: whether a matching wiki page exists — lifts a real entity a
//     fixed step above junk that has no page.
//   - wikiDensity: the wiki page's category/link count — a small, capped tiebreak
//     among real entities ("more connections in the wiki is more important").
//
// The connection term dominates so the future-aware wiki signal only lifts real
// entities above noise; it is never used to finely rank one main character above
// another early.

export interface ReaderImportanceSignals {
  connectionCount: number;
  wikiPresent: boolean;
  wikiDensity: number;
}

export function readerImportanceScore(
  signals: ReaderImportanceSignals,
): number {
  return (
    signals.connectionCount * 3 +
    (signals.wikiPresent ? 5 : 0) +
    Math.min(signals.wikiDensity, 15)
  );
}

// Search folds importance in as a gentle nudge, not a re-rank. Relevance leads;
// importance only settles ties among comparably-relevant results, lifting a real
// central entity above an incidental one that matched the same words. The boost
// is added to the search score, whose scale is a small fused relevance term
// (~0.01–0.04) plus a name-match boost (0.2 substring … 2 exact). The ceiling
// sits far below the name boost, so an exact-name hit is never displaced, and it
// saturates so no single hub can dominate the ordering.
export function readerImportanceSearchBoost(importance: number): number {
  const ceiling = 0.02;
  return importance > 0 ? ceiling * (importance / (importance + 12)) : 0;
}
