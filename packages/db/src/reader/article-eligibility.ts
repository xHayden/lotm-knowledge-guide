import {
  hasProperNounToken,
  isCollectiveDescriptor,
  isCommonWordNoise,
  isConjunctionPairDesignation,
  isDescriptorDesignation,
} from "../designations";

export type ReaderArticleVisibility = "article" | "hide" | "suppress";

// The Beyonder / mysticism domain is the heart of the series. Even a thin,
// as-yet-unnamed member ("paths of the divine", "luck enhancement ritual") is
// real, distinctive lore — never hide or suppress it, whatever its heading looks
// like. Kept out of the generic-referent net entirely.
const MYSTICAL_KINDS = new Set([
  "pathway",
  "sequence",
  "potion",
  "ritual",
  "ability",
  "recipe",
  "requirement",
]);

// A generic descriptive referent ("communal bathroom", "entire edifice") is a
// provisional heading with no proper-noun token. It is not a named entity, but
// it can still pick up a couple of incidental edges, so it is hidden only below
// this modest degree — a genuinely central unnamed referent survives.
const GENERIC_REFERENT_MAX_DEGREE = 3;

// Kinds that are article-worthy only once they connect to the story: an
// incidental market/meal ingredient ("onions", "muffins") vs a Beyonder potion
// ingredient that matters. Hidden while unconnected, auto-promoted the moment it
// is used in a recipe (which creates an edge). NOT the broad `item` kind, which
// holds real objects (a revolver, a pocket watch).
const INCIDENTAL_KINDS = new Set(["ingredient", "material"]);

export interface ArticleVisibilitySignals {
  /** The entity's selected reader heading. */
  heading: string;
  /** The nameKind of the selected heading, if known. */
  headingNameKind?: string | null;
  /** The entity's reader kind (visibleEntityKindSql at the boundary). */
  kind?: string | null;
  /** Visible edge degree at the reader boundary (higher is more anchored). */
  connectionCount: number;
  /** Whether the external wiki relevance prior matched this name. */
  wikiPresent: boolean;
  /**
   * Whether the page's article shows anything besides its heading (own facts,
   * connections, summary or chapter update, Context rows). `false` hides a
   * page that would otherwise be listed; `undefined` means not counted.
   */
  hasPageContent?: boolean;
}

/**
 * Deterministic, spoiler-safe article eligibility. It never deletes data —
 * it only decides how an already-published, chapter-visible entity is surfaced:
 *
 *   - "suppress": pure common-word noise (calendar/currency denomination) with
 *     no anchoring signal — removed from the index, search, and prose links
 *     entirely. The delete-class the owner asked to remove outright.
 *   - "hide": an incidental descriptor-headed referent ("the couple", "the man")
 *     with no anchoring signal — removed from the index and graph but kept
 *     searchable and prose-linkable.
 *   - "article": everything else.
 *
 * A page that would be listed but whose article shows nothing besides its
 * heading (`hasPageContent === false`) is hidden instead, whatever its kind
 * or heading. This only lowers "article" to "hide": a suppressed page is not
 * returned to search. Counted at every boundary, so the page is listed again
 * the moment it gains a fact, connection, summary or Context row.
 *
 * Degree does NOT rescue two classes, because incidental things accrue
 * incidental edges (a copper penny inserted into a meter twelve times is still
 * not an article): calendar/currency noise and plural collectives are decided by
 * their heading alone, spared only by a wiki match. For the remaining borderline
 * cases — a singular anaphor or an unused ingredient — any real edge keeps it
 * as an article. Because it is recomputed at every chapter boundary, a real
 * entity is auto-promoted the
 * moment it connects or matches the wiki and can never be permanently lost.
 * Heading-only by design: the selected heading already prefers a real `name`,
 * so a noise/descriptor heading is a reliable, cheap proxy for a noise entity.
 */
export function classifyArticleVisibility(
  signals: ArticleVisibilitySignals,
): ReaderArticleVisibility {
  const visibility = classifyByHeadingAndDegree(signals);
  return visibility === "article" && signals.hasPageContent === false
    ? "hide"
    : visibility;
}

function classifyByHeadingAndDegree(
  signals: ArticleVisibilitySignals,
): ReaderArticleVisibility {
  // The mysticism domain and any wiki-matched subject are always real articles.
  if (signals.kind != null && MYSTICAL_KINDS.has(signals.kind)) return "article";
  if (signals.wikiPresent) return "article";
  // Delete-class and plural-head collectives are decided by the heading,
  // ignoring degree — incidental things accrue incidental edges. A two-name
  // conjunction ("Klein and Benson") is NOT in this unconditional class: whether
  // "X and Y" is two people or one named thing (a shop, an in-world book, a
  // god-name shorthand like "Steam and Machinery") is a language judgment, so it
  // is checked below the connection rescue and any genuine edge keeps it.
  if (isCommonWordNoise(signals.heading)) return "suppress";
  if (
    isCollectiveDescriptor(signals.heading) &&
    !isConjunctionPairDesignation(signals.heading)
  ) {
    return "hide";
  }
  // A generic descriptive referent (provisional heading, no proper-noun token)
  // is not a named entity; a couple of incidental edges do not make it one.
  // The degree is an uncapped count over every visible edge, so a low value
  // is trustworthy at any chapter.
  if (
    signals.headingNameKind === "provisional" &&
    !hasProperNounToken(signals.heading) &&
    signals.connectionCount < GENERIC_REFERENT_MAX_DEGREE
  ) {
    return "hide";
  }
  // Beyond here a genuine connection rescues the entity.
  if (signals.connectionCount > 0) return "article";
  if (
    isDescriptorDesignation(signals.heading) ||
    isConjunctionPairDesignation(signals.heading)
  ) {
    return "hide";
  }
  if (signals.kind != null && INCIDENTAL_KINDS.has(signals.kind)) return "hide";
  return "article";
}
