# Confirmed identity endpoints: replay evidence

## Diagnosis

A stored Chapter 6 `same_identity_as` edge joined the human root
`02dbbf6d-89f4-43d8-9618-24ef5b1c8040` to the physical-card root
`268f5ce5-0454-41bc-b25f-5acf816e6dcf`. The edge is
`6fded0f1-7317-494d-88f0-f63fc4608c72`. A typed reader trace with name union
disabled shows separate roots at Chapter 5 and their union at Chapter 6.
Thus Chapter 7 can inherit mixed prior history without any reader name merge.

The earlier assignment already associated the naming occurrence with the
card. Terminal review then accepted the person/card edge because its legacy
instruction treated adoption as confirmation between a person and the adopted
designation's registry topic. Adoption text is real, but the endpoints are
wrong. The prior validation's acceptance expectation was therefore wrong;
accepting a naming utterance alone did not prove correct registry identity.

## Correction and validation

The terminal reviewer remains the sole edge acceptance owner. Its replacement
instruction distinguishes a name's bearer from an object that supplied the
name, and asks it to inspect both existing endpoints before accepting confirmed
identity. There is no type-based rejection, new model pass, historical repair,
or change to source/retry/schema rules. The executable flag, cache and rollback
contract is in [Stage 7](./pipeline.md#7-tool-bound-component-review).

All evidence below is private under `.data/jev-audit/`:

| Evidence | Result |
|---|---|
| `persona-publication-beEc7n` | Typed, chapter-gated published-root trace |
| `persona-endpoint-recorded-9suCq8` | 11/11 original wire requests and archived terminal decisions reproduced with rollback |
| `persona-endpoint-scope-71wgLC` | First wording: seven cases × three passes with historical cards |
| `persona-endpoint-scope-current-RP8sCn` | Same wording regressed on the bad edge 3/3 with current identity-context cards; rejected arm |
| `persona-endpoint-scope-inspect-current-iUNz47` | Endpoint-inspection wording: seven cases × three passes with current defaults |
| `persona-endpoint-production-current-fD3ZQQ` | Implemented code reproduces all 84 validated live request bodies and all 21 decisions exactly |
| `persona-endpoint-production-current-l5FSbJ` | Fresh live production-code run: eight cases × three passes, including genuine person/item transformation |
| `persona-endpoint-audit-20260921`, `persona-endpoint-prior-audit-20260921` | Independent Jev checks reject the bad edge and preserve three neighboring controls, three repeats each |

The local battery has the historical failed edge, three nearby relationship
controls, and explicitly synthetic legitimate revelation, adopted-person and
mere-card-readout controls. The extended run adds a genuine person/item
transformation, accepted 3/3: the correction is not a kind-mismatch veto.
Gold never enters model state. It scores terminal
dispositions, not full publication: isolated historical controls omit unrelated
new-entity dependencies. Additional prior tools use separately frozen,
read-only Chapter 5 reconstructions, not invented original tool outputs.

## Limits and engineering review

This is an endpoint-acceptance correction, not a fix for upstream identity
assignment, missing connections, existing contaminated rows, or every future
model mistake. The inspection instruction is model-facing; code does not
assert that a semantic judgment is correct. False rejections and omitted
continuations remain auditable failures. A real bounded run and Hayden's
reader pass remain necessary.

Advisory review: existing owner and tools retained; no new semantic validator;
request-identical rollback; prompt-keyed cache and publication provenance;
complete private inputs/results; positive and negative controls, repeated
combined configuration. Database migrations, historical deletion, UI changes,
provider changes and GitHub actions are N/A. Production receives one normal
review, not the offline three-repeat testing policy.

Validation: 1,030 tests passed, none failed, three database-dependent tests
skipped (`endpoint-full-tests-20260921.json`); ingest typecheck and build passed.
The separately checkpointed private-error-cause change adds one passing
transport regression (41/41 focused tests) and changes no model request bytes.
