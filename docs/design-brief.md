# Spoiler-Safe Knowledge Tracker — Design Brief

## 1. Feature Summary

A local Astro knowledge tracker for readers of *Lord of the Mysteries*. It
builds a chapter-indexed knowledge graph from the source EPUB and lets each
anonymous browser explore only the information available at its selected
chapter. New readers begin at chapter 1; progress is configurable and stored in
a signed browser cookie without accounts.

Coverage is intentionally encyclopedic: terms and concepts, people and
identities, world knowledge, events, places, items and artifacts, organizations,
deities, Beyonder pathways and sequences, abilities, potion recipes and
ingredients, rituals, and every relationship among them that the text supports.

## 2. Primary User Action

While reading, look up a newly mentioned subject and quickly recover everything
the reader could know about it through the last completed chapter. A reader at
Chapter 300 who opens an already-known subject expects:

1. a concise synthesis of what is known about the subject through Chapter 300;
2. a newest-first log of the chapters that materially changed that knowledge;
3. a short “what we learned” digest for each chapter;
4. exact supporting quotations behind a disclosure control; and
5. links to every other currently known subject named in the article.

The synthesis is precomputed at the subject's latest eligible change point.
Opening a page never invokes a model, so the same reader boundary has a stable,
audited presentation even when the configured compiler transport is
unavailable.

The current boundary must remain visible throughout exploration so the reader
can always answer: “What chapter is this page allowed to know?”

## 3. Product and Design Direction

The product is first a readable private encyclopedia. Layout, information
hierarchy, and useful synthesis take precedence over theme. It should feel
quietly mysterious and scholarly, but it must not become a decorative occult
dashboard. Ornament remains restrained and generic until the reader has
encountered a specific in-world symbol.

The defining behavior is the “knowledge aperture”: the entire reference work
re-forms around the selected chapter. Advancing progress can change summaries,
chapter updates, links, categories, and relevance rankings without hinting at
unrevealed material.

## 4. Layout Strategy

- A persistent header holds global search and a compact chapter-lock control.
- The home view prioritizes search. It may show only established, useful
  articles grouped by known subject type; it must not fill space with arbitrary
  one-off mentions, generic objects, or zero-context names. Establishment is
  based on chapter-safe importance, evidence type, subject kind, and support
  across chapters—not raw repetition in one scene.
- Search results are grouped by useful topic type, but never show a hidden
  result count, locked placeholder, or future category.
- An entity page opens with a concise “known as of Chapter N” synthesis written
  as an encyclopedia lead, not a source quote and not a list of extracted
  mentions. It targets at most 900 characters and may never exceed 1,200.
  Evidence-rich pages name and orient the subject in the first sentence;
  stable identity, definition, background, location, family, education, and
  affiliation precede isolated actions, injuries, suspicions, or trivia.
- The article title is a chapter-stamped reader presentation: a source
  designation chosen from the names visible at that chapter. No model writes
  titles or disambiguators (the unreachable presentation writer was removed on
  December 6; see the follow-up register). A later common name, title, or
  identity cannot rename an earlier page.
- The lead is followed by subject-appropriate encyclopedia sections such as
  Background, Appearance, Procedure, Effects, Description, or Context. Sparse
  terms may receive a concise “why this matters” explanation only when the
  currently eligible evidence supports it. These sections are curated current
  knowledge, not a dump of every atomic observation: character pages keep
  stable background/appearance and at most a small set of critical current
  circumstances, while episodic actions remain in chronology.
- Encyclopedia sections are followed by a newest-first chapter log. Each
  changed chapter has a model-synthesized “what we learned” digest. Exact
  supporting quotations are hidden inside a native disclosure control and
  remain available for audit.
- Article prose and chapter digests link known names to their currently
  available articles, in the style of Wikipedia. Link targets are resolved only
  from names visible at the active boundary. Matching uses whole names,
  prioritizes longer names, excludes the article’s own aliases/identity names,
  and links only the first occurrence of a target in each prose block.
- A compact related-topics section ranks direct and hierarchical graph
  neighbors by grounded relevance. Each visible destination appears once, with
  its strongest reader-facing relationship sentence; the article never dumps
  duplicate graph edges under the same linked name. The separate graph view
  retains the complete evidence-bearing edge set and begins focused on the
  current entity instead of showing an overwhelming universe map.
- Category pages such as “People connected to this region” are derived from
  explicit, chapter-stamped classification, membership, residence, location,
  or containment edges. They are not inferred from model memory.
- Images appear both beside the chapter context that introduced them and in a
  gated library. Their source chapter is the only required reader context.
- Mobile preserves search, chapter control, chronology, and citations; graph
  detail progressively discloses rather than disappearing.

## 5. Key States

### First launch

The reader is at chapter 1. A short explanation establishes that all knowledge
and imagery are filtered to this boundary. The interface offers search and a
clear way to update progress.

### Default exploration

Only known topics appear. Pages state “Known through Chapter N,” synthesize the
current picture first, and then organize changes by chapter. Importance and
epistemic status remain visible where they materially affect interpretation.

### Empty search

Say that no matching knowledge is available at the current chapter. Do not say
whether results exist later, how many were withheld, or suggest future spellings
or aliases.

### Unknown direct URL

Return the same neutral not-found experience for a nonexistent topic and a
topic that has not yet been introduced. This prevents URL probing from becoming
a spoiler oracle.

### Progress increase

Show the destination chapter and explain that more knowledge may become
available. Commit only after an explicit action. Do not preview names or counts.

### Progress decrease

Apply immediately and remove later knowledge from search, history-derived
suggestions, graph state, cached responses, and open pages.

### Loading and processing

Distinguish source import, chapter extraction, embedding, image processing, and
failed validation. Reader pages should use the last fully validated chapter
rather than partially ingested results.

### Extraction failure

Quarantine the chapter and its derived data. Display ingestion diagnostics only
in a local maintenance view, never incomplete knowledge to readers.

### Image placement

Publish an imported image when it has a valid storage object and a placement in
a canonical chapter. Its visibility begins at that chapter. Do not withhold an
image for missing prose, generate a narrative caption, or infer what its pixels
depict.

## 6. Interaction Model

- Search is keyboard-first and returns hybrid lexical/semantic results that were
  introduced on or before the active chapter.
- Selecting a result opens its as-of-chapter page. Back navigation restores the
  same search and chapter boundary.
- Article summaries, presentations, chapter updates, and search
  documents are generated ahead of time by private ingestion jobs. Reader
  interactions only select the latest eligible validated projection; they do
  not start model work.
- Chapter entries expand to show exact source quotations and provenance.
  Quotations are collapsed by default and kept as short as possible while still
  directly supporting every displayed action, relation, attribute, and
  certainty. Neighboring prose may resolve a reference but cannot silently
  supply a proposition missing from the quotation.
- Relationship navigation preserves the same chapter boundary. A destination
  appears once, but durable meanings such as sibling, member, employer, owner,
  or resident are not discarded merely because a newer incidental interaction
  exists. Explicit relationship sentences in the validated article may supply
  a navigation fallback when the raw edge extractor missed that connection.
- The graph expands one safe neighborhood at a time and provides a readable list
  equivalent for accessibility.
- The image library is chapter-gated. Each image shows its source chapter and
  available source credit; it has no generated visual or narrative caption.
- The chapter lock supports direct entry and small step controls. Increasing it
  requires confirmation; decreasing it does not.

## 7. Content Requirements

- Persistent boundary label: “Knowledge through Chapter {chapter}”
- First-launch explanation of spoiler protection
- Neutral empty search and not-found language
- Precomputed entity overview generated strictly as of the selected chapter
- No title-only articles: a visible topic requires at least one validated
  explanatory observation, relationship, or structured detail
- Latest eligible encyclopedia snapshot with:
  - a concise lead summary
  - a definition-first opening for evidence-rich subjects
  - a small set of current key facts
  - subject-appropriate thematic sections
  - supported significance or contextual relevance where it helps orient the
    reader
  - safe inline links to named, currently visible articles
  - natural prose only; internal predicates and graph serialization never
    appear in summaries or chapter updates
  - no pipeline scaffolding such as “Only one detail is known” or “This
    chapter establishes”
- Newest-first chapter updates with:
  - a synthesized “what we learned” digest
  - first-known chapter
  - importance and epistemic stance where relevant
  - exact supporting quotations in a collapsed disclosure
  - source provenance and review state
- Relationship labels that reflect only knowledge available at the boundary
- Exact aliases, place-order variants, identity names, and conservative
  descriptive object variants resolve to one canonical article; ambiguous
  generic instances remain separate
- Discovery ranking cannot use raw mention frequency alone; generic nouns need
  stronger evidence than named people, places, organizations, rituals, and
  world concepts, and every promoted topic remains boundary-local
- Relevance-ranked related articles and hierarchy/category links derived only
  from eligible relationship evidence
- Chapter-gated images derived directly from canonical source placement
- Maintenance copy for import, extraction, validation, reprocessing, and model
  provenance

The interface must not reveal withheld counts, future aliases, later
classifications, relationship endpoints, changed portraits, future importance,
future link targets, future categories, or future relevance weights through
copy, sorting, layout, or empty states.

Structured knowledge is revealed component by component. For example, mentioning
a recipe does not make its later ingredients visible, and knowing an artifact
does not expose a later classification, owner, ability, or identity.

## 8. Recommended Implementation References

- `reference/spatial-design.md` for the folio layout and entity chronology
- `reference/typography.md` for sustained reading and archival hierarchy
- `reference/color-and-contrast.md` for the light/dark occult palette
- `reference/interaction-design.md` for search and chapter progress controls
- `reference/responsive-design.md` for adaptive graph and chronology behavior
- `reference/ux-writing.md` for spoiler-neutral empty and failure states

## 9. Confirmed Technical Context

- Frontend/server: Astro
- Database: local Supabase/PostgreSQL with pgvector
- Extraction/synthesis: local Ollama `gemma4:31b-mlx` by default, with
  opt-in Vercel AI Gateway semantic text chat
- Extraction model context window: 262,144 tokens
- Embeddings: `qwen3-embedding:8b` at 1,024 dimensions by default;
  the Gemma chat models do not expose embedding capability
- Image processing is deterministic: EPUB extraction, storage, and canonical
  chapter placement are sufficient for publication
- Pixel-level vision descriptions are deliberately not generated or displayed
- Identity: anonymous, signed browser cookie; no accounts
- Default chapter boundary: 1
- Reader-time model calls: none; all model-written reader prose is precomputed
  and atomically published
- Canonical graph and projections: PostgreSQL; any full-corpus reconciliation
  or community analysis is private compiler state
- Source: one EPUB imported as 1,469 documents, 1,430 canonical chapters, and
  328 WebP assets

## 10. Open Decisions for Implementation

1. Whether progress should also offer a one-click “finished next chapter” action
   in addition to direct chapter entry.
2. Whether the maintenance/ingestion interface should be linked from the reader
   UI or available only at a direct local route.
