// Component-kind review replay gate (donor gate, verbatim semantics).
//
// Drives every frozen replay case — the production ch1 fixture plus the
// semantic controls covering the audited kind complaints (seer-formula,
// sailor/apprentice/sleepless/marauder sequences, daly, khoy, lady-of-crimson,
// fool→Klein, hanged-man→Alger) and the keep/negative controls — through the
// PRODUCTION reviewAcceptedIdentityComponentKinds against live gemma with a
// cold island cache per attempt (temp 0, per-attempt seed ladder).
//
// Usage:
//   bun .replay-component-kind.mjs [--runs N] [--case KEY]...
//
// Convergence policy: N runs (minimum 3) and EVERY (case, run) attempt must
// score clean — disposition, kind, and an evidence set that is exact-located
// in the packet source and semantically sufficient per the case oracle.
// Prints component_kind_replay per run and component_kind_replay_complete
// with passed/issues; exit code 1 on any issue.
import { runComponentKindReplayGate } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/component-kind-replay-gate.ts";
import { parseComponentKindReplayArguments } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/component-kind-replay-policy.ts";

const options = parseComponentKindReplayArguments(process.argv.slice(2));
if (!(await runComponentKindReplayGate(options.runs, options.caseKeys))) {
  process.exitCode = 1;
}
