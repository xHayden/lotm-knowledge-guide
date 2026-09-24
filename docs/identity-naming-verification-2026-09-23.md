# Identity and naming verification

September 23 local / September 24 UTC. **Not ready to enable or restart.**
This verifies the disabled naming experiment described in the
[experiment record](./designation-scope-experiment-2026-09-23.md), not a new
production stage. No prompts, pipeline authority, runtime configuration or
corpus records were changed during this verification.

## What was tested

| Layer | Result | Meaning |
| --- | --- | --- |
| Workspace tests | 93 files; 1,100 passed, 3 skipped | Code regression coverage, not live semantic accuracy |
| Ingestion / DB typechecks | Both passed | Type compatibility |
| Exact archived controller reconstructions | 573/573 ordered requests across Chapters 6, 9 and 19 | Rollback requests and historical tool interaction still reproduce; no new model judgments |
| Standing initial-resolver gate | 9/17 blocking cases unanimous; one separate diagnostic | Failed gate; several checks stop at evidence requests rather than completing tools |
| Live controller + experimental naming, verified fixture set | 16/17 identity cases unanimous; 14/17 combined cases unanimous | 51 completed trials, starting from live model identity decisions rather than frozen identities; one weak item expectation remains a diagnostic |
| Explicit item-continuation and distinct-item controls | Both identity and combined checks passed 3/3 each | Continuing a particular weapon and separating a second weapon owned by the same person both work in these controls |
| In-memory materialization / registry checks | 51/51 | Resolved bindings and exact quotes retained; registry reconstruction agrees with saved projections |
| Independent Jev identity probes | 17/18 pairs matched expectations in all three repeats | One stable false merge; not an acceptance authority |

The 15-case battery covers a genuinely new named person, a same-name person
distinct from a prior entity, a valid prior short name, a description followed
by a personal name, an unnamed relative, ordinary address, an adopted code
name, a borrowed code name distinct from its source object, organization
subset versus whole, contextual Church reference, separate physical instances,
item continuation, distinct language forms plus repeated naming, original
versus successor, and a previously unnamed prior person gaining a name.

The comparison controller uses the current runtime naming flag `0` and the
actual production tools/transport. It starts from synthetic all-new resolver
proposals, then generates its own complete partition. Both experimental naming
calls run freshly against that **live** partition on every repeat. Production
materialization, registry construction and chapter-gated heading selection run
in memory afterward. Expected roots and case labels stay outside model input.
The separate initial-resolver gate uses frozen real failures and controls.

The verified set combines the nine no-prior cases from the first battery with
eight rechecked prior-backed cases (including the two item follow-ups). The
initial prior fixture used `established` as a fact status, which is not a
database epistemic-status enum. Those cases were rerun with `confirmed`,
checked against the actual enum. Earlier prior-backed runs remain exploratory
and are not counted as additional independent evidence in the headline result.

This does **not** exercise SQL publication, component-kind review, claim or
relationship extraction, articles, or a complete chapter ingestion. It also
does not test the separate disabled combined-comparison naming prompt as a
replacement for the two-call experiment. No percentage of whole-corpus defects
fixed can be inferred from these numbers.

## Confirmed findings

### Identity can pass while an admitted name is lost

The live controller correctly creates a second Corren instead of attaching him
to the established namesake. Admission correctly retains Corren as a name.
Heading selection qualifies him as Corren the dockhand, but the adapter drops
the separately admitted Corren designation in two of three repeats.

The same handoff failure occurs in one original/successor repeat: the objects
remain distinct and Vessa is admitted, but selecting New Vessa as heading loses
Vessa from that object's admitted names. These are not false identity merges
and not evidence that the admission classifier failed. The single-designation
handoff still cannot represent both judgments independently.

### Sparse item evidence is not a clean positive control

The first item-continuation fixture supplies only an earlier statement that
Idris owns a revolver. Current source says he cleans his revolver and puts that
same weapon in his coat. The controller continues the prior weapon once and
returns unresolved twice, explicitly questioning whether the current weapon
is the particular prior object. This is insufficient evidence to call the
model wrong: “same weapon” connects the two current actions, not explicitly
the prior record. The enum-correct rerun continues twice and returns unresolved
once. Both sets of results and the original failing expectation remain archived.

A separate follow-up adds explicit cross-occurrence identity (the same prior
weapon and its serial), paired with a second, differently identified weapon
owned by the same person. Both pass all three repeats without changing model
prompts. These stronger controls do not erase the original ambiguity.

### Jev can still falsely merge physical instances

The source explicitly distinguishes Idris's revolver from Selene's weapon,
but Jev answers same-object in all three repeats (choice probability 0.57–0.70;
confidence 0.35–0.54). Luna keeps those two objects distinct in all three full
controller trials. Jev gets the two explicit follow-up item controls right.
The broad quote contains references to **both** weapons, so an additional
paired probe retains the same source/candidate/question template but binds the
current occurrence to the exact sentence and span identifying Selene's weapon.
The broad arm again returns same-object in 3/3; the precisely bound arm returns
distinct in 3/3. This exposes sensitivity to audit endpoint binding, not proof
that Jev cannot distinguish the objects. Both arms remain saved; no semantic
quote-shortening rule was added to production or the general audit command.

### The standing historical gate remains incomplete and failed

Nine of its 17 blocking cases pass unanimously. Rochelle emits new once;
the distinct-revolver case emits unresolved once; an item-continuation case
emits unresolved twice. Several other cases request legitimate prior-evidence
tools, which this first-response-only harness deliberately does not execute.
Those tool requests are **incomplete checks**, not demonstrated wrong final
identities. Historical binding limitations remain as previously documented.

Naming admission in the verified 17-case set was evaluated for 80 occurrence
instances and matched expectations for all 80. One additional occurrence was
unresolved and therefore never reached naming. In the earlier exploratory
prior fixtures, two occurrences were uninspected. The original
private scorer represented their contextual-admission check as true because
an absent value compared equal to false; their overall trials still failed
identity. The helper now reports uninspected admission as null. Do not count
those two as successful semantic evaluations.

## Evidence and reproducibility

- Private controller helper: `.data/verify-identity-naming.mjs`.
- Main battery: `.data/identity-naming-verification-m0PuIX/`.
- Explicit item follow-up: `.data/identity-naming-verification-9XMnqq/`.
- Enum-correct prior-backed recheck: `.data/identity-naming-verification-3uGWFf/`.
- Each manifest freezes the exact helper version, synthetic sources,
  expectations and naming prompts; the private trail retains ordered requests,
  tools, model responses, usage and implementation snapshots. Receipts are
  in-memory fixture handles, not corpus writes. Synthetic prior UUIDs are
  trial-local; these are controller trials, not byte-identical full historical
  request-sequence replays.
- Naming prompts are unchanged from
  `.data/designation-object-SMGMMy/manifest.json`.
- Main battery: 299 successful model requests, 328,361 input and 13,218 output
  tokens. Follow-up: 29 requests, 31,865 input and 1,258 output tokens. All 51
  controller trials completed; no failed operations in the main battery's
  private operation trail. These exclude the standing gate and the discarded
  harness attempt, and do not establish a production cost budget.
  The enum-correct recheck adds 123 requests, 139,926 input and 5,641 output
  tokens; its trials replace prior-backed results in the headline set.
- The interrupted `.data/identity-naming-verification-1Ce9Qn/` used invalid
  synthetic prior IDs; it is **not model evidence**. The corrected helper uses
  UUIDs, the real historian argument schemas, and the correct registry adapter.
- Jev inputs: `.data/jev-audit/identity-positive-inputs-07VNlC/` and
  `identity-positive-inputs-1Ti0O3/`; results: `identity-positive-verification-20260924/`
  and `identity-positive-explicit-items-20260924/` under `.data/jev-audit/`.
- Jev endpoint-binding follow-up: `.data/jev-audit/item-endpoint-inputs-nMgYDs/`
  and `.data/jev-audit/identity-item-endpoint-verification-20260924/`.
- Exact archived reconstructions: `.data/designation-controller-recorded-72Ze4U/`,
  `-f0w5Ak/` and `-sEnjtj/` (each suffix uses the full preceding prefix).
- Standing gate log: `/private/tmp/lotm-identity-verification-joint-20260924.log`;
  complete calls also remain in the default private decision trail.

## Next gate and advisory review

Preserve admitted naming independently of heading selection before enabling
anything. The earlier missing prior designation metadata and legacy
publication/reader overrides remain unresolved. Re-run these controls together
with the frozen historical failures after those changes; then verify the actual
publication handoff and combined default configuration before a chapter run.

Ownership, rollback and privacy remain unchanged. This work adds only private
verification helpers and this record; no new semantic authority or production
pass. Database migration, backup, destructive-action and visual-UI checks are
N/A. Accepted limitations are explicitly listed above. The current naming
flag remains `0`, ingestion remains paused, and no release checkpoint is claimed.
The [OpenAI evaluation guidance](https://developers.openai.com/api/docs/guides/evaluation-best-practices#design-your-eval-process)
informed the separate scoring of identity, admission and downstream retention
rather than treating a valid response as end-to-end success.
