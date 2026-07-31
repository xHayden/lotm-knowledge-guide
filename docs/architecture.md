# Architecture

The LOTM Knowledge Tracker compiles a fiction source into a chapter-gated,
evidence-bearing reader corpus. This document describes stable boundaries and
data ownership. [Current ingestion pipeline](./pipeline.md) is the executable
stage and retry specification. [Development principles](./development-principles.md)
governs changes.

## Product boundary

A reader selects a chapter boundary and can:

- search any designation known by then;
- open one coherent topic;
- inspect sourced facts in learning order;
- follow typed connections; and
- view a graph containing no future-only endpoint.

The system favors useful, safe breadth. Missing or deferred knowledge is
acceptable. A false merge, wrong owner, fabricated edge, or future leak is not.

## Source and provenance

Imported EPUB text is immutable source truth. A source block has stable
document identity, source order, exact text, code-point boundaries, and a
content hash. Every published name, fact, relationship, and structured detail
points to an exact evidence span in one eligible block.

Model output is a proposal. It cannot create source evidence, lower visibility,
or bypass provenance.

## Knowledge model

### Entities and designations

An entity is one persistent story/world object. Its designations are
append-only, source-attested rows:

- `name`: personal, proper, or official name;
- `alias`: shortened or alternate name;
- `title`: role, honorific, card, epithet, or persona;
- `translation`: explicitly translated designation;
- `provisional`: stable relational/contextual heading before a proper name.

The reader heading at boundary N is a pure query: latest eligible `name`,
otherwise latest eligible designation. All visible designations remain search
routes to the same object. Generated prose and mutable preference state have no
naming authority.

### Facts

The ledger contains:

- observations about one subject;
- relationships with a subject and object;
- structured details with a subject and optional related endpoint; and
- adjudication events that accept, retract, or supersede claims.

Epistemic status is chapter-stamped. Suspected identity is a relationship; only
confirmed source-backed identity joins already published reader components.

### Identity

Normal continuity is settled while Chapter N is private:

1. inventory emits every source designation as its own referent, without
   attaching aliases;
2. a per-referent resolver proposes extend/create/unresolved;
3. one complete tool-bound review reassigns every original referent,
   classifies every published designation, and freezes the chapter partition;
   trusted materialization folds compatible kind hints inside that reviewed
   component without giving root direction semantic authority; and
4. all claims and typed connections are then proposed against one object
   registry.

The legacy inventory alias wire field is promoted to an independent referent
before resolution. It has no object-ownership authority.

The earlier object remains stable; later proper names, aliases, titles, and
personas become designations on it. If identity is learned only after two
objects were published, a confirmed chapter-gated identity edge joins their
reader component from that chapter onward. There is no routine
post-publication duplicate-repair authority.

## Visibility model

Two monotonic cursors matter:

- `C`: latest atomically published knowledge-ledger chapter;
- `R`: latest reader projection boundary.

`R` never exceeds `C`. Reader queries receive an explicit scope containing book
ID, requested chapter, and published boundary. Names, evidence, facts, search,
identity components, assets, and both graph endpoints must be visible in that
scope.

An unknown route and a future-only route are intentionally indistinguishable.

## Compiler planes

### Proposal plane

Extraction and recall calls produce strict typed candidates. Deterministic
detectors may request work or verify structure, but have no semantic acceptance
or veto authority.

### Semantic plane

Tool-bound agents own:

- mention continuity;
- the final pre-claim Chapter N referent partition and designation kind;
- exact claim support and ownership;
- relationship endpoints.

Each semantic call is scoped to supplied handles and source. Identity calls
return `existing | new | unresolved`; component calls return
`accept | reject | defer` without revising the already-frozen identity or
designation classification. Trusted code validates membership, exact evidence,
tool coverage, cardinality, and provenance.

### Publication plane

One transaction allocates new entity IDs and writes evidence, designations,
facts, edges, search inputs, adjudications, and `C=N`. No private or unresolved
handle survives the transaction boundary.

### Projection plane

Articles, search results, chapter-positioned images, and graph views are
replaceable
chapter-gated projections over the ledger. Projection failure cannot corrupt
ledger truth.

## Connections

There are exactly two evidence-bearing edge stores:

1. relationship observations; and
2. structured details with a related entity.

`getVisibleReaderEdgeLedger` combines them under the reader scope. The full
graph and typed graph audit consume this loader. Entity pages expose the same
two endpoint families, and article/focused connections group them by canonical
entity ID—not by display title.

Generated article prose, regex mentions, and search similarity cannot invent,
reverse, suppress, or reassign an edge.

## Search

Every visible designation routes to the canonical reader topic. Search
documents are projections of accepted names and claims. Semantic similarity is
ranking evidence, not identity proof. Search and suggestions apply the same
chapter boundary as direct topic routes.

## Caches and auditability

Model caches are content-addressed by code/prompt/schema/model/request/source
state. They store only outputs that pass the complete protocol checks.

Successful semantic decisions and tool traces enter the extraction audit
ledger. Failed agent turns and complete tool arguments/results are written to
the private run log before a retry. Hash-only telemetry is not a sufficient
substitute for the private reasoning path.

Read-only audit code observes production state and shares reader loaders. It
does not repair, publish, or become ingestion authority.

## Failure policy

Model network, request, empty-response, output-budget, generated-schema, and
model-generated tool-argument failures use the standard initial attempt plus
three whole-operation retries. A malformed tool call first receives one
in-context repair opportunity.

Trusted evidence, source, provenance, visibility, migration, and database
invariant failures stop immediately. Exhausted protocol failure stops the
chapter and is never relabeled as semantic `defer`.

Publication is transactional. Restart can reuse only content-addressed work
whose complete checks passed.

## Operational safety

- One writer lock protects mutating compiler commands.
- Git is the recoverable checkpoint for structural pipeline changes.
- A meaningful ingestion run starts only from a committed, validated state.
- Typed audit commands precede ad hoc SQL.
- A bounded corpus run is followed by a visual reader pass before isolated
  symptoms become new rules.

## Deliberate non-features

The active architecture has no:

- named-book identity policy;
- mutable preferred-name flag;
- routine post-publication duplicate reconciler;
- natural-language parser with publication authority;
- heuristic same-name or relationship veto;
- prose-derived connection;
- silent malformed-output drop; or
- second tool-free semantic validator.

Git history preserves removed experiments; they are not current design input.
