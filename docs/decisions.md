# Active decisions

This is a short index of active architectural decisions. It is not an
append-only chronology. Superseded experiments remain available in Git history
and must not be treated as current pipeline requirements.

## D-001: Chapter-gated evidence is the trust boundary

**Status:** Active

Every reader-visible designation, fact, relationship, and structured detail
must cite exact source evidence visible at the requested chapter. Future-only
and unknown routes are indistinguishable. Models cannot lower visibility or
invent provenance.

## D-002: One private object owns every designation

**Status:** Active

A character, object, place, organization, or concept is one persistent object
with every source-attested designation stored in source order. Vague
descriptions may be extended by later names; full/short names, aliases,
translations, titles, roles, cards, and personas remain on that object when
the source establishes continuity.

Inventory gives every designation its own source-local referent. It cannot
attach a generated alias to another object. Any legacy alias-shaped response
is promoted to an independent referent before resolution; only the complete
pre-claim identity review may assign that designation to an existing object.

The reader heading is the latest visible primary `name`, otherwise the latest
visible designation. There is no named-book policy, mutable preferred flag,
generated-title override, or string-length rule.

## D-003: Identity is reviewed before allocation

**Status:** Active

Per-referent resolution proposes `existing | new | unresolved`. Before any
claims are authored, one tool-bound review pages through every original
source-local designation/referent and returns one final assignment for each.
It sees every other Chapter N referent, the current referent's own bounded
prior-corpus candidates, exact source context, and optional prior
facts/neighbors. Final `existing` assignments form an acyclic chain to one
root object; false initial joins can become `new`; unresolved work stays
private. It also classifies the designation of both `existing` and `new`
assignments. Trusted materialization folds compatible kind hints inside each
already-reviewed component so choosing a different designation as the root
cannot change object kind.

The partition freezes once before claim extraction. Database entity IDs are
allocated only after component review. Heuristics may expose candidates but
never decide identity.

If a later chapter explicitly confirms identity between two already published
objects, a chapter-stamped identity edge joins the reader component from that
boundary. There is no routine post-publication duplicate reconciler.

## D-004: Strict wire contracts do not silently lose knowledge

**Status:** Active

The model response parser uses the same strict structured schema supplied for
generation. Malformed records are repaired/retried as model protocol failures.
Normalization must be lossless in the active path. It may not drop one bad
record and make the chapter appear semantically incomplete. The model wire
contains only model-owned fields; publication confidence is assigned after
review rather than demanded as a redundant generated constant.

## D-005: Tool-bound models own semantic questions

**Status:** Active

Models with exact source and scoped tools decide:

- vague designation versus separate referent;
- name/alias/title/persona classification;
- claim support and ownership;
- relationship endpoints; and
- final source-referent assignment before claims.

Trusted code decides only source/evidence existence, supplied handle
membership, exact response cardinality, required tool coverage, chapter
visibility, and database invariants.

Deterministic detectors may propose recall or audit work. They cannot accept or
veto semantic content.

## D-006: Component review has three semantic outcomes

**Status:** Active

`accept`, `reject`, and `defer` are model-owned semantic outcomes. A malformed
or incomplete response is `failed_protocol`, not `defer`.

Component tools are invocation-scoped. The manifest is supplied directly and
the model must inspect every candidate's exact source. Redundant component
handles are not repeated in tool arguments.

## D-007: Retry whole model operations, fail trusted invariants

**Status:** Active

Network/request failures, empty responses, output/turn budget exhaustion,
generated structured-schema failures, and model-generated invalid tool calls
receive an initial attempt plus three whole-operation retries. Invalid tool
arguments first receive one in-context repair opportunity. Each whole retry
resets invocation-local coverage and uses a distinct deterministic seed.

Evidence, provenance, source, spoiler, migration, visibility, and database
invariant failures do not retry. Exhaustion stops the chapter in an
authoritative stage. The non-authoritative per-referent resolver is the single
exception: an exhausted retryable failure for one referent degrades that referent
to an unresolved draft (logged, uncached) that the complete identity review still
adjudicates, so one referent cannot wedge the corpus. Its `candidateHandle` is
generated against a per-referent enum, so an out-of-set handle is unrepresentable
rather than a retried rejection.

## D-008: One typed edge ledger feeds graph behavior

**Status:** Active

Reader edges come only from relationship observations and related structured
details. `getVisibleReaderEdgeLedger` combines both at the chapter boundary.
The full graph and its audit consume that loader. Article/focused connections
consume the same endpoint families and group by canonical entity ID.

Generated prose and equal display titles cannot create or collapse edges.

## D-009: Publication is atomic; projections are replaceable

**Status:** Active

One transaction publishes the complete reviewed Chapter N ledger and advances
`C`. Articles, search excerpts, images, and graphs are chapter-gated
projections. Reader activation `R` cannot exceed `C`, and projection repair
does not rewrite source claims.

## D-010: Audit observes shared production logic

**Status:** Active

Typed read-only audits use production reader loaders and retain complete private
tool arguments/results when requested. Audit code has no ingestion,
publication, or repair authority. A semantic audit finding is a diagnostic
lead, not a completeness certificate.

## D-011: Broad runs and visual review validate architecture

**Status:** Active

A narrow fixture proves a contract, not corpus quality. Commit a validated
structural change, run a meaningful chapter range, inspect typed audits, and
pause for Hayden's reader pass. Fix the earliest shared cause across symptom
clusters rather than adding named exceptions.

## Historical note

The following approaches are superseded and intentionally absent:

- curated Klein/Zhou/Sherlock or Roselle/Emperor identity lists;
- post-publication name/identity reconstruction;
- relationship worklist membership as a fatal gate;
- separate tool-free support and ownership validators;
- arbitrary tolerant records followed by silent candidate drops; and
- display-title grouping as identity.

Consult Git history only when reconstructing why a regression occurred.
