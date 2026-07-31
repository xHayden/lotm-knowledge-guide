# Post-V1 roadmap

This is the short list of product directions intentionally deferred from V1.
It is not an executable pipeline specification. Current behavior remains
defined by the development principles, pipeline, architecture, and active
decisions.

## Importance-aware discovery

Reduce noise by ranking what is worth showing at the reader's current chapter,
without deleting low-ranked source evidence.

- Maintain a chapter-local story-importance score that can change as the
  narrative develops. It should favor subjects that orient the reader, recur
  across chapters, anchor important relationships, or materially affect the
  story at that boundary.
- Use the
  [Lord of Mysteries Wiki](https://lordofthemysteries.fandom.com/wiki/Lord_of_Mysteries_Wiki)
  as an external importance prior and category taxonomy. Presence in the wiki
  is a strong signal that a subject merits promotion.
- Reveal a mirrored category, membership, and external importance boost only
  when the source corpus available at the reader's chapter supports the
  corresponding subject and classification. Future wiki names, categories,
  aliases, relationships, and relative importance must never become a spoiler
  side channel.
- Keep ranking separate from identity, evidence, and publication authority.
  Ranking decides prominence and discovery; it cannot create an object, fact,
  connection, or category assertion.
- Prefer a tool-bound semantic review of borderline subjects over brittle
  thresholds. Deterministic code may compute signals and enforce chapter
  visibility, but it should not pretend that mention count alone measures
  narrative importance.

The intended reader result is a quieter home page, search experience, and
graph: established and useful subjects lead, while incidental one-scene
articles remain searchable when directly requested but do not dominate
discovery.

## Story Q&A

Add a tool-using story assistant that answers questions exclusively from the
reader-visible corpus, cites the evidence it inspected, preserves the selected
chapter boundary, and clearly distinguishes supported answers from unresolved
questions.

## Stronger LOTM art direction

Integrate the interface more closely with *Lord of the Mysteries* through
chapter-safe typography, materials, symbols, motion, and illustration. Specific
in-world imagery must appear only after the reader has encountered it.

## Bespoke interactive references

Build focused interactive pages for concepts that are poorly served by generic
articles or a universal graph, beginning with pathways and sequences. These
views should consume the same chapter-gated objects, claims, names, and typed
connections as the rest of the reader experience.
