# Designation scope: disabled prototype and replay findings

Status: **not a release gate pass**. Ingestion remains paused at reader Chapter
20. No corpus entities, names, claims, or articles were changed. The local
runtime explicitly sets `IDENTITY_REVIEW_DESIGNATION_SCOPE=0`. The working
implementation is not a validated checkpoint and must not trigger a new run.

The subsequent [live identity-and-naming verification](./identity-naming-verification-2026-09-23.md)
tests creation, valid continuation and must-stay-separate cases through the
controller and in-memory handoff. It confirms the remaining admitted-name loss
and records both successful controls and incomplete historical gate coverage.

## Preserve existing behavior

The existing identity prompt already had coreference examples, but none
distinguished occurrence resolution from reusable naming. An initial broad
instruction addition was replaced before testing with four compact contrasts:
ordinary address versus explicit code-name adoption, valid short personal
name, and an unnamed relative's qualified provisional label. The new prompt
has 686 whitespace-delimited words versus the old 562. The core identity
instructions are unchanged; the old naming tail remains available exactly.

The contract prototype allows resolved occurrences with no admitted name,
retains their bindings through the registry and private publication map, and
does not turn every same-surface use into accepted coverage. It also allows
the identity owner to retain source-supported qualifications. This is model
judgment, not a blacklist or frequency threshold. See `pipeline.md` for the
contract rather than treating this experiment as its authority.

## What was actually verified

- Ingestion suite: 60 files, 697 tests passed. Ingestion typecheck and
  `git diff --check` passed. Tests cover original comparison behavior, paired
  nullability, label preservation, valid aliases, prior-only receipt/registry
  survival, precise occurrence coverage, and private Jev trace bindings.
- The rollback prompt is byte-identical to HEAD `8401502a19782c46ad9bead1cffb409244de09ab`:
  SHA-256 `fddc16fc74deea9cf9360af4dcac857f28461c24816bd4e3ae0bea3a2ce3edc7`.
- Chapter 6's archived controller request sequence reproduced **145/145
  ordered requests**, including tool results, in the production Node/tsx
  runtime. Its original pre-tool-scope/pre-batch-repair flag settings were
  restored for that reconstruction. No model calls were needed.
- Complete private trail bundles were retained for Chapters 6, 9, 17 and 19;
  source-preserving controller fixtures were built for Chapters 6 and 17.
  These are audit exports, not database backups or repair operations.

Private baseline fixture: `.data/luna-ch6-protocol-KudRmx/fixture.json`.
Node baseline replay: `.data/designation-controller-recorded-FnAt3J/`.
Chapter 17 fixture: `.data/luna-ch17-protocol-Sf9AMT/fixture.json`.

## Quarantined live comparison — not production validation

Two live Chapter 6 comparison-controller arms were attempted against
`openai/gpt-6-luna`, reasoning `none`, with current combined tool settings.
They used frozen inventory/proposals and chapter-gated read-only historian
lookups. They did not execute materialization, claim review, or publication.
Both completed one chapter pass; subsequent repeats were stopped after the
draft showed failures. The required three-repeat release gate was **not met**.

The experiment used Bun to run the helper, not production Node. A later
request-by-request reconstruction exposed internally inconsistent packets:
some reviewed member block IDs were absent from `reviewedSourceBlocks`.
This occurred in both live arms (161 old-arm requests and 193 new-arm requests,
including repeated requests for the same referent). The new arm also returned
a duplicate final referent handle. Replaying its recorded answers diverged at
request index 10 in the source-block list, in both Bun and Node.

These observations do **not** establish the underlying runtime/harness cause.
Do not fix production grouping or attribute the semantic differences solely
to the prompt on this evidence. The helper now requires Node, records its
runtime, and checks packet source coverage before any further model request.
An exact reconstruction of the questionable experiment is still unresolved.

Within those questionable packets, the new arm withheld Master, Gentleman,
Sir and the blond as names, retained The Fool, and still admitted Questioner
as provisional. It also split two Alger descriptions that the old arm kept
together. Those are reasons not to accept the experiment, **not proven fixes
or an estimated regression rate**. Root comparisons used persistent entities
or component membership, not raw candidate handles.

Private runs: `.data/designation-controller-live-old-5Eak4c/` and
`.data/designation-controller-live-new-xDFMEQ/`. First-pass usage was 375
requests / 3,723,924 input / 34,682 output tokens (old), and 379 requests /
4,477,761 input / 37,638 output tokens (new). Including the interrupted next
passes, saved successful-response usage totals 796 requests, 8,410,178 input
tokens and 75,362 output tokens. This excludes unreported interrupted calls;
it is not a production cost estimate or a justified steady-state budget.

## Jev remains a diagnostic reviewer

Six completed experimental decisions were also sent to Jev, three repeats per
packet. The first question combined action correctness with naming
classification and gave a false positive for a null-name outcome. A second
input arm removed initial resolver classification fields to separate them
from final naming fields; it still gave unstable/incorrect judgments. Do not
turn either audit contract into an acceptance gate. These packets inherit the
live experiment's qualification above.

Private outputs are `designation-controller-check-20260923`, its `-retry`,
and `-v2` under `.data/jev-audit/`. Across these attempts, 29 calls succeeded
and 67 failed with recorded transport errors, including Gateway HTTP 503.
Partial receipts remain available; no failed packet was silently marked good.
The earlier source-only Jev calibration in the plan remains separate evidence.

## Continued investigation: fixed identities, focused naming

The original Chapter 9 and 19 controllers now reconstruct **222/222** and
**206/206** ordered requests under Node, in addition to Chapter 6's 145/145.
That is 573 archived requests verified without external generation. The freezer
now retains each archive's tool-scope and batch-repair settings. The Chapter 19
harness initially missed an archived invalid-argument result: its historian
stub bypassed the real argument schema, including the 200-character query
limit. Calling that existing schema before looking up frozen results reproduced
the original repair conversation exactly. No production tool behavior changed.

This does not explain the separate Bun experiment's missing-source/grouping
anomalies. Its source snapshots match the current implementation. A diagnostic
Node replay that continued past request differences still diverged; it is not
a gate pass. Those runs remain quarantined. The focused experiments below use
the independently verified original partitions, not their outputs.

Private fixtures/reconstructions:

- Chapter 9: `.data/luna-ch9-protocol-4p9MsH/fixture.json` and
  `.data/designation-controller-recorded-OlBpWw/`.
- Chapter 19: `.data/luna-ch19-protocol-9M77Ra/fixture.json` and
  `.data/designation-controller-recorded-fXh72m/`.

### What the smaller task did and did not solve

All arms used `openai/gpt-6-luna`, reasoning `none`, production Node/tsx and
the existing structured transport. Source, schema, prompt, raw responses,
runtime, frozen decisions and provenance were retained privately. The model
could not repartition objects in these tests. Thus unchanged identity here is
a contract property, **not** a fresh successful identity regression replay.

| Experimental arm | Observed improvement | Blocking preservation result |
| --- | --- | --- |
| Focused naming plus kind, Chapter 6 | Master, Gentleman, Sir, Questioner withheld; The Fool and short personal names retained in all three repeats | Ancient Hermes and Ancient Feysac withheld in all three; Fifth Epoch withheld once |
| Add non-person contrast, Chapters 6/9 | Language/era name admission improves; Justice and The Hanged Man survive | Name-kind changes remain; Cohen withheld once, Robert withheld in all three Chapter 9 repeats |
| Clarify per-occurrence rather than preferred-label selection | Repeated-name intent is explicit | Language and Cohen omissions persist; Chapter 19 completes only two repeats before exhausting schema retries on required new-root labels |
| Same prompt/source, only the two affected object groups | Language names, Cohen and Robert retained in all three repeats | Name/alias/title/translation classifications still vary; narrowed packets are not a chapter-wide or production-cost gate |
| Admission/text only; keep original identity and kind decisions | Chapter 6 failure/positive controls all survive; Chapter 9 retains Cohen, Robert, Justice and The Hanged Man in all three repeats | Original Klein's qualification is stripped from a later occurrence in all three repeats; Chapter 19 exhausts retries because the first new-object occurrence is contextual |

The explicit no-name outcome is useful, but it is not the whole solution:

1. **Naming is not preferred-heading selection.** The admission-only arm can
   correctly retain a real personal name yet recreate the ambiguous heading
   through the existing latest-primary-name projection. Suppressing genuine
   names is not a valid fix for namesakes. Reader identification must be scored
   separately from the admitted-name set.
2. **A new object needs identification; its first occurrence need not be a
   reusable name.** The focused draft's per-occurrence `requiresLabel` forced
   the initially unnamed archbishop occurrence to emit naming even though the
   same component later contains Ince Zangwill. The combined prototype already
   allows a later labeled anchor; the separate-call contract must preserve that
   capability without changing the object partition or losing kind/evidence
   provenance. Do not repair this by forcing a contextual role into an alias.
3. **Positive controls must include more than personal names.** Language
   qualifiers, era names, conventional concept names and repeated names exposed
   regressions the original Master/Gentleman examples did not cover. Fewer
   simultaneous objects improved admission, but did not validate kind changes.

No focused arm is wired into ingestion. No additional pass, rename, semantic
validator or word blacklist was added to the production path. The combined
prototype remains disabled. A unit regression now locks the verified legacy
prompt hash, old response shape and candidate-card shape with the flag off;
it also checks that displayed member blocks remain available in the packet.
Latest verification: all 60 ingestion test files / 698 tests pass, ingestion
typecheck passes, and `git diff --check` is clean. No validated structural
checkpoint or ingestion restart was made.

The focused experiments saved 37 HTTP-success responses with usage, totaling
445,246 input and 23,667 output tokens; only 29 generations passed their response
contract. Eight invalid generated responses belong to the failed Chapter 19
attempts. Initial sandbox-blocked requests are separate failures. These are
offline trial costs, not evidence that the $10 full-run goal is met.

Private focused helper: `.data/designation-focused-replay.mjs`. Manifests:
`designation-focused-YAK3ot`, `-hqSfco`, `-sKNcZI`, `-fzhM0z`, `-FFo0iR`,
`-N9Dfo1`, `-tV2JR9`, `-Y2pMMx`, `-uuzEGZ`, `-hP0x5Y`, and `-qlHwkl` under
`.data/` (each suffix belongs to the full `designation-focused-` prefix).

### Independent Jev preservation controls

An additional 24-case, source-only Jev battery covers Chapters 6, 9 and 19,
including contextual addresses/roles, valid code names, short personal names,
language/era names, Church wording, and a later-named archbishop. Each packet
has an explicitly bound source occurrence, exact-quote check, source hashes and
no Luna output or expected label in model state. This is naming classification,
not validation of identity, a display-label proposal, or approval for training.

Inputs: `.data/jev-audit/designation-admission-inputs-LIsrYZ/`. Outputs:
`designation-admission-controls-20260923` and its failure-only continuations
under `.data/jev-audit/`. Gateway 503 failures remain recorded separately from
semantic disagreements. All 24 cases eventually completed three successful
repeats: 22 matched the source-reviewed working expectations unanimously.
Both Chapter 19 Church occurrences (r10 and r36) were stably admitted as names
despite their contextual usage. This is not a whole-corpus accuracy estimate
or a gold training set. Jev remains an observational reviewer, not an automatic
acceptance gate. Completed/unfinished coverage is retained in each run's
summary; continuation results do not erase failed attempts.

## Resolved-object contract trial: separate naming from heading selection

The unwired `identity-review-naming.ts` experiment now builds one resolved
object packet, with exact occurrence evidence, source windows, and other
resolved objects sharing exact wording. Shared wording only selects context;
it never merges objects. Its mechanical adapter can re-anchor a **new** object
on a later named member, while preserving every member's ownership and source.
It cannot change membership or redirect an existing prior-corpus target.
This is a candidate contract, not a production stage or validated replacement.

Three further arms used the verified Chapter 6/9/19 partitions, 13 objects and
three repeats per object. The private helper is
`.data/designation-object-replay.mjs`; each run saves its exact helper, prompt,
schema, packets, responses, implementation snapshot and frozen provenance.

| Arm | Result | Remaining failure |
| --- | --- | --- |
| One object per call, primary label plus typed secondary names (`designation-object-9MabOe`) | Original Klein retains a qualified heading in 3/3; the later-named archbishop receives Ince Zangwill in 3/3 | Generic roles become titles; valid names are omitted; one Ince label is anchored to the earlier contextual occurrence |
| Separate admission-only call, then heading call (`designation-object-VEd2cD`) | **23/23 covered source-reviewed naming controls pass unanimously across three repeats**; original heading and later named anchor work in these repeats | Heading selection sometimes promotes a code name, and rewriting the selected occurrence can erase its separately admitted alias |
| Preserve-existing-heading wording, replaying the preceding arm's saved admissions (`designation-object-SMGMMy`) | Established personal headings and code-name aliases are retained in the inspected controls | Cohen becomes “Klein's mentor” in 2/3; all three Ince labels anchor to the earlier contextual occurrence |

These are not equivalent scores: the 23/23 result scores **only the saved
admission decisions**, not heading choice, full name-kind classification,
identity correctness, publication, or corpus quality. One of the 24 earlier
Jev controls (0-08) is outside these 13 objects. The third arm reruns only the
heading call; it is not a combined live two-call gate. The first arm produced
42 HTTP-success responses for 39 final results, including three in-context
repairs. The split produced 78 responses; the heading-only follow-up 39.
Saved usage totals are respectively 86,775/2,325, 117,450/2,655 and 60,459/919
input/output tokens. No whole-operation failures occurred. These bounded
offline costs do not establish the production $10 full-run target.

The failed heading arm exposed three concrete contract gaps:

1. The object packet carries the prior label's text but discards its stored
   designation kind. The frozen prior “Klein's mentor” is explicitly
   `provisional`, with an empty excerpt and first-known Chapter 3. Calling
   this only `existingLabel` gives the model less information than the
   candidate ledger actually contains. Preserve that structured provenance
   before testing another instruction to keep or replace headings; do not
   infer the kind lexically. No prior evidence was fetched or invented here.
2. Primary-label selection and occurrence admission must remain independently
   representable through materialization. In the first split, selecting the
   Justice occurrence but writing “Audrey Hall” as primary erased Justice
   from that output. The adapter's single designation slot cannot preserve
   both judgments in that case. Do not count correct admission as success if
   a later projection discards it. A chosen label also needs the source
   occurrence that actually supports it, not just any member of the object.
3. Existing publication code downgrades descriptor-looking names to
   `provisional`; the reader also ranks names through lexical heuristics.
   A lowercase qualified `original Nera` can therefore lose its heading to a
   later bare alias despite a model `name` decision. The added characterization
   test demonstrates that existing behavior, **not a fix**. These overrides
   remain untouched: removing them globally without controls could revive old
   descriptor-heading failures. A validated model-owned naming path must not
   be silently undone by those overrides.

Six new unit tests cover later anchoring and evidence retention, distinct
namesakes, qualified headings and aliases across chapter boundaries, an
unnamed relative, prior-target preservation, invalid handles/source/coverage,
and the existing lexical downgrade. All **61 ingestion files / 704 tests**
pass; ingestion typecheck and `git diff --check` pass. These unit tests prove
mechanical handoff properties and expose one legacy failure, not model quality
or a completed publication integration.

Jev also ran eight paired heading controls, three repeats each, independently
of admission. Seven matched the working expectations unanimously. It accepted
“newly appointed archbishop” as a sufficient heading in all three repeats,
despite the available personal name (reported confidence 0.45–0.51). All 24
requests completed; the command's nonzero exit records the semantic control
miss, not a transport failure. Inputs are
`.data/jev-audit/designation-heading-inputs-ljkQNx/`; results are
`.data/jev-audit/designation-heading-controls-20260923/`. Jev remains diagnostic,
not an authority or gold-label generator. The actual ingestion stays paused,
the naming flag stays `0`, and no corpus rows were changed.

## Next validation, without risking working identity decisions

1. Keep using verified Node reconstructions; do not rehabilitate the
   quarantined comparison by treating it as a semantic regression result.
2. Keep the measured admission/heading split, but repair the request and
   handoff gaps above before adopting it: supply actual prior designation
   metadata, preserve admitted names independently of heading selection, and
   preserve label evidence through the real publication/reader path. Repeat
   the combined live calls, including unnamed and non-person controls. No
   extra acceptance authority or broad production pass has been adopted.
3. Require three unanimous repeats for failures **and** neighboring positive
   controls, and check downstream claim ownership and reader identification.
   Keep the known subset/whole, original-bearer, and Church cases distinct;
   a naming fix alone cannot certify those identity questions.
4. Run the standing combined-default gate, including its known historical
   gaps, before any approved ingestion. No automatic restart or corpus repair.

The [Structured Outputs guidance](https://developers.openai.com/api/docs/guides/structured-outputs)
was used to keep schema correctness separate from semantic evaluation; passing
the response schema does not establish a correct identity or designation.

## Advisory quality review

- Ownership and scope: one identity owner; no semantic code blacklist,
  duplicate acceptance pass, corpus mutation, or reader-specific repair.
- Data flow: occurrence bindings are separate from admitted names, retain
  stable refs and source evidence, and reach the private publication map.
  Existing typed Jev trace selection still has its documented selected-proposal
  coverage limits; full private exports remain necessary.
- Model boundary: original prompt rollback verified; bounded existing retries
  unchanged; private requests/results retained. Live semantic validation failed
  its qualification requirements and is explicitly not accepted.
- Database/backups: no migration, deletion, rebuild or backup claim. N/A for
  restore validation. Existing atomic publication remains unchanged.
- Reader/UI: no visual or browser changes, so visual build/QA is N/A for this
  disabled prototype. Reader-boundary validation remains a pre-enable gate.
- Cost: no new automatic Jev or writer calls. The exploratory live usage above
  is not acceptable as an implied ongoing budget; targeted replay comes next.
- Checkpoint: no validated structural commit or ingestion restart was made.
