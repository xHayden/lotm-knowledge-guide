# Research: evolving entity names and chapter-safe identity resolution

_Research date: 2026-07-26_

## Scope

This note covers stable entity identity, labels, aliases, contextual
disambiguation, redirects, and entity resolution for a chapter-gated fiction
knowledge tracker. It contains no plot facts, series terminology, character
names, or external story knowledge.

The central requirement is:

> At reader boundary N, identity resolution and presentation may use only names,
> descriptions, relationships, and evidence knowable through N. A name learned
> later must not change an earlier page, search result, candidate set, route,
> caption, or extraction decision.

## Executive conclusions

1. **An entity is not its name.** Keep the existing opaque UUID as the stable
   identity. Store every name, alias, title, spelling, and route as a separate
   chapter-stamped assertion.
2. **Labels are not unique.** Wikidata explicitly allows multiple items to
   share a label or alias and uses a short description for disambiguation. The
   tracker must not merge entities merely because normalized names match.
3. **“Preferred label” is an evolving decision.** Replace the static
   `entity_names.is_preferred` concept with append-only label-selection events.
   A reader at N selects the latest eligible event, never a global current name.
4. **Resolve in two stages.** Cheap, high-recall blocking should generate a
   small candidate set from the N−1 knowledge prefix; a context-aware reranker
   then selects among those candidates or returns `new`/`unresolved`.
5. **The model chooses safe handles, not arbitrary IDs or names.** Candidate
   handles are minted by the historian from eligible entities. A durable
   resolution receipt binds the chosen handle to the current mention span and
   fixed N−1 boundary.
6. **Do not perform narrative identity merges.** A later revelation that two
   earlier presentations refer to the same underlying subject is a
   chapter-stamped relationship, not permission to rewrite prior rows or
   redirect earlier pages.
7. **Routes are versioned assertions too.** Preserve old routes, introduce new
   alias routes only when their source name becomes visible, and derive all
   headings, canonical links, breadcrumbs, and disambiguators from the reader
   prefix.

## 1. What Wikimedia’s model gets right

### Stable identifier, mutable human terms

Wikidata gives each item a unique Q identifier, while its human-facing
fingerprint contains a label, a short description, and zero or more aliases.
Labels and descriptions are language-specific; aliases are language-specific
lists. MediaWiki similarly distinguishes a stable page ID from a page title:
the ID remains stable when a page moves.

Sources:

- [Wikidata Help: Items](https://www.wikidata.org/wiki/Help:Items)
- [Wikibase canonical JSON: IDs, labels, descriptions, and
  aliases](https://doc.wikimedia.org/Wikibase/master/php/docs_topics_json.html#autotoc_md440)
- [MediaWiki Manual: Page ID](https://www.mediawiki.org/wiki/Manual:Page_ID)

Concrete implication:

```text
entity UUID  ≠  display label  ≠  alias  ≠  URL slug
```

The repo’s `knowledge.entities.stable_key` is therefore directionally correct.
It should remain opaque and non-semantic. Never encode a canonical name, type,
chapter, or future identity in the stable key.

### Labels and aliases are many-to-many

Wikidata’s label guidance says a label does not need to be unique. Its alias
guidance says aliases are searchable alternative names and that multiple items
can share an alias. A short description exists specifically to distinguish
items with the same or similar labels.

Sources:

- [Wikidata Help: Labels](https://www.wikidata.org/wiki/Help:Labels)
- [Wikidata Help: Aliases](https://www.wikidata.org/wiki/Help:Aliases)
- [Wikidata Help: Description](https://www.wikidata.org/wiki/Help:Description)

Concrete implications:

- `normalized_name` is a blocking key, not an identity constraint.
- Exact string equality is insufficient to merge or link.
- Search and exact-name historian tools must be able to return several
  candidates for one string.
- The UI needs a short, reader-safe disambiguator when two eligible topics have
  the same display label.
- Alternate capitalization and punctuation normalization should generally be
  handled by matching logic, not emitted as dozens of reader-visible aliases.

### Common label and article title are different concerns

Wikidata does not require an item label to match the corresponding wiki page
title. Wikipedia’s article-title policy uses extra distinguishing information
when needed, often a concise parenthetical qualifier, and recommends redirects
for names a reader may reasonably search.

Sources:

- [Wikidata label principles](https://www.wikidata.org/wiki/Help:Label/general_principles/en)
- [Wikipedia article titles: precision and
  disambiguation](https://en.wikipedia.org/wiki/Wikipedia:Article_titles#Disambiguation)
- [MediaWiki redirects](https://www.mediawiki.org/wiki/Help:Redirects)

Concrete implication: keep the natural reader label separate from route
collision handling. Do not force a disambiguating suffix into every displayed
name merely because slugs must be unique.

### Redirects preserve old references

MediaWiki page moves keep the page ID and ordinarily leave a redirect at the old
title. Wikidata uses redirects after confirmed duplicate-item merges so old
identifiers continue to resolve. Its merge guidance emphasizes verifying that
the subjects are actually the same before merging.

Sources:

- [MediaWiki page moving](https://www.mediawiki.org/wiki/Manual:Page_moving)
- [Wikidata redirects and stable identifiers](https://www.wikidata.org/wiki/Help:Redirects)
- [Wikidata merge guidance](https://www.wikidata.org/wiki/Help:Merge)

This is useful operational precedent, but fiction chronology requires a stricter
rule: a story’s later identity revelation is not a data-cleaning duplicate.
Redirecting two topics globally would back-propagate the revelation. Such
identity knowledge must remain chapter-stamped.

## 2. Why a static wiki fingerprint is insufficient here

Wikidata exposes the latest label/description/alias state. This tracker must
reconstruct what a reader could know at arbitrary Chapter N. TempEL’s
time-stratified Wikipedia snapshots show why a single static knowledge-base
version is inadequate: both entity descriptions and mention contexts evolve,
new entities emerge, and entity-linking accuracy degrades across time.

Source: [Zaporojets et al., “TempEL: Linking Dynamically Evolving and Newly
Emerging Entities,” NeurIPS 2022](https://openreview.net/forum?id=vrnqr3PG4yB)

For this repo, every component of the entity fingerprint needs its own
knowledge-time provenance:

- a designation first becomes searchable in its source chapter;
- a different designation can later become the preferred display label;
- a safe disambiguator can become more specific later;
- an old URL must remain valid without exposing a later label early;
- a candidate description used to resolve Chapter N must be built only from
  information through N−1;
- a later identity relationship must not retroactively combine earlier pages.

## 3. Entity resolution research and the safe adaptation

### Candidate generation, then contextual reranking

Blocking is the standard entity-resolution technique for avoiding exhaustive
pair comparison: a cheap method first produces plausible candidates, then a
more expensive matcher evaluates that set. Learned blocking research frames
the tradeoff explicitly as candidate coverage versus comparison cost.

Source: [Michelson and Knoblock, “Learning Blocking Schemes for Record
Linkage,” AAAI 2006](https://aaai.org/papers/00440-aaai06-070-learning-blocking-schemes-for-record-linkage/)

Modern entity linking uses the same retrieve/rerank shape. BLINK independently
encodes mention context and entity descriptions for first-stage retrieval, then
uses a cross-encoder over the mention and candidate text for more accurate
reranking. Work on robust candidate generation also finds that lookup and dense
retrieval have complementary strengths.

Sources:

- [Wu et al., “Scalable Zero-shot Entity Linking with Dense Entity Retrieval,”
  EMNLP 2020](https://aclanthology.org/2020.emnlp-main.519/)
- [Hebert et al., “Robust Candidate Generation for Entity Linking on Short
  Social Media Texts,” W-NUT 2022](https://aclanthology.org/2022.wnut-1.8/)

Alias-alignment research also finds that lexical features are strongest while
semantic context improves the decision.

Source: [McKelvey et al., “Aligning Entity Names with Online Aliases,”
  ACL 2017](https://aclanthology.org/W17-1104/)

### Safe adaptation for sequential extraction

While processing Chapter N:

```text
current mention + current local context
                    │
                    ▼
       candidate blocking over published N−1 names
                    │
                    ▼
  union of exact, lexical, semantic, and graph candidates
                    │
                    ▼
 rerank against candidate profiles built only through N−1
                    │
           ┌────────┼─────────┐
           ▼        ▼         ▼
        prior     new     unresolved
        entity   entity      claim
```

The current Chapter N context is allowed because resulting knowledge will first
be visible at N. Candidate-side context is limited to N−1 so the resolver
cannot identify a mention using later aliases or descriptions.

The LLM should receive opaque candidate handles such as `prior:1`, not database
UUIDs. Its output is one of:

- `link(prior:k)`
- `new_entity`
- `unresolved`

The orchestrator verifies the handle and issues a durable receipt containing
the fixed boundary, source block, mention offsets, candidate-set hash, chosen
entity, and resolver provenance. Only receipt-backed prior references may enter
published extraction output.

This extends the repo’s existing `Historian` and
`historian_resolution_receipts` design rather than replacing it.

## 4. Blocking proposal

### Normalization layers

Keep the source designation unchanged for display and provenance. Generate
private matching keys separately:

1. `strict`: Unicode NFKC, normalized whitespace, typographic quote/dash
   normalization, and locale-aware case folding.
2. `punctuation_folded`: conservative punctuation removal while retaining
   letters and numbers.
3. `token`: ordered whole-token form for sufficiently long designations.
4. `acronym`: only when the acronym appears in evidence or follows a
   deterministic, reviewed rule.
5. `declared_variant`: source-backed transliteration, reordered place form, or
   other ontology-specific equivalent.

Do not automatically remove diacritics, discard all punctuation, expand
honorifics, or synthesize nicknames. Those transformations can collapse
distinct entities. Fuzzy forms should generate candidates, never prove
identity.

### Candidate sources

All sources must independently enforce:

```sql
publication_state = 'published'
and visible_from_chapter <= N - 1
```

Candidate union:

- all exact `strict` matches, including homonyms;
- conservative normalized-key matches;
- top lexical candidates from eligible designation keys;
- top semantic candidates from eligible entity-resolution profiles;
- entities referred to by already-resolved mentions in the same local passage,
  where the relationship is known by N−1.

Do not use:

- a full-book alias dictionary;
- globally current snapshots;
- future graph neighbors or types;
- LLM-pretrained recall as an unenumerated candidate;
- popularity computed across the complete corpus;
- hidden future canonical names as embedding text.

Candidate limits should be generous enough for recall but bounded for
reproducibility, for example:

```text
exact candidates: all, capped only by a high safety ceiling
lexical candidates: top 12
semantic candidates: top 12
union after dedupe: max 24
```

For semantic blocking, use the physically prefiltered exact-vector strategy
documented in
[`research/retrieval-search-and-media.md`](./retrieval-search-and-media.md);
do not let a full-corpus HNSW graph influence N−1 candidate generation.

### Do not auto-link on unique exact text alone

The current `discoverExactNameReceipts` logic correctly rejects an exact string
that maps to several prior entities and skips an indefinite introduction. That
is a useful high-precision path, but “unique in the current database” is not
equivalent to “unambiguous in this passage.”

Require at least one additional signal for automatic linking when risk is high:

- compatible reader-safe kind or description;
- nearby eligible relationship/context;
- repeated coreference within the passage;
- strong contextual reranker score and margin;
- a previously receipt-backed mention in the same chapter.

Short names, generic titles, common nouns, and honorific-only mentions should
route to contextual resolution or remain unresolved.

## 5. Contextual disambiguation and confidence

### Candidate profile as of N−1

Build a compact, immutable resolution profile per entity-change chapter:

```text
eligible label
eligible aliases
eligible short disambiguator
reader-safe kind/classification
small set of critical/notable observations
small set of high-signal relationships
profile visible_from_chapter
profile content hash and embedding version
```

This resembles Wikidata entity-profile retrieval, where title and description
help narrow candidates, but adds chapter versioning.

Source: [Lai, Ji, and Zhai, “Improving Candidate Retrieval with Entity Profile
Generation for Wikidata Entity Linking,” ACL
2022](https://aclanthology.org/2022.findings-acl.292/)

Never regenerate an old profile with later names. A Chapter N run selects the
latest profile at or below N−1.

### Decision thresholds

The reranker should return structured signals rather than a free-form answer:

```ts
type ResolutionDecision =
  | {
      outcome: "prior";
      candidateHandle: `prior:${number}`;
      confidence: number;
      competingHandle: `prior:${number}` | null;
      evidenceSignals: ResolutionSignal[];
    }
  | {
      outcome: "new";
      confidence: number;
      evidenceSignals: ResolutionSignal[];
    }
  | {
      outcome: "unresolved";
      reason:
        | "ambiguous"
        | "insufficient_context"
        | "candidate_missing"
        | "conflicting_signals";
    };
```

Publish a prior link only when:

- the selected handle belongs to the fixed candidate set;
- confidence exceeds a reviewed threshold;
- the margin over the runner-up exceeds a reviewed threshold;
- the evidence span and context are present;
- deterministic safety checks do not contradict the outcome.

Otherwise quarantine the dependent claims. For spoiler safety, a duplicate
provisional entity is preferable to a false merge that contaminates historical
pages.

### Reader-facing disambiguators

Wikidata descriptions are short phrases used to distinguish equal labels.
Follow that pattern, but make descriptions append-only chapter-stamped rows:

```text
"the place mentioned in the northern region"   # placeholder example
"the organization associated with the archive" # placeholder example
```

The examples are intentionally unrelated placeholders. Actual disambiguators
must use only evidence visible at their chapter.

Rules:

- prefer a safe kind plus one already-known contextual attribute;
- remain concise and neutral;
- never use a later alias, allegiance, identity, rank, fate, relationship, or
  importance signal;
- if no safe distinguishing fact exists, use the generic known kind;
- if even the kind is unsafe, use an opaque UI distinction such as “Topic
  · A7K2,” where the suffix derives from the random stable key and carries no
  semantics.

The disambiguator is presentation metadata, not identity proof.

## 6. Proposed type-first schema

The proposal preserves `knowledge.entities` as stable subjects and evolves
human-facing identity into append-only assertions.

### `knowledge.entity_designations`

Replace or evolve `entity_names` into:

```ts
type EntityDesignation = {
  id: UUID;
  bookId: UUID;
  entityId: UUID;
  evidenceSpanId: UUID;
  sourceDocumentId: UUID;
  originChapter: number;
  visibleFromChapter: number;

  text: string;                 // exact reader-visible form
  normalizedStrict: string;     // private matching key
  language: string;             // initially "en"
  script: string | null;
  kind:
    | "name"
    | "alias"
    | "title"
    | "epithet"
    | "acronym"
    | "transliteration"
    | "former_name"
    | "code"
    | "descriptor";

  searchable: boolean;
  routable: boolean;
  confidence: number;
  publicationState: PublicationState;
  extractionRunId: UUID | null;
  createdAt: Date;
};
```

Constraints:

- `visible_from_chapter >= origin_chapter`
- nonempty text and normalized form
- confidence in `[0, 1]`
- no uniqueness constraint on `(book_id, normalized_strict)`
- idempotency uniqueness based on entity, evidence span, designation kind, and
  normalized form

The existing `entity_names` table can be migrated mechanically into this shape.

### `knowledge.entity_label_events`

Preferred display labels change over the reading timeline:

```ts
type EntityLabelEvent = {
  id: UUID;
  bookId: UUID;
  entityId: UUID;
  designationId: UUID;
  evidenceSpanId: UUID;
  sourceDocumentId: UUID;
  originChapter: number;
  visibleFromChapter: number;
  reason: "initial" | "common_usage" | "renamed" | "clarified";
  publicationState: PublicationState;
  extractionRunId: UUID | null;
  createdAt: Date;
};
```

Reader selection:

```sql
select d.text
from knowledge.entity_label_events e
join knowledge.entity_designations d on d.id = e.designation_id
where e.entity_id = $entity_id
  and e.publication_state = 'published'
  and d.publication_state = 'published'
  and e.visible_from_chapter <= $reader_chapter
  and d.visible_from_chapter <= $reader_chapter
order by e.visible_from_chapter desc, e.created_at desc, e.id desc
limit 1;
```

This removes the need to mutate `is_preferred` and prevents a latest-book label
from changing an earlier page.

### `knowledge.entity_disambiguators`

```ts
type EntityDisambiguator = {
  id: UUID;
  bookId: UUID;
  entityId: UUID;
  evidenceSpanId: UUID;
  sourceDocumentId: UUID;
  originChapter: number;
  visibleFromChapter: number;
  text: string;
  publicationState: PublicationState;
  extractionRunId: UUID | null;
  createdAt: Date;
};
```

Select the latest eligible row independently from the label.

### `knowledge.entity_routes`

Routes should be append-only claims:

```ts
type EntityRoute = {
  id: UUID;
  bookId: UUID;
  entityId: UUID;
  designationId: UUID;
  slug: string;
  routeKind: "primary" | "alias" | "legacy";
  originChapter: number;
  visibleFromChapter: number;
  publicationState: PublicationState;
  createdAt: Date;
};
```

Recommended uniqueness:

- `(book_id, slug, visible_from_chapter)` for versioned route claims;
- idempotency across designation and slug;
- a publication validator rejects two active eligible targets for the same slug
  at the same boundary.

When a slug collides:

- preserve the earlier route;
- allocate the later entity a suffix based on a safe disambiguator if one
  exists;
- otherwise append a short opaque stable-key suffix;
- never use future identity knowledge to construct the suffix.

All eligible designation routes may resolve directly to the stable entity. Do
not issue a redirect chain when a direct route claim suffices.

### `knowledge.entity_resolution_profiles`

```ts
type EntityResolutionProfile = {
  id: UUID;
  bookId: UUID;
  entityId: UUID;
  visibleFromChapter: number;
  profileText: string;          // private but reader-safe at this boundary
  contentHash: string;
  embedding: Vector1024 | null;
  embeddingModelVersionId: UUID | null;
  publicationState: PublicationState;
  createdAt: Date;
};
```

Profiles are immutable and generated only when eligible identity context
changes.

### `knowledge.entity_blocking_keys`

```ts
type EntityBlockingKey = {
  id: UUID;
  bookId: UUID;
  entityId: UUID;
  designationId: UUID;
  visibleFromChapter: number;
  keyKind:
    | "strict"
    | "punctuation_folded"
    | "token"
    | "acronym"
    | "declared_variant";
  keyValue: string;
  generatorVersion: string;
  createdAt: Date;
};
```

Index `(book_id, key_kind, key_value, visible_from_chapter)`.

### `knowledge.entity_resolution_attempts` and candidates

```ts
type EntityResolutionAttempt = {
  id: UUID;
  ingestionRunId: UUID;
  bookId: UUID;
  sourceDocumentId: UUID;
  sourceBlockId: UUID;
  currentChapter: number;
  boundaryChapter: number;      // must equal currentChapter - 1
  mentionStartCodePoint: number;
  mentionEndCodePoint: number;
  mentionTextHash: string;
  contextHash: string;
  candidateSetHash: string;
  outcome: "prior" | "new" | "unresolved" | "quarantined";
  selectedEntityId: UUID | null;
  confidence: number | null;
  runnerUpMargin: number | null;
  resolverVersion: string;
  createdAt: Date;
};

type EntityResolutionCandidate = {
  attemptId: UUID;
  entityId: UUID;
  handle: string;
  exactBlock: boolean;
  lexicalRank: number | null;
  semanticRank: number | null;
  rerankerScore: number | null;
};
```

These are private ingestion records. Routine logs contain only opaque IDs,
hashes, counts, and status codes.

The existing `historian_resolution_receipts` can reference
`entity_resolution_attempts.id`, or the attempt can subsume the receipt while
preserving the current tamper-evident fields.

## 7. Pipeline proposal

### A. Extract designations without resolving identity

For each current-chapter mention, extract:

- exact source text and offsets;
- proposed designation kind;
- local context locator;
- whether the grammar suggests a new introduction, definite reference,
  coreference, or uncertainty.

The model does not emit `entity_id`, slug, preferred status, or visibility.

### B. Build the N−1 candidate set

1. Construct the immutable historian scope.
2. Query eligible blocking keys.
3. Query eligible exact-semantic resolution profiles if needed.
4. Add only eligible local/coherence candidates.
5. Deduplicate by stable entity UUID.
6. Assign random-order opaque handles.
7. Persist candidate provenance and hash.

Randomizing or neutralizing handle order prevents the model from learning that
`prior:1` is automatically the most popular candidate.

### C. Contextual decision

Give Gemma:

- the exact current mention and bounded surrounding Chapter N blocks;
- eligible candidate handles;
- each candidate’s N−1 label, disambiguator, and compact profile;
- strict outcome schema.

Explicitly instruct that pretrained series knowledge is unavailable and that
`unresolved` is preferable to inference beyond supplied evidence.

### D. Deterministic validation

- validate the handle belongs to the persisted candidate set;
- verify source offsets and hashes;
- enforce score/margin policy;
- reject future designation/profile versions;
- require a receipt for every prior entity reference;
- create a new stable entity only for an accepted `new_entity` decision;
- quarantine dependent facts when resolution remains ambiguous.

### E. Publish designations and label events

For a new or newly named entity:

- attach origin and visibility from the current canonical chapter;
- insert designation rows;
- generate blocking keys;
- create a label event only if evidence supports using that designation as the
  reader label at N;
- create a safe route;
- build the resolution profile;
- publish all artifacts in the Chapter N transaction.

Later chapters append new designation, label-event, disambiguator, route, and
profile rows. They never edit earlier rows.

## 8. Identity equivalence, duplicate correction, and redirects

Three cases must remain distinct:

### Narrative equivalence learned later

Two prior presentations become known to be the same underlying subject at
Chapter M.

- Keep both entity UUIDs and all earlier claims.
- Add a `same_as`, `claimed_same_as`, or appropriate epistemic relationship at
  M using the existing relationship-observation model.
- At boundaries before M, pages and search remain separate.
- At or after M, the UI may show the relationship or offer a combined view, but
  it must retain the historical presentation timeline.
- Do not redirect one stable entity to the other globally.

### Extraction duplicate provably resolvable from original evidence

The pipeline mistakenly created two entities even though the earlier chapter
itself clearly established sameness.

- Treat this as reprocessing/correction, not later story knowledge.
- Re-run from the earliest affected chapter with the same historical boundary.
- Record adjudication and migration provenance.
- Do not silently reassign published foreign keys in place.
- Run paired-boundary regression tests for every affected chapter.

### Administrative duplicate with no reader-semantic distinction

Only here may an internal redirect be appropriate. Store it as a private,
audited, reversible mapping with an effective chapter no earlier than the
evidence proving duplication. Resolve chains to one hop and detect cycles.

Wikidata preserves redirected identifiers after merges, but its own guidance
also supports unmerging and splitting conflated items. Reversibility matters.

Sources:

- [Wikidata redirect behavior](https://www.wikidata.org/wiki/Help:Redirects)
- [Wikidata split guidance for conflated
  items](https://www.wikidata.org/wiki/Help:Split_an_item)

## 9. Reader query behavior

### Entity page

At `ReaderScope N`:

1. Resolve the requested slug using only eligible route claims.
2. Select the latest eligible label event.
3. Select the latest eligible disambiguator.
4. Select eligible observations and relationships.
5. Generate canonical URL and metadata from the eligible primary route.

A future-only route and a random route return the same 404 response.

### Search and autocomplete

- index each designation only from its own `visible_from_chapter`;
- filter before matching and ranking;
- display the eligible label, not the matched future/current global label;
- show an eligible disambiguator for homonyms;
- include several same-name entities when supported by context;
- build autocomplete solely from eligible designations;
- do not expose “also known later as,” future redirect targets, or hidden match
  counts.

### Graph and related links

Graph node labels are resolved independently at the reader boundary. Never
attach one globally current canonical label to `entities` and reuse it for all
chapters.

### HTML metadata

Apply the same boundary to:

- `<title>`
- meta description
- canonical link
- Open Graph and structured data
- breadcrumbs
- image alt/captions
- internal link text
- download filenames

Metadata is a common path for a correct visible page to leak a later preferred
name.

## 10. Tests

### Schema tests

- Two entities may share `normalized_strict`.
- A label event cannot reference a designation visible after the event.
- A route cannot be visible before its designation.
- A resolution attempt enforces `boundary_chapter = current_chapter - 1`.
- A selected entity must occur in the persisted candidate set.
- Published designations, label events, routes, profiles, and receipts are
  immutable.
- Route collision validation fails closed.

### Resolution tests

- Same surface string plus incompatible context remains ambiguous.
- Same surface string mapping to several prior entities returns all exact
  candidates.
- A later alias is absent from an earlier candidate set.
- Adding future names/profiles to the database does not change a Chapter N
  candidate-set hash or decision.
- An indefinite introduction is not auto-linked to a unique prior exact name.
- Low confidence or insufficient margin yields `unresolved`.
- The model cannot select an entity handle it was not offered.
- Reprocessing Chapter N reproduces the candidate set from N−1.

### Reader noninterference tests

Compare a database truncated at N with the fully ingested database while the
reader remains at N. Assert identical:

- page labels and disambiguators;
- route resolution and 404s;
- canonical links and all metadata;
- search/autocomplete results and ordering;
- graph labels;
- image captions and entity links.

Seed future-only canary aliases and confirm they never occur in earlier response
bodies, headers, slugs, logs intended for the reader, or candidate receipts.

## 11. Recommended changes to the current repo

### P0 — before full-book extraction

- Keep `entities.id`/`stable_key` opaque and stable.
- Stop treating `entity_names.is_preferred` as the long-term source of truth;
  add append-only `entity_label_events`.
- Add chapter-versioned disambiguators.
- Change exact-name resolution to return homonym candidates and require
  contextual adjudication for risky mentions.
- Generalize historian receipts into persisted resolution attempts with
  candidate-set hashes and selected-handle validation.
- Ensure all blocking and candidate profile queries close over N−1.

### P1 — before reader search and deep linking

- Separate designations from route claims.
- Allow duplicate normalized names.
- Add collision-safe, chapter-versioned routes.
- Resolve every UI label and metadata field at the reader boundary.
- Add future-alias canaries and paired-corpus noninterference tests.

### P2 — quality improvements

- Add exact, lexical, and semantic candidate recall metrics by chapter.
- Maintain a private review queue for ambiguous/high-impact resolutions.
- Build a small spoiler-safe gold set of mention-to-entity decisions from early,
  middle, and late chapter ranges.
- Tune confidence and runner-up margins against false-merge cost, not aggregate
  accuracy alone.

## Bottom line

The Wikimedia pattern provides the right conceptual separation: stable
identifier, non-unique labels, searchable aliases, short descriptions, and
preserved old references. This tracker needs to add one dimension Wikimedia’s
normal current-state view does not provide: every fingerprint and resolution
artifact is chapter-versioned.

The safest pipeline never asks Gemma “what entity is this?” against its
pretrained memory. It asks: “given this Chapter N context and these enumerated
entities knowable through N−1, which handle is supported—or should this remain
new or unresolved?” That framing makes identity resolution auditable,
reproducible, and compatible with the project’s spoiler boundary.

