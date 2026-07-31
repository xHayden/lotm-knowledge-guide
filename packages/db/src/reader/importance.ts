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
