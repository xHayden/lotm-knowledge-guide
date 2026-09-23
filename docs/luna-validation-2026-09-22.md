# Bounded GPT-6 Luna preflight

Hayden requested `openai/gpt-6-luna` through AI Gateway for a fresh zero-state
run through Chapter 20, including recaps and digests, to collect candidate
training trajectories. On September 22 he separately approved three read-only
repeats of the frozen historical resolver fixtures, including later chapters.
This is not approval to train on their outputs or to waive the standing gate.

## Results

The configured Gateway model was present in the live catalog. Production
transport smoke tests passed structured output 3/3, native-tool controller
completion 3/3, and content writer completion 1/1. Main tool-using requests used
reasoning `none`, as required by the [official Luna documentation](https://developers.openai.com/api/docs/models/gpt-6-luna)
for Chat Completions. The existing content-only writer retained `low`.

The combined resolver battery completed 18 cases, three repeats each:

- 36 final responses selected the expected entity or expected new object.
- 18 first responses requested candidate facts or neighbors. These tools were
  not executed: the frozen fixture contains source/cards, not a historical
  database capable of faithfully serving newly generated queries.
- The standing gate therefore **failed: 8/17 blocking cases converged**, plus
  one non-blocking diagnostic case. All nonconvergence involved tool requests;
  there was no observed wrong final entity selection in this battery.

This does not establish 100% accuracy, validate designation kinds, or validate
the downstream chapter pipeline. A tool request is neither a wrong identity
decision nor a passing final answer. Do not remove tools, substitute today's
database, fabricate historical results, alter gold labels, or silently waive
the gate to obtain a pass. Gateway does not expose the local seed setting.

Private smoke, catalog, complete replay log and mechanical result summary:
`.data/luna-20-preflight-XTPzOO`. Exact Gateway requests/responses are retained
in the private model audit under command `joint-resolver-gate`. Reserve these
fixtures and related trajectories against training.

## Restart state

The previous 31B worker was stopped during Chapter 5 after publishing Chapter
4. Backup `.data/run-archives/pre-restart-20260922-BduFqK` was restore-tested:
39 application table counts and the typed Chapter 4 report matched. Separate
state/source and audit archives passed integrity checks; originals remain.

After reviewing the distinction between unavailable historical lookups and
wrong final decisions, Hayden instructed: “oh ok lets run the real pipleine
to 20”. This approves one backed-up fresh experiment despite the explicitly
recorded replay gap. The standing gate remains 8/17, not relabeled as passing;
the ordinary gate policy is unchanged. Authorization and launch/reset receipts
are retained in the recovery directory. Consult those receipts and live worker
status for actual reset/launch completion rather than inferring it from approval.

The explicit configuration is Gateway `openai/gpt-6-luna`, main reasoning
`none`, `READER_LOCAL_WRITER=0`, and target Chapter 20. Recaps/digests retain
the separately tested existing `low` policy; reasoning is not off everywhere.
Vision and embeddings remain local. Full private tracing remains enabled.

## Advisory review

Changes are limited to configured-provider replay support, preserving the
explicit writer setting through setup, tests, and configuration documentation.
No production prompt, identity rule, retry owner, tool handler, schema or
publication flow changed. Two mocked regressions verify that first-response
capture stops before executing tools or repairing malformed finals.
All 72 focused tests, LLM typechecking, Node script syntax and diff checks pass.

Accepted limitation: first-response historical coverage is incomplete for a
model that requests more evidence. UI, migrations, semantic prompt changes,
performance optimization and actual training/export are N/A. Reader review
and independent semantic curation remain necessary after any bounded run.
